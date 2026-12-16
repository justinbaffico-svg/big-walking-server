import { describe, expect, it } from 'vitest';
import {
  createIslandSim,
  localFrame,
  verifyWithBots,
  WorldSim,
  definePuzzle,
  inVolume,
  GOURD_COLORS,
  newEvaluator,
  submit,
  tickEvaluator,
  type PuzzleCtx,
  type PlayerState,
  type PuzzlePlugin,
} from '../../src/index';
const tick = (sim: WorldSim, n: number) => {
  for (let t = 0; t < n - 1e-8; t += 0.05) sim.tick(0.05);
};
function at(sim: WorldSim, id: string, target: string) {
  const t = sim.targetPos(target)!;
  let p = sim.players.get(id);
  if (!p) p = sim.addPlayer(id, { x: t.x, z: t.z });
  Object.assign(p, {
    x: t.x + 0.6,
    y: Math.max(t.y - 1.3, sim.physics.groundAt(t.x + 0.6, t.z + 0.4, t.y)),
    z: t.z + 0.4,
    yaw: 0,
  });
  return p;
}
function hut() {
  const sim = createIslandSim({
      puzzles: ['01-blue-pegboard'],
      scatter: false,
      seed: 2,
    }),
    rt = sim.puzzles.get('01-blue-pegboard')!,
    L = localFrame(rt.geom.frame);
  const inside = L.p(0, 0, -3);
  sim.addPlayer('caller', { x: inside.x, z: inside.z }).y = inside.y;
  at(sim, 'builder', 'p01:door:workshop');
  return { sim, rt, s: rt.state, L };
}
function fillHut(sim: WorldSim, s: any) {
  s.targets.forEach((t: any) => {
    const it = [...sim.items.values()].find(
      (i) => i.owner === '01-blue-pegboard' && i.symbol === t.symbol,
    )!;
    sim.socketItem(
      it.id,
      `p01:peg:${t.cell}`,
      sim.interactable(`p01:peg:${t.cell}`)!,
    );
    s.pegs[t.cell] = it.id;
  });
}
describe('sealed clue rooms and sequential submit', () => {
  it.each([
    ['caller', 'observer'],
    ['builder', 'workshop'],
  ])(
    'the %s button toggles the entire door pair; the other side can reopen it',
    (player, side) => {
      const { sim, rt, s } = hut();
      at(sim, player, `p01:door:${side}`);
      sim.act(player, { type: 'interact', target: `p01:door:${side}` });
      expect(s.door).toBe('sealed');
      expect(rt.geom.doors!.every((d) => d.enabled)).toBe(true);
      const other = player === 'caller' ? 'builder' : 'caller';
      const otherSide = side === 'observer' ? 'workshop' : 'observer';
      at(sim, other, `p01:door:${otherSide}`);
      sim.act(other, { type: 'interact', target: `p01:door:${otherSide}` });
      expect(s.door).toBe('open');
      expect(s.cluesVisible).toBe(false);
      expect(rt.geom.doors!.every((d) => d.enabled === false)).toBe(true);
      // Closing again starts a fresh attempt rather than resuming the old one.
      sim.act(other, { type: 'interact', target: `p01:door:${otherSide}` });
      expect(s.door).toBe('sealed');
      expect(s.evaluator.phase).toBe('idle');
      expect(s.pegs.every((p: string | null) => p === null)).toBe(true);
      expect(s.revision).toBe(1);
    },
  );
  it('cannot seal with the workshop empty, even with the observer inside', () => {
    const { sim, s, L } = hut();
    Object.assign(sim.players.get('builder')!, L.p(9, 0, 1.5));
    at(sim, 'caller', 'p01:door:observer');
    sim.act('caller', { type: 'interact', target: 'p01:door:observer' });
    expect(s.door).toBe('open');
    expect(s.cluesVisible).toBe(false);
  });
  it.each([-2.65, 1.5])(
    'keeps both doors open if a player is in the threshold at %s',
    (z) => {
      const { sim, rt, s, L } = hut();
      const p = L.p(7, 0, z);
      sim.addPlayer('entering', p).y = p.y;
      sim.act('builder', { type: 'interact', target: 'p01:door:workshop' });
      expect(s.door).toBe('open');
      expect(rt.geom.doors!.every((d) => d.enabled === false)).toBe(true);
    },
  );
  it('blocks escape from both rooms until either button opens the pair', () => {
    const { sim, s, L } = hut();
    sim.act('builder', { type: 'interact', target: 'p01:door:workshop' });
    expect(s.door).toBe('sealed');
    for (const [id, z] of [
      ['caller', -2.65],
      ['builder', 1.5],
    ] as const) {
      const p = sim.players.get(id)!;
      Object.assign(p, L.p(5.5, 0, z));
      const outside = L.p(8.8, 0, z);
      sim.setTransform(id, {
        ...outside,
        yaw: 0,
        pitch: 0,
        speed: 4,
        vy: 0,
        grounded: true,
      });
      expect(p.x).toBe(L.p(5.5, 0, z).x);
      expect(p.z).toBe(L.p(5.5, 0, z).z);
    }
    at(sim, 'caller', 'p01:door:observer');
    sim.act('caller', { type: 'interact', target: 'p01:door:observer' });
    for (const [id, z] of [
      ['caller', -2.65],
      ['builder', 1.5],
    ] as const) {
      const outside = L.p(8.8, 0, z);
      // Align with the doorway rather than taking a shortcut through its side wall.
      Object.assign(sim.players.get(id)!, L.p(5.5, 0, z));
      sim.setTransform(id, {
        ...outside,
        yaw: 0,
        pitch: 0,
        speed: 4,
        vy: 0,
        grounded: true,
      });
      expect(sim.players.get(id)!.x).toBe(outside.x);
      expect(sim.players.get(id)!.z).toBe(outside.z);
    }
  });
  it('replicates the linked seal and reset to both client collision doors', () => {
    const { sim } = hut();
    const client = createIslandSim({
      puzzles: ['01-blue-pegboard'],
      scatter: false,
      seed: 2,
    });
    const doors = client.puzzles.get('01-blue-pegboard')!.geom.doors!;
    sim.act('builder', { type: 'interact', target: 'p01:door:workshop' });
    client.applySnapshot(JSON.parse(JSON.stringify(sim.snapshot())), null);
    expect(doors.every((d) => d.enabled)).toBe(true);
    sim.act('builder', { type: 'interact', target: 'p01:door:workshop' });
    client.applySnapshot(JSON.parse(JSON.stringify(sim.snapshot())), null);
    expect(doors.every((d) => d.enabled === false)).toBe(true);
  });
  it('starts blank, requires a crew in both rooms, and seals both collision doors', () => {
    const { sim, rt, s, L } = hut();
    expect(s.cluesVisible).toBe(false);
    const p = sim.players.get('caller')!;
    p.x = rt.geom.frame.x + 30;
    sim.act('builder', { type: 'interact', target: 'p01:door:workshop' });
    expect(s.door).toBe('open');
    Object.assign(p, L.p(0, 0, -3));
    sim.act('builder', { type: 'interact', target: 'p01:door:workshop' });
    expect(s.cluesVisible).toBe(true);
    expect(rt.geom.doors).toHaveLength(2);
    for (const d of rt.geom.doors!) {
      expect(d.enabled).toBe(true);
      const q = sim.physics.collide(d.x, d.z, rt.geom.frame.y);
      expect(Math.hypot(q.x - d.x, q.z - d.z)).toBeGreaterThan(0.2);
    }
  });
  it.each([
    ['caller', 'observer'],
    ['builder', 'workshop'],
  ])(
    'reopening from %s clears the whole attempt and opens both doors',
    (player, side) => {
      const { sim, rt, s } = hut();
      sim.act('builder', { type: 'interact', target: 'p01:door:workshop' });
      fillHut(sim, s);
      const old = s.targets.map((t: any) => t.symbol);
      at(sim, 'builder', 'p01:submit');
      sim.act('builder', { type: 'interact', target: 'p01:submit' });
      tick(sim, 0.6);
      expect(s.evaluator.phase).toBe('ticking');
      const spare = [...sim.items.values()].find(
        (i) => i.owner === '01-blue-pegboard' && !i.socket,
      )!;
      sim.giveItem(spare.id, 'builder');
      at(sim, player, `p01:door:${side}`);
      sim.act(player, { type: 'interact', target: `p01:door:${side}` });
      expect(rt.geom.doors!.every((d) => d.enabled === false)).toBe(true);
      expect(s.revision).toBe(1);
      expect(sim.players.get('builder')!.carrying).toBeNull();
      expect(spare.carriedBy).toBeNull();
      expect(s.cluesVisible).toBe(false);
      expect(s.targets.map((t: any) => t.symbol)).not.toEqual(old);
      expect(s.pegs.every((p: any) => p === null)).toBe(true);
      expect(s.evaluator.phase).toBe('idle');
      expect(
        [...sim.items.values()].filter(
          (i) => i.owner === '01-blue-pegboard' && i.socket,
        ),
      ).toHaveLength(0);
      tick(sim, 3);
      expect(s.solved).toBe(false);
    },
  );
  it('never auto-solves placement; freezes hooks while checking and releases once after five ticks', () => {
    const { sim, rt, s } = hut();
    sim.act('builder', { type: 'interact', target: 'p01:door:workshop' });
    fillHut(sim, s);
    tick(sim, 4);
    expect(s.solved).toBe(false);
    at(sim, 'builder', 'p01:submit');
    sim.act('builder', { type: 'interact', target: 'p01:submit' });
    expect(s.evaluator.slots).toEqual([
      'checking',
      'pending',
      'pending',
      'pending',
      'pending',
    ]);
    at(sim, 'builder', 'p01:peg:0');
    const first = s.pegs[0];
    sim.act('builder', { type: 'interact', target: 'p01:peg:0' });
    expect(s.pegs[0]).toBe(first);
    tick(sim, 0.4);
    expect(s.evaluator.slots.slice(0, 2)).toEqual(['pass', 'checking']);
    tick(sim, 1.5);
    expect(s.solved).toBe(false);
    tick(sim, 0.1);
    expect(s.solved).toBe(true);
    expect(s.cluesVisible).toBe(false);
    expect(rt.geom.doors!.every((d) => d.enabled === false)).toBe(true);
    tick(sim, 3);
    expect(
      [...sim.items.values()].filter((i) => i.rewardOf === rt.plugin.id),
    ).toHaveLength(1);
  });
  it('shows slot failures without dispensing or unlocking', () => {
    const { sim, rt, s } = hut();
    sim.act('builder', { type: 'interact', target: 'p01:door:workshop' });
    fillHut(sim, s);
    [s.pegs[0], s.pegs[1]] = [s.pegs[1], s.pegs[0]];
    at(sim, 'builder', 'p01:submit');
    sim.act('builder', { type: 'interact', target: 'p01:submit' });
    tick(sim, 2.1);
    expect(s.evaluator.phase).toBe('fail');
    expect(s.evaluator.slots.slice(0, 2)).toEqual(['fail', 'fail']);
    expect(rt.rewardItemId).toBeNull();
    expect(s.door).toBe('sealed');
  });
  it('does not accept a submit while open', () => {
    const { sim, s } = hut();
    fillHut(sim, s);
    at(sim, 'builder', 'p01:submit');
    sim.act('builder', { type: 'interact', target: 'p01:submit' });
    tick(sim, 3);
    expect(s.solved).toBe(false);
    expect(s.evaluator.phase).toBe('idle');
  });
  it('checks every elapsed relay once with a coarse simulation step', () => {
    const e = newEvaluator(3),
      sfx: string[] = [];
    submit(e, [true, false, true], 0);
    expect(
      tickEvaluator(
        e,
        {
          time: 1.2,
          sfx: (name: string) => sfx.push(name),
        } as unknown as PuzzleCtx,
        { x: 0, y: 0, z: 0 },
      ),
    ).toBe(true);
    expect(e.slots).toEqual(['pass', 'fail', 'pass']);
    expect(sfx).toEqual(['tick', 'tick', 'tick', 'buzz']);
  });
});
describe('continuous holds, receivers and ordered cutters', () => {
  it('releasing the cliff hold immediately re-locks the active box, even before another tick', () => {
    const sim = createIslandSim({
        puzzles: ['04-cave-telescope-box'],
        scatter: false,
      }),
      rt = sim.puzzles.get('04-cave-telescope-box')!,
      s = rt.state;
    at(sim, 'spot', 'p04:hold');
    sim.act('spot', { type: 'interact', target: 'p04:hold' });
    tick(sim, 0.1);
    expect(s.unlocked).toBe(true);
    sim.act('spot', { type: 'holdEnd' });
    at(sim, 'runner', `p04:box:${s.active}`);
    sim.act('runner', { type: 'interact', target: `p04:box:${s.active}` });
    expect(s.opened).toBe(false);
  });
  for (const id of ['hub', 'red-tower'])
    it(`${id} needs a second, continuously holding player`, () => {
      const sim = createIslandSim({ puzzles: [id], scatter: false }),
        rt = sim.puzzles.get(id)!,
        prefix = id === 'hub' ? 'hub' : 'tower',
        color = id === 'hub' ? GOURD_COLORS.starter : GOURD_COLORS.red;
      const p = at(sim, 'carrier', `${prefix}:pot:0`),
        g = sim.spawnItem({ kind: 'gourd', color, x: p.x, y: p.y + 1, z: p.z });
      sim.giveItem(g.id, p.id);
      sim.act(p.id, { type: 'interact', target: `${prefix}:pot:0` });
      expect(g.socket).toBeNull();
      at(sim, 'helper', `${prefix}:btn:0`);
      sim.act('helper', { type: 'interact', target: `${prefix}:btn:0` });
      sim.act(p.id, { type: 'interact', target: `${prefix}:pot:0` });
      expect(g.socket).toBe(`${prefix}:pot:0`);
      sim.act('helper', { type: 'holdEnd' });
      tick(sim, 0.1);
      expect(rt.state.covers[0]).toBe(false);
    });
  it('rejects skipping a cutter and refuses keys from another progression chain', () => {
    const sim = createIslandSim({ puzzles: ['hub'], scatter: false }),
      rt = sim.puzzles.get('hub')!,
      p = at(sim, 'p', 'hub:cutter:3');
    const key = sim.spawnItem({
      kind: 'keyBlank',
      owner: 'hub',
      cutStage: 0,
      x: p.x,
      y: p.y + 1,
      z: p.z,
    });
    sim.giveItem(key.id, p.id);
    sim.act(p.id, { type: 'interact', target: 'hub:cutter:3' });
    expect(rt.state.chain.stage).toBe(0);
    expect(key.socket).toBeNull();
    key.kind = 'key';
    key.cutStage = 5;
    key.owner = 'red-tower';
    at(sim, p.id, 'hub:lock');
    sim.act(p.id, { type: 'interact', target: 'hub:lock' });
    expect(rt.state.unlocked).toBe(false);
  });
  it('a direct hoop interaction and an unthrown falling bulb cannot score', () => {
    const sim = createIslandSim({
        puzzles: ['05-gourd-hoop-dunk'],
        scatter: false,
      }),
      rt = sim.puzzles.get('05-gourd-hoop-dunk')!,
      h = rt.geom.points.hoop;
    const p = sim.addPlayer('p', { x: h.x, z: h.z });
    const bulb = sim.spawnItem({
      kind: 'bulb',
      owner: rt.plugin.id,
      x: h.x,
      y: h.y + 0.4,
      z: h.z,
    });
    sim.giveItem(bulb.id, p.id);
    sim.act(p.id, { type: 'interact', target: 'p05:hoop' });
    expect(rt.state.scores).toBe(0);
    sim.launchItem(bulb.id, { ...h, y: h.y + 0.5 }, { x: 0, y: -2, z: 0 });
    tick(sim, 0.5);
    expect(rt.state.scores).toBe(0);
  });
  it('the return pot lives on the elevated launcher and rejects a fired timer without a return throw/catch', () => {
    const sim = createIslandSim({
        puzzles: ['08-train-cannon-catch'],
        scatter: false,
      }),
      rt = sim.puzzles.get('08-train-cannon-catch')!,
      p = at(sim, 'p', 'p08:pot'),
      timer = sim.items.get(rt.state.timerId)!;
    expect(sim.interactable('p08:pot')!.y - rt.geom.frame.y).toBeGreaterThan(4);
    timer.fuseEnd = 100;
    sim.giveItem(timer.id, p.id);
    sim.act(p.id, { type: 'interact', target: 'p08:pot' });
    expect(rt.state.solved).toBe(false);
  });
});
/** Tiny room fixture exercises the plugin contract without adding a future-sector puzzle. */
function barrierPlugin(): PuzzlePlugin {
  return definePuzzle({
    id: 'barrier',
    title: 'Fixture',
    anchorId: 'Hub',
    catalog: 0,
    rewardColor: '#fff',
    minPlayers: 2,
    idealPlayers: 4,
    rewardless: true,
    build(frame) {
      const L = localFrame(frame),
        door = {
          ...L.box(0, 0, 2, 0.12, 0, 4),
          id: 'seal',
          enabled: true,
          onOpenResetAndRerandomize: true as const,
        };
      return {
        frame,
        interactables: [],
        solids: [],
        doors: [door],
        zones: [
          {
            ...L.box(0, -3, 3, 3, 0, 5),
            id: 'silent',
            soundproof: true,
            disableWalkie: true,
            doorId: 'seal',
          },
        ],
        turnstiles: [
          {
            ...L.box(8, 0, 2, 0.2, 0, 4),
            id: 'turn',
            stripCarriedItemsOnPass: true,
            outside: L.p(8, 0, 2),
          },
        ],
        spawns: [L.p(0, 0, 2)],
        dispense: L.p(0, 1, 0),
        points: {},
      };
    },
    createState: () => ({}),
    isSolved: () => false,
    bots: () => [],
  });
}
describe('storage, turnstiles, solid partitions and acoustic zones', () => {
  it('a teammate must fit each wearable; hands stay independent of two holsters', () => {
    const sim = new WorldSim({ plugins: [], scatter: false }),
      a = sim.addPlayer('a', { x: 0, z: 98 }),
      b = sim.addPlayer('b', { x: 1, z: 98 });
    b.y = a.y;
    for (const kind of ['backpack', 'belt'] as const) {
      const gear = sim.spawnItem({ kind, x: a.x, y: a.y + 1, z: a.z });
      sim.giveItem(gear.id, a.id);
      sim.act(a.id, { type: 'interact', target: 'player:a' });
      expect(a[kind]).toBe(false);
      sim.act(a.id, { type: 'interact', target: 'player:b' });
      expect(b[kind]).toBe(true);
    }
    const items = [];
    for (const slot of ['back', 'hip'] as const) {
      const g = sim.spawnItem({ kind: 'gourd', x: b.x, y: b.y + 1, z: b.z });
      items.push(g);
      sim.giveItem(g.id, b.id);
      sim.act(b.id, { type: 'holster', slot });
      expect(b.carrying).toBeNull();
      expect(g.stowed).toBe(slot);
    }
    const third = sim.spawnItem({ kind: 'tablet', x: b.x, y: b.y + 1, z: b.z });
    expect(sim.giveItem(third.id, b.id)).toBe(true);
    sim.act(b.id, { type: 'holster', slot: 'back' });
    expect(b.carrying).toBe(third.id);
    sim.act(b.id, { type: 'drop' });
    sim.act(b.id, { type: 'holster', slot: 'back' });
    expect(b.carrying).toBe(items[0].id);
    expect(b.backItem).toBeNull();
    expect(b.hipItem).toBe(items[1].id);
  });
  it('turnstile crossing strips hands and both holsters outside, including network movement', () => {
    const sim = new WorldSim({ plugins: [barrierPlugin()], scatter: false }),
      g = sim.puzzles.get('barrier')!.geom,
      L = localFrame(g.frame),
      out = L.p(8, 0, 2),
      p = sim.addPlayer('p', { x: out.x, z: out.z });
    p.backpack = p.belt = true;
    const ids: string[] = [];
    for (const slot of ['back', 'hip', null] as const) {
      const i = sim.spawnItem({ kind: 'tablet', x: p.x, y: p.y + 1, z: p.z });
      ids.push(i.id);
      sim.giveItem(i.id, p.id);
      if (slot) sim.act(p.id, { type: 'holster', slot });
    }
    const dest = L.p(8, 0, -2);
    sim.setTransform(p.id, {
      ...dest,
      yaw: 0,
      pitch: 0,
      speed: 4,
      vy: 0,
      grounded: true,
    });
    expect([p.carrying, p.backItem, p.hipItem]).toEqual([null, null, null]);
    expect(p.backpack).toBe(true);
    ids.forEach((id) => {
      const i = sim.items.get(id)!;
      expect(i.carriedBy).toBeNull();
      expect(i.stowed).toBeNull();
      expect(i.z).toBeGreaterThan(g.turnstiles![0].z);
    });
  });
  it('a sealed soundproof boundary is silent and disables both radio paths', () => {
    const sim = new WorldSim({ plugins: [barrierPlugin()], scatter: false }),
      g = sim.puzzles.get('barrier')!.geom,
      L = localFrame(g.frame),
      a = L.p(0, 0, -2),
      b = L.p(0, 0, 2);
    const p = sim.addPlayer('in', { x: a.x, z: a.z }),
      q = sim.addPlayer('out', { x: b.x, z: b.z });
    p.y = q.y = g.frame.y;
    expect(sim.proximityVoiceGain(p, q)).toBe(0);
    expect(sim.proximityVoiceGain(p, p)).toBe(1);
    for (const player of [p, q]) {
      const i = sim.spawnItem({
        kind: 'walkie',
        x: player.x,
        y: player.y + 1,
        z: player.z,
      });
      sim.giveItem(i.id, player.id);
      sim.act(player.id, { type: 'walkie', talking: true });
    }
    expect(p.talking).toBe(false);
    expect(sim.canHearWalkie(q, p)).toBe(false);
    expect(sim.canHearWalkie(p, q)).toBe(false);
    g.doors![0].enabled = false;
    expect(sim.proximityVoiceGain(p, q)).toBe(1);
    expect(sim.walkieJammed(p)).toBe(true);
  });
  it('solid walls block handing an item through a partition and fast projectiles cannot tunnel through it', () => {
    const sim = new WorldSim({ plugins: [barrierPlugin()], scatter: false }),
      g = sim.puzzles.get('barrier')!.geom,
      L = localFrame(g.frame),
      a = L.p(0, 0, -0.7),
      b = L.p(0, 0, 0.7),
      p = sim.addPlayer('a', { x: a.x, z: a.z }),
      q = sim.addPlayer('b', { x: b.x, z: b.z });
    p.y = q.y = g.frame.y;
    p.yaw = Math.PI;
    q.yaw = 0;
    const i = sim.spawnItem({ kind: 'tablet', x: p.x, y: p.y + 1, z: p.z });
    sim.giveItem(i.id, p.id);
    sim.act(p.id, { type: 'interact', target: 'player:b' });
    expect(i.carriedBy).toBe(p.id);
    sim.launchItem(i.id, L.p(0, 1.3, -1.2), { x: 0, y: 0, z: 40 });
    sim.tick(0.1);
    expect(i.z).toBeLessThan(g.doors![0].z);
  });
});
for (const n of [4, 3, 2])
  for (const seed of [1, 2, 3])
    it(`triangle relay: ${n} bots, seed ${seed}`, () => {
      const r = verifyWithBots('06-green-glass-triangles', {
        bots: n,
        seed,
        maxSeconds: 300,
      });
      expect(r.solved, JSON.stringify(r)).toBe(true);
      expect(r.rewardCollected, JSON.stringify(r)).toBe(true);
    });

