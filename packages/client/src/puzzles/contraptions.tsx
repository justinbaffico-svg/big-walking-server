import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { POSES, SYMBOLS, type CutterChainState, type PuzzleRuntime, type SubmitEvaluator, type Vec3 } from '@bigwalk/shared';
import type { Game } from '../game/Game';
import { GourdMesh } from '../items/Items';
import { drawSymbol, poseTexture } from '../util/canvasArt';
import { StaticBatch } from '../world/StaticBatch';
import { MAT, matte } from '../world/materials';
import { CagedBulb, PictogramPlate } from './common';
import { damp, facingYaw, headingTo, slotGlyph, slotOffset, verdictLamp, type SlotGlyph } from './craft';

/**
 * Machine-scale contraptions shared by several puzzles: clue monitors that stay dead until a room seals,
 * the black Submit evaluator with per-slot tick-down screens, glass receiver bell jars, brown key-cutter
 * booths with flip-up trail arrows and the overhead gourd clamp (refs: research evidence 02, 03, 05, 06).
 */

const housing = matte('#16181b', 0.55, 0.45);
const chrome = matte('#c9ccd1', 0.25, 0.9);
const boothBrown = matte('#6e4426', 0.82, 0.05);
const boothTrim = matte('#3d2716', 0.85, 0.05);
const clampYellow = matte('#e9bd14', 0.5, 0.3);
const bellGlass = new THREE.MeshStandardMaterial({
  color: '#cfe9e4',
  transparent: true,
  opacity: 0.24,
  roughness: 0.03,
  metalness: 0.25,
  depthWrite: false,
  side: THREE.DoubleSide,
});
// Shared so the dead screens and booth mouths of a site merge into one draw each.
const screenGlass = matte('#05070a', 0.12, 0.4);
const mouthBlack = new THREE.MeshBasicMaterial({ color: '#050505' });
/** Dark cavity behind the cutter window, so the lit wheel reads against it. */
const cavityBlack = new THREE.MeshBasicMaterial({ color: '#090d10' });
/** Clear glazing over the wheel: crisp, faint, never hides what is behind it. */
const windowGlass = new THREE.MeshStandardMaterial({
  color: '#d9ecf2', transparent: true, opacity: 0.22, roughness: 0.04, metalness: 0.3, depthWrite: false,
});
/**
 * The grinding wheel as one vertex-coloured mesh (one draw per booth): a pale stone disc, a darker abrasive
 * rim, four radial slots and a brass centre nut. The slots and nut make every turn obvious while it mills.
 * Faces +Z; spin it about Z.
 */
const grindWheelGeo = (() => {
  const tint = (g: THREE.BufferGeometry, hex: string) => {
    const c = new THREE.Color(hex);
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g.index ? g.toNonIndexed() : g;
  };
  const disc = new THREE.CylinderGeometry(0.115, 0.115, 0.024, 28).rotateX(Math.PI / 2);
  const rim = new THREE.TorusGeometry(0.108, 0.013, 6, 28);
  const parts = [tint(disc, '#b9bcb6'), tint(rim, '#3e4146')];
  for (let i = 0; i < 4; i++) {
    const slot = new THREE.BoxGeometry(0.07, 0.016, 0.006).translate(0.064, 0, 0.0125).rotateZ((i * Math.PI) / 2);
    parts.push(tint(slot, '#2a2c30'));
  }
  const nut = new THREE.CylinderGeometry(0.026, 0.026, 0.03, 6).rotateX(Math.PI / 2).translate(0, 0, 0.004);
  parts.push(tint(nut, '#c99a3a'));
  for (const g of parts) g.deleteAttribute('uv');
  return mergeGeometries(parts)!;
})();
const grindWheelMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.45 });
// Indicator colours, parsed once rather than every frame.
const GREEN = new THREE.Color('#3dff6b');
const STANDBY_RED = new THREE.Color('#ff2a1a');
const SEATED_AMBER = new THREE.Color('#ffd27a');

