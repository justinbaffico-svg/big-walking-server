import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CRANE, GOURD_COLORS, type CraneState } from '@bigwalk/shared';
import type { Game } from '../../game/Game';
import { GourdMesh } from '../../items/Items';
import { MAT } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { AnchorGroup, Box, usePuzzle } from '../common';

/**
 * Puzzle 03 — safety-yellow lattice crane on a rust-red base, with a cobalt vise clamping the gourd
 * at the jib tip, a chain winch crank and a red release lever (ref: bigwalk_jun26_07).
 */

function beam(a: THREE.Vector3, b: THREE.Vector3, w = 0.09): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const g = new THREE.BoxGeometry(w, len, w);
  g.translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
  g.translate(a.x, a.y, a.z);
  return g;
}

function latticeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const H = CRANE.mastH;
  const s = 0.6;
  const corners = [v(-s, 0, -s), v(s, 0, -s), v(s, 0, s), v(-s, 0, s)];
  for (const c of corners) parts.push(beam(c, v(c.x, H, c.z), 0.13));
  const step = 1.3;
  for (let y = 0; y < H - 0.5; y += step) {
    for (let i = 0; i < 4; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      parts.push(beam(v(a.x, y, a.z), v(b.x, y, b.z)));
      parts.push(beam(v(a.x, y, a.z), v(b.x, y + step, b.z), 0.07));
      parts.push(beam(v(b.x, y, b.z), v(a.x, y + step, a.z), 0.07));
    }
  }
  // Jib: two side trusses running out along +X to the tip.
  const J = CRANE.jibX + 0.3;
  for (const z of [-s, s]) {
    parts.push(beam(v(-s, H, z), v(J, H, z), 0.12));
    parts.push(beam(v(-s, H - 0.9, z), v(J, H - 0.9, z), 0.12));
    for (let x = -s; x < J - 0.1; x += 1.1) {
      parts.push(beam(v(x, H - 0.9, z), v(x, H, z)));
      parts.push(beam(v(x, H - 0.9, z), v(Math.min(J, x + 1.1), H, z), 0.07));
    }
  }
  for (let x = -s; x <= J; x += 1.1) {
    parts.push(beam(v(x, H, -s), v(x, H, s)));
    parts.push(beam(v(x, H - 0.9, -s), v(x, H - 0.9, s)));
  }
  parts.push(beam(v(J, H - 0.9, -s), v(J, H, -s)));
  parts.push(beam(v(J, H - 0.9, s), v(J, H, s)));
  return mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
}

export function YellowCrane({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<CraneState>(game, '03-yellow-crane-stack');
  const frame = rt.geom.frame;
  const lattice = useMemo(() => latticeGeometry(), []);
  const vise = useRef<THREE.Group>(null!);
  const chain = useRef<THREE.Mesh>(null!);
  const gourd = useRef<THREE.Group>(null!);
  const lever = useRef<THREE.Group>(null!);
  const wheel = useRef<THREE.Group>(null!);
  const jaws = useRef<THREE.Mesh[]>([]);

  useFrame((_, dt) => {
    const s = state();
    const top = CRANE.mastH - 0.9;
    vise.current.position.y = s.viseY;
    const len = top - (s.viseY + 0.25);
    chain.current.scale.y = Math.max(0.01, len);
    chain.current.position.y = s.viseY + 0.25 + len / 2;
    gourd.current.visible = !s.released;
    lever.current.rotation.x = s.released ? -1.1 : 0;
    jaws.current.forEach((j, i) => j && (j.position.z = (i ? 1 : -1) * (s.released ? 0.62 : 0.5)));
    if (s.cranking) wheel.current.rotation.x += dt * 5;
    else if (s.viseY < CRANE.viseHigh) wheel.current.rotation.x -= dt * 9;
  });

  return (
    <AnchorGroup frame={frame}>
      <Box size={[2.7, 0.75, 2.7]} position={[0, 0.2, 0]} material={MAT.rust} />
      <mesh geometry={lattice} material={MAT.yellow} castShadow receiveShadow />
      {/* Chain from the jib tip down to the vise */}
      <mesh ref={chain} position={[CRANE.viseX, 7, 0]} material={MAT.iron}>
        <cylinderGeometry args={[0.035, 0.035, 1, 6]} />
      </mesh>
      <group ref={vise} position={[CRANE.viseX, CRANE.viseHigh, 0]}>
        <Box size={[0.5, 0.35, 1.5]} position={[0, 0.3, 0]} material={MAT.blueSteel} />
        <mesh ref={(m) => void (m && (jaws.current[0] = m))} position={[0, -0.1, -0.5]} material={MAT.blueSteel} castShadow>
          <boxGeometry args={[0.45, 0.6, 0.16]} />
        </mesh>
        <mesh ref={(m) => void (m && (jaws.current[1] = m))} position={[0, -0.1, 0.5]} material={MAT.blueSteel} castShadow>
          <boxGeometry args={[0.45, 0.6, 0.16]} />
        </mesh>
        <mesh position={[0, 0.3, -0.95]} rotation={[Math.PI / 2, 0, 0]} material={MAT.steel}>
          <cylinderGeometry args={[0.04, 0.04, 0.5, 8]} />
        </mesh>
        <group ref={gourd} position={[0, -0.62, 0]}>
          <GourdMesh color={GOURD_COLORS.starter} />
        </group>
        <group ref={lever} position={[0, 0.2, 0.45]}>
          <Box size={[0.06, 0.8, 0.06]} position={[0, -0.45, 0.05]} material={MAT.iron} />
          <Box size={[0.14, 0.24, 0.14]} position={[0, -0.88, 0.05]} material={MAT.safetyRed} />
        </group>
      </group>
      {/* Winch crank on the far side of the mast */}
      <group position={[-1.5, 1.05, 0]}>
        <Box size={[0.6, 0.15, 0.6]} position={[0.2, -0.55, 0]} material={MAT.darkConcrete} />
        <mesh rotation={[0, 0, Math.PI / 2]} material={MAT.iron}>
          <cylinderGeometry args={[0.18, 0.18, 0.5, 14]} />
        </mesh>
        <group ref={wheel} position={[-0.3, 0, 0]}>
          {/* The wheel turns as one rigid piece, so its three spokes can draw as one mesh. */}
          <StaticBatch name="p03-crank">
            <mesh rotation={[0, Math.PI / 2, 0]} material={MAT.safetyRed} castShadow>
              <torusGeometry args={[0.42, 0.045, 8, 28]} />
            </mesh>
            {[0, 1, 2].map((i) => (
              <mesh key={i} rotation={[(i * Math.PI) / 3, 0, 0]} material={MAT.safetyRed}>
                <boxGeometry args={[0.04, 0.84, 0.04]} />
              </mesh>
            ))}
            <mesh position={[-0.12, 0.38, 0]} rotation={[0, 0, Math.PI / 2]} material={MAT.wood}>
              <cylinderGeometry args={[0.05, 0.05, 0.25, 8]} />
            </mesh>
          </StaticBatch>
        </group>
      </group>
    </AnchorGroup>
  );
}
