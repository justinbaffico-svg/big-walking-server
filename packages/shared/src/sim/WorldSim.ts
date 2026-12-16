import { aimVector } from '../math/movement';
import { mulberry32 } from '../math/noise';
import { clamp, type Vec3 } from '../math/vec';
import {
  HAND_HEIGHT,
  PALETTES,
  REACH_DOWN,
  REACH_UP,
  STACK_HEIGHT,
  type FlareState,
  type ItemState,
  type PlayerState,
  type SfxName,
  type SimAction,
  type SimEvent,
  type TransformMsg,
  type WorldSnapshot,
} from '../protocol';
import type {
  Interactable,
  InteractEvent,
  PuzzleCtx,
  PuzzleGeometry,
  PuzzlePlugin,
} from '../puzzle-api';
import { getAnchorDef, anchorFrame, terrainHeight, DEEP_WATER } from '../world/terrain';
import { BEACH_LANES, SPAWN } from '../world/anchors';
import {
  PhysicsWorld,
  SPRINT_SPEED,
  WALK_SPEED,
  BODY_RADIUS,
  BODY_HEIGHT,
  FALL_KNOCK_DROP,
  isSteep,
  stepCharacter,
} from '../world/physics';
import { scatterSolids } from '../world/scatter';
import { landmarkSolids } from '../world/landmarks';
import {
  canTransferTo,
  canOperateHold,
  canReach,
  findFocus,
  handsPos,
  isWorn,
  takeableFrom,
  type FocusWorld,
} from './interaction';
import { ARM_POSES, oneHanded, postureDrop } from './arms';
import { CompanionBrains, type BotIntent } from './bots';
import { inVolume } from '../puzzles/mechanics';
import { unrotateY } from '../math/vec';
import { validateIslandSave, type CheckpointOrigin, type IslandSave } from '../island-save';
import { DAY_CYCLE_SECONDS, dayPhase } from '../dayCycle';

export interface WorldSimOptions {
  plugins: PuzzlePlugin[];
  seed?: number;
  scatter?: boolean;
  /** When true the sim only mirrors snapshots (networked client); puzzles do not tick. */
  mirror?: boolean;
}

export interface PuzzleRuntime {
  plugin: PuzzlePlugin;
  geom: PuzzleGeometry;
  state: any;
  solved: boolean;
  solvedAt: number | null;
  rewardItemId: string | null;
}

export interface MoveIntent {
  moveX: number;
  moveZ: number;
  sprint?: boolean;
  jump?: boolean;
}

const CARRY: Record<
  ItemState['kind'],
  { fwd: number; up: number; side?: number }
> = {
  // Low enough that the spout stays below the first-person reticle (spout tip ≈ 1.89 m < 1.98 m eye).
  gourd: { fwd: 1.25, up: 1.18 },
  tablet: { fwd: 0.95, up: 1.58 },
  bulb: { fwd: 0.95, up: 1.55 },
  keyBlank: { fwd: 0.85, up: 1.52, side: 0.25 },
  key: { fwd: 0.85, up: 1.52, side: 0.25 },
  timer: { fwd: 0.98, up: 1.52 },
  // Keep the tuning display above the bottom edge at the standard first-person FOV.
  walkie: { fwd: 0.85, up: 1.68, side: 0.28 },
  backpack: { fwd: 1, up: 1.3 },
  belt: { fwd: 0.9, up: 1.3 },
  map: { fwd: 0.9, up: 1.5 },
  compass: { fwd: 0.85, up: 1.5 },
  heavyBall: { fwd: 0.95, up: 1.2 },
  // Worn rather than held: the anchor below replaces this with the head centre.
  goldenHead: { fwd: 0, up: 1.95 },
  kettle: { fwd: 0.85, up: 1.35, side: 0.22 },
  speaker: { fwd: 0.85, up: 1.42, side: 0.22 },
};

/** Items too heavy to walk with: the carrier can only turn, pass or drop them. */
export function isHeavy(kind: ItemState['kind']): boolean {
  return kind === 'heavyBall';
}
export { isWorn } from './interaction';

/** Proximity voice falloff shared by the voice client and bot "hearing": full to 6 m, silent at 30 m. */
export function proximityFalloff(distance: number): number {
  const k = Math.min(1, Math.max(0, (distance - 6) / 24));
  return (1 - k) * (1 - k);
}

/** One carry anchor for pickup, rendering, drop and throw, independent of camera mode. */
export function itemCarryPosition(item: ItemState, p: PlayerState): Vec3 {
  if (item.stowed) {
    const back = item.stowed === 'back';
    return {
      x:
        p.x +
        Math.sin(p.yaw) * (back ? 0.6 : 0) +
        Math.cos(p.yaw) * (back ? 0 : 0.6),
      y: p.y + (back ? 1.35 : 0.9),
      z:
        p.z +
        Math.cos(p.yaw) * (back ? 0.6 : 0) -
        Math.sin(p.yaw) * (back ? 0 : 0.6),
    };
  }
  if (isWorn(item.kind))
    return {
      x: p.x,
      y: p.y + 1.95 - postureDrop(p) - (p.ridingOn ? 0.16 : 0),
      z: p.z,
    };
  const c =
    item.kind === 'walkie' && p.talking
      ? { fwd: 0.65, up: 1.78, side: 0.25 }
      : CARRY[item.kind];
  const right = p.rightArm ?? 'down';
  const single = oneHanded(item.kind);
  const lift = clamp(p.carryLift ?? 0, 0, 1);
  const pitch = clamp(p.pitch, -0.65, 0.65);
  let forward = c.fwd * Math.cos(pitch) - (c.up - 1.45) * Math.sin(pitch);
  let up = 1.45 + c.fwd * Math.sin(pitch) + (c.up - 1.45) * Math.cos(pitch);
  let side = c.side ?? 0;
  if (single) {
    const point = clamp(p.carryPoint ?? (right === 'point' ? 1 : 0), 0, 1);
    const lateral = clamp(p.carrySide ?? (right === 'side' ? 1 : 0), 0, 1);
    forward += (1.12 * Math.cos(pitch) - forward) * point;
    up += (1.52 + Math.sin(pitch) * 1.1 - up) * point;
    forward *= 1 - lateral;
    up += (1.52 - up) * lateral;
    side += (1.18 - side) * lateral;
  }
  // The overhead anchor is vertical, independent of where the head is looking.
  forward += (0.42 - forward) * lift;
  up += (2.75 - up) * lift;
  return {
    x: p.x - Math.sin(p.yaw) * forward + Math.cos(p.yaw) * side,
    y:
      p.y +
      Math.max(
        ITEM_RADIUS[item.kind] + 0.12,
        up - postureDrop(p) - (p.ridingOn ? 0.16 : 0),
      ),
    z: p.z - Math.cos(p.yaw) * forward - Math.sin(p.yaw) * side,
  };
}

interface FootMotion {
  playerId: string;
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  speed: number;
}

export const ITEM_RADIUS: Record<ItemState['kind'], number> = {
  gourd: 0.44,
  tablet: 0.34,
  bulb: 0.26,
  keyBlank: 0.15,
  key: 0.15,
  timer: 0.3,
  walkie: 0.22,
  backpack: 0.3,
  belt: 0.25,
  map: 0.25,
  compass: 0.15,
  heavyBall: 0.5,
  goldenHead: 0.42,
  kettle: 0.24,
  speaker: 0.24,
};

const ROUND_PHYSICS = { restitution: 0.36, wallRestitution: 0.42, groundDrag: 0.90, rollSlope: 0.29, slopeAccel: 10 } as const;
const RIGID_PHYSICS = { restitution: 0.24, wallRestitution: 0.30, groundDrag: 0.80, rollSlope: 0.49, slopeAccel: 13 } as const;
export const ITEM_PHYSICS = {
  gourd: ROUND_PHYSICS,
  bulb: ROUND_PHYSICS,
  timer: ROUND_PHYSICS,
  heavyBall: { restitution: 0.10, wallRestitution: 0.18, groundDrag: 0.95, rollSlope: 0.03, slopeAccel: 11 },
  walkie: RIGID_PHYSICS,
  tablet: RIGID_PHYSICS,
  kettle: RIGID_PHYSICS,
  speaker: RIGID_PHYSICS,
  backpack: RIGID_PHYSICS,
  belt: RIGID_PHYSICS,
  map: RIGID_PHYSICS,
  compass: RIGID_PHYSICS,
  key: RIGID_PHYSICS,
  keyBlank: RIGID_PHYSICS,
  goldenHead: RIGID_PHYSICS,
} as const satisfies Record<ItemState['kind'], Record<keyof typeof ROUND_PHYSICS, number>>;

function ricochet(item: ItemState, nx: number, nz: number): void {
  const length = Math.hypot(nx, nz);
  if (length < 1e-6) return;
  nx /= length;
  nz /= length;
  const inward = item.vx * nx + item.vz * nz;
  if (inward >= 0) return;
  const bounce = inward * ITEM_PHYSICS[item.kind].wallRestitution;
  item.vx = (item.vx - inward * nx) * 0.78 - bounce * nx;
  item.vz = (item.vz - inward * nz) * 0.78 - bounce * nz;
}

/** A heavy ball on the move cannot be picked up. */
export function rollingHeavy(item: ItemState): boolean {
  return isHeavy(item.kind) && Math.hypot(item.vx, item.vy, item.vz) > 0.3;
}

/** A loose item that keeps moving, or settles somewhere nobody can stand and reach it, goes home after this. */
export const LOST_ITEM_TIMEOUT = 30;
/** Grounded on too-steep ground this long (a crevice or a cliff foot at the waterline) puts you back on firm ground. */
export const STEEP_RESCUE_AFTER = 4;
const STUMBLE_SECONDS = 0.65;
const STUMBLE_JUMP_LOCK = 0.4;
const DROP_MOTION_MAX_AGE = 0.2;

function jumpLocked(p: PlayerState, time: number): boolean {
  return p.stumbleUntil !== undefined && time < p.stumbleUntil - (STUMBLE_SECONDS - STUMBLE_JUMP_LOCK);
}

/** Per-player footing memory for falls and steep-ground rescue (not replicated). */
interface Footing {
  /** Highest point since the last firm footing. */
  top: number;
  tp: number;
  /** The current airborne spell started with a stack dismount: it never counts as a fall. */
  exempt: boolean;
  /** This fall has already shaken the held object loose (sliding down a face counts once). */
  knocked: boolean;
  steepFor: number;
  safe: Vec3 | null;
}

/** Fast-moving items can be caught (by being in their path) but not grabbed. */
export function isFlying(item: ItemState): boolean {
  return !item.resting && Math.hypot(item.vx, item.vy, item.vz) > 3;
}

