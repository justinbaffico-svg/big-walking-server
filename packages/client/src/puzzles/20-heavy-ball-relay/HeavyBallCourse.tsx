import { useFrame } from '@react-three/fiber';
import { useContext, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { CUP_Z, FAIRWAY, terrainHeight, type HeavyBallState } from '@bigwalk/shared';
import type { Game } from '../../game/Game';
import { canvasTexture } from '../../util/canvasArt';
import { MAT, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { PuzzleMechanics } from '../Mechanics';
import { buildFairway } from './fairway';
import { TerrainSegmentsContext } from '../../world/Terrain';
import { usePuzzle } from '../common';
import { GourdClamp } from '../contraptions';
import { SolidShell, worldOf } from '../authentic';

/**
 * Heavy ball uphill relay (research S1-6, evidence 36): a mown fairway ribbon laid over the real
 * hillside from the tee to a round green with a red flag, white stakes along both edges. Everything
 * follows the shared terrain, so the course is exactly as steep as the ball and the players feel it.
 */
const ID = '20-heavy-ball-relay';

type Spot = [number, number, number];

/** White course stakes with red caps, standing on the terrain at world positions. */
function Stakes({ at }: { at: Spot[] }) {
  return (
    <>
      {at.map(([x, y, z], i) => (
        <group key={i} position={[x, y, z]}>
          <mesh material={MAT.white} position={[0, 0.35, 0]} castShadow>
            <cylinderGeometry args={[0.04, 0.05, 0.7, 6]} />
          </mesh>
          <mesh material={MAT.safetyRed} position={[0, 0.66, 0]}>
            <cylinderGeometry args={[0.05, 0.05, 0.08, 6]} />
          </mesh>
        </group>
      ))}
    </>
  );
}

export function HeavyBallCourse({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<HeavyBallState>(game, ID);
  const f = rt.geom.frame;
  const segments = useContext(TerrainSegmentsContext);
  const fairway = useMemo(() => buildFairway(f, segments), [f, segments]);
  const mown = useMemo(() => {
    const t = canvasTexture('mown-stripes', 64, (c) => {
      c.fillStyle = '#5f9e3d';
      c.fillRect(0, 0, 64, 64);
      c.fillStyle = '#6cad48';
      c.fillRect(0, 0, 64, 32);
    }).clone();
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.needsUpdate = true;
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.95, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });
  }, []);
  const green = useMemo(() => matte('#78c25a', 0.9), []);
  const cup = rt.geom.points.cup;
  const flag = useRef<THREE.Mesh>(null!);
  useFrame(({ clock }) => {
    flag.current.rotation.y = Math.sin(clock.elapsedTime * 2.2) * 0.25;
  });
  // The stakes split at half way, between the tee batch and the green batch.
  const stakes = useMemo(() => {
    const out = { tee: [] as Spot[], green: [] as Spot[] };
    for (let z = -2; z > CUP_Z + 2; z -= 4)
      for (const x of [-FAIRWAY.halfWidth, FAIRWAY.halfWidth]) {
        const w = worldOf(f, x, 0, z);
        (z > CUP_Z / 2 ? out.tee : out.green).push([w.x, terrainHeight(w.x, w.z), w.z]);
      }
    return out;
  }, [f]);
  const flagTop = cup.y + 3.4;
  // Two compact batches, tee end and green end, rather than one that spans the 40 m course (a batch is culled as one
  // piece). The fairway ribbon spans both and has a material of its own, so it stays a plain mesh.
  return (
    <>
      <mesh geometry={fairway} material={mown} receiveShadow />
      <StaticBatch name={`${ID}:tee`}>
        <SolidShell rt={rt} paint={(b) => (b.id === 'p20:tee-box' ? MAT.white : null)} />
        {/* Tee mat. */}
        <mesh position={[worldOf(f, 0, 0, -0.8).x, f.y + 0.06, worldOf(f, 0, 0, -0.8).z]} rotation={[-Math.PI / 2, 0, -f.yaw]} material={matte('#b23a2e', 0.9)}>
          <planeGeometry args={[2.4, 2.4]} />
        </mesh>
        <Stakes at={stakes.tee} />
      </StaticBatch>
      <StaticBatch name={`${ID}:green`}>
        <SolidShell rt={rt} paint={(b) => (b.id === 'p20:flagpole' ? MAT.white : null)} />
        {/* The green and the cup. */}
        <mesh position={[cup.x, cup.y - 0.27, cup.z]} rotation={[-Math.PI / 2, 0, 0]} material={green} receiveShadow>
          <circleGeometry args={[4.2, 40]} />
        </mesh>
        <mesh position={[cup.x, cup.y - 0.25, cup.z]} rotation={[-Math.PI / 2, 0, 0]} material={MAT.black}>
          <circleGeometry args={[0.6, 24]} />
        </mesh>
        <group position={[worldOf(f, 0.9, 0, CUP_Z + 0.9).x, flagTop - 0.45, worldOf(f, 0.9, 0, CUP_Z + 0.9).z]}>
          {/* The flag flutters every frame, so it stays out of the batch. */}
          <mesh ref={flag} position={[0.35, 0, 0]} material={matte('#d92b2b', 0.7)} userData={{ noBatch: true }}>
            <boxGeometry args={[0.7, 0.45, 0.02]} />
          </mesh>
        </group>
        <Stakes at={stakes.green} />
        {/* Keep the post outside the approach from the last catch and the cup. */}
        <GourdClamp at={rt.geom.dispense} ground={rt.geom.dispense.y - 1} yaw={f.yaw + Math.PI / 2} color={rt.plugin.rewardColor} released={() => state().solved} />
      </StaticBatch>
      <PuzzleMechanics game={game} id={ID} />
    </>
  );
}
