import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { MAX_ANIM_DT, keepDetail, npcLodVisible, stepGait } from '../src/character/BigWalkAvatar';
import { HoseGeometry } from '../src/character/HoseGeometry';
import { cullState, installDetailCulling, pixelsPerUnit, updateCullState, type CullState } from '../src/core/detailCull';

// Pure helpers only. R3F has no ESM export map, so Node would load its CJS build and a second copy of three.
vi.mock('@react-three/fiber', () => ({ useFrame: () => undefined }));

const v =(x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Rig-space control points (shoulder or hip, elbow or knee, hand or foot) for the poses the avatar strikes. */
const POSES: Record<string, THREE.Vector3[]> = {
  stand: [v(-0.2, 0.62, 0.02), v(-0.27, 0.36, -0.1), v(-0.17, 0.075, -0.04)],
  stride: [v(0.2, 0.62, 0.02), v(0.27, 0.42, -0.26), v(0.17, 0.2, -0.38)],
  relaxed: [v(0.22, 1.5, 0), v(0.5, 1.23, 0.04), v(0.44, 0.96, -0.1)],
  reach: [v(0.22, 1.5, 0), v(0.615, 1.54, -1.22), v(0.77, 1.5, -2.44)],
  overhead: [v(-0.22, 1.5, 0), v(-0.4, 2.79, 0), v(-0.22, 4, 0)],
  side: [v(0.22, 1.5, 0), v(0.8, 1.5, 0), v(1.4, 1.5, 0)],
  kink: [v(0, 0, 0), v(0.3, -0.05, 0), v(0, -0.1, 0)],
};

/** HoseGeometry.update as it was before (getPointAt + getTangentAt, allocating): the reference output. */
function legacyHose(radius: number, endRadius: number, tubular = 14, radial = 8) {
  const curve = new THREE.CatmullRomCurve3([v(0, 0, 0), v(0, -0.5, 0), v(0, -1, 0)], false, 'centripetal');
  const n = tubular + 1;
  const pos = new Float32Array(n * (radial + 1) * 3);
  const nrm = new Float32Array(pos.length);
  const P = Array.from({ length: n }, () => new THREE.Vector3());
  const T = Array.from({ length: n }, () => new THREE.Vector3());
  const N = Array.from({ length: n }, () => new THREE.Vector3());
  const update = (control: THREE.Vector3[]) => {
    const pts = curve.points;
    while (pts.length < control.length) pts.push(new THREE.Vector3());
    pts.length = control.length;
    for (let i = 0; i < control.length; i++) pts[i].copy(control[i]);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      curve.getPointAt(t, P[i]);
      curve.getTangentAt(t, T[i]).normalize();
    }
    const ref = Math.abs(T[0].y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    N[0].crossVectors(T[0], ref).normalize();
    const axis = new THREE.Vector3();
    for (let i = 1; i < n; i++) {
      N[i].copy(N[i - 1]);
      axis.crossVectors(T[i - 1], T[i]);
      const len = axis.length();
      if (len > 1e-6) {
        axis.divideScalar(len);
        N[i].applyAxisAngle(axis, Math.acos(THREE.MathUtils.clamp(T[i - 1].dot(T[i]), -1, 1)));
      }
    }
    const binormal = new THREE.Vector3();
    const w = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      binormal.crossVectors(T[i], N[i]);
      const r = THREE.MathUtils.lerp(radius, endRadius, i / (n - 1));
      for (let j = 0; j <= radial; j++) {
        const a = (j / radial) * Math.PI * 2;
        const s = Math.sin(a);
        const c = -Math.cos(a);
        w.set(c * N[i].x + s * binormal.x, c * N[i].y + s * binormal.y, c * N[i].z + s * binormal.z);
        const k = (i * (radial + 1) + j) * 3;
        nrm[k] = w.x; nrm[k + 1] = w.y; nrm[k + 2] = w.z;
        pos[k] = P[i].x + r * w.x; pos[k + 1] = P[i].y + r * w.y; pos[k + 2] = P[i].z + r * w.z;
      }
    }
  };
  return { pos, nrm, update };
}

