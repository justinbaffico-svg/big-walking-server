import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash2 } from '@bigwalk/shared';
import type { Game } from '../game/Game';
import { grassBudget, type GraphicsQuality } from '../core/graphicsSettings';
import { GrassField, GrassPlacements, chunkMesh, fillChunkMesh, placedCount, type GrassChunkHost } from './grassField';

/**
 * Instanced tropical undergrowth: green monsoon grass, ferns and marigold / hibiscus flowers, scattered
 * in chunks around the player and swaying in a vertex-shader wind. Chunks stream in over a few frames
 * (grassField.ts), so spawning, walking and quality changes never build the whole disc in one frame.
 */

function bladeTuft(blades: number, height: number, width: number, seed: number, segments: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let b = 0; b < blades; b++) {
    const g = new THREE.PlaneGeometry(width, height, 1, segments);
    g.translate(0, height / 2, 0);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const bend = 0.23 + hash2(b, seed, 3) * 0.6;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / height;
      pos.setX(i, pos.getX(i) * (1 - y * y * 0.97));
      pos.setZ(i, y * y * bend * height);
    }
    const a = (b / blades) * Math.PI * 2 + hash2(b, seed, 1);
    g.rotateY(a);
    g.translate(Math.sin(a) * 0.055, -0.04, Math.cos(a) * 0.055);
    g.scale(1, 0.75 + hash2(b, seed, 2) * 0.5, 1);
    parts.push(g);
  }
  const merged = mergeGeometries(parts)!;
  // Soft, mostly-upward normals keep thin blades from flickering dark.
  const n = merged.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, n.getX(i) * 0.3, 1, n.getZ(i) * 0.3);
  return merged;
}

function fernGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let f = 0; f < 7; f++) {
    const g = new THREE.PlaneGeometry(0.22, 0.9, 1, 5);
    g.translate(0, 0.45, 0);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 0.9;
      pos.setX(i, pos.getX(i) * Math.sin(Math.PI * Math.min(1, y * 1.1 + 0.05)));
      pos.setZ(i, y * y * 0.55);
      pos.setY(i, pos.getY(i) * (1 - y * 0.35));
    }
    g.rotateX(-0.25);
    g.rotateY((f / 7) * Math.PI * 2);
    parts.push(g);
  }
  const merged = mergeGeometries(parts)!;
  const n = merged.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, n.getX(i) * 0.4, 1, n.getZ(i) * 0.4);
  return merged;
}

function flowerGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 6; k++) {
    const s = new THREE.IcosahedronGeometry(0.05, 0);
    s.translate(Math.cos(k) * 0.12, 0.35 + (k % 3) * 0.08, Math.sin(k * 1.7) * 0.12);
    parts.push(s);
    const stem = new THREE.CylinderGeometry(0.008, 0.008, 0.4, 3);
    stem.translate(Math.cos(k) * 0.12, 0.18, Math.sin(k * 1.7) * 0.12);
    parts.push(stem);
  }
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))!;
}

