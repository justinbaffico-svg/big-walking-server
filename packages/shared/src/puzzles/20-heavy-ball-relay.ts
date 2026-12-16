import { GOURD_COLORS, type ItemState, type PlayerState } from '../protocol';
import { definePuzzle, type Interactable, type PuzzleCtx } from '../puzzle-api';
import { collectReward, interactWith, lookAt, pickUp, type BotIntent, type Gen } from '../sim/bots';
import { localFrame } from '../sim/frame';
import { canTransferTo, handsPos } from '../sim/interaction';
import { ITEM_RADIUS } from '../sim/WorldSim';
import { unrotateY, type Vec3 } from '../math/vec';
import { tagged } from './architecture';

/**
 * Heavy red ball uphill relay (research S1-6, evidence 36). A big red-and-white ball waits on the tee at
 * the foot of the Red Tower hill's east flank; the cup is on a green 36 m up the slope. Whoever holds
 * the ball cannot take a step. The crew passes it hand to hand, with each former carrier running
 * ahead to rejoin the front of the line. A ball dropped on the slope rolls back down. The player
 * at the flag places it in the cup. Balls that leave the fairway or stall return to the tee.
 */
const ID = '20-heavy-ball-relay';
export const FAIRWAY = { halfWidth: 4.2, length: 36 };
export const CUP_Z = -36;
/** Height of the seated ball's centre above the level green. */
const CUP_HEIGHT = 0.32;
export const GREEN_Z = -32.5;
export const STUCK_SECONDS = 3;
const STATION_COUNT = 18;
const RELAY_REACH = 2.2;

export interface HeavyBallState {
  ballId: string;
  stuckSince: number | null;
  returns: number;
  sunk: boolean;
  solved: boolean;
}

/** Ball position in the course's frame: x across the fairway, z down it (0 at the tee, -36 at the cup). */
function local(ctx: { geom: { frame: { x: number; z: number; yaw: number } } }, p: Pick<Vec3, 'x' | 'z'>) {
  const f = ctx.geom.frame;
  return unrotateY(p.x - f.x, p.z - f.z, f.yaw);
}

function toTee(s: HeavyBallState, ctx: PuzzleCtx, ball: ItemState) {
  ctx.launchItem(ball.id, ctx.geom.points.tee, { x: 0, y: 0, z: 0 });
  s.stuckSince = null;
  s.returns++;
  ctx.sfx('whoosh', ctx.geom.points.tee);
}

function seatBall(s: HeavyBallState, ctx: PuzzleCtx) {
  ctx.socketItem(s.ballId, 'p20:cup', ctx.geom.points.cup);
  s.stuckSince = null;
  s.sunk = s.solved = true;
}

function score(s: HeavyBallState, ctx: PuzzleCtx) {
  seatBall(s, ctx);
  ctx.sfx('clunk', ctx.geom.points.cup);
  ctx.dispenseReward(ctx.geom.dispense);
}

