import type { CheckpointOrigin } from './island-save';
import type { Vec3 } from './math/vec';

/** Multi-tone character palettes (VISUAL_AND_MOTION_BIBLE.md §3.3), plus extras for bots and late joiners. */
export interface Palette {
  name: string;
  head: string;
  thorax: string;
  pelvis: string;
  arms: string;
  legs: string;
  laser: string;
}

export const PALETTES: Palette[] = [
  {
    name: 'Cobalt',
    head: '#466d95',
    thorax: '#6e3b1e',
    pelvis: '#132c5c',
    arms: '#6e3b1e',
    legs: '#132c5c',
    laser: '#4aa3ff',
  },
  {
    name: 'Crimson',
    head: '#8e1b3a',
    thorax: '#c58b18',
    pelvis: '#355c8a',
    arms: '#c58b18',
    legs: '#355c8a',
    laser: '#ff4a6b',
  },
  {
    name: 'Tangerine',
    head: '#c94a14',
    thorax: '#222426',
    pelvis: '#6c6d68',
    arms: '#222426',
    legs: '#6c6d68',
    laser: '#ff9a2e',
  },
  {
    name: 'Teal',
    head: '#1c7c54',
    thorax: '#b8291c',
    pelvis: '#b4c472',
    arms: '#b8291c',
    legs: '#8ea452',
    laser: '#3dff8b',
  },
  {
    name: 'Plum',
    head: '#5b2a6e',
    thorax: '#e8c9a8',
    pelvis: '#e3dccf',
    arms: '#e8c9a8',
    legs: '#d9d1c4',
    laser: '#c77dff',
  },
  {
    name: 'Sunflower',
    head: '#d9a400',
    thorax: '#2d5d9f',
    pelvis: '#d95b2b',
    arms: '#2d5d9f',
    legs: '#d95b2b',
    laser: '#ffe14a',
  },
];

export type Pose = 'stand' | 'sit' | 'crouch';
export type ArmPose = 'down' | 'point' | 'up' | 'side';
/** First person only; binoculars and mounted telescopes are the only alternate views. */
export type CameraMode = 'first';

export interface PlayerState {
  id: string;
  name: string;
  palette: number;
  isBot: boolean;
  x: number;
  y: number;
  z: number;
  vy: number;
  grounded: boolean;
  yaw: number;
  pitch: number;
  /** Horizontal speed this frame (drives the walk cycle). */
  speed: number;
  pose: Pose;
  /** Independent, held arm intent; optional for legacy NPCs/snapshots. */
  leftArm?: ArmPose;
  rightArm?: ArmPose;
  /** Deterministic carry blends shared by item physics and hand renderers. */
  carryLift?: number;
  carryPoint?: number;
  carrySide?: number;
  kickAt?: number;
  slideSpeed?: number;
  /** Slip velocity on too-steep natural ground (see physics.ts MAX_WALK_SLOPE). */
  slipX?: number;
  slipZ?: number;
  /** Bracing with both arms up so a friend can climb onto the shoulders. */
  brace: boolean;
  /** Id of the player whose shoulders we stand on. */
  ridingOn: string | null;
  carrying: string | null;
  /** Wearables are fitted by a teammate. Each provides one independent storage slot. */
  backpack?: boolean;
  belt?: boolean;
  backItem?: string | null;
  hipItem?: string | null;
  /** Interactable id currently held down (cranks, pedals). */
  holding: string | null;
  /** Brief, authoritative reach gesture for presses, placement and handovers. */
  reach?: Vec3 & { until: number };
  pointing: boolean;
  zoom: boolean;
  /** Finger-count hand signal 0..4 (0 = none). */
  signal: number;
  signalUntil: number;
  /** Walkie-talkie channel 1..4 and whether push-to-talk is down. */
  channel: number;
  talking: boolean;
  /** Time of the last jump (for squash & stretch). */
  jumpAt: number;
  /** Simulation times for the last hard landing and when footing fully recovers. */
  fallImpactAt?: number;
  stumbleUntil?: number;
  /** Bumped whenever the simulation teleports this player (stack dismount, respawn). */
  tp: number;
}

export type ItemKind =
  | 'gourd'
  | 'tablet'
  | 'bulb'
  | 'keyBlank'
  | 'key'
  | 'timer'
  | 'walkie'
  | 'backpack'
  | 'belt'
  | 'map'
  | 'compass'
  /** Red-and-white relay ball: whoever holds it cannot walk (S1-6). */
  | 'heavyBall'
  /** Golden Head mask, worn over the head: the wearer is all but blind (S3-4). */
  | 'goldenHead'
  /** Blue tea kettles used as floor-grid markers (playground rooms). */
  | 'kettle'
  /** Portable speaker box that loops its own melody (singing booths). */
  | 'speaker';

