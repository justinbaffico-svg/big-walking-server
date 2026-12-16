import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ComponentType } from 'react';
import { advance, createRoot, extend, type RootState } from '@react-three/fiber';
import * as THREE from 'three';
import { createIslandSim, rotateY, type BoxSolid, type PlayerState, type WorldSim } from '@bigwalk/shared';
import type { LampLight } from '../src/fx/LightPool';
import type { Game } from '../src/game/Game';

/**
 * Puzzles 10-20 on the light pool and static batching (SPEC sections 2, 8, 9), mounted headless with a real
 * island sim: no view holds a real light (only pooled lamps), each site's static parts draw as a few merged
 * meshes, and while every moving part is played (doors, buttons, turnstiles, cage, board, verdicts, release)
 * nothing merged goes stale: the batch's own dev check, which runs every 2 s, must stay quiet.
 */

type View = ComponentType<{ game: Game }>;
interface Site {
  id: string;
  view: () => Promise<View>;
  /** Pooled lamps: the view's own plus those of its bulbs and evaluation panel. */
  lamps: number;
  /** Named site batches (wrapped around the view's own JSX). */
  batches: string[];
}

const SITES: Site[] = [
  { id: '10-orange-barn', view: () => import('../src/puzzles/10-orange-barn/OrangeBarn').then((m) => m.OrangeBarn), lamps: 4, batches: ['10-orange-barn'] },
  { id: '11-blue-signal', view: () => import('../src/puzzles/11-blue-signal/SignalArena').then((m) => m.SignalArena), lamps: 0, batches: ['11-blue-signal'] },
  {
    id: '12-seaside-elevator',
    view: () => import('../src/puzzles/12-seaside-elevator/SeasideHouses').then((m) => m.SeasideHouses),
    lamps: 3,
    batches: ['12-seaside-elevator:house-a', '12-seaside-elevator:house-b'],
  },
  { id: '13-playground-kettles', view: () => import('../src/puzzles/13-playground-kettles/PlaygroundRooms').then((m) => m.PlaygroundRooms), lamps: 2, batches: ['13-playground-kettles'] },
  { id: '14-two-cliff-relay', view: () => import('../src/puzzles/14-two-cliff-relay/TwoCliffRooms').then((m) => m.TwoCliffRooms), lamps: 3, batches: ['14-two-cliff-relay'] },
  { id: '15-dome-mic-check', view: () => import('../src/puzzles/15-dome-mic-check/MicDome').then((m) => m.MicDome), lamps: 1, batches: ['15-dome-mic-check'] },
  { id: '16-singing-booths', view: () => import('../src/puzzles/16-singing-booths/SingingHall').then((m) => m.SingingHall), lamps: 9, batches: ['16-singing-booths'] },
  { id: '17-golden-head-course', view: () => import('../src/puzzles/17-golden-head-course/GoldenHeadCourse').then((m) => m.GoldenHeadCourse), lamps: 4, batches: ['17-golden-head-course'] },
  { id: '18-turnstile-house', view: () => import('../src/puzzles/18-turnstile-house/TurnstileHouse').then((m) => m.TurnstileHouse), lamps: 4, batches: ['18-turnstile-house'] },
  { id: '19-one-way-mirror', view: () => import('../src/puzzles/19-one-way-mirror/MirrorRooms').then((m) => m.MirrorRooms), lamps: 4, batches: ['19-one-way-mirror'] },
  {
    id: '20-heavy-ball-relay',
    view: () => import('../src/puzzles/20-heavy-ball-relay/HeavyBallCourse').then((m) => m.HeavyBallCourse),
    lamps: 0,
    batches: ['20-heavy-ball-relay:tee', '20-heavy-ball-relay:green'],
  },
];