export class WorldSim implements FocusWorld {
  time = 0;
  /** Stable during a live room; paired with simulation time to derive the shared day. */
  dayOffset = 0;
  checkpoint?: CheckpointOrigin;
  readonly players = new Map<string, PlayerState>();
  readonly items = new Map<string, ItemState>();
  flares: FlareState[] = [];
  readonly physics = new PhysicsWorld();
  readonly puzzles = new Map<string, PuzzleRuntime>();
  readonly companions = new CompanionBrains(this);
  readonly mirror: boolean;
  private events: SimEvent[] = [];
  /** Build order breaks focus ties. Puzzles update these same control objects in place. */
  private readonly controls: Interactable[] = [];
  private interactIndex = new Map<
    string,
    { rt: PuzzleRuntime; it: Interactable }
  >();
  private nextId = 1;
  private rng: () => number;
  private saveSeed: number;
  private footMotions: FootMotion[] = [];
  private pendingKicks = new Map<
    string,
    { at: number; itemId: string | null; held: boolean }
  >();
  private standRequests = new Set<string>();
  private footing = new Map<string, Footing>();
  private recentMotion = new Map<string, { x: number; z: number; tp: number; at: number; vx: number; vz: number }>();
  /** Sim time a loose item started its current spell of motion. */
  private looseSince = new Map<string, number>();
  /** Sim time a resting item was found somewhere nobody can reach it. */
  private strandedSince = new Map<string, number>();
  /** Resting items whose spot has been judged (reachable or stranded) since they last moved. */
  private restChecked = new Set<string>();

  constructor(opts: WorldSimOptions) {
    this.rng = mulberry32(opts.seed ?? 7);
    this.saveSeed = (opts.seed ?? 7) >>> 0;
    this.mirror = !!opts.mirror;
    if (opts.scatter !== false)
      this.physics.add(...scatterSolids(), ...landmarkSolids());
    for (const plugin of opts.plugins) {
      const frame = anchorFrame(getAnchorDef(plugin.anchorId));
      const geom = plugin.build(frame);
      this.physics.add(...geom.solids, ...(geom.doors ?? []));
      const rt: PuzzleRuntime = {
        plugin,
        geom,
        state: null,
        solved: false,
        solvedAt: null,
        rewardItemId: null,
      };
      this.puzzles.set(plugin.id, rt);
      this.controls.push(...geom.interactables);
      for (const it of geom.interactables)
        this.interactIndex.set(it.id, { rt, it });
    }
    for (const rt of this.puzzles.values()) {
      rt.state = rt.plugin.createState(this.ctx(rt, 0));
      rt.plugin.syncGeometry?.(rt.state, rt.geom, this.time);
      if (this.checkpoint?.exploration) rt.plugin.openExploration?.(rt.state, rt.geom);
    }
  }

  // ---------------------------------------------------------------- players

  addPlayer(
    id: string,
    opts: {
      name?: string;
      isBot?: boolean;
      palette?: number;
      x?: number;
      z?: number;
      yaw?: number;
    } = {},
  ): PlayerState {
    const used = new Set([...this.players.values()].map((p) => p.palette));
    let palette = opts.palette ?? 0;
    if (opts.palette === undefined)
      while (used.has(palette) && palette < PALETTES.length - 1) palette++;
    const n = this.players.size;
    const origin = this.checkpoint?.spawn ?? SPAWN;
    const candidate = this.checkpoint && opts.x === undefined && opts.z === undefined
      ? this.safeTravelSpot(origin.x + (n % 2 ? 0.8 : -0.8), origin.z + Math.floor(n / 2) * 1.2)
        ?? this.safeTravelSpot(origin.x, origin.z) ?? this.safeTravelSpot(SPAWN.x, SPAWN.z)
      : null;
    // Reuse a vacated lane on rejoin. Crew size alone can put a new arrival
    // on top of a teammate after someone leaves out of order.
    const lane = !this.checkpoint && opts.x === undefined && opts.z === undefined
      ? BEACH_LANES.find((x, i) => !used.has(i) && ![...this.players.values()].some(p => Math.hypot(p.x - x, p.z - SPAWN.z) < BODY_RADIUS * 2))
      : undefined;
    const x = opts.x ?? candidate?.x ?? lane ?? origin.x + (n % 2 ? 1 : -1) * (1.5 + n);
    const z = opts.z ?? candidate?.z ?? (lane !== undefined ? SPAWN.z : origin.z + (n % 3) * 1.2);
    const p: PlayerState = {
      id,
      name: opts.name ?? id,
      palette,
      isBot: !!opts.isBot,
      x,
      y: candidate?.y ?? this.physics.groundAt(x, z, 999),
      z,
      vy: 0,
      grounded: true,
      yaw: opts.yaw ?? SPAWN.yaw,
      pitch: 0,
      speed: 0,
      pose: 'stand',
      leftArm: 'down',
      rightArm: 'down',
      carryLift: 0,
      carryPoint: 0,
      carrySide: 0,
      kickAt: -10,
      slideSpeed: 0,
      slipX: 0,
      slipZ: 0,
      brace: false,
      ridingOn: null,
      carrying: null,
      backpack: false,
      belt: false,
      backItem: null,
      hipItem: null,
      holding: null,
      pointing: false,
      zoom: false,
      signal: 0,
      signalUntil: 0,
      channel: 1,
      talking: false,
      jumpAt: -10,
      tp: 0,
    };
    this.players.set(id, p);
    return p;
  }

  removePlayer(id: string): void {
    const p = this.players.get(id);
    if (!p) return;
    this.stripItems(p, p);
    for (const q of this.players.values())
      if (q.ridingOn === id) this.dismount(q);
    this.footMotions = this.footMotions.filter((m) => m.playerId !== id);
    this.pendingKicks.delete(id);
    this.standRequests.delete(id);
    this.footing.delete(id);
    this.recentMotion.delete(id);
    this.players.delete(id);
    this.companions.remove(id);
  }

  /** Client-authoritative locomotion from a networked player. */
  setTransform(id: string, t: TransformMsg): void {
    const p = this.players.get(id);
    if (!p) return;
    if (![t.x, t.y, t.z, t.yaw, t.pitch, t.speed, t.vy].every(Number.isFinite)) return;
    p.yaw = t.yaw;
    p.pitch = t.pitch;
    // A transform sent before the client saw our last teleport (dismount, snap-back) describes a body
    // that no longer exists: it must not move the player or reset their fall tracking.
    if (t.tp !== undefined && t.tp !== p.tp) return;
    if (p.ridingOn) return;
    if (this.heavyAnchored(p)) {
      // Turning is fine; walking is not. A client far from here is snapped back.
      if (Math.hypot(t.x - p.x, t.y - p.y, t.z - p.z) > 0.01) p.tp++;
      p.speed = 0;
      this.recentMotion.delete(id);
      return;
    }
    const old = { x: p.x, y: p.y, z: p.z };
    const barriers = [...this.puzzles.values()].flatMap(
      (rt) => [...(rt.geom.doors ?? []), ...rt.geom.solids.filter((s) => s.guardTransforms)],
    );
    const crossedSeal = [...this.puzzles.values()].some((rt) => rt.geom.zones?.some((z) =>
      z.doorId && rt.geom.doors?.some((d) => d.id === z.doorId && d.enabled) &&
      inVolume(old, z) !== inVolume(t, z),
    ));
    if (
      crossedSeal || this.physics.segmentBlocked(
        { ...old, y: old.y + 1.1 },
        { x: t.x, y: t.y + 1.1, z: t.z },
        0,
        barriers,
        true,
      )
    ) {
      p.speed = 0;
      p.tp++;
      this.recentMotion.delete(id);
      return;
    }
    p.x = t.x;
    p.y = t.y;
    p.z = t.z;
    p.vy = t.vy;
    p.grounded = t.grounded;
    p.speed = t.speed;
    this.recordFootMotion(p, old);
    const dx = p.x - old.x,
      dz = p.z - old.z,
      d = Math.hypot(dx, dz);
    // A client-side jump across the map (its own steep-ground rescue) is a teleport, not a fall.
    if (d > 3) {
      this.recentMotion.delete(id);
      this.resetFooting(p);
    } else {
      // The accepted segment gives travel direction; the transform carries the client's frame speed.
      const inv = d > 1e-4 ? Math.max(0, p.speed) / d : 0;
      this.recordMotion(p, dx * inv, dz * inv);
      this.trackFooting(p, 0, dx * inv, dz * inv);
    }
  }

  riderOf(id: string): PlayerState | undefined {
    for (const q of this.players.values()) if (q.ridingOn === id) return q;
    return undefined;
  }

  stackBase(p: PlayerState): PlayerState {
    let cur = p;
    for (let i = 0; i < 8 && cur.ridingOn; i++) {
      const next = this.players.get(cur.ridingOn);
      if (!next) break;
      cur = next;
    }
    return cur;
  }

  stackTop(p: PlayerState): PlayerState {
    let cur = p;
    for (let i = 0; i < 8; i++) {
      const r = this.riderOf(cur.id);
      if (!r) break;
      cur = r;
    }
    return cur;
  }

  stackLevel(p: PlayerState): number {
    let level = 0;
    let cur = p;
    while (cur.ridingOn && level < 8) {
      const next = this.players.get(cur.ridingOn);
      if (!next) break;
      cur = next;
      level++;
    }
    return level;
  }

  /** Holding a heavy item (or carrying a rider who holds one) pins you to the spot. */
  heavyAnchored(p: PlayerState): boolean {
    for (let cur: PlayerState | undefined = p, i = 0; cur && i < 8; i++) {
      const item = cur.carrying ? this.items.get(cur.carrying) : undefined;
      if (item && isHeavy(item.kind)) return true;
      cur = this.riderOf(cur.id);
    }
    return false;
  }

  /** Locomotion for sim-driven characters (bots, offline local player). */
  movePlayer(id: string, intent: MoveIntent, dt: number): void {
    const p = this.players.get(id);
    if (!p) return;
    this.tryStand(p);
    const anchored = this.heavyAnchored(p);
    const recovery = Math.max(0, (p.stumbleUntil ?? this.time) - this.time);
    const jump = !!intent.jump && !jumpLocked(p, this.time);
    if (p.ridingOn) {
      this.recentMotion.delete(id);
      if (jump && !anchored) this.dismount(p);
      return;
    }
    const wants = Math.hypot(intent.moveX, intent.moveZ) > 0.05;
    if (p.pose === 'sit') {
      if (anchored) { p.speed = p.slideSpeed = 0; this.recentMotion.delete(id); return; }
      if (wants || jump) p.pose = 'stand';
      else {
        // Sample the collision surface, not just terrain, so ramps and rock slopes agree.
        const oldPosition={x:p.x,y:p.y,z:p.z};
        const eps = 0.3;
        const ground = (x: number, z: number) =>
          this.physics.groundAt(x, z, p.y + 0.15);
        const gx =
          (ground(p.x + eps, p.z) - ground(p.x - eps, p.z)) / (2 * eps);
        const gz =
          (ground(p.x, p.z + eps) - ground(p.x, p.z - eps)) / (2 * eps);
        const slope = Math.hypot(gx, gz);
        // Built edges give spurious gradients; natural ground slides you at any steepness.
        const natural = this.physics.supportAt(p.x, p.z, p.y).natural;
        if (p.grounded && slope > 0.6 && (slope < 3 || natural)) {
          p.slideSpeed = Math.min(4.5, (p.slideSpeed ?? 0) + slope * 5 * dt);
          const ox = p.x,
            oz = p.z;
          stepCharacter(
            this.physics,
            p,
            {
              wishX: -gx / slope,
              wishZ: -gz / slope,
              speed: p.slideSpeed,
              jump: false,
              height: BODY_HEIGHT - postureDrop(p),
            },
            dt,
          );
          p.speed = Math.hypot(p.x - ox, p.z - oz) / Math.max(dt, 1e-4);
        } else {
          p.speed = 0;
          p.slideSpeed = 0;
          // Sitting does not hover: a seated body that left the ground (off the end of a slide) drops.
          if (!p.grounded)
            stepCharacter(this.physics, p, { wishX: 0, wishZ: 0, speed: 0, jump: false, height: BODY_HEIGHT - postureDrop(p) }, dt);
        }
        this.crossThresholds(p,oldPosition);
        const inv = 1 / Math.max(dt, 1e-4);
        this.recordMotion(p, (p.x - oldPosition.x) * inv, (p.z - oldPosition.z) * inv);
        // A seated slide is a deliberate ride, never a fall.
        this.resetFooting(p);
        return;
      }
    }
    p.slideSpeed = 0;
    if (jump && p.grounded && !anchored && this.tryClimb(p)) return;

    let speed = intent.sprint ? SPRINT_SPEED : WALK_SPEED;
    if (p.pose === 'crouch') speed = WALK_SPEED * 0.45;
    if (this.riderOf(p.id)) speed *= 0.45;
    if (p.carrying && this.items.get(p.carrying)?.kind === 'gourd')
      speed *= 0.85;
    if (p.holding) speed = 0;
    if (anchored) speed = 0;
    speed *= 1 - 0.75 * Math.min(recovery / STUMBLE_SECONDS, 1);
    const ox = p.x;
    const oy = p.y;
    const oz = p.z;
    const jumped = stepCharacter(
      this.physics,
      p,
      {
        wishX: intent.moveX,
        wishZ: intent.moveZ,
        speed,
        jump: jump && !p.holding && !anchored,
        height: BODY_HEIGHT - postureDrop(p),
      },
      dt,
    );
    if (jumped) p.jumpAt = this.time;
    this.separate(p);
    p.speed = Math.hypot(p.x - ox, p.z - oz) / Math.max(dt, 1e-4);
    this.recordFootMotion(p, { x: ox, y: oy, z: oz });
    const inv = 1 / Math.max(dt, 1e-4);
    this.recordMotion(p, (p.x - ox) * inv, (p.z - oz) * inv);
    this.trackFooting(p, dt, (p.x - ox) * inv, (p.z - oz) * inv);
  }

