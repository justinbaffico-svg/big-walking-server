import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { WORLD_HALF, terrainHeight } from '@bigwalk/shared';
import type { GraphicsQuality } from '../core/graphicsSettings';
import type { Game } from '../game/Game';
import { lookFor, sunDirection } from './timeOfDay';

const vert = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
uniform float uTime;
varying vec3 vWorld;
void main() {
  vec3 p = position;
  vec4 world = modelMatrix * vec4(p, 1.0);
  world.y += sin(world.x * 0.08 + uTime * 0.9) * 0.06 + sin(world.z * 0.11 - uTime * 0.7) * 0.05;
  vWorld = world.xyz;
  vec4 mvPosition = viewMatrix * world;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const frag = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform float uTime;
uniform sampler2D uDepth;
uniform float uHalf;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uSky;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
varying vec3 vWorld;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}

void main() {
  vec2 uv = vWorld.xz / (uHalf * 2.0) + 0.5;
  float depth = texture2D(uDepth, uv).r * 12.0 - 2.0;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) depth = 12.0;

  // Wave normal from two scrolling noise layers.
  vec2 p = vWorld.xz;
  #if WATER_DETAIL == 0
  vec3 normal = vec3(0.0, 1.0, 0.0);
  #else
  float e = 0.35;
  float n0 = vnoise(p * 0.45 + uTime * vec2(0.25, 0.12));
  float nx = vnoise((p + vec2(e, 0.0)) * 0.45 + uTime * vec2(0.25, 0.12));
  float nz = vnoise((p + vec2(0.0, e)) * 0.45 + uTime * vec2(0.25, 0.12));
  #if WATER_DETAIL == 2
  n0 += 0.5 * vnoise(p * 1.3 - uTime * vec2(0.18, 0.31));
  nx += 0.5 * vnoise((p + vec2(e, 0.0)) * 1.3 - uTime * vec2(0.18, 0.31));
  nz += 0.5 * vnoise((p + vec2(0.0, e)) * 1.3 - uTime * vec2(0.18, 0.31));
  #endif
  vec3 normal = normalize(vec3((n0 - nx) * 0.9, 1.0, (n0 - nz) * 0.9));
  #endif

  vec3 viewDir = normalize(cameraPosition - vWorld);
  float fresnel = pow(1.0 - max(dot(normal, viewDir), 0.0), 4.0);
  float shallow = smoothstep(4.5, 0.0, depth);
  vec3 col = mix(uDeep, uShallow, shallow);
  col = mix(col, uSky, fresnel * 0.55);

  vec3 h = normalize(normalize(uSunDir) + viewDir);
  float spec = pow(max(dot(normal, h), 0.0), 180.0);
  col += uSunColor * spec * 1.6;

  // Surf: foam bands that roll up the beach.
  float foamLine = smoothstep(0.55, 0.0, depth);
  #if WATER_DETAIL == 0
  float foam = foamLine * (0.6 + 0.4 * sin(depth * 9.0 - uTime * 2.2));
  #else
  float bands = 0.5 + 0.5 * sin(depth * 9.0 - uTime * 2.2 + vnoise(p * 0.6) * 4.0);
  float foam = foamLine * smoothstep(0.45, 0.8, bands + vnoise(p * 2.0 + uTime * 0.3) * 0.5);
  #endif
  foam = max(foam, smoothstep(0.12, 0.0, depth) * 0.9);
  col = mix(col, vec3(0.97, 0.97, 0.94), foam * 0.85);

  float alpha = mix(0.55, 0.96, smoothstep(0.0, 2.5, depth));
  alpha = max(alpha, foam);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

function buildDepthTexture(res: number): THREE.DataTexture {
  const data = new Uint8Array(res * res);
  const size = WORLD_HALF * 2;
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const x = (i / (res - 1) - 0.5) * size;
      const z = (j / (res - 1) - 0.5) * size;
      const depth = -terrainHeight(x, z);
      data[j * res + i] = Math.round(THREE.MathUtils.clamp((depth + 2) / 12, 0, 1) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, res, res, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * The vertex waves need their original spacing across the island and one
 * cell beyond. Stretch progressively larger cells out to the horizon.
 * Ripple shading is sampled in world space, independent of this grid.
 */
export function waterGrid(quality: GraphicsQuality): THREE.PlaneGeometry {
  const half = 1200;
  const step = 2 * half / { low: 24, medium: 80, high: 220 }[quality];
  const shore = Math.ceil(WORLD_HALF / step) + 1;
  const outer = { low: 4, medium: 8, high: 12 }[quality];
  const mid = shore + outer;
  const grid = new THREE.PlaneGeometry(2 * half, 2 * half, 2 * mid, 2 * mid);
  const positions = grid.attributes.position;
  const rows = Array.from({ length: 2 * mid + 1 }, (_, i) => {
    const offset = i - mid;
    const t = Math.max(0, Math.abs(offset) - shore) / outer;
    return offset * step + Math.sign(offset) * t * t * (half - step * mid);
  });
  for (let i = 0; i < positions.count; i++)
    positions.setXY(i, rows[i % rows.length], -rows[Math.floor(i / rows.length)]);
  return grid;
}

export function Water({ game }: { game: Game }) {
  const quality = useSyncExternalStore(game.subscribeHud, () => game.hud.graphicsProfile.water);
  const grid = useMemo(() => waterGrid(quality), [quality]);
  useEffect(() => () => grid.dispose(), [grid]);
  const depth = useMemo(() => buildDepthTexture(320), []);
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: vert,
        fragmentShader: frag,
        defines: { WATER_DETAIL: {low: 0, medium: 1, high: 2}[quality] },
        transparent: true,
        depthWrite: false,
        fog: true,
        uniforms: THREE.UniformsUtils.merge([
          THREE.UniformsLib.fog,
          {
            uTime: { value: 0 },
            uDepth: { value: depth },
            uHalf: { value: WORLD_HALF },
            uDeep: { value: new THREE.Color() },
            uShallow: { value: new THREE.Color() },
            uSky: { value: new THREE.Color() },
            uSunDir: { value: new THREE.Vector3(0, 1, 0) },
            uSunColor: { value: new THREE.Color() },
          },
        ]),
      }),
    [depth, quality],
  );
  useEffect(() => () => mat.dispose(), [mat]);
  useEffect(() => () => depth.dispose(), [depth]);

  useFrame((state) => {
    const look = lookFor(game.dayPhase);
    const u = mat.uniforms;
    u.uTime.value = state.clock.elapsedTime;
    u.uDeep.value.copy(look.waterDeep);
    u.uShallow.value.copy(look.waterShallow);
    u.uSky.value.copy(look.skyHorizon);
    sunDirection(look, u.uSunDir.value);
    u.uSunColor.value.copy(look.sunColor).multiplyScalar(look.sunIntensity / 3);
  });

  return (
    <mesh name="water" geometry={grid} material={mat} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.05, 0]} renderOrder={2} />
  );
}
