import { describe, expect, it } from 'vitest';
import {
  FALL_KNOCK_DROP,
  GRADED_PATHS,
  ITEM_RADIUS,
  LANDMARK_ANCHORS,
  PLOT_ANCHORS,
  LOST_ITEM_TIMEOUT,
  MAX_WALK_SLOPE,
  MAX_WALK_SLOPE_DEG,
  SPAWN,
  STEEP_RESCUE_AFTER,
  STEP_UP,
  TRAILS,
  BODY_HEIGHT,
  SPRINT_SPEED,
  WALK_SPEED,
  WorldSim,
  createIslandSim,
  getScatter,
  paddedHeight,
  rotateY,
  stepCharacter,
  getPuzzle,
  goTo,
  terrainHeight,

  type ItemKind,
  type PlayerState,
  type RampSolid,
  type Solid,
} from '../src/index';

/**
 * Step 6 traversal realism: natural ground steeper than MAX_WALK_SLOPE cannot be walked up, real falls
 * knock the held object loose, loose things tumble off steep ground, and anything lost goes home.
 */

const DT = 0.05;
const slopeAt = (sim: WorldSim, x: number, z: number) => {
  const s = sim.physics.supportAt(x, z, terrainHeight(x, z));
  return Math.hypot(s.gx, s.gz);
};
/** The flat spawn beach, with nothing else around. */
const beach = (plugins: string[] = []) => new WorldSim({ plugins: plugins.map(getPuzzle), scatter: false });
const G = () => terrainHeight(SPAWN.x, SPAWN.z);
const box = (x: number, z: number, h: number, half = 1.5): Solid => ({ kind: 'box', x, z, hx: half, hz: half, yaw: 0, y0: G() - 1, y1: G() + h });

function walk(sim: WorldSim, p: PlayerState, dx: number, dz: number, seconds: number, extra: { jump?: boolean; sprint?: boolean } = {}) {
  for (let t = 0; t < seconds; t += DT) {
    sim.movePlayer(p.id, { moveX: dx, moveZ: dz, ...extra }, DT);
    sim.tick(DT);
  }
}
function settle(sim: WorldSim, p: PlayerState, seconds = 2) {
  walk(sim, p, 0, 0, seconds);
}
function carry(sim: WorldSim, p: PlayerState, kind: ItemKind = 'walkie') {
  const item = sim.spawnItem({ kind, x: p.x, y: p.y + 1, z: p.z });
  expect(sim.giveItem(item.id, p.id)).toBe(true);
  return item;
}

// A natural granite cliff below the Puzzle 04 overlook: a firm beach at its foot, ≥5 m of >54° rock above.
const CLIFF_FOOT = { x: 94, z: 187 };

describe('steep ground', () => {
  it('the fixture is real: firm beach, then natural ground well past the limit', () => {
    const sim = createIslandSim({ puzzles: [] });
    expect(slopeAt(sim, CLIFF_FOOT.x, CLIFF_FOOT.z)).toBeLessThan(0.3);
    for (let k = 3; k <= 6; k += 0.5) expect(slopeAt(sim, CLIFF_FOOT.x, CLIFF_FOOT.z - k)).toBeGreaterThan(1.3);
    expect(terrainHeight(CLIFF_FOOT.x, CLIFF_FOOT.z - 7) - terrainHeight(CLIFF_FOOT.x, CLIFF_FOOT.z)).toBeGreaterThan(5);
    expect(MAX_WALK_SLOPE).toBeCloseTo(Math.tan((MAX_WALK_SLOPE_DEG * Math.PI) / 180));
  });

  it(`natural ground steeper than ${MAX_WALK_SLOPE_DEG}° cannot be walked or sprinted up; the same climb works with the limit lifted`, () => {
    for (const sprint of [false, true]) {
      const sim = createIslandSim({ puzzles: [] });
      const p = sim.addPlayer('climber', CLIFF_FOOT);
      const y0 = p.y;
      walk(sim, p, 0, -1, 8, { sprint });
      expect(p.y - y0).toBeLessThan(1.5);

      const free = createIslandSim({ puzzles: [] });
      free.physics.walkSlope = Infinity;
      const q = free.addPlayer('climber', CLIFF_FOOT);
      walk(free, q, 0, -1, 8, { sprint });
      expect(q.y - y0).toBeGreaterThan(8);
    }
  });

  it('jumping cannot hop you up it either: there is no footing to jump from', () => {
    const sim = createIslandSim({ puzzles: [] });
    const p = sim.addPlayer('climber', CLIFF_FOOT);
    const y0 = p.y;
    walk(sim, p, 0, -1, 10, { jump: true });
    expect(p.y - y0).toBeLessThan(2.5);
    // Standing on the face itself: a jump request does nothing.
    const q = sim.addPlayer('stuck', { x: CLIFF_FOOT.x, z: CLIFF_FOOT.z - 4.5 });
    expect(sim.physics.steepAt(q.x, q.z, q.y)).toBe(true);
    sim.movePlayer(q.id, { moveX: 0, moveZ: 0, jump: true }, DT);
    expect(q.vy).toBeLessThanOrEqual(0);
  });

  it('on too-steep ground you slip down to firm footing, gathering bounded speed', () => {
    const sim = createIslandSim({ puzzles: [] });
    const p = sim.addPlayer('slider', { x: CLIFF_FOOT.x, z: CLIFF_FOOT.z - 5 });
    const y0 = p.y;
    let top = 0;
    for (let t = 0; t < 3; t += DT) {
      sim.movePlayer(p.id, { moveX: 0, moveZ: 0 }, DT);
      top = Math.max(top, Math.hypot(p.slipX ?? 0, p.slipZ ?? 0));
    }
    expect(p.y).toBeLessThan(y0 - 2);
    expect(top).toBeGreaterThan(1);
    expect(top).toBeLessThanOrEqual(7 + 1e-9);
    expect(sim.physics.steepAt(p.x, p.z, p.y)).toBe(false);
    // Firm ground soaks the slide up quickly.
    settle(sim, p, 1);
    expect(Math.hypot(p.slipX ?? 0, p.slipZ ?? 0)).toBe(0);
  });

  it('built ramps and stairs are footing at any angle; a 38° stair is walked straight up', () => {
    const sim = beach();
    const g = G();
    // 5 m rise over 6.4 m (38°), low end at local -hz.
    const ramp: RampSolid = { kind: 'ramp', x: 0, z: SPAWN.z - 6, hx: 1.2, hz: 3.2, yaw: Math.PI, yLow: g, yHigh: g + 5, thickness: 0.6 };
    sim.physics.add(ramp, { kind: 'box', x: 0, z: SPAWN.z - 11.2, hx: 2, hz: 2, yaw: 0, y0: g, y1: g + 5 });
    expect(sim.physics.supportAt(0, SPAWN.z - 6, g + 3).natural).toBe(false);
    const p = sim.addPlayer('stairs', { x: 0, z: SPAWN.z - 2 });
    walk(sim, p, 0, -1, 3);
    expect(p.y).toBeGreaterThan(g + 4.8);
  });

  it("the island's constructed ramps and stairs are exempt from the slope limit", () => {
    const sim = createIslandSim();
    const ramps = [...sim.puzzles.values()].flatMap((rt) => rt.geom.solids.filter((s): s is RampSolid => s.kind === 'ramp'));
    expect(ramps.length).toBeGreaterThan(80); // Red Tower spiral, seaside stair, two-cliff ramps, 09 outcrops…
    for (const r of ramps) {
      const top = Math.max(r.yLow, r.yHigh);
      expect(sim.physics.supportAt(r.x, r.z, top).natural).toBe(false);
    }
  });

  it('the two-cliff relay ramp (≈27°) and the seaside stair (≈34°) still walk straight up', () => {
    const sim = createIslandSim({ puzzles: ['14-two-cliff-relay', '12-seaside-elevator'] });
    for (const id of ['p14:ramp', 'p12:stair']) {
      const r = [...sim.puzzles.values()].flatMap((rt) => rt.geom.solids).find((s) => s.id === id) as RampSolid;
      const up = { x: Math.sin(r.yaw), z: Math.cos(r.yaw) }; // local +z rotated into the world
      const foot = { x: r.x - up.x * (r.hz + 0.6), z: r.z - up.z * (r.hz + 0.6) };
      const p = sim.addPlayer(id, foot);
      let top = p.y;
      for (let t = 0; t < ((2 * r.hz) / 4.4) * 1.3; t += DT) {
        walk(sim, p, up.x, up.z, DT);
        top = Math.max(top, p.y);
      }
      expect(top, id).toBeGreaterThan(r.yHigh - 0.3);
      sim.removePlayer(id);
    }
  });

  it('tall boulders need a jump: walking bumps off, jumping lands on top, the steep shoulder slides you off', () => {
    const sim = beach();
    const g = G();
    sim.physics.add({ kind: 'dome', x: 0, z: SPAWN.z - 3, y: g - 0.2, r: 1.6, h: 1.4 });
    const p = sim.addPlayer('hiker', { x: 0, z: SPAWN.z + 1 });
    walk(sim, p, 0, -1, 2);
    expect(p.y).toBeCloseTo(g, 1);
    walk(sim, p, 0, 1, 0.3);
    walk(sim, p, 0, -1, 0.5, { jump: true });
    walk(sim, p, 0, -0.2, 0.15);
    settle(sim, p, 0.5);
    expect(p.y).toBeGreaterThan(g + 1);
    const shoulder = sim.addPlayer('shoulder', { x: 1.35, z: SPAWN.z - 3 });
    expect(sim.physics.steepAt(shoulder.x, shoulder.z, shoulder.y)).toBe(true);
    settle(sim, shoulder, 2);
    expect(shoulder.y).toBeCloseTo(g, 1);
  });
});