function useCanvas(w: number, h: number) {
  const canvas = useMemo(() => Object.assign(document.createElement('canvas'), { width: w, height: h }), [w, h]);
  const tex = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [canvas]);
  useEffect(() => () => tex.dispose(), [tex]);
  return { canvas, tex, ctx: canvas.getContext('2d')! };
}

/**
 * A clue monitor. While the room is open it is a dead black glass with a red standby LED; when the
 * room seals it powers on like a CRT (a bright line opening into the picture).
 */
export function SymbolScreen({
  at,
  symbol,
  yaw = 0,
  pose = false,
  visible,
}: {
  at: Vec3;
  symbol: () => number | null;
  yaw?: number;
  pose?: boolean;
  /** Optional reader that shows and hides the whole screen (always shown without it). */
  visible?: () => boolean;
}) {
  const root = useRef<THREE.Group>(null!);
  const lit = useRef<THREE.Mesh>(null!);
  const { canvas, tex, ctx } = useCanvas(256, 256);
  const litMat = useMemo(() => new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, color: '#e8e6e0' }), [tex]);
  const led = useMemo(() => new THREE.MeshBasicMaterial({ color: '#ff2a1a', toneMapped: false }), []);
  const st = useRef({ key: '', power: 0, shown: null as number | null });
  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    if (visible) root.current.visible = visible();
    const i = symbol();
    const s = st.current;
    if (i !== null && String(i) !== s.key) {
      s.key = String(i);
      s.shown = i;
      ctx.fillStyle = '#efe7d5';
      ctx.fillRect(0, 0, 256, 256);
      if (pose) ctx.drawImage(poseTexture(POSES[i]).image as HTMLCanvasElement, 0, 0, 256, 256);
      else drawSymbol(ctx, SYMBOLS[i], 256, i + 1);
      // Faint scanlines so it reads as a screen, not a sticker.
      ctx.fillStyle = 'rgba(0,0,0,0.06)';
      for (let y = 0; y < 256; y += 4) ctx.fillRect(0, y, 256, 1);
      tex.needsUpdate = true;
      canvas.dataset.symbol = s.key;
    }
    if (i === null) {
      // Wipe once as the screen goes dark, not every frame while the room stays open.
      if (s.key !== '') {
        s.key = '';
        s.shown = null;
        ctx.clearRect(0, 0, 256, 256);
        delete canvas.dataset.symbol;
        tex.needsUpdate = true;
      }
      s.power = 0;
    }
    s.power = damp(s.power, i === null ? 0 : 1, i === null ? 22 : 9, dt);
    const p = s.power;
    lit.current.visible = p > 0.02;
    // CRT power-on: a thin bright line that opens vertically, then settles to full brightness.
    lit.current.scale.set(Math.min(1, p * 1.6), Math.max(0.02, Math.min(1, (p - 0.3) * 1.6)), 1);
    litMat.color.setScalar(0.92 + (1 - Math.min(1, p)) * 0.6);
    led.color.copy(i === null ? STANDBY_RED : GREEN);
  });
  // A screen the caller shows and hides (09's outcrop clues) never merges; the lit plane always opts out.
  return (
    <group ref={root} position={[at.x, at.y, at.z]} rotation={[0, yaw, 0]} userData={{ noBatch: !!visible }}>
      <mesh material={housing} position={[0, 0, -0.1]} castShadow>
        <boxGeometry args={[0.7, 0.72, 0.2]} />
      </mesh>
      <mesh material={housing} position={[0, 0.38, 0.02]}>
        <boxGeometry args={[0.7, 0.05, 0.16]} />
      </mesh>
      <mesh material={screenGlass} position={[0, 0, 0.002]}>
        <planeGeometry args={[0.62, 0.62]} />
      </mesh>
      <mesh ref={lit} material={litMat} position={[0, 0, 0.006]} userData={{ noBatch: true }}>
        <planeGeometry args={[0.6, 0.6]} />
      </mesh>
      <mesh material={led} position={[0.3, -0.34, 0.01]}>
        <sphereGeometry args={[0.016, 8, 6]} />
      </mesh>
    </group>
  );
}

