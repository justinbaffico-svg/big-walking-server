import type { Vec3 } from '../math/vec';
import { GOURD_COLORS, type PlayerState } from '../protocol';
import { definePuzzle, type Interactable } from '../puzzle-api';
import {
  collectReward,
  followPath,
  goTo,
  interactWith,
  lookAt,
  pickUp,
  placeInto,
  waitUntil,
  type Gen,
} from '../sim/bots';
import { localFrame } from '../sim/frame';
import { OUTCROPS, OVERLOOK } from '../world/anchors';
import type { RampSolid } from '../world/physics';
import { getPad, terrainHeight } from '../world/terrain';
import { shuffle } from './symbols';

/** Puzzle 09: field runners alone can read the five outcrop pose signs. A separate
 * overlook spotter watches their body gestures, hangs five pose cards and presses Submit.
 * Posing confirms a sighting; only the sequential Submit evaluator releases the gourd. */

export const POSES = ['arms', 'sit', 'point', 'left', 'three'] as const;
export type PoseName = (typeof POSES)[number];

/** Tall enough that every top clears the valley ridge in the overlook telescopes. */
export const OUTCROP = { r: 6, h: 6.0, sink: 0.5, zone: 1.8, hold: 3 };

/** A carved granite ramp up one flank of each outcrop: radial distance span from the rock centre. */
export const OUTCROP_RAMP = { from: 2.5, to: 12, halfWidth: 0.9 };

export interface OutcropRamp {
  /** Ramp centre and yaw (local +Z climbs toward the rock). */
  x: number;
  z: number;
  yaw: number;
  hz: number;
  yLow: number;
  yHigh: number;
  /** Ground just beyond the foot, and the top of the ramp where it meets the rock. */
  foot: Vec3;
  head: Vec3;
}

/** Deterministic ramp per outcrop, off to a flank so it never crosses the overlook's view of the flag. */
export function outcropRamps(): OutcropRamp[] {
  const { from, to, halfWidth } = OUTCROP_RAMP;
  return OUTCROPS.map((o, k) => {
    const base = getPad(`Plot_S1_E:rock${k}`).y - OUTCROP.sink;
    const toOverlook = Math.atan2(OVERLOOK.x - o.x, OVERLOOK.z - o.z);
    const clear = (a: number) => {
      for (let d = from; d <= to + 0.6; d += 0.5) {
        for (const lat of [-halfWidth, 0, halfWidth]) {
          const px = o.x + Math.sin(a) * d + Math.cos(a) * lat;
          const pz = o.z + Math.cos(a) * d - Math.sin(a) * lat;
          if (
            OUTCROPS.some(
              (q, j) =>
                j !== k && Math.hypot(px - q.x, pz - q.z) < OUTCROP.r + 0.9,
            )
          )
            return false;
        }
      }
      return true;
    };
    const candidates = [1.2, -1.2, 1.7, -1.7, 2.3, -2.3, Math.PI].map(
      (a) => toOverlook + a,
    );
    const a = candidates.find(clear) ?? candidates[0];
    const ux = Math.sin(a);
    const uz = Math.cos(a);
    const mid = (from + to) / 2;
    const footX = o.x + ux * (to + 0.6);
    const footZ = o.z + uz * (to + 0.6);
    const yHigh = base + OUTCROP.h * Math.sqrt(1 - (from / OUTCROP.r) ** 2);
    return {
      x: o.x + ux * mid,
      z: o.z + uz * mid,
      yaw: a + Math.PI,
      hz: (to - from) / 2,
      yLow: terrainHeight(o.x + ux * to, o.z + uz * to),
      yHigh,
      foot: { x: footX, y: terrainHeight(footX, footZ), z: footZ },
      head: {
        x: o.x + ux * (from - 0.3),
        y: yHigh,
        z: o.z + uz * (from - 0.3),
      },
    };
  });
}

