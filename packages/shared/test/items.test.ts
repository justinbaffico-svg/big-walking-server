import { describe, expect, it } from 'vitest';
import { ITEM_RADIUS, WorldSim, itemCarryPosition } from '../src/sim/WorldSim';
import { SPRINT_SPEED, WALK_SPEED } from '../src/world/physics';
import type { ItemKind } from '../src/protocol';

function scene(kind: ItemKind = 'gourd') {
  const sim = new WorldSim({ plugins: [], scatter: false });
  // A level platform isolates interaction rules from island slopes and puzzle geometry.
  sim.physics.add({ kind: 'box', x: 0, z: 0, hx: 100, hz: 100, yaw: 0, y0: 19, y1: 20 });
  const p = sim.addPlayer('walker', { x: 0, z: 0, yaw: 0 });
  const item = sim.spawnItem({ kind, x: 0, y: 20 + ITEM_RADIUS[kind], z: -0.9, resting: true });
  return { sim, p, item };
}

describe('carry, drop and throw', () => {
  for (const kind of ['gourd', 'tablet', 'bulb', 'timer', 'key', 'keyBlank', 'walkie'] as const) {
    it(`${kind}: pickup clears flight state and immediately sets the carry pose`, () => {
      const { sim, p, item } = scene(kind);
      Object.assign(item, { vx: 4, vy: 7, vz: -3, socket: 'old', thrownBy: 'old' });
      p.yaw = 1.2;
      p.pitch = 0.4;
      sim.giveItem(item.id, p.id);
      expect(item).toMatchObject({ ...itemCarryPosition(item, p), yaw: p.yaw, carriedBy: p.id, socket: null, thrownBy: null, vx: 0, vy: 0, vz: 0 });
      expect(p.carrying).toBe(item.id);
    });
  }

  it('drop and empty-space interact both release at the current hands without a toss or recatch', () => {
    for (const type of ['drop', 'interact'] as const) {
      const { sim, p, item } = scene();
      sim.giveItem(item.id, p.id);
      // Turn and move between ticks: release must use the latest carrier pose.
      p.x += 2;
      p.yaw = Math.PI / 2;
      p.pitch = -0.4;
      const anchor = itemCarryPosition(item, p);
      sim.act(p.id, { type });
      expect(item).toMatchObject({ ...anchor, vx: 0, vy: 0, vz: 0, carriedBy: null, thrownBy: null, resting: false });
      for (let i = 0; i < 40; i++) sim.tick(0.05);
      expect(item.carriedBy).toBeNull();
      expect(item.x).toBeCloseTo(anchor.x);
      expect(item.z).toBeCloseTo(anchor.z);
      expect(item.resting).toBe(true);
    }
  });

  it('throws start at the same carry anchor, with normalised aim and bounded power', () => {
    const { sim, p, item } = scene();
    sim.giveItem(item.id, p.id);
    p.yaw = 0.8;
    p.pitch = 0.6;
    const anchor = itemCarryPosition(item, p);
    sim.act(p.id, { type: 'throw', dir: { x: 0, y: 3, z: -4 }, power: 100 });
    expect(item).toMatchObject({ ...anchor, vx: 0, vy: 11, vz: -12, carriedBy: null, thrownBy: p.id, thrownAt: 0 });
    sim.tick(0.05);
    expect(item.carriedBy).toBeNull();
    expect(item.y).toBeGreaterThan(anchor.y);
  });

  it('ignores invalid throw vectors and powers without corrupting or releasing the item', () => {
    const { sim, p, item } = scene();
    sim.giveItem(item.id, p.id);
    for (const [dir, power] of [[{ x: 0, y: 0, z: 0 }, 8], [{ x: NaN, y: 0, z: 1 }, 8], [{ x: 0, y: 0, z: 1 }, Infinity]] as const) {
      sim.act(p.id, { type: 'throw', dir, power });
      expect(p.carrying).toBe(item.id);
      expect(item.carriedBy).toBe(p.id);
      expect(Number.isFinite(item.x)).toBe(true);
    }
  });

  it('handover releases the previous owner and clears all flight velocity', () => {
    const { sim, p, item } = scene('timer');
    const other = sim.addPlayer('receiver', { x: 1, z: 0, yaw: 0.5 });
    sim.giveItem(item.id, p.id);
    sim.act(p.id, { type: 'interact', target: `player:${other.id}` });
    expect(p.carrying).toBeNull();
    expect(other.carrying).toBe(item.id);
    expect(item).toMatchObject({ ...itemCarryPosition(item, other), vx: 0, vy: 0, vz: 0, carriedBy: other.id });
  });
});

