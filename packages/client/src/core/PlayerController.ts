import {
  aimVector,
  armPoseFromButtons,
  applyLook,
  contextOrder,
  worldMoveFromInput,
} from '@bigwalk/shared';
import type { Game } from '../game/Game';
import type { InputFrame } from './InputManager';

/** Airtime (s) before touching down earns a landing bump; full strength at LAND_FULL. */
const LAND_MIN_AIR = 0.25;
const LAND_FULL_AIR = 1;
/** Seconds between ratchet ticks while a crank / hold control is held. */
const CRANK_TICK = 0.14;
/** Seconds of hold for a full throw (matches the power ramp below). */
const THROW_FULL = 1.1;
/** Landing faster than this (m/s downward) is a hard fall: full-strength landing rumble. */
export const HARD_FALL_VY = 11;

/**
 * Local player controller: turns semantic input into locomotion (shared physics) and sim actions.
 * No puzzle logic lives here — interactions are routed to puzzle plugins by the simulation.
 */
export class PlayerController {
  private throwHeld = 0;
  private throwItemId: string | null = null;
  private holdingFromInput = false;
  private crouchHeld = false;
  private zoomHeld = false;
  private nextHolster: 'back' | 'hip' = 'back';
  /** Rumble bookkeeping only; never feeds back into gameplay. */
  private airTime = 0;
  private peakFallVy = 0;
  private wasGrounded = true;
  private crankTimer = 0;
  private throwTicks = 0;

  constructor(private game: Game) {}

