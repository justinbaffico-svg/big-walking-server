import * as THREE from 'three';
import { inVolume, landMask, type ItemState, type SfxName, type SimEvent, type Vec3 } from '@bigwalk/shared';
import type { Game } from '../game/Game';
import { lampsFor } from '../world/timeOfDay';
import { MELODIES } from './melodies';
import { VoiceoverPlayer } from './voiceover';

/**
 * Procedural WebAudio: every sound effect is synthesised (no asset files), positioned in 3D with
 * HRTF panners, plus ambient surf, bush birds by day, crickets by night and the pavilion metronome.
 */
const MASTER = 0.55;

/** Roughly how long each effect rings, so its panner can be released afterwards. */
const SFX_LENGTH: Partial<Record<SfxName, number>> = { chatter: 0.8, chime: 2.6, grind: 3.4, bridge: 7.5, flare: 1.4, success: 0.8, gourd: 1.8, alarm: 0.8, swish: 0.8 };

export class GameAudio {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private surf: { gain: GainNode; filter: BiquadFilterNode } | null = null;
  private crickets: GainNode | null = null;
  private birdTimer = 2;
  private unsub: (() => void) | null = null;
  private recent = new Map<string, number>();
  private loop?: { id: string; out: PannerNode; melody: number; next: number };
  private voiceover = new VoiceoverPlayer();

  constructor(private game: Game) {}

  /** Must be called from a user gesture (iOS Safari audio unlock). */
  unlock(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.game.muted ? 0 : MASTER;
    // A gentle limiter so stacked effects never clip into harsh distortion.
    const limiter = this.ctx.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.knee.value = 12;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.2;
    this.master.connect(limiter).connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 2;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.startAmbience();
    void this.voiceover.loadManifest();
    this.unsub = this.game.onEvent((e) => this.onEvent(e));
  }

  dispose(): void {
    this.unsub?.();
    this.voiceover.dispose();
    void this.ctx?.close();
  }

  private onEvent(e: SimEvent): void {
    if (e.type === 'sfx') this.play(e.name, e.x, e.y, e.z);
  }

  /** One-shot 3D panner; it disconnects itself once the sound has finished (see play()). */
  private panner(x: number, y: number, z: number): PannerNode {
    const ctx = this.ctx!;
    const p = ctx.createPanner();
    p.panningModel = 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = 4;
    p.maxDistance = 120;
    p.rolloffFactor = 1.2;
    p.positionX.value = x;
    p.positionY.value = y;
    p.positionZ.value = z;
    p.connect(this.master);
    return p;
  }

  /** Disconnect a one-shot panner after its sound is done; leaked nodes pile up and make the mix crackle. */
  private release(node: AudioNode, seconds: number): void {
    setTimeout(() => node.disconnect(), (seconds + 0.5) * 1000);
  }

  private tone(out: AudioNode, type: OscillatorType, f0: number, f1: number, t0: number, dur: number, vol: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(out);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  private burst(out: AudioNode, type: BiquadFilterType, freq: number, q: number, t0: number, dur: number, vol: number, sweepTo?: number): void {
    const ctx = this.ctx!;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t0);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t0 + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(f).connect(g).connect(out);
    s.start(t0, Math.random());
    s.stop(t0 + dur + 0.05);
  }

  private bell(out: AudioNode, f: number, t0: number, vol: number, decay = 1.6): void {
    for (const [mul, v] of [
      [1, 1],
      [2.76, 0.4],
      [5.4, 0.2],
      [8.9, 0.08],
    ] as const) {
      this.tone(out, 'sine', f * mul, f * mul * 0.998, t0, decay / Math.sqrt(mul), vol * v);
    }
  }

