import { KIOSK_RESULTS, NPCS, type Vec3 } from '@bigwalk/shared';

export const GLEAN_VOICE_MANIFEST_URL = '/audio/glean/manifest.json';
export const GLEAN_WALK_AWAY_RADIUS = 7.5;

export function gleanVoiceClipId(npc: number, text: string): string | null {
  if (npc === -1) {
    const idx = KIOSK_RESULTS.indexOf(text);
    return idx >= 0 ? `kiosk-${idx}` : null;
  }
  if (npc >= 0 && npc < NPCS.length) {
    const idx = NPCS[npc].lines.indexOf(text);
    return idx >= 0 ? `npc-${npc}-${idx}` : null;
  }
  return null;
}

export function gleanVoiceClipUrl(clipId: string): string {
  return `/audio/glean/${clipId}.mp3`;
}

interface ManifestPayload {
  clips?: Record<string, string | { file?: string }>;
}

interface ActiveVoiceover {
  key: number;
  speakerPos: Vec3 | null;
  src: AudioBufferSourceNode;
  gain: GainNode;
  panner: PannerNode;
  stopped: boolean;
}

export interface VoiceoverSyncOptions {
  dialogueKey: number | null;
  clipId: string | null;
  speakerPos: Vec3 | null;
  listenerPos: Vec3;
  ctx: AudioContext;
  master: GainNode;
  createPanner: (x: number, y: number, z: number) => PannerNode;
}

/**
 * Spatial 3D playback for recorded Glean HQ voiceover lines. Falls back cleanly to synthesized
 * chatter whenever a line or manifest is missing.
 */
export class VoiceoverPlayer {
  private available = new Set<string>();
  private files = new Map<string, string>();
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private manifestPromise: Promise<void> | null = null;
  private manifestLoaded = false;
  private lastKey: number | null = null;
  private disposed = false;
  private active: ActiveVoiceover | null = null;
  private fetcher: typeof fetch = (...args) => fetch(...args);

  loadManifest(fetcher: typeof fetch = (...args) => fetch(...args)): Promise<void> {
    this.fetcher = fetcher;
    if (this.manifestPromise) return this.manifestPromise;
    this.manifestPromise = (async () => {
      try {
        const res = await this.fetcher(GLEAN_VOICE_MANIFEST_URL);
        if (!res.ok) return;
        const data = (await res.json()) as ManifestPayload;
        const clips = data?.clips;
        if (!clips || typeof clips !== 'object') return;
        for (const [id, entry] of Object.entries(clips)) {
          const file = typeof entry === 'string' ? entry : entry?.file;
          if (!file) continue;
          const url = file.startsWith('/') ? file : `/audio/glean/${file}`;
          this.available.add(id);
          this.files.set(id, url);
        }
      } catch {
        // Offline / missing manifest stays silent and keeps procedural chatter active.
      } finally {
        this.manifestLoaded = true;
      }
    })();
    return this.manifestPromise;
  }

  hasClip(clipId: string | null | undefined): boolean {
    return !!clipId && this.available.has(clipId);
  }

  private decodeClip(clipId: string, ctx: AudioContext): Promise<AudioBuffer | null> {
    const cached = this.buffers.get(clipId);
    if (cached) return cached;
    const url = this.files.get(clipId) ?? gleanVoiceClipUrl(clipId);
    const pending = (async () => {
      try {
        const res = await this.fetcher(url);
        if (!res.ok) return null;
        const raw = await res.arrayBuffer();
        return await ctx.decodeAudioData(raw);
      } catch {
        return null;
      }
    })();
    this.buffers.set(clipId, pending);
    return pending;
  }

  private finish(active: ActiveVoiceover, fadeSeconds = 0, ctx?: AudioContext | null): void {
    if (active.stopped) return;
    active.stopped = true;
    if (this.active === active) this.active = null;
    const stopAndDisconnect = () => {
      try { active.src.stop(); } catch { /* already ended */ }
      try { active.src.disconnect(); } catch { /* ignore */ }
      try { active.gain.disconnect(); } catch { /* ignore */ }
      try { active.panner.disconnect(); } catch { /* ignore */ }
    };
    if (fadeSeconds > 0 && ctx) {
      const now = ctx.currentTime;
      active.gain.gain.setValueAtTime(active.gain.gain.value, now);
      active.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSeconds);
      setTimeout(stopAndDisconnect, (fadeSeconds + 0.04) * 1000);
    } else {
      stopAndDisconnect();
    }
  }

  stop(ctx?: AudioContext | null): void {
    if (this.active) this.finish(this.active, 0, ctx);
  }

  dispose(): void {
    this.disposed = true;
    this.lastKey = null;
    this.stop();
    this.buffers.clear();
  }

  sync(opts: VoiceoverSyncOptions): void {
    if (this.disposed) return;
    const { dialogueKey, clipId, speakerPos, listenerPos, ctx, createPanner } = opts;

    if (this.active) {
      if (dialogueKey !== null && this.active.key === dialogueKey && speakerPos) {
        this.active.speakerPos = speakerPos;
        this.active.panner.positionX.value = speakerPos.x;
        this.active.panner.positionY.value = speakerPos.y;
        this.active.panner.positionZ.value = speakerPos.z;
      }
      const pos = this.active.speakerPos;
      if (pos && Math.hypot(listenerPos.x - pos.x, listenerPos.z - pos.z) > GLEAN_WALK_AWAY_RADIUS) {
        this.finish(this.active, 0.15, ctx);
      }
    }

    if (!this.manifestLoaded || dialogueKey === null || dialogueKey === this.lastKey) return;
    this.lastKey = dialogueKey;
    if (!clipId || !this.hasClip(clipId)) return;

    this.stop(ctx);
    const expectedKey = dialogueKey;
    const startPos = speakerPos ?? listenerPos;
    void this.decodeClip(clipId, ctx).then((buffer) => {
      if (this.disposed || !buffer || this.lastKey !== expectedKey || ctx.state !== 'running') return;
      const panner = createPanner(startPos.x, startPos.y, startPos.z);
      panner.refDistance = 5;
      panner.rolloffFactor = 0.85;
      const gain = ctx.createGain();
      gain.gain.value = 1.15;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(gain);
      gain.connect(panner);
      const entry: ActiveVoiceover = {
        key: expectedKey,
        speakerPos: speakerPos ?? startPos,
        src,
        gain,
        panner,
        stopped: false,
      };
      this.active = entry;
      src.onended = () => this.finish(entry);
      src.start();
    });
  }
}