function paintSlot(c: CanvasRenderingContext2D, glyph: SlotGlyph, index: number, t: number) {
  const W = 128,
    H = 112;
  const bg = { idle: '#07090a', scan: '#140e02', tick: '#031407', cross: '#170404' }[glyph];
  c.fillStyle = bg;
  c.fillRect(0, 0, W, H);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  if (glyph === 'idle') {
    c.fillStyle = '#1f2c24';
    for (let i = 0; i <= index; i++) {
      c.beginPath();
      c.arc(14 + i * 13, 14, 4, 0, Math.PI * 2);
      c.fill();
    }
  } else if (glyph === 'scan') {
    const y = ((t * 2.6) % 1) * H;
    const g = c.createLinearGradient(0, y - 24, 0, y + 6);
    g.addColorStop(0, 'rgba(255,178,26,0)');
    g.addColorStop(1, 'rgba(255,178,26,0.9)');
    c.fillStyle = g;
    c.fillRect(0, y - 24, W, 30);
    c.strokeStyle = '#ffb21a';
    c.lineWidth = 6;
    c.beginPath();
    c.arc(W / 2, H / 2, 22 + Math.sin(t * 20) * 3, 0, Math.PI * 2);
    c.stroke();
  } else {
    const col = glyph === 'tick' ? '#3dff6b' : '#ff3424';
    c.shadowColor = col;
    c.shadowBlur = 16;
    c.strokeStyle = col;
    c.lineWidth = 15;
    c.beginPath();
    if (glyph === 'tick') {
      c.moveTo(30, 58);
      c.lineTo(54, 82);
      c.lineTo(98, 30);
    } else {
      c.moveTo(36, 26);
      c.lineTo(92, 86);
      c.moveTo(92, 26);
      c.lineTo(36, 86);
    }
    c.stroke();
    c.shadowBlur = 0;
  }
  // LED matrix grid.
  c.fillStyle = 'rgba(0,0,0,0.35)';
  for (let x = 0; x < W; x += 4) c.fillRect(x, 0, 1, H);
  for (let y = 0; y < H; y += 4) c.fillRect(0, y, W, 1);
}

function SlotScreen({ index, x, state, yaw }: { index: number; x: number; state: () => SubmitEvaluator; yaw: number }) {
  const { tex, ctx } = useCanvas(128, 112);
  const flap = useRef<THREE.Group>(null!);
  const st = useRef({ glyph: '' as SlotGlyph | '', flip: 1 });
  useFrame(({ clock }, rawDt) => {
    const g = slotGlyph(state().slots[index] ?? 'pending');
    const s = st.current;
    if (g !== s.glyph || g === 'scan') {
      if (g !== s.glyph && g !== 'scan') s.flip = 0;
      s.glyph = g;
      paintSlot(ctx, g, index, clock.elapsedTime);
      tex.needsUpdate = true;
    }
    // Split-flap style snap whenever a relay settles a verdict.
    s.flip = Math.min(1, s.flip + Math.min(rawDt, 0.1) * 7);
    flap.current.rotation.x = (1 - s.flip) * (Math.PI / 2) * (1 - s.flip);
  });
  return (
    <group position={[x, 0.02, 0.131]} rotation={[0, yaw, 0]}>
      <mesh material={chrome} position={[0, 0, -0.006]}>
        <boxGeometry args={[0.52, 0.45, 0.01]} />
      </mesh>
      <group ref={flap} userData={{ noBatch: true }}>
        <mesh>
          <planeGeometry args={[0.48, 0.42]} />
          <meshBasicMaterial map={tex} toneMapped={false} />
        </mesh>
      </group>
    </group>
  );
}

