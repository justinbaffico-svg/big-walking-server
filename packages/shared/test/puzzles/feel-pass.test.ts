import { describe, expect, it } from 'vitest';
import {
  CAVE_POS,
  CAVE_YAW,
  GOURD_COLORS,
  caveFrame,
  OUTCROP,
  PAVILION,
  SWITCH_EVERY,
  createIslandSim,
  findFocus,
  getPad,
  itemCarryPosition,
  lookAt,
  metronomeBeat,
  outcropRamps,
  outcropTops,
  rotateY,
  type CaveState,
  type HubState,
  type RedTowerState,
  type SimEvent,
} from '../../src/index';

/**
 * First-person feel and puzzle-logic fixes from the Big Walk comparison pass
 * (research_notes/Big Walk feel comparison/FINDINGS.md, BW-07 and BW-11 … BW-17).
 */

describe('BW-07 first-person carry framing', () => {
  it('a carried gourd spout stays below the 1.98 m eye at level gaze', () => {
    const sim = createIslandSim({ puzzles: [] });
    const p = sim.addPlayer('me', { x: 0, z: 0 });
    const gourd = sim.spawnItem({ kind: 'gourd', x: p.x, y: p.y + 1, z: p.z });
    sim.giveItem(gourd.id, 'me');
    p.pitch = 0;
    const spoutTip = itemCarryPosition(gourd, p).y - p.y + 0.71;
    expect(spoutTip).toBeLessThan(1.98);
  });
});

describe('BW-11 pose outcrops stand tall but stay climbable', () => {
  it('each rock has a ramp from the ground to its top that a walker can follow', () => {
    const tops = outcropTops();
    const ramps = outcropRamps();
    ramps.forEach((r, k) => {
      const base = getPad(`Plot_S1_E:rock${k}`).y - OUTCROP.sink;
      expect(tops[k].y - base).toBeCloseTo(OUTCROP.h);
      // Climbable: gentle enough for STEP_UP walking, and it meets the dome near the top plateau.
      expect((r.yHigh - r.yLow) / (r.hz * 2)).toBeLessThan(0.75);
      expect(tops[k].y - r.yHigh).toBeLessThan(0.7);
    });
  });
});

describe('BW-12 cave lockboxes', () => {
  function cave() {
    const sim = createIslandSim({ puzzles: ['04-cave-telescope-box'] });
    const rt = sim.puzzles.get('04-cave-telescope-box')!;
    const state = rt.state as CaveState;
    const pedal = rt.geom.points.pedal;
    return { sim, rt, state, pedal };
  }

  it('the symbol holds still while the spotter keeps the line open with the continuous hold button', () => {
    const { sim, state, pedal } = cave();
    sim.addPlayer('spotter', { x: pedal.x, z: pedal.z });
    sim.act('spotter',{type:'interact',target:'p04:hold'});
    const start = state.active;
    for (let t = 0; t < SWITCH_EVERY * 2; t += 0.05) {
      sim.tick(0.05);
      sim.act('spotter',{type:'interact',target:'p04:hold'});
    }
    expect(state.unlocked).toBe(true);
    expect(state.active).toBe(start);
  });

  it('without the spotter on the pedal the symbol still rotates', () => {
    const { sim, state } = cave();
    const start = state.active;
    for (let t = 0; t < SWITCH_EVERY + 1; t += 0.05) sim.tick(0.05);
    expect(state.active).not.toBe(start);
  });

  it('the reward gourd pops out toward an opener whose hands are full', () => {
    const { sim, rt, state, pedal } = cave();
    sim.addPlayer('spotter', { x: pedal.x, z: pedal.z });
    sim.act('spotter',{type:'interact',target:'p04:hold'});
    sim.tick(0.05);
    const box = sim.interactable(`p04:box:${state.active}`)!;
    const toLocal = (x: number, z: number) => rotateY(x - CAVE_POS.x, z - CAVE_POS.z, -CAVE_YAW);
    const stand = rotateY(toLocal(box.x, box.z).x, 1.2, CAVE_YAW);
    const runner = sim.addPlayer('runner', { x: CAVE_POS.x + stand.x, z: CAVE_POS.z + stand.z });
    // On the cave floor, not on its roof.
    runner.y = caveFrame().y;
    const walkie = sim.spawnItem({ kind: 'walkie', x: runner.x, y: runner.y + 1, z: runner.z });
    sim.giveItem(walkie.id, 'runner');
    Object.assign(runner, lookAt(runner, box));
    sim.act('runner', { type: 'interact', target: box.id });
    expect(state.opened).toBe(true);
    const gourd = sim.items.get(rt.rewardItemId!)!;
    expect(gourd.carriedBy).toBeFalsy();
    for (let t = 0; t < 2; t += 0.05) sim.tick(0.05);
    // Landed in front of the box (cave-local -Z is the mouth), not on or inside it.
    expect(toLocal(gourd.x, gourd.z).z).toBeLessThan(toLocal(box.x, box.z).z - 0.6);
    expect(runner.carrying).toBe(walkie.id);
  });
});

