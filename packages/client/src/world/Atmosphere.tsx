import { useFrame, useThree } from '@react-three/fiber';
import { useMemo, useRef, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Game } from '../game/Game';
import { lookFor, sunDirection } from './timeOfDay';
import { appliedShadows, fogMultiplier } from '../core/graphicsSettings';

const skyVert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const skyFrag = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uCloudColor;
uniform float uStars;
uniform float uClouds;
uniform float uTime;
varying vec3 vDir;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0; float a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * noise(p); p *= 2.03; a *= 0.5; }
  return s;
}

void main() {
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  vec3 col = mix(uHorizon, uTop, pow(h, 0.55));
  // Below the horizon fade into the horizon colour (it meets the fogged sea).
  col = mix(col, uHorizon * 0.92, smoothstep(0.0, -0.15, d.y));

  // Sun / moon disc + glow
  float sd = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSunColor * (pow(sd, 900.0) * 6.0 + pow(sd, 18.0) * 0.35 + pow(sd, 4.0) * 0.12);

  // Stars
  if (uStars > 0.01 && d.y > 0.0) {
    vec2 sp = d.xz / (d.y + 0.35) * 260.0;
    float s = hash(floor(sp));
    float tw = 0.6 + 0.4 * sin(uTime * 3.0 + s * 50.0);
    float star = step(0.9965, s) * tw * smoothstep(0.02, 0.25, d.y);
    col += vec3(star) * uStars * 1.4;
    // Milky band
    float band = exp(-pow(dot(d, normalize(vec3(0.4, 0.7, -0.6))) * 3.2, 2.0));
    col += vec3(0.25, 0.28, 0.4) * band * fbm(sp * 0.02) * uStars * 0.35;
  }

  // Puffy layered clouds on a sky plane
  if (d.y > 0.0) {
    vec2 cp = d.xz / (d.y + 0.12) * 1.6 + vec2(uTime * 0.006, uTime * 0.002);
    float n = fbm(cp);
    float cov = smoothstep(0.55, 0.85, n) * uClouds * smoothstep(0.0, 0.18, d.y);
    vec3 lit = mix(uCloudColor * 0.82, uCloudColor * 1.08, smoothstep(0.5, 0.9, fbm(cp + 0.2)));
    lit += uSunColor * pow(sd, 6.0) * 0.4;
    col = mix(col, lit, cov * 0.9);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/**
 * Sky dome, sun/moon light with player-following shadows, hemisphere fill and fog, all blended
 * continuously around the room's shared day clock.
 */
export function Atmosphere({ game }: { game: Game }) {
  const { scene, gl } = useThree();
  const sun = useRef<THREE.DirectionalLight>(null!);
  const hemi = useRef<THREE.HemisphereLight>(null!);
  const sky = useRef<THREE.Mesh>(null!);
  const mobile = game.input.isTouchDevice;
  const shadows = useSyncExternalStore(game.subscribeHud, () => appliedShadows(game.hud.graphics, game.hud.graphicsProfile, mobile));

  const skyMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: skyVert,
        fragmentShader: skyFrag,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uTop: { value: new THREE.Color() },
          uHorizon: { value: new THREE.Color() },
          uSunDir: { value: new THREE.Vector3(0, 1, 0) },
          uSunColor: { value: new THREE.Color() },
          uCloudColor: { value: new THREE.Color() },
          uStars: { value: 0 },
          uClouds: { value: 1 },
          uTime: { value: 0 },
        },
      }),
    [],
  );

  const fog = useMemo(() => new THREE.FogExp2('#b4cfe6', 0.004), []);
  scene.fog = fog;
  // Soft procedural environment so painted metal (steel lockboxes, keys, iron) reads as metal.
  useMemo(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.35;
    pmrem.dispose();
  }, [gl, scene]);
  const dir = useMemo(() => new THREE.Vector3(), []);

  useFrame((state) => {
    const look = lookFor(game.dayPhase);
    sunDirection(look, dir);
    const u = skyMat.uniforms;
    u.uTop.value.copy(look.skyTop);
    u.uHorizon.value.copy(look.skyHorizon);
    u.uSunDir.value.copy(dir);
    u.uSunColor.value.copy(look.sunColor);
    u.uCloudColor.value.copy(look.cloudColor);
    u.uStars.value = look.stars;
    u.uClouds.value = look.clouds;
    u.uTime.value = state.clock.elapsedTime;
    fog.color.copy(look.fog);
    fog.density = look.fogDensity * fogMultiplier(game.hud.graphicsProfile.distance, game.camera.scope || game.camera.zoom);
    gl.toneMappingExposure = look.exposure;
    scene.environmentIntensity = 0.12 + look.hemiIntensity * 0.22;
    sky.current.position.copy(state.camera.position);

    const me = game.me;
    const cx = me ? me.x : 0;
    const cy = me ? me.y : 0;
    const cz = me ? me.z : 0;
    // Snap the shadow frustum to texels to avoid shimmering.
    const snap = 0.5;
    const sx = Math.round(cx / snap) * snap;
    const sz = Math.round(cz / snap) * snap;
    sun.current.position.set(sx + dir.x * 120, cy + dir.y * 120, sz + dir.z * 120);
    sun.current.target.position.set(sx, cy, sz);
    sun.current.target.updateMatrixWorld();
    sun.current.color.copy(look.sunColor);
    sun.current.intensity = look.sunIntensity;
    hemi.current.color.copy(look.hemiSky);
    hemi.current.groundColor.copy(look.hemiGround);
    hemi.current.intensity = look.hemiIntensity;
  });

  // 'dimmed' only ever follows Auto's 'low', so a downshift keeps this map size: no new light or shadow map.
  const shadowSize = shadows === 'high' ? (mobile ? 1024 : 2048) : (mobile ? 512 : 1024);
  const extent = 48;
  return (
    <>
      <mesh ref={sky} material={skyMat} frustumCulled={false} renderOrder={-10}>
        <sphereGeometry args={[800, 48, 24]} />
      </mesh>
      <hemisphereLight ref={hemi} args={['#b6d3f2', '#8a7a52', 1.1]} />
      <directionalLight
        key={shadowSize}
        ref={sun}
        castShadow={shadows !== 'off'}
        intensity={3}
        shadow-intensity={shadows === 'dimmed' ? 0 : 1}
        shadow-mapSize={[shadowSize, shadowSize]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.04}
        shadow-camera-left={-extent}
        shadow-camera-right={extent}
        shadow-camera-top={extent}
        shadow-camera-bottom={-extent}
        shadow-camera-near={1}
        shadow-camera-far={300}
      />
    </>
  );
}