/**
 * The black evaluation box: one screen above each slot, ticking left to right at the shared relay
 * cadence and settling on a green check or a red X, with a caged verdict lamp on top.
 */
export function EvaluationPanel({
  at,
  state,
  yaw = 0,
  spacing = 0.72,
  lamp = 'top',
}: {
  at: Vec3;
  state: () => SubmitEvaluator;
  yaw?: number;
  spacing?: number;
  /** Where the caged verdict lamp sits: on top, or at the box's left end when the top is crowded. */
  lamp?: 'top' | 'side';
}) {
  const n = state().slots.length;
  const width = n * spacing + 0.16;
  return (
    <group position={[at.x, at.y, at.z]} rotation={[0, yaw, 0]}>
      <mesh material={housing} castShadow receiveShadow>
        <boxGeometry args={[width, 0.62, 0.26]} />
      </mesh>
      <mesh material={chrome} position={[0, 0.33, 0]}>
        <boxGeometry args={[width + 0.04, 0.04, 0.3]} />
      </mesh>
      {Array.from({ length: n }, (_, i) => (
        <SlotScreen key={i} index={i} x={slotOffset(i, n, spacing)} state={state} yaw={0} />
      ))}
      <CagedBulb position={lamp === 'top' ? [0, 0.55, 0] : [-width / 2 - 0.16, 0.05, 0.05]} color={() => verdictLamp(state())} light />
      {/* Relay conduit dropping toward the Submit plunger */}
      <mesh material={MAT.iron} position={[width / 2 + 0.06, -0.55, -0.06]}>
        <cylinderGeometry args={[0.035, 0.035, 1.2, 8]} />
      </mesh>
    </group>
  );
}

/**
 * Glass bell jar over a receiver pot. It rides three chrome guide rods up while a teammate holds the
 * matching button, then settles back over a seated gourd like a trophy case.
 */