  private recordMotion(p: PlayerState, vx: number, vz: number): void {
    if (Math.hypot(vx, vz) > 0.3) this.recentMotion.set(p.id, { x: p.x, z: p.z, tp: p.tp, at: this.time, vx, vz });
    else this.recentMotion.delete(p.id);
  }

  private resetFooting(p: PlayerState): void {
    const f = this.footing.get(p.id);
    if (f) Object.assign(f, { top: p.y, tp: p.tp, exempt: false, knocked: false, steepFor: 0 });
    else this.footing.set(p.id, { top: p.y, tp: p.tp, exempt: false, knocked: false, steepFor: 0, safe: null });
  }

  /**
   * Falls and footing, for every way a body moves (sim locomotion and networked transforms alike).
   * Hitting the ground (firm, or a too-steep face you then slide down) more than FALL_KNOCK_DROP below the
   * highest point since the last firm footing knocks the held object loose, once per fall. Sliding down
   * too-steep ground counts as falling; jumps, stack
   * dismounts, seated slides and simulation teleports do not. With dt > 0 (sim-driven locomotion only),
   * standing stuck on steep ground for STEEP_RESCUE_AFTER seconds returns you to your last firm spot.
   */
  private trackFooting(p: PlayerState, dt: number, vx: number, vz: number): void {
    const f = this.footing.get(p.id);
    if (!f || f.tp !== p.tp || p.ridingOn || p.pose === 'sit') {
      this.resetFooting(p);
      return;
    }
    const steep = p.grounded && this.physics.steepAt(p.x, p.z, p.y);
    if (p.grounded && f.top - p.y > FALL_KNOCK_DROP && !f.exempt && !f.knocked) {
      f.knocked = true;
      p.fallImpactAt = this.time;
      p.stumbleUntil = this.time + STUMBLE_SECONDS;
      // The authoritative sim decides (and sounds) the fall; a mirrored client hears it in the snapshot.
      if (!this.mirror) {
        this.sfx('clunk', p);
        this.knockLoose(p, vx, vz);
        // Friends on your shoulders come down with you.
        for (let r = this.riderOf(p.id), i = 0; r && i < 8; r = this.riderOf(r.id), i++) this.knockLoose(r, vx, vz);
      }
    }
    if (!p.grounded || steep) {
      f.top = Math.max(f.top, p.y);
      f.steepFor = steep ? f.steepFor + dt : 0;
      if (dt > 0 && f.steepFor > STEEP_RESCUE_AFTER && f.safe) {
        Object.assign(p, { ...f.safe, vy: 0, grounded: true, slipX: 0, slipZ: 0, speed: 0 });
        // Online clients own their locomotion; the server sees the jump in their next transform.
        if (!this.mirror) p.tp++;
        this.resetFooting(p);
        this.sfx('whoosh', p);
      }
      return;
    }
    f.top = p.y;
    f.exempt = false;
    f.knocked = false;
    f.steepFor = 0;
    if (!this.physics.isDeepWater(p.x, p.z, p.y)) f.safe = { x: p.x, y: p.y, z: p.z };
  }

  /** A hard landing shakes the held object out of your hands with some of your momentum. */
  private knockLoose(p: PlayerState, vx: number, vz: number): void {
    const item = p.carrying ? this.items.get(p.carrying) : undefined;
    // Worn masks stay on; backpack/hip items are strapped in and stay put.
    if (!item || item.carriedBy !== p.id || isWorn(item.kind)) return;
    if (isHeavy(item.kind)) {
      this.dropItem(p);
      return;
    }
    p.carrying = null;
    Object.assign(item, this.releasePosition(item, p), { yaw: p.yaw });
    item.carriedBy = null;
    if (item.kind === 'walkie') p.talking = false;
    const fx = -Math.sin(p.yaw),
      fz = -Math.cos(p.yaw);
    item.vx = vx * 0.6 + fx * 1.2;
    item.vz = vz * 0.6 + fz * 1.2;
    item.vy = 2.2;
    item.resting = false;
    item.thrownBy = null;
    item.thrownAt = this.time;
    this.sfx('drop', item);
  }

  private recordFootMotion(p: PlayerState, old: Vec3): void {
    this.crossThresholds(p, old);
    const dx = p.x - old.x;
    const dz = p.z - old.z;
    const distance = Math.hypot(dx, dz);
    // Teleports, standing still, airborne and shoulder riders cannot kick.
    if (
      this.mirror ||
      !p.grounded ||
      p.ridingOn ||
      p.pose === 'sit' ||
      p.holding ||
      !Number.isFinite(p.speed) ||
      p.speed < 0.3 ||
      distance < 1e-5 ||
      distance > 2
    )
      return;
    this.footMotions.push({
      playerId: p.id,
      ...old,
      dx,
      dy: p.y - old.y,
      dz,
      speed: Math.min(p.speed, SPRINT_SPEED),
    });
  }

  /** A released crouch stands once there is room, without needing another button press. */
  private tryStand(p: PlayerState): void {
    if (!this.standRequests.has(p.id)) return;
    if (p.pose === 'crouch') {
      const standing = this.physics.collide(p.x, p.z, p.y);
      if (Math.hypot(standing.x - p.x, standing.z - p.z) >= 0.001) return;
      p.pose = 'stand';
    }
    this.standRequests.delete(p.id);
  }

  /** Soft push so sim-driven characters don't overlap each other. */
  private separate(p: PlayerState): void {
    // Someone braced under a heavy ball can't be shoved along by passers-by.
    if (this.heavyAnchored(p)) return;
    for (const q of this.players.values()) {
      if (q === p || q.ridingOn || p.ridingOn) continue;
      if (Math.abs(q.y - p.y) > 1.5) continue;
      const dx = p.x - q.x;
      const dz = p.z - q.z;
      const d = Math.hypot(dx, dz);
      const min = BODY_RADIUS * 2 * 0.95;
      if (d < min && d > 1e-4) {
        const push = (min - d) * 0.5;
        const nx = p.x + (dx / d) * push;
        const nz = p.z + (dz / d) * push;
        const c = this.physics.collide(
          nx,
          nz,
          p.y,
          BODY_RADIUS,
          BODY_HEIGHT - postureDrop(p),
        );
        p.x = c.x;
        p.z = c.z;
      }
    }
  }

  /** The stack top a player would climb onto right now, if any. */
  climbCandidate(p: PlayerState, targetId?: string): PlayerState | null {
    if (p.ridingOn || this.riderOf(p.id) || p.holding || this.heavyAnchored(p) || jumpLocked(p, this.time)) return null;
    let best: PlayerState | null = null;
    let bestD = 1.7;
    for (const q of this.players.values()) {
      if (q.id === p.id) continue;
      if (targetId && q.id !== targetId && this.stackBase(q).id !== targetId)
        continue;
      const base = this.stackBase(q);
      if (base.id === p.id) continue;
      const d = Math.hypot(base.x - p.x, base.z - p.z);
      if (d > bestD) continue;
      if (this.heavyAnchored(base) || this.physics.segmentBlocked(handsPos(p), handsPos(q))) continue;
      const top = this.stackTop(base);
      if (!top.brace || top.id === p.id) continue;
      if (top.pose === 'sit') continue;
      best = top;
      bestD = d;
    }
    return best;
  }

  tryClimb(p: PlayerState, targetId?: string): boolean {
    const best = this.climbCandidate(p, targetId);
    if (!best) return false;
    p.ridingOn = best.id;
    p.brace = false;
    p.pose = 'stand';
    p.slipX = p.slipZ = 0;
    p.vy = 0;
    p.grounded = true;
    p.tp++;
    this.sfx('climb', p);
    this.positionRiders();
    return true;
  }

  dismount(p: PlayerState): void {
    if (!p.ridingOn) return;
    const old = { x: p.x, y: p.y, z: p.z };
    const base = this.players.get(p.ridingOn);
    const anchored = this.heavyAnchored(p);
    p.ridingOn = null;
    const fx = -Math.sin(p.yaw);
    const fz = -Math.cos(p.yaw);
    const bx = base ? base.x : p.x;
    const bz = base ? base.z : p.z;
    const c = this.physics.collide(bx + (anchored ? 0 : fx * 1.15), bz + (anchored ? 0 : fz * 1.15), p.y);
    // A short hop must not tunnel through a pane/door whose far side is already clear.
    const blocked = [0.15, 1.1].some((h) => this.physics.segmentBlocked(
      { ...old, y: old.y + h }, { x: c.x, y: p.y + h, z: c.z }, 0.05,
    ));
    p.x = blocked ? old.x : c.x;
    p.z = blocked ? old.z : c.z;
    p.vy = anchored ? 0 : 2.5;
    p.slipX = p.slipZ = 0;
    p.grounded = false;
    p.jumpAt = this.time;
    p.tp++;
    this.resetFooting(p);
    this.footing.get(p.id)!.exempt = true;
    this.crossThresholds(p, old);
    this.sfx('whoosh', p);
  }

