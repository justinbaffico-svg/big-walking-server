import { useMemo } from 'react';
import * as THREE from 'three';

/**
 * Wearable storage (research evidence 20): a mustard external-frame backpack with a lumbar load shelf
 * and elastic cords, and a leather hip belt with a holster ring. Dimensions are registered to the
 * shared stow anchors (back: 0.6 m behind at 1.35 m, hip: 0.6 m right at 0.9 m) so a stowed gourd or
 * tile sits on the shelf or in the ring.
 */

const mat = (color: string, roughness = 0.8, metalness = 0.02) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
export const GEAR_MAT = {
  canvas: mat('#d9a43a', 0.85),
  canvasDark: mat('#a8771f', 0.85),
  webbing: mat('#3b2a1c', 0.9),
  frame: mat('#5c6168', 0.35, 0.7),
  leather: mat('#c4772f', 0.7),
  buckle: mat('#c9ccd1', 0.25, 0.9),
  cord: mat('#1c1c1c', 0.9),
};

function tube(points: Array<[number, number, number]>, r: number): THREE.TubeGeometry {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), 16, r, 6, false);
}

/**
 * The pack, in thorax-relative coordinates (origin at the thorax centre of a standing walker, +Z
 * behind the wearer).
 */
export function PackBody({ cast = true }: { cast?: boolean }) {
  const g = useMemo(
    () => ({
      cordL: tube(
        [
          [-0.12, 0.24, 0.42],
          [-0.12, 0.08, 1.0],
          [-0.14, -0.48, 0.95],
        ],
        0.012,
      ),
      cordR: tube(
        [
          [0.12, 0.24, 0.42],
          [0.12, 0.08, 1.0],
          [0.14, -0.48, 0.95],
        ],
        0.012,
      ),
    }),
    [],
  );
  // Rails run from the top of the bag (y 0.22, z 0.36) to the back of the shelf (y -0.48, z 0.92).
  const railLen = Math.hypot(0.7, 0.56);
  const railTilt = Math.atan2(0.56, 0.7);
  return (
    <group>
      {/* Canvas bag on the upper back, tilted so its base clears the pelvis */}
      <group position={[0, 0, 0.3]} rotation={[-0.3, 0, 0]}>
        <mesh material={GEAR_MAT.canvas} position={[0, -0.02, 0.07]} castShadow={cast}>
          <boxGeometry args={[0.46, 0.5, 0.14]} />
        </mesh>
        <mesh material={GEAR_MAT.canvasDark} position={[0, 0.22, 0.09]} rotation={[0.25, 0, 0]} castShadow={cast}>
          <boxGeometry args={[0.48, 0.07, 0.19]} />
        </mesh>
        {[-1, 1].map((sx) => (
          <mesh key={sx} material={GEAR_MAT.canvasDark} position={[sx * 0.26, -0.1, 0.07]}>
            <boxGeometry args={[0.07, 0.24, 0.12]} />
          </mesh>
        ))}
        <mesh material={GEAR_MAT.webbing} position={[0, -0.05, 0.145]}>
          <boxGeometry args={[0.05, 0.42, 0.01]} />
        </mesh>
      </group>
      {/* External frame rails down to the lumbar load shelf */}
      {[-1, 1].map((sx) => (
        <mesh key={sx} material={GEAR_MAT.frame} position={[sx * 0.24, -0.13, 0.64]} rotation={[-railTilt, 0, 0]}>
          <cylinderGeometry args={[0.018, 0.018, railLen, 6]} />
        </mesh>
      ))}
      <mesh material={GEAR_MAT.frame} position={[0, -0.5, 0.7]} castShadow={cast}>
        <boxGeometry args={[0.5, 0.035, 0.48]} />
      </mesh>
      <mesh material={GEAR_MAT.frame} position={[0, -0.47, 0.94]}>
        <boxGeometry args={[0.5, 0.08, 0.025]} />
      </mesh>
      <mesh geometry={g.cordL} material={GEAR_MAT.cord} />
      <mesh geometry={g.cordR} material={GEAR_MAT.cord} />
    </group>
  );
}

/** Shoulder straps and sternum strap, worn over the thorax sphere. */
export function PackStraps({ cast = true }: { cast?: boolean }) {
  return (
    <group>
      {[-1, 1].map((sx) => (
        <mesh key={sx} material={GEAR_MAT.webbing} position={[sx * 0.13, 0, 0]} rotation={[0, -Math.PI / 2, -0.3]} castShadow={cast}>
          <torusGeometry args={[0.245, 0.022, 6, 24, Math.PI + 0.9]} />
        </mesh>
      ))}
      <mesh material={GEAR_MAT.webbing} position={[0, -0.02, -0.27]}>
        <boxGeometry args={[0.3, 0.035, 0.025]} />
      </mesh>
      <mesh material={GEAR_MAT.buckle} position={[0, -0.02, -0.285]}>
        <boxGeometry args={[0.06, 0.05, 0.015]} />
      </mesh>
    </group>
  );
}

/** Leather belt and right-hip holster ring, in pelvis-relative coordinates. */
export function HipBelt({ cast = true, radius = 0.475 }: { cast?: boolean; radius?: number }) {
  return (
    <group>
      <mesh material={GEAR_MAT.leather} rotation={[Math.PI / 2, 0, 0]} castShadow={cast}>
        <torusGeometry args={[radius, 0.06, 8, 40]} />
      </mesh>
      <mesh material={GEAR_MAT.buckle} position={[0, 0, -radius - 0.03]}>
        <boxGeometry args={[0.15, 0.12, 0.035]} />
      </mesh>
      <mesh material={GEAR_MAT.leather} position={[0, 0, -radius - 0.05]}>
        <boxGeometry args={[0.08, 0.07, 0.02]} />
      </mesh>
      {/* Holster: clip on the belt, two hangers and the ring a stowed item sits in */}
      <mesh material={GEAR_MAT.leather} position={[radius + 0.01, -0.02, 0]}>
        <boxGeometry args={[0.06, 0.18, 0.16]} />
      </mesh>
      {[-1, 1].map((sz) => (
        <mesh key={sz} material={GEAR_MAT.leather} position={[radius + 0.07, -0.18, sz * 0.1]} rotation={[0, 0, 0.55]}>
          <boxGeometry args={[0.03, 0.32, 0.03]} />
        </mesh>
      ))}
      <mesh material={GEAR_MAT.buckle} position={[radius + 0.13, -0.32, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow={cast}>
        <torusGeometry args={[0.16, 0.024, 8, 24]} />
      </mesh>
    </group>
  );
}