export function ReceiverDome({ at, open, seated }: { at: Vec3; open: () => boolean; seated: () => boolean }) {
  const jar = useRef<THREE.Group>(null!);
  const lamp = useMemo(() => new THREE.MeshStandardMaterial({ color: '#2d2410', emissive: '#3dff6b', emissiveIntensity: 0, toneMapped: false }), []);
  const lift = useRef(0);
  const base = at.y - 0.18;
  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    const up = open() && !seated();
    lift.current = damp(lift.current, up ? 1 : 0, up ? 7 : 5, dt);
    jar.current.position.y = base + lift.current * 1.3;
    lamp.emissiveIntensity = up ? 2.4 : seated() ? 0.8 : 0;
    lamp.emissive.copy(seated() ? SEATED_AMBER : GREEN);
  });
  return (
    <group position={[at.x, 0, at.z]}>
      <mesh material={chrome} position={[0, base, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.76, 0.045, 8, 36]} />
      </mesh>
      {[0, 1, 2].map((i) => {
        const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
        return (
          <group key={i}>
            <mesh material={chrome} position={[Math.cos(a) * 0.86, base + 1.3, Math.sin(a) * 0.86]} castShadow>
              <cylinderGeometry args={[0.025, 0.025, 2.6, 8]} />
            </mesh>
            <mesh material={MAT.iron} position={[Math.cos(a) * 0.86, base + 2.62, Math.sin(a) * 0.86]}>
              <sphereGeometry args={[0.05, 10, 8]} />
            </mesh>
          </group>
        );
      })}
      <mesh material={lamp} position={[0.8, base + 0.05, 0]}>
        <sphereGeometry args={[0.05, 10, 8]} />
      </mesh>
      {/* The jar rides its rods, so it stays out of the site batch and merges its chrome fittings on its own */}
      <group ref={jar} position={[0, base, 0]} userData={{ noBatch: true }}>
        <StaticBatch>
          <mesh material={bellGlass} position={[0, 0.3, 0]}>
            <cylinderGeometry args={[0.74, 0.74, 0.6, 32, 1, true]} />
          </mesh>
          <mesh material={bellGlass} position={[0, 0.6, 0]}>
            <sphereGeometry args={[0.74, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
          </mesh>
          <mesh material={chrome} position={[0, 0.02, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.745, 0.03, 8, 36]} />
          </mesh>
          <mesh material={chrome} position={[0, 1.36, 0]}>
            <sphereGeometry args={[0.06, 12, 8]} />
          </mesh>
          {[0, 1, 2].map((i) => {
            const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
            return (
              <group key={i}>
                <mesh material={chrome} position={[Math.cos(a) * 0.86, 0.06, Math.sin(a) * 0.86]} rotation={[Math.PI / 2, 0, 0]}>
                  <torusGeometry args={[0.045, 0.015, 6, 12]} />
                </mesh>
                <mesh material={chrome} position={[Math.cos(a) * 0.8, 0.06, Math.sin(a) * 0.8]} rotation={[0, -a, 0]}>
                  <boxGeometry args={[0.1, 0.03, 0.03]} />
                </mesh>
              </group>
            );
          })}
        </StaticBatch>
      </group>
    </group>
  );
}

/** Rubber cable laid on the ground between a button pedestal and the machine it powers. */
export function GroundCable({ from, to, sag = 0.4 }: { from: Vec3; to: Vec3; sag?: number }) {
  // Keyed on the coordinates: callers pass fresh objects every render, and a rebuilt tube would also swap the
  // geometry under a static batch.
  const geo = useMemo(() => {
    const a = new THREE.Vector3(from.x, from.y + 0.03, from.z),
      b = new THREE.Vector3(to.x, to.y + 0.03, to.z);
    const side = new THREE.Vector3(-(b.z - a.z), 0, b.x - a.x).normalize().multiplyScalar(sag);
    const mid = a.clone().lerp(b, 0.5).add(side);
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3([a, a.clone().lerp(mid, 0.5).add(side.clone().multiplyScalar(0.3)), mid, mid.clone().lerp(b, 0.5), b]), 32, 0.03, 6);
  }, [from.x, from.y, from.z, to.x, to.y, to.z, sag]);
  useEffect(() => () => geo.dispose(), [geo]);
  return <mesh geometry={geo} material={MAT.iron} receiveShadow />;
}

const arrowGeo = (() => {
  const s = new THREE.Shape();
  s.moveTo(0, -0.07);
  s.lineTo(0.55, -0.07);
  s.lineTo(0.55, -0.2);
  s.lineTo(0.9, 0);
  s.lineTo(0.55, 0.2);
  s.lineTo(0.55, 0.07);
  s.lineTo(0, 0.07);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.07, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 1 });
  g.translate(0, 0, -0.035);
  return g;
})();

/** Clear vertical gap kept between the feed mouth, the wheel window and the stage dot plate (m). */
export const BOOTH_GAP = 0.04;

/**
 * Vertical layout of a key-cutter booth, in the cabinet's own frame (above its plinth `raise`). The feed
 * mouth sits at the key slot; the grinding-wheel window sits just above it; the stage dot plate sits at
 * the top of the cabinet, which grows when a tall slot would otherwise push the window into the plate.
 * Each part is a [bottom, top] span; spans never overlap.
 */
export function keyCutterBoothLayout(slotHeight: number, raise = 0) {
  const slot = slotHeight - raise;
  const mouth = { y: slot, half: 0.12 };
  const windowY = slot + mouth.half + 0.06 + 0.18;
  const win = { y: windowY, half: 0.18 };
  const plateHalf = 0.11;
  const plateY = Math.max(2.15 - raise * 0.3 - 0.22, windowY + win.half + BOOTH_GAP + plateHalf);
  // The cabinet top keeps a 5 cm margin above the plate.
  const H = Math.max(2.15 - raise * 0.3, plateY + plateHalf + 0.05);
  const span = (p: { y: number; half: number }) => [p.y - p.half, p.y + p.half] as const;
  return {
    H,
    mouthY: mouth.y,
    windowY: win.y,
    plateY,
    mouth: span(mouth),
    window: span(win),
    plate: span({ y: plateY, half: plateHalf }),
  };
}

