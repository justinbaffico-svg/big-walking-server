import { describe, expect, it } from 'vitest';
import { ARM_POSES, WorldSim } from '@bigwalk/shared';
import type { ActionName } from '../src/core/inputLogic';
import type { Game } from '../src/game/Game';
import { PlayerController } from '../src/core/PlayerController';
import type { InputFrame } from '../src/core/InputManager';
import { nearerHand } from '../src/character/handPoses';

describe('nearer hand reaches high, low and sideways', () => {
  const left = { x: -0.22, y: 1.5, z: 0 };
  const right = { x: 0.22, y: 1.5, z: 0 };
  for (const y of [0.1, 1.5, 2.8]) {
    for (const side of [-1, 1]) {
      it(`uses the ${side < 0 ? 'left' : 'right'} hand at height ${y}`, () => {
        expect(nearerHand({ x: side * 0.8, y, z: -0.6 }, left, right)).toBe(side);
      });
    }
  }
});

describe('grab and throw input', () => {
  for (const mode of ['kbm', 'gamepad', 'touch', 'touch-gamepad'] as const) {
    it(`${mode}: grab-release retains the item, tap tosses, hold charges even with a focus target`, () => {
      const sim = new WorldSim({ plugins: [], scatter: false });
      const me = sim.addPlayer('local');
      const item = sim.spawnItem({ kind: 'timer', x: me.x, y: me.y + 1, z: me.z });
      const game = {
        sim, me, localId: me.id, camera: { mode: 'first', zoom: false, scope: false },
        hud: { focus: { id: `item:${item.id}`, kind: 'item' } },
        act: (action: Parameters<WorldSim['act']>[1]) => sim.act(me.id, action),
        setHud: () => {},
      } as unknown as Game;
      const control = new PlayerController(game);
      const frame = (stage: 'press' | 'hold' | 'release'): InputFrame => ({ mode, moveForward: 0, moveRight: 0, lookX: 0, lookY: 0, wheel: 0, pressed: new Set(stage === 'press' ? ['THROW'] : []), held: new Set(stage === 'release' ? [] : ['THROW']), released: new Set(stage === 'release' ? ['THROW'] : []) });
      control.step(frame('press'), 0.016);
      control.step(frame('release'), 0.016);
      expect(me.carrying).toBe(item.id);
      control.step(frame('press'), 0.016);
      control.step(frame('release'), 0.016);
      const tossSpeed = Math.hypot(item.vx, item.vz);
      expect(me.carrying).toBeNull();
      expect(tossSpeed).toBeGreaterThan(3);
      sim.giveItem(item.id, me.id);
      control.step(frame('press'), 0.016);
      for (let i = 0; i < 70; i++) control.step(frame('hold'), 0.016);
      control.step(frame('release'), 0.016);
      expect(Math.hypot(item.vx, item.vz)).toBeGreaterThan(tossSpeed * 3);
    });
  }
});

// Exercise the actual controller with the shared sim, including asynchronous pickup delivery.
function rig() {
  const sim = new WorldSim({ plugins: [], scatter: false });
  const me = sim.addPlayer('local');
  const first = sim.spawnItem({ kind: 'bulb', x: me.x, y: me.y + 1, z: me.z - 0.8 });
  const game = {
    sim, me, localId: me.id, camera: { mode: 'first', zoom: false, scope: false },
    hud: { focus: { id: `item:${first.id}`, kind: 'item' } },
    act: (action: Parameters<WorldSim['act']>[1]) => sim.act(me.id, action),
    setHud: () => {},
  } as unknown as Game;
  return { sim, me, first, game, control: new PlayerController(game) };
}
const frame = (patch: Partial<InputFrame> = {}): InputFrame => ({
  mode: 'kbm', moveForward: 0, moveRight: 0, lookX: 0, lookY: 0, wheel: 0,
  held: new Set(), pressed: new Set(), released: new Set(), ...patch,
});

