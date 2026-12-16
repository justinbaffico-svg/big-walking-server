import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { HOOP, type HoopState } from '@bigwalk/shared';
import type { Game } from '../../game/Game';
import { MAT, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { AnchorGroup, Box, usePuzzle } from '../common';

/**
 * Puzzle 05 — cobalt funnel-hoop machine with a crimson hoop, return pipe and a vertical
 * yellow dot-matrix meter (ref: bigwalk_gameplay_gif_13).
 */

const COLS = 4;
const funnelGeo = (() => {
  const pts = [new THREE.Vector2(0.22, -0.65), new THREE.Vector2(0.28, -0.45), new THREE.Vector2(0.42, -0.18), new THREE.Vector2(HOOP.rimR, 0)];
  return new THREE.LatheGeometry(pts, 32);
})();

export function HoopMachine({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<HoopState>(game, '05-gourd-hoop-dunk');
  const frame = rt.geom.frame;
  const blue = MAT.cobalt;
  const red = useMemo(() => new THREE.MeshStandardMaterial({ color: '#c8231e', roughness: 0.7, side: THREE.DoubleSide }), []);

  // The return pipe leaves the funnel's left flank (inside the funnel's own silhouette) and drops down
  // the left side (x = -1.1), so it never crosses the dot-matrix meter on the pillar's face.
  const pipe = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.22, HOOP.rimY - 0.35, HOOP.rimZ),
      new THREE.Vector3(-0.62, HOOP.rimY - 0.42, HOOP.rimZ - 0.05),
      new THREE.Vector3(-0.98, HOOP.rimY - 0.75, HOOP.rimZ - 0.15),
      new THREE.Vector3(-1.1, HOOP.rimY - 1.5, 0.95),
      new THREE.Vector3(-1.1, 1.3, 0.9),
      new THREE.Vector3(-1.15, 0.7, 1.05),
      new THREE.Vector3(-1.3, 0.5, 1.35),
    ]);
    return new THREE.TubeGeometry(curve, 48, 0.17, 12, false);
  }, []);

  const dots = useMemo(() => {
    const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.042, 10, 8), new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), COLS * HOOP.rows);
    const d = new THREE.Object3D();
    for (let r = 0; r < HOOP.rows; r++) {
      for (let c = 0; c < COLS; c++) {
        d.position.set((c - 1.5) * 0.11, 0.55 + r * 0.19, 0.3);
        d.updateMatrix();
        mesh.setMatrixAt(r * COLS + c, d.matrix);
        mesh.setColorAt(r * COLS + c, new THREE.Color('#2b2a20'));
      }
    }
    return mesh;
  }, []);
  const on = useMemo(() => new THREE.Color('#ffd21a'), []);
  const off = useMemo(() => new THREE.Color('#26261c'), []);
  const flash = useMemo(() => new THREE.Color('#ffffff'), []);
  const tmp = useMemo(() => new THREE.Color(), []);
  const hoop = useRef<THREE.Group>(null!);

  useFrame(({ clock }) => {
    const s = state();
    const t = game.sim.time;
    const sinceSwish = t - s.swishAt;
    for (let r = 0; r < HOOP.rows; r++) {
      for (let c = 0; c < COLS; c++) {
        const lit = r < s.meter;
        tmp.copy(lit ? on : off);
        if (lit && sinceSwish < 0.6) tmp.lerp(flash, (1 - sinceSwish / 0.6) * (Math.sin(r - sinceSwish * 30) * 0.5 + 0.5));
        if (s.solved) tmp.copy(on).lerp(flash, Math.sin(clock.elapsedTime * 6 + r * 0.6) * 0.5 + 0.5);
        if (!lit && r === s.meter && t - s.lastScoreAt > HOOP.drainDelay - 2 && !s.solved) tmp.lerp(on, Math.sin(clock.elapsedTime * 10) > 0 ? 0.3 : 0);
        dots.setColorAt(r * COLS + c, tmp);
      }
    }
    dots.instanceColor!.needsUpdate = true;
    const wob = sinceSwish < 0.5 ? Math.sin(sinceSwish * 40) * 0.06 * (1 - sinceSwish * 2) : 0;
    hoop.current.rotation.z = wob;
  });

  return (
    <AnchorGroup frame={frame}>
      {/* The machine body draws as one mesh per material; the instanced meter dots are never merged and the hoop
          wobbles (noBatch, merged on its own as one rigid piece). */}
      <StaticBatch name="p05-machine">
        <Box size={[3.2, 0.25, 2.4]} position={[0, 0.1, 0]} material={blue} />
        <Box size={[1.44, 4.6, 1.16]} position={[0, 2.3, -0.3]} material={blue} />
        <mesh position={[0, 4.6, -0.3]} rotation={[0, 0, Math.PI / 2]} scale={[1, 1, 0.81]} material={blue} castShadow>
          <cylinderGeometry args={[0.58, 0.58, 1.44, 24, 1, false, 0, Math.PI]} />
        </mesh>
        {/* Dot-matrix meter recess */}
        <Box size={[0.56, 3.95, 0.04]} position={[0, 2.35, 0.27]} material={matte('#151a2c', 0.8)} cast={false} />
        <primitive object={dots} />
        {/* Arm + crimson funnel hoop */}
        <Box size={[0.3, 0.3, 1.2]} position={[0, HOOP.rimY + 0.2, 0.55]} material={blue} />
        <group ref={hoop} userData={{ noBatch: true }} position={[0, HOOP.rimY, HOOP.rimZ]}>
          <StaticBatch name="p05-hoop">
            <mesh geometry={funnelGeo} material={red} castShadow />
            <mesh rotation={[Math.PI / 2, 0, 0]} material={red} castShadow>
              <torusGeometry args={[HOOP.rimR, 0.045, 10, 40]} />
            </mesh>
          </StaticBatch>
        </group>
        <mesh geometry={pipe} material={blue} castShadow />
        {/* Spout on top that flings bulbs back out */}
        <mesh position={[0, 4.95, -0.3]} material={MAT.blueSteel}>
          <cylinderGeometry args={[0.2, 0.26, 0.35, 16, 1, true]} />
        </mesh>
      </StaticBatch>
    </AnchorGroup>
  );
}
