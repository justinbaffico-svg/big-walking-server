import { describe, expect, it } from 'vitest';
import { CRANE, contextOrder, createIslandSim, findFocus, lookAt, type CraneState, type WorldSim } from '../src/index';

/**
 * Solo play: one human + Companion Bots following contextual orders (AGENTS.md rule 5).
 * The human only aims and issues orders; bots do the rest through the real simulation.
 */
describe('companion bots follow contextual orders', () => {
  it('a solo player + 2 bots solve the crane: "hold that winch", brace, "climb up", "pull that lever"', () => {
    const sim = createIslandSim({ puzzles: ['03-yellow-crane-stack'] });
    const rt = sim.puzzles.get('03-yellow-crane-stack')!;
    const g = rt.geom;
    const me = sim.addPlayer('me', { x: g.points.under.x, z: g.points.under.z + 3 });
    for (const [i, s] of [g.spawns[0], g.spawns[1]].entries()) {
      sim.addPlayer(`bot${i}`, { isBot: true, x: s.x, z: s.z });
      sim.companions.enroll(`bot${i}`, 'me');
    }
    const run = (seconds: number, until?: () => boolean) => {
      for (let t = 0; t < seconds; t += 0.05) {
        sim.tick(0.05);
        if (until?.()) return true;
      }
      return false;
    };
    const aimAt = (p: { x: number; y: number; z: number }) => Object.assign(me, lookAt(me, p));

    // 1. Look at the winch and ask for help.
    aimAt(sim.interactable('p03:winch')!);
    const hold = contextOrder(sim, 'me')!;
    expect(hold.kind).toBe('hold');
    sim.act('me', { type: 'order', order: hold });
    expect(run(30, () => (rt.state as CraneState).viseY <= CRANE.viseLow + 0.01)).toBe(true);

    // 2. Walk under the vise and brace, then ask a bot to climb up.
    for (let i = 0; i < 80; i++) sim.movePlayer('me', { moveX: 0, moveZ: -1 }, 0.05);
    Object.assign(me, { x: g.points.under.x, z: g.points.under.z, y: sim.physics.groundAt(g.points.under.x, g.points.under.z, 99) });
    sim.act('me', { type: 'brace', on: true });
    const climb = contextOrder(sim, 'me')!;
    expect(climb.kind).toBe('climb');
    sim.act('me', { type: 'order', order: climb });
    expect(run(30, () => !!sim.riderOf('me'))).toBe(true);

    // 3. Point at the release lever overhead: the rider pulls it without hopping off.
    aimAt(sim.interactable('p03:lever')!);
    const use = contextOrder(sim, 'me')!;
    expect(use).toMatchObject({ kind: 'use', target: 'p03:lever' });
    sim.act('me', { type: 'order', order: use });
    expect(run(20, () => rt.solved)).toBe(true);
    expect(rt.rewardItemId).toBeTruthy();
  });
});

/** `?bots=N` test-harness fixes (FINDINGS BW-18). */
describe('test bots: orders while holding things, bracing and shoulder riders', () => {
  function crane() {
    const sim = createIslandSim({ puzzles: ['03-yellow-crane-stack'] });
    const rt = sim.puzzles.get('03-yellow-crane-stack')!;
    const g = rt.geom;
    const me = sim.addPlayer('me', { x: g.points.under.x, z: g.points.under.z + 3 });
    sim.addPlayer('bot0', { isBot: true, x: g.spawns[0].x, z: g.spawns[0].z });
    sim.companions.enroll('bot0', 'me');
    const run = (seconds: number, until?: () => boolean) => {
      for (let t = 0; t < seconds; t += 0.05) {
        sim.tick(0.05);
        if (until?.()) return true;
      }
      return false;
    };
    const aimAt = (p: { x: number; y: number; z: number }) => Object.assign(me, lookAt(me, p));
    const give = (s: WorldSim, playerId: string, kind: 'walkie' | 'tablet') => {
      const p = s.players.get(playerId)!;
      const it = s.spawnItem({ kind, x: p.x, y: p.y + 1, z: p.z });
      s.giveItem(it.id, playerId);
      return it;
    };
    return { sim, rt, g, me, run, aimAt, give };
  }

  it('holding a walkie, you can still ask a bot to hold the winch you are looking at', () => {
    const { sim, rt, me, run, aimAt, give } = crane();
    give(sim, 'me', 'walkie');
    aimAt(sim.interactable('p03:winch')!);
    // Your own prompt correctly hides the crank (your hands are full) ...
    expect(findFocus(sim, 'me')?.id).not.toBe('p03:winch');
    // ... but the order is about what the bot can do.
    const order = contextOrder(sim, 'me')!;
    expect(order).toMatchObject({ kind: 'hold', target: 'p03:winch' });
    sim.act('me', { type: 'order', order });
    expect(run(30, () => (rt.state as CraneState).viseY <= CRANE.viseLow + 0.01)).toBe(true);
    expect(sim.hasWalkie(me)).toBe(true);
  });

  it('a bot carrying something puts it down before holding a crank', () => {
    const { sim, rt, run, aimAt, give } = crane();
    const tablet = give(sim, 'bot0', 'tablet');
    aimAt(sim.interactable('p03:winch')!);
    sim.act('me', { type: 'order', order: contextOrder(sim, 'me')! });
    expect(run(30, () => (rt.state as CraneState).viseY <= CRANE.viseLow + 0.01)).toBe(true);
    expect(sim.players.get('bot0')!.holding).toBe('p03:winch');
    expect(sim.items.get(tablet.id)!.carriedBy).toBeFalsy();
  });

  it('bracing with nobody on top asks for a climber even while looking straight at a lever', () => {
    const { sim, me, aimAt } = crane();
    sim.act('me', { type: 'brace', on: true });
    aimAt(sim.interactable('p03:lever')!);
    expect(contextOrder(sim, 'me')).toMatchObject({ kind: 'climb', target: 'me' });
    expect(me.brace).toBe(true);
  });

  it('a shoulder rider pulls the release lever by itself when the vise lowers into reach', () => {
    const { sim, rt, g, me, run, aimAt } = crane();
    sim.addPlayer('bot1', { isBot: true, x: g.spawns[1].x, z: g.spawns[1].z });
    sim.companions.enroll('bot1', 'me');
    Object.assign(me, { x: g.points.under.x, z: g.points.under.z, y: sim.physics.groundAt(g.points.under.x, g.points.under.z, 99) });
    sim.act('me', { type: 'brace', on: true });
    sim.act('me', { type: 'order', order: contextOrder(sim, 'me')! });
    expect(run(30, () => !!sim.riderOf('me'))).toBe(true);
    const rider = sim.riderOf('me')!.id;
    // Then ask the other bot to crank the vise down. Nobody orders the rider to use the lever.
    aimAt(sim.interactable('p03:winch')!);
    const hold = contextOrder(sim, 'me')!;
    expect(hold).toMatchObject({ kind: 'hold', target: 'p03:winch' });
    sim.companions.order(me, hold, rider === 'bot0' ? 'bot1' : 'bot0');
    expect(run(40, () => rt.solved)).toBe(true);
    expect(sim.players.get(rider)!.ridingOn).toBe('me');
  });
});
