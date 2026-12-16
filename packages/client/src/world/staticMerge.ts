import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Static batching (SPEC section 8). `mergeStaticMeshes(root)` bakes the meshes under `root` that never move into
 * root space and draws them as one mesh per batch key, so a site's hundreds of small fixtures cost a handful of draws
 * in both the main and the shadow pass. Pure three.js so it runs in Node tests; `<StaticBatch>` (StaticBatch.tsx)
 * drives it from React.
 *
 * Batch key: material IDENTITY (never parameter values: many per-instance materials are recoloured every frame and
 * the merged mesh keeps the same object) + castShadow + receiveShadow + userData.keepDetail + vertex layout.
 * Material-array meshes (roomFaces walls) are split per geometry group.
 */

/** One merge: what it added and hid, plus how to check and undo it. */
export interface StaticBatchHandle {
  /** Merged meshes, children of the root, named 'static-batch'. */
  readonly meshes: readonly THREE.Mesh[];
  /** Source meshes the merged meshes now draw, hidden (visible and matrixAutoUpdate false) until restore(). */
  readonly sources: readonly THREE.Mesh[];
  /** Dev aid: describes the first source that moved, reappeared, was removed or changed since the merge, else null. */
  check(): string | null;
  /** Removes the merged meshes, disposes only their geometry and restores the sources. Idempotent. */
  restore(): void;
}

type Attr = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
/** A whole mesh, or one face group of a material-array mesh, as an index (or vertex) range. */
interface Piece { mesh: THREE.Mesh; material: THREE.Material; start: number; count: number }
interface Snapshot {
  mesh: THREE.Mesh; visible: boolean; auto: boolean; geometry: THREE.BufferGeometry; version: number;
  materials: THREE.Material[]; cast: boolean; receive: boolean; local: THREE.Matrix4; rel: THREE.Matrix4;
}

const EMPTY: StaticBatchHandle = { meshes: [], sources: [], check: () => null, restore: () => {} };
// Rewritten as plain Float32 when baked: position/normal/tangent get transformed, and uv is zero-filled for members
// that lack one (an unbound uv attribute reads as 0,0 anyway), so a uv-less rock never splits or breaks a batch.
const FLOAT = new Set(['position', 'normal', 'tangent', 'uv']);
const OBJECT = THREE.Object3D.prototype;
const MATERIAL = THREE.Material.prototype;
const _toRoot = new THREE.Matrix4();
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const ids = new WeakMap<THREE.Material, number>();
let nextId = 0;

/** Key by identity: two materials with equal parameters are still two batches. */
function idOf(m: THREE.Material): number {
  let id = ids.get(m);
  if (id === undefined) ids.set(m, (id = nextId++));
  return id;
}
const flag = (o: object, key: string) => (o as Record<string, unknown>)[key] === true;
const gpuTypeOf = (a: Attr) => (a as THREE.BufferAttribute).gpuType ?? THREE.FloatType;
const listOf = (m: THREE.Material | THREE.Material[]) => (Array.isArray(m) ? m.slice() : [m]);

/**
 * Merges the static meshes under `root` (see the module comment for the key). Candidates are plain visible meshes
 * without children whose ancestors up to root are visible and carry no userData.noBatch; transparent/transmissive,
 * ShaderMaterial or onBeforeCompile materials, Instanced/Skinned/Batched meshes, frustumCulled=false, renderOrder,
 * morph targets and custom render hooks stay as they are. A key shared by fewer than two pieces is left alone.
 */
