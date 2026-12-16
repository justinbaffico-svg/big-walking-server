import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorldSim, type ItemState, type SimAction } from '@bigwalk/shared';
import {
  BOUNCE_SQUASH_SECONDS,
  ROLLING_ITEMS,
  bounceSquashScale,
  isItemImpact,
  stepItemRollQuaternion,
  stepItemTumble,
  type TumbleState,
} from '../src/items/Items';
import {
  CameraRig,
  HARD_FALL_VY,
  STUMBLE_SECONDS,
  cameraFeelOffsets,
  createCameraFeel,
  stepCameraFeel,
  stepSpring,
  type CameraFeelInput,
} from '../src/core/CameraRig';
import { AVATAR_STUMBLE_SECONDS, avatarStumble } from '../src/character/BigWalkAvatar';
import { InputManager, safeGamepads, type InputFrame } from '../src/core/InputManager';
import { PlayerController } from '../src/core/PlayerController';
import { HAPTIC_MIN_GAP_MS, Haptics } from '../src/core/haptics';
import type { ActionName } from '../src/core/inputLogic';
import { defaultServerUrl } from '../src/game/net';
import { Game, HAPTIC_SFX_RADIUS, HAPTIC_SOLVE_RADIUS, hapticEventNear } from '../src/game/Game';
import { keyCutterBoothLayout } from '../src/puzzles/contraptions';

afterEach(() => vi.unstubAllGlobals());

// Items and the booth module paint canvas textures at import time: give them a headless canvas.
vi.hoisted(() => {
  const ctx = new Proxy({} as Record<PropertyKey, unknown>, {
    get: (t, k) => (k in t ? t[k] : k === 'createLinearGradient' || k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : k === 'measureText' ? () => ({ width: 0 }) : () => {}),
    set: (t, k, v) => ((t[k] = v), true),
  });
  (globalThis as { document?: unknown }).document ??= {
    createElement: () => ({ width: 300, height: 150, style: {}, dataset: {}, getContext: () => ctx }),
  };
});

const UP = new THREE.Vector3(0, 1, 0);

// ------------------------------------------------------------- item rolling, tumbling, squash

describe('item rolling without slipping', () => {
  it('turns by distance / radius about cross(UP, motion)', () => {
    for (const [dx, dz] of [[1, 0], [0, -1], [0.6, 0.8], [-0.3, 0.2]]) {
      const r = 0.5;
      const q = new THREE.Quaternion();
      stepItemRollQuaternion(q, dx * 0.4, dz * 0.4, r);
      const dist = Math.hypot(dx, dz) * 0.4;
      expect(q.angleTo(new THREE.Quaternion())).toBeCloseTo(dist / r, 6);
      // Axis from the quaternion: perpendicular to UP and to the direction of travel.
      const axis = new THREE.Vector3(q.x, q.y, q.z).normalize();
      expect(axis.dot(UP)).toBeCloseTo(0, 9);
      expect(axis.dot(new THREE.Vector3(dx, 0, dz).normalize())).toBeCloseTo(0, 9);
      expect(axis.dot(UP.clone().cross(new THREE.Vector3(dx, 0, dz)).normalize())).toBeCloseTo(1, 9);
    }
  });

  it('rolls forward: the top of the ball moves the way it travels, and one circumference is one full turn', () => {
    const r = 0.5; // heavyBall
    const q = new THREE.Quaternion();
    stepItemRollQuaternion(q, 0.2, 0, r);
    const top = new THREE.Vector3(0, r, 0).applyQuaternion(q);
    expect(top.x).toBeGreaterThan(0);
    // Many small steps adding up to 2πr (a real frame-by-frame roll) come back to the start.
    const full = new THREE.Quaternion();
    const steps = 400;
    for (let i = 0; i < steps; i++) stepItemRollQuaternion(full, (2 * Math.PI * r) / steps, 0, r);
    expect(full.angleTo(new THREE.Quaternion())).toBeLessThan(1e-6);
    // Half a circumference turns the white equator band end over end (180°).
    const half = new THREE.Quaternion();
    for (let i = 0; i < steps; i++) stepItemRollQuaternion(half, (Math.PI * r) / steps, 0, r);
    expect(half.angleTo(new THREE.Quaternion())).toBeCloseTo(Math.PI, 5);
  });

  it('ignores zero motion, a non-positive radius and non-finite input', () => {
    const q = new THREE.Quaternion(0.1, 0.2, 0.3, 0.9).normalize();
    const before = q.clone();
    stepItemRollQuaternion(q, 0, 0, 0.5);
    stepItemRollQuaternion(q, 1, 0, 0);
    stepItemRollQuaternion(q, Number.NaN, 0, 0.5);
    expect(q.equals(before)).toBe(true);
  });

  it('round items roll; props tumble', () => {
    for (const k of ['heavyBall', 'gourd', 'bulb', 'timer'] as ItemState['kind'][]) expect(ROLLING_ITEMS.has(k)).toBe(true);
    for (const k of ['walkie', 'tablet', 'kettle', 'speaker', 'backpack', 'belt', 'map', 'compass', 'key', 'keyBlank', 'goldenHead'] as ItemState['kind'][])
      expect(ROLLING_ITEMS.has(k)).toBe(false);
  });
});

