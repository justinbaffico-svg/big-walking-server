import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ComponentType } from 'react';
import { advance, createRoot, extend, type ReconcilerRoot } from '@react-three/fiber';
import * as THREE from 'three';
import type { PlayerState, PuzzleZone, WorldSim } from '@bigwalk/shared';
import type { Game } from '../src/game/Game';

/**
 * Sector-1 puzzle views (01-07, 09) after the light-pool and static-batch conversion, mounted headless: they hold
 * no real light, their static architecture merges, and no merged source is a part that later moves, hides or
 * swaps its material (that would leave a frozen copy on screen). Every view is driven through the state changes
 * that animate its moving parts.
 */

// Canvas textures are painted at import time (common.tsx) and on mount. Node has no DOM, so every canvas gets a
// 2D context that accepts any drawing call.
const anything: unknown = new Proxy(function () {}, {
  get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : key === 'then' ? undefined : anything),
  apply: () => anything,
  set: () => true,
});
const g = globalThis as { document?: unknown; IS_REACT_ACT_ENVIRONMENT?: boolean };
g.document ??= { createElement: () => ({ width: 0, height: 0, style: {}, dataset: {}, getContext: () => anything }) };
g.IS_REACT_ACT_ENVIRONMENT = true;

type View = ComponentType<{ game: Game }>;
type AnyState = Record<string, any>; // the pokes write whichever fields each puzzle has
interface Rig { sim: WorldSim; game: Game; me: PlayerState }

/** One case per view: its batches, its lamp count and the state changes that move every dynamic part. */
interface Case {
  id: string;
  load: () => Promise<View>;
  batches: string[];
  lamps: number;
  poke: (s: AnyState, rig: Rig) => void;
}

const zoneCentre = (rig: Rig, id: string, zoneId: string) => {
  const z = rig.sim.puzzles.get(id)!.geom.zones!.find((v: PuzzleZone) => v.id === zoneId)!;
  return { x: z.x, y: z.y0 + 0.5, z: z.z };
};
const evaluating = (s: AnyState) => {
  s.evaluator.phase = 'ticking';
  s.evaluator.slots = s.evaluator.slots.map((_: string, i: number) => ['checking', 'pass', 'fail', 'pending'][i % 4]);
};

