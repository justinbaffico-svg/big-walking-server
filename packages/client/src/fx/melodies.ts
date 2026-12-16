/**
 * The eight looping melodies of the singing puzzle (16): each portable speaker loops one, and each
 * listening booth loops the one it is dealt. They are deliberately easy to imitate with a voice —
 * "bum-bum-bum boo-boo-boo", a laser "pew-pew-wub", a siren — and easy to tell apart.
 */
export interface MelodyNote {
  /** Start, seconds from the top of the loop. */
  at: number;
  f0: number;
  /** Glide target (defaults to f0). */
  f1?: number;
  dur: number;
  type: OscillatorType;
  vol: number;
}
export interface Melody {
  name: string;
  length: number;
  notes: MelodyNote[];
}

const n = (semitonesFromA4: number) => 440 * Math.pow(2, semitonesFromA4 / 12);
const C3 = n(-21),
  G2 = n(-26),
  C4 = n(-9),
  E4 = n(-5),
  G4 = n(-2),
  C5 = n(3),
  D5 = n(5),
  E5 = n(7),
  F5 = n(8),
  G5 = n(10),
  C6 = n(15);
const seq = (type: OscillatorType, vol: number, step: number, freqs: Array<number | null>, dur = step * 0.8) =>
  freqs.flatMap((f, i) => (f === null ? [] : [{ at: i * step, f0: f, dur, type, vol }]));

export const MELODIES: Melody[] = [
  { name: 'bum-boo', length: 1.7, notes: seq('square', 0.07, 0.2, [C3, C3, C3, null, G2, G2, G2], 0.14) },
  {
    name: 'laser',
    length: 1.8,
    notes: [
      ...[0, 0.18, 0.36].map((at) => ({ at, f0: 1500, f1: 280, dur: 0.14, type: 'sine' as const, vol: 0.12 })),
      { at: 0.7, f0: 130, f1: 80, dur: 0.6, type: 'sawtooth', vol: 0.06 },
    ],
  },
  { name: 'arpeggio', length: 1.5, notes: seq('triangle', 0.1, 0.11, [C5, E5, G5, C6, C5, E5, G5, C6], 0.1) },
  {
    name: 'siren',
    length: 1.4,
    notes: [
      { at: 0, f0: 480, f1: 960, dur: 0.65, type: 'sine', vol: 0.1 },
      { at: 0.68, f0: 960, f1: 480, dur: 0.65, type: 'sine', vol: 0.1 },
    ],
  },
  { name: 'steps-down', length: 1.6, notes: seq('triangle', 0.11, 0.21, [G5, F5, E5, D5, C5], 0.18) },
  {
    name: 'ding-dong',
    length: 2.0,
    notes: [
      { at: 0, f0: E5, dur: 0.7, type: 'sine', vol: 0.14 },
      { at: 0.75, f0: C5, dur: 1.0, type: 'sine', vol: 0.14 },
    ],
  },
  { name: 'bouncy', length: 1.2, notes: seq('square', 0.06, 0.13, [C4, null, C4, E4, G4, null, G4, E4], 0.08) },
  {
    name: 'bubbles',
    length: 1.3,
    notes: [700, 1100, 900, 1300, 800, 1200].map((f, i) => ({ at: i * 0.12, f0: f, f1: f * 1.6, dur: 0.07, type: 'sine' as const, vol: 0.1 })),
  },
];