// Canvas art paints into a context that accepts every call; nothing here reads pixels back.
const paint: CanvasRenderingContext2D = new Proxy(() => {}, {
  get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : paint),
  apply: () => paint,
  set: () => true,
}) as unknown as CanvasRenderingContext2D;
const fakeCanvas = () => ({ width: 300, height: 150, style: {}, dataset: {}, getContext: () => paint }) as unknown as HTMLCanvasElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('document', { createElement: fakeCanvas });
  extend(THREE as unknown as Parameters<typeof extend>[0]);
});
afterAll(() => vi.unstubAllGlobals());
afterEach(() => vi.restoreAllMocks());

const all = (root: THREE.Object3D) => {
  const out: THREE.Object3D[] = [];
  root.traverse((o) => void out.push(o));
  return out;
};
const isMesh = (o: THREE.Object3D): o is THREE.Mesh => (o as THREE.Mesh).isMesh === true;
const drawsOf = (m: THREE.Mesh) => (Array.isArray(m.material) ? m.geometry.groups.filter((g) => (m.material as THREE.Material[])[g.materialIndex ?? -1]).length : 1);
const shownAbove = (o: THREE.Object3D) => {
  for (let p = o.parent; p; p = p.parent) if (!p.visible) return false;
  return true;
};
/** A source a batch hid (the merge sets visible and matrixAutoUpdate false; nothing else in these views does). */
const merged = (o: THREE.Object3D) => !o.visible && !o.matrixAutoUpdate;

/** Draws as three issues them (frustum ignored), now and with every merge undone; `cast` counts shadow casters. */
function draws(scene: THREE.Object3D) {
  const n = { now: 0, before: 0, castNow: 0, castBefore: 0 };
  for (const o of all(scene)) {
    if (!isMesh(o) || !shownAbove(o)) continue;
    const d = drawsOf(o);
    if (o.visible) {
      n.now += d;
      if (o.castShadow) n.castNow += d;
    }
    if (o.name !== 'static-batch' && (o.visible || merged(o))) {
      n.before += d;
      if (o.castShadow) n.castBefore += d;
    }
  }
  return n;
}