describe('hose geometry', () => {
  it('writes exactly what the allocating version wrote, pose after pose', () => {
    for (const [radius, end] of [[0.05, 0.044], [0.058, 0.05]]) {
      const hose = new HoseGeometry(radius, 14, 8, end);
      const ref = legacyHose(radius, end);
      // The first pose fixes the arc-length table (three caches it), as it always did.
      for (const pose of ['stand', 'stride', 'relaxed', 'reach', 'overhead', 'side', 'kink', 'stand']) {
        hose.update(POSES[pose]);
        ref.update(POSES[pose]);
        expect(hose.getAttribute('position').array, pose).toEqual(ref.pos);
        expect(hose.getAttribute('normal').array, pose).toEqual(ref.nrm);
      }
    }
  });

  it('keeps a bounding sphere around every vertex as the limb moves', () => {
    const hose = new HoseGeometry(0.05, 14, 8, 0.044);
    for (const [name, pose] of Object.entries(POSES)) {
      hose.update(pose);
      const s = hose.boundingSphere!;
      const p = hose.getAttribute('position');
      let worst = -Infinity;
      for (let i = 0; i < p.count; i++) worst = Math.max(worst, s.center.distanceTo(v(p.getX(i), p.getY(i), p.getZ(i))) - s.radius);
      expect(worst, name).toBeLessThan(1e-6);
      // Tight: no wider than half the chord between the ends plus the bend and the tube.
      expect(s.radius, name).toBeLessThan(pose[0].distanceTo(pose[2]) / 2 + 0.6);
    }
    // A hand 2.5 m overhead lies outside the old fixed 3 m sphere round the feet; the new one follows it.
    hose.update(POSES.overhead);
    expect(hose.boundingSphere!.center.y).toBeGreaterThan(2.5);
    expect(hose.boundingSphere!.containsPoint(v(-0.22, 4, 0))).toBe(true);
  });

  it('is frustum culled by its own bounds: drawn in view, skipped out of it', () => {
    const rig = new THREE.Group();
    const leg = new THREE.Mesh(new HoseGeometry(0.058, 14, 8, 0.05), new THREE.MeshStandardMaterial());
    rig.add(leg);
    (leg.geometry as HoseGeometry).update(POSES.stride);
    rig.position.set(40, 0, -30);
    rig.updateMatrixWorld();
    const frustum = (yaw: number) => {
      const cam = new THREE.PerspectiveCamera(64, 16 / 9, 0.06, 2000);
      cam.position.set(40, 1.6, -20);
      cam.rotation.set(0, yaw, 0);
      cam.updateMatrixWorld();
      return new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    };
    expect(frustum(0).intersectsObject(leg)).toBe(true); // looking at it from 10 m
    expect(frustum(Math.PI).intersectsObject(leg)).toBe(false); // turned away
  });

  it('allocates nothing per update once three has its arc-length table', () => {
    const hose = new HoseGeometry(0.058, 14, 8, 0.05);
    hose.update(POSES.stand);
    const getPoint = vi.spyOn(THREE.CatmullRomCurve3.prototype, 'getPoint');
    const getTangent = vi.spyOn(THREE.Curve.prototype, 'getTangent');
    try {
      hose.update(POSES.stride);
      expect(getPoint).toHaveBeenCalledTimes(15 * 3); // point and both tangent samples per ring
      expect(getPoint.mock.calls.every((c) => c[1] instanceof THREE.Vector3)).toBe(true); // always into a target
      expect(getTangent).not.toHaveBeenCalled(); // three's own allocates two vectors per call
    } finally {
      getPoint.mockRestore();
      getTangent.mockRestore();
    }
  });
});

/** A view from the origin looking down -Z, as in detail-culling.test.ts. */
function view(height: number, fov: number, extra: Partial<CullState> = {}): CullState {
  return { enabled: true, camX: 0, camY: 0, camZ: 0, fwdX: 0, fwdY: 0, fwdZ: -1, pxPerUnit: pixelsPerUnit(height, fov), fogDensity: 0, lens: false, near: 0.06, ...extra };
}
const DAY_MEDIUM = 0.00462; // FogExp2 density by day on Medium (0.0042 x 1.1)
const DAY_LENS = 0.0042; // any lens draws fog at x1.0

