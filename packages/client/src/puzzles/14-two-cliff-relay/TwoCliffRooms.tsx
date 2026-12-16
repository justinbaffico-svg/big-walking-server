import { clueInRoom } from '@bigwalk/shared';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import { CLIFF_FIXTURES, CLIFF_H, CLIFF_ROUNDS, ROOM_H, cliffFixture, type CliffState } from '@bigwalk/shared';
import { Lamp, type LampLight } from '../../fx/LightPool';
import type { Game } from '../../game/Game';
import { canvasTexture } from '../../util/canvasArt';
import { MAT, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { PuzzleMechanics } from '../Mechanics';
import { AnchorGroup, Box, CagedBulb, PictogramPlate, usePuzzle } from '../common';
import { GourdClamp } from '../contraptions';
import { Floor, PAINT, PressButton, SolidShell, tiled, wireMeshMaterial } from '../authentic';

/**
 * Two-cliff grey rooms (research S4-5, evidence 19): two identical grey concrete rooms on granite
 * cliffs either side of a chasm, each with a yellow wire-mesh balcony cage over the gap. The light
 * room's 24 caged bulbs sit in clusters on its walls and curved corner; the button room has a red push
 * button at every matching spot. Five meter bulbs ride each cage's lintel.
 */
const ID = '14-two-cliff-relay';

export function TwoCliffRooms({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<CliffState>(game, ID);
  const f = rt.geom.frame;
  const granite = useMemo(() => tiled(canvasTexture('granite-lichen', 128, (c) => {
    c.fillStyle = '#8f8a82';
    c.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 220; i++) {
      c.fillStyle = i % 9 === 0 ? 'rgba(217,131,44,0.55)' : `rgba(${60 + (i % 5) * 20},${60 + (i % 5) * 20},${60 + (i % 5) * 18},0.25)`;
      c.beginPath();
      c.arc((i * 53) % 128, (i * 97) % 128, 1 + (i % 4), 0, Math.PI * 2);
      c.fill();
    }
  }), 3, 2, 0.95), []);
  const mesh = useMemo(() => wireMeshMaterial('#e3b512', 5, 1.8), []);
  const litLight = useRef<LampLight>(null!);
  const s = () => state();
  useFrame(() => {
    const st = s();
    if (!clueInRoom(rt.geom, game.me, 'p14:lights', st.live) || st.lit < 0) {
      litLight.current.intensity = 0;
      return;
    }
    const p = cliffFixture(st.lit, 'A');
    litLight.current.position.set(p.x + Math.sin(p.yaw) * 0.4, p.y, p.z + Math.cos(p.yaw) * 0.4);
    litLight.current.intensity = 6;
  });
  // One batch for both cliff rooms and the chasm. The lit-fixture lamp moves but is not a mesh, so it may sit inside;
  // the bulbs only repaint their own materials and the shared machines mark their own moving parts.
  return (
    <StaticBatch name={ID}>
      <SolidShell
        rt={rt}
        paint={(b) => {
          if (b.id === 'p14:cliff') return granite;
          if (b.id === 'p14:ramp') return MAT.darkConcrete;
          if (b.id?.startsWith('p14:a:') || b.id?.startsWith('p14:b:')) return PAINT.greyConcrete;
          if (b.id === 'p14:cage') return mesh;
          if (b.id === 'p14:cage-floor') return mesh;
          return null;
        }}
      />
      <AnchorGroup frame={f}>
        {/* Chasm floor: scree. */}
        <Floor x0={-6} x1={6} z0={-5} z1={5} material={matte('#6f665a', 0.98)} />
        {/* Room floors and ceiling strip lights. */}
        {[-8, 8].map((z) => (
          <group key={z}>
            <Floor x0={-4} x1={4} z0={z - 3} z1={z + 3} y={CLIFF_H + 0.01} material={matte('#9e9a92', 0.95)} />
            <Lamp position={[0, CLIFF_H + ROOM_H - 0.4, z]} intensity={3} distance={7} decay={1.8} color="#f3efe6" />
          </group>
        ))}
        {/* Keep the centre of each mesh panel open at eye height. The
            progress repeater faces into the room above the speaking exit. */}
        {[-1, 1].map((side) => (
          <group key={side} position={[0, CLIFF_H, side * 5]} rotation={[0, side > 0 ? 0 : Math.PI, 0]}>
            <Box size={[3.05, 0.62, 0.085]} position={[0, 2.85, 0.2]} material={MAT.iron} />
            <Box size={[3.08, 0.065, 0.12]} position={[0, 3.17, 0.21]} material={MAT.yellow} />
            {[-1, 1].map((edge) => (
              <group key={edge}>
                <Box size={[0.08, 2.45, 0.36]} position={[edge * 0.64, 1.225, 0]} material={MAT.yellow} />
                <Box size={[0.09, 2.52, 0.09]} position={[edge * 1.59, 1.21, -2.56]} material={MAT.yellow} />
                <Box size={[0.09, 0.09, 2.56]} position={[edge * 1.59, 2.45, -1.28]} material={MAT.yellow} />
              </group>
            ))}
            <PictogramPlate kind="microphone" position={[-1.22, 2.85, 0.28]} size={0.41} bg="#f7bf32" />
            <PictogramPlate kind="speaker" position={[1.22, 2.85, 0.28]} size={0.41} bg="#f7bf32" />
            {Array.from({ length: CLIFF_ROUNDS }, (_, i) => (
              <CagedBulb key={i} position={[(i - 2) * 0.39, 2.82, 0.34]} scale={0.66}
                color={() => (s().round > i || s().solved ? '#3dff6b' : null)} />
            ))}
          </group>
        ))}
        {/* Light room bulbs. */}
        {CLIFF_FIXTURES.map((_, i) => {
          const p = cliffFixture(i, 'A');
          return (
            <group key={i} position={[p.x, p.y, p.z]} rotation={[0, p.yaw, 0]}>
              <Box size={[0.22, 0.22, 0.06]} position={[0, 0, 0.0]} material={MAT.iron} cast={false} />
              <CagedBulb position={[0, 0, 0.17]} scale={0.8} color={() => (clueInRoom(rt.geom, game.me, 'p14:lights', s().live) && s().lit === i ? '#fff2a0' : null)} />
            </group>
          );
        })}
        <Lamp ref={litLight} intensity={0} distance={5} decay={2} color="#fff2a0" />
        {/* Meter bulbs over both cages. */}
        {[-2.4, 2.4].map((z) =>
          Array.from({ length: CLIFF_ROUNDS }, (_, i) => (
            <CagedBulb key={`${z}:${i}`} position={[-1.0 + i * 0.5, CLIFF_H + 2.65, z]} scale={0.6} color={() => (s().round > i || s().solved ? '#3dff6b' : null)} />
          )),
        )}
        <GourdClamp at={{ x: 0, y: 1, z: 0 }} ground={0} yaw={Math.PI / 2} reach={1.4} color={rt.plugin.rewardColor} released={() => s().solved} />
      </AnchorGroup>
      {CLIFF_FIXTURES.map((_, i) => (
        <PressButton key={i} game={game} id={`p14:btn:${i}`} yaw={f.yaw + cliffFixture(i, 'B').yaw} color="red" wallGap={0.12} />
      ))}
      <PuzzleMechanics game={game} id={ID} />
    </StaticBatch>
  );
}
