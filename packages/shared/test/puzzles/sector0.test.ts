import { describe, expect, it } from 'vitest';
import { BRIDGE, caveBoxCue, caveSymbol, findFocus, lookAt, type CaveState, GOURD_COLORS, PUZZLES, createIslandSim, verifyWithBots, type HubState } from '../../src/index';

/**
 * Automated 4-bot verification (`npm run test:puzzles`). Each puzzle's scripted solver runs through
 * the real shared simulation — terrain, collisions, reach limits, stacking, item physics — and must
 * solve the puzzle and get its reward gourd into a bot's arms without soft-locking.
 */

const CASES: Array<{ id: string; bots: number[] }> = [
  { id: '01-blue-pegboard', bots: [4, 3, 2] },
  { id: '02-green-stilted-switches', bots: [4, 3, 2] },
  { id: '03-yellow-crane-stack', bots: [4, 3, 2] },
  { id: '04-cave-telescope-box', bots: [4, 3, 2] },
  { id: '05-gourd-hoop-dunk', bots: [4, 3, 2] },
];

describe('puzzle plugins', () => {
  it('have unique ids and interactable ids', () => {
    const sim = createIslandSim({ scatter: false });
    const ids = sim.allInteractables().map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(PUZZLES.map((p) => p.id)).size).toBe(PUZZLES.length);
  });
});

for (const c of CASES) {
  describe(`verifyWithBots: ${c.id}`, () => {
    for (const bots of c.bots) {
      for (const seed of [1, 2, 3]) {
        it(`${bots} bots, seed ${seed}: solves and dispenses its gourd`, () => {
          const r = verifyWithBots(c.id, { bots, seed, maxSeconds: 300 });
          expect(r.solved, JSON.stringify(r)).toBe(true);
          expect(r.rewardCollected, JSON.stringify(r)).toBe(true);
        });
      }
    }
  });
}

describe('verifyWithBots: hub (gourds -> key blank -> key-cutter -> drawbridge)', () => {
  it('4 bots unlock the drawbridge and walk across to the main island', () => {
    const r = verifyWithBots('hub', {
      bots: 4,
      maxSeconds: 300,
      prepare(sim) {
        const g = sim.puzzles.get('hub')!.geom;
        g.spawns.forEach((s, i) => sim.spawnItem({ kind: 'gourd', color: GOURD_COLORS.starter, x: s.x + 1.2, y: s.y + 0.5, z: s.z - 1.5 - i * 0.2 }));
      },
      done: (sim) => {
        const hub = sim.puzzles.get('hub')!;
        const state = hub.state as HubState;
        return state.pots.filter(Boolean).length === 4 && state.chain.stage === 5 &&
          hub.geom.interactables.every(it => it.enabled === false) &&
          [...sim.players.values()].filter(p => p.z < BRIDGE.northZ).length >= 3;
      },
    });
    expect(r.solved, JSON.stringify(r)).toBe(true);
    const north = r.positions.filter((p) => p.z < BRIDGE.northZ);
    expect(north.length, JSON.stringify(r.positions)).toBeGreaterThanOrEqual(3);
  });

  it('the bridge is impassable until it is lowered', () => {
    const sim = createIslandSim({ puzzles: ['hub'] });
    const p = sim.addPlayer('walker', { x: BRIDGE.x, z: BRIDGE.southZ + 1 });
    for (let i = 0; i < 200; i++) sim.movePlayer('walker', { moveX: 0, moveZ: -1 }, 0.05);
    expect(p.z).toBeGreaterThan(BRIDGE.northZ + 5);
    const hub = sim.puzzles.get('hub')!;
    (hub.state as HubState).unlocked = true;
    for (let i = 0; i < 200; i++) sim.tick(0.05);
    expect((hub.state as HubState).bridge).toBe(1);
    Object.assign(p, { x: BRIDGE.x, z: BRIDGE.southZ + 1, y: sim.physics.groundAt(BRIDGE.x, BRIDGE.southZ + 1, 99) });
    for (let i = 0; i < 300; i++) sim.movePlayer('walker', { moveX: 0, moveZ: -1 }, 0.05);
    expect(p.z).toBeLessThan(BRIDGE.northZ);
  });
});

