import {
  NPCS,
  dayPhase,
  timeOfDayOffset,
  type TimeOfDay,
  ROLE_TITLE,
  type GleanHqState,
  type ArmPose,
  PALETTES,
  SERVER_TICK_HZ,
  SPAWN,
  createIslandSim,
  createCheckpointSim,
  findFocus,
  type FocusTarget,
  type SimAction,
  type SimEvent,
  type TransformMsg,
  type WorldSim,
  type WorldSnapshot,
} from '@bigwalk/shared';
import { InputManager } from '../core/InputManager';
import type { ControllerFamily } from '../core/inputLogic';
import { browserStorage, loadLook, lookVibration, sanitizeLook, saveLook, type LookSettings } from '../core/lookSettings';
import { Haptics } from '../core/haptics';
import { GRAPHICS_QUALITIES, loadGraphics, sanitizeGraphics, saveGraphics, resolveGraphics, type GraphicsSettings, type GraphicsProfile, type GraphicsQuality } from '../core/graphicsSettings';
import type { FrameMeasurement } from '../core/GraphicsProbe';
import { gleanVoiceClipId } from '../fx/voiceover';
import type { Net } from './net';
import { RemoteMotion } from './remoteMotion';

export interface GameOptions {
  initialController?: ControllerFamily;
  online: boolean;
  bots: number;
  name: string;
  serverUrl?: string;
  roomId?: string;
  saveCode?: string;
  checkpoint?: string;
  unlock?: boolean;
  at?: string;
  tod?: TimeOfDay;
}

export interface Toast {
  id: number;
  text: string;
  color?: string;
  until: number;
}

/**
 * The focus as the HUD keeps it. While the same target stays focused the first object is reused, so its
 * coordinates go stale; they are left out of the type so nothing reads them.
 */
export type HudFocus = Pick<FocusTarget, 'id' | 'kind' | 'verb' | 'interactKind' | 'hint'>;

export interface HudState {
  focus: HudFocus | null;
  carrying: string | null;
  /** Wearing a backpack or belt: stow / retrieve is on offer. */
  equipped: boolean;
  riding: boolean;
  bracing: boolean;
  stack: 'climb' | 'ready' | 'carrying' | null;
  sitting: boolean;
  zoom: boolean;
  scope: boolean;
  channel: number;
  talking: boolean;
  hasWalkie: boolean;
  walkieJammed: boolean;
  leftArm: ArmPose;
  rightArm: ArmPose;
  crouching: boolean;
  pointing: boolean;
  throwCharge: number;
  help: boolean;
  /** The settings panel owns input while open. */
  settings: boolean;
  look: LookSettings;
  graphics: GraphicsSettings;
  graphicsProfile: GraphicsProfile;
  muted: boolean;
  toasts: Toast[];
  status: string;
  crewSave: { code: string; savedAt: string | null; status: 'saved' | 'error'; message?: string; checkpoint?: string } | null;
  bots: number;
  humans: number;
  gourds: number;
  ready: boolean;
  /** The NPC (or kiosk) line the local player is hearing, shown in the HUD dialogue box. */
  dialogue: Dialogue | null;
  /** Wearing the Golden Head: the view is all but gone. */
  blind: boolean;
  /** Holding something too heavy to walk with. */
  heavy: boolean;
}

export interface Dialogue {
  key: number;
  npc: number;
  clipId: string | null;
  name: string;
  title: string;
  text: string;
  kiosk: boolean;
}

/** `?bots=N` (0–3) is the only way to add test bots; anything missing or malformed means none. */
export function botsFromParam(v: string | null): number {
  const n = Math.floor(Number(v ?? 0));
  return Number.isFinite(n) ? Math.max(0, Math.min(3, n)) : 0;
}

const BOT_NAMES = ['Gumnut', 'Wattle', 'Bilby', 'Quokka', 'Banksia', 'Numbat'];

function readMuted(): boolean {
  try {
    return localStorage.getItem('bigwalk:muted') === '1';
  } catch {
    return false;
  }
}

