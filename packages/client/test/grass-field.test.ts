import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { clearStripMask, forestDensity, gorgeMask, hash2, landMask, padMask, terrainHeight, trailMask } from '@bigwalk/shared';
import { grassBudget, GRAPHICS_QUALITIES } from '../src/core/graphicsSettings';
import { GRASS_CHUNK, GrassField, GrassPlacements, chunkMesh, fillChunkMesh, placedCount, type GrassChunkHost } from '../src/world/grassField';

// Counts placement noise work: every candidate hashes its position, so the count shows what was evaluated.
const counter = vi.hoisted(() => ({ hash2: 0 }));
vi.mock('@bigwalk/shared', async (importOriginal) => {
  const shared = await importOriginal<typeof import('@bigwalk/shared')>();
  return { ...shared, hash2: (x: number, z: number, seed?: number) => { counter.hash2++; return shared.hash2(x, z, seed); } };
});

/** The first undergrowth pass's chunk placement (Grass.tsx buildChunk at 3d76ab9), kept verbatim as the reference. */
const GRASS_COLORS = ['#8fb04a', '#a3c05a', '#7a9e3c', '#b5c467', '#6f9236', '#c2c873', '#9aa84a', '#86a843'].map((c) => new THREE.Color(c));
const FERN_COLORS = ['#3f6e26', '#4d8030', '#2f5e1e', '#5e8a34'].map((c) => new THREE.Color(c));
const FLOWER_COLORS = ['#ff8a1e', '#f2c318', '#e8456b', '#f6efe0'].map((c) => new THREE.Color(c));
function legacyChunk(cx: number, cz: number, perChunk: number[]) {
  const CHUNK = 12;
  const tmp = new THREE.Color();
  const kinds = [
    {
      perChunk: perChunk[0],
      place(x: number, z: number, r: number) {
        const m = landMask(x, z);
        const beach = THREE.MathUtils.smoothstep(m, 0.08, 0.16);
        const forest = forestDensity(x, z);
        const ok = r < beach * (0.9 - forest * 0.45) && trailMask(x, z) < 0.3 && padMask(x, z, -1) < 0.5;
        tmp.copy(GRASS_COLORS[Math.floor(hash2(Math.floor(x * 7), Math.floor(z * 7), 5) * GRASS_COLORS.length)]);
        if (forest > 0.5) tmp.lerp(FERN_COLORS[0], 0.35);
        return { ok, scale: 0.7 + hash2(Math.floor(x * 13), Math.floor(z * 13), 6) * 0.9, color: tmp };
      },
    },
    {
      perChunk: perChunk[1],
      place(x: number, z: number, r: number) {
        const forest = forestDensity(x, z);
        const ok = landMask(x, z) > 0.18 && r < forest * 0.9 && trailMask(x, z) < 0.2 && padMask(x, z, 0) < 0.3;
        tmp.copy(FERN_COLORS[Math.floor(hash2(Math.floor(x * 5), Math.floor(z * 5), 7) * FERN_COLORS.length)]);
        return { ok, scale: 0.8 + hash2(Math.floor(x * 11), Math.floor(z * 11), 8) * 0.8, color: tmp };
      },
    },
    {
      perChunk: perChunk[2],
      place(x: number, z: number, r: number) {
        const ok = landMask(x, z) > 0.14 && r < 0.6 && trailMask(x, z) < 0.2 && padMask(x, z, 0) < 0.3;
        tmp.copy(FLOWER_COLORS[Math.floor(hash2(Math.floor(x * 3), Math.floor(z * 3), 9) * FLOWER_COLORS.length)]);
        return { ok, scale: 0.9 + r * 0.5, color: tmp };
      },
    },
  ];
  const dummy = new THREE.Object3D();
  return kinds.map((k, ki) => {
    const m = new Float32Array(k.perChunk * 16);
    const c = new Float32Array(k.perChunk * 3);
    let n = 0;
    for (let i = 0; i < k.perChunk; i++) {
      const x = (cx + hash2(cx * 131 + i, cz, 10 + ki)) * CHUNK;
      const z = (cz + hash2(cx, cz * 131 + i, 20 + ki)) * CHUNK;
      const r = hash2(Math.floor(x * 3.1), Math.floor(z * 3.1), 30 + ki);
      const pl = k.place(x, z, r);
      if (!pl.ok || gorgeMask(x, z) > 0.15 || clearStripMask(x, z) > 0.3) continue;
      const y = terrainHeight(x, z);
      if (y < 0.15) continue;
      dummy.position.set(x, y - 0.02, z);
      dummy.rotation.set(0, hash2(i, cx + cz, 40) * Math.PI * 2, 0);
      dummy.scale.setScalar(pl.scale);
      dummy.updateMatrix();
      dummy.matrix.toArray(m, n * 16);
      c[n * 3] = pl.color.r;
      c[n * 3 + 1] = pl.color.g;
      c[n * 3 + 2] = pl.color.b;
      n++;
    }
    return { count: n, matrices: m.subarray(0, n * 16), colors: c.slice(0, n * 3) };
  });
}

