import { GOURD_COLORS, type PlayerState } from '../protocol';
import { definePuzzle, type DoorSolid, type Interactable, type PuzzleCtx } from '../puzzle-api';
import { collectReward, followPath, goTo, lookAt, pickUp, waitUntil, type Gen } from '../sim/bots';
import { localFrame } from '../sim/frame';
import { eyePos } from '../sim/interaction';
import type { Solid } from '../world/physics';
import type { Vec3 } from '../math/vec';
import { tagged } from './architecture';
import { inVolume, roomOccupants } from './mechanics';

/**
 * Golden Head blindfolded obstacle course (research S3-4, evidence 30). The course gate only lets in
 * someone wearing the Golden Head, which all but blinds them. Their guide walks the broad berm round
 * the outside, calling turns, steps and jumps; tall red privacy walls hide whole lanes from parts of
 * the berm, so the guide has to keep moving to keep the runner in sight. Three red finish buttons
 * wait on the far platform and only one is lit (for the guide's eyes). Anyone inside without the head
 * is walked straight back out to the start; taking the head off inside, or pressing the wrong finish
 * button, sends the head back to its pedestal and the runner back to the start.
 */
const ID = '17-golden-head-course';
export const COURSE = { hx: 8, hz: 6 };
export const BERM = { w: 1.2, h: 2.4 };
export const JUMP_BLOCK = { x0: -1, x1: 0.2, z0: -6, z1: -2.5, h: 0.7 };
export const PLATFORM = { x0: 4.1, x1: 8, z0: 0.6, z1: 6, h: 0.7 };
/** Finish podiums along the platform's east side (local z), buttons facing west. */
export const FINISH_Z = [1.8, 3.4, 5.0];
export const FINISH_PODIUM_X = 7.55;
export const HEAD_PEDESTAL = { x: -9.6, z: 9.4 };
export const START = { x: -6, z: 10.6 };

export interface CourseState {
  /** Which of the three finish buttons is the live one this attempt. */
  active: number;
  attempts: number;
  /** Players walked back to the start (rendered as a buzz and a puff at the gate). */
  ejections: number;
  gateOpen: boolean;
  runnerId: string | null;
  finishLive: boolean;
  solved: boolean;
}

const wearing = (ctx: PuzzleCtx, p: PlayerState) => {
  const it = p.carrying ? ctx.getItem(p.carrying) : undefined;
  return it?.kind === 'goldenHead' && it.owner === ID;
};

function newAttempt(s: CourseState, ctx: PuzzleCtx) {
  s.finishLive = false;
  s.active = s.attempts === 0 ? Math.floor(ctx.rand() * FINISH_Z.length)
    : (s.active + 1 + Math.floor(ctx.rand() * (FINISH_Z.length - 1))) % FINISH_Z.length;
  s.attempts++;
}
function canCall(ctx: PuzzleCtx, runner: PlayerState) {
  return inVolume(runner, ctx.geom.zones![2]) &&
    roomOccupants(ctx, 'p17:overlook').some(p => p.id !== runner.id && !p.ridingOn && !wearing(ctx, p));
}
function returnHead(ctx: PuzzleCtx) {
  const head = ctx.items().find((it) => it.owner === ID && it.kind === 'goldenHead');
  if (head) ctx.launchItem(head.id, localFrame(ctx.geom.frame).p(HEAD_PEDESTAL.x, 1.6, HEAD_PEDESTAL.z), { x: 0, y: 0, z: 0 });
}
function eject(s: CourseState, p: PlayerState, ctx: PuzzleCtx) {
  const at = localFrame(ctx.geom.frame).p(START.x + (s.ejections % 3) * 0.7 - 0.7, 0, START.z);
  p.ridingOn = null;
  Object.assign(p, { x: at.x, y: at.y, z: at.z, vy: 0, grounded: true });
  p.tp++;
  s.ejections++;
  ctx.sfx('buzz', at);
}

