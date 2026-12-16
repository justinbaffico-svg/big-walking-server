import { useFrame } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BOX_X, CAVE_ROOF, CAVE_YAW, VANE_TILT, caveBoxCue, caveSymbol, caveFrame, type CaveState } from '@bigwalk/shared';
import type { Game } from '../../game/Game';
import { shapeTexture } from '../../util/canvasArt';
import { graniteMaterial, rockGeometry } from '../../world/Boulders';
import { MAT, emissive, readableInk } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { AnchorGroup, Box, CagedBulb, usePuzzle } from '../common';

/**
 * Puzzle 04 — the cliff overlook (blue telescope, 3-position dial, pressure pedal, line lamp) and the
 * granite sea cave with three armoured lockboxes and a roof weathervane showing the live symbol.
 */

export function CliffAndCave({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<CaveState>(game, '04-cave-telescope-box');
  const frame = rt.geom.frame;
  const cave = useMemo(() => caveFrame(), []);
  const beacon = rt.geom.points.beacon;
  const scopeWorld = rt.geom.interactables.find((i) => i.id === 'p04:scope')!;

  const dialPointer = useRef<THREE.Group>(null!);
  const pedal = useRef<THREE.Mesh>(null!);
  const scope = useRef<THREE.Group>(null!);
  const lids = useRef<THREE.Group[]>([]);
  const vane = useRef<THREE.Group>(null!);
  const vaneMats = useMemo(() => [0, 1, 2].map((k) => readableInk(shapeTexture(k, '#f7d34a'))), []);
  const vaneFace = useRef<THREE.Mesh>(null!);
  const jamLight = useMemo(() => emissive('#ff2a1a', 0), []);
  const beaconLamp = useMemo(() => emissive('#ffb02e', 2), []);
  // Shape k on the dial and on lockbox k (one material each, shared by both sites).
  const shapeMats = useMemo(() => [0, 1, 2].map((k) => readableInk(shapeTexture(k))), []);

  // Every cave rock is fixed world-space geometry: one merged mesh (like the island boulders).
  const rocks = useMemo(() => {
    const c = (x: number, z: number) => cave.p(x, 0, z);
    const specs = [
      { ...c(-3.9, 1.2), r: 1.6, h: 4.5, sx: 0.65, sz: 1.9, yaw: CAVE_YAW, seed: 11, lichen: 0.8 },
      { ...c(3.9, 1.2), r: 1.6, h: 4.5, sx: 0.65, sz: 1.9, yaw: CAVE_YAW, seed: 12, lichen: 0.8 },
      { ...c(0, 4.7), r: 4.4, h: 4.7, sx: 1, sz: 0.32, yaw: CAVE_YAW, seed: 13, lichen: 0.6 },
      { ...c(-5.8, 1.8), r: 2.6, h: 4.4, yaw: 0.3, seed: 14, lichen: 0.9 },
      { ...c(5.8, 1.6), r: 2.5, h: 4.2, yaw: 1.2, seed: 15, lichen: 0.9 },
      { ...c(0, 6.6), r: 3.4, h: 5.3, yaw: 2.1, seed: 16, lichen: 1 },
    ].map((s) => ({ ...s, y: cave.y - 0.4 }));
    const roof = rockGeometry({ ...c(0, 1.5), y: cave.y + CAVE_ROOF.y0 + 0.1, r: 4.3, h: 0.9, sx: 1.05, sz: 0.85, yaw: CAVE_YAW, seed: 17, lichen: 1 }, 3);
    return mergeGeometries([...specs.map((s) => rockGeometry(s, 3)), roof])!;
  }, [cave]);

  // The tube always aims at the cave roof (a fixed point), so it is aimed once and then merges with the cliff.
  useLayoutEffect(() => void scope.current.lookAt(beacon.x, beacon.y, beacon.z), [beacon]);

  useFrame(({ clock }) => {
    const s = state();
    const t = game.sim.time;
    dialPointer.current.rotation.y = -s.dial * ((Math.PI * 2) / 3);
    pedal.current.position.y = s.pedal ? 0.02 : 0.07;
    lids.current.forEach((lid, k) => lid && (lid.rotation.x = caveBoxCue(s, k) === 'opened' ? 1.6 : 0));
    // Swings gently in the sea breeze but keeps its tilted face turned up toward the cliff telescope (-Z).
    vane.current.rotation.y = Math.PI + Math.sin(clock.elapsedTime * 0.5) * 0.25;
    const symbol = caveSymbol(s, rt.geom.points.pedal, game.me);
    vaneFace.current.visible = symbol !== null;
    if (symbol !== null) vaneFace.current.material = vaneMats[symbol];
    const jam = t < s.jammedUntil;
    jamLight.emissiveIntensity = jam ? (Math.sin(clock.elapsedTime * 14) > 0 ? 3 : 0.2) : 0;
    jamLight.color.set(jam ? '#ff2a1a' : '#3a1010');
    beaconLamp.emissiveIntensity = s.unlocked ? 2.3 : 0;
  });

  return (
    <>
      {/* Cliff cluster (73 m from the cave, so a batch of its own). The dial pointer and pedal move (noBatch). */}
      <StaticBatch name="p04-cliff">
        <AnchorGroup frame={frame}>
          {/* Telescope on a tripod */}
          <group position={[0, 0, -5.6]}>
            {[0, 1, 2].map((i) => {
              const a = (i / 3) * Math.PI * 2;
              return <Box key={i} size={[0.05, 1.3, 0.05]} position={[Math.cos(a) * 0.25, 0.6, Math.sin(a) * 0.25]} rotation={[Math.sin(a) * 0.2, 0, -Math.cos(a) * 0.2]} material={MAT.iron} />;
            })}
          </group>
          {/* Dial on a post */}
          <group position={[1.7, 0, -4.9]}>
            <Box size={[0.12, 0.9, 0.12]} position={[0, 0.45, 0]} material={MAT.iron} />
            <mesh position={[0, 0.94, 0]} material={MAT.blueSteel} castShadow>
              <cylinderGeometry args={[0.36, 0.36, 0.06, 32]} />
            </mesh>
            {[0, 1, 2].map((k) => {
              const a = (k * Math.PI * 2) / 3;
              return (
                <mesh key={k} position={[Math.sin(a) * 0.2, 0.975, -Math.cos(a) * 0.2]} rotation={[-Math.PI / 2, 0, -a]} material={shapeMats[k]}>
                  <planeGeometry args={[0.17, 0.17]} />
                </mesh>
              );
            })}
            <group ref={dialPointer} userData={{ noBatch: true }} position={[0, 0.99, 0]}>
              <Box size={[0.05, 0.04, 0.32]} position={[0, 0, -0.14]} material={MAT.safetyRed} />
              <mesh material={MAT.safetyRed}>
                <cylinderGeometry args={[0.06, 0.06, 0.06, 12]} />
              </mesh>
            </group>
          </group>
          {/* Pressure pedal + line lamp */}
          <mesh ref={pedal} userData={{ noBatch: true }} position={[-1.3, 0.07, -4.9]} material={MAT.steel} receiveShadow>
            <boxGeometry args={[1.2, 0.08, 1.2]} />
          </mesh>
          <Box size={[1.4, 0.04, 1.4]} position={[-1.3, 0.02, -4.9]} material={MAT.darkConcrete} cast={false} />
          <Box size={[0.08, 1.4, 0.08]} position={[-2.5, 0.7, -4.55]} material={MAT.iron} />
          <CagedBulb
            position={[-2.5, 1.45, -4.5]}
            color={() => {
              const s = state();
              if (s.opened) return '#3dff6b';
              if (s.unlocked) return '#3dff6b';
              if (s.pedal) return '#ffb02e';
              return null;
            }}
          />
        </AnchorGroup>
        {/* Telescope tube in world space so it can aim at the cave roof */}
        <group ref={scope} position={[scopeWorld.x, scopeWorld.y, scopeWorld.z]}>
          <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.2]} material={MAT.blueSteel} castShadow>
            <cylinderGeometry args={[0.13, 0.09, 1.1, 16]} />
          </mesh>
          <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, -0.38]} material={MAT.yellow}>
            <cylinderGeometry args={[0.07, 0.07, 0.14, 12]} />
          </mesh>
        </group>
      </StaticBatch>

      {/* The sea cave */}
      <mesh geometry={rocks} material={graniteMaterial} castShadow receiveShadow />
      <group position={[cave.p(0, 0, 0).x, cave.y, cave.p(0, 0, 0).z]} rotation={[0, CAVE_YAW, 0]}>
        {/* Seen through the cliff scope: the lids and the vane move and the vane swaps its symbol (noBatch); the
            bulbs, jam light and beacon keep their own animated materials, which the merge leaves alone. */}
        <StaticBatch name="p04-cave">
          {BOX_X.map((x, k) => (
            <group key={k} position={[x, 0, 2.7]}>
              <Box size={[1, 0.75, 0.84]} position={[0, 0.375, 0]} material={MAT.steel} />
              <group ref={(g) => void (g && (lids.current[k] = g))} userData={{ noBatch: true }} position={[0, 0.75, 0.42]}>
                <Box size={[1.02, 0.12, 0.86]} position={[0, 0.06, -0.43]} material={MAT.darkConcrete} />
              </group>
              <mesh position={[0, 0.42, -0.425]} rotation={[0, Math.PI, 0]} material={shapeMats[k]}>
                <planeGeometry args={[0.46, 0.46]} />
              </mesh>
              <Box size={[0.12, 0.16, 0.05]} position={[0.36, 0.55, -0.44]} material={MAT.yellow} />
              <CagedBulb position={[0, 1.2, 0]} scale={2} light color={() => {
                const cue = caveBoxCue(state(), k);
                return cue === 'ready' ? '#ffb02e' : cue === 'opened' ? '#3dff6b' : null;
              }} />
            </group>
          ))}
          <mesh position={[0, 1.6, 3.1]} material={jamLight}>
            <sphereGeometry args={[0.14, 16, 12]} />
          </mesh>
          {/* Roof weathervane: the active symbol tilts up toward the cliff, readable only from above */}
          <group position={[0, CAVE_ROOF.h + 0.15, 1.2]}>
            <Box size={[0.08, 0.6, 0.08]} position={[0, 0.3, 0]} material={MAT.iron} />
            <group ref={vane} userData={{ noBatch: true }} position={[0, 0.62, 0]}>
              <group rotation={[-VANE_TILT, 0, 0]}>
                <mesh ref={vaneFace} material={vaneMats[0]} castShadow>
                  <circleGeometry args={[0.85, 32]} />
                </mesh>
                <mesh position={[0, 0, -0.02]} material={MAT.iron}>
                  <circleGeometry args={[0.9, 32]} />
                </mesh>
              </group>
            </group>
            <mesh position={[0.9, 0.2, 0]} material={beaconLamp}>
              <sphereGeometry args={[0.16, 14, 10]} />
            </mesh>
          </group>
        </StaticBatch>
      </group>
    </>
  );
}
