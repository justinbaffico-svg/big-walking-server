import { unrotateY, rotateY, clamp } from '../math/vec';
import { DEEP_WATER, terrainHeight } from './terrain';

/**
 * Tiny deterministic kinematic character physics: heightfield terrain + simple solids
 * (boxes, cylinders, granite domes, ramps). Runs identically in the browser, on the server
 * and inside the headless 4-bot puzzle verifier.
 */

export const STEP_UP = 0.45;
export const BODY_RADIUS = 0.42;
export const BODY_HEIGHT = 2.2;
export const WALK_SPEED = 4.4;
export const SPRINT_SPEED = 7.2;
export const GRAVITY = 22;
export const JUMP_VELOCITY = 7.4;
/**
 * Natural ground (terrain heightfield, granite domes) steeper than this cannot be walked up: you slip
 * back down it and cannot jump off it. Built ramps, stairs and flat tops are always footing.
 */
export const MAX_WALK_SLOPE_DEG = 42;
export const MAX_WALK_SLOPE = Math.tan((MAX_WALK_SLOPE_DEG * Math.PI) / 180);
/** Downhill acceleration and top speed while slipping on too-steep ground (m/s², m/s). */
export const SLIP_ACCEL = 16;
export const SLIP_MAX = 7;
/**
 * A real fall: landing on firm footing more than this far below the highest point since you last had
 * firm footing (a jump's apex counts, so a plain jump peaks at ≈1.24 m and hopping off ≈1.7 m is safe).
 * Landing speed ≈ sqrt(2·GRAVITY·3) ≈ 11.5 m/s.
 */
export const FALL_KNOCK_DROP = 3;

/** The surface a body at height y would stand on, and its uphill gradient when it is natural ground. */
export interface Support {
  h: number;
  gx: number;
  gz: number;
  /** Terrain or a granite dome (subject to the slope limit); false for built solids. */
  natural: boolean;
}

interface SolidBase {
  id?: string;
  enabled?: boolean;
  /** Invisible body barrier for apertures that pass hands/items but not a whole character. */
  charactersOnly?: boolean;
  /** Static puzzle boundary also enforced for client-owned online locomotion. */
  guardTransforms?: boolean;
}

/** Oriented box. yaw rotates the box like a Three.js object. */
export interface BoxSolid extends SolidBase {
  kind: 'box';
  x: number;
  z: number;
  hx: number;
  hz: number;
  yaw: number;
  y0: number;
  y1: number;
}

export interface CylSolid extends SolidBase {
  kind: 'cyl';
  x: number;
  z: number;
  r: number;
  y0: number;
  y1: number;
}

/** Elliptical granite dome: top(d) = y + h * sqrt(1 - (d/r)^2). Climbable by jumping onto it. */
export interface DomeSolid extends SolidBase {
  kind: 'dome';
  x: number;
  z: number;
  y: number;
  r: number;
  h: number;
}

/** Sloped slab; top rises from yLow at local -hz to yHigh at local +hz. */
export interface RampSolid extends SolidBase {
  kind: 'ramp';
  x: number;
  z: number;
  hx: number;
  hz: number;
  yaw: number;
  yLow: number;
  yHigh: number;
  thickness: number;
}

export type Solid = BoxSolid | CylSolid | DomeSolid | RampSolid;

function boundsOf(s: Solid): { minX: number; maxX: number; minZ: number; maxZ: number } {
  switch (s.kind) {
    case 'cyl':
    case 'dome':
      return { minX: s.x - s.r, maxX: s.x + s.r, minZ: s.z - s.r, maxZ: s.z + s.r };
    case 'box':
    case 'ramp': {
      const e = Math.hypot(s.hx, s.hz);
      return { minX: s.x - e, maxX: s.x + e, minZ: s.z - e, maxZ: s.z + e };
    }
  }
}

