import { describe, expect, it } from 'vitest';
import { HUB_ANCHOR, KIOSK_RESULTS, NPCS, SPAWN, TRAILS, createIslandSim, type GleanHqState } from '../src/index';

/** The Indian-archipelago scenery and Glean HQ: collisions don't block routes, and the NPCs talk. */

describe('landmarks', () => {
  it('the starter trail still walks from the spawn beach through the India Gate to the lighthouse', () => {
    const sim = createIslandSim({ puzzles: ['hub'] });
    const p = sim.addPlayer('walker', { x: SPAWN.x, z: SPAWN.z });
    for (const [x, z] of TRAILS[0]) {
      for (let i = 0; i < 400; i++) {
        const dx = x - p.x;
        const dz = z - p.z;
        const d = Math.hypot(dx, dz);
        if (d < 1.5) break;
        sim.movePlayer('walker', { moveX: dx / d, moveZ: dz / d }, 0.05);
      }
    }
    expect(Math.hypot(p.x - HUB_ANCHOR.x, p.z - HUB_ANCHOR.z)).toBeLessThan(6);
  });
});

describe('Glean HQ', () => {
  it('NPCs wander, stop to talk, and cycle through their lines', () => {
    const sim = createIslandSim({ puzzles: ['glean-hq'] });
    const rt = sim.puzzles.get('glean-hq')!;
    const s = rt.state as GleanHqState;
    const walker = NPCS.findIndex((n) => n.speed > 0.5);
    const before = { ...sim.interactable(`hq:npc:${walker}`)! };
    for (let i = 0; i < 40; i++) sim.tick(0.05);
    const after = sim.interactable(`hq:npc:${walker}`)!;
    expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(0.5);

    sim.addPlayer('p', { x: after.x + 1, z: after.z });
    sim.players.get('p')!.y = after.y - 1.7;
    sim.act('p', { type: 'interact', target: `hq:npc:${walker}` });
    expect(s.talk?.npc).toBe(walker);
    expect(s.talk?.text).toBe(NPCS[walker].lines[0]);
    const paused = { x: after.x, z: after.z };
    for (let i = 0; i < 40; i++) sim.tick(0.05);
    expect(Math.hypot(sim.interactable(`hq:npc:${walker}`)!.x - paused.x, sim.interactable(`hq:npc:${walker}`)!.z - paused.z)).toBeLessThan(0.01);
    sim.act('p', { type: 'interact', target: `hq:npc:${walker}` });
    expect(s.talk?.text).toBe(NPCS[walker].lines[1]);
  });

  it('the kiosk answers', () => {
    const sim = createIslandSim({ puzzles: ['glean-hq'] });
    const k = sim.interactable('hq:kiosk')!;
    sim.addPlayer('p', { x: k.x + 0.9, z: k.z });
    sim.act('p', { type: 'interact', target: 'hq:kiosk' });
    const state = sim.puzzles.get('glean-hq')!.state as GleanHqState;
    expect(state.talk?.text).toBe(KIOSK_RESULTS[0]);
    expect(state.talk?.text).toMatch(/Any 5 red gourds.*5 cutters.*Map Room/);
    sim.act('p', { type: 'interact', target: 'hq:kiosk' });
    expect(state.talk?.text).toMatch(/4 green gourds.*teammate.*5 cutters.*drawbridge/);
  });

  it('keeps four simultaneous NPC and kiosk lines separate without changing shared NPC animation', () => {
    const sim = createIslandSim({ puzzles: ['glean-hq'] });
    const state = sim.puzzles.get('glean-hq')!.state as GleanHqState;
    const npc = sim.interactable('hq:npc:0')!;
    const kiosk = sim.interactable('hq:kiosk')!;
    expect(kiosk.verb).toBe('Browse island tips');
    for (const [id, target] of [['alice', npc], ['bob', npc], ['cara', kiosk], ['dev', kiosk]] as const) {
      const p = sim.addPlayer(id, { x: target.x + 0.8, z: target.z });
      p.y = target.y - (target.id === 'hq:kiosk' ? 1.3 : 1.7);
      sim.act(id, { type: 'interact', target: target.id });
    }
    expect(state.talks?.alice).toMatchObject({ by: 'alice', npc: 0, text: NPCS[0].lines[0] });
    expect(state.talks?.bob).toMatchObject({ by: 'bob', npc: 0, text: NPCS[0].lines[1] });
    expect(state.talks?.cara).toMatchObject({ by: 'cara', npc: -1, text: KIOSK_RESULTS[0] });
    expect(state.talks?.dev).toMatchObject({ by: 'dev', npc: -1, text: KIOSK_RESULTS[1] });
    expect(Object.keys(state.talks ?? {})).toHaveLength(4);
    expect(state.talk).toEqual(state.talks?.dev); // legacy last-line contract
    expect(state.lineIdx[0]).toBe(2);
    expect(state.kioskIdx).toBe(2);
    expect(state.pausedUntil[0]).toBe(7);
    expect(Number.isFinite(state.faceYaw[0])).toBe(true);
    const stopped = { x: npc.x, z: npc.z };
    for (let i = 0; i < 20; i++) sim.tick(0.05);
    expect(Math.hypot(npc.x - stopped.x, npc.z - stopped.z)).toBeLessThan(0.01);
    expect(Object.keys(state.talks ?? {})).toHaveLength(4);
  });

  it('prunes departed and expired player lines while keeping current lines', () => {
    const sim = createIslandSim({ puzzles: ['glean-hq'] });
    const state = sim.puzzles.get('glean-hq')!.state as GleanHqState;
    const k = sim.interactable('hq:kiosk')!;
    for (const id of ['alice', 'bob', 'cara', 'dev']) {
      sim.addPlayer(id, { x: k.x + 0.8, z: k.z });
      sim.act(id, { type: 'interact', target: k.id });
    }
    expect(Object.keys(state.talks ?? {})).toHaveLength(4);
    sim.removePlayer('bob');
    sim.tick(0.05);
    expect(state.talks?.bob).toBeUndefined();
    expect(Object.keys(state.talks ?? {})).toHaveLength(3);
    for (let i = 0; i < 160; i++) sim.tick(0.05); // 8.05 s since the first lines
    sim.act('alice', { type: 'interact', target: k.id });
    for (let i = 0; i < 21; i++) sim.tick(0.05); // older lines have now exceeded 9 s
    expect(Object.keys(state.talks ?? {})).toEqual(['alice']);
    expect(state.talks?.alice?.text).toBe(KIOSK_RESULTS[4]);
    expect(state.talk?.by).toBe('alice');
    for (let i = 0; i < 181; i++) sim.tick(0.05);
    expect(state.talks).toEqual({});
    expect(state.talk).toBeNull();
  });
});
