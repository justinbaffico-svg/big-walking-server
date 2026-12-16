import { describe, expect, it } from 'vitest';
import {
  CHECKPOINTS, EXPLORATION_GATES, PUZZLES, SnapshotEncoder, SnapshotMirror,
  createCheckpointSim, createIslandSim, getCheckpoint, inVolume, stepBots, validateIslandSave,
  verifyWithBots, GOURD_COLORS, type BotTask, type WorldSim,
} from '../src';

function solve(sim: WorldSim, id: string, count: number): void {
  const rt = sim.puzzles.get(id)!;
  const ids = Array.from({ length: count }, (_, k) => `checkpoint-bot-${k}`);
  ids.forEach((id, k) => {
    const spawn = rt.geom.spawns[k % rt.geom.spawns.length];
    sim.addPlayer(id, { isBot: true, x: spawn.x, z: spawn.z, palette: k });
  });
  if (id === 'red-tower') {
    // Transport the already-earned real gourds to the machine approach; every delivery/cut is real.
    const rewards = [...sim.items.values()].filter((item) => item.kind === 'gourd' && item.color === '#d92b2b' && !item.socket).slice(0, 5);
    expect(rewards).toHaveLength(5);
    rewards.forEach((item, k) => {
      const p = rt.geom.spawns[k % rt.geom.spawns.length];
      Object.assign(item, { x: p.x + (k - 2) * 1.3, y: p.y + 1, z: p.z + 2.5, resting: true });
    });
  }
  const tasks = new Map<string, BotTask>();
  rt.plugin.bots({ sim, bots: ids, puzzle: rt, board: {} }).forEach((task, k) => tasks.set(ids[k], task));
  const until = sim.time + 1200;
  while (sim.time < until) {
    stepBots(sim, tasks, 0.05); sim.tick(0.05); sim.drainEvents();
    if (rt.solved && (rt.plugin.rewardless || (rt.rewardItemId && sim.items.get(rt.rewardItemId)?.carriedBy))) return;
  }
  throw new Error(`Checkpoint next puzzle ${id} failed with ${count} bots: ${JSON.stringify([...sim.players.values()].map((p) => ({ x:p.x, y:p.y, z:p.z, holding:p.holding, carrying:p.carrying })))}`);
}

function nextPuzzle(cp: (typeof CHECKPOINTS)[number]): string | undefined {
  if (cp.code === 'CP-ALL') return undefined;
  if (cp.code === 'CP-S1') return 'red-tower';
  return PUZZLES.find((p) => p.catalog > 0 && !cp.solvedPuzzleIds.includes(p.id))?.id;
}