/**
 * Brown key-cutter booth (ref: evidence 06). A dot plate shows which stage it mills (1..5 raised
 * studs), a grinding wheel spins behind a window while the key is in, and once its stage is done a
 * white arrow swings up on the roof mast and lights, pointing down the trail to the next cutter.
 */
export function KeyCutterBooth({
  game,
  rt,
  k,
  slotHeight,
  nextAt,
  front = -0.1,
  raise = 0,
  width = 1.12,
  depth = 0.9,
}: {
  game: Game;
  rt: PuzzleRuntime;
  k: number;
  /** Height of the key slot above the booth's footing. */
  slotHeight: number;
  /** Where this stage's arrow points (the next cutter, or the final lock). */
  nextAt: Vec3;
  /** Front face offset from the slot along the booth's facing (+ = in front of the slot). */
  front?: number;
  /** Booth stands on an existing plinth of this height. */
  raise?: number;
  width?: number;
  depth?: number;
}) {
  const p = rt.geom.points[`cutter${k}`],
    out = rt.geom.points[`cutterOut${k}`];
  const yaw = facingYaw(p, out);
  const ground = p.y - slotHeight;
  const chain = () => (rt.state as { chain: CutterChainState }).chain;
  // Arrow heading in the booth's local frame.
  const arrowYaw = headingTo(p, nextAt) - yaw;
  const hinge = useRef<THREE.Group>(null!);
  const wheel = useRef<THREE.Mesh>(null!);
  const sparks = useRef<THREE.Points>(null!);
  const arrowMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#f4f1e8', emissive: '#ffffff', emissiveIntensity: 0, roughness: 0.4 }), []);
  const studs = useMemo(() => Array.from({ length: k + 1 }, () => new THREE.MeshStandardMaterial({ color: '#efe9da', emissive: '#000000', roughness: 0.4, toneMapped: false })), [k]);
  const sparkGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(48 * 3), 3));
    return g;
  }, []);
  const seeds = useMemo(() => Array.from({ length: 48 }, (_, i) => [((i * 0.618) % 1), ((i * 0.377) % 1), ((i * 0.851) % 1)]), []);
  const swing = useRef({ a: -Math.PI / 2, v: 0 });
  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const c = chain();
    const done = c.arrows[k] || c.stage > k;
    const milling = c.millStart !== null && c.stage === k;
    const active = c.stage === k && !milling;
    // Spring-loaded flip: overshoots a little and settles.
    const sw = swing.current;
    const target = done ? 0 : -Math.PI / 2;
    sw.v += ((target - sw.a) * 90 - sw.v * 9) * dt;
    sw.a += sw.v * dt;
    hinge.current.rotation.z = sw.a;
    arrowMat.emissiveIntensity = done ? 0.9 + Math.sin(clock.elapsedTime * 3) * 0.15 : 0;
    const t = clock.elapsedTime;
    studs.forEach((m) => {
      if (done) {
        m.emissive.set('#3dff6b');
        m.emissiveIntensity = 1.2;
      } else if (milling || active) {
        m.emissive.set('#ffb21a');
        m.emissiveIntensity = milling ? 1.6 : 0.6 + Math.sin(t * 5) * 0.5;
      } else m.emissiveIntensity = 0;
    });
    if (milling) wheel.current.rotation.z += dt * 32;
    sparks.current.visible = milling;
    if (milling) {
      const arr = sparkGeo.attributes.position.array as Float32Array;
      seeds.forEach(([a, b, s], i) => {
        const life = (t * 2.2 + a) % 1;
        arr[i * 3] = (b - 0.5) * 0.25 + Math.cos(a * 6.28) * life * 0.5;
        arr[i * 3 + 1] = life * 0.5 - life * life * 1.1;
        arr[i * 3 + 2] = life * (0.5 + s * 0.4);
      });
      sparkGeo.attributes.position.needsUpdate = true;
    }
    void game;
  });
  const slotY = slotHeight;
  const bodyD = depth;
  const zFront = front;
  const layout = keyCutterBoothLayout(slotHeight, raise);
  const H = layout.H;
  return (
    <group position={[p.x, ground, p.z]} rotation={[0, yaw, 0]}>
      <group position={[0, raise, 0]}>
        {/* Cabinet with a dark plinth band and a slanted cap */}
        <mesh material={boothBrown} position={[0, H / 2, zFront - bodyD / 2]} castShadow receiveShadow>
          <boxGeometry args={[width, H, bodyD]} />
        </mesh>
        <mesh material={boothTrim} position={[0, 0.08, zFront - bodyD / 2]}>
          <boxGeometry args={[width + 0.04, 0.16, bodyD + 0.04]} />
        </mesh>
        <mesh material={boothTrim} position={[0, H + 0.07, zFront - bodyD / 2 + 0.04]} rotation={[0.12, 0, 0]} castShadow>
          <boxGeometry args={[width + 0.18, 0.12, bodyD + 0.22]} />
        </mesh>
        {/* Feed mouth at slot height */}
        <group position={[0, slotY - raise, zFront]}>
          <mesh material={chrome} position={[0, 0, 0.05]}>
            <boxGeometry args={[0.44, 0.24, 0.1]} />
          </mesh>
          <mesh material={mouthBlack} position={[0, 0, 0.101]}>
            <planeGeometry args={[0.34, 0.12]} />
          </mesh>
          {/* Moving parts below (sparks, wheel, arrow hinge) stay out of static batches */}
          <points ref={sparks} geometry={sparkGeo} position={[0, 0, 0.12]} visible={false} userData={{ noBatch: true }}>
            <pointsMaterial color="#ffcf5a" size={0.05} sizeAttenuation toneMapped={false} />
          </points>
        </group>
        {/* Recessed window onto the grinding wheel: chrome bezel, dark cavity, spinning wheel, faint glazing */}
        <group position={[0, layout.windowY, zFront]}>
          {[
            [0, 0.16, 0.5, 0.04],
            [0, -0.16, 0.5, 0.04],
            [-0.23, 0, 0.04, 0.28],
            [0.23, 0, 0.04, 0.28],
          ].map(([x, y, w, h], i) => (
            <mesh key={i} material={chrome} position={[x, y, 0.026]}>
              <boxGeometry args={[w, h, 0.03]} />
            </mesh>
          ))}
          <mesh material={cavityBlack} position={[0, 0, 0.004]}>
            <planeGeometry args={[0.42, 0.28]} />
          </mesh>
          <mesh ref={wheel} geometry={grindWheelGeo} material={grindWheelMat} position={[0, 0, 0.022]} userData={{ noBatch: true }} />
          <mesh material={windowGlass} position={[0, 0, 0.042]}>
            <planeGeometry args={[0.42, 0.28]} />
          </mesh>
        </group>
        {/* Stage dot plate: k + 1 raised studs */}
        <group position={[0, layout.plateY, zFront + 0.012]}>
          <mesh material={MAT.iron}>
            <boxGeometry args={[0.86, 0.22, 0.03]} />
          </mesh>
          {studs.map((m, i) => (
            <mesh key={i} material={m} position={[(i - k / 2) * 0.15, 0, 0.025]} scale={[1, 1, 0.55]}>
              <sphereGeometry args={[0.05, 12, 8]} />
            </mesh>
          ))}
        </group>
        <CagedBulb position={[width / 2 + 0.06, slotY - raise + 0.1, zFront - 0.12]} scale={0.8} color={() => (chain().stage > k ? '#3dff6b' : chain().stage === k ? '#ffb21a' : null)} />
        {/* Arrow mast and spring hinge */}
        <group position={[0, H + 0.13, zFront - bodyD / 2]}>
          <mesh material={MAT.iron} position={[0, 0.3, 0]}>
            <cylinderGeometry args={[0.04, 0.05, 0.6, 10]} />
          </mesh>
          <group position={[0, 0.62, 0]} rotation={[0, arrowYaw, 0]}>
            <mesh material={chrome} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.05, 0.05, 0.14, 10]} />
            </mesh>
            <group ref={hinge} userData={{ noBatch: true }}>
              <mesh geometry={arrowGeo} material={arrowMat} castShadow />
            </group>
          </group>
        </group>
      </group>
    </group>
  );
}

