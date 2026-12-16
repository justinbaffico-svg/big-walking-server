import { describe, expect, it } from 'vitest';
import {
  FALL_KNOCK_DROP,
  SPAWN,
  STEEP_RESCUE_AFTER,
  WorldSim,
  createIslandSim,
  terrainHeight,
  type PlayerState,
  type Solid,
} from '@bigwalk/shared';
import { planFrame } from '../src/core/frameSteps';

/**
 * Traversal (shared WorldSim: slope limit, slip, falls, stuck rescue) under the bounded substeps of
 * core/frameSteps.ts. Each rendered frame runs planFrame(1 / fps).n substeps of movePlayer + tick, exactly as
 * GameLoop drives PlayerController and Game.simStep, so 10 FPS steps 3 × 1/30 s and 144 FPS steps 1/144 s.
 * The outcomes must not depend on the step size.
 */

const FPS = [10, 30, 60, 144];
const G = () => terrainHeight(SPAWN.x, SPAWN.z);
// The traversal suite's natural granite cliff below the Puzzle 04 overlook (>54° for ≥5 m above a firm beach).
const CLIFF_FOOT = { x: 94, z: 187 };

/** Runs `seconds` of rendered frames at `fps`; `each` sees the player after every substep. */
function play(sim: WorldSim, p: PlayerState, fps: number, seconds: number, move: { moveX: number; moveZ: number; sprint?: boolean } = { moveX: 0, moveZ: 0 }, each?: () => boolean | void) {
  const plan = planFrame(1 / fps);
  for (let t = 0; t < seconds - 1e-9; t += plan.simDt) {
    for (let i = 0; i < plan.n; i++) {
      sim.movePlayer(p.id, move, plan.h);
      sim.tick(plan.h);
      if (each?.()) return;
    }
  }
}

function carry(sim: WorldSim, p: PlayerState) {
  const item = sim.spawnItem({ kind: 'walkie', x: p.x, y: p.y + 1, z: p.z });
  expect(sim.giveItem(item.id, p.id)).toBe(true);
  return item;
}

function ledge(h: number) {
  const sim = new WorldSim({ plugins: [], scatter: false });
  const box: Solid = { kind: 'box', x: 0, z: SPAWN.z, hx: 1.5, hz: 1.5, yaw: 0, y0: G() - 1, y1: G() + h };
  sim.physics.add(box);
  const p = sim.addPlayer('faller', { x: 0, z: SPAWN.z });
  p.y = sim.physics.groundAt(p.x, p.z, 999);
  return { sim, p };
}

