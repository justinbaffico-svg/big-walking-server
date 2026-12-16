import * as THREE from 'three';

/**
 * Small-detail culling inside three's own frustum test. A mesh that passes the frustum but would cover
 * less than about a CSS pixel, or that fog has already erased below the horizon, is skipped, in the main
 * pass and the shadow pass alike. It never writes `.visible` and never touches lights, so it cannot fight
 * any visibility toggle or change the light count (which recompiles every lit program).
 */

/** Camera facts for the current frame, written by <DetailCulling> at useFrame priority -8. */
export interface CullState {
  /** False until the first frame and after unmount: cull nothing, show full detail. */
  enabled: boolean;
  camX: number; camY: number; camZ: number;
  /** Unit view direction. Depths are taken along it, as three's projection and FogExp2 do. */
  fwdX: number; fwdY: number; fwdZ: number;
  /** CSS px per world unit at view depth 1: (cssHeight / 2) / tan(fovEff / 2). */
  pxPerUnit: number;
  /** The scene's FogExp2 density (0 without one). */
  fogDensity: number;
  /** Binoculars or a telescope is up: thresholds halve. */
  lens: boolean;
  near: number;
}

// Infinite px per unit: even a reader that ignores `enabled` sees everything at full size.
export const cullState: CullState = {
  enabled: false, camX: 0, camY: 0, camZ: 0, fwdX: 0, fwdY: 0, fwdZ: -1,
  pxPerUnit: Infinity, fogDensity: 0, lens: false, near: 0.06,
};

/** Projected radius (CSS px) below which a mesh is skipped. Indicators read as a lit dot down to ~1/3 px. */
const MIN_PX = 1;
const SIGNAL_MIN_PX = 0.35;
/** Clues are read through lenses, so both thresholds halve there. */
const LENS_SCALE = 0.5;
/** exp(-(density * depth)^2) < 1/255: the fog residual rounds to nothing in 8-bit colour. */
const FOG_GONE = Math.log(255);
/** Only a sphere whose top is this far below the eye may be fog-culled; higher ones can stand against the sky. */
const EYE_CLEARANCE = 0.5;

type Surface = THREE.Material & { emissive?: THREE.Color; emissiveIntensity?: number; isMeshBasicMaterial?: boolean; fog?: boolean };

function signal(m: Surface | undefined): boolean {
  if (!m) return false;
  // Readable ink has a faint emissive floor, but still needs the ordinary surface pixel budget.
  if (m.userData.detailCullAsSurface) return false;
  if (m.isMeshBasicMaterial || m.toneMapped === false) return true;
  const e = m.emissive;
  return !!e && (e.r > 0 || e.g > 0 || e.b > 0) && (m.emissiveIntensity ?? 1) > 0;
}

/** Indicators (unlit, untonemapped or glowing; any member of a material array) get the lower threshold. */
export function isSignalMaterial(material: THREE.Material | THREE.Material[]): boolean {
  if (!Array.isArray(material)) return signal(material);
  for (let i = 0; i < material.length; i++) if (signal(material[i])) return true;
  return false;
}

/** Whether three fogs every material. It fogs only `fog === true`, so the sky and the lighthouse beams never are. */
export function isFoggedMaterial(material: THREE.Material | THREE.Material[]): boolean {
  if (!Array.isArray(material)) return (material as Surface | undefined)?.fog === true;
  for (let i = 0; i < material.length; i++) {
    const m = material[i] as Surface | undefined;
    if (m && m.fog !== true) return false;
  }
  return true;
}

/**
 * Whether a world bounding sphere that already passed the frustum test is worth drawing. Depth is view
 * depth along the camera forward (what the projection and FogExp2 use), taken at the sphere's nearest
 * point so every estimate errs towards drawing.
 */
export function detailVisible(
  cx: number, cy: number, cz: number, radius: number, material: THREE.Material | THREE.Material[], s: CullState = cullState,
): boolean {
  const depthNear = (cx - s.camX) * s.fwdX + (cy - s.camY) * s.fwdY + (cz - s.camZ) * s.fwdZ - radius;
  // Reaching the near plane (camera inside, or a shadow caster behind the player) keeps it; so does NaN.
  if (!(depthNear > s.near)) return true;
  const px = radius * s.pxPerUnit / depthNear;
  const scale = s.lens ? LENS_SCALE : 1;
  if (px < MIN_PX * scale && (px < SIGNAL_MIN_PX * scale || !isSignalMaterial(material))) return false;
  const fog = s.fogDensity * depthNear;
  return !(fog * fog > FOG_GONE && cy + radius < s.camY - EYE_CLEARANCE && isFoggedMaterial(material));
}