describe('prop tumble and bounce squash', () => {
  it('spins while airborne and settles flat once resting, without overshooting', () => {
    const t: TumbleState = { pitch: 0, roll: 0, vPitch: 0, vRoll: 0 };
    for (let i = 0; i < 30; i++) stepItemTumble(t, 1 / 60, true, 6);
    expect(Math.abs(t.vPitch)).toBeGreaterThan(5);
    expect(Math.abs(t.pitch) + Math.abs(t.roll)).toBeGreaterThan(0.3);
    let prev = Math.abs(t.pitch);
    for (let i = 0; i < 120; i++) {
      stepItemTumble(t, 1 / 60, false, 0);
      expect(Math.abs(t.pitch)).toBeLessThanOrEqual(prev + 1e-12);
      prev = Math.abs(t.pitch);
    }
    expect(Math.abs(t.pitch)).toBeLessThan(1e-3);
    expect(Math.abs(t.roll)).toBeLessThan(1e-3);
    // One long frame lands flat-ward too.
    const big: TumbleState = { pitch: 3, roll: -2, vPitch: 10, vRoll: 4 };
    stepItemTumble(big, 0.25, false, 0);
    expect(Math.abs(big.pitch)).toBeLessThan(3);
  });

  it('squashes on impact and recovers over ~0.18 s', () => {
    expect(isItemImpact(-6, 0)).toBe(true);
    expect(isItemImpact(-6, 3)).toBe(true); // a bounce
    expect(isItemImpact(-1.5, 0)).toBe(false); // a gentle drop
    expect(isItemImpact(-6, -5.9)).toBe(false); // still falling
    expect(bounceSquashScale(0, -8)).toBeLessThan(0.9);
    expect(bounceSquashScale(0, -30)).toBeGreaterThanOrEqual(0.72);
    expect(bounceSquashScale(BOUNCE_SQUASH_SECONDS * 0.5, -8)).toBeGreaterThan(bounceSquashScale(0, -8));
    expect(bounceSquashScale(BOUNCE_SQUASH_SECONDS, -8)).toBe(1);
    expect(bounceSquashScale(-1, -8)).toBe(1);
    expect(BOUNCE_SQUASH_SECONDS).toBeCloseTo(0.18);
  });
});

// ------------------------------------------------------------- camera fall feel

const grounded = (over: Partial<CameraFeelInput> = {}): CameraFeelInput => ({
  grounded: true, vy: 0, slipX: 0, slipZ: 0, sitting: false, rightX: 1, rightZ: 0, tp: 0, ...over,
});

function fallAndLand(vy: number) {
  const s = createCameraFeel();
  stepCameraFeel(s, 1 / 60, grounded());
  for (let i = 0; i < 20; i++) stepCameraFeel(s, 1 / 60, grounded({ grounded: false, vy }));
  const landing = stepCameraFeel(s, 1 / 60, grounded());
  return { s, landing };
}

