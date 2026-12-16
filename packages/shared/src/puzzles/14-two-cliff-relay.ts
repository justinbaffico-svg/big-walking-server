import { clueInRoom, readerChangedSides, roomOccupants } from './mechanics';
import { GOURD_COLORS } from '../protocol';
import { definePuzzle, type Interactable, type PuzzleCtx, type PuzzleZone } from '../puzzle-api';
import { followPath, goTo, interactWith, lookAt, waitUntil, collectReward, type Gen } from '../sim/bots';
import { localFrame } from '../sim/frame';
import type { Solid } from '../world/physics';
import { roomWalls, tagged, type Gap, type RoomSpec } from './architecture';

/**
 * Two-cliff grey rooms (research S4-5, evidence 19). Two identical grey concrete rooms sit on granite
 * cliffs either side of a chasm, each with a yellow wire-mesh balcony cage hanging out over the gap
 * close enough to shout across. One room has 24 bulbs in distinct clusters (a triangle of three, a
 * diagonal pair, an arch, a lone high bulb, a diamond on the curved corner...); the other has a red
 * button wherever the first has a bulb. One bulb lights per round, but only while somebody is in the
 * light room (its cage counts); a button only counts while the light room is occupied, and a wrong one
 * empties the meter. Five rounds fill it.
 */
const ID = '14-two-cliff-relay';
export const CLIFF_H = 5;
export const ROOM_H = 4.0;
const ROOM_A: RoomSpec = { x0: -4, x1: 4, z0: -11, z1: -5, h: ROOM_H, y0: CLIFF_H, roof: true };
const ROOM_B: RoomSpec = { x0: -4, x1: 4, z0: 5, z1: 11, h: ROOM_H, y0: CLIFF_H, roof: true };
const DOOR_A: Gap = { side: 'w', at: -8, width: 1.3, height: 2.5 };
const BALCONY_A: Gap = { side: 's', at: 0, width: 1.2, height: 2.4 };
const DOOR_B: Gap = { side: 'e', at: 8, width: 1.3, height: 2.5 };
const BALCONY_B: Gap = { side: 'n', at: 0, width: 1.2, height: 2.4 };
export const CLIFF_ROUNDS = 5;

/**
 * The 24 fixtures in room coordinates: u runs from the door wall (u = -4) to the back wall (u = 4),
 * v from the left wall (v = -3) to the balcony wall (v = 3); (nu, nv) is the wall normal into the room.
 */
type Fixture = { u: number; v: number; y: number; nu: number; nv: number; cluster: string };
const W = 3.85;
const D = 2.85;
const C = Math.SQRT1_2;
export const CLIFF_FIXTURES: Fixture[] = [
  // Door wall: one lone bulb.
  { u: -W, v: 2.0, y: 2.55, nu: 1, nv: 0, cluster: 'door-lone' },
  // Left wall: a triangle of three, and a diagonal pair.
  { u: -2.4, v: -D, y: 1.2, nu: 0, nv: 1, cluster: 'triangle' },
  { u: -1.6, v: -D, y: 1.2, nu: 0, nv: 1, cluster: 'triangle' },
  { u: -2.0, v: -D, y: 1.9, nu: 0, nv: 1, cluster: 'triangle' },
  { u: 0.2, v: -D, y: 1.0, nu: 0, nv: 1, cluster: 'diagonal' },
  { u: 0.9, v: -D, y: 1.7, nu: 0, nv: 1, cluster: 'diagonal' },
  // Back wall: an arch of five, a lone high bulb over it and a low row of three.
  ...[-1.6, -0.8, 0, 0.8, 1.6].map((v) => ({ u: W, v, y: 1.55 + 0.55 * Math.cos((v / 1.6) * (Math.PI / 2)), nu: -1, nv: 0, cluster: 'arch' })),
  { u: W, v: 0, y: 2.7, nu: -1, nv: 0, cluster: 'high' },
  ...[-0.8, 0, 0.8].map((v) => ({ u: W, v, y: 0.6, nu: -1, nv: 0, cluster: 'row' })),
  // Curved back-left corner: a diamond of four.
  ...[
    [0, 0.42],
    [-0.36, 0],
    [0.36, 0],
    [0, -0.42],
  ].map(([t, dy]) => ({ u: 3.3 + t * C, v: -2.3 + t * C, y: 1.6 + dy, nu: -C, nv: C, cluster: 'diamond' })),
  // Balcony wall: a column of three and a pair.
  ...[0.8, 1.5, 2.2].map((y) => ({ u: -1.4, v: D, y, nu: 0, nv: -1, cluster: 'column' })),
  { u: 1.8, v: D, y: 1.3, nu: 0, nv: -1, cluster: 'pair' },
  { u: 2.5, v: D, y: 1.3, nu: 0, nv: -1, cluster: 'pair' },
];

/** Local position (x, y above the pad, z) and facing yaw of fixture i in room A or B. */
export function cliffFixture(i: number, room: 'A' | 'B') {
  const f = CLIFF_FIXTURES[i];
  // Room B is room A turned half a circle about the chasm, so "the same spot" reads identically.
  const s = room === 'A' ? 1 : -1;
  const x = s * f.u,
    z = room === 'A' ? -8 + f.v : 8 - f.v;
  return { x, y: CLIFF_H + f.y, z, yaw: Math.atan2(s * f.nu, s * f.nv) };
}

