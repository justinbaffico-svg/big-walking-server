import { fbm, hash2 } from '../math/noise';
import { distToSegment2D, smoothstep } from '../math/vec';
import { BILLBOARDS, BRIDGE, OUTCROPS, OVERLOOK, SPAWN } from './anchors';
import type { Solid } from './physics';
import { WORLD_HALF, clearStripMask, gorgeMask, landMask, padMask, terrainHeight, trailMask } from './terrain';

/** Deterministic placement of eucalyptus trees and granite boulders (shared so collisions agree). */

export interface TreeSpec {
  x: number;
  y: number;
  z: number;
  scale: number;
  trunks: number;
  lean: number;
  seed: number;
}

export interface BoulderSpec {
  x: number;
  y: number;
  z: number;
  r: number;
  h: number;
  yaw: number;
  seed: number;
  lichen: number;
}

export interface Scatter {
  trees: TreeSpec[];
  boulders: BoulderSpec[];
}

let cache: Scatter | null = null;

function blocked(x: number, z: number): boolean {
  if (trailMask(x, z) > 0.05) return true;
  if (padMask(x, z, 3) > 0.01) return true;
  if (gorgeMask(x, z) > 0.1) return true;
  if (clearStripMask(x, z) > 0.01) return true;
  for (const b of BILLBOARDS) if (Math.hypot(x - b.x, z - b.z) < 5) return true;
  // Keep the Puzzle 09 telescopes' sightlines to the five outcrops clear (wider than a eucalyptus canopy).
  for (const o of OUTCROPS) if (distToSegment2D(x, z, OVERLOOK.x, OVERLOOK.z, o.x, o.z) < 9.5) return true;
  if (Math.abs(x - BRIDGE.x) < 9 && z > BRIDGE.northZ - 10 && z < BRIDGE.southZ + 10) return true;
  if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 14) return true;
  return false;
}

export function forestDensity(x: number, z: number): number {
  return smoothstep(-0.15, 0.35, fbm(x * 0.0065 + 11, z * 0.0065 - 4, 3));
}

export function getScatter(): Scatter {
  if (cache) return cache;
  const trees: TreeSpec[] = [];
  const boulders: BoulderSpec[] = [];

  const TREE_CELL = 7.5;
  for (let gx = -WORLD_HALF; gx < WORLD_HALF; gx += TREE_CELL) {
    for (let gz = -WORLD_HALF; gz < WORLD_HALF; gz += TREE_CELL) {
      const ix = Math.round(gx / TREE_CELL);
      const iz = Math.round(gz / TREE_CELL);
      const r0 = hash2(ix, iz, 11);
      const x = gx + hash2(ix, iz, 12) * TREE_CELL;
      const z = gz + hash2(ix, iz, 13) * TREE_CELL;
      const m = landMask(x, z);
      if (m < 0.16) continue;
      const p = forestDensity(x, z) * 0.85 + 0.06;
      if (r0 > p) continue;
      if (blocked(x, z)) continue;
      const y = terrainHeight(x, z);
      if (y < 1.5) continue;
      trees.push({
        x,
        y,
        z,
        scale: 0.75 + hash2(ix, iz, 14) * 0.7,
        trunks: 1 + Math.floor(hash2(ix, iz, 15) * 3),
        lean: (hash2(ix, iz, 16) - 0.5) * 0.3,
        seed: Math.floor(hash2(ix, iz, 17) * 1e6),
      });
    }
  }

  const ROCK_CELL = 10;
  for (let gx = -WORLD_HALF; gx < WORLD_HALF; gx += ROCK_CELL) {
    for (let gz = -WORLD_HALF; gz < WORLD_HALF; gz += ROCK_CELL) {
      const ix = Math.round(gx / ROCK_CELL);
      const iz = Math.round(gz / ROCK_CELL);
      const cx = gx + hash2(ix, iz, 21) * ROCK_CELL;
      const cz = gz + hash2(ix, iz, 22) * ROCK_CELL;
      const m = landMask(cx, cz);
      if (m < -0.02) continue;
      const coastal = 1 - smoothstep(0.05, 0.22, m);
      const p = coastal * 0.55 + 0.07;
      if (hash2(ix, iz, 23) > p) continue;
      const count = 1 + Math.floor(hash2(ix, iz, 24) * (coastal > 0.5 ? 4 : 2));
      for (let k = 0; k < count; k++) {
        const ang = hash2(ix, iz, 30 + k) * Math.PI * 2;
        const dist = k === 0 ? 0 : 1.5 + hash2(ix, iz, 40 + k) * 3.5;
        const x = cx + Math.cos(ang) * dist;
        const z = cz + Math.sin(ang) * dist;
        if (blocked(x, z)) continue;
        const r = (k === 0 ? 1.4 : 0.7) + hash2(ix, iz, 50 + k) * (k === 0 ? 2.4 : 1.4);
        const ground = terrainHeight(x, z);
        if (ground < -1.5) continue;
        const squash = 0.6 + hash2(ix, iz, 60 + k) * 0.35;
        boulders.push({
          x,
          y: ground - r * 0.18,
          z,
          r,
          h: r * squash + r * 0.18,
          yaw: hash2(ix, iz, 70 + k) * Math.PI * 2,
          seed: Math.floor(hash2(ix, iz, 80 + k) * 1e6),
          lichen: 0.35 + coastal * 0.6,
        });
      }
    }
  }

  cache = { trees, boulders };
  return cache;
}

export function scatterSolids(s: Scatter = getScatter()): Solid[] {
  const solids: Solid[] = [];
  for (const t of s.trees) solids.push({ kind: 'cyl', x: t.x, z: t.z, r: 0.32 * t.scale, y0: t.y - 1, y1: t.y + 9 });
  for (const b of s.boulders) solids.push({ kind: 'dome', x: b.x, z: b.z, y: b.y, r: b.r, h: b.h });
  return solids;
}