function windMaterial(base: THREE.MeshLambertMaterialParameters, amp: number, uniforms: { uTime: { value: number } }, simple: boolean) {
  const params = { side: THREE.DoubleSide, ...base };
  const m = simple ? new THREE.MeshLambertMaterial(params) : new THREE.MeshStandardMaterial({ ...params, roughness: 0.92 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying float vHeight;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vHeight = clamp(position.y / 0.9, 0.0, 1.0);
        #ifdef USE_INSTANCING
        vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #else
        vec3 ip = vec3(0.0);
        #endif
        float gust = sin(uTime * 0.7 + ip.x * 0.05) * 0.5 + 0.5;
        float w = sin(uTime * 1.9 + ip.x * 0.35 + ip.z * 0.22) + 0.45 * sin(uTime * 3.1 + ip.x * 1.1 - ip.z * 0.7);
        float k = position.y * position.y * ${amp.toFixed(3)} * (0.5 + gust);
        transformed.x += w * k;
        transformed.z += w * k * 0.6;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vHeight;')
      // Thin double-sided blades: keep the soft upward normal on both faces (no dark back faces).
      .replace('#include <normal_fragment_begin>', 'float faceDirection = gl_FrontFacing ? 1.0 : -1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= mix(vec3(0.37, 0.31, 0.26), vec3(1.24, 1.06, 0.92), vHeight);');
  };
  m.customProgramCacheKey = () => `foliage-wind-${amp}-${simple}`;
  return m;
}

type Uniforms = { uTime: { value: number } };
type Part = Array<THREE.InstancedMesh | null>;
/** One quality's tuft geometry and wind material per kind (grass, fern, flowers), each with a mesh pool. */
interface TuftSet {
  quality: GraphicsQuality;
  budgets: number[];
  shadows: boolean;
  kinds: Array<{ geo: THREE.BufferGeometry; mat: THREE.Material; pool: THREE.InstancedMesh[] }>;
}

function tuftSet(quality: GraphicsQuality, mobile: boolean, uniforms: Uniforms): TuftSet {
  const b = grassBudget(quality, mobile);
  return {
    quality, budgets: [b.grass, b.ferns, b.flowers], shadows: b.shadows,
    kinds: [
      { geo: bladeTuft(b.blades, 0.62, 0.057, 1, b.segments), mat: windMaterial({ color: '#ffddad' }, 0.12, uniforms, b.simpleLighting), pool: [] },
      { geo: fernGeo(), mat: windMaterial({ color: '#ffffff' }, 0.08, uniforms, b.simpleLighting), pool: [] },
      { geo: flowerGeo(), mat: windMaterial({ color: '#ffffff', emissive: '#1a1020', emissiveIntensity: 0.3 }, 0.1, uniforms, b.simpleLighting), pool: [] },
    ],
  };
}

/** The scene side of the chunk field: a tuft set per quality still on screen, their mesh pools and one placement cache. */
class GrassChunks implements GrassChunkHost<Part> {
  readonly root = new THREE.Group();
  readonly field = new GrassField<Part>(this);
  readonly uniforms: Uniforms = { uTime: { value: 0 } };
  private readonly placements = new GrassPlacements();
  private readonly sets = new Map<number, TuftSet>();
  private quality: 'off' | GraphicsQuality | null = null;
  constructor(private readonly mobile: boolean) { this.root.name = 'foliage'; }

  /** Old-quality chunks stay until their replacement exists; Off releases everything at once. */
  apply(quality: 'off' | GraphicsQuality): boolean {
    if (quality !== this.quality) {
      this.quality = quality;
      if (quality === 'off') this.field.clear();
      else {
        const version = this.field.configure(grassBudget(quality, this.mobile).radius);
        this.sets.set(version, tuftSet(quality, this.mobile, this.uniforms));
      }
    }
    return quality !== 'off';
  }
  build(cx: number, cz: number, version: number): Part {
    const set = this.sets.get(version)!;
    const placed = this.placements.get(cx, cz, set.budgets);
    return set.kinds.map((k, ki) => {
      const n = placedCount(placed[ki], set.budgets[ki]);
      if (!n) return null;
      let mesh = k.pool.pop();
      if (!mesh) { mesh = chunkMesh(k.geo, k.mat, set.budgets[ki]); mesh.receiveShadow = set.shadows; }
      fillChunkMesh(mesh, placed[ki], n);
      mesh.name = `foliage-${ki}-${set.quality}-${cx},${cz}`;
      this.root.add(mesh);
      return mesh;
    });
  }
  release(part: Part, version: number): void {
    const { kinds } = this.sets.get(version)!;
    part.forEach((mesh, ki) => { if (mesh) { this.root.remove(mesh); kinds[ki].pool.push(mesh); } });
  }
  retire(version: number): void {
    const set = this.sets.get(version)!;
    this.sets.delete(version);
    for (const k of set.kinds) { k.pool.forEach((m) => m.dispose()); k.geo.dispose(); k.mat.dispose(); }
  }
  /** Unmount, or StrictMode rehearsing it: a layer that stays mounted starts over on its next frame. */
  dispose(): void { this.field.clear(); this.quality = null; }
}

const clock = () => performance.now();
const forward = new THREE.Vector3();

export function Grass({ game }: { game: Game }) {
  const grass = useMemo(() => new GrassChunks(game.input.isTouchDevice), [game]);
  useEffect(() => () => grass.dispose(), [grass]);
  useFrame((s, dt) => {
    grass.uniforms.uTime.value = s.clock.elapsedTime;
    if (!grass.apply(game.hud.graphicsProfile.grass)) return;
    s.camera.getWorldDirection(forward);
    // Chunk building gets about 1.5 ms a frame on desktop and 1 ms on touch, half that right after a slow frame.
    const budget = (game.input.isTouchDevice ? 1 : 1.5) * (dt > 1 / 30 ? 0.5 : 1);
    grass.field.update(s.camera.position.x, s.camera.position.z, forward.x, forward.z, clock, budget);
  });
  return <primitive object={grass.root} dispose={null} />;
}