for (const mode of ['kbm', 'gamepad', 'touch', 'touch-gamepad'] as const) {
  it(`${mode}: all 16 independent arm poses keep an item through press and release`, () => {
    const { sim, me, first, control } = rig();
    sim.giveItem(first.id, me.id);
    for (const left of ARM_POSES) for (const right of ARM_POSES) {
      const held = new Set<ActionName>();
      if (left === 'point' || left === 'side') held.add('ARM_LEFT_POINT');
      if (left === 'up' || left === 'side') held.add('ARM_LEFT_RAISE');
      if (right === 'point' || right === 'side') held.add('ARM_RIGHT_POINT');
      if (right === 'up' || right === 'side') held.add('ARM_RIGHT_RAISE');
      control.step(frame({ mode, held, pressed: held }), 0.016);
      expect(me).toMatchObject({ leftArm: left, rightArm: right, carrying: first.id });
      control.step(frame({ mode, released: held }), 0.016);
      expect(me).toMatchObject({ leftArm: 'down', rightArm: 'down', carrying: first.id });
      expect(first.vy).toBe(0);
    }
  });
}

it('focus loss lowers arms even while a telescope keeps the controller in scoped view', () => {
  const { me, game, control } = rig();
  me.leftArm = 'up'; me.rightArm = 'side'; game.camera.scope = true;
  control.step(frame({ cancelled: true }), 0.016);
  expect(me).toMatchObject({ leftArm: 'down', rightArm: 'down' });
});

for (const mode of ['kbm', 'gamepad', 'touch', 'touch-gamepad'] as const) {
  it(`${mode}: a replacement item cannot inherit another item's charged release`, () => {
    const { sim, me, first, control } = rig();
    sim.giveItem(first.id, me.id);
    control.step(frame({ mode, pressed: new Set(['THROW']), held: new Set(['THROW']) }), 0.05);
    control.step(frame({ mode, held: new Set(['THROW']) }), 1);
    const replacement = sim.spawnItem({ kind: 'key', x: me.x, y: me.y + 1, z: me.z });
    expect(sim.giveItem(replacement.id, me.id)).toBe(false); // hands are full
    sim.act(me.id, { type: 'drop' });
    expect(sim.giveItem(replacement.id, me.id)).toBe(true);
    control.step(frame({ mode, released: new Set(['THROW']) }), 0.05);
    expect(me.carrying).toBe(replacement.id);
    expect(replacement.vy).toBe(0);
  });

  it(`${mode}: focus loss cancels charge instead of throwing`, () => {
    const { sim, me, first, control } = rig();
    sim.giveItem(first.id, me.id);
    control.step(frame({ mode, pressed: new Set(['THROW']), held: new Set(['THROW']) }), 0.05);
    control.step(frame({ mode, released: new Set(['THROW']), cancelled: true }), 0.05);
    expect(me.carrying).toBe(first.id);
    expect(first.vx).toBe(0);
    // Stray releases without another press also cannot toss it.
    control.step(frame({ mode, released: new Set(['THROW']) }), 0.05);
    expect(me.carrying).toBe(first.id);
  });
}

it('simultaneous interact and throw edges still retain a newly picked-up item', () => {
  const { me, first, control } = rig();
  control.step(frame({ pressed: new Set(['INTERACT', 'THROW']), held: new Set(['THROW']) }), 0.05);
  control.step(frame({ released: new Set(['THROW']) }), 0.05);
  expect(me.carrying).toBe(first.id);
});

it('a pickup arriving from a server while the trigger is held cannot become a throw', () => {
  const { sim, me, first, game, control } = rig();
  game.act = () => {}; // Network request has no immediate local pickup prediction.
  control.step(frame({ pressed: new Set(['THROW']), held: new Set(['THROW']) }), 0.05);
  sim.giveItem(first.id, me.id); // Server snapshot arrives after the press.
  game.act = (action) => sim.act(me.id, action);
  control.step(frame({ held: new Set(['THROW']) }), 1);
  control.step(frame({ released: new Set(['THROW']) }), 0.05);
  expect(me.carrying).toBe(first.id);
});

for (const mode of ['kbm', 'gamepad', 'touch', 'touch-gamepad'] as const) {
  it(`${mode}: the talk action requires picking up a physical walkie`, () => {
    const { sim, me, control } = rig();
    const talk = frame({ mode, pressed: new Set(['WALKIE_PTT']) });
    control.step(talk, 0.016);
    expect(me.talking).toBe(false);
    const radio = sim.spawnItem({ kind: 'walkie', x: me.x, y: me.y + 1, z: me.z - 0.8 });
    sim.act(me.id, { type: 'interact', target: `item:${radio.id}` });
    control.step(talk, 0.016);
    expect(me.talking).toBe(true);
    control.step(frame({ mode, pressed: new Set(['DROP']) }), 0.016);
    expect(me.talking).toBe(false);
    control.step(talk, 0.016);
    expect(me.talking).toBe(false);
  });
}
