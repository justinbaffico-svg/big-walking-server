import * as THREE from 'three';
import { getScatter, mulberry32, WORLD_HALF } from '@bigwalk/shared';

/** Small, seamless albedo variation. The island mesh still owns every trail,
 * beach and rock colour. This 8 m repeat needs no additional geometry. */
export function groundGrain(): THREE.DataTexture {
  const n = 512;
  const random = mulberry32(0x5a17);
  const tone = new Float32Array(n * n);
  const index = (x: number, y: number) => (y & (n - 1)) * n + (x & (n - 1));
  for (let i = 0; i < tone.length; i++) tone[i] = 210 + (random() - 0.5) * 50;

  // Overlapping patches of weathered ground, plus smaller grains, leaf
  // fragments and rounded grit. Wrap the brush as well as its centre.
  const dab = (x: number, y: number, rx: number, ry: number, angle: number, weight: number) => {
    const co = Math.cos(angle), si = Math.sin(angle);
    const reach = Math.ceil(Math.max(rx, ry));
    for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) {
      const u = (i * co - j * si) / rx, v = (i * si + j * co) / ry;
      const falloff = 1 - u * u - v * v;
      if (falloff > 0) tone[index(x + i, y + j)] += weight * falloff;
    }
  };
  for (let i = 0; i < 600; i++) {
    const r = 4 + random() * 29;
    dab(Math.floor(random() * n), Math.floor(random() * n), r, r * 0.66, random() * Math.PI, (random() - 0.55) * 62);
  }
  for (let i = 0; i < 1450; i++) {
    const x = Math.floor(random() * n), y = Math.floor(random() * n), a = random() * Math.PI;
    const length = 1 + random() ** 3 * 5;
    const width = i % 3 ? 0.9 + random() : length * (0.45 + random() * 0.4);
    dab(x, y, length, width, a, random() < 0.6 ? -78 : 66);
  }
  const pixels = new Uint8Array(n * n * 4);
  for (let i = 0; i < tone.length; i++) {
    const l = Math.min(255, Math.max(83, Math.round(tone[i])));
    pixels[4*i] = pixels[4*i+1] = pixels[4*i+2] = l;
    pixels[4*i+3] = 255;
  }
  const map = new THREE.DataTexture(pixels, n, n);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.setScalar(2 * WORLD_HALF / 8);
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipMapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

/** Soft ambient contact at static roots and rocks. North is the top of
 * PlaneGeometry after its rotation onto XZ. Direct sun and moving shadows
 * remain dynamic. The single red channel costs 1 MiB before mipmaps. */
export function groundOcclusion(scatter = getScatter()): THREE.DataTexture {
  const n = 1024, scale = n / (WORLD_HALF * 2);
  const data = new Uint8Array(n * n).fill(255);
  function shade(x: number, z: number, radius: number, strength: number) {
    const cx = (x + WORLD_HALF) * scale - 0.5;
    const cy = (WORLD_HALF - z) * scale - 0.5;
    const r = radius * scale;
    for (let j = Math.max(0, Math.ceil(cy - r)); j <= Math.min(n - 1, cy + r); j++) {
      for (let i = Math.max(0, Math.ceil(cx - r)); i <= Math.min(n - 1, cx + r); i++) {
        const t = 1 - ((i - cx) ** 2 + (j - cy) ** 2) / (r * r);
        if (t > 0) data[j*n+i] = Math.min(data[j*n+i], Math.round(255 * (1 - strength * t * t)));
      }
    }
  }
  for (const tree of scatter.trees) {
    shade(tree.x, tree.z, 2.1 * tree.scale, 0.75);
    shade(tree.x, tree.z, 5 * tree.scale, 0.21);
  }
  for (const b of scatter.boulders) shade(b.x, b.z, b.r * 1.6 + 0.4, 0.84);
  const map = new THREE.DataTexture(data, n, n, THREE.RedFormat);
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipMapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}
