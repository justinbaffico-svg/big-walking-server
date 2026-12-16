import { rotateY, yawToward, type Vec3 } from '../math/vec';
import { GOURD_COLORS } from '../protocol';
import { definePuzzle, type Interactable } from '../puzzle-api';
import {
  collectReward,
  followPath,
  goTo,
  interactWith,
  lookAt,
  waitUntil,
  type Gen,
} from '../sim/bots';
import { localFrame } from '../sim/frame';
import { CAVE_POS, CLIFF_POS } from '../world/anchors';
import { getPad } from '../world/terrain';
import type { Solid } from '../world/physics';

/** Puzzle 04: the cliff spotter continuously holds the remote switch. All boxes show
 * the same ready cue until the runner opens the one called by the cliff crew. */

export const SWITCH_EVERY = 18;
export const JAM_SECONDS = 6;

export interface CaveState {
  active: number;
  nextSwitch: number;
  dial: number;
  pedal: boolean;
  unlocked: boolean;
  jammedUntil: number;
  opened: boolean;
}

/** The roof dial is a cliff-side clue. A runner on the beach or roof cannot read it. */
export function caveSymbol(s: CaveState, pedal: Vec3, viewer?: Vec3): number | null {
  if (!viewer || Math.hypot(viewer.x - pedal.x, viewer.z - pedal.z) > 9 || Math.abs(viewer.y - pedal.y) > 4) return null;
  return s.active;
}

/** Give line status without identifying the answer through either light or motion. */
export function caveBoxCue(s: CaveState, k: number): 'ready' | 'closed' | 'opened' {
  if (s.opened) return k === s.active ? 'opened' : 'closed';
  return s.unlocked ? 'ready' : 'closed';
}

const ID = '04-cave-telescope-box';
export const CAVE_YAW = yawToward(
  CLIFF_POS.x - CAVE_POS.x,
  CLIFF_POS.z - CAVE_POS.z,
);

/** Cave-local frame: -Z faces the cliff (the cave mouth). */
export function caveFrame(): {
  p(x: number, y: number, z: number): Vec3;
  yaw: number;
  y: number;
} {
  const y = getPad('Plot_S0_D:cave').y;
  return {
    y,
    yaw: CAVE_YAW,
    p(x, yy, z) {
      const r = rotateY(x, z, CAVE_YAW);
      return { x: CAVE_POS.x + r.x, y: y + yy, z: CAVE_POS.z + r.z };
    },
  };
}

export const BOX_X = [-1.8, 0, 1.8];
/** Cave roof underside / top (cave-local metres): high enough that the scope sees the boxes beneath it. */
export const CAVE_ROOF = { y0: 4.0, h: 4.8 };
/** Weathervane disc tilt toward the cliff, so the telescope reads it face-on instead of edge-on. */
export const VANE_TILT = Math.PI / 3;

