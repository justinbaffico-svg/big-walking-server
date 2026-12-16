import { useFrame } from '@react-three/fiber';
import { useMemo, useRef, type ComponentType } from 'react';
import * as THREE from 'three';
import { type DoorSolid, type PuzzleRuntime } from '@bigwalk/shared';
import type { Game } from '../game/Game';
import { StaticBatch } from '../world/StaticBatch';
import { MAT, matte } from '../world/materials';
import { ButtonPedestal, SealingDoorMesh, SoundproofGlassMesh, YellowTurnstileMesh, type SealingDoorProps } from './common';
import { GroundCable, KeyCutterBooth, ReceiverDome } from './contraptions';
import { DOOR_HANGING, heldBy, mechanicsButtons, pressedBy } from './craft';

export { EvaluationPanel, SymbolScreen } from './contraptions';

/**
 * Generic renderer for Step 1's shared mechanics: sealing doors, turnstiles, push buttons, glass
 * receiver jars and the five-stage key-cutter trail. Puzzle-specific architecture lives in each
 * puzzle's own view; everything here reads the shared geometry and state every frame.
 */

/** How each shared door solid is built. Unlisted doors get a pocket door in their wall. */
export const DOOR_STYLE: Record<string, Partial<SealingDoorProps>> = {
  'p01:door:observer-solid': { ...DOOR_HANGING['p01:door:observer-solid'], paint: MAT.blueSteel },
  'p01:door:workshop-solid': { ...DOOR_HANGING['p01:door:workshop-solid'], paint: MAT.blueSteel },
  'tower:map-door': { ...DOOR_HANGING['tower:map-door'], paint: matte('#8e1b14', 0.7, 0.2), lintel: matte('#b8241c', 0.8) },
  'tri:door': { ...DOOR_HANGING['tri:door'], paint: matte('#4f8a2a', 0.55, 0.2), lintel: matte('#a6c41c', 0.92) },
  'p10:door-a': { paint: matte('#a8361a', 0.7, 0.2) },
  'p12:door': { paint: matte('#e6b512', 0.6, 0.2) },
  'p13:door:k-solid': { paint: matte('#8f2a20', 0.7, 0.2) },
  'p13:door:b-solid': { paint: matte('#8f2a20', 0.7, 0.2) },
  'p17:gate': { paint: matte('#e3b22c', 0.4, 0.6) },
  'p17:exit': { paint: matte('#2fb24c', 0.6, 0.2) },
  'p19:door:a-solid': { paint: matte('#3d5d36', 0.6, 0.2) },
  'p19:door:b-solid': { paint: matte('#3d5d36', 0.6, 0.2) },
};

/** Doors into soundproof rooms that are solid steel rather than dropping glass. */
const STEEL_DOORS = new Set(['p12:door', 'p13:door:k-solid', 'p13:door:b-solid', 'p19:door:a-solid', 'p19:door:b-solid']);

function Doors({ rt }: { rt: PuzzleRuntime }) {
  const g = rt.geom;
  return (
    <>
      {g.doors?.map((d: DoorSolid) => {
        const zone = g.zones?.find((z) => z.doorId === d.id);
        if (zone?.soundproof && !STEEL_DOORS.has(d.id)) return <SoundproofGlassMesh key={d.id} solid={d} side={zoneSide(d, zone)} />;
        return <SealingDoorMesh key={d.id} solid={d} {...DOOR_HANGING[d.id]} side={zone ? zoneSide(d, zone) : 1} {...DOOR_STYLE[d.id]} />;
      })}
    </>
  );
}

/** Exterior side of a door: away from the room it seals. */
function zoneSide(d: DoorSolid, zone: { x: number; z: number }): 1 | -1 {
  const c = Math.cos(d.yaw),
    s = Math.sin(d.yaw);
  const dx = zone.x - d.x,
    dz = zone.z - d.z;
  // Local offset of the zone centre (inverse Three.js Y rotation).
  const lx = dx * c - dz * s,
    lz = dx * s + dz * c;
  const along = d.hx >= d.hz ? lz : lx;
  return along > 0 ? -1 : 1;
}

