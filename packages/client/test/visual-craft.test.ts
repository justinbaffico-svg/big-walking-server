import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BILLBOARDS,
  BILLBOARD,
  BODY_RADIUS,
  HUT,
  KIOSK,
  PEG_SPACING,
  STAIR_RAILS,
  TOWER,
  createIslandSim,
  kioskOpening,
  pegLocal,
  solidTopAt,
  towerStairs,
  type BoxSolid,
  type PlayerState,
  type RampSolid,
} from '@bigwalk/shared';
import {
  DOOR_HANGING,
  doorLayout,
  drumArc,
  facingYaw,
  footprint,
  headingTo,
  helixTreads,
  keyBitHeights,
  leafTravel,
  pressedBy,
  slotGlyph,
  slotOffset,
  verdictLamp,
} from '../src/puzzles/craft';

/**
 * Step 2 visual craft: every contraption must stay registered to the shared collision, state and
 * timing contracts it dresses, and nothing may float words in the sky.
 */

const sim = createIslandSim({ scatter: false });
const rt = (id: string) => sim.puzzles.get(id)!;
const local = (id: string, p: { x: number; z: number }) => {
  const f = rt(id).geom.frame;
  const dx = p.x - f.x,
    dz = p.z - f.z,
    c = Math.cos(f.yaw),
    s = Math.sin(f.yaw);
  return { x: dx * c - dz * s, z: dx * s + dz * c };
};

describe('sealing doors', () => {
  const doors = [...sim.puzzles.values()].flatMap((r) => r.geom.doors ?? []);
  it('every shared door has a hanging, and a sealed leaf sits exactly over its solid', () => {
    expect(doors.map((d) => d.id).sort()).toEqual(Object.keys(DOOR_HANGING).sort());
    for (const d of doors) {
      const h = DOOR_HANGING[d.id];
      const L = doorLayout(d, h.height);
      expect(L.width).toBeCloseTo(2 * Math.max(d.hx, d.hz));
      const sealed = leafTravel(L, h.motion ?? 'slide', 0, h.dir);
      expect(sealed.along).toBeCloseTo(0, 9);
      expect(sealed.up).toBeCloseTo(0, 9);
      // Fully open, the leaf has slid (or, for dropping glass, risen) clear of its whole doorway.
      const open = leafTravel(L, h.motion ?? 'slide', 1, h.dir);
      if ((h.motion ?? 'slide') === 'slide') expect(Math.abs(open.along)).toBeGreaterThan(L.width);
      else expect(Math.abs(open.up)).toBeGreaterThan(L.height);
      // Leaves are at least head height: the solid is never open while a visible leaf blocks the way.
      expect(L.height).toBeGreaterThanOrEqual(2.2);
    }
  });
  it('the blue house leaves park on staggered tracks over the wall between the doorways, under the arch', () => {
    const obs = rt('01-blue-pegboard').geom.doors!.find((d) => d.id.includes('observer'))!;
    const work = rt('01-blue-pegboard').geom.doors!.find((d) => d.id.includes('workshop'))!;
    const parked = (d: BoxSolid) => {
      const h = DOOR_HANGING[d.id];
      const L = doorLayout(d, h.height);
      const c = local('01-blue-pegboard', d);
      const z = c.z + leafTravel(L, 'slide', 1, h.dir).along;
      return { z0: z - L.width / 2, z1: z + L.width / 2, top: h.height, inset: h.inset };
    };
    const a = parked(obs),
      b = parked(work);
    // Both park on the solid wall section between the observer (-3.3..-2.0) and workshop (0.4..2.6) doors.
    for (const p of [a, b]) {
      expect(p.z0).toBeGreaterThan(-2.05);
      expect(p.z1).toBeLessThan(0.45);
      // The leaf's top outer corner stays inside the R = 4.5 arched end wall.
      expect(Math.hypot(Math.max(Math.abs(p.z0), Math.abs(p.z1)), p.top + 0.25)).toBeLessThan(4.5);
    }
    // Overlapping parked leaves must run on different track planes.
    expect(Math.abs(a.inset - b.inset)).toBeGreaterThan(0.11);
  });
  it('footprint corners match the solid extents', () => {
    const d = rt('06-green-glass-triangles').geom.doors![0];
    const xs = footprint(d).map((p) => p.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2 * (d.hx * Math.abs(Math.cos(d.yaw)) + d.hz * Math.abs(Math.sin(d.yaw))), 5);
  });
});