describe('camera landing and stumble springs', () => {
  it('a damped spring settles on its target', () => {
    let [x, v] = [0, -3];
    let lowest = 0;
    for (let i = 0; i < 90; i++) {
      [x, v] = stepSpring(x, v, 0, 13, 0.55, 1 / 60);
      lowest = Math.min(lowest, x);
    }
    expect(lowest).toBeLessThan(-0.05);
    expect(Math.abs(x)).toBeLessThan(1e-3);
    // Stable at 4 FPS.
    [x, v] = [0, -3];
    for (let i = 0; i < 8; i++) [x, v] = stepSpring(x, v, 0, 13, 0.55, 0.25);
    expect(Math.abs(x)).toBeLessThan(0.01);
  });

  it('a soft landing dips the eye and springs back; a hop does nothing', () => {
    const { s, landing } = fallAndLand(-6);
    expect(landing).toEqual({ landed: true, hardFall: false });
    let lowest = 0;
    for (let i = 0; i < 60; i++) {
      stepCameraFeel(s, 1 / 60, grounded());
      lowest = Math.min(lowest, cameraFeelOffsets(s, false).dy);
    }
    expect(lowest).toBeLessThan(-0.03);
    expect(cameraFeelOffsets(s, false).roll).toBe(0);
    expect(Math.abs(cameraFeelOffsets(s, false).dy)).toBeLessThan(0.01);
    expect(fallAndLand(-2).landing.landed).toBe(false);
  });

  it(`a hard fall (> ${HARD_FALL_VY} m/s) stumbles with a roll that recovers in about ${STUMBLE_SECONDS} s`, () => {
    const { s, landing } = fallAndLand(-14);
    expect(landing.hardFall).toBe(true);
    expect(s.stumbleTimer).toBeGreaterThan(0);
    let maxRoll = 0;
    let minDy = 0;
    for (let t = 0; t < STUMBLE_SECONDS; t += 1 / 60) {
      stepCameraFeel(s, 1 / 60, grounded());
      const o = cameraFeelOffsets(s, false);
      maxRoll = Math.max(maxRoll, Math.abs(o.roll));
      minDy = Math.min(minDy, o.dy);
    }
    expect(maxRoll).toBeGreaterThan(0.04);
    expect(minDy).toBeLessThan(-0.1);
    for (let i = 0; i < 40; i++) stepCameraFeel(s, 1 / 60, grounded());
    const after = cameraFeelOffsets(s, false);
    expect(Math.abs(after.roll)).toBeLessThan(0.01);
    expect(Math.abs(after.dy)).toBeLessThan(0.01);
    expect(after.pitch).toBe(0);
  });

  it('a new server fallImpactAt stumbles once; joining with an old one and respawns never do', () => {
    const s = createCameraFeel();
    expect(stepCameraFeel(s, 1 / 60, grounded({ fallImpactAt: 50 })).hardFall).toBe(false);
    expect(stepCameraFeel(s, 1 / 60, grounded({ fallImpactAt: 50 })).hardFall).toBe(false);
    expect(stepCameraFeel(s, 1 / 60, grounded({ fallImpactAt: 61 })).hardFall).toBe(true);
    expect(stepCameraFeel(s, 1 / 60, grounded({ fallImpactAt: 61 })).hardFall).toBe(false);
    // A hard local landing followed a few frames later by the server's stamp for it: one stumble.
    const { s: l } = fallAndLand(-14);
    for (let i = 0; i < 3; i++) stepCameraFeel(l, 1 / 60, grounded());
    expect(stepCameraFeel(l, 1 / 60, grounded({ fallImpactAt: 90 })).hardFall).toBe(false);
    // Falling out of the world and respawning (tp bump) is not a landing.
    const r = createCameraFeel();
    stepCameraFeel(r, 1 / 60, grounded());
    for (let i = 0; i < 30; i++) stepCameraFeel(r, 1 / 60, grounded({ grounded: false, vy: -30 }));
    expect(stepCameraFeel(r, 1 / 60, grounded({ tp: 1 }))).toEqual({ landed: false, hardFall: false });
  });

  it('slipping down a steep face leans the view; seated slides do not', () => {
    const s = createCameraFeel();
    for (let i = 0; i < 60; i++) stepCameraFeel(s, 1 / 60, grounded({ slipX: 3, slipZ: 0 }));
    expect(Math.abs(cameraFeelOffsets(s, false).roll)).toBeGreaterThan(0.02);
    const seated = createCameraFeel();
    for (let i = 0; i < 60; i++) stepCameraFeel(seated, 1 / 60, grounded({ slipX: 3, sitting: true }));
    for (const v of Object.values(cameraFeelOffsets(seated, false))) expect(Math.abs(v)).toBe(0);
  });

  it('binoculars and telescopes stay perfectly steady through a hard fall', () => {
    const { s } = fallAndLand(-14);
    for (let i = 0; i < 10; i++) stepCameraFeel(s, 1 / 60, grounded({ slipX: 4 }));
    expect(cameraFeelOffsets(s, true)).toEqual({ dy: 0, pitch: 0, roll: 0 });

    for (const view of ['zoom', 'scope'] as const) {
      const sim = new WorldSim({ plugins: [], scatter: false });
      const me = sim.addPlayer('local');
      const input = new InputManager();
      const camera = { mode: 'first', zoom: false, scope: false, scopeId: 'nothing' };
      const rig = new CameraRig({ sim, me, input, camera } as unknown as Game);
      const cam = new THREE.PerspectiveCamera(70);
      rig.update(cam, 1 / 60);
      camera[view] = true;
      me.grounded = false;
      me.vy = -15;
      for (let i = 0; i < 20; i++) rig.update(cam, 1 / 60);
      me.grounded = true;
      me.vy = 0;
      me.slipX = 4;
      const y0 = cam.position.y;
      for (let i = 0; i < 30; i++) {
        rig.update(cam, 1 / 60);
        expect(cam.rotation.z).toBe(0);
        expect(cam.rotation.x).toBe(me.pitch);
        expect(cam.position.y).toBe(y0);
      }
      // The spring kept running underneath: stepping out of the optics mid-stumble shows the rest of it.
      camera[view] = false;
      rig.update(cam, 1 / 60);
      expect(cam.rotation.z).not.toBe(0);
    }
  });
});

