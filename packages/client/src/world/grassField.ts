import * as THREE from 'three';
import { clearStripMask, forestDensity, gorgeMask, hash2, landMask, padMask, terrainHeight, trailMask } from '@bigwalk/shared';

/**
 * The undergrowth chunk field, free of React and WebGL so it runs in Node tests: deterministic placement
 * per 12 m chunk (cached on the CPU for every quality at once) and a scheduler that streams chunks in
 * nearest-first under a per-frame time budget, swapping each chunk to a new quality in a single step.
 */

export const GRASS_CHUNK = 12;
/** Chunk coordinates as one number (unique while |cz| < 32768 chunks), so lookups allocate nothing. */
export const chunkKey = (cx: number, cz: number): number => cx * 65536 + cz;

const GRASS_COLORS = ['#8fb04a', '#a3c05a', '#7a9e3c', '#b5c467', '#6f9236', '#c2c873', '#9aa84a', '#86a843'].map((c) => new THREE.Color(c));
const FERN_COLORS = ['#3f6e26', '#4d8030', '#2f5e1e', '#5e8a34'].map((c) => new THREE.Color(c));
const FLOWER_COLORS = ['#ff8a1e', '#f2c318', '#e8456b', '#f6efe0'].map((c) => new THREE.Color(c));

const placed = { ok: false, scale: 1 };
const tint = new THREE.Color();
/** Acceptance, scale and tint of a candidate per kind (grass, fern, flowers), written to `placed` and `tint`. */
const PLACE: Array<(x: number, z: number, r: number) => void> = [
  (x, z, r) => {
    const m = landMask(x, z);
    const beach = THREE.MathUtils.smoothstep(m, 0.08, 0.16);
    const forest = forestDensity(x, z);
    placed.ok = r < beach * (0.9 - forest * 0.45) && trailMask(x, z) < 0.3 && padMask(x, z, -1) < 0.5;
    tint.copy(GRASS_COLORS[Math.floor(hash2(Math.floor(x * 7), Math.floor(z * 7), 5) * GRASS_COLORS.length)]);
    if (forest > 0.5) tint.lerp(FERN_COLORS[0], 0.35);
    placed.scale = 0.7 + hash2(Math.floor(x * 13), Math.floor(z * 13), 6) * 0.9;
  },
  (x, z, r) => {
    const forest = forestDensity(x, z);
    placed.ok = landMask(x, z) > 0.18 && r < forest * 0.9 && trailMask(x, z) < 0.2 && padMask(x, z, 0) < 0.3;
    tint.copy(FERN_COLORS[Math.floor(hash2(Math.floor(x * 5), Math.floor(z * 5), 7) * FERN_COLORS.length)]);
    placed.scale = 0.8 + hash2(Math.floor(x * 11), Math.floor(z * 11), 8) * 0.8;
  },
  (x, z, r) => {
    placed.ok = landMask(x, z) > 0.14 && r < 0.6 && trailMask(x, z) < 0.2 && padMask(x, z, 0) < 0.3;
    tint.copy(FLOWER_COLORS[Math.floor(hash2(Math.floor(x * 3), Math.floor(z * 3), 9) * FLOWER_COLORS.length)]);
    placed.scale = 0.9 + r * 0.5;
  },
];

/**
 * The accepted candidates of one kind in one chunk, in candidate order. Quality never moves a candidate,
 * so the placement for any smaller budget is a prefix of this one.
 */
export interface KindPlacement {
  /** Candidates evaluated so far (the largest budget asked for). */
  upTo: number;
  /** Candidate index of each accepted instance, ascending. */
  index: Uint16Array;
  /** 16 floats per accepted instance. */
  matrices: Float32Array;
  /** RGB per accepted instance. */
  colors: Float32Array;
}

const dummy = new THREE.Object3D();
let scratchM = new Float32Array(256 * 16);
let scratchC = new Float32Array(256 * 3);
let scratchI = new Uint16Array(256);

