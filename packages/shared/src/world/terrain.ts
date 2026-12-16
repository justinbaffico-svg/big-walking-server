import { fbm } from '../math/noise';
import { clamp, distToSegment2D, lerp, smoothstep } from '../math/vec';
import { BRIDGE, CAVE_POS, CLEAR_STRIPS, CLIFF_POS, GRADED_PATHS, LANDMARK_ANCHORS, MONUMENTS, PLOT_ANCHORS, SPAWN, STATION_A, STATION_B, TRAILS, type PlotAnchorDef } from './anchors';

/**
 * Deterministic island heightfield. The same function drives the client terrain mesh,
 * client/bot character physics and server-side puzzle geometry, so everyone agrees on the ground.
 */

export const WORLD_HALF = 330;
export const SEA_LEVEL = 0;
/** Terrain below this is open water too deep to wade through. */
export const DEEP_WATER = -1.1;

const SOUTH = { cx: 0, cz: 150, rx: 132, rz: 92 };
const MAIN = { cx: 0, cz: -100, rx: 215, rz: 148 };

const gauss = (x: number, z: number, cx: number, cz: number, r: number) => {
  const dx = (x - cx) / r;
  const dz = (z - cz) / r;
  return Math.exp(-(dx * dx + dz * dz));
};

/** > 0 on land, < 0 at sea. Roughly 0..1 inland. */
export function landMask(x: number, z: number): number {
  const e1 = 1 - ((x - SOUTH.cx) / SOUTH.rx) ** 2 - ((z - SOUTH.cz) / SOUTH.rz) ** 2;
  const e2 = 1 - ((x - MAIN.cx) / MAIN.rx) ** 2 - ((z - MAIN.cz) / MAIN.rz) ** 2;
  const coast = fbm(x * 0.011 + 4.2, z * 0.011 - 2.7, 3) * 0.2;
  // Always keep a navigable sea channel between the islet and the main island.
  const channel = 0.55 * Math.exp(-(((z - 50) / 10) ** 2));
  return Math.max(e1, e2) + coast - channel;
}

/** Natural terrain before puzzle pads are flattened in. */
export function baseHeight(x: number, z: number): number {
  const m = landMask(x, z);
  if (m <= 0) return Math.max(-16, m * 30);
  const beach = Math.min(m, 0.1) * 14;
  const inland = smoothstep(0.07, 0.42, m);
  const hills = fbm(x * 0.0075 + 3.1, z * 0.0075 - 1.7, 5) * 0.5 + 0.5;
  const detail = fbm(x * 0.04, z * 0.04, 3) * 0.6;
  let h = beach + inland * (1.6 + hills * 20 + detail);
  // Granite headland for the cliff overlook (Puzzle 04).
  h += 15 * gauss(x, z, 96, 160, 24) * inland;
  // The big hill of the main island (future Red Tower ridge).
  h += 34 * gauss(x, z, 30, -150, 58) * inland;
  // A sheer granite cliff below the overlook, so the spotter can see down onto the sea cave roof.
  const cx = x - CLIFF_POS.x;
  const cz = z - CLIFF_POS.z;
  const along = cx * CLIFF_DIR.x + cz * CLIFF_DIR.z;
  if (along > 0) {
    const across = Math.abs(cx * CLIFF_DIR.z - cz * CLIFF_DIR.x);
    const k = smoothstep(8, 13, along) * (1 - smoothstep(16 + along * 0.4, 30 + along * 0.5, across));
    if (k > 0) h = lerp(h, Math.min(h, beach + inland * (1.4 + detail)), k);
  }
  // Puzzle 08's river gorge between the monorail station and the far platform.
  const gk = gorgeMask(x, z);
  if (gk > 0) h = lerp(h, GORGE.floor + detail * 0.5, gk);
  return h;
}

