import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, Activity, createElement, StrictMode, type ReactNode } from 'react';
import { advance, createRoot, extend, type RootState } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mergeStaticMeshes } from '../src/world/staticMerge';
import { StaticBatch } from '../src/world/StaticBatch';

afterEach(() => vi.restoreAllMocks());

type V3 = [number, number, number];
const matte = (color = '#888888') => new THREE.MeshStandardMaterial({ color });

/** A shadowed box like puzzles/common.tsx's Box (castShadow + receiveShadow). */
function box(material: THREE.Material | THREE.Material[], position: V3 = [0, 0, 0], size: V3 = [1, 1, 1]): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** Main-pass draws as three issues them: one per visible mesh, one per drawn group for material arrays. */
function draws(root: THREE.Object3D): number {
  let n = 0;
  root.traverseVisible((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const material = mesh.material;
    n += Array.isArray(material) ? mesh.geometry.groups.filter((g) => material[g.materialIndex ?? -1]).length : 1;
  });
  return n;
}

const ids = (list: readonly THREE.Object3D[]) => list.map((o) => o.uuid);

interface Tri { p: THREE.Vector3[]; n: THREE.Vector3[] }
/** World-space corners and normals of every triangle, in draw order. */
function triangles(mesh: THREE.Mesh): Tri[] {
  const g = mesh.geometry;
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const count = g.index ? g.index.count : pos.count;
  const out: Tri[] = [];
  for (let i = 0; i < count; i += 3) {
    const t: Tri = { p: [], n: [] };
    for (let k = 0; k < 3; k++) {
      const v = g.index ? g.index.getX(i + k) : i + k;
      t.p.push(new THREE.Vector3().fromBufferAttribute(pos, v).applyMatrix4(mesh.matrixWorld));
      t.n.push(new THREE.Vector3().fromBufferAttribute(nor, v).applyMatrix3(normalMatrix).normalize());
    }
    out.push(t);
  }
  return out;
}

function expectBoxClose(a: THREE.Box3, b: THREE.Box3) {
  for (const [x, y] of [[a.min, b.min], [a.max, b.max]]) {
    expect(x.distanceTo(y)).toBeLessThan(1e-4);
  }
}

