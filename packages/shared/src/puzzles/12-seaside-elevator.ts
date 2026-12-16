import { shuffle } from './symbols';
import { GOURD_COLORS } from '../protocol';
import { definePuzzle, type Interactable, type PuzzleCtx, type PuzzleGeometry } from '../puzzle-api';
import { collectReward, followPath, goTo, interactWith, lookAt, pickUp, placeInto, waitUntil, type Gen } from '../sim/bots';
import { localFrame } from '../sim/frame';
import { getPad } from '../world/terrain';
import type { Solid } from '../world/physics';
import { gapDoor, roomWalls, roomZone, tagged, type Gap, type RoomSpec } from './architecture';
import {
  adjustCounter,
  clueInRoom,
  inVolume,
  newCounter,
  openRoom,
  releaseRoom,
  returnToDisplay,
  roomOccupants,
  submitCounter,
  syncRoom,
  tickCounter,
  type CounterEvaluator,
  type RoomSealState,
} from './mechanics';

/**
 * Seaside two-building counting puzzle (research S2-4, evidence 16-18). Beach house A on the main
 * island shore seals behind whoever presses its ground-floor switch (soundproof, walkies dead), and a
 * wall of twelve screens flashes black head silhouettes. Upstairs a legend values the tiles (triangle =
 * 10 or 8 depending on the island, star = 5, slash = 1); the trapped player hangs tiles that add up to
 * the count on an elevator board and sends it up through the roof. Across the sea channel in house B
 * on the islet, the partner reads the raised board through a mounted telescope, decodes it with B's
 * own legend and dials the total into the counter. Only B's green ✓ unseals A.
 */
const ID = '12-seaside-elevator';
export const HOUSE_A: RoomSpec = { x0: -4, x1: 4, z0: -3.5, z1: 3.5, h: 6.2 };
const DOOR_A: Gap = { side: 'n', at: 0, width: 1.4, height: 2.6 };
export const UPPER = 3.4;
export const ELEVATOR_RISE = 3.6;
export const COUNT_TILES = ['triangle', 'star', 'slash'] as const;
/** Tile counts in the upstairs tray: three triangles, two stars, five slashes. */
export const COUNT_SUPPLY = [3, 2, 5];
export const elevatorHook = (i: number) => ({ x: -1.5 + i * 0.5, y: UPPER + 1.45, z: 0.82 });
export const headScreen = (i: number) => ({ x: -1.65 + (i % 4) * 1.1, y: 0.95 + Math.floor(i / 4) * 0.72, z: 3.3 });
/** House B, relative to A's frame: across the channel to local +Z. */
export const HOUSE_B_Z = 56;

export interface SeasideState extends RoomSealState {
  /** heads[i]: silhouettes on screen i this session. */
  heads: number[];
  count: number;
  previousCount?: number;
  /** Island value of a triangle tile (the legends show it as dots). */
  triangle: number;
  flashAt: number;
  hooks: Array<string | null>;
  raised: boolean;
  /** Elevator travel 0 (down) .. 1 (through the roof). */
  lift: number;
  counter: CounterEvaluator;
  solved: boolean;
}
/** The roof hatch and upstairs do not expose the downstairs flash. */
export function seasideHeadsVisible(g: PuzzleGeometry, viewer: import('../math/vec').Vec3 | undefined, s: SeasideState, time: number): boolean {
  return clueInRoom(g, viewer, 'p12:house-a', s.cluesVisible && s.door === 'sealed' &&
    time >= s.flashAt && time < s.flashAt + 5) && viewer!.y < g.frame.y + UPPER - 1;
}

export const tileValue = (s: Pick<SeasideState, 'triangle'>, kind: number) => [s.triangle, 5, 1][kind] ?? 0;

/** Greedy decomposition used by the solver (and handy for tests): largest tiles first, within supply. */
export function decompose(count: number, triangle: number): number[] {
  const out: number[] = [];
  let rest = count;
  [triangle, 5, 1].forEach((v, k) => {
    for (let n = 0; n < COUNT_SUPPLY[k] && rest >= v; n++) {
      out.push(k);
      rest -= v;
    }
  });
  return rest === 0 ? out : [];
}

function newCount(s: SeasideState, ctx: PuzzleCtx) {
  const choices = Array.from({ length: 19 }, (_, k) => k + 11)
    .filter(n => n !== s.previousCount && decompose(n, s.triangle).length <= s.hooks.length);
  s.count = choices[Math.floor(ctx.rand() * choices.length)];
  // Each monitor has three seats. Sample without replacement so even a
  // repeating source of randomness has a bounded amount of work.
  const seats = shuffle(Array.from({ length: 36 }, (_, i) => Math.floor(i / 3)), ctx.rand);
  s.heads = Array(12).fill(0);
  for (const screen of seats.slice(0, s.count)) s.heads[screen]++;
}