/** Top surface at (x, z), or null when outside the footprint. */
export function solidTopAt(s: Solid, x: number, z: number, pad = 0): number | null {
  switch (s.kind) {
    case 'box': {
      const l = unrotateY(x - s.x, z - s.z, s.yaw);
      return Math.abs(l.x) <= s.hx + pad && Math.abs(l.z) <= s.hz + pad ? s.y1 : null;
    }
    case 'cyl':
      return Math.hypot(x - s.x, z - s.z) <= s.r + pad ? s.y1 : null;
    case 'dome': {
      const d = Math.hypot(x - s.x, z - s.z);
      if (d >= s.r) return null;
      return s.y + s.h * Math.sqrt(1 - (d / s.r) ** 2);
    }
    case 'ramp': {
      const l = unrotateY(x - s.x, z - s.z, s.yaw);
      if (Math.abs(l.x) > s.hx + pad || Math.abs(l.z) > s.hz + pad) return null;
      const t = clamp((l.z + s.hz) / (2 * s.hz), 0, 1);
      return s.yLow + (s.yHigh - s.yLow) * t;
    }
  }
}

export class PhysicsWorld {
  private grid = new Map<string, Solid[]>();
  private readonly cell = 8;
  readonly solids: Solid[] = [];
  /** Steepest natural ground (rise/run) a character can walk up. */
  walkSlope = MAX_WALK_SLOPE;

  add(...solids: Solid[]): void {
    for (const s of solids) {
      this.solids.push(s);
      const b = boundsOf(s);
      for (let cx = Math.floor(b.minX / this.cell); cx <= Math.floor(b.maxX / this.cell); cx++) {
        for (let cz = Math.floor(b.minZ / this.cell); cz <= Math.floor(b.maxZ / this.cell); cz++) {
          const key = `${cx},${cz}`;
          let list = this.grid.get(key);
          if (!list) this.grid.set(key, (list = []));
          list.push(s);
        }
      }
    }
  }

  near(x: number, z: number): Solid[] {
    return this.grid.get(`${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`) ?? [];
  }

  /** Swept line against actual occupied volume. Used by reaches, handoffs and flying items. */
  segmentBlocked(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, radius = 0, only?: Solid[], characterSweep = false): boolean {
    return !!this.firstSegmentHit(a, b, radius, only, characterSweep);
  }

  firstSegmentHit(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, radius = 0, only?: Solid[], characterSweep = false): { x: number; y: number; z: number; solid: Solid } | undefined {
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    const n = Math.max(1, Math.ceil(length / 0.06));
    for (let i = 1; i <= (characterSweep ? n : n - 1); i++) {
      const t = i / n;
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t;
      for (const s of only ?? this.near(x, z)) {
        if (s.enabled === false || (s.charactersOnly && !characterSweep)) continue;
        const top = solidTopAt(s, x, z, radius);
        const bottom = s.kind === 'dome' ? s.y : s.kind === 'ramp' ? (top ?? -Infinity) - s.thickness : s.y0;
        if (top !== null && y + radius > bottom + 0.02 && y - radius < top - 0.02) return { x, y, z, solid: s };
      }
    }
  }

  /** Push direction at a swept item contact, before the endpoint can cross a thin wall. */
  itemWallNormal(hit: { x: number; y: number; z: number; solid: Solid }, radius: number): { x: number; z: number } | null {
    const out = this.pushOut(hit.solid, hit.x, hit.z, hit.y - radius, radius, radius * 2, 0);
    return out && { x: out.x - hit.x, z: out.z - hit.z };
  }

  /** Lowest overhead solid underside above (x, z) relative to a body standing at y. */
  ceilingAt(x: number, z: number, y: number, height = BODY_HEIGHT): number {
    let ceil = Infinity;
    const headFloor = y + height - 0.35;
    for (const s of this.near(x, z)) {
      if (s.enabled === false) continue;
      const top = solidTopAt(s, x, z, BODY_RADIUS * 0.5);
      if (top === null) continue;
      const bottom = s.kind === 'dome' ? s.y : s.kind === 'ramp' ? top - s.thickness : s.y0;
      if (bottom >= headFloor && bottom < ceil) ceil = bottom;
    }
    return ceil;
  }

  /** Highest walkable surface under (x, z) that can be reached from height y. */
  groundAt(x: number, z: number, y: number): number {
    let h = terrainHeight(x, z);
    for (const s of this.near(x, z)) {
      if (s.enabled === false) continue;
      const top = solidTopAt(s, x, z, 0.12);
      if (top !== null && top > h && top <= y + STEP_UP) h = top;
    }
    return h;
  }