it('the authoritative transform cannot walk through a freshly sealed door', () => {
  const sim = new WorldSim({ plugins: [barrierPlugin()], scatter: false }),
    g = sim.puzzles.get('barrier')!.geom,
    L = localFrame(g.frame),
    a = L.p(0, 0, 1),
    b = L.p(0, 0, -1);
  const p = sim.addPlayer('p', { x: a.x, z: a.z });
  p.y = a.y;
  const before = p.tp;
  sim.setTransform(p.id, {
    ...b,
    yaw: 0,
    pitch: 0,
    speed: 4,
    vy: 0,
    grounded: true,
  });
  expect(p.z).toBe(a.z);
  expect(p.tp).toBeGreaterThan(before);
  g.doors![0].enabled = false;
  sim.setTransform(p.id, {
    ...b,
    yaw: 0,
    pitch: 0,
    speed: 4,
    vy: 0,
    grounded: true,
  });
  expect(p.z).toBe(b.z);
});
it.each(['caller', 'builder'])(
  'losing the %s opens both doors and resets the unfinished attempt',
  (player) => {
    const { sim, rt, s } = hut();
    sim.act('builder', { type: 'interact', target: 'p01:door:workshop' });
    fillHut(sim, s);
    const old = s.targets.map((t: any) => t.symbol);
    sim.removePlayer(player);
    tick(sim, 0.1);
    expect(rt.geom.doors!.every((d) => d.enabled === false)).toBe(true);
    expect(s.cluesVisible).toBe(false);
    expect(s.pegs.every((p: any) => p === null)).toBe(true);
    expect(s.targets.map((t: any) => t.symbol)).not.toEqual(old);
  },
);
it('the maze timer ticks audibly and returns immediately on a gentle drop', () => {
  const sim = createIslandSim({
      puzzles: ['07-yellow-maze-handoff'],
      scatter: false,
    }),
    rt = sim.puzzles.get('07-yellow-maze-handoff')!,
    it = sim.items.get(rt.state.timerId)!;
  const p = sim.addPlayer('p', { x: it.x, z: it.z });
  p.y = rt.geom.frame.y;
  sim.giveItem(it.id, p.id);
  tick(sim, 0.1);
  expect(it.fuseEnd).not.toBeNull();
  expect(
    sim.drainEvents().some((e) => e.type === 'sfx' && e.name === 'tick'),
  ).toBe(true);
  sim.act(p.id, { type: 'drop' });
  tick(sim, 0.1);
  expect(it.fuseEnd).toBeNull();
  expect(rt.state.attempt).toBe(1);
});
it('maze outer fences exceed a four-high stack jump and keep the intended catwalk entrance', () => {
  const sim = createIslandSim({
      puzzles: ['07-yellow-maze-handoff'],
      scatter: false,
    }),
    g = sim.puzzles.get('07-yellow-maze-handoff')!.geom;
  const outer = g.solids.filter((s) => s.id?.startsWith('p07:outer:'));
  expect(outer.length).toBe(7);
  for (const s of outer)
    if (s.kind === 'box')
      expect(s.y1 - g.frame.y).toBeGreaterThan(3 * 2.05 + 1.25 + 0.45);
});
for (const id of ['hub', 'red-tower'])
  for (const bots of [4, 3, 2])
    for (const seed of [1, 2, 3])
      it(`${id} full progression with ${bots} bots, seed ${seed}`, () => {
        const r = verifyWithBots(id, {
          bots,
          seed,
          maxSeconds: 1000,
          prepare(sim) {
            const g = sim.puzzles.get(id)!.geom;
            for (let k = 0; k < (id === 'hub' ? 4 : 5); k++) {
              const p = g.spawns[k % bots];
              sim.spawnItem({
                kind: 'gourd',
                color: id === 'hub' ? GOURD_COLORS.starter : GOURD_COLORS.red,
                x: p.x + (k - 2) * 1.3,
                y: p.y + 1,
                z: p.z + 2.5,
              });
            }
          },
          done:
            id === 'red-tower'
              ? (sim) => {
                  const p = sim.players.get('bot1')!,
                    t = sim.puzzles.get(id)!.geom.points.mapInside;
                  return Math.hypot(p.x - t.x, p.z - t.z) < 1.5;
                }
              : undefined,
        });
        expect(r.solved, JSON.stringify(r)).toBe(true);
        expect(r.rewardCollected, JSON.stringify(r)).toBe(true);
      });

