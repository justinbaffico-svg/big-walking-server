import { createContext, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { WORLD_HALF, fbm, forestDensity, gorgeMask, landMask, padMask, terrainHeight, trailMask } from '@bigwalk/shared';
import { groundGrain, groundOcclusion } from './groundDetail';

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
const grassTint = new THREE.Color();

/** Height + colour for any point, shared by the mesh and the map board. */
export function terrainColor(x: number, z: number, h: number, slope: number, out: THREE.Color): THREE.Color {
  const m = landMask(x, z);
  if (h < -0.1) {
    out.copy(WET_SAND).lerp(SEA_FLOOR, THREE.MathUtils.clamp(-h / 4, 0, 1));
    return out;
  }
  const beach = THREE.MathUtils.smoothstep(m, 0.06, 0.15);
  out.copy(WET_SAND).lerp(SAND, THREE.MathUtils.smoothstep(h, 0.05, 0.6));
  const n = fbm(x * 0.05, z * 0.05, 3);
  const grass = grassTint.copy(DRY_GRASS).lerp(GOLD, THREE.MathUtils.clamp(n * 0.8 + 0.5, 0, 1));
  grass.lerp(RED_GRASS, THREE.MathUtils.clamp(fbm(x * 0.02 + 9, z * 0.02, 2) * 0.9, 0, 0.55));
  const forest = forestDensity(x, z);
  grass.lerp(FOREST, forest * 0.75);
  grass.lerp(FOREST_DARK, forest * THREE.MathUtils.clamp(n + 0.3, 0, 0.5));
  out.lerp(grass, beach);
  out.lerp(ROCK, THREE.MathUtils.smoothstep(slope, 0.75, 1.3) * beach);
  // Puzzle 08's river gorge: banded ochre granite walls.
  const gorge = gorgeMask(x, z);
  if (gorge > 0) out.lerp(GORGE_ROCK, THREE.MathUtils.smoothstep(gorge, 0.08, 0.35) * (0.8 + Math.sin(h * 2.2) * 0.2));
  out.lerp(PACKED, padMask(x, z, 0) * 0.55 * beach);
  out.lerp(DIRT, trailMask(x, z) * 0.85 * beach);
  const v = 0.9 + fbm(x * 0.3, z * 0.3, 2) * 0.12 + fbm(x * 0.012 - 5, z * 0.012, 2) * 0.12;
  out.multiplyScalar(v);
  return out;
}

export function buildTerrainGeometry(segments: number): THREE.BufferGeometry {
  const size = WORLD_HALF * 2;
  const geo = new THREE.PlaneGeometry(size, size, segments, segments);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const n = pos.count;
  const heights = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const h = terrainHeight(pos.getX(i), pos.getZ(i));
    heights[i] = h;
    pos.setY(i, h);
  }
  const colors = new Float32Array(n * 3);
  const col = new THREE.Color();
  const row = segments + 1;
  const cell = size / segments;
  for (let i = 0; i < n; i++) {
    const ix = i % row;
    const iz = Math.floor(i / row);
    const hl = heights[iz * row + Math.max(0, ix - 1)];
    const hr = heights[iz * row + Math.min(row - 1, ix + 1)];
    const hu = heights[Math.max(0, iz - 1) * row + ix];
    const hd = heights[Math.min(row - 1, iz + 1) * row + ix];
    const slope = Math.hypot(hr - hl, hd - hu) / (2 * cell);
    terrainColor(pos.getX(i), pos.getZ(i), heights[i], slope, col);
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Built terrain per segment count, so switching back to a level is instant (a switch frees only GPU buffers). */
const built = new Map<number, THREE.BufferGeometry>();
export function terrainGeometry(segments: number): THREE.BufferGeometry {
  let geo = built.get(segments);
  if (!geo) built.set(segments, geo = buildTerrainGeometry(segments));
  return geo;
}

/** Height on the same two triangles per cell that the island actually draws. */
export function renderedHeight(segments: number) {
  const heights = terrainGeometry(segments).attributes.position;
  const scale = segments / (2 * WORLD_HALF);
  return (x: number, z: number) => {
    const gx = (x + WORLD_HALF) * scale, gz = (z + WORLD_HALF) * scale;
    const col = Math.min(segments - 1, Math.floor(gx)), row = Math.min(segments - 1, Math.floor(gz));
    const u = gx - col, v = gz - row;
    const a = row * (segments + 1) + col, b = a + segments + 1;
    const right = heights.getY(a + 1), down = heights.getY(b);
    return u + v <= 1
      ? heights.getY(a) * (1 - u - v) + right * u + down * v
      : heights.getY(b + 1) * (u + v - 1) + right * (1 - v) + down * (1 - u);
  };
}

/** Props draped over the island use its exact mesh resolution. Standalone views have no underlying terrain. */
export const TerrainSegmentsContext = createContext<number | null>(null);

export function Terrain({ segments }: { segments: number }) {
  const geo = useMemo(() => terrainGeometry(segments), [segments]);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.97, metalness: 0,
    map: groundGrain(), aoMap: groundOcclusion(),
  }), []);
  // dispose() drops only the GPU copy; the cached arrays upload again if this level comes back.
  useEffect(() => () => geo.dispose(), [geo]);
  useEffect(() => () => {
    mat.map?.dispose();
    mat.aoMap?.dispose();
    mat.dispose();
  }, [mat]);
  return <mesh name="terrain" geometry={geo} material={mat} receiveShadow />;
}
