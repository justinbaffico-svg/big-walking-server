import { useMemo } from 'react';
import * as THREE from 'three';
import { BERM, clueInRoom, COURSE, FINISH_PODIUM_X, FINISH_Z, HEAD_PEDESTAL, PLATFORM, type CourseState } from '@bigwalk/shared';
import { Lamp } from '../../fx/LightPool';
import type { Game } from '../../game/Game';
import { symbolTexture } from '../../util/canvasArt';
import { MAT, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { PuzzleMechanics } from '../Mechanics';
import { AnchorGroup, Box, CagedBulb, PictogramPlate, usePuzzle } from '../common';
import { GourdClamp } from '../contraptions';
import { Floor, PAINT, PressButton, SolidShell } from '../authentic';

/**
 * Golden Head blindfold course (research S3-4, evidence 30): a green-floored pit inside a turfed berm
 * that the guide walks, with yellow pipe railings. A purple island splits the lanes, hemmed by tall red
 * privacy walls; a blue jump block crosses the north passage and a blue platform carries the three red
 * finish podiums. Only the live podium's lamp is lit. The Golden Head waits on its pedestal by the gate.
 */
const ID = '17-golden-head-course';

export function GoldenHeadCourse({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<CourseState>(game, ID);
  const f = rt.geom.frame;
  const berm = useMemo(() => [matte('#7a5a3a', 0.95), matte('#7a5a3a', 0.95), matte('#5f9a3c', 0.95), matte('#7a5a3a', 0.95), matte('#7a5a3a', 0.95), matte('#7a5a3a', 0.95)], []);
  const plaque = useMemo(() => new THREE.MeshStandardMaterial({ map: symbolTexture(2), roughness: 0.8 }), []);
  const s = () => state();
  const canRead = () => clueInRoom(rt.geom, game.me, 'p17:overlook', s().finishLive);
  const railX = COURSE.hx + BERM.w / 2;
  // One batch for the course (the berm's face array splits per material); the lamps' bulbs only repaint their own
  // materials and the shared machines mark their own moving parts.
  return (
    <StaticBatch name={ID}>
      <SolidShell
        rt={rt}
        paint={(b) => {
          switch (b.id) {
            case 'p17:berm':
              return berm;
            case 'p17:rail':
              return MAT.yellow;
            case 'p17:ramp':
              return MAT.darkConcrete;
            case 'p17:island':
              return PAINT.purple;
            case 'p17:privacy':
              return MAT.safetyRed;
            case 'p17:block':
            case 'p17:platform':
              return PAINT.royal;
            case 'p17:podium':
              return MAT.safetyRed;
            case 'p17:pedestal':
              return matte('#cdbf9e', 0.8);
            default:
              return null;
          }
        }}
      />
      <AnchorGroup frame={f}>
        <Floor x0={-COURSE.hx} x1={COURSE.hx} z0={-COURSE.hz} z1={COURSE.hz} material={PAINT.turf} />
        {/* Spiral plaques on the island walls (the course's emblem). */}
        {[
          [-3.85, 1.0, -Math.PI / 2],
          [3.85, 1.0, Math.PI / 2],
        ].map(([x, z, r], i) => (
          <group key={i} position={[x, 2.6, z]} rotation={[0, r, 0]}>
            <Box size={[0.62, 0.62, 0.05]} position={[0, 0, -0.03]} material={MAT.wood} cast={false} />
            <mesh material={plaque} position={[0, 0, 0.0]}>
              <planeGeometry args={[0.5, 0.5]} />
            </mesh>
          </group>
        ))}
        {/* The marked east rail is the guide's station. Mount the cages upright so
            their metal bases don't hide the illuminated glass when looking down. */}
        {[-0.5, 5.9].map(z => <Box key={z} size={[BERM.w, 0.025, 0.1]} position={[railX, BERM.h, z]} material={MAT.yellow} cast={false} />)}
        <PictogramPlate kind="lookout" position={[railX, BERM.h + 0.035, 0.55]} rotation={[-Math.PI / 2, 0, -Math.PI / 2]} size={0.7} bg="#f7bf32" ink="#232428" />
        <PictogramPlate kind="lookout" position={[10.4, 1.44, 4.61]} size={0.72} bg="#f7bf32" ink="#232428" />
        {FINISH_Z.map((z, k) => (
          <group key={k}>
            <PictogramPlate kind={`dots-${k + 1}`} position={[railX, BERM.h + 0.035, z]} rotation={[-Math.PI / 2, 0, -Math.PI / 2]} size={0.43} />
            <Box size={[0.13, 0.4, 0.13]} position={[FINISH_PODIUM_X, PLATFORM.h + 1.13, z]} material={MAT.iron} />
            <group position={[FINISH_PODIUM_X, PLATFORM.h + 1.55, z]} rotation={[Math.PI, 0, 0]}>
              <CagedBulb position={[0, 0, 0]} light color={() => (s().solved ? '#3dff6b' : canRead() && s().active === k ? '#ff3424' : null)} />
            </group>
          </group>
        ))}
        {/* The Golden Head's pedestal plinth trim and its little roof. */}
        <Box size={[0.9, 0.1, 0.9]} position={[HEAD_PEDESTAL.x, 1.12, HEAD_PEDESTAL.z]} material={MAT.yellow} cast={false} />
        <Box size={[1.2, 0.08, 1.2]} position={[HEAD_PEDESTAL.x, 2.9, HEAD_PEDESTAL.z]} material={matte('#e3b22c', 0.4, 0.6)} />
        {[-0.5, 0.5].map((dx) => (
          <Box key={dx} size={[0.07, 1.8, 0.07]} position={[HEAD_PEDESTAL.x + dx, 2.0, HEAD_PEDESTAL.z - 0.5]} material={MAT.iron} />
        ))}
        <CagedBulb position={[-6, 2.65, 6.6]} color={() => (rt.geom.doors?.find((d) => d.id === 'p17:gate')?.enabled === false ? '#3dff6b' : '#ff3424')} />
        <GourdClamp at={{ x: 6, y: 1, z: 8.6 }} ground={0} yaw={0} color={rt.plugin.rewardColor} released={() => s().solved} />
        <Lamp position={[0, 6, 0]} intensity={6} distance={16} decay={1.5} color="#fff0d8" />
      </AnchorGroup>
      {FINISH_Z.map((_, k) => (
        <PressButton key={k} game={game} id={`p17:finish:${k}`} yaw={f.yaw - Math.PI / 2} color="red" wallGap={0.1} />
      ))}
      <PuzzleMechanics game={game} id={ID} />
    </StaticBatch>
  );
}
