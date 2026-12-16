import { clueInRoom } from './mechanics';
import { aimVector } from '../math/movement';
import { GOURD_COLORS, type PlayerState } from '../protocol';
import { definePuzzle, type DoorSolid, type Interactable, type PuzzleCtx } from '../puzzle-api';
import { collectReward, followPath, goTo, interactWith, lookAt, pickUp, placeInto, wait, waitUntil, type Gen } from '../sim/bots';
import { localFrame } from '../sim/frame';
import { eyePos } from '../sim/interaction';
import type { WorldSim } from '../sim/WorldSim';
import { gapDoor, roomWalls, roomZone, tagged, type Gap, type RoomSpec } from './architecture';
import {
  inVolume,
  newEvaluator,
  openRoom,
  pressedTogether,
  releaseRoom,
  roomOccupants,
  roomCrewReady,
  submit,
  syncRoom,
  tickEvaluator,
  type RoomSealState,
  type SubmitEvaluator,
} from './mechanics';
import { SYMBOLS, dealFive, shuffle } from './symbols';

/**
 * Green Tower orange barn (research S2-1, evidence 11-12). Two players inside press the yellow buttons
 * by the two doorways at the same moment: a soundproof glass wall drops down the middle of the barn and
 * the west doorway seals, trapping the builder with a caged tile rack and the five-hook board. The
 * partner can still come and go, but a hidden switch on the glass side of a timber post (in plain view
 * from the trapped side only) has to be found before the rack unlocks and the partner's target terminal
 * lights. No voice crosses the glass; Submit's five green ticks lift it. The trapped side's red button
 * reopens everything and re-randomises.
 */
const ID = '10-orange-barn';
export const BARN: RoomSpec = { x0: -6.5, x1: 6.5, z0: -4.5, z1: 4.5, h: 4.6 };
export const BARN_A: RoomSpec = { ...BARN, x1: 0 };
export const BARN_B: RoomSpec = { ...BARN, x0: 0 };
const GAP_A: Gap = { side: 's', at: -3.5, width: 1.6, height: 2.8 };
const GAP_B: Gap = { side: 's', at: 3.5, width: 1.6, height: 2.8 };
/** Five hooks on the trapped side's west wall; slot 1 on the left as seen through the glass. */
export const barnPeg = (i: number) => ({ x: -6.22, y: 1.8, z: 1.8 - i * 0.9 });
/** 3x3 caged rack on the trapped side's north wall. */
export const barnRack = (k: number) => ({ x: -4.6 + (k % 3) * 0.8, y: 1.2 + Math.floor(k / 3) * 0.6, z: -4.2 });
export const BARN_PILLAR = { x: 1.65, z: -2.4, half: 0.23 };
export const BARN_TERMINAL = { x: 3.15, z: -0.5 };

export interface BarnState extends RoomSealState {
  pressedAt: Record<string, number>;
  /** Hidden post switch found: rack uncaged, terminal on. */
  unlocked: boolean;
  previousDeal?: number[];
  targets: number[];
  rack: Array<string | null>;
  pegs: Array<string | null>;
  evaluator: SubmitEvaluator;
  solved: boolean;
}

/** Re-rack every tile, clear the board and invalidate the old pattern. */
function resetBarn(s: BarnState, ctx: PuzzleCtx) {
  s.unlocked = false;
  s.previousDeal = s.targets;
  s.targets = [];
  s.pegs.fill(null);
  s.evaluator = newEvaluator(5);
  s.pressedAt = {};
  const tiles = ctx.items().filter((it) => it.owner === ID && it.kind === 'tablet');
  s.rack = Array(9).fill(null);
  tiles.forEach((it, k) => {
    const id = `p10:rack:${k}`;
    const at = ctx.geom.interactables.find((i) => i.id === id)!;
    ctx.socketItem(it.id, id, at, localFrame(ctx.geom.frame).yaw(0));
    s.rack[k] = it.id;
  });
}