describe('submit evaluator and buttons', () => {
  it('maps every relay state to a distinct screen glyph and a verdict lamp', () => {
    expect(['pending', 'checking', 'pass', 'fail'].map((s) => slotGlyph(s as never))).toEqual(['idle', 'scan', 'tick', 'cross']);
    const e = { phase: 'idle', slots: [], cursor: 0, nextAt: 0, answers: [] } as never as Parameters<typeof verdictLamp>[0];
    expect(verdictLamp({ ...e, phase: 'idle' })).toBeNull();
    expect(verdictLamp({ ...e, phase: 'ticking' })).toBe('#ffc21a');
    expect(verdictLamp({ ...e, phase: 'pass' })).toBe('#3dff6b');
    expect(verdictLamp({ ...e, phase: 'fail' })).toBe('#ff3424');
  });
  it('blue house tick-down screens sit directly under their hooks and clear the arched end wall', () => {
    // The box faces +X in hut space (yaw +90 deg), so its local +X runs along hut -Z.
    const centre = pegLocal(2).z;
    for (let i = 0; i < 5; i++) {
      expect(centre - slotOffset(i, 5, PEG_SPACING)).toBeCloseTo(pegLocal(i).z, 6);
      const z = Math.abs(pegLocal(i).z) + 0.26;
      expect(Math.hypot(z, 1.06 + 0.31)).toBeLessThan(4.42);
    }
    // The tiles still hang above the box.
    expect(pegLocal(0).y - 0.28).toBeGreaterThan(1.06 + 0.31);
    expect(HUT.hx).toBeGreaterThan(6.58);
  });
  it('a momentary button reads pressed only during an authoritative reach or a held interaction', () => {
    const at = { x: 1, y: 1, z: 1 };
    const p = { holding: null, reach: { x: 1.1, y: 1, z: 1, until: 5 } } as unknown as PlayerState;
    expect(pressedBy([p], at, 4)).toBe(true);
    expect(pressedBy([p], at, 6)).toBe(false);
    expect(pressedBy([{ ...p, reach: undefined, holding: 'b' } as PlayerState], at, 6, 'b')).toBe(true);
    expect(pressedBy([{ ...p, reach: { x: 3, y: 1, z: 1, until: 9 } } as PlayerState], at, 4)).toBe(false);
  });
});

describe('key-cutter trail', () => {
  it('each stage mills exactly one more tooth to its own depth', () => {
    expect(keyBitHeights(0)).toEqual([1, 1, 1, 1, 1]);
    for (let k = 1; k <= 5; k++) {
      const prev = keyBitHeights(k - 1),
        cur = keyBitHeights(k);
      expect(cur.filter((h, i) => h !== prev[i])).toHaveLength(1);
      expect(cur[k - 1]).toBeLessThan(1);
    }
    expect(new Set(keyBitHeights(5)).size).toBe(5);
  });
  it.each(['hub', 'red-tower'])('%s booths face their eject point and arrows point down the trail to the lock', (id) => {
    const g = rt(id).geom;
    const lock = g.interactables.find((it) => it.id === (id === 'hub' ? 'hub:lock' : 'tower:map-lock'))!;
    for (let k = 0; k < 5; k++) {
      const p = g.points[`cutter${k}`],
        out = g.points[`cutterOut${k}`],
        next = k < 4 ? g.points[`cutter${k + 1}`] : lock;
      const yaw = facingYaw(p, out);
      const front = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      expect(front.x).toBeCloseTo((out.x - p.x) / Math.hypot(out.x - p.x, out.z - p.z), 6);
      // The arrow lives inside the booth group: local yaw = heading - booth yaw.
      const arrow = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw + (headingTo(p, next) - yaw));
      const d = new THREE.Vector3(next.x - p.x, 0, next.z - p.z).normalize();
      expect(arrow.dot(d)).toBeCloseTo(1, 6);
    }
  });
});

describe('Red Tower staircase', () => {
  const g = rt('red-tower').geom;
  const stairs = towerStairs();
  const ramps = g.solids.filter((s): s is RampSolid => s.kind === 'ramp' && !!s.id?.startsWith('tower:step:'));
  it('every visual tread sits within half a riser of the shared walking surface', () => {
    const f = g.frame;
    for (const t of helixTreads(stairs, 2)) {
      const x = f.x + Math.cos(t.a) * 8.2,
        z = f.z + Math.sin(t.a) * 8.2;
      // The ramp of this turn (the flight above is a full storey higher).
      const gap = Math.min(...ramps.map((r) => solidTopAt(r, x, z)).filter((v): v is number => v !== null).map((v) => Math.abs(f.y + t.top - v)));
      expect(gap).toBeLessThan(0.08);
    }
  });
  it('body-only rails line both edges without crowding the walking line or the roof landing', () => {
    const rails = g.solids.filter((s) => s.id?.startsWith('tower:rail:'));
    expect(rails.every((r) => r.charactersOnly)).toBe(true);
    expect(rails.filter((r) => r.id!.includes(':out:'))).toHaveLength(stairs.length - 1 - STAIR_RAILS.outerFrom);
    expect(rails.filter((r) => r.id!.includes(':in:'))).toHaveLength(STAIR_RAILS.innerTo - STAIR_RAILS.innerFrom);
    // The walking line (radius 8.2) keeps a body's clearance from both rails.
    expect(STAIR_RAILS.outerR - 0.05 - 8.2).toBeGreaterThan(BODY_RADIUS);
    expect(8.2 - STAIR_RAILS.innerR - 0.05).toBeGreaterThan(BODY_RADIUS);
    // The last stretch is open on the inside so walkers can step onto the roof landing.
    expect(stairs.length - 1 - STAIR_RAILS.innerTo).toBeGreaterThanOrEqual(4);
    expect(TOWER.h).toBe(stairs[stairs.length - 1].y);
  });
});