export const heavyBallRelay = definePuzzle<HeavyBallState>({
  id: ID,
  title: 'The Heavy Ball Uphill Relay',
  catalog: 20,
  anchorId: 'Plot_S1_F',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 3,
  build(frame) {
    const L = localFrame(frame);
    const cup = L.ground(0, CUP_HEIGHT, CUP_Z);
    const interactables: Interactable[] = [{ id: 'p20:cup', kind: 'socket', accepts: ['heavyBall'], verb: 'Drop the ball in the cup', reach: 0.4, ...cup }];
    const stations: Record<string, Vec3> = {};
    for (let i = 0; i < STATION_COUNT; i++) stations[`station${i}`] = L.ground(0, 0, -0.8 - 2 * i);
    const flag = L.ground(0.35, 0, CUP_Z);
    return {
      frame,
      interactables,
      solids: [{ ...L.cyl(0.9, CUP_Z + 0.9, 0.05, flag.y - frame.y, flag.y - frame.y + 3.2), id: 'p20:flagpole' }, tagged(L.box(0, 2.6, 1.6, 0.25, 0, 0.35), 'p20:tee-box')],
      spawns: [L.p(-1.5, 0, 3), L.p(1.5, 0, 3.4), L.p(0, 0, 4.2), L.p(-2.5, 0, 4)],
      dispense: L.ground(2.2, 1.0, CUP_Z + 0.5),
      points: {
        ...stations,
        tee: L.p(0, ITEM_RADIUS.heavyBall + 0.02, -0.8),
        // A lost relay ball comes back to the tee, not up on the green beside the cup.
        home: L.p(0, ITEM_RADIUS.heavyBall + 0.02, -0.8),
        cup,
        green: L.ground(0, 0, GREEN_Z - 1.8),
        light: L.ground(0.9, 3.4, CUP_Z + 0.9),
      },
    };
  },
  createState(ctx) {
    const ball = ctx.spawnItem({ kind: 'heavyBall', color: '#d92b2b', ...ctx.geom.points.tee, resting: true });
    return { ballId: ball.id, stuckSince: null, returns: 0, sunk: false, solved: false };
  },
  interact(s, ev, ctx) {
    if (ev.target.id !== 'p20:cup') return false;
    if (!s.solved && ev.carried?.kind === 'heavyBall' && ev.carried.id === s.ballId) {
      score(s, ctx);
    }
    return true;
  },
  tick(s, ctx) {
    if (s.solved) return;
    const ball = ctx.getItem(s.ballId);
    if (!ball || ball.carriedBy || ball.socket) {
      s.stuckSince = null;
      return;
    }
    const l = local(ctx, ball);
    // Physics seats a rolling ball on the green before the puzzle ticks.
    const greenY = ctx.geom.points.cup.y - CUP_HEIGHT;
    const touching = Math.abs(ball.y - ITEM_RADIUS.heavyBall - greenY) < 0.001;
    if (touching && Math.hypot(l.x, l.z - CUP_Z) < 0.55 && Math.hypot(ball.vx, ball.vy, ball.vz) < 2.5) {
      score(s, ctx);
      return;
    }
    if (Math.abs(l.x) > FAIRWAY.halfWidth + 1.5 || l.z > 5 || l.z < CUP_Z - 4) return toTee(s, ctx, ball);
    // Come to rest part-way up the slope (off the tee and the green): it rolls home before anyone can
    // grab it. A ball that merely dawdles is sent home after a few seconds.
    const still = Math.hypot(ball.vx, ball.vy, ball.vz) < 0.5;
    const onSlope = l.z < -3 && l.z > GREEN_Z;
    if (onSlope && ball.resting) return toTee(s, ctx, ball);
    if (still && onSlope) {
      s.stuckSince ??= ctx.time;
      if (ctx.time - s.stuckSince > STUCK_SECONDS) toTee(s, ctx, ball);
    } else s.stuckSince = null;
  },
  syncGeometry(s, g) {
    for (const it of g.interactables) it.enabled = !s.solved;
  },
  restoreSolved(s, ctx) { seatBall(s, ctx); },
  isSolved: (s) => s.solved,
  bots({ sim, bots, puzzle }) {
    const g = puzzle.geom;
    const L = localFrame(g.frame);
    const state = () => puzzle.state as HeavyBallState;
    const stations = Array.from({ length: STATION_COUNT }, (_, i) => g.points[`station${i}`]);
    const last = stations.length - 1;
    let previousHolder: string | null = null;
    let station = 0;

    function* relay(id: string): Gen {
      const me = sim.players.get(id)!;
      while (!state().solved) {
        const ball = sim.items.get(state().ballId)!;
        const holder = ball.carriedBy ? sim.players.get(ball.carriedBy) : undefined;
        if (!holder) {
          previousHolder = null;
          const fetcher = [...bots].sort((a, b) => dist(sim.players.get(a)!, ball) - dist(sim.players.get(b)!, ball))[0];
          if (fetcher === id && Math.hypot(ball.vx, ball.vy, ball.vz) <= 0.3) yield* pickUp(sim, id, ball.id);
          else yield {};
          continue;
        }
        if (previousHolder !== holder.id) {
          station = previousHolder === null
            ? stations.reduce((closest, point, i) => dist(point, holder) < dist(stations[closest], holder) ? i : closest, 0)
            : Math.min(last, station + 1);
          previousHolder = holder.id;
        }
        if (station === last && id === holder.id) {
          yield* interactWith(sim, id, 'p20:cup', 1.5);
          continue;
        }

        // Rotate the line on each successful pass. The old holder goes straight to its far end.
        const holderIndex = bots.indexOf(holder.id);
        const catcher = sim.players.get(bots[(holderIndex + 1) % bots.length])!;
        const offset = (bots.indexOf(id) - holderIndex + bots.length) % bots.length;
        const next = stations[Math.min(last, station + 1)];
        // If pickup left the holder off the centre of the tee, close the first gap from their real pose.
        const fraction = Math.min(1, 2.1 / dist(holder, next));
        const receiveAt = { x: holder.x + (next.x - holder.x) * fraction, z: holder.z + (next.z - holder.z) * fraction };
        const ready = dist(catcher, receiveAt) < 0.25 && dist(catcher, holder) <= RELAY_REACH &&
          canTransferTo(sim, holder, catcher, ball.kind);

        if (offset === 0) {
          const aim = lookAt(me, handsPos(catcher));
          yield ready && station % 2 === 0 ? { ...aim, actions: [{ type: 'interact', target: `player:${catcher.id}` }] } : aim;
        } else if (offset === 1) {
          if (ready) {
            const aim = lookAt(me, handsPos(holder));
            yield station % 2 === 1 ? { ...aim, actions: [{ type: 'interact', target: `take:${holder.id}` }] } : aim;
          } else yield advance(me, holder, receiveAt);
        } else {
          // Extra teammates stay one station apart and off the finisher's spot near the green.
          const ahead = Math.min(last, station + offset);
          if (ahead <= station + 1) yield {};
          else yield advance(me, holder, stations[ahead]);
        }
      }
      if (id === bots[0]) yield* collectReward(sim, id, ID);
    }

    function advance(me: PlayerState, holder: PlayerState, to: { x: number; z: number }): BotIntent {
      const from = local(puzzle, me);
      const carrier = local(puzzle, holder);
      const goal = local(puzzle, to);
      // Use the side of the fairway when running past the stationary carrier.
      const passing = from.z > carrier.z - 1 && goal.z < carrier.z - 1;
      if (passing) to = L.p(1.35, 0, goal.z);
      const d = dist(me, to);
      if (d < 0.16) return {};
      const dx = to.x - me.x, dz = to.z - me.z;
      return { moveX: dx / d, moveZ: dz / d, sprint: d > 2.5, yaw: Math.atan2(-dx, -dz) };
    }

    return bots.map(relay);
  },
});

const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