describe('BW-15 the pavilion bell keeps the beat audibly', () => {
  const beats = (events: SimEvent[]) =>
    events.flatMap((e) => (e.type === 'sfx' && (e.name === 'tick' || e.name === 'chime') ? [e.name] : []));

  it('three ticks then a chime on beat four, for a player on the deck', () => {
    const sim = createIslandSim({ puzzles: ['02-green-stilted-switches'] });
    const rt = sim.puzzles.get('02-green-stilted-switches')!;
    const f = rt.geom.frame;
    sim.addPlayer('me', { x: f.x + 3, z: f.z });
    // Start just after a chime so the next four beats are tick, tick, tick, chime.
    while (!(metronomeBeat(sim.time).beat === 3 && metronomeBeat(sim.time).phase > 0.5)) sim.tick(0.05);
    sim.drainEvents();
    for (let t = 0; t < 4 * PAVILION.beat; t += 0.05) sim.tick(0.05);
    expect(beats(sim.drainEvents())).toEqual(['tick', 'tick', 'tick', 'chime']);
  });

  it('is silent when nobody is near the pavilion', () => {
    const sim = createIslandSim({ puzzles: ['02-green-stilted-switches'] });
    const f = sim.puzzles.get('02-green-stilted-switches')!.geom.frame;
    sim.addPlayer('me', { x: f.x + 60, z: f.z + 60 });
    sim.drainEvents();
    for (let t = 0; t < 8; t += 0.05) sim.tick(0.05);
    expect(beats(sim.drainEvents())).toEqual([]);
  });
});

describe('BW-17 filled receiver pots lock their gourd in', () => {
  function fill(puzzle: 'hub' | 'red-tower', potId: string, color?: string) {
    const sim = createIslandSim({ puzzles: [puzzle] });
    const pot = sim.interactable(potId)!;
    const me = sim.addPlayer('me', { x: pot.x + 1.1, z: pot.z });
    me.y=pot.y-1.15;
    const button=sim.interactable(puzzle==='hub'?'hub:btn:0':'tower:btn:0')!;
    const helper=sim.addPlayer('helper',{x:button.x,z:button.z});helper.y=button.y-1.1;
    const gourd = sim.spawnItem({ kind: 'gourd', x: me.x, y: me.y + 1, z: me.z, color:color??GOURD_COLORS.starter });
    sim.giveItem(gourd.id, 'me');
    Object.assign(me, lookAt(me, pot));
    const blocked = () => expect(findFocus(sim, 'me')).toMatchObject({ id: potId, hint: 'A teammate must hold the button' });
    blocked();
    const right = gourd.color;
    gourd.color = right === GOURD_COLORS.starter ? GOURD_COLORS.red : GOURD_COLORS.starter;
    expect(findFocus(sim, 'me')?.hint).toBe(puzzle === 'hub' ? 'Bring a green gourd' : 'Bring a red gourd');
    gourd.color = right;
    sim.act('helper', { type: 'interact', target: button.id });
    expect(findFocus(sim, 'me')?.hint).toBeUndefined();
    sim.act('helper', { type: 'holdEnd' });
    blocked();
    sim.act('me', { type: 'interact', target: potId });
    expect(sim.items.get(gourd.id)!.socket).toBeNull();
    sim.act('helper', { type: 'interact', target: button.id });
    expect(findFocus(sim, 'me')?.id).toBe(potId);
    sim.act('me', { type: 'interact', target: potId });
    sim.tick(0.05);
    expect(me.carrying).toBeNull();
    expect(sim.items.get(gourd.id)!.socket).toBe(potId);
    expect(button.enabled).toBe(false);
    expect(helper.holding).toBeNull();
    sim.act('helper', { type: 'interact', target: button.id });
    expect(helper.holding).toBeNull();
    expect(sim.interactable(button.id.replace(':0', ':1'))!.enabled).not.toBe(false);
    Object.assign(me, lookAt(me, pot));
    return { sim, me };
  }

  it('hub pot: no "Take" prompt once a gourd is in', () => {
    const { sim } = fill('hub', 'hub:pot:0');
    expect(findFocus(sim, 'me')?.id).not.toBe('hub:pot:0');
    expect((sim.puzzles.get('hub')!.state as HubState).pots[0]).toBeTruthy();
  });

  it('Red Tower pot: no "Take" prompt once a red gourd is in', () => {
    const { sim } = fill('red-tower', 'tower:pot:0', GOURD_COLORS.red);
    expect(findFocus(sim, 'me')?.id).not.toBe('tower:pot:0');
    expect((sim.puzzles.get('red-tower')!.state as RedTowerState).pots[0]).toBeTruthy();
  });
});
