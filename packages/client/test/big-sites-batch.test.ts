import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement, StrictMode, type ComponentType, type ReactNode } from 'react';
import { advance, createRoot, extend, type RootState } from '@react-three/fiber';
import * as THREE from 'three';
import { createIslandSim, type CannonState, type HubState, type RedTowerState } from '@bigwalk/shared';
import type { Game } from '../src/game/Game';

/**
 * The big sites (Red Tower, 08 monorail cannon, Glean HQ, the hub with its map board, the landmarks) mounted
 * headless on a real island sim: every moving part is driven through its states after the first-frame merge, and
 * no <StaticBatch> may report a merged mesh that moved, reappeared, changed or vanished (StaticBatch's DEV check).
 */

// The Glean HQ crowd are full avatars with their own LOD (tested elsewhere), not architecture.
vi.mock('../src/character/BigWalkAvatar', () => ({ BigWalkAvatar: () => null }));

/** Headless 2D canvas: takes every call, draws nothing, counts drawImage (the map board's repaints). */
let drawImages = 0;
function fakeCanvas() {
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get(props, key) {
      if (key in props) return props[key];
      if (key === 'createImageData' || key === 'getImageData')
        return (...a: number[]) => {
          const [w, h] = key === 'getImageData' ? [a[2], a[3]] : [a[0], a[1]];
          return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
        };
      if (key === 'measureText') return (s: string) => ({ width: 8 * s.length, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
      if (key === 'drawImage') return () => void drawImages++;
      return () => ({ addColorStop() {} });
    },
    set(props, key, value) {
      props[key] = value;
      return true;
    },
  });
  return { width: 300, height: 150, style: {}, getContext: () => ctx, toDataURL: () => '', addEventListener() {}, removeEventListener() {} };
}

type View = ComponentType<{ game: Game }>;
let views: { RedTower: View; MonorailCannon: View; GleanHQ: View; LighthouseHub: View; Landmarks: View };
let MapBoard: typeof import('../src/puzzles/hub/MapBoard').MapBoard;
let boardPixels: typeof import('../src/puzzles/hub/MapBoard').boardPixels;
let matte: typeof import('../src/world/materials').matte;

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Canvas textures are painted at import (shared hazard stripes) and at mount, so stub the DOM first.
  vi.stubGlobal('document', { createElement: () => fakeCanvas() });
  extend(THREE as unknown as Parameters<typeof extend>[0]);
  views = {
    RedTower: (await import('../src/puzzles/red-tower/RedTower')).RedTower,
    MonorailCannon: (await import('../src/puzzles/08-train-cannon-catch/MonorailCannon')).MonorailCannon,
    GleanHQ: (await import('../src/puzzles/glean-hq/GleanHQ')).GleanHQ,
    LighthouseHub: (await import('../src/puzzles/hub/LighthouseHub')).LighthouseHub,
    Landmarks: (await import('../src/world/Landmarks')).Landmarks,
  };
  ({ MapBoard, boardPixels } = await import('../src/puzzles/hub/MapBoard'));
  ({ matte } = await import('../src/world/materials'));
});
afterAll(() => vi.unstubAllGlobals());
afterEach(() => vi.restoreAllMocks());

function stubGame() {
  const sim = createIslandSim({ scatter: false });
  return { sim, dayPhase: 0, localId: 'p0' } as unknown as Game;
}

/** Mounts `view` in a headless R3F root (stub renderer, manual frames) under StrictMode, as in dev. */
async function mount(view: ReactNode) {
  const canvas = { width: 800, height: 600, style: {}, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
  const gl = { render() {}, compile: vi.fn(), setSize() {}, setPixelRatio() {}, shadowMap: { enabled: false } } as unknown as THREE.WebGLRenderer;
  let state: RootState | null = null;
  const root = createRoot(canvas);
  await root.configure({ gl, frameloop: 'never', dpr: 1, size: { width: 800, height: 600, top: 0, left: 0 }, camera: { fov: 64 }, onCreated: (s) => void (state = s) });
  await act(async () => void root.render(createElement(StrictMode, null, view)));
  return { root, state: state! };
}

/** Main-pass draws as three issues them. */
function draws(scene: THREE.Object3D): number {
  let n = 0;
  scene.traverseVisible((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.InstancedMesh).count === 0) return;
    const material = mesh.material;
    n += Array.isArray(material) ? mesh.geometry.groups.filter((g) => material[g.materialIndex ?? -1]).length : 1;
  });
  return n;
}

function count(scene: THREE.Object3D, test: (o: THREE.Object3D) => boolean): number {
  let n = 0;
  scene.traverse((o) => void (test(o) && n++));
  return n;
}

const merged = (o: THREE.Object3D) => o.name === 'static-batch';
/** Nodes marked to stay out of batches (the merged meshes carry the flag too). */
const marked = (o: THREE.Object3D) => !!o.userData.noBatch && !merged(o);
function insideMarked(o: THREE.Object3D): boolean {
  for (let p = o.parent; p; p = p.parent) if (marked(p)) return true;
  return false;
}