  /** Like groundAt, but also says which kind of surface that is and how steep it is. */
  supportAt(x: number, z: number, y: number): Support {
    const ground = terrainHeight(x, z);
    let h = ground;
    let top: Solid | null = null;
    for (const s of this.near(x, z)) {
      if (s.enabled === false) continue;
      const t = solidTopAt(s, x, z, 0.12);
      if (t !== null && t > h && t <= y + STEP_UP) {
        h = t;
        top = s;
      }
    }
    if (!top) {
      const e = 0.35;
      return {
        h,
        gx: (terrainHeight(x + e, z) - terrainHeight(x - e, z)) / (2 * e),
        gz: (terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e),
        natural: true,
      };
    }
    if (top.kind === 'dome') {
      // A rock lip no higher than a step is stepped onto like any low edge, whatever its curvature.
      if (h - ground <= STEP_UP) return { h, gx: 0, gz: 0, natural: true };
      // top = y + h·sqrt(1 - (d/r)²)  ⇒  dtop/dd = -h·d / (r²·sqrt(1 - (d/r)²)), pointing inwards.
      const dx = x - top.x;
      const dz = z - top.z;
      const d = Math.hypot(dx, dz);
      const k = Math.max(1e-3, 1 - (d / top.r) ** 2);
      const slope = d < 1e-4 ? 0 : (top.h * d) / (top.r * top.r * Math.sqrt(k));
      return { h, gx: d < 1e-4 ? 0 : (-dx / d) * slope, gz: d < 1e-4 ? 0 : (-dz / d) * slope, natural: true };
    }
    return { h, gx: 0, gz: 0, natural: false };
  }

  /** True when the footing under (x, z) is natural ground too steep to stand on. */
  steepAt(x: number, z: number, y: number): boolean {
    return isSteep(this.supportAt(x, z, y), this.walkSlope);
  }

  /** Pushes a vertical capsule at (x, y, z) out of blocking solids. */
  collide(x: number, z: number, y: number, radius = BODY_RADIUS, height = BODY_HEIGHT): { x: number; z: number } {
    let px = x;
    let pz = z;
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      for (const s of this.near(px, pz)) {
        if (s.enabled === false) continue;
        const r = this.pushOut(s, px, pz, y, radius, height);
        if (r) {
          px = r.x;
          pz = r.z;
          moved = true;
        }
      }
      if (!moved) break;
    }
    return { x: px, z: pz };
  }

  private pushOut(s: Solid, x: number, z: number, y: number, radius: number, height: number, stepUp = STEP_UP): { x: number; z: number } | null {
    const feet = y + stepUp;
    const head = y + height;
    switch (s.kind) {
      case 'cyl': {
        if (s.y1 <= feet || s.y0 >= head) return null;
        return pushCircle(x, z, s.x, s.z, s.r + radius);
      }
      case 'dome': {
        const hq = feet - s.y;
        if (hq >= s.h || head < s.y) return null;
        const rEff = hq <= 0 ? s.r : s.r * Math.sqrt(1 - (hq / s.h) ** 2);
        return pushCircle(x, z, s.x, s.z, rEff + radius * 0.8);
      }
      case 'box': {
        if (s.y1 <= feet || s.y0 >= head) return null;
        return pushBox(x, z, s, radius);
      }
      case 'ramp': {
        const l = unrotateY(x - s.x, z - s.z, s.yaw);
        const cx = clamp(l.x, -s.hx, s.hx);
        const cz = clamp(l.z, -s.hz, s.hz);
        const t = (cz + s.hz) / (2 * s.hz);
        const top = s.yLow + (s.yHigh - s.yLow) * t;
        if (top <= feet || top - s.thickness >= head) return null;
        return pushBox(x, z, s, radius);
      }
    }
  }

  isDeepWater(x: number, z: number, y: number): boolean {
    return this.groundAt(x, z, y) < DEEP_WATER;
  }
}