function raisedTotal(s: SeasideState, ctx: PuzzleCtx): number {
  return s.hooks.reduce((sum, id, i) => {
    const tile = id ? ctx.getItem(id) : undefined;
    if (!tile || tile.owner !== ID || tile.socket !== `p12:hook:${i}`) return sum;
    return sum + tileValue(s, tile.symbol ?? -1);
  }, 0);
}
function trayPoint(k: number) {
  return { x: -1.5 + k * 0.5, y: UPPER + 1.15, z: -3.0 };
}
function resetSession(s: SeasideState, ctx: PuzzleCtx) {
  s.previousCount = s.count;
  s.count = 0;
  s.heads = [];
  s.flashAt = -99;
  s.hooks.fill(null);
  s.raised = false;
  s.lift = 0;
  s.counter = newCounter();
  const L = localFrame(ctx.geom.frame);
  ctx
    .items()
    .filter((it) => it.owner === ID && it.kind === 'tablet')
    .forEach((it, k) => {
      const p = trayPoint(k);
      returnToDisplay(ctx, it, L.p(p.x, p.y, p.z), L.yaw(Math.PI));
    });
}

export const seasideElevator = definePuzzle<SeasideState>({
  id: ID,
  title: 'The Seaside Houses & Rooftop Elevator Board',
  catalog: 12,
  anchorId: 'Plot_S2_C',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 2,
  build(frame) {
    const L = localFrame(frame);
    const bY = getPad('Plot_S2_C:b').y - frame.y;
    const door = gapDoor(L, 'p12:door', HOUSE_A, DOOR_A);
    const solids: Solid[] = [
      ...roomWalls(L, 'p12', { ...HOUSE_A, gaps: [DOOR_A] }),
      // Upper floor slab with the stairwell left open over the ramp (west side).
      tagged(L.box(0.85, 0, 3.15, 3.5, UPPER - 0.2, UPPER), 'p12:slab'),
      tagged(L.box(-3.15, -2.75, 0.85, 0.75, UPPER - 0.2, UPPER), 'p12:slab'),
      { ...L.ramp(-3.1, 0.4, 0.75, 2.4, 0, UPPER - 0.05, Math.PI), id: 'p12:stair' },
      tagged(L.box(0.75, -3.05, 2.65, 0.3, UPPER, UPPER + 0.85), 'p12:shelf'),
      // Guard rail along the open stairwell.
      tagged(L.box(-2.25, 0.75, 0.05, 2.75, UPPER, UPPER + 1.0), 'p12:rail'),
      // Elevator housing under the board, and the roof around its hatch.
      tagged(L.box(0, 0.55, 1.95, 0.12, UPPER, UPPER + 0.55), 'p12:housing'),
      tagged(L.box(0, -1.6, 4.1, 1.95, HOUSE_A.h, HOUSE_A.h + 0.2), 'p12:roof'),
      tagged(L.box(0, 2.4, 4.1, 1.2, HOUSE_A.h, HOUSE_A.h + 0.2), 'p12:roof'),
      tagged(L.box(-3.05, 0.75, 1.05, 0.5, HOUSE_A.h, HOUSE_A.h + 0.2), 'p12:roof'),
      tagged(L.box(3.05, 0.75, 1.05, 0.5, HOUSE_A.h, HOUSE_A.h + 0.2), 'p12:roof'),
      // House B: telescope window facing A (north), door to the islet (south).
      tagged(L.box(-2.35, HOUSE_B_Z - 3, 0.65, 0.15, bY, bY + 3), 'p12:b-wall'),
      tagged(L.box(2.35, HOUSE_B_Z - 3, 0.65, 0.15, bY, bY + 3), 'p12:b-wall'),
      tagged(L.box(0, HOUSE_B_Z - 3, 1.7, 0.15, bY, bY + 1.05), 'p12:b-wall'),
      tagged(L.box(0, HOUSE_B_Z - 3, 1.7, 0.15, bY + 2.45, bY + 3), 'p12:b-wall'),
      tagged(L.box(-3, HOUSE_B_Z, 0.15, 3, bY, bY + 3), 'p12:b-wall'),
      tagged(L.box(3, HOUSE_B_Z, 0.15, 3, bY, bY + 3), 'p12:b-wall'),
      tagged(L.box(-1.95, HOUSE_B_Z + 3, 1.05, 0.15, bY, bY + 3), 'p12:b-wall'),
      tagged(L.box(1.95, HOUSE_B_Z + 3, 1.05, 0.15, bY, bY + 3), 'p12:b-wall'),
      tagged(L.box(0, HOUSE_B_Z + 3, 0.9, 0.15, bY + 2.4, bY + 3), 'p12:b-wall'),
      tagged(L.box(0, HOUSE_B_Z, 3.15, 3.15, bY + 3, bY + 3.2), 'p12:b-roof'),
      tagged(L.box(1.9, HOUSE_B_Z - 0.6, 0.55, 0.3, bY, bY + 0.95), 'p12:b-console'),
    ];
    const board = { x: 0, y: UPPER + 1.45 + ELEVATOR_RISE, z: 0.82 };
    const interactables: Interactable[] = [
      { id: 'p12:seal', kind: 'button', verb: 'Seal the house and show the heads', ...L.p(1.5, 1.25, -3.3) },
      { id: 'p12:open', kind: 'button', verb: 'Open the door and reset puzzle', ...L.p(-1.5, 1.25, -3.3) },
      { id: 'p12:raise', kind: 'button', verb: 'Send the board up through the roof', ...L.p(2.45, UPPER + 1.15, 1.75) },
      ...Array.from({ length: 7 }, (_, i): Interactable => {
        const h = elevatorHook(i);
        return { id: `p12:hook:${i}`, kind: 'socket', accepts: ['tablet'], verb: 'Hang tile on the elevator board', reach: 0.3, ...L.p(h.x, h.y, h.z) };
      }),
      { id: 'p12:scope', kind: 'scope', verb: 'Look through the telescope', aim: L.p(board.x, board.y, board.z), fov: 9, ...L.p(0, bY + 1.6, HOUSE_B_Z - 2.45) },
      { id: 'p12:plus', kind: 'button', verb: 'Count up (+)', ...L.p(1.62, bY + 1.2, HOUSE_B_Z - 0.28) },
      { id: 'p12:minus', kind: 'button', verb: 'Count down (-)', ...L.p(1.98, bY + 1.2, HOUSE_B_Z - 0.28) },
      { id: 'p12:submit', kind: 'button', verb: 'Submit the count', ...L.p(2.34, bY + 1.1, HOUSE_B_Z - 0.28) },
    ];
    return {
      frame,
      interactables,
      doors: [door],
      zones: [
        roomZone(L, 'p12:house-a', HOUSE_A, { soundproof: true, disableWalkie: true, doorId: door.id }),
        roomZone(L, 'p12:house-b', { x0: -3, x1: 3, z0: HOUSE_B_Z - 3, z1: HOUSE_B_Z + 3, h: 3, y0: bY }),
      ],
      solids,
      spawns: [L.p(0.5, 0, -7.5), L.p(0.5, bY, HOUSE_B_Z + 6.5), L.p(-1.5, 0, -8), L.p(-1.5, bY, HOUSE_B_Z + 7)],
      dispense: L.p(-1.9, bY + 1.0, HOUSE_B_Z + 0.4),
      points: {
        outA: L.p(0, 0, -6),
        inA: L.p(0, 0, -2.2),
        screens: L.p(0, 1.6, 3.3),
        stairFoot: L.p(-2.0, 0, 2.7),
        stairBase: L.p(-3.1, 0, 2.55),
        stairTop: L.p(-3.1, UPPER, -2.6),
        landing: L.p(-1.8, UPPER, -2.4),
        hang: L.p(0, UPPER, 2.05),
        boardEast: L.p(2.95, UPPER, 0.4),
        boardSouth: L.p(2.6, UPPER, 2.1),
        board: L.p(board.x, board.y, board.z),
        outB: L.p(0, bY, HOUSE_B_Z + 5),
        inB: L.p(0, bY, HOUSE_B_Z + 1.8),
        scopeSpot: L.p(0, bY, HOUSE_B_Z - 1.5),
        consoleSpot: L.p(1.98, bY, HOUSE_B_Z + 0.75),
        light: L.p(0, UPPER + 2.6, 0),
        lightB: L.p(0, bY + 2.4, HOUSE_B_Z),
      },
    };
  },
  createState(ctx) {
    const L = localFrame(ctx.geom.frame);
    const s: SeasideState = {
      ...openRoom(),
      heads: [],
      count: 0,
      triangle: ctx.rand() < 0.5 ? 10 : 8,
      flashAt: -99,
      hooks: Array(7).fill(null),
      raised: false,
      lift: 0,
      counter: newCounter(),
      solved: false,
    };
    let k = 0;
    COUNT_SUPPLY.forEach((n, kind) => {
      for (let i = 0; i < n; i++, k++) {
        const p = trayPoint(k);
        ctx.spawnItem({ kind: 'tablet', tileSet: 'count', symbol: kind, color: '#f3efe6', ...L.p(p.x, p.y, p.z), resting: true, yaw: L.yaw(Math.PI) });
      }
    });
    return s;
  },
  interact(s, ev, ctx) {
    const id = ev.target.id;
    if (!id.startsWith('p12:')) return false;
    if (s.solved) return id.startsWith('p12:hook:') ? false : true;
    const inA = roomOccupants(ctx, 'p12:house-a').some((p) => p.id === ev.player.id);
    if (id === 'p12:seal') {
      if (!inA) return true;
      if (s.door === 'open') {
        const clear = !ctx.geom.doors!.some((d) => ctx.players.some((p) => inVolume(p, { ...d, hx: d.hx + 0.45, hz: d.hz + 0.45 })));
        if (!clear) return true;
        newCount(s, ctx);
        s.door = 'sealed';
        s.cluesVisible = true;
        ctx.sfx('clunk', ev.target);
      }
      // Once sealed, the same switch replays this session's flash.
      s.flashAt = ctx.time;
      ctx.sfx('alarm', ctx.geom.points.screens);
      return true;
    }
    if (id === 'p12:open') {
      if (s.door === 'sealed' && inA) {
        releaseRoom(s);
        s.revision++;
        resetSession(s, ctx);
        ctx.sfx('ratchet', ev.target);
      }
      return true;
    }
    if (id === 'p12:raise') {
      if (s.door === 'sealed' && inA && s.counter.phase !== 'ticking') {
        s.raised = !s.raised;
        ctx.sfx('ratchet', ctx.geom.points.board);
      }
      return true;
    }
    if (id === 'p12:plus' || id === 'p12:minus') {
      if (adjustCounter(s.counter, id === 'p12:plus' ? 1 : -1)) ctx.sfx('press', ev.target);
      return true;
    }
    if (id === 'p12:submit') {
      // Freeze both halves of the relay together. A wrong board gets the same
      // timed verdict as a wrong dial, so the button cannot reveal the count.
      if (s.door !== 'sealed' || s.flashAt < 0 || !s.raised || s.lift < 1 ||
          !submitCounter(s.counter, s.count, ctx.time, raisedTotal(s, ctx) === s.count))
        ctx.sfx('buzz', ev.target);
      return true;
    }
    if (id.startsWith('p12:hook:')) {
      if (s.raised || s.lift > 0.01 || s.counter.phase === 'ticking') return true;
      const i = Number(id.split(':')[2]);
      if (ev.carried?.kind === 'tablet' && ev.carried.owner === ID && !s.hooks[i]) {
        ctx.socketItem(ev.carried.id, id, ev.target, localFrame(ctx.geom.frame).yaw(0));
        s.hooks[i] = ev.carried.id;
        ctx.sfx('place', ev.target);
      } else if (!ev.carried && s.hooks[i] && ctx.giveItem(s.hooks[i]!, ev.player.id)) s.hooks[i] = null;
      return true;
    }
    return id !== 'p12:scope';
  },
  tick(s, ctx) {
    const was = s.lift;
    s.lift = Math.max(0, Math.min(1, s.lift + (s.raised ? 1 : -1) * ctx.dt * 0.55));
    if (s.lift !== was) {
      // Hung tiles ride the elevator.
      const L = localFrame(ctx.geom.frame);
      s.hooks.forEach((tid, i) => {
        const it = tid ? ctx.getItem(tid) : undefined;
        if (!it || it.socket !== `p12:hook:${i}`) return;
        const h = elevatorHook(i);
        Object.assign(it, L.p(h.x, h.y + s.lift * ELEVATOR_RISE, h.z));
      });
    }
    if (s.solved) return;
    if (s.door === 'sealed' && !roomOccupants(ctx, 'p12:house-a').length) {
      releaseRoom(s);
      s.revision++;
      resetSession(s, ctx);
    }
    if (tickCounter(s.counter, ctx, ctx.geom.points.lightB) && s.counter.phase === 'pass') {
      s.solved = true;
      s.raised = false;
      releaseRoom(s);
      ctx.dispenseReward(ctx.geom.dispense);
    }
  },
  syncGeometry(s, g) {
    syncRoom(s, g);
    const f = g.frame;
    const sealed = s.door === 'sealed';
    const editable = !s.solved && s.counter.phase !== 'ticking';
    for (const it of g.interactables) {
      if (it.id.startsWith('p12:hook:')) {
        const h = elevatorHook(Number(it.id.split(':')[2]));
        it.y = f.y + h.y + s.lift * ELEVATOR_RISE;
        it.enabled = editable && !s.raised && s.lift < 0.01;
      } else if (it.id === 'p12:seal') {
        it.enabled = !s.solved;
        it.verb = sealed ? 'Replay the heads' : 'Seal the house and show the heads';
      } else if (it.id === 'p12:raise') {
        it.enabled = editable && sealed;
        it.verb = s.raised ? 'Lower the board to change tiles' : 'Send the board up through the roof';
      } else if (it.id === 'p12:submit') {
        it.enabled = editable;
        it.verb = s.raised && s.lift === 1 ? 'Submit the count' : 'Wait for the rooftop board';
      } else if (it.id === 'p12:plus' || it.id === 'p12:minus') it.enabled = editable;
      else if (it.id === 'p12:open') it.enabled = !s.solved && sealed;
    }
  },
  restoreSolved(s) { s.solved = true; },
  isSolved: (s) => s.solved,
  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as SeasideState;
    function* houseA(id: string): Gen {
      yield* followPath(sim, id, [g.points.outA, g.points.inA], { tol: 0.4 });
      while (s().door !== 'sealed') {
        yield* interactWith(sim, id, 'p12:seal');
        yield {};
      }
      // Count the silhouettes while the screens are lit.
      yield { ...lookAt(sim.players.get(id)!, g.points.screens) };
      if (!seasideHeadsVisible(g, sim.players.get(id), s(), sim.time)) return;
      const counted = s().heads.reduce((a, b) => a + b, 0);
      yield* followPath(sim, id, [g.points.stairFoot], { tol: 0.4 });
      yield* goTo(sim, id, g.points.stairBase.x, g.points.stairBase.z, { tol: 0.2 });
      yield* followPath(sim, id, [g.points.stairTop, g.points.landing], { tol: 0.4 });
      // The legend upstairs prices the triangle for this island.
      const tiles = decompose(counted, s().triangle);
      for (let i = 0; i < tiles.length; i++) {
        const tile = [...sim.items.values()].find((it) => it.owner === ID && it.kind === 'tablet' && it.symbol === tiles[i] && !it.socket && !it.carriedBy);
        if (!tile) break;
        if (!(yield* pickUp(sim, id, tile.id))) {
          i--;
          continue;
        }
        // Round the east end of the elevator housing to the board's face, and back.
        yield* followPath(sim, id, [g.points.boardEast, g.points.boardSouth], { tol: 0.5 });
        yield* goTo(sim, id, g.interactables.find((it) => it.id === `p12:hook:${i}`)!.x, g.points.hang.z, { tol: 0.35 });
        yield* placeInto(sim, id, `p12:hook:${i}`);
        yield* followPath(sim, id, [g.points.boardSouth, g.points.boardEast], { tol: 0.6 });
      }
      yield* interactWith(sim, id, 'p12:raise');
      yield* waitUntil(sim, () => s().solved);
    }
    function* houseB(id: string): Gen {
      yield* followPath(sim, id, [g.points.outB, g.points.inB, g.points.scopeSpot], { tol: 0.35 });
      yield* interactWith(sim, id, 'p12:scope', 0.6);
      // Read the board only once it is up through the roof and in the telescope's view.
      yield* waitUntil(sim, () => s().lift > 0.98);
      const read = s()
        .hooks.map((t) => (t ? sim.items.get(t)?.symbol : undefined))
        .filter((k): k is number => k !== undefined)
        .reduce((a, k) => a + tileValue(s(), k), 0);
      yield* goTo(sim, id, g.points.consoleSpot.x, g.points.consoleSpot.z, { tol: 0.3 });
      while (s().counter.value !== read) yield* interactWith(sim, id, s().counter.value < read ? 'p12:plus' : 'p12:minus', 0.8);
      yield* interactWith(sim, id, 'p12:submit', 0.8);
      yield* waitUntil(sim, () => s().counter.phase === 'pass' || s().counter.phase === 'fail');
      board.verdict = s().counter.phase;
      yield* collectReward(sim, id, ID);
    }
    return bots.map((id, i) => (i === 0 ? houseA(id) : i === 1 ? houseB(id) : (function* (): Gen {})()));
  },
});
