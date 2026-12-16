import { syncBoardControls, clueInRoom, readerChangedSides, returnToDisplay } from './mechanics';
import { GOURD_COLORS } from '../protocol';
import { definePuzzle, type Interactable, type PuzzleCtx } from '../puzzle-api';
import { collectReward, followPath, interactWith, pickUp, placeInto, waitUntil, type Gen } from '../sim/bots';
import { localFrame } from '../sim/frame';
import { gapTurnstile, roomWalls, roomZone, tagged, type Gap, type RoomSpec } from './architecture';
import { inVolume, newEvaluator, roomOccupants, submit, tickEvaluator, type SubmitEvaluator } from './mechanics';
import { SYMBOLS, dealFive, shuffle } from './symbols';

/**
 * Blue Tower double-turnstile pattern house (research S3-1). Each half of the house is entered through
 * its own floor-to-ceiling yellow turnstile, which strips whatever you carry, so tiles can never travel
 * between rooms. The right room shows the five targets, but only while both rooms are occupied; the
 * left room has the nine tiles, the five hooks and Submit. The caller shouts through the rear vent.
 * Emptying the right room re-randomises the targets and clears the board.
 */
const ID = '18-turnstile-house';
export const TURN_HOUSE: RoomSpec = { x0: -6, x1: 6, z0: -4, z1: 4, h: 4.2, roof: true };
export const TURN_LEFT: RoomSpec = { ...TURN_HOUSE, x1: 0 };
export const TURN_RIGHT: RoomSpec = { ...TURN_HOUSE, x0: 0 };
const GAP_L: Gap = { side: 's', at: -3, width: 1.6, height: 2.6 };
const GAP_R: Gap = { side: 's', at: 3, width: 1.6, height: 2.6 };
export const turnPeg = (i: number) => ({ x: -4.8 + i * 0.9, y: 1.8, z: -3.72 });
export const turnScreen = (i: number) => ({ x: 1.2 + i * 0.9, y: 2.05, z: -3.83 });
export const TURN_TILES: Array<[number, number]> = [
  [-5.5, -1.6],
  [-5.5, -0.5],
  [-5.5, 0.6],
  [-5.5, 1.7],
  [-5.5, 2.8],
  [-1.0, -1.0],
  [-1.0, 0.1],
  [-1.0, 1.2],
  [-1.0, 2.3],
];

export interface TurnstileHouseState {
  previousDeal?: number[];
  targets: number[];
  pegs: Array<string | null>;
  evaluator: SubmitEvaluator;
  /** Both rooms occupied: the display is on. */
  lit: boolean;
  /** Anyone who saw this particular deal, including callers currently outside. */
  readers: string[];
  revision: number;
  solved: boolean;
}

function resetHouse(s: TurnstileHouseState, ctx: PuzzleCtx) {
  s.previousDeal = s.targets;
  s.targets = [];
  s.readers = [];
  s.pegs.fill(null);
  s.evaluator = newEvaluator(5);
  s.revision++;
  const L = localFrame(ctx.geom.frame);
  ctx
    .items()
    .filter((it) => it.owner === ID && it.kind === 'tablet')
    .forEach((it) => {
      const k = it.symbol ?? 0;
      const [x, z] = TURN_TILES[k % TURN_TILES.length];
      returnToDisplay(ctx, it, L.p(x, 0.62, z), L.yaw(x < -3 ? -Math.PI / 2 : Math.PI / 2));
    });
}

