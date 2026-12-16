import { describe, expect, it } from 'vitest';
import {
  createIslandSim, localFrame, GOURD_COLORS, PUZZLES, validateIslandSave, verifyWithBots,
  type HubState, type IslandSave, type RedTowerState, type WorldSim,
} from '../src';

function roundTrip(sim: WorldSim): WorldSim {
  const restored = createIslandSim({ puzzles: [...sim.puzzles.keys()], scatter: false });
  restored.importSave(JSON.parse(JSON.stringify(sim.exportSave())));
  return restored;
}

describe('durable island saves', () => {
  it('round trips a real four-bot solve without dispensing a second reward', () => {
    let saved: IslandSave | undefined;
    const report = verifyWithBots('01-blue-pegboard', { bots: 4, seed: 3,
      done: (sim) => { saved = sim.exportSave(); return true; } });
    expect(report.solved).toBe(true);
    expect(saved).toBeDefined();
    const sim = createIslandSim({ puzzles: ['01-blue-pegboard'], scatter: false });
    sim.importSave(saved);
    const rt = sim.puzzles.get('01-blue-pegboard')!;
    expect(rt.solved).toBe(true);
    expect(rt.plugin.isSolved(rt.state)).toBe(true);
    expect(rt.state.door).toBe('open');
    expect(sim.players.size).toBe(0);
    const reward = sim.items.get(rt.rewardItemId!)!;
    expect(reward.kind).toBe('gourd');
    expect(reward.carriedBy).toBeNull();
    for (let i = 0; i < 100; i++) sim.tick(0.05);
    expect([...sim.items.values()].filter((item) => item.rewardOf === rt.plugin.id)).toHaveLength(1);
    expect(sim.drainEvents().filter((event) => event.type === 'solved')).toHaveLength(0);
  });

  it('restores each plugin completion through its own hook and leaves no sealed attempt', () => {
    const sim = createIslandSim({ scatter: false });
    const save = sim.exportSave();
    for (const plugin of PUZZLES) if (plugin.id !== 'glean-hq') save.puzzles[plugin.id].solved = true;
    sim.importSave(save);
    for (const rt of sim.puzzles.values()) {
      if (rt.plugin.id === 'glean-hq') continue;
      expect(rt.plugin.isSolved(rt.state), rt.plugin.id).toBe(true);
      expect(rt.solved, rt.plugin.id).toBe(true);
      // Golden Head's entry gate remains mask-controlled even after success; chamber seals open.
      if ('door' in rt.state) {
        expect(rt.state.door, rt.plugin.id).toBe('open');
        for (const door of rt.geom.doors ?? []) expect(door.enabled, `${rt.plugin.id} ${door.id}`).toBe(false);
      }
    }
    for (let i = 0; i < 100; i++) sim.tick(0.05);
    expect([...sim.items.values()].filter((item) => item.rewardOf)).toHaveLength(0);
  });

  it.each([false, true])('restores Cannon delayed payout exactly once (already paid: %s)', (paid) => {
    const sim = createIslandSim({ puzzles: ['08-train-cannon-catch'], scatter: false });
    const rt = sim.puzzles.get('08-train-cannon-catch')!;
    rt.solved = true; rt.state.solved = true; rt.state.rewarded = paid;
    if (paid) {
      const reward = sim.spawnItem({ kind: 'gourd', color: GOURD_COLORS.red, ...rt.geom.dispense,
        owner: rt.plugin.id, rewardOf: rt.plugin.id, resting: true });
      rt.rewardItemId = reward.id;
    }
    const restored = roundTrip(sim);
    for (let i = 0; i < 400; i++) restored.tick(0.05);
    expect([...restored.items.values()].filter((item) => item.rewardOf === rt.plugin.id)).toHaveLength(1);
    const again = roundTrip(restored);
    for (let i = 0; i < 400; i++) again.tick(0.05);
    expect([...again.items.values()].filter((item) => item.rewardOf === rt.plugin.id)).toHaveLength(1);
  });

  it('preserves filled hub receivers and finished cuts, retrying only the current cut', () => {
    const sim = createIslandSim({ puzzles: ['hub'], scatter: false });
    const rt = sim.puzzles.get('hub')!, s = rt.state as HubState;
    for (let k = 0; k < 4; k++) {
      const socket = rt.geom.interactables.find((target) => target.id === `hub:pot:${k}`)!;
      const item = sim.spawnItem({ id: `delivered-${k}`, kind: 'gourd', color: GOURD_COLORS.starter,
        x: socket.x, y: socket.y + 0.15, z: socket.z, socket: socket.id, owner: null, resting: true });
      s.pots[k] = item.id;
    }
    s.blankIssued = true;
    s.covers.fill(true);
    s.chain = { stage: 2, itemId: 'milling-key', millStart: 25, arrows: [true, true, false, false, false] };
    s.millStart = 25;
    sim.spawnItem({ id: 'milling-key', kind: 'keyBlank', color: '#e2b53b', cutStage: 2,
      owner: 'hub', ...rt.geom.points.cutter2, socket: 'hub:cutter:2', resting: true });
    const restored = roundTrip(sim), loaded = restored.puzzles.get('hub')!.state as HubState;
    expect(loaded.pots).toEqual(s.pots);
    expect(loaded.covers).toEqual([false, false, false, false]);
    expect(loaded.chain.stage).toBe(2);
    expect(loaded.chain.millStart).toBeNull();
    expect(loaded.chain.itemId).toBeNull();
    const key = restored.items.get('milling-key')!;
    expect(key.cutStage).toBe(2);
    expect(key.socket).toBeNull();
    for (let k = 0; k < 4; k++) expect(restored.items.get(`delivered-${k}`)?.socket).toBe(`hub:pot:${k}`);
  });

  it('preserves bridge and tower/map progress independently of transient animation times', () => {
    const sim = createIslandSim({ puzzles: ['hub', 'red-tower'], scatter: false });
    const h = sim.puzzles.get('hub')!.state as HubState;
    h.unlocked = true; h.bridge = 0.3; h.blankIssued = true;
    const t = sim.puzzles.get('red-tower')!.state as RedTowerState;
    t.poweredAt = 345; t.power = 0.6; t.blankIssued = true; t.mapUnlocked = true;
    t.chain.stage = 5;
    const restored = roundTrip(sim);
    expect(restored.puzzles.get('hub')!.state.bridge).toBe(1);
    expect(restored.puzzles.get('hub')!.geom.solids.find((solid) => solid.id === 'bridge-deck')?.enabled).toBe(true);
    const tower = restored.puzzles.get('red-tower')!;
    expect(tower.state.mapUnlocked).toBe(true);
    expect(tower.state.power).toBe(1);
    expect(tower.state.chain.stage).toBe(5);
    expect(tower.geom.doors![0].enabled).toBe(false);
    restored.tick(0.05);
    expect(restored.puzzles.get('hub')!.solved).toBe(true);
  });

  it.each(['hub', 'red-tower'])('round trips the real four-bot %s receiver/key sequence', (id) => {
    let save: IslandSave | undefined;
    const result = verifyWithBots(id, { bots: 4, seed: 3, maxSeconds: 1000,
      prepare(sim) {
        const geom = sim.puzzles.get(id)!.geom;
        for (let k = 0; k < (id === 'hub' ? 4 : 5); k++) {
          const point = geom.spawns[k % geom.spawns.length];
          sim.spawnItem({ kind: 'gourd', color: id === 'hub' ? GOURD_COLORS.starter : GOURD_COLORS.red,
            x: point.x + (id === 'hub' ? 1.2 : (k - 2) * 1.3), y: point.y + 1,
            z: point.z + (id === 'hub' ? -1.5 - k * 0.2 : 2.5) });
        }
      }, done(sim) { save = sim.exportSave(); return true; },
    });
    expect(result.solved, JSON.stringify(result)).toBe(true);
    const restored = createIslandSim({ puzzles: [id], scatter: false });
    restored.importSave(save);
    expect(restored.puzzles.get(id)!.solved).toBe(true);
    expect(restored.puzzles.get(id)!.state.pots.every((itemId: string) => restored.items.get(itemId)?.socket)).toBe(true);
    expect(restored.puzzles.get(id)!.state.chain.stage).toBe(5);
  });

  it('re-deals unfinished puzzles and clears their seals, evaluators, flashes and fuses', () => {
    const sim = createIslandSim({ puzzles: ['01-blue-pegboard', '08-train-cannon-catch'], seed: 3, scatter: false });
    const rt = sim.puzzles.get('01-blue-pegboard')!;
    const L = localFrame(rt.geom.frame);
    Object.assign(sim.addPlayer('caller'), L.p(0, 0, -3));
    Object.assign(sim.addPlayer('builder'), L.p(5.4, 0, 2.6));
    sim.act('builder', { type: 'interact', target: 'p01:door:workshop' });
    expect(rt.state.targets).toHaveLength(5);
    rt.state.flashUntil = 50;
    rt.state.evaluator.phase = 'ticking';
    const timer = [...sim.items.values()].find((item) => item.kind === 'timer')!;
    expect(timer).toBeDefined();
    timer.fuseEnd = 123;
    const restored = roundTrip(sim), state = restored.puzzles.get('01-blue-pegboard')!.state;
    expect(state.door).toBe('open');
    expect(state.cluesVisible).toBe(false);
    expect(state.evaluator.phase).toBe('idle');
    expect(state.flashUntil).toBe(0);
    expect(state.targets).toEqual([]);
    expect([...restored.items.values()].filter((item) => item.kind === 'timer').every((item) => item.fuseEnd == null)).toBe(true);
  });

  it('recovers a carried reward at the safe puzzle approach with no flight or player ownership', () => {
    const sim = createIslandSim({ puzzles: ['03-yellow-crane-stack'], scatter: false });
    const rt = sim.puzzles.get('03-yellow-crane-stack')!;
    rt.solved = true; rt.state.released = true; rt.rewardItemId = 'lost-reward';
    sim.spawnItem({ id: 'lost-reward', kind: 'gourd', color: GOURD_COLORS.starter,
      owner: rt.plugin.id, rewardOf: rt.plugin.id, x: 999, y: -29, z: 999, vx: 4, vy: -8, vz: 1,
      carriedBy: 'gone', stowed: 'back', thrownBy: 'gone', thrownAt: 99, fuseEnd: 100 });
    const restored = roundTrip(sim), item = restored.items.get('lost-reward')!;
    expect(item.carriedBy).toBeNull(); expect(item.stowed ?? null).toBeNull();
    expect(item.thrownBy).toBeNull(); expect(item.fuseEnd).toBeUndefined();
    expect([item.vx, item.vy, item.vz]).toEqual([0, 0, 0]);
    expect(item.resting).toBe(true);
    expect(item.x).toBe(rt.geom.spawns[0].x); expect(item.z).toBe(rt.geom.spawns[0].z);
    const initialCount = restored.items.size;
    restored.spawnItem({ kind: 'walkie', x: 0, y: 1, z: 0 });
    expect(restored.items.size).toBe(initialCount + 1);
  });

  it('loads every loose reward gourd and key resting, reachable and not tumbling under the slope rules', () => {
    const sim = createIslandSim({ scatter: false });
    const save = sim.exportSave();
    const expected = new Map<string, string>();
    for (const plugin of PUZZLES) {
      if (plugin.rewardless || plugin.id === 'glean-hq') continue;
      const id = `reward-${plugin.id}`;
      save.puzzles[plugin.id].solved = true;
      save.puzzles[plugin.id].rewardItemId = id;
      // Saved mid-tumble on a cliff face: export positions never matter, loading picks the safe approach.
      save.items.push({ id, kind: 'gourd', color: GOURD_COLORS.starter, owner: plugin.id, rewardOf: plugin.id,
        x: 0, y: 40, z: 0, yaw: 0, socket: null, carriedBy: null, resting: true, vx: 0, vy: 0, vz: 0, thrownBy: null, thrownAt: -10 });
      expected.set(id, plugin.id);
    }
    save.items.push({ id: 'saved-key', kind: 'key', color: '#c9a227', owner: 'hub', x: 0, y: 40, z: 0, yaw: 0,
      socket: null, carriedBy: null, resting: true, vx: 0, vy: 0, vz: 0, thrownBy: null, thrownAt: -10 });
    expected.set('saved-key', 'hub');
    const restored = createIslandSim({ scatter: false });
    restored.importSave(JSON.parse(JSON.stringify(save)));
    const start = new Map([...expected.keys()].map((id) => [id, { ...restored.items.get(id)! }]));
    for (const [id, item] of start) {
      expect(item.resting, id).toBe(true);
      expect(restored.physics.steepAt(item.x, item.z, item.y + 0.5), id).toBe(false);
      expect(restored.itemReachable(item), id).toBe(true);
    }
    // Longer than the lost-item clock: nothing tumbles, is sent home, or is dispensed a second time.
    for (let i = 0; i < 40 * 20; i++) restored.tick(0.05);
    for (const [id, before] of start) {
      const item = restored.items.get(id)!;
      expect(Math.hypot(item.x - before.x, item.y - before.y, item.z - before.z), id).toBeLessThan(0.05);
      expect(item.resting, id).toBe(true);
    }
    for (const owner of new Set(expected.values()))
      expect([...restored.items.values()].filter((item) => item.rewardOf === owner && item.kind === 'gourd').length, owner)
        .toBeLessThanOrEqual(1);
    expect(restored.drainEvents().filter((event) => event.type === 'sfx' && (event as { name?: string }).name === 'whoosh')).toHaveLength(0);
  });

  it('forgets traversal clocks from the previous world when a save loads', () => {
    const sim = createIslandSim({ puzzles: ['01-blue-pegboard'], scatter: false });
    const save = sim.exportSave();
    // A prop tumbling in the old world for a long time, under an id the loaded world reuses.
    const priv = sim as unknown as { looseSince: Map<string, number>; strandedSince: Map<string, number>; restChecked: Set<string>; footing: Map<string, unknown> };
    for (let i = 0; i < 200; i++) sim.tick(0.05);
    priv.looseSince.set('i1', 5);
    priv.strandedSince.set('i1', 5);
    priv.restChecked.add('i1');
    priv.footing.set('ghost', {});
    sim.importSave(save);
    expect(priv.looseSince.size).toBe(0);
    expect(priv.strandedSince.size).toBe(0);
    expect(priv.restChecked.size).toBe(0);
    expect(priv.footing.size).toBe(0);
  });

  it('detaches exported state and ignores unrecognized puzzle/item owners', () => {
    const sim = createIslandSim({ puzzles: ['hub'], scatter: false });
    const save = sim.exportSave();
    sim.puzzles.get('hub')!.state.pots[0] = 'later';
    expect((save.puzzles.hub.state as HubState).pots[0]).toBeNull();
    save.puzzles['future-plugin'] = { solved: true, solvedAt: 1, rewardItemId: null, state: { future: true } };
    save.items.push({ id: 'future-gourd', kind: 'gourd', color: '#ffffff', owner: 'future-plugin',
      x: 0, y: 1, z: 0, yaw: 0, socket: null, carriedBy: null, resting: true, vx: 0, vy: 0, vz: 0, thrownBy: null, thrownAt: -10 });
    sim.importSave(save);
    expect(sim.puzzles.has('future-plugin')).toBe(false);
    expect(sim.items.has('future-gourd')).toBe(false);
  });

  it('rejects corrupt and future saves, invalid keys, malformed progression and active-world imports', () => {
    const sim = createIslandSim({ puzzles: ['hub'], scatter: false });
    const save = sim.exportSave();
    for (const value of [null, {}, { ...save, version: 2 }, { ...save, seed: NaN }, { ...save, items: {} },
      { ...save, puzzles: { '../escape': { solved: true, solvedAt: 0, rewardItemId: null } } }])
      expect(() => validateIslandSave(value)).toThrow();
    const corrupt = JSON.parse(JSON.stringify(save)) as IslandSave;
    (corrupt.puzzles.hub.state as HubState).chain.stage = 99;
    expect(() => sim.importSave(corrupt)).toThrow();
    expect(sim.puzzles.get('hub')!.state.chain.stage).toBe(0);
    const missingGourd = JSON.parse(JSON.stringify(save)) as IslandSave;
    (missingGourd.puzzles.hub.state as HubState).pots[0] = 'missing';
    expect(() => sim.importSave(missingGourd)).toThrow(/receiver/);
    const missingKey = JSON.parse(JSON.stringify(save)) as IslandSave;
    (missingKey.puzzles.hub.state as HubState).blankIssued = true;
    expect(() => sim.importSave(missingKey)).toThrow(/key/);
    sim.addPlayer('present');
    expect(() => sim.importSave(save)).toThrow(/before joining/);
  });
});
