import { afterEach, describe, expect, it, vi } from 'vitest';
import { GOURD_COLORS, lookAt, WALK_SPEED, type GleanHqState, type SimAction } from '@bigwalk/shared';
import { MAX_STEP, MAX_STEPS, NO_EDGES, planFrame, restFrame, runFrame, type FrameWorld } from '../src/core/frameSteps';
import type { InputFrame } from '../src/core/InputManager';
import type { ActionName } from '../src/core/inputLogic';
import { PlayerController } from '../src/core/PlayerController';
import { Game } from '../src/game/Game';
import type { Net } from '../src/game/net';

/**
 * Frame pacing: bounded equal substeps keep the local player, throws and the stick in real time below
 * 30 FPS while edges and look deltas still apply exactly once; the HUD store only notifies on real changes.
 */

afterEach(() => vi.unstubAllGlobals());

const frame = (patch: Partial<InputFrame> = {}): InputFrame => ({
  mode: 'kbm', moveForward: 0, moveRight: 0, lookX: 0, lookY: 0, wheel: 0,
  held: new Set(), pressed: new Set(), released: new Set(), ...patch,
});

/** A real game and controller, driven exactly as GameLoop drives them. */
function rig(online = false) {
  const game = new Game({ online, name: 'test', bots: 0 });
  if (online) game.sim.addPlayer(game.localId);
  const controller = new PlayerController(game);
  const acts: SimAction[] = [];
  const act = game.act.bind(game);
  game.act = (a) => {
    acts.push(a);
    act(a);
  };
  const run = (rawDt: number, frames = 1) => {
    for (let i = 0; i < frames; i++) runFrame(game, controller, rawDt);
  };
  return { game, controller, me: game.me!, acts, run };
}

describe('planFrame', () => {
  it.each([
    // rawDt, n, h, simDt
    [1 / 144, 1, 1 / 144, 1 / 144],
    [1 / 60, 1, 1 / 60, 1 / 60],
    [0.025, 1, 0.025, 0.025],
    [1 / 30, 1, 1 / 30, 1 / 30],
    [0.0346, 2, 0.0173, 0.0346],
    [0.05, 2, 0.025, 0.05],
    [0.1, 3, 0.1 / 3, 0.1],
    [0.2, 6, 0.2 / 6, 0.2],
    [0.5, 6, 0.2 / 6, 0.2],
    [5, 6, 0.2 / 6, 0.2],
  ])('rawDt %s -> %s substeps', (rawDt, n, h, simDt) => {
    const plan = planFrame(rawDt);
    expect(plan.n).toBe(n);
    expect(plan.h).toBeCloseTo(h, 12);
    expect(plan.simDt).toBeCloseTo(simDt, 12);
    expect(plan.real).toBe(rawDt);
    expect(plan.h).toBeLessThanOrEqual(MAX_STEP + 1e-12);
    expect(plan.h * plan.n).toBeCloseTo(plan.simDt, 12);
  });

  it.each([0, -0.016, Number.NaN, Number.POSITIVE_INFINITY])('rawDt %s is a single empty step', (rawDt) => {
    expect(planFrame(rawDt)).toEqual({ real: 0, simDt: 0, n: 1, h: 0 });
  });

  it('never exceeds the tunnelling-safe step or the stall cap', () => {
    expect(MAX_STEP).toBeLessThanOrEqual(0.05);
    for (let ms = 1; ms <= 1000; ms++) {
      const p = planFrame(ms / 1000);
      expect(p.n).toBeLessThanOrEqual(MAX_STEPS);
      expect(p.h).toBeLessThanOrEqual(MAX_STEP + 1e-12);
      expect(p.simDt).toBeLessThanOrEqual(MAX_STEP * MAX_STEPS + 1e-12);
    }
  });
});