export const turnstileHouse = definePuzzle<TurnstileHouseState>({
  id: ID,
  title: 'The Double-Turnstile Pattern House',
  catalog: 18,
  anchorId: 'Plot_S3_B',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 2,
  build(frame) {
    const L = localFrame(frame);
    const interactables: Interactable[] = [
      { id: 'p18:submit', kind: 'button', verb: 'Submit five symbols', ...L.p(-0.55, 1.1, -3.72) },
      ...Array.from({ length: 5 }, (_, i): Interactable => {
        const c = turnPeg(i);
        return { id: `p18:peg:${i}`, kind: 'socket', accepts: ['tablet'], verb: 'Hang symbol tile', reach: 0.35, ...L.p(c.x, c.y, c.z) };
      }),
    ];
    return {
      frame,
      interactables,
      turnstiles: [gapTurnstile(L, 'p18:turnstile:left', TURN_HOUSE, GAP_L, [-3, 5.6]), gapTurnstile(L, 'p18:turnstile:right', TURN_HOUSE, GAP_R, [3, 5.6])],
      zones: [roomZone(L, 'p18:left', TURN_LEFT), roomZone(L, 'p18:right', TURN_RIGHT)],
      voiceLinks: [{ id: 'p18:vent', fromZone: 'p18:right', toZone: 'p18:left', enabled: false }],
      solids: [
        ...roomWalls(L, 'p18', { ...TURN_HOUSE, gaps: [GAP_L, GAP_R] }),
        // Solid partition; the vent grille high in it lets voices through, nothing else.
        tagged(L.box(0, 0, 0.1, 4, 0, TURN_HOUSE.h), 'p18:partition'),
      ],
      spawns: [L.p(-3, 0, 7.5), L.p(3, 0, 7.5), L.p(0, 0, 8.5), L.p(-1.5, 0, 9.5)],
      dispense: L.p(0, 1, 6),
      points: {
        outL: L.p(-3, 0, 6.2),
        inL: L.p(-3, 0, 2.4),
        outR: L.p(3, 0, 6.2),
        inR: L.p(3, 0, 2.4),
        read: L.p(3, 0, -1.2),
        vent: L.p(0, 3, -2.8),
        light: L.p(3, 2.9, -3.6),
      },
    };
  },
  createState(ctx) {
    const L = localFrame(ctx.geom.frame);
    shuffle([...SYMBOLS.keys()], ctx.rand).forEach((symbol) => {
      const [x, z] = TURN_TILES[symbol];
      ctx.spawnItem({ kind: 'tablet', symbol, tileSet: 'symbol', color: '#f3efe6', ...L.p(x, 0.62, z), resting: true, yaw: L.yaw(x < -3 ? -Math.PI / 2 : Math.PI / 2) });
    });
    return { targets: [], readers: [], pegs: Array(5).fill(null), evaluator: newEvaluator(5), lit: false, revision: 0, solved: false };
  },
  interact(s, ev, ctx) {
    const id = ev.target.id;
    if (id === 'p18:submit') {
      if (s.lit && s.pegs.every(Boolean) && roomOccupants(ctx, 'p18:left').some((p) => p.id === ev.player.id))
        submit(s.evaluator, s.targets.map((t, i) => ctx.getItem(s.pegs[i]!)?.symbol === t), ctx.time);
      else ctx.sfx('buzz', ev.target);
      return true;
    }
    if (!id.startsWith('p18:peg:')) return false;
    if (s.solved || s.evaluator.phase === 'ticking') return true;
    const i = Number(id.split(':')[2]);
    if (ev.carried?.kind === 'tablet' && ev.carried.owner === ID && !s.pegs[i]) {
      ctx.socketItem(ev.carried.id, id, ev.target, localFrame(ctx.geom.frame).yaw(0));
      s.pegs[i] = ev.carried.id;
      ctx.sfx('place', ev.target);
    } else if (!ev.carried && s.pegs[i] && ctx.giveItem(s.pegs[i]!, ev.player.id)) s.pegs[i] = null;
    return true;
  },
  tick(s, ctx) {
    if (s.solved) return;
    const builders = roomOccupants(ctx, 'p18:left');
    const callers = roomOccupants(ctx, 'p18:right');
    const both = builders.length > 0 && callers.length > 0;
    // Two teammates could hold the rooms open while a third read the board and
    // crossed to build it. A disconnected reader could also rejoin with a new ID.
    const crossed = readerChangedSides(s.readers, builders, ctx.players);
    if (s.lit && (!both || crossed)) {
      s.lit = false;
      resetHouse(s, ctx);
      ctx.sfx('ratchet', ctx.geom.points.light);
    }
    if (both && !s.lit) {
      s.targets = dealFive(SYMBOLS.length, ctx.rand, s.previousDeal);
      s.lit = true;
      ctx.sfx('clunk', ctx.geom.points.light);
    }
    if (s.lit) for (const p of callers) if (!s.readers.includes(p.id)) s.readers.push(p.id);
    if (tickEvaluator(s.evaluator, ctx, ctx.geom.points.light) && s.evaluator.phase === 'pass') {
      s.solved = true;
      ctx.dispenseReward(ctx.geom.dispense);
    }
  },
  syncGeometry(s, g) {
    syncBoardControls(g, s);
    const sealed = s.lit && !s.solved;
    for (const room of g.zones ?? []) room.soundproof = room.disableWalkie = sealed;
    for (const link of g.voiceLinks ?? []) link.enabled = sealed;
  },
  restoreSolved(s) { s.solved = true; },
  isSolved: (s) => s.solved,
  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as TurnstileHouseState;
    const callerId = bots[1];
    board.call = null;
    function* caller(id: string): Gen {
      yield* followPath(sim, id, [g.points.outR, g.points.inR, g.points.read], { tol: 0.4 });
      while (!s().solved) {
        // Shouting through the vent only works while the builder can actually hear it.
        const builder = sim.players.get(bots[0])!;
        board.call = clueInRoom(g, sim.players.get(id), 'p18:right', s().lit) && sim.hearingGain(sim.players.get(id)!, builder) > 0.2 ? { revision: s().revision, targets: [...s().targets] } : null;
        yield {};
      }
    }
    function* builder(id: string): Gen {
      yield* followPath(sim, id, [g.points.outL, g.points.inL], { tol: 0.4 });
      yield* waitUntil(sim, () => inVolume(sim.players.get(callerId)!, g.zones![1]) && !!board.call);
      while (!s().solved) {
        const call = board.call as { revision: number; targets: number[] } | null;
        if (!call) {
          yield {};
          continue;
        }
        const next = call.targets.findIndex((t, i) => sim.items.get(s().pegs[i] ?? '')?.symbol !== t);
        if (next < 0) {
          if (s().evaluator.phase !== 'ticking') yield* interactWith(sim, id, 'p18:submit');
          yield* waitUntil(sim, () => s().evaluator.phase !== 'ticking');
          continue;
        }
        if (s().pegs[next]) {
          // Wrong tile on this hook: take it down and set it on the floor.
          yield* interactWith(sim, id, `p18:peg:${next}`);
          yield { actions: [{ type: 'drop' }] };
          continue;
        }
        const tile = [...sim.items.values()].find((it) => it.owner === ID && it.kind === 'tablet' && it.symbol === call.targets[next] && !it.socket);
        if (!tile) {
          yield {};
          continue;
        }
        if (yield* pickUp(sim, id, tile.id)) yield* placeInto(sim, id, `p18:peg:${next}`);
      }
      yield* followPath(sim, id, [g.points.inL, g.points.outL]);
      yield* collectReward(sim, id, ID);
    }
    return bots.map((id, i) => (i === 0 ? builder(id) : i === 1 ? caller(id) : (function* (): Gen {})()));
  },
});