/** River gorge across the line between monorail station A and platform B (Puzzle 08). */
export const GORGE = (() => {
  const dx = STATION_B.x - STATION_A.x;
  const dz = STATION_B.z - STATION_A.z;
  const len = Math.hypot(dx, dz);
  return {
    mx: (STATION_A.x + STATION_B.x) / 2,
    mz: (STATION_A.z + STATION_B.z) / 2,
    dirX: dx / len,
    dirZ: dz / len,
    halfWidth: 5,
    lip: 13,
    halfLength: 30,
    taper: 44,
    floor: -4,
  };
})();

/** 0..1 how much a point lies inside the Puzzle 08 gorge. */
export function gorgeMask(x: number, z: number): number {
  const g = GORGE;
  const px = x - g.mx;
  const pz = z - g.mz;
  const along = Math.abs(px * g.dirX + pz * g.dirZ);
  if (along > g.lip) return 0;
  const across = Math.abs(px * g.dirZ - pz * g.dirX);
  if (across > g.taper) return 0;
  return (1 - smoothstep(g.halfWidth, g.lip, along)) * (1 - smoothstep(g.halfLength, g.taper, across));
}

const CLIFF_DIR = (() => {
  const dx = CAVE_POS.x - CLIFF_POS.x;
  const dz = CAVE_POS.z - CLIFF_POS.z;
  const l = Math.hypot(dx, dz);
  return { x: dx / l, z: dz / l };
})();

export interface Pad {
  key: string;
  x: number;
  z: number;
  r: number;
  y: number;
  blend: number;
}

let padsCache: Pad[] | null = null;

function makePad(key: string, x: number, z: number, r: number, y?: number, minY = 1.4): Pad {
  const natural = baseHeight(x, z);
  return { key, x, z, r, y: y ?? Math.max(minY, natural), blend: Math.max(6, r * 0.7) };
}

export function getPads(): Pad[] {
  if (padsCache) return padsCache;
  const pads: Pad[] = [];
  for (const a of [...PLOT_ANCHORS, ...LANDMARK_ANCHORS]) {
    pads.push(makePad(a.id, a.x, a.z, a.padRadius, undefined, a.minY));
    for (const e of a.extraPads ?? []) pads.push(makePad(`${a.id}:${e.key}`, e.x, e.z, e.r, e.y));
  }
  for (const m of MONUMENTS) {
    pads.push(makePad(`monument:${m.id}`, m.x, m.z, m.padRadius));
    for (const e of m.extraPads ?? []) pads.push(makePad(`monument:${m.id}:${e.key}`, e.x, e.z, e.r, e.y));
  }
  pads.push(makePad('BridgeSouth', BRIDGE.x, BRIDGE.southZ + 3, 5, BRIDGE.deckY));
  pads.push(makePad('BridgeNorth', BRIDGE.x, BRIDGE.northZ - 3, 5, BRIDGE.deckY));
  pads.push(makePad('Spawn', SPAWN.x, SPAWN.z, 6));
  padsCache = pads;
  return pads;
}

export function getPad(key: string): Pad {
  const p = getPads().find((pad) => pad.key === key);
  if (!p) throw new Error(`Unknown pad ${key}`);
  return p;
}

/** Terrain with puzzle pads flattened in, before graded footpaths are cut and filled. */
export function paddedHeight(x: number, z: number): number {
  let h = baseHeight(x, z);
  for (const p of getPads()) {
    const dx = x - p.x;
    const dz = z - p.z;
    const outer = p.r + p.blend;
    if (dx * dx + dz * dz > outer * outer) continue;
    const d = Math.sqrt(dx * dx + dz * dz);
    const w = 1 - smoothstep(p.r, outer, d);
    h = lerp(h, p.y, w);
  }
  return h;
}