export const orangeBarn = definePuzzle<BarnState>({
  id: ID,
  title: 'The Orange Barn & Soundproof Glass',
  catalog: 10,
  anchorId: 'Plot_S2_A',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 2,
  build(frame) {
    const L = localFrame(frame);
    const glass: DoorSolid = { ...L.box(0, 0, 0.1, 4.35, 0, BARN.h), id: 'p10:glass', enabled: false, onOpenResetAndRerandomize: true };
    const doorA = gapDoor(L, 'p10:door-a', BARN, GAP_A);
    const interactables: Interactable[] = [
      { id: 'p10:btn:a', kind: 'button', verb: 'Press together with the other doorway', ...L.p(-5.0, 1.2, 3.9) },
      { id: 'p10:btn:b', kind: 'button', verb: 'Press together with the other doorway', ...L.p(5.0, 1.2, 3.9) },
      { id: 'p10:switch', kind: 'button', verb: 'Press hidden switch', ...L.p(BARN_PILLAR.x - BARN_PILLAR.half - 0.05, 1.4, BARN_PILLAR.z) },
      { id: 'p10:reset', kind: 'button', verb: 'Lift the glass and reset puzzle', ...L.p(-1.0, 1.3, 4.22) },
      { id: 'p10:submit', kind: 'button', verb: 'Submit five symbols', ...L.p(-6.22, 1.1, -2.9) },
      ...Array.from({ length: 5 }, (_, i): Interactable => {
        const c = barnPeg(i);
        return { id: `p10:peg:${i}`, kind: 'socket', accepts: ['tablet'], verb: 'Hang symbol tile', reach: 0.35, ...L.p(c.x, c.y, c.z) };
      }),
      ...Array.from({ length: 9 }, (_, k): Interactable => {
        const c = barnRack(k);
        return { id: `p10:rack:${k}`, kind: 'socket', accepts: ['tablet'], verb: 'Return tile to rack', reach: 0.3, enabled: false, ...L.p(c.x, c.y, c.z) };
      }),
    ];
    return {
      frame,
      interactables,
      doors: [glass, doorA],
      zones: [
        roomZone(L, 'p10:trapped', BARN_A, { soundproof: true, disableWalkie: true, doorId: glass.id, requiredForSeal: true }),
        roomZone(L, 'p10:free', BARN_B, { requiredForSeal: true }),
      ],
      solids: [
        ...roomWalls(L, 'p10', { ...BARN, gaps: [GAP_A, GAP_B] }),
        tagged(L.box(0, 0, 6.65, 4.65, BARN.h, BARN.h + 0.2), 'p10:roof'),
        tagged(L.box(BARN_PILLAR.x, BARN_PILLAR.z, BARN_PILLAR.half, BARN_PILLAR.half, 0, BARN.h), 'p10:pillar'),
        tagged(L.box(BARN_TERMINAL.x, BARN_TERMINAL.z, 0.2, 0.55, 0, 1.25), 'p10:terminal'),
        tagged(L.box(-3.0, 1.2, 0.35, 0.35, 0, 0.6), 'p10:pedestal'),
      ],
      spawns: [L.p(-3.5, 0, 7.5), L.p(3.5, 0, 7.5), L.p(0, 0, 8.5), L.p(1.5, 0, 9.5)],
      dispense: L.p(-3.0, 1.15, 1.2),
      points: {
        outA: L.p(-3.5, 0, 6.4),
        inA: L.p(-3.5, 0, 2.6),
        btnA: L.p(-4.6, 0, 3.0),
        outB: L.p(3.5, 0, 6.4),
        inB: L.p(3.5, 0, 2.6),
        btnB: L.p(4.6, 0, 3.0),
        present: L.p(-1.35, 0, 1.4),
        watch: L.p(1.3, 0, 1.4),
        pointFrom: L.p(-1.2, 0, -1.6),
        switchSpot: L.p(0.72, 0, BARN_PILLAR.z),
        aroundPillar: L.p(0.75, 0, 0.2),
        read: L.p(5.8, 0, BARN_TERMINAL.z),
        glassA: L.p(-0.3, 1.9, 1.4),
        glassB: L.p(0.3, 1.9, 1.4),
        light: L.p(-3.0, 4.0, 0),
      },
    };
  },
  createState(ctx) {
    const L = localFrame(ctx.geom.frame);
    const s: BarnState = {
      ...openRoom(),
      pressedAt: {},
      unlocked: false,
      targets: [],
      rack: Array(9).fill(null),
      pegs: Array(5).fill(null),
      evaluator: newEvaluator(5),
      solved: false,
    };
    shuffle([...SYMBOLS.keys()], ctx.rand).forEach((symbol, k) => {
      const at = L.p(barnRack(k).x, barnRack(k).y, barnRack(k).z);
      const it = ctx.spawnItem({ kind: 'tablet', symbol, tileSet: 'symbol', color: '#f3efe6', ...at, resting: true });
      ctx.socketItem(it.id, `p10:rack:${k}`, at, L.yaw(0));
      s.rack[k] = it.id;
    });
    return s;
  },
  interact(s, ev, ctx) {
    const id = ev.target.id;
    const inTrapped = roomOccupants(ctx, 'p10:trapped').some((p) => p.id === ev.player.id);
    if (id === 'p10:btn:a' || id === 'p10:btn:b') {
      if (s.solved || s.door === 'sealed') return true;
      s.pressedAt[id] = ctx.time;
      ctx.sfx('press', ev.target);
      const both = pressedTogether(s.pressedAt, ['p10:btn:a', 'p10:btn:b'], ctx.time);
      const crew = roomOccupants(ctx, 'p10:trapped').length > 0 && roomOccupants(ctx, 'p10:free').length > 0;
      const clear = !ctx.geom.doors!.some((d) => ctx.players.some((p) => inVolume(p, { ...d, hx: d.hx + 0.45, hz: d.hz + 0.45 })));
      if (both && crew && clear) {
        s.targets = dealFive(SYMBOLS.length, ctx.rand, s.previousDeal);
        s.door = 'sealed';
        s.cluesVisible = true;
        s.unlocked = false;
        ctx.sfx('clunk', ctx.geom.points.light);
      }
      return true;
    }
    if (id === 'p10:reset') {
      if (!s.solved && s.door === 'sealed') {
        releaseRoom(s);
        s.revision++;
        resetBarn(s, ctx);
        ctx.sfx('ratchet', ev.target);
      }
      return true;
    }
    if (id === 'p10:switch') {
      if (s.door === 'sealed' && !s.unlocked && !inTrapped) {
        s.unlocked = true;
        ctx.sfx('chime', ev.target);
      }
      return true;
    }
    if (id === 'p10:submit') {
      if (s.door === 'sealed' && s.unlocked && inTrapped && s.pegs.every(Boolean))
        submit(s.evaluator, s.targets.map((t, i) => ctx.getItem(s.pegs[i]!)?.symbol === t), ctx.time);
      else ctx.sfx('buzz', ev.target);
      return true;
    }
    const slot = id.startsWith('p10:peg:') ? s.pegs : id.startsWith('p10:rack:') ? s.rack : null;
    if (!slot) return false;
    if (s.solved || s.evaluator.phase === 'ticking') return true;
    const i = Number(id.split(':')[2]);
    if (ev.carried?.kind === 'tablet' && ev.carried.owner === ID && !slot[i]) {
      ctx.socketItem(ev.carried.id, id, ev.target, localFrame(ctx.geom.frame).yaw(slot === s.pegs ? Math.PI / 2 : 0));
      slot[i] = ev.carried.id;
      ctx.sfx('place', ev.target);
    } else if (!ev.carried && slot[i] && ctx.giveItem(slot[i]!, ev.player.id)) slot[i] = null;
    return true;
  },
  tick(s, ctx) {
    if (s.solved) return;
    // Nobody left on the trapped side (disconnect): lift the glass and start over.
    if (s.door === 'sealed' && !roomCrewReady(ctx)) {
      releaseRoom(s);
      s.revision++;
      resetBarn(s, ctx);
    }
    if (tickEvaluator(s.evaluator, ctx, ctx.geom.points.light) && s.evaluator.phase === 'pass') {
      s.solved = true;
      releaseRoom(s);
      ctx.dispenseReward(ctx.geom.dispense);
    }
  },
  syncGeometry(s, g) {
    syncRoom(s, g);
    for (const it of g.interactables) {
      if (s.solved) it.enabled = false;
      else if (it.id === 'p10:btn:a' || it.id === 'p10:btn:b') it.enabled = s.door === 'open';
      else if (it.id === 'p10:reset') it.enabled = s.door === 'sealed';
      else if (it.id === 'p10:switch') it.enabled = s.door === 'sealed' && !s.unlocked;
      else it.enabled = s.unlocked && s.evaluator.phase !== 'ticking';
    }
  },
  restoreSolved(s) { s.solved = true; },
  isSolved: (s) => s.solved,
  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as BarnState;
    const builderId = bots[0],
      partnerId = bots[1];
    board.atButton = new Set<string>();
    const sw = sim.interactable('p10:switch')!;
    function* pressTogether(id: string, btn: string, spot: { x: number; z: number }): Gen {
      yield* goTo(sim, id, spot.x, spot.z, { tol: 0.3 });
      board.atButton.add(id);
      yield* waitUntil(sim, () => board.atButton.size >= 2);
      const me = sim.players.get(id)!;
      yield { ...lookAt(me, sim.interactable(btn)!), actions: [{ type: 'interact', target: btn }] };
    }
    function* builder(id: string): Gen {
      yield* followPath(sim, id, [g.points.outA, g.points.inA], { tol: 0.4 });
      yield* pressTogether(id, 'p10:btn:a', g.points.btnA);
      if (!(yield* waitUntil(sim, () => s().door === 'sealed', 5))) return;
      // Point through the glass at the switch the partner cannot see.
      yield* goTo(sim, id, g.points.pointFrom.x, g.points.pointFrom.z, { tol: 0.3 });
      while (!s().unlocked) yield { ...lookAt(sim.players.get(id)!, sw), actions: [{ type: 'point', on: true }] };
      yield { actions: [{ type: 'point', on: false }] };
      const tried = new Set<string>();
      while (!s().solved) {
        if (s().pegs.every(Boolean)) {
          if (s().evaluator.phase !== 'ticking') yield* interactWith(sim, id, 'p10:submit');
          yield* waitUntil(sim, () => s().evaluator.phase !== 'ticking');
          if (s().evaluator.phase === 'fail') tried.clear();
          continue;
        }
        const k = s().rack.findIndex((t) => t && !tried.has(t));
        const loose = [...sim.items.values()].find((it) => it.owner === ID && it.kind === 'tablet' && !it.socket && !it.carriedBy && !tried.has(it.id));
        const tileId = k >= 0 ? s().rack[k]! : loose?.id;
        if (!tileId) {
          tried.clear();
          yield {};
          continue;
        }
        tried.add(tileId);
        if (k >= 0) {
          yield* interactWith(sim, id, `p10:rack:${k}`);
          yield {};
          if (sim.players.get(id)!.carrying !== tileId) continue;
        } else if (!(yield* pickUp(sim, id, tileId))) continue;
        // Hold it up to the glass and read the partner's body language.
        yield* goTo(sim, id, g.points.present.x, g.points.present.z, { tol: 0.3 });
        yield { ...lookAt(sim.players.get(id)!, g.points.glassB), actions: [{ type: 'arms', left: 'up', right: 'up' }] };
        board.shown = tileId;
        let answer = -2;
        yield* waitUntil(sim, () => (answer = readAnswer(sim.players.get(partnerId)!)) !== -2, 20);
        board.shown = null;
        yield { actions: [{ type: 'arms', left: 'down', right: 'down' }] };
        yield* waitUntil(sim, () => readAnswer(sim.players.get(partnerId)!) === -2, 6);
        if (answer >= 0 && !s().pegs[answer]) yield* placeInto(sim, id, `p10:peg:${answer}`);
        else {
          const free = s().rack.findIndex((t) => !t);
          if (free >= 0) yield* placeInto(sim, id, `p10:rack:${free}`);
          else yield { actions: [{ type: 'drop' }] };
        }
      }
      yield* collectReward(sim, id, ID);
    }
    function* partner(id: string): Gen {
      yield* followPath(sim, id, [g.points.outB, g.points.inB], { tol: 0.4 });
      yield* pressTogether(id, 'p10:btn:b', g.points.btnB);
      if (!(yield* waitUntil(sim, () => s().door === 'sealed', 5))) return;
      // Watch the trapped player point; then go round behind the post to where they are pointing.
      yield* goTo(sim, id, g.points.watch.x, g.points.watch.z, { tol: 0.4 });
      yield* waitUntil(sim, () => pointingAt(sim, sim.players.get(builderId)!, sw));
      yield* followPath(sim, id, [g.points.aroundPillar, g.points.switchSpot], { tol: 0.25 });
      yield* interactWith(sim, id, 'p10:switch', 0.5);
      yield* waitUntil(sim, () => s().unlocked, 3);
      yield* followPath(sim, id, [g.points.aroundPillar, g.points.read], { tol: 0.3 });
      if (!clueInRoom(g, sim.players.get(id), 'p10:free', s().unlocked && s().cluesVisible)) return;
      const targets = [...s().targets];
      yield* wait(sim, 0.5);
      yield* goTo(sim, id, g.points.watch.x, g.points.watch.z, { tol: 0.3 });
      while (!s().solved) {
        const me = sim.players.get(id)!;
        const tile = board.shown ? sim.items.get(board.shown) : undefined;
        const b = sim.players.get(builderId)!;
        const raised = tile && b.carrying === tile.id && b.leftArm === 'up' && b.rightArm === 'up';
        if (!raised) {
          yield { ...lookAt(me, g.points.glassA), actions: me.signal || me.leftArm !== 'down' || me.rightArm !== 'down' ? [{ type: 'signal', count: 0 }, { type: 'arms', left: 'down', right: 'down' }] : [] };
          continue;
        }
        const slot = targets.indexOf(tile.symbol ?? -1);
        const actions =
          slot < 0
            ? [{ type: 'arms' as const, left: 'side' as const, right: 'down' as const }]
            : slot === 4
              ? [{ type: 'arms' as const, left: 'up' as const, right: 'up' as const }]
              : [{ type: 'signal' as const, count: slot + 1 }];
        yield { ...lookAt(me, g.points.glassA), actions };
        yield* wait(sim, 0.5);
      }
    }
    return bots.map((id, i) => (i === 0 ? builder(id) : i === 1 ? partner(id) : (function* (): Gen {})()));
  },
});

/** Partner's answer through the glass: finger count 1-4 = slot, both arms up = slot 5, arm out = no. */
function readAnswer(p: PlayerState): number {
  if (p.signal >= 1 && p.signal <= 4) return p.signal - 1;
  if (p.leftArm === 'up' && p.rightArm === 'up') return 4;
  if (p.leftArm === 'side') return -1;
  return -2;
}

/** True when the player's pointing ray passes within 0.7 m of the target. */
function pointingAt(sim: WorldSim, p: PlayerState, t: { x: number; y: number; z: number }): boolean {
  if (!p.pointing) return false;
  const e = eyePos(p),
    a = aimVector(p.yaw, p.pitch);
  const vx = t.x - e.x,
    vy = t.y - e.y,
    vz = t.z - e.z;
  const along = vx * a.x + vy * a.y + vz * a.z;
  if (along <= 0) return false;
  void sim;
  return Math.hypot(vx - a.x * along, vy - a.y * along, vz - a.z * along) < 0.7;
}
