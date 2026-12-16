import { useMemo } from 'react';
import * as THREE from 'three';
import { GLASS_DOOR, SING_HALL, boothX, singHook, type SingingState } from '@bigwalk/shared';
import { Lamp } from '../../fx/LightPool';
import type { Game } from '../../game/Game';
import { canvasTexture } from '../../util/canvasArt';
import { MAT, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { PuzzleMechanics } from '../Mechanics';
import { AnchorGroup, Box, CagedBulb, PictogramPlate, usePuzzle } from '../common';
import { EvaluationPanel, GourdClamp } from '../contraptions';
import { DotPlate, Floor, HookRail, PAINT, PressButton, SolidShell, roomFaces, tiled, wireMeshMaterial } from '../authentic';

/**
 * The singing booths (research S4-3, evidence 24): a red-and-cream striped hall with a timber floor.
 * A gridded glass wall cuts off the listening room and its five numbered booths, each with a speaker
 * grille; the white push-to-talk intercom box sits on the room side of the glass. In the hall: the
 * speaker shelf, five numbered hooks along the glass, the tick-down box over them and Submit.
 */
const ID = '16-singing-booths';
/** One material for all five speaker grilles (same look as the old inline ones), so they batch into one draw. */
const grille = new THREE.MeshStandardMaterial({ color: '#1a1a1d', roughness: 0.9 });

export function SingingHall({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<SingingState>(game, ID);
  const f = rt.geom.frame;
  const stripes = useMemo(() => tiled(canvasTexture('hall-stripes', 128, (c) => {
    for (let i = 0; i < 8; i++) {
      c.fillStyle = i % 2 ? '#e9dcc0' : '#b8231c';
      c.fillRect(i * 16, 0, 16, 128);
    }
  }), 6, 1, 0.8), []);
  const floor = useMemo(() => tiled(canvasTexture('hall-planks', 64, (c) => {
    c.fillStyle = '#b98d5b';
    c.fillRect(0, 0, 64, 64);
    c.fillStyle = '#a77b4b';
    for (let i = 0; i < 4; i++) c.fillRect(0, i * 16 + 15, 64, 1);
    c.fillRect(31, 0, 1, 16);
    c.fillRect(11, 16, 1, 16);
    c.fillRect(47, 32, 1, 16);
  }), 7, 5), []);
  const glass = useMemo(() => new THREE.MeshStandardMaterial({ color: '#cfe9e4', transparent: true, opacity: 0.18, roughness: 0.04, metalness: 0.2, depthWrite: false }), []);
  const grid = useMemo(() => wireMeshMaterial('#16161a', 3), []);
  const s = () => state();
  const g = GLASS_DOOR;
  // One batch for the hall and the booths: the glass is transparent and skipped, and the shared machines mark their
  // own moving parts.
  return (
    <StaticBatch name={ID}>
      <SolidShell
        rt={rt}
        paint={(b) =>
          b.id === 'p16:wall' && b.kind === 'box'
            ? roomFaces(b, { x: f.x, z: f.z }, PAINT.barnRed, stripes)
            : b.id === 'p16:roof'
              ? matte('#7d2a1c', 0.8)
              : b.id === 'p16:glass'
                ? glass
                : b.id === 'p16:booth'
                  ? MAT.lightWood
                  : b.id === 'p16:rack'
                    ? MAT.wood
                    : null
        }
      />
      <AnchorGroup frame={f}>
        <Floor x0={SING_HALL.x0} x1={SING_HALL.x1} z0={SING_HALL.z0} z1={SING_HALL.z1} material={floor} />
        {/* Black grid lines over the glass, both faces. */}
        {[
          [(SING_HALL.x0 + g.x - g.width / 2) / 2, g.x - g.width / 2 - SING_HALL.x0],
          [(g.x + g.width / 2 + SING_HALL.x1) / 2, SING_HALL.x1 - g.x - g.width / 2],
        ].map(([x, w], i) => (
          <mesh key={i} position={[x, SING_HALL.h / 2, -1]} material={grid}>
            <planeGeometry args={[w, SING_HALL.h]} />
          </mesh>
        ))}
        {/* Booths: dot-number plates and speaker grilles on the back wall. */}
        {[0, 1, 2, 3, 4].map((k) => (
          <group key={k} position={[boothX(k), 0, -4.82]}>
            <DotPlate k={k} position={[0, 2.6, 0.02]} size={0.3} />
            <mesh position={[0, 1.75, 0.02]} material={grille}>
              <circleGeometry args={[0.28, 24]} />
            </mesh>
            <Lamp position={[0, 2.2, 0.6]} intensity={1.5} distance={2.5} decay={2} color="#ffd9a8" />
          </group>
        ))}
        {/* The white intercom box on the room side of the glass. */}
        <Box size={[0.42, 0.55, 0.12]} position={[3.0, 1.45, -1.16]} material={MAT.white} />
        <PictogramPlate kind="soundproof" position={[-3, 2.9, -1.1]} rotation={[0, Math.PI, 0]} size={0.3} bg="#3a0d0a" glow={() => s().door === 'sealed'} />
        {/* Hall: numbered hooks along the glass under the tick-down box. */}
        <HookRail pegDepth={0.23} position={[0, 1.38, -0.84]} length={9.4} hooks={[0, 1, 2, 3, 4].map((k) => singHook(k).x)} />
        {[0, 1, 2, 3, 4].map((k) => (
          <DotPlate key={k} k={k} position={[boothX(k), 1.95, -0.84]} size={0.2} />
        ))}
        <EvaluationPanel at={{ x: 0, y: 2.62, z: -0.82 }} spacing={2} state={() => s().evaluator} />
        <Lamp position={[0, SING_HALL.h - 0.4, 2]} intensity={10} distance={12} decay={1.5} color="#fff0d8" />
        <Lamp position={[0, SING_HALL.h - 0.4, -3]} intensity={6} distance={9} decay={1.6} color="#fff0d8" />
        <CagedBulb position={[0, 3.25, 4.75]} color={() => (s().solved ? '#3dff6b' : s().door === 'sealed' ? '#ff3424' : null)} light />
        <GourdClamp at={{ x: 4.6, y: 1.0, z: 3.2 }} ground={0} yaw={-Math.PI / 2} color={rt.plugin.rewardColor} released={() => s().solved} />
      </AnchorGroup>
      <PressButton game={game} id="p16:intercom" yaw={f.yaw + Math.PI} color="red" wallGap={0.08} pictogram="soundproof" />
      <PressButton game={game} id="p16:door:room" yaw={f.yaw + Math.PI / 2} color="yellow" pictogram={() => (s().door === 'sealed' ? 'doors-reset' : 'doors-close')} />
      <PressButton game={game} id="p16:door:hall" yaw={f.yaw} color="yellow" pictogram={() => (s().door === 'sealed' ? 'doors-reset' : 'doors-close')} />
      <PressButton game={game} id="p16:submit" yaw={f.yaw} color="green" mount="plunger" pictogram="submit" wallGap={0.14} />
      <PuzzleMechanics game={game} id={ID} />
    </StaticBatch>
  );
}
