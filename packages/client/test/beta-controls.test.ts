import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorldSim, type SimAction } from '@bigwalk/shared';
import { PlayerController } from '../src/core/PlayerController';
import { InputManager, type InputFrame } from '../src/core/InputManager';
import type { ActionName, InputMode } from '../src/core/inputLogic';
import type { Game } from '../src/game/Game';

afterEach(() => vi.unstubAllGlobals());

it('interrupting talk with Help sends a single stop even when the controller is released later', () => {
  const { step, acts } = rig('gamepad');
  step(['WALKIE_PTT']);
  step(['HELP']);
  step([], ['WALKIE_PTT'], { cancelled: true });
  expect(acts.filter(a => a.type === 'walkie')).toEqual([
    { type: 'walkie', talking: true }, { type: 'walkie', talking: false },
  ]);
});
function rig(mode: InputMode) {
  const sim = new WorldSim({ plugins: [], scatter: false });
  const me = sim.addPlayer('local');
  const radio = sim.spawnItem({ kind: 'walkie', x: me.x, y: me.y + 1, z: me.z });
  sim.giveItem(radio.id, me.id);
  const acts: SimAction[] = [];
  const game = {
    sim, me, localId: me.id, camera: { mode: 'first', scope: true, zoom: false, scopeId: 'scope' },
    hud: { settings: false, help: false, throwCharge: 0, bots: 0 },
    act: (a: SimAction) => { acts.push(a); sim.act(me.id, a); },
    setHud(p: object) { Object.assign(game.hud, p); },
    openSettings() { game.hud.settings = true; },
  } as unknown as Game;
  const controller = new PlayerController(game);
  const step = (pressed: ActionName[] = [], released: ActionName[] = [], extra: Partial<InputFrame> = {}) =>
    controller.step({ mode, pressed: new Set(pressed), released: new Set(released), held: new Set(pressed), moveForward: 0, moveRight: 0, lookX: 0, lookY: 0, wheel: 0, ...extra }, 0.05);
  return { sim, me, radio, game, acts, step };
}

describe('telescope spotter communication in every input configuration', () => {
  for (const mode of ['kbm', 'gamepad', 'touch', 'touch-gamepad'] as const) {
    it(`${mode}: leaving a focused telescope consumes the interaction`, () => {
      const { game, step, acts, me, radio } = rig(mode);
      Object.assign(game.hud, { focus: { id: 'scope', interactKind: 'scope' } });
      step(['INTERACT']);
      expect(game.camera.scope).toBe(false);
      step([], ['INTERACT']);
      step(['INTERACT']);
      expect(game.camera.scope).toBe(true);
      step([], ['INTERACT']);
      step(['THROW']);
      step([], ['THROW']);
      expect(game.camera.scope).toBe(false);
      expect(me.carrying).toBe(radio.id);
      expect(acts.some(a => a.type === 'throw' || a.type === 'interact')).toBe(false);
    });

    it(`${mode}: transmit, tune, stop, and open help/settings inside the scope`, () => {
      const { me, game, step } = rig(mode);
      step(['WALKIE_PTT']);
      expect(me.talking).toBe(true);
      step(['WALKIE_CHANNEL_NEXT']);
      expect(me.channel).toBe(2);
      step(mode === 'touch' ? ['WALKIE_PTT'] : [], ['WALKIE_PTT']);
      expect(me.talking).toBe(false);
      expect(game.camera.scope).toBe(true);
      step(['HELP']);
      expect(game.hud.help).toBe(true);
      step(['SETTINGS']);
      expect(game.hud.settings).toBe(true);
    });

    it(`${mode}: cancellation clears transmission even with no active input source`, () => {
      const { me, step } = rig(mode);
      step(['WALKIE_PTT']);
      step([], [], { cancelled: true });
      expect(me.talking).toBe(false);
      step();
      expect(me.talking).toBe(false);
    });
  }

  it('Settings cancels a charged throw before same-frame release, movement and interaction', () => {
    const { game, me, radio, step, acts } = rig('gamepad');
    game.camera.scope = false;
    step(['THROW']);
    for (let n = 0; n < 12; n++) step([], [], { held: new Set(['THROW']) });
    expect(game.hud.throwCharge).toBeGreaterThan(0.4);
    const before = { x: me.x, z: me.z };
    acts.length = 0;
    step(['SETTINGS', 'INTERACT', 'JUMP'], ['THROW'], { moveForward: 1, moveRight: 1 });
    expect(game.hud.settings).toBe(true);
    expect(game.hud.throwCharge).toBe(0);
    expect(me.carrying).toBe(radio.id);
    expect({ x: me.x, z: me.z }).toEqual(before);
    expect(acts.some((a) => a.type === 'throw' || a.type === 'interact')).toBe(false);
  });
});

describe('phone controller recovery', () => {
  it('unplugging an idle controller immediately restores touch mode', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    let connected = true;
    const axes = [0.8, 0, 0, 0];
    const pad = { connected: true, axes, buttons: [] };
    vi.stubGlobal('navigator', { maxTouchPoints: 1, getGamepads: () => connected ? [pad] : [] });
    const input = new InputManager();
    input.poll(0.016);
    expect(input.mode).toBe('touch-gamepad');
    axes[0] = 0;
    input.poll(0.016);
    connected = false;
    const frame = input.poll(0.016);
    expect(frame.mode).toBe('touch');
    expect(frame.moveRight).toBe(0);
  });

  it('controller takeover interrupts a touch toggle even after the finger is released', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    const axes = [0, 0, 0, 0];
    vi.stubGlobal('navigator', { maxTouchPoints: 1, getGamepads: () => [{ connected: true, axes, buttons: [] }] });
    const input = new InputManager();
    input.virtualButton('WALKIE_PTT', true);
    input.poll(0.016);
    input.virtualButton('WALKIE_PTT', false);
    input.poll(0.016);
    axes[0] = 0.8;
    const frame = input.poll(0.016);
    expect(frame.mode).toBe('touch-gamepad');
    expect(frame.cancelled).toBe(true);
  });
});