describe('traversal is independent of the substep size', () => {
  it('the substep plans really differ', () => {
    expect(FPS.map((f) => planFrame(1 / f).n)).toEqual([3, 1, 1, 1]);
    expect(FPS.map((f) => +planFrame(1 / f).h.toFixed(4))).toEqual([0.0333, 0.0333, 0.0167, 0.0069]);
  });

  it.each(FPS)(`at %s FPS: walking off ${FALL_KNOCK_DROP} m or less keeps the item, a 4.5 m fall knocks it loose once`, (fps) => {
    for (const h of [1, 2.5, 2.9]) {
      const { sim, p } = ledge(h);
      const item = carry(sim, p);
      play(sim, p, fps, 1.5, { moveX: 0, moveZ: -1 });
      play(sim, p, fps, 1.5);
      expect(p.y, `${h} m`).toBeCloseTo(G(), 1);
      expect(p.carrying, `${h} m`).toBe(item.id);
      expect(sim.drainEvents().filter((e) => e.type === 'sfx' && e.name === 'drop'), `${h} m`).toHaveLength(0);
    }
    const { sim, p } = ledge(4.5);
    const item = carry(sim, p);
    play(sim, p, fps, 1.5, { moveX: 0, moveZ: -1 });
    play(sim, p, fps, 1.5);
    expect(p.carrying).toBeNull();
    expect(item.carriedBy).toBeNull();
    const events = sim.drainEvents();
    expect(events.filter((e) => e.type === 'sfx' && e.name === 'drop')).toHaveLength(1);
  });

  it.each(FPS)('at %s FPS: the steep cliff cannot be walked or sprinted up', (fps) => {
    for (const sprint of [false, true]) {
      const sim = createIslandSim({ puzzles: [] });
      const p = sim.addPlayer('climber', CLIFF_FOOT);
      const y0 = p.y;
      play(sim, p, fps, 8, { moveX: 0, moveZ: -1, sprint });
      expect(p.y - y0, `sprint ${sprint}`).toBeLessThan(1.5);
    }
  });

  it('a slip down the steep face ends in the same place, at a bounded speed, at every frame rate', () => {
    const ends: { x: number; y: number; z: number }[] = [];
    for (const fps of FPS) {
      const sim = createIslandSim({ puzzles: [] });
      const p = sim.addPlayer('slider', { x: CLIFF_FOOT.x, z: CLIFF_FOOT.z - 5 });
      const y0 = p.y;
      let top = 0;
      play(sim, p, fps, 3, undefined, () => void (top = Math.max(top, Math.hypot(p.slipX ?? 0, p.slipZ ?? 0))));
      expect(p.y, `${fps}`).toBeLessThan(y0 - 2);
      expect(top, `${fps}`).toBeGreaterThan(1);
      expect(top, `${fps}`).toBeLessThanOrEqual(7 + 1e-9);
      expect(sim.physics.steepAt(p.x, p.z, p.y), `${fps}`).toBe(false);
      ends.push({ x: p.x, y: p.y, z: p.z });
    }
    for (const e of ends) expect(Math.hypot(e.x - ends[0].x, e.y - ends[0].y, e.z - ends[0].z)).toBeLessThan(0.5);
  });

  it.each(FPS)(`at %s FPS: tumbling more than ${FALL_KNOCK_DROP} m down the face knocks the item loose once`, (fps) => {
    const sim = createIslandSim({ puzzles: [] });
    const p = sim.addPlayer('tumbler', { x: CLIFF_FOOT.x, z: CLIFF_FOOT.z - 6.5 });
    const y0 = p.y;
    carry(sim, p);
    let knockedAt: number | null = null;
    play(sim, p, fps, 3, undefined, () => {
      if (!p.carrying && knockedAt === null) knockedAt = y0 - p.y;
    });
    expect(knockedAt).not.toBeNull();
    expect(knockedAt!).toBeGreaterThan(FALL_KNOCK_DROP);
    expect(sim.drainEvents().filter((e) => e.type === 'sfx' && e.name === 'drop')).toHaveLength(1);
  });

  it.each(FPS)(`at %s FPS: pinned on a steep face, the rescue comes after ${STEEP_RESCUE_AFTER} s, not before`, (fps) => {
    const sim = new WorldSim({ plugins: [], scatter: false });
    const g = G();
    sim.physics.add({ kind: 'dome', x: 0, z: SPAWN.z - 4, y: g - 0.5, r: 2.4, h: 2.6 }, { kind: 'box', x: 2.4, z: SPAWN.z - 4, hx: 0.3, hz: 3, yaw: 0, y0: g - 1, y1: g + 4 });
    const p = sim.addPlayer('pinned', { x: 0, z: SPAWN.z + 1 });
    play(sim, p, fps, 0.5);
    Object.assign(p, { x: 1.75, y: sim.physics.groundAt(1.75, SPAWN.z - 4, 999), z: SPAWN.z - 4 });
    expect(sim.physics.steepAt(p.x, p.z, p.y)).toBe(true);
    const tp = p.tp;
    play(sim, p, fps, STEEP_RESCUE_AFTER - 0.5);
    expect(p.tp).toBe(tp);
    play(sim, p, fps, 1.5);
    expect(p.tp).toBe(tp + 1);
  });
});
