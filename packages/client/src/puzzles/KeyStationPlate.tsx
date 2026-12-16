import type { HubState, ItemState, PuzzleRuntime, RedTowerState } from '@bigwalk/shared';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { readableInk } from '../world/materials';

type Station = HubState | RedTowerState;

/** Where the site's blank or key is now. Restored saves put a loose key at the yard/base spawn, not
 * back in the tray or on the roof, so the plate has to say where to fetch it from. */
export type KeyLocation = 'tray' | 'roof' | 'yard' | 'base' | 'held' | 'cutter' | null;
const KEY_LOCATIONS: KeyLocation[] = [null, 'tray', 'roof', 'yard', 'base', 'held', 'cutter'];

/** Show what is left to do, including the part after the last gourd. The
 * mechanism can be inspected from either end of a trip with the blank.
 * Without `keyWhere` the wording is the location-agnostic original; `null` means the lookup ran and the
 * blank is somewhere other than its issue point, yard or base. */
export function keyStationStep(s: Station, keyWhere?: KeyLocation) {
  const map = 'mapUnlocked' in s;
  if (map ? s.mapUnlocked : s.unlocked) return map ? 'Map Room open' : s.bridge >= 1 ? 'Bridge down' : 'Lowering bridge';
  if (!s.blankIssued) return map ? 'Fill roof pots' : 'Fill the pots';
  const stage = s.chain.stage;
  if (stage === 5) {
    if (keyWhere === 'yard') return 'Yard → bridge lock';
    if (keyWhere === 'base') return 'Base → map lock';
    return map ? 'Unlock map room' : 'Unlock bridge';
  }
  if (s.chain.millStart !== null) return 'Cutting…';
  const start = map ? 'Roof to cutter 1' : 'Tray to cutter 1';
  if (keyWhere === undefined) return stage === 0 ? start : 'Next cutter ' + (stage + 1);
  const next = stage + 1;
  if (keyWhere === 'held') return 'Take to cutter ' + next;
  if (stage === 0) {
    if (keyWhere === 'yard') return 'Yard to cutter 1';
    if (keyWhere === 'base') return 'Base to cutter 1';
    if (keyWhere === 'tray') return 'Tray to cutter 1';
    if (keyWhere === 'roof') return 'Roof to cutter 1';
    // Looked up and found somewhere else (dropped on the path, kicked away): never claim it is still
    // waiting in the tray or on the roof.
    if (keyWhere === null) return 'Bring blank to cutter 1';
    return start;
  }
  if (keyWhere === 'yard') return 'Yard → cutter ' + next;
  if (keyWhere === 'base') return 'Base → cutter ' + next;
  return 'Next cutter ' + next;
}

/** Horizontal radius around the issue point (lighthouse tray / tower roof chute) that counts as "still there". */
const ISSUE_R = 2.5;
/** Radius around the yard/base spawn that a restored key comes back to (or a player dropped it near). */
const HOME_R = 6;

/** Find this site's blank or key and describe where it is. Pure: reads items and geometry only. */
export function locateStationKey(items: Iterable<ItemState>, owner: 'hub' | 'red-tower', rt: PuzzleRuntime): KeyLocation {
  for (const it of items) {
    if (it.owner !== owner || (it.kind !== 'keyBlank' && it.kind !== 'key')) continue;
    if (it.carriedBy || it.stowed) return 'held';
    if (it.socket) return it.socket.includes('cutter') ? 'cutter' : null;
    const issue = owner === 'hub' ? rt.geom.points.chute : rt.geom.dispense;
    if (issue && Math.hypot(it.x - issue.x, it.z - issue.z) <= ISSUE_R && Math.abs(it.y - issue.y) <= 2)
      return owner === 'hub' ? 'tray' : 'roof';
    const home = rt.geom.spawns[0];
    if (home && Math.hypot(it.x - home.x, it.z - home.z) <= HOME_R && Math.abs(it.y - home.y) <= 3)
      return owner === 'hub' ? 'yard' : 'base';
    // Just ejected from a cutter, or dropped on the path: the generic wording is the accurate one.
    return null;
  }
  return null;
}

