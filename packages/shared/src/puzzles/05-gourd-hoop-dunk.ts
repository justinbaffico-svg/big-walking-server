import { GOURD_COLORS, type ItemState } from '../protocol';
import { definePuzzle, type PuzzleCtx } from '../puzzle-api';
import { collectReward, goTo, pickUp, waitUntil, type Gen } from '../sim/bots';
import { itemCarryPosition } from '../sim/WorldSim';
import { localFrame } from '../sim/frame';
export const HOOP = {
  rimY: 3.8,
  rimZ: 1.25,
  rimR: 0.85,
  rows: 20,
  perScore: 2,
  drainDelay: Infinity,
  drainPerSec: 0,
};
export const BULB_COLORS = [
  '#ff8a2a',
  '#e8452c',
  '#ffb43a',
  '#ff6a3d',
  '#f25c2a',
  '#ffc04d',
];
export interface HoopState {
  meter: number;
  lastScoreAt: number;
  drain: number;
  scores: number;
  required: number;
  scoreboard: boolean[];
  solved: boolean;
  swishAt: number;
}
const ID = '05-gourd-hoop-dunk';
export const gourdHoopDunk = definePuzzle<HoopState>({
  id: ID,
  title: 'The Lantern Basketball Court',
  catalog: 5,
  anchorId: 'Plot_S1_A',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 4,
  build(frame) {
    const L = localFrame(frame);
    return {
      frame,
      interactables: [],
      solids: [
        L.box(0, -0.3, 0.72, 0.58, 0, 4.7),
        L.box(0, 0, 1.6, 1.2, -0.3, 0.22),
        L.box(5, -0.3, 0.72, 0.58, 0, 4.7),
      ],
      spawns: [L.p(-2, 0, 5), L.p(0, 0, 5.5), L.p(2, 0, 5), L.p(3.5, 0, 6.5)],
      dispense: L.p(-1.4, 0.6, 1.5),
      points: {
        stack: L.p(0, 0, 2.3),
        hoop: L.p(0, HOOP.rimY, HOOP.rimZ),
        hoop1: L.p(5, HOOP.rimY, HOOP.rimZ),
        chute: L.p(-1.4, 0.5, 1.3),
        spout: L.p(-2, 0.5, 4),
        shot: L.p(0, 0, 5),
        shot1: L.p(5, 0, 5),
      },
    };
  },
  createState(ctx) {
    const L = localFrame(ctx.geom.frame);
    for (let i = 0; i < 6; i++)
      ctx.spawnItem({
        kind: 'bulb',
        color: BULB_COLORS[i],
        ...L.ground(-3 + i * 1.5, 0.3, 7),
        resting: true,
      });
    return {
      meter: 0,
      lastScoreAt: -100,
      drain: 0,
      scores: 0,
      required: 8,
      scoreboard: Array(8).fill(false),
      solved: false,
      swishAt: -10,
    };
  },
  tick(s, ctx) {
    if (s.solved) return;
    s.required = 8 + Math.max(0, Math.min(4, ctx.activePlayers) - 2) * 4;
    s.scoreboard = Array.from({ length: s.required }, (_, i) => i < s.scores);
    for (const it of ctx.items()) {
      if (
        it.kind !== 'bulb' ||
        it.owner !== ID ||
        it.carriedBy ||
        it.socket ||
        it.resting ||
        !it.thrownBy ||
        it.vy >= 0 ||
        !it.previous
      )
        continue;
      for (const hoop of [ctx.geom.points.hoop, ctx.geom.points.hoop1]) {
        const prev = it.previous;
        if (prev.y <= hoop.y || it.y > hoop.y) continue;
        const t = (prev.y - hoop.y) / (prev.y - it.y),
          x = prev.x + (it.x - prev.x) * t,
          z = prev.z + (it.z - prev.z) * t;
        if (Math.hypot(x - hoop.x, z - hoop.z) < HOOP.rimR - 0.12) {
          score(s, it, ctx);
          break;
        }
      }
    }
  },
  restoreSolved(s) { s.solved = true; },
  isSolved: (s) => s.solved,
  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as HoopState;
    board.claimed = new Set<string>();
    function* shoot(id: string, k: number): Gen {
      if (k > 1) {
        yield* waitUntil(sim, () => s().solved);
        return;
      }
      while (!s().solved) {
        const bulb = [...sim.items.values()].find(
          (it) =>
            it.owner === ID &&
            it.kind === 'bulb' &&
            !it.carriedBy &&
            !board.claimed.has(it.id),
        );
        if (!bulb) {
          yield {};
          continue;
        }
        board.claimed.add(bulb.id);
        if (yield* pickUp(sim, id, bulb.id)) {
          const stand = g.points[k ? 'shot1' : 'shot'];
          yield* goTo(sim, id, stand.x, stand.z, { tol: 0.15 });
          const me = sim.players.get(id)!,
            hoop = g.points[k ? 'hoop1' : 'hoop'];
          yield {
            yaw: Math.atan2(-(hoop.x - me.x), -(hoop.z - me.z)),
            pitch: 0,
          };
          yield {};
          const at = itemCarryPosition(bulb, me),
            t = 1;
          const dir = {
            x: (hoop.x - at.x) / t,
            y: (hoop.y - at.y + 9 * t * t) / t - 2,
            z: (hoop.z - at.z) / t,
          };
          yield {
            actions: [
              { type: 'throw', dir, power: Math.hypot(dir.x, dir.y, dir.z) },
            ],
          };
        }
        board.claimed.delete(bulb.id);
        yield* waitUntil(
          sim,
          () => bulb.resting || !!bulb.carriedBy || s().solved,
          4,
        );
      }
      if (k === 0) yield* collectReward(sim, id, ID);
    }
    return bots.map(shoot);
  },
});
function score(s: HoopState, it: ItemState, ctx: PuzzleCtx) {
  s.scores++;
  s.meter = (HOOP.rows * s.scores) / s.required;
  s.lastScoreAt = s.swishAt = ctx.time;
  s.scoreboard = Array.from({ length: s.required }, (_, i) => i < s.scores);
  ctx.sfx('swish', ctx.geom.points.hoop);
  ctx.launchItem(it.id, ctx.geom.points.spout, { x: 0, y: 1, z: 0 });
  if (s.scores >= s.required) {
    s.solved = true;
    ctx.dispenseReward(ctx.geom.dispense);
  }
}