describe('falls knock the held object loose', () => {
  /** A tower of a given height on the beach; the walker starts on top facing -Z (off the north edge). */
  function ledge(h: number) {
    const sim = beach();
    sim.physics.add(box(0, SPAWN.z, h));
    const p = sim.addPlayer('faller', { x: 0, z: SPAWN.z });
    p.y = sim.physics.groundAt(p.x, p.z, 999);
    settle(sim, p, 0.3);
    return { sim, p };
  }

  it(`stepping off ${FALL_KNOCK_DROP} m or less keeps it; a 4.5 m fall drops it with forward momentum`, () => {
    for (const h of [1, 2.5, 2.9]) {
      const { sim, p } = ledge(h);
      const item = carry(sim, p);
      walk(sim, p, 0, -1, 1.5);
      settle(sim, p);
      expect(p.y, `${h} m`).toBeCloseTo(G(), 1);
      expect(p.carrying, `${h} m`).toBe(item.id);
    }
    const { sim, p } = ledge(4.5);
    const item = carry(sim, p);
    let knocked = false;
    for (let t = 0; t < 1.5 && !knocked; t += DT) {
      walk(sim, p, 0, -1, DT);
      knocked = !p.carrying;
    }
    expect(knocked).toBe(true);
    expect(item.carriedBy).toBeNull();
    expect(item.vz).toBeLessThan(-1); // carried on in the walking direction
    expect(item.vy).toBeGreaterThan(0);
    expect(sim.drainEvents().some((e) => e.type === 'sfx' && e.name === 'drop')).toBe(true);
    for (let i = 0; i < 80; i++) sim.tick(DT);
    expect(item.resting).toBe(true);
    expect(Math.hypot(item.x - p.x, item.z - p.z)).toBeLessThan(6);
  });

  it('tumbling more than 3 m down a too-steep face shakes it loose too, once', () => {
    const sim = createIslandSim({ puzzles: [] });
    const p = sim.addPlayer('tumbler', { x: CLIFF_FOOT.x, z: CLIFF_FOOT.z - 6.5 });
    const y0 = p.y;
    const item = carry(sim, p);
    let knockedAt: number | null = null;
    for (let t = 0; t < 3 && knockedAt === null; t += DT) {
      sim.movePlayer(p.id, { moveX: 0, moveZ: 0 }, DT);
      sim.tick(DT);
      if (!p.carrying) knockedAt = y0 - p.y;
    }
    expect(knockedAt).not.toBeNull();
    expect(knockedAt!).toBeGreaterThan(FALL_KNOCK_DROP);
    expect(item.carriedBy).toBeNull();
    // Picking something else up mid-slide is not knocked out again by the same fall.
    const other = carry(sim, p, 'tablet');
    settle(sim, p, 2);
    expect(p.carrying).toBe(other.id);
  });

  it('a plain jump and a jump off a 1.7 m ledge are not falls', () => {
    const flat = beach();
    const a = flat.addPlayer('hopper', { x: 0, z: SPAWN.z });
    const one = carry(flat, a);
    for (let k = 0; k < 4; k++) {
      walk(flat, a, 0, 0, 0.05, { jump: true });
      settle(flat, a, 1);
    }
    expect(a.carrying).toBe(one.id);

    const { sim, p } = ledge(1.7);
    const two = carry(sim, p);
    walk(sim, p, 0, -1, 0.4, { jump: true });
    walk(sim, p, 0, -1, 1);
    settle(sim, p);
    expect(p.y).toBeCloseTo(G(), 1);
    expect(p.carrying).toBe(two.id);
  });

  it('dismounting from the top of a three-high stack is not a fall', () => {
    const sim = beach();
    const [base, mid, top] = ['base', 'mid', 'top'].map((id, k) => sim.addPlayer(id, { x: 0, z: SPAWN.z + k * 0.8 }));
    sim.act(base.id, { type: 'brace', on: true });
    expect(sim.tryClimb(mid, base.id)).toBe(true);
    sim.act(mid.id, { type: 'brace', on: true });
    expect(sim.tryClimb(top, base.id)).toBe(true);
    sim.tick(DT);
    expect(top.y - base.y).toBeGreaterThan(FALL_KNOCK_DROP);
    const item = carry(sim, top);
    sim.movePlayer(top.id, { moveX: 0, moveZ: 0, jump: true }, DT);
    expect(top.ridingOn).toBeNull();
    settle(sim, top, 2);
    expect(top.y).toBeCloseTo(G(), 1);
    expect(top.carrying).toBe(item.id);
  });

  it('a seated slide down a long steep slope and a simulation teleport are not falls', () => {
    const sim = createIslandSim({ puzzles: [] });
    const p = sim.addPlayer('sitter', { x: CLIFF_FOOT.x, z: CLIFF_FOOT.z - 6.5 });
    const y0 = p.y;
    const item = carry(sim, p);
    sim.act(p.id, { type: 'sit', on: true });
    settle(sim, p, 4);
    expect(y0 - p.y).toBeGreaterThan(FALL_KNOCK_DROP);
    expect(p.carrying).toBe(item.id);

    const { sim: s2, p: q } = ledge(6);
    const two = carry(s2, q);
    Object.assign(q, { x: 0, y: G(), z: SPAWN.z + 3, vy: 0, grounded: true });
    q.tp++;
    settle(s2, q, 1);
    expect(q.carrying).toBe(two.id);
  });

  it('the room server applies the same rule to networked transforms; a mirrored client never moves items', () => {
    for (const mirror of [false, true]) {
      const sim = new WorldSim({ plugins: [], scatter: false, mirror });
      sim.physics.add(box(0, SPAWN.z, 6));
      const p = sim.addPlayer('remote', { x: 0, z: SPAWN.z });
      const top = sim.physics.groundAt(0, SPAWN.z, 999);
      const item = carry(sim, p);
      const send = (z: number, y: number, vy: number, grounded: boolean) =>
        sim.setTransform(p.id, { x: 0, y, z, yaw: 0, pitch: 0, speed: 4.4, vy, grounded });
      send(SPAWN.z, top, 0, true);
      send(SPAWN.z - 1.8, top, 0, false);
      for (let k = 1; k <= 6; k++) send(SPAWN.z - 1.8 - k * 0.2, top - k, -k * 3, false);
      send(SPAWN.z - 3.2, G(), 0, true);
      sim.tick(DT);
      expect(p.carrying, mirror ? 'mirror' : 'server').toBe(mirror ? item.id : null);
    }
  });

  it('a short networked step down, or a client-side jump across the map, is not a fall', () => {
    const sim = beach();
    const p = sim.addPlayer('remote', { x: 0, z: SPAWN.z });
    const item = carry(sim, p);
    sim.setTransform(p.id, { x: 0, y: G() + 2, z: SPAWN.z, yaw: 0, pitch: 0, speed: 0, vy: 0, grounded: false });
    sim.setTransform(p.id, { x: 0, y: G(), z: SPAWN.z - 0.2, yaw: 0, pitch: 0, speed: 4, vy: 0, grounded: true });
    sim.setTransform(p.id, { x: 0, y: G() + 9, z: SPAWN.z, yaw: 0, pitch: 0, speed: 0, vy: 0, grounded: false });
    sim.setTransform(p.id, { x: 6, y: G(), z: SPAWN.z, yaw: 0, pitch: 0, speed: 0, vy: 0, grounded: true });
    expect(p.carrying).toBe(item.id);
  });

  it('backpack and hip items are strapped in, and a worn Golden Head stays on', () => {
    const { sim, p } = ledge(5);
    p.backpack = true;
    p.belt = true;
    const back = carry(sim, p, 'map');
    sim.act(p.id, { type: 'holster', slot: 'back' });
    const hip = carry(sim, p, 'compass');
    sim.act(p.id, { type: 'holster', slot: 'hip' });
    const hands = carry(sim, p, 'tablet');
    walk(sim, p, 0, -1, 1.5);
    expect(p.carrying).toBeNull();
    expect(hands.carriedBy).toBeNull();
    expect([p.backItem, p.hipItem]).toEqual([back.id, hip.id]);
    expect([back.stowed, hip.stowed]).toEqual(['back', 'hip']);

    const s2 = ledge(5);
    const head = carry(s2.sim, s2.p, 'goldenHead');
    walk(s2.sim, s2.p, 0, -1, 1.5);
    expect(s2.p.y).toBeCloseTo(G(), 1);
    expect(s2.p.carrying).toBe(head.id);
  });
});