/** Evaluates candidates [prev.upTo, upTo) of kind `ki` and appends the accepted ones to `prev`. */
function placeKind(cx: number, cz: number, ki: number, upTo: number, prev?: KindPlacement): KindPlacement {
  const from = prev ? prev.upTo : 0;
  if (scratchI.length < upTo - from) {
    scratchM = new Float32Array((upTo - from) * 16); scratchC = new Float32Array((upTo - from) * 3); scratchI = new Uint16Array(upTo - from);
  }
  let n = 0;
  for (let i = from; i < upTo; i++) {
    const x = (cx + hash2(cx * 131 + i, cz, 10 + ki)) * GRASS_CHUNK;
    const z = (cz + hash2(cx, cz * 131 + i, 20 + ki)) * GRASS_CHUNK;
    const r = hash2(Math.floor(x * 3.1), Math.floor(z * 3.1), 30 + ki);
    PLACE[ki](x, z, r);
    if (!placed.ok || gorgeMask(x, z) > 0.15 || clearStripMask(x, z) > 0.3) continue;
    const y = terrainHeight(x, z);
    if (y < 0.15) continue;
    // The same Object3D composition as the first undergrowth pass keeps every matrix bit-identical.
    dummy.position.set(x, y - 0.02, z);
    dummy.rotation.set(0, hash2(i, cx + cz, 40) * Math.PI * 2, 0);
    dummy.scale.setScalar(placed.scale);
    dummy.updateMatrix();
    dummy.matrix.toArray(scratchM, n * 16);
    scratchC[n * 3] = tint.r;
    scratchC[n * 3 + 1] = tint.g;
    scratchC[n * 3 + 2] = tint.b;
    scratchI[n++] = i;
  }
  const had = prev ? prev.index.length : 0;
  const out: KindPlacement = { upTo, index: new Uint16Array(had + n), matrices: new Float32Array((had + n) * 16), colors: new Float32Array((had + n) * 3) };
  if (prev) { out.index.set(prev.index); out.matrices.set(prev.matrices); out.colors.set(prev.colors); }
  out.index.set(scratchI.subarray(0, n), had);
  out.matrices.set(scratchM.subarray(0, n * 16), had * 16);
  out.colors.set(scratchC.subarray(0, n * 3), had * 3);
  return out;
}

/** How many accepted instances a budget of `budget` candidates keeps: a prefix, no noise evaluated. */
export function placedCount(p: KindPlacement, budget: number): number {
  if (budget >= p.upTo) return p.index.length;
  let lo = 0, hi = p.index.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (p.index[mid] < budget) lo = mid + 1; else hi = mid; }
  return lo;
}

/** CPU-only placement per chunk for every quality at once, kept as an LRU (about 11 KB a chunk at Medium). */
export class GrassPlacements {
  private readonly chunks = new Map<number, KindPlacement[]>();
  constructor(readonly limit = 256) {}
  get size(): number { return this.chunks.size; }
  /** Placement covering at least `budgets[k]` candidates of kind k; only candidates not yet seen are evaluated. */
  get(cx: number, cz: number, budgets: readonly number[]): KindPlacement[] {
    const key = chunkKey(cx, cz);
    const kinds = this.chunks.get(key) ?? [];
    this.chunks.delete(key);
    for (let ki = 0; ki < budgets.length; ki++) {
      if (!kinds[ki] || kinds[ki].upTo < budgets[ki]) kinds[ki] = placeKind(cx, cz, ki, budgets[ki], kinds[ki]);
    }
    this.chunks.set(key, kinds);
    if (this.chunks.size > this.limit) this.chunks.delete(this.chunks.keys().next().value!);
    return kinds;
  }
}

/** A pooled chunk mesh sized for its quality's largest chunk; chunks refill it, it is never resized. */
export function chunkMesh(geo: THREE.BufferGeometry, mat: THREE.Material, capacity: number): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, capacity);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  return mesh;
}

/** Shows the first `n` placed instances: only those are uploaded (bufferSubData) and the bounds fit them. */
export function fillChunkMesh(mesh: THREE.InstancedMesh, p: KindPlacement, n: number): void {
  const matrices = mesh.instanceMatrix, colors = mesh.instanceColor!;
  matrices.array.set(p.matrices.subarray(0, n * 16));
  colors.array.set(p.colors.subarray(0, n * 3));
  matrices.clearUpdateRanges(); matrices.addUpdateRange(0, n * 16); matrices.needsUpdate = true;
  colors.clearUpdateRanges(); colors.addUpdateRange(0, n * 3); colors.needsUpdate = true;
  mesh.count = n;
  mesh.computeBoundingSphere();
  // Shader wind bends blade tips slightly beyond their static geometry bounds.
  mesh.boundingSphere!.radius += 0.5;
}

/** Puts a chunk's meshes into the scene and takes them out again; the field decides when. */
export interface GrassChunkHost<P> {
  /** Adds the chunk's meshes for `version` to the scene. */
  build(cx: number, cz: number, version: number): P;
  /** Takes a chunk's meshes out of the scene. */
  release(part: P, version: number): void;
  /** No chunk uses `version` any more: free its geometry and materials. */
  retire(version: number): void;
}

interface Active<P> { cx: number; cz: number; version: number; part: P }
interface Queued { cx: number; cz: number; tier: number; d2: number; dot: number }

/**
 * Which chunks exist and when they are built. A disc of radius r (dx² + dz² <= r² + 1 chunks) around the
 * camera is wanted; chunks stay until they leave a disc one chunk wider, so walking along a border does not
 * thrash. A quality change is a new version whose chunks replace the old ones key by key.
 */
