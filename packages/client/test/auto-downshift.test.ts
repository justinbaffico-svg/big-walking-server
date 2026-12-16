import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { fbm, forestDensity, gorgeMask, landMask, padMask, terrainHeight, trailMask } from '@bigwalk/shared';
import { DEFAULT_GRAPHICS, appliedShadows, resolveGraphics, terrainSegments, type GraphicsQuality, type GraphicsSettings } from '../src/core/graphicsSettings';
import { Game } from '../src/game/Game';
import { terrainColor, terrainGeometry } from '../src/world/Terrain';

afterEach(() => vi.unstubAllGlobals());

function freshGame() {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } });
  return new Game({ online: false, name: 'auto', bots: 0 });
}
const applied = (patch: Partial<GraphicsSettings>, mobile = false, autoLevel?: GraphicsQuality) => {
  const settings = { ...DEFAULT_GRAPHICS, ...patch };
  return appliedShadows(settings, resolveGraphics(settings, mobile, autoLevel), mobile);
};

describe('Auto downshift without a stall', () => {
  it('dims shadows instead of turning them off, so every lit program keeps its shadow variant', () => {
    const game = freshGame();
    const shadows = () => appliedShadows(game.hud.graphics, game.hud.graphicsProfile, false);
    expect(shadows()).toBe('low');
    game.lowerAutoGraphics('low');
    expect(game.hud.graphicsProfile.shadows).toBe('off'); // the profile still reports Low's preset
    expect(shadows()).toBe('dimmed');
    game.setGraphics({ showFps: true }); // unrelated changes keep the dim
    expect(shadows()).toBe('dimmed');
    game.setGraphics({ quality: 'auto' }); // choosing Auto again starts over at Medium
    expect(shadows()).toBe('low');
  });

  it('manual Off, the Low preset and an Auto that starts without shadows still disable them for real', () => {
    expect(applied({ quality: 'low' })).toBe('off');
    expect(applied({ shadows: 'off' })).toBe('off');
    expect(applied({ shadows: 'off' }, false, 'low')).toBe('off');
    expect(applied({}, true)).toBe('off'); // a phone's Auto starts at Low, without shadows
    expect(applied({}, false, 'low')).toBe('dimmed');
    expect(applied({ shadows: 'high' }, false, 'low')).toBe('high'); // an override survives the downshift
    expect(applied({ quality: 'medium' })).toBe('low');
    expect(applied({ quality: 'high' })).toBe('high');
  });

  it('terrain and tree detail keep the level Auto started with; manual presets still change them', () => {
    const game = freshGame();
    // IslandMap and Trees read the settings resolved without Auto's downshifted level.
    const steady = () => resolveGraphics(game.hud.graphics, false);
    game.lowerAutoGraphics('low');
    expect(game.hud.graphicsProfile).toMatchObject({ level: 'low', trees: 'low', grass: 'low', distance: 'near' });
    expect(steady()).toMatchObject({ level: 'medium', trees: 'medium' });
    expect(terrainSegments(steady().level, false)).toBe(240);
    game.setGraphics({ trees: 'high' });
    expect(game.hud.graphicsProfile.level).toBe('low');
    expect(steady().trees).toBe('high');
    game.setGraphics({ quality: 'low', trees: 'preset' });
    expect(steady()).toMatchObject({ level: 'low', trees: 'low' });
    expect(terrainSegments(steady().level, false)).toBe(180);
  });
});

/** Terrain.tsx terrainColor at 3d76ab9 (a new Color per call), the reference for the scratch-colour version. */
const SAND = new THREE.Color('#ecdcb6');
const WET_SAND = new THREE.Color('#c8ad84');
const SEA_FLOOR = new THREE.Color('#9c8466');
const DRY_GRASS = new THREE.Color('#6f8a3c');
const GOLD = new THREE.Color('#8f9e4a');
const RED_GRASS = new THREE.Color('#8a6a3a');
const FOREST = new THREE.Color('#3d6a2a');
const FOREST_DARK = new THREE.Color('#2c4f1e');
const ROCK = new THREE.Color('#8b857a');
const DIRT = new THREE.Color('#a8582f');
const PACKED = new THREE.Color('#b8875a');
const GORGE_ROCK = new THREE.Color('#8a6a52');
function legacyTerrainColor(x: number, z: number, h: number, slope: number, out: THREE.Color): THREE.Color {
  const m = landMask(x, z);
  if (h < -0.1) {
    out.copy(WET_SAND).lerp(SEA_FLOOR, THREE.MathUtils.clamp(-h / 4, 0, 1));
    return out;
  }
  const beach = THREE.MathUtils.smoothstep(m, 0.06, 0.15);
  out.copy(WET_SAND).lerp(SAND, THREE.MathUtils.smoothstep(h, 0.05, 0.6));
  const n = fbm(x * 0.05, z * 0.05, 3);
  const grass = new THREE.Color().copy(DRY_GRASS).lerp(GOLD, THREE.MathUtils.clamp(n * 0.8 + 0.5, 0, 1));
  grass.lerp(RED_GRASS, THREE.MathUtils.clamp(fbm(x * 0.02 + 9, z * 0.02, 2) * 0.9, 0, 0.55));
  const forest = forestDensity(x, z);
  grass.lerp(FOREST, forest * 0.75);
  grass.lerp(FOREST_DARK, forest * THREE.MathUtils.clamp(n + 0.3, 0, 0.5));
  out.lerp(grass, beach);
  out.lerp(ROCK, THREE.MathUtils.smoothstep(slope, 0.75, 1.3) * beach);
  const gorge = gorgeMask(x, z);
  if (gorge > 0) out.lerp(GORGE_ROCK, THREE.MathUtils.smoothstep(gorge, 0.08, 0.35) * (0.8 + Math.sin(h * 2.2) * 0.2));
  out.lerp(PACKED, padMask(x, z, 0) * 0.55 * beach);
  out.lerp(DIRT, trailMask(x, z) * 0.85 * beach);
  const v = 0.9 + fbm(x * 0.3, z * 0.3, 2) * 0.12 + fbm(x * 0.012 - 5, z * 0.012, 2) * 0.12;
  out.multiplyScalar(v);
  return out;
}

describe('terrain geometry', () => {
  it('builds each segment count once; dispose frees only the GPU copy, so switching back is instant', () => {
    const a = terrainGeometry(16);
    expect(terrainGeometry(16)).toBe(a);
    expect(terrainGeometry(12)).not.toBe(a);
    const position = a.attributes.position.array;
    a.dispose();
    expect(terrainGeometry(16)).toBe(a);
    expect(a.attributes.position.array).toBe(position);
    expect(a.attributes.color.count).toBe(17 * 17);
  });

  it('colours are unchanged by reusing one scratch colour', () => {
    const a = new THREE.Color(), b = new THREE.Color();
    let i = 0;
    for (let x = -330; x <= 330; x += 11) {
      for (let z = -330; z <= 330; z += 11) {
        const h = terrainHeight(x, z), slope = (i++ % 4) * 0.45;
        terrainColor(x, z, h, slope, a);
        legacyTerrainColor(x, z, h, slope, b);
        expect([a.r, a.g, a.b], `${x},${z}`).toEqual([b.r, b.g, b.b]);
      }
    }
  });
});