/** State hooks and honest shared collision surfaces, dressed as physical machines. */
export function PuzzleMechanics({ game, id }: { game: Game; id: string }) {
  const rt = game.sim.puzzles.get(id)!;
  const g = rt.geom,
    f = g.frame,
    s = () => rt.state;
  const buttons = useMemo(() => mechanicsButtons(rt), [g, rt]);
  const players = () => game.sim.players.values();
  const pedestals = buttons.map(({ it, style }) => (
    <ButtonPedestal
      key={it.id}
      at={it}
      yaw={style.yaw}
      color={style.color}
      mount={style.mount}
      pictogram={style.pictogram}
      wallGap={style.wallGap}
      floorY={style.mount === 'pedestal' ? it.y - (it.id.startsWith('p01:') ? 1.3 : it.id === 'p04:hold' ? 1.0 : 1.1) : undefined}
      pressed={() => (it.kind === 'hold' ? heldBy(players(), it.id) : pressedBy(players(), it, game.sim.time, it.id))}
    />
  ));
  // One static batch per cluster; every moving or blinking part inside opts out with userData.noBatch. The hub
  // and Red Tower jar pedestals stand with their jars, well away from the cutter trail (and the tower's map door).
  const hasJars = id === 'hub' || id === 'red-tower';
  return (
    <>
      <StaticBatch name={`mechanics:${id}`}>
        <Doors rt={rt} />
        {g.turnstiles?.map((t) => <YellowTurnstileMesh key={t.id} solid={t} game={game} />)}
        {!hasJars && pedestals}
        {hasJars && <CutterTrail game={game} rt={rt} />}
        {id === '05-gourd-hoop-dunk' && (
          <>
            <mesh position={[g.points.hoop1.x, g.points.hoop1.y, g.points.hoop1.z]} rotation={[Math.PI / 2, 0, 0]} material={MAT.safetyRed}>
              <torusGeometry args={[0.85, 0.07, 10, 32]} />
            </mesh>
            <mesh position={[g.points.hoop1.x, g.points.hoop1.y - 0.45, g.points.hoop1.z]}>
              <cylinderGeometry args={[0.8, 0.4, 0.85, 16, 1, true]} />
              <meshStandardMaterial color="#e8e2d1" wireframe side={THREE.DoubleSide} />
            </mesh>
            <group position={[f.x, f.y, f.z]} rotation={[0, f.yaw, 0]}>
              <mesh position={[5, 2.35, -0.3]} material={MAT.cobalt}>
                <boxGeometry args={[1.44, 4.7, 1.16]} />
              </mesh>
              <mesh position={[0, 5.4, -0.1]} material={MAT.iron}>
                <boxGeometry args={[5.8, 1.2, 0.2]} />
              </mesh>
              {Array.from({ length: 16 }, (_, i) => (
                <ScoreLight key={i} position={[-2.45 + (i % 8) * 0.7, 5.15 + Math.floor(i / 8) * 0.5, 0.05]} on={() => i < s().scores} visible={() => i < s().required} />
              ))}
            </group>
          </>
        )}
      </StaticBatch>
      {hasJars && (
        <StaticBatch name={`mechanics:${id}:jars`}>
          {pedestals}
          <ReceiverJars rt={rt} />
        </StaticBatch>
      )}
    </>
  );
}

/** Hub drawbridge console and Red Tower roof: glass jars over the pots, cabled to their hold pedestals. */
function ReceiverJars({ rt }: { rt: PuzzleRuntime }) {
  const g = rt.geom;
  const prefix = rt.plugin.id === 'hub' ? 'hub' : 'tower';
  const pots = g.interactables.filter((it) => it.id.startsWith(`${prefix}:pot:`));
  const s = () => rt.state as { covers: boolean[]; pots: Array<string | null> };
  return (
    <>
      {pots.map((p, k) => {
        const btn = g.interactables.find((it) => it.id === `${prefix}:btn:${k}`)!;
        const floor = btn.y - 1.1;
        return (
          <group key={p.id}>
            <ReceiverDome at={p} open={() => !!s().covers[k]} seated={() => !!s().pots[k]} />
            <GroundCable from={{ x: btn.x, y: floor, z: btn.z }} to={{ x: p.x, y: floor, z: p.z }} sag={0.25} />
          </group>
        );
      })}
    </>
  );
}

/** The five-stage key-cutter trail down to the hub lock or up to the Red Tower map room. */
function CutterTrail({ game, rt }: { game: Game; rt: PuzzleRuntime }) {
  const g = rt.geom;
  const prefix = rt.plugin.id === 'hub' ? 'hub' : 'tower';
  const lock = g.interactables.find((it) => it.id === (prefix === 'hub' ? 'hub:lock' : 'tower:map-lock'))!;
  return (
    <>
      {Array.from({ length: 5 }, (_, k) => (
        <KeyCutterBooth
          key={k}
          game={game}
          rt={rt}
          k={k}
          slotHeight={prefix === 'hub' ? 1.45 : 1.4}
          nextAt={k < 4 ? g.points[`cutter${k + 1}`] : lock}
          // The hub's first cutter keeps its stepped terracotta pedestal and shared body solid.
          front={prefix === 'hub' && k === 0 ? 0.3 : -0.1}
          raise={prefix === 'hub' && k === 0 ? 0.44 : 0}
          depth={prefix === 'hub' && k === 0 ? 1.0 : 0.9}
          width={prefix === 'hub' && k === 0 ? 1.24 : 1.12}
        />
      ))}
    </>
  );
}

const SCORE_ON = new THREE.Color('#42f370');
const SCORE_OFF = new THREE.Color('#653a31');

function ScoreLight({ position, on, visible = () => true }: { position: [number, number, number]; on: () => boolean; visible?: () => boolean }) {
  const ref = useRef<THREE.Mesh>(null!);
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#55332a' }), []);
  useFrame(() => {
    ref.current.visible = visible();
    mat.color.copy(on() ? SCORE_ON : SCORE_OFF);
  });
  // Shown and hidden every frame, so it never joins the site batch.
  return (
    <mesh ref={ref} position={position} material={mat} userData={{ noBatch: true }}>
      <sphereGeometry args={[0.12, 12, 8]} />
    </mesh>
  );
}

export function withMechanics(View: ComponentType<{ game: Game }>, id: string) {
  return function PuzzleView({ game }: { game: Game }) {
    return (
      <>
        <View game={game} />
        <PuzzleMechanics game={game} id={id} />
      </>
    );
  };
}