/** CSS px per world unit at view depth 1 for a vertical fov (degrees) on a canvas `cssHeight` CSS px tall. */
export function pixelsPerUnit(cssHeight: number, fovDeg: number, zoom = 1): number {
  return cssHeight / 2 * zoom / Math.tan(fovDeg * Math.PI / 360);
}

/** What lensTargetFov reads (Game satisfies it). */
export interface LensSource {
  camera: { zoom: boolean; scope: boolean; scopeId: string };
  sim: { interactable(id: string): { fov?: number } | undefined };
}

/**
 * The fov CameraRig eases towards under a lens (binoculars 20, a telescope its own fov ?? 9), or null.
 * Culling uses min(current, target) so the detail is already there while the fov eases in.
 */
export function lensTargetFov(game: LensSource): number | null {
  const c = game.camera;
  if (c.scope) {
    const scope = game.sim.interactable(c.scopeId);
    return scope ? scope.fov ?? 9 : null;
  }
  return c.zoom ? 20 : null;
}

const _fwd = new THREE.Vector3();

/**
 * Refresh `s` from the render camera. `cssHeight` is the canvas height in CSS px (R3F `size.height`), so
 * adaptive resolution never changes what is culled.
 */
export function updateCullState(
  camera: THREE.Camera, cssHeight: number, fog: THREE.Fog | THREE.FogExp2 | null, lens: boolean, lensFov: number | null,
  s: CullState = cullState,
): void {
  const cam = camera as THREE.PerspectiveCamera;
  if (!cam.isPerspectiveCamera || !(cssHeight > 0)) { s.enabled = false; return; }
  cam.getWorldDirection(_fwd); // also brings matrixWorld up to date
  const e = cam.matrixWorld.elements;
  s.camX = e[12]; s.camY = e[13]; s.camZ = e[14];
  s.fwdX = _fwd.x; s.fwdY = _fwd.y; s.fwdZ = _fwd.z;
  s.pxPerUnit = pixelsPerUnit(cssHeight, lensFov === null ? cam.fov : Math.min(cam.fov, lensFov), cam.zoom);
  s.fogDensity = fog && (fog as THREE.FogExp2).isFogExp2 ? (fog as THREE.FogExp2).density : 0;
  s.lens = lens;
  s.near = cam.near;
  s.enabled = s.pxPerUnit > 0 && s.pxPerUnit < Infinity;
}

type FrustumTest = (this: THREE.Mesh, frustum: THREE.Frustum | THREE.FrustumArray) => boolean;
/** Our patch remembers the true original, so a hot-reloaded copy of this module replaces it instead of stacking. */
type Patched = FrustumTest & { detailOriginal?: FrustumTest };
type OwnBounds = { boundingSphere?: THREE.Sphere | null; computeBoundingSphere?: () => void };

const _sphere = new THREE.Sphere();
let originalTest: FrustumTest = THREE.Mesh.prototype.intersectsFrustum;
let installed = false;

function intersectsFrustumWithDetail(this: THREE.Mesh, frustum: THREE.Frustum | THREE.FrustumArray): boolean {
  if (!originalTest.call(this, frustum)) return false;
  if (!cullState.enabled || this.userData.keepDetail) return true;
  // The world bounding sphere exactly as Frustum.intersectsObject builds it: InstancedMesh, SkinnedMesh and
  // BatchedMesh carry their own; the radius scales by the largest axis scale.
  const own = this as THREE.Mesh & OwnBounds;
  if (own.boundingSphere !== undefined) {
    if (own.boundingSphere === null) own.computeBoundingSphere!();
    _sphere.copy(own.boundingSphere!);
  } else {
    if (this.geometry.boundingSphere === null) this.geometry.computeBoundingSphere();
    _sphere.copy(this.geometry.boundingSphere!);
  }
  _sphere.applyMatrix4(this.matrixWorld);
  const c = _sphere.center;
  return detailVisible(c.x, c.y, c.z, _sphere.radius, this.material);
}

/**
 * Patch Mesh.prototype.intersectsFrustum, which the main pass and the shadow pass call for every
 * frustum-culled mesh (frustumCulled = false meshes such as the sky, effects and laser never reach it).
 * Idempotent; while `cullState.enabled` is false the patch only forwards to three's test.
 */
export function installDetailCulling(): void {
  if (installed) return;
  installed = true;
  const proto = THREE.Mesh.prototype as unknown as { intersectsFrustum: Patched };
  originalTest = proto.intersectsFrustum.detailOriginal ?? proto.intersectsFrustum;
  proto.intersectsFrustum = Object.assign(intersectsFrustumWithDetail, { detailOriginal: originalTest });
}