describe('static batching', () => {
  it('cuts draws to one per material and keeps the world bounds of what each batch replaced', () => {
    const scene = new THREE.Scene();
    const site = new THREE.Group();
    site.position.set(30, 2, -40);
    site.rotation.y = 0.7;
    const root = new THREE.Group();
    root.position.set(5, 1, 3);
    root.rotation.set(0.1, -0.4, 0);
    root.scale.setScalar(1.5);
    scene.add(site);
    site.add(root);
    const stone = matte('#777777');
    const wood = matte('#8a5a33');
    for (let i = 0; i < 10; i++) root.add(box(stone, [i * 2, 0, 0]));
    const shelf = new THREE.Group();
    shelf.position.set(0, 3, -2);
    shelf.rotation.z = 0.3;
    root.add(shelf);
    for (let i = 0; i < 5; i++) {
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), wood);
      ball.position.set(i, 0, 0);
      shelf.add(ball);
    }
    const lone = box(matte('#ff0000'), [0, -1, 4]);
    root.add(lone);
    scene.updateMatrixWorld(true);
    const before = new Map<THREE.Material, THREE.Box3>([[stone, new THREE.Box3()], [wood, new THREE.Box3()]]);
    root.traverse((o) => before.get((o as THREE.Mesh).material as THREE.Material)?.expandByObject(o, true));
    expect(draws(root)).toBe(16);

    const batch = mergeStaticMeshes(root);
    expect(draws(root)).toBe(3);
    expect(batch.meshes).toHaveLength(2);
    expect(batch.sources).toHaveLength(15);
    expect(lone.visible).toBe(true); // nobody shares its material: left as a plain mesh
    for (const mesh of batch.meshes) {
      expect(mesh.parent).toBe(root);
      expect(mesh.name).toBe('static-batch');
      expect(mesh.geometry.boundingSphere).not.toBeNull();
      expectBoxClose(new THREE.Box3().setFromObject(mesh, true), before.get(mesh.material as THREE.Material)!);
    }
  });

  it('reads fresh transforms itself, so no matrix update is needed before merging', () => {
    const shared = matte();
    const root = new THREE.Group();
    const a = box(shared);
    const b = box(shared);
    root.add(a, b);
    root.updateMatrixWorld(true);
    b.position.set(10, 0, 0);
    root.position.set(0, 5, 0);
    const bounds = new THREE.Box3().setFromObject(mergeStaticMeshes(root).meshes[0], true);
    expect(bounds.max.x).toBeCloseTo(10.5, 5);
    expect(bounds.min.y).toBeCloseTo(4.5, 5);
  });

  it('bakes rotation and non-uniform scale exactly and keeps mirrored faces front-facing', () => {
    const root = new THREE.Group();
    root.position.set(-3, 0.5, 8);
    root.rotation.set(0, 1.1, 0.2);
    root.scale.set(1, 2, 1);
    const shared = matte();
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), shared);
    dome.position.set(1, 2, 3);
    dome.rotation.set(0.3, 0.5, -0.2);
    dome.scale.set(2, 0.25, 1); // flattened like StiltedPavilion's sphere
    const mirrored = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 3), shared);
    mirrored.position.set(-2, 0, 0);
    mirrored.scale.set(-1, 1, 1.5);
    root.add(dome, mirrored);
    root.updateMatrixWorld(true);
    const domeTris = triangles(dome);
    const expected = [...domeTris, ...triangles(mirrored)];

    const batch = mergeStaticMeshes(root);
    expect(batch.meshes).toHaveLength(1);
    const merged = batch.meshes[0];
    const got = triangles(merged);
    expect(got).toHaveLength(expected.length);
    let err = 0;
    got.forEach((t, i) => {
      const order = i < domeTris.length ? [0, 1, 2] : [0, 2, 1]; // the mirrored piece swaps two corners
      order.forEach((k, j) => {
        err = Math.max(err, t.p[j].distanceTo(expected[i].p[k]), t.n[j].distanceTo(expected[i].n[k]));
      });
      // Winding agrees with the outward normals in world space, so FrontSide still shows the outside.
      const face = new THREE.Vector3().subVectors(t.p[1], t.p[0]).cross(new THREE.Vector3().subVectors(t.p[2], t.p[0]));
      if (face.lengthSq() > 1e-12) expect(face.dot(t.n[0])).toBeGreaterThan(0);
    });
    expect(err).toBeLessThan(1e-4);
    const normals = merged.geometry.attributes.normal;
    for (let i = 0; i < normals.count; i++) expect(new THREE.Vector3().fromBufferAttribute(normals, i).length()).toBeCloseTo(1, 5);
  });

  it('splits material-array walls per face group and merges the faces by material', () => {
    const inner = matte('#c0392b');
    const outer = matte('#e0e0e0');
    const top = matte('#555555');
    // roomFaces order: +X, -X, +Y, -Y, +Z, -Z
    const wallA = box([outer, outer, top, top, inner, outer], [0, 1.5, 0], [4, 3, 0.2]);
    const wallB = box([inner, outer, top, top, outer, outer], [2, 1.5, 2], [0.2, 3, 4]);
    const root = new THREE.Group();
    root.add(wallA, wallB);
    expect(draws(root)).toBe(12);

    const batch = mergeStaticMeshes(root);
    expect(draws(root)).toBe(3);
    expect(wallA.visible).toBe(false);
    const by = new Map(batch.meshes.map((m) => [m.material as THREE.Material, m.geometry]));
    expect(by.get(inner)!.index!.count).toBe(2 * 6); // two faces of two triangles
    expect(by.get(outer)!.index!.count).toBe(6 * 6);
    expect(by.get(top)!.index!.count).toBe(4 * 6);
    expect(by.get(inner)!.attributes.position.count).toBe(8); // only the corners those faces use

    // A lone wall still drops to one draw per material; one whose faces share nothing stays whole.
    const solo = new THREE.Group();
    solo.add(box([outer, outer, top, top, inner, outer]));
    mergeStaticMeshes(solo);
    expect(draws(solo)).toBe(3);
    const unique = new THREE.Group();
    const odd = box([matte(), matte(), matte(), matte(), matte(), matte()]);
    unique.add(odd);
    expect(mergeStaticMeshes(unique).meshes).toHaveLength(0);
    expect(odd.visible).toBe(true);
  });

  it('merges non-indexed extrusions and polyhedra with indexed boxes, and uv-less rocks with textured parts', () => {
    const cobalt = matte('#1f4fa8');
    const shape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(2, 0), new THREE.Vector2(2, 3), new THREE.Vector2(1, 4), new THREE.Vector2(0, 3)]);
    const gable = new THREE.ExtrudeGeometry(shape, { depth: 0.2, bevelEnabled: false });
    const stone = new THREE.DodecahedronGeometry(0.5);
    // Like Boulders.rockGeometry: welded (indexed), no uv.
    const ico = new THREE.IcosahedronGeometry(0.6, 1);
    ico.deleteAttribute('uv');
    ico.deleteAttribute('normal');
    const rock = mergeVertices(ico);
    rock.computeVertexNormals();
    expect(gable.index).toBeNull();
    expect(stone.index).toBeNull();
    expect(rock.index).not.toBeNull();
    expect(rock.attributes.uv).toBeUndefined();
    const root = new THREE.Group();
    const parts = [new THREE.Mesh(gable, [cobalt, cobalt]), new THREE.Mesh(stone, cobalt), box(cobalt, [3, 0, 0]), new THREE.Mesh(rock, cobalt)];
    parts.forEach((m, i) => {
      m.castShadow = m.receiveShadow = true;
      m.position.x += i * 4;
      root.add(m);
    });
    const indices = (g: THREE.BufferGeometry) => (g.index ? g.index.count : g.attributes.position.count);
    const errors = vi.spyOn(console, 'error');

    const batch = mergeStaticMeshes(root);
    expect(errors).not.toHaveBeenCalled();
    expect(batch.meshes).toHaveLength(1);
    const g = batch.meshes[0].geometry;
    expect(g.index!.count).toBe(parts.reduce((sum, m) => sum + indices(m.geometry), 0));
    expect(g.attributes.uv.count).toBe(g.attributes.position.count);
    const uv = g.attributes.uv.array;
    expect(Array.from(uv.slice(uv.length - rock.attributes.position.count * 2)).every((v) => v === 0)).toBe(true);
  });

  it('keeps vertex-coloured and interleaved geometry in batches whose layout matches', () => {
    const shared = matte();
    const tinted = (color: THREE.BufferAttribute) => {
      const mesh = box(shared);
      mesh.geometry.setAttribute('color', color);
      return mesh;
    };
    const floats = (v: number) => new THREE.Float32BufferAttribute(new Array(24 * 3).fill(v), 3);
    const bytes = () => new THREE.Uint8BufferAttribute(new Array(24 * 3).fill(128), 3, true);
    // A quad whose position, normal and colour live in one interleaved buffer.
    const data = new THREE.InterleavedBuffer(new Float32Array([
      0, 0, 0, 0, 0, 1, 0.1, 0.2, 0.3, 1, 0, 0, 0, 0, 1, 0.4, 0.5, 0.6, 1, 1, 0, 0, 0, 1, 0.7, 0.8, 0.9, 0, 1, 0, 0, 0, 1, 1, 1, 1,
    ]), 9);
    const quad = new THREE.BufferGeometry();
    quad.setAttribute('position', new THREE.InterleavedBufferAttribute(data, 3, 0));
    quad.setAttribute('normal', new THREE.InterleavedBufferAttribute(data, 3, 3));
    quad.setAttribute('color', new THREE.InterleavedBufferAttribute(data, 3, 6));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    const root = new THREE.Group();
    const plain = [box(shared), box(shared)];
    const coloured = [tinted(floats(0.5)), tinted(floats(0.25))];
    const packed = [tinted(bytes()), tinted(bytes())];
    const interleaved = new THREE.Mesh(quad, shared);
    interleaved.castShadow = interleaved.receiveShadow = true;
    root.add(...plain, ...coloured, ...packed, interleaved);
    const errors = vi.spyOn(console, 'error');

    const batch = mergeStaticMeshes(root);
    expect(errors).not.toHaveBeenCalled();
    expect(batch.meshes).toHaveLength(3); // plain, float colour (+ interleaved quad), normalized byte colour
    const withFloat = batch.meshes.find((m) => m.geometry.attributes.color?.array instanceof Float32Array)!;
    expect(withFloat.geometry.attributes.position.count).toBe(24 * 2 + 4);
    expect(Array.from(withFloat.geometry.attributes.color.array.slice(-12))).toEqual(Array.from(new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1, 1])));
    const withBytes = batch.meshes.find((m) => m.geometry.attributes.color?.array instanceof Uint8Array)!;
    expect(withBytes.geometry.attributes.color.normalized).toBe(true);
    expect(batch.meshes.some((m) => !m.geometry.attributes.color)).toBe(true);
  });

  it('leaves transparent, custom-shader, noBatch, instanced, unculled, ordered, morphing, parent and hidden meshes alone', () => {
    const shared = matte();
    const glass = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.2, depthWrite: false });
    const custom = matte();
    custom.onBeforeCompile = () => {};
    const shader = new THREE.ShaderMaterial();
    const a = box(shared);
    const b = box(shared);
    const dynamic = new THREE.Group();
    dynamic.userData.noBatch = true;
    dynamic.add(box(shared), box(shared));
    const hidden = new THREE.Group();
    hidden.visible = false;
    hidden.add(box(shared), box(shared));
    const layered = new THREE.Group();
    layered.renderOrder = 1;
    layered.add(box(shared), box(shared));
    const pinned = box(shared);
    pinned.userData.noBatch = true;
    const instanced = new THREE.InstancedMesh(new THREE.BoxGeometry(), shared, 4);
    instanced.castShadow = instanced.receiveShadow = true;
    const unculled = box(shared);
    unculled.frustumCulled = false;
    const ordered = box(shared);
    ordered.renderOrder = 2;
    const morphing = box(shared);
    morphing.geometry.morphAttributes.position = [morphing.geometry.attributes.position.clone()];
    const parent = box(shared);
    parent.add(new THREE.PointLight());
    const light = new THREE.PointLight();
    const points = new THREE.Points(new THREE.BoxGeometry(), new THREE.PointsMaterial());
    const left = [box(glass), box(glass), box(custom), box(custom), box(shader), box(shader), pinned, instanced, unculled, ordered, morphing, parent, points, light];
    const root = new THREE.Group();
    root.add(a, b, dynamic, hidden, layered, ...left);

    const batch = mergeStaticMeshes(root);
    expect(ids(batch.sources)).toEqual(ids([a, b]));
    for (const o of [...left, ...dynamic.children, ...hidden.children, ...layered.children]) {
      expect(o.visible).toBe(true);
      expect(o.matrixAutoUpdate).toBe(true);
    }
    expect(hidden.visible).toBe(false);
    expect(parent.children[0].parent).toBe(parent);
    expect(light.parent).toBe(root);
  });

  it('hides what it merged and restore() undoes it exactly once', () => {
    const shared = matte();
    const a = box(shared, [0, 0, 0]);
    const b = box(shared, [2, 0, 0]);
    const c = box(shared, [4, 0, 0]);
    c.matrixAutoUpdate = false; // a source whose matrix is managed by hand keeps that
    c.updateMatrix();
    const root = new THREE.Group();
    root.add(a, b, c);
    const batch = mergeStaticMeshes(root);
    expect(ids(batch.sources)).toEqual(ids([a, b, c]));
    for (const s of batch.sources) {
      expect(s.visible).toBe(false);
      expect(s.matrixAutoUpdate).toBe(false);
    }
    const disposed = vi.fn();
    for (const m of batch.meshes) m.geometry.addEventListener('dispose', disposed);

    batch.restore();
    expect(ids(root.children)).toEqual(ids([a, b, c]));
    expect(disposed).toHaveBeenCalledTimes(1);
    expect([a.visible, b.visible, c.visible]).toEqual([true, true, true]);
    expect([a.matrixAutoUpdate, b.matrixAutoUpdate, c.matrixAutoUpdate]).toEqual([true, true, false]);
    batch.restore();
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(root.children).toHaveLength(3);
    expect(batch.check()).toBeNull();
    // A StrictMode-style remount merges the same way again.
    const again = mergeStaticMeshes(root);
    expect(ids(again.sources)).toEqual(ids([a, b, c]));
    again.restore();
    expect(root.children).toHaveLength(3);
  });

  it('never disposes or edits source geometries and materials, shared module-level ones included', () => {
    const bulbGeo = new THREE.SphereGeometry(0.19, 8, 6); // like common.tsx's shared cageGeo + wireframe cageMat
    const cageMat = new THREE.MeshStandardMaterial({ wireframe: true });
    const iron = matte('#1b1c1f');
    const root = new THREE.Group();
    const sources: THREE.Mesh[] = [];
    for (let i = 0; i < 4; i++) {
      const bulb = new THREE.Group();
      bulb.position.set(i, 2, 0);
      bulb.scale.setScalar(0.55 + i * 0.3);
      const cage = new THREE.Mesh(bulbGeo, cageMat);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.08, 12), iron);
      cap.position.y = 0.2;
      bulb.add(cage, cap);
      root.add(bulb);
      sources.push(cage, cap);
    }
    const before = Array.from(bulbGeo.attributes.position.array);
    const disposed = vi.fn();
    for (const m of sources) {
      m.geometry.addEventListener('dispose', disposed);
      (m.material as THREE.Material).addEventListener('dispose', disposed);
    }

    const batch = mergeStaticMeshes(root);
    const wire = batch.meshes.find((m) => m.material === cageMat)!;
    expect(wire.geometry.index!.count).toBe(4 * bulbGeo.index!.count);
    expect(cageMat.wireframe).toBe(true);
    batch.restore();
    batch.restore();
    expect(disposed).not.toHaveBeenCalled();
    expect(Array.from(bulbGeo.attributes.position.array)).toEqual(before);
    expect(bulbGeo.groups).toHaveLength(0);
  });

  it('draws only what three would draw: draw ranges and groups without a material', () => {
    const shared = matte();
    const a = box(shared);
    a.geometry.setDrawRange(0, 12); // two faces
    const b = box(shared);
    const c = box([shared, shared]); // groups 2-5 have no material, so three skips them
    const root = new THREE.Group();
    root.add(a, b, c);
    const batch = mergeStaticMeshes(root);
    expect(batch.meshes).toHaveLength(1);
    expect(batch.meshes[0].geometry.index!.count).toBe(12 + 36 + 12);
  });

  it('keys batches on shadow flags and keepDetail, and never re-merges an inner batch', () => {
    const shared = matte();
    const root = new THREE.Group();
    const flat = [box(shared), box(shared)];
    flat.forEach((m) => (m.castShadow = false));
    const kept = [box(shared), box(shared)];
    kept.forEach((m) => (m.userData.keepDetail = true));
    root.add(box(shared), box(shared), ...flat, ...kept);
    const batch = mergeStaticMeshes(root);
    const keys = batch.meshes.map((m) => `${+m.castShadow}${+m.receiveShadow}${m.userData.keepDetail ? 1 : 0}`);
    expect(keys.sort()).toEqual(['010', '110', '111']);

    // Children's frames run first, so an inner batch merges before the outer one sees it.
    const outer = new THREE.Group();
    const inner = new THREE.Group();
    inner.add(box(shared), box(shared));
    outer.add(inner, box(shared), box(shared));
    const innerBatch = mergeStaticMeshes(inner);
    const outerBatch = mergeStaticMeshes(outer);
    expect(outerBatch.sources).toHaveLength(2);
    expect(outerBatch.sources.some((s) => innerBatch.meshes.includes(s))).toBe(false);
    expect(draws(outer)).toBe(2);
  });

  it('check() names a source that moved, reappeared, was hidden, removed or changed, but not a rigidly moved batch', () => {
    const shared = matte();
    const other = matte();
    const root = new THREE.Group();
    const holder = new THREE.Group();
    holder.position.set(0, 1, 0);
    const lintel = box(shared, [0, 0, 0]);
    lintel.name = 'lintel';
    const post = box(shared, [2, 0, 0]);
    holder.add(lintel);
    root.add(holder, post);
    new THREE.Scene().add(root);
    const batch = mergeStaticMeshes(root);
    expect(batch.check()).toBeNull();
    root.position.set(4, 0, -2); // the whole batch moving as one (a rigid sub-batch) is fine
    root.rotation.y = 1;
    expect(batch.check()).toBeNull();

    const cases: Array<[() => void, () => void, RegExp]> = [
      [() => (lintel.position.x = 0.5), () => (lintel.position.x = 0), /moved/],
      [() => (holder.rotation.z = 0.3), () => (holder.rotation.z = 0), /moved/],
      [() => (lintel.visible = true), () => (lintel.visible = false), /shown again/],
      [() => (holder.visible = false), () => (holder.visible = true), /hidden by a parent/],
      [() => (lintel.material = other), () => (lintel.material = shared), /material/],
      [() => (lintel.castShadow = false), () => (lintel.castShadow = true), /shadow/],
    ];
    for (const [change, undo, pattern] of cases) {
      change();
      const message = batch.check();
      expect(message).toMatch(pattern);
      expect(message).toContain('lintel');
      expect(message).toContain('(BoxGeometry)');
      undo();
      expect(batch.check()).toBeNull();
    }
    post.geometry.attributes.position.needsUpdate = true; // edited in place after the bake
    expect(batch.check()).toMatch(/geometry/);
    holder.remove(lintel);
    expect(batch.check()).toMatch(/lintel.*was removed/);
  });
});