export function rampSolid(r: OutcropRamp): RampSolid {
  return {
    kind: 'ramp',
    x: r.x,
    z: r.z,
    hx: OUTCROP_RAMP.halfWidth,
    hz: r.hz,
    yaw: r.yaw,
    yLow: r.yLow,
    yHigh: r.yHigh,
    thickness: r.yHigh - r.yLow + 1.5,
  };
}

export interface PoseState {
  poses: number[];
  progress: number[];
  lit: boolean[];
  litAt: number[];
  plate: boolean;
  shutter: number;
  solved: boolean;
  pegs: Array<string | null>;
  evaluator: SubmitEvaluator;
  witnessedBy: Array<string | null>;
}
import {
  newEvaluator,
  submit,
  tickEvaluator,
  type SubmitEvaluator,
} from './mechanics';
const ID = '09-mountain-pose-telescopes';

/** Top-of-rock centre for each outcrop. */
export function outcropTops(): Vec3[] {
  return OUTCROPS.map((o, k) => ({
    x: o.x,
    y: getPad(`Plot_S1_E:rock${k}`).y - OUTCROP.sink + OUTCROP.h,
    z: o.z,
  }));
}

/** Does anyone on the rock strike the pose? */
export function poseHeld(
  pose: PoseName,
  onRock: PlayerState[],
  all: PlayerState[],
): boolean {
  const hasRider = (p: PlayerState) => all.some((q) => q.ridingOn === p.id);
  return onRock.some((p) => {
    if (p.ridingOn) return false;
    switch (pose) {
      case 'arms':
        return (
          (p.brace || (p.leftArm === 'up' && p.rightArm === 'up')) &&
          !hasRider(p)
        );
      case 'sit':
        return p.pose === 'sit';
      case 'point':
        return p.pointing || p.leftArm === 'point' || p.rightArm === 'point';
      case 'left':
        return p.leftArm === 'up' && p.rightArm !== 'up';
      case 'three':
        return p.signal === 3;
    }
  });
}

