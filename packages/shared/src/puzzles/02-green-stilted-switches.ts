import { clamp } from '../math/vec';
import { GOURD_COLORS } from '../protocol';
import { definePuzzle, type Interactable } from '../puzzle-api';
import { collectReward, followPath, interactWith, waitUntil, wait, type Gen } from '../sim/bots';
import { localFrame } from '../sim/frame';
import type { Solid } from '../world/physics';

/**
 * Puzzle 02 — The Lime-Green Stilted Pavilion (ref: bigwalk_jun26_05).
 *
 * A circular lime pavilion on concrete stilts, reached by a long ramp. Radial partition walls split
 * the courtyard into four quadrants so no-one can see anyone else's button. Every active button must
 * be pressed within the same 1.5 s window. A metronome bell at the centre ticks three beats and
 * chimes on the fourth — press on the chime, or count down over voice / walkie.
 */

export const PAVILION = {
  deck: 4.5,
  radius: 9,
  wallH: 3.4,
  rampLen: 16,
  btnRadius: 6.2,
  window: 1.5,
  beat: 1,
};

export const BUTTON_ANGLES = [0, 1, 2, 3].map((k) => -Math.PI / 8 + (k * Math.PI) / 2);
export const PARTITION_ANGLES = [0, 1, 2, 3].map((k) => Math.PI / 8 + (k * Math.PI) / 2);

const polar = (r: number, a: number) => ({ x: r * Math.cos(a), z: r * Math.sin(a) });

/** Metronome phase: beats 0,1,2 tick and beat 3 chimes. */
export function metronomeBeat(time: number): { beat: number; phase: number } {
  const cycle = time / PAVILION.beat;
  return { beat: Math.floor(cycle) % 4, phase: cycle - Math.floor(cycle) };
}

export interface SwitchesState {
  pressedUntil: number[];
  active: number;
  solved: boolean;
  solvedAt: number;
}

const ID = '02-green-stilted-switches';
const btnId = (i: number) => `p02:btn:${i}`;

