import { clueInRoom } from '@bigwalk/shared';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { BoxSolid, DomeSolid, TriangleState } from '@bigwalk/shared';
import { Lamp, type LampLight } from '../../fx/LightPool';
import type { Game } from '../../game/Game';
import { canvasTexture } from '../../util/canvasArt';
import { pipLayout } from '../../util/pictograms';
import { MAT, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { AnchorGroup, Box, CagedBulb, usePuzzle } from '../common';
import { EvaluationPanel, GourdClamp } from '../contraptions';
import { PuzzleMechanics } from '../Mechanics';

/**
 * Red Tower Green Glass Room (research evidence 07): frosted green glass-block walls that glow from
 * within once the door seals (opaque either way, so nobody outside reads the clue), a row of five
 * triangle lamps over dot plaques inside, yellow numbered switch boxes on the outside walls (the fifth
 * high above a climbable boulder), a round-progress meter and the Submit tick-down over the door.
 */

const steelGreen = matte('#2f4a2a', 0.5, 0.5);
const granite = matte('#9b8a74', 0.95);
/** Orange lichen patches on the boulder: one material, so the three patches merge. */
const lichen = new THREE.MeshStandardMaterial({ color: '#d9832c', roughness: 1 });

function glassBlockTexture() {
  return canvasTexture('glass-blocks', 256, (c) => {
    c.fillStyle = '#4d6b45';
    c.fillRect(0, 0, 256, 256);
    for (let j = 0; j < 4; j++)
      for (let i = 0; i < 4; i++) {
        const x = i * 64 + 4,
          y = j * 64 + 4;
        const g = c.createLinearGradient(x, y, x + 56, y + 56);
        g.addColorStop(0, '#d6f2c9');
        g.addColorStop(0.5, '#9fd08e');
        g.addColorStop(1, '#79b06a');
        c.fillStyle = g;
        c.beginPath();
        c.roundRect(x, y, 56, 56, 8);
        c.fill();
        c.strokeStyle = 'rgba(255,255,255,0.55)';
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(x + 10, y + 46);
        c.lineTo(x + 10, y + 10);
        c.lineTo(x + 46, y + 10);
        c.stroke();
        c.fillStyle = 'rgba(255,255,255,0.25)';
        c.beginPath();
        c.ellipse(x + 28, y + 28, 16, 10, -0.6, 0, Math.PI * 2);
        c.fill();
      }
  });
}

function TriangleLamp({ k, lit, on }: { k: number; lit: () => boolean; on: () => boolean }) {
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#2a3328', emissive: '#ffffff', emissiveIntensity: 0, roughness: 0.3, toneMapped: false }), []);
  const glow = useRef(0);
  useFrame((_, dt) => {
    glow.current += ((lit() ? 1 : 0) - glow.current) * Math.min(1, dt * 14);
    mat.emissiveIntensity = on() ? 0.05 + glow.current * 2.6 : 0;
    mat.color.set(on() ? '#3a4636' : '#1a1f19');
  });
  return (
    <group position={[(k - 2) * 0.82, 0, 0]}>
      {/* Three-sided prisms turned apex-up */}
      <mesh material={mat} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.12, 0.05]}>
        <cylinderGeometry args={[0.3, 0.3, 0.08, 3]} />
      </mesh>
      <mesh material={MAT.iron} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.12, 0.0]}>
        <cylinderGeometry args={[0.36, 0.36, 0.05, 3]} />
      </mesh>
      {/* Dot plaque: k + 1 painted pips name the lamp without words */}
      <mesh material={MAT.iron} position={[0, -0.42, 0.01]}>
        <boxGeometry args={[0.5, 0.3, 0.04]} />
      </mesh>
      {pipLayout(k + 1).map(([u, v], i) => (
        <mesh key={i} material={MAT.white} position={[(u - 0.5) * 0.4, -0.42 - (v - 0.5) * 0.24, 0.035]}>
          <circleGeometry args={[0.03, 12]} />
        </mesh>
      ))}
    </group>
  );
}

