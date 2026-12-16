import { rotateY, unrotateY, type Vec3 } from '../math/vec';
import { GOURD_COLORS } from '../protocol';
import { definePuzzle, type Interactable, type PuzzleCtx } from '../puzzle-api';
import {
  collectReward,
  followPath,
  goTo,
  interactWith,
  pickUp,
  placeInto,
  waitUntil,
  type Gen,
} from '../sim/bots';
import { localFrame, type LocalFrame } from '../sim/frame';
import { trainField } from '../world/anchors';
import { terrainHeight, type AnchorFrame } from '../world/terrain';
import type { Solid } from '../world/physics';

/** Puzzle 08: launcher crew fire the tomato timer into a downrange field. A chaser
 * catches it, returns to the elevated platform and throws it up to another player.
 * The platform receiver requires the actual fire -> field catch -> throw -> catch lineage. */

export const CANNON = {
  /** Barrel pivot, station-local. */
  platformY: 4,
  pivot: { x: 0, y: 5.05, z: -5.4 },
  barrel: 1.45,
  steps: 5,
  /** Lateral spacing (m) between yaw-wheel landing columns at the far platform. */
  spread: 3,
  /** Range spacing (m) between elevation-wheel landing rows. */
  rangeStep: 7,
  fuse: 18,
  gravity: 18,
  gondolaSeconds: 6,
};

export const FAR = {
  half: 6,
  depth: 4,
  top: 0.6,
  netR: 1.3,
  netX: [-3, 0, 3],
  potZ: -3,
};

export interface CannonState {
  timerId: string;
  yaw: number;
  pitch: number;
  /** Which elevation step lands on the net row (the barrel's pressure varies per game). */
  sweet: number;
  loaded: boolean;
  firedAt: number;
  flight: {
    t0: number;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
  } | null;
  attempt: number;
  netted: number;
  solved: boolean;
  solvedAt: number;
  rewarded: boolean;
  firedBy: string | null;
  fieldCarrier: string | null;
  returnedBy: string | null;
  returnCaughtBy: string | null;
  nextTick: number;
}

const ID = '08-train-cannon-catch';

/** Frame of the far platform (same orientation as the station, origin at platform B). */
export function farFrame(stationYaw: number): LocalFrame {
  const { x, z } = trainField(stationYaw);
  const frame: AnchorFrame = {
    def: {
      id: 'field',
      puzzleId: ID,
      catalog: 8,
      sector: 1,
      x,
      z,
      yaw: stationYaw,
      padRadius: 7,
    },
    x,
    y: terrainHeight(x, z),
    z,
    yaw: stationYaw,
  };
  return localFrame(frame);
}

/** Muzzle speed and the five elevation angles, solved so each step lands one range row further. */
export function ballistics(
  frame: AnchorFrame,
  sweet: number,
): { speed: number; yaws: number[]; pitches: number[]; range: number } {
  const B = farFrame(frame.yaw);
  const L = localFrame(frame);
  const pivot = L.p(CANNON.pivot.x, CANNON.pivot.y, CANNON.pivot.z);
  // Aim for the middle of the nets' catch band.
  const net = B.p(0, FAR.top + 0.6, 0);
  const range = Math.hypot(net.x - pivot.x, net.z - pivot.z);
  const dh = net.y - pivot.y;
  const g = CANNON.gravity;
  // Lobbed mortar arcs: every elevation is above 45 degrees, so cranking the wheel up shortens the shot.
  const maxRange = range + 3 * CANNON.rangeStep;
  const speed = Math.sqrt(g * (maxRange + 4));
  /** Horizontal distance from the pivot where a shot at elevation th comes down through the net height. */
  const rangeAt = (th: number) => {
    const bx = CANNON.barrel * Math.cos(th);
    const by = CANNON.barrel * Math.sin(th);
    const vy = speed * Math.sin(th);
    const t = (vy + Math.sqrt(Math.max(0, vy * vy - 2 * g * (dh - by)))) / g;
    return bx + speed * Math.cos(th) * t;
  };
  const pitches: number[] = [];
  for (let j = 0; j < CANNON.steps; j++) {
    const want = range + (sweet - j) * CANNON.rangeStep;
    let lo = Math.PI / 4 + 0.02;
    let hi = 1.4;
    for (let it = 0; it < 40; it++) {
      const mid = (lo + hi) / 2;
      if (rangeAt(mid) > want) lo = mid;
      else hi = mid;
    }
    pitches.push((lo + hi) / 2);
  }
  const mid = (CANNON.steps - 1) / 2;
  const delta = unrotateY(net.x - pivot.x, net.z - pivot.z, frame.yaw);
  const baseYaw = Math.atan2(delta.x, -delta.z);
  const yaws = Array.from(
    { length: CANNON.steps },
    (_, i) => baseYaw + Math.atan(((i - mid) * CANNON.spread) / range),
  );
  return { speed, yaws, pitches, range };
}