  step(f: InputFrame, dt: number): void {
    const game = this.game;
    const sim = game.sim;
    const me = game.me;
    if (!me) return;
    const pressed = (a: Parameters<typeof f.pressed.has>[0]) =>
      f.pressed.has(a);
    const released = (a: Parameters<typeof f.released.has>[0]) =>
      f.released.has(a);
    const held = (a: Parameters<typeof f.held.has>[0]) => f.held.has(a);

    // Capture before any other action this frame: simultaneous use + throw is still a pickup.
    const carriedAtFrameStart = me.carrying;
    const panel = pressed('SETTINGS') || game.hud.settings || pressed('HELP') || game.hud.help;
    const cancelled = f.cancelled || panel;
    // A menu, a scope or a disconnected pad can swallow the matching release.
    // Remember which input was a hold so touch toggles survive a device change.
    if (this.crouchHeld && (cancelled || released('CROUCH'))) {
      this.crouchHeld = false;
      game.act({ type: 'crouch', on: false });
    }
    if (this.zoomHeld && (cancelled || released('BINOCULARS_ZOOM'))) {
      this.zoomHeld = false;
      if (game.camera.zoom) {
        game.camera.zoom = false;
        game.act({ type: 'zoom', on: false });
      }
    }
    if (cancelled) {
      this.throwItemId = null;
      this.throwHeld = 0;
      this.throwTicks = 0;
      if (this.holdingFromInput) this.endHold();
      if (me.talking) game.act({ type: 'walkie', talking: false });
      if (me.pointing) game.act({ type: 'point', on: false });
      game.setHud({ throwCharge: 0 });
    }

    // Communication and menus remain available while a spotter is at a telescope.
    if (!cancelled && pressed('WALKIE_PTT') && sim.hasWalkie(me))
      game.act({
        type: 'walkie',
        talking: f.mode === 'touch' ? !me.talking : true,
      });
    if (!cancelled && released('WALKIE_PTT') && f.mode !== 'touch' && me.talking)
      game.act({ type: 'walkie', talking: false });
    if (!panel && pressed('MIC_TOGGLE')) {
      // Online, Game reports the real transition (starting / on / off) in a short toast.
      if (game.online) game.toggleMicWithToast();
      else game.toggleMicrophone?.();
    }
    if (!panel && pressed('WALKIE_CHANNEL_NEXT') && sim.hasWalkie(me))
      game.act({ type: 'walkie', channel: (me.channel % 4) + 1 });
    if (pressed('HELP')) game.setHud({ help: !game.hud.help });
    if (pressed('MUTE')) {
      game.toggleMute();
      game.toast(
        game.muted
          ? 'Listening sound off · microphone unchanged'
          : 'Listening sound on',
        '#f2c318',
        2,
      );
    }
    if (pressed('SETTINGS')) game.openSettings();

    // Releases and focus cancellation must still reach the sim while looking through a telescope.
    const left = cancelled
      ? 'down'
      : armPoseFromButtons(held('ARM_LEFT_POINT'), held('ARM_LEFT_RAISE'));
    const right = cancelled
      ? 'down'
      : armPoseFromButtons(held('ARM_RIGHT_POINT'), held('ARM_RIGHT_RAISE'));
    if ((me.leftArm ?? 'down') !== left || (me.rightArm ?? 'down') !== right)
      game.act({ type: 'arms', left, right });
    if (panel) {
      sim.movePlayer(game.localId, { moveX: 0, moveZ: 0 }, dt);
      this.trackLanding(dt, false);
      return;
    }

    // A scope exit uses this frame's interaction. The focus can still point at the eyepiece.
    const wasScoped = game.camera.scope;
    if (wasScoped) {
      if (
        Math.hypot(f.moveForward, f.moveRight) > 0.2 ||
        pressed('INTERACT') ||
        pressed('JUMP') ||
        pressed('THROW') || pressed('DROP_THROW')
      ) {
        game.camera.scope = false;
      } else {
        const look = applyLook(
          me.yaw,
          me.pitch,
          f.lookX * 0.12,
          f.lookY * 0.12,
        );
        me.yaw = look.yaw;
        me.pitch = look.pitch;
        sim.movePlayer(game.localId, { moveX: 0, moveZ: 0 }, dt);
        this.trackLanding(dt, false);
        return;
      }
    }

    // ---- Look
    const zoomScale = game.camera.zoom ? 0.32 : 1;
    const look = applyLook(
      me.yaw,
      me.pitch,
      f.lookX * zoomScale,
      f.lookY * zoomScale,
    );
    me.yaw = look.yaw;
    me.pitch = look.pitch;

    // ---- Jump / climb / dismount
    let jump = false;
    if (pressed('JUMP')) {
      if (me.ridingOn) game.act({ type: 'dismount' });
      else if (sim.climbCandidate(me)) game.act({ type: 'climb' });
      else jump = true;
    }

    // ---- Move (W = forward, D = right; see shared/math/movement.ts)
    const wish = worldMoveFromInput(me.yaw, f.moveForward, f.moveRight);
    const wasSitting = me.pose === 'sit';
    sim.movePlayer(
      game.localId,
      { moveX: wish.x, moveZ: wish.z, sprint: held('SPRINT'), jump },
      dt,
    );
    this.trackLanding(dt, true);
    // Walking off stands you up locally; the server must hear it too, or it would keep treating a
    // standing player as seated (seated slides are exempt from falls).
    if (game.online && wasSitting && me.pose !== 'sit')
      game.act({ type: 'sit', on: false });

    if (pressed('CROUCH') && (f.mode === 'touch' || held('CROUCH'))) {
      this.crouchHeld = f.mode !== 'touch';
      game.act({
        type: 'crouch',
        on: this.crouchHeld || me.pose !== 'crouch',
      });
    }
    if (pressed('KICK') && !f.cancelled) {
      game.act({ type: 'kick' });
      game.haptics?.kick();
    }

    // ---- Interact (press) / hold-to-use (cranks)
    if (!wasScoped && pressed('INTERACT')) this.beginInteract();
    if (released('INTERACT') && this.holdingFromInput) this.endHold();
    if (this.holdingFromInput) {
      this.crankTimer += dt;
      if (this.crankTimer >= CRANK_TICK) {
        this.crankTimer -= CRANK_TICK;
        game.haptics?.crankTick();
      }
    }

    // ---- Throw (hold to charge while carrying) / use
    const charging = held('THROW') || held('DROP_THROW');
    // The heavy relay ball is far too heavy to throw: it is passed hand to hand. Throw buttons set it
    // straight down with a dull thud and never charge.
    const heavyInHands = !!carriedAtFrameStart && sim.items.get(carriedAtFrameStart)?.kind === 'heavyBall';
    if (!wasScoped && (pressed('THROW') || pressed('DROP_THROW')) && !f.cancelled) {
      this.throwHeld = 0;
      this.throwTicks = 0;
      this.throwItemId = heavyInHands ? null : carriedAtFrameStart;
      if (heavyInHands && me.carrying === carriedAtFrameStart) {
        game.act({ type: 'drop' });
        game.haptics?.fail();
      } else if (!me.carrying && pressed('THROW')) this.beginInteract();
    }
    if (
      charging &&
      me.carrying === this.throwItemId &&
      this.throwItemId !== null
    ) {
      this.throwHeld += dt;
      // A subtle tick as the charge passes each third.
      const charge = Math.min(1, this.throwHeld / THROW_FULL);
      const passed = charge >= 1 ? 3 : charge >= 2 / 3 ? 2 : charge >= 1 / 3 ? 1 : 0;
      if (passed > this.throwTicks) {
        this.throwTicks = passed;
        game.haptics?.throwTick(charge);
      }
    }
    if (released('THROW') || released('DROP_THROW')) {
      if (
        this.throwItemId !== null &&
        me.carrying === this.throwItemId &&
        !f.cancelled
      ) {
        if (released('DROP_THROW') && this.throwHeld < 0.2) {
          game.act({ type: 'drop' });
          game.haptics?.drop();
        } else {
          const charge = Math.min(1, this.throwHeld / THROW_FULL);
          const aim = aimVector(me.yaw, Math.min(1.1, me.pitch + 0.18));
          game.act({ type: 'throw', dir: aim, power: 4 + charge * 11 });
          game.haptics?.throwRelease(charge);
        }
      } else if (this.holdingFromInput) this.endHold();
      this.throwHeld = 0;
      this.throwTicks = 0;
      this.throwItemId = null;
    }
    game.setHud({
      throwCharge:
        charging &&
        this.throwItemId !== null &&
        me.carrying === this.throwItemId
          ? Math.min(1, this.throwHeld / THROW_FULL)
          : 0,
    });

    if (pressed('HOLSTER')) {
      const preferred = this.nextHolster,
        other = preferred === 'back' ? 'hip' : 'back';
      const available = (slot: 'back' | 'hip') =>
        me.carrying
          ? slot === 'back'
            ? me.backpack && !me.backItem
            : me.belt && !me.hipItem
          : slot === 'back'
            ? !!me.backItem
            : !!me.hipItem;
      const slot = available(preferred) ? preferred : other;
      game.act({ type: 'holster', slot });
      this.nextHolster = slot === 'back' ? 'hip' : 'back';
    }
    if (pressed('DROP')) {
      if (me.carrying) game.haptics?.drop();
      game.act({ type: 'drop' });
    }
    if (pressed('STACK_BRACE')) game.act({ type: 'brace', on: !me.brace });
    if (pressed('SIT')) game.act({ type: 'sit', on: me.pose !== 'sit' });

    // ---- Pointing / laser
    if (pressed('LASER_AIM'))
      game.act({ type: 'point', on: f.mode === 'touch' ? !me.pointing : true });
    if (released('LASER_AIM') && f.mode !== 'touch')
      game.act({ type: 'point', on: false });

    // ---- Hand signals & flare
    (['SIGNAL_1', 'SIGNAL_2', 'SIGNAL_3', 'SIGNAL_4'] as const).forEach(
      (a, i) => {
        if (pressed(a)) game.act({ type: 'signal', count: i + 1 });
      },
    );
    if (pressed('FLARE')) game.act({ type: 'flare' });

    // ---- Binoculars: hold on keyboard, toggle elsewhere; mouse wheel also zooms.
    let zoom = game.camera.zoom;
    if (pressed('BINOCULARS_ZOOM')) {
      this.zoomHeld = f.mode === 'kbm' && held('BINOCULARS_ZOOM');
      zoom = f.mode === 'kbm' ? this.zoomHeld : !zoom;
    }
    if (f.wheel < 0) zoom = true;
    if (f.wheel > 0) zoom = false;
    if (zoom !== game.camera.zoom) {
      game.camera.zoom = zoom;
      game.act({ type: 'zoom', on: zoom });
    }

    // ---- Test bots (?bots=N only): normal play is four humans, so orders do nothing without bots.
    const hasBots = game.hud.bots > 0;
    if (pressed('BOT_ORDER') && hasBots) {
      const order = contextOrder(sim, game.localId);
      if (order) {
        game.act({ type: 'order', order });
        game.toast(orderToast(order.kind), '#f2c318', 2);
      }
    }
    if (pressed('BOT_RECALL') && hasBots) {
      game.act({ type: 'order', order: { kind: 'follow' } });
      game.toast('Everyone — follow me!', '#f2c318', 2);
    }

  }

