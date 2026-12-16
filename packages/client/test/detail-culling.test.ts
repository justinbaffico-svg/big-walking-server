import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { aimVector, createIslandSim } from '@bigwalk/shared';
import { readableInk } from '../src/world/materials';
import {
  cullState, detailVisible, installDetailCulling, isFoggedMaterial, isSignalMaterial, lensTargetFov, pixelsPerUnit,
  updateCullState, type CullState,
} from '../src/core/detailCull';

const threeTest = THREE.Mesh.prototype.intersectsFrustum;
const DAY_MEDIUM = 0.00462; // FogExp2 density by day on Medium (0.0042 x 1.1)
const plain = () => new THREE.MeshStandardMaterial({ color: '#8a7a52' });
const led = () => new THREE.MeshStandardMaterial({ color: '#300', emissive: '#ff2020', emissiveIntensity: 2 });

function lookFrom(fov: number, from: [number, number, number], at: [number, number, number]) {
  const cam = new THREE.PerspectiveCamera(fov, 16 / 9, 0.06, 2000);
  cam.position.set(...from);
  cam.lookAt(...at);
  cam.updateMatrixWorld();
  return cam;
}
function frustumOf(cam: THREE.Camera) {
  cam.updateMatrixWorld();
  return new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
}
function meshAt(geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.updateMatrixWorld();
  return m;
}
/** A pure-test view from the origin looking down -Z. */
function view(height: number, fov: number, extra: Partial<CullState> = {}): CullState {
  return { enabled: true, camX: 0, camY: 0, camZ: 0, fwdX: 0, fwdY: 0, fwdZ: -1, pxPerUnit: pixelsPerUnit(height, fov), fogDensity: 0, lens: false, near: 0.06, ...extra };
}

describe('detail culling state', () => {
  it('starts disabled and its untouched values cull nothing', () => {
    expect(cullState.enabled).toBe(false);
    expect(detailVisible(0, -50, -1500, 0.001, plain())).toBe(true);
  });

  it('fills from the render camera along the shared aim basis', () => {
    const cam = new THREE.PerspectiveCamera(64, 16 / 9, 0.06, 2000);
    const yaw = 0.7, pitch = -0.3;
    cam.position.set(3, 4, 5);
    cam.rotation.order = 'YXZ';
    cam.rotation.set(pitch, yaw, 0); // as CameraRig does
    const s: CullState = { ...cullState };
    updateCullState(cam, 768, new THREE.FogExp2('#fff', 0.006), false, null, s);
    const aim = aimVector(yaw, pitch);
    expect(s.enabled).toBe(true);
    expect([s.camX, s.camY, s.camZ]).toEqual([3, 4, 5]);
    expect(s.fwdX).toBeCloseTo(aim.x, 9);
    expect(s.fwdY).toBeCloseTo(aim.y, 9);
    expect(s.fwdZ).toBeCloseTo(aim.z, 9);
    expect(s.pxPerUnit).toBeCloseTo(384 / Math.tan(32 * Math.PI / 180), 9);
    expect(s.fogDensity).toBe(0.006);
    expect(s.near).toBe(0.06);
    expect(s.lens).toBe(false);
    expect(cullState.enabled).toBe(false); // only `s` was written
  });

  it('uses the lens target fov before the ease completes, never a wider one', () => {
    const cam = new THREE.PerspectiveCamera(64, 16 / 9, 0.06, 2000);
    const s: CullState = { ...cullState };
    updateCullState(cam, 390, null, true, 22, s);
    expect(s.pxPerUnit).toBeCloseTo(pixelsPerUnit(390, 22), 9);
    expect(s.lens).toBe(true);
    expect(s.fogDensity).toBe(0);
    cam.fov = 15;
    cam.updateProjectionMatrix();
    updateCullState(cam, 390, new THREE.Fog('#fff', 1, 100), true, 22, s);
    expect(s.pxPerUnit).toBeCloseTo(pixelsPerUnit(390, 15), 9);
    expect(s.fogDensity).toBe(0); // linear fog is never culled against
  });

  it('switches off without a perspective camera or a canvas height', () => {
    const s: CullState = { ...cullState, enabled: true };
    updateCullState(new THREE.OrthographicCamera(), 390, null, false, null, s);
    expect(s.enabled).toBe(false);
    s.enabled = true;
    updateCullState(new THREE.PerspectiveCamera(64), 0, null, false, null, s);
    expect(s.enabled).toBe(false);
  });

  it('mirrors CameraRig lens fovs: binoculars 20, telescopes their own fov ?? 9', () => {
    const sim = createIslandSim({ puzzles: ['04-cave-telescope-box', '09-mountain-pose-telescopes', '12-seaside-elevator'], scatter: false });
    const lens = (scope: boolean, zoom: boolean, scopeId = '') => lensTargetFov({ camera: { scope, zoom, scopeId }, sim });
    expect(lens(false, false)).toBeNull();
    expect(lens(false, true)).toBe(20);
    expect(lens(true, false, 'p04:scope')).toBe(9);
    expect(lens(true, false, 'p09:scope:0')).toBe(22);
    expect(lens(true, false, 'p12:scope')).toBe(9);
    expect(lens(true, false, 'gone')).toBeNull(); // CameraRig keeps the base fov then
  });
});