  private positionRiders(): void {
    for (const p of this.players.values()) {
      if (!p.ridingOn) continue;
      const below = this.players.get(p.ridingOn);
      if (!below || !below.brace || below.pose === 'sit') {
        this.dismount(p);
        continue;
      }
      const old = {x:p.x,y:p.y,z:p.z};
      const base = this.stackBase(p);
      const level = this.stackLevel(p);
      const next = { x: base.x, y: base.y + level * STACK_HEIGHT, z: base.z };
      if ([0.15, BODY_HEIGHT - 0.1].some((h) => this.physics.segmentBlocked(
        { ...old, y: old.y + h }, { ...next, y: next.y + h },
      )) || this.physics.segmentBlocked({ ...next, y: next.y + 0.15 }, { ...next, y: next.y + BODY_HEIGHT - 0.1 })) {
        this.dismount(p);
        continue;
      }
      p.x = base.x;
      p.z = base.z;
      p.y = base.y + level * STACK_HEIGHT;
      p.vy = 0;
      p.grounded = true;
      p.speed = base.speed;
      this.crossThresholds(p,old);
    }
  }

  // ---------------------------------------------------------------- items

  spawnItem(
    partial: Partial<ItemState> & Pick<ItemState, 'kind' | 'x' | 'y' | 'z'>,
  ): ItemState {
    const item: ItemState = {
      id: partial.id ?? `i${this.nextId++}`,
      color: '#ffffff',
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      carriedBy: null,
      socket: null,
      resting: false,
      thrownBy: null,
      thrownAt: -10,
      owner: null,
      ...partial,
    };
    this.items.set(item.id, item);
    return item;
  }

  hasWalkie(p: PlayerState): boolean {
    const item = p.carrying ? this.items.get(p.carrying) : undefined;
    return item?.kind === 'walkie' && item.carriedBy === p.id;
  }

  canHearWalkie(speaker: PlayerState, listener: PlayerState): boolean {
    return (
      !this.wearingHeadphones(listener) &&
      !this.walkieJammed(speaker) &&
      !this.walkieJammed(listener) &&
      this.hasWalkie(speaker) &&
      this.hasWalkie(listener) &&
      speaker.talking &&
      speaker.channel === listener.channel
    );
  }

  walkieJammed(p: PlayerState): boolean {
    const base = this.stackBase(p);
    for (const rt of this.puzzles.values())
      for (const zone of rt.geom.zones ?? [])
        if (zone.disableWalkie && inVolume(base, zone)) return true;
    return false;
  }

  /** Seated under noise-cancelling headphones: nothing but linked voices gets through. */
  private wearingHeadphones(p: PlayerState): boolean {
    if (p.pose !== 'sit') return false;
    for (const rt of this.puzzles.values())
      if (rt.geom.zones?.some((z) => z.headphones && inVolume(p, z))) return true;
    return false;
  }

  /** One-way intercoms and live microphones: 1 when `speaker` is patched straight through to `listener`. */
  voiceLinkGain(speaker: PlayerState, listener: PlayerState): number {
    if (speaker.id === listener.id) return 0;
    for (const rt of this.puzzles.values())
      for (const link of rt.geom.voiceLinks ?? []) {
        if (link.enabled === false) continue;
        if (link.holdId) {
          const control = this.interactable(link.holdId);
          if (speaker.holding !== link.holdId || !control || control.enabled === false || speaker.carrying ||
            !canReach(speaker, control.x, control.y, control.z, (control.reach ?? 0) + 0.5) || !this.canTouch(speaker, control)) continue;
        }
        const from = rt.geom.zones?.find((z) => z.id === link.fromZone);
        const to = rt.geom.zones?.find((z) => z.id === link.toZone);
        if (!from || !to || !inVolume(speaker, from) || !inVolume(listener, to))
          continue;
        if (to.headphones && listener.pose !== 'sit') continue;
        return 1;
      }
    return 0;
  }

  /**
   * What `listener` can make out of `speaker` right now (0..1): proximity voice with its falloff and
   * soundproofing, a voice link, or a held walkie on the same channel. Bots use it as their ears.
   */
  hearingGain(speaker: PlayerState, listener: PlayerState): number {
    const d = Math.hypot(
      speaker.x - listener.x,
      speaker.y - listener.y,
      speaker.z - listener.z,
    );
    return Math.max(
      proximityFalloff(d) * this.proximityVoiceGain(speaker, listener),
      this.voiceLinkGain(speaker, listener),
      this.canHearWalkie(speaker, listener) ? 0.9 : 0,
    );
  }

  /** Directional: how much of `a`'s voice reaches `b` (before distance falloff). */
  proximityVoiceGain(a: PlayerState, b: PlayerState): number {
    if (this.wearingHeadphones(b)) return 0;
    for (const rt of this.puzzles.values())
      for (const z of rt.geom.zones ?? []) {
        const sealed =
          !z.doorId ||
          rt.geom.doors?.some((d) => d.id === z.doorId && d.enabled);
        if (z.soundproof && sealed && inVolume(this.stackBase(a), z) !== inVolume(this.stackBase(b), z))
          return 0;
      }
    return 1;
  }

  private stripItems(
    p: PlayerState,
    at: Vec3,
    only?: ItemState['kind'][],
  ): void {
    for (const id of [p.carrying, p.backItem, p.hipItem]) {
      const item = id ? this.items.get(id) : undefined;
      if (!item || (only && !only.includes(item.kind))) continue;
      this.launchItem(item.id, { ...at, y: at.y + 0.5 }, { x: 0, y: 0, z: 0 });
    }
    if (only) return;
    p.carrying = p.backItem = p.hipItem = null;
    p.talking = false;
  }

  private crossThresholds(p: PlayerState, old: Vec3): void {
    for (const rt of this.puzzles.values()) {
      for (const gate of rt.geom.turnstiles ?? []) {
        // Every shoulder rider crosses with the stack base, even above the door lintel.
        const level = p.ridingOn ? this.stackLevel(p) * STACK_HEIGHT : 0;
        const a = unrotateY(old.x - gate.x, old.z - gate.z, gate.yaw);
        const b = unrotateY(p.x - gate.x, p.z - gate.z, gate.yaw);
        const t = a.z / (a.z - b.z);
        if (
          Number.isFinite(t) &&
          t >= 0 &&
          t <= 1 &&
          a.z !== b.z &&
          Math.abs(a.x + (b.x - a.x) * t) <= gate.hx &&
          old.y + (p.y - old.y) * t - level < gate.y1 &&
          p.y - level >= gate.y0 - 0.5
        )
          this.stripItems(p, gate.outside);
      }
      for (const z of rt.geom.zones ?? []) {
        const level = p.ridingOn ? this.stackLevel(p) * STACK_HEIGHT : 0;
        if (inVolume({ ...old, y: old.y - level }, z) || !inVolume({ ...p, y: p.y - level }, z)) continue;
        if (z.stripCarriedItemsOnEntry) this.stripItems(p, old);
        else if (z.stripKindsOnEntry?.length)
          this.stripItems(p, old, z.stripKindsOnEntry);
      }
    }
  }

  /** Shorten the ray at the control's face, so its own mounting box doesn't block a press. */
  canTouch(p: PlayerState, at: Vec3, endClearance = 0.35): boolean {
    // Hands may extend through glass. Start the validation ray on the body side.
    const a = { x: p.x, y: handsPos(p).y, z: p.z },
      d = Math.hypot(at.x - a.x, at.y - a.y, at.z - a.z);
    const k = Math.max(0, 1 - endClearance / Math.max(d, 0.01));
    return !this.physics.segmentBlocked(a, {
      x: a.x + (at.x - a.x) * k,
      y: a.y + (at.y - a.y) * k,
      z: a.z + (at.z - a.z) * k,
    });
  }

  private detachItem(item: ItemState): void {
    const p = item.carriedBy ? this.players.get(item.carriedBy) : undefined;
    if (p) {
      if (p.carrying === item.id) p.carrying = null;
      if (p.backItem === item.id) p.backItem = null;
      if (p.hipItem === item.id) p.hipItem = null;
      if (item.kind === 'walkie') p.talking = false;
    }
    item.stowed = null;
    item.carriedBy = null;
  }

  private holster(p: PlayerState, slot: 'back' | 'hip'): void {
    if (slot !== 'back' && slot !== 'hip') return;
    if (slot === 'back' ? !p.backpack : !p.belt) return;
    const key = slot === 'back' ? 'backItem' : 'hipItem';
    if (p.carrying && !p[key]) {
      const item = this.items.get(p.carrying)!;
      if (
        item.kind === 'backpack' ||
        item.kind === 'belt' ||
        isHeavy(item.kind) ||
        isWorn(item.kind)
      )
        return;
      p[key] = item.id;
      p.carrying = null;
      item.stowed = slot;
      p.talking = false;
      this.sfx('place', p);
    } else if (!p.carrying && p[key]) this.giveItem(p[key]!, p.id);
  }

  socketOccupant(socketId: string): ItemState | undefined {
    for (const item of this.items.values())
      if (item.socket === socketId) return item;
    return undefined;
  }

  /**
   * A player holds at most one object. Giving into full hands is refused (returns false) rather than
   * silently swapping, so no path — puzzle, reward, catch or handover — can stack a second item.
   */
  giveItem(itemId: string, playerId: string): boolean {
    const item = this.items.get(itemId);
    const p = this.players.get(playerId);
    if (!item || !p) return false;
    if (p.carrying === itemId) return true;
    if (p.carrying) return false;
    this.detachItem(item);
    item.carriedBy = p.id;
    item.socket = null;
    item.resting = false;
    item.thrownBy = null;
    item.vx = item.vy = item.vz = 0;
    item.yaw = p.yaw;
    p.carrying = item.id;
    p.holding = null;
    if (item.kind === 'walkie') {
      item.radioChannel ??= 1;
      p.channel = item.radioChannel;
      p.talking = false;
    }
    Object.assign(item, itemCarryPosition(item, p), { yaw: p.yaw });
    return true;
  }

  private dropItem(p: PlayerState): void {
    const item = p.carrying ? this.items.get(p.carrying) : undefined;
    p.carrying = null;
    if (!item) return;
    Object.assign(item, this.releasePosition(item, p), { yaw: p.yaw });
    item.carriedBy = null;
    if (item.kind === 'walkie') p.talking = false;
    item.vx = item.vy = item.vz = 0;
    item.resting = false;
    // A drop falls under gravity; only throws participate in automatic catches.
    item.thrownBy = null;
    item.thrownAt = this.time;
    const heavy = isHeavy(item.kind);
    const motion = this.recentMotion.get(p.id);
    if (!heavy && motion && motion.tp === p.tp && motion.x === p.x && motion.z === p.z &&
        this.time - motion.at <= DROP_MOTION_MAX_AGE) {
      const inherit = Math.min(0.35, 2 / Math.hypot(motion.vx, motion.vz));
      item.vx = motion.vx * inherit;
      item.vz = motion.vz * inherit;
    }
    this.sfx(heavy ? 'clunk' : 'drop', item);
  }

