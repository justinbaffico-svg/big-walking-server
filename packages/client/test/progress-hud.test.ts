import { describe, expect, it } from 'vitest';
import { createIslandSim, GOURD_COLORS, PUZZLES, type HubState, type RedTowerState } from '@bigwalk/shared';
import { RED_TOWER_POTS, summarizeProgress } from '../src/game/progressSummary';

const paying = PUZZLES.filter((p) => !p.rewardless);
const greens = paying.filter((p) => p.rewardColor === GOURD_COLORS.starter).map((p) => p.id);
const reds = paying.filter((p) => p.rewardColor !== GOURD_COLORS.starter).map((p) => p.id);

describe('tiered gourd HUD summary', () => {
  it('splits the island into 4 green starter gourds and 17 red island gourds', () => {
    expect(greens).toEqual(['01-blue-pegboard', '02-green-stilted-switches', '03-yellow-crane-stack', '04-cave-telescope-box']);
    expect(reds).toHaveLength(17);
    expect(reds.every((id) => PUZZLES.find((p) => p.id === id)!.rewardColor === GOURD_COLORS.red)).toBe(true);
    // The hub, Red Tower and Glean HQ pay no gourd and stay off the tracker.
    for (const id of ['hub', 'red-tower', 'glean-hq']) expect(paying.some((p) => p.id === id)).toBe(false);
  });

  it('follows the objective from a fresh island to 21/21', () => {
    const sim = createIslandSim({ scatter: false });
    const hub = sim.puzzles.get('hub')!.state as HubState;
    const tower = sim.puzzles.get('red-tower')!.state as RedTowerState;
    const solve = (id: string) => void (sim.puzzles.get(id)!.solved = true);
    const at = () => summarizeProgress(sim);

    // Fresh island.
    expect(at()).toEqual({ solved: 0, total: 21, starterSolved: 0, starterTotal: 4, islandSolved: 0, islandTotal: 17,
      milestone: 'Bridge · 0/4 green' });
    solve(greens[0]);
    solve(greens[1]);
    expect(at().milestone).toBe('Bridge · 2/4 green');
    greens.slice(2).forEach(solve);
    // 4/4 green: carry them to the lighthouse pots.
    expect(at()).toMatchObject({ solved: 4, starterSolved: 4, islandSolved: 0, milestone: 'Place greens at Lighthouse' });
    hub.pots = ['a', 'b', 'c', null];
    expect(at().milestone).toBe('Place greens at Lighthouse');
    // Cutting the bridge key.
    hub.pots = ['a', 'b', 'c', 'd'];
    hub.blankIssued = true;
    expect(at().milestone).toBe('Bridge key · 0/5 cuts');
    hub.chain.stage = 3;
    expect(at().milestone).toBe('Bridge key · 3/5 cuts');
    hub.chain.stage = 5;
    expect(at().milestone).toBe('Unlock drawbridge');
    // Bridge down: the Red Tower wants five red gourds.
    hub.unlocked = true;
    expect(at().milestone).toBe('Red Tower · 0/5 red');
    reds.slice(0, 3).forEach(solve);
    tower.pots = ['r1', 'r2', 'r3', null, null];
    expect(at()).toMatchObject({ solved: 7, islandSolved: 3, milestone: `Red Tower · 3/${RED_TOWER_POTS} red` });
    // Cutting the map key.
    reds.slice(3, 5).forEach(solve);
    tower.pots = ['r1', 'r2', 'r3', 'r4', 'r5'];
    tower.blankIssued = true;
    expect(at().milestone).toBe('Map key · 0/5 cuts');
    tower.chain.stage = 4;
    expect(at().milestone).toBe('Map key · 4/5 cuts');
    tower.chain.stage = 5;
    expect(at().milestone).toBe('Unlock Map Room');
    // Map Room unlocked.
    tower.mapUnlocked = true;
    expect(at()).toMatchObject({ solved: 9, islandSolved: 5, milestone: 'Map Room open · 9/21' });
    // Complete.
    reds.forEach(solve);
    expect(at()).toEqual({ solved: 21, total: 21, starterSolved: 4, starterTotal: 4, islandSolved: 17, islandTotal: 17,
      milestone: 'Island complete · 21/21' });
  });

  it('a save that opens with the bridge already down skips straight to the tower', () => {
    const sim = createIslandSim({ scatter: false, unlockBridge: true });
    greens.forEach((id) => void (sim.puzzles.get(id)!.solved = true));
    expect(summarizeProgress(sim).milestone).toBe('Red Tower · 0/5 red');
  });

  it('the exploration checkpoint counts gourds without naming a locked gate', () => {
    const sim = createIslandSim({ scatter: false });
    sim.checkpoint = { exploration: true } as NonNullable<typeof sim.checkpoint>;
    expect(summarizeProgress(sim).milestone).toBe('Exploring · 0/21');
  });

  it('island subsets without the hub or tower still summarize', () => {
    const sim = createIslandSim({ puzzles: ['01-blue-pegboard', '05-gourd-hoop-dunk'], scatter: false });
    expect(summarizeProgress(sim)).toMatchObject({ total: 2, starterTotal: 1, islandTotal: 1, milestone: 'Map Room open · 0/2' });
  });
});
