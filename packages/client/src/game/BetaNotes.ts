import type { VoiceDiagnostics } from '../comms/VoiceComms';
import type { Game } from './Game';
import { appliedShadows, resolveGraphics, terrainSegments, type AppliedShadows, type GraphicsSettings, type GraphicsProfile, type GraphicsQuality } from '../core/graphicsSettings';
import type { FrameMeasurement } from '../core/GraphicsProbe';

declare const __BUILD_ID__: string;
export const NOTE_KEY = 'bigwalk:beta-notes:v1';
export const NOTE_LIMIT = 100;
export const NOTE_TAGS = ['Delight', 'Confusing', 'Stuck', 'Controls', 'Voice', 'Performance', 'Idea'] as const;
export type NoteTag = (typeof NOTE_TAGS)[number];
type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Deliberate, local observations. No audio, names, room codes, server URLs or raw event recording. */
export interface BetaContext {
  build: string;
  mode: string;
  online: boolean;
  humans: number;
  bots: number;
  connection: string;
  position: { x: number; y: number; z: number } | null;
  nearestPuzzle: string | null;
  focus: string | null;
  carrying: string | null;
  scope: boolean;
  channel: number;
  radioTransmitting: boolean;
  microphone: boolean;
  /** Peer/playback health at the moment the panel opened; null offline. */
  voice: VoiceDiagnostics | null;
  solved: string[];
  frameMs: number | null;
  graphics: GraphicsSettings;
  graphicsProfile: GraphicsProfile;
  /** What is actually drawn: under Auto a downshift keeps the start level's trees/terrain and only dims shadows. */
  appliedGraphics: { trees: GraphicsQuality; terrainSegments: number; shadows: AppliedShadows };
  renderStats: FrameMeasurement | null;
  renderDpr: number;
  viewport: string;
}

export interface BetaNote {
  id: string;
  at: string;
  tag: NoteTag;
  text: string;
  context: BetaContext;
}

function applied(game: Game): BetaContext['appliedGraphics'] {
  const mobile = game.input.isTouchDevice;
  const start = resolveGraphics(game.hud.graphics, mobile);
  return { trees: start.trees, terrainSegments: terrainSegments(start.level, mobile), shadows: appliedShadows(game.hud.graphics, game.hud.graphicsProfile, mobile) };
}

export function captureContext(game: Game, microphone: boolean, voice: VoiceDiagnostics | null = null): BetaContext {
  const me = game.me;
  let nearestPuzzle: string | null = null;
  let distance = Infinity;
  if (me) for (const [id, rt] of game.sim.puzzles) {
    const d = Math.hypot(me.x - rt.geom.frame.x, me.z - rt.geom.frame.z);
    if (d < distance) { distance = d; nearestPuzzle = id; }
  }
  return {
    build: typeof __BUILD_ID__ === 'undefined' ? 'test' : __BUILD_ID__,
    mode: game.input.mode, online: game.online,
    humans: game.hud.humans, bots: game.hud.bots,
    connection: game.hud.status.startsWith('Disconnected') ? 'disconnected' : game.hud.status === 'Online' ? 'online' : game.online ? 'connecting' : 'offline',
    position: me ? { x: Math.round(me.x * 10) / 10, y: Math.round(me.y * 10) / 10, z: Math.round(me.z * 10) / 10 } : null,
    nearestPuzzle, focus: /^(player|take):/.test(game.hud.focus?.id ?? '') ? 'player' : game.hud.focus?.id ?? null,
    carrying: me?.carrying ? game.sim.items.get(me.carrying)?.kind ?? null : null,
    scope: game.camera.scope, channel: me?.channel ?? 1,
    radioTransmitting: !!me?.talking, microphone, voice,
    solved: [...game.sim.puzzles].filter(([, rt]) => rt.solved).map(([id]) => id),
    frameMs: game.frameMs ? Math.round(game.frameMs * 10) / 10 : null,
    graphics: { ...game.hud.graphics }, renderDpr: game.renderDpr,
    graphicsProfile: { ...game.hud.graphicsProfile }, appliedGraphics: applied(game), renderStats: game.renderStats ? { ...game.renderStats } : null,
    viewport: typeof window === 'undefined' ? 'unknown' : `${window.innerWidth}×${window.innerHeight}`,
  };
}

/** One plain line playtesters can read aloud: frame time, voice links and audio playback state. */
export function diagnosticsLine(frameMs: number, voice: VoiceDiagnostics | null): string {
  const parts = [`Frame ${frameMs ? frameMs.toFixed(1) : '–'} ms`];
  if (voice) {
    const pending = voice.pending.length ? ` (${voice.pending.join(', ')})` : '';
    parts.push(`voice links ${voice.connected}/${voice.remote}${pending}`, `hearing ${voice.receiving}/${voice.remote}`, `voice output ${voice.output}`);
  }
  if (voice?.audio && voice.audio !== 'running') parts.push(`sound ${voice.audio} — tap the game`);
  return parts.join(' · ');
}

export class BetaNotes {
  notes: BetaNote[] = [];
  constructor(private store: Store | null) {
    try {
      const raw: unknown = JSON.parse(store?.getItem(NOTE_KEY) ?? '[]');
      if (Array.isArray(raw)) this.notes = raw.filter((n) =>
        n && typeof n.id === 'string' && typeof n.at === 'string' &&
        NOTE_TAGS.includes(n.tag) && typeof n.text === 'string' && n.text.length <= 1200 &&
        n.context && typeof n.context.build === 'string',
      ).slice(-NOTE_LIMIT);
    } catch { /* Blocked storage or a damaged record: keep an in-memory notebook. */ }
  }

  add(tag: NoteTag, text: string, context: BetaContext): boolean {
    const note: BetaNote = { id: crypto.randomUUID(), at: new Date().toISOString(), tag, text: text.trim().slice(0, 1200), context };
    this.notes = [...this.notes.slice(-(NOTE_LIMIT - 1)), note];
    try {
      if (!this.store) return false;
      this.store.setItem(NOTE_KEY, JSON.stringify(this.notes));
      return true;
    } catch { return false; }
  }

  export(): string {
    return JSON.stringify({ format: 'big-walking-beta-v1', notes: this.notes }, null, 2);
  }
}