export const caveTelescopeBox = definePuzzle<CaveState>({
  id: ID,
  title: 'The Cliffside Telescope & Sea-Cave Lockboxes',
  catalog: 4,
  anchorId: 'Plot_S0_D',
  rewardColor: GOURD_COLORS.starter,
  minPlayers: 2,
  idealPlayers: 3,

  build(frame) {
    const L = localFrame(frame);
    const C = caveFrame();
    const cbox = (
      x: number,
      z: number,
      hx: number,
      hz: number,
      y0: number,
      y1: number,
    ): Solid => {
      const p = C.p(x, 0, z);
      return {
        kind: 'box',
        x: p.x,
        z: p.z,
        hx,
        hz,
        yaw: CAVE_YAW,
        y0: C.y + y0,
        y1: C.y + y1,
      };
    };
    const cdome = (x: number, z: number, r: number, h: number): Solid => {
      const p = C.p(x, 0, z);
      return { kind: 'dome', x: p.x, z: p.z, r, h, y: C.y - 0.4 };
    };
    const solids: Solid[] = [
      L.cyl(0, -5.95, 0.25, 0, 1.2),
      L.cyl(1.7, -5.15, 0.22, 0, 0.9),
      // Cave walls, granite shoulders and roof slab.
      cbox(-3.7, 1.2, 0.6, 2.8, -0.5, CAVE_ROOF.y0 + 0.3),
      cbox(3.7, 1.2, 0.6, 2.8, -0.5, CAVE_ROOF.y0 + 0.3),
      cbox(0, 3.9, 4.3, 0.6, -0.5, CAVE_ROOF.y0 + 0.3),
      cbox(0, 1.3, 4.4, 3.0, CAVE_ROOF.y0, CAVE_ROOF.h),
      cdome(-5.6, 1.8, 2.9, 4.6),
      cdome(5.6, 1.6, 2.7, 4.3),
      cdome(0, 6.3, 3.6, 5.2),
      ...BOX_X.map((x) => cbox(x, 2.7, 0.5, 0.42, -0.2, 0.85)),
    ];
    const interactables: Interactable[] = [
      {
        id: 'p04:scope',
        kind: 'scope',
        verb: 'Look through telescope',
        aim: C.p(0, CAVE_ROOF.h, 1.2),
        ...L.p(0, 1.35, -5.6),
      },
      {
        id: 'p04:hold',
        kind: 'hold',
        allowWalkie: true,
        verb: 'Hold remote box open',
        ...L.p(-1.3, 1.0, -4.9),
      },
      ...BOX_X.map(
        (x, k): Interactable => ({
          id: `p04:box:${k}`,
          kind: 'box',
          verb: 'Open lockbox',
          ...C.p(x, 0.75, 2.2),
        }),
      ),
    ];
    return {
      frame,
      interactables,
      solids,
      spawns: [
        L.p(-1, 0, 1.6),
        L.p(1, 0, 1.8),
        L.p(-2.2, 0, 0.4),
        L.p(2.4, 0, 0.8),
      ],
      dispense: C.p(0, 1.2, 1.6),
      points: {
        pedal: L.p(-1.3, 0, -4.9),
        dialStand: L.p(1.6, 0, -3.85),
        beacon: C.p(0, CAVE_ROOF.h, 1.2),
        caveMouth: C.p(0, 0, -3.5),
        caveInside: C.p(0, 0, 0.9),
        trailMid: { x: 76, y: 0, z: 196 },
        lamp: L.p(-2.5, 1.4, -4.5),
      },
    };
  },

  createState(ctx) {
    return {
      active: Math.floor(ctx.rand() * 3),
      nextSwitch: ctx.time + SWITCH_EVERY,
      dial: 0,
      pedal: false,
      unlocked: false,
      jammedUntil: 0,
      opened: false,
    };
  },

  interact(state, ev, ctx) {
    const id = ev.target.id;
    if (id === 'p04:dial') {
      state.dial = (state.dial + 1) % 3;
      ctx.sfx('ratchet', ev.target);
      return true;
    }
    if (id === 'p04:scope') return true;
    if (id.startsWith('p04:box:')) {
      if (state.opened) return true;
      const k = Number(id.split(':')[2]);
      if (
        ctx.holders('p04:hold').some((p) => p.id !== ev.player.id) &&
        ctx.time >= state.jammedUntil &&
        k === state.active
      ) {
        state.opened = true;
        ctx.sfx('clunk', ev.target);
        // Pops up and out toward the opener, so it never sticks inside the box if their hands are full.
        const out = rotateY(0, -2.4, CAVE_YAW);
        ctx.dispenseReward(
          { ...ev.target, y: ev.target.y + 0.35 },
          { toPlayer: ev.player.id, vel: { x: out.x, y: 2.2, z: out.z } },
        );
      } else {
        state.jammedUntil = ctx.time + JAM_SECONDS;
        state.active = (state.active + 1 + Math.floor(ctx.rand() * 2)) % 3;
        state.nextSwitch = ctx.time + SWITCH_EVERY;
        ctx.sfx('alarm', ev.target);
      }
      return true;
    }
    return false;
  },

  tick(state, ctx) {
    if (state.opened) {
      state.pedal = false;
      state.unlocked = false;
      return;
    }
    state.pedal = ctx.holders('p04:hold').length > 0;
    state.unlocked = state.pedal && ctx.time >= state.jammedUntil;
    // While the spotter holds the line open on the right symbol, the vane stays put for the runner.
    if (state.unlocked)
      state.nextSwitch = Math.max(state.nextSwitch, ctx.time + 5);
    if (ctx.time >= state.nextSwitch) {
      state.active = (state.active + 1 + Math.floor(ctx.rand() * 2)) % 3;
      state.nextSwitch = ctx.time + SWITCH_EVERY;
      ctx.sfx('tick', ctx.geom.points.beacon);
    }
  },

  syncGeometry(state, geom) {
    // The telescope still works as a lookout. The three lids and the
    // remote foot switch can no longer do anything after the reward.
    for (const it of geom.interactables) {
      if (it.id === 'p04:hold' || it.kind === 'box') it.enabled = !state.opened;
    }
  },

  restoreSolved(s) { s.opened = true; },
  isSolved: (s) => s.opened,

  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom;
    const state = () => puzzle.state as CaveState;
    const [spotter, runner, helper, lookout] = bots;
    board.call = null as number | null;

    function* spot(id: string): Gen {
      yield* goTo(sim, id, g.points.pedal.x, g.points.pedal.z, { tol: 0.3 });
      while (!state().opened) {
        if (sim.players.get(id)!.holding !== 'p04:hold')
          yield* interactWith(sim, id, 'p04:hold', 0.8);
        board.call = state().unlocked ? caveSymbol(state(), g.points.pedal, sim.players.get(id)) : null;
        yield lookAt(sim.players.get(id)!, g.points.beacon);
      }
      yield { actions: [{ type: 'holdEnd' }] };
      board.call = null;
    }

    function* run(id: string): Gen {
      yield* followPath(
        sim,
        id,
        [g.points.trailMid, g.points.caveMouth, g.points.caveInside],
        { sprint: true },
      );
      while (!state().opened) {
        yield* waitUntil(sim, () => board.call !== null || state().opened);
        if (state().opened) break;
        yield* interactWith(sim, id, `p04:box:${board.call}`, 0.9);
        yield {};
      }
      yield* collectReward(sim, id, ID);
    }

    function* wander(id: string, to: Vec3): Gen {
      yield* goTo(sim, id, to.x, to.z, { tol: 1.2 });
      yield* waitUntil(sim, () => state().opened);
    }

    const tasks = [spot(spotter), run(runner)];
    if (helper) tasks.push(wander(helper, g.points.caveMouth));
    if (lookout) tasks.push(wander(lookout, g.spawns[3]));
    return tasks;
  },
});
