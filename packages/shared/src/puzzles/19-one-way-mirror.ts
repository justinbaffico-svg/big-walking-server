import { syncBoardControls, clueInRoom } from './mechanics';
import { GOURD_COLORS } from '../protocol';
import { definePuzzle, type Interactable, type PuzzleCtx } from '../puzzle-api';
import { collectReward, followPath, goTo, interactWith, lookAt, pickUp, placeInto, wait, waitUntil, type Gen } from '../sim/bots';
import { localFrame } from '../sim/frame';
import { gapDoor, roomWalls, roomZone, tagged, type Gap, type RoomSpec } from './architecture';
import {
  flashLamp,
  lastFlash,
  newLamp,
  type SignalLamp,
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
import { SYMBOLS, dealFive, shuffle } from './symbols';

/**
 * Black Tower one-way mirror room (research BT-1, evidence 23). Two soundproof rooms share a one-way
 * mirror. The builder's side holds nine tiles, the five-hook board and Submit, plus one red bulb over
 * the mirror. The observer's side shows the five targets and can see through the mirror, but its only
 * way to talk is a push-button that flashes that bulb. Voice and walkies are dead inside both rooms.
 */
const ID = '19-one-way-mirror';
export const MIRROR_ROOM: RoomSpec = { x0: -6, x1: 6, z0: -4.5, z1: 4.5, h: 3.6, roof: true };
export const MIRROR_A: RoomSpec = { ...MIRROR_ROOM, x1: 0 };
export const MIRROR_B: RoomSpec = { ...MIRROR_ROOM, x0: 0 };
const GAP_A: Gap = { side: 's', at: -3, width: 1.4, height: 2.6 };
const GAP_B: Gap = { side: 's', at: 3, width: 1.4, height: 2.6 };
/** Hooks on the builder's west wall, slot 1 on the viewer's left (+Z when facing west). */
export const mirrorPeg = (i: number) => ({ x: -5.72, y: 1.8, z: 1.6 - i * 0.8 });
export const mirrorScreen = (i: number) => ({ x: 1.2 + i * 0.9, y: 2.1, z: -4.33 });
export const MIRROR_TILES: Array<[number, number]> = [
  [-5.0, -3.9],
  [-4.0, -3.9],
  [-3.0, -3.9],
  [-2.0, -3.9],
  [-1.0, -3.9],
  [-5.2, 2.3],
  [-4.2, 2.3],
  [-1.8, 2.3],
  [-0.9, 2.3],
];
/** Agreed blink code: 1-5 flashes name the slot, a long burst means "not in the pattern". */
export const NOT_IN_PATTERN_FLASHES = 7;

export interface MirrorState extends RoomSealState {
  previousDeal?: number[];
  targets: number[];
  pegs: Array<string | null>;
  lamp: SignalLamp;
  evaluator: SubmitEvaluator;
  solved: boolean;
}

function resetBoard(s: MirrorState, ctx: PuzzleCtx) {
  s.previousDeal = s.targets;
  s.targets = [];
  s.pegs.fill(null);
  s.lamp = newLamp();
  s.evaluator = newEvaluator(5);
  const L = localFrame(ctx.geom.frame);
  ctx
    .items()
    .filter((it) => it.owner === ID && it.kind === 'tablet')
    .forEach((it, i) => {
      const [x, z] = MIRROR_TILES[i % MIRROR_TILES.length];
      returnToDisplay(ctx, it, L.p(x, 0.62, z), L.yaw(z < 0 ? 0 : Math.PI));
    });
}

export const oneWayMirror = definePuzzle<MirrorState>({
  id: ID,
  title: 'The One-Way Mirror Red-Light Room',
  catalog: 19,
  anchorId: 'Plot_BT_A',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 2,
  build(frame) {
    const L = localFrame(frame);
    const doors = [gapDoor(L, 'p19:door:a-solid', MIRROR_ROOM, GAP_A), gapDoor(L, 'p19:door:b-solid', MIRROR_ROOM, GAP_B)];
    const quiet = { soundproof: true, disableWalkie: true, requiredForSeal: true };
    const interactables: Interactable[] = [
      { id: 'p19:door:a', kind: 'button', verb: 'Close both doors', ...L.p(-4.4, 1.3, 3.95) },
      { id: 'p19:door:b', kind: 'button', verb: 'Close both doors', ...L.p(4.4, 1.3, 3.95) },
      { id: 'p19:light', kind: 'button', verb: 'Flash the red bulb', watchPartner: true, ...L.p(1.15, 1.1, 0.6) },
      { id: 'p19:submit', kind: 'button', verb: 'Submit five symbols', ...L.p(-5.72, 1.1, -2.6) },
      ...Array.from({ length: 5 }, (_, i): Interactable => {
        const c = mirrorPeg(i);
        return { id: `p19:peg:${i}`, kind: 'socket', accepts: ['tablet'], verb: 'Hang symbol tile', reach: 0.35, ...L.p(c.x, c.y, c.z) };
      }),
    ];
    return {
      frame,
      interactables,
      doors,
      zones: [
        roomZone(L, 'p19:builder', MIRROR_A, { ...quiet, doorId: doors[0].id }),
        roomZone(L, 'p19:observer', MIRROR_B, { ...quiet, doorId: doors[1].id }),
      ],
      solids: [
        ...roomWalls(L, 'p19', { ...MIRROR_ROOM, gaps: [GAP_A, GAP_B] }),
        tagged(L.box(0, 0, 0.1, 4.5, 0, 3.6), 'p19:mirror'),
      ],
      spawns: [L.p(-3, 0, 7.5), L.p(3, 0, 7.5), L.p(0, 0, 8.5), L.p(-1.5, 0, 9.5)],
      dispense: L.p(0, 1, 6.2),
      points: {
        outA: L.p(-3, 0, 6.2),
        inA: L.p(-3, 0, 3.2),
        outB: L.p(3, 0, 6.2),
        inB: L.p(3, 0, 3.2),
        present: L.p(-1.45, 0, 0.6),
        observe: L.p(2.05, 0, 0.6),
        mirror: L.p(0, 1.9, 0.6),
        bulb: L.p(-0.2, 3.05, 0.6),
        discard: L.p(-3.2, 0, -0.9),
      },
    };
  },
  createState(ctx) {
    const L = localFrame(ctx.geom.frame);
    shuffle([...SYMBOLS.keys()], ctx.rand).forEach((symbol, i) => {
      const [x, z] = MIRROR_TILES[i];
      ctx.spawnItem({ kind: 'tablet', symbol, tileSet: 'symbol', color: '#f3efe6', ...L.p(x, 0.62, z), resting: true, yaw: L.yaw(z < 0 ? 0 : Math.PI) });
    });
    return { ...openRoom(), targets: [], pegs: Array(5).fill(null), lamp: newLamp(), evaluator: newEvaluator(5), solved: false };
  },
  interact(s, ev, ctx) {
    const id = ev.target.id;
    if (id.startsWith('p19:door:')) {
      const change = toggleRoom(s, s.solved, ctx);
      if (change === 'sealed') s.targets = dealFive(SYMBOLS.length, ctx.rand, s.previousDeal);
      if (change === 'reset') resetBoard(s, ctx);
      return true;
    }
    if (id === 'p19:light') {
      // Wired only from the observer's side of the glass.
      if (roomOccupants(ctx, 'p19:observer').some((p) => p.id === ev.player.id) && flashLamp(s.lamp, ctx.time))
        ctx.sfx('tick', ctx.geom.points.bulb);
      return true;
    }
    if (id === 'p19:submit') {
      if (s.cluesVisible && roomCrewReady(ctx) && s.pegs.every(Boolean) && roomOccupants(ctx, 'p19:builder').some((p) => p.id === ev.player.id))
        submit(s.evaluator, s.targets.map((t, i) => ctx.getItem(s.pegs[i]!)?.symbol === t), ctx.time);
      else ctx.sfx('buzz', ev.target);
      return true;
    }
    if (!id.startsWith('p19:peg:')) return false;
    if (s.solved || s.evaluator.phase === 'ticking') return true;
    const i = Number(id.split(':')[2]);
    if (ev.carried?.kind === 'tablet' && ev.carried.owner === ID && !s.pegs[i]) {
      ctx.socketItem(ev.carried.id, id, ev.target, localFrame(ctx.geom.frame).yaw(Math.PI / 2));
      s.pegs[i] = ev.carried.id;
      ctx.sfx('place', ev.target);
    } else if (!ev.carried && s.pegs[i] && ctx.giveItem(s.pegs[i]!, ev.player.id)) s.pegs[i] = null;
    return true;
  },
  tick(s, ctx) {
    if (s.solved) return;
    if (s.door === 'sealed' && !roomCrewReady(ctx)) {
      toggleRoom(s, false, ctx);
      resetBoard(s, ctx);
    }
    if (tickEvaluator(s.evaluator, ctx, ctx.geom.points.bulb) && s.evaluator.phase === 'pass') {
      s.solved = true;
      releaseRoom(s);
      ctx.dispenseReward(ctx.geom.dispense);
    }
  },
  syncGeometry(s, g) {
    syncBoardControls(g, s);
    syncRoom(s, g);
    for (const b of g.interactables.filter((it) => it.id.startsWith('p19:door:'))) {
      b.enabled = !s.solved;
      b.verb = s.door === 'sealed' ? 'Open both doors and reset puzzle' : 'Close both doors';
    }
  },
  restoreSolved(s) { s.solved = true; },
  isSolved: (s) => s.solved,
  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as MirrorState;
    const builderId = bots[0],
      observerId = bots[1];
    board.presenting = null;
    const presenting = () => {
      const b = sim.players.get(builderId)!;
      const tile = b.carrying ? sim.items.get(b.carrying) : undefined;
      return tile?.kind === 'tablet' && b.leftArm === 'up' && b.rightArm === 'up' && Math.hypot(b.x - g.points.present.x, b.z - g.points.present.z) < 0.8 ? tile : null;
    };
    function* observer(id: string): Gen {
      yield* followPath(sim, id, [g.points.outB, g.points.inB, g.points.observe], { tol: 0.3 });
      board.observerIn = true;
      let answered: string | null = null;
      while (!s().solved) {
        const tile = clueInRoom(g, sim.players.get(id), 'p19:observer', s().cluesVisible) ? presenting() : null;
        if (!tile) {
          if (!sim.players.get(builderId)?.carrying) answered = null;
          yield { ...lookAt(sim.players.get(id)!, g.points.present) };
          continue;
        }
        if (answered === tile.id) {
          yield {};
          continue;
        }
        // Read the raised tile through the mirror and answer with the bulb.
        answered = tile.id;
        const slot = s().targets.indexOf(tile.symbol ?? -1);
        const n = slot < 0 ? NOT_IN_PATTERN_FLASHES : slot + 1;
        const btn = sim.interactable('p19:light')!;
        for (let k = 0; k < n; k++) {
          yield { ...lookAt(sim.players.get(id)!, btn), actions: [{ type: 'interact', target: 'p19:light' }] };
          yield* wait(sim, slot < 0 ? 0.22 : 0.35);
        }
      }
    }
    function* builder(id: string): Gen {
      yield* followPath(sim, id, [g.points.outA, g.points.inA], { tol: 0.4 });
      yield* waitUntil(sim, () => !!board.observerIn && inVolume(sim.players.get(observerId)!, g.zones![1]));
      yield* interactWith(sim, id, 'p19:door:a');
      yield* waitUntil(sim, () => s().cluesVisible);
      const tried = new Set<string>();
      while (!s().solved) {
        if (s().pegs.every(Boolean)) {
          if (s().evaluator.phase !== 'ticking') yield* interactWith(sim, id, 'p19:submit');
          yield* waitUntil(sim, () => s().evaluator.phase !== 'ticking');
          if (s().evaluator.phase === 'fail') {
            // Take everything down and ask again.
            for (let i = 0; i < 5; i++) if (s().pegs[i]) {
              yield* interactWith(sim, id, `p19:peg:${i}`);
              yield { actions: [{ type: 'drop' }] };
            }
            tried.clear();
          }
          continue;
        }
        const hung = new Set(s().pegs.filter(Boolean));
        const tile = [...sim.items.values()].find((it) => it.owner === ID && it.kind === 'tablet' && !tried.has(it.id) && !hung.has(it.id));
        if (!tile) {
          tried.clear();
          yield {};
          continue;
        }
        tried.add(tile.id);
        if (!(yield* pickUp(sim, id, tile.id))) continue;
        yield* goTo(sim, id, g.points.present.x, g.points.present.z, { tol: 0.3 });
        const me = sim.players.get(id)!;
        const before = s().lamp.count;
        yield { ...lookAt(me, g.points.mirror), actions: [{ type: 'arms', left: 'up', right: 'up' }] };
        // Count the bulb: the answer is over once it has been dark for a beat.
        yield* waitUntil(sim, () => s().lamp.count > before && sim.time - lastFlash(s().lamp) > 1.0, 30);
        const n = s().lamp.count - before;
        yield { actions: [{ type: 'arms', left: 'down', right: 'down' }] };
        if (n >= 1 && n <= 5 && !s().pegs[n - 1]) yield* placeInto(sim, id, `p19:peg:${n - 1}`);
        else {
          yield* goTo(sim, id, g.points.discard.x, g.points.discard.z, { tol: 0.4 });
          yield { actions: [{ type: 'drop' }] };
        }
      }
      yield* followPath(sim, id, [g.points.inA, g.points.outA]);
      yield* collectReward(sim, id, ID);
    }
    return bots.map((id, i) => (i === 0 ? builder(id) : i === 1 ? observer(id) : (function* (): Gen {})()));
  },
});
