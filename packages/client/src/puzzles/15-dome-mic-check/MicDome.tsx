import { useFrame } from '@react-three/fiber';
import { useMemo } from 'react';
import * as THREE from 'three';
import { CHAIR, DOME_R, MIC_COUNT, MIC_PAD, MIC_ROUNDS, micStand, type DomeState } from '@bigwalk/shared';
import { Lamp } from '../../fx/LightPool';
import type { Game } from '../../game/Game';
import { canvasTexture } from '../../util/canvasArt';
import { MAT, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { PuzzleMechanics } from '../Mechanics';
import { AnchorGroup, Box, usePuzzle } from '../common';
import { GourdClamp } from '../contraptions';
import { DotPlate, PressButton, SolidShell } from '../authentic';

/**
 * Red-and-white dome sound check (research S4-2, evidence 25): a striped canvas dome over a red floor.
 * A chair faces the wall beneath a giant pair of hanging headphones; six chrome microphone stands stand
 * in an arc behind it, each with a number plate and a yellow button, and a yellow LED meter runs across
 * the floor between them. Nothing marks which microphone is live.
 */
const ID = '15-dome-mic-check';
const SEGMENT_DOTS = 6;

function ListenerSign() {
  const enamel = useMemo(() => new THREE.MeshStandardMaterial({
    map: canvasTexture('dome-listener', 512, (c) => {
      c.scale(1, 2);
      c.fillStyle = '#fff0cc';
      c.fillRect(0, 0, 512, 256);
      c.strokeStyle = c.fillStyle = '#193d3b';
      c.lineWidth = 5;
      c.strokeRect(9, 9, 494, 238);
      for (const x of [24, 488]) for (const y of [24, 232]) {
        c.beginPath();
        c.arc(x, y, 5, 0, Math.PI * 2);
        c.fill();
      }
      c.textAlign = 'center';
      c.font = 'bold 39px sans-serif';
      c.fillText('Hear a voice?', 256, 68);
      c.fillStyle = '#b12616';
      c.font = '900 52px sans-serif';
      c.fillText('Raise a hand', 256, 142);
      c.fillStyle = '#193d3b';
      c.font = 'bold 26px sans-serif';
      c.fillText('Lower it before the next call.', 256, 208);
    }),
    roughness: 0.65,
  }), []);
  return (
    <group position={[0, 1.55, -DOME_R + 0.55]}>
      {[-0.86, 0.86].map((x) => <Box key={x} position={[x, -0.8, -0.08]} size={[0.09, 1.6, 0.09]} material={MAT.iron} />)}
      <Box size={[2.34, 1.19, 0.09]} position={[0, 0, 0]} material={MAT.iron} />
      <mesh material={enamel} position={[0, 0, 0.05]}>
        <planeGeometry args={[2.28, 1.14]} />
      </mesh>
    </group>
  );
}

export function MicDome({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<DomeState>(game, ID);
  const f = rt.geom.frame;
  const canvas = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        map: (() => {
          const t = canvasTexture('dome-stripes', 256, (c) => {
            for (let i = 0; i < 16; i++) {
              c.fillStyle = i % 2 ? '#e9dcc0' : '#b8231c';
              c.fillRect(i * 16, 0, 16, 256);
            }
          }).clone();
          t.wrapS = THREE.RepeatWrapping;
          t.repeat.set(3, 1);
          t.needsUpdate = true;
          return t;
        })(),
        side: THREE.DoubleSide,
        roughness: 0.85,
      }),
    [],
  );
  // One material per round segment: its six dots always light together, and sharing lets the batch draw each
  // segment once instead of six times.
  const segments = useMemo(() => Array.from({ length: MIC_ROUNDS }, () => new THREE.MeshBasicMaterial({ color: '#3a3010', toneMapped: false })), []);
  const dots = MIC_ROUNDS * SEGMENT_DOTS;
  const s = () => state();
  useFrame(() => {
    const st = s();
    segments.forEach((m, k) => m.color.set(k < st.round || st.solved ? '#ffd21a' : '#3a3010'));
  });
  const gap = 0.16;
  // One batch for the dome: the LED segments only recolour their own materials, and the shared machines mark their
  // own moving parts.
  return (
    <StaticBatch name={ID}>
      <SolidShell rt={rt} paint={(b) => (b.id === 'p15:stand' ? MAT.steel : null)} />
      <AnchorGroup frame={f}>
        <mesh position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]} material={matte('#a3271f', 0.9)} receiveShadow>
          <circleGeometry args={[DOME_R + 0.2, 48]} />
        </mesh>
        {/* Striped canvas dome with a doorway gap toward local +Z. */}
        <mesh material={canvas} castShadow receiveShadow>
          <sphereGeometry args={[DOME_R + 0.2, 48, 18, Math.PI / 2 + gap, Math.PI * 2 - 2 * gap, 0, Math.PI / 2]} />
        </mesh>
        <mesh position={[0, 2.5, DOME_R + 0.1]} material={matte('#e9dcc0', 0.8)}>
          <torusGeometry args={[1.5, 0.15, 8, 24, Math.PI]} />
        </mesh>
        <Lamp position={[0, 6.5, 0]} intensity={14} distance={16} decay={1.4} color="#ffe6c8" />
        <ListenerSign />
        {/* The chair, facing the wall, and the giant headphones hung over it. */}
        <group position={[CHAIR.x, 0, CHAIR.z]}>
          <Box size={[0.7, 0.45, 0.6]} position={[0, 0.22, 0]} material={MAT.wood} />
          <Box size={[0.7, 0.9, 0.08]} position={[0, 0.9, 0.3]} material={MAT.wood} />
          <group position={[0, 3.2, 0]}>
            <mesh material={MAT.black}>
              <torusGeometry args={[0.9, 0.09, 10, 32, Math.PI]} />
            </mesh>
            {[-1, 1].map((sx) => (
              <group key={sx} position={[sx * 0.9, -0.25, 0]}>
                <mesh material={MAT.black} rotation={[0, 0, Math.PI / 2]}>
                  <cylinderGeometry args={[0.42, 0.42, 0.3, 24]} />
                </mesh>
                <mesh material={matte('#b8231c', 0.6)} position={[sx * -0.16, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
                  <cylinderGeometry args={[0.36, 0.36, 0.04, 24]} />
                </mesh>
              </group>
            ))}
            {[-0.5, 0.5].map((x) => (
              <mesh key={x} material={MAT.iron} position={[x, 2.2, 0]}>
                <cylinderGeometry args={[0.01, 0.01, 3.6, 4]} />
              </mesh>
            ))}
          </group>
        </group>
        {/* Microphone heads, booms and number plates. */}
        {Array.from({ length: MIC_COUNT }, (_, k) => {
          const m = micStand(k);
          return (
            <group key={k} position={[m.x, 0, m.z]}>
              {/* All six pads match the microphone pickup volumes. No live indicator. */}
              <Box size={[MIC_PAD.width, 0.01, MIC_PAD.depth]} position={[0, 0.02, MIC_PAD.offset]} material={matte('#f1b835', 0.9)} cast={false} />
              <Box size={[MIC_PAD.width - 0.12, 0.01, MIC_PAD.depth - 0.12]} position={[0, 0.026, MIC_PAD.offset]} material={matte('#2e4742', 0.95)} cast={false} />
              {[-1, 1].map((side) => (
                <group key={side} position={[0.17 * side, 0.032, MIC_PAD.offset]} rotation={[0, -0.15 * side, 0]}>
                  <mesh material={matte('#f1b835', 0.9)} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, -0.08]} scale={[0.1, 0.17, 1]}>
                    <circleGeometry args={[1, 16]} />
                  </mesh>
                  <mesh material={matte('#f1b835', 0.9)} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0.19]}>
                    <circleGeometry args={[0.08, 12]} />
                  </mesh>
                </group>
              ))}
              <mesh material={MAT.iron} position={[0, 0.02, 0]}>
                <cylinderGeometry args={[0.3, 0.32, 0.04, 16]} />
              </mesh>
              <mesh material={MAT.black} position={[0, 1.62, 0.12]} rotation={[0.5, 0, 0]}>
                <capsuleGeometry args={[0.06, 0.14, 4, 10]} />
              </mesh>
              <DotPlate k={k} position={[0, 2.0, 0.02]} size={0.22} />
            </group>
          );
        })}
        {/* Yellow LED meter on the floor between the chair and the microphones. */}
        {Array.from({ length: dots }, (_, i) => (
          <mesh key={i} material={segments[Math.floor(i / SEGMENT_DOTS)]} position={[-3.6 + i * (7.2 / (dots - 1)), 0.03, -2.6]} rotation={[-Math.PI / 2, 0, 0]}>
            <circleGeometry args={[0.07, 10]} />
          </mesh>
        ))}
        <Box size={[7.8, 0.02, 0.4]} position={[0, 0.015, -2.6]} material={MAT.black} cast={false} />
        <GourdClamp at={{ x: 2.2, y: 1.0, z: -5.6 }} ground={0} yaw={-Math.PI / 2} color={rt.plugin.rewardColor} released={() => s().solved} />
      </AnchorGroup>
      {Array.from({ length: MIC_COUNT }, (_, k) => (
        <PressButton key={k} game={game} id={`p15:btn:${k}`} yaw={f.yaw} color="yellow" wallGap={0.16} />
      ))}
      <PuzzleMechanics game={game} id={ID} />
    </StaticBatch>
  );
}