describe('Step 4 turnstile and geometry attacks', () => {
  it.each(['dismount', 'network', 'rider', 'slide'] as const)('%s strips all slots at the threshold', (mode) => {
    const sim = new WorldSim({ plugins: [barrierPlugin()], scatter: false });
    const g = sim.puzzles.get('barrier')!.geom, L = localFrame(g.frame);
    const p = sim.addPlayer('p', L.p(8, 0, 0.5)); Object.assign(p, L.p(8, 0, 0.5));
    p.backpack = p.belt = true;
    const ids = [];
    for (const slot of ['back', 'hip', null] as const) {
      const item = sim.spawnItem({ kind: 'tablet', x: p.x, y: p.y + 1, z: p.z }); ids.push(item.id);
      sim.giveItem(item.id, p.id); if (slot) sim.act(p.id, { type: 'holster', slot });
    }
    if (mode === 'dismount') {
      const base = sim.addPlayer('base', L.p(8, 0, 0.5)); Object.assign(base, L.p(8, 0, 0.5), { brace: true });
      Object.assign(p, { ridingOn: base.id, y: base.y + 2.05, yaw: 0 });
      sim.act(p.id, { type: 'dismount' });
    } else if (mode === 'rider') {
      const base = sim.addPlayer('base', L.p(8, 0, 0.5)); Object.assign(base, L.p(8, 0, 0.5), { brace: true });
      const middle = sim.addPlayer('middle', L.p(8, 0, 0.5));
      Object.assign(middle, { ...base, id: 'middle', carrying: null, backItem: null, hipItem: null, ridingOn: base.id, y: base.y + 2.05 });
      Object.assign(p, { ridingOn: middle.id, y: base.y + 4.1 });
      sim.setTransform(base.id, { ...L.p(8, 0, -0.5), yaw: 0, pitch: 0, speed: 4, vy: 0, grounded: true }); sim.tick(0.05);
    } else if (mode === 'slide') {
      const ramp = L.ramp(8, 0, 1.5, 3, 0, 6); sim.physics.add(ramp);
      Object.assign(p, { ...L.p(8, 3.5, 0.5), pose: 'sit' });
      for (let i = 0; i < 25; i++) sim.movePlayer(p.id, { moveX: 0, moveZ: 0 }, 0.05);
    } else sim.setTransform(p.id, { ...L.p(8, 0, -0.5), yaw: 0, pitch: 0, speed: 4, vy: 0, grounded: true });
    expect([p.carrying, p.backItem, p.hipItem]).toEqual([null, null, null]);
    for (const id of ids) expect(sim.items.get(id)!.carriedBy).toBeNull();
  });
  it.each(['drop', 'throw', 'kick'] as const)('%s cannot release a raised item through a sealed wall', (action) => {
    const sim = new WorldSim({ plugins: [barrierPlugin()], scatter: false });
    const L = localFrame(sim.puzzles.get('barrier')!.geom.frame);
    const p = sim.addPlayer('a', L.p(0, 0, 0.6)); Object.assign(p, L.p(0, 0, 0.6), { yaw: 0, leftArm: 'up', rightArm: 'up' });
    const item = sim.spawnItem({ kind: 'tablet', ...L.p(0, 1, 0.6) }); sim.giveItem(item.id, p.id);
    if (action === 'throw') sim.act(p.id, { type: 'throw', dir: { x: 0, y: 0, z: -1 }, power: 15 });
    else sim.act(p.id, { type: action });
    tick(sim, 0.5);
    expect(item.z).toBeGreaterThan(L.p(0, 0, 0).z);
  });
  it('a projectile cannot be thrown through the turnstile cage', () => {
    const sim = new WorldSim({ plugins: [barrierPlugin()], scatter: false });
    const g = sim.puzzles.get('barrier')!.geom, L = localFrame(g.frame);
    const item = sim.spawnItem({ kind: 'tablet', ...L.p(8, 1.3, 0.3), vz: -15, thrownBy: 'a', thrownAt: -1 });
    sim.tick(0.05);
    expect(item.z).toBe(g.turnstiles![0].outside.z); expect(item.thrownBy).toBeNull();
  });
  it.each(['01-blue-pegboard', '06-green-glass-triangles', '10-orange-barn', '12-seaside-elevator', '13-playground-kettles', '16-singing-booths', '19-one-way-mirror'])(
    '%s rejects a modified-client wall/roof bypass of a sealed zone in both directions', (id) => {
      const sim = createIslandSim({ puzzles: [id], scatter: false }), rt = sim.puzzles.get(id)!;
      for (const door of rt.geom.doors!) door.enabled = true;
      const z = rt.geom.zones!.find((z) => z.doorId)!;
      const a = { x: z.x, y: z.y0, z: z.z }, b = { ...a, y: z.y1 + 8 };
      const p = sim.addPlayer('p', a); Object.assign(p, a);
      const tf = (v: typeof a) => sim.setTransform(p.id, { ...v, yaw: 0.2, pitch: 0, speed: 4, vy: 0, grounded: true });
      tf(b); expect(p.y).toBe(a.y);
      Object.assign(p, b); tf(a); expect(p.y).toBe(b.y);
      Object.assign(p, a); tf({ ...a, x: a.x + 20 }); expect(p.x).toBe(a.x);
    });
  it('two-cliff cage rejects a chasm teleport while small valid movement and an open doorway pass', () => {
    const sim = createIslandSim({ puzzles: ['14-two-cliff-relay'], scatter: false });
    const g = sim.puzzles.get('14-two-cliff-relay')!.geom, a = g.points.cageA, b = g.points.cageB;
    const p = sim.addPlayer('p', a); Object.assign(p, a);
    const tf = (v: typeof a) => sim.setTransform(p.id, { ...v, yaw: 0, pitch: 0, speed: 4, vy: 0, grounded: true });
    tf(b); expect(p.z).toBe(a.z);
    tf({ ...a, x: a.x + 0.05 }); expect(p.x).toBeCloseTo(a.x + 0.05);
    Object.assign(p, g.points.doorA); tf(g.points.inA); expect(p.x).toBe(g.points.inA.x);
  });
});