const CASES: Case[] = [
  {
    id: '01-blue-pegboard',
    load: async () => (await import('../src/puzzles/01-blue-pegboard/PegboardHut')).PegboardHut,
    batches: ['p01-hut'],
    lamps: 2,
    poke(s, rig) {
      Object.assign(rig.me, zoneCentre(rig, this.id, 'p01:observer'));
      s.cluesVisible = true;
      s.targets = [4, 6, 1, 2, 8].map((symbol, cell) => ({ symbol, cell }));
      s.flashUntil = rig.sim.time + 5;
      s.solved = true;
      evaluating(s);
    },
  },
  {
    id: '02-green-stilted-switches',
    load: async () => (await import('../src/puzzles/02-green-stilted-switches/StiltedPavilion')).StiltedPavilion,
    batches: ['p02-pavilion'],
    lamps: 0,
    poke(s, rig) {
      s.pressedUntil = s.pressedUntil.map(() => rig.sim.time + 5);
      s.active = s.pressedUntil.length;
      s.solved = true;
      s.solvedAt = rig.sim.time - 0.2;
    },
  },
  {
    id: '03-yellow-crane-stack',
    load: async () => (await import('../src/puzzles/03-yellow-crane-stack/YellowCrane')).YellowCrane,
    batches: ['p03-crank'],
    lamps: 0,
    poke(s) {
      s.viseY -= 1.5;
      s.released = true;
      s.cranking = true;
    },
  },
  {
    id: '04-cave-telescope-box',
    load: async () => (await import('../src/puzzles/04-cave-telescope-box/CliffAndCave')).CliffAndCave,
    batches: ['p04-cliff', 'p04-cave'],
    lamps: 3,
    poke(s, rig) {
      Object.assign(rig.me, rig.sim.puzzles.get(this.id)!.geom.points.pedal);
      s.dial = (s.dial + 1) % 3;
      s.pedal = !s.pedal;
      s.active = (s.active + 1) % 3; // swaps the vane's symbol material
      s.opened = s.unlocked = true;
      s.jammedUntil = rig.sim.time + 5;
    },
  },
  {
    id: '05-gourd-hoop-dunk',
    load: async () => (await import('../src/puzzles/05-gourd-hoop-dunk/HoopMachine')).HoopMachine,
    batches: ['p05-machine', 'p05-hoop'],
    lamps: 0,
    poke(s, rig) {
      s.swishAt = rig.sim.time - 0.05; // the hoop wobbles for half a second
      s.meter = 6;
    },
  },
  {
    id: '06-checkerboard-button-room',
    load: async () => (await import('../src/puzzles/06-checkerboard-button-room/CheckerboardRoom')).CheckerboardRoom,
    batches: ['p06-room'],
    lamps: 2,
    poke(s, rig) {
      s.pressedAt = s.pressedAt.map(() => rig.sim.time - 0.05);
      s.lit = s.pressedAt.map((_: number, i: number) => i);
      s.hit = [];
      s.phase = 'live';
      s.phaseEnd = rig.sim.time + 2;
      s.solved = true;
      s.phaseStart = rig.sim.time - 1;
    },
  },
  {
    id: '06-green-glass-triangles',
    load: async () => (await import('../src/puzzles/06-green-glass-triangles/GreenGlassRoom')).GreenGlassRoom,
    batches: ['p06g-room'],
    lamps: 2,
    poke(s, rig) {
      Object.assign(rig.me, zoneCentre(rig, this.id, 'tri:inside'));
      s.cluesVisible = true;
      s.sequence = [3, 1, 2, 4, 0];
      s.round = 2;
      s.solved = true;
      evaluating(s);
    },
  },
  {
    id: '07-yellow-maze-handoff',
    load: async () => (await import('../src/puzzles/07-yellow-maze-handoff/YellowMaze')).YellowMaze,
    batches: ['p07-maze'],
    lamps: 1,
    poke(s) {
      s.gates = s.gates.map((v: number) => 1 - v);
      s.plates = s.plates.map((v: boolean) => !v);
      s.solved = true;
    },
  },
  {
    id: '09-mountain-pose-telescopes',
    load: async () => (await import('../src/puzzles/09-mountain-pose-telescopes/PoseOverlook')).PoseOverlook,
    batches: ['p09-deck', 'p09-outcrops'],
    lamps: 6,
    poke(s, rig) {
      const { outcropTops } = shared;
      const top = outcropTops()[1];
      Object.assign(rig.me, { x: top.x, y: top.y, z: top.z, yaw: 0.4, pitch: -0.1 }); // shows that rock's clue screen
      const scope = rig.sim.puzzles.get(this.id)!.geom.interactables.find((it) => it.kind === 'scope')!;
      Object.assign(rig.game.camera, { scope: true, scopeId: scope.id }); // the tube follows the view
      s.plate = !s.plate;
      s.lit = s.lit.map((_: boolean, k: number) => k === 0);
      s.progress = s.progress.map((_: number, k: number) => (k === 2 ? 1.5 : 0));
      evaluating(s);
    },
  },
];

let shared: typeof import('@bigwalk/shared');
beforeAll(async () => {
  extend(THREE as unknown as Parameters<typeof extend>[0]);
  shared = await import('@bigwalk/shared');
});

/** Main-pass draws as three issues them for this subtree: one per visible mesh, line or points object. */
function draws(root: THREE.Object3D): number {
  let n = 0;
  root.traverseVisible((o) => void ((o as THREE.Mesh).isMesh || (o as THREE.Line).isLine || (o as THREE.Points).isPoints ? n++ : 0));
  return n;
}

interface Source { mesh: THREE.Mesh; root: THREE.Object3D; rel: THREE.Matrix4; materials: THREE.Material[]; geometry: THREE.BufferGeometry }

/** Where a hidden merged source sits relative to the batch root that drew it (its own transform included). */
function relOf(mesh: THREE.Mesh, root: THREE.Object3D): THREE.Matrix4 {
  const local = new THREE.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale);
  return new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(mesh.parent!.matrixWorld).multiply(local);
}

/** The merged sources of the named batches (hidden meshes with matrixAutoUpdate off, as staticMerge leaves them). */
function sourcesOf(scene: THREE.Scene, names: string[]): Source[] {
  scene.updateMatrixWorld(true);
  const roots = new Set<THREE.Object3D>();
  scene.traverse((o) => void (o.name === 'static-batch' && names.includes(o.parent!.name) && roots.add(o.parent!)));
  const out: Source[] = [];
  for (const root of roots)
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh.visible || mesh.matrixAutoUpdate || mesh.name === 'static-batch') return;
      // Belongs to the nearest enclosing root (a rigid moving part may hold its own inner batch).
      let owner = mesh.parent;
      while (owner && !roots.has(owner)) owner = owner.parent;
      if (owner !== root) return;
      out.push({ mesh, root, rel: relOf(mesh, root), materials: ([] as THREE.Material[]).concat(mesh.material), geometry: mesh.geometry });
    });
  return out;
}

