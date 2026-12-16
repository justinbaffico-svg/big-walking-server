import { clamp, rotateY, type Vec3 } from '../math/vec';
import { GOURD_COLORS } from '../protocol';
import { definePuzzle, type Interactable, type PuzzleCtx } from '../puzzle-api';
import { braceAt, climbOnto, collectReward, goTo, interactWith, lookAt, waitUntil, type Gen } from '../sim/bots';
import { localFrame } from '../sim/frame';
import { canReach } from '../sim/interaction';
import { shuffle } from './symbols';

/**
 * Puzzle 06 — The Checkerboard Floor & Yellow Switch Frenzy (ref: bigwalk_gameplay_gif_11).
 *
 * A grey concrete room with a red-and-white checkerboard floor and 24 small yellow switch boxes:
 * on the floor (ankle height), on the walls at chest height, and high up the walls where only the
 * top of a two-player shoulder stack can reach. Thumping the red plunger by the door starts five
 * escalating waves: a few boxes flip their LED to blinking amber and beep, then red — every lit box
 * has to be pressed before the window closes (one of them is always a high one from wave 2 on).
 * Miss one and the room buzzes and resets. Clear all five and the vault in the back wall opens.
 */

export const ROOM = { half: 6, wallH: 5.5, door: 1.5, waves: 5, warn: 1.4, highY: 4.3, chestY: 1.3 };

export type SwitchLevel = 'floor' | 'chest' | 'high';

export interface SwitchSpec {
  x: number;
  y: number;
  z: number;
  level: SwitchLevel;
  /** Local outward normal of the mounting surface (into the room for walls, up for the floor). */
  nx: number;
  nz: number;
}

const W = ROOM.half - 0.15;
export const SWITCHES: SwitchSpec[] = [
  // Floor switches (ankle height)
  ...([[-2.5, -2.5], [2.5, -2.5], [-2.5, 2.5], [2.5, 2.5], [0, 0], [-4.2, 0], [4.2, 0], [0, 3.4]] as const).map(([x, z]): SwitchSpec => ({ x, y: 0.12, z, level: 'floor', nx: 0, nz: 0 })),
  // Chest-height wall switches
  ...[-4, -2, 2, 4].map((x): SwitchSpec => ({ x, y: ROOM.chestY, z: -W, level: 'chest', nx: 0, nz: 1 })),
  ...[-3.5, 0, 3.5].map((z): SwitchSpec => ({ x: -W, y: ROOM.chestY, z, level: 'chest', nx: 1, nz: 0 })),
  ...[-3.5, 0, 3.5].map((z): SwitchSpec => ({ x: W, y: ROOM.chestY, z, level: 'chest', nx: -1, nz: 0 })),
  // High switches: only the top of a shoulder stack reaches these
  ...[-3, 3].map((x): SwitchSpec => ({ x, y: ROOM.highY, z: -W, level: 'high', nx: 0, nz: 1 })),
  ...[-2, 2.5].map((z): SwitchSpec => ({ x: -W, y: ROOM.highY, z, level: 'high', nx: 1, nz: 0 })),
  ...[-2, 2.5].map((z): SwitchSpec => ({ x: W, y: ROOM.highY, z, level: 'high', nx: -1, nz: 0 })),
];

export type CheckerPhase = 'idle' | 'warn' | 'live' | 'clear' | 'fault' | 'done';

export interface CheckerState {
  phase: CheckerPhase;
  wave: number;
  /** Bumped for every new wave (bots and visuals key off it). */
  seq: number;
  lit: number[];
  hit: number[];
  /** Switches that are solid green (pressed during this run). */
  green: boolean[];
  pressedAt: number[];
  phaseStart: number;
  phaseEnd: number;
  nextBeep: number;
  faults: number;
  solved: boolean;
}

const ID = '06-checkerboard-button-room';

export function liveWindow(players: number): number {
  return 3.5 + 1.5 * (4 - clamp(players, 2, 4));
}

function waveSize(k: number, players: number): number {
  return players >= 3 ? Math.min(4, 3 + Math.floor(k / 2)) : Math.min(3, 2 + Math.floor(k / 2));
}

