import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { lampLit, rotateY, type BoxSolid, type CounterEvaluator, type CylSolid, type PuzzleRuntime, type RampSolid, type SignalLamp, type Solid, type Vec3 } from '@bigwalk/shared';
import type { Game } from '../game/Game';
import { canvasTexture, digitsTexture } from '../util/canvasArt';
import { MAT, matte } from '../world/materials';
import { ButtonPedestal, CagedBulb, PictogramPlate } from './common';
import { heldBy, pressedBy } from './craft';

/**
 * Building blocks shared by the encyclopedia puzzles (10-20). The shell renderer draws each puzzle's
 * tagged collision solids exactly where they stand, so walls, floors, cliffs and ramps can never drift
 * from what players actually bump into; each view adds its own furniture and machines on top.
 */

export type Paint = THREE.Material | THREE.Material[] | null;

/** Box face order is +X, -X, +Y, -Y, +Z, -Z. Faces turned toward `inside` get the interior finish. */
export function roomFaces(b: BoxSolid, inside: { x: number; z: number }, inner: THREE.Material, outer: THREE.Material, top = outer): THREE.Material[] {
  const toward = (lx: number, lz: number) => {
    const n = rotateY(lx, lz, b.yaw);
    return n.x * (inside.x - b.x) + n.z * (inside.z - b.z) > 0 ? inner : outer;
  };
  return [toward(1, 0), toward(-1, 0), top, top, toward(0, 1), toward(0, -1)];
}

function BoxPiece({ b, paint }: { b: BoxSolid; paint: Paint }) {
  if (!paint) return null;
  return (
    <mesh position={[b.x, (b.y0 + b.y1) / 2, b.z]} rotation={[0, b.yaw, 0]} material={paint} castShadow receiveShadow>
      <boxGeometry args={[b.hx * 2, b.y1 - b.y0, b.hz * 2]} />
    </mesh>
  );
}
function RampPiece({ r, paint }: { r: RampSolid; paint: Paint }) {
  if (!paint) return null;
  const len = Math.hypot(2 * r.hz, r.yHigh - r.yLow);
  const tilt = Math.atan2(r.yHigh - r.yLow, 2 * r.hz);
  return (
    <group position={[r.x, (r.yLow + r.yHigh) / 2, r.z]} rotation={[0, r.yaw, 0]}>
      <mesh rotation={[-tilt, 0, 0]} position={[0, -r.thickness / 2, 0]} material={paint} castShadow receiveShadow>
        <boxGeometry args={[r.hx * 2, r.thickness, len]} />
      </mesh>
    </group>
  );
}
function CylPiece({ c, paint }: { c: CylSolid; paint: Paint }) {
  if (!paint) return null;
  return (
    <mesh position={[c.x, (c.y0 + c.y1) / 2, c.z]} material={paint} castShadow receiveShadow>
      <cylinderGeometry args={[c.r, c.r, c.y1 - c.y0, 16]} />
    </mesh>
  );
}

/** Draws a puzzle's collision solids with materials chosen per solid (null = draw nothing). */
export function SolidShell({ rt, paint }: { rt: PuzzleRuntime; paint: (s: Solid) => Paint }) {
  const solids = rt.geom.solids;
  return (
    <>
      {solids.map((s, i) =>
        s.kind === 'box' ? (
          <BoxPiece key={i} b={s} paint={paint(s)} />
        ) : s.kind === 'ramp' ? (
          <RampPiece key={i} r={s} paint={paint(s)} />
        ) : s.kind === 'cyl' ? (
          <CylPiece key={i} c={s} paint={paint(s)} />
        ) : null,
      )}
    </>
  );
}

/** A flat floor slab laid over a local rectangle (visual only; the pad is the real ground). */
export function Floor({ x0, x1, z0, z1, y = 0.01, material }: { x0: number; x1: number; z0: number; z1: number; y?: number; material: THREE.Material }) {
  return (
    <mesh position={[(x0 + x1) / 2, y, (z0 + z1) / 2]} rotation={[-Math.PI / 2, 0, 0]} material={material} receiveShadow>
      <planeGeometry args={[x1 - x0, z1 - z0]} />
    </mesh>
  );
}

/** Repeating texture material helper. */
export function tiled(tex: THREE.Texture, rx: number, ry: number, roughness = 0.85): THREE.MeshStandardMaterial {
  const t = tex.clone();
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.needsUpdate = true;
  return new THREE.MeshStandardMaterial({ map: t, roughness });
}

/** Coloured welded wire mesh, alpha-tested so you can see (and point) through it. */
export function wireMeshMaterial(color: string, cell = 4, gauge = 5): THREE.MeshStandardMaterial {
  const tex = canvasTexture(`wire:${color}:${cell}:${gauge}`, 128, (ctx) => {
    ctx.clearRect(0, 0, 128, 128);
    ctx.strokeStyle = color;
    ctx.lineWidth = gauge;
    const step = 128 / cell;
    for (let i = 0; i <= cell; i++) {
      ctx.beginPath();
      ctx.moveTo(i * step, 0);
      ctx.lineTo(i * step, 128);
      ctx.moveTo(0, i * step);
      ctx.lineTo(128, i * step);
      ctx.stroke();
    }
  });
  const t = tex.clone();
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return new THREE.MeshStandardMaterial({ map: t, alphaTest: 0.5, transparent: false, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.4 });
}