it('triangle room requires explicit Submit after the fifth round; opening clears the evaluation', () => {
  const sim = createIslandSim({ puzzles: ['06-green-glass-triangles'], scatter: false, seed: 2 });
  const rt = sim.puzzles.get('06-green-glass-triangles')!, s = rt.state, L = localFrame(rt.geom.frame);
  const caller = sim.addPlayer('caller', L.p(0, 0, 1)); Object.assign(caller, L.p(0, 0, 1));
  at(sim, 'op', 'tri:door:out'); sim.act('op', { type: 'interact', target: 'tri:door:out' });
  expect(s.door).toBe('sealed');
  s.round = 5; tick(sim, 3); expect(s.solved).toBe(false); expect(s.evaluator.phase).toBe('idle');
  at(sim, 'op', 'tri:submit'); sim.act('op', { type: 'interact', target: 'tri:submit' });
  expect(s.evaluator.phase).toBe('ticking');
  tick(sim, 0.5); const old = [...s.sequence];
  at(sim, 'op', 'tri:door:out'); sim.act('op', { type: 'interact', target: 'tri:door:out' });
  expect(s.sequence).not.toEqual(old); expect(s.round).toBe(0); expect(s.evaluator.phase).toBe('idle');
  tick(sim, 3); expect(s.solved).toBe(false);
});
it('dismounting cannot hop through a soundproof partition', () => {
  const sim = new WorldSim({ plugins: [barrierPlugin()], scatter: false }), L = localFrame(sim.puzzles.get('barrier')!.geom.frame);
  const base = sim.addPlayer('base', L.p(0, 0, 0.55)); Object.assign(base, L.p(0, 0, 0.55), { brace: true });
  const p = sim.addPlayer('rider', L.p(0, 2.05, 0.55)); Object.assign(p, L.p(0, 2.05, 0.55), { ridingOn: base.id, yaw: 0 });
  sim.act(p.id, { type: 'dismount' });
  expect(p.z).toBeGreaterThan(L.p(0, 0, 0).z); expect(p.ridingOn).toBeNull();
});

