import type { BoxSolid, Interactable, PlayerState, PuzzleRuntime, RampSolid, SlotEvaluation, SubmitEvaluator, Vec3 } from '@bigwalk/shared';
import type { Pictogram } from '../util/pictograms';
import type { ButtonColor } from './common';

/**
 * Pure layout and animation maths for the Step 2 contraptions. No Three.js or React here, so the unit
 * tests can check that every visual stays registered to the shared collision and state contracts.
 */

/** Frame-rate independent approach toward a target. */
export function damp(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

/** Smoothstep-shaped ease for mechanical travel (slow start, slow stop). */
export function ease(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

export type DoorMotion = 'slide' | 'drop' | 'rise';

/** How each shared door solid's leaf is hung (materials are added by the renderer). */
export interface DoorHanging {
  dir: 1 | -1;
  side: 1 | -1;
  /** 0 = pocket door inside the wall; otherwise the leaf plane's offset toward `side`. */
  inset: number;
  height: number;
  motion?: DoorMotion;
}
export const DOOR_HANGING: Record<string, DoorHanging> = {
  // Blue house: surface-mounted leaves on staggered top tracks that park over the wall between doorways.
  'p01:door:observer-solid': { dir: 1, side: 1, inset: 0.3, height: 2.2 },
  'p01:door:workshop-solid': { dir: -1, side: 1, inset: 0.13, height: 2.9 },
  'tower:map-door': { dir: -1, side: 1, inset: 0, height: 2.9 },
  'tri:door': { dir: -1, side: 1, inset: 0, height: 2.8 },
  // Encyclopedia puzzles: pocket doors that slide into the solid wall beside each gap, glass that drops.
  'p10:glass': { dir: 1, side: 1, inset: 0, height: 4.4, motion: 'drop' },
  'p10:door-a': { dir: -1, side: 1, inset: 0, height: 2.8 },
  'p12:door': { dir: 1, side: 1, inset: 0, height: 2.6 },
  'p13:door:k-solid': { dir: -1, side: 1, inset: 0, height: 2.5 },
  'p13:door:b-solid': { dir: 1, side: 1, inset: 0, height: 2.5 },
  'p16:door': { dir: 1, side: 1, inset: 0, height: 2.5 },
  'p17:gate': { dir: -1, side: 1, inset: 0, height: 2.4 },
  'p17:exit': { dir: 1, side: 1, inset: 0, height: 2.4 },
  'p19:door:a-solid': { dir: -1, side: 1, inset: 0, height: 2.6 },
  'p19:door:b-solid': { dir: 1, side: 1, inset: 0, height: 2.6 },
};

/** Offset of slot screen `i` of `n` along an evaluator box's local +X. */
export function slotOffset(i: number, n: number, spacing: number): number {
  return (i - (n - 1) / 2) * spacing;
}

/** A door leaf derived from a shared door solid, in the solid's own (yawed) frame. */
export interface DoorLayout {
  /** Local axis spanning the doorway width. The other horizontal axis is the wall normal. */
  long: 'x' | 'z';
  width: number;
  thickness: number;
  height: number;
}

export function doorLayout(s: BoxSolid, height?: number): DoorLayout {
  const long = s.hx >= s.hz ? 'x' : 'z';
  return {
    long,
    width: 2 * Math.max(s.hx, s.hz),
    thickness: 2 * Math.min(s.hx, s.hz),
    height: Math.min(height ?? 2.6, s.y1 - s.y0),
  };
}

/**
 * Leaf travel for an opening fraction (0 = sealed exactly over the shared solid, 1 = fully clear of the
 * doorway). Sliding leaves clear the whole width plus a gasket gap; dropping partitions retract upward
 * into their cassette; rising gates sink below the threshold.
 */
export function leafTravel(layout: DoorLayout, motion: DoorMotion, open: number, dir: 1 | -1 = 1): { along: number; up: number } {
  const t = ease(open);
  if (motion === 'slide') return { along: dir * t * (layout.width + 0.08), up: 0 };
  if (motion === 'drop') return { along: 0, up: t * (layout.height + 0.08) };
  return { along: 0, up: -t * (layout.height + 0.08) };
}

/** World-space corners of a box solid's footprint, for alignment checks. */
export function footprint(s: { x: number; z: number; hx: number; hz: number; yaw: number }): Array<{ x: number; z: number }> {
  const c = Math.cos(s.yaw),
    n = Math.sin(s.yaw);
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([a, b]) => {
    const lx = a * s.hx,
      lz = b * s.hz;
    // Three.js Y rotation: x' = x cos + z sin, z' = -x sin + z cos.
    return { x: s.x + lx * c + lz * n, z: s.z - lx * n + lz * c };
  });
}

export type SlotGlyph = 'idle' | 'scan' | 'tick' | 'cross';

/** What a per-slot evaluation screen shows. Pending slots go dark again after a pass or fail cycle. */
export function slotGlyph(slot: SlotEvaluation): SlotGlyph {
  return slot === 'pass' ? 'tick' : slot === 'fail' ? 'cross' : slot === 'checking' ? 'scan' : 'idle';
}

/** Colour of the evaluator's overall status lamp, or null when dark. */
export function verdictLamp(e: SubmitEvaluator): string | null {
  return e.phase === 'pass' ? '#3dff6b' : e.phase === 'fail' ? '#ff3424' : e.phase === 'ticking' ? '#ffc21a' : null;
}

/** A momentary button looks pressed while someone's authoritative reach gesture is on it. */
export function pressedBy(players: Iterable<PlayerState>, at: Vec3, time: number, id?: string, r = 0.55): boolean {
  for (const p of players) {
    if (id && p.holding === id) return true;
    const reach = p.reach;
    if (reach && time < reach.until && Math.hypot(reach.x - at.x, reach.y - at.y, reach.z - at.z) < r) return true;
  }
  return false;
}

/** A hold looks pressed while anyone is holding it. */
export function heldBy(players: Iterable<PlayerState>, id: string): boolean {
  for (const p of players) if (p.holding === id) return true;
  return false;
}

export interface ButtonStyle {
  color: ButtonColor;
  mount: 'pedestal' | 'wall' | 'plunger';
  pictogram?: Pictogram | (() => Pictogram);
  yaw: number;
  wallGap?: number;
}

/**
 * How PuzzleMechanics dresses a shared button or hold, or null when the puzzle's own view builds it. The
 * generic `:btn:` pedestal is only for the hub and Red Tower jar holds: p02, p10, p13, p14 and p15 draw their
 * own buttons, and a second pedestal at the same point would pierce them.
 */
export function buttonStyle(it: Interactable, rt: PuzzleRuntime): ButtonStyle | null {
  const f = rt.geom.frame,
    id = it.id,
    s = rt.state;
  if (id === 'p01:submit') return { color: 'green', mount: 'plunger', pictogram: 'submit', yaw: f.yaw + Math.PI / 2, wallGap: 0.26 };
  if (id.startsWith('p01:door:'))
    return { color: 'yellow', mount: 'pedestal', yaw: f.yaw - Math.PI / 2, pictogram: () => (s.door === 'sealed' ? 'doors-reset' : 'doors-close') };
  if (id.startsWith('tri:sw:')) {
    const k = Number(id.split(':')[2]);
    return { color: 'yellow', mount: 'wall', pictogram: `triangles-${k + 1}`, yaw: f.yaw + (k < 2 ? -Math.PI / 2 : k < 4 ? Math.PI / 2 : Math.PI), wallGap: 0.2 };
  }
  if (id === 'tri:door:out') return { color: 'red', mount: 'wall', pictogram: () => (s.door === 'sealed' ? 'doors-reset' : 'doors-close'), yaw: f.yaw, wallGap: 0.15 };
  if (id === 'tri:door:in') return { color: 'red', mount: 'wall', pictogram: 'doors-reset', yaw: f.yaw + Math.PI, wallGap: 0.25 };
  if (id === 'tri:submit') return { color: 'green', mount: 'plunger', pictogram: 'submit', yaw: f.yaw, wallGap: 0.15 };
  if (id.startsWith('hub:btn:') || id.startsWith('tower:btn:'))
    return { color: 'yellow', mount: 'pedestal', pictogram: 'hold-dome', yaw: Math.atan2(it.x - f.x, it.z - f.z) };
  if (id === 'p04:hold') return { color: 'yellow', mount: 'pedestal', pictogram: 'hold-dome', yaw: f.yaw };
  return null;
}

/** The buttons and holds PuzzleMechanics draws for a puzzle, with their styles. */
export function mechanicsButtons(rt: PuzzleRuntime): Array<{ it: Interactable; style: ButtonStyle }> {
  return rt.geom.interactables
    .filter((it) => it.kind === 'hold' || it.kind === 'button')
    .map((it) => ({ it, style: buttonStyle(it, rt) }))
    .filter((b): b is { it: Interactable; style: ButtonStyle } => !!b.style);
}

/** Milling depth (fraction of the uncut bit height removed) for each of the five key stages. */
export const KEY_CUTS = [0.62, 0.28, 0.78, 0.4, 0.55] as const;

/** Remaining bit height per stage segment: uncut segments stay full, milled ones keep their notch. */
export function keyBitHeights(stage: number): number[] {
  return KEY_CUTS.map((cut, i) => (i < stage ? 1 - cut : 1));
}

/** Horizontal heading (Three.js yaw, local +X toward the target) from one point to another. */
export function headingTo(from: { x: number; z: number }, to: { x: number; z: number }): number {
  return Math.atan2(-(to.z - from.z), to.x - from.x);
}

/** Yaw that turns local +Z (a booth's front) toward a point. */
export function facingYaw(from: { x: number; z: number }, to: { x: number; z: number }): number {
  return Math.atan2(to.x - from.x, to.z - from.z);
}

/** Walking height of a shared ramp at a point in its own local frame (same rule as solidTopAt). */
export function rampTopLocal(r: RampSolid, lz: number): number {
  const t = Math.min(1, Math.max(0, (lz + r.hz) / (2 * r.hz)));
  return r.yLow + (r.yHigh - r.yLow) * t;
}

export interface Tread {
  /** Centre in the ramp's local frame. */
  lz: number;
  /** Top of the tread. */
  top: number;
  /** Depth along the climb. */
  depth: number;
}

/**
 * Visual stair treads laid over a shared ramp. The walking surface stays the ramp, so each tread top
 * sits on the ramp plane at its centre; feet are never more than half a riser off a tread.
 */
export function rampTreads(r: RampSolid, run: number, perRamp = 2): Tread[] {
  const depth = run / perRamp;
  return Array.from({ length: perRamp }, (_, j) => {
    const lz = -run / 2 + depth * (j + 0.5);
    return { lz, top: rampTopLocal(r, lz), depth };
  });
}

/** Map a world point into the 0..1 square of an island map whose bounds are given. */
export function mapUv(x: number, z: number, b: { minX: number; maxX: number; minZ: number; maxZ: number }): { u: number; v: number } {
  return { u: (x - b.minX) / (b.maxX - b.minX), v: (z - b.minZ) / (b.maxZ - b.minZ) };
}

/** The island's four-digit survey grid used by the paper map and the encyclopedia coordinates. */
export function surveyCoords(x: number, z: number): { e: number; n: number } {
  return { e: Math.round(3500 + x * 4), n: Math.round(1800 + z * 4) };
}

export interface HelixTread {
  /** Centre angle (radians, same convention as the shared towerStairs()). */
  a: number;
  /** Angular span. */
  span: number;
  /** Tread top in the tower's local frame. */
  top: number;
}

/**
 * Visual treads for the Red Tower spiral. Walking happens on the shared chord ramps; each tread's top
 * sits on the helix through the stair points, so a foot is never more than half a riser off a tread.
 */
export function helixTreads(stairs: Array<{ a: number; y: number }>, perSegment = 2): HelixTread[] {
  const out: HelixTread[] = [];
  for (let i = 0; i + 1 < stairs.length; i++) {
    const a0 = stairs[i].a,
      a1 = stairs[i + 1].a,
      y0 = stairs[i].y,
      y1 = stairs[i + 1].y;
    for (let j = 0; j < perSegment; j++) {
      const t = (j + 0.5) / perSegment;
      out.push({ a: a0 + (a1 - a0) * t, span: (a1 - a0) / perSegment, top: y0 + (y1 - y0) * t });
    }
  }
  return out;
}

/** Height of the helix through the stair points at an angle (clamped to the flight). */
export function helixY(stairs: Array<{ a: number; y: number }>, a: number): number {
  const first = stairs[0],
    last = stairs[stairs.length - 1];
  const t = Math.min(1, Math.max(0, (a - first.a) / (last.a - first.a)));
  return first.y + (last.y - first.y) * t;
}

/**
 * Three.js CylinderGeometry measures theta from +Z toward +X; shared geometry measures angles as
 * (cos a, sin a) in x/z. Returns the arc that leaves a doorway of `openArc` centred on `open`.
 */
export function drumArc(open: number, openArc: number): { thetaStart: number; thetaLength: number } {
  const thetaLength = Math.PI * 2 - openArc;
  return { thetaStart: Math.PI / 2 - (open + openArc / 2) - thetaLength, thetaLength };
}
