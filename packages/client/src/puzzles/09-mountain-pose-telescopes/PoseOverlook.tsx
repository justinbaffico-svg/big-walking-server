import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { OUTCROP, OUTCROPS, aimVector, getPad, outcropRamps, outcropTops, type PoseState } from '@bigwalk/shared';
import { SymbolScreen, EvaluationPanel } from '../Mechanics';
import type { Game } from '../../game/Game';
import { symbolTexture } from '../../util/canvasArt';
import { graniteMaterial, rockGeometry } from '../../world/Boulders';
import { MAT, matte, readableInk } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { AnchorGroup, Box, CagedBulb, usePuzzle } from '../common';

/**
 * Puzzle 09 — the Red Tower overlook: a timber deck with two blue mounted telescopes, a pressure plate
 * and a diagram cabinet whose shutters open only while the plate is held. Inside, five painted rows:
 * each rock's flag symbol next to a brush-ink pose pictogram. Down in the valley, five broad granite
 * outcrops with orange lichen, each flying its symbol flag over a caged beacon and three hold-timer
 * LEDs (refs: bigwalk_jun26_03, bigwalk_keyart).
 */

const ledGeo = new THREE.SphereGeometry(0.07, 10, 8);
/** Flag poles stand this far from each top centre, toward the overlook. */
const POLE_D = 2.4;
/** Plain carved-granite tone for the ramp steps (the outcrop material relies on per-vertex colours). */
const stepMaterial = matte('#b7a993', 0.95);

/** Carved granite steps up one flank of an outcrop, following the shared ramp solid. */
function RampSteps({ ramp }: { ramp: ReturnType<typeof outcropRamps>[number] }) {
  const rise = ramp.yHigh - ramp.yLow;
  const n = Math.max(6, Math.ceil(rise / 0.24));
  const len = (ramp.hz * 2) / n;
  return (
    <group position={[ramp.x, 0, ramp.z]} rotation={[0, ramp.yaw, 0]}>
      {Array.from({ length: n }, (_, i) => {
        const top = ramp.yLow + (rise * (i + 0.5)) / n;
        const bottom = ramp.yLow - 0.8;
        return (
          <mesh key={i} material={stepMaterial} position={[0, (top + bottom) / 2, -ramp.hz + (i + 0.5) * len]} castShadow receiveShadow>
            <boxGeometry args={[1.8, top - bottom, len + 0.02]} />
          </mesh>
        );
      })}
    </group>
  );
}

