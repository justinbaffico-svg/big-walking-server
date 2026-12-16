import { postureDrop } from './arms';
import { aimVector } from '../math/movement';
import type { Vec3 } from '../math/vec';
import { HAND_HEIGHT, REACH_DOWN, REACH_HORIZONTAL, REACH_UP, type ItemKind, type ItemState, type PlayerState } from '../protocol';
import type { Interactable } from '../puzzle-api';

export const EYE_HEIGHT = 2.0;

export function canOperateHold(it: Interactable, carried?: ItemKind): boolean {
  return !carried || (it.kind === 'hold' && !!it.allowWalkie && carried === 'walkie');
}

export function canReach(p: PlayerState, x: number, y: number, z: number, extra = 0): boolean {
  const radius = REACH_HORIZONTAL + extra;
  const dx = x - p.x, dz = z - p.z;
  if (radius < 0 || dx * dx + dz * dz > radius * radius) return false;
  return y <= p.y + REACH_UP + 0.12 - postureDrop(p) && y >= p.y - REACH_DOWN;
}

/** Two players can pass an item if their reach envelopes overlap (lets the ground crew hand things up a stack). */
export function canHandOver(a: PlayerState, b: PlayerState): boolean {
  const h = Math.hypot(a.x - b.x, a.z - b.z);
  if (h > 2.4) return false;
  const aLo = a.y - REACH_DOWN;
  const aHi = a.y + REACH_UP;
  const bLo = b.y - REACH_DOWN;
  const bHi = b.y + REACH_UP;
  return aLo <= bHi && bLo <= aHi;
}

export function handsPos(p: PlayerState): Vec3 {
  const fx = -Math.sin(p.yaw);
  const fz = -Math.cos(p.yaw);
  return { x: p.x + fx * 0.55, y: p.y + HAND_HEIGHT - postureDrop(p), z: p.z + fz * 0.55 };
}

export function eyePos(p: PlayerState): Vec3 {
  return { x: p.x, y: p.y + EYE_HEIGHT - postureDrop(p), z: p.z };
}

export interface FocusTarget {
  id: string;
  kind: 'interactable' | 'item' | 'player';
  x: number;
  y: number;
  z: number;
  verb: string;
  interactKind?: Interactable['kind'];
  /** Show a prerequisite in place of an action glyph. */
  hint?: string;
}

export interface FocusWorld {
  players: Map<string, PlayerState>;
  items: Map<string, ItemState>;
  allInteractables(): readonly Interactable[];
  socketOccupant(socketId: string): ItemState | undefined;
  canTouch?(p: PlayerState, at: Vec3, endClearance?: number): boolean;
}

function placementHint(
  rule: NonNullable<Interactable['placement']>, item: ItemState, player: PlayerState, world: FocusWorld,
): string | undefined {
  if ((rule.color && item.color !== rule.color) || (rule.owner && item.owner !== rule.owner)) return rule.mismatch;
  if (rule.hold) {
    for (const helper of world.players.values()) {
      if (helper.id !== player.id && helper.holding === rule.hold && !helper.carrying) return undefined;
    }
    return 'A teammate must hold the button';
  }
}

/** Aim at the hands, but require an open path between the two bodies.
 * An outstretched hand can protrude through the far side of a window. */
export function canTransferTo(world: FocusWorld, from: PlayerState, to: PlayerState, kind: ItemKind, mode: 'fit' | 'carry' = 'fit'): boolean {
  if (from.id === to.id || !canHandOver(from, to)) return false;
  const fitting = mode === 'fit' && (kind === 'backpack' || kind === 'belt');
  if (fitting ? to[kind] : to.carrying) return false;
  return !world.canTouch || world.canTouch(from, { x: to.x, y: handsPos(to).y, z: to.z }, 0);
}

/** Worn on the head; cannot be stowed or taken by a teammate. */
export function isWorn(kind: ItemKind): boolean {
  return kind === 'goldenHead';
}

export function takeableFrom(world: FocusWorld, from: PlayerState, to: PlayerState): ItemState | undefined {
  const item = from.carrying ? world.items.get(from.carrying) : undefined;
  if (item?.carriedBy === from.id && !isWorn(item.kind) && canTransferTo(world, from, to, item.kind, 'carry')) return item;
}

const DEFAULT_VERB: Record<Interactable['kind'], string> = {
  button: 'Press',
  hold: 'Hold',
  crank: 'Crank',
  socket: 'Place',
  dial: 'Turn',
  lever: 'Pull',
  scope: 'Look',
  box: 'Open',
  talk: 'Talk',
};

