import { clueInRoom } from './mechanics';
import { unrotateY } from '../math/vec';
import { GOURD_COLORS } from '../protocol';
import { definePuzzle, type Interactable } from '../puzzle-api';
import {
  collectReward,
  goTo,
  interactWith,
  lookAt,
  waitUntil,
  type Gen,
} from '../sim/bots';
import { localFrame } from '../sim/frame';
import { dealFive } from './symbols';
/** Authentic companion to the preserved arcade room: private triangles, exterior switches. */
import {
  inVolume,
  newEvaluator,
  openRoom,
  releaseRoom,
  roomOccupants,
  submit,
  syncRoom,
  tickEvaluator,
  toggleRoom,
  type RoomSealState,
  type SubmitEvaluator,
} from './mechanics';
import type { DoorSolid, PuzzleZone } from '../puzzle-api';
export interface TriangleState extends RoomSealState {
  previousDeal?: number[];
  sequence: number[];
  round: number;
  pressedAt: number[];
  evaluator: SubmitEvaluator;
  solved: boolean;
}
function resetTriangles(s: TriangleState): void {
  s.previousDeal = s.sequence;
  s.sequence = [];
  s.round = 0;
  s.pressedAt.fill(-10);
  s.evaluator = newEvaluator(5);
}
export const triangleRoom = definePuzzle<TriangleState>({
  id: '06-green-glass-triangles',
  title: 'The Green Glass Triangle Room',
  catalog: 6,
  anchorId: 'GreenGlass',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 4,
  build(frame) {
    const L = localFrame(frame);
    const door: DoorSolid = {
      ...L.box(0, 4, 1, 0.15, 0, 5),
      id: 'tri:door',
      enabled: false,
      onOpenResetAndRerandomize: true,
    };
    const zone: PuzzleZone = {
      ...L.box(0, 0, 3.85, 3.85, 0, 5),
      id: 'tri:inside',
      doorId: door.id,
    };
    const positions = [
      [-4.2, 1.3, 1],
      [-4.2, 1.3, -2],
      [4.2, 1.3, 1],
      [4.2, 1.3, -2],
      [0, 3.4, -4.2],
    ];
    return {
      frame,
      doors: [door],
      zones: [zone],
      interactables: [
        {
          id: 'tri:door:out',
          kind: 'button',
          verb: 'Seal / reset triangle room',
          ...L.p(1.8, 1.3, 4.3),
        },
        {
          id: 'tri:submit',
          kind: 'button',
          verb: 'Submit five triangle rounds',
          ...L.p(-1.8, 1.3, 4.3),
        },
        {
          id: 'tri:door:in',
          kind: 'button',
          verb: 'Open and reset',
          ...L.p(1.8, 1.3, 3.6),
        },
        ...positions.map(
          ([x, y, z], k): Interactable => ({
            id: `tri:sw:${k}`,
            kind: 'button',
            verb: k === 0 ? 'Press 1 triangle' : `Press ${k + 1} triangles`,
            ...L.p(x, y, z),
          }),
        ),
      ],
      solids: [
        L.box(0, 0, 6, 8, -2, 0),
        L.box(-4, 0, 0.15, 4, 0, 5),
        L.box(4, 0, 0.15, 4, 0, 5),
        L.box(0, -4, 4, 0.15, 0, 5),
        L.box(-2.6, 4, 1.5, 0.15, 0, 5),
        L.box(2.6, 4, 1.5, 0.15, 0, 5),
        L.box(0, 0, 4, 4, 5, 5.2),
        L.dome(0, -6, 1.5, 1.3, 0),
      ].map((solid) => ({ ...solid, guardTransforms: solid.kind === 'box' && solid.y0 >= frame.y })),
      spawns: [L.p(0, 0, 6), L.p(2, 0, 6), L.p(-2, 0, 6), L.p(3, 0, 7)],
      dispense: L.p(3, 1, 5),
      points: {
        inside: L.p(0, 0, 1),
        outside: L.p(0, 0, 6),
        rock: L.p(0, 0, -7.5),
        rockTop: L.p(0, 1.3, -6),
        light: L.p(0, 2, -3.7),
      },
    };
  },
  createState() {
    return {
      ...openRoom(),
      sequence: [],
      round: 0,
      pressedAt: Array(5).fill(-10),
      evaluator: newEvaluator(5),
      solved: false,
    };
  },
  interact(s, ev, ctx) {
    const id = ev.target.id;
    if (id.startsWith('tri:door:')) {
      const change = toggleRoom(s, s.solved, ctx);
      if (change === 'sealed') s.sequence = dealFive(5, ctx.rand, s.previousDeal);
      if (change === 'reset') resetTriangles(s);
      return true;
    }
    if (id === 'tri:submit') {
      if (!s.solved && s.cluesVisible && s.round === 5 && roomOccupants(ctx).length &&
        !roomOccupants(ctx).some((p) => p.id === ev.player.id)) submit(s.evaluator, Array(5).fill(true), ctx.time);
      return true;
    }
    if (!id.startsWith('tri:sw:')) return false;
    if (
      s.solved ||
      s.round >= 5 ||
      !s.cluesVisible ||
      s.evaluator.phase === 'ticking' ||
      roomOccupants(ctx).some((p) => p.id === ev.player.id)
    )
      return true;
    const k = Number(id.split(':')[2]);
    s.pressedAt[k] = ctx.time;
    if (k === s.sequence[s.round]) {
      s.round++;
      ctx.sfx('chime', ev.target);
    } else {
      // A wrong guess must not let the outside player build up a prefix by ear.
      s.round = 0;
      s.sequence = dealFive(5, ctx.rand, s.sequence);
      ctx.sfx('buzz', ev.target);
    }
    return true;
  },
  tick(s, ctx) {
    if (s.solved) return;
    if (s.door === 'sealed' && !roomOccupants(ctx).length) {
      toggleRoom(s, false, ctx);
      resetTriangles(s);
    }
    if (
      tickEvaluator(s.evaluator, ctx, ctx.geom.points.light) &&
      s.evaluator.phase === 'pass'
    ) {
      s.solved = true;
      releaseRoom(s);
      ctx.dispenseReward(ctx.geom.dispense);
    }
  },
  syncGeometry(s, g) {
    syncRoom(s, g);
    for (const button of g.interactables) {
      if (!button.id.startsWith('tri:door:')) continue;
      button.enabled = !s.solved;
      button.verb = s.door === 'sealed' ? 'Open and reset triangle room' : 'Seal triangle room';
    }
  },
  restoreSolved(s) { s.solved = true; },
  isSolved: (s) => s.solved,
  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as TriangleState;
    board.call = null;
    function* caller(id: string): Gen {
      yield* followPathTri(id);
      while (!s().solved) {
        board.call =
          clueInRoom(g, sim.players.get(id), 'tri:inside', s().cluesVisible) && s().round < 5 ? s().sequence[s().round] : null;
        yield {};
      }
    }
    function* followPathTri(id: string): Gen {
      yield* goTo(sim, id, g.points.outside.x, g.points.outside.z, {
        tol: 0.25,
      });
      yield* goTo(sim, id, g.points.inside.x, g.points.inside.z, { tol: 0.3 });
    }
    function* operator(id: string): Gen {
      yield* waitUntil(sim, () =>
        inVolume(sim.players.get(bots[0])!, g.zones![0]),
      );
      yield* interactWith(sim, id, 'tri:door:out');
      while (!s().solved) {
        if (s().round === 5) {
          const out = g.points.outside;
          const L = localFrame(g.frame);
          const side = unrotateY(sim.players.get(id)!.x - g.frame.x, sim.players.get(id)!.z - g.frame.z, g.frame.yaw).x < 0 ? -6 : 6;
          for (const p of [L.p(side, 0, -6), L.p(side, 0, 6), out]) yield* goTo(sim, id, p.x, p.z, { tol: 0.35 });
          yield* interactWith(sim, id, 'tri:submit');
          yield* waitUntil(sim, () => s().solved || s().evaluator.phase === 'fail');
          continue;
        }
        yield* waitUntil(sim, () => board.call !== null || s().solved);
        if (s().solved) break;
        const k = board.call as number,
          sw = sim.interactable(`tri:sw:${k}`)!;
        // Navigate round the outside, never through the sealed clue room.
        const L = localFrame(g.frame),
          me = sim.players.get(id)!,
          loc = unrotateY(me.x - g.frame.x, me.z - g.frame.z, g.frame.yaw);
        const dest =
          k < 2
            ? L.p(-6, 0, k === 0 ? 1 : -2)
            : k < 4
              ? L.p(6, 0, k === 2 ? 1 : -2)
              : L.p(0, 0, -6);
        if (k === 4 || loc.x < 0 !== k < 2) {
          const side = loc.x < 0 ? -6 : 6;
          const a = L.p(side, 0, -6);
          yield* goTo(sim, id, a.x, a.z, { tol: 0.4 });
          if (k !== 4) {
            const b = L.p(k < 2 ? -6 : 6, 0, -6);
            yield* goTo(sim, id, b.x, b.z, { tol: 0.4 });
          }
        }
        yield* goTo(sim, id, dest.x, dest.z, { tol: 0.25 });
        if (k === 4) {
          const end = sim.time + 6;
          while (board.call === 4 && sim.time < end) {
            const p = sim.players.get(id)!;
            const dx = g.points.rockTop.x - p.x,
              dz = g.points.rockTop.z - p.z,
              d = Math.hypot(dx, dz) || 1;
            yield {
              moveX: d > 0.25 ? dx / d : 0,
              moveZ: d > 0.25 ? dz / d : 0,
              jump: true,
              ...lookAt(p, sw),
              actions: [{ type: 'interact', target: sw.id }],
            };
          }
        } else yield* interactWith(sim, id, sw.id, 0.9);
        yield {};
      }
      yield* collectReward(sim, id, '06-green-glass-triangles');
    }
    return bots.map((id, i) =>
      i === 0
        ? caller(id)
        : i === 1
          ? operator(id)
          : (function* (): Gen {
              yield* waitUntil(sim, () => s().solved);
            })(),
    );
  },
});
