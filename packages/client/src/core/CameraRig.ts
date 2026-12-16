import * as THREE from 'three';
import { aimVector, basisFromYaw, postureDrop } from '@bigwalk/shared';
import type { Game } from '../game/Game';
import { PlayerStackManager } from '../character/PlayerStackManager';

// ------------------------------------------------------------- fall / landing / slip feel (pure, unit tested)

/** Landing faster than this (m/s downward) compresses the view. */
export const LAND_DIP_VY = 2.5;
/** Landing faster than this (m/s downward) is a hard fall: a stumble with a roll. */
export const HARD_FALL_VY = 11;
/** How long a hard-fall stumble takes to recover (s). */
export const STUMBLE_SECONDS = 0.65;
/** Slip speed (m/s) on steep ground above which the view leans and judders. */
export const SLIP_FEEL_SPEED = 0.6;

export interface CameraFeel {
  init: boolean;
  wasGrounded: boolean;
  /** Fastest downward speed (m/s, positive) of the current airtime. */
  peakFallVy: number;
  /** Vertical landing compression (m, negative = down) and its velocity. */
  landDip: number;
  landVel: number;
  /** Camera roll (rad) and its spin rate. */
  rollTilt: number;
  rollVel: number;
  /** Last server fall-impact stamp seen (`fallImpactAt`), so each impact stumbles once. */
  lastFallImpactAt: number | null;
  /** Seconds left of the current stumble (0 = none). */
  stumbleTimer: number;
  /** Which way the next stumble rolls (alternates so repeated falls do not all lean one way). */
  stumbleSide: 1 | -1;
  /** Slip judder phase. */
  slipPhase: number;
  slipAmount: number;
  tp: number;
}

export function createCameraFeel(): CameraFeel {
  return {
    init: false, wasGrounded: true, peakFallVy: 0, landDip: 0, landVel: 0, rollTilt: 0, rollVel: 0,
    lastFallImpactAt: null, stumbleTimer: 0, stumbleSide: 1, slipPhase: 0, slipAmount: 0, tp: 0,
  };
}

/** What the camera needs to know about the body this frame. */
export interface CameraFeelInput {
  /** On the ground or riding someone's shoulders. */
  grounded: boolean;
  vy: number;
  /** Slip velocity on steep ground (m/s, world X/Z). */
  slipX: number;
  slipZ: number;
  /** Seated slides are deliberate: no slip feel. */
  sitting: boolean;
  /** Camera right vector (world X/Z), to roll the view down the slope. */
  rightX: number;
  rightZ: number;
  /** Server stamp of the last hard fall impact, when the room sends one. */
  fallImpactAt?: number;
  /** Teleport counter: a respawn or snap is never a landing. */
  tp: number;
}

/**
 * Damped spring toward `target` (natural frequency `omega` rad/s, damping ratio `zeta`). Substepped
 * semi-implicit Euler, so it stays stable at 4 FPS. Returns [x, v].
 */
export function stepSpring(x: number, v: number, target: number, omega: number, zeta: number, dt: number): [number, number] {
  if (!(dt > 0)) return [x, v];
  const n = Math.max(1, Math.ceil(dt / (1 / 120)));
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    v += (-(x - target) * omega * omega - 2 * zeta * omega * v) * h;
    x += v * h;
  }
  return [x, v];
}

/** 0..1..0 bell of a stumble that started STUMBLE_SECONDS - timer ago: a fast dip, a slow recovery. */
export function stumbleEnvelope(timer: number): number {
  if (!(timer > 0)) return 0;
  const p = 1 - Math.min(1, timer / STUMBLE_SECONDS);
  return Math.sin(Math.PI * Math.sqrt(p)) * (1 - p * 0.3);
}

/** One frame of fall / landing / slip feel. Returns which events fired, for tests and haptics. */
export function stepCameraFeel(s: CameraFeel, dt: number, b: CameraFeelInput): { landed: boolean; hardFall: boolean } {
  let landed = false;
  let hardFall = false;
  const fresh = !s.init;
  if (fresh || b.tp !== s.tp) {
    // A join, respawn or teleport resets the airtime instead of slamming the view.
    s.init = true;
    s.tp = b.tp;
    s.wasGrounded = b.grounded;
    s.peakFallVy = 0;
    if (fresh) s.lastFallImpactAt = b.fallImpactAt ?? null;
  }
  if (!b.grounded) s.peakFallVy = Math.max(s.peakFallVy, -b.vy);
  else if (!s.wasGrounded) {
    if (s.peakFallVy > LAND_DIP_VY) {
      landed = true;
      // Downward kick proportional to the impact; the spring brings it back up.
      s.landVel -= Math.min(4.5, (s.peakFallVy - LAND_DIP_VY) * 0.22 + 0.5);
    }
    if (s.peakFallVy > HARD_FALL_VY) hardFall = true;
    s.peakFallVy = 0;
  }
  s.wasGrounded = b.grounded;
  if (typeof b.fallImpactAt === 'number' && Number.isFinite(b.fallImpactAt)) {
    if (s.lastFallImpactAt === null || b.fallImpactAt > s.lastFallImpactAt) {
      // A late server stamp for the landing that already stumbled locally does not stumble twice.
      if (!hardFall && STUMBLE_SECONDS - s.stumbleTimer > 0.5) hardFall = true;
      s.lastFallImpactAt = b.fallImpactAt;
    }
  }
  if (hardFall) {
    s.stumbleTimer = STUMBLE_SECONDS;
    s.stumbleSide = s.stumbleSide === 1 ? -1 : 1;
    s.landVel -= 1.2;
    s.rollVel += s.stumbleSide * 1.6;
  }
  s.stumbleTimer = Math.max(0, s.stumbleTimer - dt);

  // Sliding down a steep face: lean toward the downhill side and judder with the slide speed.
  const slip = Math.hypot(b.slipX, b.slipZ);
  const slipping = !b.sitting && slip > SLIP_FEEL_SPEED;
  const slipTarget = slipping ? Math.min(1, (slip - SLIP_FEEL_SPEED) / 3) : 0;
  s.slipAmount += (slipTarget - s.slipAmount) * (1 - Math.exp(-dt * 8));
  s.slipPhase += dt * (10 + slip * 3);
  const lateral = slipping ? (b.slipX * b.rightX + b.slipZ * b.rightZ) / slip : 0;
  const rollTarget = -lateral * 0.07 * s.slipAmount;

  [s.landDip, s.landVel] = stepSpring(s.landDip, s.landVel, 0, 13, 0.55, dt);
  [s.rollTilt, s.rollVel] = stepSpring(s.rollTilt, s.rollVel, rollTarget, 9, 0.75, dt);
  return { landed, hardFall };
}

