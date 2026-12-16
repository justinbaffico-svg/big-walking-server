import { CUP_Z, FAIRWAY, rotateY, terrainHeight } from '@bigwalk/shared';
import * as THREE from 'three';
import { renderedHeight } from '../../world/Terrain';

/** The mown strip in the course's local frame. */
export function buildFairway(frame: { x: number; z: number; yaw: number }, segments: number | null) {
  const x0 = -FAIRWAY.halfWidth + 0.4, x1 = -x0, z0 = 1.5, z1 = CUP_Z + 2.5;
  const lift = 0.04;
  const surface = segments === null ? null : renderedHeight(segments);
  const nx = 16,
    nz = Math.ceil(Math.abs(z1 - z0) * 2);
  const g = new THREE.PlaneGeometry(1, 1, nx, nz);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) + 0.5,
      v = pos.getY(i) + 0.5;
    const lx = x0 + (x1 - x0) * u,
      lz = z0 + (z1 - z0) * v;
    const w = rotateY(lx, lz, frame.yaw);
    const x = frame.x + w.x,
      z = frame.z + w.z;
    // Follow the physical slope where the lower-detail mesh dips below it.
    const ground = terrainHeight(x, z);
    pos.setXYZ(i, x, Math.max(ground, surface?.(x, z) ?? ground) + lift, z);
    uv.setXY(i, u * 2, v * Math.abs(z1 - z0) * 0.25);
  }
  g.computeVertexNormals();
  return g;
}