export const greenStiltedSwitches = definePuzzle<SwitchesState>({
  id: ID,
  title: 'The Lime-Green Stilted Pavilion',
  catalog: 2,
  anchorId: 'Plot_S0_B',
  rewardColor: GOURD_COLORS.starter,
  minPlayers: 2,
  idealPlayers: 4,

  build(frame) {
    const L = localFrame(frame);
    const { deck, radius, wallH, rampLen } = PAVILION;
    const solids: Solid[] = [];
    // Stilts
    for (let k = 0; k < 6; k++) {
      const p = polar(6, (k * Math.PI) / 3 + Math.PI / 6);
      solids.push(L.cyl(p.x, p.z, 0.75, -3, deck - 0.5));
    }
    // Deck slab
    solids.push(L.cyl(0, 0, radius, deck - 0.5, deck));
    // Ramp along +X from the door down to the forest floor.
    const foot = L.ground(radius + rampLen, 0, 0);
    const footY = foot.y - frame.y;
    const rampCx = radius + rampLen / 2 - 0.2;
    solids.push(L.ramp(rampCx, 0, 1.5, rampLen / 2 + 0.2, deck, footY, Math.PI / 2));
    for (const t of [0.3, 0.65]) {
      const x = radius + rampLen * t;
      const yTop = deck + (footY - deck) * t;
      solids.push(L.cyl(x, 0, 0.45, -3, yTop - 0.6));
    }
    // Outer wall ring with a door gap facing the ramp (+X).
    const SEG = 28;
    for (let s = 0; s < SEG; s++) {
      const a = (s / SEG) * Math.PI * 2;
      if (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < 0.12) continue;
      const p = polar(radius - 0.15, a);
      solids.push(L.box(p.x, p.z, 0.2, (radius * Math.PI) / SEG + 0.06, deck, deck + wallH, -a));
    }
    // Radial partitions blocking line of sight between stations.
    for (const a of PARTITION_ANGLES) {
      const p = polar(5.65, a);
      solids.push(L.box(p.x, p.z, 3.15, 0.15, deck, deck + 2.8, -a));
    }
    // Pedestals and central bell post.
    BUTTON_ANGLES.forEach((a) => {
      const p = polar(PAVILION.btnRadius, a);
      solids.push(L.cyl(p.x, p.z, 0.36, deck, deck + 1.05));
    });
    solids.push(L.cyl(0, 0, 0.28, deck, deck + 3.4));

    const interactables: Interactable[] = BUTTON_ANGLES.map((a, i) => {
      const p = polar(PAVILION.btnRadius, a);
      return { id: btnId(i), kind: 'button', verb: 'Press', ...L.p(p.x, deck + 1.15, p.z) };
    });

    const points: Record<string, ReturnType<typeof L.p>> = {
      rampFoot: L.p(radius + rampLen + 1.2, footY, 0),
      rampTop: L.p(radius + 0.6, deck, 0),
      doorIn: L.p(radius - 1.6, deck, 0),
      bell: L.p(0, deck + 3.2, 0),
      bulbs: L.p(0, deck + 3.7, 0),
      hatch: L.p(0, deck + 3.6, 0),
    };
    BUTTON_ANGLES.forEach((a, i) => {
      const s = polar(PAVILION.btnRadius - 1.1, a);
      points[`station${i}`] = L.p(s.x, deck, s.z);
    });
    for (let k = -8; k <= 8; k++) {
      const r = polar(1.75, (k * Math.PI) / 4);
      points[`ring${k}`] = L.p(r.x, deck, r.z);
    }

    return {
      frame,
      interactables,
      solids,
      spawns: [L.p(radius + rampLen + 2.5, footY, -1.5), L.p(radius + rampLen + 2.5, footY, 1.5), L.p(radius + rampLen + 4, footY, 0), L.p(radius + rampLen + 4, footY, 2.6)],
      dispense: L.p(1.1, deck + 3.4, 0.4),
      points,
    };
  },

  createState() {
    return { pressedUntil: [-10, -10, -10, -10], active: 4, solved: false, solvedAt: 0 };
  },

  interact(state, ev, ctx) {
    if (!ev.target.id.startsWith('p02:btn:')) return false;
    const i = Number(ev.target.id.split(':')[2]);
    if (state.solved || i >= state.active) {
      ctx.sfx('clunk', ev.target);
      return true;
    }
    state.pressedUntil[i] = ctx.time + PAVILION.window;
    ctx.sfx('hiss', ev.target);
    return true;
  },

  tick(state, ctx) {
    state.active = clamp(ctx.activePlayers, 2, 4);
    if (state.solved) return;
    // The bronze bell rings out the beat (three ticks, a chime on the fourth) for anyone on or near the
    // pavilion, so partitioned players can sync by ear. Emitted by the sim so every client hears the same beat.
    const bell = ctx.geom.points.bell;
    if (Math.floor(ctx.time / PAVILION.beat) !== Math.floor((ctx.time - ctx.dt) / PAVILION.beat)) {
      const near = ctx.players.some((p) => Math.hypot(p.x - ctx.geom.frame.x, p.z - ctx.geom.frame.z) < PAVILION.radius + 4);
      if (near) ctx.sfx(metronomeBeat(ctx.time).beat === 3 ? 'chime' : 'tick', bell);
    }
    let all = true;
    for (let i = 0; i < state.active; i++) if (state.pressedUntil[i] <= ctx.time) all = false;
    if (all) {
      state.solved = true;
      state.solvedAt = ctx.time;
      ctx.sfx('chime', ctx.geom.points.bell);
      ctx.dispenseReward(ctx.geom.dispense, { vel: { x: 0, y: -1, z: 0 } });
    }
  },

  syncGeometry(state, geom) {
    geom.interactables.forEach((it, i) => (it.enabled = i < state.active && !state.solved));
  },

  restoreSolved(s) { s.solved = true; },
  isSolved: (s) => s.solved,

  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom;
    const state = () => puzzle.state as SwitchesState;
    board.arrived = new Set<string>();

    function* toStation(id: string, i: number): Gen {
      yield* followPath(sim, id, [g.points.rampFoot, g.points.rampTop, g.points.doorIn]);
      // Walk the inner ring (inside the partitions) to the right quadrant.
      const target = Math.round(BUTTON_ANGLES[i] / (Math.PI / 4));
      const step = target >= 0 ? 1 : -1;
      const ring = [];
      for (let k = 0; k !== target + step; k += step) ring.push(g.points[`ring${k}`]);
      yield* followPath(sim, id, [...ring, g.points[`station${i}`]], { tol: 0.4 });
    }

    function* presser(id: string, i: number, collects: boolean): Gen {
      yield* toStation(id, i);
      board.arrived.add(id);
      while (!state().solved) {
        yield* waitUntil(sim, () => board.arrived.size >= Math.min(bots.length, state().active));
        // Press on the metronome chime (beat 3).
        yield* waitUntil(sim, () => metronomeBeat(sim.time).beat === 3 && metronomeBeat(sim.time).phase < 0.4);
        yield* interactWith(sim, id, btnId(i), 1.0);
        yield* wait(sim, 1.2);
      }
      if (collects) {
        yield* followPath(sim, id, [g.points.station0]);
        yield* collectReward(sim, id, ID);
      }
    }

    return bots.map((id, i) => presser(id, i, i === 0));
  },
});
