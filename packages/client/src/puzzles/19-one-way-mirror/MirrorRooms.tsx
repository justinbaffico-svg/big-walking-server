import { clueInRoom } from '@bigwalk/shared';
import { useMemo } from 'react';
import * as THREE from 'three';
import { MIRROR_TILES, mirrorPeg, mirrorScreen, type MirrorState } from '@bigwalk/shared';
import { Lamp } from '../../fx/LightPool';
import type { Game } from '../../game/Game';
import { canvasTexture } from '../../util/canvasArt';
import { MAT, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { PuzzleMechanics } from '../Mechanics';
import { AnchorGroup, Box, PictogramPlate, usePuzzle } from '../common';
import { EvaluationPanel, GourdClamp, SymbolScreen } from '../contraptions';
import { Floor, HookRail, PressButton, SignalBulb, SolidShell, roomFaces, tiled } from '../authentic';

/**
 * Black Tower one-way mirror rooms (research BT-1, evidence 23): two green-and-cream classrooms under
 * one flat roof. The builder's side sees only its own reflection in a black glass panel with one caged
 * red bulb above it; from the observer's side the same panel is a faint, clear window. Tiles stand on
 * little easels, the five hooks hang on a timber rail, and the five target screens face the observer.
 */
const ID = '19-one-way-mirror';
const charcoal = matte('#2a2c30', 0.85);

function wainscot(): THREE.CanvasTexture {
  return canvasTexture('wainscot-green', 256, (c) => {
    c.fillStyle = '#e8dcc2';
    c.fillRect(0, 0, 256, 256);
    c.fillStyle = '#5c7d4c';
    c.fillRect(0, 150, 256, 106);
    c.fillStyle = '#3f5a35';
    c.fillRect(0, 146, 256, 6);
  });
}

export function MirrorRooms({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<MirrorState>(game, ID);
  const f = rt.geom.frame;
  const centre = { x: f.x, z: f.z };
  const inner = useMemo(() => new THREE.MeshStandardMaterial({ map: wainscot(), roughness: 0.9 }), []);
  const floor = useMemo(() => tiled(canvasTexture('lino-green', 64, (c) => {
    c.fillStyle = '#7d8f78';
    c.fillRect(0, 0, 64, 64);
    c.fillStyle = '#71836c';
    c.fillRect(0, 0, 32, 32);
    c.fillRect(32, 32, 32, 32);
  }), 12, 9), []);
  // One-way glass: black and glossy from the builder's side, a faint clear tint from the observer's.
  const mirrorFace = useMemo(() => new THREE.MeshStandardMaterial({ color: '#0a0b0d', roughness: 0.05, metalness: 0.9, side: THREE.FrontSide }), []);
  const windowFace = useMemo(() => new THREE.MeshStandardMaterial({ color: '#9fb8c4', transparent: true, opacity: 0.12, roughness: 0.05, depthWrite: false, side: THREE.FrontSide }), []);
  const s = () => state();
  const y = f.yaw;
  // One batch for both rooms. The one-way pane is untouched: its window face is transparent (skipped) and the
  // mirror face has a material of its own. The shared machines mark their own moving parts.
  return (
    <StaticBatch name={ID}>
      <SolidShell rt={rt} paint={(b) => (b.id === 'p19:wall' && b.kind === 'box' ? roomFaces(b, centre, inner, charcoal) : b.id === 'p19:roof' ? charcoal : null)} />
      <AnchorGroup frame={f}>
        <Floor x0={-6} x1={6} z0={-4.5} z1={4.5} material={floor} />
        {/* Partition: solid around the one-way pane (z -2.5..2.5, y 0.6..2.8). */}
        <Box size={[0.2, 3.6, 2]} position={[0, 1.8, -3.5]} material={inner} />
        <Box size={[0.2, 3.6, 2]} position={[0, 1.8, 3.5]} material={inner} />
        <Box size={[0.2, 0.6, 5]} position={[0, 0.3, 0]} material={inner} />
        <Box size={[0.2, 0.8, 5]} position={[0, 3.2, 0]} material={inner} />
        <mesh position={[-0.02, 1.7, 0]} rotation={[0, -Math.PI / 2, 0]} material={mirrorFace}>
          <planeGeometry args={[5, 2.2]} />
        </mesh>
        <mesh position={[0.02, 1.7, 0]} rotation={[0, Math.PI / 2, 0]} material={windowFace}>
          <planeGeometry args={[5, 2.2]} />
        </mesh>
        <Box size={[0.26, 0.08, 5.1]} position={[0, 0.6, 0]} material={MAT.iron} />
        <Box size={[0.26, 0.08, 5.1]} position={[0, 2.8, 0]} material={MAT.iron} />
        {/* The builder's single red bulb over the glass. */}
        <SignalBulb position={[-0.3, 3.05, 0.6]} lamp={() => s().lamp} game={game} />
        <Box size={[0.2, 0.06, 0.06]} position={[-0.18, 3.25, 0.6]} material={MAT.iron} cast={false} />
        {/* Builder: easels, hook rail, tick-down box. */}
        {MIRROR_TILES.map(([x, z], i) => (
          <group key={i} position={[x, 0, z]} rotation={[0, z < 0 ? 0 : Math.PI, 0]}>
            {[-0.18, 0.18].map((dx) => (
              <mesh key={dx} material={MAT.wood} position={[dx, 0.3, 0.06]} rotation={[0.18, 0, 0]}>
                <boxGeometry args={[0.04, 0.62, 0.04]} />
              </mesh>
            ))}
            <mesh material={MAT.wood} position={[0, 0.3, -0.12]} rotation={[-0.35, 0, 0]}>
              <boxGeometry args={[0.04, 0.64, 0.04]} />
            </mesh>
            <Box size={[0.5, 0.04, 0.08]} position={[0, 0.33, 0.04]} material={MAT.lightWood} cast={false} />
          </group>
        ))}
        <HookRail position={[-5.77, 1.62, 0]} yaw={Math.PI / 2} length={4.2} hooks={[0, 1, 2, 3, 4].map((i) => -mirrorPeg(i).z)} />
        <EvaluationPanel at={{ x: -5.72, y: 2.62, z: mirrorPeg(2).z }} yaw={Math.PI / 2} spacing={0.8} state={() => s().evaluator} />
        {/* Observer: five target screens on the north wall, dark until both doors seal. */}
        {[0, 1, 2, 3, 4].map((i) => (
          <SymbolScreen key={i} at={mirrorScreen(i)} symbol={() => (clueInRoom(rt.geom, game.me, 'p19:observer', s().cluesVisible) ? s().targets[i] : null)} />
        ))}
        <PictogramPlate kind="soundproof" position={[3, 3.0, 4.32]} rotation={[0, Math.PI, 0]} size={0.3} bg="#3a0d0a" glow={() => s().door === 'sealed'} />
        <PictogramPlate kind="walkie-off" position={[-3, 3.0, 4.32]} rotation={[0, Math.PI, 0]} size={0.3} />
        {/* Lights */}
        {[-3, 3].map((x) => (
          <group key={x} position={[x, 3.5, 0]}>
            <Box size={[1.6, 0.08, 0.3]} position={[0, 0, 0]} material={MAT.white} cast={false} />
            <Lamp position={[0, -0.3, 0]} intensity={8} distance={9} decay={1.6} color="#fff1d6" />
          </group>
        ))}
        {/* Two big green-grey pillars flank the entrance front. */}
        {[-7.6, 7.6].map((x) => (
          <mesh key={x} position={[x, 3, 5.5]} material={matte('#5d6b5f', 0.9)} castShadow>
            <cylinderGeometry args={[0.9, 1.0, 6, 20]} />
          </mesh>
        ))}
        <GourdClamp at={{ x: 0, y: 1, z: 6.2 }} ground={0} yaw={0} color={rt.plugin.rewardColor} released={() => s().solved} />
      </AnchorGroup>
      <PressButton game={game} id="p19:door:a" yaw={y + Math.PI} color="yellow" pictogram={() => (s().door === 'sealed' ? 'doors-reset' : 'doors-close')} />
      <PressButton game={game} id="p19:door:b" yaw={y + Math.PI} color="yellow" pictogram={() => (s().door === 'sealed' ? 'doors-reset' : 'doors-close')} />
      <PressButton game={game} id="p19:light" yaw={y + Math.PI / 2} color="red" mount="pedestal" floorY={f.y} />
      <PressButton game={game} id="p19:submit" yaw={y + Math.PI / 2} color="green" mount="plunger" pictogram="submit" wallGap={0.26} />
      <PuzzleMechanics game={game} id={ID} />
    </StaticBatch>
  );
}
