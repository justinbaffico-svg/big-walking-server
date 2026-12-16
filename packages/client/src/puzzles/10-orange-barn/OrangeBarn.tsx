import { clueInRoom } from '@bigwalk/shared';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { BARN, BARN_PILLAR, BARN_TERMINAL, barnPeg, barnRack, type BarnState } from '@bigwalk/shared';
import { Lamp } from '../../fx/LightPool';
import type { Game } from '../../game/Game';
import { canvasTexture } from '../../util/canvasArt';
import { MAT, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { damp } from '../craft';
import { PuzzleMechanics } from '../Mechanics';
import { AnchorGroup, Box, CagedBulb, PictogramPlate, usePuzzle } from '../common';
import { EvaluationPanel, GourdClamp, SymbolScreen } from '../contraptions';
import { Floor, HookRail, PAINT, PressButton, SolidShell, corrugated, roomFaces, tiled, wireMeshMaterial } from '../authentic';

/**
 * Green Tower orange barn (research S2-1, evidence 11-12): orange corrugated cladding outside, a red
 * barn inside under dark timber trusses, grey concrete floor with orange runner strips. The soundproof
 * glass drops from a cassette down the middle; the west doorway's steel door seals with it. On the
 * trapped side: the caged 3x3 tile rack, the five-hook rail, the tick-down box, Submit and the red
 * reset. On the free side: a timber post hiding the yellow switch on its glass-facing side, and the
 * target terminal turned away from the glass.
 */
const ID = '10-orange-barn';
const truss = matte('#3b2416', 0.85);
const gable = (half: number, rise: number) => new THREE.Shape([new THREE.Vector2(-half, 0), new THREE.Vector2(half, 0), new THREE.Vector2(0, rise)]);

export function OrangeBarn({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<BarnState>(game, ID);
  const f = rt.geom.frame;
  const outer = useMemo(() => tiled(corrugated('#d2602a', '#a8461b', 'orange-barn'), 6, 2, 0.7), []);
  const gableMat = useMemo(() => {
    const m = outer.clone();
    m.side = THREE.DoubleSide;
    return m;
  }, [outer]);
  const floor = useMemo(() => tiled(canvasTexture('barn-concrete', 64, (c) => {
    c.fillStyle = '#8d8a84';
    c.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 90; i++) {
      c.fillStyle = `rgba(0,0,0,${0.04 + (i % 5) * 0.01})`;
      c.fillRect((i * 37) % 64, (i * 23) % 64, 2, 2);
    }
  }), 6, 4), []);
  const cage = useMemo(() => wireMeshMaterial('#202024', 6), []);
  const cageRef = useRef<THREE.Group>(null!);
  const cageLift = useRef(0);
  const s = () => state();
  useFrame((_, dt) => {
    cageLift.current = damp(cageLift.current, s().unlocked || s().solved ? 1 : 0, 3, Math.min(dt, 0.1));
    cageRef.current.position.y = cageLift.current * 1.9;
  });
  const y = f.yaw;
  const roofRise = 1.9;
  const half = BARN.x1 + 0.4;
  const pitch = Math.atan2(roofRise, half);
  // One Shape for the view's life: a fresh one in `args` would rebuild both gable geometries on every re-render.
  const gableShape = useMemo(() => gable(half, roofRise + 0.2), [half, roofRise]);
  // One batch for the whole barn: the lifting cage opts out, and the shared machines mark their own moving parts.
  return (
    <StaticBatch name={ID}>
      <SolidShell
        rt={rt}
        paint={(b) =>
          b.id === 'p10:wall' && b.kind === 'box'
            ? roomFaces(b, { x: f.x, z: f.z }, PAINT.barnRed, outer)
            : b.id === 'p10:pillar'
              ? MAT.wood
              : b.id === 'p10:terminal'
                ? MAT.iron
                : b.id === 'p10:pedestal'
                  ? MAT.darkConcrete
                  : b.id === 'p10:roof'
                    ? truss
                    : null
        }
      />
      <AnchorGroup frame={f}>
        <Floor x0={BARN.x0} x1={BARN.x1} z0={BARN.z0} z1={BARN.z1} material={floor} />
        {/* Orange runner strips like the reference floor. */}
        {[-3.5, 3.5].map((x) => (
          <Box key={x} size={[1.1, 0.02, 6.5]} position={[x, 0.02, 0.2]} material={matte('#d4692c', 0.95)} cast={false} />
        ))}
        {/* Gable roof over the collision lid: two sloped orange planes and dark trusses inside. */}
        {[-1, 1].map((sx) => (
          <mesh key={sx} position={[(sx * half) / 2, BARN.h + 0.2 + roofRise / 2, 0]} rotation={[0, 0, -sx * pitch]} material={outer} castShadow>
            <boxGeometry args={[Math.hypot(half, roofRise) + 0.1, 0.12, 2 * BARN.z1 + 0.8]} />
          </mesh>
        ))}
        {/* Gable ends close the roof triangle front and back. */}
        {[-1, 1].map((sz) => (
          <mesh key={sz} position={[0, BARN.h, sz * (BARN.z1 + 0.08)]} material={gableMat} castShadow>
            <shapeGeometry args={[gableShape]} />
          </mesh>
        ))}
        {[-3.4, -1.2, 1.2, 3.4].map((z) => (
          <group key={z} position={[0, BARN.h - 0.1, z]}>
            <Box size={[2 * BARN.x1, 0.22, 0.2]} position={[0, 0, 0]} material={truss} />
            {[-1, 1].map((sx) => (
              <mesh key={sx} position={[(sx * half) / 2, 0.95, 0]} rotation={[0, 0, -sx * pitch]} material={truss}>
                <boxGeometry args={[Math.hypot(half, roofRise), 0.18, 0.18]} />
              </mesh>
            ))}
          </group>
        ))}
        <Lamp position={[-3, BARN.h - 0.6, 0]} intensity={9} distance={10} decay={1.5} color="#ffe2bd" />
        <Lamp position={[3, BARN.h - 0.6, 0]} intensity={9} distance={10} decay={1.5} color="#ffe2bd" />
        {/* Trapped side: caged 3x3 rack. */}
        <Box size={[2.6, 2.1, 0.12]} position={[-3.8, 1.8, -4.3]} material={MAT.lightWood} />
        {Array.from({ length: 9 }, (_, k) => {
          const r = barnRack(k);
          return <Box key={k} size={[0.08, 0.08, 0.14]} position={[r.x, r.y + 0.3, r.z - 0.02]} material={MAT.iron} cast={false} />;
        })}
        {/* The cage lifts off the rack once unlocked, so it stays out of the batch. */}
        <group ref={cageRef} userData={{ noBatch: true }}>
          <mesh position={[-3.8, 1.8, -4.0]} material={cage}>
            <planeGeometry args={[2.7, 2.2]} />
          </mesh>
          <Box size={[2.8, 0.08, 0.5]} position={[-3.8, 2.92, -4.05]} material={MAT.iron} cast={false} />
        </group>
        {/* Hook rail, tick-down box (Submit plunger is a shared button). */}
        <HookRail position={[-6.27, 1.62, barnPeg(2).z]} yaw={Math.PI / 2} length={4.6} hooks={[0, 1, 2, 3, 4].map((i) => -(barnPeg(i).z - barnPeg(2).z))} />
        <EvaluationPanel at={{ x: -6.2, y: 2.75, z: barnPeg(2).z }} yaw={Math.PI / 2} spacing={0.9} state={() => s().evaluator} />
        {/* Gourd pedestal and clamp on the trapped side. */}
        <GourdClamp at={{ x: -3.0, y: 1.15, z: 1.2 }} ground={0.6} yaw={Math.PI} color={rt.plugin.rewardColor} released={() => s().solved} />
        {/* Free side: the timber post with its hidden switch plate on the glass side. */}
        <Box size={[0.6, 0.12, 0.6]} position={[BARN_PILLAR.x, BARN.h - 0.2, BARN_PILLAR.z]} material={truss} />
        <PictogramPlate kind="hold-dome" size={0.16} position={[BARN_PILLAR.x - BARN_PILLAR.half - 0.01, 1.75, BARN_PILLAR.z]} rotation={[0, -Math.PI / 2, 0]} />
        {/* Target terminal: screens face east, so the trapped side only ever sees its back. */}
        <group position={[BARN_TERMINAL.x + 0.25, 0, BARN_TERMINAL.z]}>
          {[-1.1, 1.1].map((dz) => (
            <Box key={dz} size={[0.1, 2.2, 0.1]} position={[-0.15, 1.1, dz * 1.45]} material={MAT.iron} />
          ))}
          <Box size={[0.12, 0.9, 3.7]} position={[-0.2, 1.7, 0]} material={MAT.black} />
          {[0, 1, 2, 3, 4].map((i) => (
            <SymbolScreen key={i} at={{ x: -0.02, y: 1.7, z: (2 - i) * 0.74 }} yaw={Math.PI / 2} symbol={() => (clueInRoom(rt.geom, game.me, 'p10:free', s().unlocked && s().door === 'sealed') ? s().targets[i] : null)} />
          ))}
        </group>
        <PictogramPlate kind="soundproof" position={[0, BARN.h - 0.6, 4.3]} rotation={[0, Math.PI, 0]} size={0.32} bg="#3a0d0a" glow={() => s().door === 'sealed'} />
        <CagedBulb position={[-3.5, 3.2, 4.75]} color={() => (s().solved ? '#3dff6b' : s().door === 'sealed' ? '#ff3424' : null)} light />
      </AnchorGroup>
      <PressButton game={game} id="p10:btn:a" yaw={y + Math.PI} color="yellow" pictogram="doors-close" />
      <PressButton game={game} id="p10:btn:b" yaw={y + Math.PI} color="yellow" pictogram="doors-close" />
      <PressButton game={game} id="p10:switch" yaw={y - Math.PI / 2} color="yellow" wallGap={0.06} />
      <PressButton game={game} id="p10:reset" yaw={y + Math.PI} color="red" pictogram="doors-reset" />
      <PressButton game={game} id="p10:submit" yaw={y + Math.PI / 2} color="green" mount="plunger" pictogram="submit" wallGap={0.26} />
      <PuzzleMechanics game={game} id={ID} />
    </StaticBatch>
  );
}