describe('NPC LOD', () => {
  it('shows every NPC until detail culling has had a frame', () => {
    const off = { ...view(768, 64), enabled: false };
    expect(npcLodVisible(0, 0, -5000, true, off)).toBe(true);
    expect(npcLodVisible(0, 0, -5000, false, off)).toBe(true);
    expect(cullState.enabled).toBe(false); // and the shared state starts that way
  });

  it('hides a figure under 10 CSS px and brings it back only over 12', () => {
    const s = view(768, 64); // a 2.3 m figure is 10 px at 141 m and 12 px at 118 m
    expect(npcLodVisible(0, 1.2, -100, true, s)).toBe(true);
    expect(npcLodVisible(0, 1.2, -100, false, s)).toBe(true);
    expect(npcLodVisible(0, 1.2, -130, true, s)).toBe(true); // 10.9 px: inside the band, stays as it was
    expect(npcLodVisible(0, 1.2, -130, false, s)).toBe(false);
    expect(npcLodVisible(0, 1.2, -150, true, s)).toBe(false);
    expect(npcLodVisible(0, 1.2, -150, false, s)).toBe(false);
  });

  it('drops the 8 px HQ crowd seen from spawn, but not through binoculars or a telescope', () => {
    expect(npcLodVisible(0, 1.2, -246, true, view(1080, 64, { fogDensity: DAY_MEDIUM }))).toBe(false);
    expect(npcLodVisible(0, 1.2, -246, false, view(1080, 20, { fogDensity: DAY_LENS, lens: true }))).toBe(true); // 29 px
    expect(npcLodVisible(0, 1.2, -246, false, view(768, 22, { fogDensity: DAY_LENS, lens: true }))).toBe(true); // 18 px
    expect(npcLodVisible(0, 1.2, -246, false, view(390, 9, { fogDensity: DAY_LENS, lens: true }))).toBe(true); // phone, 23 px
  });

  it('hides a figure the fog has erased even when a 9 deg scope makes it big', () => {
    const scope = view(768, 9, { fogDensity: DAY_LENS, lens: true }); // > 20 px out to 500 m
    expect(npcLodVisible(0, 1.2, -500, true, scope)).toBe(false); // 1.2 % of it left
    expect(npcLodVisible(0, 1.2, -460, true, scope)).toBe(true); // 2.4 %: inside the band
    expect(npcLodVisible(0, 1.2, -460, false, scope)).toBe(false);
    expect(npcLodVisible(0, 1.2, -400, false, scope)).toBe(true); // 6 %
  });

  it('sizes by view depth, so a figure near the edge of the view is not dropped early', () => {
    // 45 deg off-axis: 170 m away but only 120 m deep, where the projection makes it 11.8 px tall.
    expect(npcLodVisible(-120, 1.2, -120, true, view(768, 64))).toBe(true);
  });

  it('keeps NPCs beside or behind the eye whose shadows can reach the view, and drops far ones', () => {
    const s = view(768, 64, { fogDensity: DAY_MEDIUM });
    expect(npcLodVisible(0, 1.2, 5, false, s)).toBe(true);
    expect(npcLodVisible(30, 1.2, 0, false, s)).toBe(true);
    expect(npcLodVisible(0, 1.2, 300, true, s)).toBe(false); // as small as it will look after a turn
  });
});

describe('player avatars keep their detail', () => {
  it('marks every mesh of a rig, however deep, and skips an unmounted part', () => {
    const rig = new THREE.Group();
    const hand = new THREE.Mesh();
    const eye = new THREE.Group();
    const pupil = new THREE.Mesh();
    eye.add(new THREE.Group().add(pupil));
    rig.add(hand, eye);
    keepDetail(rig);
    keepDetail(null);
    expect(hand.userData.keepDetail).toBe(true);
    expect(pupil.userData.keepDetail).toBe(true);
  });

  it('lets a far player finger through the detail culling that drops an unmarked one', () => {
    installDetailCulling();
    const cam = new THREE.PerspectiveCamera(64, 16 / 9, 0.06, 2000);
    cam.updateMatrixWorld();
    const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const finger = (player: boolean) => {
      const rig = new THREE.Group();
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.1, 4, 8), new THREE.MeshStandardMaterial());
      rig.add(m);
      rig.position.set(0, 0, -150); // a third of a CSS px on a 768 px view
      rig.updateMatrixWorld();
      if (player) keepDetail(rig);
      return m;
    };
    updateCullState(cam, 768, null, false, null);
    try {
      expect(finger(false).intersectsFrustum(frustum)).toBe(false);
      expect(finger(true).intersectsFrustum(frustum)).toBe(true);
    } finally {
      cullState.enabled = false;
    }
  });
});

describe('animation step', () => {
  it('runs the walk cycle in real time down to 4 FPS', () => {
    const walk = (fps: number) => {
      const g = { phase: 0, stride: 0 };
      for (let i = 0; i < fps; i++) stepGait(g, Math.min(1 / fps, MAX_ANIM_DT), 4.4, true);
      return g;
    };
    const smooth = walk(60);
    for (const fps of [30, 10, 5, 4]) {
      const g = walk(fps);
      expect(g.phase, `${fps} FPS`).toBeCloseTo(smooth.phase, 9);
      expect(g.stride, `${fps} FPS`).toBeCloseTo(1, 3);
    }
    // A longer stall is clamped: the legs never spin through a hitch.
    expect(MAX_ANIM_DT).toBe(0.25);
  });

  it('settles on a stance without overshooting at any frame rate', () => {
    for (const dt of [1 / 60, 0.1, MAX_ANIM_DT]) {
      const g = { phase: 2, stride: 0.6 };
      let last = g.phase;
      for (let t = 0; t < 2; t += dt) {
        stepGait(g, dt, 0, false);
        expect(g.phase).toBeGreaterThanOrEqual(last);
        expect(g.phase).toBeLessThanOrEqual(Math.PI);
        expect(g.stride).toBeGreaterThanOrEqual(0);
        last = g.phase;
      }
      expect(g.phase).toBeCloseTo(Math.PI, 3);
      expect(g.stride).toBeCloseTo(0, 3);
    }
  });
});