function path(o: THREE.Object3D): string {
  const parts: string[] = [];
  for (let p: THREE.Object3D | null = o; p && !(p as THREE.Scene).isScene; p = p.parent) parts.unshift(p.name || p.type);
  return parts.join('/');
}

/** Sources that no longer match what their merged mesh draws. */
function stale(scene: THREE.Scene, sources: Source[]): string[] {
  scene.updateMatrixWorld(true);
  const bad: string[] = [];
  for (const s of sources) {
    const m = s.mesh;
    let hiddenAbove = false;
    for (let p = m.parent; p && p !== s.root; p = p.parent) if (!p.visible) hiddenAbove = true;
    const rel = relOf(m, s.root);
    const moved = rel.elements.some((v, i) => Math.abs(v - s.rel.elements[i]) > 1e-6 * (1 + Math.abs(v)));
    const materials = ([] as THREE.Material[]).concat(m.material);
    const swapped = m.geometry !== s.geometry || materials.length !== s.materials.length || materials.some((x, i) => x !== s.materials[i]);
    const why = m.visible ? 'shown again' : hiddenAbove ? 'hidden by a parent' : moved ? 'moved' : swapped ? 'swapped geometry/material' : null;
    if (why) bad.push(`${path(m)} ${why}`);
  }
  return bad;
}

describe('sector-1 puzzle views after the light-pool and static-batch conversion', () => {
  const roots: ReconcilerRoot<HTMLCanvasElement>[] = [];
  afterAll(async () => {
    for (const root of roots) await act(async () => void root.unmount());
  });

  for (const c of CASES)
    it(`${c.id}: no real lights, static parts merge, nothing that moves is merged`, async () => {
      const sim = shared.createIslandSim({ scatter: false });
      const me = { id: 'me', x: 0, y: -50, z: 0, yaw: 0, pitch: 0 } as unknown as PlayerState;
      const game = { sim, me, camera: { mode: 'first', zoom: false, scope: false, scopeId: null }, dayPhase: 0.125, input: { isTouchDevice: false } } as unknown as Game;
      const rig: Rig = { sim, game, me };
      const View = await c.load();
      const canvas = { width: 800, height: 600, style: {}, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
      const gl = { render() {}, setSize() {}, setPixelRatio() {}, shadowMap: { enabled: false } } as unknown as THREE.WebGLRenderer;
      const root = createRoot(canvas);
      roots.push(root);
      let scene: THREE.Scene | null = null;
      await root.configure({ gl, frameloop: 'never', dpr: 1, size: { width: 800, height: 600, top: 0, left: 0 }, onCreated: (st) => void (scene = st.scene) });
      await act(async () => void root.render(createElement(View, { game })));
      const warn = vi.spyOn(console, 'warn');
      let t = 0;
      const frame = (dt = 1 / 60) => {
        sim.time += dt;
        act(() => advance((t += dt)));
      };

      const before = draws(scene!);
      frame();
      const after = draws(scene!);
      let lights = 0;
      let lamps = 0;
      scene!.traverse((o) => {
        if ((o as THREE.Light).isLight) lights++;
        if ((o as { isLampLight?: boolean }).isLampLight) lamps++;
      });
      expect(lights).toBe(0);
      expect(lamps).toBe(c.lamps);
      const sources = sourcesOf(scene!, c.batches);
      expect(sources.length).toBeGreaterThan(1);
      expect(after).toBeLessThan(before);

      // Drive every moving part for 6 s (past the batches' 2 s self-check), checking the sources after every frame:
      // some parts move only briefly (a pushed button dips for 0.22 s, the hoop wobbles for half a second), so the
      // first frames after the pokes are short ones.
      const local = new Map<THREE.Object3D, THREE.Matrix4>();
      scene!.traverse((o) => void local.set(o, new THREE.Matrix4().compose(o.position, o.quaternion, o.scale)));
      c.poke(sim.puzzles.get(c.id)!.state as AnyState, rig);
      const moved = new Set<THREE.Object3D>();
      const problems = new Set<string>();
      const m = new THREE.Matrix4();
      for (let i = 0; i < 150; i++) {
        frame((i + 1) % 10 ? 1 / 60 : 0.25);
        for (const p of stale(scene!, sources)) problems.add(p);
        scene!.traverse((o) => void (local.has(o) && !m.compose(o.position, o.quaternion, o.scale).equals(local.get(o)!) && moved.add(o)));
      }
      expect(moved.size).toBeGreaterThan(0);
      expect([...problems]).toEqual([]);
      const batchWarnings = warn.mock.calls.map((a) => String(a[0])).filter((msg) => c.batches.some((b) => msg.startsWith(`StaticBatch: ${b}/`)));
      expect(batchWarnings).toEqual([]);
      warn.mockRestore();
    });
});
