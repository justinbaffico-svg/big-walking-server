import type { Vec3 } from './math/vec';
import type {
  ItemKind,
  ItemState,
  PlayerState,
  SfxName,
  SimEvent,
} from './protocol';
import type { BotPlanCtx, BotTask } from './sim/bots';
import type { AnchorFrame } from './world/terrain';
import type { Solid, BoxSolid } from './world/physics';

/** Barriers are part of shared geometry, so prediction, server and solvers use identical rules. */
export interface DoorSolid extends BoxSolid {
  id: string;
  onOpenResetAndRerandomize: true;
}
export interface TurnstileSolid extends BoxSolid {
  id: string;
  stripCarriedItemsOnPass: true;
  /** Safe drop point on the exterior side, clear of the rotating arms. */
  outside: Vec3;
}
export interface ZoneAudioRules {
  soundproof?: boolean;
  disableWalkie?: boolean;
  stripCarriedItemsOnEntry?: boolean;
  /** Only these kinds are dropped at the threshold (e.g. walkies left at the door). */
  stripKindsOnEntry?: ItemKind[];
  /** Noise-cancelling headphones: a seated listener here hears nothing but voice links into the zone. */
  headphones?: boolean;
}
/**
 * One-way voice path (intercom, live microphone). A speaker inside `fromZone` (holding `holdId` when
 * set) is heard at full volume by listeners in `toZone`, through soundproofing and at any distance.
 * Never the other way round.
 */
export interface VoiceLink {
  id: string;
  fromZone: string;
  toZone: string;
  holdId?: string;
  enabled?: boolean;
}
export interface PuzzleZone extends BoxSolid, ZoneAudioRules {
  id: string;
  /** Acoustic seal is active only while this door solid is enabled. */
  doorId?: string;
  /** Each marked chamber needs a player before the linked doors can seal. */
  requiredForSeal?: boolean;
}

/**
 * The PuzzlePlugin contract. Every puzzle lives in its own module
 * (packages/shared/src/puzzles/<id>.ts for logic + packages/client/src/puzzles/<id>/ for visuals)
 * and is registered in one line. Puzzle logic never lives in the player controller or room code.
 */

export type InteractKind =
  | 'button'
  | 'hold'
  | 'socket'
  | 'dial'
  | 'lever'
  | 'scope'
  | 'box'
  | 'crank'
  | 'talk';

export interface Interactable {
  id: string;
  kind: InteractKind;
  x: number;
  y: number;
  z: number;
  /** Items a socket accepts. */
  accepts?: ItemKind[];
  /** Guidance while holding the right kind of item. The puzzle still
   * checks the item and helper at the instant of placement. */
  placement?: { color?: string; owner?: string; mismatch: string; hold?: string };
  /** A foot pedal can be operated with a handheld radio. Other holds require empty hands. */
  allowWalkie?: boolean;
  /** Verb shown in the 2D HUD prompt (never as floating 3D text). */
  verb?: string;
  /** Keep the centre clear when the operator must watch another player. */
  watchPartner?: boolean;
  /** Extra horizontal reach tolerance in metres. */
  reach?: number;
  enabled?: boolean;
  /** Telescopes: the point the mounted view initially aims at, and its field of view in degrees. */
  aim?: Vec3;
  fov?: number;
}

export interface PuzzleGeometry {
  frame: AnchorFrame;
  interactables: Interactable[];
  solids: Solid[];
  doors?: DoorSolid[];
  turnstiles?: TurnstileSolid[];
  zones?: PuzzleZone[];
  voiceLinks?: VoiceLink[];
  /** Suggested start points for bots / test players. */
  spawns: Vec3[];
  /** Where the reward gourd appears. */
  dispense: Vec3;
  /** Named world points for bot paths and visuals. */
  points: Record<string, Vec3>;
}

export interface PuzzleCtx {
  readonly exploration?: boolean;
  readonly time: number;
  readonly dt: number;
  readonly players: PlayerState[];
  /** Humans + bots currently in the world (puzzles scale to this). */
  readonly activePlayers: number;
  readonly geom: PuzzleGeometry;
  rand(): number;
  spawnItem(
    item: Partial<ItemState> & Pick<ItemState, 'kind' | 'x' | 'y' | 'z'>,
  ): ItemState;
  removeItem(id: string): void;
  getItem(id: string): ItemState | undefined;
  items(): ItemState[];
  /** Players currently holding the given hold-interactable. */
  holders(interactableId: string): PlayerState[];
  /** Players whose feet are within r (XZ) of a point and within yTol vertically. */
  playersNear(
    x: number,
    y: number,
    z: number,
    r: number,
    yTol?: number,
  ): PlayerState[];
  emit(ev: SimEvent): void;
  sfx(name: SfxName, at: Vec3): void;
  /** Spawns this puzzle's reward gourd, optionally straight into a player's arms. */
  dispenseReward(at: Vec3, opts?: { toPlayer?: string; vel?: Vec3 }): ItemState;
  /** Snaps an item into a socket at a fixed pose. */
  socketItem(itemId: string, socketId: string, pos: Vec3, yaw?: number): void;
  /** Moves an item into a player's hands. */
  /** False when the player's hands are already full (one held object at a time). */
  giveItem(itemId: string, playerId: string): boolean;
  /** Releases an item from whoever holds it and launches it from a point. */
  launchItem(itemId: string, pos: Vec3, vel: Vec3): void;
}

export interface InteractEvent {
  player: PlayerState;
  target: Interactable;
  carried: ItemState | null;
}

export interface PuzzlePlugin<S = any> {
  id: string;
  title: string;
  catalog: number;
  anchorId: string;
  rewardColor: string;
  minPlayers: number;
  idealPlayers: number;
  /** Progression machines (hub, tower receivers) don't dispense a reward gourd. */
  rewardless?: boolean;
  build(frame: AnchorFrame): PuzzleGeometry;
  createState(ctx: PuzzleCtx): S;
  /** Durable progression only. Unfinished attempts always start from createState on load. */
  persist?(state: S): unknown;
  /** Validate and restore durable progression into a freshly created state. May reject bad data. */
  restore?(saved: unknown, state: S, ctx: PuzzleCtx): void;
  /** Reapply completion to fresh props without restoring seals, timers or private clue deals. */
  restoreSolved?(state: S, ctx: PuzzleCtx, rewardIssued: boolean): void;
  /** Return true when the interaction was consumed. */
  interact?(state: S, ev: InteractEvent, ctx: PuzzleCtx): boolean;
  /** A moving throw reached a player's hands. Ordinary pickups and handovers never fire this. */
  onCatch?(state: S, item: ItemState, from: string, receiver: PlayerState, ctx: PuzzleCtx): void;
  tick?(state: S, ctx: PuzzleCtx): void;
  /** Update dynamic interactable positions / solid toggles from state (runs on server and client). */
  syncGeometry?(state: S, geom: PuzzleGeometry, time: number): void;
  /** Geometry-only exploration bypass; reducers and completion stay authentic and playable. */
  openExploration?(state: S, geom: PuzzleGeometry): void;
  isSolved(state: S): boolean;
  /**
   * Test companions only (`?bots=N`): interactables a bot riding on someone's shoulders should use right
   * now, typically targets that are out of reach from the ground. Bots still check reach and hands.
   */
  riderTargets?(state: S, geom: PuzzleGeometry): string[];
  /** Scripted solver used by verifyWithBots: one task per bot. */
  bots(ctx: BotPlanCtx): BotTask[];
}

export function definePuzzle<S>(p: PuzzlePlugin<S>): PuzzlePlugin<S> {
  return p;
}