describe('loose items on steep ground', () => {
  it('a dropped item tumbles down too-steep ground and settles on firm footing', () => {
    const sim = createIslandSim({ puzzles: [] });
    const at = { x: CLIFF_FOOT.x, z: CLIFF_FOOT.z - 5 };
    const item = sim.spawnItem({ kind: 'gourd', x: at.x, y: terrainHeight(at.x, at.z) + ITEM_RADIUS.gourd, z: at.z });
    const y0 = item.y;
    for (let i = 0; i < 200 && !item.resting; i++) sim.tick(DT);
    expect(item.resting).toBe(true);
    expect(item.y).toBeLessThan(y0 - 2);
    expect(sim.physics.steepAt(item.x, item.z, item.y)).toBe(false);
  });

  it('the same item rests where it lands on ground you could stand on', () => {
    const sim = beach();
    const item = sim.spawnItem({ kind: 'gourd', x: 0, y: G() + 1, z: SPAWN.z });
    for (let i = 0; i < 40; i++) sim.tick(DT);
    expect(item.resting).toBe(true);
    expect(Math.hypot(item.x, item.z - SPAWN.z)).toBeLessThan(0.01);
  });

  it('something knocked over the sea cliff into deep water goes straight home', () => {
    const sim = createIslandSim({ puzzles: ['04-cave-telescope-box'] });
    const rt = sim.puzzles.get('04-cave-telescope-box')!;
    let z = SPAWN.z;
    while (terrainHeight(SPAWN.x, z) > -2) z += 1;
    const item = sim.spawnItem({ kind: 'tablet', x: SPAWN.x, y: 3, z, owner: rt.plugin.id });
    for (let i = 0; i < 40; i++) sim.tick(DT);
    expect(Math.hypot(item.x - rt.geom.dispense.x, item.z - rt.geom.dispense.z)).toBeLessThan(2);
  });
});

