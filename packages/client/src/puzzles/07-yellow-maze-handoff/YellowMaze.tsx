import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { DOORS, GATES, LANE_WALLS, MAZE, PEDESTAL, PLATES, POT, type MazeState } from '@bigwalk/shared';
import type { Game } from '../../game/Game';
import { MAT, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { AnchorGroup, Box, CagedBulb, GleanPoster, usePuzzle } from '../common';

/**
 * Puzzle 07 — saffron-floored labyrinth with high terracotta-red walls (ref: bigwalk_gameplay_gif_09).
 * A thick spine down the middle doubles as the spotter's catwalk (ramp round the back) with two steel
 * pressure plates; two hazard-striped gate blocks sink into the Left Track floor; a waist-high window
 * through the spine; a stone pedestal for the ticking timer and a green receiver pot by the right door.
 */

const potGeo = (() => {
  const pts = [new THREE.Vector2(0.001, 0), new THREE.Vector2(0.4, 0), new THREE.Vector2(0.56, 0.4), new THREE.Vector2(0.6, 0.75), new THREE.Vector2(0.68, 0.82), new THREE.Vector2(0.6, 0.86), new THREE.Vector2(0.5, 0.55), new THREE.Vector2(0.1, 0.3)];
  return new THREE.LatheGeometry(pts, 28);
})();

function stripeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#b8291c';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#f2c318';
  for (let i = -4; i < 8; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 32, 128);
    ctx.lineTo(i * 32 + 14, 128);
    ctx.lineTo(i * 32 + 14 + 64, 0);
    ctx.lineTo(i * 32 + 64, 0);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1.2, 1.4);
  return t;
}

