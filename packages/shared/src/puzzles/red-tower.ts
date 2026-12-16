import { GOURD_COLORS } from '../protocol';
import { definePuzzle, type Interactable } from '../puzzle-api';
import {
  followPath,
  goTo,
  holdOn,
  pickUp,
  placeInto,
  waitUntil,
  type Gen,
} from '../sim/bots';
import { localFrame } from '../sim/frame';
import { saveNumber, saveRecord } from '../island-save';
import { persistChain, savedChain, savedFlag, savedPots, validateProgressItems } from './progression-save';
import {
  insertCutter,
  newCutterChain,
  tickCutter,
  type CutterChainState,
} from './mechanics';
export const TOWER = {
  r: 2.2,
  h: 21,
  potR: 5.4,
  rings: 5,
  riseSeconds: 4,
  stairR: 8.2,
  steps: 84,
  turns: 2,
  mapX: 20,
  mapZ: 14,
};
/** Blue circular gear kiosk west of the tower, on its own terrain pad (well below the tower plinth). */
export const KIOSK = { x: -13.35, z: 5, r: 2.9, counterTop: 0.3, wallR: 2.7, wallH: 2.7, openArc: (Math.PI * 2) / 3 };
/** The kiosk's doorway faces the tower; its drum wall covers the remaining 240 degrees. */
export const kioskOpening = () => Math.atan2(-KIOSK.z, -KIOSK.x);
/** Stair segments that carry body-only guard rails (none at the foot or across the roof landing). */
export const STAIR_RAILS = { outerFrom: 4, innerFrom: 4, innerTo: 78, outerR: 9.25, innerR: 7.15 };
export const TOWER_POT_ANGLES = [0, 1, 2, 3, 4].map(
  (k) => Math.PI / 2 + (k * Math.PI * 2) / 5,
);
export function towerStairs() {
  return Array.from({ length: TOWER.steps + 1 }, (_, i) => {
    const a = Math.PI / 2 + (i / TOWER.steps) * Math.PI * 2 * TOWER.turns;
    return {
      x: Math.cos(a) * TOWER.stairR,
      z: Math.sin(a) * TOWER.stairR,
      y: (i / TOWER.steps) * TOWER.h,
      a,
    };
  });
}
export interface RedTowerState {
  pots: Array<string | null>;
  covers: boolean[];
  poweredAt: number | null;
  power: number;
  chain: CutterChainState;
  blankIssued: boolean;
  mapUnlocked: boolean;
}
const ID = 'red-tower';
export const redTower = definePuzzle<RedTowerState>({
  id: ID,
  title: 'The Red Tower & Map Room',
  catalog: 0,
  anchorId: 'RedTower',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 4,
  rewardless: true,
  build(frame) {
    const L = localFrame(frame),
      stairs = towerStairs();
    const kioskY = L.ground(KIOSK.x, 0, KIOSK.z).y - frame.y;
    const interactables: Interactable[] = [];
    TOWER_POT_ANGLES.forEach((a, k) => {
      interactables.push({
        id: `tower:pot:${k}`,
        kind: 'socket',
        accepts: ['gourd'],
        placement: { color: GOURD_COLORS.red, mismatch: 'Bring a red gourd', hold: `tower:btn:${k}` },
        verb: 'Seat red gourd',
        reach: 0.3,
        ...L.p(
          Math.cos(a) * TOWER.potR,
          TOWER.h + 1.15,
          Math.sin(a) * TOWER.potR,
        ),
      });
      interactables.push({
        id: `tower:btn:${k}`,
        kind: 'hold',
        verb: 'Hold rooftop glass cover open',
        ...L.p(
          Math.cos(a) * (TOWER.potR + 1.5),
          TOWER.h + 1.1,
          Math.sin(a) * (TOWER.potR + 1.5),
        ),
      });
    });
    const points: Record<string, { x: number; y: number; z: number }> = {
      lamp: L.p(0, TOWER.h + 3, 0),
      mapBoard: L.p(TOWER.mapX, 0, TOWER.mapZ),
      chute: L.p(0, TOWER.h + 0.6, 7),
      stairFoot: L.p(0, 0, 10),
      roof: L.p(0, TOWER.h, 7),
      mapFront: L.p(TOWER.mapX, 0, TOWER.mapZ + 7),
      /** On the bottom step of the Map Room stairs, where the key-cutter path arrives. */
      mapStairs: L.p(TOWER.mapX - 0.4, -2.8, 26.2),
      mapInside: L.p(TOWER.mapX, 0, TOWER.mapZ + 2),
      kiosk: L.ground(KIOSK.x, 0, KIOSK.z),
    };
    stairs.forEach((p, i) => (points[`stair${i}`] = L.p(p.x, p.y, p.z)));
    for (let k = 0; k < 5; k++) {
      const x = 10 + k * 2,
        z = 25,
        at = L.ground(x, 1.4, z);
      points[`cutter${k}`] = at;
      points[`cutterStand${k}`] = L.ground(x, 0, z + 0.3);
      points[`cutterOut${k}`] = L.ground(x, 0.6, z + 1.2);
      interactables.push({
        id: `red-tower:cutter:${k}`,
        kind: 'socket',
        accepts: ['keyBlank'],
        placement: { owner: ID, mismatch: 'Bring the Red Tower blank' },
        verb: `Cut red key stage ${k + 1}`,
        ...at,
      });
    }
    const mapDoor = {
      ...L.box(TOWER.mapX, TOWER.mapZ + 5, 1.1, 0.15, 0, 4),
      id: 'tower:map-door',
      enabled: true,
      onOpenResetAndRerandomize: true as const,
    };
    interactables.push({
      id: 'tower:map-lock',
      kind: 'socket',
      accepts: ['key'],
      placement: { owner: ID, mismatch: 'Bring the Red Tower key' },
      verb: 'Unlock Map Room',
      ...L.p(TOWER.mapX + 1.65, 1.3, TOWER.mapZ + 5.25),
    });
    return {
      frame,
      interactables,
      doors: [mapDoor],
      solids: [
        L.cyl(0, 0, TOWER.r, -1, TOWER.h),
        L.cyl(0, 0, 7.3, TOWER.h - 0.3, TOWER.h),
        L.box(0, 7.8, 1.2, 1.1, TOWER.h - 0.3, TOWER.h - 0.1),
        ...stairs.slice(1).map((p, i) => {
          const prev = stairs[i],
            a = (p.a + prev.a) / 2;
          return {
            ...L.ramp(
              (p.x + prev.x) / 2,
              (p.z + prev.z) / 2,
              1.1,
              0.68,
              prev.y,
              p.y,
              -a,
            ),
            thickness: 0.25,
            id: `tower:step:${i}`,
          };
        }),
        ...TOWER_POT_ANGLES.map((a) =>
          L.cyl(
            Math.cos(a) * TOWER.potR,
            Math.sin(a) * TOWER.potR,
            0.6,
            TOWER.h,
            TOWER.h + 0.95,
          ),
        ),
        L.box(TOWER.mapX, TOWER.mapZ + 1, 5, 7, -5, 0),
        ...Array.from({ length: 8 }, (_, i) =>
          L.box(
            TOWER.mapX,
            TOWER.mapZ + 8.3 + i * 0.5,
            1.6,
            0.3,
            -5,
            -0.35 * (i + 1),
          ),
        ),
        L.box(TOWER.mapX - 4, TOWER.mapZ, 0.15, 5, 0, 4),
        L.box(TOWER.mapX + 4, TOWER.mapZ, 0.15, 5, 0, 4),
        L.box(TOWER.mapX, TOWER.mapZ - 5, 4, 0.15, 0, 4),
        L.box(TOWER.mapX - 2.6, TOWER.mapZ + 5, 1.5, 0.15, 0, 4),
        L.box(TOWER.mapX + 2.6, TOWER.mapZ + 5, 1.5, 0.15, 0, 4),
        L.box(TOWER.mapX, TOWER.mapZ, 4, 5, 4, 4.2),
        L.box(TOWER.mapX, TOWER.mapZ - 1, 2, 1.3, 0, 1),
        // Spiral guard rails: stop bodies falling off either edge but let thrown items pass.
        ...stairs.slice(1).flatMap((p, i) => {
          const prev = stairs[i],
            a = (p.a + prev.a) / 2,
            half = (p.a - prev.a) / 2;
          const rails = [];
          if (i >= STAIR_RAILS.outerFrom) rails.push(STAIR_RAILS.outerR);
          if (i >= STAIR_RAILS.innerFrom && i < STAIR_RAILS.innerTo) rails.push(STAIR_RAILS.innerR);
          return rails.map((r) => ({
            ...L.box(Math.cos(a) * r, Math.sin(a) * r, 0.05, r * Math.sin(half) + 0.06, prev.y - 0.5, p.y + 1.05, -a),
            id: `tower:rail:${r === STAIR_RAILS.outerR ? 'out' : 'in'}:${i}`,
            charactersOnly: true,
          }));
        }),
        // Gear kiosk dais and its low display counter (steppable heights).
        { ...L.cyl(KIOSK.x, KIOSK.z, KIOSK.r, kioskY - 0.6, kioskY + 0.12), id: 'tower:kiosk:dais' },
        { ...L.box(KIOSK.x, KIOSK.z, 1.25, 0.42, kioskY, kioskY + KIOSK.counterTop), id: 'tower:kiosk:counter' },
        ...Array.from({ length: 8 }, (_, j) => {
          const step = (Math.PI * 2 - KIOSK.openArc) / 8,
            a = kioskOpening() + KIOSK.openArc / 2 + step * (j + 0.5);
          return {
            ...L.box(KIOSK.x + Math.cos(a) * KIOSK.wallR, KIOSK.z + Math.sin(a) * KIOSK.wallR, 0.08, KIOSK.wallR * Math.tan(step / 2) + 0.03, kioskY, kioskY + KIOSK.wallH, -a),
            id: `tower:kiosk:wall:${j}`,
          };
        }),
      ],
      spawns: [
        L.p(-3, 0, 11),
        L.p(-1, 0, 11.5),
        L.p(1, 0, 11.5),
        L.p(3, 0, 11),
      ],
      dispense: L.p(0, TOWER.h + 1, 7),
      points,
    };
  },
  createState(ctx) {
    const L = localFrame(ctx.geom.frame);
    ctx.spawnItem({
      kind: 'backpack',
      color: '#d4bd73',
      // On the kiosk counter: its own pad sits far below the tower plinth.
      ...L.ground(-14, KIOSK.counterTop + 0.3, KIOSK.z),
      resting: true,
    });
    ctx.spawnItem({
      kind: 'belt',
      color: '#8c7a5b',
      ...L.ground(-12.7, KIOSK.counterTop + 0.25, KIOSK.z),
      resting: true,
    });
    ctx.spawnItem({
      kind: 'map',
      color: '#efe7c2',
      // Either end of the diorama table's front edge, resting on its 1 m top.
      ...L.p(TOWER.mapX - 1.55, 1.25, TOWER.mapZ - 0.35),
      resting: true,
    });
    ctx.spawnItem({
      kind: 'compass',
      color: '#d9b83c',
      ...L.p(TOWER.mapX + 1.55, 1.15, TOWER.mapZ - 0.35),
      resting: true,
    });
    return {
      pots: Array(5).fill(null),
      covers: Array(5).fill(false),
      poweredAt: null,
      power: 0,
      chain: newCutterChain(),
      blankIssued: false,
      mapUnlocked: false,
    };
  },
  persist(s) {
    return { pots: s.pots, chain: persistChain(s.chain), blankIssued: s.blankIssued,
      power: s.power, powered: s.poweredAt !== null, mapUnlocked: s.mapUnlocked };
  },
  restore(saved, s, ctx) {
    const value = saveRecord(saved);
    const pots = savedPots(value.pots, 5);
    const chain = savedChain(value.chain);
    const blankIssued = savedFlag(value.blankIssued);
    const mapUnlocked = savedFlag(value.mapUnlocked);
    const powered = savedFlag(value.powered);
    const power = saveNumber(value.power, 0, 1);
    validateProgressItems(ctx, pots, 'tower:pot', GOURD_COLORS.red, ID, chain, blankIssued && !mapUnlocked);
    Object.assign(s, { pots, chain, blankIssued, mapUnlocked, power, poweredAt: powered ? 0 : null, covers: Array(5).fill(false) });
  },
  restoreSolved(s) { s.mapUnlocked = true; s.power = 1; s.poweredAt = 0; s.blankIssued = true; },
  interact(s, ev, ctx) {
    const id = ev.target.id,
      it = ev.carried;
    if (id.startsWith('tower:pot:')) {
      const k = Number(id.split(':')[2]);
      if (
        !it ||
        it.kind !== 'gourd' ||
        it.color !== GOURD_COLORS.red ||
        s.pots[k] ||
        !ctx
          .holders(`tower:btn:${k}`)
          .some((p) => p.id !== ev.player.id && !p.carrying)
      ) {
        ctx.sfx('buzz', ev.target);
        return true;
      }
      ctx.socketItem(it.id, id, { ...ev.target, y: ev.target.y + 0.15 });
      s.pots[k] = it.id;
      ctx.sfx('chime', ev.target);
      if (s.pots.every(Boolean) && !s.blankIssued) {
        s.blankIssued = true;
        s.poweredAt = ctx.time;
        ctx.spawnItem({
          kind: 'keyBlank',
          cutStage: 0,
          color: GOURD_COLORS.red,
          ...ctx.geom.points.chute,
        });
      }
      return true;
    }
    if (id.startsWith('red-tower:cutter:')) {
      insertCutter(s.chain, Number(id.split(':')[2]), it, ID, ctx);
      return true;
    }
    if (id === 'tower:map-lock') {
      if (it?.kind === 'key' && it.owner === ID && it.cutStage === 5) {
        ctx.removeItem(it.id);
        s.mapUnlocked = true;
        ctx.sfx('success', ev.target);
      }
      return true;
    }
    return false;
  },
  tick(s, ctx) {
    s.covers = s.pots.map((_, k) => ctx.holders(`tower:btn:${k}`).length > 0);
    if (s.poweredAt !== null)
      s.power = Math.min(1, s.power + ctx.dt / TOWER.riseSeconds);
    tickCutter(s.chain, ID, ctx);
  },
  syncGeometry(s, g) {
    g.doors![0].enabled = !s.mapUnlocked;
    for (const it of g.interactables) {
      if (it.id.startsWith('tower:pot:') || it.id.startsWith('tower:btn:'))
        it.enabled = !s.mapUnlocked && !s.pots[Number(it.id.split(':')[2])];
      else if (it.id === 'tower:map-lock') it.enabled = !s.mapUnlocked;
      else if (it.id.startsWith('red-tower:cutter:'))
        it.enabled =
          !s.mapUnlocked && s.chain.millStart === null &&
          Number(it.id.split(':')[2]) === s.chain.stage;
    }
  },
  openExploration(_s, g) {
    for (const door of g.doors ?? []) if (door.id === 'tower:map-door') door.enabled = false;
  },
  isSolved: (s) => s.mapUnlocked,
  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as RedTowerState;
    board.slot = -1;
    function* ascent(id: string, up: boolean): Gen {
      const points = towerStairs().map((_, i) => g.points[`stair${i}`]);
      if (up) {
        yield* goTo(sim, id, g.points.stairFoot.x, g.points.stairFoot.z, {
          tol: 0.3,
        });
        for (const p of points)
          yield* goTo(sim, id, p.x, p.z, { tol: 0.12, sprint: true });
      } else {
        for (const p of points.reverse())
          yield* goTo(sim, id, p.x, p.z, { tol: 0.12, sprint: true });
        yield* goTo(sim, id, g.points.stairFoot.x, g.points.stairFoot.z, {
          tol: 0.3,
        });
      }
    }
    function* courier(id: string): Gen {
      for (let k = 0; k < 5; k++) {
        if (k) yield* ascent(id, false);
        const gourd = [...sim.items.values()].find(
          (it) =>
            it.kind === 'gourd' && it.color === GOURD_COLORS.red && !it.socket,
        );
        if (!gourd) return;
        yield* pickUp(sim, id, gourd.id);
        yield* ascent(id, true);
        board.slot = k;
        yield* waitUntil(
          sim,
          () => sim.players.get(bots[1])!.holding === `tower:btn:${k}`,
        );
        // Walk on the roof outside the central mast.
        const a = TOWER_POT_ANGLES[k];
        const L = localFrame(g.frame);
        for (let j = 0; j <= 12; j++) {
          const theta = Math.PI / 2 + ((a - Math.PI / 2) * j) / 12;
          const p = L.p(Math.cos(theta) * 7, TOWER.h, Math.sin(theta) * 7);
          yield* goTo(sim, id, p.x, p.z, { tol: 0.5 });
        }
        yield* placeInto(sim, id, `tower:pot:${k}`, 1);
        board.slot = -1;
        // Return around the mast to the stairs.
        for (let j = 12; j >= 0; j--) {
          const theta = Math.PI / 2 + ((a - Math.PI / 2) * j) / 12;
          const p = L.p(Math.cos(theta) * 7, TOWER.h, Math.sin(theta) * 7);
          yield* goTo(sim, id, p.x, p.z, { tol: 0.5 });
        }
      }
      const key = () =>
        [...sim.items.values()].find(
          (it) =>
            it.owner === ID && (it.kind === 'keyBlank' || it.kind === 'key'),
        );
      yield* waitUntil(sim, () => !!key()?.resting);
      yield* pickUp(sim, id, key()!.id);
      yield* ascent(id, false);
      for (let k = 0; k < 5; k++) {
        if (k) yield* pickUp(sim, id, key()!.id);
        yield* goTo(
          sim,
          id,
          g.points[`cutterStand${k}`].x,
          g.points[`cutterStand${k}`].z,
          { tol: 0.4 },
        );
        yield* placeInto(sim, id, `red-tower:cutter:${k}`, 0.35);
        yield* waitUntil(sim, () => s().chain.stage > k && !!key()?.resting);
      }
      yield* pickUp(sim, id, key()!.id);
      // Up the built stairs: the hillside beside them is too steep to climb.
      yield* goTo(sim, id, g.points.mapStairs.x, g.points.mapStairs.z, { tol: 0.4 });
      yield* goTo(sim, id, g.points.mapFront.x, g.points.mapFront.z, {
        tol: 0.3,
      });
      yield* placeInto(sim, id, 'tower:map-lock', 1);
      yield* goTo(sim, id, g.points.mapInside.x, g.points.mapInside.z, {
        tol: 0.3,
      });
    }
    function* helper(id: string): Gen {
      yield* ascent(id, true);
      const L = localFrame(g.frame);
      let old = Math.PI / 2;
      for (let k = 0; k < 5; k++) {
        yield* waitUntil(sim, () => board.slot === k);
        const a = TOWER_POT_ANGLES[k];
        for (let j = 0; j <= 12; j++) {
          const theta = old + ((a - old) * j) / 12;
          const p = L.p(Math.cos(theta) * 6.9, TOWER.h, Math.sin(theta) * 6.9);
          yield* goTo(sim, id, p.x, p.z, { tol: 0.4 });
        }
        old = a;
        yield* holdOn(sim, id, `tower:btn:${k}`, () => !!s().pots[k]);
      }
    }
    return bots.map((id, k) =>
      k === 0
        ? courier(id)
        : k === 1
          ? helper(id)
          : (function* (): Gen {
              yield* waitUntil(sim, () => s().mapUnlocked);
            })(),
    );
  },
});