describe('rest frame', () => {
  it('continues held state and drops every one-shot input', () => {
    const held = new Set<ActionName>(['SPRINT', 'THROW']);
    const f = frame({ mode: 'touch', moveForward: 0.6, moveRight: -0.3, lookX: 0.2, lookY: -0.1, wheel: -1, held, pressed: new Set(['JUMP']), released: new Set(['SIT']), cancelled: true });
    const rest = restFrame(f);
    expect(rest).toEqual({ mode: 'touch', moveForward: 0.6, moveRight: -0.3, lookX: 0, lookY: 0, wheel: 0, held, pressed: NO_EDGES, released: NO_EDGES, cancelled: false });
    expect(rest.held).toBe(held);
    expect(NO_EDGES.size).toBe(0);
    expect(Object.isFrozen(NO_EDGES)).toBe(true);
  });

  it('at 30 FPS or better a frame is exactly one step of the polled frame', () => {
    const log: string[] = [];
    const f = frame({ lookX: 0.2, pressed: new Set(['JUMP']) });
    const seen: InputFrame[] = [];
    const world: FrameWorld = {
      input: { poll: (dt) => { log.push(`poll ${dt}`); return f; } },
      simStep: (h) => log.push(`sim ${h}`),
      endFrame: (simDt, real) => log.push(`end ${simDt} ${real}`),
    };
    runFrame(world, { step: (g, dt) => { seen.push(g); log.push(`step ${dt}`); } }, 1 / 60);
    expect(log).toEqual([`poll ${1 / 60}`, `step ${1 / 60}`, `sim ${1 / 60}`, `end ${1 / 60} ${1 / 60}`]);
    expect(seen[0]).toBe(f);
  });

  it('a slow frame polls once, interleaves step and tick, and ends once', () => {
    const log: string[] = [];
    const f = frame({ lookX: 0.2, pressed: new Set(['JUMP']) });
    const seen: InputFrame[] = [];
    const world: FrameWorld = {
      input: { poll: (dt) => { log.push(`poll ${dt.toFixed(3)}`); return f; } },
      simStep: (h) => log.push(`sim ${h.toFixed(4)}`),
      endFrame: (simDt, real) => log.push(`end ${simDt.toFixed(3)} ${real.toFixed(3)}`),
    };
    runFrame(world, { step: (g, dt) => { seen.push(g); log.push(`step ${dt.toFixed(4)}`); } }, 0.5);
    expect(log).toEqual(['poll 0.200', ...Array.from({ length: 6 }, () => ['step 0.0333', 'sim 0.0333']).flat(), 'end 0.200 0.500']);
    expect(seen[0]).toBe(f);
    expect(new Set(seen.slice(1)).size).toBe(1);
    expect(seen[1]).toMatchObject({ lookX: 0, pressed: NO_EDGES, released: NO_EDGES, cancelled: false });
  });
});