const bits = (a: Float32Array) => Array.from(new Uint32Array(a.buffer, a.byteOffset, a.length));
// Spawn beach, inland forest, trails, the gorge, the coast and open sea.
const CHUNKS: Array<[number, number]> = [[0, 17], [-11, -9], [0, 0], [3, 3], [-5, 8], [10, -12], [-20, 0], [7, -4], [-2, -15], [26, 26]];
const budgetsFor = (quality: (typeof GRAPHICS_QUALITIES)[number], mobile: boolean) => {
  const b = grassBudget(quality, mobile);
  return [b.grass, b.ferns, b.flowers];
};

describe('grass placement', () => {
  it('is bit-identical to the first undergrowth pass at every quality on desktop and touch', () => {
    let accepted = 0;
    for (const mobile of [false, true]) {
      for (const quality of GRAPHICS_QUALITIES) {
        const budgets = budgetsFor(quality, mobile);
        const placements = new GrassPlacements();
        for (const [cx, cz] of CHUNKS) {
          const placed = placements.get(cx, cz, budgets);
          legacyChunk(cx, cz, budgets).forEach((legacy, ki) => {
            const n = placedCount(placed[ki], budgets[ki]);
            expect(n, `${quality} ${mobile} ${cx},${cz} kind ${ki}`).toBe(legacy.count);
            expect(bits(placed[ki].matrices.subarray(0, n * 16))).toEqual(bits(legacy.matrices));
            expect(bits(placed[ki].colors.subarray(0, n * 3))).toEqual(bits(legacy.colors));
            accepted += n;
          });
        }
      }
    }
    expect(accepted).toBeGreaterThan(500);
  });

  it('serves every quality from one cache: a downgrade evaluates nothing, an upgrade only the new candidates', () => {
    const low = budgetsFor('low', false), medium = budgetsFor('medium', false), high = budgetsFor('high', false);
    const cost = (budgets: number[], placements = new GrassPlacements()) => {
      counter.hash2 = 0;
      placements.get(4, -6, budgets);
      return counter.hash2;
    };
    const shared = new GrassPlacements();
    const lowCost = cost(low, shared);
    expect(lowCost).toBeGreaterThan(0);
    expect(cost(high, shared)).toBe(cost(high) - lowCost);
    expect(cost(medium, shared)).toBe(0);
    expect(cost(low, shared)).toBe(0);
    const placed = shared.get(4, -6, medium);
    expect(placedCount(placed[0], low[0])).toBeGreaterThan(0);
    expect(placedCount(placed[0], high[0])).toBeGreaterThan(placedCount(placed[0], medium[0]));
    for (const [budgets, quality] of [[low, 'low'], [medium, 'medium'], [high, 'high']] as const) {
      legacyChunk(4, -6, budgets).forEach((legacy, ki) => {
        const n = placedCount(placed[ki], budgets[ki]);
        expect(n, `${quality} kind ${ki}`).toBe(legacy.count);
        expect(bits(placed[ki].matrices.subarray(0, n * 16))).toEqual(bits(legacy.matrices));
        expect(bits(placed[ki].colors.subarray(0, n * 3))).toEqual(bits(legacy.colors));
      });
    }
  });

  it('keeps a bounded LRU of chunk data', () => {
    const budgets = budgetsFor('medium', false);
    const placements = new GrassPlacements(4);
    for (let cx = 0; cx < 6; cx++) placements.get(cx, 2, budgets);
    expect(placements.size).toBe(4);
    counter.hash2 = 0;
    placements.get(5, 2, budgets);
    expect(counter.hash2).toBe(0); // recent: cached
    placements.get(0, 2, budgets);
    expect(counter.hash2).toBeGreaterThan(0); // oldest: evicted and evaluated again
  });

  it('refills a pooled mesh with only the live instances and fits its bounds to them', () => {
    const high = budgetsFor('high', false), low = budgetsFor('low', false);
    const [placed] = new GrassPlacements().get(0, 17, high);
    const geo = new THREE.PlaneGeometry(0.06, 0.62).translate(0, 0.31, 0);
    const mat = new THREE.MeshBasicMaterial();
    const mesh = chunkMesh(geo, mat, high[0]);
    const big = placedCount(placed, high[0]), small = placedCount(placed, low[0]);
    expect(small).toBeGreaterThan(0);
    expect(small).toBeLessThan(big);
    fillChunkMesh(mesh, placed, big);
    const version = mesh.instanceMatrix.version;
    fillChunkMesh(mesh, placed, small);
    expect(mesh.count).toBe(small);
    expect(mesh.instanceMatrix.version).toBe(version + 1);
    expect(mesh.instanceMatrix.updateRanges).toEqual([{ start: 0, count: small * 16 }]);
    expect(mesh.instanceColor!.updateRanges).toEqual([{ start: 0, count: small * 3 }]);
    expect(bits((mesh.instanceMatrix.array as Float32Array).subarray(0, small * 16))).toEqual(bits(placed.matrices.subarray(0, small * 16)));
    expect(bits((mesh.instanceColor!.array as Float32Array).subarray(0, small * 3))).toEqual(bits(placed.colors.subarray(0, small * 3)));
    // Same bounds as a mesh built fresh for exactly these instances, plus the wind margin.
    const fresh = new THREE.InstancedMesh(geo, mat, small);
    fresh.instanceMatrix.array.set(placed.matrices.subarray(0, small * 16));
    fresh.computeBoundingSphere();
    expect(mesh.boundingSphere!.center.toArray()).toEqual(fresh.boundingSphere!.center.toArray());
    expect(mesh.boundingSphere!.radius).toBe(fresh.boundingSphere!.radius + 0.5);
  });
});