describe('materials', () => {
  it('treats unlit, untonemapped and glowing materials as signals', () => {
    expect(isSignalMaterial(new THREE.MeshBasicMaterial())).toBe(true);
    expect(isSignalMaterial(new THREE.MeshLambertMaterial({ toneMapped: false }))).toBe(true);
    expect(isSignalMaterial(led())).toBe(true);
    expect(isSignalMaterial(plain())).toBe(false);
    expect(isSignalMaterial(new THREE.MeshStandardMaterial({ emissive: '#ff2020', emissiveIntensity: 0 }))).toBe(false);
    expect(isSignalMaterial([plain(), new THREE.MeshBasicMaterial()])).toBe(true);
    expect(isSignalMaterial([plain(), new THREE.MeshPhongMaterial()])).toBe(false);
  });

  it('fog-culls only what three actually fogs', () => {
    expect(isFoggedMaterial(plain())).toBe(true);
    expect(isFoggedMaterial(new THREE.ShaderMaterial())).toBe(false); // sky, lighthouse beams
    expect(isFoggedMaterial(new THREE.MeshNormalMaterial())).toBe(false); // fog undefined: three never fogs it
    expect(isFoggedMaterial([plain(), new THREE.MeshBasicMaterial()])).toBe(true);
    expect(isFoggedMaterial([plain(), new THREE.ShaderMaterial()])).toBe(false);
  });
});

describe('detailVisible', () => {
  it('faint clue ink keeps the surface threshold, while bulbs stay visible as subpixel signals', () => {
    const ink = readableInk(new THREE.Texture());
    const s = view(768, 64, { pxPerUnit: 100 });
    expect(isSignalMaterial(ink)).toBe(false);
    expect(isSignalMaterial([plain(), ink])).toBe(false); // six-face tablet material arrays
    expect(isSignalMaterial([ink, led()])).toBe(true);
    expect(detailVisible(0, 0, -101.01, 1.01, ink, s)).toBe(true);
    expect(detailVisible(0, 0, -100.7, 0.7, ink, s)).toBe(false);
    expect(detailVisible(0, 0, -100.7, 0.7, led(), s)).toBe(true);
    expect(detailVisible(0, 0, -100.36, 0.36, led(), s)).toBe(true);
    expect(detailVisible(0, 0, -100.34, 0.34, led(), s)).toBe(false);
    // Through lenses both budgets still halve: ink .5 px, signal .175 px.
    const lens = { ...s, lens: true };
    expect(detailVisible(0, 0, -100.7, 0.7, ink, lens)).toBe(true);
    expect(detailVisible(0, 0, -100.4, 0.4, ink, lens)).toBe(false);
    expect(detailVisible(0, 0, -100.2, 0.2, led(), lens)).toBe(true);
    expect(detailVisible(0, 0, -100.17, 0.17, led(), lens)).toBe(false);
    ink.map!.dispose();
    ink.dispose();
  });

  it('halves both thresholds through a lens', () => {
    const s = view(768, 64, { pxPerUnit: 100 });
    expect(detailVisible(0, 0, -100.7, 0.7, plain(), s)).toBe(false); // 0.7 px
    expect(detailVisible(0, 0, -100.7, 0.7, plain(), { ...s, lens: true })).toBe(true);
    expect(detailVisible(0, 0, -100.4, 0.4, led(), s)).toBe(true); // 0.4 px signal
    expect(detailVisible(0, 0, -100.2, 0.2, led(), s)).toBe(false); // 0.2 px signal
    expect(detailVisible(0, 0, -100.2, 0.2, led(), { ...s, lens: true })).toBe(true);
  });

  it('keeps anything reaching the near plane: camera inside, or behind the eye (shadow casters)', () => {
    const s = view(768, 64);
    expect(detailVisible(0, 0, 0, 2, plain(), s)).toBe(true);
    expect(detailVisible(0, 0, -0.05, 0.02, plain(), s)).toBe(true);
    expect(detailVisible(0, 0, 30, 0.01, plain(), { ...s, fogDensity: 1 })).toBe(true);
  });

  it('fog cuts off where the residual drops under 1/255 (~510 m by day on Medium)', () => {
    const s = view(768, 64, { fogDensity: DAY_MEDIUM });
    expect(detailVisible(0, -20, -505, 5, plain(), s)).toBe(true); // depth 500: 1.2/255 left
    expect(detailVisible(0, -20, -525, 5, plain(), s)).toBe(false); // depth 520: 0.8/255
    expect(detailVisible(0, -20, -1500, 5, plain(), { ...s, fogDensity: 0 })).toBe(true);
  });

  it('keeps NaN bounds', () => {
    const s = view(768, 64, { fogDensity: DAY_MEDIUM });
    expect(detailVisible(0, 0, -100, NaN, plain(), s)).toBe(true);
    expect(detailVisible(NaN, 0, -100, 0.01, plain(), s)).toBe(true);
  });
});

