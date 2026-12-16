import { KeyStationPlate, locateStationKey } from '../KeyStationPlate';
import { useFrame, useThree } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { BRIDGE, HUB, LOCK_POS, POT_ANGLES, terrainHeight, type HubState } from '@bigwalk/shared';
import { Lamp, type LampLight } from '../../fx/LightPool';
import type { Game } from '../../game/Game';
import { MAT, emissive, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { lampsFor } from '../../world/timeOfDay';
import { AnchorGroup, Box, GleanPoster, ReceiverLamp, usePuzzle } from '../common';
import { MapBoard } from './MapBoard';

/**
 * The Lighthouse Hub: striped lighthouse with a sweeping lamp, four terracotta receiver pots with
 * caged bulbs, the blue key-cutter on its stepped terracotta pedestal (ref: gif_05), the drawbridge,
 * an angled map board (ref: gif_10) and a campfire for starry nights.
 */

function stripedTower(): THREE.BufferGeometry {
  // Crisp bands: split rings exactly on band edges and colour each triangle by its centroid.
  const g = new THREE.CylinderGeometry(1.85, HUB.lighthouseR, 14, 40, 7, false).toNonIndexed();
  g.translate(0, 7, 0);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const red = new THREE.Color('#c9302a');
  const white = new THREE.Color('#f1ece2');
  for (let i = 0; i < pos.count; i += 3) {
    const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const c = Math.floor(cy / 2) % 2 ? red : white;
    for (let k = 0; k < 3; k++) colors.set([c.r, c.g, c.b], (i + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

const potGeo = (() => {
  const pts = [new THREE.Vector2(0.001, 0), new THREE.Vector2(0.38, 0), new THREE.Vector2(0.55, 0.45), new THREE.Vector2(0.62, 0.85), new THREE.Vector2(0.7, 0.92), new THREE.Vector2(0.62, 0.95), new THREE.Vector2(0.52, 0.6), new THREE.Vector2(0.1, 0.3)];
  return new THREE.LatheGeometry(pts, 28);
})();
// Campfire flames: made once (inline emissive() made new materials on every re-render).
const flameOuter = emissive('#ff7a1a', 3);
const flameInner = emissive('#ffd04a', 3);

export function LighthouseHub({ game }: { game: Game }) {
  const { gl, camera, scene } = useThree();
  const { rt, state } = usePuzzle<HubState>(game, 'hub');
  // Restored saves return a loose blank to the yard, not the tray: the plate names where it really is.
  const keyWhere = () => locateStationKey(game.sim.items.values(), 'hub', game.sim.puzzles.get('hub') ?? rt);
  const frame = rt.geom.frame;
  const tower = useMemo(() => stripedTower(), []);
  const towerMat = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }), []);
  const lampMat = useMemo(() => emissive('#fff2b0', 1), []);
  const beamMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: { uStrength: { value: 0 }, uColor: { value: new THREE.Color('#fff1c0') } },
        vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV;
          void main() { vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `uniform float uStrength; uniform vec3 uColor; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
          void main() {
            float along = pow(vUv.y, 2.2);
            float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.0);
            gl_FragColor = vec4(uColor * along * edge * uStrength, 1.0);
          }`,
      }),
    [],
  );
  const beams = useRef<THREE.Group>(null!);
  const deck = useRef<THREE.Group>(null!);
  // Recoloured every frame, so a private copy: matte() hands out one cached instance to every caller.
  const lockMat = useMemo(() => matte('#f2c318', 0.6).clone(), []);
  const fire = useRef<THREE.Group>(null!);
  const fireLight = useRef<LampLight>(null!);

  // These cones are hidden by day and can rotate into view much later. Warm only their shared shader
  // while the island loads, so the first sunset does not compile a program in the middle of play.
  // compile() traverses hidden children and uses the target scene's render configuration without drawing.
  useLayoutEffect(() => {
    gl.compile(beams.current, camera, scene);
  }, [gl, camera, scene, beamMat]);

  const bridgePivotY = BRIDGE.deckY - frame.y;
  const southLocalZ = BRIDGE.southZ - frame.z;
  const length = BRIDGE.southZ - BRIDGE.northZ + 2;
  const lockLocal = { x: LOCK_POS.x - frame.x, y: terrainHeight(LOCK_POS.x, LOCK_POS.z) - frame.y, z: LOCK_POS.z - frame.z };
  const northTowerY = terrainHeight(BRIDGE.x, BRIDGE.northZ - 2) - frame.y;

  useFrame(({ clock }) => {
    const s = state();
    const t = clock.elapsedTime;
    const night = lampsFor(game.dayPhase);
    beams.current.rotation.y = t * 0.7;
    beams.current.visible = night > 0.05;
    beamMat.uniforms.uStrength.value = 0.55 * night;
    lampMat.emissiveIntensity = 0.6 + night * 3;

    // Drawbridge: raised ~70° until unlocked, then swings down.
    const raise = game.sim.checkpoint?.exploration ? 0 : (1 - s.bridge) * 1.22;
    deck.current.rotation.x = raise;
    lockMat.color.set(s.unlocked || game.sim.checkpoint?.exploration ? '#3dbb4b' : '#f2c318');

    const flick = 1 + Math.sin(t * 13) * 0.08 + Math.sin(t * 7.3) * 0.06;
    fire.current.scale.set(1, flick, 1);
    fireLight.current.intensity = (2 + night * 18) * flick;
  });

  return (
    <>
      <AnchorGroup frame={frame}>
        {/* Lighthouse, pots, cutter pedestal and campfire: one batch (the beams and flames move and stay out). */}
        <StaticBatch>
          {/* Lighthouse */}
          <mesh geometry={tower} material={towerMat} castShadow receiveShadow />
          {/* A Glean sandwich board by the campfire */}
          <group position={[-9.5, 0, 6.5]} rotation={[0, 0.7, 0]}>
            <GleanPoster variant={1} position={[0, 1.15, 0]} rotation={[-0.18, 0, 0]} />
            <Box size={[0.06, 1.5, 0.06]} position={[-0.65, 0.7, -0.25]} material={MAT.wood} />
            <Box size={[0.06, 1.5, 0.06]} position={[0.65, 0.7, -0.25]} material={MAT.wood} />
          </group>
          <mesh position={[0, 14.1, 0]} material={MAT.iron} castShadow>
            <cylinderGeometry args={[2.5, 2.5, 0.25, 32]} />
          </mesh>
          {Array.from({ length: 16 }, (_, i) => {
            const a = (i / 16) * Math.PI * 2;
            return <Box key={i} size={[0.05, 0.8, 0.05]} position={[Math.cos(a) * 2.4, 14.6, Math.sin(a) * 2.4]} material={MAT.iron} />;
          })}
          <mesh position={[0, 14.95, 0]} rotation={[Math.PI / 2, 0, 0]} material={MAT.iron}>
            <torusGeometry args={[2.4, 0.04, 6, 40]} />
          </mesh>
          <mesh position={[0, 15.3, 0]} material={lampMat}>
            <cylinderGeometry args={[1.3, 1.3, 2.2, 24]} />
          </mesh>
          <mesh position={[0, 16.7, 0]} material={MAT.safetyRed} castShadow>
            <sphereGeometry args={[1.45, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
          </mesh>
          {/* Sweeps (and shows only at night) */}
          <group ref={beams} position={[0, 15.3, 0]} userData={{ noBatch: true }}>
            {[0, Math.PI].map((r) => (
              <mesh key={r} rotation={[0, r, Math.PI / 2]} position={[Math.cos(r) * 22, 0, -Math.sin(r) * 22]} material={beamMat}>
                <coneGeometry args={[4, 44, 24, 1, true]} />
              </mesh>
            ))}
          </group>
          <Box size={[1.3, 2.4, 0.3]} position={[0, 1.2, HUB.lighthouseR - 0.05]} material={MAT.cobalt} />
          <KeyStationPlate state={state} keyWhere={keyWhere} at={[0, 1.69, HUB.lighthouseR + 0.105]} width={1.19} />
          <Box size={[0.9, 0.12, 0.7]} position={[0, 0.65, HUB.lighthouseR + 0.3]} rotation={[0.3, 0, 0]} material={MAT.yellow} />

          {/* Receiver pots with caged bulbs */}
          {POT_ANGLES.map((a, k) => {
            const x = Math.cos(a) * HUB.potR;
            const z = Math.sin(a) * HUB.potR;
            return (
              <group key={k} position={[x, 0, z]}>
                <mesh geometry={potGeo} material={MAT.terracotta} castShadow receiveShadow />
                <ReceiverLamp angle={a} color={() => (state().pots[k] ? '#3dff6b' : '#ff3424')} />
              </group>
            );
          })}

          {/* Stepped terracotta pedestal under key-cutter booth #1 (the booth itself is drawn by Mechanics) */}
          <group position={[HUB.cutter.x, 0, HUB.cutter.z]}>
            <Box size={[2.6, 0.22, 2.2]} position={[0, 0.11, 0]} material={MAT.terracotta} />
            <Box size={[2.0, 0.22, 1.7]} position={[0, 0.33, 0]} material={MAT.terracotta} />
          </group>

          {/* Campfire + bench */}
          <group position={[rt.geom.points.campfire.x - frame.x, 0, rt.geom.points.campfire.z - frame.z]}>
            {Array.from({ length: 9 }, (_, i) => {
              const a = (i / 9) * Math.PI * 2;
              return (
                <mesh key={i} position={[Math.cos(a) * 0.8, 0.12, Math.sin(a) * 0.8]} material={MAT.darkConcrete} castShadow>
                  <dodecahedronGeometry args={[0.2, 0]} />
                </mesh>
              );
            })}
            {[0, 1, 2].map((i) => (
              <Box key={i} size={[0.14, 0.14, 1.1]} position={[0, 0.14, 0]} rotation={[0, (i * Math.PI) / 3, 0.15]} material={MAT.wood} />
            ))}
            {/* Flickers (scaled) every frame */}
            <group ref={fire} position={[0, 0.2, 0]} userData={{ noBatch: true }}>
              <mesh position={[0, 0.35, 0]} material={flameOuter}>
                <coneGeometry args={[0.32, 0.8, 10]} />
              </mesh>
              <mesh position={[0.05, 0.3, 0.03]} material={flameInner}>
                <coneGeometry args={[0.18, 0.55, 8]} />
              </mesh>
            </group>
            <Lamp ref={fireLight} position={[0, 1.2, 0]} color="#ff9a4a" distance={22} decay={1.7} castShadow={false} />
            <group position={[0, 0, 2.4]}>
              <Box size={[2.4, 0.08, 0.5]} position={[0, 0.5, 0]} material={MAT.yellow} />
              <Box size={[0.1, 0.5, 0.4]} position={[-1, 0.25, 0]} material={MAT.iron} />
              <Box size={[0.1, 0.5, 0.4]} position={[1, 0.25, 0]} material={MAT.iron} />
            </group>
          </group>
        </StaticBatch>

        {/* Drawbridge: towers + hinged deck. The south end (towers and lock post, 27 m from the lighthouse) and
            the north towers (42 m further) are batched apart so each stays a compact, cullable piece. */}
        <StaticBatch>
          {[-1, 1].map((side) => (
            <Box key={side} size={[0.8, 5.5, 0.8]} position={[side * (BRIDGE.halfWidth + 0.6), bridgePivotY + 2.4, southLocalZ + 0.6]} material={MAT.terracotta} />
          ))}
          {/* Lock post */}
          <group position={[lockLocal.x, lockLocal.y, lockLocal.z]}>
            <mesh position={[0, 0.6, 0]} material={lockMat} castShadow>
              <cylinderGeometry args={[0.28, 0.32, 1.2, 16]} />
            </mesh>
            <Box size={[0.36, 0.36, 0.1]} position={[0, 1.25, 0.05]} material={MAT.iron} />
          </group>
        </StaticBatch>
        <StaticBatch>
          {[-1, 1].map((side) => (
            <Box key={side} size={[0.8, 3.5, 0.8]} position={[side * (BRIDGE.halfWidth + 0.6), northTowerY + 1.4, BRIDGE.northZ - frame.z - 2]} material={MAT.terracotta} />
          ))}
        </StaticBatch>
        {/* The deck swings down when unlocked: it moves as one piece, its planks merged inside it */}
        <group ref={deck} position={[BRIDGE.x - frame.x, bridgePivotY, southLocalZ]} userData={{ noBatch: true }}>
          <StaticBatch>
            <Box size={[BRIDGE.halfWidth * 2, 0.5, length]} position={[0, -0.25, -length / 2]} material={MAT.wood} />
            {[-1, 1].map((side) => (
              <Box key={side} size={[0.12, 0.6, length]} position={[side * (BRIDGE.halfWidth - 0.06), 0.3, -length / 2]} material={MAT.safetyRed} />
            ))}
            {Array.from({ length: 10 }, (_, i) => (
              <Box key={i} size={[BRIDGE.halfWidth * 2, 0.08, 0.2]} position={[0, 0.02, -2 - i * (length / 10)]} material={MAT.darkConcrete} cast={false} />
            ))}
          </StaticBatch>
        </group>
      </AnchorGroup>
      <MapBoard game={game} at={rt.geom.points.mapBoard} faceToward={{ x: frame.x, z: frame.z }} />
    </>
  );
}
