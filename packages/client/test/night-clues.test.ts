import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ComponentType } from 'react';
import { advance, createRoot, extend, type RootState } from '@react-three/fiber';
import * as THREE from 'three';
import { createIslandSim, type ItemState, type SeasideState } from '@bigwalk/shared';
import type { Game } from '../src/game/Game';

// Real puzzle views and canvas textures, with a headless renderer: the texture is still the same
// shared print sampled by both the lit and emissive paths. Pixel readability is checked in-browser.
const paint: unknown = new Proxy(() => {}, {
  get: (_t, key) => key === Symbol.toPrimitive ? () => 0 : key === 'then' ? undefined : paint,
  apply: () => paint,
  set: () => true,
});
beforeAll(() => {
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, style: {}, dataset: {}, getContext: () => paint }) });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  extend(THREE as unknown as Parameters<typeof extend>[0]);
});
afterAll(() => vi.unstubAllGlobals());

type View = ComponentType<{ game: Game }>;
const cases: Array<{ site: string; tablets?: boolean; load: () => Promise<View>; prints: (game: Game) => Promise<THREE.Texture[]> }> = [
  {
    site: 'cave scope, dial and lockboxes',
    load: async () => (await import('../src/puzzles/04-cave-telescope-box/CliffAndCave')).CliffAndCave,
    prints: async (game) => {
      const { shapeTexture } = await import('../src/util/canvasArt');
      const rt = game.sim.puzzles.get('04-cave-telescope-box')!;
      Object.assign(game.me!, rt.geom.points.pedal);
      return [shapeTexture(rt.state.active, '#f7d34a'), ...[0, 1, 2].map(k => shapeTexture(k))];
    },
  },
  {
    site: 'outcrop identification flags before any progress lamp lights',
    load: async () => (await import('../src/puzzles/09-mountain-pose-telescopes/PoseOverlook')).PoseOverlook,
    prints: async () => {
      const { symbolTexture } = await import('../src/util/canvasArt');
      return [0, 1, 2, 3, 4].map(k => symbolTexture(k));
    },
  },
  {
    site: 'seaside count legends, including the unlit islet house',
    load: async () => (await import('../src/puzzles/12-seaside-elevator/SeasideHouses')).SeasideHouses,
    prints: async (game) => {
      const { countLegendTexture } = await import('../src/util/canvasArt');
      return [countLegendTexture((game.sim.puzzles.get('12-seaside-elevator')!.state as SeasideState).triangle)];
    },
  },
  {
    site: 'loose symbol, pose and count tablets', tablets: true,
    load: async () => {
      const { Items } = await import('../src/items/Items');
      return ({ game }) => createElement(Items, { game, version: 0 });
    },
    prints: async () => {
      const { countTileTexture, poseTexture, symbolTexture } = await import('../src/util/canvasArt');
      const { POSES } = await import('@bigwalk/shared');
      return [symbolTexture(0), poseTexture(POSES[0]), countTileTexture(0)];
    },
  },
];

describe('night clue surfaces independent of the local lamp pool', () => {
  it.each(cases)('$site keeps textured ink contrast with no real lights', async ({ load, prints, tablets }) => {
    const sim = createIslandSim({ scatter: false });
    sim.dayOffset = 450;
    sim.addPlayer('local');
    const tablet = [...sim.items.values()].find(it => it.kind === 'tablet')!;
    sim.items.clear();
    for (const tileSet of ['symbol', 'pose', 'count'] as const) {
      const item = { ...tablet, id: `night:${tileSet}`, symbol: 0, tileSet: tileSet === 'symbol' ? undefined : tileSet } as ItemState;
      sim.items.set(item.id, item);
    }
    const game = { sim, localId: 'local', dayPhase: 0.5, camera: { mode: 'first', scope: false, scopeId: '', zoom: false }, get me() { return sim.players.get('local'); } } as unknown as Game;
    const View = await load();
    const expected = await prints(game);
    const canvas = { width: 800, height: 600, style: {}, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
    const gl = { render() {}, setSize() {}, setPixelRatio() {}, shadowMap: { enabled: false } } as unknown as THREE.WebGLRenderer;
    const root = createRoot(canvas);
    let state: RootState | null = null;
    try {
      await root.configure({ gl, frameloop: 'never', dpr: 1, size: { width: 800, height: 600, top: 0, left: 0 }, onCreated: s => void (state = s) });
      await act(async () => void root.render(createElement(View, { game })));
      act(() => advance(0.05));
      const scene = state!.scene;
      const materials = new Set<THREE.MeshStandardMaterial>();
      scene.traverseVisible(o => {
        expect((o as THREE.Light).isLight).not.toBe(true);
        const m = o as THREE.Mesh;
        if (tablets && m.isMesh && Array.isArray(m.material)) {
          expect(m.geometry.groups).toEqual([
            { start: 0, count: 24, materialIndex: 0 },
            { start: 24, count: 12, materialIndex: 1 },
          ]);
          expect(m.geometry.index?.count).toBe(36);
          expect(expected).toContain((m.material[1] as THREE.MeshStandardMaterial).map);
          const nz = [...m.geometry.index!.array].map(i => m.geometry.attributes.normal.getZ(i));
          expect(new Set(nz.slice(0, 24))).toEqual(new Set([0]));
          expect(new Set(nz.slice(24))).toEqual(new Set([-1, 1]));
        }
        if (m.isMesh) for (const mat of Array.isArray(m.material) ? m.material : [m.material]) materials.add(mat as THREE.MeshStandardMaterial);
      });
      for (const print of expected) {
        const found = [...materials].filter(m => m.map === print);
        expect(found.length, 'clue must be in a rendered mesh, including after batching').toBeGreaterThan(0);
        for (const mat of found) {
          expect(mat.emissiveMap, 'emission must preserve the printed dark ink').toBe(print);
          expect(mat.emissive.getHex()).toBe(0xffffff);
          expect(mat.emissiveIntensity).toBeGreaterThanOrEqual(0.25);
          expect(mat.emissiveIntensity).toBeLessThanOrEqual(0.5);
        }
      }
    } finally {
      await act(async () => root.unmount());
    }
  });
});