export const mountainPoseTelescopes = definePuzzle<PoseState>({
  id: ID,
  title: 'The Mountain Pose Telescopes',
  catalog: 9,
  anchorId: 'Plot_S1_E',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 4,

  build(frame) {
    const L = localFrame(frame);
    const tops = outcropTops();
    const aim = {
      x: tops.reduce((a, t) => a + t.x, 0) / 5,
      y: tops.reduce((a, t) => a + t.y, 0) / 5,
      z: tops.reduce((a, t) => a + t.z, 0) / 5,
    };
    // Each scope is trained on one outcrop's flag and beacon (the average point falls in a gap between
    // rocks); spotters pan from there to the others.
    const scopeAims = [tops[1], tops[3]].map((t) => ({
      x: t.x,
      y: t.y + 1.4,
      z: t.z,
    }));
    const interactables: Interactable[] = [-1.5, 1.5].map((x, k) => ({
      id: `p09:scope:${k}`,
      kind: 'scope',
      verb: 'Look through telescope',
      reach: 0.2,
      aim: scopeAims[k],
      fov: 22,
      ...L.p(x, 1.45, -4.4),
    }));
    for (let k = 0; k < 5; k++)
      interactables.push({
        id: `p09:peg:${k}`,
        kind: 'socket',
        accepts: ['tablet'],
        verb: 'Hang pose card',
        ...L.p(-2.4 + k * 1.05, 1.65, 0.7),
      });
    interactables.push({
      id: 'p09:submit',
      kind: 'button',
      verb: 'Submit observed poses',
      ...L.p(0, 1.05, 1),
    });
    const points: Record<string, Vec3> = {
      plate: L.p(0, 0, -2.4),
      cabinet: L.p(3.6, 0, -2.6),
      aim,
      lamp: L.p(0, 2.5, -2.6),
    };
    tops.forEach((t, k) => (points[`rock${k}`] = t));
    outcropRamps().forEach((r, k) => {
      points[`rock${k}Foot`] = r.foot;
      points[`rock${k}Ramp`] = r.head;
    });
    return {
      frame,
      interactables,
      solids: [
        L.cyl(-1.5, -4.4, 0.18, 0, 1.1),
        L.cyl(1.5, -4.4, 0.18, 0, 1.1),
        L.box(3.6, -2.6, 0.35, 0.9, 0, 2.1),
        L.box(0, -5.6, 3.2, 0.08, 0, 1.05),
        ...OUTCROPS.map((o, k) => ({
          kind: 'dome' as const,
          x: o.x,
          z: o.z,
          r: OUTCROP.r,
          h: OUTCROP.h,
          y: getPad(`Plot_S1_E:rock${k}`).y - OUTCROP.sink,
        })),
        ...outcropRamps().map(rampSolid),
      ],
      spawns: [
        L.p(-1.5, 0, 2.5),
        L.p(0, 0, 3),
        L.p(1.5, 0, 2.5),
        L.p(3, 0, 3.4),
      ],
      dispense: L.p(-2.6, 1.2, -1.2),
      points,
    };
  },

  createState(ctx) {
    const L = localFrame(ctx.geom.frame);
    POSES.forEach((_, i) =>
      ctx.spawnItem({
        kind: 'tablet',
        tileSet: 'pose',
        symbol: i,
        color: '#efe9d9',
        ...L.p(-2.4 + i * 1.05, 1.0, 2),
        resting: true,
      }),
    );
    return {
      pegs: Array(5).fill(null),
      evaluator: newEvaluator(5),
      witnessedBy: Array(5).fill(null),
      poses: shuffle([0, 1, 2, 3, 4], ctx.rand),
      progress: [0, 0, 0, 0, 0],
      lit: [false, false, false, false, false],
      litAt: [-10, -10, -10, -10, -10],
      plate: false,
      shutter: 0,
      solved: false,
    };
  },

  interact(s, ev, ctx) {
    const id = ev.target.id;
    if (id === 'p09:submit') {
      if (
        s.lit.every(Boolean) &&
        s.pegs.every(Boolean) &&
        s.witnessedBy.every((w) => w !== ev.player.id)
      )
        submit(
          s.evaluator,
          s.pegs.map((id, k) => ctx.getItem(id!)?.symbol === s.poses[k]),
          ctx.time,
        );
      else ctx.sfx('buzz', ev.target);
      return true;
    }
    if (!id.startsWith('p09:peg:')) return false;
    if (s.solved || s.evaluator.phase === 'ticking') return true;
    const k = Number(id.split(':')[2]);
    if (
      ev.carried?.owner === ID &&
      ev.carried.tileSet === 'pose' &&
      !s.pegs[k]
    ) {
      ctx.socketItem(ev.carried.id, id, ev.target, ctx.geom.frame.yaw);
      s.pegs[k] = ev.carried.id;
    } else if (
      !ev.carried &&
      s.pegs[k] &&
      ctx.giveItem(s.pegs[k]!, ev.player.id)
    )
      s.pegs[k] = null;
    return true;
  },
  tick(s, ctx) {
    if (s.solved) return;
    const pl = ctx.geom.points.plate;
    const spotters = ctx.playersNear(pl.x, pl.y, pl.z, 4, 1);
    s.plate = spotters.length > 0;
    s.shutter = 0; // No overlook target display: clues belong to the field runner.
    for (let k = 0; k < 5; k++) {
      if (s.lit[k]) continue;
      const top = ctx.geom.points[`rock${k}`],
        on = ctx.playersNear(top.x, top.y, top.z, OUTCROP.zone, 1.2);
      const runner = on.find((p) =>
        poseHeld(POSES[s.poses[k]], [p], ctx.players),
      );
      if (runner && spotters.some((p) => p.id !== runner.id))
        s.progress[k] += ctx.dt;
      else s.progress[k] = 0;
      if (s.progress[k] >= OUTCROP.hold) {
        s.lit[k] = true;
        s.litAt[k] = ctx.time;
        s.witnessedBy[k] = runner!.id;
        ctx.sfx('chime', top);
      }
    }
    if (
      tickEvaluator(s.evaluator, ctx, ctx.geom.points.cabinet) &&
      s.evaluator.phase === 'pass'
    ) {
      s.solved = true;
      ctx.dispenseReward(ctx.geom.dispense);
    }
  },

  restoreSolved(s) { s.solved = true; },
  isSolved: (s) => s.solved,

  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as PoseState;
    board.seen = Array(5).fill(null);
    function* spotter(id: string): Gen {
      yield* goTo(sim, id, g.points.plate.x, g.points.plate.z, { tol: 0.3 });
      while (board.seen.some((p: number | null) => p === null)) {
        for (let k = 0; k < 5; k++) {
          const top = g.points[`rock${k}`];
          const on = [...sim.players.values()].filter(
            (p) =>
              Math.hypot(p.x - top.x, p.z - top.z) < OUTCROP.zone &&
              Math.abs(p.y - top.y) < 1.2,
          );
          const observed = POSES.findIndex((pose) =>
            poseHeld(pose, on, [...sim.players.values()]),
          );
          if (observed >= 0 && s().lit[k]) board.seen[k] = observed;
        }
        yield lookAt(sim.players.get(id)!, g.points.aim);
      }
      for (let k = 0; k < 5; k++) {
        const tile = [...sim.items.values()].find(
          (it) =>
            it.owner === ID &&
            it.kind === 'tablet' &&
            it.symbol === board.seen[k],
        )!;
        yield* pickUp(sim, id, tile.id);
        yield* placeInto(sim, id, `p09:peg:${k}`);
      }
      yield* interactWith(sim, id, 'p09:submit');
      yield* waitUntil(sim, () => s().solved);
      yield* collectReward(sim, id, ID);
    }
    function* field(id: string, index: number): Gen {
      const jobs = [0, 1, 2, 3, 4].filter(
        (k) => k % (bots.length - 1) === index,
      );
      let previous: number | null = null;
      for (const k of jobs) {
        if (previous !== null)
          yield* followPath(
            sim,
            id,
            [g.points[`rock${previous}Ramp`], g.points[`rock${previous}Foot`]],
            { tol: 0.5, sprint: true },
          );
        previous = k;
        const top = g.points[`rock${k}`];
        while (
          Math.hypot(
            sim.players.get(id)!.x - top.x,
            sim.players.get(id)!.z - top.z,
          ) > 1.4 ||
          Math.abs(sim.players.get(id)!.y - top.y) > 1.2
        ) {
          yield* followPath(
            sim,
            id,
            [g.points[`rock${k}Foot`], g.points[`rock${k}Ramp`], top],
            { tol: 0.6, sprint: true },
          );
        }
        const pose = POSES[s().poses[k]];
        while (board.seen[k] === null) {
          const actions: import('../protocol').SimAction[] = [
            {
              type: 'arms',
              left: pose === 'left' || pose === 'arms' ? 'up' : 'down',
              right:
                pose === 'arms' ? 'up' : pose === 'point' ? 'point' : 'down',
            },
            { type: 'sit', on: pose === 'sit' },
          ];
          if (pose === 'three') actions.push({ type: 'signal', count: 3 });
          yield { ...lookAt(sim.players.get(id)!, g.points.plate), actions };
        }
        yield {
          actions: [
            { type: 'sit', on: false },
            { type: 'arms', left: 'down', right: 'down' },
            { type: 'signal', count: 0 },
          ],
        };
      }
    }
    return bots.map((id, i) => (i === 0 ? spotter(id) : field(id, i - 1)));
  },
});
