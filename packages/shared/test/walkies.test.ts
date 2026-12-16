import { describe, expect, it } from 'vitest';
import { WorldSim, createIslandSim, findFocus, ITEM_RADIUS, SPAWN } from '../src/index';

function scene() {
  const sim = new WorldSim({ plugins: [], scatter: false });
  const a = sim.addPlayer('a');
  const b = sim.addPlayer('b', { x: a.x + 1, z: a.z });
  const radio = sim.spawnItem({ kind: 'walkie', x: a.x, y: a.y + 1, z: a.z - 0.8 });
  const receiver = sim.spawnItem({ kind: 'walkie', x: b.x, y: b.y + 1, z: b.z });
  return { sim, a, b, radio, receiver };
}

describe('a walkie is an item, not an innate player ability', () => {
  it('cannot transmit or change channels before pickup, including while holding another item', () => {
    const { sim, a } = scene();
    for (const carryOther of [false, true]) {
      if (carryOther) {
        const item = sim.spawnItem({ kind: 'tablet', x: a.x, y: a.y + 1, z: a.z });
        sim.giveItem(item.id, a.id);
      }
      sim.act(a.id, { type: 'walkie', talking: true, channel: 3 });
      expect(a.talking).toBe(false);
      expect(a.channel).toBe(1);
      expect(sim.hasWalkie(a)).toBe(false);
    }
  });

  it('normal pickup enables radio use; tuning follows the physical item across handover', () => {
    const { sim, a, b, radio } = scene();
    sim.act(a.id, { type: 'interact', target: `item:${radio.id}` });
    expect(sim.hasWalkie(a)).toBe(true);
    sim.act(a.id, { type: 'walkie', talking: true, channel: 3 });
    expect(a.talking).toBe(true);
    expect(radio.radioChannel).toBe(3);
    sim.act(a.id, { type: 'interact', target: `player:${b.id}` });
    expect(sim.hasWalkie(a)).toBe(false);
    expect(a.talking).toBe(false);
    expect(sim.hasWalkie(b)).toBe(true);
    expect(b.channel).toBe(3);
    expect(b.talking).toBe(false); // Passing a transmitting radio cannot leave its mic stuck on.
  });

  for (const action of ['drop', 'throw', 'snatch', 'launch', 'socket', 'disconnect'] as const) {
    it(`${action} immediately stops transmission and cannot leave a phantom radio`, () => {
      const { sim, a, radio } = scene();
      sim.giveItem(radio.id, a.id);
      sim.act(a.id, { type: 'walkie', talking: true });
      expect(a.talking).toBe(true);
      if (action === 'drop') sim.act(a.id, { type: 'drop' });
      if (action === 'throw') sim.act(a.id, { type: 'throw', power: 8, dir: { x: 0, y: 0, z: -1 } });
      if (action === 'snatch') sim.giveItem(radio.id, sim.addPlayer('snatcher', { x: a.x + 0.5, z: a.z }).id);
      if (action === 'launch') sim.launchItem(radio.id, radio, { x: 0, y: 2, z: -4 });
      if (action === 'socket') sim.socketItem(radio.id, 'test-holder', radio);
      if (action === 'disconnect') sim.removePlayer(a.id);
      expect(a.talking).toBe(false);
      expect(sim.hasWalkie(a)).toBe(false);
      expect(radio.carriedBy === null || radio.carriedBy !== a.id).toBe(true);
    });
  }

  it('a second item cannot be pushed into the hand holding a radio', () => {
    const { sim, a, radio } = scene();
    sim.giveItem(radio.id, a.id);
    sim.act(a.id, { type: 'walkie', talking: true });
    const key = sim.spawnItem({ kind: 'key', x: a.x, y: a.y, z: a.z });
    expect(sim.giveItem(key.id, a.id)).toBe(false);
    expect(a.carrying).toBe(radio.id);
    expect(a.talking).toBe(true);
    expect(key.carriedBy).toBeNull();
  });

  it('both speaker and listener need held radios tuned to the same channel', () => {
    const { sim, a, b, radio, receiver } = scene();
    sim.giveItem(radio.id, a.id);
    sim.act(a.id, { type: 'walkie', talking: true });
    expect(sim.canHearWalkie(a, b)).toBe(false);
    sim.giveItem(receiver.id, b.id);
    expect(sim.canHearWalkie(a, b)).toBe(true);
    sim.act(b.id, { type: 'walkie', channel: 2 });
    expect(sim.canHearWalkie(a, b)).toBe(false);
    sim.act(a.id, { type: 'walkie', channel: 2 });
    expect(sim.canHearWalkie(a, b)).toBe(true);
    sim.act(b.id, { type: 'drop' });
    expect(sim.canHearWalkie(a, b)).toBe(false);
  });

  it('the full island has four loose starter radios and no player starts equipped', () => {
    const sim = createIslandSim();
    expect([...sim.items.values()].filter(i => i.kind === 'walkie')).toHaveLength(4);
    const p = sim.addPlayer('walker');
    expect(p.carrying).toBeNull();
    expect(sim.hasWalkie(p)).toBe(false);
    expect(p.talking).toBe(false);
  });

  it('each new arrival has a separate radio in sight and reach without taking a step', () => {
    const sim = createIslandSim();
    const crew = ['a', 'b', 'c', 'd'].map(id => sim.addPlayer(id));
    const targets = crew.map(p => findFocus(sim, p.id)?.id);
    expect(new Set(targets)).toEqual(new Set([1, 2, 3, 4].map(i => 'item:starter-walkie-' + i)));
    for (let i = 0; i < crew.length; i++) {
      const p = crew[i];
      sim.act(p.id, { type: 'interact', target: targets[i]! });
      expect(sim.hasWalkie(p)).toBe(true);
      expect(p.channel).toBe(1);
    }
    sim.act(crew[0].id, { type: 'walkie', talking: true });
    expect(sim.canHearWalkie(crew[0], crew[1])).toBe(true);
    const restored = createIslandSim();
    restored.importSave(JSON.parse(JSON.stringify(sim.exportSave())));
    expect([...restored.items.values()].filter(i => i.kind === 'walkie')).toHaveLength(4);
    expect(findFocus(restored, restored.addPlayer('returning').id)?.id).toBe(targets[0]);
  });

  it('leaves four forward exits open, with supported radios clear of passing feet', () => {
    const sim = createIslandSim();
    const crew = ['a', 'b', 'c', 'd'].map(id => sim.addPlayer(id));
    const radios = [...sim.items.values()].filter(i => i.kind === 'walkie');
    const positions = () => radios.map(({ x, y, z }) => [x, y, z]);
    const before = positions();
    for (const r of radios) {
      const shelf = sim.physics.groundAt(r.x, r.z, r.y);
      expect(shelf).toBeGreaterThan(crew[0].y + 1);
      expect(shelf + ITEM_RADIUS.walkie).toBeCloseTo(r.y, 5);
    }
    for (let i = 0; i < 36; i++) {
      for (const p of crew) sim.movePlayer(p.id, { moveX: 0, moveZ: -1 }, 1 / 30);
      sim.tick(1 / 30);
    }
    expect(positions()).toEqual(before);
    for (const p of crew) expect(p.z).toBeLessThan(SPAWN.z - 4);
  });

  it.each([false, true])('all four lanes can walk straight up the first rise with their radios (sprint = %s)', sprint => {
    const sim = createIslandSim();
    const crew = ['a', 'b', 'c', 'd'].map(id => sim.addPlayer(id));
    const xs = crew.map(p => p.x);
    for (const p of crew) sim.act(p.id, { type: 'interact', target: findFocus(sim, p.id)!.id });
    const frames = sprint ? 105 : 172;
    for (let i = 0; i < frames; i++) {
      for (const p of crew) sim.movePlayer(p.id, { moveX: 0, moveZ: -1, sprint }, 1 / 30);
      sim.tick(1 / 30);
    }
    for (const [i, p] of crew.entries()) {
      expect(p.z, p.id).toBeLessThan(SPAWN.z - 24);
      expect(p.x, p.id).toBeCloseTo(xs[i], 2);
      expect(sim.hasWalkie(p)).toBe(true);
    }
  });

  it('reuses the vacant starting lane if a crew member leaves on arrival', () => {
    const sim = createIslandSim();
    const crew = ['a', 'b', 'c', 'd'].map(id => sim.addPlayer(id));
    sim.removePlayer('b');
    const join = sim.addPlayer('replacement');
    expect([join.x, join.z]).toEqual([crew[1].x, crew[1].z]);
    expect(new Set([...sim.players.values()].map(p => findFocus(sim, p.id)?.id)).size).toBe(4);
  });
});