const ITEM_VERB: Record<ItemKind, string> = {
  gourd: 'Pick up gourd',
  tablet: 'Pick up tablet',
  bulb: 'Pick up bulb',
  keyBlank: 'Pick up key blank',
  key: 'Pick up key',
  timer: 'Pick up ticking timer',
  walkie: 'Pick up walkie-talkie',
  backpack: 'Pick up backpack', belt: 'Pick up hip belt', map: 'Pick up paper map', compass: 'Pick up compass',
  heavyBall: 'Lift heavy ball', goldenHead: 'Put on the Golden Head', kettle: 'Pick up tea kettle', speaker: 'Pick up speaker',
};

export interface FocusOptions {
  /** Ignore the player's own reach (used for pointing out things to companion bots). */
  ignoreReach?: boolean;
  maxDist?: number;
  /**
   * Scanning for a companion-bot order: what the player holds does not matter (the bot does the work), so
   * cranks, holds and loose items stay eligible even while the player carries a walkie or a gourd.
   */
  forBotOrder?: boolean;
}

/** What a player is looking at and can use right now. Shared by the HUD prompt and server validation. */
export function findFocus(world: FocusWorld, playerId: string, opts: FocusOptions = {}): FocusTarget | null {
  const p = world.players.get(playerId);
  if (!p) return null;
  const carried = p.carrying && !opts.forBotOrder ? world.items.get(p.carrying) : undefined;
  const eye = eyePos(p);
  const aim = aimVector(p.yaw, p.pitch);
  let best: FocusTarget | null = null;
  let bestScore = Infinity;

  const consider = (t: FocusTarget, bias = 0) => {
    const vx = t.x - eye.x;
    const vy = t.y - eye.y;
    const vz = t.z - eye.z;
    const d = Math.hypot(vx, vy, vz) || 1e-3;
    if (opts.maxDist !== undefined && d > opts.maxDist) return;
    const cos = (vx * aim.x + vy * aim.y + vz * aim.z) / d;
    const angle = Math.acos(Math.max(-1, Math.min(1, cos)));
    const limit = t.kind === 'player' ? 0.7 : opts.ignoreReach ? Math.max(0.08, Math.min(0.6, 1.2 / d)) : d < 1.6 ? 1.0 : 0.6;
    if (angle > limit) return;
    const score = angle + d * 0.08 + bias;
    if (score < bestScore) {
      if (t.kind !== 'player' && !opts.ignoreReach && world.canTouch && !world.canTouch(p, t, t.kind === 'item' ? 0 : 0.35)) return;
      bestScore = score;
      best = t;
    }
  };

  for (const it of world.allInteractables()) {
    if (it.enabled === false) continue;
    // The island has hundreds of controls. Test reach before looking up
    // occupied sockets or allocating a prompt for a remote puzzle.
    if (!opts.ignoreReach && !canReach(p, it.x, it.y, it.z, it.reach)) continue;
    if (it.kind === 'socket') {
      const occupant = world.socketOccupant(it.id);
      if (carried) {
        if (occupant || !it.accepts?.includes(carried.kind)) continue;
      } else if (!occupant) continue;
      const verb = carried ? it.verb ?? 'Place' : 'Take';
      const hint = carried && it.placement ? placementHint(it.placement, carried, p, world) : undefined;
      consider({ id: it.id, kind: 'interactable', interactKind: it.kind, x: it.x, y: it.y, z: it.z, verb, hint });
      continue;
    }
    if ((it.kind === 'hold' || it.kind === 'crank') && !canOperateHold(it, carried?.kind)) continue;
    consider({ id: it.id, kind: 'interactable', interactKind: it.kind, x: it.x, y: it.y, z: it.z, verb: it.verb ?? DEFAULT_VERB[it.kind] });
  }

  if (!carried) {
    for (const item of world.items.values()) {
      if (item.carriedBy || item.socket) continue;
      if (!opts.ignoreReach && !canReach(p, item.x, item.y, item.z, 0.3)) continue;
      const speed = item.resting ? 0 : Math.hypot(item.vx, item.vy, item.vz);
      if (speed > 3 || (item.kind === 'heavyBall' && speed > 0.3)) continue;
      consider({ id: `item:${item.id}`, kind: 'item', x: item.x, y: item.y, z: item.z, verb: ITEM_VERB[item.kind] });
    }
  }
  if (!opts.forBotOrder) {
    for (const q of world.players.values()) {
      if (carried ? !canTransferTo(world, p, q, carried.kind) : !takeableFrom(world, q, p)) continue;
      const hp = handsPos(q);
      const verb = !carried ? 'Take from teammate' : carried.kind === 'backpack' || carried.kind === 'belt' ? 'Strap onto teammate' : 'Hand over';
      consider({ id: `${carried ? 'player' : 'take'}:${q.id}`, kind: 'player', ...hp, verb }, 0.05);
    }
  }
  return best;
}
