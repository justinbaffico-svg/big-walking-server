import { useMemo } from 'react';
import * as THREE from 'three';
import { PLOT_ANCHORS, anchorFrame, fbm } from '@bigwalk/shared';
import { MAT } from './materials';

/**
 * Unbuilt plot anchors: a mysterious tarped mound with crates and stakes, waiting for a puzzle
 * module to be dropped in via the registry.
 */
function tarpGeometry(seed: number): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(2.4, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = fbm(x * 0.9 + seed, z * 0.9, 2);
    const boxy = Math.max(Math.abs(x), Math.abs(z)) < 1.4 ? 0.35 : 0;
    pos.setXYZ(i, x * (1.15 + n * 0.1), y * (0.62 + boxy * 0.4 + n * 0.15), z * (0.95 + n * 0.12));
  }
  g.computeVertexNormals();
  return g;
}

export function PlotRuins() {
  const plots = useMemo(
    () =>
      PLOT_ANCHORS.filter((a) => !a.puzzleId).map((a, i) => ({
        frame: anchorFrame(a),
        tarp: tarpGeometry(i * 3.7),
      })),
    [],
  );
  return (
    <>
      {plots.map(({ frame, tarp }, i) => (
        <group key={i} position={[frame.x, frame.y, frame.z]} rotation={[0, frame.yaw, 0]}>
          <mesh geometry={tarp} material={MAT.tarp} castShadow receiveShadow />
          <mesh position={[2.6, 0.35, 1]} material={MAT.lightWood} castShadow>
            <boxGeometry args={[0.7, 0.7, 0.7]} />
          </mesh>
          <mesh position={[2.9, 0.95, 1.1]} rotation={[0, 0.5, 0]} material={MAT.wood} castShadow>
            <boxGeometry args={[0.5, 0.5, 0.5]} />
          </mesh>
          {[0, 1, 2, 3].map((k) => {
            const a = (k / 4) * Math.PI * 2 + 0.4;
            return (
              <mesh key={k} position={[Math.cos(a) * 3.1, 0.3, Math.sin(a) * 2.6]} rotation={[0, 0, Math.cos(a) * 0.3]} material={MAT.wood}>
                <cylinderGeometry args={[0.05, 0.05, 0.8, 6]} />
              </mesh>
            );
          })}
        </group>
      ))}
    </>
  );
}
