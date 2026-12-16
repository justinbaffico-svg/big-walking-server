import { GOURD_COLORS } from '../protocol';
import { definePuzzle } from '../puzzle-api';
import {
  braceAt,
  climbOnto,
  collectReward,
  followPath,
  holdOn,
  lookAt,
  waitUntil,
  type Gen,
} from '../sim/bots';
import { localFrame } from '../sim/frame';

/** Puzzle 03: a two-player shoulder stack reaches the crane release at 3.6 m.
 * The optional winch lowers the vise slightly; a third cranker is never required. */

export const CRANE = {
  mastH: 10.4,
  jibX: 7,
  viseX: 6.4,
  viseHigh: 4.3,
  viseLow: 4.1,
  lowerSpeed: 0.95,
  riseSpeed: 1.7,
};

export interface CraneState {
  viseY: number;
  released: boolean;
  cranking: boolean;
}

const ID = '03-yellow-crane-stack';

export const yellowCraneStack = definePuzzle<CraneState>({
  id: ID,
  title: 'The Yellow Truss Crane',
  catalog: 3,
  anchorId: 'Plot_S0_C',
  rewardColor: GOURD_COLORS.starter,
  minPlayers: 2,
  idealPlayers: 4,

  build(frame) {
    const L = localFrame(frame);
    return {
      frame,
      interactables: [
        {
          id: 'p03:winch',
          kind: 'crank',
          verb: 'Hold the winch',
          ...L.p(-1.55, 1.05, 0),
          reach: 0.3,
        },
        {
          id: 'p03:lever',
          kind: 'lever',
          verb: 'Pull release lever',
          ...L.p(CRANE.viseX, CRANE.viseHigh - 0.7, 0.45),
          reach: 0.4,
        },
      ],
      solids: [
        L.box(0, 0, 1.35, 1.35, -0.5, 0.6),
        L.box(0, 0, 0.7, 0.7, 0, CRANE.mastH),
        L.cyl(-1.3, 0, 0.3, 0, 1.2),
      ],
      spawns: [
        L.p(2.5, 0, 4),
        L.p(4.5, 0, 4.2),
        L.p(6.5, 0, 4.4),
        L.p(1, 0, 5.5),
      ],
      dispense: L.p(CRANE.viseX, CRANE.viseHigh - 0.6, 0),
      points: {
        winch: L.p(-2.6, 0, 0),
        under: L.p(CRANE.viseX - 0.2, 0, 0.2),
        jibTip: L.p(CRANE.jibX, CRANE.mastH, 0),
      },
    };
  },

  createState() {
    return { viseY: CRANE.viseHigh, released: false, cranking: false };
  },

  riderTargets: (state) => (state.released ? [] : ['p03:lever']),

  interact(state, ev, ctx) {
    if (ev.target.id !== 'p03:lever' || state.released) return false;
    if (!ev.player.ridingOn) return true;
    state.released = true;
    ctx.sfx('clunk', ev.target);
    const L = localFrame(ctx.geom.frame);
    ctx.dispenseReward(L.p(CRANE.viseX, state.viseY - 0.62, 0), {
      vel: { x: 0, y: -0.5, z: 0 },
    });
    return true;
  },

  tick(state, ctx) {
    state.cranking = ctx.holders('p03:winch').length > 0;
    if (state.cranking)
      state.viseY = Math.max(
        CRANE.viseLow,
        state.viseY - CRANE.lowerSpeed * ctx.dt,
      );
    else
      state.viseY = Math.min(
        CRANE.viseHigh,
        state.viseY + CRANE.riseSpeed * ctx.dt,
      );
  },

  syncGeometry(state, geom) {
    const L = localFrame(geom.frame);
    const lever = geom.interactables[1];
    Object.assign(lever, L.p(CRANE.viseX, state.viseY - 0.7, 0.45));
    lever.enabled = !state.released;
  },

  restoreSolved(s) { s.released = true; },
  isSolved: (s) => s.released,

  bots({ sim, bots, puzzle }) {
    const g = puzzle.geom;
    const state = () => puzzle.state as CraneState;
    const [base, climber, ...catchers] = bots;

    function* brace(id: string): Gen {
      yield* braceAt(sim, id, g.points.under.x, g.points.under.z);
      yield* waitUntil(sim, () => state().released);
      yield* waitUntil(sim, () => !sim.riderOf(id), 5);
      yield { actions: [{ type: 'brace', on: false }] };
    }
    function* climb(id: string): Gen {
      yield* waitUntil(sim, () => !!sim.players.get(base)?.brace);
      yield* climbOnto(sim, id, base);

      while (!state().released) {
        const me = sim.players.get(id)!;
        const lever = sim.interactable('p03:lever')!;
        yield {
          ...lookAt(me, lever),
          actions: [{ type: 'interact', target: 'p03:lever' }],
        };
        yield {};
      }
      yield { actions: [{ type: 'dismount' }] };
    }
    function* catchIt(id: string): Gen {
      yield* collectReward(sim, id, ID);
    }
    const tasks = [brace(base), climb(climber), ...catchers.map(catchIt)];
    if (!catchers.length) {
      function* collect(): Gen {
        yield* climb(climber);
        yield* collectReward(sim, climber, ID);
      }
      tasks[1] = collect();
    }
    return tasks;
  },
});