describe('<StaticBatch>', () => {
  it('merges once on the first frame after mount, never on re-render, again after an effect re-run, and restores on unmount', async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    // A headless root: a stub renderer and manual frames are enough to drive useEffect/useFrame in Node
    // (<Canvas> normally registers the THREE catalogue).
    extend({ Group: THREE.Group, Mesh: THREE.Mesh, BoxGeometry: THREE.BoxGeometry });
    const canvas = { width: 800, height: 600, style: {}, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
    const gl = { render() {}, setSize() {}, setPixelRatio() {}, shadowMap: { enabled: false } } as unknown as THREE.WebGLRenderer;
    let state: RootState | null = null;
    const root = createRoot(canvas);
    await root.configure({ gl, frameloop: 'never', dpr: 1, size: { width: 800, height: 600, top: 0, left: 0 }, onCreated: (s) => void (state = s) });
    const shared = matte();
    // <Activity> hidden/visible re-runs the effects of the same instance, the way StrictMode's simulated unmount does.
    const site = (x: number, mode: 'visible' | 'hidden' = 'visible'): ReactNode => createElement(StrictMode, null, createElement(Activity, {
      mode,
      children: createElement(StaticBatch, { name: 'site', position: [x, 0, 0] },
        [0, 1, 2].map((i) => createElement('mesh', { key: i, position: [i * 2, 0, 0], material: shared }, createElement('boxGeometry')))),
    }));
    const batches = (g: THREE.Object3D) => g.children.filter((c) => c.name === 'static-batch');

    await act(async () => void root.render(site(0)));
    const group = state!.scene.getObjectByName('site')!;
    const sources = [...group.children];
    expect(sources).toHaveLength(3);
    expect(batches(group)).toHaveLength(0); // nothing happens before the first frame
    act(() => advance(1));
    const merged = batches(group);
    expect(merged).toHaveLength(1);
    expect(sources.every((m) => !m.visible)).toBe(true);

    await act(async () => void root.render(site(5))); // a re-render (here moving the whole batch) never re-merges
    act(() => advance(2));
    expect(group.position.x).toBe(5);
    expect(ids(batches(group))).toEqual(ids(merged));

    await act(async () => void root.render(site(5, 'hidden')));
    expect(batches(group)).toHaveLength(0);
    expect(sources.every((m) => m.visible)).toBe(true);
    await act(async () => void root.render(site(5)));
    act(() => advance(3));
    expect(batches(group)).toHaveLength(1);
    expect(sources.every((m) => !m.visible)).toBe(true);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    act(() => advance(6));
    expect(warn).not.toHaveBeenCalled();
    sources[1].position.y = 1; // a dynamic part wrapped by mistake
    act(() => advance(9));
    act(() => advance(12));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/site\/Mesh\[1\] \(BoxGeometry\).*moved/);

    const last = batches(group)[0];
    await act(async () => void root.unmount());
    expect(last.parent).toBeNull();
    expect(sources.every((m) => m.visible)).toBe(true);
  });
});