describe('substeps keep real time and fire edges once', () => {
  it.each([0.2, 0.1, 1 / 60, 1 / 144])('holding forward for 1 s at rawDt %s walks the full distance', (rawDt) => {
    const { game, me, run } = rig();
    const x0 = me.x;
    const z0 = me.z;
    me.yaw = 0;
    game.input.setVirtualStick(0, -1);
    run(rawDt, Math.round(1 / rawDt));
    // At rawDt 0.1 the old 1/20 clamp walked half of this.
    expect(Math.hypot(me.x - x0, me.z - z0)).toBeCloseTo(WALK_SPEED, 1);
    expect(me.z).toBeLessThan(z0); // W at yaw 0 is -Z
  });

  it('every pressed toggle of a 5 FPS touch frame fires exactly once', () => {
    const { game, me, acts, run } = rig();
    const walkie = game.sim.spawnItem({ kind: 'walkie', x: me.x, y: me.y + 1, z: me.z });
    game.sim.giveItem(walkie.id, me.id);
    const buttons: ActionName[] = ['SIT', 'CROUCH', 'WALKIE_PTT', 'HOLSTER', 'FLARE'];
    for (const a of buttons) game.input.virtualButton(a, true);
    run(0.2);
    const count = (type: SimAction['type']) => acts.filter((a) => a.type === type).length;
    for (const type of ['sit', 'crouch', 'walkie', 'holster', 'flare'] as const) expect(count(type)).toBe(1);
    expect(game.hud.help).toBe(false);
    expect(me.talking).toBe(true); // a double toggle would have switched the radio straight back off
    for (const a of buttons) game.input.virtualButton(a, false);
    run(0.2);
    for (const type of ['sit', 'crouch', 'walkie', 'holster', 'flare'] as const) expect(count(type)).toBe(1);
    expect(game.hud.help).toBe(false);
  });

  it('opening Help in a 5 FPS touch frame owns the frame and blocks world actions', () => {
    const { game, acts, run } = rig();
    const buttons: ActionName[] = ['SIT', 'CROUCH', 'WALKIE_PTT', 'HELP', 'HOLSTER', 'FLARE'];
    for (const a of buttons) game.input.virtualButton(a, true);
    run(0.2);
    expect(game.hud.help).toBe(true);
    for (const a of buttons) game.input.virtualButton(a, false);
    run(0.2);
    expect(game.hud.help).toBe(true);
    expect(acts.filter(a => ['sit', 'crouch', 'walkie', 'holster', 'flare'].includes(a.type))).toEqual([]);
  });

  it('a held keyboard crouch sends one press and one release across slow frames', () => {
    const { game, acts, run } = rig();
    game.input.press('CROUCH', 'key:ControlLeft');
    run(0.2, 3);
    game.input.release('CROUCH', 'key:ControlLeft');
    run(0.2, 2);
    expect(acts.filter((a) => a.type === 'crouch')).toEqual([{ type: 'crouch', on: true }, { type: 'crouch', on: false }]);
  });

  it('a jump pressed in a 5 FPS frame jumps once and is not kept pending', () => {
    const { game, me, run } = rig();
    run(1 / 60, 3);
    expect(me.grounded).toBe(true);
    const jumps: number[] = [];
    let steps = 0;
    const move = game.sim.movePlayer.bind(game.sim);
    game.sim.movePlayer = (id, intent, dt) => {
      if (id === game.localId) {
        steps++;
        if (intent.jump) jumps.push(dt);
      }
      move(id, intent, dt);
    };
    game.input.press('JUMP', 'key:Space');
    run(0.2);
    expect(steps).toBe(6);
    expect(jumps).toHaveLength(1);
    expect(me.grounded).toBe(false);
    expect(me.vy).toBeGreaterThan(0);
    run(0.2, 5); // still held: no edge, no second jump after landing
    expect(jumps).toHaveLength(1);
  });

  it('a look delta turns the same amount at 144 FPS and 5 FPS', () => {
    const turn = (rawDt: number) => {
      const { game, me, run } = rig();
      const yaw = me.yaw;
      game.input.addVirtualLook(40, -12);
      run(rawDt);
      return me.yaw - yaw;
    };
    const once = turn(1 / 144);
    expect(Math.abs(once)).toBeGreaterThan(0.01);
    expect(turn(0.2)).toBeCloseTo(once, 12);
  });

  it('the right stick turns in real time at 5 FPS', () => {
    vi.stubGlobal('navigator', { maxTouchPoints: 0, getGamepads: () => [{ connected: true, buttons: [], axes: [0, 0, 0.8, 0] }] });
    const turn = (rawDt: number, frames: number) => {
      const { me, run } = rig();
      const yaw = me.yaw;
      run(rawDt, frames);
      return me.yaw - yaw;
    };
    const smooth = turn(1 / 60, 36);
    expect(Math.abs(smooth)).toBeGreaterThan(0.3);
    expect(turn(0.2, 3)).toBeCloseTo(smooth, 9);
  });

  it('a throw charges in real time at 5 FPS', () => {
    const { game, me, acts, run } = rig();
    const item = game.sim.spawnItem({ kind: 'bulb', x: me.x, y: me.y + 1, z: me.z });
    game.sim.giveItem(item.id, me.id);
    game.input.press('THROW', 'key:KeyF');
    run(0.2, 5);
    // 1 s of real time (the old clamp charged 0.25 s); tolerant of a 1/40 display quantisation.
    expect(Math.abs(game.hud.throwCharge - 1 / 1.1)).toBeLessThanOrEqual(1 / 40);
    run(0.2);
    expect(game.hud.throwCharge).toBe(1);
    game.input.release('THROW', 'key:KeyF');
    run(0.2);
    expect(acts.filter((a) => a.type === 'throw')).toEqual([expect.objectContaining({ power: 15 })]);
  });

  it('settings opened in the first substep keep the later substeps still', () => {
    const { game, me, run } = rig();
    game.input.setVirtualStick(0, -1);
    const x = me.x;
    const z = me.z;
    game.input.press('SETTINGS', 'key:KeyO');
    run(0.2);
    expect(game.hud.settings).toBe(true);
    expect(Math.hypot(me.x - x, me.z - z)).toBe(0);
  });
});