export function mergeStaticMeshes(root: THREE.Object3D): StaticBatchHandle {
  root.updateWorldMatrix(true, true, true);
  if (root.matrixWorld.determinant() === 0) return EMPTY;
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const layouts = new Map<THREE.BufferGeometry, string>();
  const buckets = new Map<string, Piece[]>();
  collect(root, (mesh) => {
    const pieces = piecesOf(mesh);
    if (!pieces.length || !pieces.every((p) => materialOk(p.material))) return;
    let layout = layouts.get(mesh.geometry);
    if (layout === undefined) layouts.set(mesh.geometry, (layout = layoutOf(mesh.geometry)));
    const flags = `${+mesh.castShadow}${+mesh.receiveShadow}${mesh.userData.keepDetail ? 1 : 0}`;
    for (const p of pieces) {
      const key = `${idOf(p.material)}|${flags}|${layout}`;
      const list = buckets.get(key);
      if (list) list.push(p);
      else buckets.set(key, [p]);
    }
  });
  // Only shared keys save draws. A material-array mesh that takes part is hidden as a whole, so each of its other
  // face groups becomes a (single-piece) batch as well; an array mesh that shares nothing stays untouched.
  const chosen = [...buckets.values()].filter((list) => list.length > 1);
  const split = new Set(chosen.flatMap((list) => list.filter((p) => Array.isArray(p.mesh.material)).map((p) => p.mesh)));
  for (const list of buckets.values()) if (list.length === 1 && split.has(list[0].mesh)) chosen.push(list);
  if (!chosen.length) return EMPTY;

  const rels = new Map<THREE.Mesh, THREE.Matrix4>();
  const relOf = (mesh: THREE.Mesh) => {
    let rel = rels.get(mesh);
    if (!rel) rels.set(mesh, (rel = new THREE.Matrix4().multiplyMatrices(toRoot, mesh.matrixWorld)));
    return rel;
  };
  const meshes: THREE.Mesh[] = [];
  for (const list of chosen) {
    const uv = list.some((p) => p.mesh.geometry.attributes.uv?.itemSize === 2);
    const parts = list.map((p) => bake(p, relOf(p.mesh), uv));
    const geometry: THREE.BufferGeometry | null = parts.length > 1 ? mergeGeometries(parts) : parts[0];
    if (!geometry) return EMPTY; // unreachable with matching layouts; mergeGeometries has logged why
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const first = list[0].mesh;
    const mesh = new THREE.Mesh(geometry, list[0].material);
    mesh.name = 'static-batch';
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    mesh.matrixAutoUpdate = false; // identity under root; its world matrix still follows root
    mesh.userData.noBatch = true; // an enclosing batch never merges it again
    if (first.userData.keepDetail) mesh.userData.keepDetail = true;
    meshes.push(mesh);
  }

  const sources = [...new Set(chosen.flatMap((list) => list.map((p) => p.mesh)))];
  const snaps = sources.map((mesh): Snapshot => ({
    mesh, visible: mesh.visible, auto: mesh.matrixAutoUpdate, geometry: mesh.geometry, version: versionOf(mesh.geometry),
    materials: listOf(mesh.material), cast: mesh.castShadow, receive: mesh.receiveShadow,
    local: new THREE.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale), rel: relOf(mesh),
  }));
  for (const mesh of meshes) {
    root.add(mesh);
    mesh.updateWorldMatrix(false, false, true);
  }
  for (const mesh of sources) {
    mesh.visible = false;
    mesh.matrixAutoUpdate = false;
  }
  let restored = false;
  return {
    meshes,
    sources,
    check: () => (restored ? null : findStale(root, snaps)),
    restore() {
      if (restored) return;
      restored = true;
      for (const mesh of meshes) {
        mesh.removeFromParent();
        mesh.geometry.dispose(); // only ours: source geometries and all materials are shared and stay alive
      }
      for (const s of snaps) {
        s.mesh.visible = s.visible;
        s.mesh.matrixAutoUpdate = s.auto;
      }
    },
  };
}

/** Visits every batchable mesh under node, skipping hidden, noBatch, LOD and render-ordered group subtrees. */
function collect(node: THREE.Object3D, visit: (mesh: THREE.Mesh) => void): void {
  for (const child of node.children) {
    if (!child.visible || child.userData.noBatch || flag(child, 'isLOD') || (flag(child, 'isGroup') && child.renderOrder !== 0)) continue;
    if (flag(child, 'isMesh') && meshOk(child as THREE.Mesh)) visit(child as THREE.Mesh);
    collect(child, visit);
  }
}

