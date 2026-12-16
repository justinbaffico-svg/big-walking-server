import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { WORLD_HALF } from '@bigwalk/shared';
import { waterGrid } from '../src/world/Water';

import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { distantBark, needsDetailedBark } from '../src/world/treeDetail';

describe('the water grid concentrates wave detail at the island', () => {
  it.each([['high', 220], ['medium', 80], ['low', 24]] as const)('%s keeps all shore rows and both horizon edges', (quality, oldSegments) => {
    const geo = waterGrid(quality);
    const n = geo.parameters.widthSegments;
    const pos = geo.attributes.position;
    const old = new THREE.PlaneGeometry(2400, 2400, oldSegments, oldSegments);
    const rows = (surface: THREE.BufferGeometry) => {
      const p = surface.attributes.position;
      const width = Math.sqrt(p.count);
      return Array.from({length: width}, (_, i) => p.getX(i));
    };
    const coast = (x: number) => Math.abs(x) <= WORLD_HALF + 2400 / oldSegments;
    const xs = rows(geo);
    expect(xs.filter(coast)).toEqual(rows(old).filter(coast));
    expect([xs[0], xs[n]]).toEqual([-1200, 1200]);
    expect(geo.index!.count).toBeLessThan(old.index!.count * 0.66);
    for (let i = 1; i <= n; i++) {
      expect(xs[i]).toBeGreaterThan(xs[i - 1]);
      expect(pos.getY(i * (n + 1))).toBeCloseTo(-xs[i], 4);
    }
    geo.dispose();
    old.dispose();
  });
});

describe('distant trunk detail', () => {
  it('shares the lit vertices and traces every end ring of every merged trunk in order', () => {
    const limbs = [
      new THREE.CylinderGeometry(0.11, 0.26, 13, 8, 40, true),
      new THREE.CylinderGeometry(0.17, 0.24, 5, 6, 3, true).translate(6, 1, 2),
    ];
    const full = mergeGeometries(limbs)!;
    const far = distantBark(limbs, full);
    expect(far.attributes.position).toBe(full.attributes.position);
    expect(far.attributes.normal).toBe(full.attributes.normal);
    expect(far.index!.count).toBeLessThan(full.index!.count / 6);
    const kept = new Set(far.index!.array);
    let offset = 0;
    for (const limb of limbs) {
      const { radialSegments, heightSegments } = limb.parameters;
      for (let i = 0; i <= radialSegments; i++) {
        expect(kept.has(offset + i)).toBe(true);
        expect(kept.has(offset + heightSegments * (radialSegments + 1) + i)).toBe(true);
      }
      offset += limb.attributes.position.count;
    }
    expect(Math.max(...kept)).toBe(offset - 1);
    const pos = far.attributes.position;
    const normal = far.attributes.normal;
    const v = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, far.index!.getX(i));
    for (let i = 0; i < far.index!.count; i += 3) {
      const face = new THREE.Triangle(v(i), v(i + 1), v(i + 2)).getNormal(new THREE.Vector3());
      expect(face.dot(new THREE.Vector3().fromBufferAttribute(normal, far.index!.getX(i)))).toBeGreaterThan(0.8);
    }
  });
  it('keeps the near look in lenses and avoids toggling at a chunk boundary', () => {
    expect(needsDetailedBark(400, true, false)).toBe(true);
    expect(needsDetailedBark(400, false, true)).toBe(false);
    expect(needsDetailedBark(12, false, false)).toBe(true);
    expect(needsDetailedBark(80, false, true)).toBe(true);
    expect(needsDetailedBark(80, false, false)).toBe(false);
  });
});