describe('transform cadence on real time', () => {
  /** Transform sends in each frame of an online game at a fixed frame rate. */
  const sendsPerFrame = (fps: number, seconds: number) => {
    const { game, controller } = rig(true);
    let sends = 0;
    game.attachNet({ send: (type: string) => { if (type === 'tf') sends++; } } as unknown as Net);
    const perFrame: number[] = [];
    for (let i = 0; i < Math.round(fps * seconds); i++) {
      const before = sends;
      runFrame(game, controller, 1 / fps);
      perFrame.push(sends - before);
    }
    return perFrame;
  };

  it.each([20, 30, 60, 75, 120, 144, 240])('%s FPS averages 20 Hz, at most once per frame', (fps) => {
    const perFrame = sendsPerFrame(fps, 10);
    expect(Math.max(...perFrame)).toBe(1);
    const total = perFrame.reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThanOrEqual(199);
    expect(total).toBeLessThanOrEqual(201);
  });

  it.each([5, 10])('%s FPS sends once every frame (the most one frame allows)', (fps) => {
    expect(sendsPerFrame(fps, 10).every((n) => n === 1)).toBe(true);
  });

  it('an action flushes the pose first and restarts the interval', () => {
    const { game, controller } = rig(true);
    const sent: string[] = [];
    game.attachNet({ send: (type: string) => sent.push(type) } as unknown as Net);
    runFrame(game, controller, 0.04);
    expect(sent).toEqual([]);
    game.act({ type: 'zoom', on: true });
    expect(sent).toEqual(['tf', 'act']);
    runFrame(game, controller, 0.04);
    expect(sent).toEqual(['tf', 'act']);
    runFrame(game, controller, 0.02);
    expect(sent).toEqual(['tf', 'act', 'tf']);
  });
});

