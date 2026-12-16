import { GOURD_COLORS, type PlayerState } from '../protocol';
import { definePuzzle, type Interactable, type PuzzleCtx, type PuzzleGeometry } from '../puzzle-api';
import { collectReward, goTo, interactWith, lookAt, waitUntil, type Gen } from '../sim/bots';
import { localFrame } from '../sim/frame';
import { eyePos } from '../sim/interaction';
import type { Vec3 } from '../math/vec';
import type { Solid } from '../world/physics';
import { tagged } from './architecture';
import { adjustCounter, inVolume, newCounter, roomOccupants, submitCounter, tickCounter, type CounterEvaluator } from './mechanics';
import { shuffle } from './symbols';

/**
 * Green Tower blue signal arena (research S2-2, evidence 13-14). Ten tall blue lamp columns stand in a
 * green wire-fence ring, five turned toward each viewing pad behind deep side blinders. Start makes
 * black head silhouettes pop up in their three-segment lamps for 3.5 s; nobody can see both banks at
 * once, so the crew splits up, adds their counts and dials the total into the blue `+`/`-` counter.
 * Submit ticks the display down before the ✓ or X; every start and every miss re-randomises the heads.
 */
const ID = '11-blue-signal';
export const SIGNAL_FENCE_R = 10;
export const SIGNAL_SEGMENTS = 3;
export const SIGNAL_LEAD_IN = 2;
export const SIGNAL_FLASH = 3.5;
/** Display faces are visible within this angle of their normal (deep blinders either side). */
export const SIGNAL_VIEW_COS = Math.cos((55 * Math.PI) / 180);
export const SIGNAL_PADS = { west: { x: -7.4, z: 0 }, east: { x: 7.4, z: 0 } };
/** Column k: local position, lamp housing base height and the pad its face is turned toward. */
export const SIGNAL_COLUMNS = Array.from({ length: 10 }, (_, k) => {
  const west = k < 5;
  const j = k % 5;
  const x = (west ? -1 : 1) * (1.6 + Math.abs(j - 2) * 0.35);
  const z = (j - 2) * 2.1;
  const pad = west ? SIGNAL_PADS.west : SIGNAL_PADS.east;
  const base = 1.7 + ((k * 7) % 3) * 0.35;
  return { x, z, base, yaw: Math.atan2(pad.x - x, pad.z - z), west };
});

export interface SignalState {
  /** heads[k][seg]: a silhouette in that lamp segment this flash. */
  heads: boolean[][];
  total: number;
  /** Total of the most recent completed flash (what the counter is checked against). */
  answer: number | null;
  startAt: number;
  counter: CounterEvaluator;
  flashes: number;
  /** Only the players present at Start can observe their assigned bank. */
  viewers: { west: string[]; east: string[] };
  solved: boolean;
}

/** Lamp face centre and the point one metre straight out in front of it (world space). */
export function signalFace(geom: PuzzleGeometry, k: number): { at: Vec3; out: Vec3 } {
  return { at: geom.points[`col${k}`], out: geom.points[`colOut${k}`] };
}
/** Whether an eye at `eye` can read column k's face (inside its blinders and within 16 m). */
export function signalVisible(geom: PuzzleGeometry, k: number, eye: Vec3): boolean {
  const { at, out } = signalFace(geom, k);
  const nx = out.x - at.x,
    nz = out.z - at.z;
  const vx = eye.x - at.x,
    vy = eye.y - at.y,
    vz = eye.z - at.z;
  const d = Math.hypot(vx, vy, vz);
  if (d > 16 || d < 0.3) return false;
  return (nx * vx + nz * vz) / (Math.hypot(nx, nz) * Math.hypot(vx, vz)) > SIGNAL_VIEW_COS;
}
export const signalFlashing = (s: SignalState, time: number) =>
  time >= s.startAt + SIGNAL_LEAD_IN && time < s.startAt + SIGNAL_LEAD_IN + SIGNAL_FLASH;

export function canReadSignal(
  geom: PuzzleGeometry, state: SignalState, time: number, k: number, viewer: PlayerState | undefined,
): boolean {
  if (!viewer || !signalFlashing(state, time)) return false;
  const side = SIGNAL_COLUMNS[k].west ? 'west' : 'east';
  if (!state.viewers[side].includes(viewer.id)) return false;
  const pad = geom.zones!.find(z => z.id === 'p11:' + side)!;
  return inVolume(viewer, pad) && signalVisible(geom, k, eyePos(viewer));
}