function materials(scene: THREE.Object3D): Set<THREE.Material> {
  const out = new Set<THREE.Material>();
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    if (m) for (const one of Array.isArray(m) ? m : [m]) out.add(one);
  });
  return out;
}

/**
 * Mounts a site, merges on the first frame, then drives it through `drive(k)` for four 2.5 s frames (each one
 * runs every batch's DEV check), re-rendering the view halfway as a graphics change does: a material made per
 * render leaks and would swap under a merged batch. Returns the draw counts, how many marked nodes moved, what
 * was merged and how many materials the re-render made; `inspect` sees the scene before unmount.
 */
async function exercise(view: () => ReactNode, drive: (k: number) => void = () => {}, inspect: (scene: THREE.Scene) => void = () => {}) {
  const warn = vi.spyOn(console, 'warn');
  const error = vi.spyOn(console, 'error');
  const { root, state } = await mount(view());
  const scene = state.scene;
  const before = draws(scene);
  act(() => advance(1));
  const after = draws(scene);
  const lights = count(scene, (o) => (o as THREE.Light).isLight === true);
  const lamps = count(scene, (o) => (o as { isLampLight?: boolean }).isLampLight === true);
  scene.updateMatrixWorld(true);
  const movers: THREE.Object3D[] = [];
  scene.traverse((o) => void (marked(o) && movers.push(o)));
  const start = movers.map((o) => o.matrixWorld.clone());
  let remade = 0;
  for (let k = 1; k <= 4; k++) {
    drive(k);
    if (k === 2) {
      const known = materials(scene);
      await act(async () => void root.render(createElement(StrictMode, null, view())));
      for (const m of materials(scene)) if (!known.has(m)) remade++;
    }
    act(() => advance(1 + 2.5 * k));
  }
  scene.updateMatrixWorld(true);
  const moved = movers.filter((o, i) => !o.matrixWorld.equals(start[i])).length;
  const inner = count(scene, (o) => merged(o) && insideMarked(o));
  const stale = [...warn.mock.calls, ...error.mock.calls].map((c) => String(c[0])).filter((m) => /StaticBatch|mergeGeometries/.test(m));
  inspect(scene);
  await act(async () => void root.unmount());
  return { before, after, lights, lamps, moved, inner, remade, stale };
}