  play(name: SfxName, x: number, y: number, z: number): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    // Rate-limit identical sounds from the same spot (a dozen bots ratcheting at once is just noise).
    const key = `${name}:${Math.round(x)}:${Math.round(z)}`;
    if ((this.recent.get(key) ?? -1) > t - 0.08) return;
    this.recent.set(key, t);
    if (this.recent.size > 200) this.recent.clear();
    const out = this.panner(x, y, z);
    this.release(out, SFX_LENGTH[name] ?? 1);
    switch (name) {
      case 'pickup':
        this.tone(out, 'triangle', 520, 880, t, 0.12, 0.35);
        break;
      case 'drop':
        this.burst(out, 'lowpass', 400, 1, t, 0.18, 0.5);
        this.tone(out, 'sine', 140, 70, t, 0.15, 0.4);
        break;
      case 'place':
        this.tone(out, 'square', 900, 600, t, 0.05, 0.15);
        this.burst(out, 'bandpass', 1800, 4, t, 0.06, 0.4);
        this.tone(out, 'sine', 220, 180, t + 0.02, 0.2, 0.35);
        break;
      case 'press':
        this.burst(out, 'bandpass', 1600, 2, t, 0.03, 0.3);
        this.tone(out, 'sine', 180, 90, t, 0.12, 0.4);
        break;
      case 'hiss':
        this.burst(out, 'highpass', 2500, 0.7, t, 0.4, 0.18);
        this.tone(out, 'sine', 160, 80, t, 0.12, 0.5);
        break;
      case 'chime':
        this.bell(out, 880, t, 0.35, 2.4);
        break;
      case 'tick':
        // A soft wooden tock rather than a piercing high-Q click.
        this.tone(out, 'sine', 1100, 900, t, 0.05, 0.18);
        this.burst(out, 'bandpass', 1500, 2, t, 0.025, 0.18);
        break;
      case 'buzz':
        this.tone(out, 'square', 110, 105, t, 0.35, 0.12);
        break;
      case 'success':
        [523, 659, 784, 1046].forEach((f, i) => this.tone(out, 'triangle', f, f, t + i * 0.09, 0.4, 0.25));
        break;
      case 'gourd':
        this.tone(out, 'sine', 300, 900, t, 0.12, 0.5);
        [392, 523, 659].forEach((f, i) => this.bell(out, f, t + 0.1 + i * 0.12, 0.18, 1.2));
        break;
      case 'clunk':
        this.tone(out, 'square', 90, 50, t, 0.18, 0.35);
        this.burst(out, 'lowpass', 900, 1, t, 0.12, 0.6);
        break;
      case 'grind':
        for (let i = 0; i < 6; i++) this.burst(out, 'bandpass', 1400 + Math.random() * 900, 3, t + i * 0.5, 0.55, 0.22);
        this.tone(out, 'sawtooth', 70, 72, t, 3.2, 0.12);
        break;
      case 'whoosh':
        this.burst(out, 'bandpass', 300, 1.5, t, 0.4, 0.4, 1600);
        break;
      case 'swish':
        this.burst(out, 'bandpass', 1200, 2, t, 0.35, 0.5, 4000);
        this.bell(out, 1320, t + 0.15, 0.08, 0.6);
        break;
      case 'alarm':
        for (let i = 0; i < 4; i++) this.tone(out, 'triangle', i % 2 ? 620 : 880, i % 2 ? 620 : 880, t + i * 0.18, 0.16, 0.16);
        break;
      case 'climb':
        this.tone(out, 'sine', 200, 520, t, 0.22, 0.4);
        break;
      case 'flare':
        this.burst(out, 'bandpass', 500, 1, t, 1.2, 0.6, 3000);
        this.tone(out, 'sawtooth', 300, 1200, t, 0.9, 0.08);
        break;
      case 'bridge':
        this.tone(out, 'sawtooth', 55, 45, t, 4.5, 0.2);
        for (let i = 0; i < 12; i++) this.burst(out, 'bandpass', 600 + Math.random() * 400, 10, t + i * 0.35, 0.12, 0.3);
        this.bell(out, 440, t + 4.8, 0.2, 2);
        break;
      case 'chatter': {
        if (this.voiceover.hasClip(this.game.currentDialogueClipId())) break;
        // Friendly sing-song babble: a few soft vowel-ish blips.
        const base = 220 + Math.random() * 120;
        for (let i = 0; i < 5; i++) {
          const f = base * (1 + [0, 0.25, 0.12, 0.33, 0.18][i]);
          this.tone(out, 'triangle', f, f * 0.94, t + i * 0.09, 0.08, 0.1);
        }
        break;
      }
      case 'ratchet':
        for (let i = 0; i < 3; i++) this.burst(out, 'bandpass', 1800, 3, t + i * 0.05, 0.03, 0.22);
        break;
    }
  }

  private startAmbience(): void {
    const ctx = this.ctx!;
    // Surf: looping filtered noise whose level follows the distance to the coast.
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 600;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(this.master);
    src.start();
    this.surf = { gain, filter };
    // Crickets (night only): a sine pulsed by a tremolo stage, then a separate level stage.
    // The tremolo must NOT feed the level gain directly, or the tone leaks out at full volume all day.
    const cr = ctx.createOscillator();
    cr.frequency.value = 3300;
    const trem = ctx.createGain();
    trem.gain.value = 0.5;
    const am = ctx.createOscillator();
    am.frequency.value = 28;
    const amDepth = ctx.createGain();
    amDepth.gain.value = 0.5;
    am.connect(amDepth).connect(trem.gain);
    const crGain = ctx.createGain();
    crGain.gain.value = 0;
    cr.connect(trem).connect(crGain).connect(this.master);
    cr.start();
    am.start();
    this.crickets = crGain;
  }

  private wearingHeadphones(): boolean {
    const me = this.game.me;
    if (!me || me.pose !== 'sit') return false;
    for (const rt of this.game.sim.puzzles.values()) if (rt.geom.zones?.some((z) => z.headphones && inVolume(me, z))) return true;
    return false;
  }

  /** A sealed soundproof zone between two points stops any sound passing. */
  private soundproofBetween(a: Vec3, b: Vec3): boolean {
    for (const rt of this.game.sim.puzzles.values())
      for (const z of rt.geom.zones ?? []) {
        if (!z.soundproof) continue;
        const sealed = !z.doorId || rt.geom.doors?.some((d) => d.id === z.doorId && d.enabled);
        if (sealed && inVolume(a, z) !== inVolume(b, z)) return true;
      }
    return false;
  }

  /** A booth takes priority. At the rack, audition the held box, the one
   * under the reticle, or the closest one. Never mix eight tunes together. */
  private audition(ear: Vec3) {
    const me = this.game.me;
    if (!me) return;
    const booths = this.game.sim.puzzles.get('16-singing-booths');
    const state = booths?.state as { door: string; targets: number[] } | undefined;
    if (booths && state?.door === 'sealed') {
      for (const z of booths.geom.zones ?? []) {
        const m = /^p16:booth:(\d)$/.exec(z.id);
        if (m && inVolume(me, z)) return { id: z.id, at: { x: z.x, y: z.y0 + 1.9, z: z.z }, melody: state.targets[Number(m[1])] };
      }
    }
    const focus = this.game.hud.focus?.id;
    let best: ItemState | undefined;
    let score = Infinity;
    for (const it of this.game.sim.items.values()) {
      if (it.kind !== 'speaker') continue;
      if (it.carriedBy === me.id) { best = it; break; }
      const d = Math.hypot(it.x - ear.x, it.y - ear.y, it.z - ear.z);
      if (d > 4.5) continue;
      const priority = focus && (focus === 'item:' + it.id || focus === it.socket) ? -1 : d;
      if (priority >= score || this.soundproofBetween(it, me)) continue;
      best = it;
      score = priority;
    }
    if (best) return { id: best.id, at: best, melody: best.symbol ?? 0 };
  }

  private updateMelodies(ear: Vec3, t: number, ducked: boolean): void {
    const source = ducked ? undefined : this.audition(ear);
    this.game.auditioning = source?.id ?? null;
    if (this.loop && (source?.id !== this.loop.id || source.melody !== this.loop.melody)) {
      // A whole phrase is scheduled ahead. The one-shot release timer would
      // let it bleed into the next booth or through a newly closed door.
      this.loop.out.disconnect();
      this.loop = undefined;
    }
    if (!source) return;
    const { at, id, melody } = source;
    if (!this.loop) {
      const out = this.panner(at.x, at.y, at.z);
      out.refDistance = 1.2;
      out.rolloffFactor = 1.6;
      this.loop = { id, out, melody, next: t + 0.05 };
    }
    const loop = this.loop;
    loop.out.positionX.value = at.x;
    loop.out.positionY.value = at.y;
    loop.out.positionZ.value = at.z;
    const mel = MELODIES[loop.melody % MELODIES.length];
    while (loop.next < t + 0.3) {
      for (const note of mel.notes) this.tone(loop.out, note.type, note.f0, note.f1 ?? note.f0, loop.next + note.at, note.dur, note.vol);
      loop.next += mel.length;
    }
  }

  private dialogueSpeakerPos(npc: number): Vec3 | null {
    const id = npc < 0 ? 'hq:kiosk' : `hq:npc:${npc}`;
    const it = this.game.sim.interactable(id);
    return it ? { x: it.x, y: it.y, z: it.z } : null;
  }

  /** Per-frame: listener follows the camera, ambience follows the world. */
  update(camera: THREE.Camera, dt: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const l = ctx.listener;
    const p = camera.position;
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const u = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    if (l.positionX) {
      l.positionX.value = p.x;
      l.positionY.value = p.y;
      l.positionZ.value = p.z;
      l.forwardX.value = f.x;
      l.forwardY.value = f.y;
      l.forwardZ.value = f.z;
      l.upX.value = u.x;
      l.upY.value = u.y;
      l.upZ.value = u.z;
    }
    const t = ctx.currentTime;
    const m = landMask(p.x, p.z);
    const coast = Math.max(0, 1 - Math.max(0, m) * 4);
    const swell = 0.6 + 0.4 * Math.sin(t * 0.5) * Math.sin(t * 0.23);
    // Seated under noise-cancelling headphones the world all but disappears (voice is handled apart).
    const ducked = this.wearingHeadphones();
    this.master.gain.setTargetAtTime(this.game.muted ? 0 : ducked ? MASTER * 0.08 : MASTER, t, 0.05);
    this.updateMelodies({ x: p.x, y: p.y, z: p.z }, t, ducked);
    const dialogue = this.game.hud.dialogue;
    this.voiceover.sync({
      dialogueKey: dialogue?.key ?? null,
      clipId: dialogue?.clipId ?? null,
      speakerPos: dialogue ? this.dialogueSpeakerPos(dialogue.npc) : null,
      listenerPos: { x: p.x, y: p.y, z: p.z },
      ctx,
      master: this.master,
      createPanner: (x, y, z) => this.panner(x, y, z),
    });
    // Surf only near the shore (no constant hiss inland), as a low rumble.
    this.surf!.gain.gain.setTargetAtTime(coast * coast * 0.12 * swell, t, 0.4);
    this.surf!.filter.frequency.setTargetAtTime(250 + swell * 250, t, 0.4);
    const night = THREE.MathUtils.clamp((lampsFor(this.game.dayPhase) - 0.55) / 0.45, 0, 1);
    this.crickets!.gain.setTargetAtTime(night * 0.004, t, 0.5);

    // Birds by day: little synthesised whistles from random nearby trees.
    this.birdTimer -= dt;
    if (this.birdTimer <= 0 && night < 0.4) {
      // An occasional distant warble, not a constant chirp.
      this.birdTimer = 9 + Math.random() * 14;
      const a = Math.random() * Math.PI * 2;
      const out = this.panner(p.x + Math.cos(a) * 30, p.y + 8, p.z + Math.sin(a) * 30);
      this.release(out, 1.5);
      const base = 900 + Math.random() * 700;
      const notes = 2 + Math.floor(Math.random() * 2);
      for (let i = 0; i < notes; i++) this.tone(out, 'sine', base * (1 + (i % 2) * 0.2), base * (1.15 - (i % 2) * 0.1), t + i * 0.18, 0.16, 0.02 * (1 - night));
    }
  }
}