/** Corrugated cladding stripes (barns, beach houses). */
export function corrugated(base: string, shade: string, key: string): THREE.CanvasTexture {
  return canvasTexture(`corr:${key}`, 128, (ctx) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 8; i++) {
      const g = ctx.createLinearGradient(i * 16, 0, i * 16 + 16, 0);
      g.addColorStop(0, shade);
      g.addColorStop(0.5, base);
      g.addColorStop(1, shade);
      ctx.fillStyle = g;
      ctx.fillRect(i * 16, 0, 16, 128);
    }
  });
}

/**
 * Blue digital counter console (evidence 13-14): `+` and `-` mushroom buttons on a blue box, a red
 * two-digit LED readout that ticks down on Submit, a black verdict screen with a green ✓ or red X and
 * a green Submit plunger. Faces local +Z.
 */
export function CounterConsole({
  at,
  yaw,
  counter,
  plus,
  minus,
  submit,
  game,
  screenAt = [0.18, 1.24],
  verdictAt = [0.18, 0.86],
}: {
  at: Vec3;
  yaw: number;
  /** Readout and verdict screen centres in the console's own frame (x across its face, y up). */
  screenAt?: [number, number];
  verdictAt?: [number, number];
  counter: () => CounterEvaluator;
  plus: Vec3 & { id: string };
  minus: Vec3 & { id: string };
  submit: Vec3 & { id: string };
  game: Game;
}) {
  const screen = useMemo(() => new THREE.MeshBasicMaterial({ toneMapped: false }), []);
  const verdict = useMemo(() => new THREE.MeshBasicMaterial({ color: '#0b0c0e', toneMapped: false }), []);
  const shown = useRef('');
  useFrame(() => {
    const c = counter();
    const v = c.phase === 'ticking' ? c.shown : c.value;
    const color = c.phase === 'pass' ? '#3dff6b' : c.phase === 'fail' ? '#ff3424' : '#ff8a1a';
    const key = `${v}:${color}`;
    if (key !== shown.current) {
      shown.current = key;
      screen.map = digitsTexture(v, color);
      screen.needsUpdate = true;
    }
    // Repaint the verdict only when it changes: needsUpdate re-keys the material's program. Tracked on the
    // material, so a fresh one is always painted.
    const look = c.phase === 'pass' ? 'tick' : c.phase === 'fail' ? 'cross' : null;
    if (look !== verdict.userData.look) {
      verdict.userData.look = look;
      verdict.map = look ? verdictTexture(look) : null;
      verdict.color.set(look ? '#ffffff' : '#0b0c0e');
      verdict.needsUpdate = true;
    }
  });
  const players = () => game.sim.players.values();
  const pressed = (id: string, p: Vec3) => () => pressedBy(players(), p, game.sim.time, id);
  return (
    <>
      <group position={[at.x, at.y, at.z]} rotation={[0, yaw, 0]}>
        {/* Blue box on a post */}
        <mesh material={MAT.blueSteel} position={[0, 1.1, -0.12]} castShadow>
          <boxGeometry args={[1.25, 0.95, 0.42]} />
        </mesh>
        <mesh material={MAT.iron} position={[0, 0.4, -0.12]} castShadow>
          <boxGeometry args={[0.18, 0.8, 0.18]} />
        </mesh>
        <mesh material={MAT.iron} position={[screenAt[0], screenAt[1], 0.1]}>
          <boxGeometry args={[0.44, 0.3, 0.02]} />
        </mesh>
        <mesh material={screen} position={[screenAt[0], screenAt[1], 0.112]}>
          <planeGeometry args={[0.4, 0.26]} />
        </mesh>
        <mesh material={MAT.iron} position={[verdictAt[0], verdictAt[1], 0.1]}>
          <boxGeometry args={[0.36, 0.26, 0.02]} />
        </mesh>
        <mesh material={verdict} position={[verdictAt[0], verdictAt[1], 0.112]}>
          <planeGeometry args={[0.32, 0.22]} />
        </mesh>
      </group>
      <ButtonPedestal at={plus} yaw={yaw} color="red" mount="wall" wallGap={0.12} pictogram="dots-1" pressed={pressed(plus.id, plus)} />
      <ButtonPedestal at={minus} yaw={yaw} color="red" mount="wall" wallGap={0.12} pressed={pressed(minus.id, minus)} />
      <ButtonPedestal at={submit} yaw={yaw} color="green" mount="plunger" wallGap={0.14} pictogram="submit" pressed={pressed(submit.id, submit)} />
      <CagedBulb position={[submit.x, submit.y + 0.55, submit.z]} scale={0.7} color={() => (counter().phase === 'pass' ? '#3dff6b' : counter().phase === 'fail' ? '#ff3424' : counter().phase === 'ticking' ? '#ffc21a' : null)} />
    </>
  );
}