describe('lost things go home so puzzles never soft-lock', () => {
  /** A narrow 3 m well on the beach: nobody can stand within reach of its bottom. */
  function well(sim: WorldSim, x: number, z: number) {
    const g = terrainHeight(x, z);
    const wall = (dx: number, dz: number, hx: number, hz: number): Solid => ({ kind: 'box', x: x + dx, z: z + dz, hx, hz, yaw: 0, y0: g - 1, y1: g + 3 });
    sim.physics.add(wall(-1.8, 0, 1.5, 3.3), wall(1.8, 0, 1.5, 3.3), wall(0, -1.8, 0.3, 1.5), wall(0, 1.8, 0.3, 1.5));
  }

  it('reward gourds, keys and puzzle items lost down a well return after LOST_ITEM_TIMEOUT, not before', () => {
    const sim = createIslandSim({ puzzles: ['hub', '01-blue-pegboard'] });
    const x = SPAWN.x + 4, z = SPAWN.z + 2;
    well(sim, x, z);
    const items = [
      sim.spawnItem({ kind: 'gourd', owner: '01-blue-pegboard', rewardOf: '01-blue-pegboard', x, y: terrainHeight(x, z) + 2, z }),
      sim.spawnItem({ kind: 'key', owner: 'hub', x, y: terrainHeight(x, z) + 2.5, z }),
      sim.spawnItem({ kind: 'tablet', owner: '01-blue-pegboard', x, y: terrainHeight(x, z) + 3, z }),
    ];
    for (let t = 0; t < 3; t += DT) sim.tick(DT);
    for (const it of items) {
      expect(it.resting, it.kind).toBe(true);
      expect(sim.itemReachable(it), it.kind).toBe(false);
    }
    // They settled within the first ~1.5 s: still there just before the timeout runs out…
    for (let t = 3; t < LOST_ITEM_TIMEOUT - 0.5; t += DT) sim.tick(DT);
    for (const it of items) expect(Math.hypot(it.x - x, it.z - z), it.kind).toBeLessThan(0.5);
    // …and home just after it: the pegboard's dispenser, and for the hub key (whose dispenser is the
    // still-raised drawbridge over the sea) the hub's own plaza.
    for (let t = 0; t < 6; t += DT) sim.tick(DT);
    for (const it of items) {
      const rt = sim.puzzles.get(it.owner!)!.geom;
      const home = it.owner === 'hub' ? rt.spawns[0] : rt.dispense;
      expect(Math.hypot(it.x - home.x, it.z - home.z), it.kind).toBeLessThan(1.5);
      expect(it.resting && sim.itemReachable(it), it.kind).toBe(true);
    }
  });

  it('an item that never settles (pinned on a steep face) also goes home after the timeout', () => {
    const sim = createIslandSim({ puzzles: ['04-cave-telescope-box'] });
    const at = { x: CLIFF_FOOT.x, z: CLIFF_FOOT.z - 5 };
    const fy = terrainHeight(at.x, at.z);
    // A U-shaped fence on the face catches it on the slope.
    const fence = (x: number, z: number, hx: number, hz: number): Solid => ({ kind: 'box', x, z, hx, hz, yaw: 0, y0: fy - 4, y1: fy + 3 });
    sim.physics.add(fence(at.x, at.z + 0.9, 1.2, 0.2), fence(at.x - 1, at.z - 0.5, 0.2, 1.6), fence(at.x + 1, at.z - 0.5, 0.2, 1.6));
    const item = sim.spawnItem({ kind: 'gourd', owner: '04-cave-telescope-box', x: at.x, y: fy + 0.4, z: at.z });
    for (let t = 0; t < LOST_ITEM_TIMEOUT - 2; t += DT) sim.tick(DT);
    expect(item.resting).toBe(false);
    expect(Math.hypot(item.x - at.x, item.z - at.z)).toBeLessThan(2);
    for (let t = 0; t < 4; t += DT) sim.tick(DT);
    const home = sim.puzzles.get('04-cave-telescope-box')!.geom.dispense;
    expect(Math.hypot(item.x - home.x, item.z - home.z)).toBeLessThan(1.5);
  });

  it('items left lying anywhere reachable are never sent home, however long they wait', () => {
    const sim = createIslandSim({ puzzles: ['01-blue-pegboard'] });
    const item = sim.spawnItem({ kind: 'tablet', owner: '01-blue-pegboard', x: SPAWN.x + 2, y: G() + 1, z: SPAWN.z });
    for (let t = 0; t < LOST_ITEM_TIMEOUT * 4; t += 0.1) sim.tick(0.1);
    expect(Math.hypot(item.x - SPAWN.x - 2, item.z - SPAWN.z)).toBeLessThan(0.01);
  });
});

describe('stuck on steep ground', () => {
  it(`after ${STEEP_RESCUE_AFTER} s pinned on a steep face you are put back on your last firm footing`, () => {
    const sim = beach();
    const g = G();
    // A granite boulder against a wall: its shoulder slides you into the wall and never lets go.
    sim.physics.add({ kind: 'dome', x: 0, z: SPAWN.z - 4, y: g - 0.5, r: 2.4, h: 2.6 }, { kind: 'box', x: 2.4, z: SPAWN.z - 4, hx: 0.3, hz: 3, yaw: 0, y0: g - 1, y1: g + 4 });
    const p = sim.addPlayer('pinned', { x: 0, z: SPAWN.z + 1 });
    settle(sim, p, 0.5);
    const safe = { x: p.x, y: p.y, z: p.z };
    Object.assign(p, { x: 1.75, y: sim.physics.groundAt(1.75, SPAWN.z - 4, 999), z: SPAWN.z - 4 });
    expect(sim.physics.steepAt(p.x, p.z, p.y)).toBe(true);
    const tp = p.tp;
    settle(sim, p, STEEP_RESCUE_AFTER - 1);
    expect(p.tp).toBe(tp);
    settle(sim, p, 2);
    expect(p.tp).toBe(tp + 1);
    expect(Math.hypot(p.x - safe.x, p.z - safe.z)).toBeLessThan(0.01);
    expect(p.y).toBeCloseTo(safe.y);
  });
});

