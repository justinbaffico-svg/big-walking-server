import { useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fbm, getScatter, mulberry32 } from '@bigwalk/shared';

/**
 * Coastal granite boulders with orange lichen (ref: bigwalk_keyart). Each boulder is a unique,
 * noise-sculpted ellipsoid whose shape matches its physics dome so players can jump up and stand on it.
 */

const GRANITE = new THREE.Color('#857d72');
const GRANITE_LIGHT = new THREE.Color('#a9a297');
const GRANITE_DARK = new THREE.Color('#5c5650');
const LICHEN = new THREE.Color('#c2672d');
const LICHEN_GOLD = new THREE.Color('#d9903e');

export interface RockSpec {
  x: number;
  y: number;
  z: number;
  r: number;
  h: number;
  yaw: number;
  seed: number;
  lichen: number;
  /** Optional horizontal stretch (local X / Z) for slabs and cave walls. */
  sx?: number;
  sz?: number;
}

export function rockGeometry(b: RockSpec, detail = 3): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  const rand = mulberry32(b.seed);
  const ox = rand() * 100;
  const oz = rand() * 100;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const big = fbm(v.x * 1.1 + ox, v.z * 1.1 + v.y * 0.8 + oz, 3);
    const small = fbm(v.x * 5 + oz, v.y * 5 + v.z * 3 + ox, 2);
    const k = 1 + big * 0.18 + small * 0.035;
    // Flatten the underside a little, and keep the top rounded like weathered granite.
    const y = v.y < 0 ? v.y * 0.75 : v.y;
    pos.setXYZ(i, v.x * k * b.r * (b.sx ?? 1), y * k * b.h, v.z * k * b.r * 0.92 * (b.sz ?? 1));
    // Colour: speckled granite, darker low down, orange lichen on the upper faces.
    const speck = fbm(v.x * 18 + ox, v.y * 18 + v.z * 9, 1);
    c.copy(GRANITE).lerp(GRANITE_LIGHT, THREE.MathUtils.clamp(speck * 1.5 + 0.35, 0, 1));
    c.lerp(GRANITE_DARK, THREE.MathUtils.clamp(-v.y * 0.9 + 0.1, 0, 0.65));
    const patch = fbm(v.x * 2.4 + oz, v.z * 2.4 + v.y * 1.9 + ox, 3);
    const lichen = THREE.MathUtils.smoothstep(patch + v.y * 0.25 * b.lichen, 0.05, 0.28) * b.lichen * THREE.MathUtils.smoothstep(v.y, -0.2, 0.4);
    c.lerp(LICHEN, lichen * 0.9);
    c.lerp(LICHEN_GOLD, lichen * THREE.MathUtils.clamp(small + 0.3, 0, 0.45));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.rotateY(b.yaw);
  g.translate(b.x, b.y, b.z);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  // Weld the icosphere so weathered granite shades smoothly.
  const smooth = mergeVertices(g, 1e-4);
  smooth.computeVertexNormals();
  return smooth;
}

export const graniteMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 });

export function Boulders() {
  const geo = useMemo(() => {
    const { boulders } = getScatter();
    const parts = boulders.map((b) => rockGeometry(b, b.r > 2 ? 3 : 2));
    return mergeGeometries(parts)!;
  }, []);
  return <mesh geometry={geo} material={graniteMaterial} castShadow receiveShadow />;
}