describe('avatar hard-fall stumble', () => {
  it('crunches, tips forward and recovers to rest', () => {
    const at0 = avatarStumble(0.08);
    expect(at0.squash).toBeLessThan(0.85);
    expect(at0.pitch).toBeGreaterThan(0.2);
    expect(avatarStumble(AVATAR_STUMBLE_SECONDS)).toEqual({ squash: 1, pitch: 0 });
    expect(avatarStumble(-1)).toEqual({ squash: 1, pitch: 0 });
    expect(avatarStumble(AVATAR_STUMBLE_SECONDS * 0.95).pitch).toBeLessThan(0.02);
  });
});

// ------------------------------------------------------------- Gamepad API safety and ownership

type Btn = { pressed: boolean; value: number };
const mkPad = (index: number) => ({
  id: 'Xbox Wireless Controller', index, connected: true, axes: [0, 0, 0, 0],
  vibrationActuator: { playEffect: vi.fn(() => Promise.resolve('complete')) },
  buttons: Array.from({ length: 17 }, (): Btn => ({ pressed: false, value: 0 })),
});

describe('safeGamepads', () => {
  it('treats Permissions-Policy: gamepad=() (SecurityError) as no controllers', () => {
    const blocked = () => {
      throw Object.assign(new Error("Failed to execute 'getGamepads' on 'Navigator': Use of the Gamepad API is disallowed by permissions policy"), { name: 'SecurityError' });
    };
    vi.stubGlobal('navigator', { maxTouchPoints: 0, getGamepads: blocked });
    expect(safeGamepads()).toEqual([]);
    const input = new InputManager(undefined, 'xbox');
    expect(() => input.latchHeldGamepad()).not.toThrow();
    expect(() => input.poll(1 / 60)).not.toThrow();
    expect(input.activeGamepad()).toBeNull();
    // No Gamepad API at all.
    vi.stubGlobal('navigator', { maxTouchPoints: 0 });
    expect(safeGamepads()).toEqual([]);
    expect(() => new InputManager().poll(1 / 60)).not.toThrow();
  });

  it('copies the browser list', () => {
    const pads = [null, mkPad(1)];
    vi.stubGlobal('navigator', { maxTouchPoints: 0, getGamepads: () => pads });
    expect(safeGamepads()).toEqual(pads);
    expect(safeGamepads()).not.toBe(pads);
  });
});

