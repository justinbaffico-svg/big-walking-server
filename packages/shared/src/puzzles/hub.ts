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
import { BRIDGE } from '../world/anchors';
import type { BoxSolid, Solid } from '../world/physics';
import { terrainHeight } from '../world/terrain';
import { saveRecord } from '../island-save';
import { persistChain, savedChain, savedFlag, savedPots, validateProgressItems } from './progression-save';
import {
  insertCutter,
  newCutterChain,
  tickCutter,
  type CutterChainState,
} from './mechanics';

/**
 * The Lighthouse Hub (Sector 0): four receiver pots around the lighthouse, the blue key-cutter on its
 * stepped terracotta pedestal (ref: bigwalk_gameplay_gif_05) and the drawbridge lock.
 *
 * 4 starter gourds -> key blank pops out of the lighthouse -> mill it in the key-cutter -> unlock the
 * drawbridge to the main island.
 */

export const HUB = {
  lighthouseR: 2.6,
  lighthouseH: 17,
  potR: 4.8,
  cutter: { x: 7.5, z: -3.5 },
  millSeconds: 3.2,
  lowerSeconds: 5,
};

export const POT_ANGLES = [0, 1, 2, 3].map(
  (k) => Math.PI / 4 + (k * Math.PI) / 2,
);
export const LOCK_POS = { x: BRIDGE.x + 3.6, z: BRIDGE.southZ + 1.5 };

export interface HubState {
  pots: Array<string | null>;
  covers: boolean[];
  chain: CutterChainState;
  blankIssued: boolean;
  millStart: number | null;
  keyIssued: boolean;
  unlocked: boolean;
  bridge: number;
}

const ID = 'hub';