describe('HUD store notifies only on real changes', () => {
  it('updates a placement hint without making the carrier move the reticle', () => {
    const { game, me } = rig();
    const sim = game.sim, pot = sim.interactable('hub:pot:3')!, button = sim.interactable('hub:btn:3')!;
    Object.assign(me, { x: pot.x + 1.25, y: pot.y - 1.15, z: pot.z });
    Object.assign(me, lookAt(me, pot));
    const helper = sim.addPlayer('helper', { x: button.x + 1, z: button.z });
    const item = sim.spawnItem({ kind: 'gourd', color: GOURD_COLORS.starter, x: me.x, y: me.y + 1, z: me.z });
    expect(sim.giveItem(item.id, me.id)).toBe(true);
    game.update(0.05);
    expect(game.hud.focus).toMatchObject({ id: pot.id, hint: 'A teammate must hold the button' });
    sim.act(helper.id, { type: 'interact', target: button.id });
    game.update(0.05);
    expect(game.hud.focus?.id).toBe(pot.id);
    expect(game.hud.focus?.hint).toBeUndefined();
    sim.act(helper.id, { type: 'holdEnd' });
    game.update(0.05);
    expect(game.hud.focus?.hint).toBe('A teammate must hold the button');
  });

  it('focus: once when a target appears, never while it stays focused, once when the id changes', () => {
    const { game, me } = rig();
    me.yaw = 0;
    me.pitch = 0;
    for (let i = 0; i < 3; i++) game.update(1 / 60);
    let notes = 0;
    game.subscribeHud(() => notes++);
    for (let i = 0; i < 10; i++) game.update(1 / 60);
    expect(notes).toBe(0);

    const a = game.sim.spawnItem({ kind: 'bulb', x: me.x, y: me.y + 1.6, z: me.z - 1, resting: true });
    const b = game.sim.spawnItem({ kind: 'bulb', x: me.x + 0.5, y: me.y + 1.6, z: me.z - 1, resting: true });
    game.update(1 / 60);
    expect(game.hud.focus?.id).toBe(`item:${a.id}`);
    expect(notes).toBe(1);
    const focus = game.hud.focus;
    for (let i = 0; i < 30; i++) {
      a.y += 0.002; // a settling item: new coordinates every frame, same target and prompt
      game.update(1 / 60);
    }
    expect(game.hud.focus).toBe(focus);
    expect(notes).toBe(1);

    a.x += 10; // out of reach: the neighbour with the same verb takes over
    game.update(1 / 60);
    expect(game.hud.focus?.id).toBe(`item:${b.id}`);
    expect(game.hud.focus?.verb).toBe(focus?.verb);
    expect(notes).toBe(2);
  });

  it('distinguishes an available boost from carrying a teammate, including after a disconnect', () => {
    const { game, me } = rig();
    const other = game.sim.addPlayer('climber', { x: me.x + 1.2, z: me.z });
    game.sim.act(other.id, { type: 'brace', on: true });
    game.update(1 / 60);
    expect(game.hud.stack).toBe('climb');
    game.sim.act(other.id, { type: 'brace', on: false });
    game.act({ type: 'brace', on: true });
    game.update(1 / 60);
    expect(game.hud.stack).toBe('ready');
    game.sim.act(other.id, { type: 'climb' });
    game.update(1 / 60);
    expect(game.hud.stack).toBe('carrying');
    game.sim.removePlayer(other.id);
    game.update(1 / 60);
    expect(game.hud.stack).toBe('ready');
    game.act({ type: 'brace', on: false });
    game.update(1 / 60);
    expect(game.hud.stack).toBe(null);
  });

  it('equipped follows a backpack or belt', () => {
    const { game, me } = rig();
    game.update(1 / 60);
    expect(game.hud.equipped).toBe(false);
    let notes = 0;
    game.subscribeHud(() => notes++);
    me.backpack = true;
    game.update(1 / 60);
    expect(game.hud.equipped).toBe(true);
    expect(notes).toBe(1);
    me.backpack = false;
    me.belt = true;
    game.update(1 / 60);
    expect(notes).toBe(1);
    me.belt = false;
    game.update(1 / 60);
    expect(game.hud.equipped).toBe(false);
    expect(notes).toBe(2);
  });

  it('toasts expire on wall-clock time and keep their array until one does', () => {
    const { game } = rig();
    game.toast('hello', undefined, 1);
    const toasts = game.hud.toasts;
    game.endFrame(0.2, 0.5);
    expect(game.hud.toasts).toBe(toasts);
    game.endFrame(0.2, 0.6); // 1.1 s of real time although only 0.4 s was simulated
    expect(game.hud.toasts).toEqual([]);
  });

  it('keeps the dialogue object while the same line is showing', () => {
    const { game, me } = rig();
    const kiosk = game.sim.interactable('hq:kiosk')!;
    me.x = kiosk.x + 1;
    me.z = kiosk.z;
    const state = game.sim.puzzles.get('glean-hq')!.state as GleanHqState;
    const at = game.sim.time;
    state.talks = { [game.localId]: { npc: -1, text: 'Hello', by: game.localId, at } };
    game.endFrame(0, 1 / 60);
    const shown = game.hud.dialogue;
    expect(shown).toMatchObject({ kiosk: true, text: 'Hello' });
    let notes = 0;
    game.subscribeHud(() => notes++);
    game.endFrame(0, 1 / 60);
    expect(game.hud.dialogue).toBe(shown);
    expect(notes).toBe(0);
    state.talks[game.localId] = { npc: -1, text: 'Again', by: game.localId, at: at + 1 };
    game.endFrame(0, 1 / 60);
    expect(game.hud.dialogue).toMatchObject({ text: 'Again' });
    game.sim.time = at + 11;
    game.endFrame(0, 1 / 60);
    expect(game.hud.dialogue).toBeNull();
  });

  it('bumps the structure version only when the player or item set changes', () => {
    const { game, me } = rig();
    game.update(1 / 60);
    const v = game.structVersion;
    let notes = 0;
    game.subscribeStruct(() => notes++);
    game.update(1 / 60);
    expect(game.structVersion).toBe(v);
    const extra = game.sim.spawnItem({ kind: 'bulb', x: me.x + 3, y: me.y + 0.3, z: me.z, resting: true });
    game.update(1 / 60);
    expect(game.structVersion).toBe(v + 1);
    game.update(1 / 60);
    game.sim.items.delete(extra.id);
    game.update(1 / 60);
    expect(game.structVersion).toBe(v + 2);
    // Same ids in a new order (a removed and re-added entry moves to the end) still counts, as before.
    const [firstId, first] = game.sim.items.entries().next().value!;
    game.sim.items.delete(firstId);
    game.sim.items.set(firstId, first);
    game.update(1 / 60);
    expect(game.structVersion).toBe(v + 3);
    game.sim.addPlayer('friend');
    game.update(1 / 60);
    expect(game.structVersion).toBe(v + 4);
    expect(notes).toBe(4);
  });

  it('update(dt) is still one step of simulated and wall-clock time', () => {
    const { game } = rig();
    const t = game.sim.time;
    game.toast('x', undefined, 0.05);
    game.update(0.04);
    expect(game.sim.time).toBeCloseTo(t + 0.04, 12);
    expect(game.hud.toasts).toHaveLength(1);
    expect(game.dayPhase).toBeCloseTo((t + 0.04) / 900, 12);
    game.update(0.02);
    expect(game.hud.toasts).toHaveLength(0);
  });
});
