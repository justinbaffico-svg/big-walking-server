import { describe, expect, it } from 'vitest';
import { pack, unpack } from 'msgpackr';
import { deflateRawSync } from 'node:zlib';
import {
  createIslandSim, sameData, SnapshotEncoder, SnapshotMirror, stepBots,
  type BotTask, type FullSnapshot, type SnapshotDelta, type WorldSim, type WorldSnapshot,
} from '@bigwalk/shared';

/** What a client receives: Colyseus messages travel as msgpack. */
const wire = <T>(msg: T): T => unpack(pack(msg)) as T;

/** Full island plus the real four-bot pegboard solver, so players, items and puzzle state all move. */
function solvingIsland(): { sim: WorldSim; step(): void; solved(): boolean } {
  const sim = createIslandSim({ seed: 2 });
  const rt = sim.puzzles.get('01-blue-pegboard')!;
  const ids = Array.from({ length: 4 }, (_, i) => {
    const s = rt.geom.spawns[i % rt.geom.spawns.length];
    sim.addPlayer(`bot-${i}`, { x: s.x, z: s.z, isBot: true });
    return `bot-${i}`;
  });
  const tasks = new Map<string, BotTask>();
  rt.plugin.bots({ sim, bots: ids, puzzle: rt, board: {} }).forEach((task, i) => tasks.set(ids[i], task));
  return {
    sim,
    step() {
      stepBots(sim, tasks, 1 / 20);
      sim.tick(1 / 20);
    },
    solved: () => rt.solved,
  };
}

const tick = (sim: WorldSim): WorldSnapshot => sim.snapshot(sim.drainEvents());

describe('snapshot deltas', () => {
  it('rebuild every tick of a real solve exactly, for an early and a late joiner, at a fraction of the size', () => {
    const { sim, step, solved } = solvingIsland();
    const enc = new SnapshotEncoder();
    enc.encode(sim.snapshot());
    const early = new SnapshotMirror();
    early.reset(wire(enc.full()));
    const late = new SnapshotMirror();
    let fullBytes = 0, deltaBytes = 0, fullDeflated = 0, deltaDeflated = 0, ticks = 0;
    while (sim.time < 240 && !solved()) {
      step();
      const snap = tick(sim);
      const delta = wire(enc.encode(snap));
      const expected = wire(snap);
      expect(sameData(early.apply(delta), expected)).toBe(true);
      if (ticks === 200) late.reset(wire(enc.full()));
      else if (late.ready) expect(sameData(late.apply(delta), expected)).toBe(true);
      const f = pack(snap), d = pack(delta);
      fullBytes += f.length;
      deltaBytes += d.length;
      fullDeflated += deflateRawSync(f).length;
      deltaDeflated += deflateRawSync(d).length;
      ticks++;
    }
    expect(solved()).toBe(true);
    expect(late.ready).toBe(true);
    // Per-message deflate without context (the server also keeps a sliding window, which helps both).
    console.log(`${ticks} ticks: full ${(fullBytes / ticks / 1024).toFixed(1)} KB (${(fullDeflated / ticks / 1024).toFixed(2)} KB deflated), `
      + `delta ${(deltaBytes / ticks / 1024).toFixed(2)} KB (${(deltaDeflated / ticks / 1024).toFixed(2)} KB deflated) per tick`);
    expect(deltaBytes).toBeLessThan(fullBytes / 10);
  });

  it('carries removed fields, removed records and puzzle changes', () => {
    const sim = createIslandSim({ seed: 1 });
    sim.addPlayer('a', {});
    sim.addPlayer('b', {});
    const enc = new SnapshotEncoder();
    enc.encode(sim.snapshot());
    const mirror = new SnapshotMirror();
    mirror.reset(wire(enc.full()));

    const a = sim.players.get('a')!;
    a.reach = { x: 1, y: 2, z: 3, until: 9 };
    let out = mirror.apply(wire(enc.encode(sim.snapshot())))!;
    expect(out.players.find((p) => p.id === 'a')!.reach).toEqual({ x: 1, y: 2, z: 3, until: 9 });

    delete a.reach;
    const delta = enc.encode(sim.snapshot());
    expect(delta.players).toEqual([{ id: 'a', $del: ['reach'] }]);
    out = mirror.apply(wire(delta))!;
    expect('reach' in out.players.find((p) => p.id === 'a')!).toBe(false);

    sim.removePlayer('b');
    const hub = sim.puzzles.get('hub')!;
    hub.solved = true;
    out = mirror.apply(wire(enc.encode(sim.snapshot())))!;
    expect(out.players.map((p) => p.id)).not.toContain('b');
    expect(out.puzzles.hub.solved).toBe(true);
    expect(sameData(out, wire(sim.snapshot()))).toBe(true);
  });

  it('an idle world sends little more than the time and the Glean HQ crowd walking their routes', () => {
    const sim = createIslandSim({ seed: 1 });
    sim.addPlayer('a', {});
    const enc = new SnapshotEncoder();
    enc.encode(sim.snapshot());
    for (let i = 0; i < 40; i++) sim.tick(1 / 20);
    enc.encode(tick(sim));
    sim.tick(1 / 20);
    const delta: SnapshotDelta = enc.encode(tick(sim));
    expect(Object.keys(delta.puzzleFields ?? {})).toEqual(['glean-hq']);
    expect(Object.keys(delta.puzzleFields!['glean-hq'].set!)).toEqual(['routeT']);
    expect(pack(delta).length).toBeLessThan(200);
  });

  it('refuses deltas before a full copy and after a gap', () => {
    const sim = createIslandSim({ seed: 1 });
    const enc = new SnapshotEncoder();
    const first = enc.encode(sim.snapshot());
    const mirror = new SnapshotMirror();
    expect(mirror.apply(first)).toBeNull();
    const full: FullSnapshot = wire(enc.full());
    mirror.reset(full);
    enc.encode(sim.snapshot());
    expect(mirror.apply(enc.encode(sim.snapshot()))).toBeNull();
  });

  it('hands out fresh objects, so the game mutating a snapshot never corrupts the copy', () => {
    const sim = createIslandSim({ seed: 1 });
    sim.addPlayer('a', {});
    const enc = new SnapshotEncoder();
    enc.encode(sim.snapshot());
    const mirror = new SnapshotMirror();
    const given = mirror.reset(wire(enc.full()));
    given.players[0].x = 999;
    (given.puzzles.hub.state as Record<string, unknown>).scribble = true;
    sim.tick(1 / 20);
    const next = mirror.apply(wire(enc.encode(tick(sim))))!;
    expect(sameData(next, wire(sim.snapshot()))).toBe(true);
  });
});
