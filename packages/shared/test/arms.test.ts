import { describe, expect, it } from 'vitest';
import { ARM_POSES, armPoseFromButtons } from '../src/sim/arms';
import { ITEM_RADIUS, WorldSim, itemCarryPosition } from '../src/sim/WorldSim';
import { poseHeld } from '../src/puzzles/09-mountain-pose-telescopes';
import type { ItemKind } from '../src/protocol';

function scene(kind: ItemKind = 'gourd') {
  const sim = new WorldSim({ plugins: [], scatter: false });
  sim.physics.add({ kind: 'box', x: 0, z: 0, hx: 100, hz: 100, yaw: 0, y0: 19, y1: 20 });
  const p = sim.addPlayer('walker', { x: 0, z: 0, yaw: 0 });
  const item = sim.spawnItem({ kind, x: 0, y: 20 + ITEM_RADIUS[kind], z: -1, resting: true });
  return { sim, p, item };
}
const advance = (sim: WorldSim, seconds: number) => { for (let t = 0; t < seconds - 1e-6; t += 0.02) sim.tick(0.02); };

describe('independent arms', () => {
  it('two digital inputs produce four stable poses', () => {
    expect([[false, false], [true, false], [false, true], [true, true]].map(([point, raise]) => armPoseFromButtons(point, raise))).toEqual(ARM_POSES);
  });

  for (const left of ARM_POSES) for (const right of ARM_POSES) {
    it(`${left}/${right}: survives a server snapshot without changing ownership`, () => {
      const { sim, p, item } = scene();
      sim.giveItem(item.id, p.id);
      sim.act(p.id, { type: 'arms', left, right });
      advance(sim, 0.4);
      const client = new WorldSim({ plugins: [], mirror: true, scatter: false });
      client.applySnapshot(JSON.parse(JSON.stringify(sim.snapshot())), p.id);
      expect(client.players.get(p.id)).toMatchObject({ leftArm: left, rightArm: right, carrying: item.id });
      expect(client.items.get(item.id)?.carriedBy).toBe(p.id);
      expect(item.vx).toBe(0);
      expect(p.carryLift).toBeCloseTo(left === 'up' && right === 'up' ? 1 : 0, 2);
    });
  }

  it('raising and lowering a heavy object is smooth, retains it, and drops from its current height', () => {
    const { sim, p, item } = scene();
    sim.giveItem(item.id, p.id);
    const low = itemCarryPosition(item, p).y;
    sim.act(p.id, { type: 'arms', left: 'up', right: 'up' });
    advance(sim, 0.02);
    expect(item.y).toBeGreaterThan(low);
    expect(item.y).toBeLessThan(p.y + 2.75);
    advance(sim, 0.5);
    expect(item.y).toBeCloseTo(p.y + 2.75, 2);
    sim.act(p.id, { type: 'arms', left: 'down', right: 'down' });
    advance(sim, 0.5);
    expect(p.carrying).toBe(item.id);
    expect(item.y).toBeCloseTo(low, 2);
    sim.act(p.id, { type: 'arms', left: 'up', right: 'up' });
    advance(sim, 0.4);
    const anchor = itemCarryPosition(item, p);
    sim.act(p.id, { type: 'drop' });
    expect(item).toMatchObject({ ...anchor, carriedBy: null, vx: 0, vy: 0, vz: 0 });
  });

  it('one-handed tools follow the right arm while the left stays free', () => {
    const { sim, p, item } = scene('walkie');
    sim.giveItem(item.id, p.id);
    sim.act(p.id, { type: 'arms', left: 'up', right: 'side' });
    advance(sim, 0.02);
    expect(item.x).toBeGreaterThan(p.x + 0.25);
    expect(item.x).toBeLessThan(p.x + 1.18);
    advance(sim, 0.4);
    expect(item.x).toBeCloseTo(p.x + 1.18);
    expect(item.z).toBeCloseTo(p.z);
    expect(p.carryLift).toBe(0);
    sim.act(p.id, { type: 'arms', left: 'point', right: 'up' });
    advance(sim, 0.5);
    expect(item.y).toBeCloseTo(p.y + 2.75, 2);
    expect(p.leftArm).toBe('point');
    expect(p.talking).toBe(false);
  });

  it('pose puzzle accepts actual two-arm raises and either pointing hand', () => {
    const { sim, p } = scene();
    sim.act(p.id, { type: 'arms', left: 'up', right: 'up' });
    expect(poseHeld('arms', [p], [p])).toBe(true);
    sim.act(p.id, { type: 'arms', left: 'up', right: 'side' });
    expect(poseHeld('arms', [p], [p])).toBe(false);
    for (const side of ['left', 'right'] as const) {
      sim.act(p.id, { type: 'arms', left: side === 'left' ? 'point' : 'down', right: side === 'right' ? 'point' : 'down' });
      expect(poseHeld('point', [p], [p])).toBe(true);
    }
  });
});

