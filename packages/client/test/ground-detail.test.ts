import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { WORLD_HALF } from '@bigwalk/shared';
import { propRootY } from '../src/world/treeDetail';
import { renderedHeight, terrainGeometry } from '../src/world/Terrain';
import { groundGrain, groundOcclusion } from '../src/world/groundDetail';

describe('ground finish', () => {
  it('uses the same repeatable, mipmapped 8 m tile on every island', () => {
    const a = groundGrain(), b = groundGrain();
    expect(a.wrapS).toBe(THREE.RepeatWrapping);
    expect(a.wrapT).toBe(THREE.RepeatWrapping);
    expect(a.repeat.toArray()).toEqual([WORLD_HALF / 4, WORLD_HALF / 4]);
    expect(a.generateMipmaps).toBe(true);
    const ink = a.image.data;
    expect(ink.every((v, i) => v === b.image.data[i])).toBe(true);
    expect(ink.some((v, i) => i % 4 === 0 && v < 160)).toBe(true);
    expect(ink.every((v, i) => i % 4 === 3 ? v === 255 : v === ink[i - i % 4])).toBe(true);
    a.dispose();
    b.dispose();
  });

  it('puts soft contact under the right roots and rocks using the terrain UVs', () => {
    const map = groundOcclusion({
      trees: [{ x: 56, z: -19, scale: 1, y: 0, trunks: 1, lean: 0, seed: 1 }],
      boulders: [{ x: -78, z: 106, r: 2, y: 0, h: 3, yaw: 1, lichen: 0.1, seed: 6 }],
    });
    const n = map.image.width;
    const texel = (x: number) => Math.floor((x / WORLD_HALF + 1) * n / 2);
    const shade = (x: number, z: number) => map.image.data[texel(-z) * n + texel(x)];
    expect(map.flipY).toBe(false);
    expect(map.format).toBe(THREE.RedFormat);
    expect(map.image.data.length).toBe(n * n);
    for (const [x, z] of [[56, -19], [-78, 106]]) {
      expect(shade(x, z)).toBeLessThan(100);
      expect(shade(x + 2, z)).toBeGreaterThan(shade(x, z));
      expect(shade(x + 2, z)).toBeLessThan(255);
      expect(shade(x + 6, z)).toBe(255);
      expect(shade(x, -z)).toBe(255);
    }
    map.dispose();
  });
});

describe('banyan roots', () => {
  it('keeps the trail, key station, fairway and water clear without relocating trees', () => {
    for (const [x, z] of [[-20, -68], [-10, -88], [0, 98], [115, -170], [3, 160]]) {
      expect(propRootY(x, z, 55, () => 1)).toBeNull();
    }
    expect(propRootY(-27, -66, 20, () => 0)).toBeNull();
    expect(propRootY(-27, -66, 20, () => 21)).toBeNull();
    expect(propRootY(-27, -66, 20, () => 12)).toBe(11.75);
  });

  it('fits the rendered terrain even on opposite halves of a low-detail triangle pair', () => {
    const mesh = terrainGeometry(140);
    const surface = renderedHeight(140);
    const vertices = mesh.attributes.position;
    const indices = mesh.index!;
    for (const tri of [16286, 16287, 19600, 19601]) {
      const centre = new THREE.Vector3();
      for (let k = 0; k < 3; k++) centre.add(new THREE.Vector3().fromBufferAttribute(vertices, indices.getX(tri * 3 + k)));
      centre.divideScalar(3);
      expect(surface(centre.x, centre.z)).toBeCloseTo(centre.y, 4);
    }
  });
});
