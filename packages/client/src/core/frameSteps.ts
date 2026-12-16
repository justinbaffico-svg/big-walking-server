import type { InputFrame } from './InputManager';
import type { ActionName } from './inputLogic';

/**
 * Frame pacing for the local simulation: bounded equal substeps, no render interpolation. Every frame
 * at 30 FPS or better is a single step of the raw frame time (exactly the old behaviour); slower frames
 * split into equal steps so the world keeps real time down to 5 FPS. Anything longer (tab return,
 * shader compile, GC) is capped and the excess dropped, never replayed.
 */

/** Largest substep (s). Must stay <= 0.05: one sprint step then stays under the body radius, so thin walls cannot be tunnelled. */
export const MAX_STEP = 1 / 30;
/** Substeps per frame at most; simulated time per frame is capped at MAX_STEP * MAX_STEPS (0.2 s). */
export const MAX_STEPS = 6;

export interface FramePlan {
  /** Wall-clock frame time (0 when invalid), for network cadence and UI clocks. */
  real: number;
  /** Simulated time this frame. */
  simDt: number;
  /** Number of equal substeps, at least 1. */
  n: number;
  /** Substep length (simDt / n). */
  h: number;
}

export function planFrame(rawDt: number): FramePlan {
  // R3F's delta is unclamped (seconds after a hidden tab) and can be 0 on the first frame.
  const real = Number.isFinite(rawDt) && rawDt > 0 ? rawDt : 0;
  const simDt = Math.min(real, MAX_STEP * MAX_STEPS);
  // The epsilon keeps an exact multiple (a 1/30 s frame) from rounding up to an extra substep.
  const n = Math.max(1, Math.ceil(simDt / MAX_STEP - 1e-9));
  return { real, simDt, n, h: simDt / n };
}

/** One shared, never-mutated empty edge set for continuation substeps. */
export const NO_EDGES: ReadonlySet<ActionName> = Object.freeze(new Set<ActionName>());

/**
 * What substeps after the first see: held state (mode, move axes, held actions) continues, while the
 * one-shot input (look and wheel deltas, press/release edges, cancellation) was spent by substep 0.
 * Toggles, the holster alternation and jumps therefore fire once, and the turn speed does not scale with n.
 */
export function restFrame(f: InputFrame): InputFrame {
  return { ...f, lookX: 0, lookY: 0, wheel: 0, pressed: NO_EDGES, released: NO_EDGES, cancelled: false };
}

/** What one rendered frame drives; Game and PlayerController satisfy these structurally. */
export interface FrameWorld {
  input: { poll(dt: number): InputFrame };
  simStep(h: number): void;
  endFrame(simDt: number, real: number): void;
}

/**
 * One rendered frame: poll input once (the right stick integrates the simulated time), then n equal
 * substeps of controller + world tick, then the once-per-frame work. Returns the plan; the camera uses simDt.
 */
export function runFrame(world: FrameWorld, controller: { step(f: InputFrame, dt: number): void }, rawDt: number): FramePlan {
  const plan = planFrame(rawDt);
  const f = world.input.poll(plan.simDt);
  const rest = plan.n > 1 ? restFrame(f) : f;
  // Movement and the tick stay interleaved per substep: kicks consume that step's foot motion, riders follow it.
  for (let i = 0; i < plan.n; i++) {
    controller.step(i === 0 ? f : rest, plan.h);
    world.simStep(plan.h);
  }
  world.endFrame(plan.simDt, plan.real);
  return plan;
}