/** Big green tick or red cross on black glass. */
export function verdictTexture(kind: 'tick' | 'cross'): THREE.CanvasTexture {
  return canvasTexture(`verdict:${kind}`, 128, (ctx) => {
    ctx.fillStyle = '#0b0c0e';
    ctx.fillRect(0, 0, 128, 128);
    ctx.lineWidth = 16;
    ctx.lineCap = 'round';
    ctx.strokeStyle = kind === 'tick' ? '#3dff6b' : '#ff3424';
    ctx.beginPath();
    if (kind === 'tick') {
      ctx.moveTo(30, 68);
      ctx.lineTo(54, 92);
      ctx.lineTo(100, 36);
    } else {
      ctx.moveTo(34, 34);
      ctx.lineTo(94, 94);
      ctx.moveTo(94, 34);
      ctx.lineTo(34, 94);
    }
    ctx.stroke();
  });
}

/** The single red signalling bulb in a wire cage on a wall bracket. */
export function SignalBulb({ position, lamp, game, scale = 1.4 }: { position: [number, number, number]; lamp: () => SignalLamp; game: Game; scale?: number }) {
  return <CagedBulb position={position} scale={scale} light color={() => (lampLit(lamp(), game.sim.time) ? '#ff2a1a' : null)} />;
}

/** Wooden hook rail with peg holes behind a row of hooks (the tiles hang in front of it). Faces +Z. */
export function HookRail({ position, yaw = 0, length, hooks, pegDepth = 0.12 }: { position: [number, number, number]; yaw?: number; length: number; hooks: number[]; pegDepth?: number }) {
  const holes = Math.round(length / 0.18);
  return (
    <group position={position} rotation={[0, yaw, 0]}>
      <mesh material={MAT.lightWood} position={[0, 0, -0.05]} castShadow>
        <boxGeometry args={[length, 0.55, 0.06]} />
      </mesh>
      {Array.from({ length: holes }, (_, i) => (
        <mesh key={i} material={MAT.black} position={[-length / 2 + 0.09 + i * 0.18, 0.18, -0.018]}>
          <circleGeometry args={[0.022, 8]} />
        </mesh>
      ))}
      {hooks.map((x, i) => (
        <mesh key={i} material={MAT.iron} position={[x, 0.32, pegDepth / 2 - 0.04]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.02, 0.02, pegDepth, 6]} />
        </mesh>
      ))}
    </group>
  );
}

/** Enamel number plate: k + 1 dots (puzzles never print numerals). */
export function DotPlate({ k, position, rotation, size = 0.26 }: { k: number; position: [number, number, number]; rotation?: [number, number, number]; size?: number }) {
  return <PictogramPlate kind={`dots-${k + 1}`} position={position} rotation={rotation} size={size} />;
}

/** Local -> world helper for views that place furniture at shared local coordinates. */
export function worldOf(frame: { x: number; y: number; z: number; yaw: number }, x: number, y: number, z: number): Vec3 {
  const r = rotateY(x, z, frame.yaw);
  return { x: frame.x + r.x, y: frame.y + y, z: frame.z + r.z };
}

export const PAINT = {
  orangeBarn: matte('#c8501f', 0.85),
  barnRed: matte('#9c1c1c', 0.9),
  greyConcrete: matte('#b9b5ad', 0.95),
  sand: matte('#d8c9a3', 0.95),
  beige: matte('#e6dcc6', 0.9),
  green: matte('#4d7a2e', 0.85),
  wallGreen: matte('#5f7f4e', 0.9),
  purple: matte('#7d4bb5', 0.8),
  royal: matte('#2d4fb8', 0.75),
  turf: matte('#6aa84f', 0.95),
  playRed: matte('#b23a2e', 0.9),
};

/** A shared button/hold interactable dressed as push-button furniture (world yaw; faces local +Z). */
export function PressButton({
  game,
  id,
  yaw,
  color = 'yellow',
  mount = 'wall',
  pictogram,
  wallGap,
  floorY,
}: {
  game: Game;
  id: string;
  yaw: number;
  color?: 'yellow' | 'red' | 'green';
  mount?: 'pedestal' | 'wall' | 'plunger';
  pictogram?: Parameters<typeof ButtonPedestal>[0]['pictogram'];
  wallGap?: number;
  floorY?: number;
}) {
  const it = game.sim.interactable(id);
  if (!it) return null;
  const pressed = () => (it.kind === 'hold' ? heldBy(game.sim.players.values(), id) : pressedBy(game.sim.players.values(), it, game.sim.time, id));
  return <ButtonPedestal at={it} yaw={yaw} color={color} mount={mount} pictogram={pictogram} wallGap={wallGap} floorY={floorY} pressed={pressed} />;
}
