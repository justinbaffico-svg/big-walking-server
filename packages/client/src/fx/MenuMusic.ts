/**
 * Title-screen theme, synthesised live in WebAudio (no audio files): a gentle, slightly goofy
 * walking tune in the spirit of Big Walk's menu, re-voiced for the Indian archipelago.
 *
 *   - a tanpura drone plucking Pa–Sa–Sa–Sa' under everything
 *   - a soft keherwa tabla groove (dha / ge / na / tin + a little shaker)
 *   - a kalimba-and-marimba melody in Raag Yaman (D Lydian: D E F# G# A B C#)
 *   - warm pad chords, a walking bass, and a temple bell at the top of each section
 * 84 BPM, a 16-bar loop with an intro, an A theme, a B theme and a bridge.
 */

const BPM = 84;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;
const LOOP_BARS = 16;

// Scale degrees (semitones above Sa = D3) for Yaman: S R G M# P D N
const SA = 146.83;
const DEG = [0, 2, 4, 6, 7, 9, 11];
const hz = (deg: number, oct = 0) => {
  const d = ((deg % 7) + 7) % 7;
  const o = Math.floor(deg / 7) + oct;
  return SA * 2 ** ((DEG[d] + 12 * o) / 12);
};

/** Melody: [beat offset within the bar, scale degree (7 = upper Sa), length in beats]; null = rest bar. */
type Phrase = Array<[number, number, number]>;
const A1: Phrase = [[0, 4, 1], [1, 7, 0.5], [1.5, 6, 0.5], [2, 4, 1], [3, 2, 0.5], [3.5, 4, 0.5]];
const A2: Phrase = [[0, 3, 1.5], [1.5, 4, 0.5], [2, 2, 1], [3, 1, 1]];
const A3: Phrase = [[0, 4, 0.5], [0.5, 5, 0.5], [1, 7, 1], [2, 8, 0.5], [2.5, 7, 0.5], [3, 5, 1]];
const A4: Phrase = [[0, 4, 1], [1, 3, 0.5], [1.5, 2, 0.5], [2, 0, 2]];
const B1: Phrase = [[0, 7, 0.5], [0.5, 9, 0.5], [1, 8, 1], [2, 7, 0.5], [2.5, 5, 0.5], [3, 4, 1]];
const B2: Phrase = [[0, 5, 0.75], [0.75, 4, 0.25], [1, 3, 1], [2, 4, 0.5], [2.5, 5, 0.5], [3, 6, 1]];
const B3: Phrase = [[0, 7, 1.5], [1.5, 6, 0.5], [2, 5, 0.5], [2.5, 4, 0.5], [3, 3, 1]];
const B4: Phrase = [[0, 2, 0.5], [0.5, 3, 0.5], [1, 4, 1], [2, 1, 1], [3, 0, 1]];
const BRIDGE1: Phrase = [[0, 0, 0.5], [0.5, 2, 0.5], [1, 4, 0.5], [1.5, 7, 0.5], [2, 4, 0.5], [2.5, 2, 0.5], [3, 4, 1]];
const BRIDGE2: Phrase = [[0, 3, 0.5], [0.5, 4, 0.5], [1, 6, 0.5], [1.5, 8, 0.5], [2, 7, 2]];
const MELODY: Array<Phrase | null> = [null, null, null, null, A1, A2, A3, A4, B1, B2, B3, B4, BRIDGE1, BRIDGE2, A1, A4];

/** Chord roots per bar (scale degree) for pad + bass: I – vi – II – V flavour. */
const CHORDS = [0, 0, 5, 5, 0, 1, 5, 4, 3, 1, 5, 4, 0, 1, 4, 0];

/** Keherwa: 8 half-beats per bar. */
const TABLA = ['dha', 'ge', 'na', 'tin', 'na', 'ke', 'dhin', 'na'] as const;

export class MenuMusic {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private wet!: GainNode;
  private noise!: AudioBuffer;
  private timer: number | null = null;
  private nextBar = 0;
  private barIndex = 0;
  playing = false;

