import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { BRIDGE, CAVE_POS, GLEAN_HQ_ANCHOR, HUB_ANCHOR, MONUMENTS, PALETTES, PLOT_ANCHORS, RED_TOWER_ANCHOR, TRAILS, WORLD_HALF, landMask, terrainHeight, type Vec3 } from '@bigwalk/shared';
import type { Game } from '../../game/Game';
import { MAT } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';

/**
 * The physical angled island map board (ref: bigwalk_gameplay_gif_10). A painted canvas of the
 * island with a pin per plot (green when solved, red when waiting, grey tarp when unbuilt) and a
 * little coloured bead for every walker. Diegetic — no floating labels anywhere.
 */

const SIZE = 512;
const MAP_HALF = 270;
/** Side of the painted map in metres. */
const BOARD = 2.05;
/** A pin is 1/32 of the board, so below this height on screen a repaint changes nothing visible. */
const MIN_REPAINT_PX = 16;

/** On-screen height (CSS px) of the board from `dist` metres with a vertical `fovDeg` on a `viewPx` tall view. */
export function boardPixels(dist: number, fovDeg: number, viewPx: number): number {
  return (BOARD * viewPx) / (2 * Math.tan((fovDeg * Math.PI) / 360) * Math.max(dist, 1e-3));
}

function toMap(x: number, z: number): [number, number] {
  return [((x + MAP_HALF) / (MAP_HALF * 2)) * SIZE, ((z + MAP_HALF) / (MAP_HALF * 2)) * SIZE];
}