describe('checkpoint catalog, real solved fixtures and continuation', () => {
  it('uses distinct spoken codes and rejects unknown entries', () => {
    expect(new Set(CHECKPOINTS.map((cp) => cp.code)).size).toBe(CHECKPOINTS.length);
    expect(getCheckpoint(' cp-open ')?.code).toBe('CP-OPEN');
    expect(getCheckpoint('CP-WHATEVER')).toBeUndefined();
    expect(() => createCheckpointSim('ABC123')).toThrow(/Unknown checkpoint/);
  });
  for (const cp of CHECKPOINTS) {
    it(`${cp.code} validates, starts on dry reachable ground, restores real rewards and leaves existing islands untouched`, () => {
      const existing = createIslandSim();
      const previous = JSON.stringify(existing.snapshot());
      const sim = createCheckpointSim(cp.code);
      const save = validateIslandSave(sim.exportSave());
      expect(save.checkpoint?.code).toBe(cp.code);
      expect([...sim.puzzles].filter(([, p]) => p.solved).map(([id]) => id).sort()).toEqual([...cp.solvedPuzzleIds].sort());
      const spot = sim.safeTravelSpot(cp.spawn.x, cp.spawn.z)!;
      expect(spot).not.toBeNull();
      expect(Math.hypot(spot.x - cp.spawn.x, spot.z - cp.spawn.z)).toBeLessThan(0.05);
      expect(spot.y).toBeGreaterThan(0.2);
      expect(sim.itemReachable({ ...spot, y: spot.y + 0.44 })).toBe(true);
      for (let k = 0; k < 4; k++) {
        const p = sim.addPlayer(`human-${k}`);
        expect(p.y).toBeGreaterThan(0.2);
        expect(sim.physics.steepAt(p.x, p.z, p.y + 0.1)).toBe(false);
        expect(Math.hypot(p.x - spot.x, p.z - spot.z)).toBeLessThan(4);
      }
      const restored = createIslandSim(); restored.importSave(save);
      expect(restored.checkpoint).toEqual(save.checkpoint);
      for (const id of cp.solvedPuzzleIds) {
        const rt = restored.puzzles.get(id)!;
        expect(rt.plugin.isSolved(rt.state), id).toBe(true);
        if (!rt.plugin.rewardless) {
          expect(rt.rewardItemId, id).toBeTruthy();
          expect(restored.items.get(rt.rewardItemId!)?.rewardOf, id).toBe(id);
        }
      }
      expect(JSON.stringify(existing.snapshot())).toBe(previous);
    });
    for (const count of [4, 3, 2]) {
      const next = nextPuzzle(cp);
      if (!next) continue;
      // The Red Tower courier/holder solver supports two; these are all established crew sizes.
      it(`${cp.code}: the next unsolved puzzle ${next} is playable by ${count} bots`, () => {
        solve(createCheckpointSim(cp.code), next, count);
      }, 30_000);
    }
  }
});

describe('exploration access remains separate from completion', () => {
  it.each(CHECKPOINTS.filter((cp) => cp.exploration).map((cp) => cp.code))('%s opens every audited progression gate without solving a puzzle', (code) => {
    const sim = createCheckpointSim(code);
    for (let k = 0; k < 100; k++) sim.tick(0.05);
    expect([...sim.puzzles.values()].every((rt) => !rt.solved && !rt.plugin.isSolved(rt.state))).toBe(true);
    expect([...sim.items.values()].filter((item) => item.kind === 'gourd')).toHaveLength(0);
    for (const gate of EXPLORATION_GATES) {
      const rt = sim.puzzles.get(gate.puzzleId)!;
      const solid = [...rt.geom.solids, ...(rt.geom.doors ?? [])].find((s) => s.id === gate.solidId);
      expect(solid?.enabled, gate.solidId).toBe(gate.enabled);
    }
    // Direct machine interaction must not briefly re-enable access barriers between room ticks.
    const hub=sim.puzzles.get('hub')!, lock=hub.geom.interactables.find((it)=>it.id==='hub:lock')!;
    const actor=sim.addPlayer('actor',{x:lock.x,z:lock.z+0.6}); actor.y=lock.y-1.2;
    sim.act(actor.id,{type:'interact',target:lock.id});
    expect(hub.geom.solids.find((solid)=>solid.id==='bridge-deck')?.enabled).toBe(true);
    const p = sim.addPlayer('visitor', { x: 40, z: -62 });
    const before = { x:p.x,y:p.y,z:p.z };
    sim.tick(0.05);
    expect({x:p.x,y:p.y,z:p.z}).toEqual(before); // Golden Head visitors are not forcibly ejected.
  });
  it('preserves origin and exploration permission through full and delta snapshots', () => {
    const sim = createCheckpointSim('EX-TAJ');
    const encoder = new SnapshotEncoder(), mirror = new SnapshotMirror();
    encoder.encode(sim.snapshot());
    expect(mirror.reset(encoder.full()).checkpoint).toEqual(sim.checkpoint);
    sim.tick(0.05);
    expect(mirror.apply(encoder.encode(sim.snapshot()))?.checkpoint).toEqual(sim.checkpoint);
    const client = createIslandSim({ mirror:true });
    client.applySnapshot(mirror.reset(encoder.full()), null);
    expect(client.checkpoint?.exploration).toBe(true);
  });
});