  /** Call from a user gesture (browsers block autoplay). Safe to call repeatedly. */
  start(): void {
    if (this.playing) return;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    if (!this.ctx) {
      this.ctx = new Ctx();
      const ctx = this.ctx;
      this.master = ctx.createGain();
      this.master.gain.value = 0;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.ratio.value = 4;
      this.master.connect(comp).connect(ctx.destination);
      // A soft hall: generated impulse response.
      const conv = ctx.createConvolver();
      const len = ctx.sampleRate * 2.6;
      const ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.6;
      }
      conv.buffer = ir;
      this.wet = ctx.createGain();
      this.wet.gain.value = 0.32;
      this.wet.connect(conv).connect(this.master);
      const nlen = ctx.sampleRate;
      this.noise = ctx.createBuffer(1, nlen, ctx.sampleRate);
      const nd = this.noise.getChannelData(0);
      for (let i = 0; i < nlen; i++) nd[i] = Math.random() * 2 - 1;
    }
    const ctx = this.ctx;
    void ctx.resume();
    this.playing = true;
    const t = ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setValueAtTime(this.master.gain.value, t);
    this.master.gain.linearRampToValueAtTime(0.7, t + 2.5);
    this.nextBar = t + 0.1;
    this.barIndex = 0;
    this.timer = window.setInterval(() => this.schedule(), 60);
    this.schedule();
  }

  /** Fade out and release the audio device. */
  stop(fade = 1.2): void {
    if (!this.ctx || !this.playing) return;
    this.playing = false;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setValueAtTime(this.master.gain.value, t);
    this.master.gain.linearRampToValueAtTime(0, t + fade);
    window.setTimeout(() => {
      if (!this.playing) void ctx.suspend();
    }, (fade + 0.2) * 1000);
  }

  dispose(): void {
    this.stop(0.1);
    window.setTimeout(() => void this.ctx?.close(), 400);
  }

  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx || !this.playing) return;
    while (this.nextBar < ctx.currentTime + 0.6) {
      this.bar(this.barIndex % LOOP_BARS, this.nextBar);
      this.nextBar += BAR;
      this.barIndex++;
    }
  }

  private bar(i: number, t: number): void {
    const root = CHORDS[i];
    // Tanpura: Pa, Sa, Sa, low Sa — one pluck per beat.
    [hz(4, -1), hz(0), hz(0), hz(0, -1)].forEach((f, k) => this.tanpura(f, t + k * BEAT));
    // Bell on section starts.
    if (i === 0 || i === 4 || i === 8 || i === 12) this.bell(t, i === 0 ? hz(0, 1) : hz(4, 1));
    // Tabla from bar 2, full groove from bar 4.
    if (i >= 2) {
      TABLA.forEach((bol, k) => {
        if (i < 4 && k % 2) return;
        this.tabla(bol, t + k * (BEAT / 2));
      });
      for (let k = 0; k < 8; k++) this.shaker(t + k * (BEAT / 2) + BEAT / 4, k % 2 ? 0.05 : 0.03);
    }
    // Pad + walking bass from bar 4.
    if (i >= 4 || i % 2 === 0) this.pad(t, root);
    if (i >= 4) {
      const walk = [root, root + 4, root + 2, root + 4];
      walk.forEach((d, k) => this.bass(hz(d, -1), t + k * BEAT, BEAT * 0.9));
    }
    // Melody.
    const phrase = MELODY[i];
    if (phrase) for (const [at, deg, len] of phrase) this.kalimba(hz(deg, 1), t + at * BEAT, len * BEAT, i >= 8 && i < 12);
  }

  // ----------------------------------------------------------------- instruments

  private env(g: GainNode, t: number, peak: number, attack: number, decay: number): void {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  private voice(type: OscillatorType, f: number, t: number, peak: number, attack: number, decay: number, wet = 0.4, detune = 0): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.detune.value = detune;
    const g = ctx.createGain();
    this.env(g, t, peak, attack, decay);
    o.connect(g);
    g.connect(this.master);
    if (wet > 0) {
      const w = ctx.createGain();
      w.gain.value = wet;
      g.connect(w).connect(this.wet);
    }
    o.start(t);
    o.stop(t + attack + decay + 0.1);
  }

  private tanpura(f: number, t: number): void {
    const ctx = this.ctx!;
    // Buzzy string: sawtooth through a sweeping band-pass (the jawari bridge shimmer).
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = f;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 6;
    bp.frequency.setValueAtTime(f * 6, t);
    bp.frequency.exponentialRampToValueAtTime(f * 2.2, t + 2.6);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2400;
    const g = ctx.createGain();
    this.env(g, t, 0.05, 0.01, 2.8);
    o.connect(bp).connect(lp).connect(g);
    g.connect(this.master);
    g.connect(this.wet);
    o.start(t);
    o.stop(t + 3);
  }

  private kalimba(f: number, t: number, len: number, bright: boolean): void {
    // Kalimba: sine + a quickly fading 3rd partial; marimba-ish body underneath.
    this.voice('sine', f, t, 0.16, 0.004, Math.max(0.5, len * 1.3), 0.5);
    this.voice('sine', f * 3.01, t, 0.04, 0.002, 0.12, 0.3);
    this.voice('triangle', f / 2, t, bright ? 0.05 : 0.035, 0.006, 0.35, 0.2);
    if (bright) this.voice('sine', f * 2, t + 0.01, 0.03, 0.004, 0.6, 0.6);
  }

  private pad(t: number, rootDeg: number): void {
    // Root, third, fifth of the chord, voiced low and wide, slow swell.
    for (const [d, det] of [
      [rootDeg, -6],
      [rootDeg + 2, 5],
      [rootDeg + 4, -3],
    ] as const) {
      this.voice('triangle', hz(d), t, 0.035, BAR * 0.45, BAR * 0.9, 0.7, det);
    }
  }

  private bass(f: number, t: number, len: number): void {
    this.voice('sine', f, t, 0.12, 0.01, len, 0.05);
    this.voice('triangle', f * 2, t, 0.025, 0.01, len * 0.5, 0);
  }

  private bell(t: number, f: number): void {
    for (const [mul, v, d] of [
      [1, 0.06, 3.5],
      [2.76, 0.025, 2],
      [5.4, 0.012, 1.2],
    ] as const) {
      this.voice('sine', f * mul, t, v, 0.005, d, 0.8);
    }
  }

  private tabla(bol: (typeof TABLA)[number], t: number): void {
    const ctx = this.ctx!;
    const bayan = bol === 'dha' || bol === 'ge' || bol === 'dhin';
    const dayan = bol !== 'ge' && bol !== 'ke';
    if (bayan) {
      // Low bayan with its signature pitch bend.
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(bol === 'ge' ? 95 : 120, t);
      o.frequency.exponentialRampToValueAtTime(70, t + 0.25);
      const g = ctx.createGain();
      this.env(g, t, bol === 'ge' ? 0.18 : 0.22, 0.004, 0.35);
      o.connect(g).connect(this.master);
      o.start(t);
      o.stop(t + 0.45);
    }
    if (dayan) {
      // Ringing dayan: tuned to Sa, a little click of noise on the stroke.
      const f = bol === 'tin' || bol === 'dhin' ? hz(0, 2) : hz(0, 1) * 2;
      this.voice('sine', f, t, bol === 'na' ? 0.07 : 0.05, 0.002, bol === 'tin' ? 0.5 : 0.22, 0.25);
      this.click(t, 3200, 0.05);
    }
    if (bol === 'ke') this.click(t, 900, 0.06);
  }

  private click(t: number, freq: number, vol: number): void {
    const ctx = this.ctx!;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = 1.5;
    const g = ctx.createGain();
    this.env(g, t, vol, 0.001, 0.04);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, Math.random() * 0.5);
    s.stop(t + 0.08);
  }

  private shaker(t: number, vol: number): void {
    const ctx = this.ctx!;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 6000;
    const g = ctx.createGain();
    this.env(g, t, vol * 0.6, 0.01, 0.06);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, Math.random() * 0.5);
    s.stop(t + 0.1);
  }
}