/** Local barrel direction for the current wheel settings. */
export function barrelDir(yaw: number, pitch: number): Vec3 {
  return {
    x: Math.sin(yaw) * Math.cos(pitch),
    y: Math.sin(pitch),
    z: -Math.cos(yaw) * Math.cos(pitch),
  };
}

function resetTimer(state: CannonState, ctx: PuzzleCtx): void {
  const it = ctx.getItem(state.timerId);
  if (!it) return;
  ctx.launchItem(
    it.id,
    { ...ctx.geom.points.rack, y: ctx.geom.points.rack.y + 0.5 },
    { x: 0, y: 0, z: 0 },
  );
  it.fuseEnd = null;
  state.flight = null;
  state.loaded = false;
  state.attempt++;
  state.fieldCarrier = null;
  state.returnedBy = null;
  state.returnCaughtBy = null;
  state.firedBy = null;
  ctx.sfx('hiss', it);
}

export const trainCannonCatch = definePuzzle<CannonState>({
  id: ID,
  title: 'The Monorail Cannon',
  catalog: 8,
  anchorId: 'Plot_S1_D',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 4,

  build(frame) {
    const L = localFrame(frame);
    const B = farFrame(frame.yaw);
    const fbox = (
      x: number,
      z: number,
      hx: number,
      hz: number,
      y0: number,
      y1: number,
    ): Solid => B.box(x, z, hx, hz, y0, y1);
    const pv = CANNON.pivot;
    const solids: Solid[] = [
      // Station platform with steps at the back
      L.box(0, -2.6, 4, 3.6, 3.7, 4),
      ...Array.from({ length: 12 }, (_, i) =>
        L.box(0, 7.6 - i * 0.55, 1.6, 0.3, 0, (i + 1) / 3),
      ),

      // Cannon turret, bench, canopy posts
      L.cyl(pv.x, pv.z, 0.55, 4, 4.75),
      L.box(-2.6, -1.2, 1.2, 0.3, 4, 4.45),
      L.cyl(-3.9, 0.6, 0.08, 4, 7.2),
      L.cyl(-1.3, 0.6, 0.08, 4, 7.2),
      L.cyl(-3.0, -2.6, 0.32, 4, 4.55),
      // Far platform with a step on each side, and the receiver pot
      fbox(0, 0, FAR.half, FAR.depth, -0.6, FAR.top),
      fbox(-FAR.half - 0.35, 0, 0.35, 2, -0.6, FAR.top / 2),
      fbox(FAR.half + 0.35, 0, 0.35, 2, -0.6, FAR.top / 2),
      fbox(0, -FAR.depth - 0.35, 2, 0.35, -0.6, FAR.top / 2),
      L.cyl(-2, -3, 0.5, 4, 4.75),
    ];
    const interactables: Interactable[] = [
      {
        id: 'p08:breech',
        kind: 'socket',
        accepts: ['timer'],
        verb: 'Load the cannon',
        reach: 0.3,
        ...L.p(pv.x, 4.95, pv.z + 0.75),
      },
      {
        id: 'p08:yaw',
        kind: 'dial',
        verb: 'Turn the yaw wheel',
        reach: 0.2,
        ...L.p(-1.15, 4.75, pv.z + 0.35),
      },
      {
        id: 'p08:pitch',
        kind: 'dial',
        verb: 'Turn the elevation wheel',
        reach: 0.2,
        ...L.p(1.15, 4.75, pv.z + 0.35),
      },
      {
        id: 'p08:fire',
        kind: 'button',
        verb: 'Stamp the fire plunger',
        reach: 0.2,
        ...L.p(2.1, 4.65, pv.z + 1.2),
      },
      {
        id: 'p08:pot',
        kind: 'socket',
        accepts: ['timer'],
        verb: 'Slam the timer in!',
        reach: 0.3,
        ...L.p(-2, 5, -3),
      },
    ];
    return {
      frame,
      interactables,
      solids,
      spawns: [
        L.p(-2, 0, 4.2),
        L.p(0, 0, 4.8),
        L.p(2, 0, 4.2),
        L.p(3.6, 0, 5.4),
      ],
      dispense: L.p(-3.0, 4.9, -2.6),
      points: {
        pivot: L.p(pv.x, pv.y, pv.z),
        rack: L.p(-3.0, 4.55, -2.6),
        clock: L.p(1.8, 3.1, 0.55),
        crewStand: L.p(0, 4, -3.9),
        far: B.p(0, FAR.top, 0),
        net0: B.p(FAR.netX[0], FAR.top, 0),
        net1: B.p(FAR.netX[1], FAR.top, 0),
        net2: B.p(FAR.netX[2], FAR.top, 0),
        pot: L.p(-2, 4, -3),
        stairsFoot: L.p(0, 0, 8.5),
        stairsTop: L.p(0, 4, 0.8),
        returnBase: L.p(-2, 0, -7.8),
        catchStand: L.p(-2, 4, -4.6),
        gondolaA: L.p(-4.6, 3.2, -4),
        gondolaB: B.p(-FAR.half - 0.6, FAR.top + 2.2, 2),
      },
    };
  },

  createState(ctx) {
    const rack = ctx.geom.points.rack;
    const timer = ctx.spawnItem({
      kind: 'timer',
      color: '#e6b422',
      x: rack.x,
      y: rack.y + 0.3,
      z: rack.z,
      fuseEnd: null,
      fuseTotal: CANNON.fuse,
    });
    const sweet = 1 + Math.floor(ctx.rand() * 3);
    let pitch = Math.floor(ctx.rand() * CANNON.steps);
    if (pitch === sweet) pitch = (pitch + 2) % CANNON.steps;
    return {
      timerId: timer.id,
      yaw: Math.floor(ctx.rand() * CANNON.steps),
      pitch,
      sweet,
      loaded: false,
      firedAt: -100,
      flight: null,
      attempt: 0,
      netted: -1,
      solved: false,
      solvedAt: 0,
      rewarded: false,
      firedBy: null,
      fieldCarrier: null,
      returnedBy: null,
      returnCaughtBy: null,
      nextTick: 0,
    };
  },

  interact(state, ev, ctx) {
    if (state.solved) return true;
    const id = ev.target.id;
    const it = ev.carried;
    switch (id) {
      case 'p08:yaw':
        state.yaw = (state.yaw + 1) % CANNON.steps;
        ctx.sfx('ratchet', ev.target);
        return true;
      case 'p08:pitch':
        state.pitch = (state.pitch + 1) % CANNON.steps;
        ctx.sfx('ratchet', ev.target);
        return true;
      case 'p08:breech': {
        if (it?.id === state.timerId && it.fuseEnd == null && !state.loaded) {
          ctx.socketItem(it.id, id, ev.target);
          state.loaded = true;
          ctx.sfx('clunk', ev.target);
        } else if (!it && state.loaded) {
          ctx.giveItem(state.timerId, ev.player.id);
          state.loaded = false;
          ctx.sfx('pickup', ev.target);
        }
        return true;
      }
      case 'p08:fire': {
        ctx.sfx('press', ev.target);
        const timer = ctx.getItem(state.timerId);
        if (!state.loaded || !timer || timer.socket !== 'p08:breech') {
          ctx.sfx('hiss', ctx.geom.points.pivot);
          return true;
        }
        const b = ballistics(ctx.geom.frame, state.sweet);
        const dl = barrelDir(b.yaws[state.yaw], b.pitches[state.pitch]);
        const dw = rotateY(dl.x, dl.z, ctx.geom.frame.yaw);
        const pv = ctx.geom.points.pivot;
        const m = {
          x: pv.x + dw.x * CANNON.barrel,
          y: pv.y + dl.y * CANNON.barrel,
          z: pv.z + dw.z * CANNON.barrel,
        };
        const v = { x: dw.x * b.speed, y: dl.y * b.speed, z: dw.z * b.speed };
        ctx.launchItem(timer.id, m, v);
        timer.thrownBy = 'cannon';
        timer.thrownAt = ctx.time;
        timer.fuseEnd = ctx.time + CANNON.fuse;
        timer.fuseTotal = CANNON.fuse;
        state.loaded = false;
        state.firedBy = ev.player.id;
        state.fieldCarrier = null;
        state.returnedBy = null;
        state.returnCaughtBy = null;
        state.firedAt = ctx.time;
        state.netted = -1;
        state.flight = { t0: ctx.time, ...m, vx: v.x, vy: v.y, vz: v.z };
        ctx.sfx('whoosh', m);
        ctx.sfx('clunk', pv);
        return true;
      }
      case 'p08:pot': {
        if (it?.id !== state.timerId) return true;
        if (
          !state.fieldCarrier ||
          !state.returnedBy ||
          state.returnCaughtBy !== ev.player.id ||
          ev.player.id === state.fieldCarrier ||
          it.fuseEnd == null ||
          ctx.time >= it.fuseEnd
        ) {
          ctx.sfx('buzz', ev.target);
          return true;
        }
        ctx.socketItem(it.id, id, {
          x: ev.target.x,
          y: ev.target.y - 0.05,
          z: ev.target.z,
        });
        it.fuseEnd = null;
        state.solved = true;
        state.solvedAt = ctx.time;
        ctx.sfx('chime', ev.target);
        ctx.emit({ type: 'confetti', ...ev.target, color: GOURD_COLORS.red });
        return true;
      }
    }
    return false;
  },

  onCatch(state, item, from, receiver, ctx) {
    if (state.solved || item.id !== state.timerId || !state.firedBy || item.fuseEnd == null ||
        from !== state.fieldCarrier || receiver.id === from) return;
    // A ground catch does not become a platform catch by walking upstairs later.
    const f = ctx.geom.frame;
    const at = unrotateY(receiver.x - f.x, receiver.z - f.z, f.yaw);
    if (Math.abs(at.x) > 4.35 || Math.abs(at.z + 2.6) > 3.95 || receiver.y < f.y + CANNON.platformY - 0.3) return;
    state.returnedBy = from;
    state.returnCaughtBy = receiver.id;
  },

  tick(state, ctx) {
    const g = ctx.geom;
    if (state.solved) {
      if (
        !state.rewarded &&
        ctx.time - state.solvedAt >= CANNON.gondolaSeconds
      ) {
        state.rewarded = true;
        ctx.dispenseReward(g.dispense, { vel: { x: 0, y: 1.2, z: 0 } });
      }
      return;
    }
    const it = ctx.getItem(state.timerId);
    if (!it) return;
    if (it.fuseEnd != null && ctx.time >= state.nextTick) {
      ctx.sfx('tick', it);
      state.nextTick = ctx.time + 1;
    }
    if (
      it.carriedBy &&
      it.carriedBy !== state.firedBy &&
      Math.hypot(it.x - g.points.far.x, it.z - g.points.far.z) < 10
    )
      state.fieldCarrier = it.carriedBy;
    if (state.returnCaughtBy !== it.carriedBy) {
      state.returnedBy = null;
      state.returnCaughtBy = null;
    }
    // Exact parabola while in the air, so every client and the server agree where it lands.
    const f = state.flight;
    if (f) {
      if (it.carriedBy || it.socket || it.resting) state.flight = null;
      else {
        const tau = ctx.time - f.t0;
        const x = f.x + f.vx * tau;
        const y = f.y + f.vy * tau - 0.5 * CANNON.gravity * tau * tau;
        const z = f.z + f.vz * tau;
        const vy = f.vy - CANNON.gravity * tau;
        Object.assign(it, { x, y, z, vx: f.vx, vy, vz: f.vz });
        const B = farFrame(g.frame.yaw);
        const bl = unrotateY(x - B.frame.x, z - B.frame.z, g.frame.yaw);
        const onFar = Math.abs(bl.x) <= FAR.half && Math.abs(bl.z) <= FAR.depth;
        const floor = onFar ? B.frame.y + FAR.top : terrainHeight(x, z);
        if (vy < 0 && onFar) {
          for (let k = 0; k < FAR.netX.length; k++) {
            if (
              Math.hypot(bl.x - FAR.netX[k], bl.z) < FAR.netR &&
              y < floor + 1.2
            ) {
              const net = g.points[`net${k}`];
              ctx.launchItem(
                it.id,
                { x: net.x, y: net.y + 0.5, z: net.z },
                { x: 0, y: 0, z: 0 },
              );
              state.netted = k;
              state.flight = null;
              ctx.sfx('swish', net);
              break;
            }
          }
        }
        if (state.flight && vy < 0 && y < floor + 0.7) {
          // Thud into the grass: the soft timer doesn't skid far.
          state.flight = null;
          it.vx *= 0.15;
          it.vz *= 0.15;
          it.vy = Math.max(vy, -6);
        }
        // Splash! Into the river it goes — the station winches it back up to the rack.
        if (state.flight && y < 0.3 && floor < -1.2) {
          ctx.sfx('swish', { x, y: 0, z });
          resetTimer(state, ctx);
          return;
        }
      }
    }
    if (it.fuseEnd != null && ctx.time >= it.fuseEnd) resetTimer(state, ctx);
  },

  syncGeometry(s, g) {
    for (const control of g.interactables) control.enabled = !s.solved;
  },

  restoreSolved(s, _ctx, rewardIssued) {
    s.solved = true;
    s.solvedAt = 0;
    // The gondola pays out after completion. A paid reward must never be paid again after loading.
    s.rewarded = rewardIssued;
  },
  isSolved: (s) => s.solved,

  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as CannonState,
      timer = () => sim.items.get(s().timerId)!;
    board.ready = false;
    let nextPitch: number | null = null;
    function* crew(id: string): Gen {
      yield* followPath(
        sim,
        id,
        [g.points.stairsFoot, g.points.stairsTop, g.points.crewStand],
        { tol: 0.3 },
      );
      while (!s().solved) {
        yield* waitUntil(sim, () => timer().fuseEnd == null && timer().resting);
        yield* pickUp(sim, id, timer().id);
        yield* placeInto(sim, id, 'p08:breech');
        while (s().yaw !== 2) yield* interactWith(sim, id, 'p08:yaw');
        // The pressure calibration is hidden. Try visible wheel settings and watch the shot.
        if (nextPitch !== null) while (s().pitch !== nextPitch)
          yield* interactWith(sim, id, 'p08:pitch');
        yield* waitUntil(sim, () => board.ready);
        const attempt = s().attempt;
        nextPitch = (s().pitch + 1) % CANNON.steps;
        yield* interactWith(sim, id, 'p08:fire');
        yield* goTo(sim, id, g.points.catchStand.x, g.points.catchStand.z, {
          tol: 0.15,
        });
        yield* waitUntil(
          sim,
          () => !!sim.players.get(id)!.carrying || s().attempt !== attempt,
          20,
        );
        if (sim.players.get(id)!.carrying === timer().id)
          yield* placeInto(sim, id, 'p08:pot');
      }
      yield* collectReward(sim, id, ID);
    }
    function* chaser(id: string): Gen {
      const net = g.points.net1;
      yield* goTo(sim, id, net.x, net.z, { tol: 0.4, sprint: true });
      board.ready = true;
      while (!s().solved) {
        yield* waitUntil(
          sim,
          () =>
            timer().carriedBy === id ||
            (timer().fuseEnd != null &&
              s().flight === null &&
              !timer().carriedBy),
        );
        if (yield* pickUp(sim, id, timer().id, true)) {
          yield* goTo(sim, id, g.points.returnBase.x, g.points.returnBase.z, {
            tol: 0.15,
            sprint: true,
          });
          const me = sim.players.get(id)!,
            at = g.points.catchStand;
          yield { yaw: Math.atan2(-(at.x - me.x), -(at.z - me.z)), pitch: 0 };
          yield {};
          const start = itemCarryPosition(timer(), me),
            target = { x: at.x, y: at.y + 1.25, z: at.z },
            t = 1.3;
          const dir = {
            x: (target.x - start.x) / t,
            y: (target.y - start.y + 9 * t * t) / t - 2,
            z: (target.z - start.z) / t,
          };
          yield {
            actions: [
              { type: 'throw', dir, power: Math.hypot(dir.x, dir.y, dir.z) },
            ],
          };
          const attempt = s().attempt;
          yield* waitUntil(
            sim,
            () => s().solved || s().attempt !== attempt,
            20,
          );
        }
        yield* goTo(sim, id, net.x, net.z, { tol: 0.4, sprint: true });
      }
    }
    return bots.map((id, i) =>
      i === 0
        ? crew(id)
        : i === 1
          ? chaser(id)
          : (function* (): Gen {
              yield* waitUntil(sim, () => s().solved);
            })(),
    );
  },
});
import { itemCarryPosition } from '../sim/WorldSim';