describe('server-validated personal exploration travel', () => {
  it('rejects normal islands, malformed destinations and water; snaps only the requesting player', () => {
    const normal = createCheckpointSim('CP-HUB'), p = normal.addPlayer('human');
    const old = {...p};
    normal.act(p.id, {type:'exploreTeleport',x:-99,z:-150});
    expect(p).toEqual(old);
    const sim = createCheckpointSim('CP-OPEN');
    const a = sim.addPlayer('a'), b = sim.addPlayer('b');
    const other = {...b};
    for (const [x,z] of [[NaN, 0], [Infinity, 0], [9000,0], [0,50]]) {
      const prior = {...a}; sim.act('a',{type:'exploreTeleport',x,z}); expect(a).toEqual(prior);
    }
    sim.act('a',{type:'exploreTeleport',x:-99,z:-150});
    expect(a.tp).toBe(1); expect(a.y).toBeGreaterThan(0.2);
    expect(sim.physics.steepAt(a.x,a.z,a.y)).toBe(false);
    expect(b).toEqual(other);
  });
  it('never lands in sealed puzzle rooms, including roof requests and nearby adjustment', () => {
    const sim = createCheckpointSim('CP-OPEN'), p = sim.addPlayer('traveller');
    const rt = sim.puzzles.get('01-blue-pegboard')!;
    rt.state.door = 'sealed'; rt.plugin.syncGeometry?.(rt.state,rt.geom,0);
    const zone = rt.geom.zones![0];
    const before = p.tp;
    sim.act(p.id,{type:'exploreTeleport',x:zone.x,z:zone.z});
    expect(p.tp).toBeGreaterThanOrEqual(before);
    expect(inVolume(p,zone)).toBe(false);
    expect(p.y).toBeGreaterThan(0.2);
    expect(sim.physics.steepAt(p.x,p.z,p.y)).toBe(false);
  });
  it('keeps every other crew position fixed when leaving a shoulder stack', () => {
    const sim=createCheckpointSim('CP-OPEN'), a=sim.addPlayer('a'), b=sim.addPlayer('b');
    b.ridingOn=a.id; b.y=a.y+2.05; const at={x:b.x,y:b.y,z:b.z};
    sim.act('a',{type:'exploreTeleport',x:-99,z:-150});
    expect({x:b.x,y:b.y,z:b.z}).toEqual(at); expect(b.ridingOn).toBeNull();
    expect(a.tp).toBe(1);
  });
});

// Gate plugins still use their authentic solver after geometry-only exploration bypasses.
for (const id of ['hub', 'red-tower', '07-yellow-maze-handoff', '17-golden-head-course']) {
  for (const bots of [4, 3, 2]) it(`exploration ${id} remains solvable with ${bots} bots`, () => {
    const result = verifyWithBots(id, { bots, seed: 3, maxSeconds: 1200, prepare(sim) {
      sim.checkpoint = { code:'CP-OPEN', exploration:true, spawn:{x:0,z:214} };
      if (id === 'hub' || id === 'red-tower') {
        const geom = sim.puzzles.get(id)!.geom;
        for (let k=0;k<(id === 'hub' ? 4 : 5);k++) {
          const p=geom.spawns[k%geom.spawns.length];
          sim.spawnItem({kind:'gourd',color:id==='hub'?GOURD_COLORS.starter:GOURD_COLORS.red,
            x:p.x+(id==='hub'?1.2:(k-2)*1.3),y:p.y+1,z:p.z+(id==='hub'?-1.5-k*.2:2.5)});
        }
      }
    } });
    expect(result.solved,JSON.stringify(result)).toBe(true);
    expect(result.rewardCollected,JSON.stringify(result)).toBe(true);
  },30_000);
}