/**
 * Overhead gourd clamp on a yellow gantry. The prize hangs in three jaws until the puzzle is solved;
 * then the jaws spring open and the real reward gourd drops from the same spot. Origin = gourd centre.
 */
export function GourdClamp({
  at,
  ground,
  color,
  released,
  yaw = 0,
  reach = 1.0,
}: {
  at: Vec3;
  /** World height of the gantry's footing. */
  ground: number;
  color: string;
  released: () => boolean;
  /** Yaw of the boom; the post stands at local +Z * reach. */
  yaw?: number;
  reach?: number;
}) {
  const jaws = useRef<THREE.Group[]>([]);
  const prize = useRef<THREE.Group>(null!);
  const open = useRef(0);
  const gy = ground - at.y;
  const boomY = 1.55;
  useFrame((_, rawDt) => {
    const r = released();
    open.current = damp(open.current, r ? 1 : 0, r ? 14 : 4, Math.min(rawDt, 0.1));
    jaws.current.forEach((j) => j && (j.rotation.x = -0.12 - open.current * 0.95));
    prize.current.visible = !r;
  });
  return (
    <group position={[at.x, at.y, at.z]} rotation={[0, yaw, 0]}>
      <mesh material={MAT.iron} position={[0, gy + 0.03, reach]} receiveShadow>
        <boxGeometry args={[0.5, 0.06, 0.5]} />
      </mesh>
      <mesh material={clampYellow} position={[0, (gy + boomY + 0.08) / 2, reach]} castShadow>
        <boxGeometry args={[0.16, boomY + 0.08 - gy, 0.16]} />
      </mesh>
      <mesh material={clampYellow} position={[0, boomY, reach / 2 - 0.04]} castShadow>
        <boxGeometry args={[0.14, 0.14, reach + 0.24]} />
      </mesh>
      <mesh material={chrome} position={[0, (boomY + 0.88) / 2, 0]}>
        <cylinderGeometry args={[0.04, 0.04, boomY - 0.88, 10]} />
      </mesh>
      <group position={[0, 0.86, 0]}>
        <mesh material={MAT.iron}>
          <cylinderGeometry args={[0.13, 0.15, 0.12, 14]} />
        </mesh>
        {/* Jaws swing open and the prize hides on release: both stay out of static batches */}
        {[0, 1, 2].map((i) => (
          <group key={i} rotation={[0, (i / 3) * Math.PI * 2, 0]}>
            <group ref={(g) => void (g && (jaws.current[i] = g))} position={[0, -0.04, 0.11]} userData={{ noBatch: true }}>
              <mesh material={clampYellow} position={[0, -0.15, 0.02]} castShadow>
                <boxGeometry args={[0.07, 0.3, 0.04]} />
              </mesh>
              <mesh material={MAT.iron} position={[0, -0.29, -0.025]}>
                <boxGeometry args={[0.07, 0.05, 0.08]} />
              </mesh>
            </group>
          </group>
        ))}
      </group>
      <group ref={prize} userData={{ noBatch: true }}>
        <GourdMesh color={color} />
      </group>
    </group>
  );
}

export { SymbolScreen as ClueMonitor };