/** Records the field's calls; each build advances a fake clock by `cost` ms. */
class Host implements GrassChunkHost<string> {
  log: string[] = [];
  clock = 0;
  constructor(public cost = 0.4) {}
  now = () => this.clock;
  build(cx: number, cz: number, version: number) { this.clock += this.cost; this.log.push(`+${cx},${cz}@${version}`); return `${cx},${cz}@${version}`; }
  release(part: string) { this.log.push(`-${part}`); }
  retire(version: number) { this.log.push(`retire ${version}`); }
  take() { const log = this.log; this.log = []; return log; }
}
const disc = (cx: number, cz: number, r: number) => {
  const out = new Set<string>();
  for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) if (dx * dx + dz * dz <= r * r + 1) out.add(`${cx + dx},${cz + dz}`);
  return out;
};
const activeKeys = (field: GrassField<string>) => new Set([...field.active.values()].map((a) => `${a.cx},${a.cz}`));
const centre = (cx: number, cz: number): [number, number] => [(cx + 0.5) * GRASS_CHUNK, (cz + 0.5) * GRASS_CHUNK];
const keyOf = (entry: string) => entry.slice(1, entry.indexOf('@'));
/** Runs frames facing -Z (yaw 0) until nothing is queued; returns the chunks built per frame. */
function settle(field: GrassField<string>, host: Host, cx: number, cz: number, budget = 1.5) {
  const counts: number[] = [];
  do counts.push(field.update(...centre(cx, cz), 0, -1, host.now, budget)); while (field.pending > 0 && counts.length < 500);
  return counts;
}

