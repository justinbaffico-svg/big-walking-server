import { rotateY, unrotateY } from '../math/vec';
import { GOURD_COLORS, type ItemState } from '../protocol';
import { definePuzzle, type PuzzleCtx } from '../puzzle-api';
import {
  collectReward,
  followPath,
  goTo,
  lookAt,
  pickUp,
  placeInto,
  waitUntil,
  type Gen,
} from '../sim/bots';
import { localFrame } from '../sim/frame';
import { canHandOver, handsPos } from '../sim/interaction';
import type { BoxSolid, Solid } from '../world/physics';

/**
 * Puzzle 07 — The Split-Path Yellow Labyrinth & Ticking Timer (ref: bigwalk_gameplay_gif_09).
 *
 * Saffron floors, high terracotta walls. A thick central spine splits the maze into a Left Track and a
 * Right Track; its top is a catwalk reached by a ramp round the back. A ticking timer sits on a
 * pedestal just inside the Left Track — its 25-second fuse lights the moment it's picked up, and it
 * fizzles back to the pedestal if it runs out or leaves the maze.
 *
 * Two red gate blocks seal the Left Track. They only sink into the floor while someone stands on the
 * matching pressure plate up on the catwalk, so a spotter walks the roof calling the turns. The Left
 * Track dead-ends at a waist-high window through the spine; hand the timer through to the Right Track
 * crew, who sprint it back out to the green receiver pot by their door.
 */

export const MAZE = {
  hx: 8,
  hz: 7,
  wallH: 3.2,
  spineHx: 0.8,
  spineTop: 3.4,
  windowZ: -5.25,
  windowHalf: 0.8,
  /** True waist height: below hand height (1.25 m) and a carried timer (1.52 m), so you see and toss through. */
  sillY: 1.15,
  /**
   * Low enough that no standing or jumping body fits through (a jump clears the sill at y >= 0.7 with a
   * 2.2 m body, so the lintel must sit below 2.9 m), yet well above the 1.98 m first-person eye.
   */
  lintelY: 2.6,
  fuse: 25,
  gateSpeed: 2.5,
};

/** Lane walls as [x0, x1, z] segments (thin), local frame. */
export const LANE_WALLS: Array<[number, number, number]> = [
  [-8, -3, 3.5],
  [-5.8, -MAZE.spineHx, 0],
  [-8, -3, -3.5],
  [3, 8, 3.5],
  [MAZE.spineHx, 5.8, 0],
  [3, 8, -3.5],
];
/** The two sinking gate blocks (left track), [x0, x1, z]. */
export const GATES: Array<[number, number, number]> = [
  [-3, -MAZE.spineHx, 3.5],
  [-3, -MAZE.spineHx, -3.5],
];
export const DOORS = { left: [-7.4, -5.4], right: [5.4, 7.4] } as const;
export const PEDESTAL = { x: -4.6, z: 5.25, h: 0.9 };
export const POT = { x: 4.6, z: 5.25, h: 0.8 };
/** Catwalk pressure plates on the spine (local z). */
export const PLATES = [5.0, -2.0];

export interface MazeState {
  timerId: string;
  nextTick: number;
  lastCarrier: string | null;
  lastTimer: { x: number; y: number; z: number } | null;
  passedWindow: boolean;
  firstCarrier: string | null;
  /** 0 = gate raised (blocking) … 1 = sunk into the floor. */
  gates: number[];
  plates: boolean[];
  /** wiring[gate] = which catwalk plate sinks that gate (shuffled each game — watch and learn). */
  wiring: number[];
  attempt: number;
  fizzleAt: number;
  solved: boolean;
}

const ID = '07-yellow-maze-handoff';

function wallBox(
  L: ReturnType<typeof localFrame>,
  x0: number,
  x1: number,
  z: number,
  h: number,
  id?: string,
): BoxSolid {
  const b = L.box((x0 + x1) / 2, z, (x1 - x0) / 2, 0.15, -0.5, h);
  if (id) b.id = id;
  return b;
}

function inMaze(ctx: PuzzleCtx, it: ItemState): boolean {
  const f = ctx.geom.frame;
  const l = unrotateY(it.x - f.x, it.z - f.z, f.yaw);
  return Math.abs(l.x) <= MAZE.hx + 0.2 && Math.abs(l.z) <= MAZE.hz + 0.2;
}