describe('cliff and cave information split', () => {
  it('retires the boxes and switch after four players win, including after reload', () => {
    const id = '04-cave-telescope-box';
    let checked = false;
    const result = verifyWithBots(id, { bots: 4, seed: 717, maxSeconds: 300, done(sim) {
      const copy = createIslandSim({ puzzles: [id] });
      copy.importSave(JSON.parse(JSON.stringify(sim.exportSave())));
      for (const world of [sim, copy]) {
        const rt = world.puzzles.get(id)!;
        expect(rt.state.opened).toBe(true);
        expect(rt.state.pedal).toBe(false);
        for (const it of rt.geom.interactables) {
          expect(it.enabled !== false, it.id).toBe(it.id === 'p04:scope');
        }
        expect([...world.items.values()].filter(i => i.rewardOf === id)).toHaveLength(1);
      }
      checked = true;
      return true;
    } });
    expect(checked && result.solved && result.rewardCollected).toBe(true);
  });

  it('a pair can call the symbol by radio without releasing the pedal or broadcasting to another channel', () => {
    const sim = createIslandSim({ puzzles: ['04-cave-telescope-box'] });
    const rt = sim.puzzles.get('04-cave-telescope-box')!;
    const state = rt.state as CaveState;
    const control = sim.interactable('p04:hold')!;
    const radio = (id: string, at: { x: number; y: number; z: number }, channel: number) => {
      const p = Object.assign(sim.addPlayer(id), { x: at.x, y: at.y, z: at.z });
      const it = sim.spawnItem({ kind: 'walkie', radioChannel: channel, x: p.x, y: p.y, z: p.z });
      expect(sim.giveItem(it.id, p.id)).toBe(true);
      return p;
    };
    const spot = radio('spotter', { ...control, y: control.y - 1, z: control.z - 1 }, 1);
    const runner = radio('runner', rt.geom.points.caveInside, 1);
    const other = radio('other', rt.geom.points.caveMouth, 2);
    Object.assign(spot, lookAt(spot, control));
    expect(findFocus(sim, spot.id)?.id).toBe(control.id);
    sim.act(spot.id, { type: 'interact', target: control.id });
    sim.act(spot.id, { type: 'walkie', talking: true });
    sim.tick(0.05);
    expect(state.unlocked).toBe(true);
    expect(sim.hearingGain(spot, runner)).toBeGreaterThan(0);
    expect(sim.hearingGain(runner, spot)).toBe(0);
    expect(sim.hearingGain(spot, other)).toBe(0);
    sim.act(spot.id, { type: 'holdEnd' });
    sim.tick(0.05);
    expect(state.unlocked).toBe(false);
    expect(sim.canHearWalkie(spot, runner)).toBe(true);
  });

  it('only the cliff crew sees the live answer, even with four players and the line held', () => {
    const sim = createIslandSim({ puzzles: ['04-cave-telescope-box'] });
    const rt = sim.puzzles.get('04-cave-telescope-box')!;
    const state = rt.state as CaveState;
    const add = (id: string, at: { x: number; y: number; z: number }) =>
      Object.assign(sim.addPlayer(id), { x: at.x, y: at.y, z: at.z });
    const spotter = add('spotter', rt.geom.points.pedal);
    const observer = add('observer', rt.geom.points.dialStand);
    const runner = add('runner', rt.geom.points.caveInside);
    const lookout = add('lookout', rt.geom.points.beacon);
    sim.act(spotter.id, { type: 'interact', target: 'p04:hold' });
    sim.tick(0.05);
    expect(state.unlocked).toBe(true);
    expect(sim.hearingGain(spotter, runner)).toBe(0);
    expect(sim.hearingGain(runner, spotter)).toBe(0);
    for (const active of [0, 1, 2]) {
      state.active = active;
      for (const p of [spotter, observer]) expect(caveSymbol(state, rt.geom.points.pedal, p)).toBe(active);
      for (const p of [runner, lookout, undefined]) expect(caveSymbol(state, rt.geom.points.pedal, p)).toBeNull();
      expect([0, 1, 2].map(k => caveBoxCue(state, k))).toEqual(['ready', 'ready', 'ready']);
    }
    sim.act(spotter.id, { type: 'holdEnd' });
    sim.tick(0.05);
    expect([0, 1, 2].map(k => caveBoxCue(state, k))).toEqual(['closed', 'closed', 'closed']);
    state.opened = true;
    expect([0, 1, 2].map(k => caveBoxCue(state, k))).toEqual(['closed', 'closed', 'opened']);
  });
});