describe('multi-controller ownership', () => {
  function twoPads() {
    let t = 1000;
    vi.stubGlobal('performance', { now: () => t });
    vi.stubGlobal('window', {});
    const pads = [mkPad(0), mkPad(1)];
    vi.stubGlobal('navigator', { maxTouchPoints: 0, getGamepads: () => pads });
    const input = new InputManager();
    const poll = () => { t += 16; return input.poll(0.016); };
    const set = (p: number, i: number, on: boolean) => { pads[p].buttons[i] = { pressed: on, value: +on }; };
    return { input, pads, poll, set };
  }

  it('the pad being used owns input while another sits idle, and an idle owner hands over cleanly', () => {
    const { input, pads, poll, set } = twoPads();
    pads[1].axes[0] = 0.9;
    expect(poll().moveRight).toBeGreaterThan(0.5);
    expect(input.activeGamepad()).toBe(pads[1]);
    // Pad 0 lying in someone's lap with a stick resting off-centre (inside the dead zone) never steals it.
    pads[0].axes[2] = 0.05;
    poll();
    expect(input.activeGamepad()).toBe(pads[1]);
    // Owner holds A (jump); pad 0 starts holding A too: the owner keeps it.
    set(1, 0, true);
    expect(poll().pressed.has('JUMP')).toBe(true);
    set(0, 0, true);
    poll();
    expect(input.activeGamepad()).toBe(pads[1]);
    // The owner lets go and goes idle: pad 0 takes over. Its already-held A is latched, not re-pressed,
    // and the old owner's held jump is released.
    pads[1].axes[0] = 0;
    set(1, 0, false);
    const handoff = poll();
    expect(input.activeGamepad()).toBe(pads[0]);
    expect(handoff.pressed.has('JUMP')).toBe(false);
    expect(handoff.held.has('JUMP')).toBe(false);
    set(0, 0, false); poll();
    set(0, 0, true);
    expect(poll().pressed.has('JUMP')).toBe(true);
  });

  it('an owner disconnect clears ownership: no pad is active until a connected one is used', () => {
    const { input, pads, poll, set } = twoPads();
    set(1, 7, true); // pad 1 holds a trigger
    expect(poll().held.size).toBeGreaterThan(0);
    expect(input.activeGamepad()).toBe(pads[1]);
    pads[1].connected = false;
    const f = poll();
    expect(f.cancelled).toBe(true);
    expect(f.held.size).toBe(0);
    expect(input.activeGamepad()).toBeNull();
    poll();
    expect(input.activeGamepad()).toBeNull(); // pad 0 is connected but untouched
    pads[0].axes[1] = -0.9;
    expect(poll().moveForward).toBeGreaterThan(0.5);
    expect(input.activeGamepad()).toBe(pads[0]);
  });

  it('a lone pad works as before, including minimal test pads without an index', () => {
    let t = 0;
    vi.stubGlobal('performance', { now: () => (t += 16) });
    const buttons = Array.from({ length: 16 }, (_, i) => ({ pressed: i === 0, value: i === 0 ? 1 : 0 }));
    vi.stubGlobal('navigator', { maxTouchPoints: 0, getGamepads: () => [{ connected: true, buttons, axes: [0, 0, 0, 0] }] });
    const input = new InputManager();
    expect(input.poll(0.016).pressed.has('JUMP')).toBe(true);
    expect(input.activeGamepad()).not.toBeNull();
  });
});

// ------------------------------------------------------------- room server address