describe('the island is still navigable with the slope limit', () => {
  it('graded footpaths stay within the limit along their centre line', () => {
    const sim = createIslandSim({ puzzles: [] });
    for (const g of GRADED_PATHS) {
      const len = Math.hypot(g.bx - g.ax, g.bz - g.az);
      // A path that starts flush with a built step has a seam behind it; you walk on the step there.
      for (let u = g.ya === undefined ? 0.25 : 0.75; u < len - 0.25; u += 0.25) {
        const x = g.ax + ((g.bx - g.ax) * u) / len;
        const z = g.az + ((g.bz - g.az) * u) / len;
        expect(slopeAt(sim, x, z), `${g.ax},${g.az} @${u}`).toBeLessThan(MAX_WALK_SLOPE);
      }
    }
  });

  /** Drives one bot with the shared goTo helper; returns whether it arrived. */
  function drive(sim: WorldSim, id: string, x: number, z: number, tol: number, timeout: number, maxDetours = 40): boolean {
    const task = goTo(sim, id, x, z, { tol, timeout, maxDetours });
    for (let t = 0; t < timeout + 5; t += DT) {
      const r = task.next();
      if (r.done) return r.value;
      sim.applyIntent(id, r.value ?? {}, DT);
      sim.tick(DT);
      sim.drainEvents();
    }
    return false;
  }
  /** Every puzzle/landmark plot (and its extra pads): routes walk around other puzzles' buildings. */
  const PLOTS = [...PLOT_ANCHORS, ...LANDMARK_ANCHORS].flatMap((a) => [
    { id: a.puzzleId, x: a.x, z: a.z, r: a.padRadius },
    ...(a.extraPads ?? []).map((e) => ({ id: a.puzzleId, x: e.x, z: e.z, r: e.r })),
  ]);
  type Plot = (typeof PLOTS)[number];
  const plotAt = (x: number, z: number, margin = 1) => PLOTS.find((q) => Math.hypot(x - q.x, z - q.z) < q.r + margin);
  const fits = (sim: WorldSim, x: number, z: number) => {
    const y = sim.physics.groundAt(x, z, terrainHeight(x, z) + 0.3);
    const c = sim.physics.collide(x, z, y);
    return Math.hypot(c.x - x, c.z - z) < 0.01 && !sim.physics.steepAt(x, z, y);
  };

  it('a bot walks every trail, both ways, end to end', () => {
    const sim = createIslandSim({ unlockBridge: true });
    const failures: string[] = [];
    TRAILS.forEach((trail, i) => {
      for (const dir of ['out', 'back']) {
        const pts = dir === 'out' ? trail : [...trail].reverse();
        // Follow the trail itself every few metres. Trail ends inside a building are reached at its door.
        const line: Array<{ x: number; z: number }> = [];
        for (let k = 0; k < pts.length - 1; k++) {
          const [ax, az] = pts[k], [bx, bz] = pts[k + 1];
          const len = Math.hypot(bx - ax, bz - az);
          for (let u = 0; u < len; u += 3) line.push({ x: ax + ((bx - ax) * u) / len, z: az + ((bz - az) * u) / len });
        }
        const end = { x: pts[pts.length - 1][0], z: pts[pts.length - 1][1] };
        // Stops inside a plot are skipped (its building is walked around); a trail ending at a plot is
        // done on reaching that plot's edge.
        const endPlot = plotAt(end.x, end.z, 0);
        const stops = [
          ...line.filter((q) => !plotAt(q.x, q.z) && fits(sim, q.x, q.z)).map((q) => ({ ...q, tol: 1.5 })),
          { ...end, tol: endPlot ? endPlot.r + 1.5 : 1.5 },
        ];
        const id = `trail${i}${dir}`;
        const p = sim.addPlayer(id, { x: stops[0].x, z: stops[0].z });
        p.y = sim.physics.groundAt(p.x, p.z, terrainHeight(p.x, p.z) + 0.3);
        const carried = sim.spawnItem({ kind: 'walkie', x: p.x, y: p.y + 1, z: p.z });
        sim.giveItem(carried.id, id);
        for (const s of stops.slice(1)) {
          if (!travel(sim, id, s, s.tol)) {
            failures.push(`trail ${i} ${dir}: stuck at (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}) before (${s.x}, ${s.z})`);
            break;
          }
        }
        // Walking the trails is never a fall.
        if (!p.carrying) failures.push(`trail ${i} ${dir}: dropped its walkie`);
        sim.removePlayer(id);
        sim.items.delete(carried.id);
      }
    });
    expect(failures).toEqual([]);
  });

  /** Walk straight there; if a building is in the way, pick a route around it like a person would. */
  function travel(sim: WorldSim, id: string, to: { x: number; z: number }, tol: number, direct = true): boolean {
    if (direct && drive(sim, id, to.x, to.z, tol, 60, 4)) return true;
    // Plan a route; if a leg goes wrong, re-plan from wherever the walker ended up.
    for (let attempt = 0; attempt < 3; attempt++) {
      const here = sim.players.get(id)!;
      if (Math.hypot(here.x - to.x, here.z - to.z) <= tol) return true;
      // Other puzzles' plots are out of bounds for the route (except the one we start in or head for).
      const avoid = PLOTS.filter((q) => Math.hypot(to.x - q.x, to.z - q.z) > q.r && Math.hypot(here.x - q.x, here.z - q.z) > q.r);
      const path = route(sim, here, to, avoid);
      if (!path) return false;
      if (path.filter((_, i) => i % 2 === 1 || i === path.length - 1).every((w, i, all) => drive(sim, id, w.x, w.z, i === all.length - 1 ? tol : 1, 30, 8))) return true;
    }
    return false;
  }

  /**
   * Coarse A* to pick a route; the real physics then walks it. Floor height is carried cell to cell, so
   * stairs and ramps route naturally and roofs are never mistaken for ground.
   */
  function route(sim: WorldSim, from: PlayerState, to: { x: number; z: number }, avoid: Plot[]): Array<{ x: number; z: number }> | null {
    const step = 1;
    const pad = 30;
    const minX = Math.min(from.x, to.x) - pad, minZ = Math.min(from.z, to.z) - pad;
    const nx = Math.ceil((Math.abs(to.x - from.x) + 2 * pad) / step), nz = Math.ceil((Math.abs(to.z - from.z) + 2 * pad) / step);
    const key = (i: number, j: number) => i * (nz + 1) + j;
    const unkey = (k: number) => [Math.floor(k / (nz + 1)), k % (nz + 1)] as const;
    const cell = (x: number, z: number) => [Math.round((x - minX) / step), Math.round((z - minZ) / step)] as const;
    const pos = (i: number, j: number) => ({ x: minX + i * step, z: minZ + j * step });
    /** Where a body arriving from height `y` would stand at this cell, or null if it cannot. */
    const standAt = (x: number, z: number, y: number) => {
      if (avoid.some((q) => Math.hypot(x - q.x, z - q.z) < q.r)) return null;
      const h = sim.physics.groundAt(x, z, y + 0.3);
      const c = sim.physics.collide(x, z, h);
      if (Math.hypot(c.x - x, c.z - z) > 0.01 || h < -1.1 || sim.physics.steepAt(x, z, h)) return null;
      return h;
    };
    const [si, sj] = cell(from.x, from.z), [gi, gj] = cell(to.x, to.z);
    const s0 = key(si, sj);
    const floor = new Map<number, number>([[s0, from.y]]);
    const open = new Map<number, number>([[s0, 0]]);
    const cost = new Map<number, number>([[s0, 0]]);
    const prev = new Map<number, number>();
    const done = new Set<number>();
    const heur = (i: number, j: number) => Math.hypot(i - gi, j - gj) * step;
    while (open.size) {
      let best = -1, bestF = Infinity;
      for (const [k, f] of open) if (f < bestF) (best = k), (bestF = f);
      open.delete(best);
      done.add(best);
      const [bi, bj] = unkey(best);
      if (Math.hypot(bi - gi, bj - gj) <= 1.5) {
        const path: Array<{ x: number; z: number }> = [to];
        for (let k: number | undefined = best; k !== undefined; k = prev.get(k)) path.unshift(pos(...unkey(k)));
        return path;
      }
      const hb = floor.get(best)!;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const ci = bi + di, cj = bj + dj;
        if (ci < 0 || cj < 0 || ci > nx || cj > nz) continue;
        const k = key(ci, cj);
        if (done.has(k)) continue;
        const { x, z } = pos(ci, cj);
        const hc = standAt(x, z, hb);
        if (hc === null) continue;
        const d = Math.hypot(di, dj) * step;
        if (hc - hb > d * MAX_WALK_SLOPE * 0.75 + STEP_UP * 0.8 || hb - hc > 2) continue;
        // Prefer gentle ground: a person keeps away from slopes near the limit and from drops.
        const c = cost.get(best)! + d + 2 * Math.abs(hc - hb);
        if (c < (cost.get(k) ?? Infinity)) {
          cost.set(k, c);
          prev.set(k, best);
          floor.set(k, hc);
          open.set(k, c + heur(ci, cj));
        }
      }
    }
    return null;
  }

  it("a bot reaches every puzzle's spawn points from the nearest trail", () => {
    const sim = createIslandSim({ unlockBridge: true });
    const samples: Array<{ x: number; z: number }> = [];
    for (const t of TRAILS)
      for (let s = 0; s < t.length - 1; s++) {
        const [ax, az] = t[s], [bx, bz] = t[s + 1];
        const len = Math.hypot(bx - ax, bz - az);
        for (let u = 0; u <= len; u += 2) {
          const x = ax + ((bx - ax) * u) / len, z = az + ((bz - az) * u) / len;
          if (fits(sim, x, z)) samples.push({ x, z });
        }
      }
    const failures: string[] = [];
    let n = 0;
    for (const [pid, rt] of sim.puzzles) {
      // Start on open trail, not inside some other puzzle's plot.
      const open = samples.filter((q) => PLOTS.every((a) => a.id === pid || Math.hypot(q.x - a.x, q.z - a.z) > a.r + 2));
      rt.geom.spawns.forEach((spawn, k) => {
        const start = open.reduce((a, b) => (Math.hypot(b.x - spawn.x, b.z - spawn.z) < Math.hypot(a.x - spawn.x, a.z - spawn.z) ? b : a));
        const id = `spawn${n++}`;
        const walker = sim.addPlayer(id, start);
        walker.y = sim.physics.groundAt(start.x, start.z, terrainHeight(start.x, start.z) + 0.3);
        const ok = travel(sim, id, spawn, 2, false);
        const p = sim.players.get(id)!;
        if (!ok) failures.push(`${pid} spawn ${k}: stuck at (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)})`);
        sim.removePlayer(id);
      });
    }
    expect(n).toBeGreaterThan(80);
    expect(failures).toEqual([]);
  });
});