/** Where `?at=` drops you (handy for testing a specific puzzle). */
const AT: Record<string, string> = {
  '01': '01-blue-pegboard',
  '02': '02-green-stilted-switches',
  '03': '03-yellow-crane-stack',
  '04': '04-cave-telescope-box',
  '05': '05-gourd-hoop-dunk',
  '06': '06-checkerboard-button-room',
  triangles:'06-green-glass-triangles',
  '07': '07-yellow-maze-handoff',
  '08': '08-train-cannon-catch',
  '09': '09-mountain-pose-telescopes',
  tower: 'red-tower',
  hq: 'glean-hq',
  hub: 'hub',
  '10': '10-orange-barn',
  '11': '11-blue-signal',
  '12': '12-seaside-elevator',
  '13': '13-playground-kettles',
  '14': '14-two-cliff-relay',
  '15': '15-dome-mic-check',
  '16': '16-singing-booths',
  '17': '17-golden-head-course',
  '18': '18-turnstile-house',
  '19': '19-one-way-mirror',
  '20': '20-heavy-ball-relay',
};

/** Spawn spots on the main island start with the drawbridge already down. */
const MAIN_ISLAND = new Set(['05', '06', '07', '08', '09', 'tower', 'hq', 'triangles', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20']);

/** World events rumble only when they happen to you, or this close to you (metres). */
export const HAPTIC_SFX_RADIUS = 8;
export const HAPTIC_SOLVE_RADIUS = 30;

/** Whether a world event at `e` is within `r` metres of `me`, height included (Game.rumbleFor). */
export function hapticEventNear(e: { x: number; y: number; z: number }, me: { x: number; y: number; z: number }, r: number): boolean {
  return Math.hypot(e.x - me.x, e.y - me.y, e.z - me.z) <= r;
}

/** Transform send interval, matched to the server tick. */
const TF = 1 / SERVER_TICK_HZ;

/** Interactable ids of the Glean HQ crowd, built once instead of every frame of a conversation. */
const NPC_TARGETS = NPCS.map((_, i) => `hq:npc:${i}`);

/**
 * Same target and same prompt. `id` matters even though it is never shown: interacting sends it, so
 * moving from one "Press" button to the next must switch. Coordinates are ignored (no reader).
 */
function sameFocus(a: HudFocus | null, b: HudFocus | null): boolean {
  return a === b || (!!a && !!b && a.id === b.id && a.kind === b.kind && a.verb === b.verb && a.hint === b.hint && a.interactKind === b.interactKind);
}

/** Compares a map's keys, in order, with a cached list; on any difference refreshes the list and returns true. */
function syncKeys(map: ReadonlyMap<string, unknown>, cache: string[]): boolean {
  if (map.size === cache.length) {
    let i = 0;
    let same = true;
    for (const k of map.keys()) if (k !== cache[i++]) { same = false; break; }
    if (same) return false;
  }
  cache.length = 0;
  for (const k of map.keys()) cache.push(k);
  return true;
}

/**
 * One running game: the world simulation (authoritative offline, mirrored online), the local
 * player, input, camera mode, time of day and a tiny store the React HUD subscribes to.
 */
export class Game {
  readonly sim: WorldSim;
  readonly input: InputManager;
  /** Rumble for the active controller; silent on keyboard, mouse and touch (see core/haptics.ts). */
  readonly haptics: Haptics;
  /** Set by App when voice exists (online). Asynchronous: the real result arrives through setVoiceState. */
  toggleMicrophone?: () => void;
  /**
   * App's microphone state (voiceOn / voiceBusy), mirrored here by the always-mounted SettingsPanel, so
   * controller feedback can describe the actual transition instead of guessing.
   */
  micState = { on: false, busy: false };
  private micToastPending = false;
  readonly online: boolean;
  /** Online only: remote players drawn a little in the past from snapshot history (game/remoteMotion.ts). */
  readonly remotes: RemoteMotion | null;
  localId: string;
  net: Net | null = null;
  /** Sound toggle (M); persisted per browser. */
  muted = readMuted();
  /** Local sound source for the playback lamp. Never sent to other players. */
  auditioning: string | null = null;
  /** Gameplay is strictly first person: the only alternate views are binoculars and mounted telescopes. */
  camera = { mode: 'first' as const, zoom: false, scope: false, scopeId: '' };
  /**
   * The room owns the clock. Mirror physics predicts time between snapshots, but lighting may predict at
   * most two server ticks (100 ms), then holds if the link stalls. Offline uses the same phase function.
   */
  get dayPhase(): number {
    const t = this.online
      ? this.daySnapshotT === null ? 0 : Math.min(this.sim.time, this.daySnapshotT + 0.1)
      : this.sim.time;
    return dayPhase(t, this.sim.dayOffset);
  }
  private daySnapshotT: number | null = null;
  hud: HudState;
  structVersion = 0;
  /** Smoothed raw frame duration for manually captured beta notes, not a device benchmark. */
  frameMs = 0;
  /** Actual 3D pixel density, updated by the renderer (zero until the first frame). */
  renderDpr = 0;
  renderStats: FrameMeasurement | null = null;
  private hudListeners = new Set<() => void>();
  private structListeners = new Set<() => void>();
  private eventListeners = new Set<(e: SimEvent) => void>();
  /** Player and item ids (in map order) at the last structure check. */
  private structPlayers: string[] = [];
  private structItems: string[] = [];
  private tfTimer = 0;
  private toastSeq = 0;
  private clock = 0;

  constructor(readonly opts: GameOptions) {
    this.input = new InputManager(() => this.hud, opts.initialController);
    this.haptics = new Haptics(() => this.input.activeGamepad());
    this.input.onUiFeedback = () => this.haptics.uiTick();
    this.online = opts.online;
    this.remotes = opts.online ? new RemoteMotion() : null;
    const checkpoint = opts.checkpoint ?? (opts.unlock ? 'CP-OPEN' : undefined);
    // Online clients mirror the room's deal. Offline practice owns its own fresh island.
    const seed = opts.online ? undefined : crypto.getRandomValues(new Uint32Array(1))[0];
    this.sim = !opts.online && checkpoint
      ? createCheckpointSim(checkpoint, seed)
      : createIslandSim({ seed, mirror: opts.online, unlockBridge: MAIN_ISLAND.has(opts.at ?? '') });
    this.localId = opts.online ? 'pending' : 'me';
    if (!opts.online) this.sim.dayOffset = timeOfDayOffset(opts.tod);
    const graphics = loadGraphics(browserStorage());
    this.hud = {
      focus: null,
      carrying: null,
      equipped: false,
      riding: false,
      bracing: false,
      stack: null,
      sitting: false,
      zoom: false,
      scope: false,
      channel: 1,
      talking: false,
      hasWalkie: false,
      walkieJammed: false,
      leftArm: 'down', rightArm: 'down', crouching: false,
      pointing: false,
      throwCharge: 0,
      help: false,
      settings: false,
      look: loadLook(browserStorage()),
      graphics,
      graphicsProfile: resolveGraphics(graphics, this.input.isTouchDevice),
      muted: this.muted,
      toasts: [],
      status: opts.online ? 'Connecting…' : 'Offline',
      crewSave: null,
      bots: opts.bots,
      humans: opts.online ? 0 : 1,
      gourds: 0,
      ready: false,
      dialogue: null,
      blind: false,
      heavy: false,
    };
    this.input.applyLookSettings(this.hud.look);
    this.haptics.enabled = lookVibration(this.hud.look);
    if (!opts.online) this.startOffline();
  }

  private startOffline(): void {
    let x = SPAWN.x;
    let z = SPAWN.z;
    let yaw = SPAWN.yaw;
    const atId = this.opts.at ? AT[this.opts.at] ?? this.opts.at : null;
    const rt = atId ? this.sim.puzzles.get(atId) : undefined;
    if (rt) {
      const s = rt.geom.spawns[0];
      x = s.x;
      z = s.z;
      const c = rt.geom.frame;
      yaw = Math.atan2(-(c.x - x), -(c.z - z));
    }
    this.sim.addPlayer(this.localId, { name: this.opts.name, palette: 0, ...(this.sim.checkpoint ? {} : { x, z, yaw }) });
    for (let i = 0; i < this.opts.bots; i++) {
      const id = `bot-${i + 1}`;
      this.sim.addPlayer(id, {
        name: BOT_NAMES[i % BOT_NAMES.length],
        isBot: true,
        palette: (i + 1) % PALETTES.length,
        x: x + Math.cos(i * 2.1 + 1) * 2.6,
        z: z + 2 + Math.sin(i * 2.1 + 1) * 1.5,
        yaw,
      });
      this.sim.companions.enroll(id, this.localId);
    }
  }

  attachNet(net: Net): void {
    this.net = net;
  }

  get me() {
    return this.sim.players.get(this.localId);
  }

  // ------------------------------------------------------------- stores

  subscribeHud = (fn: () => void) => {
    this.hudListeners.add(fn);
    return () => this.hudListeners.delete(fn);
  };
  getHud = () => this.hud;
  getGraphics = () => this.hud.graphics;
  getGraphicsProfile = () => this.hud.graphicsProfile;

  subscribeStruct = (fn: () => void) => {
    this.structListeners.add(fn);
    return () => this.structListeners.delete(fn);
  };
  getStruct = () => this.structVersion;

  onEvent(fn: (e: SimEvent) => void): () => void {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }

  setHud(patch: Partial<HudState>): void {
    let changed = false;
    for (const k in patch) {
      const key = k as keyof HudState;
      if (this.hud[key] !== patch[key]) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    this.hud = { ...this.hud, ...patch };
    this.hudListeners.forEach((fn) => fn());
  }

  toast(text: string, color?: string, seconds = 3.5): void {
    const t: Toast = { id: ++this.toastSeq, text, color, until: this.clock + seconds };
    this.setHud({ toasts: [...this.hud.toasts.slice(-3), t] });
  }

  // ------------------------------------------------------------- actions

  private sendTransform(): void {
    const me = this.me;
    if (!me || !this.net) return;
    const t: TransformMsg = { x: me.x, y: me.y, z: me.z, yaw: me.yaw, pitch: me.pitch, speed: me.speed, vy: me.vy, grounded: me.grounded, tp: me.tp };
    this.net.send('tf', t);
  }

  act(action: SimAction): void {
    if (this.online) {
      // Flush our latest pose first so the server validates reach against where we really are.
      this.sendTransform();
      this.tfTimer = 0;
      this.net?.send('act', action);
      // Cosmetic flags apply instantly for responsiveness; the server confirms.
      if (['point', 'zoom', 'signal', 'walkie', 'sit', 'brace', 'arms', 'crouch'].includes(action.type)) this.sim.act(this.localId, action);
    } else this.sim.act(this.localId, action);
  }

  openSettings(): void {
    if (this.hud.settings) return;
    this.input.setUiOpen(true);
    this.setHud({ settings: true, help: false });
  }

  closeSettings(): void {
    if (this.hud.status.startsWith('Disconnected')) return;
    if (!this.hud.settings) return;
    this.input.setUiOpen(false);
    this.setHud({ settings: false });
  }

  /** Validates, applies to input immediately and persists (blocked storage still applies for this session). */
  setLook(patch: Partial<LookSettings>): void {
    const look = sanitizeLook({ ...this.hud.look, ...patch });
    this.input.applyLookSettings(look);
    this.haptics.enabled = lookVibration(look);
    saveLook(browserStorage(), look);
    this.setHud({ look });
  }

  setGraphics(patch: Partial<GraphicsSettings>): void {
    const graphics = sanitizeGraphics({ ...this.hud.graphics, ...patch });
    saveGraphics(browserStorage(), graphics);
    const graphicsProfile = resolveGraphics(graphics, this.input.isTouchDevice, patch.quality ? undefined : this.hud.graphicsProfile.level);
    this.setHud({ graphics, graphicsProfile });
  }

  /** Transient Auto downshift, never an upgrade and never persisted as a manual preference. */
  lowerAutoGraphics(level: GraphicsQuality): void {
    if (this.hud.graphics.quality !== 'auto' || GRAPHICS_QUALITIES.indexOf(level) >= GRAPHICS_QUALITIES.indexOf(this.hud.graphicsProfile.level)) return;
    this.setHud({ graphicsProfile: resolveGraphics(this.hud.graphics, this.input.isTouchDevice, level) });
    this.toast(`Auto graphics adjusted to ${level} for smoother play`, '#f2c318', 4);
  }

  /** Mirror of App's voice state; also completes a pending "Mic starting…" toast from the controller. */
  setVoiceState(on: boolean, busy: boolean): void {
    if (this.micState.on === on && this.micState.busy === busy) return;
    this.micState = { on, busy };
    if (!this.micToastPending || busy) return;
    this.micToastPending = false;
    // A failed start is already reported by App ("Mic unavailable: …").
    if (on) this.toast('Mic on', '#f2c318', 2);
  }

  /**
   * Controller mic toggle (△ on PlayStation) with a brief toast that matches what App will really do:
   * App ignores the toggle unless the room is Online, turns off (or cancels) synchronously, and starts
   * the microphone asynchronously, so "Mic on" is only shown once it has actually started.
   */
  toggleMicWithToast(): void {
    if (!this.online) return;
    if (!this.toggleMicrophone) {
      this.toast('Microphone unavailable in this session', '#d92b2b', 2);
      return;
    }
    if (this.hud.status !== 'Online') {
      this.toast('Mic waits for the crew connection', '#f2c318', 2);
      return;
    }
    const { on, busy } = this.micState;
    this.toggleMicrophone();
    if (busy || on) {
      this.micToastPending = false;
      this.toast(busy ? 'Mic start cancelled' : 'Mic off', '#f2c318', 2);
    } else {
      this.micToastPending = true;
      this.toast('Mic starting…', '#f2c318', 2);
    }
  }

  toggleMute(): void {
    this.muted = !this.muted;
    try {
      localStorage.setItem('bigwalk:muted', this.muted ? '1' : '0');
    } catch {
      /* storage blocked */
    }
    this.setHud({ muted: this.muted });
  }

  // ------------------------------------------------------------- per frame

  /** What the Glean HQ crowd is saying to us right now (drops when we walk off or after a while). */
  private currentDialogue(): Dialogue | null {
    const rt = this.sim.puzzles.get('glean-hq');
    const me = this.me;
    const state = rt?.state as GleanHqState | undefined;
    const talk = state?.talks?.[this.localId] ?? state?.talk ?? null;
    if (!rt || !me || !talk || talk.by !== this.localId) return null;
    if (this.sim.time - talk.at > 9) return null;
    const it = this.sim.interactable(talk.npc < 0 ? 'hq:kiosk' : NPC_TARGETS[talk.npc] ?? `hq:npc:${talk.npc}`);
    if (it && Math.hypot(it.x - me.x, it.z - me.z) > 7) return null;
    // The line already on screen keeps its object: no new allocation and no HUD notification.
    const key = Math.round(talk.at * 1000) + talk.npc;
    if (this.hud.dialogue?.key === key) return this.hud.dialogue;
    const npc = talk.npc >= 0 ? NPCS[talk.npc] : null;
    return {
      key,
      npc: talk.npc,
      clipId: gleanVoiceClipId(talk.npc, talk.text),
      name: npc ? npc.name : 'Glean Assistant',
      title: npc ? ROLE_TITLE[npc.role] : 'Ask Glean kiosk',
      text: talk.text,
      kiosk: !npc,
    };
  }

  /** Clip ID for whichever Glean line the local player is hearing right now, even before endFrame patches HUD. */
  currentDialogueClipId(): string | null {
    const rt = this.sim.puzzles.get('glean-hq');
    const me = this.me;
    const state = rt?.state as GleanHqState | undefined;
    const talk = state?.talks?.[this.localId] ?? state?.talk ?? null;
    if (!rt || !me || !talk || talk.by !== this.localId) return null;
    if (this.sim.time - talk.at > 9) return null;
    return gleanVoiceClipId(talk.npc, talk.text);
  }

  /**
   * Controller rumble for world feedback near (or caused by) the local player. Puzzle internals stay in
   * the sim: this only reads the public event stream. 'ratchet' is the crank / mill click sound.
   */
  private rumbleFor(e: SimEvent): void {
    const mode = this.input.mode;
    if (mode !== 'gamepad' && mode !== 'touch-gamepad') return;
    if (e.type === 'confetti') return;
    const me = this.me;
    if (!me) return;
    // Full 3D distance: a cutter clunking on the Red Tower roof 21 m up never buzzes someone below.
    const near = (r: number) => hapticEventNear(e, me, r);
    if (e.type === 'solved') {
      if (near(HAPTIC_SOLVE_RADIUS)) this.haptics.solve();
      return;
    }
    if (e.by !== undefined ? e.by !== this.localId : !near(HAPTIC_SFX_RADIUS)) return;
    switch (e.name) {
      case 'buzz': this.haptics.fail(); break;
      case 'place': this.haptics.pickup(); break;
      case 'success': this.haptics.solve(); break;
      case 'ratchet': this.haptics.crankTick(); break;
    }
  }

  /** Drops expired toasts. While none has expired the same array is kept, so the HUD is not notified. */
  private liveToasts(): Toast[] {
    const toasts = this.hud.toasts;
    for (let i = 0; i < toasts.length; i++) if (toasts[i].until <= this.clock) return toasts.filter((t) => t.until > this.clock);
    return toasts;
  }

  /**
   * Adopts a server snapshot (net.ts; `now` = performance.now() / 1000). Remote players keep their drawn pose:
   * the history takes the new poses and the pose at the unchanged render time is written straight back, so a
   * raw snapshot pose is never seen. A welcome is a fresh join: history and clock start over.
   */
  receiveSnapshot(snap: WorldSnapshot, now: number, welcome = false): void {
    if (welcome) this.remotes?.reset();
    this.sim.applySnapshot(snap, welcome ? null : this.localId);
    this.daySnapshotT = snap.t;
    if (!this.remotes) return;
    this.remotes.ingest(snap, this.localId, now);
    this.remotes.writeBack(this.sim, this.localId);
  }

  /**
   * First in every frame, before input and the substeps (`now` = performance.now() / 1000): remote players move
   * to this frame's interpolated pose and riders sit on their bases, so every consumer sees one pose per frame.
   */
  beginFrame(now: number): void {
    if (!this.remotes) return;
    this.remotes.advance(now);
    this.remotes.writeBack(this.sim, this.localId);
  }

  /** One world substep, right after the player controller has moved the local player for that substep. */
  simStep(h: number): void {
    this.sim.tick(h);
    // The mirror tick re-derives talk and hold from the delayed poses; the server's flags stand.
    this.remotes?.reassertFlags(this.sim, this.localId);
  }

  /**
   * Once per rendered frame, after the last substep. `simDt` is simulated time;
   * `real` is wall-clock time for the network cadence and toasts, so neither slows down at low frame rates.
   */
  endFrame(simDt: number, real: number): void {
    this.clock += real;
    if (this.online) {
      // A network rate limit matched to the server tick, not sim state: at most one send per frame, and the
      // remainder is kept so 60 and 144 Hz displays both average 20 Hz instead of rounding up to whole frames.
      this.tfTimer += real;
      if (this.tfTimer >= TF) {
        this.sendTransform();
        this.tfTimer = Math.min(this.tfTimer - TF, TF);
      }
    }

    for (const e of this.sim.drainEvents()) {
      if (e.type === 'solved') {
        const rt = this.sim.puzzles.get(e.puzzleId);
        if (rt && !rt.plugin.rewardless) this.toast(`${rt.plugin.title} — solved!`, rt.plugin.rewardColor);
        if (rt?.plugin.id === 'hub') this.toast('The drawbridge is down — the main island awaits!', '#f2c318', 5);
        if (rt?.plugin.id === 'red-tower') this.toast('Map Room unlocked. The map and compass are inside.', '#d92b2b', 5);
      }
      this.rumbleFor(e);
      this.eventListeners.forEach((fn) => fn(e));
    }

    // Diegetic progress lives in the world; the HUD only needs a count for the corner pip row.
    let gourds = 0;
    for (const rt of this.sim.puzzles.values()) if (rt.solved && !rt.plugin.rewardless) gourds++;

    // Both lists are synced every frame (no short-circuit), so neither cache can go stale.
    const playersChanged = syncKeys(this.sim.players, this.structPlayers);
    const itemsChanged = syncKeys(this.sim.items, this.structItems);
    if (playersChanged || itemsChanged) {
      this.structVersion++;
      this.structListeners.forEach((fn) => fn());
    }

    const me = this.me;
    const carried = me?.carrying ? this.sim.items.get(me.carrying) : undefined;
    const hasWalkie = !!me && this.sim.hasWalkie(me);
    const found = me ? findFocus(this.sim, this.localId) : null;
    let bots = 0;
    let humans = 0;
    let teammateBraced = false;
    for (const p of this.sim.players.values()) {
      if (p.isBot) bots++; else humans++;
      if (p !== me && p.brace) teammateBraced = true;
    }
    this.setHud({
      // findFocus builds a fresh object every call: keep the current one while target and prompt are unchanged.
      focus: sameFocus(this.hud.focus, found) ? this.hud.focus : found,
      carrying: me?.carrying ?? null,
      equipped: !!(me?.backpack || me?.belt),
      riding: !!me?.ridingOn,
      bracing: !!me?.brace,
      stack: me?.brace ? (this.sim.riderOf(me.id) ? 'carrying' : 'ready')
        : me && teammateBraced && this.sim.climbCandidate(me) ? 'climb' : null,
      sitting: me?.pose === 'sit',
      channel: me?.channel ?? 1,
      talking: !!me?.talking,
      hasWalkie,
      walkieJammed: hasWalkie && this.sim.walkieJammed(me),
      leftArm: me?.leftArm ?? 'down', rightArm: me?.rightArm ?? 'down', crouching: me?.pose === 'crouch',
      pointing: !!me?.pointing,
      zoom: this.camera.zoom,
      scope: this.camera.scope,
      gourds,
      bots,
      humans,
      toasts: this.liveToasts(),
      dialogue: this.currentDialogue(),
      blind: carried?.kind === 'goldenHead',
      heavy: !!me && this.sim.heavyAnchored(me),
    });
  }

  /** A single step where simulated and wall-clock time are both `dt` (the pre-substep frame). */
  update(dt: number): void {
    this.simStep(dt);
    this.endFrame(dt, dt);
  }
}