export function PoseOverlook({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<PoseState>(game, '09-mountain-pose-telescopes');
  const frame = rt.geom.frame;
  const aim = rt.geom.points.aim;
  const scopes = rt.geom.interactables.filter(it=>it.kind==='scope');
  const tops = useMemo(() => outcropTops(), []);
  const ramps = useMemo(() => outcropRamps(), []);
  // The five outcrops are fixed world-space geometry: one merged mesh (like the island boulders).
  const rocks = useMemo(
    () =>
      mergeGeometries(
        OUTCROPS.map((o, k) => {
          const y = getPad(`Plot_S1_E:rock${k}`).y - OUTCROP.sink;
          return rockGeometry({ x: o.x, y, z: o.z, r: OUTCROP.r, h: OUTCROP.h, yaw: k * 1.3, seed: 90 + k, lichen: 0.9 }, 4);
        }),
      )!,
    [],
  );
  const flags = useMemo(() => [0, 1, 2, 3, 4].map((k) => readableInk(symbolTexture(k), 0.85, THREE.DoubleSide)), []);
  const leds = useMemo(() => OUTCROPS.map(() => [0, 1, 2].map(() => new THREE.MeshBasicMaterial({ color: '#2b2a20', toneMapped: false }))), []);
  const plate = useRef<THREE.Mesh>(null!);
  const tubes = useRef<THREE.Group[]>([]);
  const deckWood = useMemo(() => matte('#9a6a3e', 0.9), []);

  useFrame(() => {
    const s = state();
    plate.current.position.y = s.plate ? 0.02 : 0.06;
    OUTCROPS.forEach((_, k) => {
      leds[k].forEach((m, i) => m.color.set(s.lit[k] ? '#3dff6b' : s.progress[k] > i + 0.05 ? '#ffd21a' : '#2b2a20'));
    });
    // Telescope tubes follow whoever is looking through them (the local player), else rest on the valley.
    const me = game.me;
    scopes.forEach((sc, i) => {
      const tube = tubes.current[i];
      if (!tube) return;
      if (me && game.camera.scope && game.camera.scopeId === sc.id) {
        const a = aimVector(me.yaw, me.pitch);
        tube.lookAt(sc.x + a.x, sc.y + a.y, sc.z + a.z);
      } else tube.lookAt(sc.aim?.x ?? aim.x, sc.aim?.y ?? aim.y, sc.aim?.z ?? aim.z);
    });
  });

  return (
    <>
      <AnchorGroup frame={frame}>
        {/* The overlook deck draws as one mesh per material; the pressure plate moves (noBatch). */}
        <StaticBatch name="p09-deck">
          {/* Timber overlook deck with a front railing */}
          <Box size={[8, 0.5, 9]} position={[0, -0.2, -1.4]} material={deckWood} cast={false} />
          {[-3.5, -1.75, 0, 1.75, 3.5].map((x) => (
            <Box key={x} size={[0.04, 0.02, 9]} position={[x, 0.06, -1.4]} material={MAT.wood} cast={false} />
          ))}
          <Box size={[6.4, 0.08, 0.08]} position={[0, 1.05, -5.6]} material={MAT.safetyRed} />
          {[-3.2, -1.6, 0, 1.6, 3.2].map((x) => (
            <Box key={x} size={[0.08, 1.05, 0.08]} position={[x, 0.52, -5.6]} material={MAT.safetyRed} />
          ))}
          {/* Telescope posts */}
          {scopes.map((sc, i) => (
            <group key={sc.id} position={[i ? 1.5 : -1.5, 0, -4.4]}>
              <mesh position={[0, 0.55, 0]} material={MAT.iron} castShadow>
                <cylinderGeometry args={[0.08, 0.14, 1.1, 10]} />
              </mesh>
              <Box size={[0.3, 0.1, 0.2]} position={[0, 1.15, 0]} material={MAT.iron} />
            </group>
          ))}
          {/* Pressure plate */}
          <Box size={[1.9, 0.04, 1.9]} position={[0, 0.02, -2.4]} material={MAT.darkConcrete} cast={false} />
          <mesh ref={plate} userData={{ noBatch: true }} position={[0, 0.06, -2.4]} material={MAT.steel} receiveShadow>
            <boxGeometry args={[1.6, 0.07, 1.6]} />
          </mesh>
          <Box size={[5.3,.12,.18]} position={[0,1.65,.65]} material={MAT.wood}/>
          {[0,1,2,3,4].map(k=><mesh key={k} position={[-2.4+k*1.05,1.65,.7]} rotation={[Math.PI/2,0,0]} material={MAT.iron}><cylinderGeometry args={[.025,.025,.18,10]}/></mesh>)}
          <EvaluationPanel at={{x:0,y:2.4,z:.8}} state={()=>state().evaluator}/>
        </StaticBatch>
      </AnchorGroup>

      {/* Telescope tubes in world space so they can swing */}
      {scopes.map((sc, i) => (
        <group key={sc.id} ref={(g) => void (g && (tubes.current[i] = g))} position={[sc.x, sc.y, sc.z]}>
          <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.25]} material={MAT.blueSteel} castShadow>
            <cylinderGeometry args={[0.15, 0.1, 1.2, 16]} />
          </mesh>
          <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, -0.35]} material={MAT.yellow}>
            <cylinderGeometry args={[0.075, 0.075, 0.16, 12]} />
          </mesh>
        </group>
      ))}

      {tops.map((t,k)=><SymbolScreen key={`clue${k}`} at={{x:t.x,y:t.y+1,z:t.z-1.4}} pose symbol={()=>state().poses[k]} visible={()=>!!game.me&&Math.hypot(game.me.x-t.x,game.me.z-t.z)<3&&Math.abs(game.me.y-t.y)<1.5}/>)}
      {/* The valley outcrops, 26-44 m from the deck, get a batch of their own. The flags, beacons and hold LEDs
          read through the scopes only recolour their own materials, which merged meshes keep using; the clue
          screens above show and hide, so they stay outside. */}
      <StaticBatch name="p09-outcrops">
        <mesh geometry={rocks} material={graniteMaterial} castShadow receiveShadow />
        {ramps.map((r, k) => (
          <RampSteps key={k} ramp={r} />
        ))}
        {tops.map((t, k) => {
          // Flag pole on the overlook side of each rock top, so the scopes see the symbol face-on.
          const dx = frame.x - t.x;
          const dz = frame.z - t.z;
          const d = Math.hypot(dx, dz);
          const px = t.x + (dx / d) * POLE_D;
          const pz = t.z + (dz / d) * POLE_D;
          const yaw = Math.atan2(dx, dz);
          // Seated on the dome's curve (the tall outcrops fall away quickly from the centre).
          const y = t.y - OUTCROP.h * (1 - Math.sqrt(1 - (POLE_D / OUTCROP.r) ** 2)) + 0.05;
          return (
            <group key={k} position={[px, y, pz]} rotation={[0, yaw, 0]}>
              <mesh position={[0, 1.6, 0]} material={MAT.iron} castShadow>
                <cylinderGeometry args={[0.05, 0.06, 3.2, 8]} />
              </mesh>
              <mesh position={[0.72, 2.6, 0]} material={flags[k]} castShadow>
                <planeGeometry args={[1.3, 1.3]} />
              </mesh>
              <CagedBulb
                position={[0, 3.35, 0]}
                scale={1.6}
                light
                color={() => {
                  const s = state();
                  if (s.lit[k]) return '#3dff6b';
                  if (s.progress[k] > 0) return Math.sin(game.sim.time * 10) > 0 ? '#ffb02e' : null;
                  return null;
                }}
              />
              {/* Hold-timer LEDs face the runner standing on the rock (-Z) and the scopes (+Z). */}
              {[0, 1, 2].map((i) => (
                <group key={i} position={[0, 0.7 + i * 0.22, 0]}>
                  <mesh geometry={ledGeo} material={leds[k][i]} position={[0, 0, -0.07]} />
                  <mesh geometry={ledGeo} material={leds[k][i]} position={[0, 0, 0.07]} />
                </group>
              ))}
            </group>
          );
        })}
      </StaticBatch>
    </>
  );
}