/**
 * The view offsets this feel adds. `steady` (binoculars or a mounted telescope) is always exactly
 * zero: optics never dip, tilt or judder.
 */
export function cameraFeelOffsets(s: CameraFeel, steady: boolean): { dy: number; pitch: number; roll: number } {
  if (steady) return { dy: 0, pitch: 0, roll: 0 };
  const e = stumbleEnvelope(s.stumbleTimer);
  const judder = Math.sin(s.slipPhase) * 0.012 * s.slipAmount;
  return {
    dy: THREE.MathUtils.clamp(s.landDip, -0.45, 0.2) - e * 0.16 + judder,
    pitch: -e * 0.14 + Math.sin(s.slipPhase * 0.5) * 0.008 * s.slipAmount,
    roll: THREE.MathUtils.clamp(s.rollTilt, -0.3, 0.3),
  };
}

/**
 * First-person-only camera: a tactile view from the head (your own body, legs and ball hands visible
 * when you look down), binocular zoom and the mounted telescope views (Puzzles 04 and 09). There is
 * deliberately no third-person mode.
 */
export class CameraRig {
  private pos = new THREE.Vector3();
  private bob = 0;
  readonly feel = createCameraFeel();

  constructor(private game: Game) {}

  /** Vertical field of view from the player's look settings (degrees). */
  get baseFov(): number {
    return this.game.input.fov;
  }

  update(cam: THREE.PerspectiveCamera, dt: number): void {
    const game = this.game;
    const me = game.me;
    if (!me) return;
    const level = game.sim.stackLevel(me);
    const sink = level * PlayerStackManager.riderSink;
    const eyeY = me.y - sink + (1.98 - postureDrop(me));
    const aim = aimVector(me.yaw, me.pitch);
    const b = basisFromYaw(me.yaw);
    let fov = this.baseFov;
    const steady = game.camera.scope || game.camera.zoom;
    stepCameraFeel(this.feel, Math.min(dt, 0.25), {
      grounded: me.grounded || !!me.ridingOn,
      vy: me.vy,
      slipX: me.slipX ?? 0,
      slipZ: me.slipZ ?? 0,
      sitting: me.pose === 'sit' || !!me.ridingOn,
      rightX: b.rightX,
      rightZ: b.rightZ,
      fallImpactAt: (me as { fallImpactAt?: number }).fallImpactAt,
      tp: me.tp ?? 0,
    });
    const fx = cameraFeelOffsets(this.feel, steady);

    if (game.camera.scope) {
      const scope = game.sim.interactable(game.camera.scopeId);
      if (scope) {
        this.pos.set(scope.x + aim.x * 0.95, scope.y + aim.y * 0.95, scope.z + aim.z * 0.95);
        fov = scope.fov ?? 9;
      }
    } else {
      const moving = me.speed > 0.4 && me.grounded && !me.ridingOn;
      this.bob += dt * (moving ? 6 + me.speed * 1.2 : 0);
      // Binoculars stay perfectly steady: no stride bob either.
      const bobY = moving && !steady ? Math.abs(Math.sin(this.bob)) * 0.045 : 0;
      // Lean the eye out over the belly when looking down so you can see your own legs and feet.
      const lean = 0.16 + Math.max(0, -me.pitch - 0.3) * 0.5;
      this.pos.set(me.x + b.forwardX * lean, eyeY + bobY + fx.dy - Math.max(0, -me.pitch - 0.3) * 0.12, me.z + b.forwardZ * lean);
      if (game.camera.zoom) fov = 20;
    }

    cam.position.copy(this.pos);
    cam.rotation.order = 'YXZ';
    cam.rotation.set(me.pitch + fx.pitch, me.yaw, fx.roll);
    const nf = cam.fov + (fov - cam.fov) * Math.min(1, dt * 10);
    if (Math.abs(nf - cam.fov) > 0.01) {
      cam.fov = nf;
      cam.updateProjectionMatrix();
    }
    cam.near = 0.06;
  }
}