function pickWave(k: number, ctx: PuzzleCtx): number[] {
  const n = waveSize(k, ctx.activePlayers);
  const lows = SWITCHES.map((s, i) => ({ s, i })).filter((e) => e.s.level !== 'high');
  const highs = SWITCHES.map((s, i) => ({ s, i })).filter((e) => e.s.level === 'high');
  const out: number[] = [];
  const seed = lows[Math.floor(ctx.rand() * lows.length)];
  out.push(seed.i);
  const near = lows
    .filter((e) => e.i !== seed.i)
    .sort((a, b) => Math.hypot(a.s.x - seed.s.x, a.s.z - seed.s.z) - Math.hypot(b.s.x - seed.s.x, b.s.z - seed.s.z))
    .slice(0, 7);
  const wantHigh = k >= 1 ? 1 : 0;
  for (const e of shuffle(near, ctx.rand).slice(0, n - 1 - wantHigh)) out.push(e.i);
  if (wantHigh) out.push(highs[Math.floor(ctx.rand() * highs.length)].i);
  return out;
}

function startWave(state: CheckerState, k: number, ctx: PuzzleCtx): void {
  state.wave = k;
  state.seq++;
  state.lit = pickWave(k, ctx);
  state.hit = [];
  state.phase = 'warn';
  state.phaseStart = ctx.time;
  state.phaseEnd = ctx.time + ROOM.warn;
  state.nextBeep = ctx.time;
}

function resetRun(state: CheckerState): void {
  state.green = SWITCHES.map(() => false);
  state.lit = [];
  state.hit = [];
  state.wave = 0;
}