describe('deliberate kicks', () => {
  it('winds up before a single authoritative punt; repeated presses respect cooldown', () => {
    const { sim, p, item } = scene('timer');
    sim.act(p.id, { type: 'kick' });
    advance(sim, 0.26);
    expect(item.resting).toBe(true);
    advance(sim, 0.04);
    expect(item.thrownBy).toBe(p.id);
    expect(item.vz).toBeLessThan(-10);
    expect(item.vy).toBeGreaterThan(5);
    const at = p.kickAt;
    sim.act(p.id, { type: 'kick' });
    expect(p.kickAt).toBe(at);
  });

  it('punts a carried object from the shared carry anchor', () => {
    const { sim, p, item } = scene();
    sim.giveItem(item.id, p.id);
    sim.act(p.id, { type: 'kick' });
    advance(sim, 0.3);
    expect(p.carrying).toBeNull();
    expect(item.carriedBy).toBeNull();
    expect(item.vy).toBeGreaterThan(5);
  });

  for (const change of ['transfer', 'replacement', 'behind', 'out-of-reach', 'socket', 'airborne', 'bracing'] as const) {
    it(`cancels pending impact if its target becomes ${change}`, () => {
      const { sim, p, item } = scene('timer');
      if (change === 'replacement' || change === 'transfer') sim.giveItem(item.id, p.id);
      sim.act(p.id, { type: 'kick' });
      if (change === 'transfer') sim.giveItem(item.id, sim.addPlayer('other', { x: 3, z: 0 }).id);
      if (change === 'replacement') {
        // Hands hold one object: the only way to swap is to put the first one down.
        sim.act(p.id, { type: 'drop' });
        expect(sim.giveItem(sim.spawnItem({ kind: 'key', x: 0, y: 21, z: 0 }).id, p.id)).toBe(true);
      }
      if (change === 'behind') p.yaw = Math.PI;
      if (change === 'out-of-reach') item.z = -4;
      if (change === 'socket') item.socket = 'fixture';
      if (change === 'airborne') p.grounded = false;
      if (change === 'bracing') sim.act(p.id, { type: 'brace', on: true });
      advance(sim, 0.3);
      expect(item.thrownBy).toBeNull();
      expect(item.vz).toBe(0);
    });
  }
});

describe('posture and slopes', () => {
  it('server transforms also finish a released crouch after leaving an overhang', () => {
    const { sim, p } = scene();
    sim.physics.add({ kind: 'box', x: 0, z: 0, hx: 2, hz: 0.4, yaw: 0, y0: 21.7, y1: 22.5 });
    sim.act(p.id, { type: 'crouch', on: true });
    sim.act(p.id, { type: 'crouch', on: false });
    expect(p.pose).toBe('crouch');
    sim.setTransform(p.id, { ...p, z: -2 });
    sim.tick(0.02);
    expect(p.pose).toBe('stand');
  });

  it('crouching clears a low overhang while standing cannot; standing under it is deferred', () => {
    const { sim, p } = scene();
    sim.physics.add({ kind: 'box', x: 0, z: -2, hx: 2, hz: 0.4, yaw: 0, y0: 21.7, y1: 22.5 });
    for (let i = 0; i < 15; i++) sim.movePlayer(p.id, { moveX: 0, moveZ: -1 }, 0.02);
    expect(p.z).toBeGreaterThan(-1.2);
    sim.act(p.id, { type: 'crouch', on: true });
    for (let i = 0; i < 30; i++) sim.movePlayer(p.id, { moveX: 0, moveZ: -1, sprint: true }, 0.02);
    expect(p.z).toBeLessThan(-1.6);
    expect(p.speed).toBeLessThan(2.1);
    sim.act(p.id, { type: 'crouch', on: false });
    expect(p.pose).toBe('crouch');
    for (let i = 0; i < 50; i++) sim.movePlayer(p.id, { moveX: 0, moveZ: -1 }, 0.02);
    expect(p.pose).toBe('stand');
  });

  it('seated players slide down steep ramps while flat ground remains still, with arms available', () => {
    const { sim, p } = scene();
    sim.act(p.id, { type: 'sit', on: true });
    sim.movePlayer(p.id, { moveX: 0, moveZ: 0 }, 0.1);
    expect(p.z).toBe(0);
    sim.physics.add({ kind: 'ramp', x: 0, z: 0, hx: 4, hz: 5, yaw: 0, yLow: 21, yHigh: 31, thickness: 1 });
    p.y = 26;
    sim.act(p.id, { type: 'arms', left: 'side', right: 'up' });
    for (let i = 0; i < 20; i++) sim.movePlayer(p.id, { moveX: 0, moveZ: 0 }, 0.02);
    expect(p.z).toBeLessThan(-0.3);
    expect(p.y).toBeLessThan(26);
    expect(p).toMatchObject({ pose: 'sit', leftArm: 'side', rightArm: 'up' });
  });
});