export class GrassField<P> {
  /** The current quality's version; 0 while grass is off. */
  version = 0;
  radius = 0;
  readonly active = new Map<number, Active<P>>();
  /** Active chunks per version whose geometry is still alive. */
  private readonly live = new Map<number, number>();
  private serial = 0;
  private queue: Queued[] = [];
  private head = 0;
  private cx = NaN;
  private cz = NaN;
  private replan = true;

  constructor(private readonly host: GrassChunkHost<P>) {}

  /** Chunks still waiting for a frame with budget. */
  get pending(): number { return this.queue.length - this.head; }

  /** A new quality: its chunks replace the old ones key by key, so old grass stays until its replacement exists. */
  configure(radius: number): number {
    this.version = ++this.serial;
    this.radius = radius;
    for (const [v, n] of this.live) if (n === 0) this.retire(v);
    this.live.set(this.version, 0);
    this.replan = true;
    return this.version;
  }

  /** Grass off: every chunk and every version's geometry goes at once. */
  clear(): void {
    this.version = 0;
    for (const a of this.active.values()) this.release(a);
    this.active.clear();
    for (const v of [...this.live.keys()]) this.retire(v);
    this.queue = []; this.head = 0; this.replan = true;
  }

  /**
   * Streams chunks around the camera at (x, z) looking along (fx, fz): missing chunks of the 3x3 under the
   * camera at once, the rest nearest-first (in front of the view before behind) until `budgetMs` has passed,
   * always at least one chunk a frame while any is waiting. Returns how many chunks were built.
   */
  update(x: number, z: number, fx: number, fz: number, now: () => number, budgetMs: number): number {
    if (!this.version) return 0;
    const cx = Math.floor(x / GRASS_CHUNK), cz = Math.floor(z / GRASS_CHUNK);
    const moved = this.replan || cx !== this.cx || cz !== this.cz;
    if (!moved && this.head >= this.queue.length) return 0;
    const start = now();
    let built = 0;
    if (moved) {
      this.cx = cx; this.cz = cz; this.replan = false;
      this.plan(x, z, fx, fz);
      // No holes at the feet: spawn, teleports and turning grass on never wait for the budget.
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          if (dx * dx + dz * dz <= this.radius * this.radius + 1 && !this.active.has(chunkKey(cx + dx, cz + dz))) { this.place(cx + dx, cz + dz); built++; }
        }
      }
    }
    while (this.head < this.queue.length && (built === 0 || now() - start < budgetMs)) {
      const q = this.queue[this.head++];
      if (this.active.get(chunkKey(q.cx, q.cz))?.version === this.version) continue;
      this.place(q.cx, q.cz);
      built++;
    }
    return built;
  }

  private plan(x: number, z: number, fx: number, fz: number): void {
    const { cx, cz, radius, version } = this;
    const disc = radius * radius + 1, keep = (radius + 1) * (radius + 1) + 1;
    for (const [key, a] of this.active) {
      const d2 = (a.cx - cx) * (a.cx - cx) + (a.cz - cz) * (a.cz - cz);
      // An older quality's chunk outside the disc would never be swapped, so it goes now too.
      if (d2 > keep || (d2 > disc && a.version !== version)) { this.active.delete(key); this.release(a); }
    }
    this.queue = []; this.head = 0;
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const d2 = dx * dx + dz * dz;
        if (d2 > disc || this.active.get(chunkKey(cx + dx, cz + dz))?.version === version) continue;
        const dot = ((cx + dx + 0.5) * GRASS_CHUNK - x) * fx + ((cz + dz + 0.5) * GRASS_CHUNK - z) * fz;
        this.queue.push({ cx: cx + dx, cz: cz + dz, d2, dot, tier: d2 <= 2 ? 0 : dot >= 0 ? 1 : 2 });
      }
    }
    this.queue.sort((a, b) => a.tier - b.tier || a.d2 - b.d2 || b.dot - a.dot);
  }

  /** Builds a chunk at the current version; an older chunk on the same key leaves in the same step. */
  private place(cx: number, cz: number): void {
    const key = chunkKey(cx, cz);
    const old = this.active.get(key);
    this.active.set(key, { cx, cz, version: this.version, part: this.host.build(cx, cz, this.version) });
    this.live.set(this.version, this.live.get(this.version)! + 1);
    if (old) this.release(old);
  }

  private release(a: Active<P>): void {
    this.host.release(a.part, a.version);
    const left = this.live.get(a.version)! - 1;
    if (left > 0 || a.version === this.version) this.live.set(a.version, left);
    else this.retire(a.version);
  }

  private retire(version: number): void {
    this.live.delete(version);
    this.host.retire(version);
  }
}
