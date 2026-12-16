import { describe, expect, it } from 'vitest';
import { definePuzzle } from '../src/puzzle-api';
import { ITEM_RADIUS, WorldSim } from '../src/sim/WorldSim';
import { findFocus } from '../src/sim/interaction';

// A minimal plugin: one crank and one button that hands its reward straight to the presser.
const fixture = definePuzzle<{ presses: number }>({
  id: 'one-object-fixture',
  title: 'Fixture',
  catalog: 0,
  anchorId: 'Plot_S0_A',
  rewardColor: '#fff',
  minPlayers: 1,
  idealPlayers: 1,
  build: (frame) => ({
    frame,
    interactables: [
      { id: 'fx:crank', kind: 'crank', x: frame.x + 0.9, y: frame.y + 1.2, z: frame.z },
      { id: 'fx:button', kind: 'button', x: frame.x - 0.9, y: frame.y + 1.2, z: frame.z },
    ],
    solids: [],
    spawns: [{ x: frame.x, y: frame.y, z: frame.z + 0.6 }],
    dispense: { x: frame.x, y: frame.y + 1, z: frame.z },
    points: {},
  }),
  createState: () => ({ presses: 0 }),
  interact(state, ev, ctx) {
    if (ev.target.id !== 'fx:button') return false;
    state.presses++;
    ctx.dispenseReward(ev.target, { toPlayer: ev.player.id });
    return true;
  },
  isSolved: () => false,
  bots: () => [],
});

function scene() {
  const sim = new WorldSim({ plugins: [fixture], scatter: false });
  const geom = sim.puzzles.get(fixture.id)!.geom;
  const f = geom.frame;
  sim.physics.add({ kind: 'box', x: f.x, z: f.z, hx: 40, hz: 40, yaw: 0, y0: f.y - 1, y1: f.y });
  const p = sim.addPlayer('walker', { x: f.x, z: f.z + 0.6, yaw: 0 });
  p.y = f.y;
  const held = sim.spawnItem({ kind: 'bulb', x: p.x, y: p.y + 1, z: p.z });
  const loose = sim.spawnItem({ kind: 'key', x: p.x, y: f.y + ITEM_RADIUS.key, z: p.z - 0.8, resting: true });
  return { sim, p, held, loose, f };
}

describe('a player holds one object at a time', () => {
  it('interacting with a second loose item while carrying does not pick it up or swap', () => {
    const { sim, p, held, loose } = scene();
    sim.giveItem(held.id, p.id);
    p.pitch = -0.6;
    expect(findFocus(sim, p.id)?.id).not.toBe(`item:${loose.id}`);
    sim.act(p.id, { type: 'interact', target: `item:${loose.id}` });
    expect(p.carrying).toBe(held.id);
    expect(loose.carriedBy).toBeNull();
    expect(held.carriedBy).toBe(p.id);
  });

  it('giveItem refuses full hands and leaves both items where they were', () => {
    const { sim, p, held, loose } = scene();
    sim.giveItem(held.id, p.id);
    const before = { x: loose.x, y: loose.y, z: loose.z };
    expect(sim.giveItem(loose.id, p.id)).toBe(false);
    expect(p.carrying).toBe(held.id);
    expect(loose).toMatchObject({ ...before, carriedBy: null });
    expect(sim.giveItem(held.id, p.id)).toBe(true);
  });

  it('a thrown item flies past a carrying player instead of being caught into a second hand', () => {
    const { sim, p, held, loose } = scene();
    sim.giveItem(held.id, p.id);
    const thrower = sim.addPlayer('thrower', { x: p.x, z: p.z - 4 });
    sim.launchItem(loose.id, { x: p.x, y: p.y + 1.3, z: p.z - 1.2 }, { x: 0, y: 0, z: 6 });
    loose.thrownBy = thrower.id;
    for (let i = 0; i < 20; i++) sim.tick(0.02);
    expect(p.carrying).toBe(held.id);
    expect(loose.carriedBy).not.toBe(p.id);
  });

  it('a crank needs both hands: not offered and not grabbed while carrying', () => {
    const { sim, p, held } = scene();
    sim.giveItem(held.id, p.id);
    p.yaw = -Math.PI / 2; // face the crank at +X
    expect(findFocus(sim, p.id)?.id).not.toBe('fx:crank');
    sim.act(p.id, { type: 'interact', target: 'fx:crank' });
    expect(p.holding).toBeNull();
    sim.act(p.id, { type: 'drop' });
    sim.act(p.id, { type: 'interact', target: 'fx:crank' });
    expect(p.holding).toBe('fx:crank');
  });

  it('a reward handed to full hands stays at the dispenser', () => {
    const { sim, p, held } = scene();
    sim.giveItem(held.id, p.id);
    p.yaw = Math.PI / 2; // face the button at -X
    sim.act(p.id, { type: 'interact', target: 'fx:button' });
    const gourd = [...sim.items.values()].find((i) => i.kind === 'gourd');
    expect(gourd).toBeDefined();
    expect(gourd!.carriedBy).toBeNull();
    expect(p.carrying).toBe(held.id);
    sim.act(p.id, { type: 'drop' });
    sim.act(p.id, { type: 'interact', target: 'fx:button' });
    const gourds = [...sim.items.values()].filter((i) => i.kind === 'gourd');
    expect(gourds.some((g) => g.carriedBy === p.id)).toBe(true);
  });
});
