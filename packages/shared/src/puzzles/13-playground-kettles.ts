import { clueInRoom } from './mechanics';
import { GOURD_COLORS } from '../protocol';
import { definePuzzle, type Interactable, type PuzzleCtx } from '../puzzle-api';
import { collectReward, followPath, goTo, interactWith, lookAt, pickUp, placeInto, waitUntil, type Gen } from '../sim/bots';
import { localFrame } from '../sim/frame';
import { gapDoor, roomWalls, roomZone, tagged, type Gap, type RoomSpec } from './architecture';
import {
  inVolume,
  openRoom,
  releaseRoom,
  roomCrewReady,
  roomOccupants,
  syncRoom,
  toggleRoom,
  type RoomSealState,
} from './mechanics';
import { shuffle } from './symbols';

/**
 * Playground red rooms (research OPT-1, evidence 21-22). Two red rooms off the playground share a
 * soundproof interior window. Walkies are left at the doors and dead inside. Once both doors seal,
 * the black monitor in the kettle room lights a pattern of dots on a 4x4 grid; that player sets blue
 * tea kettles on the matching squares of the checkered floor in front of the window, and the partner
 * next door presses the same squares on their 4x4 button panel. Three rounds (2, 3, then 4 dots);
 * a wrong square scrambles the round. A red corner square marks cell (0, 0) on all three grids.
 */
const ID = '13-playground-kettles';
export const PLAY_ROOMS: RoomSpec = { x0: -6, x1: 6, z0: -6, z1: 0, h: 4.0, roof: true };
export const KETTLE_ROOM: RoomSpec = { ...PLAY_ROOMS, x1: 0 };
export const BUTTON_ROOM: RoomSpec = { ...PLAY_ROOMS, x0: 0 };
const GAP_K: Gap = { side: 's', at: -1.45, width: 1.2, height: 2.5 };
const GAP_B: Gap = { side: 's', at: 1.45, width: 1.2, height: 2.5 };
export const WINDOW = { z0: -4.6, z1: -1.4, y0: 0.9, y1: 2.4 };
export const GRID = 4;
export const ROUND_DOTS = [2, 3, 4];
/** Checkered floor square (row r from the north, column c from the west). */
export const floorCell = (i: number) => ({ x: -4.0 + (i % GRID) * 0.8, y: 0.12, z: -4.6 + Math.floor(i / GRID) * 0.8 });
export const panelButton = (i: number) => ({ x: 1.6 + (i % GRID) * 0.55, y: 2.25 - Math.floor(i / GRID) * 0.45, z: -5.72 });
export const MONITOR = { x: -0.17, y: 1.9, z: -5.25 };
export const KETTLE_HOMES: Array<[number, number]> = [
  [-5.3, -0.8],
  [-4.5, -0.8],
  [-3.7, -0.8],
  [-5.3, -1.7],
];

export interface PlaygroundState extends RoomSealState {
  round: number;
  lit: number[];
  previousPatterns: number[][];
  pressed: number[];
  floor: Array<string | null>;
  solved: boolean;
}

function newPattern(s: PlaygroundState, ctx: PuzzleCtx) {
  const old = s.previousPatterns[s.round];
  const pool = shuffle(Array.from({ length: GRID * GRID }, (_, i) => i), ctx.rand);
  const cells = pool.slice(0, ROUND_DOTS[s.round]);
  if (old && cells.every(i => old.includes(i))) cells[0] = pool[cells.length];
  s.lit = cells.sort((a, b) => a - b);
  s.previousPatterns[s.round] = s.lit;
  s.pressed = [];
}
function resetRooms(s: PlaygroundState, ctx: PuzzleCtx) {
  s.round = 0;
  s.lit = [];
  s.pressed = [];
  s.floor.fill(null);
  const L = localFrame(ctx.geom.frame);
  ctx
    .items()
    .filter((it) => it.owner === ID && it.kind === 'kettle')
    .forEach((it, k) => {
      const [x, z] = KETTLE_HOMES[k % KETTLE_HOMES.length];
      ctx.launchItem(it.id, L.p(x, 0.4, z), { x: 0, y: 0, z: 0 });
    });
}