function stage(game: Game) {
  const canvas = { width: 800, height: 600, style: {}, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
  const gl = { render() {}, setSize() {}, setPixelRatio() {}, shadowMap: { enabled: false } } as unknown as THREE.WebGLRenderer;
  const root = createRoot(canvas);
  let state: RootState | null = null;
  let t = 0;
  return {
    root,
    scene: () => state!.scene,
    async mount(View: View) {
      await root.configure({ gl, frameloop: 'never', dpr: 1, size: { width: 800, height: 600, top: 0, left: 0 }, onCreated: (s) => void (state = s) });
      await act(async () => void root.render(createElement(View, { game })));
    },
    /** Re-renders the view the way IslandMap does (new element, same game). */
    async rerender(View: View) {
      await act(async () => void root.render(createElement(View, { game })));
    },
    /** Plays `seconds` of 20 Hz frames (each batch's dev check runs every 2 s of frame time). */
    play(seconds: number, each?: (t: number) => void) {
      for (let k = 0; k < Math.round(seconds / 0.05); k++) {
        t += 0.05;
        each?.(t);
        act(() => advance(t));
      }
    },
  };
}

function rig() {
  const sim: WorldSim = createIslandSim({ scatter: false });
  sim.addPlayer('local');
  const game = { sim, get me() { return sim.players.get('local'); } } as unknown as Game;
  return { sim, game };
}

/** Drives every moving part a site has, one state at a time, each held long enough for the batch checks. */
function playSession(sim: WorldSim, id: string, play: (seconds: number, each?: (t: number) => void) => void) {
  const rt = sim.puzzles.get(id)!;
  const g = rt.geom;
  const s = rt.state as Record<string, unknown>;
  const set = (key: string, value: unknown) => {
    if (key in s) s[key] = value;
  };
  // Seal the rooms: door leaves slide or drop shut, beacons spin, clue screens may light.
  for (const d of g.doors ?? []) d.enabled = true;
  set('door', 'sealed');
  set('cluesVisible', true);
  play(2.5);
  // Everyone holds a button: caps and plunger rods travel in.
  const buttons = g.interactables.filter((it) => it.kind === 'button' || it.kind === 'hold');
  const helpers: PlayerState[] = buttons.map((it, i) => Object.assign(sim.addPlayer(`helper-${i}`), { holding: it.id }));
  // Puzzle-specific movers: the barn cage lifts, the seaside board rises, the panels and consoles flip verdicts.
  set('unlocked', true);
  set('lift', 1);
  set('round', 3);
  set('lit', 0);
  for (const key of ['evaluator', 'counter']) {
    const e = s[key] as { phase: string; slots?: string[] } | undefined;
    if (!e) continue;
    e.phase = 'pass';
    if (e.slots) e.slots = e.slots.map(() => 'pass');
  }
  play(2.5);
  // Walk a player through every turnstile, both ways round, so each rotor turns.
  for (const tq of (g.turnstiles ?? []) as BoxSolid[]) {
    const walker = helpers[0] ?? sim.addPlayer('walker');
    for (const along of ['x', 'z'] as const)
      play(1.2, (t) => {
        const v = -2 + ((t * 4) % 4);
        const l = along === 'x' ? { x: v, z: 0.3 } : { x: 0.3, z: v };
        const w = rotateY(l.x, l.z, tq.yaw);
        walker.x = tq.x + w.x;
        walker.z = tq.z + w.z;
      });
  }
  // Let go, solve it (the clamp jaws spring open and the prize hides), then open the doors again.
  for (const h of helpers) h.holding = null;
  set('solved', true);
  play(2.5);
  for (const d of g.doors ?? []) d.enabled = false;
  set('door', 'open');
  play(2.5);
}

describe('puzzle views 10-20: pooled lamps and static batches', () => {
  it.each(SITES)('$id holds no real light, merges its static parts and never leaves a stale draw', async (site) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error');
    const { sim, game } = rig();
    const View = await site.view();
    const st = stage(game);
    await st.mount(View);
    const scene = st.scene();
    const objects = all(scene);
    expect(objects.filter((o) => (o as THREE.Light).isLight)).toHaveLength(0);
    expect(objects.filter((o) => (o as LampLight).isLampLight)).toHaveLength(site.lamps);

    st.play(0.05); // the first frame merges
    for (const name of site.batches) {
      const root = scene.getObjectByName(name);
      expect(root, name).toBeDefined();
      expect(root!.children.filter((c) => c.name === 'static-batch').length, name).toBeGreaterThan(0);
    }
    const n = draws(scene);
    if (process.env.BATCH_REPORT) console.info(`${site.id}: draws ${n.before} -> ${n.now}, shadow casters ${n.castBefore} -> ${n.castNow}`);
    expect(n.now).toBeLessThan(n.before * 0.6);

    // IslandMap re-renders every view on some settings changes: nothing may rebuild under a batch.
    await st.rerender(View);
    playSession(sim, site.id, st.play);
    const stale = warn.mock.calls.map((c) => String(c[0])).filter((m) => m.startsWith('StaticBatch'));
    expect(stale).toEqual([]);
    expect(error.mock.calls.map((c) => String(c[0])).filter((m) => /merge|BufferGeometryUtils/.test(m))).toEqual([]);
    await act(async () => void st.root.unmount());
  });

  it('the seaside legend keeps one material across re-renders and the board rides up as one rigid batch', async () => {
    const { sim, game } = rig();
    const View = (await import('../src/puzzles/12-seaside-elevator/SeasideHouses')).SeasideHouses;
    const { countLegendTexture } = await import('../src/util/canvasArt');
    const st = stage(game);
    await st.mount(View);
    st.play(0.05);
    const s = sim.puzzles.get('12-seaside-elevator')!.state as { triangle: number; lift: number };
    const legends = () => all(st.scene()).filter((o): o is THREE.Mesh => isMesh(o) && (o.material as THREE.MeshStandardMaterial).map === countLegendTexture(s.triangle));
    const ids = () => legends().map((m) => (m.material as THREE.Material).uuid);
    const first = ids();
    expect(first).toHaveLength(2);
    await st.rerender(View);
    await st.rerender(View);
    expect(ids()).toEqual(first); // the same material object, not a fresh copy per render

    // The board is a moving group the house batch leaves alone; its own batch merges its rigid parts, which ride
    // up with it (hooks and mast merged, the single plank left plain: 10 draws -> 3).
    const { ELEVATOR_RISE } = await import('@bigwalk/shared');
    const rigid = all(st.scene()).filter((o) => o.userData.noBatch && o.children.some((c) => c.children.some((m) => m.name === 'static-batch')));
    const at = new THREE.Vector3();
    const y0 = new Map(rigid.map((o) => [o, o.getWorldPosition(at).y]));
    s.lift = 1;
    st.play(0.1);
    const risen = rigid.filter((o) => Math.abs(o.getWorldPosition(at).y - y0.get(o)! - ELEVATOR_RISE) < 1e-5);
    expect(risen).toHaveLength(1);
    const parts = risen[0].children[0].children.filter(isMesh);
    expect(parts.filter((m) => m.name === 'static-batch')).toHaveLength(2);
    expect(parts.filter((m) => m.visible)).toHaveLength(3);
    await act(async () => void st.root.unmount());
  });

  it('the barn gables keep their geometry across re-renders', async () => {
    const { game } = rig();
    const View = (await import('../src/puzzles/10-orange-barn/OrangeBarn')).OrangeBarn;
    const st = stage(game);
    await st.mount(View);
    const gables = () => all(st.scene()).filter((o): o is THREE.Mesh => isMesh(o) && o.geometry.type === 'ShapeGeometry').map((m) => m.geometry.uuid);
    const first = gables();
    expect(first).toHaveLength(2);
    await st.rerender(View);
    expect(gables()).toEqual(first); // the same geometry objects, not rebuilt
    await act(async () => void st.root.unmount());
  });

  it('signal panes and seaside head screens only flag a program update when their picture changes', async () => {
    for (const [id, width] of [['11-blue-signal', 0.46], ['12-seaside-elevator', 0.86]] as const) {
      const { sim, game } = rig();
      const site = SITES.find((x) => x.id === id)!;
      const st = stage(game);
      await st.mount(await site.view());
      st.play(0.1);
      const screens = all(st.scene()).filter(
        (o): o is THREE.Mesh => isMesh(o) && (o.geometry as THREE.PlaneGeometry).parameters?.width === width && (o.material as THREE.Material).type === 'MeshBasicMaterial',
      );
      expect(screens.length, id).toBe(id === '11-blue-signal' ? 30 : 12);
      const versions = () => screens.map((m) => (m.material as THREE.MeshBasicMaterial).version);
      const settled = versions();
      st.play(1);
      expect(versions(), id).toEqual(settled);
      if (id === '12-seaside-elevator') {
        // Seal house A and flash the heads with the viewer downstairs: each screen takes its picture with exactly
        // one program update, then holds it without further updates.
        const rt = sim.puzzles.get(id)!;
        Object.assign(rt.state as object, { door: 'sealed', cluesVisible: true, flashAt: sim.time });
        Object.assign(game.me!, { x: rt.geom.frame.x, y: rt.geom.frame.y, z: rt.geom.frame.z });
        st.play(0.1);
        expect(screens.every((m) => (m.material as THREE.MeshBasicMaterial).map !== null)).toBe(true);
        const lit = versions();
        expect(lit).toEqual(settled.map((v) => v + 1));
        st.play(1);
        expect(versions()).toEqual(lit);
      }
      await act(async () => void st.root.unmount());
    }
  });
});
