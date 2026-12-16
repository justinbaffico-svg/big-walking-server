import type { DoorSolid, PuzzleZone, TurnstileSolid } from '../puzzle-api';
import type { LocalFrame } from '../sim/frame';
import type { BoxSolid } from '../world/physics';

/**
 * Room shells for puzzle buildings, authored in an anchor's local frame. Every wall segment carries a
 * role id (`<prefix>:wall`, `:roof`, `:floor`) so the client draws exactly the collision it stands on.
 * Sides: n = -Z, s = +Z, w = -X, e = +X.
 */
export type Side = 'n' | 's' | 'e' | 'w';
export interface Gap {
  side: Side;
  /** Gap centre along the wall (local x for n/s walls, local z for e/w walls). */
  at: number;
  width: number;
  /** Gap height; the wall continues above it as a lintel. */
  height?: number;
}
export interface RoomSpec {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  h: number;
  t?: number;
  /** Floor level of the room (default 0). */
  y0?: number;
  gaps?: Gap[];
  roof?: boolean;
  /** Walls to leave out (shared partitions are authored separately). */
  omit?: Side[];
}

export function tagged<T extends BoxSolid>(solid: T, id: string): T {
  return { ...solid, id, guardTransforms: /(?:wall|roof|partition|mirror|glass|cage|privacy|berm|corner)$/.test(id) };
}

/** Wall segments around a rectangle, split at each gap, with a lintel over gaps lower than the wall. */
export function roomWalls(L: LocalFrame, prefix: string, r: RoomSpec): BoxSolid[] {
  const t = r.t ?? 0.15;
  const y0 = r.y0 ?? 0;
  const out: BoxSolid[] = [];
  const sides: Side[] = (['n', 's', 'w', 'e'] as Side[]).filter((s) => !r.omit?.includes(s));
  for (const side of sides) {
    const alongX = side === 'n' || side === 's';
    const lo = alongX ? r.x0 : r.z0;
    const hi = alongX ? r.x1 : r.z1;
    const fixed = side === 'n' ? r.z0 : side === 's' ? r.z1 : side === 'w' ? r.x0 : r.x1;
    const gaps = (r.gaps ?? []).filter((g) => g.side === side).sort((a, b) => a.at - b.at);
    let cur = lo;
    const seg = (a: number, b: number, ya: number, yb: number) => {
      if (b - a < 0.02 || yb - ya < 0.02) return;
      const c = (a + b) / 2,
        half = (b - a) / 2;
      out.push(
        tagged(
          alongX ? L.box(c, fixed, half, t, y0 + ya, y0 + yb) : L.box(fixed, c, t, half, y0 + ya, y0 + yb),
          `${prefix}:wall`,
        ),
      );
    };
    for (const g of gaps) {
      seg(cur, g.at - g.width / 2, 0, r.h);
      if (g.height !== undefined && g.height < r.h) seg(g.at - g.width / 2, g.at + g.width / 2, g.height, r.h);
      cur = g.at + g.width / 2;
    }
    seg(cur, hi, 0, r.h);
  }
  if (r.roof)
    out.push(
      tagged(L.box((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2, (r.x1 - r.x0) / 2 + t, (r.z1 - r.z0) / 2 + t, y0 + r.h, y0 + r.h + 0.2), `${prefix}:roof`),
    );
  return out;
}

/** A sealing door filling a wall gap (disabled = open). */
export function gapDoor(L: LocalFrame, id: string, r: RoomSpec, g: Gap, extra: Partial<DoorSolid> = {}): DoorSolid {
  const t = (r.t ?? 0.15) + 0.02;
  const fixed = g.side === 'n' ? r.z0 : g.side === 's' ? r.z1 : g.side === 'w' ? r.x0 : r.x1;
  const alongX = g.side === 'n' || g.side === 's';
  const y0 = r.y0 ?? 0;
  const h = g.height ?? r.h;
  return {
    ...(alongX ? L.box(g.at, fixed, g.width / 2, t, y0, y0 + h) : L.box(fixed, g.at, t, g.width / 2, y0, y0 + h)),
    id,
    enabled: false,
    onOpenResetAndRerandomize: true,
    ...extra,
  };
}

/** A yellow turnstile threshold in a wall gap; `outside` is a local point on the far side of the wall. */
export function gapTurnstile(L: LocalFrame, id: string, r: RoomSpec, g: Gap, outside: [number, number]): TurnstileSolid {
  const fixed = g.side === 'n' ? r.z0 : g.side === 's' ? r.z1 : g.side === 'w' ? r.x0 : r.x1;
  const alongX = g.side === 'n' || g.side === 's';
  const y0 = r.y0 ?? 0;
  // The shared crossing test measures the threshold along the solid's own local Z, so the box's local X
  // must always span the doorway: e/w walls get a quarter-turned box rather than swapped extents.
  const y1 = y0 + (g.height ?? 2.6);
  return {
    ...(alongX ? L.box(g.at, fixed, g.width / 2, 0.12, y0, y1) : L.box(fixed, g.at, g.width / 2, 0.12, y0, y1, Math.PI / 2)),
    id,
    enabled: false,
    stripCarriedItemsOnPass: true,
    outside: L.p(outside[0], y0 + 0.2, outside[1]),
  };
}

/** Interior volume of a room as a zone (inset from the walls). */
export function roomZone(L: LocalFrame, id: string, r: RoomSpec, extra: Partial<PuzzleZone> = {}): PuzzleZone {
  const t = r.t ?? 0.15;
  const y0 = r.y0 ?? 0;
  return {
    ...L.box((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2, (r.x1 - r.x0) / 2 - t, (r.z1 - r.z0) / 2 - t, y0, y0 + r.h),
    id,
    ...extra,
  };
}