describe('grass chunk scheduling', () => {
  it('builds the 3x3 under the camera at once, then the disc nearest-first and in front first, within the budget', () => {
    const host = new Host(0.4);
    const field = new GrassField(host);
    field.configure(4);
    expect(field.update(...centre(0, 0), 0, -1, host.now, 1.5)).toBe(9);
    expect(new Set(host.take().map(keyOf))).toEqual(disc(0, 0, 1));
    const counts = settle(field, host, 0, 0);
    expect(counts.slice(0, -1).every((n) => n === 4)).toBe(true); // 1.5 ms of 0.4 ms chunks
    expect(activeKeys(field)).toEqual(disc(0, 0, 4)); // exactly the first pass's 57-chunk disc
    const order = host.take().map((e) => keyOf(e).split(',').map(Number));
    expect(order).toHaveLength(57 - 9);
    const behind = order.findIndex(([, cz]) => cz > 0); // facing -Z, so +Z chunks are behind the view
    expect(order.slice(behind).every(([, cz]) => cz > 0)).toBe(true);
    for (const part of [order.slice(0, behind), order.slice(behind)]) {
      const d2 = part.map(([cx, cz]) => cx * cx + cz * cz);
      expect(d2).toEqual([...d2].sort((a, b) => a - b));
    }
  });

  it('always builds at least one chunk a frame, however slow a chunk is', () => {
    const host = new Host(5);
    const field = new GrassField(host);
    field.configure(3);
    const counts = settle(field, host, 2, -3);
    expect(counts[0]).toBe(9);
    expect(counts.slice(1)).toEqual(new Array(37 - 9).fill(1));
  });

  it('crossing a border adds only the new edge and keeps a one-chunk ring, never clearing and re-adding', () => {
    const host = new Host();
    const field = new GrassField(host);
    field.configure(4);
    settle(field, host, 0, 0);
    host.take();
    settle(field, host, 0, -1);
    const step = host.take();
    expect(step.every((e) => e.startsWith('+'))).toBe(true);
    expect(new Set(step.map(keyOf))).toEqual(new Set([...disc(0, -1, 4)].filter((k) => !disc(0, 0, 4).has(k))));
    const before = activeKeys(field);
    settle(field, host, 0, -2);
    const dropped = host.take().filter((e) => e.startsWith('-')).map(keyOf);
    const ring = disc(0, -2, 5); // (r + 1)² + 1
    expect(new Set(dropped)).toEqual(new Set([...before].filter((k) => !ring.has(k))));
    expect(dropped.length).toBeGreaterThan(0);
    for (const k of disc(0, -2, 4)) expect(activeKeys(field).has(k)).toBe(true);
  });

  it('a quality change swaps each chunk in one step, keeps old grass until then and frees the old version once', () => {
    const host = new Host();
    const field = new GrassField(host);
    field.configure(4);
    settle(field, host, 0, 0);
    host.take();
    expect(field.configure(3)).toBe(2); // Medium -> Low: radius 4 -> 3
    let frames = 0;
    do {
      field.update(...centre(0, 0), 0, -1, host.now, 1.5);
      frames++;
      for (const k of disc(0, 0, 3)) expect(activeKeys(field).has(k)).toBe(true); // never a hole
    } while (field.pending > 0);
    expect(frames).toBeGreaterThan(1);
    const log = host.take();
    // Old chunks outside the smaller disc go at once; every other key is added at v2, then its v1 leaves.
    const outside = [...disc(0, 0, 4)].filter((k) => !disc(0, 0, 3).has(k));
    expect(new Set(log.slice(0, outside.length).map(keyOf))).toEqual(new Set(outside));
    const swaps = log.slice(outside.length, -1);
    expect(swaps).toHaveLength(37 * 2);
    for (let i = 0; i < swaps.length; i += 2) {
      expect(swaps[i]).toMatch(/^\+.*@2$/);
      expect(swaps[i + 1]).toBe(`-${keyOf(swaps[i])}@1`);
    }
    expect(log.at(-1)).toBe('retire 1');
    expect([...field.active.values()].every((a) => a.version === 2)).toBe(true);
    expect(activeKeys(field)).toEqual(disc(0, 0, 3));
  });

  it('retires a version nothing uses, even after two quick changes', () => {
    const host = new Host();
    const field = new GrassField(host);
    field.configure(4);
    field.configure(3);
    expect(host.take()).toEqual(['retire 1']);
    settle(field, host, 0, 0);
    field.configure(4);
    field.update(...centre(0, 0), 0, -1, host.now, 1.5); // part of the swap to v3
    field.configure(5);
    settle(field, host, 0, 0);
    const retired = host.take().filter((e) => e.startsWith('retire'));
    expect(retired.sort()).toEqual(['retire 2', 'retire 3']);
    expect(activeKeys(field)).toEqual(disc(0, 0, 5));
  });

  it('Off releases every chunk and version at once; turning grass back on fills the 3x3 in the same frame', () => {
    const host = new Host();
    const field = new GrassField(host);
    field.configure(4);
    settle(field, host, 0, 0);
    host.take();
    field.clear();
    const log = host.take();
    expect(log.filter((e) => e.startsWith('-'))).toHaveLength(57);
    expect(log.at(-1)).toBe('retire 1');
    expect(field.active.size).toBe(0);
    expect(field.update(...centre(0, 0), 0, -1, host.now, 1.5)).toBe(0);
    field.configure(4);
    expect(field.update(...centre(0, 0), 0, -1, host.now, 1.5)).toBe(9);
  });

  it('a teleport drops the old disc and fills the 3x3 under the camera in the same frame', () => {
    const host = new Host();
    const field = new GrassField(host);
    field.configure(4);
    settle(field, host, 0, 0);
    host.take();
    expect(field.update(...centre(40, -30), 0, -1, host.now, 1.5)).toBe(9);
    const log = host.take();
    expect(log.filter((e) => e.startsWith('-'))).toHaveLength(57);
    expect(new Set(log.filter((e) => e.startsWith('+')).map(keyOf))).toEqual(disc(40, -30, 1));
    settle(field, host, 40, -30);
    expect(activeKeys(field)).toEqual(disc(40, -30, 4));
  });
});
