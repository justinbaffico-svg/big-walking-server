import { clueInRoom } from '@bigwalk/shared';
import { useFrame } from '@react-three/fiber';
import { useMemo } from 'react';
import * as THREE from 'three';
import { GRID, MONITOR, PLAY_ROOMS, WINDOW, floorCell, panelButton, type PlaygroundState } from '@bigwalk/shared';
import { Lamp } from '../../fx/LightPool';
import type { Game } from '../../game/Game';
import { canvasTexture, dotGridTexture } from '../../util/canvasArt';
import { MAT, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { PuzzleMechanics } from '../Mechanics';
import { AnchorGroup, Box, CagedBulb, PictogramPlate, usePuzzle } from '../common';
import { GourdClamp } from '../contraptions';
import { Floor, PAINT, PressButton, SolidShell, roomFaces, tiled } from '../authentic';

/**
 * Playground red rooms (research OPT-1, evidence 21-22). Out front: a purple slide, blue foam blocks
 * and a soft green mat. Inside: two red rooms with chequered floors sharing a red-framed interior
 * window. The kettle room has the black dot-matrix monitor on the window wall (invisible from next
 * door) and the cream-and-red 4x4 floor grid in front of the glass; the button room has the 4x4 red
 * button panel. A red corner square marks cell (0, 0) on the monitor, the floor grid and the panel.
 */
const ID = '13-playground-kettles';
const terracotta = matte('#a8452c', 0.9);

export function PlaygroundRooms({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<PlaygroundState>(game, ID);
  const f = rt.geom.frame;
  const floor = useMemo(() => tiled(canvasTexture('play-check', 64, (c) => {
    c.fillStyle = '#6b2a20';
    c.fillRect(0, 0, 64, 64);
    c.fillStyle = '#7e3427';
    c.fillRect(0, 0, 32, 32);
    c.fillRect(32, 32, 32, 32);
  }), 10, 5), []);
  const monitor = useMemo(() => new THREE.MeshBasicMaterial({ toneMapped: false }), []);
  const s = () => state();
  useFrame(() => {
    const st = s();
    const tex = dotGridTexture(st.lit, clueInRoom(rt.geom, game.me, 'p13:kettles', st.door === 'sealed' && !st.solved));
    if (monitor.map !== tex) {
      monitor.map = tex;
      monitor.needsUpdate = true;
    }
  });
  const w = WINDOW;
  const cream = matte('#efe4cc', 0.85);
  // One batch for the rooms and the playground: the glass is transparent and skipped, the monitor and bulbs only
  // repaint their own materials, and the shared machines mark their own moving parts.
  return (
    <StaticBatch name={ID}>
      <SolidShell
        rt={rt}
        paint={(b) =>
          b.id === 'p13:wall' && b.kind === 'box'
            ? roomFaces(b, { x: f.x, z: f.z }, PAINT.playRed, terracotta)
            : b.id === 'p13:partition'
              ? PAINT.playRed
              : b.id === 'p13:roof'
                ? MAT.darkConcrete
                : null
        }
      />
      <AnchorGroup frame={f}>
        <Floor x0={PLAY_ROOMS.x0} x1={PLAY_ROOMS.x1} z0={PLAY_ROOMS.z0} z1={PLAY_ROOMS.z1} material={floor} />
        {/* Kettle room floor grid in front of the window. */}
        {Array.from({ length: GRID * GRID }, (_, i) => {
          const c = floorCell(i);
          const odd = (i % GRID) + Math.floor(i / GRID);
          return <Box key={i} size={[0.76, 0.03, 0.76]} position={[c.x, 0.03, c.z]} material={i === 0 ? matte('#c8261c', 0.8) : odd % 2 ? cream : matte('#d7c9a7', 0.85)} cast={false} />;
        })}
        {/* Red-framed fixed glass in the partition. */}
        <mesh position={[0, (w.y0 + w.y1) / 2, (w.z0 + w.z1) / 2]} rotation={[0, Math.PI / 2, 0]}>
          <planeGeometry args={[w.z1 - w.z0, w.y1 - w.y0]} />
          <meshStandardMaterial color="#bfe4e2" transparent opacity={0.16} roughness={0.05} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
        {[0.25, 0.5, 0.75].map((t) => (
          <Box key={t} size={[0.06, w.y1 - w.y0, 0.04]} position={[0, (w.y0 + w.y1) / 2, w.z0 + (w.z1 - w.z0) * t]} material={MAT.safetyRed} cast={false} />
        ))}
        <Box size={[0.3, 0.08, w.z1 - w.z0 + 0.1]} position={[0, w.y0, (w.z0 + w.z1) / 2]} material={MAT.safetyRed} cast={false} />
        <Box size={[0.3, 0.08, w.z1 - w.z0 + 0.1]} position={[0, w.y1, (w.z0 + w.z1) / 2]} material={MAT.safetyRed} cast={false} />
        {/* The monitor faces into the kettle room from the window wall. */}
        <group position={[MONITOR.x, MONITOR.y, MONITOR.z]} rotation={[0, -Math.PI / 2, 0]}>
          <Box size={[0.95, 0.95, 0.1]} position={[0, 0, -0.06]} material={matte('#e3b512', 0.5)} />
          <mesh material={monitor}>
            <planeGeometry args={[0.82, 0.82]} />
          </mesh>
        </group>
        {/* Kettle mat by the west wall. */}
        <Box size={[1.9, 0.02, 1.6]} position={[-4.5, 0.02, -1.25]} material={matte('#3d5aa8', 0.9)} cast={false} />
        {/* Button panel frame with the red datum square. */}
        <Box size={[2.4, 1.95, 0.08]} position={[2.42, 1.58, -5.82]} material={MAT.iron} />
        <Box size={[0.22, 0.22, 0.02]} position={[panelButton(0).x - 0.36, panelButton(0).y + 0.24, -5.77]} material={matte('#c8261c', 0.8)} cast={false} />
        {/* Ceiling lamps and the round-progress bulbs over each door inside. */}
        {[-3, 3].map((x) => (
          <Lamp key={x} position={[x, PLAY_ROOMS.h - 0.4, -3]} intensity={7} distance={8} decay={1.6} color="#ffe7d0" />
        ))}
        {[0, 1, 2].map((i) =>
          [-1, 1].map((sx) => (
            <CagedBulb key={`${i}${sx}`} position={[sx * (2.2 + i * 0.32), 2.75, -0.3]} scale={0.55} color={() => (s().round > i || s().solved ? '#3dff6b' : null)} />
          )),
        )}
        <PictogramPlate kind="walkie-off" position={[-1.45, 2.85, 0.17]} size={0.28} />
        <PictogramPlate kind="walkie-off" position={[1.45, 2.85, 0.17]} size={0.28} />
        {/* The playground out front: purple slide, blue foam blocks, green mat. */}
        <group position={[-4.5, 0, 5]} rotation={[0, 0.3, 0]}>
          <Box size={[1.2, 2.2, 1.2]} position={[0, 1.1, 0]} material={PAINT.purple} />
          <mesh position={[0, 1.15, 1.9]} rotation={[0.62, 0, 0]} material={PAINT.purple} castShadow>
            <boxGeometry args={[0.9, 0.08, 3.0]} />
          </mesh>
          <mesh position={[0, 2.2, 0]} material={PAINT.purple}>
            <torusGeometry args={[0.6, 0.08, 8, 24, Math.PI]} />
          </mesh>
        </group>
        {[
          [3.5, 4.5, 0.2],
          [4.6, 5.2, -0.3],
          [4.1, 6.1, 0.6],
        ].map(([x, z, r], i) => (
          <Box key={i} size={[0.9, 0.6, 0.9]} position={[x, 0.3, z]} rotation={[0, r, 0]} material={PAINT.royal} />
        ))}
        <Box size={[5, 0.03, 3]} position={[1, 0.02, 5.6]} material={matte('#5fa04a', 0.95)} cast={false} />
        <GourdClamp at={{ x: 0, y: 1, z: 1.8 }} ground={0} yaw={0} color={rt.plugin.rewardColor} released={() => s().solved} />
      </AnchorGroup>
      <PressButton game={game} id="p13:door:k" yaw={f.yaw + Math.PI} color="yellow" pictogram={() => (s().door === 'sealed' ? 'doors-reset' : 'doors-close')} />
      <PressButton game={game} id="p13:door:b" yaw={f.yaw + Math.PI} color="yellow" pictogram={() => (s().door === 'sealed' ? 'doors-reset' : 'doors-close')} />
      {Array.from({ length: GRID * GRID }, (_, i) => (
        <PressButton key={i} game={game} id={`p13:btn:${i}`} yaw={f.yaw} color="red" wallGap={0.06} />
      ))}
      <PuzzleMechanics game={game} id={ID} />
    </StaticBatch>
  );
}
