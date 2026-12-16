import { clueInRoom } from '@bigwalk/shared';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { EASELS, HUT, PEG_SPACING, pegLocal, refCellLocal, type PegboardState } from '@bigwalk/shared';
import { SymbolScreen, EvaluationPanel } from '../Mechanics';
import { GourdClamp } from '../contraptions';
import { Lamp, type LampLight } from '../../fx/LightPool';
import type { Game } from '../../game/Game';
import { corkTexture, meshTexture, referenceBoardTexture } from '../../util/canvasArt';
import { MAT, emissive } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { AnchorGroup, Box, usePuzzle } from '../common';

/**
 * Puzzle 01 — cobalt corrugated Quonset hut, crimson interior, wire-mesh partition, blue-framed cork
 * pegboard and the observer's reference board (refs: bigwalk_jun26_08, gif_03, gif_05).
 */

const R = 4.5;

function shellGeometry(radius: number, t0: number, t1: number, corrugate: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius, radius, HUT.hx * 2, 72, 1, true, t0, t1 - t0);
  g.rotateZ(Math.PI / 2);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const a = Math.atan2(y, z);
    const k = 1 + (Math.sin(a * 70) * corrugate) / radius;
    pos.setY(i, y * k);
    pos.setZ(i, z * k);
  }
  g.computeVertexNormals();
  return g;
}

function endWallGeometry(doors: Array<[number, number, number]>, windows: Array<[number, number, number, number]>): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-R, 0);
  s.absarc(0, 0, R, Math.PI, 0, true);
  s.lineTo(-R, 0);
  for (const [z0, z1, h] of doors) {
    const hole = new THREE.Path();
    hole.moveTo(z0, 0.05);
    hole.lineTo(z1, 0.05);
    hole.lineTo(z1, h);
    hole.lineTo(z0, h);
    hole.lineTo(z0, 0.05);
    s.holes.push(hole);
  }
  for (const [z0, z1, y0, y1] of windows) {
    const hole = new THREE.Path();
    hole.moveTo(z0, y0);
    hole.lineTo(z1, y0);
    hole.lineTo(z1, y1);
    hole.lineTo(z0, y1);
    hole.lineTo(z0, y0);
    s.holes.push(hole);
  }
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.14, bevelEnabled: false, curveSegments: 24 });
  g.rotateY(-Math.PI / 2);
  return g;
}

/**
 * Every hole corner must stay well inside the R = 4.5 arch: a hole that pokes outside the shape breaks
 * ExtrudeGeometry's triangulation and smears a wall triangle across the doorway. Collision gaps in
 * 01-blue-pegboard.ts match these door spans.
 */
const DOORS_EAST: Array<[number, number, number]> = [
  [-3.3, -2.0, 2.2],
  [0.4, 2.6, 2.9],
];
// Raised clear of the staggered sliding-door tracks (top track at 3.04 m) and parked leaves.
const WINDOWS_EAST: Array<[number, number, number, number]> = [[-1.4, -0.4, 3.22, 3.92]];
const WINDOWS_WEST: Array<[number, number, number, number]> = [[-3.2, -2.2, 1.6, 2.6]];