export const checkerboardButtonRoom = definePuzzle<CheckerState>({
  id: ID,
  title: 'The Checkerboard Switch Room',
  catalog: 6,
  anchorId: 'Plot_S1_B',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 4,

  build(frame) {
    const L = localFrame(frame);
    const R = ROOM.half;
    const H = ROOM.wallH;
    const sideHx = (R - ROOM.door) / 2 + 0.15;
    const interactables: Interactable[] = [
      { id: 'p06:start', kind: 'button', verb: 'Thump the start plunger', reach: 0.2, ...L.p(3.6, 1.15, 4.6) },
      ...SWITCHES.map((s, i): Interactable => ({ id: `p06:sw:${i}`, kind: 'button', verb: 'Press switch', reach: 0.15, ...L.p(s.x, s.y, s.z) })),
    ];
    return {
      frame,
      interactables,
      solids: [
        L.box(0, -R, R + 0.15, 0.15, -0.5, H),
        L.box(-R, 0, 0.15, R + 0.15, -0.5, H),
        L.box(R, 0, 0.15, R + 0.15, -0.5, H),
        L.box(-(ROOM.door + sideHx - 0.15), R, sideHx, 0.15, -0.5, H),
        L.box(ROOM.door + sideHx - 0.15, R, sideHx, 0.15, -0.5, H),
        L.box(0, R, ROOM.door, 0.15, 3.1, H),
        L.cyl(3.6, 4.6, 0.3, 0, 1.0),
      ],
      spawns: [L.p(-1.5, 0, 9.5), L.p(0, 0, 10), L.p(1.5, 0, 9.5), L.p(3, 0, 10.5)],
      dispense: L.p(0, 0.9, -5.4),
      points: {
        center: L.p(0, 0, 0.6),
        door: L.p(0, 0, R),
        outside: L.p(0, 0, R + 2.5),
        startStand: L.p(2.7, 0, 4.0),
        vault: L.p(0, 1.2, -R),
        lamp: L.p(0, H - 0.6, 0),
      },
    };
  },

  // Lit stack-height switches during a wave: only a shoulder rider can reach them.
  riderTargets: (state) =>
    state.phase === 'warn' || state.phase === 'live'
      ? state.lit.filter((i) => !state.hit.includes(i) && SWITCHES[i].level === 'high').map((i) => `p06:sw:${i}`)
      : [],

  createState() {
    return {
      phase: 'idle',
      wave: 0,
      seq: 0,
      lit: [],
      hit: [],
      green: SWITCHES.map(() => false),
      pressedAt: SWITCHES.map(() => -10),
      phaseStart: 0,
      phaseEnd: 0,
      nextBeep: 0,
      faults: 0,
      solved: false,
    };
  },

  interact(state, ev, ctx) {
    const id = ev.target.id;
    if (id === 'p06:start') {
      ctx.sfx('press', ev.target);
      if (state.phase === 'idle') {
        resetRun(state);
        ctx.sfx('alarm', ctx.geom.points.lamp);
        startWave(state, 0, ctx);
      }
      return true;
    }
    if (!id.startsWith('p06:sw:')) return false;
    const i = Number(id.split(':')[2]);
    state.pressedAt[i] = ctx.time;
    ctx.sfx('press', ev.target);
    if ((state.phase === 'warn' || state.phase === 'live') && state.lit.includes(i) && !state.hit.includes(i)) {
      state.hit.push(i);
      state.green[i] = true;
      ctx.sfx('tick', ev.target);
      if (state.hit.length === state.lit.length) {
        if (state.wave >= ROOM.waves - 1) {
          state.phase = 'done';
          state.solved = true;
          state.green = SWITCHES.map(() => true);
          state.phaseStart = ctx.time;
          ctx.sfx('chime', ctx.geom.points.lamp);
          const out = rotateY(0, 2.2, ctx.geom.frame.yaw);
          ctx.dispenseReward(ctx.geom.dispense, { vel: { x: out.x, y: 1.5, z: out.z } });
        } else {
          state.phase = 'clear';
          state.phaseStart = ctx.time;
          state.phaseEnd = ctx.time + 0.9;
          ctx.sfx('chime', ctx.geom.points.lamp);
        }
      }
    }
    return true;
  },

  tick(state, ctx) {
    const t = ctx.time;
    switch (state.phase) {
      case 'warn':
      case 'live': {
        if (t >= state.nextBeep) {
          state.nextBeep = t + 0.6;
          for (const i of state.lit) if (!state.hit.includes(i)) ctx.sfx('tick', ctx.geom.interactables[i + 1]);
        }
        if (state.phase === 'warn' && t >= state.phaseEnd) {
          state.phase = 'live';
          state.phaseStart = t;
          state.phaseEnd = t + liveWindow(ctx.activePlayers);
        } else if (state.phase === 'live' && t >= state.phaseEnd) {
          state.phase = 'fault';
          state.phaseStart = t;
          state.phaseEnd = t + 2.5;
          state.faults++;
          ctx.sfx('buzz', ctx.geom.points.lamp);
        }
        break;
      }
      case 'clear':
        if (t >= state.phaseEnd) startWave(state, state.wave + 1, ctx);
        break;
      case 'fault':
        if (t >= state.phaseEnd) {
          resetRun(state);
          state.phase = 'idle';
        }
        break;
    }
  },

  restoreSolved(s) { s.solved = true; },
  isSolved: (s) => s.solved,

  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom;
    const L = localFrame(g.frame);
    const state = () => puzzle.state as CheckerState;
    const [base, rider, ...runners] = bots;
    const swPos = (i: number) => g.interactables[i + 1] as Vec3;
    const done = () => state().solved;
    const pending = (i: number) => (state().phase === 'warn' || state().phase === 'live') && state().lit.includes(i) && !state().hit.includes(i);
    /** Where the stack's base stands to put the rider's hands on a high switch. */
    const standFor = (i: number) => {
      const s = SWITCHES[i];
      return L.p(s.x + s.nx * 0.95, 0, s.z + s.nz * 0.95);
    };
    board.seq = -1;
    board.jobs = new Map<string, number[]>();
    board.high = null as number | null;

    // Stand-in for the crew shouting "I've got the two by the door!" over the walkies.
    function plan(): void {
      const s = state();
      if (board.seq === s.seq) return;
      board.seq = s.seq;
      board.jobs = new Map<string, number[]>();
      board.high = s.lit.find((i) => SWITCHES[i].level === 'high') ?? null;
      const ground = runners.length ? runners : [base];
      const ends = new Map<string, Vec3>(ground.map((id) => [id, sim.players.get(id)!]));
      for (const id of ground) board.jobs.set(id, []);
      for (const i of s.lit) {
        if (SWITCHES[i].level === 'high') continue;
        let best = ground[0];
        let bestD = Infinity;
        for (const id of ground) {
          const e = ends.get(id)!;
          const d = Math.hypot(e.x - swPos(i).x, e.z - swPos(i).z) + board.jobs.get(id)!.length * 3;
          if (d < bestD) {
            bestD = d;
            best = id;
          }
        }
        board.jobs.get(best)!.push(i);
        ends.set(best, swPos(i));
      }
    }
    const stacked = () => sim.players.get(rider)?.ridingOn === base;

    function* pressJobs(id: string): Gen {
      plan();
      const jobs = [...(board.jobs.get(id) ?? [])];
      for (const i of jobs) {
        if (!pending(i)) continue;
        yield* interactWith(sim, id, `p06:sw:${i}`, 0.9);
        yield {};
      }
    }

    function* startRun(id: string): Gen {
      yield* goTo(sim, id, g.points.startStand.x, g.points.startStand.z, { tol: 0.4, sprint: true });
      yield* interactWith(sim, id, 'p06:start', 1.0);
      yield {};
    }

    function* baseTask(id: string): Gen {
      yield* goTo(sim, id, g.points.door.x, g.points.door.z, { tol: 0.8 });
      yield* braceAt(sim, id, g.points.center.x, g.points.center.z);
      while (!done()) {
        if (!rider) break;
        if (!sim.players.get(id)!.brace) yield { actions: [{ type: 'brace', on: true }] };
        if (!stacked()) {
          yield {};
          continue;
        }
        if (!runners.length && state().phase === 'idle') {
          yield* startRun(id);
          continue;
        }
        plan();
        if (!runners.length) yield* pressJobs(id);
        const h = board.high as number | null;
        if (h !== null && pending(h)) {
          const at = standFor(h);
          yield* goTo(sim, id, at.x, at.z, { tol: 0.3, sprint: true, timeout: 8 });
          yield* waitUntil(sim, () => !pending(h) || board.seq !== state().seq, 8);
        } else yield {};
      }
      yield { actions: [{ type: 'brace', on: false }] };
      if (!runners.length) yield* collectReward(sim, id, ID);
    }

    function* riderTask(id: string): Gen {
      yield* waitUntil(sim, () => !!sim.players.get(base)?.brace);
      while (!done()) {
        const me = sim.players.get(id)!;
        if (!me.ridingOn) {
          yield* climbOnto(sim, id, base, 10);
          continue;
        }
        plan();
        const h = board.high as number | null;
        if (h !== null && pending(h)) {
          const p = swPos(h);
          if (canReach(me, p.x, p.y, p.z, 0.05)) yield { ...lookAt(me, p), actions: [{ type: 'interact', target: `p06:sw:${h}` }] };
          else yield { ...lookAt(me, p) };
        } else yield {};
      }
    }

    function* runnerTask(id: string, k: number): Gen {
      yield* goTo(sim, id, g.points.door.x, g.points.door.z, { tol: 0.8 });
      yield* goTo(sim, id, g.points.center.x + (k ? 2 : -2), g.points.center.z + 1.5, { tol: 0.6 });
      while (!done()) {
        if (k === 0 && state().phase === 'idle' && (stacked() || !rider)) {
          yield* startRun(id);
          continue;
        }
        if (state().phase === 'warn' || state().phase === 'live') yield* pressJobs(id);
        yield {};
      }
      if (k === 0) yield* collectReward(sim, id, ID);
    }

    const tasks: Gen[] = [baseTask(base)];
    if (rider) tasks.push(riderTask(rider));
    runners.forEach((id, k) => tasks.push(runnerTask(id, k)));
    return tasks;
  },
});