describe('defaultServerUrl', () => {
  const at = (port: string, search = '') => vi.stubGlobal('location', {
    search, port, protocol: 'http:', hostname: 'island.local', host: port ? `island.local:${port}` : 'island.local',
  });
  it.each(['4173', '5173'])('a production build on :%s connects to its own origin', (port) => {
    at(port);
    expect(defaultServerUrl(false)).toBe(`ws://island.local:${port}`);
    // The Vite dev server still talks to the separate room server.
    expect(defaultServerUrl(true)).toBe('ws://island.local:2567');
  });
  it('other ports, https and explicit servers', () => {
    at('8080');
    expect(defaultServerUrl(true)).toBe('ws://island.local:8080');
    vi.stubGlobal('location', { search: '', port: '', protocol: 'https:', hostname: 'bigwalk.example', host: 'bigwalk.example' });
    expect(defaultServerUrl(false)).toBe('wss://bigwalk.example');
    at('5173', '?server=ws%3A%2F%2Fbox%3A9000');
    expect(defaultServerUrl(true)).toBe('ws://box:9000');
  });
});

// ------------------------------------------------------------- haptics: 3D range and cooldown

describe('haptic event range is three-dimensional', () => {
  it('pure check includes height', () => {
    const me = { x: 0, y: 0, z: 0 };
    expect(hapticEventNear({ x: 3, y: 0, z: 0 }, me, HAPTIC_SFX_RADIUS)).toBe(true);
    expect(hapticEventNear({ x: 3, y: 21, z: 0 }, me, HAPTIC_SFX_RADIUS)).toBe(false);
    expect(hapticEventNear({ x: 0, y: 29, z: 0 }, me, HAPTIC_SOLVE_RADIUS)).toBe(true);
    expect(hapticEventNear({ x: 10, y: 29, z: 0 }, me, HAPTIC_SOLVE_RADIUS)).toBe(false);
  });

  it('a cutter on the Red Tower roof 21 m up never buzzes a controller on the ground', () => {
    const actuator = { playEffect: vi.fn(() => Promise.resolve('complete')) };
    const pad = { ...mkPad(0), vibrationActuator: actuator };
    vi.stubGlobal('navigator', { maxTouchPoints: 0, getGamepads: () => [pad] });
    const game = new Game({ online: false, name: 'feel', bots: 0, initialController: 'xbox' });
    const me = game.me!;
    game.sim.sfx('buzz', { x: me.x + 1, y: me.y + 21, z: me.z });
    game.endFrame(0.016, 0.016);
    expect(actuator.playEffect).not.toHaveBeenCalled();
    game.sim.sfx('buzz', { x: me.x + 1, y: me.y + 1, z: me.z });
    game.endFrame(0.016, 0.016);
    expect(actuator.playEffect).toHaveBeenCalledTimes(1);
  });
});

describe('haptic cooldown follows the last cue, not just its pulse', () => {
  it(`two equal drop cues ${31} ms apart: the second waits for the ${HAPTIC_MIN_GAP_MS} ms gap`, () => {
    let t = 0;
    const actuator = { playEffect: vi.fn(() => undefined) };
    const h = new Haptics(() => ({ vibrationActuator: actuator }), () => t);
    expect(h.drop()).toBe(true); // a 30 ms pulse
    t = 31; // pulse over, gap not
    expect(h.drop()).toBe(false);
    expect(h.pickup()).toBe(false); // equal priority also waits
    expect(h.uiTick()).toBe(false); // weaker waits
    expect(h.kick()).toBe(true); // stronger still cuts in
    t = 31 + HAPTIC_MIN_GAP_MS + 66;
    expect(h.drop()).toBe(true);
    expect(actuator.playEffect).toHaveBeenCalledTimes(3);
  });
});

// ------------------------------------------------------------- heavy ball: no charge, no throw

