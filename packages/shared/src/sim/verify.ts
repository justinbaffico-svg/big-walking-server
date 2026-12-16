import { getPuzzle } from '../puzzles/registry';
import { createIslandSim } from './createSim';
import { stepBots, type BotTask } from './bots';
import type { WorldSim } from './WorldSim';

export interface VerifyOptions {
  bots?: number;
  seed?: number;
  maxSeconds?: number;
  dt?: number;
  /** Extra puzzles to load alongside (e.g. the hub). */
  with?: string[];
  /** Hook to seed the world before bots start. */
  prepare?: (sim: WorldSim) => void;
  /** Extra success condition checked after the puzzle is solved. */
  done?: (sim: WorldSim) => boolean;
}

export interface VerifyReport {
  puzzleId: string;
  /** Includes the caller's optional completion condition. solvedAt records the puzzle event itself. */
  solved: boolean;
  solvedAt: number | null;
  rewardCollected: boolean;
  seconds: number;
  bots: number;
  positions: Array<{ id: string; x: number; y: number; z: number; carrying: string | null; ridingOn: string | null }>;
}

/**
 * Headless 4-bot verification: spawns bots at the puzzle's start points, runs its scripted solver
 * through the real simulation (physics, reach checks, stacking, items) and reports whether the puzzle
 * was solved and its reward gourd ended up in a bot's arms.
 */
export function verifyWithBots(puzzleId: string, opts: VerifyOptions = {}): VerifyReport {
  const plugin = getPuzzle(puzzleId);
  const dt = opts.dt ?? 1 / 20;
  const sim = createIslandSim({ puzzles: [puzzleId, ...(opts.with ?? [])], seed: opts.seed ?? 3 });
  const rt = sim.puzzles.get(puzzleId)!;
  const n = opts.bots ?? 4;
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const s = rt.geom.spawns[i % rt.geom.spawns.length];
    const id = `bot${i + 1}`;
    sim.addPlayer(id, { isBot: true, palette: i, x: s.x + (i >= rt.geom.spawns.length ? 0.8 : 0), z: s.z });
    ids.push(id);
  }
  opts.prepare?.(sim);
  const tasks = new Map<string, BotTask>();
  plugin.bots({ sim, bots: ids, puzzle: rt, board: {} }).forEach((t, i) => tasks.set(ids[i], t));

  const max = opts.maxSeconds ?? 240;
  let rewardCollected = false;
  let conditionMet = !opts.done;
  while (sim.time < max) {
    stepBots(sim, tasks, dt);
    sim.tick(dt);
    sim.drainEvents();
    if (rt.solved) {
      const reward = rt.rewardItemId ? sim.items.get(rt.rewardItemId) : undefined;
      rewardCollected = !!reward?.carriedBy || !!plugin.rewardless;
      if (rewardCollected) {
        conditionMet = !opts.done || opts.done(sim);
        if (conditionMet) break;
      }
    }
  }
  return {
    puzzleId,
    solved: rt.solved && conditionMet,
    solvedAt: rt.solvedAt,
    rewardCollected,
    seconds: Math.round(sim.time * 10) / 10,
    bots: n,
    positions: [...sim.players.values()].map((p) => ({ id: p.id, x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2), carrying: p.carrying, ridingOn: p.ridingOn })),
  };
}
