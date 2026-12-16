import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { BUTTON_ANGLES, PARTITION_ANGLES, PAVILION, metronomeBeat, terrainHeight, rotateY, type SwitchesState } from '@bigwalk/shared';
import type { Game } from '../../game/Game';
import { MAT, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { AnchorGroup, Box, CagedBulb, usePuzzle } from '../common';

/**
 * Puzzle 02 — lime-green stilted pavilion with barred windows, radial partitions, crimson button
 * pedestals, a 4-bulb caged indicator array and a swinging metronome bell (ref: bigwalk_jun26_05).
 */

const SEG = 28;
const polar = (r: number, a: number): [number, number] => [r * Math.cos(a), r * Math.sin(a)];

const bellGeo = (() => {
  const pts = [
    new THREE.Vector2(0.02, 0.42),
    new THREE.Vector2(0.12, 0.4),
    new THREE.Vector2(0.17, 0.3),
    new THREE.Vector2(0.2, 0.12),
    new THREE.Vector2(0.27, 0.02),
    new THREE.Vector2(0.3, 0),
  ];
  return new THREE.LatheGeometry(pts, 24);
})();
const bronze = new THREE.MeshStandardMaterial({ color: '#b07a2a', roughness: 0.3, metalness: 0.85, side: THREE.DoubleSide });

export function StiltedPavilion({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<SwitchesState>(game, '02-green-stilted-switches');
  const frame = rt.geom.frame;
  const { deck, radius, wallH, rampLen } = PAVILION;
  const lime = MAT.lime;
  const limeDark = matte('#86a015', 0.92);

  const ramp = useMemo(() => {
    const footWorld = rotateY(radius + rampLen, 0, frame.yaw);
    const footY = terrainHeight(frame.x + footWorld.x, frame.z + footWorld.z) - frame.y;
    const dx = rampLen;
    const dy = deck - footY;
    const len = Math.hypot(dx, dy);
    return { cx: radius + rampLen / 2, cy: (deck + footY) / 2 - 0.2, len, angle: Math.atan2(dy, dx), footY };
  }, [frame, deck, radius, rampLen]);

  const walls = useMemo(() => {
    const out: Array<{ a: number; window: boolean }> = [];
    for (let s = 0; s < SEG; s++) {
      const a = (s / SEG) * Math.PI * 2;
      if (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < 0.12) continue;
      out.push({ a, window: s % 7 >= 2 && s % 7 <= 4 });
    }
    return out;
  }, []);
  const segLen = (2 * Math.PI * radius) / SEG + 0.06;

  const btnRefs = useRef<THREE.Mesh[]>([]);
  const bell = useRef<THREE.Group>(null!);
  const flaps = useRef<THREE.Mesh[]>([]);

  useFrame(() => {
    const s = state();
    const t = game.sim.time;
    btnRefs.current.forEach((m, i) => {
      if (!m) return;
      const down = s.pressedUntil[i] > t || s.solved;
      m.position.y = down ? 1.08 : 1.16;
    });
    const { beat, phase } = metronomeBeat(t);
    const swing = Math.sin(phase * Math.PI) * (beat === 3 ? 0.5 : 0.22) * (s.solved ? 0.2 : 1);
    bell.current.rotation.z = beat % 2 ? swing : -swing;
    const open = s.solved ? Math.min(1, (t - s.solvedAt) * 2) : 0;
    flaps.current.forEach((f, i) => f && (f.rotation.z = (i ? 1 : -1) * open * 1.8));
  });

  return (
    <AnchorGroup frame={frame}>
      {/* The pavilion draws as one mesh per material; the push domes, the bell and the hatch flaps move (noBatch). */}
      <StaticBatch name="p02-pavilion">
        {/* Stilts */}
        {Array.from({ length: 6 }, (_, k) => {
          const [x, z] = polar(6, (k * Math.PI) / 3 + Math.PI / 6);
          return (
            <mesh key={k} position={[x, deck / 2 - 2, z]} material={limeDark} castShadow receiveShadow>
              <cylinderGeometry args={[0.75, 0.8, deck + 4, 20]} />
            </mesh>
          );
        })}
        {/* Deck */}
        <mesh position={[0, deck - 0.25, 0]} material={lime} castShadow receiveShadow>
          <cylinderGeometry args={[radius + 0.1, radius + 0.1, 0.5, 64]} />
        </mesh>
        {/* Outer wall ring: solid panels + barred windows */}
        {walls.map(({ a, window }) => {
          const [x, z] = polar(radius - 0.15, a);
          return (
            <group key={a} position={[x, deck, z]} rotation={[0, -a, 0]}>
              {window ? (
                <>
                  <Box size={[0.4, 0.9, segLen]} position={[0, 0.45, 0]} material={lime} />
                  <Box size={[0.4, 0.7, segLen]} position={[0, wallH - 0.35, 0]} material={lime} />
                  {[-0.6, -0.2, 0.2, 0.6].map((o) => (
                    <mesh key={o} position={[0, 1.8, o * segLen * 0.85]} material={MAT.iron} castShadow>
                      <cylinderGeometry args={[0.04, 0.04, 1.8, 6]} />
                    </mesh>
                  ))}
                </>
              ) : (
                <Box size={[0.4, wallH, segLen]} position={[0, wallH / 2, 0]} material={lime} />
              )}
            </group>
          );
        })}
        {/* Door arch */}
        <mesh position={[radius - 0.15, deck + 2.7, 0]} rotation={[0, Math.PI / 2, 0]} material={lime} castShadow>
          <torusGeometry args={[0.95, 0.2, 10, 24, Math.PI]} />
        </mesh>
        <mesh position={[radius - 0.15, deck + wallH - 0.2, 0]} material={lime}>
          <boxGeometry args={[0.4, 0.4, 2.2]} />
        </mesh>
        {/* Ramp + supports */}
        <mesh position={[ramp.cx, ramp.cy, 0]} rotation={[0, 0, -ramp.angle]} material={lime} castShadow receiveShadow>
          <boxGeometry args={[ramp.len + 0.4, 0.4, 3]} />
        </mesh>
        {[0.3, 0.65].map((t) => {
          const x = radius + rampLen * t;
          const top = deck + (ramp.footY - deck) * t;
          return (
            <mesh key={t} position={[x, (top - 0.6 - 3) / 2, 0]} material={limeDark} castShadow>
              <cylinderGeometry args={[0.45, 0.5, top - 0.6 + 3, 14]} />
            </mesh>
          );
        })}
        {/* Radial partitions */}
        {PARTITION_ANGLES.map((a) => {
          const [x, z] = polar(5.65, a);
          return <Box key={a} size={[6.3, 2.8, 0.3]} position={[x, deck + 1.4, z]} rotation={[0, -a, 0]} material={lime} />;
        })}
        {/* Button pedestals */}
        {BUTTON_ANGLES.map((a, i) => {
          const [x, z] = polar(PAVILION.btnRadius, a);
          return (
            <group key={i} position={[x, deck, z]}>
              <mesh position={[0, 0.52, 0]} material={MAT.safetyRed} castShadow>
                <cylinderGeometry args={[0.32, 0.38, 1.05, 18]} />
              </mesh>
              <mesh ref={(m) => void (m && (btnRefs.current[i] = m))} userData={{ noBatch: true }} position={[0, 1.16, 0]} material={matte('#f2c318', 0.5)} castShadow>
                <sphereGeometry args={[0.2, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
              </mesh>
            </group>
          );
        })}
        {/* Central bell post with the caged indicator array, metronome bell and gourd hatch */}
        <mesh position={[0, deck + 1.7, 0]} material={MAT.concrete} castShadow>
          <cylinderGeometry args={[0.24, 0.3, 3.4, 14]} />
        </mesh>
        <mesh position={[0, deck + 3.45, 0]} material={MAT.iron} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.7, 0.05, 8, 32]} />
        </mesh>
        {BUTTON_ANGLES.map((a, i) => {
          const [x, z] = polar(0.7, a);
          return (
            <CagedBulb
              key={i}
              position={[x, deck + 3.2, z]}
              color={() => {
                const s = state();
                if (i >= s.active) return null;
                return s.solved || s.pressedUntil[i] > game.sim.time ? '#3dff6b' : '#ff3424';
              }}
            />
          );
        })}
        <group ref={bell} userData={{ noBatch: true }} position={[0, deck + 3.95, 0]}>
          <mesh geometry={bellGeo} material={bronze} position={[0, -0.42, 0]} castShadow />
          <mesh material={MAT.iron} position={[0, 0.05, 0]}>
            <boxGeometry args={[0.5, 0.06, 0.06]} />
          </mesh>
        </group>
        <group position={[0, deck + 3.55, 0]}>
          <Box size={[0.9, 0.12, 0.9]} position={[0, 0, 0]} material={MAT.safetyRed} />
          <mesh ref={(m) => void (m && (flaps.current[0] = m))} userData={{ noBatch: true }} position={[-0.22, 0.08, 0]} material={MAT.yellow}>
            <boxGeometry args={[0.44, 0.05, 0.8]} />
          </mesh>
          <mesh ref={(m) => void (m && (flaps.current[1] = m))} userData={{ noBatch: true }} position={[0.22, 0.08, 0]} material={MAT.yellow}>
            <boxGeometry args={[0.44, 0.05, 0.8]} />
          </mesh>
        </group>
        <mesh position={[1.1, deck + 0.15, 0.4]} scale={[1, 0.25, 1]} material={MAT.safetyRed} receiveShadow>
          <sphereGeometry args={[0.85, 24, 12]} />
        </mesh>
      </StaticBatch>
    </AnchorGroup>
  );
}