export function GreenGlassRoom({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<TriangleState>(game, '06-green-glass-triangles');
  const g = rt.geom,
    f = g.frame;
  const blocks = useMemo(() => glassBlockTexture(), []);
  const wallMats = useMemo(() => new Map<string, THREE.MeshStandardMaterial>(), []);
  const wallMat = (len: number, h: number) => {
    const key = `${len.toFixed(2)}x${h.toFixed(2)}`;
    let m = wallMats.get(key);
    if (!m) {
      const t = blocks.clone();
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(len / 1.0, h / 1.0);
      t.needsUpdate = true;
      m = new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: '#b8ffb0', emissiveIntensity: 0, roughness: 0.25, metalness: 0.05 });
      wallMats.set(key, m);
    }
    return m;
  };
  const interior = useRef<LampLight>(null!);
  useFrame(() => {
    const sealed = state().cluesVisible;
    for (const m of wallMats.values()) m.emissiveIntensity = sealed ? 0.28 : 0.04;
    interior.current.intensity = sealed ? 9 : 2;
  });
  const local = (b: { x: number; z: number }) => ({ x: b.x - f.x, z: b.z - f.z });
  const boxes = g.solids.filter((b): b is BoxSolid => b.kind === 'box');
  const dome = g.solids.find((b): b is DomeSolid => b.kind === 'dome')!;
  const s = () => state();
  return (
    <>
      <AnchorGroup frame={f}>
        {/* The room never moves, so it draws as one mesh per material. The glass walls, prisms and bulbs only
            animate their materials (a merged mesh keeps using them); the evaluation box's flaps and the clamp's
            jaws and prize opt out (noBatch). */}
        <StaticBatch name="p06g-room">
          {boxes.map((b, i) => {
            // Solids are authored with the frame yaw; undo it to draw inside the anchor group.
            const l = local(b);
            const c = Math.cos(-f.yaw),
              sn = Math.sin(-f.yaw);
            const lx = l.x * c + l.z * sn,
              lz = -l.x * sn + l.z * c;
            const y0 = b.y0 - f.y,
              y1 = b.y1 - f.y;
            const floor = y1 <= 0.01,
              roof = y0 >= 4.9;
            const len = Math.max(b.hx, b.hz) * 2;
            const mat = floor ? MAT.concrete : roof ? steelGreen : wallMat(len, y1 - y0);
            return (
              <mesh key={i} position={[lx, (y0 + y1) / 2, lz]} rotation={[0, b.yaw - f.yaw, 0]} material={mat} castShadow={!floor} receiveShadow>
                <boxGeometry args={[b.hx * 2, y1 - y0, b.hz * 2]} />
              </mesh>
            );
          })}
          {/* Steel frame: corner and jamb columns and a cornice */}
          {[
            [-4, -4],
            [4, -4],
            [-4, 4],
            [4, 4],
            [-1.15, 4],
            [1.15, 4],
            [-4, 0],
            [4, 0],
          ].map(([x, z]) => (
            <Box key={`${x},${z}`} size={[0.36, 5.3, 0.36]} position={[x, 2.65, z]} material={steelGreen} />
          ))}
          {[
            [0, -4, 8.6, 0.4],
            [0, 4, 8.6, 0.4],
            [-4, 0, 0.4, 8.6],
            [4, 0, 0.4, 8.6],
          ].map(([x, z, w, d]) => (
            <Box key={`${x},${z}`} size={[w, 0.3, d]} position={[x, 5.3, z]} material={steelGreen} />
          ))}
          {/* Interior: triangle lamp row over dot plaques, round-progress lamps, green ceiling strips */}
          <group position={[0, 2.5, -3.82]}>
            <mesh material={MAT.iron} position={[0, -0.1, -0.02]}>
              <boxGeometry args={[4.4, 1.4, 0.04]} />
            </mesh>
            {[0, 1, 2, 3, 4].map((k) => (
              <TriangleLamp key={k} k={k} on={() => clueInRoom(g, game.me, 'tri:inside', s().cluesVisible)} lit={() => clueInRoom(g, game.me, 'tri:inside', s().cluesVisible) && s().round < 5 && s().sequence[s().round] === k} />
            ))}
            {[0, 1, 2, 3, 4].map((i) => (
              <CagedBulb key={i} position={[(i - 2) * 0.4, 0.82, 0.12]} scale={0.7} color={() => (s().cluesVisible || s().solved ? (s().round > i || s().solved ? '#3dff6b' : '#3a2a10') : null)} />
            ))}
          </group>
          {[-1.6, 1.6].map((x) => (
            <mesh key={x} position={[x, 4.88, 0]} material={MAT.white}>
              <boxGeometry args={[0.18, 0.06, 6]} />
            </mesh>
          ))}
          <Lamp ref={interior} position={[0, 4.2, -0.5]} color="#c8ffbf" distance={9} decay={1.6} intensity={2} />
          {/* Outside, over the door: progress lamps and the five-slot tick-down */}
          <EvaluationPanel at={{ x: 0, y: 3.75, z: 4.3 }} spacing={0.62} state={() => s().evaluator} />
          {[0, 1, 2, 3, 4].map((i) => (
            <CagedBulb key={i} position={[-3.2 + i * 0.3, 3.2, 4.32]} scale={0.6} color={() => (s().round > i || s().solved ? '#3dff6b' : null)} />
          ))}
          {/* Climbable granite boulder under the high fifth switch */}
          <mesh material={granite} position={[dome.x - f.x, dome.y - f.y, dome.z - f.z]} scale={[dome.r, dome.h, dome.r]} castShadow receiveShadow>
            <sphereGeometry args={[1, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
          </mesh>
          {[0.3, 1.4, 2.6].map((a, i) => (
            <mesh key={i} position={[dome.x - f.x + Math.cos(a) * 0.7, dome.y - f.y + 1.05, dome.z - f.z + Math.sin(a) * 0.7]} rotation={[-Math.PI / 2 + 0.5, 0, a]} material={lichen}>
              <circleGeometry args={[0.22 - i * 0.04, 10]} />
            </mesh>
          ))}
          <GourdClamp at={{ x: 3, y: 1, z: 5 }} ground={0} yaw={Math.PI / 2} color={rt.plugin.rewardColor} released={() => s().solved} />
        </StaticBatch>
      </AnchorGroup>
      <PuzzleMechanics game={game} id="06-green-glass-triangles" />
    </>
  );
}