describe('gear kiosk and Map Room', () => {
  const g = rt('red-tower').geom;
  it('the drum leaves its doorway exactly where the shared wall solids leave theirs', () => {
    const open = kioskOpening();
    const { thetaStart, thetaLength } = drumArc(open, KIOSK.openArc);
    const geo = new THREE.CylinderGeometry(KIOSK.wallR, KIOSK.wallR, 1, 64, 1, true, thetaStart, thetaLength);
    const pos = geo.attributes.position;
    let sx = 0,
      sz = 0;
    for (let i = 0; i < pos.count; i++) (sx += pos.getX(i)), (sz += pos.getZ(i));
    // The wall's mass sits opposite the doorway.
    expect((sx * Math.cos(open) + sz * Math.sin(open)) / pos.count).toBeLessThan(-0.5);
    const f = g.frame;
    for (const w of g.solids.filter((s) => s.id?.startsWith('tower:kiosk:wall:'))) {
      const a = Math.atan2(w.z - (f.z + KIOSK.z), w.x - (f.x + KIOSK.x));
      const theta = Math.PI / 2 - a;
      const rel = (((theta - thetaStart) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      expect(rel).toBeLessThan(thetaLength);
    }
  });
  it('gear rests on the kiosk counter and no billboard post stands inside the kiosk', () => {
    const k = g.points.kiosk;
    for (const kind of ['backpack', 'belt'] as const) {
      const it = [...sim.items.values()].find((i) => i.kind === kind)!;
      const radius = kind === 'backpack' ? 0.3 : 0.25;
      expect(it.y - radius).toBeCloseTo(k.y + KIOSK.counterTop, 5);
    }
    for (const b of BILLBOARDS) {
      const yaw = Math.atan2(b.faceX - b.x, b.faceZ - b.z);
      for (const sx of [-1, 1]) {
        const px = b.x + sx * BILLBOARD.postX * Math.cos(yaw),
          pz = b.z - sx * BILLBOARD.postX * Math.sin(yaw);
        expect(Math.hypot(px - k.x, pz - k.z)).toBeGreaterThan(KIOSK.r + 0.5);
      }
    }
  });
  it('the paper map and compass rest on the diorama table, off the miniature relief', () => {
    const f = g.frame;
    for (const kind of ['map', 'compass'] as const) {
      const it = [...sim.items.values()].find((i) => i.kind === kind)!;
      const radius = kind === 'map' ? 0.25 : 0.15;
      expect(it.y - radius - f.y).toBeCloseTo(1, 5);
      expect(Math.abs(it.x - f.x - TOWER.mapX)).toBeGreaterThan(1.15 + radius);
      expect(Math.abs(it.x - f.x - TOWER.mapX)).toBeLessThan(2 - radius);
    }
  });
});

describe('diegetic signage', () => {
  it('no puzzle, world, item or character view floats text in the scene', () => {
    const root = join(__dirname, '../src');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.tsx')) files.push(p);
      }
    };
    for (const d of ['puzzles', 'world', 'items', 'character', 'fx']) walk(join(root, d));
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/@react-three\/drei/);
      expect(src, f).not.toMatch(/<(Text|Text3D|Html)[\s/>]/);
    }
  });
});

describe('encyclopedia puzzles (10-20)', () => {
  it('every shared puzzle plugin has a registered client view', async () => {
    const { PUZZLES } = await import('@bigwalk/shared');
    const registry = readFileSync(join(__dirname, '../src/puzzles/registry.ts'), 'utf8');
    for (const p of PUZZLES) expect(registry.includes(`'${p.id}'`) || new RegExp(`\\b${p.id}:`).test(registry), p.id).toBe(true);
  });
  it('there is one looping melody per speaker, and every note ends inside its loop', async () => {
    const { MELODIES: SHARED } = await import('@bigwalk/shared');
    const { MELODIES } = await import('../src/fx/melodies');
    expect(MELODIES).toHaveLength(SHARED);
    expect(new Set(MELODIES.map((m) => m.name)).size).toBe(MELODIES.length);
    for (const m of MELODIES) for (const n of m.notes) expect(n.at + n.dur).toBeLessThanOrEqual(m.length + 1e-9);
  });
  it('new doors that seal soundproof rooms have hangings and slide into solid wall', () => {
    for (const id of ['p10:door-a', 'p12:door', 'p13:door:k-solid', 'p13:door:b-solid', 'p19:door:a-solid', 'p19:door:b-solid', 'p17:gate', 'p17:exit'])
      expect(DOOR_HANGING[id], id).toBeDefined();
    expect(DOOR_HANGING['p10:glass'].motion).toBe('drop');
  });
});
