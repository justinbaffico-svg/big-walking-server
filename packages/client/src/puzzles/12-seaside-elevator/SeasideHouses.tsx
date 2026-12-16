import { seasideHeadsVisible } from '@bigwalk/shared';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { ELEVATOR_RISE, HOUSE_A, HOUSE_B_Z, UPPER, elevatorHook, getPad, headScreen, type SeasideState, type Solid } from '@bigwalk/shared';
import { Lamp } from '../../fx/LightPool';
import type { Game } from '../../game/Game';
import { countLegendTexture, headsTexture } from '../../util/canvasArt';
import { MAT, matte, readableInk } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { warmCutoutShadow } from '../../world/shadowWarmup';
import { PuzzleMechanics } from '../Mechanics';
import { AnchorGroup, Box, CagedBulb, PictogramPlate, usePuzzle } from '../common';
import { GourdClamp } from '../contraptions';
import { CounterConsole, Floor, PAINT, PressButton, SolidShell, roomFaces, wireMeshMaterial, worldOf, type Paint } from '../authentic';

/**
 * Seaside beach houses (research S2-4, evidence 16-18). House A, on the main island shore: cream walls
 * braced by yellow steel L-beams, a red floor, a red steel-grating stair, the blue panel of twelve head
 * screens downstairs and, upstairs, the tile legend, the tile shelf and the timber elevator board that
 * rides up through a roof hatch. House B, across the sea channel on the islet: a mounted blue telescope
 * at its window trained on A's roof, its own legend and the blue counter console.
 */
const ID = '12-seaside-elevator';
const beamYellow = matte('#e3b512', 0.55, 0.2);
const red = matte('#b8291c', 0.85);

function HeadScreens({ state, game }: { state: () => SeasideState; game: Game }) {
  const mats = useMemo(() => Array.from({ length: 12 }, () => new THREE.MeshBasicMaterial({ color: '#0d1420', toneMapped: false })), []);
  useFrame(() => {
    const s = state();
    const on = seasideHeadsVisible(game.sim.puzzles.get(ID)!.geom, game.me, s, game.sim.time);
    mats.forEach((m, i) => {
      const map = on ? headsTexture(s.heads[i] ?? 0, i % 3) : null;
      // Only a map change needs a program update; the colour is a plain uniform.
      if (m.map !== map) {
        m.map = map;
        m.needsUpdate = true;
      }
      m.color.set(on ? '#ffffff' : '#0d1420');
    });
  });
  return (
    <group>
      <Box size={[4.8, 2.5, 0.12]} position={[0, 1.65, 3.36]} material={MAT.blueSteel} cast={false} />
      {mats.map((m, i) => {
        const h = headScreen(i);
        return (
          <mesh key={i} material={m} position={[h.x, h.y, h.z - 0.08]} rotation={[0, Math.PI, 0]}>
            <planeGeometry args={[0.86, 0.6]} />
          </mesh>
        );
      })}
    </group>
  );
}

function ElevatorBoard({ state }: { state: () => SeasideState }) {
  const g = useRef<THREE.Group>(null!);
  useFrame(() => {
    g.current.position.y = state().lift * ELEVATOR_RISE;
  });
  const h0 = elevatorHook(0),
    h6 = elevatorHook(6);
  const width = h6.x - h0.x + 0.8;
  // The board rides up through the roof: the house batch skips it, and it merges its own rigid parts once.
  return (
    <group ref={g} userData={{ noBatch: true }}>
      <StaticBatch name={`${ID}:board`}>
        {/* Timber pegboard face toward the sea (south); hooks carry the tiles. */}
        <Box size={[width, 0.95, 0.1]} position={[0, h0.y - 0.08, h0.z - 0.12]} material={MAT.lightWood} />
        {Array.from({ length: 7 }, (_, i) => (
          <mesh key={i} material={MAT.iron} position={[elevatorHook(i).x, h0.y + 0.3, h0.z - 0.05]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.02, 0.02, 0.12, 6]} />
          </mesh>
        ))}
        {/* Scissor mast under the board. */}
        {[-0.9, 0.9].map((x) => (
          <Box key={x} size={[0.08, 1.3, 0.08]} position={[x, h0.y - 1.15, h0.z - 0.2]} material={beamYellow} />
        ))}
      </StaticBatch>
    </group>
  );
}

