/**
 * Pure, defensive controller rumble (unit tested). Uses the W3C Gamepad `vibrationActuator`
 * ('dual-rumble': DualSense, Xbox, Switch Pro and Backbone in Chromium browsers) and quietly does
 * nothing where it is missing (Firefox, Safari, touch screens, keyboard + mouse).
 *
 * Cues are short and named so gameplay code never picks magnitudes inline. Weak periodic ticks are
 * rate limited; stronger cues (a throw, a kick, a solved puzzle) always cut through them.
 */

type DualRumble = { startDelay: number; duration: number; weakMagnitude: number; strongMagnitude: number };
type Actuator = { playEffect?: (type: 'dual-rumble', params: DualRumble) => unknown };
/** Only the part of a Gamepad this module touches, so tests can pass plain objects. */
export type RumblePad = { vibrationActuator?: Actuator | null };

export type HapticCue =
  | 'pickup'
  | 'drop'
  | 'throwTick'
  | 'throwRelease'
  | 'interact'
  | 'crankTick'
  | 'kick'
  | 'land'
  | 'solve'
  | 'fail'
  | 'uiTick';

interface Pulse {
  /** Milliseconds. */
  duration: number;
  /** High-frequency (right / small) motor, 0..1: crisp taps. */
  weak: number;
  /** Low-frequency (left / heavy) motor, 0..1: thumps and buzzes. */
  strong: number;
  /** 0 = weak / periodic tick, rate limited. Higher cues interrupt lower ones. */
  priority: 0 | 1 | 2 | 3;
}

/** Base pulses. `scale` (0..1) stretches the scalable ones: throw charge, landing height. */
export const HAPTIC_CUES: Readonly<Record<HapticCue, Pulse>> = Object.freeze({
  /** Item into the hands, or snapped into a socket: a crisp tap. */
  pickup: { duration: 35, weak: 0.45, strong: 0.2, priority: 1 },
  /** Setting something down: a softer tap than pickup. */
  drop: { duration: 30, weak: 0.25, strong: 0.12, priority: 1 },
  /** Throw charge passing a third: a subtle tick, stronger as it builds. */
  throwTick: { duration: 20, weak: 0.22, strong: 0, priority: 0 },
  /** The release: a punch scaled by charge. */
  throwRelease: { duration: 70, weak: 0.3, strong: 0.35, priority: 2 },
  /** Pressing a button, pulling a lever, talking to someone. */
  interact: { duration: 35, weak: 0.35, strong: 0.15, priority: 1 },
  /** Held crank / lever: a periodic ratchet while you keep holding. */
  crankTick: { duration: 25, weak: 0.28, strong: 0.06, priority: 0 },
  kick: { duration: 65, weak: 0.3, strong: 0.7, priority: 2 },
  /** Feet back on the ground after real airtime. */
  land: { duration: 45, weak: 0.1, strong: 0.3, priority: 1 },
  /** A puzzle solved: one long, bright swell. */
  solve: { duration: 260, weak: 0.65, strong: 0.45, priority: 3 },
  /** A wrong answer buzzer: low and dull. */
  fail: { duration: 110, weak: 0.08, strong: 0.5, priority: 2 },
  /** Menu move / confirm: barely there. */
  uiTick: { duration: 16, weak: 0.18, strong: 0, priority: 0 },
});

/** Two weak ticks never fire closer together than this; also the minimum gap between equal cues. */
export const HAPTIC_MIN_GAP_MS = 35;

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/**
 * Resolves the pulse a cue actually plays. Scalable cues: throwRelease (charge), throwTick (charge
 * level), land (fall height); everything else ignores `scale`.
 */
export function cuePulse(cue: HapticCue, scale = 1): Pulse {
  const base = HAPTIC_CUES[cue];
  const s = clamp01(scale);
  switch (cue) {
    case 'throwRelease':
      return { ...base, weak: 0.3 + 0.4 * s, strong: 0.35 + 0.6 * s };
    case 'throwTick':
      return { ...base, weak: 0.22 + 0.2 * s };
    case 'land':
      return { ...base, strong: 0.25 + 0.35 * s };
    default:
      return base;
  }
}

export class Haptics {
  /** Mirrors the "Controller vibration" setting. */
  enabled = true;
  private until = -Infinity;
  private activePriority = -1;
  private lastAt = -Infinity;
  /** Priority of the last cue sent; it holds the floor for the whole minimum gap, even after a shorter pulse ends. */
  private lastCuePriority = -1;

  /**
   * @param pad the controller that should rumble right now (null when the player is on
   *   keyboard, mouse or touch, so nothing buzzes in an idle controller's lap).
   * @param now milliseconds clock; injectable for deterministic tests.
   */
  constructor(
    private readonly pad: () => RumblePad | Gamepad | null | undefined,
    private readonly now: () => number = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  ) {}

  /** Plays a cue if enabled, a controller with rumble is active and the rate limit allows it. Returns true when sent. */
  play(cue: HapticCue, scale = 1): boolean {
    if (!this.enabled) return false;
    let actuator: Actuator | null | undefined;
    try {
      actuator = (this.pad() as RumblePad | null | undefined)?.vibrationActuator;
    } catch {
      return false;
    }
    if (!actuator || typeof actuator.playEffect !== 'function') return false;
    const p = cuePulse(cue, scale);
    const t = this.now();
    const cooled = t - this.lastAt >= HAPTIC_MIN_GAP_MS;
    // A pulse still playing holds its priority; so does the last cue for the rest of the gap (a 30 ms
    // drop cannot be re-sent 31 ms later just because its pulse already ended).
    const active = Math.max(t < this.until ? this.activePriority : -1, cooled ? -1 : this.lastCuePriority);
    // A stronger cue always cuts in. Equal cues replace each other only after the gap; weak ticks
    // additionally wait for silence, so a held crank never smears a throw or a solve.
    const allowed = p.priority > active ? p.priority > 0 || cooled : p.priority === active && p.priority > 0 && cooled;
    if (!allowed) return false;
    try {
      const r = actuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration: p.duration,
        weakMagnitude: clamp01(p.weak),
        strongMagnitude: clamp01(p.strong),
      });
      void (r as Promise<unknown> | undefined)?.catch?.(() => {});
    } catch {
      return false;
    }
    this.lastAt = t;
    this.until = t + p.duration;
    this.activePriority = p.priority;
    this.lastCuePriority = p.priority;
    return true;
  }

  /** Item into the hands (or into a socket). */
  pickup(): boolean { return this.play('pickup'); }
  /** Item set down. */
  drop(): boolean { return this.play('drop'); }
  /** Throw charge passed a threshold; `charge` 0..1. */
  throwTick(charge: number): boolean { return this.play('throwTick', charge); }
  /** Throw released; `charge` 0..1 scales the punch. */
  throwRelease(charge: number): boolean { return this.play('throwRelease', charge); }
  interact(): boolean { return this.play('interact'); }
  /** Periodic while holding a crank / hold-to-use control. */
  crankTick(): boolean { return this.play('crankTick'); }
  kick(): boolean { return this.play('kick'); }
  /** Landing after airtime; `height` 0..1 scales the bump. */
  land(height = 0): boolean { return this.play('land', height); }
  solve(): boolean { return this.play('solve'); }
  fail(): boolean { return this.play('fail'); }
  /** Menu navigation / confirm. */
  uiTick(): boolean { return this.play('uiTick'); }
}
