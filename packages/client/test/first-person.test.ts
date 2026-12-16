import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorldSim, type SimAction } from '@bigwalk/shared';
import { CameraRig } from '../src/core/CameraRig';
import { DEFAULT_LOOK, FOV_RANGE, clampFov, sanitizeLook, stepFov } from '../src/core/lookSettings';
import { GAMEPAD_BINDINGS, GLYPHS, KEY_BINDINGS, MOUSE_BINDINGS, TOGGLE_ACTIONS } from '../src/core/inputLogic';
import { InputManager } from '../src/core/InputManager';
import { PlayerController } from '../src/core/PlayerController';
import { botsFromParam, type Game } from '../src/game/Game';

/**
 * Big Walk comparison pass (FINDINGS.md BW-01, BW-02, BW-08): strictly first person, a four-human crew
 * with bots only for testing, and a field-of-view / invert-X look setting.
 */

afterEach(() => vi.unstubAllGlobals());

type Btn = { pressed: boolean; value: number };
function padRig() {
  let t = 1000;
  vi.stubGlobal('performance', { now: () => t });
  const buttons: Btn[] = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
  const axes = [0, 0, 0, 0];
  vi.stubGlobal('navigator', { maxTouchPoints: 0, getGamepads: () => [{ connected: true, buttons, axes }] });
  const input = new InputManager();
  const set = (i: number, on: boolean) => (buttons[i] = { pressed: on, value: on ? 1 : 0 });
  const poll = (ms = 16) => {
    t += ms;
    return input.poll(ms / 1000);
  };
  return { input, axes, set, poll };
}

function controllerRig(bots: number) {
  const rig = padRig();
  const sim = new WorldSim({ plugins: [], scatter: false });
  const me = sim.addPlayer('local');
  const acts: SimAction[] = [];
  const hud = { focus: null, settings: false, help: false, throwCharge: 0, bots };
  const game = {
    sim, me, localId: me.id, input: rig.input, camera: { mode: 'first', zoom: false, scope: false, scopeId: '' }, hud,
    act: (action: SimAction) => {
      acts.push(action);
      sim.act(me.id, action);
    },
    setHud: (p: Partial<typeof hud>) => Object.assign(hud, p),
    openSettings: () => {},
    toast: () => {},
  } as unknown as Game;
  const control = new PlayerController(game);
  const step = (ms = 16) => control.step(rig.poll(ms), ms / 1000);
  return { ...rig, game, hud, acts, step };
}

describe('BW-01 there is no third-person camera', () => {
  it('no binding, glyph or toggle exists for a camera switch, and V stows equipment', () => {
    const all = [
      ...Object.values(KEY_BINDINGS),
      ...Object.values(MOUSE_BINDINGS),
      ...Object.values(GAMEPAD_BINDINGS),
      ...TOGGLE_ACTIONS,
      ...Object.values(GLYPHS).flatMap((g) => Object.keys(g)),
    ] as string[];
    expect(all).not.toContain('CAMERA_TOGGLE');
    expect(KEY_BINDINGS.KeyV).toBe('HOLSTER');
  });

  it('View / Create (button 8) opens the controls overlay and the camera stays first person', () => {
    const { set, step, hud, game } = controllerRig(0);
    expect(GAMEPAD_BINDINGS[8]).toBe('HELP');
    set(8, true);
    step();
    set(8, false);
    step();
    expect(hud.help).toBe(true);
    expect(game.camera.mode).toBe('first');
    set(8, true);
    step();
    expect(hud.help).toBe(false);
  });
});

describe('BW-02 bots are for testing only', () => {
  it('only an explicit, valid ?bots=N spawns test bots', () => {
    expect(botsFromParam(null)).toBe(0);
    expect(botsFromParam('')).toBe(0);
    expect(botsFromParam('abc')).toBe(0);
    expect(botsFromParam('-2')).toBe(0);
    expect(botsFromParam('3')).toBe(3);
    expect(botsFromParam('9')).toBe(3);
  });

  it('D-pad right sends no bot order in a human crew, but still works in a ?bots=N test', () => {
    for (const bots of [0, 2]) {
      const { set, step, acts } = controllerRig(bots);
      set(15, true);
      step();
      set(15, false);
      step();
      expect(acts.some((a) => a.type === 'order'), `bots=${bots}`).toBe(bots > 0);
    }
  });
});