export const goldenHeadCourse = definePuzzle<CourseState>({
  id: ID,
  title: 'The Golden Head Blindfold Course',
  catalog: 17,
  anchorId: 'Plot_S3_A',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 2,
  build(frame) {
    const L = localFrame(frame);
    const { hx, hz } = COURSE;
    const b = BERM;
    const solids: Solid[] = [
      // Berm the guide walks on, with the start gate and exit gaps in its south side.
      tagged(L.box(0, -hz - b.w / 2, hx + b.w, b.w / 2, 0, b.h), 'p17:berm'),
      tagged(L.box(-hx - b.w / 2, 0, b.w / 2, hz, 0, b.h), 'p17:berm'),
      tagged(L.box(hx + b.w / 2, 0, b.w / 2, hz, 0, b.h), 'p17:berm'),
      tagged(L.box(-8.1, hz + b.w / 2, 1.1, b.w / 2, 0, b.h), 'p17:berm'),
      tagged(L.box(0, hz + b.w / 2, 5, b.w / 2, 0, b.h), 'p17:berm'),
      tagged(L.box(8.1, hz + b.w / 2, 1.1, b.w / 2, 0, b.h), 'p17:berm'),
      // Low rails on the berm's inner edge.
      tagged(L.box(0, -hz - 0.05, hx, 0.05, b.h, b.h + 0.9), 'p17:rail'),
      tagged(L.box(-hx - 0.05, 0, 0.05, hz, b.h, b.h + 0.9), 'p17:rail'),
      tagged(L.box(hx + 0.05, 0, 0.05, hz, b.h, b.h + 0.9), 'p17:rail'),
      // Outer railings (the east one leaves a landing for the ramp).
      tagged(L.box(0, -hz - b.w - 0.05, hx + b.w, 0.05, b.h, b.h + 0.9), 'p17:rail'),
      tagged(L.box(-hx - b.w - 0.05, 0, 0.05, hz + b.w, b.h, b.h + 0.9), 'p17:rail'),
      tagged(L.box(hx + b.w + 0.05, -2.1, 0.05, 5.1, b.h, b.h + 0.9), 'p17:rail'),
      { ...L.ramp(hx + b.w + 1.2, 0, 1.2, 4.6, 0, b.h), id: 'p17:ramp' },
      // Purple island between the lanes, hemmed by tall red privacy walls.
      tagged(L.box(0, 1.75, 3.9, 4.25, 0, 1.5), 'p17:island'),
      tagged(L.box(-4, 1.75, 0.1, 4.25, 0, 4.2), 'p17:privacy'),
      tagged(L.box(4, 1.75, 0.1, 4.25, 0, 4.2), 'p17:privacy'),
      tagged(L.box((JUMP_BLOCK.x0 + JUMP_BLOCK.x1) / 2, (JUMP_BLOCK.z0 + JUMP_BLOCK.z1) / 2, (JUMP_BLOCK.x1 - JUMP_BLOCK.x0) / 2, (JUMP_BLOCK.z1 - JUMP_BLOCK.z0) / 2, 0, JUMP_BLOCK.h), 'p17:block'),
      tagged(L.box((PLATFORM.x0 + PLATFORM.x1) / 2, (PLATFORM.z0 + PLATFORM.z1) / 2, (PLATFORM.x1 - PLATFORM.x0) / 2, (PLATFORM.z1 - PLATFORM.z0) / 2, 0, PLATFORM.h), 'p17:platform'),
      ...FINISH_Z.map((z) => tagged(L.box(FINISH_PODIUM_X, z, 0.28, 0.28, PLATFORM.h, PLATFORM.h + 0.95), 'p17:podium')),
      tagged(L.box(HEAD_PEDESTAL.x, HEAD_PEDESTAL.z, 0.35, 0.35, 0, 1.1), 'p17:pedestal'),
    ];
    const gate: DoorSolid = { ...L.box(-6, hz + b.w / 2, 1.0, b.w / 2, 0, b.h), id: 'p17:gate', enabled: true, onOpenResetAndRerandomize: true };
    const exit: DoorSolid = { ...L.box(6, hz + b.w / 2, 1.0, b.w / 2, 0, b.h), id: 'p17:exit', enabled: true, onOpenResetAndRerandomize: true };
    const interactables: Interactable[] = FINISH_Z.map((z, k) => ({ id: `p17:finish:${k}`, kind: 'button', verb: 'Press the finish button', ...L.p(FINISH_PODIUM_X - 0.3, PLATFORM.h + 1.05, z) }));
    // Runner route and, for each leg, a spot on the berm that can see it.
    const legs: Array<{ to: [number, number, number]; jump?: boolean; from: [number, number] }> = [
      { to: [-6, 0, 4.2], from: [-hx - 0.6, 3] },
      { to: [-6, 0, -4.2], from: [-hx - 0.6, -2] },
      { to: [-2.2, 0, -4.2], from: [-3, -hz - 0.6] },
      { to: [1.6, 0, -4.2], jump: true, from: [-1, -hz - 0.6] },
      { to: [6, 0, -4.2], from: [4, -hz - 0.6] },
      { to: [6, 0, -0.4], from: [hx + 0.6, -2] },
      { to: [6, PLATFORM.h, 2.4], jump: true, from: [hx + 0.6, 1] },
    ];
    const points: Record<string, Vec3> = {};
    legs.forEach((leg, i) => {
      points[`leg${i}`] = L.p(...leg.to);
      points[`watch${i}`] = L.p(leg.from[0], b.h, leg.from[1]);
      if (leg.jump) points[`jump${i}`] = L.p(0, 1, 0);
    });
    FINISH_Z.forEach((z, k) => {
      points[`finish${k}`] = L.p(6.6, PLATFORM.h, z);
      points[`finishLamp${k}`] = L.p(FINISH_PODIUM_X, PLATFORM.h + 1.55, z);
    });
    return {
      frame,
      interactables,
      doors: [gate, exit],
      zones: [
        { ...L.box(0, 0, hx - 0.05, hz - 0.05, -0.5, 3.2), id: 'p17:course' },
        { ...L.box(-6, hz + 1.2, 1.0, 1.4, -0.5, 3), id: 'p17:vestibule' },
        { ...L.box(6.05, 3.3, 1.95, 2.7, PLATFORM.h, 3.2), id: 'p17:platform' },
        // The marked east rail looks down onto all three lamps. Allow the guide to jump for a better view.
        { ...L.box(hx + b.w / 2, 2.7, b.w / 2, 3.2, b.h, b.h + 2.1), id: 'p17:overlook' },
      ],
      solids,
      spawns: [L.p(-4.5, 0, 12), L.p(-2.5, 0, 12.5), L.p(-6.5, 0, 13), L.p(-1, 0, 13)],
      dispense: L.p(6, 1, 8.6),
      points: {
        ...points,
        pedestal: L.p(HEAD_PEDESTAL.x, 1.45, HEAD_PEDESTAL.z),
        pedestalSpot: L.p(HEAD_PEDESTAL.x + 1.0, 0, HEAD_PEDESTAL.z),
        gateOut: L.p(-6, 0, 8.4),
        guideApproach: L.p(hx + b.w + 1.2, 0, START.z),
        rampFoot: L.p(hx + b.w + 1.2, 0, -5.6),
        rampTop: L.p(hx + b.w + 1.2, b.h, 4.0),
        bermEast: L.p(hx + 0.6, b.h, 4.0),
        bermNE: L.p(hx + 0.6, b.h, -hz - 0.6),
        bermNW: L.p(-hx - 0.6, b.h, -hz - 0.6),
        exitOut: L.p(6, 0, 9.2),
        light: L.p(0, 3.5, 6),
      },
    };
  },
  createState(ctx) {
    const L = localFrame(ctx.geom.frame);
    ctx.spawnItem({ kind: 'goldenHead', color: '#e3b22c', ...L.p(HEAD_PEDESTAL.x, 1.1 + 0.42, HEAD_PEDESTAL.z), resting: true, yaw: L.yaw(0) });
    const s: CourseState = { active: 0, attempts: 0, ejections: 0, gateOpen: false, runnerId: null, finishLive: false, solved: false };
    newAttempt(s, ctx);
    return s;
  },
  interact(s, ev, ctx) {
    if (!ev.target.id.startsWith('p17:finish:')) return false;
    if (s.solved) return true;
    const course = ctx.geom.zones![0];
    if (!wearing(ctx, ev.player) || !inVolume(ev.player, course) || !s.finishLive ||
        s.runnerId !== ev.player.id || !canCall(ctx, ev.player)) {
      ctx.sfx('clunk', ev.target);
      return true;
    }
    const k = Number(ev.target.id.split(':')[2]);
    // Clear the attempt before returning the head. Otherwise the loss check on the
    // next tick rolls a second time and can restore the answer just discarded.
    s.runnerId = null;
    returnHead(ctx);
    if (k === s.active) {
      s.solved = true;
      s.finishLive = false;
      ctx.sfx('chime', ev.target);
      ctx.dispenseReward(ctx.geom.dispense);
      return true;
    }
    // Wrong button: head home, runner home, new live button.
    eject(s, ev.player, ctx);
    newAttempt(s, ctx);
    return true;
  },
  tick(s, ctx) {
    const [course, vestibule] = ctx.geom.zones!;
    const inside = (p: PlayerState) => inVolume(p, { ...course, y1: course.y1 + 12 });
    if (!s.solved) {
      // The wearer cannot throw the head out, hand it to another runner, or disconnect to avoid reset.
      const previous = ctx.players.find((p) => p.id === s.runnerId);
      if (s.runnerId && (!previous || !wearing(ctx, previous))) {
        returnHead(ctx);
        if (previous && inside(previous)) eject(s, previous, ctx);
        s.runnerId = null;
        newAttempt(s, ctx);
      }
      for (const p of ctx.players) if (inside(p) && !wearing(ctx, p) && !ctx.exploration) eject(s, p, ctx);
      const runner = ctx.players.find((p) => inside(p) && wearing(ctx, p));
      s.runnerId = runner?.id ?? null;
      const live = !!runner && canCall(ctx, runner);
      if (s.finishLive && !live) newAttempt(s, ctx);
      if (live && !s.finishLive) ctx.sfx('clunk', ctx.geom.points.finishLamp1);
      s.finishLive = live;
      // A head lying loose in the course goes home.
      const head = ctx.items().find((it) => it.owner === ID && it.kind === 'goldenHead');
      if (head && !head.carriedBy && inVolume(head, { ...course, y0: course.y0 - 1 })) {
        returnHead(ctx);
        newAttempt(s, ctx);
      }
    }
    const inGate = ctx.players.filter((p) => inVolume(p, vestibule));
    s.gateOpen = !s.solved && inGate.length > 0 && inGate.every((p) => wearing(ctx, p));
  },
  syncGeometry(s, g) {
    for (const d of g.doors ?? []) d.enabled = d.id === 'p17:gate' ? !s.gateOpen : !s.solved;
    for (const button of g.interactables) button.enabled = !s.solved;
  },
  restoreSolved(s) { s.solved = true; },
  openExploration(_s, g) { for (const door of g.doors ?? []) door.enabled = false; },
  isSolved: (s) => s.solved,
  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as CourseState;
    const runnerId = bots[0],
      guideId = bots[1];
    board.call = null;
    board.reached = -1;
    const legCount = Object.keys(g.points).filter((k) => /^leg\d+$/.test(k)).length;
    const sees = (guide: PlayerState, runner: PlayerState) => !sim.physics.segmentBlocked(eyePos(guide), { x: runner.x, y: runner.y + 1.3, z: runner.z });
    function* guide(id: string): Gen {
      for (const p of [g.points.guideApproach, g.points.rampFoot, g.points.rampTop, g.points.bermEast]) yield* goTo(sim, id, p.x, p.z, { tol: 0.35 });
      yield* waitUntil(sim, () => board.inside === true);
      for (let i = 0; i <= legCount; i++) {
        const finish = i === legCount;
        const watch = finish ? g.points[`watch${legCount - 1}`] : g.points[`watch${i}`];
        // Walk the berm (round the corners) to a spot that can actually see the runner.
        yield* bermTo(id, watch);
        const runner = sim.players.get(runnerId)!;
        yield* waitUntil(sim, () => sees(sim.players.get(id)!, runner), 10);
        yield { ...lookAt(sim.players.get(id)!, runner) };
        if (!sees(sim.players.get(id)!, runner)) {
          i--;
          continue;
        }
        if (finish) {
          // Look over the berm rail before reading the lamps. Seeing the runner alone isn't enough.
          while (!s().finishLive || !FINISH_Z.every((_, k) => !sim.physics.segmentBlocked(eyePos(sim.players.get(id)!), g.points[`finishLamp${k}`])))
            yield { ...lookAt(sim.players.get(id)!, g.points.finishLamp1), jump: sim.players.get(id)!.grounded };
          board.call = { i, to: g.points[`finish${s().active}`], press: `p17:finish:${s().active}` };
          yield* waitUntil(sim, () => s().solved, 20);
          break;
        }
        board.call = { i, to: g.points[`leg${i}`], jump: !!g.points[`jump${i}`] };
        yield* waitUntil(sim, () => board.reached >= i, 30);
      }
    }
    const bermRing = () => [g.points.bermEast, g.points.bermNE, g.points.bermNW];
    function* bermTo(id: string, to: Vec3): Gen {
      const me = sim.players.get(id)!;
      // Corner waypoints keep the guide on the berm (east -> north -> west, or back).
      const [east, ne, nw] = bermRing();
      const side = (p: { x: number; z: number }) => {
        const l = { x: p.x - g.frame.x, z: p.z - g.frame.z };
        const c = Math.cos(-g.frame.yaw),
          sn = Math.sin(-g.frame.yaw);
        const lx = l.x * c + l.z * sn,
          lz = -l.x * sn + l.z * c;
        return lx > COURSE.hx - 0.2 ? 0 : lx < -COURSE.hx + 0.2 ? 2 : lz < -COURSE.hz + 0.2 ? 1 : 1;
      };
      const a = side(me),
        b = side(to);
      const path: Vec3[] = [];
      if (a < b) for (let k = a; k < b; k++) path.push(k === 0 ? ne : nw);
      else for (let k = a; k > b; k--) path.push(k === 2 ? nw : ne);
      void east;
      // The berm is narrow: hit every corner squarely rather than cutting across.
      for (const p of [...path, to]) yield* goTo(sim, id, p.x, p.z, { tol: 0.3 });
    }
    function* runner(id: string): Gen {
      yield* goTo(sim, id, g.points.pedestalSpot.x, g.points.pedestalSpot.z, { tol: 0.4 });
      const head = [...sim.items.values()].find((it) => it.owner === ID && it.kind === 'goldenHead')!;
      yield* pickUp(sim, id, head.id);
      yield* goTo(sim, id, g.points.gateOut.x, g.points.gateOut.z, { tol: 0.3 });
      // Through the gate, then nothing but the guide's voice.
      yield* goTo(sim, id, g.points.leg0.x, g.points.leg0.z, { tol: 0.5, timeout: 8 });
      board.inside = true;
      let done = -1;
      while (!s().solved) {
        const call = board.call as { i: number; to: Vec3; jump?: boolean; press?: string } | null;
        if (!call || call.i <= done) {
          yield {};
          continue;
        }
        const me = sim.players.get(id)!;
        const dx = call.to.x - me.x,
          dz = call.to.z - me.z,
          d = Math.hypot(dx, dz);
        if (call.press) {
          const btn = sim.interactable(call.press)!;
          if (d > 0.4) yield { moveX: dx / d, moveZ: dz / d, ...lookAt(me, btn) };
          else yield { ...lookAt(me, btn), actions: [{ type: 'interact', target: call.press }] };
          continue;
        }
        if (d < 0.45) {
          done = call.i;
          board.reached = call.i;
          continue;
        }
        yield { moveX: dx / d, moveZ: dz / d, jump: !!call.jump && me.grounded, yaw: Math.atan2(-dx, -dz) };
      }
      yield* followPath(sim, id, [g.points.exitOut], { tol: 0.6 });
      yield* collectReward(sim, id, ID);
    }
    return bots.map((bid, i) => (i === 0 ? runner(bid) : i === 1 ? guide(bid) : (function* (): Gen {})()));
  },
});