function meshOk(m: THREE.Mesh): boolean {
  const g = m.geometry;
  const { position, normal, tangent } = g.attributes;
  return !flag(m, 'isInstancedMesh') && !flag(m, 'isSkinnedMesh') && !flag(m, 'isBatchedMesh')
    // Hiding a source hides its children too, so a mesh with children (a light, a decal) stays a draw of its own.
    && m.children.length === 0 && m.frustumCulled !== false && m.renderOrder === 0
    && !m.customDepthMaterial && !m.customDistanceMaterial
    && m.onBeforeRender === OBJECT.onBeforeRender && m.onAfterRender === OBJECT.onAfterRender
    && m.onBeforeShadow === OBJECT.onBeforeShadow && m.onAfterShadow === OBJECT.onAfterShadow
    && position?.itemSize === 3 && (!normal || normal.itemSize === 3) && (!tangent || tangent.itemSize === 4)
    && !Object.values(g.morphAttributes).some((targets) => targets.length > 0);
}

/** Custom shader code may read object-space positions, which baking changes; sorted materials must stay per object. */
function materialOk(m: THREE.Material): boolean {
  return !m.transparent && !((m as THREE.MeshPhysicalMaterial).transmission > 0) && !flag(m, 'isShaderMaterial')
    && m.onBeforeCompile === MATERIAL.onBeforeCompile && m.customProgramCacheKey === MATERIAL.customProgramCacheKey
    && m.onBeforeRender === MATERIAL.onBeforeRender;
}

/** What three would draw for this mesh: one range per material group (array materials) or the draw range. */
function piecesOf(mesh: THREE.Mesh): Piece[] {
  const g = mesh.geometry;
  const total = g.index ? g.index.count : g.attributes.position.count;
  const pieces: Piece[] = [];
  const add = (material: THREE.Material | undefined, start: number, end: number) => {
    start = Math.max(start, g.drawRange.start, 0);
    end = Math.min(end, g.drawRange.start + g.drawRange.count, total);
    if (material && end > start) pieces.push({ mesh, material, start, count: end - start });
  };
  const material = mesh.material;
  if (Array.isArray(material)) for (const group of g.groups) add(material[group.materialIndex ?? -1], group.start, group.start + group.count);
  else add(material, 0, total);
  return pieces;
}

/** The vertex-layout part of the key: mergeGeometries needs the same attribute names and storage in every member. */
function layoutOf(g: THREE.BufferGeometry): string {
  const parts: string[] = [];
  for (const name of Object.keys(g.attributes).sort()) {
    const a = g.attributes[name];
    if (name === 'uv' && a.itemSize === 2) continue; // zero-filled when missing
    parts.push(FLOAT.has(name) ? `${name}:${a.itemSize}` : `${name}:${a.array.constructor.name}:${a.itemSize}:${a.normalized}:${gpuTypeOf(a)}`);
  }
  return parts.join(',');
}

/** One piece as an indexed geometry in root space (non-indexed sources get a plain 0..n-1 index). */
function bake(p: Piece, rel: THREE.Matrix4, uv: boolean): THREE.BufferGeometry {
  const g = p.mesh.geometry;
  const tri = new Uint32Array(p.count);
  const order: number[] = []; // source vertex of each output vertex
  if (g.index) {
    // Keep only the vertices this piece uses: one face of a 6-group box wall keeps 4 of its 24.
    const remap = new Int32Array(g.attributes.position.count).fill(-1);
    for (let i = 0; i < p.count; i++) {
      const v = g.index.getX(p.start + i);
      if (remap[v] < 0) {
        remap[v] = order.length;
        order.push(v);
      }
      tri[i] = remap[v];
    }
  } else {
    for (let i = 0; i < p.count; i++) {
      order.push(p.start + i);
      tri[i] = i;
    }
  }
  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(g.attributes)) out.setAttribute(name, gather(name, g.attributes[name], order));
  if (uv && !out.attributes.uv) out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(order.length * 2), 2));
  out.applyMatrix4(rel); // normals through the normal matrix, so non-uniform scale stays correct
  // A mirroring transform reverses the winding; swap two corners so the same faces stay front-facing.
  if (rel.determinant() < 0) {
    for (let i = 0; i + 2 < tri.length; i += 3) {
      const b = tri[i + 1];
      tri[i + 1] = tri[i + 2];
      tri[i + 2] = b;
    }
  }
  out.setIndex(new THREE.BufferAttribute(tri, 1));
  return out;
}