describe('BW-08 field of view and invert look left/right', () => {
  it('defaults to a 64° vertical FOV and validates stored values onto the slider grid', () => {
    expect(DEFAULT_LOOK.fov).toBe(64);
    expect(DEFAULT_LOOK.invertX).toBe(false);
    expect(sanitizeLook({ fov: 200 }).fov).toBe(FOV_RANGE.max);
    expect(sanitizeLook({ fov: 10 }).fov).toBe(FOV_RANGE.min);
    expect(sanitizeLook({ fov: '70' }).fov).toBe(64);
    expect(sanitizeLook({ fov: Number.NaN, invertX: 'yes' })).toMatchObject({ fov: 64, invertX: false });
    expect(clampFov(65)).toBe(66);
    expect(stepFov(64, 1)).toBe(66);
    let v = 64;
    for (let i = 0; i < 50; i++) v = stepFov(v, -1);
    expect(v).toBe(FOV_RANGE.min);
  });

  it('invert X flips only the horizontal look', () => {
    const { input, axes, poll } = padRig();
    axes[2] = 1;
    axes[3] = 1;
    const base = poll();
    input.applyLookSettings({ ...DEFAULT_LOOK, invertX: true });
    const flipped = poll();
    expect(flipped.lookX).toBeCloseTo(-base.lookX);
    expect(flipped.lookY).toBeCloseTo(base.lookY);
  });

  it('the camera eases to the chosen FOV live, and binoculars still zoom', () => {
    const input = new InputManager();
    const sim = new WorldSim({ plugins: [], scatter: false });
    const me = sim.addPlayer('local');
    const game = { sim, me, input, camera: { mode: 'first', zoom: false, scope: false, scopeId: '' } } as unknown as Game;
    const rig = new CameraRig(game);
    const cam = new THREE.PerspectiveCamera(72);
    const settle = () => {
      for (let i = 0; i < 120; i++) rig.update(cam, 1 / 60);
    };
    settle();
    expect(cam.fov).toBeCloseTo(64, 0);
    input.applyLookSettings({ ...DEFAULT_LOOK, fov: 80 });
    settle();
    expect(cam.fov).toBeCloseTo(80, 0);
    game.camera.zoom = true;
    settle();
    expect(cam.fov).toBeCloseTo(20, 0);
  });
});

describe('interrupting play with the controls panel', () => {
  it('returns to normal field of view when a panel cancels a keyboard zoom hold', () => {
    const { input, step, game, acts } = controllerRig(0);
    input.press('BINOCULARS_ZOOM', 'key:KeyB');
    step();
    expect(game.camera.zoom).toBe(true);
    input.press('HELP', 'key:KeyH');
    step();
    input.setUiOpen(true);
    step();
    expect(game.camera.zoom).toBe(false);
    expect(acts.filter(a => a.type === 'zoom')).toEqual([{ type: 'zoom', on: true }, { type: 'zoom', on: false }]);
  });
  it('releases a held crouch when opening the panel and ignores world input until dismissed', () => {
    const { set, step, game, hud, input, acts } = controllerRig(0);
    set(1, true); step();
    expect(game.me?.pose).toBe('crouch');
    set(8, true); step();
    expect(hud.help).toBe(true);
    input.setUiOpen(true);
    set(1, false); set(8, false); step();
    expect(game.me?.pose).not.toBe('crouch');
    set(13, true); step();
    expect(acts.some(a => a.type === 'sit')).toBe(false);
  });
  for (const duration of [0.10, 0.55]) {
    it('puts down a short tap or throws a longer hold once at ' + duration + ' seconds', () => {
      const { input, game, acts, step } = controllerRig(0);
      const p = game.me!;
      const item = game.sim.spawnItem({ kind: 'timer', x: p.x, y: p.y + 1, z: p.z });
      expect(game.sim.giveItem(item.id, p.id)).toBe(true);
      input.press('DROP_THROW', 'pad:5');
      for (let i = 0; i < duration * 100; i++) step(10);
      input.release('DROP_THROW', 'pad:5');
      step();
      expect(acts.filter(a => a.type === 'throw' || a.type === 'drop').map(a => a.type))
        .toEqual([duration < 0.2 ? 'drop' : 'throw']);
    });
  }
});