export function PegboardHut({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<PegboardState>(game, '01-blue-pegboard');
  const frame = rt.geom.frame;

  const geo = useMemo(
    () => ({
      shellA: shellGeometry(R, 0, Math.PI * 0.43, 0.05),
      shellB: shellGeometry(R, Math.PI * 0.57, Math.PI, 0.05),
      innerA: shellGeometry(R - 0.08, 0, Math.PI * 0.43, 0.0),
      innerB: shellGeometry(R - 0.08, Math.PI * 0.57, Math.PI, 0.0),
      east: endWallGeometry(DOORS_EAST, WINDOWS_EAST),
      west: endWallGeometry([], WINDOWS_WEST),
    }),
    [],
  );
  const innerRed = useMemo(() => new THREE.MeshStandardMaterial({ color: '#a3171d', roughness: 0.92, side: THREE.BackSide }), []);
  const meshMat = useMemo(() => {
    const t = meshTexture().clone();
    t.needsUpdate = true;
    t.repeat.set(9 / 0.3, 4.2 / 0.3);
    return new THREE.MeshStandardMaterial({ map: t, alphaTest: 0.4, transparent: false, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.3 });
  }, []);
  const corkMat = useMemo(() => new THREE.MeshStandardMaterial({ map: corkTexture(), roughness: 0.95 }), []);

  const tube = useMemo(() => emissive('#eef6ff', 2.5), []);
  const light = useRef<LampLight>(null!);
  const color = useMemo(() => new THREE.Color(), []);

  useFrame(({ clock }) => {
    const s = state();
    const t = game.sim.time;
    if (s.solved) color.set('#3dff8b');
    else if (t < s.flashUntil) color.set(Math.sin(clock.elapsedTime * 30) > 0 ? '#ff3b30' : '#551010');
    else color.set('#f2f6ff');
    tube.color.copy(color);
    tube.emissive.copy(color);
    light.current.color.copy(color);
    light.current.intensity = 9 + Math.sin(clock.elapsedTime * 50) * 0.3;
  });

  return (
    <AnchorGroup frame={frame}>
      {/* The hut never moves, so it draws as one mesh per material. The clue screens, evaluation box and gourd
          clamp come along: their lit planes, flaps, jaws and prize opt out (noBatch) and their bulbs have materials
          of their own, which the merge leaves alone. */}
      <StaticBatch name="p01-hut">
        {/* Floor */}
        <Box size={[HUT.hx * 2, 0.04, HUT.wallZ * 2]} position={[0, 0.02, 0]} material={MAT.lightWood} cast={false} />
        {/* Corrugated cobalt shell with a long skylight slot, crimson inside */}
        <mesh geometry={geo.shellA} material={MAT.cobalt} castShadow receiveShadow />
        <mesh geometry={geo.shellB} material={MAT.cobalt} castShadow receiveShadow />
        <mesh geometry={geo.innerA} material={innerRed} receiveShadow />
        <mesh geometry={geo.innerB} material={innerRed} receiveShadow />
        <mesh geometry={geo.east} material={MAT.cobalt} position={[HUT.hx, 0, 0]} castShadow receiveShadow />
        <mesh geometry={geo.west} material={MAT.cobalt} position={[-HUT.hx + 0.14, 0, 0]} castShadow receiveShadow />
        {/* Yellow trims */}
        {DOORS_EAST.map(([z0, z1, h], i) => (
          <group key={i} position={[HUT.hx + 0.08, 0, 0]}>
            <Box size={[0.08, 0.14, z1 - z0 + 0.28]} position={[0, h + 0.07, (z0 + z1) / 2]} material={MAT.yellow} />
            <Box size={[0.08, h, 0.14]} position={[0, h / 2, z0 - 0.07]} material={MAT.yellow} />
            <Box size={[0.08, h, 0.14]} position={[0, h / 2, z1 + 0.07]} material={MAT.yellow} />
          </group>
        ))}
        {[...WINDOWS_EAST.map((w) => [HUT.hx + 0.08, w] as const), ...WINDOWS_WEST.map((w) => [-HUT.hx - 0.02, w] as const)].map(([x, [z0, z1, y0, y1]], i) => (
          <group key={i} position={[x, 0, 0]}>
            <Box size={[0.08, y1 - y0 + 0.2, z1 - z0 + 0.2]} position={[0, (y0 + y1) / 2, (z0 + z1) / 2]} material={MAT.yellow} />
            <Box size={[0.1, y1 - y0, z1 - z0]} position={[0, (y0 + y1) / 2, (z0 + z1) / 2]} material={MAT.glassDark} />
          </group>
        ))}
        {/* Roof trusses: tie beam, king post and two rafters from the beam ends to the post top, all inside r < 4.35 */}
        {[-5.2, -2, 1.2, 4.4].map((x) => (
          <group key={x} position={[x, 0, 0]}>
            <Box size={[0.2, 0.22, 5.2]} position={[0, 2.85, 0]} material={MAT.wood} />
            <Box size={[0.16, 1.35, 0.16]} position={[0, 3.525, 0]} material={MAT.wood} />
            <Box size={[0.14, 0.14, 2.71]} position={[0, 3.475, -1.3]} rotation={[-0.48, 0, 0]} material={MAT.wood} />
            <Box size={[0.14, 0.14, 2.71]} position={[0, 3.475, 1.3]} rotation={[0.48, 0, 0]} material={MAT.wood} />
          </group>
        ))}
        {/* Partition: solid crimson section + black wire mesh */}
        <Box size={[5, 4.1, 0.12]} position={[-4.5, 2.05, HUT.partitionZ]} material={MAT.crimson} />
        <mesh material={meshMat} position={[2.5, 2.1, HUT.partitionZ]}>
          <planeGeometry args={[9, 4.2]} />
        </mesh>
        {[-2, 0.5, 3, 5.5].map((x) => (
          <Box key={x} size={[0.1, 4.1, 0.1]} position={[x, 2.05, HUT.partitionZ]} material={MAT.white} />
        ))}
        <Box size={[9, 0.1, 0.12]} position={[2.5, 4.05, HUT.partitionZ]} material={MAT.white} />
        {[0,1,2,3,4].map(k=><SymbolScreen key={k} at={refCellLocal(k)} yaw={Math.PI} symbol={()=>clueInRoom(rt.geom, game.me, 'p01:observer', state().cluesVisible)?state().targets[k].symbol:null}/>)}
        {/* Black evaluation box: one tick-down screen directly under each of the five hooks. It sits low
            because the hut's arched end wall leaves no headroom above the outer hooks. */}
        <EvaluationPanel at={{ x: -6.58, y: 1.06, z: pegLocal(2).z }} yaw={Math.PI / 2} spacing={PEG_SPACING} lamp="side" state={() => state().evaluator} />
        {/* Pegboard: cork in a bright blue frame with 16 wooden pegs */}
        <group position={[-HUT.hx + 0.16, 0, 0]}>
          {/* Cork strip centred on the five hooks, narrow enough to clear the arch at the outer hook */}
          <Box size={[0.08, 1.0, 3.5]} position={[0.02, 1.75, pegLocal(2).z]} material={MAT.blueSteel} />
          <mesh material={corkMat} position={[0.07, 1.75, pegLocal(2).z]} rotation={[0, Math.PI / 2, 0]}>
            <planeGeometry args={[3.3, 0.8]} />
          </mesh>
          {Array.from({ length: 5 }, (_, i) => {
            const l = pegLocal(i);
            return (
              // At the socket itself, so a hung tablet sits centred on its peg.
              <mesh key={i} material={MAT.lightWood} position={[0.14, l.y, l.z]} rotation={[0, 0, Math.PI / 2]}>
                <cylinderGeometry args={[0.025, 0.025, 0.16, 8]} />
              </mesh>
            );
          })}
        </group>
        {/* Floor easels */}
        {EASELS.map((e, i) => (
          <group key={i} position={[e.x, 0, e.z]}>
            <Box size={[0.06, 0.9, 0.06]} position={[0.25, 0.42, 0.18]} rotation={[0.3, 0, 0]} material={MAT.wood} />
            <Box size={[0.06, 0.9, 0.06]} position={[-0.25, 0.42, 0.18]} rotation={[0.3, 0, 0]} material={MAT.wood} />
            <Box size={[0.7, 0.05, 0.12]} position={[0, 0.3, -0.05]} material={MAT.wood} />
          </group>
        ))}
        {/* Overhead clamp holding the prize over the dispense point until Submit passes */}
        <GourdClamp at={{ x: 8.6, y: 0.9, z: 4.6 }} ground={0} yaw={Math.PI / 2} color={rt.plugin.rewardColor} released={() => state().solved} />
      </StaticBatch>
      {/* Fluorescent tube over the workshop */}
      <Box size={[1.8, 0.09, 0.14]} position={[0, 3.2, 1.4]} material={tube} cast={false} />
      <Lamp ref={light} position={[0, 3, 1.4]} distance={14} decay={1.6} intensity={9} />
    </AnchorGroup>
  );
}