  private beginInteract(): void {
    const game = this.game;
    const focus = game.hud.focus;
    if (focus?.interactKind === 'scope') {
      // Mounted telescopes (puzzles 04, 09): swing the view onto what the scope is trained on.
      game.camera.scope = true;
      game.camera.scopeId = focus.id;
      game.camera.zoom = false;
      const scope = game.sim.interactable(focus.id);
      const me = game.me;
      if (scope?.aim && me) {
        const t = scope.aim;
        me.yaw = Math.atan2(-(t.x - scope.x), -(t.z - scope.z));
        me.pitch = Math.atan2(
          t.y - scope.y,
          Math.hypot(t.x - scope.x, t.z - scope.z),
        );
      }
      return;
    }
    game.act({ type: 'interact', target: focus?.id ?? null });
    if (focus?.kind === 'item') game.haptics?.pickup();
    else if (focus) game.haptics?.interact();
    if (focus?.interactKind === 'hold' || focus?.interactKind === 'crank') {
      this.holdingFromInput = true;
      this.crankTimer = 0;
    }
  }

  /**
   * Landing bump after real airtime. Riding on a friend's shoulders counts as supported, so the ride
   * itself is never mistaken for a long fall. `feedback` is false while a menu or scope owns the view.
   */
  private trackLanding(dt: number, feedback: boolean): void {
    const me = this.game.me;
    if (!me) return;
    const grounded = me.grounded || !!me.ridingOn;
    if (!grounded) {
      this.airTime += dt;
      this.peakFallVy = Math.max(this.peakFallVy, -me.vy);
    } else {
      if (!this.wasGrounded && feedback) {
        // A hard fall always lands with the full thump, however short the drop felt.
        if (this.peakFallVy > HARD_FALL_VY) this.game.haptics?.land(1);
        else if (this.airTime > LAND_MIN_AIR)
          this.game.haptics?.land(Math.min(1, (this.airTime - LAND_MIN_AIR) / (LAND_FULL_AIR - LAND_MIN_AIR)));
      }
      this.airTime = 0;
      this.peakFallVy = 0;
    }
    this.wasGrounded = grounded;
  }

  private endHold(): void {
    this.holdingFromInput = false;
    this.game.act({ type: 'holdEnd' });
  }
}

function orderToast(kind: string): string {
  switch (kind) {
    case 'hold':
      return 'Hold that for me!';
    case 'use':
      return 'Press that!';
    case 'fetch':
      return 'Grab that for me!';
    case 'brace':
      return 'Stand there and brace!';
    case 'climb':
      return 'Climb up on my shoulders!';
    default:
      return 'Follow me!';
  }
}
