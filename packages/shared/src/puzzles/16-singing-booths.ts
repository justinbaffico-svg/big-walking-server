import { syncBoardControls, clueInRoom } from './mechanics';
import { GOURD_COLORS } from '../protocol';
import { definePuzzle, type Interactable, type PuzzleCtx, type VoiceLink } from '../puzzle-api';
import { collectReward, followPath, goTo, holdOn, interactWith, pickUp, placeInto, waitUntil, type Gen } from '../sim/bots';
import { localFrame } from '../sim/frame';
import type { Solid } from '../world/physics';
import { gapDoor, roomWalls, roomZone, tagged, type Gap, type RoomSpec } from './architecture';
import {
  inVolume,
  newEvaluator,
  openRoom,
  releaseRoom,
  returnToDisplay,
  roomCrewReady,
  roomOccupants,
  submit,
  syncRoom,
  tickEvaluator,
  toggleRoom,
  type RoomSealState,
  type SubmitEvaluator,
} from './mechanics';
import { dealFive, shuffle } from './symbols';

/**
 * The singing puzzle (research S4-3, evidence 24). Inside the soundproof listening room, five numbered
 * booths each loop their own melody. The main hall outside the glass has a rack of eight portable
 * yellow speakers, each looping a melody of its own, and five numbered hooks over Submit. The only way
 * a sound gets out of the sealed room is the push-to-talk intercom by the glass, which carries the
 * listener's own voice one way into the hall: they have to sing, hum or beatbox what they heard.
 * Reopening clears the booths. The next valid seal retunes the speakers and deals new melodies.
 */
const ID = '16-singing-booths';
export const MELODIES = 8;
export const SING_HALL: RoomSpec = { x0: -7, x1: 7, z0: -5, z1: 5, h: 4.2, roof: true };
export const LISTEN_ROOM: RoomSpec = { ...SING_HALL, z1: -1 };
export const MAIN_HALL: RoomSpec = { ...SING_HALL, z0: -1 };
const ENTRANCE: Gap = { side: 's', at: 0, width: 1.8, height: 2.8 };
export const GLASS_DOOR = { x: -5.6, width: 1.2 };
export const boothX = (k: number) => -4 + k * 2;
export const singHook = (k: number) => ({ x: boothX(k), y: 1.44, z: -0.715 });
export const SPEAKER_RACK: Array<[number, number]> = Array.from({ length: MELODIES }, (_, i) => [-6.35, 0.4 + i * 0.55] as [number, number]);

export interface SingingState extends RoomSealState {
  previousDeal?: number[];
  /** Melody looping in each booth. Empty while waiting for a crew. */
  targets: number[];
  hooks: Array<string | null>;
  evaluator: SubmitEvaluator;
  solved: boolean;
}

const speakers = (ctx: PuzzleCtx) => ctx.items().filter((it) => it.owner === ID && it.kind === 'speaker');

/** Retune the same eight physical speakers in place. Neither a tune nor the
 * correct box for any booth can be remembered from the preceding attempt. */
function tuneRack(s: SingingState, ctx: PuzzleCtx) {
  const order = shuffle(Array.from({ length: MELODIES }, (_, i) => i), ctx.rand);
  const remap: number[] = [];
  // Bounded matching over eight tunes. Each old tune has at most two
  // exclusions, so even a constant shuffle can find a complete assignment.
  function assign(old: number): boolean {
    if (old === MELODIES) return true;
    const booth = s.previousDeal?.indexOf(old) ?? -1;
    for (const tune of order) {
      if (tune === old || tune === s.targets[booth] || remap.includes(tune)) continue;
      remap.push(tune);
      if (assign(old + 1)) return true;
      remap.pop();
    }
    return false;
  }
  if (assign(0)) for (const box of speakers(ctx)) box.symbol = remap[box.symbol!];
}

function resetHall(s: SingingState, ctx: PuzzleCtx) {
  s.previousDeal = s.targets;
  s.targets = [];
  s.hooks.fill(null);
  s.evaluator = newEvaluator(5);
  const L = localFrame(ctx.geom.frame);
  // Spawn order is the shelf order, independent of the current tunes.
  speakers(ctx).forEach((it, i) => {
    const [x, z] = SPEAKER_RACK[i];
    returnToDisplay(ctx, it, L.p(x, 0.75 + 0.24, z), L.yaw(-Math.PI / 2));
  });
}