export interface CliffState {
  lit: number;
  round: number;
  /** Light room occupied (bulb on, buttons live). */
  live: boolean;
  /** Players who could see this particular bulb, including those now outside. */
  readers: string[];
  solved: boolean;
}

function nextBulb(s: CliffState, ctx: PuzzleCtx) {
  s.readers = [];
  const old = s.lit;
  do s.lit = Math.floor(ctx.rand() * CLIFF_FIXTURES.length);
  while (s.lit === old);
}

export const twoCliffRelay = definePuzzle<CliffState>({
  id: ID,
  title: 'The Two-Cliff Light & Button Rooms',
  catalog: 14,
  anchorId: 'Plot_S2_E',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 2,
  build(frame) {
    const L = localFrame(frame);
    const y = CLIFF_H;
    const cage = (z0: number, z1: number, tag: string): Solid[] => [
      tagged(L.box(0, (z0 + z1) / 2, 1.6, (z1 - z0) / 2, y - 0.2, y), `${tag}-floor`),
      tagged(L.box(-1.6, (z0 + z1) / 2, 0.05, (z1 - z0) / 2, y, y + 2.4), tag),
      tagged(L.box(1.6, (z0 + z1) / 2, 0.05, (z1 - z0) / 2, y, y + 2.4), tag),
      tagged(L.box(0, z0 < 0 ? z1 : z0, 1.6, 0.05, y, y + 2.4), tag),
      tagged(L.box(0, (z0 + z1) / 2, 1.65, (z1 - z0) / 2, y + 2.4, y + 2.5), tag),
    ];
    const solids: Solid[] = [
      tagged(L.box(0, -10, 6, 5, 0, CLIFF_H), 'p14:cliff'),
      tagged(L.box(0, 10, 6, 5, 0, CLIFF_H), 'p14:cliff'),
      { ...L.ramp(-7.25, -12, 1.25, 5, 0, CLIFF_H), id: 'p14:ramp' },
      { ...L.ramp(7.25, 12, 1.25, 5, 0, CLIFF_H, Math.PI), id: 'p14:ramp' },
      ...roomWalls(L, 'p14:a', { ...ROOM_A, gaps: [DOOR_A, BALCONY_A] }),
      ...roomWalls(L, 'p14:b', { ...ROOM_B, gaps: [DOOR_B, BALCONY_B] }),
      // The curved corner, as its chord, in both rooms.
      { ...L.box(3.42, -10.42, 0.85, 0.08, y, y + ROOM_H, -Math.PI / 4), id: 'p14:a:corner' },
      { ...L.box(-3.42, 10.42, 0.85, 0.08, y, y + ROOM_H, -Math.PI / 4), id: 'p14:b:corner' },
      ...cage(-5, -2.4, 'p14:cage'),
      ...cage(2.4, 5, 'p14:cage'),
    ];
    const zone = (id: string, z0: number, z1: number): PuzzleZone => ({ ...L.box(0, (z0 + z1) / 2, 3.85, (z1 - z0) / 2, y, y + ROOM_H), id });
    const interactables: Interactable[] = CLIFF_FIXTURES.map((_, i): Interactable => {
      const f = cliffFixture(i, 'B');
      return { id: `p14:btn:${i}`, kind: 'button', verb: 'Press', ...L.p(f.x + Math.sin(f.yaw) * 0.12, f.y, f.z + Math.cos(f.yaw) * 0.12) };
    });
    return {
      frame,
      interactables,
      // The cages keep a clue live, but only the open-air section carries a
      // conversation over the gap. Keep the concrete rooms separate.
      zones: [
        { ...zone('p14:lights', -10.85, -2.45), disableWalkie: true },
        { ...zone('p14:buttons', 2.45, 10.85), disableWalkie: true },
        { ...zone('p14:quietA', -11, -5), soundproof: true },
        { ...zone('p14:quietB', 5, 11), soundproof: true },
      ],
      solids,
      spawns: [L.p(-7.25, 0, -19), L.p(7.25, 0, 19), L.p(-5.5, 0, -19.5), L.p(5.5, 0, 19.5)],
      dispense: L.p(0, 1, 0),
      points: {
        rampA0: L.p(-7.25, 0, -16.6),
        rampA1: L.p(-7.25, y, -7.5),
        doorA: L.p(-5.0, y, -8),
        inA: L.p(-2.6, y, -8),
        lookA: L.p(0.4, y, -7.6),
        balconyA: L.p(0, y, -5.6),
        cageA: L.p(0, y, -3.1),
        rampB0: L.p(7.25, 0, 16.6),
        rampB1: L.p(7.25, y, 7.5),
        doorB: L.p(5.0, y, 8),
        inB: L.p(2.6, y, 8),
        balconyB: L.p(0, y, 5.6),
        cageB: L.p(0, y, 3.1),
        roomB: L.p(0, y, 7.8),
        lightA: L.p(0, y + 2.9, -2.6),
        lightB: L.p(0, y + 2.9, 2.6),
        gap: L.p(0, 0, 0),
      },
    };
  },
  createState(ctx) {
    const s: CliffState = { lit: -1, round: 0, live: false, readers: [], solved: false };
    nextBulb(s, ctx);
    return s;
  },
  interact(s, ev, ctx) {
    if (!ev.target.id.startsWith('p14:btn:')) return false;
    if (s.solved) return true;
    if (!roomOccupants(ctx, 'p14:buttons').some((p) => p.id === ev.player.id)) return true;
    // A move and a press can arrive in the same server step.
    if (s.readers.includes(ev.player.id)) {
      ctx.sfx('clunk', ev.target);
      return true;
    }
    const i = Number(ev.target.id.split(':')[2]);
    if (!roomOccupants(ctx, 'p14:lights').length) {
      // Dead without anyone in the light room.
      ctx.sfx('clunk', ev.target);
      return true;
    }
    if (i !== s.lit) {
      s.round = 0;
      nextBulb(s, ctx);
      ctx.sfx('buzz', ev.target);
      return true;
    }
    s.round++;
    ctx.sfx('chime', ctx.geom.points.lightB);
    ctx.sfx('chime', ctx.geom.points.lightA);
    if (s.round >= CLIFF_ROUNDS) {
      s.solved = true;
      s.live = false;
      ctx.dispenseReward(ctx.geom.dispense, { vel: { x: 0, y: 3, z: 0 } });
    } else nextBulb(s, ctx);
    return true;
  },
  tick(s, ctx) {
    if (s.solved) return;
    const callers = roomOccupants(ctx, 'p14:lights');
    if (s.live && !callers.length) {
      s.round = 0;
      nextBulb(s, ctx);
    } else if (s.readers.length && readerChangedSides(s.readers, roomOccupants(ctx, 'p14:buttons'), ctx.players)) {
      // Keep legitimate completed rounds when the crew exchanges roles.
      nextBulb(s, ctx);
      ctx.sfx('ratchet', ctx.geom.points.lightA);
    }
    s.live = callers.length > 0;
    for (const p of callers) if (!s.readers.includes(p.id)) s.readers.push(p.id);
  },
  syncGeometry(s, g) {
    for (const it of g.interactables) it.enabled = !s.solved;
    for (const z of g.zones ?? []) {
      if (z.id === 'p14:quietA' || z.id === 'p14:quietB') z.soundproof = !s.solved;
      else z.disableWalkie = !s.solved;
    }
  },
  restoreSolved(s) { s.solved = true; },
  isSolved: (s) => s.solved,
  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as CliffState;
    const lightId = bots[0],
      buttonId = bots[1];
    board.call = null;
    function* lights(id: string): Gen {
      yield* followPath(sim, id, [g.points.rampA0, g.points.rampA1, g.points.doorA, g.points.inA], { tol: 0.4 });
      while (!s().solved) {
        yield* goTo(sim, id, g.points.lookA.x, g.points.lookA.z, { tol: 0.4 });
        // Find the lit bulb and remember where it is.
        const round = s().round;
        if (!clueInRoom(g, sim.players.get(id), 'p14:lights', s().live)) { yield {}; continue; }
        const lit = s().lit;
        yield* followPath(sim, id, [g.points.balconyA, g.points.cageA], { tol: 0.4 });
        const button = sim.players.get(buttonId)!;
        yield* waitUntil(sim, () => sim.hearingGain(sim.players.get(id)!, button) > 0.3, 60);
        board.call = { round, lit };
        yield* waitUntil(sim, () => s().round !== round || s().lit !== lit || s().solved, 60);
        board.call = null;
        if (!s().solved) yield* goTo(sim, id, g.points.balconyA.x, g.points.balconyA.z, { tol: 0.4 });
      }
      yield* waitUntil(sim, () => s().solved);
    }
    function* buttons(id: string): Gen {
      yield* followPath(sim, id, [g.points.rampB0, g.points.rampB1, g.points.doorB, g.points.inB, g.points.balconyB, g.points.cageB], { tol: 0.4 });
      while (!s().solved) {
        yield* waitUntil(sim, () => !!board.call || s().solved);
        if (s().solved) break;
        const call = board.call as { round: number; lit: number };
        yield* followPath(sim, id, [g.points.balconyB, g.points.roomB], { tol: 0.5 });
        yield* interactWith(sim, id, `p14:btn:${call.lit}`, 0.8);
        yield* waitUntil(sim, () => s().round !== call.round, 2);
        yield { ...lookAt(sim.players.get(id)!, g.points.lightB) };
        yield* followPath(sim, id, [g.points.balconyB, g.points.cageB], { tol: 0.4 });
      }
      yield* followPath(sim, id, [g.points.balconyB, g.points.inB, g.points.doorB, g.points.rampB1, g.points.rampB0], { tol: 0.6 });
      yield* collectReward(sim, id, ID);
    }
    return bots.map((bid, i) => (i === 0 ? lights(bid) : i === 1 ? buttons(bid) : (function* (): Gen {})()));
  },
});