describe('review regressions (Step 6 review, October 29)', () => {
  const body = (sim: WorldSim, x: number, z: number) => ({ x, z, y: sim.physics.groundAt(x, z, 999), vy: 0, grounded: true, slipX: 0, slipZ: 0 });

  it('a wall slanting across a steep face cannot be used to walk up it', () => {
    for (const yaw of [Math.PI / 4, -Math.PI / 4]) for (const dir of [1, -1]) for (const speed of [WALK_SPEED, SPRINT_SPEED]) for (const side of [1, -1]) {
      const sim = createIslandSim({ puzzles: [] });
      const cx = CLIFF_FOOT.x, cz = CLIFF_FOOT.z - 5;
      const fy = terrainHeight(cx, cz);
      sim.physics.add({ kind: 'box', x: cx, z: cz, hx: 6, hz: 0.1, yaw, y0: fy - 8, y1: fy + 8 });
      const n = { x: Math.sin(yaw) * side, z: Math.cos(yaw) * side };
      const start = sim.physics.collide(cx + n.x * 0.6, cz + n.z * 0.6, fy);
      const b = body(sim, start.x, start.z);
      const y0 = b.y;
      let top = y0;
      for (let i = 0; i < 120; i++) {
        stepCharacter(sim.physics, b, { wishX: dir, wishZ: 0, speed, jump: false, height: BODY_HEIGHT }, 1 / 60);
        top = Math.max(top, b.y);
      }
      expect(top - y0, `yaw ${yaw} dir ${dir} speed ${speed} side ${side}`).toBeLessThan(0.1);
    }
  });

  it('a fast slide never passes through a thin built wall, even at the bots\' 20 Hz step', () => {
    for (const wz of [182.5, 183.5, 184.5, 185.5, 187]) for (const speed of [0, WALK_SPEED, SPRINT_SPEED]) {
      const sim = createIslandSim({ puzzles: [] });
      const fy = terrainHeight(CLIFF_FOOT.x, wz);
      sim.physics.add({ kind: 'box', x: CLIFF_FOOT.x, z: wz, hx: 3, hz: 0.08, yaw: 0, y0: fy - 60, y1: fy + 100 });
      const b = body(sim, CLIFF_FOOT.x, CLIFF_FOOT.z - 6.5);
      for (let i = 0; i < 80; i++) stepCharacter(sim.physics, b, { wishX: 0, wishZ: speed ? 1 : 0, speed, jump: false, height: BODY_HEIGHT }, 0.05);
      expect(b.z, `wall ${wz} speed ${speed}`).toBeLessThan(wz);
    }
  });

  it('slide momentum is shed on take-off and in the air, so a jump off a slide is a normal jump', () => {
    const jumpLength = (sim: WorldSim, p: PlayerState, dt: number) => {
      let from: { x: number; z: number } | null = null;
      for (let t = 0; t < 4; t += dt) {
        const before = { x: p.x, z: p.z };
        sim.movePlayer(p.id, { moveX: 0, moveZ: 1, sprint: true, jump: !from }, dt);
        sim.tick(dt);
        if (!from && !p.grounded && p.vy > 0) from = before;
        else if (from && p.grounded) return Math.hypot(p.x - from.x, p.z - from.z);
      }
      return NaN;
    };
    for (const dt of [1 / 60, 0.05]) {
      const slope = createIslandSim({ puzzles: [] });
      const a = slope.addPlayer('slider', { x: CLIFF_FOOT.x, z: CLIFF_FOOT.z - 5.5 });
      const flat = createIslandSim({ puzzles: [] });
      const b = flat.addPlayer('flat', { x: CLIFF_FOOT.x, z: CLIFF_FOOT.z + 2 });
      for (let t = 0; t < 0.5; t += dt) {
        flat.movePlayer(b.id, { moveX: 0, moveZ: 1, sprint: true }, dt);
        flat.tick(dt);
      }
      expect(jumpLength(slope, a, dt), `dt ${dt}`).toBeLessThan(jumpLength(flat, b, dt) + 0.4);
    }
    // Climbing, dismounting and sitting all start from rest.
    const sim = beach();
    const p = sim.addPlayer('p', { x: 0, z: SPAWN.z });
    Object.assign(p, { slipX: 5, slipZ: 5 });
    sim.act(p.id, { type: 'sit', on: true });
    expect([p.slipX, p.slipZ]).toEqual([0, 0]);
  });

  it('a knee-high boulder is stepped onto at any frame rate', () => {
    for (const [dt, speed] of [[1 / 60, WALK_SPEED], [1 / 60, SPRINT_SPEED], [0.05, WALK_SPEED], [0.05, SPRINT_SPEED]] as const) {
      const sim = beach();
      const r = 0.7, cz = SPAWN.z - 3;
      sim.physics.add({ kind: 'dome', x: SPAWN.x, z: cz, y: terrainHeight(SPAWN.x, cz) - r * 0.18, r, h: r * 0.78 });
      const b = body(sim, SPAWN.x, SPAWN.z);
      for (let t = 0; t < 2; t += dt) stepCharacter(sim.physics, b, { wishX: 0, wishZ: -1, speed, jump: false, height: BODY_HEIGHT }, dt);
      expect(b.z, `dt ${dt} speed ${speed}`).toBeLessThan(cz - 0.5);
    }
  });

  it('online: a transform sent before the client saw its dismount cannot turn the dismount into a fall', () => {
    const sim = beach();
    const [base, mid, top] = ['base', 'mid', 'top'].map((id, k) => sim.addPlayer(id, { x: 0, z: SPAWN.z + k * 0.8 }));
    sim.act(base.id, { type: 'brace', on: true });
    sim.tryClimb(mid, base.id);
    sim.act(mid.id, { type: 'brace', on: true });
    sim.tryClimb(top, base.id);
    sim.tick(DT);
    const item = carry(sim, top);
    const stale = { x: top.x, y: top.y, z: top.z, yaw: 0, pitch: 0, speed: 0, vy: 0, grounded: true, tp: top.tp };
    sim.act(top.id, { type: 'dismount' });
    sim.setTransform(top.id, stale); // in flight when the dismount happened
    const land = { x: top.x, z: top.z };
    sim.setTransform(top.id, { x: land.x, y: G(), z: land.z, yaw: 0, pitch: 0, speed: 0, vy: 0, grounded: true, tp: top.tp });
    expect(top.carrying).toBe(item.id);
  });

  it('riders come down with the base: a stack walking off a ledge knocks everyone\'s item loose', () => {
    const sim = beach();
    sim.physics.add(box(0, SPAWN.z, 6));
    const base = sim.addPlayer('base', { x: 0, z: SPAWN.z });
    const rider = sim.addPlayer('rider', { x: 0, z: SPAWN.z + 0.8 });
    for (const p of [base, rider]) p.y = sim.physics.groundAt(p.x, p.z, 999);
    sim.act(base.id, { type: 'brace', on: true });
    expect(sim.tryClimb(rider, base.id)).toBe(true);
    const a = carry(sim, base), b = carry(sim, rider);
    walk(sim, base, 0, -1, 2);
    expect([a.carriedBy, b.carriedBy]).toEqual([null, null]);
  });

  it('a mirrored client neither sounds the fall nor sends lost items home itself', () => {
    const sim = new WorldSim({ plugins: [], scatter: false, mirror: true });
    sim.physics.add(box(0, SPAWN.z, 6));
    const p = sim.addPlayer('me', { x: 0, z: SPAWN.z });
    p.y = sim.physics.groundAt(0, SPAWN.z, 999);
    walk(sim, p, 0, -1, 2);
    expect(sim.drainEvents().some((e) => e.type === 'sfx' && e.name === 'clunk')).toBe(false);
    let z = SPAWN.z;
    while (terrainHeight(SPAWN.x, z) > -2) z += 1;
    const lost = sim.spawnItem({ kind: 'tablet', x: SPAWN.x, y: 0, z });
    for (let t = 0; t < LOST_ITEM_TIMEOUT + 2; t += 0.1) sim.tick(0.1);
    // Still out at sea: only the room server sends it home, and the next snapshot shows that.
    expect(Math.hypot(lost.x - SPAWN.x, lost.z - z)).toBeLessThan(0.5);
  });

  it('a lost hub key comes home to dry ground someone can reach, even with the drawbridge still raised', () => {
    const sim = createIslandSim({ puzzles: ['hub'] });
    const key = sim.spawnItem({ kind: 'key', owner: 'hub', x: 0, y: -30, z: 60 });
    for (let t = 0; t < 4; t += DT) sim.tick(DT);
    expect(key.resting).toBe(true);
    expect(sim.itemReachable(key)).toBe(true);
    expect(terrainHeight(key.x, key.z)).toBeGreaterThan(0);
  });

  it('items already resting somewhere unreachable (placed, restored) are judged and sent home too', () => {
    const sim = createIslandSim({ puzzles: ['01-blue-pegboard'] });
    const x = SPAWN.x + 4, z = SPAWN.z + 2, g = terrainHeight(x, z);
    const wall = (dx: number, dz: number, hx: number, hz: number): Solid => ({ kind: 'box', x: x + dx, z: z + dz, hx, hz, yaw: 0, y0: g - 1, y1: g + 3 });
    sim.physics.add(wall(-1.8, 0, 1.5, 3.3), wall(1.8, 0, 1.5, 3.3), wall(0, -1.8, 0.3, 1.5), wall(0, 1.8, 0.3, 1.5));
    const item = sim.spawnItem({ kind: 'tablet', owner: '01-blue-pegboard', x, y: g + ITEM_RADIUS.tablet, z, resting: true });
    for (let t = 0; t < LOST_ITEM_TIMEOUT + 2; t += 0.1) sim.tick(0.1);
    expect(Math.hypot(item.x - x, item.z - z)).toBeGreaterThan(5);
    expect(sim.itemReachable(item)).toBe(true);
  });

  it('something stuck on top of a narrow wall goes home; something on a wide floor does not', () => {
    const sim = createIslandSim({ puzzles: ['01-blue-pegboard'] });
    const g = G();
    sim.physics.add({ kind: 'box', x: 3, z: SPAWN.z, hx: 3, hz: 0.15, yaw: 0, y0: g - 1, y1: g + 3.2 }, { kind: 'box', x: -4, z: SPAWN.z, hx: 2, hz: 2, yaw: 0, y0: g - 1, y1: g + 0.4 });
    const onWall = sim.spawnItem({ kind: 'tablet', owner: '01-blue-pegboard', x: 3, y: g + 4, z: SPAWN.z });
    const onFloor = sim.spawnItem({ kind: 'tablet', owner: '01-blue-pegboard', x: -4, y: g + 1.2, z: SPAWN.z });
    for (let t = 0; t < LOST_ITEM_TIMEOUT + 3; t += 0.1) sim.tick(0.1);
    expect(Math.hypot(onWall.x - 3, onWall.z - SPAWN.z)).toBeGreaterThan(5);
    expect(Math.hypot(onFloor.x + 4, onFloor.z - SPAWN.z)).toBeLessThan(0.5);
  });

  it('graded footpaths never bury or undercut a built puzzle solid, and keep trees off the path', () => {
    const sim = createIslandSim();
    const bad: string[] = [];
    for (const [pid, rt] of sim.puzzles)
      for (const sol of [...rt.geom.solids, ...(rt.geom.doors ?? [])]) {
        if (sol.kind !== 'box' && sol.kind !== 'cyl') continue;
        const pts: Array<[number, number]> = [];
        if (sol.kind === 'cyl') for (let k = 0; k <= 8; k++) pts.push(k === 8 ? [sol.x, sol.z] : [sol.x + Math.cos(k) * sol.r, sol.z + Math.sin(k) * sol.r]);
        else for (const u of [-1, -0.5, 0, 0.5, 1]) for (const v of [-1, -0.5, 0, 0.5, 1]) {
          const w = rotateY(u * sol.hx, v * sol.hz, sol.yaw);
          pts.push([sol.x + w.x, sol.z + w.z]);
        }
        for (const [x, z] of pts) {
          const now = terrainHeight(x, z), was = paddedHeight(x, z);
          if (now > was + 0.05 && now > sol.y1 + 0.05 && was <= sol.y1 + 0.05) bad.push(`${pid} ${sol.id ?? sol.kind} buried at ${x.toFixed(1)},${z.toFixed(1)}`);
          if (now < was - 0.05 && sol.y0 > now + 0.05 && sol.y0 <= was + 0.05) bad.push(`${pid} ${sol.id ?? sol.kind} undercut at ${x.toFixed(1)},${z.toFixed(1)}`);
        }
      }
    expect(bad).toEqual([]);
    for (const t of getScatter().trees)
      for (const g of GRADED_PATHS) {
        const len = Math.hypot(g.bx - g.ax, g.bz - g.az);
        const ux = (g.bx - g.ax) / len, uz = (g.bz - g.az) / len;
        const along = (t.x - g.ax) * ux + (t.z - g.az) * uz;
        const across = Math.abs((t.x - g.ax) * uz - (t.z - g.az) * ux);
        if (along > 0 && along < len) expect(across, `tree at ${t.x.toFixed(1)},${t.z.toFixed(1)}`).toBeGreaterThan(g.halfWidth ?? 3);
      }
  });

  it.each([-84.8, -85.25, -85.8])('the final key can leave the fifth cutter diagonally from z=%s and climb straight to the Map Room', (z) => {
    const sim = createIslandSim({ puzzles: ['red-tower'] });
    const points = sim.puzzles.get('red-tower')!.geom.points;
    const p = sim.addPlayer('courier', { x: points.cutterOut4.x, z });
    const key = carry(sim, p, 'key');
    const approach = (target: typeof points.mapStairs) => {
      for (let t = 0; t < 3; t += DT) {
        const dx = target.x - p.x, dz = target.z - p.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.14) break;
        sim.movePlayer(p.id, { moveX: dx / d, moveZ: dz / d }, DT);
        sim.tick(DT);
      }
      settle(sim, p, 0.3);
      expect(Math.hypot(p.x - target.x, p.z - target.z)).toBeLessThan(0.3);
      expect(Math.abs(p.y - target.y)).toBeLessThanOrEqual(STEP_UP);
      expect(p.carrying).toBe(key.id);
    };
    approach(points.mapStairs);
    approach(points.mapFront);
  });

  it("the Puzzle 08 path's mouth meets the platform step without a hidden wall or drop", () => {
    const sim = createIslandSim({ puzzles: ['08-train-cannon-catch'] });
    const g = GRADED_PATHS.find((q) => q.ya !== undefined)!;
    const len = Math.hypot(g.bx - g.ax, g.bz - g.az);
    const ux = (g.bx - g.ax) / len, uz = (g.bz - g.az) / len;
    for (const across of [-2.5, -1.5, 0, 1.5, 2.5]) {
      const at = (u: number) => ({ x: g.ax + ux * u + uz * across, z: g.az + uz * u - ux * across });
      const inside = at(0.3), behind = at(-0.3);
      const hi = sim.physics.groundAt(inside.x, inside.z, g.ya! + 1);
      const lo = sim.physics.groundAt(behind.x, behind.z, g.ya! + 1);
      expect(Math.abs(hi - lo), `across ${across}`).toBeLessThan(STEP_UP);
    }
  });
});