describe('big sites: lamps, static batches and moving parts', () => {
  it('Red Tower: one pooled lamp, tower / map room / kiosk batches, beams and walker beads stay live', async () => {
    const game = stubGame();
    const s = game.sim.puzzles.get('red-tower')!.state as RedTowerState;
    const walker = game.sim.addPlayer('p0'); // a bead shows (and bobs) from the first frame
    const r = await exercise(() => createElement(views.RedTower, { game }), (k) => {
      s.pots = s.pots.map((_, i) => (i < k ? 'gourd' : null));
      if (k === 3) (s.poweredAt = 0), (s.power = 1);
      s.mapUnlocked = k % 2 === 0;
      walker.x += 12;
      walker.z -= 7;
    });
    expect(r.stale).toEqual([]);
    expect(r.remade).toBe(0);
    expect(r.lights).toBe(0);
    expect(r.lamps).toBe(1);
    expect(r.moved).toBeGreaterThanOrEqual(2); // the beam group and the walker's bead
    expect(r.after).toBeLessThan(r.before * 0.6);
  });

  it('08 cannon: station, track and far platform batches; the cannon, wheels, needles and clock hand keep moving', async () => {
    const game = stubGame();
    const s = game.sim.puzzles.get('08-train-cannon-catch')!.state as CannonState;
    const r = await exercise(() => createElement(views.MonorailCannon, { game }), (k) => {
      s.yaw = k % 5;
      s.pitch = (k + 2) % 5;
      s.loaded = k === 1;
      s.firedAt = game.sim.time;
      if (k === 2) (s.solved = true), (s.solvedAt = game.sim.time);
      game.sim.time += 3;
    });
    expect(r.stale).toEqual([]);
    expect(r.remade).toBe(0);
    expect(r.lights).toBe(0);
    expect(r.lamps).toBe(1);
    expect(r.moved).toBeGreaterThanOrEqual(6); // yaw group, 2 handwheels, 2 needles, second hand
    expect(r.inner).toBeGreaterThanOrEqual(3); // each handwheel's spokes and the yoke merge inside their moving group
    expect(r.after).toBeLessThan(r.before * 0.6);
  });

  it('Glean HQ: the campus merges; the flags and fountain spray keep moving', async () => {
    const game = stubGame();
    const r = await exercise(() => createElement(views.GleanHQ, { game }));
    expect(r.stale).toEqual([]);
    expect(r.remade).toBe(0);
    expect(r.lights).toBe(0);
    expect(r.moved).toBe(4);
    expect(r.after).toBeLessThan(r.before * 0.5);
  });

  it('hub: fire lamp, per-cluster batches; beams, flames and drawbridge keep moving; the shared lock colour is never touched', async () => {
    const game = stubGame();
    const s = game.sim.puzzles.get('hub')!.state as HubState;
    const shared = matte('#f2c318', 0.6);
    let green = 0;
    const r = await exercise(
      () => createElement(views.LighthouseHub, { game }),
      (k) => {
        Object.assign(game, { dayPhase: k >= 2 ? 0.5 : 0 });
        s.bridge = k / 4;
        s.unlocked = k >= 3;
        s.pots = s.pots.map((_, i) => (i < k ? 'gourd' : null));
      },
      (scene) =>
        scene.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
          if (m?.color?.getHexString() === '3dbb4b') green++;
        }),
    );
    expect(r.stale).toEqual([]);
    expect(r.remade).toBe(0);
    expect(r.lights).toBe(0);
    expect(r.lamps).toBe(1);
    expect(r.moved).toBeGreaterThanOrEqual(3); // beams, fire, deck
    expect(r.inner).toBeGreaterThanOrEqual(2); // deck rails and planks merge inside the swinging deck
    expect(r.after).toBeLessThan(r.before * 0.5);
    // The unlocked lock post turned green on its own material; matte()'s cached instance keeps its yellow.
    expect(green).toBe(1);
    expect(shared.color.getHexString()).toBe('f2c318');
  });

  it('hub prewarms only its hidden beam shader at mount, with no compilation during the day cycle', async () => {
    const game = stubGame();
    const { root, state } = await mount(createElement(views.LighthouseHub, { game }));
    try {
      const compile = vi.mocked(state.gl.compile);
      expect(compile.mock.calls.length).toBeGreaterThan(0);
      for (const [beams, camera, scene] of compile.mock.calls) {
        expect(camera).toBe(state.camera);
        expect(scene).toBe(state.scene);
        const meshes: THREE.Mesh[] = [];
        beams.traverse(o => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
        expect(meshes).toHaveLength(2);
        expect(meshes[0].material).toBe(meshes[1].material);
        expect((meshes[0].material as THREE.ShaderMaterial).isShaderMaterial).toBe(true);
      }
      const startupCalls = compile.mock.calls.length;
      for (let k = 0; k <= 8; k++) {
        Object.assign(game, { dayPhase: k / 8 });
        act(() => advance(k + 0.05));
      }
      expect(compile).toHaveBeenCalledTimes(startupCalls);
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('landmarks: one batch per monument and billboard; the blimp flies with its parts merged inside it', async () => {
    const game = stubGame();
    const r = await exercise(() => createElement(views.Landmarks, { game }), () => void (game.sim.time += 40));
    expect(r.stale).toEqual([]);
    expect(r.remade).toBe(0);
    expect(r.lights).toBe(0);
    expect(r.moved).toBe(1);
    expect(r.inner).toBeGreaterThanOrEqual(1);
    expect(r.after).toBeLessThan(r.before * 0.4);
  });
});

describe('hub map board repaint', () => {
  it('measures the board on screen: 2.05 m at 61.5 m is 16 px on a 600 px view at 64 deg', () => {
    expect(boardPixels(61.5, 64, 600)).toBeCloseTo(16, 1);
    expect(boardPixels(200, 9, 600)).toBeGreaterThan(16); // a scope keeps it readable far away
    expect(boardPixels(200, 64, 600)).toBeLessThan(16);
  });

  it('repaints only while it can be resolved, and catches up on the frame it can', async () => {
    const game = stubGame();
    const at = game.sim.puzzles.get('hub')!.geom.points.mapBoard;
    const { root, state } = await mount(createElement(MapBoard, { game, at, faceToward: { x: 0, z: 98 } }));
    const camera = state.camera as THREE.PerspectiveCamera;
    const look = (dist: number, fov = 64) => {
      camera.position.set(at.x, at.y + 1.15, at.z + dist);
      camera.fov = fov;
      camera.updateProjectionMatrix();
    };
    let t = 0;
    const frame = (dt: number) => {
      const n = drawImages;
      act(() => advance((t += dt)));
      return drawImages - n;
    };
    look(200);
    expect(frame(0.5)).toBe(1); // the first frame always paints, wherever the camera is
    expect([frame(0.5), frame(0.5), frame(0.5)]).toEqual([0, 0, 0]);
    look(3);
    expect(frame(0.016)).toBe(1); // readable again: repaints at once
    expect(frame(0.1)).toBe(0); // then every 0.4 s as before
    expect(frame(0.4)).toBe(1);
    look(200, 9);
    expect(frame(0.5)).toBe(1); // through a lens it stays live
    await act(async () => void root.unmount());
  });
});
