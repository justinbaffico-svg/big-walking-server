import { clueInRoom } from '@bigwalk/shared';
import { useMemo } from 'react';
import * as THREE from 'three';
import { TURN_HOUSE, TURN_TILES, turnPeg, turnScreen, type TurnstileHouseState } from '@bigwalk/shared';
import { Lamp } from '../../fx/LightPool';
import type { Game } from '../../game/Game';
import { canvasTexture } from '../../util/canvasArt';
import { MAT, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { PuzzleMechanics } from '../Mechanics';
import { AnchorGroup, Box, CagedBulb, PictogramPlate, usePuzzle } from '../common';
import { EvaluationPanel, GourdClamp, SymbolScreen } from '../contraptions';
import { Floor, HookRail, PressButton, SolidShell, corrugated, roomFaces, tiled } from '../authentic';

/**
 * Blue Tower double-turnstile pattern house (research S3-1): a cobalt clapboard house split down the
 * middle, each half entered through its own floor-to-ceiling yellow turnstile. The left half is the
 * workshop (easels, hook rail, Submit), the right half the clue room whose five screens light only
 * while both halves are occupied. The vent carries the caller's voice into the workshop only.
 */
const ID = '18-turnstile-house';

export function TurnstileHouse({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<TurnstileHouseState>(game, ID);
  const f = rt.geom.frame;
  const outer = useMemo(() => tiled(corrugated('#2d55b0', '#1f3f88', 'cobalt-clap'), 8, 2, 0.6), []);
  const inner = useMemo(() => matte('#e8ecf2', 0.9), []);
  const floor = useMemo(() => tiled(canvasTexture('plank-floor', 64, (c) => {
    c.fillStyle = '#b48a5a';
    c.fillRect(0, 0, 64, 64);
    c.fillStyle = '#9c7448';
    for (let i = 0; i < 4; i++) c.fillRect(0, i * 16, 64, 2);
  }), 6, 4), []);
  const s = () => state();
  // One batch for the house; the turnstile rotors, screens and other shared machines mark their own moving parts.
  return (
    <StaticBatch name={ID}>
      <SolidShell
        rt={rt}
        paint={(b) =>
          b.id === 'p18:wall' && b.kind === 'box'
            ? roomFaces(b, { x: f.x, z: f.z }, inner, outer)
            : b.id === 'p18:roof'
              ? MAT.blueSteel
              : b.id === 'p18:partition'
                ? inner
                : null
        }
      />
      <AnchorGroup frame={f}>
        <Floor x0={-6} x1={6} z0={-4} z1={4} material={floor} />
        {/* Gable trim and a white door frame round each turnstile. */}
        {[-3, 3].map((x) => (
          <group key={x} position={[x, 0, 4.05]}>
            <Box size={[2.0, 0.2, 0.32]} position={[0, 2.7, 0]} material={MAT.white} />
            <Box size={[0.16, 2.7, 0.32]} position={[-0.92, 1.35, 0]} material={MAT.white} />
            <Box size={[0.16, 2.7, 0.32]} position={[0.92, 1.35, 0]} material={MAT.white} />
            <PictogramPlate kind={x < 0 ? 'speaker' : 'microphone'} position={[0, 2.88, 0.2]} size={0.6} bg="#f7bf32" ink="#232428" />
          </group>
        ))}
        {/* Slatted vent high in the partition. */}
        <group position={[0, 2.95, -2.8]}>
          {[-1, 1].map(side => (
            <PictogramPlate key={side} kind={side < 0 ? 'speaker' : 'microphone'} position={[side * 0.13, -0.74, 0]}
              rotation={[0, side * Math.PI / 2, 0]} size={0.62} glow={() => s().lit && !s().solved} />
          ))}
          <Box size={[0.24, 0.5, 1.2]} position={[0, 0, 0]} material={MAT.iron} cast={false} />
          {[-0.15, -0.05, 0.05, 0.15].map((dy) => (
            <Box key={dy} size={[0.3, 0.03, 1.1]} position={[0, dy, 0]} material={MAT.steel} cast={false} />
          ))}
        </group>
        {/* Workshop: easels, the hook rail and the tick-down box. */}
        {TURN_TILES.map(([x, z], i) => (
          <group key={i} position={[x, 0, z]} rotation={[0, x < -3 ? -Math.PI / 2 : Math.PI / 2, 0]}>
            {[-0.18, 0.18].map((dx) => (
              <mesh key={dx} material={MAT.wood} position={[dx, 0.3, 0.06]} rotation={[0.18, 0, 0]}>
                <boxGeometry args={[0.04, 0.62, 0.04]} />
              </mesh>
            ))}
            <Box size={[0.5, 0.04, 0.08]} position={[0, 0.33, 0.04]} material={MAT.lightWood} cast={false} />
          </group>
        ))}
        <HookRail position={[-3, 1.62, -3.77]} length={4.6} hooks={[0, 1, 2, 3, 4].map((i) => turnPeg(i).x + 3)} />
        <EvaluationPanel at={{ x: turnPeg(2).x, y: 2.62, z: -3.72 }} spacing={0.9} state={() => s().evaluator} />
        {/* Clue room: five screens, dead unless both halves are occupied. */}
        {[0, 1, 2, 3, 4].map((i) => (
          <SymbolScreen key={i} at={turnScreen(i)} symbol={() => (clueInRoom(rt.geom, game.me, 'p18:right', s().lit && !s().solved) ? s().targets[i] : null)} />
        ))}
        <CagedBulb position={[3, 3.35, -3.6]} light color={() => (s().solved ? '#3dff6b' : s().lit ? '#ffffff' : null)} />
        {[-3, 3].map((x) => (
          <Lamp key={x} position={[x, TURN_HOUSE.h - 0.4, 0]} intensity={7} distance={8} decay={1.6} color="#fff3dc" />
        ))}
        <GourdClamp at={{ x: 0, y: 1, z: 6 }} ground={0} yaw={0} color={rt.plugin.rewardColor} released={() => s().solved} />
      </AnchorGroup>
      <PressButton game={game} id="p18:submit" yaw={f.yaw} color="green" mount="plunger" pictogram="submit" wallGap={0.14} />
      <PuzzleMechanics game={game} id={ID} />
    </StaticBatch>
  );
}