function randomHeads(s: SignalState, ctx: PuzzleCtx) {
  // A replay must require a new count from both partners. Draw from the
  // remaining totals and feasible bank splits instead of retrying at random.
  const totals = Array.from({ length: 14 }, (_, i) => i + 11).filter(n => n !== s.total);
  const total = totals[Math.floor(ctx.rand() * totals.length)];
  const oldWest = s.heads.slice(0, 5).flat().filter(Boolean).length;
  const capacity = 5 * SIGNAL_SEGMENTS;
  const choices = Array.from({ length: capacity - 1 }, (_, i) => i + 1).filter(n =>
    n !== oldWest && total - n !== s.total - oldWest && total - n > 0 && total - n < capacity);
  const west = choices[Math.floor(ctx.rand() * choices.length)];
  s.heads = Array.from({ length: 10 }, () => Array(SIGNAL_SEGMENTS).fill(false));
  for (const [bank, count] of [west, total - west].entries()) {
    const slots = shuffle(Array.from({ length: capacity }, (_, i) => i), ctx.rand);
    for (const c of slots.slice(0, count)) s.heads[bank * 5 + Math.floor(c / SIGNAL_SEGMENTS)][c % SIGNAL_SEGMENTS] = true;
  }
  s.total = total;
}

export const blueSignal = definePuzzle<SignalState>({
  id: ID,
  title: 'The Blue Signal Head Count',
  catalog: 11,
  anchorId: 'Plot_S2_B',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 2,
  build(frame) {
    const L = localFrame(frame);
    const solids: Solid[] = [];
    // Fence ring with the gate gap at local +Z.
    const n = 30;
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n) * Math.PI * 2;
      if (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < 0.16) continue;
      const len = (2 * Math.PI * SIGNAL_FENCE_R) / n / 2 + 0.05;
      solids.push(tagged(L.box(Math.sin(a) * SIGNAL_FENCE_R, Math.cos(a) * SIGNAL_FENCE_R, len, 0.06, 0, 2.4, a), 'p11:fence'));
    }
    const points: Record<string, Vec3> = {};
    SIGNAL_COLUMNS.forEach((c, k) => {
      solids.push({ ...L.cyl(c.x, c.z, 0.16, 0, c.base + 1.7), id: 'p11:column' });
      const y = c.base + 0.85;
      points[`col${k}`] = L.p(c.x + Math.sin(c.yaw) * 0.3, y, c.z + Math.cos(c.yaw) * 0.3);
      points[`colOut${k}`] = L.p(c.x + Math.sin(c.yaw) * 1.3, y, c.z + Math.cos(c.yaw) * 1.3);
    });
    solids.push(tagged(L.box(0, 7.2, 0.7, 0.35, 0, 1.0), 'p11:console'));
    const interactables: Interactable[] = [
      { id: 'p11:start', kind: 'button', verb: 'Start lamps — crew on both viewing pads', ...L.p(SIGNAL_PADS.west.x - 0.9, 1.15, 1.3) },
      { id: 'p11:plus', kind: 'button', verb: 'Count up (+)', ...L.p(-0.32, 1.25, 6.82) },
      { id: 'p11:minus', kind: 'button', verb: 'Count down (-)', ...L.p(-0.32, 0.92, 6.82) },
      { id: 'p11:submit', kind: 'button', verb: 'Submit the count', ...L.p(0.42, 1.1, 6.82) },
    ];
    return {
      frame,
      interactables,
      zones: (['west', 'east'] as const).map((side) => ({
        ...L.box(SIGNAL_PADS[side].x, 0, 2.2, 2.2, 0, 5), id: `p11:${side}`,
      })),
      solids,
      spawns: [L.p(-1.5, 0, 13), L.p(1.5, 0, 13), L.p(0, 0, 14.5), L.p(-3, 0, 14)],
      dispense: L.p(1.9, 1.0, 7.3),
      points: {
        ...points,
        gate: L.p(0, 0, 11),
        inside: L.p(0, 0, 8.6),
        west: L.p(SIGNAL_PADS.west.x, 0, SIGNAL_PADS.west.z),
        east: L.p(SIGNAL_PADS.east.x, 0, SIGNAL_PADS.east.z),
        westLook: L.p(-1.6, 2.6, 0),
        eastLook: L.p(1.6, 2.6, 0),
        console: L.p(0, 0, 6.1),
        light: L.p(0, 2, 7.2),
      },
    };
  },
  createState(ctx) {
    const s: SignalState = { heads: [], total: 0, answer: null, startAt: -99, counter: newCounter(), flashes: 0, viewers: { west: [], east: [] }, solved: false };
    randomHeads(s, ctx);
    return s;
  },
  interact(s, ev, ctx) {
    const id = ev.target.id;
    if (!id.startsWith('p11:')) return false;
    if (s.solved) return true;
    if (id === 'p11:start') {
      if (s.counter.phase === 'ticking') return true;
      const west = roomOccupants(ctx, 'p11:west').map(p => p.id);
      const east = roomOccupants(ctx, 'p11:east').map(p => p.id);
      if (!west.length || !east.length) {
        ctx.sfx('buzz', ev.target);
        return true;
      }
      // A run already in progress can't be cut short and re-rolled.
      if (ctx.time < s.startAt + SIGNAL_LEAD_IN + SIGNAL_FLASH) return true;
      // An interrupted or missed flash has already prepared its next pattern.
      if (s.startAt >= 0) randomHeads(s, ctx);
      s.viewers = { west, east };
      s.counter = newCounter();
      s.answer = null;
      s.startAt = ctx.time;
      ctx.sfx('clunk', ev.target);
      return true;
    }
    if (id === 'p11:plus' || id === 'p11:minus') {
      if (adjustCounter(s.counter, id === 'p11:plus' ? 1 : -1)) ctx.sfx('press', ev.target);
      return true;
    }
    if (id === 'p11:submit') {
      if (s.answer === null || !submitCounter(s.counter, s.answer, ctx.time)) ctx.sfx('buzz', ev.target);
      return true;
    }
    return true;
  },
  tick(s, ctx) {
    if (s.solved) return;
    const end = s.startAt + SIGNAL_LEAD_IN + SIGNAL_FLASH;
    if (s.startAt >= 0 && s.answer === null && ctx.time < end &&
      !(['west', 'east'] as const).every(side =>
        roomOccupants(ctx, 'p11:' + side).some(p => s.viewers[side].includes(p.id)))) {
      randomHeads(s, ctx);
      s.startAt = -99;
      s.counter = newCounter();
      ctx.sfx('buzz', ctx.geom.points.light);
    }
    if (s.startAt >= 0 && s.answer === null && ctx.time >= end) {
      s.answer = s.total;
      s.flashes++;
    }
    if (tickCounter(s.counter, ctx, ctx.geom.points.light)) {
      if (s.counter.phase === 'pass') {
        s.solved = true;
        ctx.dispenseReward(ctx.geom.dispense);
      } else {
        // A miss scrambles the lamps: count again.
        randomHeads(s, ctx);
        s.answer = null;
        s.startAt = -99;
      }
    }
  },
  syncGeometry(s, g) {
    for (const it of g.interactables) it.enabled = !s.solved;
  },
  restoreSolved(s) { s.solved = true; },
  isSolved: (s) => s.solved,
  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as SignalState;
    board.counts = {} as Record<string, number>;
    board.ready = new Set<string>();
    const viewers = bots.slice(0, 2);
    function* view(id: string, side: 'west' | 'east'): Gen {
      const pad = g.points[side];
      yield* goTo(sim, id, g.points.gate.x, g.points.gate.z, { tol: 0.8 });
      yield* goTo(sim, id, pad.x, pad.z, { tol: 0.3 });
      while (!s().solved) {
        board.ready.add(id);
        const me = sim.players.get(id)!;
        yield { ...lookAt(me, g.points[`${side}Look`]) };
        if (side === 'west' && viewers.every((v) => board.ready.has(v)) && board.counts[id] === undefined && sim.time >= s().startAt + SIGNAL_LEAD_IN + SIGNAL_FLASH) {
          yield* interactWith(sim, id, 'p11:start', 1.2);
          yield* goTo(sim, id, pad.x, pad.z, { tol: 0.3 });
        }
        // Count only the faces actually readable from here during the flash.
        if (!signalFlashing(s(), sim.time)) continue;
        let n = 0;
        for (let k = 0; k < 10; k++) if (canReadSignal(g, s(), sim.time, k, me)) n += s().heads[k].filter(Boolean).length;
        board.counts[id] = n;
        yield* waitUntil(sim, () => !signalFlashing(s(), sim.time));
        // Call the count out loud; it has to carry across the arena.
        const other = sim.players.get(viewers.find((v) => v !== id)!)!;
        if (sim.hearingGain(sim.players.get(id)!, other) > 0.15) board.heard = { ...(board.heard ?? {}), [id]: n };
        if (side === 'west') {
          yield* dial(id);
          return;
        }
        yield* waitUntil(sim, () => board.counts[id] === undefined || s().solved);
      }
    }
    function* dial(id: string): Gen {
      yield* waitUntil(sim, () => viewers.every((v) => board.heard?.[v] !== undefined), 10);
      const total = viewers.reduce((a, v) => a + (board.heard?.[v] ?? 0), 0);
      yield* goTo(sim, id, g.points.gate.x - 1, g.points.gate.z - 2, { tol: 0.6 });
      yield* goTo(sim, id, g.points.console.x, g.points.console.z, { tol: 0.3 });
      while (s().counter.value !== total) yield* interactWith(sim, id, s().counter.value < total ? 'p11:plus' : 'p11:minus', 0.8);
      yield* interactWith(sim, id, 'p11:submit', 0.8);
      yield* waitUntil(sim, () => s().counter.phase === 'pass' || s().counter.phase === 'fail');
      if (s().counter.phase === 'pass') {
        yield* collectReward(sim, id, ID);
        return;
      }
      board.counts = {};
      board.heard = {};
      yield* view(id, 'west');
    }
    return bots.map((id, i) => (i === 0 ? view(id, 'west') : i === 1 ? view(id, 'east') : (function* (): Gen {})()));
  },
});