  private kickItem(item: ItemState): void {
    const r = ITEM_RADIUS[item.kind];
    if (
      !item.resting ||
      Math.hypot(item.vx, item.vz) > 2 ||
      Math.abs(item.vy) > 1 ||
      this.time - item.thrownAt < 0.35
    )
      return;
    for (const m of this.footMotions) {
      const lengthSq = m.dx * m.dx + m.dz * m.dz;
      const projection =
        ((item.x - m.x) * m.dx + (item.z - m.z) * m.dz) / lengthSq;
      if (projection < 0) continue; // Moving away from an item is not a kick.
      const t = clamp(projection, 0, 1);
      const x = m.x + m.dx * t;
      const z = m.z + m.dz * t;
      const feet = m.y + m.dy * t;
      if (item.y - r < feet - 0.2 || item.y - r > feet + 0.35) continue;
      if (Math.hypot(item.x - x, item.z - z) > BODY_RADIUS + r + 0.06) continue;
      if (this.physics.segmentBlocked({ x: m.x, y: item.y, z: m.z }, item)) continue;
      // Blend travel and contact normal: strafing/backing into a ball works too.
      const length = Math.sqrt(lengthSq);
      const nx = item.x - x + m.dx / length;
      const nz = item.z - z + m.dz / length;
      const normal = Math.hypot(nx, nz);
      const heavy = isHeavy(item.kind);
      const punt = m.speed > WALK_SPEED + 0.5 && !heavy;
      const impulse = heavy ? Math.min(1.2, m.speed * 0.2) : punt ? m.speed * 1.3 : Math.max(1.2, m.speed * 0.65);
      item.vx = (nx / normal) * impulse;
      item.vz = (nz / normal) * impulse;
      item.vy = punt ? 2.8 : heavy ? 0 : 0.45;
      item.resting = false;
      item.thrownBy = heavy ? null : m.playerId;
      item.thrownAt = this.time;
      this.sfx(punt ? 'swish' : 'clunk', item, m.playerId);
      break;
    }
  }

  /** A raised hand can poke through a pane; the released object must start on the body side. */
  private releasePosition(item: ItemState, p: PlayerState): Vec3 {
    const at = itemCarryPosition(item, p);
    const body = { x: p.x, y: p.y + 1.25 - postureDrop(p), z: p.z };
    return this.physics.segmentBlocked(body, at, ITEM_RADIUS[item.kind] * 0.6) ? body : at;
  }

  private stepKicks(): void {
    for (const [id, kick] of this.pendingKicks) {
      if (this.time < kick.at) continue;
      this.pendingKicks.delete(id);
      const p = this.players.get(id);
      const item = kick.itemId ? this.items.get(kick.itemId) : undefined;
      if (
        !p ||
        !item ||
        !p.grounded ||
        p.pose === 'sit' ||
        p.ridingOn ||
        p.holding ||
        p.brace ||
        this.riderOf(p.id)
      )
        continue;
      if (
        kick.held
          ? p.carrying !== item.id || item.carriedBy !== id
          : item.carriedBy ||
            item.socket ||
            !item.resting ||
            Math.hypot(item.x - p.x, item.z - p.z) > 1.9
      )
        continue;
      if (!kick.held) {
        if (!this.canTouch(p, item, 0)) continue;
        const dx = item.x - p.x,
          dz = item.z - p.z,
          d = Math.hypot(dx, dz);
        if (
          Math.abs(item.y - ITEM_RADIUS[item.kind] - p.y) > 0.5 ||
          (d > 0.05 &&
            (dx * -Math.sin(p.yaw) + dz * -Math.cos(p.yaw)) / d < 0.4)
        )
          continue;
      }
      if (isHeavy(item.kind)) {
        if (!kick.held) {
          this.launchItem(item.id, item, { x: -Math.sin(p.yaw) * 1.2, y: 0, z: -Math.cos(p.yaw) * 1.2 });
          item.thrownAt = this.time;
          this.sfx('clunk', item, id);
        }
        continue;
      }
      const pos = kick.held
        ? this.releasePosition(item, p)
        : { x: item.x, y: item.y + 0.1, z: item.z };
      this.launchItem(item.id, pos, {
        x: -Math.sin(p.yaw) * 12,
        y: 6.5 + Math.sin(clamp(p.pitch, -0.2, 0.7)) * 2,
        z: -Math.cos(p.yaw) * 12,
      });
      item.thrownBy = id;
      item.thrownAt = this.time;
      this.sfx('swish', pos, id);
    }
  }

  private stepItems(dt: number): void {
    let spotChecks = 4;
    for (const item of this.items.values()) {
      if (item.carriedBy) {
        const p = this.players.get(item.carriedBy);
        if (!p) {
          item.carriedBy = null;
          continue;
        }
        const pose = itemCarryPosition(item, p);
        item.x = pose.x;
        item.y = pose.y;
        item.z = pose.z;
        item.yaw = p.yaw;
        this.forgetLoose(item.id);
        continue;
      }
      if (item.socket) {
        this.forgetLoose(item.id);
        continue;
      }
      this.kickItem(item);
      // Lost or unreachable things go home so puzzles can never soft-lock. Only the authoritative sim
      // judges and moves them; a mirrored client follows the snapshots.
      if (item.resting) {
        this.looseSince.delete(item.id);
        if (!this.mirror) {
          // Items that were already resting (placed, restored) get judged too, a few per tick.
          if (!this.restChecked.has(item.id) && spotChecks-- > 0) this.noteRestingSpot(item);
          const since = this.strandedSince.get(item.id);
          if (since !== undefined && this.time - since > LOST_ITEM_TIMEOUT) {
            if (this.itemReachable(item)) this.strandedSince.delete(item.id);
            else this.respawnItem(item);
          }
        }
        continue;
      }
      this.strandedSince.delete(item.id);
      this.restChecked.delete(item.id);
      if (!this.mirror) {
        if (!this.looseSince.has(item.id)) this.looseSince.set(item.id, this.time);
        else if (this.time - this.looseSince.get(item.id)! > LOST_ITEM_TIMEOUT) {
          this.respawnItem(item);
          continue;
        }
      }
      const r = ITEM_RADIUS[item.kind];
      const phys = ITEM_PHYSICS[item.kind];
      const heavy = isHeavy(item.kind);
      item.previous = { x: item.x, y: item.y, z: item.z };
      item.vy -= 18 * dt;
      item.x += item.vx * dt;
      item.y += item.vy * dt;
      item.z += item.vz * dt;
      // A loose projectile cannot be smuggled through a turnstile cage either.
      for (const rt of this.puzzles.values()) for (const gate of rt.geom.turnstiles ?? []) {
        const a = unrotateY(item.previous.x - gate.x, item.previous.z - gate.z, gate.yaw);
        const b = unrotateY(item.x - gate.x, item.z - gate.z, gate.yaw);
        const t = a.z / (a.z - b.z);
        const y = item.previous.y + (item.y - item.previous.y) * t;
        if (a.z !== b.z && t >= 0 && t <= 1 && Math.abs(a.x + (b.x - a.x) * t) <= gate.hx + r &&
          y + r > gate.y0 && y - r < gate.y1) this.launchItem(item.id, { ...gate.outside, y: gate.outside.y + r }, { x: 0, y: 0, z: 0 });
      }
      const sweepRadius = r * 0.6;
      const hit = this.physics.firstSegmentHit(item.previous, item, sweepRadius);
      if (hit) {
        const floor = this.physics.groundAt(
          item.x,
          item.z,
          item.previous.y + r,
        );
        if (
          item.vy < 0 &&
          item.y - r <= floor &&
          item.previous.y >= floor + r - 0.05
        )
          item.y = floor + r;
        else {
          const prev = item.previous;
          const xBlocked = this.physics.segmentBlocked(prev, { ...prev, x: item.x }, sweepRadius);
          const zBlocked = this.physics.segmentBlocked(prev, { ...prev, z: item.z }, sweepRadius);
          const ceiling = item.vy > 0 && !xBlocked && !zBlocked &&
            this.physics.segmentBlocked(prev, { ...prev, y: item.y }, sweepRadius);
          if (ceiling) {
            item.y = prev.y;
            item.vy *= -phys.restitution;
          } else {
            const normal = this.physics.itemWallNormal(hit, sweepRadius);
            if (normal) ricochet(item, normal.x, normal.z);
            else if (xBlocked || zBlocked) {
              ricochet(item, xBlocked ? prev.x - item.x : 0, zBlocked ? prev.z - item.z : 0);
            }
            // Retain the clear axis of a glancing sweep. Roll back both for a diagonal-only obstruction.
            if (xBlocked || !zBlocked) item.x = prev.x;
            if (zBlocked || !xBlocked) item.z = prev.z;
          }
        }
      }
      item.yaw += (item.vx + item.vz) * dt * 0.6;

      // Catch flying items.
      const age = this.time - item.thrownAt;
      if (
        item.thrownBy && !heavy &&
        age > 0.12 &&
        Math.hypot(item.vx, item.vy, item.vz) > 2
      ) {
        for (const q of this.players.values()) {
          if (q.carrying || q.pose === 'sit') continue;
          if (q.id === item.thrownBy && age < 0.6) continue;
          const hp = handsPos(q);
          if (
            Math.hypot(hp.x - item.x, hp.y - item.y, hp.z - item.z) < 0.95 &&
            this.canTouch(q, item, 0)
          ) {
            const thrower = item.thrownBy;
            if (!this.giveItem(item.id, q.id)) continue;
            const owner = item.owner ? this.puzzles.get(item.owner) : undefined;
            if (!this.mirror && owner?.plugin.onCatch) {
              owner.plugin.onCatch(owner.state, item, thrower, q, this.ctx(owner, 0));
            }
            this.sfx('pickup', q);
            break;
          }
        }
        if (item.carriedBy) continue;
      }

      const c = this.physics.collide(item.x, item.z, item.y - r, r, r * 2);
      if (c.x !== item.x || c.z !== item.z) {
        ricochet(item, c.x - item.x, c.z - item.z);
        item.x = c.x;
        item.z = c.z;
      }
      const support = this.physics.supportAt(item.x, item.z, item.y + 0.4);
      const ground = support.h;
      if (item.y - r <= ground && heavy) {
        this.rollHeavy(item, ground, r, dt);
      } else if (item.y - r <= ground) {
        item.y = ground + r;
        if (item.vy < -2.5) {
          item.vy = -item.vy * phys.restitution;
          // Landing sounds come from the authoritative sim; a mirror predicting the same bounce would double them.
          if (item.vy > 1.4 && !this.mirror) this.sfx('clunk', item);
        } else item.vy = 0;
        const slope = Math.hypot(support.gx, support.gz);
        // Deep-water recovery belongs to the server. Keep submerged props in place on mirrors.
        const rolls = ground >= DEEP_WATER && support.natural && slope > phys.rollSlope;
        if (rolls) {
          const accel = phys.slopeAccel / Math.hypot(1, slope);
          item.vx -= support.gx * accel * dt;
          item.vz -= support.gz * accel * dt;
        }
        const drag = Math.pow(phys.groundDrag, dt / 0.05);
        item.vx *= drag;
        item.vz *= drag;
        if (!rolls && Math.hypot(item.vx, item.vz) < 0.08 && Math.abs(item.vy) < 0.05) {
          item.vx = item.vz = item.vy = 0;
          item.resting = true;
          item.thrownBy = null;
          this.noteRestingSpot(item);
        }
      }
      // Lost at sea or out of the world: return to its owner so puzzles can never soft-lock.
      if (!this.mirror && ((ground < -1.2 && item.y < 0.2) || item.y < -30)) this.respawnItem(item);
    }
    this.footMotions = [];
  }