interface Grade {
  ax: number;
  az: number;
  dx: number;
  dz: number;
  len: number;
  ha: number;
  hb: number;
  half: number;
  outer: number;
  fadeA: number;
  /** Behind a hard-start A (a platform's step), the ground rises to meet it over this distance. */
  fadeBack: number;
  fadeB: number;
  /** Beyond a hard-end B (built stairs), the ground meets it over this distance. */
  fadeOn: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const GRADE_BLEND = 4;
const GRADE_FADE = 2;
/** A cut's bank is this many times as wide as it is deep, so it stays walkable even on a hillside (allowing for the blend curve). */
const BANK_PER_CUT = 3.5;
const MAX_BANK = 12;
let gradesCache: Grade[] | null = null;

/** Graded footpaths (anchors.ts GRADED_PATHS) with their end heights taken from the padded terrain. */
export function getGrades(): Grade[] {
  if (gradesCache) return gradesCache;
  gradesCache = GRADED_PATHS.map((g) => {
    const len = Math.hypot(g.bx - g.ax, g.bz - g.az);
    const half = g.halfWidth ?? 3;
    const grade: Grade = {
      ax: g.ax,
      az: g.az,
      dx: (g.bx - g.ax) / len,
      dz: (g.bz - g.az) / len,
      len,
      ha: g.ya ?? paddedHeight(g.ax, g.az),
      hb: g.yb ?? paddedHeight(g.bx, g.bz),
      half,
      outer: half + GRADE_BLEND,
      fadeA: g.ya === undefined ? GRADE_FADE : 0,
      fadeBack: g.ya === undefined ? 0 : GRADE_FADE,
      fadeB: g.yb === undefined ? GRADE_FADE : 0,
      fadeOn: g.yb === undefined ? 0 : GRADE_FADE,
      minX: 0,
      maxX: 0,
      minZ: 0,
      maxZ: 0,
    };
    // Where the path cuts into a hillside, widen the bank with the depth of the cut so it can be walked
    // across, rather than leaving a trench wall. Fills (causeways) keep a short shoulder.
    let cut = 0;
    for (let u = 0; u <= len; u += 1)
      for (const k of [-1, -0.5, 0, 0.5, 1]) {
        const x = g.ax + grade.dx * u + grade.dz * k * half;
        const z = g.az + grade.dz * u - grade.dx * k * half;
        cut = Math.max(cut, paddedHeight(x, z) - gradeProfile(grade, u));
      }
    grade.outer = half + Math.min(g.maxBank ?? MAX_BANK, Math.max(GRADE_BLEND, cut * BANK_PER_CUT));
    grade.minX = Math.min(g.ax, g.bx) - grade.outer;
    grade.maxX = Math.max(g.ax, g.bx) + grade.outer;
    grade.minZ = Math.min(g.az, g.bz) - grade.outer;
    grade.maxZ = Math.max(g.az, g.bz) + grade.outer;
    return grade;
  });
  return gradesCache;
}

/** Final walkable terrain height (pads flattened in, graded footpaths cut and filled). */
export function terrainHeight(x: number, z: number): number {
  let h = paddedHeight(x, z);
  for (const g of getGrades()) {
    if (x < g.minX || x > g.maxX || z < g.minZ || z > g.maxZ) continue;
    const px = x - g.ax;
    const pz = z - g.az;
    const along = px * g.dx + pz * g.dz;
    if (along <= -g.fadeBack || along >= g.len + g.fadeOn) continue;
    if ((!g.fadeBack && along <= 0) || (!g.fadeOn && along >= g.len)) continue;
    const across = Math.abs(px * g.dz - pz * g.dx);
    if (across >= g.outer) continue;
    const beyond = along - g.len;
    const w =
      (1 - smoothstep(g.half, g.outer, across)) *
      (along < 0 ? smoothstep(-g.fadeBack, 0, along) : g.fadeA ? smoothstep(0, g.fadeA, along) : 1) *
      (beyond > 0 ? smoothstep(-g.fadeOn, 0, -beyond) : g.fadeB ? smoothstep(0, g.fadeB, -beyond) : 1);
    h = lerp(h, gradeProfile(g, along), w);
  }
  return h;
}

/** 0..1 how much a point lies on a graded footpath's walking surface (kept clear and drawn as trail). */
export function gradeMask(x: number, z: number): number {
  let best = 0;
  for (const g of getGrades()) {
    if (x < g.minX || x > g.maxX || z < g.minZ || z > g.maxZ) continue;
    const px = x - g.ax;
    const pz = z - g.az;
    const along = px * g.dx + pz * g.dz;
    if (along < 0 || along > g.len) continue;
    const across = Math.abs(px * g.dz - pz * g.dx);
    best = Math.max(best, 1 - smoothstep(g.half, g.half + 1.5, across));
  }
  return best;
}

/** Constant grade with eased ends (level where it meets the ground at A and B), so blending never steepens it. */
function gradeProfile(g: Grade, u: number): number {
  if (u <= 0) return g.ha;
  if (u >= g.len) return g.hb;
  const f = Math.min(GRADE_FADE, g.len / 3);
  const s = (g.hb - g.ha) / (g.len - f);
  if (u < f) return g.ha + (s * u * u) / (2 * f);
  if (u > g.len - f) return g.hb - (s * (g.len - u) ** 2) / (2 * f);
  return g.ha + s * (u - f / 2);
}

// These paths are fixed. Keep their loose bounds beside the endpoints
// so foliage placement and every terrain vertex can reject them cheaply.
const trailSegments = TRAILS.flatMap(trail => trail.slice(1).map(([bx, bz], i) => {
  const [ax, az] = trail[i];
  return { ax, az, bx, bz,
    minX: Math.min(ax, bx) - 4, maxX: Math.max(ax, bx) + 4,
    minZ: Math.min(az, bz) - 4, maxZ: Math.max(az, bz) + 4 };
}));

/** 0..1 how much a point lies on a dirt trail. */
export function trailMask(x: number, z: number): number {
  let best = gradeMask(x, z);
  let wobble: number | undefined;
  for (const s of trailSegments) {
    if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
    wobble ??= fbm(x * 0.08, z * 0.08, 2) * 0.9;
    const d = distToSegment2D(x, z, s.ax, s.az, s.bx, s.bz) + wobble;
    best = Math.max(best, 1 - smoothstep(0.9, 2.4, d));
    if (best === 1) break;
  }
  return best;
}

/** 0..1 inside a keep-clear strip (fairways): no grass, trees or boulders. */
export function clearStripMask(x: number, z: number): number {
  let best = 0;
  for (const s of CLEAR_STRIPS) {
    const d = distToSegment2D(x, z, s.ax, s.az, s.bx, s.bz);
    best = Math.max(best, 1 - smoothstep(s.halfWidth, s.halfWidth + 1.5, d));
  }
  return best;
}

/** 0..1 how strongly a point is covered by any flattened pad (used to keep pads clear of scatter). */
export function padMask(x: number, z: number, margin = 2): number {
  let best = 0;
  for (const p of getPads()) {
    const dx = x - p.x, dz = z - p.z, outer = p.r + margin + 2;
    if (dx * dx + dz * dz >= outer * outer) continue;
    best = Math.max(best, 1 - smoothstep(p.r + margin * 0.5, outer, Math.hypot(dx, dz)));
    if (best === 1) break;
  }
  return best;
}

export interface AnchorFrame {
  def: PlotAnchorDef;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export function anchorFrame(def: PlotAnchorDef): AnchorFrame {
  return { def, x: def.x, y: getPad(def.id).y, z: def.z, yaw: def.yaw };
}

export function getAnchorDef(id: string): PlotAnchorDef {
  const d = [...PLOT_ANCHORS, ...LANDMARK_ANCHORS].find((a) => a.id === id);
  if (!d) throw new Error(`Unknown anchor ${id}`);
  return d;
}

/** Surface normal estimate, for placing scatter. */
export function terrainSlope(x: number, z: number): number {
  const e = 1.2;
  const dx = terrainHeight(x + e, z) - terrainHeight(x - e, z);
  const dz = terrainHeight(x, z + e) - terrainHeight(x, z - e);
  return clamp(Math.hypot(dx, dz) / (2 * e), 0, 10);
}