function heavyRig(kind: ItemState['kind']) {
  vi.stubGlobal('navigator', { maxTouchPoints: 0, getGamepads: () => [] });
  const sim = new WorldSim({ plugins: [], scatter: false });
  const me = sim.addPlayer('local');
  const item = sim.spawnItem({ id: 'held', kind, x: me.x, y: me.y + 1, z: me.z });
  item.carriedBy = me.id;
  me.carrying = item.id;
  const acts: SimAction[] = [];
  const hud = { focus: null, settings: false, help: false, throwCharge: 0, bots: 0 };
  const haptics = { drop: vi.fn(), fail: vi.fn(), throwTick: vi.fn(), throwRelease: vi.fn(), land: vi.fn(), pickup: vi.fn(), interact: vi.fn() };
  const game = {
    sim, me, localId: me.id, online: false, input: new InputManager(), haptics,
    camera: { mode: 'first', zoom: false, scope: false, scopeId: '' }, hud,
    act: (a: SimAction) => { acts.push(a); sim.act(me.id, a); },
    setHud: (p: Partial<typeof hud>) => Object.assign(hud, p),
    openSettings: () => {}, toast: () => {},
  } as unknown as Game;
  const control = new PlayerController(game);
  const frame = (held: ActionName[], pressed: ActionName[] = [], released: ActionName[] = []): InputFrame => ({
    mode: 'kbm', moveForward: 0, moveRight: 0, lookX: 0, lookY: 0,
    held: new Set(held), pressed: new Set(pressed), released: new Set(released), wheel: 0,
  });
  return { sim, me, item, acts, hud, haptics, step: (f: InputFrame) => control.step(f, 1 / 60), frame };
}

describe('heavy ball cannot be thrown', () => {
  it.each(['THROW', 'DROP_THROW'] as const)('%s sets it straight down with a dull thud and never charges', (button) => {
    const { me, item, acts, hud, haptics, step, frame } = heavyRig('heavyBall');
    step(frame([button], [button]));
    expect(acts.map((a) => a.type)).toContain('drop');
    expect(me.carrying).toBeNull();
    expect(item.carriedBy).toBeNull();
    expect(haptics.fail).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 90; i++) {
      step(frame([button]));
      expect(hud.throwCharge).toBe(0);
    }
    step(frame([], [], [button]));
    expect(acts.some((a) => a.type === 'throw')).toBe(false);
    expect(haptics.throwTick).not.toHaveBeenCalled();
    expect(haptics.throwRelease).not.toHaveBeenCalled();
  });

  it('a gourd still charges and throws', () => {
    const { acts, hud, haptics, step, frame } = heavyRig('gourd');
    step(frame(['THROW'], ['THROW']));
    for (let i = 0; i < 40; i++) step(frame(['THROW']));
    expect(hud.throwCharge).toBeGreaterThan(0.5);
    step(frame([], [], ['THROW']));
    expect(acts.some((a) => a.type === 'throw')).toBe(true);
    expect(haptics.throwRelease).toHaveBeenCalledTimes(1);
  });

  it('a hard-fall landing gives the full landing thump', () => {
    const { me, haptics, step, frame } = heavyRig('gourd');
    me.carrying = null;
    step(frame([]));
    // The last instant of a long fall: far too brief an airtime for the ordinary landing bump, but the
    // impact speed is a hard fall.
    me.grounded = false;
    me.vy = -13;
    me.y += 1.2;
    let frames = 0;
    for (; frames < 30 && !me.grounded; frames++) step(frame([]));
    expect(frames / 60).toBeLessThan(0.25);
    expect(me.grounded).toBe(true);
    expect(haptics.land).toHaveBeenCalledWith(1);
  });
});

// ------------------------------------------------------------- key-cutter booth clearances

describe('key-cutter booth layout', () => {
  it.each([
    ['Hub booths', 1.45, 0],
    ['Hub first cutter on its pedestal', 1.45, 0.44],
    ['Red Tower booths', 1.4, 0],
  ])('%s: feed mouth, wheel window and stage dot plate never overlap', (_, slot, raise) => {
    const l = keyCutterBoothLayout(slot, raise);
    expect(l.mouthY).toBeCloseTo(slot - raise, 9);
    expect(l.window[0]).toBeGreaterThan(l.mouth[1]);
    expect(l.plate[0]).toBeGreaterThan(l.window[1] + 0.03);
    expect(l.plate[1]).toBeLessThan(l.H);
  });
});