  /**
   * A heavy ball on the ground rolls: it gathers speed down any slope and only settles on the flat,
   * so a ball dropped part-way up a hill comes back down it.
   */
  private rollHeavy(item: ItemState, ground: number, r: number, dt: number): void {
    const phys = ITEM_PHYSICS.heavyBall;
    item.y = ground + r;
    if (item.vy < -2.5) {
      // A heavy ball lands with a thud: most of its run is gone.
      item.vy = -item.vy * phys.restitution;
      item.vx *= 0.25;
      item.vz *= 0.25;
      if (!this.mirror) this.sfx('clunk', item);
    } else item.vy = 0;
    const e = 0.35;
    const at = (x: number, z: number) => this.physics.groundAt(x, z, item.y);
    const support = this.physics.supportAt(item.x, item.z, item.y);
    // Natural ground has a true gradient at any steepness; elsewhere a finite difference that ignores
    // the step at a built edge.
    const gx = support.natural ? support.gx : (at(item.x + e, item.z) - at(item.x - e, item.z)) / (2 * e);
    const gz = support.natural ? support.gz : (at(item.x, item.z + e) - at(item.x, item.z - e)) / (2 * e);
    const slope = Math.hypot(gx, gz);
    const rolls = ground >= DEEP_WATER && slope > phys.rollSlope && (slope < 1.5 || support.natural);
    if (rolls) {
      const accel = phys.slopeAccel / Math.hypot(1, slope);
      item.vx -= gx * accel * dt;
      item.vz -= gz * accel * dt;
    }
    const drag = Math.pow(phys.groundDrag, dt / 0.05);
    item.vx *= drag;
    item.vz *= drag;
    if (
      !rolls &&
      Math.hypot(item.vx, item.vz) < 0.12 &&
      Math.abs(item.vy) < 0.05
    ) {
      item.vx = item.vz = item.vy = 0;
      item.resting = true;
      item.thrownBy = null;
      this.noteRestingSpot(item);
    }
  }

  /**
   * An item that settles where nobody could stand within reach of it (wedged on a cliff face, in a
   * crevice, at the foot of a sheer drop into water) starts the lost-item clock.
   */
  private noteRestingSpot(item: ItemState): void {
    if (this.mirror) return;
    this.restChecked.add(item.id);
    if (!this.itemReachable(item)) this.strandedSince.set(item.id, this.time);
  }

  private forgetLoose(id: string): void {
    this.looseSince.delete(id);
    this.strandedSince.delete(id);
    this.restChecked.delete(id);
  }

  /** Is there firm, dry footing within arm's reach of this item? (Local check; not a route search.) */
  itemReachable(item: Vec3): boolean {
    for (const ring of [0, 0.6, 1.2]) {
      for (let k = 0; k < (ring ? 8 : 1); k++) {
        const a = (k / 8) * Math.PI * 2;
        const x = item.x + Math.cos(a) * ring,
          z = item.z + Math.sin(a) * ring;
        const s = this.physics.supportAt(x, z, item.y + 1);
        if (isSteep(s, this.physics.walkSlope) || s.h < DEEP_WATER) continue;
        if (item.y < s.h - REACH_DOWN || item.y > s.h + REACH_UP) continue;
        // A wall top or rail is not somewhere you can stand: built footing must fit a whole body.
        if (!s.natural && !this.wideFooting(x, z, s.h)) continue;
        const c = this.physics.collide(x, z, s.h);
        if (Math.hypot(c.x - x, c.z - z) < 0.05) return true;
      }
    }
    return false;
  }

  /** Server-authoritative map landing. Searches nearby firm ground, never a sealed chamber. */
  safeTravelSpot(x: number, z: number): Vec3 | null {
    if (![x, z].every(Number.isFinite) || Math.abs(x) > 300 || z < -280 || z > 260) return null;
    const sealed = (at: Vec3) => [...this.puzzles.values()].some((rt) => rt.geom.zones?.some((zone) =>
      zone.doorId && rt.geom.doors?.some((door) => door.id === zone.doorId && door.enabled) &&
      // Reject the whole sealed chamber footprint, including its roof.
      inVolume({ ...at, y: (zone.y0 + zone.y1) / 2 }, { ...zone, hx: zone.hx + BODY_RADIUS, hz: zone.hz + BODY_RADIUS }),
    ));
    for (const radius of [0, 0.8, 1.6, 2.4, 4, 6, 9, 12]) {
      const count = radius ? 16 : 1;
      for (let k = 0; k < count; k++) {
        const at = { x: x + Math.cos(k * Math.PI * 2 / count) * radius, y: 0, z: z + Math.sin(k * Math.PI * 2 / count) * radius };
        // Ground-level access avoids teleporting onto a chamber roof or an unapproachable wall top.
        const support = this.physics.supportAt(at.x, at.z, terrainHeight(at.x, at.z) + 0.6);
        at.y = support.h;
        if (at.y < 0.2 || isSteep(support, this.physics.walkSlope) || sealed(at)) continue;
        if (!support.natural && !this.wideFooting(at.x, at.z, at.y)) continue;
        const c = this.physics.collide(at.x, at.z, at.y, BODY_RADIUS, BODY_HEIGHT);
        if (Math.hypot(c.x - at.x, c.z - at.z) > 0.05 || !this.itemReachable({ ...at, y: at.y + 0.44 })) continue;
        return at;
      }
    }
    return null;
  }

  private wideFooting(x: number, z: number, h: number): boolean {
    const d = BODY_RADIUS * 0.9;
    return [[d, 0], [-d, 0], [0, d], [0, -d]].every(([dx, dz]) => Math.abs(this.physics.supportAt(x + dx, z + dz, h).h - h) <= 0.3);
  }

  /**
   * Where a lost item goes: its puzzle's home point if it names one, else the reward dispenser, else the
   * puzzle's first spawn, else the spawn beach — the first of these with dry footing someone can reach
   * (a raised drawbridge or an empty chute is skipped, so nothing respawns into the sea forever).
   */
  private itemHome(item: ItemState): Vec3 {
    const rt = item.owner ? this.puzzles.get(item.owner) : undefined;
    const beach = { x: SPAWN.x, y: terrainHeight(SPAWN.x, SPAWN.z), z: SPAWN.z };
    for (const c of [rt?.geom.points.home, rt?.geom.dispense, rt?.geom.spawns[0], beach]) {
      if (!c) continue;
      const g = this.physics.groundAt(c.x, c.z, c.y + 0.5);
      if (g < DEEP_WATER) continue;
      if (c !== beach && !this.itemReachable({ x: c.x, y: g + ITEM_RADIUS[item.kind], z: c.z })) continue;
      return { x: c.x, y: g, z: c.z };
    }
    return beach;
  }

  private respawnItem(item: ItemState): void {
    this.forgetLoose(item.id);
    const at = this.itemHome(item);
    item.x = at.x;
    item.y = at.y + 1;
    item.z = at.z;
    item.vx = item.vy = item.vz = 0;
    item.resting = false;
    item.thrownBy = null;
    this.sfx('whoosh', item);
  }

  // ---------------------------------------------------------------- actions

  allInteractables(): readonly Interactable[] {
    return this.controls;
  }

  interactable(id: string): Interactable | undefined {
    return this.interactIndex.get(id)?.it;
  }

  /** World position of an interactable, item, or teammate's hands. */
  targetPos(target: string): Vec3 | null {
    if (target.startsWith('item:'))
      return this.items.get(target.slice(5)) ?? null;
    if (target.startsWith('player:') || target.startsWith('take:')) {
      const q = this.players.get(target.slice(target.indexOf(':') + 1));
      return q ? handsPos(q) : null;
    }
    return this.interactable(target) ?? null;
  }

  act(id: string, action: SimAction): void {
    const p = this.players.get(id);
    if (!p) return;
    switch (action.type) {
      case 'exploreTeleport': {
        if (!this.checkpoint?.exploration || this.mirror) break;
        const at = this.safeTravelSpot(action.x, action.z);
        if (!at) break;
        // Travel only this avatar; detach shoulder links and leave held props safely behind.
        this.stripItems(p, p);
        for (const q of this.players.values()) if (q.ridingOn === p.id) {
          q.ridingOn = null; q.grounded = false; q.vy = 0; this.resetFooting(q);
        }
        p.ridingOn = null;
        Object.assign(p, at, { vy: 0, speed: 0, slipX: 0, slipZ: 0, slideSpeed: 0, grounded: true, holding: null, brace: false, pose: 'stand', talking: false });
        p.tp++;
        this.pendingKicks.delete(id); this.resetFooting(p);
        break;
      }
      case 'interact':
        this.interact(p, action.target ?? undefined);
        break;
      case 'holdEnd':
        p.holding = null;
        break;
      case 'drop':
        if (p.carrying) this.dropItem(p);
        break;
      case 'holster':
        this.holster(p, action.slot);
        break;
      case 'throw': {
        const item = p.carrying ? this.items.get(p.carrying) : undefined;
        if (!item) break;
        if (isHeavy(item.kind)) {
          this.dropItem(p);
          break;
        }
        if (
          ![action.power, action.dir.x, action.dir.y, action.dir.z].every(
            Number.isFinite,
          )
        )
          break;
        const len = Math.hypot(action.dir.x, action.dir.y, action.dir.z);
        if (len < 1e-6) break;
        Object.assign(item, this.releasePosition(item, p), { yaw: p.yaw });
        p.carrying = null;
        if (item.kind === 'walkie') p.talking = false;
        item.carriedBy = null;
        const power = clamp(action.power, 3, 15);
        item.vx = (action.dir.x / len) * power;
        item.vy = (action.dir.y / len) * power + 2;
        item.vz = (action.dir.z / len) * power;
        item.resting = false;
        item.thrownBy = p.id;
        item.thrownAt = this.time;
        this.sfx('swish', p);
        break;
      }
      case 'arms':
        if (
          !ARM_POSES.includes(action.left) ||
          !ARM_POSES.includes(action.right)
        )
          break;
        p.leftArm = action.left;
        p.rightArm = action.right;
        break;
      case 'crouch':
        if (p.ridingOn || this.riderOf(p.id) || p.brace) break;
        if (action.on) {
          this.standRequests.delete(p.id);
          p.pose = 'crouch';
        } else if (p.pose === 'crouch') {
          this.standRequests.add(p.id);
          this.tryStand(p);
        }
        break;
      case 'kick': {
        if (
          !p.grounded ||
          p.pose === 'sit' ||
          p.ridingOn ||
          this.riderOf(p.id) ||
          p.holding ||
          p.brace ||
          this.time - (p.kickAt ?? -10) < 0.9
        )
          break;
        p.kickAt = this.time;
        let target = p.carrying ? this.items.get(p.carrying) : undefined;
        if (!target) {
          let best = 1.8;
          for (const item of this.items.values()) {
            if (!item.resting || item.carriedBy || item.socket) continue;
            const dx = item.x - p.x,
              dz = item.z - p.z,
              d = Math.hypot(dx, dz);
            if (
              d > best ||
              Math.abs(item.y - ITEM_RADIUS[item.kind] - p.y) > 0.5
            )
              continue;
            if (
              d > 0.05 &&
              (dx * -Math.sin(p.yaw) + dz * -Math.cos(p.yaw)) / d < 0.4
            )
              continue;
            target = item;
            best = d;
          }
        }
        if (!this.mirror)
          this.pendingKicks.set(p.id, {
            at: this.time + 0.28,
            itemId: target?.id ?? null,
            held: !!p.carrying,
          });
        break;
      }
      case 'brace':
        p.brace = action.on;
        if (action.on) p.pose = 'stand';
        else {
          const r = this.riderOf(p.id);
          if (r) this.dismount(r);
        }
        break;
      case 'climb':
        this.tryClimb(p, action.target);
        break;
      case 'dismount':
        this.dismount(p);
        break;
      case 'sit':
        if (p.ridingOn || this.riderOf(p.id)) break;
        p.pose = action.on ? 'sit' : 'stand';
        if (action.on) {
          p.brace = false;
          p.slipX = p.slipZ = 0;
        }
        break;
      case 'point':
        p.pointing = action.on;
        break;
      case 'zoom':
        p.zoom = action.on;
        break;
      case 'signal':
        p.signal = clamp(Math.round(action.count), 0, 4);
        p.signalUntil = this.time + 4;
        break;
      case 'flare': {
        if (this.flares.some((f) => f.owner === p.id && this.time - f.born < 3))
          break;
        const aim = aimVector(p.yaw, Math.max(p.pitch, 0.9));
        this.flares.push({
          id: `f${this.nextId++}`,
          owner: p.id,
          color: PALETTES[p.palette % PALETTES.length].laser,
          x: p.x,
          y: p.y + 2.4,
          z: p.z,
          vx: aim.x * 26,
          vy: aim.y * 34,
          vz: aim.z * 26,
          born: this.time,
        });
        this.sfx('flare', p);
        break;
      }
      case 'walkie': {
        if (!this.hasWalkie(p)) {
          p.talking = false;
          break;
        }
        if (this.walkieJammed(p)) {
          p.talking = false;
          if (action.talking) this.sfx('buzz', p);
          break;
        }
        const radio = this.items.get(p.carrying!)!;
        if (action.talking !== undefined) p.talking = action.talking;
        if (action.channel !== undefined && Number.isFinite(action.channel)) {
          radio.radioChannel = p.channel = clamp(
            Math.round(action.channel),
            1,
            4,
          );
        }
        break;
      }
      case 'order':
        this.companions.order(p, action.order, action.bot);
        break;
    }
  }