function resetTimer(state: MazeState, ctx: PuzzleCtx): void {
  const it = ctx.getItem(state.timerId);
  if (!it) return;
  ctx.launchItem(
    it.id,
    { ...ctx.geom.points.pedestalTop, y: ctx.geom.points.pedestalTop.y + 0.4 },
    { x: 0, y: 0, z: 0 },
  );
  it.fuseEnd = null;
  state.attempt++;
  state.passedWindow = false;
  state.firstCarrier = null;
  state.lastTimer = null;
  state.lastCarrier = null;
  state.fizzleAt = ctx.time;
  ctx.sfx('hiss', it);
}

export const yellowMazeHandoff = definePuzzle<MazeState>({
  id: ID,
  title: 'The Yellow Labyrinth',
  catalog: 7,
  anchorId: 'Plot_S1_C',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 4,

  build(frame) {
    const L = localFrame(frame);
    const {
      hx,
      hz,
      wallH,
      spineHx,
      spineTop,
      windowZ,
      windowHalf,
      sillY,
      lintelY,
    } = MAZE;
    const wz0 = windowZ - windowHalf;
    const wz1 = windowZ + windowHalf;
    const solids: Solid[] = [
      // Outer walls with a door into each track
      wallBox(L, -hx - 0.15, hx + 0.15, -hz, wallH),
      L.box(-hx, 0, 0.15, hz + 0.15, -0.5, wallH),
      L.box(hx, 0, 0.15, hz + 0.15, -0.5, wallH),
      wallBox(L, -hx, DOORS.left[0], hz, wallH),
      wallBox(L, DOORS.left[1], DOORS.right[0], hz, wallH),
      wallBox(L, DOORS.right[1], hx, hz, wallH),
      // The thick spine (catwalk) with the waist-high window notch near the back
      L.box(0, (wz1 + hz) / 2, spineHx, (hz - wz1) / 2, -0.5, spineTop),
      L.box(0, (-hz + wz0) / 2, spineHx, (wz0 + hz) / 2, -0.5, spineTop),
      L.box(0, windowZ, spineHx, windowHalf, lintelY, spineTop),
      L.box(0, windowZ, 0.15, windowHalf, -0.5, sillY),
      // Catwalk ramp round the back
      L.ramp(0, -hz - 4.6, spineHx, 4.6, -0.6, spineTop),
      ...LANE_WALLS.map(([x0, x1, z]) => wallBox(L, x0, x1, z, wallH)),
      ...GATES.map(([x0, x1, z], k) =>
        wallBox(L, x0, x1, z, wallH, `p07:gate:${k}`),
      ),
      L.cyl(PEDESTAL.x, PEDESTAL.z, 0.32, 0, PEDESTAL.h),
      L.cyl(POT.x, POT.z, 0.5, 0, POT.h),
    ];
    solids.slice(1, 6).forEach((s, k) => {
      if (s.kind === 'box') {
        s.y1 = frame.y + 8.4;
        s.id = `p07:outer:${k + 1}`;
      }
    });
    for (const side of [-1, 1])
      solids.push({
        ...L.box(
          (side * (hx + spineHx)) / 2,
          -hz,
          (hx - spineHx) / 2,
          0.15,
          wallH,
          8.4,
        ),
        id: `p07:outer:back:${side}`,
      });
    return {
      frame,
      interactables: [
        {
          id: 'p07:pot',
          kind: 'socket',
          accepts: ['timer'],
          verb: 'Slam the timer in!',
          reach: 0.3,
          ...L.p(POT.x, POT.h + 0.25, POT.z),
        },
      ],
      solids,
      spawns: [
        L.p(-6.4, 0, 10),
        L.p(-2, 0, 10.6),
        L.p(6.4, 0, 10),
        L.p(2, 0, 10.6),
      ],
      dispense: L.p(POT.x, POT.h + 0.5, POT.z),
      points: {
        pedestalTop: L.p(PEDESTAL.x, PEDESTAL.h + 0.3, PEDESTAL.z),
        plate0: L.p(0, spineTop, PLATES[0]),
        plate1: L.p(0, spineTop, PLATES[1]),
        gate0: L.p((GATES[0][0] + GATES[0][1]) / 2, 1, GATES[0][2]),
        gate1: L.p((GATES[1][0] + GATES[1][1]) / 2, 1, GATES[1][2]),
        rampFoot: L.p(0, 0, -hz - 10),
        windowL: L.p(-0.62, 0, windowZ),
        windowR: L.p(0.62, 0, windowZ),
        window: L.p(0, (sillY + lintelY) / 2, windowZ),
        lamp: L.p(0, wallH + 1.2, 0),
      },
    };
  },

  createState(ctx) {
    const top = ctx.geom.points.pedestalTop;
    const timer = ctx.spawnItem({
      kind: 'timer',
      color: '#e6b422',
      x: top.x,
      y: top.y + 0.2,
      z: top.z,
      fuseEnd: null,
      fuseTotal: MAZE.fuse,
    });
    return {
      nextTick: 0,
      lastTimer: null,
      lastCarrier: null,
      passedWindow: false,
      firstCarrier: null,
      timerId: timer.id,
      gates: [0, 0],
      plates: [false, false],
      wiring: ctx.rand() < 0.5 ? [0, 1] : [1, 0],
      attempt: 0,
      fizzleAt: -10,
      solved: false,
    };
  },

  interact(state, ev, ctx) {
    if (ev.target.id !== 'p07:pot') return false;
    const it = ev.carried;
    if (
      state.solved ||
      it?.id !== state.timerId ||
      !state.passedWindow ||
      state.firstCarrier === ev.player.id
    )
      return true;
    if (it.fuseEnd == null || ctx.time >= it.fuseEnd) {
      ctx.sfx('buzz', ev.target);
      return true;
    }
    ctx.socketItem(it.id, ev.target.id, {
      x: ev.target.x,
      y: ev.target.y + 0.1,
      z: ev.target.z,
    });
    it.fuseEnd = null;
    state.solved = true;
    ctx.sfx('chime', ev.target);
    ctx.dispenseReward(ctx.geom.dispense, {
      vel: { ...rotateY(0, 1.6, ctx.geom.frame.yaw), y: 5.5 },
    });
    return true;
  },

  tick(state, ctx) {
    const g = ctx.geom;
    for (let k = 0; k < 2; k++) {
      const p = g.points[`plate${k}`];
      state.plates[k] = ctx.playersNear(p.x, p.y, p.z, 0.75, 0.6).length > 0;
    }
    for (let k = 0; k < 2; k++) {
      const target = state.plates[state.wiring[k]] || state.solved ? 1 : 0;
      const before = state.gates[k];
      const step = MAZE.gateSpeed * ctx.dt;
      state.gates[k] =
        target > before
          ? Math.min(1, before + step)
          : target < before
            ? Math.max(0, before - step)
            : before;
      if (
        state.gates[k] !== before &&
        (state.gates[k] === 0 || state.gates[k] === 1)
      )
        ctx.sfx('clunk', g.points[`gate${k}`]);
    }
    if (state.solved) return;
    const it = ctx.getItem(state.timerId);
    if (!it || it.socket) return;
    if (it.carriedBy && it.fuseEnd == null) {
      it.fuseEnd = ctx.time + MAZE.fuse;
      it.fuseTotal = MAZE.fuse;
      state.firstCarrier = it.carriedBy;
      ctx.sfx('ratchet', it);
    }
    if (it.fuseEnd != null && ctx.time >= state.nextTick) {
      ctx.sfx('tick', it);
      state.nextTick = ctx.time + 1;
    }
    // The held model can reach through the window while its owner stays
    // on the same side. Use the handoff's body-to-body segment for carriers
    // and track the actual timer in flight, independent of camera pitch.
    const carrier = it.carriedBy ? ctx.players.find((p) => p.id === it.carriedBy) : undefined;
    const at = carrier ?? it;
    const f = ctx.geom.frame,
      now = unrotateY(at.x - f.x, at.z - f.z, f.yaw),
      height = (carrier ? handsPos(carrier).y : it.y) - f.y,
      prev = state.lastTimer;
    if (prev && prev.x < 0 && now.x >= 0 && it.fuseEnd != null) {
      const t = -prev.x / (now.x - prev.x),
        z = prev.z + (now.z - prev.z) * t,
        y = prev.y + (height - prev.y) * t;
      if (
        (!it.carriedBy || it.carriedBy !== state.lastCarrier) &&
        Math.abs(z - MAZE.windowZ) <= MAZE.windowHalf &&
        y > MAZE.sillY &&
        y < MAZE.lintelY
      )
        state.passedWindow = true;
      else {
        resetTimer(state, ctx);
        return;
      }
    }
    state.lastTimer = { x: now.x, y: height, z: now.z };
    state.lastCarrier = it.carriedBy;
    if (
      (it.fuseEnd != null &&
        (ctx.time >= it.fuseEnd || (!it.carriedBy && !it.thrownBy))) ||
      !inMaze(ctx, it)
    )
      resetTimer(state, ctx);
  },

  syncGeometry(state, geom) {
    for (const s of geom.solids) {
      if (s.id?.startsWith('p07:gate:'))
        s.enabled = state.gates[Number(s.id.split(':')[2])] < 0.6;
    }
  },

  restoreSolved(s) { s.solved = true; },
  openExploration(_s, g) {
    for (const gate of g.solids) if (gate.id?.startsWith('p07:gate:')) gate.enabled = false;
  },
  isSolved: (s) => s.solved,

  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom;
    const L = localFrame(g.frame);
    const state = () => puzzle.state as MazeState;
    const [runner, spotter, third, extra] = bots;
    const catcher = third ?? spotter;
    const P = (x: number, z: number) => L.p(x, 0, z);
    board.stage = 0;
    board.spotterOn = -1;
    board.catcherReady = false;

    const leftPath = [P(-6.4, 9.5), P(-6.4, 5.3)];
    const toGate0 = [P(-1.9, 5.25)];
    const gate0ToGate1 = [
      P(-1.9, 1.75),
      P(-6.9, 1.75),
      P(-6.9, -1.75),
      P(-1.9, -1.75),
    ];
    const toWindowL = [P(-1.9, -5.25), g.points.windowL];
    const rightIn = [
      P(6.4, 9.5),
      P(6.4, 5.25),
      P(1.9, 5.25),
      P(1.9, 1.75),
      P(6.9, 1.75),
      P(6.9, -1.75),
      P(1.9, -1.75),
      P(1.9, -5.25),
      g.points.windowR,
    ];
    const rightOut = [
      P(1.9, -5.25),
      P(1.9, -1.75),
      P(6.9, -1.75),
      P(6.9, 1.75),
      P(1.9, 1.75),
      P(1.9, 5.25),
      P(3.2, 5.25),
    ];
    const solved = () => state().solved;

    function* handOver(id: string, to: string): Gen<boolean> {
      for (let i = 0; i < 60; i++) {
        const me = sim.players.get(id)!;
        const other = sim.players.get(to)!;
        if (!me.carrying) return true;
        if (canHandOver(me, other) && !other.carrying)
          yield {
            ...lookAt(me, sim.handsOf(other)),
            actions: [{ type: 'interact', target: `player:${to}` }],
          };
        else yield { ...lookAt(me, sim.handsOf(other)) };
      }
      return !sim.players.get(id)!.carrying;
    }

    function* runLeft(id: string): Gen {
      yield* followPath(sim, id, leftPath);
      while (!solved()) {
        board.stage = 0;
        yield* waitUntil(
          sim,
          () => board.wiring && board.spotterOn === board.wiring[0] && (bots.length === 2 || board.catcherReady),
          120,
        );
        const attempt = state().attempt;
        const lost = () => state().attempt !== attempt;
        if (!(yield* pickUp(sim, id, state().timerId))) continue;
        yield* followPath(sim, id, toGate0, { sprint: true });
        yield* waitUntil(sim, () => state().gates[0] >= 0.99 || lost(), 20);
        if (lost()) continue;
        yield* followPath(sim, id, gate0ToGate1.slice(0, 1), { sprint: true });
        board.stage = 1;
        yield* followPath(sim, id, gate0ToGate1.slice(1), { sprint: true });
        yield* waitUntil(sim, () => state().gates[1] >= 0.99 || lost(), 20);
        if (lost()) continue;
        yield* followPath(sim, id, toWindowL, { sprint: true, tol: 0.25 });
        board.stage = 2;
        yield* handOver(id, catcher);
        yield* waitUntil(sim, () => solved() || lost(), 40);
        if (!solved())
          yield* followPath(sim, id, [
            P(-1.9, -5.25),
            P(-1.9, -1.75),
            P(-6.9, -1.75),
            P(-6.9, 1.75),
            P(-1.9, 1.75),
            P(-1.9, 5.25),
            P(-4.6, 4.2),
          ]);
      }
    }

    function* spot(id: string): Gen {
      // Round the outside of the maze to the ramp at the back, then up onto the catwalk.
      yield* followPath(sim, id, [
        L.p(-10.5, 0, 9),
        L.p(-10.5, 0, -MAZE.hz - 9),
        g.points.rampFoot,
        L.p(0, 0, -MAZE.hz - 0.5),
      ]);
      // Test a plate and watch the two physical gate blocks before the fuse is lit.
      yield* goTo(sim, id, g.points.plate0.x, g.points.plate0.z, { tol: 0.25 });
      yield* waitUntil(sim, () => state().gates.some((v) => v > 0.9));
      board.wiring = state().gates[0] > 0.9 ? [0, 1] : [1, 0];
      while (!solved()) {
        if (bots.length === 2 && board.stage >= 2) {
          // The catwalk spotter drops into the right lane to become the catcher.
          for (const intent of goTo(sim, id, P(1.9, MAZE.windowZ).x, P(1.9, MAZE.windowZ).z, { tol: 0.25, sprint: true })) {
            if (sim.players.get(id)!.carrying) break;
            yield { ...intent, pitch: 0 };
          }
          yield* catchAndRun(id, true);
          return;
        }
        // The spotter has watched which plate drops which gate.
        const gate = board.stage >= 1 ? 1 : 0;
        const want = board.wiring[gate];
        const plate = g.points[`plate${want}`];
        yield* goTo(sim, id, plate.x, plate.z, { tol: 0.3 });
        board.spotterOn = want;
        // "Left at the next corner… gate's dropping… go go go!"
        while (!solved() && (board.stage >= 1 ? 1 : 0) === gate && !(bots.length === 2 && board.stage >= 2)) {
          const me = sim.players.get(id)!;
          const r = sim.players.get(runner);
          yield r ? lookAt(me, { x: r.x, y: r.y + 1, z: r.z }) : {};
        }
        board.spotterOn = -1;
      }
    }

    function* catchAndRun(id: string, alreadyInside = false): Gen {
      if (!alreadyInside) yield* followPath(sim, id, rightIn, { tol: 0.25 });
      while (!solved()) {
        const me = sim.players.get(id)!;
        if (me.carrying === state().timerId) {
          yield { pitch: 0 };
          board.catcherReady = false;
          yield* followPath(sim, id, rightOut, { sprint: true });
          yield* placeInto(sim, id, 'p07:pot', 1.0);
          if (!solved())
            yield* followPath(sim, id, rightIn.slice(2), { tol: 0.25 });
          continue;
        }
        const w = g.points.windowR;
        if (Math.hypot(me.x - w.x, me.z - w.z) > 0.4) {
          for (const intent of goTo(sim, id, w.x, w.z, { tol: 0.25 })) {
            if (me.carrying) break;
            yield { ...intent, pitch: 0 };
          }
        }
        if (me.carrying) continue;
        board.catcherReady = true;
        const r = sim.players.get(runner);
        yield r ? lookAt(me, sim.handsOf(r)) : {};
      }
      board.catcherReady = false;
      yield* collectReward(sim, id, ID);
    }

    function* standBy(id: string): Gen {
      yield* goTo(sim, id, L.p(4, 0, 10.5).x, L.p(4, 0, 10.5).z, { tol: 0.8 });
      yield* waitUntil(sim, solved);
    }

    const tasks: Gen[] = [runLeft(runner)];
    if (spotter) tasks.push(spot(spotter));
    if (third) tasks.push(catchAndRun(third));
    if (extra) tasks.push(standBy(extra));
    return tasks;
  },
});