function pushCircle(x: number, z: number, cx: number, cz: number, minDist: number): { x: number; z: number } | null {
  const dx = x - cx;
  const dz = z - cz;
  const d = Math.hypot(dx, dz);
  if (d >= minDist) return null;
  if (d < 1e-5) return { x: cx + minDist, z: cz };
  const k = minDist / d;
  return { x: cx + dx * k, z: cz + dz * k };
}

function pushBox(x: number, z: number, s: { x: number; z: number; hx: number; hz: number; yaw: number }, radius: number): { x: number; z: number } | null {
  const l = unrotateY(x - s.x, z - s.z, s.yaw);
  const cx = clamp(l.x, -s.hx, s.hx);
  const cz = clamp(l.z, -s.hz, s.hz);
  const dx = l.x - cx;
  const dz = l.z - cz;
  const d = Math.hypot(dx, dz);
  let nx: number;
  let nz: number;
  if (d > 1e-6) {
    if (d >= radius) return null;
    nx = cx + (dx / d) * radius;
    nz = cz + (dz / d) * radius;
  } else {
    // Centre is inside the box: exit along the shallowest axis.
    const ex = s.hx - Math.abs(l.x);
    const ez = s.hz - Math.abs(l.z);
    if (ex < ez) {
      nx = Math.sign(l.x || 1) * (s.hx + radius);
      nz = l.z;
    } else {
      nx = l.x;
      nz = Math.sign(l.z || 1) * (s.hz + radius);
    }
  }
  const w = rotateY(nx, nz, s.yaw);
  return { x: s.x + w.x, z: s.z + w.z };
}

export function isSteep(s: Support, limit = MAX_WALK_SLOPE): boolean {
  return s.natural && Math.hypot(s.gx, s.gz) > limit;
}

export interface CharacterBody {
  x: number;
  y: number;
  z: number;
  vy: number;
  grounded: boolean;
  /** Horizontal slip velocity gathered on too-steep ground (kept briefly as momentum). */
  slipX?: number;
  slipZ?: number;
}

export interface CharacterMove {
  /** World-space wish direction (length <= 1). */
  wishX: number;
  wishZ: number;
  speed: number;
  jump: boolean;
  height?: number;
}

/** Longest horizontal move resolved in one collision pass (thin walls are 0.16 m; BODY_RADIUS is 0.42). */
const MAX_SUBSTEP = 0.4;

/** One horizontal move: deep water stops it (sliding along the shoreline where possible), solids push it out. */
function moveHorizontal(world: PhysicsWorld, fromX: number, fromZ: number, toX: number, toZ: number, y: number, height?: number): { x: number; z: number } {
  let nx = toX;
  let nz = toZ;
  if (world.isDeepWater(nx, nz, y)) {
    if (!world.isDeepWater(nx, fromZ, y)) nz = fromZ;
    else if (!world.isDeepWater(fromX, nz, y)) nx = fromX;
    else {
      nx = fromX;
      nz = fromZ;
    }
  }
  return world.collide(nx, nz, y, BODY_RADIUS, height);
}

