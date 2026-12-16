import { GOURD_COLORS, type HubState, type RedTowerState, type WorldSim } from '@bigwalk/shared';

/** Gourds needed in the Red Tower's rooftop pots before it issues the Map Room blank. */
export const RED_TOWER_POTS = 5;

export interface ProgressSummary {
  /** Gourd-paying puzzles solved, and how many exist. */
  solved: number;
  total: number;
  /** Sector 0 green gourds (they open the drawbridge). */
  starterSolved: number;
  starterTotal: number;
  /** Main-island red gourds (the first five collected feed the Red Tower). */
  islandSolved: number;
  islandTotal: number;
  /** A 2–5 word cue for what the crew is working towards right now. */
  milestone: string;
}

/**
 * Splits the island's gourd puzzles into the green starter tier and the red main-island tier, and names the
 * next objective from the live hub and Red Tower state. Pure: reads the sim only.
 */
export function summarizeProgress(sim: Pick<WorldSim, 'puzzles'> & Partial<Pick<WorldSim, 'checkpoint'>>): ProgressSummary {
  let starterSolved = 0, starterTotal = 0, islandSolved = 0, islandTotal = 0;
  for (const rt of sim.puzzles.values()) {
    if (rt.plugin.rewardless) continue;
    if (rt.plugin.rewardColor === GOURD_COLORS.starter) {
      starterTotal++;
      if (rt.solved) starterSolved++;
    } else {
      islandTotal++;
      if (rt.solved) islandSolved++;
    }
  }
  const solved = starterSolved + islandSolved;
  const total = starterTotal + islandTotal;
  const hub = sim.puzzles.get('hub')?.state as HubState | undefined;
  const tower = sim.puzzles.get('red-tower')?.state as RedTowerState | undefined;

  // The exploration checkpoint opens every gate without solving the hub or the tower.
  const open = !!sim.checkpoint?.exploration;
  let milestone: string;
  if (open && solved < total) milestone = `Exploring · ${solved}/${total}`;
  else if (hub && !hub.unlocked && !open) {
    if (starterSolved < starterTotal) milestone = `Bridge · ${starterSolved}/${starterTotal} green`;
    else if (!hub.blankIssued) milestone = 'Place greens at Lighthouse';
    else if (hub.chain.stage < 5) milestone = `Bridge key · ${hub.chain.stage}/5 cuts`;
    else milestone = 'Unlock drawbridge';
  } else if (tower && !tower.mapUnlocked && !open) {
    const towerPots = tower.pots.filter(Boolean).length;
    if (!tower.blankIssued) milestone = `Red Tower · ${towerPots}/${RED_TOWER_POTS} red`;
    else if (tower.chain.stage < 5) milestone = `Map key · ${tower.chain.stage}/5 cuts`;
    else milestone = 'Unlock Map Room';
  } else if (solved < total) milestone = `Map Room open · ${solved}/${total}`;
  else milestone = `Island complete · ${total}/${total}`;

  return { solved, total, starterSolved, starterTotal, islandSolved, islandTotal, milestone };
}