export function YellowMaze({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<MazeState>(game, '07-yellow-maze-handoff');
  const frame = rt.geom.frame;
  const { hx, hz, wallH, spineHx, spineTop, windowZ, windowHalf, sillY, lintelY } = MAZE;
  const wall = useMemo(() => matte('#c8331f', 0.9), []);
  const wallTop = useMemo(() => matte('#9e2416', 0.9), []);
  const saffron = useMemo(() => matte('#f0bf2a', 0.85), []);
  const gateMat = useMemo(() => new THREE.MeshStandardMaterial({ map: stripeTexture(), roughness: 0.7 }), []);
  const green = useMemo(() => matte('#2e8a3a', 0.6), []);
  const gates = useRef<THREE.Group[]>([]);
  const plates = useRef<THREE.Mesh[]>([]);

  useFrame(() => {
    const s = state();
    gates.current.forEach((g, k) => g && (g.position.y = -(game.sim.checkpoint?.exploration ? 1 : s.gates[k]) * (wallH + 0.05)));
    plates.current.forEach((p, k) => p && (p.position.y = spineTop + (s.plates[k] ? 0.015 : 0.05)));
  });

  const wz0 = windowZ - windowHalf;
  const wz1 = windowZ + windowHalf;
  const seg = (x0: number, x1: number, z: number, key: string | number) => (
    <group key={key}>
      <Box size={[x1 - x0, wallH, 0.3]} position={[(x0 + x1) / 2, wallH / 2, z]} material={wall} />
      <Box size={[x1 - x0 + 0.02, 0.06, 0.34]} position={[(x0 + x1) / 2, wallH + 0.03, z]} material={wallTop} cast={false} />
    </group>
  );

  return (
    <AnchorGroup frame={frame}>
      {/* The maze draws as one mesh per material. The pressure plates and sinking gates move (noBatch); the
          translucent fences are never merged (transparent). */}
      <StaticBatch name="p07-maze">
        {rt.geom.solids.filter(s=>s.id?.startsWith('p07:outer:')).map((s,i)=>s.kind==='box'?<mesh key={`fence${i}`} position={[Math.cos(frame.yaw)*(s.x-frame.x)-Math.sin(frame.yaw)*(s.z-frame.z),5.8,Math.sin(frame.yaw)*(s.x-frame.x)+Math.cos(frame.yaw)*(s.z-frame.z)]} rotation={[0,s.yaw-frame.yaw,0]}><boxGeometry args={[s.hx*2,5.2,s.hz*2]}/><meshStandardMaterial color="#d5b23e" transparent opacity={.18}/></mesh>:null)}
        {/* Saffron floor */}
        <Box size={[2 * hx + 0.3, 0.5, 2 * hz + 0.3]} position={[0, -0.24, 0]} material={saffron} cast={false} />
        {/* Outer walls with the two doors */}
        {seg(-hx - 0.15, hx + 0.15, -hz, 'back')}
        <Box size={[0.3, wallH, 2 * hz + 0.3]} position={[-hx, wallH / 2, 0]} material={wall} />
        <Box size={[0.3, wallH, 2 * hz + 0.3]} position={[hx, wallH / 2, 0]} material={wall} />
        {seg(-hx, DOORS.left[0], hz, 'fl')}
        {seg(DOORS.left[1], DOORS.right[0], hz, 'fm')}
        {seg(DOORS.right[1], hx, hz, 'fr')}
        {/* Glean posters on the outside of the front wall */}
        <GleanPoster variant={1} position={[-2.8, 1.6, hz + 0.17]} />
        <GleanPoster variant={0} position={[2.8, 1.6, hz + 0.17]} />
        {/* Door lintels with a little caged bulb each */}
        {[DOORS.left, DOORS.right].map(([a, b], k) => (
          <group key={k}>
            <Box size={[b - a + 0.3, 0.4, 0.4]} position={[(a + b) / 2, wallH + 0.2, hz]} material={wallTop} />
          </group>
        ))}
        {/* Lane walls */}
        {LANE_WALLS.map(([x0, x1, z], i) => seg(x0, x1, z, `lane${i}`))}
        {/* The spine / catwalk, with the window notch near the back */}
        <Box size={[spineHx * 2, spineTop, hz - wz1]} position={[0, spineTop / 2, (wz1 + hz) / 2]} material={wall} />
        <Box size={[spineHx * 2, spineTop, wz0 + hz]} position={[0, spineTop / 2, (-hz + wz0) / 2]} material={wall} />
        <Box size={[spineHx * 2, spineTop - lintelY, windowHalf * 2]} position={[0, (lintelY + spineTop) / 2, windowZ]} material={wall} />
        <Box size={[0.3, sillY, windowHalf * 2]} position={[0, sillY / 2, windowZ]} material={wall} />
        {/* Yellow window frame */}
        {[-1, 1].map((side) => (
          <group key={side}>
            <Box size={[0.08, lintelY - sillY, 0.1]} position={[side * spineHx, (sillY + lintelY) / 2, wz0 + 0.05]} material={MAT.yellow} />
            <Box size={[0.08, lintelY - sillY, 0.1]} position={[side * spineHx, (sillY + lintelY) / 2, wz1 - 0.05]} material={MAT.yellow} />
          </group>
        ))}
        <Box size={[spineHx * 2, 0.08, windowHalf * 2]} position={[0, sillY + 0.04, windowZ]} material={MAT.yellow} cast={false} />
        {/* Catwalk deck + railings + ramp */}
        <Box size={[spineHx * 2 + 0.04, 0.05, 2 * hz]} position={[0, spineTop + 0.025, 0]} material={MAT.lightWood} cast={false} />
        {[-1, 1].map((side) => (
          <group key={side}>
            <mesh position={[side * (spineHx - 0.05), spineTop + 0.95, 0]} rotation={[Math.PI / 2, 0, 0]} material={MAT.iron}>
              <cylinderGeometry args={[0.03, 0.03, 2 * hz, 6]} />
            </mesh>
            {[-6, -3, 0, 3, 6].map((z) => (
              <mesh key={z} position={[side * (spineHx - 0.05), spineTop + 0.47, z]} material={MAT.iron}>
                <cylinderGeometry args={[0.025, 0.025, 0.95, 6]} />
              </mesh>
            ))}
          </group>
        ))}
        {(() => {
          const len = Math.hypot(9.2, spineTop + 0.6);
          const ang = Math.atan2(spineTop + 0.6, 9.2);
          return (
            <mesh position={[0, (spineTop - 0.6) / 2 - 0.15, -hz - 4.6]} rotation={[-ang, 0, 0]} material={wall} castShadow receiveShadow>
              <boxGeometry args={[spineHx * 2, 0.3, len]} />
            </mesh>
          );
        })()}
        {/* Pressure plates and their caged bulbs */}
        {PLATES.map((z, k) => (
          <group key={k}>
            <mesh ref={(m) => void (m && (plates.current[k] = m))} userData={{ noBatch: true }} position={[0, spineTop + 0.05, z]} material={MAT.steel} receiveShadow>
              <boxGeometry args={[1.2, 0.06, 1.2]} />
            </mesh>
            <Box size={[0.08, 1.2, 0.08]} position={[spineHx - 0.1, spineTop + 0.6, z + 0.75]} material={MAT.iron} />
            <CagedBulb position={[spineHx - 0.1, spineTop + 1.3, z + 0.75]} color={() => (state().plates[k] ? '#3dff6b' : null)} />
          </group>
        ))}
        {/* Sinking gate blocks */}
        {GATES.map(([x0, x1, z], k) => (
          <group key={k} ref={(g) => void (g && (gates.current[k] = g))} userData={{ noBatch: true }}>
            <Box size={[x1 - x0, wallH, 0.34]} position={[(x0 + x1) / 2, wallH / 2, z]} material={gateMat} />
          </group>
        ))}
        {/* Timer pedestal and the green receiver pot */}
        <mesh position={[PEDESTAL.x, PEDESTAL.h / 2, PEDESTAL.z]} material={MAT.concrete} castShadow>
          <cylinderGeometry args={[0.26, 0.34, PEDESTAL.h, 14]} />
        </mesh>
        <mesh position={[PEDESTAL.x, PEDESTAL.h + 0.02, PEDESTAL.z]} material={MAT.yellow}>
          <cylinderGeometry args={[0.36, 0.36, 0.05, 14]} />
        </mesh>
        <mesh geometry={potGeo} material={green} position={[POT.x, 0, POT.z]} castShadow receiveShadow />
        <Box size={[0.1, 2.2, 0.1]} position={[POT.x + 0.9, 1.1, POT.z - 0.6]} material={MAT.iron} />
        <CagedBulb position={[POT.x + 0.9, 2.3, POT.z - 0.6]} light color={() => (state().solved ? '#3dff6b' : null)} />
        {/* A pendant lamp over the window (ref: gif_09) */}
        <group position={[0, spineTop + 2.6, windowZ]}>
          <Box size={[0.06, 1.2, 0.06]} position={[1.05, -0.6, 0]} material={MAT.iron} />
          <mesh position={[0, -0.1, 0]} material={MAT.cobalt}>
            <cylinderGeometry args={[0.1, 0.36, 0.24, 18, 1, true]} />
          </mesh>
          <Box size={[1.1, 0.05, 0.05]} position={[0.55, 0.02, 0]} material={MAT.iron} />
        </group>
      </StaticBatch>
    </AnchorGroup>
  );
}
