import { localFrame, type LocalFrame } from '../sim/frame';
import { BILLBOARDS, MONUMENTS, RADIO_STAND, type MonumentDef } from './anchors';
import type { Solid } from './physics';
import { getPad, terrainHeight, type AnchorFrame } from './terrain';

/**
 * Indian landmarks and Glean billboards: pure scenery, but with collision so you can walk up the
 * Taj Mahal's ramp, through the gopuram's passage and under the India Gate arch.
 */

export const TAJ = { plinth: 13, plinthH: 1.5, hall: 7, hallH: 12, minaretR: 1.1, minaretH: 22, minaretAt: 11, poolLen: 26, poolW: 3 };
export const GOPURAM = { halfW: 5, halfD: 3, passage: 1.5, passageH: 4.5, height: 18 };
export const GATE = { pierX: 4.6, pierHx: 1.4, depth: 1.6, archY: 9.5, height: 13 };
export const HAWA = { halfW: 9, halfD: 2, height: 15 };
export const CHHATRI = { post: 1.6, height: 3.2 };
export const BILLBOARD = { postX: 2.4, height: 6.2, boardW: 6, boardH: 3.2 };

export function monumentFrame(m: MonumentDef): LocalFrame {
  const frame: AnchorFrame = {
    def: { id: m.id, puzzleId: null, catalog: 0, sector: 0, x: m.x, z: m.z, yaw: m.yaw, padRadius: m.padRadius },
    x: m.x,
    y: getPad(`monument:${m.id}`).y,
    z: m.z,
    yaw: m.yaw,
  };
  return localFrame(frame);
}

/** Billboard frame: local +Z faces the trail point it advertises to. */
export function billboardFrame(i: number): LocalFrame {
  const b = BILLBOARDS[i];
  const yaw = Math.atan2(b.faceX - b.x, b.faceZ - b.z);
  const frame: AnchorFrame = {
    def: { id: `billboard${i}`, puzzleId: null, catalog: 0, sector: 0, x: b.x, z: b.z, yaw, padRadius: 0 },
    x: b.x,
    y: terrainHeight(b.x, b.z),
    z: b.z,
    yaw,
  };
  return localFrame(frame);
}

function monumentSolids(m: MonumentDef): Solid[] {
  const L = monumentFrame(m);
  switch (m.kind) {
    case 'taj': {
      const { plinth, plinthH, hall, hallH, minaretR, minaretH, minaretAt } = TAJ;
      return [
        L.box(0, 0, plinth, plinth, -0.6, plinthH),
        // A broad ramp up onto the marble plinth from the pool side.
        L.ramp(0, plinth + 2.5, 3, 2.5, 0, plinthH, Math.PI),
        L.box(0, 0, hall, hall, plinthH, hallH),
        ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => L.cyl(sx * minaretAt, sz * minaretAt, minaretR, plinthH, minaretH))),
      ];
    }
    case 'gopuram': {
      const { halfW, halfD, passage, passageH, height } = GOPURAM;
      const side = (halfW - passage) / 2;
      return [
        L.box(-(passage + side), 0, side, halfD, -0.5, height),
        L.box(passage + side, 0, side, halfD, -0.5, height),
        L.box(0, 0, passage, halfD, passageH, height),
        // The little shrine (vimana) behind the gateway.
        L.box(0, -8, 2.5, 2.5, -0.5, 6),
      ];
    }
    case 'gate': {
      const { pierX, pierHx, depth, archY, height } = GATE;
      return [L.box(-pierX, 0, pierHx, depth, -0.5, archY + 0.5), L.box(pierX, 0, pierHx, depth, -0.5, archY + 0.5), L.box(0, 0, pierX + pierHx, depth, archY, height)];
    }
    case 'hawa':
      return [L.box(0, 0, HAWA.halfW, HAWA.halfD, -0.5, HAWA.height)];
    case 'chhatri':
      return [L.box(0, 0, 2.2, 2.2, -0.5, 0.4), ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => L.cyl(sx * CHHATRI.post, sz * CHHATRI.post, 0.18, 0.4, CHHATRI.height)))];
  }
}

export function radioStandSolids(): Solid[] {
  const { centers, z, halfWidth: hx, halfDepth: hz, counter, top } = RADIO_STAND;
  const y = getPad('Spawn').y;
  const out: Solid[] = [];
  for (const x of centers) {
    out.push({ kind: 'box', x, z, hx, hz, y0: y - 0.3, y1: y + counter, yaw: 0 });
    out.push({ kind: 'box', x, z: z - hz + 0.05, hx, hz: 0.05, y0: y + counter, y1: y + top, yaw: 0 });
  }
  return out;
}

/** Three double-sided timber slats. Local +Z faces walkers arriving from the beach. */
export const WAYFINDER = { width: 3, height: 0.5, depth: 0.16, middle: 2.04, pitch: 0.54, post: 0.2, top: 3.06 };
export const WAYFINDERS = [
  { x: 0.25, z: 169, yaw: 0.4, ahead: 'Lighthouse', back: 'Beach', left: 'Yellow Crane', right: 'Cliff & Cave' },
  { x: 4.1, z: 112.7, yaw: -0.31, ahead: 'Drawbridge', back: 'India Gate', left: 'Pegboard', right: 'Switches' },
  { x: -9, z: 2.95, yaw: 0.35, ahead: 'Red Tower', back: 'Drawbridge', left: 'Hoop & HQ', right: 'Checkers' },
] as const;

export function landmarkSolids(): Solid[] {
  const out: Solid[] = [];
  const { post, top, middle, pitch, height, width, depth } = WAYFINDER;
  for (const { x, z, yaw } of WAYFINDERS) {
    const y = terrainHeight(x, z);
    out.push(
      { kind: 'box', x, z, yaw, hx: post / 2, hz: post / 2, y0: y - 0.7, y1: y + top },
      { kind: 'box', x, z, yaw, hx: width / 2, hz: depth / 2,
        y0: y + middle - pitch - height / 2, y1: y + middle + pitch + height / 2 },
    );
  }
  for (const m of MONUMENTS) out.push(...monumentSolids(m));
  BILLBOARDS.forEach((_, i) => {
    const L = billboardFrame(i);
    out.push(L.cyl(-BILLBOARD.postX, 0, 0.16, -0.5, BILLBOARD.height), L.cyl(BILLBOARD.postX, 0, 0.16, -0.5, BILLBOARD.height));
  });
  return out;
}
