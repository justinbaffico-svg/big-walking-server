import * as THREE from 'three';
import { clearStripMask, padMask, trailMask } from '@bigwalk/shared';

/** Decorative prop roots must not look like solid posts across a clear
 * route. Ground each root where it lands, even on a coarse hillside. */
export function propRootY(
  x: number, z: number, branchY: number, surface: (x: number, z: number) => number,
): number | null {
  if (trailMask(x, z) > 0.01 || padMask(x, z, 1) > 0 || clearStripMask(x, z) > 0) return null;
  const y = surface(x, z);
  return y > 0 && y < branchY - 0.6 ? y - 0.25 : null;
}

/** Each limb is an open cylinder. Every intermediate ring is on the same
 * straight taper and exists to vary the bark colour. The trunk silhouette,
 * normal, contact points and branch joins need only the two end rings.
 * Share the original vertex buffers and change only the triangle indices. */
export function distantBark(limbs: readonly THREE.CylinderGeometry[], full: THREE.BufferGeometry): THREE.BufferGeometry {
  const coarse = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(full.attributes)) coarse.setAttribute(name, attr);
  const indices: number[] = [];
  let start = 0;
  for (const limb of limbs) {
    const { radialSegments: sides, heightSegments: rows } = limb.parameters;
    const end = start + (sides + 1) * rows;
    for (let i = 0; i < sides; i++) {
      const a = start + i, b = end + i;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
    start += limb.attributes.position.count;
  }
  coarse.setIndex(indices);
  coarse.boundingSphere = full.boundingSphere;
  return coarse;
}

/** The gap between thresholds prevents churn when walking along a cell edge. */
export function needsDetailedBark(distanceToEdge: number, lens: boolean, detailed: boolean): boolean {
  return lens || distanceToEdge < (detailed ? 90 : 70);
}