/** Advances a character one step. Returns true if the character jumped this step. */
export function stepCharacter(world: PhysicsWorld, body: CharacterBody, move: CharacterMove, dt: number): boolean {
  const wading = terrainHeight(body.x, body.z) < -0.15 && body.y < 0.2;
  const speed = move.speed * (wading ? 0.6 : 1);
  let wx = move.wishX * speed * dt;
  let wz = move.wishZ * speed * dt;

  // Too-steep natural ground gives no footing: you slide down it and cannot jump off it.
  const here = body.grounded ? world.supportAt(body.x, body.z, body.y) : null;
  const slipping = !!here && isSteep(here, world.walkSlope);
  let sx = body.slipX ?? 0;
  let sz = body.slipZ ?? 0;
  if (slipping) {
    const g = Math.hypot(here.gx, here.gz);
    // Gravity along the slope: g·sinθ, minus a little friction.
    const a = SLIP_ACCEL * (g / Math.hypot(1, g));
    sx -= (here.gx / g) * a * dt;
    sz -= (here.gz / g) * a * dt;
    const v = Math.hypot(sx, sz);
    if (v > SLIP_MAX) {
      sx *= SLIP_MAX / v;
      sz *= SLIP_MAX / v;
    }
  } else if (body.grounded) {
    const k = Math.exp(-14 * dt);
    sx *= k;
    sz *= k;
    if (Math.hypot(sx, sz) < 0.02) sx = sz = 0;
  } else {
    // A little air drag, so momentum from a slide does not turn into an endless long jump.
    const k = Math.exp(-3 * dt);
    sx *= k;
    sz *= k;
  }
  // Jumping takes off from footing, not from a slide: leftover slip is shed.
  if (move.jump && body.grounded && !slipping) sx = sz = 0;

  // Walking cannot gain height on steep natural ground: drop the uphill part of the step.
  if (body.grounded && (wx || wz)) {
    const ahead = world.supportAt(body.x + wx, body.z + wz, body.y);
    if (isSteep(ahead, world.walkSlope) && ahead.h > body.y + 1e-3) {
      const g = Math.hypot(ahead.gx, ahead.gz);
      const up = (wx * ahead.gx + wz * ahead.gz) / g;
      if (up > 0) {
        wx -= (ahead.gx / g) * up;
        wz -= (ahead.gz / g) * up;
      }
    }
  }
  const dx = wx + sx * dt;
  const dz = wz + sz * dt;

  // Move in sub-steps shorter than the body radius so a fast slide cannot pop through a thin wall.
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / MAX_SUBSTEP));
  let nx = body.x;
  let nz = body.z;
  for (let i = 0; i < n; i++) {
    const p = moveHorizontal(world, nx, nz, nx + dx / n, nz + dz / n, body.y, move.height);
    nx = p.x;
    nz = p.z;
  }

  // Nothing (a wall's push-out, the shoreline) may carry a grounded body up steep natural ground.
  if (body.grounded) {
    const at = world.supportAt(nx, nz, body.y);
    if (isSteep(at, world.walkSlope) && at.h > body.y + 1e-3) {
      const g = Math.hypot(at.gx, at.gz);
      const up = ((nx - body.x) * at.gx + (nz - body.z) * at.gz) / g;
      if (up > 0) {
        const p = moveHorizontal(world, body.x, body.z, nx - (at.gx / g) * up, nz - (at.gz / g) * up, body.y, move.height);
        nx = p.x;
        nz = p.z;
      }
      const again = world.supportAt(nx, nz, body.y);
      if (isSteep(again, world.walkSlope) && again.h > body.y + 1e-3) {
        nx = body.x;
        nz = body.z;
      }
    }
  }

  // A slide keeps only the part of its momentum that actually happened (walls and shorelines eat the rest).
  const slip = Math.hypot(sx, sz);
  if (slip > 0) {
    const along = ((nx - body.x) * sx + (nz - body.z) * sz) / slip / Math.max(dt, 1e-4);
    const kept = Math.max(0, Math.min(slip, along)) / slip;
    sx *= kept;
    sz *= kept;
  }
  body.slipX = sx;
  body.slipZ = sz;

  let jumped = false;
  if (move.jump && body.grounded && !slipping) {
    body.vy = JUMP_VELOCITY;
    body.grounded = false;
    jumped = true;
  }

  const bodyH = move.height ?? BODY_HEIGHT;
  const ground = world.groundAt(nx, nz, body.y);
  const ceil = world.ceilingAt(nx, nz, body.y, bodyH);
  body.vy -= GRAVITY * dt;
  let ny = body.y + body.vy * dt;
  const maxY = ceil - bodyH - 0.02;
  if (body.vy > 0 && ny > maxY) {
    ny = Math.max(ground, Math.min(ny, maxY));
    body.vy = 0;
  }

  if (ny <= ground) {
    ny = ground;
    body.vy = 0;
    body.grounded = true;
  } else if (body.grounded && body.vy <= 0 && ny - ground < 0.6) {
    // Stick to the ground when walking down slopes and off small ledges.
    ny = ground;
    body.vy = 0;
  } else {
    body.grounded = false;
  }

  body.x = nx;
  body.y = ny;
  body.z = nz;
  return jumped;
}