/** Copies the listed vertices of one attribute: FLOAT names as plain Float32, anything else in its exact storage. */
function gather(name: string, a: Attr, order: number[]): THREE.BufferAttribute {
  const size = a.itemSize;
  if (FLOAT.has(name)) {
    const out = new Float32Array(order.length * size);
    order.forEach((v, k) => {
      for (let c = 0; c < size; c++) out[k * size + c] = a.getComponent(v, c);
    });
    return new THREE.BufferAttribute(out, size);
  }
  const inter = 'isInterleavedBufferAttribute' in a ? a : null;
  const stride = inter ? inter.data.stride : size;
  const offset = inter ? inter.offset : 0;
  const src = a.array;
  const out = new (src.constructor as new (length: number) => THREE.TypedArray)(order.length * size);
  order.forEach((v, k) => {
    for (let c = 0; c < size; c++) out[k * size + c] = src[v * stride + offset + c];
  });
  const attr = new THREE.BufferAttribute(out, size, a.normalized);
  attr.gpuType = gpuTypeOf(a);
  return attr;
}

/** Bumps whenever any attribute or the index is flagged for re-upload. */
function versionOf(g: THREE.BufferGeometry): number {
  let v = g.index?.version ?? 0;
  for (const a of Object.values(g.attributes)) v += 'isInterleavedBufferAttribute' in a ? a.data.version : a.version;
  return v;
}

function closeTo(a: THREE.Matrix4, b: THREE.Matrix4): boolean {
  return a.elements.every((v, i) => Math.abs(v - b.elements[i]) <= 1e-6 * (1 + Math.abs(v)));
}

function findStale(root: THREE.Object3D, snaps: Snapshot[]): string | null {
  root.updateWorldMatrix(true, true, true);
  _toRoot.copy(root.matrixWorld).invert();
  for (const s of snaps) {
    const m = s.mesh;
    let under = false;
    let hiddenAbove = false;
    for (let o = m.parent; o; o = o.parent) {
      if (o === root) {
        under = true;
        break;
      }
      if (!o.visible) hiddenAbove = true;
    }
    const materials = listOf(m.material);
    const why = !under ? 'was removed'
      : m.visible ? 'was shown again'
      : m.geometry !== s.geometry || versionOf(m.geometry) !== s.version || materials.length !== s.materials.length
        || materials.some((mat, i) => mat !== s.materials[i]) || m.castShadow !== s.cast || m.receiveShadow !== s.receive
        ? 'changed its geometry, material or shadow flags'
      : !closeTo(_m.compose(m.position, m.quaternion, m.scale), s.local) || !closeTo(_m.multiplyMatrices(_toRoot, m.matrixWorld), s.rel) ? 'moved'
      : hiddenAbove ? 'was hidden by a parent'
      : null;
    if (why) {
      _p.setFromMatrixPosition(m.matrixWorld);
      const at = `(${_p.x.toFixed(1)}, ${_p.y.toFixed(1)}, ${_p.z.toFixed(1)})`;
      return `StaticBatch: ${pathOf(root, m)} at ${at} ${why} after merging; keep dynamic parts outside <StaticBatch> or give them userData.noBatch.`;
    }
  }
  return null;
}

/** Readable path for warnings: name (or type) and child index per level below root, then the geometry type. */
function pathOf(root: THREE.Object3D, obj: THREE.Mesh): string {
  const parts: string[] = [];
  for (let o: THREE.Object3D | null = obj; o && o !== root; o = o.parent) {
    parts.unshift(`${o.name || o.type}[${o.parent ? o.parent.children.indexOf(o) : '-'}]`);
  }
  return `${root.name || root.type}/${parts.join('/')} (${obj.geometry.type})`;
}