function paintBase(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(SIZE, SIZE);
  for (let j = 0; j < SIZE; j++) {
    for (let i = 0; i < SIZE; i++) {
      const x = (i / SIZE) * MAP_HALF * 2 - MAP_HALF;
      const z = (j / SIZE) * MAP_HALF * 2 - MAP_HALF;
      const m = landMask(x, z);
      let r: number, g: number, b: number;
      if (m <= 0) {
        const d = Math.min(1, -m * 3);
        r = 120 - d * 50;
        g = 178 - d * 60;
        b = 200 - d * 30;
      } else if (m < 0.09) {
        r = 226;
        g = 205;
        b = 160;
      } else {
        const h = terrainHeight(x, z);
        const k = Math.min(1, h / 40);
        r = 168 - k * 70;
        g = 160 - k * 40;
        b = 96 - k * 30;
      }
      const o = (j * SIZE + i) * 4;
      img.data[o] = r;
      img.data[o + 1] = g;
      img.data[o + 2] = b;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // Trails as dashed brown ink
  ctx.strokeStyle = 'rgba(110,70,35,0.8)';
  ctx.setLineDash([6, 5]);
  ctx.lineWidth = 2.5;
  for (const t of TRAILS) {
    ctx.beginPath();
    t.forEach(([x, z], i) => {
      const [u, v] = toMap(x, z);
      if (i === 0) ctx.moveTo(u, v);
      else ctx.lineTo(u, v);
    });
    ctx.stroke();
  }
  ctx.setLineDash([]);
  // Bridge
  const [bu, bv0] = toMap(BRIDGE.x, BRIDGE.southZ);
  const [, bv1] = toMap(BRIDGE.x, BRIDGE.northZ);
  ctx.strokeStyle = '#7a3b1f';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(bu, bv0);
  ctx.lineTo(bu, bv1);
  ctx.stroke();
  // Lighthouse
  const [hu, hv] = toMap(HUB_ANCHOR.x, HUB_ANCHOR.z);
  ctx.fillStyle = '#c9302a';
  ctx.beginPath();
  ctx.arc(hu, hv, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.fillRect(hu - 7, hv - 1.5, 14, 3);
  // The Red Tower: a crimson ringed disc
  const [tu, tv] = toMap(RED_TOWER_ANCHOR.x, RED_TOWER_ANCHOR.z);
  ctx.fillStyle = '#b8291c';
  ctx.beginPath();
  ctx.arc(tu, tv, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#f1ece2';
  ctx.lineWidth = 2;
  for (const r of [3, 6]) {
    ctx.beginPath();
    ctx.arc(tu, tv, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Glean HQ: an indigo tile with a white sparkle
  const [gu, gv] = toMap(GLEAN_HQ_ANCHOR.x, GLEAN_HQ_ANCHOR.z);
  ctx.fillStyle = '#3d4ef2';
  ctx.fillRect(gu - 8, gv - 8, 16, 16);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    const r = i % 2 ? 2 : 6;
    ctx.lineTo(gu + Math.cos(a) * r, gv + Math.sin(a) * r);
  }
  ctx.fill();
  // Landmarks: little domes / gateways in ink
  for (const m of MONUMENTS) {
    const [mu, mv] = toMap(m.x, m.z);
    ctx.fillStyle = m.kind === 'taj' ? '#f3efe6' : m.kind === 'hawa' ? '#e48b68' : m.kind === 'gopuram' ? '#d8a33a' : '#c9a37c';
    ctx.strokeStyle = '#3a2a1c';
    ctx.lineWidth = 1.5;
    const r = m.kind === 'taj' ? 7 : m.kind === 'chhatri' ? 3 : 5;
    ctx.beginPath();
    ctx.arc(mu, mv, r, Math.PI, 0);
    ctx.lineTo(mu + r, mv + r * 0.6);
    ctx.lineTo(mu - r, mv + r * 0.6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  // Sea cave
  const [cu, cv] = toMap(CAVE_POS.x, CAVE_POS.z);
  ctx.fillStyle = '#5c5650';
  ctx.beginPath();
  ctx.arc(cu, cv, 5, 0, Math.PI * 2);
  ctx.fill();
  // Frame
  ctx.strokeStyle = '#5a3a1e';
  ctx.lineWidth = 10;
  ctx.strokeRect(0, 0, SIZE, SIZE);
  return c;
}

export function MapBoard({ game, at, faceToward }: { game: Game; at: Vec3; faceToward: { x: number; z: number } }) {
  const { canvas, base, tex } = useMemo(() => {
    const base = paintBase();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return { canvas, base, tex };
  }, []);
  const timer = useRef(0);
  const painted = useRef(false);
  const centre = useMemo(() => new THREE.Vector3(at.x, at.y + 1.15, at.z), [at.x, at.y, at.z]);
  const eye = useMemo(() => new THREE.Vector3(), []);
  const yaw = Math.atan2(faceToward.x - at.x, faceToward.z - at.z);

  useFrame(({ camera, size }, dt) => {
    timer.current -= dt;
    if (timer.current > 0) return;
    // Repaint (and re-upload) only while the board can be resolved; the live fov makes this lens-aware. Out of
    // range the timer stays expired, so the board repaints on the very frame it becomes readable again.
    const fov = (camera as THREE.PerspectiveCamera).fov;
    if (painted.current && boardPixels(camera.getWorldPosition(eye).distanceTo(centre), fov, size.height) < MIN_REPAINT_PX) return;
    painted.current = true;
    timer.current = 0.4;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(base, 0, 0);
    for (const a of PLOT_ANCHORS) {
      const [u, v] = toMap(a.x, a.z);
      const rt = a.puzzleId ? game.sim.puzzles.get(a.puzzleId) : undefined;
      ctx.lineWidth = 3;
      if (!rt) {
        ctx.strokeStyle = '#6b6b6b';
        ctx.beginPath();
        ctx.moveTo(u - 5, v - 5);
        ctx.lineTo(u + 5, v + 5);
        ctx.moveTo(u + 5, v - 5);
        ctx.lineTo(u - 5, v + 5);
        ctx.stroke();
      } else {
        ctx.fillStyle = rt.solved ? '#2ea836' : '#d92b2b';
        ctx.beginPath();
        ctx.arc(u, v, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#1b1b1b';
        ctx.stroke();
        // Catalog number as pips (no text)
        ctx.fillStyle = '#fff';
        for (let i = 0; i < a.catalog; i++) {
          const ang = (i / a.catalog) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(u + Math.cos(ang) * 4, v + Math.sin(ang) * 4, 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    for (const p of game.sim.players.values()) {
      const [u, v] = toMap(p.x, p.z);
      ctx.fillStyle = PALETTES[p.palette % PALETTES.length].head;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(u, v, p.id === game.localId ? 6 : 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    tex.needsUpdate = true;
  });

  void WORLD_HALF;
  // Static frame: the legs and backing merge; the map face only gets new texture pixels.
  return (
    <StaticBatch position={[at.x, at.y, at.z]} rotation={[0, yaw, 0]}>
      {[-0.9, 0.9].map((x) => (
        <mesh key={x} position={[x, 0.6, 0.15]} material={MAT.wood} castShadow>
          <boxGeometry args={[0.1, 1.2, 0.1]} />
        </mesh>
      ))}
      <group position={[0, 1.15, 0]} rotation={[-0.75, 0, 0]}>
        <mesh material={MAT.wood} position={[0, 0, -0.04]} castShadow>
          <boxGeometry args={[2.2, 2.2, 0.06]} />
        </mesh>
        <mesh>
          <planeGeometry args={[BOARD, BOARD]} />
          <meshStandardMaterial map={tex} roughness={0.85} />
        </mesh>
      </group>
    </StaticBatch>
  );
}