function paint(c: CanvasRenderingContext2D, s: Station, count: number, keyWhere?: KeyLocation) {
  const map = 'mapUnlocked' in s;
  const open = map ? s.mapUnlocked : s.unlocked;
  const base = map ? '#591e28' : '#0d3553';
  const paper = '#fff0c7';
  const gold = '#ffc856';
  const fruit = map ? '#ff6a4b' : '#85ed75';
  c.fillStyle = base;
  c.fillRect(0, 0, 512, 512);
  c.strokeStyle = paper;
  c.lineWidth = 6;
  c.strokeRect(12, 12, 488, 488);
  c.textAlign = 'center';
  c.lineJoin = 'round';
  function text(label: string, size: number, y: number, color = paper) {
    c.fillStyle = color;
    c.font = '900 ' + size + 'px Arial, sans-serif';
    c.fillText(label, 256, y, 444);
  }
  text(map ? 'MAP KEY' : 'BRIDGE KEY', 67, 87);
  // Outlined gourds become solid as the corresponding pots fill.
  const n = s.pots.length;
  for (let i = 0; i < n; i++) {
    const x = 256 + (i - (n - 1) / 2) * (424 / n);
    c.beginPath();
    c.moveTo(x, 132); c.quadraticCurveTo(x - 3, 114, x + 13, 112);
    c.strokeStyle = fruit;
    c.lineWidth = 8;
    c.stroke();
    c.beginPath();
    c.moveTo(x, 130);
    c.bezierCurveTo(x - 19, 130, x - 14, 144, x - 25, 151);
    c.bezierCurveTo(x - 45, 175, x - 21, 191, x, 191);
    c.bezierCurveTo(x + 21, 191, x + 45, 175, x + 25, 151);
    c.bezierCurveTo(x + 14, 144, x + 19, 130, x, 130);
    c.closePath();
    c.lineWidth = 5;
    if (s.pots[i] || open) { c.fillStyle = fruit; c.fill(); }
    c.stroke();
  }
  text((open ? n : count) + ' / ' + n + (map ? ' RED' : ' GREEN'), 48, 253, fruit);
  text(keyStationStep(s, keyWhere), 58, 324);
  // Five teeth on a physical brass key. A lit tooth is a finished cut.
  c.strokeStyle = gold;
  c.lineWidth = 15;
  c.beginPath(); c.arc(93, 391, 38, 0, 2 * Math.PI); c.stroke();
  c.fillStyle = gold;
  c.fillRect(130, 379, 324, 21);
  for (let i = 0; i < 5; i++) {
    c.fillStyle = open || i < s.chain.stage ? gold : '#77654a';
    c.fillRect(170 + 59 * i, 399, 33, 28);
  }
  text(open ? 'UNLOCKED' : (s.chain.stage + ' / 5 CUTS'), 42, 475, gold);
  for (const x of [32, 480]) for (const y of [32, 480]) {
    c.fillStyle = '#c6b692';
    c.beginPath(); c.arc(x, y, 7, 0, 2 * Math.PI); c.fill();
  }
}

/** One emissive enamel face per site. Repaint on a state change only. */
export function KeyStationPlate({ state, at, width, keyWhere }: {
  state: () => Station; at: [number, number, number]; width: number;
  /** Live location of the site's blank/key; omitted keeps the location-agnostic wording. */
  keyWhere?: () => KeyLocation;
}) {
  const face = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    const material = readableInk(texture);
    return { material, texture, ctx, last: -1 };
  }, []);
  useFrame(() => {
    const s = state();
    let filled = 0, count = 0;
    for (let i = 0; i < s.pots.length; i++) if (s.pots[i]) { filled |= 1 << i; count++; }
    const done = 'mapUnlocked' in s ? s.mapUnlocked : s.unlocked;
    const where = keyWhere ? keyWhere() : undefined;
    const key = (where === undefined ? 0 : (KEY_LOCATIONS.indexOf(where) + 1) << 12) | filled | (s.chain.stage << 5) | (s.blankIssued ? 256 : 0) |
      (s.chain.millStart !== null ? 512 : 0) | (done ? 1024 : 0) | ('bridge' in s && s.bridge >= 1 ? 2048 : 0);
    if (face.last === key) return;
    face.last = key;
    paint(face.ctx, s, count, where);
    face.texture.needsUpdate = true;
  });
  useEffect(() => () => { face.texture.dispose(); face.material.dispose(); }, [face]);
  return (
    <mesh name="Key station plate" position={at} material={face.material}>
      <planeGeometry args={[width, width]} />
    </mesh>
  );
}