export const hub = definePuzzle<HubState>({
  id: ID,
  title: 'The Lighthouse Hub',
  catalog: 0,
  anchorId: 'Hub',
  rewardColor: GOURD_COLORS.starter,
  minPlayers: 2,
  idealPlayers: 4,
  rewardless: true,

  build(frame) {
    const L = localFrame(frame);
    const lockY = terrainHeight(LOCK_POS.x, LOCK_POS.z);
    const deck: BoxSolid = {
      id: 'bridge-deck',
      kind: 'box',
      x: BRIDGE.x,
      z: (BRIDGE.southZ + BRIDGE.northZ) / 2,
      hx: BRIDGE.halfWidth,
      hz: (BRIDGE.southZ - BRIDGE.northZ) / 2 + 1,
      yaw: 0,
      y0: BRIDGE.deckY - 0.7,
      y1: BRIDGE.deckY,
      enabled: false,
    };
    const solids: Solid[] = [
      L.cyl(0, 0, HUB.lighthouseR, -1, HUB.lighthouseH),
      ...POT_ANGLES.map((a) =>
        L.cyl(Math.cos(a) * HUB.potR, Math.sin(a) * HUB.potR, 0.6, 0, 0.95),
      ),
      L.box(HUB.cutter.x, HUB.cutter.z, 1.3, 1.1, -0.5, 0.42),
      L.box(HUB.cutter.x, HUB.cutter.z - 0.2, 0.62, 0.5, 0.42, 1.7),
      {
        kind: 'cyl',
        x: LOCK_POS.x,
        z: LOCK_POS.z,
        r: 0.32,
        y0: lockY - 1,
        y1: lockY + 1.3,
      },
      deck,
    ];
    const interactables: Interactable[] = [
      ...POT_ANGLES.map(
        (a, k): Interactable => ({
          id: `hub:btn:${k}`,
          kind: 'hold',
          verb: 'Hold glass cover open',
          ...L.p(
            Math.cos(a) * (HUB.potR + 1.8),
            1.1,
            Math.sin(a) * (HUB.potR + 1.8),
          ),
        }),
      ),
      ...POT_ANGLES.map(
        (a, k): Interactable => ({
          id: `hub:pot:${k}`,
          kind: 'socket',
          accepts: ['gourd'],
          placement: { color: GOURD_COLORS.starter, mismatch: 'Bring a green gourd', hold: `hub:btn:${k}` },
          verb: 'Place green gourd',
          reach: 0.3,
          ...L.p(Math.cos(a) * HUB.potR, 1.15, Math.sin(a) * HUB.potR),
        }),
      ),
      ...Array.from({ length: 5 }, (_, k): Interactable => {
        const t = k / 4;
        const x = 7.5 + (LOCK_POS.x - 7.5) * t;
        const z = frame.z - 3.5 + (LOCK_POS.z + 4 - frame.z + 3.5) * t;
        return {
          id: `hub:cutter:${k}`,
          kind: 'socket',
          accepts: ['keyBlank'],
          placement: { owner: ID, mismatch: 'Bring the lighthouse blank' },
          verb: `Cut key stage ${k + 1}`,
          x,
          y: terrainHeight(x, z) + 1.45,
          z,
        };
      }),
      {
        id: 'hub:lock',
        kind: 'socket',
        accepts: ['key'],
        placement: { owner: ID, mismatch: 'Bring the lighthouse key' },
        verb: 'Unlock the drawbridge',
        reach: 0.3,
        x: LOCK_POS.x,
        y: lockY + 1.25,
        z: LOCK_POS.z,
      },
    ];
    const cutterPoints: Record<string, { x: number; y: number; z: number }> =
      {};
    interactables
      .filter((it) => it.id.startsWith('hub:cutter:'))
      .forEach((it, k) => {
        cutterPoints[`cutter${k}`] = { x: it.x, y: it.y, z: it.z };
        cutterPoints[`cutterStand${k}`] = {
          x: it.x,
          y: terrainHeight(it.x, it.z + 0.3),
          z: it.z + 0.3,
        };
        cutterPoints[`cutterOut${k}`] = {
          x: it.x,
          y: terrainHeight(it.x, it.z) + 0.5,
          z: it.z + 1.2,
        };
      });
    return {
      frame,
      interactables,
      solids,
      spawns: [L.p(-3, 0, 8), L.p(-1, 0, 8.5), L.p(1, 0, 8.5), L.p(3, 0, 8)],
      dispense: {
        x: BRIDGE.x,
        y: BRIDGE.deckY,
        z: (BRIDGE.southZ + BRIDGE.northZ) / 2,
      },
      points: {
        ...cutterPoints,
        chute: L.p(0, 0.7, HUB.lighthouseR + 0.4),
        cutterOut: L.p(HUB.cutter.x, 1.2, HUB.cutter.z + 1.3),
        cutterFront: L.p(HUB.cutter.x, 0, HUB.cutter.z + 2.2),
        lockFront: { x: LOCK_POS.x - 1.2, y: lockY, z: LOCK_POS.z + 1.2 },
        bridgeSouth: { x: BRIDGE.x, y: BRIDGE.deckY, z: BRIDGE.southZ + 2 },
        bridgeNorth: { x: BRIDGE.x, y: BRIDGE.deckY, z: BRIDGE.northZ - 4 },
        mapBoard: L.p(-7.5, 0, -2.5),
        campfire: L.p(-6, 0, 7),
      },
    };
  },

  createState() {
    return {
      covers: Array(4).fill(false),
      chain: newCutterChain(),
      pots: [null, null, null, null],
      blankIssued: false,
      millStart: null,
      keyIssued: false,
      unlocked: false,
      bridge: 0,
    };
  },

  persist(state) {
    return { pots: state.pots, chain: persistChain(state.chain), blankIssued: state.blankIssued, unlocked: state.unlocked };
  },

  restore(saved, state, ctx) {
    const value = saveRecord(saved);
    const pots = savedPots(value.pots, 4);
    const chain = savedChain(value.chain);
    const blankIssued = savedFlag(value.blankIssued);
    const unlocked = savedFlag(value.unlocked);
    validateProgressItems(ctx, pots, 'hub:pot', GOURD_COLORS.starter, ID, chain, blankIssued && !unlocked);
    Object.assign(state, { pots, chain, blankIssued, unlocked, covers: Array(4).fill(false), millStart: null,
      keyIssued: chain.stage === 5, bridge: unlocked ? 1 : 0 });
  },

  restoreSolved(state) { forceBridgeDown(state); },

  interact(state, ev, ctx) {
    const id = ev.target.id;
    if (id.startsWith('hub:pot:')) {
      const k = Number(id.split(':')[2]);
      if (
        ev.carried?.kind === 'gourd' &&
        ev.carried.color === GOURD_COLORS.starter &&
        !state.pots[k] &&
        ctx
          .holders(`hub:btn:${k}`)
          .some((p) => p.id !== ev.player.id && !p.carrying)
      ) {
        ctx.socketItem(ev.carried.id, id, {
          x: ev.target.x,
          y: ev.target.y + 0.15,
          z: ev.target.z,
        });
        state.pots[k] = ev.carried.id;
        ctx.sfx('place', ev.target);
        if (state.pots.every(Boolean) && !state.blankIssued) {
          state.blankIssued = true;
          const c = ctx.geom.points.chute;
          const f = ctx.geom.frame;
          ctx.spawnItem({
            kind: 'keyBlank',
            color: '#e2b53b',
            cutStage: 0,
            ...c,
            vx: Math.sin(f.yaw) * 2.5,
            vy: 2,
            vz: Math.cos(f.yaw) * 2.5,
          });
          ctx.sfx('success', c);
          ctx.emit({ type: 'confetti', ...c, color: GOURD_COLORS.starter });
        }
      }
      return true;
    }
    if (id.startsWith('hub:cutter:')) {
      insertCutter(state.chain, Number(id.split(':')[2]), ev.carried, ID, ctx);
      state.millStart = state.chain.millStart;
      return true;
    }
    if (id === 'hub:lock') {
      if (
        ev.carried?.kind === 'key' &&
        ev.carried.owner === ID &&
        ev.carried.cutStage === 5 &&
        !state.unlocked
      ) {
        ctx.removeItem(ev.carried.id);
        state.unlocked = true;
        ctx.sfx('bridge', ev.target);
      }
      return true;
    }
    return false;
  },

  tick(state, ctx) {
    state.covers = state.pots.map(
      (_, k) => ctx.holders(`hub:btn:${k}`).length > 0,
    );
    tickCutter(state.chain, ID, ctx);
    state.millStart = state.chain.millStart;
    state.keyIssued = state.chain.stage === 5;
    if (state.unlocked && state.bridge < 1)
      state.bridge = Math.min(1, state.bridge + ctx.dt / HUB.lowerSeconds);
  },

  syncGeometry(state, geom) {
    const deck = geom.solids.find((s) => s.id === 'bridge-deck');
    if (deck) deck.enabled = state.bridge >= 0.999;
    // Filled sockets lock their item in: no false "Take" prompt on a placed gourd or a milling blank.
    for (const it of geom.interactables) {
      if (it.id.startsWith('hub:pot:') || it.id.startsWith('hub:btn:'))
        it.enabled = !state.unlocked && !state.pots[Number(it.id.split(':')[2])];
      else if (it.id.startsWith('hub:cutter:'))
        it.enabled =
          !state.unlocked && state.chain.millStart === null &&
          Number(it.id.split(':')[2]) === state.chain.stage;
      else if (it.id === 'hub:lock') it.enabled = !state.unlocked;
    }
  },

  openExploration(_s, g) {
    const deck = g.solids.find((solid) => solid.id === 'bridge-deck');
    if (deck) deck.enabled = true;
  },
  isSolved: (s) => s.bridge >= 1,

  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as HubState;
    board.slot = -1;
    function* cross(id: string): Gen {
      yield* waitUntil(sim, () => s().bridge >= 1);
      yield* followPath(sim, id, [g.points.bridgeSouth, g.points.bridgeNorth]);
    }
    function* carrier(id: string): Gen {
      for (let k = 0; k < 4; k++) {
        const gourd = [...sim.items.values()]
          .filter((it) => it.kind === 'gourd' && !it.socket)
          .sort((a, b) => a.id.localeCompare(b.id))[0];
        if (!gourd) break;
        yield* pickUp(sim, id, gourd.id);
        board.slot = k;
        yield* waitUntil(sim, () => !!sim.players.get(bots[1])?.holding);
        yield* placeInto(sim, id, `hub:pot:${k}`, 1);
        board.slot = -1;
        yield {};
      }
      const blank = () =>
        [...sim.items.values()].find(
          (it) =>
            it.owner === ID && (it.kind === 'keyBlank' || it.kind === 'key'),
        );
      yield* waitUntil(sim, () => !!blank()?.resting);
      for (let k = 0; k < 5; k++) {
        yield* pickUp(sim, id, blank()!.id);
        yield* goTo(
          sim,
          id,
          g.points[`cutterStand${k}`].x,
          g.points[`cutterStand${k}`].z,
          { tol: 0.4 },
        );
        yield* placeInto(sim, id, `hub:cutter:${k}`, 0.35);
        yield* waitUntil(sim, () => s().chain.stage > k && !!blank()?.resting);
      }
      yield* pickUp(sim, id, blank()!.id);
      yield* goTo(sim, id, g.points.lockFront.x, g.points.lockFront.z, {
        tol: 0.4,
      });
      yield* placeInto(sim, id, 'hub:lock', 1.1);
      yield* cross(id);
    }
    function* helper(id: string): Gen {
      for (let k = 0; k < 4; k++) {
        yield* waitUntil(sim, () => board.slot === k);
        yield* holdOn(sim, id, `hub:btn:${k}`, () => !!s().pots[k]);
      }
      yield* cross(id);
    }
    return bots.map((id, k) =>
      k === 0 ? carrier(id) : k === 1 ? helper(id) : cross(id),
    );
  },
});

/** Debug / progression helper: start with the drawbridge already down. */
export function forceBridgeDown(state: HubState): void {
  state.unlocked = true;
  state.bridge = 1;
  state.blankIssued = true;
  state.keyIssued = true;
}