export function SeasideHouses({ game }: { game: Game }) {
  const { gl, camera, scene } = useThree();
  const { rt, state } = usePuzzle<SeasideState>(game, ID);
  const f = rt.geom.frame;
  const bY = getPad('Plot_S2_C:b').y - f.y;
  const grating = useMemo(() => wireMeshMaterial('#b8291c', 10), []);
  useEffect(() => warmCutoutShadow(gl, camera, scene, grating), [gl, camera, scene, grating]);
  // Keyed on the value: `state` is a new closure on every render, so keying on it built (and leaked) a material each
  // time. A new value swaps the legends' material, which is why both legend planes stay out of the batches.
  const triangle = state().triangle;
  const legend = useMemo(() => readableInk(countLegendTexture(triangle)), [triangle]);
  useEffect(() => () => legend.dispose(), [legend]);
  const s = () => state();
  const at = (id: string) => ({ ...game.sim.interactable(id)!, id });
  const centreA = worldOf(f, 0, 0, 0),
    centreB = worldOf(f, 0, 0, HOUSE_B_Z);
  // Scope tube aims at the raised board.
  const scope = game.sim.interactable('p12:scope')!;
  const aim = scope.aim!;
  const scopeYaw = Math.atan2(aim.x - scope.x, aim.z - scope.z);
  const scopePitch = Math.atan2(aim.y - scope.y, Math.hypot(aim.x - scope.x, aim.z - scope.z));
  const paint = (b: Solid): Paint => {
    if (b.kind === 'ramp') return grating;
    if (b.kind !== 'box') return null;
    if (b.id === 'p12:wall') return roomFaces(b, centreA, PAINT.beige, PAINT.sand);
    if (b.id === 'p12:b-wall') return roomFaces(b, centreB, PAINT.beige, PAINT.sand);
    if (b.id === 'p12:slab') return red;
    if (b.id === 'p12:roof' || b.id === 'p12:b-roof') return matte('#7d2a1c', 0.8);
    if (b.id === 'p12:shelf' || b.id === 'p12:b-console') return MAT.wood;
    if (b.id === 'p12:housing') return beamYellow;
    if (b.id === 'p12:rail') return grating;
    return null;
  };
  const inB = (b: Solid) => !!b.id?.startsWith('p12:b-');
  // One batch per house: B stands 56 m away on the islet, and each batch is culled as one piece. The board,
  // both legends and the shared machines' moving parts opt out of them.
  return (
    <>
      <StaticBatch name={`${ID}:house-a`}>
        <SolidShell rt={rt} paint={(b) => (inB(b) ? null : paint(b))} />
        <AnchorGroup frame={f}>
          <Floor x0={HOUSE_A.x0} x1={HOUSE_A.x1} z0={HOUSE_A.z0} z1={HOUSE_A.z1} material={red} />
          {/* Yellow steel L-beams up the corners and across the eaves. */}
          {[
            [-4.05, -3.55],
            [4.05, -3.55],
            [-4.05, 3.55],
            [4.05, 3.55],
          ].map(([x, z]) => (
            <Box key={`${x},${z}`} size={[0.3, HOUSE_A.h + 0.3, 0.3]} position={[x, (HOUSE_A.h + 0.3) / 2, z]} material={beamYellow} />
          ))}
          <Box size={[8.5, 0.3, 0.3]} position={[0, HOUSE_A.h + 0.15, 3.6]} material={beamYellow} />
          <Box size={[8.5, 0.3, 0.3]} position={[0, UPPER - 0.1, 3.62]} material={beamYellow} />
          <HeadScreens state={s} game={game} />
          {/* Upper-floor windows (dark storm glass: nothing inside is readable from out here). */}
          {[
            [0, UPPER + 1.5, HOUSE_A.z1 + 0.17, 0, 3.2],
            [HOUSE_A.x1 + 0.17, UPPER + 1.5, -1.6, Math.PI / 2, 1.6],
            [HOUSE_A.x0 - 0.17, UPPER + 1.5, 1.2, -Math.PI / 2, 1.6],
          ].map(([x, y, z, r, w], i) => (
            <group key={i} position={[x, y, z]} rotation={[0, r, 0]}>
              <Box size={[w + 0.24, 1.24, 0.06]} position={[0, 0, -0.02]} material={beamYellow} cast={false} />
              <mesh position={[0, 0, 0.015]} material={MAT.glassDark}>
                <planeGeometry args={[w, 1.0]} />
              </mesh>
            </group>
          ))}
          {/* Sea-facing balcony rail along the south wall. */}
          <Box size={[8.2, 0.08, 0.08]} position={[0, UPPER + 1.0, HOUSE_A.z1 + 0.9]} material={MAT.safetyRed} />
          <Box size={[8.2, 0.12, 0.9]} position={[0, UPPER - 0.06, HOUSE_A.z1 + 0.5]} material={MAT.safetyRed} />
          {[-4, -2, 0, 2, 4].map((x) => (
            <Box key={x} size={[0.06, 1.0, 0.06]} position={[x, UPPER + 0.5, HOUSE_A.z1 + 0.9]} material={MAT.safetyRed} cast={false} />
          ))}
          {/* Upstairs: the legend on the east wall, the board and its roof hatch frame. */}
          <mesh material={legend} position={[3.82, UPPER + 1.7, -1.0]} rotation={[0, -Math.PI / 2, 0]} userData={{ noBatch: true }}>
            <planeGeometry args={[1.3, 1.3]} />
          </mesh>
          <ElevatorBoard state={s} />
          <Box size={[4.1, 0.2, 0.9]} position={[0, HOUSE_A.h + 0.32, 0.75]} material={beamYellow} cast={false} />
          <Lamp position={[0, UPPER - 0.6, 0]} intensity={7} distance={8} decay={1.6} color="#fff0d8" />
          <Lamp position={[0, HOUSE_A.h - 0.6, -1]} intensity={6} distance={7} decay={1.6} color="#fff0d8" />
          <PictogramPlate kind="walkie-off" position={[0, 2.95, -3.68]} size={0.3} />
          <CagedBulb position={[0, 3.0, -3.75]} color={() => (s().solved ? '#3dff6b' : s().door === 'sealed' ? '#ff3424' : null)} light />
        </AnchorGroup>
        <PressButton game={game} id="p12:seal" yaw={f.yaw} color="yellow" pictogram="doors-close" />
        <PressButton game={game} id="p12:open" yaw={f.yaw} color="red" pictogram="doors-reset" />
        <PressButton game={game} id="p12:raise" yaw={f.yaw + Math.PI / 2} color="green" mount="pedestal" floorY={f.y + UPPER} />
        <PuzzleMechanics game={game} id={ID} />
      </StaticBatch>
      <StaticBatch name={`${ID}:house-b`}>
        <SolidShell rt={rt} paint={(b) => (inB(b) ? paint(b) : null)} />
        <AnchorGroup frame={f}>
          {/* House B on the islet: floor, legend, telescope on its tripod at the window. */}
          <Floor x0={-3} x1={3} z0={HOUSE_B_Z - 3} z1={HOUSE_B_Z + 3} y={bY + 0.01} material={matte('#a7643a', 0.9)} />
          <mesh material={legend} position={[-2.82, bY + 1.6, HOUSE_B_Z]} rotation={[0, Math.PI / 2, 0]} userData={{ noBatch: true }}>
            <planeGeometry args={[1.2, 1.2]} />
          </mesh>
          <GourdClamp at={{ x: -1.9, y: bY + 1.0, z: HOUSE_B_Z + 0.4 }} ground={bY} yaw={Math.PI / 2} color={rt.plugin.rewardColor} released={() => s().solved} />
          {[-1.6, 1.6].map((x) => (
            <Box key={x} size={[0.25, 3.2, 0.25]} position={[x, bY + 1.6, HOUSE_B_Z - 3.1]} material={beamYellow} />
          ))}
        </AnchorGroup>
        {/* Telescope: tripod + blue tube trained on A's roof. */}
        <group position={[scope.x, scope.y, scope.z]}>
          {[0, 1, 2].map((i) => {
            const a = (i / 3) * Math.PI * 2;
            return (
              <mesh key={i} material={MAT.iron} position={[Math.cos(a) * 0.25, -0.75, Math.sin(a) * 0.25]} rotation={[Math.sin(a) * 0.3, 0, -Math.cos(a) * 0.3]}>
                <cylinderGeometry args={[0.025, 0.03, 1.6, 6]} />
              </mesh>
            );
          })}
          <group rotation={[0, scopeYaw, 0]}>
            <group rotation={[-scopePitch, 0, 0]}>
              <mesh material={MAT.blueSteel} position={[0, 0.05, 0.3]} rotation={[Math.PI / 2, 0, 0]} castShadow>
                <cylinderGeometry args={[0.09, 0.11, 0.95, 16]} />
              </mesh>
              <mesh material={MAT.black} position={[0, 0.05, 0.79]} rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.1, 0.1, 0.04, 16]} />
              </mesh>
            </group>
          </group>
        </group>
        <CounterConsole
          game={game}
          at={worldOf(f, 1.98, bY, HOUSE_B_Z - 0.3)}
          yaw={f.yaw}
          counter={() => s().counter}
          plus={at('p12:plus')}
          minus={at('p12:minus')}
          submit={at('p12:submit')}
          screenAt={[0, 1.48]}
          verdictAt={[0, 0.74]}
        />
      </StaticBatch>
    </>
  );
}