describe('deterministic foot contact', () => {
  function kick(sprint = false, network = false) {
    const s = scene('timer');
    if (network) s.sim.setTransform(s.p.id, { ...s.p, z: -(sprint ? SPRINT_SPEED : WALK_SPEED) * 0.05, speed: sprint ? SPRINT_SPEED : WALK_SPEED });
    else s.sim.movePlayer(s.p.id, { moveX: 0, moveZ: -1, sprint }, 0.05);
    s.sim.tick(0.05);
    return s;
  }

  it('walking nudges a resting item; sprinting punts it farther and upward', () => {
    const walk = kick();
    const sprint = kick(true);
    expect(walk.item.resting).toBe(false);
    expect(walk.item.vz).toBeLessThan(-1);
    expect(walk.item.z).toBeLessThan(-0.9);
    expect(sprint.item.vz).toBeLessThan(walk.item.vz * 2);
    expect(sprint.item.vy).toBeGreaterThan(1);
    expect(sprint.item.y).toBeGreaterThan(walk.item.y);
  });

  it('server transforms and local movement produce exactly the same contact outcome', () => {
    for (const sprint of [false, true]) {
      expect(kick(sprint, true).sim.snapshot()).toEqual(kick(sprint).sim.snapshot());
    }
  });

  it('uses actual travel direction when strafing, regardless of view yaw', () => {
    const { sim, p, item } = scene('bulb');
    item.x = 0.7;
    item.z = 0;
    p.yaw = Math.PI;
    sim.movePlayer(p.id, { moveX: 1, moveZ: 0 }, 0.05);
    sim.tick(0.05);
    expect(item.vx).toBeGreaterThan(1);
    expect(item.vz).toBeCloseTo(0);
  });

  it('sweeps the whole movement segment instead of missing an item between endpoints', () => {
    const { sim, p, item } = scene('key');
    item.z = -0.7;
    sim.setTransform(p.id, { ...p, z: -1.4, speed: SPRINT_SPEED });
    sim.tick(0.05);
    expect(item.vz).toBeLessThan(-5);
  });

  for (const state of ['stationary', 'away', 'airborne', 'socket', 'carried', 'pedestal', 'teleport', 'miss'] as const) {
    it(`does not kick an item when ${state}`, () => {
      const { sim, p, item } = scene('timer');
      if (state === 'socket') item.socket = 'pot';
      if (state === 'carried') sim.giveItem(item.id, p.id);
      if (state === 'pedestal') item.y += 0.8;
      if (state === 'miss') item.x = 2;
      const original = { x: item.x, y: item.y, z: item.z };
      if (state === 'airborne') sim.setTransform(p.id, { ...p, z: -0.2, grounded: false, speed: WALK_SPEED });
      else if (state === 'teleport') sim.setTransform(p.id, { ...p, z: -10, speed: WALK_SPEED });
      else if (state !== 'stationary') sim.movePlayer(p.id, { moveX: 0, moveZ: state === 'away' ? 1 : -1 }, 0.05);
      sim.tick(0.05);
      expect(item.vx).toBe(0);
      expect(item.vz).toBe(0);
      if (state !== 'carried') expect(item).toMatchObject({ ...original, resting: true });
    });
  }

  it('consumes movement once so stale speed cannot repeatedly kick a nearby item', () => {
    const { sim, p, item } = kick();
    for (let i = 0; i < 20; i++) sim.tick(0.05);
    Object.assign(item, { x: p.x, y: p.y + ITEM_RADIUS.timer, z: p.z - 0.5, resting: true, vx: 0, vy: 0, vz: 0 });
    sim.tick(0.05);
    expect(item.resting).toBe(true);
    expect(item.vz).toBe(0);
  });
});

it('mirror clients leave foot impulses to the authoritative server', () => {
  const sim = new WorldSim({ plugins: [], scatter: false, mirror: true });
  sim.physics.add({ kind: 'box', x: 0, z: 0, hx: 100, hz: 100, yaw: 0, y0: 19, y1: 20 });
  const p = sim.addPlayer('p', { x: 0, z: 0 });
  const item = sim.spawnItem({ kind: 'timer', x: 0, y: 20.3, z: -0.9, resting: true });
  sim.movePlayer(p.id, { moveX: 0, moveZ: -1, sprint: true }, 0.05);
  sim.tick(0.05);
  expect(item.resting).toBe(true);
  expect(item.vz).toBe(0);
});

it('does not punt a falling item or replay a disconnected player foot contact', () => {
  for (const disconnected of [false, true]) {
    const { sim, p, item } = scene('timer');
    if (!disconnected) Object.assign(item, { resting: false, vy: -0.2 });
    sim.movePlayer(p.id, { moveX: 0, moveZ: -1, sprint: true }, 0.05);
    if (disconnected) sim.removePlayer(p.id);
    sim.tick(0.05);
    expect(item.vz).toBe(0);
  }
});

it('a seated downward carry stays above the floor for all item shapes', () => {
  for (const kind of ['gourd', 'tablet', 'bulb', 'timer', 'key', 'keyBlank', 'walkie'] as const) {
    const { p, item } = scene(kind);
    p.pose = 'sit';
    p.pitch = -1.1;
    expect(itemCarryPosition(item, p).y - ITEM_RADIUS[kind]).toBeGreaterThan(p.y);
  }
});

it('released items settle and remain pickable after both a toss and a charged throw', () => {
  for (const power of [4, 15]) {
    const { sim, p, item } = scene('timer');
    sim.giveItem(item.id, p.id);
    sim.act(p.id, { type: 'throw', dir: { x: 0, y: 0.18, z: -1 }, power });
    for (let i = 0; i < 200; i++) sim.tick(0.05);
    expect(item.resting).toBe(true);
    expect(item.carriedBy).toBeNull();
    Object.assign(p, { x: item.x, z: item.z + 0.9 });
    sim.act(p.id, { type: 'interact', target: `item:${item.id}` });
    expect(p.carrying).toBe(item.id);
  }
});
