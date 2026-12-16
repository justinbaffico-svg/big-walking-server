import { syncBoardControls, clueInRoom } from './mechanics';
import { GOURD_COLORS } from '../protocol';
import {
  definePuzzle,
  type DoorSolid,
  type Interactable,
  type PuzzleZone,
} from '../puzzle-api';
import {
  collectReward,
  followPath,
  interactWith,
  pickUp,
  placeInto,
  waitUntil,
  type Gen,
} from '../sim/bots';
import { localFrame } from '../sim/frame';
import { SYMBOLS, dealFive, shuffle } from './symbols';
import {
  newEvaluator,
  openRoom,
  releaseRoom,
  roomCrewReady,
  roomOccupants,
  submit,
  syncRoom,
  tickEvaluator,
  toggleRoom,
  type RoomSealState,
  type SubmitEvaluator,
} from './mechanics';

export const HUT = { hx: 7, hz: 5, wallZ: 4.4, partitionZ: -1.6, boardZ: 1.4 };
export const PEG_SPACING = 0.72;
/** Five horizontal hooks on the workshop's west wall. */
export function pegLocal(cell: number) {
  return { x: -HUT.hx + 0.32, y: 1.8, z: 3.6 - cell * PEG_SPACING };
}
export function refCellLocal(cell: number) {
  return { x: -2.9 - cell * PEG_SPACING, y: 2.3, z: HUT.partitionZ - 0.12 };
}
export const EASELS = Array.from({ length: 9 }, (_, i) => ({
  x: -3.6 + (i % 5) * 1.65,
  z: i < 5 ? 0.1 : 3.4,
}));
export interface PegboardState extends RoomSealState {
  previousDeal?: number[];
  targets: Array<{ symbol: number; cell: number }>;
  pegs: Array<string | null>;
  evaluator: SubmitEvaluator;
  solved: boolean;
  flashUntil: number;
}
const ID = '01-blue-pegboard';
const pegId = (i: number) => `p01:peg:${i}`;
function resetBoard(s: PegboardState, ctx: import('../puzzle-api').PuzzleCtx) {
  s.previousDeal = s.targets.map((t) => t.symbol);
  s.targets = [];
  s.pegs.fill(null);
  s.evaluator = newEvaluator(5);
  const L = localFrame(ctx.geom.frame);
  ctx
    .items()
    .filter((it) => it.owner === ID && it.kind === 'tablet')
    .forEach((it, i) =>
      ctx.launchItem(it.id, L.p(EASELS[i].x, 0.62, EASELS[i].z), {
        x: 0,
        y: 0,
        z: 0,
      }),
    );
}
export const bluePegboard = definePuzzle<PegboardState>({
  id: ID,
  title: 'The Corrugated Hut & Symbol Pegboard',
  catalog: 1,
  anchorId: 'Plot_S0_A',
  rewardColor: GOURD_COLORS.starter,
  minPlayers: 2,
  idealPlayers: 4,
  build(frame) {
    const L = localFrame(frame),
      W = HUT.wallZ;
    // One seal state drives both entrances. Neither side can leave and keep its clues.
    const doors: DoorSolid[] = [
      {
        ...L.box(HUT.hx, -2.65, 0.15, 0.65, 0, 4.8),
        id: 'p01:door:observer-solid',
        enabled: false,
        onOpenResetAndRerandomize: true,
      },
      {
        ...L.box(HUT.hx, 1.5, 0.15, 1.1, 0, 4.8),
        id: 'p01:door:workshop-solid',
        enabled: false,
        onOpenResetAndRerandomize: true,
      },
    ];
    const zones: PuzzleZone[] = [
      {
        ...L.box(0, -3, 6.85, 1.3, 0, 4.8),
        id: 'p01:observer',
        doorId: doors[0].id,
        requiredForSeal: true,
      },
      {
        ...L.box(0, 1.4, 6.85, 2.85, 0, 4.8),
        id: 'p01:workshop',
        doorId: doors[1].id,
        requiredForSeal: true,
      },
    ];
    const interactables: Interactable[] = Array.from({ length: 5 }, (_, i) => ({
      id: pegId(i),
      kind: 'socket',
      accepts: ['tablet'],
      verb: 'Hang symbol tile',
      reach: 0.35,
      ...L.p(...(Object.values(pegLocal(i)) as [number, number, number])),
    }));
    interactables.push(
      {
        id: 'p01:door:workshop',
        kind: 'button',
        verb: 'Close both doors / open and reset puzzle',
        ...L.p(5.8, 1.3, 3.5),
      },
      {
        id: 'p01:door:observer',
        kind: 'button',
        verb: 'Close both doors / open and reset puzzle',
        ...L.p(5.8, 1.3, -3.65),
      },
      {
        id: 'p01:submit',
        kind: 'button',
        verb: 'Submit five symbols',
        ...L.p(-6.6, 1.1, 0),
      },
    );
    return {
      frame,
      interactables,
      doors,
      zones,
      solids: [
        L.box(0, W, HUT.hx, 0.15, 0, 4.8),
        L.box(0, -W, HUT.hx, 0.15, 0, 4.8),
        L.box(-HUT.hx, 0, 0.15, W, 0, 4.8),
        L.box(HUT.hx, -3.85, 0.15, 0.55, 0, 4.8),
        L.box(HUT.hx, -0.8, 0.15, 1.2, 0, 4.8),
        L.box(HUT.hx, 3.5, 0.15, 0.9, 0, 4.8),
        L.box(0, HUT.partitionZ, HUT.hx, 0.08, 0, 4.8),
        L.box(0, 0, HUT.hx, W, 4.8, 5),
      ].map((solid) => ({ ...solid, guardTransforms: solid.kind === 'box' && solid.y0 >= frame.y })),
      spawns: [
        L.p(10, 0, -3),
        L.p(10, 0, -0.5),
        L.p(10, 0, 2),
        L.p(11.6, 0, 0.8),
      ],
      dispense: L.p(8.6, 0.9, 4.6),
      points: {
        workshopOut: L.p(8.8, 0, 1.5),
        workshopIn: L.p(5.6, 0, 1.5),
        observerOut: L.p(8.8, 0, -2.65),
        observerIn: L.p(5.4, 0, -2.65),
        observerView: L.p(-3.6, 0, -3.4),
        light: L.p(0, 4.2, 1.4),
      },
    };
  },
  createState(ctx) {
    const L = localFrame(ctx.geom.frame);
    shuffle([...SYMBOLS.keys()], ctx.rand).forEach((symbol, i) =>
      ctx.spawnItem({
        kind: 'tablet',
        symbol,
        tileSet: 'symbol',
        color: '#f3efe6',
        ...L.p(EASELS[i].x, 0.62, EASELS[i].z),
        resting: true,
        yaw: L.yaw(Math.PI / 2),
      }),
    );
    return {
      ...openRoom(),
      targets: [],
      pegs: Array(5).fill(null),
      evaluator: newEvaluator(5),
      solved: false,
      flashUntil: 0,
    };
  },
  interact(s, ev, ctx) {
    const id = ev.target.id;
    if (id.startsWith('p01:door:')) {
      const change = toggleRoom(s, s.solved, ctx);
      if (change === 'sealed')
        s.targets = dealFive(SYMBOLS.length, ctx.rand, s.previousDeal).map((symbol, cell) => ({ symbol, cell }));
      if (change === 'reset') resetBoard(s, ctx);
      return true;
    }
    if (id === 'p01:submit') {
      if (
        s.cluesVisible &&
        roomCrewReady(ctx) &&
        roomOccupants(ctx, 'p01:workshop').some((p) => p.id === ev.player.id) &&
        s.pegs.every(Boolean)
      )
        submit(
          s.evaluator,
          s.targets.map(
            (t) => ctx.getItem(s.pegs[t.cell]!)?.symbol === t.symbol,
          ),
          ctx.time,
        );
      else ctx.sfx('buzz', ev.target);
      return true;
    }
    if (!id.startsWith('p01:peg:')) return false;
    if (s.solved || s.evaluator.phase === 'ticking') return true;
    const i = Number(id.split(':')[2]);
    if (
      ev.carried?.kind === 'tablet' &&
      ev.carried.owner === ID &&
      !s.pegs[i]
    ) {
      ctx.socketItem(
        ev.carried.id,
        id,
        ev.target,
        localFrame(ctx.geom.frame).yaw(Math.PI / 2),
      );
      s.pegs[i] = ev.carried.id;
      ctx.sfx('place', ev.target);
    } else if (
      !ev.carried &&
      s.pegs[i] &&
      ctx.giveItem(s.pegs[i]!, ev.player.id)
    )
      s.pegs[i] = null;
    return true;
  },
  tick(s, ctx) {
    if (s.solved) return;
    // Losing either chamber's crew cannot leave a trapped player or a memorised board.
    if (s.door === 'sealed' && !roomCrewReady(ctx)) {
      toggleRoom(s, false, ctx);
      resetBoard(s, ctx);
    }
    if (tickEvaluator(s.evaluator, ctx, ctx.geom.points.light)) {
      if (s.evaluator.phase === 'pass') {
        s.solved = true;
        releaseRoom(s);
        ctx.dispenseReward(ctx.geom.dispense);
      } else s.flashUntil = ctx.time + 1.2;
    }
  },
  syncGeometry(s, g) {
    syncBoardControls(g, s);
    syncRoom(s, g);
    for (const button of g.interactables.filter((it) =>
      it.id.startsWith('p01:door:'),
    )) {
      button.enabled = !s.solved;
      button.verb =
        s.door === 'sealed'
          ? 'Open both doors and reset puzzle'
          : 'Close both doors';
    }
  },
  restoreSolved(s) { s.solved = true; },
  isSolved: (s) => s.solved,
  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as PegboardState;
    board.claimed = new Set<number>();
    board.ready = new Set<string>();
    board.call = null;
    function* observer(id: string): Gen {
      yield* followPath(sim, id, [
        g.points.observerOut,
        g.points.observerIn,
        g.points.observerView,
      ]);
      board.ready.add(id);
      while (!s().solved) {
        if (clueInRoom(g, sim.players.get(id), 'p01:observer', s().cluesVisible)) board.call = s().targets.map((t) => ({ ...t }));
        yield {};
      }
    }
    function* worker(id: string, lead: boolean): Gen {
      // Clear the shared doorway before waiting for the rest of the crew.
      const staging = localFrame(g.frame).p(
        3.5,
        0,
        0.3 + (bots.indexOf(id) - 1) * 1.3,
      );
      yield* followPath(sim, id, [
        g.points.workshopOut,
        g.points.workshopIn,
        staging,
      ]);
      board.ready.add(id);
      if (lead) {
        yield* waitUntil(
          sim,
          () =>
            bots.every((bot) => board.ready.has(bot)) &&
            bots.every((bot, i) =>
              roomIn(sim.players.get(bot)!, g.zones![i === 0 ? 0 : 1]),
            ),
        );
        yield* interactWith(sim, id, 'p01:door:workshop');
      }
      yield* waitUntil(sim, () => !!board.call);
      while (!s().solved) {
        const next = (board.call as PegboardState['targets']).find(
          (t) => !board.claimed.has(t.cell),
        );
        if (next) {
          board.claimed.add(next.cell);
          const tile = [...sim.items.values()].find(
            (it) =>
              it.owner === ID &&
              it.kind === 'tablet' &&
              it.symbol === next.symbol,
          )!;
          yield* pickUp(sim, id, tile.id);
          yield* placeInto(sim, id, pegId(next.cell));
        } else if (
          lead &&
          s().pegs.every(Boolean) &&
          s().evaluator.phase === 'idle'
        )
          yield* interactWith(sim, id, 'p01:submit');
        else yield {};
      }
      if (lead) {
        yield* followPath(sim, id, [g.points.workshopIn, g.points.workshopOut]);
        yield* collectReward(sim, id, ID);
      }
    }
    return bots.map((id, i) => (i === 0 ? observer(id) : worker(id, i === 1)));
  },
});
import { inVolume as roomIn } from './mechanics';