describe('Mesh.intersectsFrustum hook', () => {
  beforeAll(() => installDetailCulling());
  afterAll(() => { cullState.enabled = false; });

  it('patches every Mesh kind once; a second install neither re-wraps nor runs three twice', () => {
    const patched = THREE.Mesh.prototype.intersectsFrustum;
    expect(patched).not.toBe(threeTest);
    expect(THREE.InstancedMesh.prototype.intersectsFrustum).toBe(patched);
    installDetailCulling();
    expect(THREE.Mesh.prototype.intersectsFrustum).toBe(patched);
    const cam = lookFrom(64, [0, 2, 0], [0, 2, -1]);
    updateCullState(cam, 768, null, false, null);
    const spy = vi.spyOn(THREE.Frustum.prototype, 'intersectsObject');
    meshAt(new THREE.SphereGeometry(1), plain(), 0, 2, -10).intersectsFrustum(frustumOf(cam));
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('keeps a 0.3 m prop at 150 m and drops it at 250 m (768 CSS px tall, 64 deg, day fog)', () => {
    const cam = lookFrom(64, [0, 2, 0], [0, 2, -1]);
    updateCullState(cam, 768, new THREE.FogExp2('#b4cfe6', DAY_MEDIUM), false, null);
    const f = frustumOf(cam);
    const prop = new THREE.SphereGeometry(0.3, 12, 8);
    expect(meshAt(prop, plain(), 0, 0.3, -150).intersectsFrustum(f)).toBe(true); // 1.23 px
    expect(meshAt(prop, plain(), 0, 0.3, -250).intersectsFrustum(f)).toBe(false); // 0.74 px
  });

  it('scales the radius by matrixWorld like three (largest axis, parents included)', () => {
    const cam = lookFrom(64, [0, 2, 0], [0, 2, -1]);
    updateCullState(cam, 768, null, false, null);
    const f = frustumOf(cam);
    const bead = new THREE.SphereGeometry(0.1, 12, 8);
    expect(meshAt(bead, plain(), 0, 0.3, -150).intersectsFrustum(f)).toBe(false); // 0.41 px
    const stretched = meshAt(bead, plain(), 0, 0.3, -150);
    stretched.scale.set(1, 3, 1);
    stretched.updateMatrixWorld();
    expect(stretched.intersectsFrustum(f)).toBe(true);
    const group = new THREE.Group();
    group.scale.setScalar(3);
    const child = new THREE.Mesh(bead, plain());
    child.position.set(0, 0.1, -50); // world (0, 0.3, -150), radius 0.3
    group.add(child);
    group.updateMatrixWorld();
    expect(child.intersectsFrustum(f)).toBe(true);
  });

  it('keeps a signal LED (r 0.07) through a 22 deg scope at 45 m on a 390 px phone', () => {
    const cam = lookFrom(64, [0, 2, 0], [0, 2, -1]); // first scope frame: fov still easing from 64
    const f = frustumOf(cam);
    const dot = new THREE.SphereGeometry(0.07, 8, 6);
    updateCullState(cam, 390, new THREE.FogExp2('#b4cfe6', 0.0042), true, 22);
    expect(meshAt(dot, led(), 0, 1.2, -45).intersectsFrustum(f)).toBe(true); // 1.56 px
    // By naked eye the same LED is 0.49 px: kept as a signal, a plain bead that size is dropped.
    updateCullState(cam, 390, new THREE.FogExp2('#b4cfe6', DAY_MEDIUM), false, null);
    expect(meshAt(dot, led(), 0, 1.2, -45).intersectsFrustum(f)).toBe(true);
    expect(meshAt(dot, plain(), 0, 1.2, -45).intersectsFrustum(f)).toBe(false);
  });

  it('keeps the 0.85 m weathervane through the 9 deg cliff scope at ~70 m', () => {
    // p04: from the cliff scope down to the cave roof, about 69 m away.
    const vane: [number, number, number] = [49.3, 4.8, 229.0];
    const cam = lookFrom(64, [88.8, 12, 172.6], vane);
    updateCullState(cam, 390, new THREE.FogExp2('#b4cfe6', 0.0042), true, 9);
    const disc = meshAt(new THREE.CircleGeometry(0.85, 24), plain(), ...vane);
    expect(disc.intersectsFrustum(frustumOf(cam))).toBe(true);
  });

  it('fog drops an object below the eye at 600 m by day, but not one topping the eye or an unfogged one', () => {
    const cam = lookFrom(64, [0, 30, 0], [0, 30, -1]);
    updateCullState(cam, 768, new THREE.FogExp2('#b4cfe6', DAY_MEDIUM), false, null);
    const f = frustumOf(cam);
    const block = new THREE.BoxGeometry(8, 8, 8); // radius 6.9, 7 px: size alone keeps it
    expect(meshAt(block, plain(), 0, 10, -600).intersectsFrustum(f)).toBe(false);
    expect(meshAt(new THREE.BoxGeometry(8, 40, 8), plain(), 0, 20, -600).intersectsFrustum(f)).toBe(true);
    expect(meshAt(block, new THREE.ShaderMaterial(), 0, 10, -600).intersectsFrustum(f)).toBe(true);
  });

  it('keeps the mesh the camera is inside, and shadow casters behind the player', () => {
    const cam = lookFrom(64, [0, 2, 0], [0, 2, -1]);
    updateCullState(cam, 768, new THREE.FogExp2('#b4cfe6', DAY_MEDIUM), false, null);
    expect(meshAt(new THREE.BoxGeometry(4, 4, 4), plain(), 0, 2, 0).intersectsFrustum(frustumOf(cam))).toBe(true);
    const sun = new THREE.OrthographicCamera(-48, 48, 48, -48, 1, 300);
    sun.position.set(40, 100, 40);
    sun.lookAt(0, 0, 0);
    const shadow = frustumOf(sun);
    const pebble = meshAt(new THREE.SphereGeometry(0.05, 8, 6), plain(), 0, 0.05, 30); // 30 m behind the eye
    expect(shadow.intersectsObject(pebble)).toBe(true);
    expect(pebble.intersectsFrustum(shadow)).toBe(true);
  });

  it('a failed frustum test stays false whatever the detail state', () => {
    const cam = lookFrom(64, [0, 2, 0], [0, 2, -1]);
    updateCullState(cam, 768, null, false, null);
    const f = frustumOf(cam);
    const behind = meshAt(new THREE.SphereGeometry(1), plain(), 0, 2, 10);
    expect(behind.intersectsFrustum(f)).toBe(false);
    behind.userData.keepDetail = true;
    expect(behind.intersectsFrustum(f)).toBe(false);
    cullState.enabled = false;
    expect(behind.intersectsFrustum(f)).toBe(false);
  });

  it('never culls while disabled, and honours userData.keepDetail', () => {
    const cam = lookFrom(64, [0, 2, 0], [0, 2, -1]);
    updateCullState(cam, 768, null, false, null);
    const f = frustumOf(cam);
    const crumb = meshAt(new THREE.SphereGeometry(0.05, 8, 6), plain(), 0, 2, -300);
    expect(crumb.intersectsFrustum(f)).toBe(false);
    cullState.enabled = false;
    expect(crumb.intersectsFrustum(f)).toBe(true);
    cullState.enabled = true;
    crumb.userData.keepDetail = true;
    expect(crumb.intersectsFrustum(f)).toBe(true);
  });

  it('uses an InstancedMesh\'s own bounding sphere, not its geometry\'s', () => {
    const cam = lookFrom(64, [0, 2, 0], [0, 2, -1]);
    updateCullState(cam, 768, null, false, null);
    const f = frustumOf(cam);
    const pip = new THREE.BoxGeometry(0.2, 0.2, 0.2); // radius 0.17: 0.36 px at 300 m
    expect(meshAt(pip, plain(), 0, 2, -300).intersectsFrustum(f)).toBe(false);
    const row = new THREE.InstancedMesh(pip, plain(), 2);
    row.setMatrixAt(0, new THREE.Matrix4().makeTranslation(-15, 0, 0));
    row.setMatrixAt(1, new THREE.Matrix4().makeTranslation(15, 0, 0));
    row.position.set(0, 2, -300);
    row.updateMatrixWorld();
    expect(row.intersectsFrustum(f)).toBe(true);
    expect(row.boundingSphere!.radius).toBeGreaterThan(15);
    const pile = new THREE.InstancedMesh(pip, plain(), 2); // both at the origin: as small as one pip
    pile.position.set(0, 2, -300);
    pile.updateMatrixWorld();
    expect(pile.intersectsFrustum(f)).toBe(false);
  });
});