  private interact(p: PlayerState, target?: string): void {
    if (p.pose === 'sit') p.pose = 'stand';
    const resolved = target ?? findFocus(this, p.id)?.id;
    if (!resolved) {
      if (p.carrying) this.dropItem(p);
      return;
    }
    if (resolved.startsWith('item:')) {
      const item = this.items.get(resolved.slice(5));
      if (!item || item.carriedBy || item.socket || p.carrying) return;
      if (isFlying(item) || rollingHeavy(item)) return;
      if (!canReach(p, item.x, item.y, item.z, 0.3) || !this.canTouch(p, item, 0))
        return;
      this.giveItem(item.id, p.id);
      this.sfx('pickup', p);
      return;
    }
    if (resolved.startsWith('take:')) {
      const q = this.players.get(resolved.slice(5));
      const item = q && takeableFrom(this, q, p);
      if (item && this.giveItem(item.id, p.id)) this.sfx('pickup', p);
      return;
    }
    if (resolved.startsWith('player:')) {
      const q = this.players.get(resolved.slice(7));
      const equipment = p.carrying && this.items.get(p.carrying);
      if (!q || !equipment || !canTransferTo(this, p, q, equipment.kind)) return;
      if (equipment.kind === 'backpack' || equipment.kind === 'belt') {
        q[equipment.kind] = true;
        this.detachItem(equipment);
        this.items.delete(equipment.id);
        this.sfx('place', q);
        return;
      }
      p.reach = { ...handsPos(q), until: this.time + 0.3 };
      this.giveItem(equipment.id, q.id);
      this.sfx('pickup', q);
      return;
    }
    const entry = this.interactIndex.get(resolved);
    if (!entry || entry.it.enabled === false) return;
    const { rt, it } = entry;
    if (!canReach(p, it.x, it.y, it.z, it.reach ?? 0) || !this.canTouch(p, it))
      return;
    p.reach = { x: it.x, y: it.y, z: it.z, until: this.time + 0.3 };
    if (it.kind === 'hold' || it.kind === 'crank') {
      if (p.carrying && !canOperateHold(it, this.items.get(p.carrying)?.kind)) return;
      p.holding = it.id;
      this.sfx('ratchet', it);
      return;
    }
    const carried = p.carrying ? (this.items.get(p.carrying) ?? null) : null;
    const ev: InteractEvent = { player: p, target: it, carried };
    if (this.mirror) return;
    const consumed =
      rt.plugin.interact?.(rt.state, ev, this.ctx(rt, 0)) ?? false;
    if (!consumed && it.kind === 'socket') {
      // Generic socket behaviour: put the carried item in, or take the occupant out.
      const occupant = this.socketOccupant(it.id);
      if (carried && !occupant && it.accepts?.includes(carried.kind)) {
        this.socketItem(carried.id, it.id, it);
        this.sfx('place', it);
      } else if (!carried && occupant) {
        this.giveItem(occupant.id, p.id);
        this.sfx('pickup', p);
      }
    }
    if (rt.plugin.syncGeometry)
      rt.plugin.syncGeometry(rt.state, rt.geom, this.time);
    if (this.checkpoint?.exploration) rt.plugin.openExploration?.(rt.state, rt.geom);
  }

  launchItem(itemId: string, pos: Vec3, vel: Vec3): void {
    const item = this.items.get(itemId);
    if (!item) return;
    this.detachItem(item);
    if (item.carriedBy) {
      const p = this.players.get(item.carriedBy);
      if (p && p.carrying === itemId) {
        p.carrying = null;
        if (item.kind === 'walkie') p.talking = false;
      }
    }
    Object.assign(item, {
      carriedBy: null,
      socket: null,
      resting: false,
      thrownBy: null,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      vx: vel.x,
      vy: vel.y,
      vz: vel.z,
    });
  }

  socketItem(itemId: string, socketId: string, pos: Vec3, yaw = 0): void {
    const item = this.items.get(itemId);
    if (!item) return;
    this.detachItem(item);
    if (item.carriedBy) {
      const p = this.players.get(item.carriedBy);
      if (p && p.carrying === itemId) {
        p.carrying = null;
        if (item.kind === 'walkie') p.talking = false;
      }
    }
    item.carriedBy = null;
    item.socket = socketId;
    item.x = pos.x;
    item.y = pos.y;
    item.z = pos.z;
    item.yaw = yaw;
    item.vx = item.vy = item.vz = 0;
    item.resting = true;
    item.thrownBy = null;
  }

  // ---------------------------------------------------------------- tick

  private ctx(rt: PuzzleRuntime, dt: number): PuzzleCtx {
    const sim = this;
    const players = [...this.players.values()];
    return {
      exploration: this.checkpoint?.exploration ?? false,
      time: this.time,
      dt,
      players,
      activePlayers: players.length,
      geom: rt.geom,
      rand: () => this.rng(),
      spawnItem: (item) => this.spawnItem({ owner: rt.plugin.id, ...item }),
      removeItem: (id) => {
        const item = this.items.get(id);
        if (item) this.detachItem(item);
        this.items.delete(id);
        this.forgetLoose(id);
      },
      getItem: (id) => this.items.get(id),
      items: () => [...this.items.values()],
      holders: (iid) => {
        const it=this.interactable(iid);
        if (!it || it.enabled === false) return [];
        return players.filter(p => p.holding === iid &&
          (!p.carrying || canOperateHold(it, this.items.get(p.carrying)?.kind)) &&
          canReach(p, it.x, it.y, it.z, (it.reach ?? 0) + 0.5) && this.canTouch(p, it));
      },
      playersNear: (x, y, z, r, yTol = 1.0) =>
        players.filter(
          (p) => Math.hypot(p.x - x, p.z - z) <= r && Math.abs(p.y - y) <= yTol,
        ),
      emit: (ev) => this.events.push(ev),
      sfx: (name, at) => this.sfx(name, at),
      dispenseReward(at, opts) {
        const gourd = sim.spawnItem({
          kind: 'gourd',
          color: rt.plugin.rewardColor,
          x: at.x,
          y: at.y,
          z: at.z,
          owner: rt.plugin.id,
          rewardOf: rt.plugin.id,
          thrownBy: 'dispenser',
          thrownAt: sim.time,
          ...(opts?.vel
            ? { vx: opts.vel.x, vy: opts.vel.y, vz: opts.vel.z }
            : {}),
        });
        rt.rewardItemId = gourd.id;
        // Full hands leave the reward at the dispenser instead of displacing what the player holds.
        if (opts?.toPlayer) sim.giveItem(gourd.id, opts.toPlayer);
        sim.events.push({
          type: 'confetti',
          x: at.x,
          y: at.y + 0.5,
          z: at.z,
          color: rt.plugin.rewardColor,
        });
        sim.sfx('gourd', at);
        return gourd;
      },
      socketItem: (itemId, socketId, pos, yaw) =>
        this.socketItem(itemId, socketId, pos, yaw),
      giveItem: (itemId, playerId) => this.giveItem(itemId, playerId),
      launchItem: (itemId, pos, vel) => this.launchItem(itemId, pos, vel),
    };
  }

  sfx(
    name: SfxName,
    at: { x: number; y: number; z: number },
    by?: string,
  ): void {
    this.events.push({ type: 'sfx', name, x: at.x, y: at.y, z: at.z, by });
  }

  tick(dt: number): void {
    this.time += dt;
    this.companions.tick(dt);
    this.positionRiders();

    for (const p of this.players.values()) {
      this.tryStand(p);
      if (!this.hasWalkie(p) || this.walkieJammed(p)) p.talking = false;
      const carried = p.carrying ? this.items.get(p.carrying) : undefined;
      const wantsLift =
        !!carried &&
        (oneHanded(carried.kind)
          ? p.rightArm === 'up'
          : p.leftArm === 'up' && p.rightArm === 'up');
      const k = 1 - Math.exp(-18 * dt);
      p.carryLift =
        (p.carryLift ?? 0) + ((wantsLift ? 1 : 0) - (p.carryLift ?? 0)) * k;
      const single = !!carried && oneHanded(carried.kind);
      p.carryPoint =
        (p.carryPoint ?? 0) +
        ((single && p.rightArm === 'point' ? 1 : 0) - (p.carryPoint ?? 0)) * k;
      p.carrySide =
        (p.carrySide ?? 0) +
        ((single && p.rightArm === 'side' ? 1 : 0) - (p.carrySide ?? 0)) * k;
      if (p.signal && this.time > p.signalUntil) p.signal = 0;
      if (p.holding) {
        const it = this.interactable(p.holding);
        if (
          !it ||
          it.enabled === false ||
          !canReach(p, it.x, it.y, it.z, (it.reach ?? 0) + 0.5)
        )
          p.holding = null;
      }
    }

    this.stepKicks();
    this.stepItems(dt);

    for (const f of this.flares) {
      f.vy -= (f.vy > 0 ? 9 : 1.2) * dt;
      f.vx *= 0.995;
      f.vz *= 0.995;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.z += f.vz * dt;
    }
    this.flares = this.flares.filter((f) => this.time - f.born < 14);

    if (this.mirror) return;
    for (const rt of this.puzzles.values()) {
      const ctx = this.ctx(rt, dt);
      rt.plugin.tick?.(rt.state, ctx);
      rt.plugin.syncGeometry?.(rt.state, rt.geom, this.time);
      if (this.checkpoint?.exploration) rt.plugin.openExploration?.(rt.state, rt.geom);
      if (!rt.solved && rt.plugin.isSolved(rt.state)) {
        rt.solved = true;
        rt.solvedAt = this.time;
        const d = rt.geom.dispense;
        this.events.push({
          type: 'solved',
          puzzleId: rt.plugin.id,
          x: d.x,
          y: d.y,
          z: d.z,
        });
        this.sfx('success', d);
      }
    }
  }