export interface ItemState {
  id: string;
  kind: ItemKind;
  color: string;
  /** Symbol index for tablets; melody index for speakers. */
  symbol?: number;
  /** Tuning belongs to a physical walkie, so passing it preserves its channel. */
  radioChannel?: number;
  cutStage?: number;
  tileSet?: 'symbol' | 'pose' | 'count';
  stowed?: 'back' | 'hip' | null;
  /** Last physical motion segment, used for swept hoop scoring. */
  previous?: Vec3;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  carriedBy: string | null;
  /** Interactable id of the socket/peg/pot holding this item. */
  socket: string | null;
  resting: boolean;
  thrownBy: string | null;
  thrownAt: number;
  /** Puzzle that owns this item (for respawns). */
  owner: string | null;
  /** Gourds dispensed as puzzle rewards remember which puzzle produced them. */
  rewardOf?: string;
  /** Ticking timer spheres: sim time the fuse runs out (null = not lit) and the fuse length. */
  fuseEnd?: number | null;
  fuseTotal?: number;
}

export interface FlareState {
  id: string;
  owner: string;
  color: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  born: number;
}

export type BotOrderKind =
  | 'follow'
  | 'stay'
  | 'brace'
  | 'hold'
  | 'use'
  | 'fetch'
  | 'climb'
  | 'goto';

export interface BotOrder {
  kind: BotOrderKind;
  target?: string;
  x?: number;
  z?: number;
  /** Player who gave the order. */
  by?: string;
}

/** Everything a player (human or bot) can ask the simulation to do. */
export type SimAction =
  | { type: 'exploreTeleport'; x: number; z: number }
  | { type: 'interact'; target?: string | null }
  | { type: 'holdEnd' }
  | { type: 'drop' }
  | { type: 'holster'; slot: 'back' | 'hip' }
  | { type: 'throw'; dir: Vec3; power: number }
  | { type: 'brace'; on: boolean }
  | { type: 'climb'; target?: string }
  | { type: 'dismount' }
  | { type: 'sit'; on: boolean }
  | { type: 'crouch'; on: boolean }
  | { type: 'arms'; left: ArmPose; right: ArmPose }
  | { type: 'kick' }
  | { type: 'point'; on: boolean }
  | { type: 'zoom'; on: boolean }
  | { type: 'signal'; count: number }
  | { type: 'flare' }
  | { type: 'walkie'; talking?: boolean; channel?: number }
  | { type: 'order'; order: BotOrder; bot?: string };

export type SfxName =
  | 'pickup'
  | 'drop'
  | 'place'
  | 'press'
  | 'chime'
  | 'tick'
  | 'buzz'
  | 'success'
  | 'gourd'
  | 'clunk'
  | 'grind'
  | 'whoosh'
  | 'swish'
  | 'alarm'
  | 'hiss'
  | 'climb'
  | 'flare'
  | 'bridge'
  | 'ratchet'
  | 'chatter';

export type SimEvent =
  | { type: 'sfx'; name: SfxName; x: number; y: number; z: number; by?: string }
  | { type: 'solved'; puzzleId: string; x: number; y: number; z: number }
  | { type: 'confetti'; x: number; y: number; z: number; color: string };

export interface PuzzleSnapshot {
  state: unknown;
  solved: boolean;
  solvedAt: number | null;
}

export interface WorldSnapshot {
  checkpoint?: CheckpointOrigin;
  t: number;
  /** Island clock offset in seconds; stable for this live room. */
  dayOffset: number;
  players: PlayerState[];
  items: ItemState[];
  flares: FlareState[];
  puzzles: Record<string, PuzzleSnapshot>;
  events: SimEvent[];
}

/** Client -> server transform update (client-authoritative locomotion). */
export interface TransformMsg {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  speed: number;
  vy: number;
  grounded: boolean;
  /** The teleport counter the client last saw; the server ignores transforms from before its last teleport. */
  tp?: number;
}

export const REACH_UP = 2.75;
export const REACH_DOWN = 0.7;
export const REACH_HORIZONTAL = 1.9;
/** Height of a standing character's shoulders where a friend stands when stacked. */
export const STACK_HEIGHT = 2.05;
export const HAND_HEIGHT = 1.25;

export const GOURD_COLORS = {
  starter: '#2ea836',
  red: '#d92b2b',
  purple: '#7e22ce',
};

export const SERVER_TICK_HZ = 20;

/**
 * Bumped whenever client and room server stop understanding each other (2: delta world updates; 3: shared day offset; 4: checkpoint creation and exploration travel). Joins send it,
 * so a tab still running an older page after the host updates is told to reload instead of freezing.
 */
export const PROTOCOL_VERSION = 4;
export const PROTOCOL_MISMATCH = 'The game on this server was updated. Reload the page to get the new version, then rejoin with your crew code.';
