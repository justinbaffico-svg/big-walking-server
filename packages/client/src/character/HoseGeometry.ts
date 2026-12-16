import * as THREE from 'three';

// update() runs four times per avatar per frame, so its scratch vectors live here.
const _y = new THREE.Vector3(0, 1, 0);
const _x = new THREE.Vector3(1, 0, 0);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _binormal = new THREE.Vector3();

/**
 * Rubber-hose limb: a TubeGeometry along a CatmullRomCurve3 whose vertices are rewritten in place
 * every frame (no per-frame allocations). Parallel-transport frames keep the tube from twisting.
 * The bounding sphere follows the limb, so hoses are frustum culled like any mesh (main and shadow pass).
 */
export class HoseGeometry extends THREE.BufferGeometry {
  private curve = new THREE.CatmullRomCurve3([new THREE.Vector3(), new THREE.Vector3(0, -0.5, 0), new THREE.Vector3(0, -1, 0)], false, 'centripetal');
  private readonly rings: number;
  private readonly sides: number;
  /** sin and -cos of each side's angle round a ring, computed once. */
  private readonly ringSin: number[];
  private readonly ringCos: number[];
  private pos: Float32Array;
  private nrm: Float32Array;
  private pts: THREE.Vector3[];
  private tangents: THREE.Vector3[];
  private normals: THREE.Vector3[];

  constructor(readonly radius = 0.055, tubular = 14, radial = 8, readonly endRadius = radius) {
    super();
    this.rings = tubular + 1;
    this.sides = radial;
    const count = this.rings * (radial + 1);
    this.pos = new Float32Array(count * 3);
    this.nrm = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    const index: number[] = [];
    for (let i = 0; i < this.rings; i++) {
      for (let j = 0; j <= radial; j++) {
        const k = i * (radial + 1) + j;
        uv[k * 2] = i / tubular;
        uv[k * 2 + 1] = j / radial;
        if (i < tubular && j < radial) {
          const a = i * (radial + 1) + j;
          const b = (i + 1) * (radial + 1) + j;
          index.push(a, b, a + 1, b, b + 1, a + 1);
        }
      }
    }
    this.setIndex(index);
    this.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.setAttribute('normal', new THREE.BufferAttribute(this.nrm, 3).setUsage(THREE.DynamicDrawUsage));
    this.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.ringSin = Array.from({ length: radial + 1 }, (_, j) => Math.sin((j / radial) * Math.PI * 2));
    this.ringCos = Array.from({ length: radial + 1 }, (_, j) => -Math.cos((j / radial) * Math.PI * 2));
    this.pts = Array.from({ length: this.rings }, () => new THREE.Vector3());
    this.tangents = Array.from({ length: this.rings }, () => new THREE.Vector3());
    this.normals = Array.from({ length: this.rings }, () => new THREE.Vector3());
    // Placeholder until the first update() fits it to the limb.
    this.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 3);
  }

  /** Rebuilds the hose through the given control points (2+). */
  update(control: THREE.Vector3[]): void {
    const curve = this.curve;
    const pts = curve.points;
    while (pts.length < control.length) pts.push(new THREE.Vector3());
    pts.length = control.length;
    for (let i = 0; i < control.length; i++) pts[i].copy(control[i]);

    const n = this.rings;
    for (let i = 0; i < n; i++) {
      // getPointAt + getTangentAt without their garbage: one arc-length lookup, then Curve.getTangent's clamped
      // central difference into our own vectors (three's allocates two per call). Same arithmetic, same output.
      const t = curve.getUtoTmapping(i / (n - 1), 0); // a falsy distance maps u itself, as getPointAt does
      curve.getPoint(t, this.pts[i]);
      curve.getPoint(t - 0.0001 < 0 ? 0 : t - 0.0001, _a);
      curve.getPoint(t + 0.0001 > 1 ? 1 : t + 0.0001, _b);
      // Normalised twice, as getTangentAt() and our own normalize() did, so the result stays bit-identical.
      this.tangents[i].subVectors(_b, _a).normalize().normalize();
    }
    // Rig-space bounds that follow the limb: every vertex lies within the thicker end radius of a ring centre.
    const bounds = (this.boundingSphere ??= new THREE.Sphere()).setFromPoints(this.pts);
    bounds.radius += Math.max(this.radius, this.endRadius);

    // Initial normal: any vector perpendicular to the first tangent.
    const t0 = this.tangents[0];
    this.normals[0].crossVectors(t0, Math.abs(t0.y) < 0.9 ? _y : _x).normalize();
    for (let i = 1; i < n; i++) {
      this.normals[i].copy(this.normals[i - 1]);
      _axis.crossVectors(this.tangents[i - 1], this.tangents[i]);
      const len = _axis.length();
      if (len > 1e-6) {
        _axis.divideScalar(len);
        const ang = Math.acos(THREE.MathUtils.clamp(this.tangents[i - 1].dot(this.tangents[i]), -1, 1));
        this.normals[i].applyAxisAngle(_axis, ang);
      }
    }

    const sides = this.sides;
    for (let i = 0; i < n; i++) {
      const p = this.pts[i];
      const N = this.normals[i];
      const B = _binormal.crossVectors(this.tangents[i], N);
      const r = THREE.MathUtils.lerp(this.radius, this.endRadius, i / (n - 1));
      for (let j = 0; j <= sides; j++) {
        const s = this.ringSin[j];
        const c = this.ringCos[j];
        const vx = c * N.x + s * B.x;
        const vy = c * N.y + s * B.y;
        const vz = c * N.z + s * B.z;
        const k = (i * (sides + 1) + j) * 3;
        this.nrm[k] = vx;
        this.nrm[k + 1] = vy;
        this.nrm[k + 2] = vz;
        this.pos[k] = p.x + r * vx;
        this.pos[k + 1] = p.y + r * vy;
        this.pos[k + 2] = p.z + r * vz;
      }
    }
    (this.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.attributes.normal as THREE.BufferAttribute).needsUpdate = true;
  }
}