it('hands poking through a pane cannot pick up, hand over, catch or kick its other side', () => {
  const sim = new WorldSim({ plugins: [barrierPlugin()], scatter: false }), L = localFrame(sim.puzzles.get('barrier')!.geom.frame);
  const a = sim.addPlayer('a', L.p(0, 0, 0.55)), b = sim.addPlayer('b', L.p(0, 0, -0.55));
  Object.assign(a, L.p(0, 0, 0.55), { yaw: 0 }); Object.assign(b, L.p(0, 0, -0.55), { yaw: Math.PI });
  const item = sim.spawnItem({ kind: 'tablet', ...L.p(0, 1.3, -0.3), resting: true });
  sim.act(a.id, { type: 'interact', target: `item:${item.id}` }); expect(a.carrying).toBeNull();
  sim.giveItem(item.id, a.id); sim.act(a.id, { type: 'interact', target: 'player:b' }); expect(item.carriedBy).toBe(a.id);
  sim.launchItem(item.id, L.p(0, 1.25, -0.35), { x: 0, y: 3, z: 0 }); item.thrownBy = 'test'; item.thrownAt = -1;
  sim.tick(0.05); expect(a.carrying).toBeNull();
  sim.launchItem(item.id, L.p(0, 0.3, -0.35), { x: 0, y: 0, z: 0 }); item.resting = true;
  sim.act(a.id, { type: 'kick' }); tick(sim, 0.3); expect(item.thrownBy).not.toBe(a.id);
});

it('a shoulder stack cannot lift a player or their items through a sealed room roof', () => {
  const sim = createIslandSim({ puzzles: ['13-playground-kettles'], scatter: false }), rt = sim.puzzles.get('13-playground-kettles')!, L = localFrame(rt.geom.frame);
  const base = sim.addPlayer('base', L.p(-3, 0, -3)); Object.assign(base, L.p(-3, 0, -3), { brace: true });
  const p = sim.addPlayer('rider', L.p(-3.6, 0, -3)); Object.assign(p, L.p(-3.6, 0, -3));
  const tile = sim.spawnItem({ kind: 'tablet', ...L.p(-3.6, 1, -3) }); sim.giveItem(tile.id, p.id);
  sim.act(p.id, { type: 'climb', target: base.id }); tick(sim, 0.1);
  expect(p.ridingOn).toBeNull(); expect(p.y).toBeLessThan(rt.geom.frame.y + 1);
  expect(tile.y).toBeLessThan(rt.geom.frame.y + 3.2);
});