export const playgroundKettles = definePuzzle<PlaygroundState>({
  id: ID,
  title: 'The Playground Rooms & Tea Kettle Grid',
  catalog: 13,
  anchorId: 'Plot_S2_D',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 2,
  build(frame) {
    const L = localFrame(frame);
    const doors = [gapDoor(L, 'p13:door:k-solid', PLAY_ROOMS, GAP_K), gapDoor(L, 'p13:door:b-solid', PLAY_ROOMS, GAP_B)];
    const quiet = { soundproof: true, disableWalkie: true, stripKindsOnEntry: ['walkie' as const], requiredForSeal: true };
    const w = WINDOW;
    const interactables: Interactable[] = [
      { id: 'p13:door:k', kind: 'button', verb: 'Close both doors', ...L.p(-2.7, 1.2, -0.27) },
      { id: 'p13:door:b', kind: 'button', verb: 'Close both doors', ...L.p(2.7, 1.2, -0.27) },
      ...Array.from({ length: GRID * GRID }, (_, i): Interactable => {
        const c = floorCell(i);
        return { id: `p13:floor:${i}`, kind: 'socket', accepts: ['kettle'], verb: 'Set the kettle on this square', reach: 0.2, ...L.p(c.x, c.y, c.z) };
      }),
      ...Array.from({ length: GRID * GRID }, (_, i): Interactable => {
        const c = panelButton(i);
        return { id: `p13:btn:${i}`, kind: 'button', verb: 'Press square', ...L.p(c.x, c.y, c.z) };
      }),
    ];
    return {
      frame,
      interactables,
      doors,
      zones: [roomZone(L, 'p13:kettles', KETTLE_ROOM, { ...quiet, doorId: doors[0].id }), roomZone(L, 'p13:buttons', BUTTON_ROOM, { ...quiet, doorId: doors[1].id })],
      solids: [
        ...roomWalls(L, 'p13', { ...PLAY_ROOMS, gaps: [GAP_K, GAP_B] }),
        // Partition with the interior window: wall either side, sill and lintel, fixed glass between.
        tagged(L.box(0, (PLAY_ROOMS.z0 + w.z0) / 2, 0.12, (w.z0 - PLAY_ROOMS.z0) / 2, 0, PLAY_ROOMS.h), 'p13:partition'),
        tagged(L.box(0, (w.z1 + PLAY_ROOMS.z1) / 2, 0.12, (PLAY_ROOMS.z1 - w.z1) / 2, 0, PLAY_ROOMS.h), 'p13:partition'),
        tagged(L.box(0, (w.z0 + w.z1) / 2, 0.12, (w.z1 - w.z0) / 2, 0, w.y0), 'p13:partition'),
        tagged(L.box(0, (w.z0 + w.z1) / 2, 0.12, (w.z1 - w.z0) / 2, w.y1, PLAY_ROOMS.h), 'p13:partition'),
        tagged(L.box(0, (w.z0 + w.z1) / 2, 0.04, (w.z1 - w.z0) / 2, w.y0, w.y1), 'p13:window'),
      ],
      spawns: [L.p(-1.5, 0, 5), L.p(1.5, 0, 5), L.p(0, 0, 6.5), L.p(3, 0, 6)],
      dispense: L.p(0, 1, 1.8),
      points: {
        outK: L.p(-1.45, 0, 1.4),
        inK: L.p(-1.45, 0, -1.1),
        outB: L.p(1.45, 0, 1.4),
        inB: L.p(1.45, 0, -1.1),
        ready: L.p(-0.75, 0, -3.0),
        watch: L.p(0.8, 0, -3.0),
        windowA: L.p(-0.2, 1.7, -3.0),
        windowB: L.p(0.2, 1.7, -3.0),
        monitor: L.p(MONITOR.x, MONITOR.y, MONITOR.z),
        panel: L.p(2.4, 0, -4.9),
        aisle: L.p(-0.75, 0, -1.6),
        light: L.p(0, 2.9, -3),
      },
    };
  },
  createState(ctx) {
    const L = localFrame(ctx.geom.frame);
    KETTLE_HOMES.forEach(([x, z]) => ctx.spawnItem({ kind: 'kettle', color: '#2f6fd6', ...L.p(x, 0.24, z), resting: true, yaw: L.yaw(Math.PI / 2) }));
    const s: PlaygroundState = { ...openRoom(), round: 0, lit: [], previousPatterns: [], pressed: [], floor: Array(GRID * GRID).fill(null), solved: false };
    return s;
  },
  interact(s, ev, ctx) {
    const id = ev.target.id;
    if (id.startsWith('p13:door:')) {
      const change = toggleRoom(s, s.solved, ctx);
      if (change === 'sealed') newPattern(s, ctx);
      if (change === 'reset') resetRooms(s, ctx);
      return true;
    }
    if (id.startsWith('p13:floor:')) {
      const i = Number(id.split(':')[2]);
      if (ev.carried?.kind === 'kettle' && ev.carried.owner === ID && !s.floor[i]) {
        ctx.socketItem(ev.carried.id, id, ev.target, ev.player.yaw);
        s.floor[i] = ev.carried.id;
        s.pressed = [];
        ctx.sfx('place', ev.target);
      } else if (!ev.carried && s.floor[i] && ctx.giveItem(s.floor[i]!, ev.player.id)) {
        s.floor[i] = null;
        s.pressed = [];
      }
      return true;
    }
    if (id.startsWith('p13:btn:')) {
      if (s.solved || s.door !== 'sealed' || !roomOccupants(ctx, 'p13:buttons').some((p) => p.id === ev.player.id)) return true;
      const i = Number(id.split(':')[2]);
      // The panel can repeat a physical signal only after a complete layout.
      // An early press gives no information about which squares are lit.
      if (s.floor.filter(Boolean).length !== s.lit.length) {
        ctx.sfx('buzz', ev.target);
        return true;
      }
      if (!s.lit.includes(i) || !s.lit.every(k => s.floor[k])) {
        // A wrong layout or square scrambles the round.
        ctx.sfx('buzz', ev.target);
        newPattern(s, ctx);
        return true;
      }
      if (s.pressed.includes(i)) return true;
      s.pressed.push(i);
      ctx.sfx('press', ev.target);
      if (s.pressed.length === s.lit.length) {
        s.round++;
        ctx.sfx('chime', ctx.geom.points.light);
        if (s.round >= ROUND_DOTS.length) {
          s.solved = true;
          releaseRoom(s);
          ctx.dispenseReward(ctx.geom.dispense);
        } else newPattern(s, ctx);
      }
      return true;
    }
    return false;
  },
  tick(s, ctx) {
    if (!s.solved && s.door === 'sealed' && !roomCrewReady(ctx)) {
      toggleRoom(s, false, ctx);
      resetRooms(s, ctx);
    }
  },
  syncGeometry(s, g) {
    syncRoom(s, g);
    const ready = s.floor.filter(Boolean).length === s.lit.length;
    for (const b of g.interactables) {
      if (b.id.startsWith('p13:btn:')) {
        b.enabled = !s.solved && s.door === 'sealed';
        b.verb = ready ? 'Press square' : `Wait for ${s.lit.length} kettles on the grid`;
      }
      if (!b.id.startsWith('p13:door:')) continue;
      b.enabled = !s.solved;
      b.verb = s.door === 'sealed' ? 'Open both doors and reset puzzle' : 'Close both doors';
    }
  },
  restoreSolved(s) { s.solved = true; },
  isSolved: (s) => s.solved,
  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as PlaygroundState;
    const kettleId = bots[0],
      buttonId = bots[1];
    const ready = () => {
      const k = sim.players.get(kettleId)!;
      return k.leftArm === 'up' && k.rightArm === 'up' && Math.hypot(k.x - g.points.ready.x, k.z - g.points.ready.z) < 0.7;
    };
    function* kettles(id: string): Gen {
      yield* followPath(sim, id, [g.points.outK, g.points.inK], { tol: 0.4 });
      yield* waitUntil(sim, () => inVolume(sim.players.get(buttonId)!, g.zones![1]));
      yield* interactWith(sim, id, 'p13:door:k');
      yield* waitUntil(sim, () => s().cluesVisible);
      while (!s().solved) {
        // Read the monitor, then make the floor match it.
        yield { ...lookAt(sim.players.get(id)!, g.points.monitor) };
        const round = s().round;
        if (!clueInRoom(g, sim.players.get(id), 'p13:kettles', s().cluesVisible)) return;
        const lit = [...s().lit];
        const wrong = s().floor.findIndex((k, i) => k && !lit.includes(i));
        const missing = lit.find((i) => !s().floor[i]);
        if (wrong >= 0) {
          yield* interactWith(sim, id, `p13:floor:${wrong}`, 0.9);
          if (missing !== undefined) yield* placeInto(sim, id, `p13:floor:${missing}`, 0.9);
          else {
            yield* goTo(sim, id, g.points.aisle.x, g.points.aisle.z, { tol: 0.4 });
            yield { actions: [{ type: 'drop' }] };
          }
          continue;
        }
        if (missing !== undefined) {
          const kettle = [...sim.items.values()].find((it) => it.owner === ID && it.kind === 'kettle' && !it.socket && !it.carriedBy);
          if (kettle && (yield* pickUp(sim, id, kettle.id))) yield* placeInto(sim, id, `p13:floor:${missing}`, 0.9);
          continue;
        }
        // Floor matches: stand at the window with both arms up until the round moves on.
        yield* goTo(sim, id, g.points.ready.x, g.points.ready.z, { tol: 0.3 });
        yield { ...lookAt(sim.players.get(id)!, g.points.windowB), actions: [{ type: 'arms', left: 'up', right: 'up' }] };
        yield* waitUntil(sim, () => s().round !== round || s().lit.join() !== lit.join() || s().solved, 30);
        yield { actions: [{ type: 'arms', left: 'down', right: 'down' }] };
      }
      yield* followPath(sim, id, [g.points.inK, g.points.outK]);
      yield* collectReward(sim, id, ID);
    }
    function* buttons(id: string): Gen {
      yield* followPath(sim, id, [g.points.outB, g.points.inB, g.points.watch], { tol: 0.4 });
      while (!s().solved) {
        yield { ...lookAt(sim.players.get(id)!, g.points.windowA) };
        if (!s().cluesVisible || !ready()) continue;
        // Kettles seen through the window name the squares.
        const marked = s()
          .floor.map((k, i) => (k ? i : -1))
          .filter((i) => i >= 0);
        const round = s().round;
        for (const i of marked) {
          if (s().round !== round || s().solved) break;
          yield* interactWith(sim, id, `p13:btn:${i}`, 0.7);
        }
        yield* goTo(sim, id, g.points.watch.x, g.points.watch.z, { tol: 0.3 });
        yield* waitUntil(sim, () => !ready() || s().solved, 15);
      }
    }
    return bots.map((bid, i) => (i === 0 ? kettles(bid) : i === 1 ? buttons(bid) : (function* (): Gen {})()));
  },
});