export const singingBooths = definePuzzle<SingingState>({
  id: ID,
  title: 'The Singing Booths',
  catalog: 16,
  anchorId: 'Plot_S2_G',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 2,
  build(frame) {
    const L = localFrame(frame);
    const g = GLASS_DOOR;
    const door = { ...gapDoor(L, 'p16:door', LISTEN_ROOM, { side: 's', at: g.x, width: g.width, height: 2.5 }) };
    const solids: Solid[] = [
      ...roomWalls(L, 'p16', { ...SING_HALL, gaps: [ENTRANCE] }),
      // Glass partition between hall and listening room, with the sealing door at its west end.
      tagged(L.box((SING_HALL.x0 + g.x - g.width / 2) / 2, -1, (g.x - g.width / 2 - SING_HALL.x0) / 2, 0.08, 0, SING_HALL.h), 'p16:glass'),
      tagged(L.box((g.x + g.width / 2 + SING_HALL.x1) / 2, -1, (SING_HALL.x1 - g.x - g.width / 2) / 2, 0.08, 0, SING_HALL.h), 'p16:glass'),
      tagged(L.box(g.x, -1, g.width / 2, 0.08, 2.5, SING_HALL.h), 'p16:glass'),
      // Booth partitions along the north wall.
      ...[-5, -3, -1, 1, 3, 5].map((x) => tagged(L.box(x, -4.3, 0.06, 0.7, 0, 2.4), 'p16:booth')),
      tagged(L.box(-6.35, 2.3, 0.4, 2.3, 0, 0.75), 'p16:rack'),
    ];
    const voiceLinks: VoiceLink[] = [{ id: 'p16:intercom-link', fromZone: 'p16:room', toZone: 'p16:hall', holdId: 'p16:intercom' }];
    const interactables: Interactable[] = [
      { id: 'p16:door:room', kind: 'button', verb: 'Close the listening room', ...L.p(-6.45, 1.2, -1.55) },
      { id: 'p16:door:hall', kind: 'button', verb: 'Close the listening room', ...L.p(-4.6, 1.2, -0.45) },
      { id: 'p16:intercom', kind: 'hold', verb: 'Hold to talk on the intercom', ...L.p(3.0, 1.35, -1.25) },
      { id: 'p16:submit', kind: 'button', verb: 'Submit the five speakers', ...L.p(6.1, 1.1, -0.82) },
      ...Array.from({ length: 5 }, (_, k): Interactable => {
        const h = singHook(k);
        return { id: `p16:hook:${k}`, kind: 'socket', accepts: ['speaker'], verb: 'Hang the speaker under this booth number', reach: 0.35, ...L.p(h.x, h.y, h.z) };
      }),
    ];
    return {
      frame,
      interactables,
      doors: [door],
      zones: [
        roomZone(L, 'p16:room', LISTEN_ROOM, { soundproof: true, disableWalkie: true, doorId: door.id, requiredForSeal: true }),
        roomZone(L, 'p16:hall', MAIN_HALL, { requiredForSeal: true }),
        ...Array.from({ length: 5 }, (_, k) => ({ ...L.box(boothX(k), -4.2, 0.85, 0.7, 0, 2.6), id: `p16:booth:${k}` })),
      ],
      voiceLinks,
      solids,
      spawns: [L.p(-1.2, 0, 8), L.p(1.2, 0, 8), L.p(0, 0, 9.5), L.p(-2.5, 0, 9)],
      dispense: L.p(4.6, 1.0, 3.2),
      points: {
        out: L.p(0, 0, 6.8),
        hall: L.p(0, 0, 2.8),
        doorHall: L.p(-5.6, 0, 0.3),
        doorRoom: L.p(-5.6, 0, -2.2),
        intercomSpot: L.p(3.0, 0, -2.1),
        hookSpot: L.p(0, 0, 0.5),
        rackSpot: L.p(-5.3, 0, 2.3),
        light: L.p(0, 3.3, -0.8),
        ...Object.fromEntries(Array.from({ length: 5 }, (_, k) => [`booth${k}`, L.p(boothX(k), 0, -4.0)])),
        ...Object.fromEntries(Array.from({ length: 5 }, (_, k) => [`hookSpot${k}`, L.p(boothX(k), 0, 0.5)])),
      },
    };
  },
  createState(ctx) {
    const L = localFrame(ctx.geom.frame);
    for (let m = 0; m < MELODIES; m++) {
      const [x, z] = SPEAKER_RACK[m];
      ctx.spawnItem({ kind: 'speaker', symbol: m, color: '#f2c318', ...L.p(x, 0.75 + 0.24, z), resting: true, yaw: L.yaw(-Math.PI / 2) });
    }
    return { ...openRoom(), targets: [], hooks: Array(5).fill(null), evaluator: newEvaluator(5), solved: false };
  },
  interact(s, ev, ctx) {
    const id = ev.target.id;
    if (id.startsWith('p16:door:')) {
      const change = toggleRoom(s, s.solved, ctx);
      if (change === 'sealed') {
        s.targets = dealFive(MELODIES, ctx.rand, s.previousDeal);
        tuneRack(s, ctx);
      }
      if (change === 'reset') resetHall(s, ctx);
      return true;
    }
    if (id === 'p16:submit') {
      if (s.door === 'sealed' && s.hooks.every(Boolean) && roomOccupants(ctx, 'p16:hall').some((p) => p.id === ev.player.id))
        submit(s.evaluator, s.targets.map((m, k) => ctx.getItem(s.hooks[k]!)?.symbol === m), ctx.time);
      else ctx.sfx('buzz', ev.target);
      return true;
    }
    if (!id.startsWith('p16:hook:')) return false;
    if (s.solved || s.evaluator.phase === 'ticking') return true;
    const k = Number(id.split(':')[2]);
    if (ev.carried?.kind === 'speaker' && ev.carried.owner === ID && !s.hooks[k]) {
      // Face the operator in the hall. The grille points down local -Z on the shelf.
      ctx.socketItem(ev.carried.id, id, ev.target, localFrame(ctx.geom.frame).yaw(Math.PI));
      s.hooks[k] = ev.carried.id;
      ctx.sfx('place', ev.target);
    } else if (!ev.carried && s.hooks[k] && ctx.giveItem(s.hooks[k]!, ev.player.id)) s.hooks[k] = null;
    return true;
  },
  tick(s, ctx) {
    if (s.solved) return;
    if (s.door === 'sealed' && !roomCrewReady(ctx)) {
      toggleRoom(s, false, ctx);
      resetHall(s, ctx);
    }
    if (tickEvaluator(s.evaluator, ctx, ctx.geom.points.light) && s.evaluator.phase === 'pass') {
      s.solved = true;
      releaseRoom(s);
      ctx.dispenseReward(ctx.geom.dispense);
    }
  },
  syncGeometry(s, g) {
    syncBoardControls(g, s);
    syncRoom(s, g);
    for (const b of g.interactables.filter((it) => it.id.startsWith('p16:door:'))) {
      b.enabled = !s.solved;
      b.verb = s.door === 'sealed' ? 'Open the listening room and reset puzzle' : 'Close the listening room';
    }
  },
  restoreSolved(s) { s.solved = true; },
  isSolved: (s) => s.solved,
  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as SingingState;
    const singerId = bots[0],
      operatorId = bots[1];
    board.sung = null;
    board.heard = {} as Record<number, number>;
    function* singer(id: string): Gen {
      yield* followPath(sim, id, [g.points.out, g.points.hall, g.points.doorHall, g.points.doorRoom], { tol: 0.4 });
      yield* waitUntil(sim, () => s().door === 'sealed');
      for (let k = 0; k < 5; k++) {
        yield* goTo(sim, id, g.points[`booth${k}`].x, g.points[`booth${k}`].z, { tol: 0.3 });
        // Standing in the booth: this melody is the one to sing.
        const melody = s().cluesVisible && inVolume(sim.players.get(id)!, g.zones!.find((z) => z.id === `p16:booth:${k}`)!) ? s().targets[k] : -1;
        yield* goTo(sim, id, g.points.intercomSpot.x, g.points.intercomSpot.z, { tol: 0.3 });
        board.sung = { k, melody };
        yield* holdOn(sim, id, 'p16:intercom', () => board.heard[k] !== undefined || s().solved);
        board.sung = null;
      }
      yield* waitUntil(sim, () => s().solved);
      yield* followPath(sim, id, [g.points.doorRoom, g.points.doorHall, g.points.hall], { tol: 0.5 });
    }
    function* operator(id: string): Gen {
      yield* followPath(sim, id, [g.points.out, g.points.hall], { tol: 0.4 });
      yield* waitUntil(sim, () => inVolume(sim.players.get(singerId)!, g.zones![0]));
      yield* interactWith(sim, id, 'p16:door:hall');
      while (!s().solved) {
        const sung = board.sung as { k: number; melody: number } | null;
        // Only the intercom carries the singing out through the glass.
        if (sung && board.heard[sung.k] === undefined && sim.hearingGain(sim.players.get(singerId)!, sim.players.get(id)!) > 0.5)
          board.heard[sung.k] = sung.melody;
        const k = [0, 1, 2, 3, 4].find((i) => board.heard[i] !== undefined && !s().hooks[i]);
        if (k !== undefined) {
          // Audition the rack in earshot, rather than identifying distant speakers from state.
          yield* goTo(sim, id, g.points.rackSpot.x, g.points.rackSpot.z, { tol: 0.3 });
          const speaker = [...sim.items.values()].find((it) => it.owner === ID && it.kind === 'speaker' && it.symbol === board.heard[k] && !it.socket);
          if (speaker && (yield* pickUp(sim, id, speaker.id))) {
            const spot = g.points[`hookSpot${k}`];
            yield* goTo(sim, id, spot.x, spot.z, { tol: 0.4 });
            yield* placeInto(sim, id, `p16:hook:${k}`);
          }
          continue;
        }
        if (s().hooks.every(Boolean) && s().evaluator.phase === 'idle') yield* interactWith(sim, id, 'p16:submit');
        else yield* goTo(sim, id, g.points.hookSpot.x, g.points.hookSpot.z, { tol: 0.6 });
        yield {};
      }
      yield* collectReward(sim, id, ID);
    }
    return bots.map((bid, i) => (i === 0 ? singer(bid) : i === 1 ? operator(bid) : (function* (): Gen {})()));
  },
});