  /** Applies a bot/companion intent for one step. */
  applyIntent(id: string, intent: BotIntent, dt: number): void {
    const p = this.players.get(id);
    if (!p) return;
    if (intent.yaw !== undefined) p.yaw = intent.yaw;
    if (intent.pitch !== undefined) p.pitch = intent.pitch;
    this.movePlayer(
      id,
      {
        moveX: intent.moveX ?? 0,
        moveZ: intent.moveZ ?? 0,
        sprint: intent.sprint,
        jump: intent.jump,
      },
      dt,
    );
    for (const a of intent.actions ?? []) this.act(id, a);
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  /** Export completed puzzles, progression machines and their physical rewards, never live attempts. */
  exportSave(): IslandSave {
    // A different deal after every load, without consuming gameplay randomness during autosaves.
    this.saveSeed = (this.saveSeed + 0x6d2b79f5) >>> 0;
    const puzzles: IslandSave['puzzles'] = {};
    for (const [id, rt] of this.puzzles) {
      const solved = rt.solved || rt.plugin.isSolved(rt.state);
      puzzles[id] = { solved, solvedAt: solved ? rt.solvedAt ?? this.time : null,
        rewardItemId: solved ? rt.rewardItemId : null,
        ...(rt.plugin.persist ? { state: rt.plugin.persist(rt.state) } : {}) };
    }
    const items = [...this.items.values()]
      .filter((item) => item.kind === 'gourd' || item.kind === 'key' || item.kind === 'keyBlank')
      .map((item): ItemState => ({
        id: item.id, kind: item.kind, color: item.color, x: item.x, y: item.y, z: item.z, yaw: item.yaw,
        owner: item.owner, ...(item.rewardOf ? { rewardOf: item.rewardOf } : {}),
        ...(item.cutStage !== undefined ? { cutStage: item.cutStage } : {}),
        socket: item.kind === 'gourd' ? item.socket : null,
        carriedBy: null, stowed: null, vx: 0, vy: 0, vz: 0, thrownBy: null, thrownAt: -10, resting: true,
      }));
    // Detach plugin-owned arrays, so later ticks cannot mutate the exported save.
    return validateIslandSave({ format: 'big-walking-save', version: 1,
      savedAt: new Date().toISOString(), seed: this.saveSeed,
      dayOffset: dayPhase(this.time, this.dayOffset) * DAY_CYCLE_SECONDS,
      ...(this.checkpoint ? { checkpoint: this.checkpoint } : {}), puzzles, items });
  }

  /** Load before admitting players. Props and unfinished deals are re-created, with every seal open. */
  importSave(value: unknown): void {
    if (this.players.size) throw new Error('Load an island save before joining players');
    const save = validateIslandSave(value);
    const savedItems = new Map(save.items.filter((item) =>
      (!item.owner || this.puzzles.has(item.owner)) &&
      (!item.rewardOf || (this.puzzles.has(item.rewardOf) && save.puzzles[item.rewardOf]?.solved)),
    ).map((item) => [item.id, item]));
    const restoreContext = (rt: PuzzleRuntime): PuzzleCtx => ({
      ...this.ctx(rt, 0), items: () => [...savedItems.values()], getItem: (id) => savedItems.get(id),
    });
    // Validate plugin data before changing any live state. Hooks may only mutate the supplied state.
    for (const [id, saved] of Object.entries(save.puzzles)) {
      const rt = this.puzzles.get(id);
      if (rt?.plugin.restore && saved.state === undefined) throw new Error('Missing saved progression state');
      if (rt && !rt.plugin.rewardless && saved.rewardItemId !== null) {
        const reward = savedItems.get(saved.rewardItemId);
        if (reward?.kind !== 'gourd' || reward.rewardOf !== id) throw new Error('Invalid saved puzzle reward');
      }
      if (rt?.plugin.restore && saved.state !== undefined)
        rt.plugin.restore(saved.state, JSON.parse(JSON.stringify(rt.state)), restoreContext(rt));
    }
    const starterItems = [...this.items.values()].filter((item) => !item.owner && item.id.startsWith('starter-'));
    this.items.clear();
    const reservedIds = [...save.items.map((item) => item.id), ...Object.values(save.puzzles).map((p) => p.rewardItemId ?? '')];
    this.nextId = 1;
    for (const id of reservedIds) {
      if (/^i\d+$/.test(id)) {
        const n = Number(id.slice(1));
        if (Number.isSafeInteger(n) && n < 1e9) this.nextId = Math.max(this.nextId, n + 1);
      }
    }
    this.rng = mulberry32(save.seed);
    this.saveSeed = save.seed;
    this.time = 0;
    this.dayOffset = save.dayOffset ?? 0;
    this.checkpoint = save.checkpoint;
    this.flares = [];
    this.footMotions = [];
    this.pendingKicks.clear();
    this.standRequests.clear();
    // Traversal clocks belong to the old world (and its old time base); loaded items are judged afresh.
    this.footing.clear();
    this.looseSince.clear();
    this.strandedSince.clear();
    this.restChecked.clear();
    for (const item of starterItems) this.spawnItem({ ...item, carriedBy: null, stowed: null, socket: null });
    for (const [id, rt] of this.puzzles) {
      rt.solved = false;
      rt.solvedAt = null;
      rt.rewardItemId = null;
      rt.state = rt.plugin.createState(this.ctx(rt, 0));
      const saved = save.puzzles[id];
      if (saved) {
        if (saved.state !== undefined) rt.plugin.restore?.(saved.state, rt.state, restoreContext(rt));
        if (saved.solved) rt.plugin.restoreSolved?.(rt.state, this.ctx(rt, 0), saved.rewardItemId !== null);
        rt.solved = saved.solved;
        rt.solvedAt = saved.solved ? 0 : null;
        rt.rewardItemId = saved.rewardItemId;
      }
      rt.plugin.syncGeometry?.(rt.state, rt.geom, 0);
      if (this.checkpoint?.exploration) rt.plugin.openExploration?.(rt.state, rt.geom);
    }
    for (const saved of save.items) {
      const rt = saved.owner ? this.puzzles.get(saved.owner) : undefined;
      if (saved.owner && !rt) continue;
      if (saved.rewardOf && !this.puzzles.get(saved.rewardOf)?.solved) continue;
      const receiver = saved.socket ? this.interactIndex.get(saved.socket) : undefined;
      // Only durable progression receivers keep sockets; cuts in flight restart from their last stage.
      const socket = saved.kind === 'gourd' && receiver?.rt.plugin.persist && receiver.it.accepts?.includes('gourd')
        ? receiver.it : undefined;
      let safe: Vec3 = socket ?? rt?.geom.spawns[0] ?? { ...SPAWN, y: terrainHeight(SPAWN.x, SPAWN.z) };
      // A loose reward must rest on walkable, reachable ground under the slope rules, or it would tumble
      // off and start the lost-item clock; otherwise use the same home a lost item would go to.
      if (!socket) {
        const g = this.physics.groundAt(safe.x, safe.z, safe.y + 0.5);
        const spot = { x: safe.x, y: g + ITEM_RADIUS[saved.kind], z: safe.z };
        if (g < DEEP_WATER || this.physics.steepAt(safe.x, safe.z, g + 0.5) || !this.itemReachable(spot))
          safe = this.itemHome({ ...spot, kind: saved.kind, owner: saved.owner } as ItemState);
      }
      const x = safe.x, z = safe.z;
      const y = socket ? socket.y + 0.15 : this.physics.groundAt(x, z, safe.y + 0.5) + ITEM_RADIUS[saved.kind];
      this.spawnItem({ id: saved.id, kind: saved.kind, color: saved.color, owner: saved.owner,
        ...(saved.rewardOf ? { rewardOf: saved.rewardOf } : {}),
        ...(saved.cutStage !== undefined ? { cutStage: saved.cutStage } : {}),
        x, y, z, yaw: saved.yaw, socket: socket?.id ?? null, resting: true });
    }
    this.events = [];
  }

  snapshot(events: SimEvent[] = []): WorldSnapshot {
    const puzzles: WorldSnapshot['puzzles'] = {};
    for (const [id, rt] of this.puzzles)
      puzzles[id] = {
        state: rt.state,
        solved: rt.solved,
        solvedAt: rt.solvedAt,
      };
    return {
      t: this.time,
      dayOffset: this.dayOffset,
      ...(this.checkpoint ? { checkpoint: this.checkpoint } : {}),
      players: [...this.players.values()],
      items: [...this.items.values()],
      flares: this.flares,
      puzzles,
      events,
    };
  }

  /** Networked client: adopt the authoritative snapshot, keeping our own predicted locomotion. */
  applySnapshot(snap: WorldSnapshot, localId: string | null): void {
    this.time = snap.t;
    this.dayOffset = snap.dayOffset;
    this.checkpoint = snap.checkpoint;
    const seen = new Set<string>();
    for (const sp of snap.players) {
      seen.add(sp.id);
      const cur = this.players.get(sp.id);
      if (!cur) {
        this.players.set(sp.id, { ...sp });
        continue;
      }
      if (sp.id === localId) {
        const keepPos = !sp.ridingOn && cur.tp === sp.tp;
        const { x, y, z, vy, grounded, yaw, pitch, speed, slipX, slipZ, slideSpeed, fallImpactAt, stumbleUntil } = cur;
        Object.assign(cur, sp);
        // The server never steps our locomotion, so its slip/slide momentum for us is stale.
        if (keepPos) {
          Object.assign(cur, { x, y, z, vy, grounded, speed, slipX, slipZ, slideSpeed });
          if (stumbleUntil !== undefined && stumbleUntil > this.time && (sp.stumbleUntil === undefined || sp.stumbleUntil < stumbleUntil)) {
            cur.stumbleUntil = stumbleUntil;
            cur.fallImpactAt = fallImpactAt;
          }
        }
        cur.yaw = yaw;
        cur.pitch = pitch;
      } else Object.assign(cur, sp);
    }
    for (const id of [...this.players.keys()]) {
      if (seen.has(id)) continue;
      this.players.delete(id);
      this.recentMotion.delete(id);
    }

    const seenItems = new Set<string>();
    for (const si of snap.items) {
      seenItems.add(si.id);
      const cur = this.items.get(si.id);
      if (cur) Object.assign(cur, si);
      else this.items.set(si.id, { ...si });
    }
    for (const id of [...this.items.keys()])
      if (!seenItems.has(id)) {
        this.items.delete(id);
        this.forgetLoose(id);
      }

    this.flares = snap.flares;
    for (const [id, ps] of Object.entries(snap.puzzles)) {
      const rt = this.puzzles.get(id);
      if (!rt) continue;
      rt.state = ps.state;
      rt.solved = ps.solved;
      rt.solvedAt = ps.solvedAt;
      rt.plugin.syncGeometry?.(rt.state, rt.geom, this.time);
      if (this.checkpoint?.exploration) rt.plugin.openExploration?.(rt.state, rt.geom);
    }
    this.events.push(...snap.events);
  }

  /** Hands position helper re-exported for renderers. */
  handsOf(p: PlayerState): Vec3 {
    return handsPos(p);
  }

  get handHeight(): number {
    return HAND_HEIGHT;
  }
}
