import { PITCH_MAX, PITCH_MIN, STACK_HEIGHT, clamp, type PlayerState, type WorldSim, type WorldSnapshot } from '@bigwalk/shared';

/**
 * Remote players, drawn about 0.1 s in the past from snapshot history (client only; no protocol change).
 *
 * Transforms carry no timestamp and the server publishes the newest one it holds every 50 ms tick, so a
 * walking player's snapshots repeat a pose, take one step or take a double step. Each remote player keeps a
 * history whose sample times are rebuilt from the data: the distance over the sender's own speed, held to the
 * tick window the pose reached the server in. A monotonic render clock runs on real time a little behind the
 * newest snapshot, and the pose at that time is written into `sim.players` at the start of every frame and
 * after every snapshot, so the avatar, hands, carried items, riders, voice and focus all see the same pose.
 */

/** A remote player's locomotion at server time `t` (the fields a transform carries). */
export interface RemotePose {
  t: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  speed: number;
  vy: number;
  grounded: boolean;
}

/** How a pose was sampled: inside the history, guessed past its end, held there (still, or on a stack), or held while starved. */
export type SampleMode = 'interp' | 'extrap' | 'idle' | 'starved';

/** What writeBack needs of the sim. */
export type SeatWorld = Pick<WorldSim, 'players' | 'stackBase' | 'stackLevel'>;

/** Render delay bounds (s). The floor covers a tick that repeated a pose plus about 25 ms of jitter. */
export const DELAY_MIN = 0.1;
export const DELAY_MAX = 0.25;
/** Further than this from its target the render clock jumps instead of warping (s). */
export const SNAP = 0.25;
/** The render clock runs at most 10 % fast or slow; within that it closes its error with this time constant (s). */
export const WARP = 0.1;
const WARP_TAU = 1;
/** A moving player continues this far past its newest sample (s), then holds. */
export const EXTRAPOLATE = 0.1;
/** Time constant of the offsets that ease out a correction when data replaces a guess or a hold (s). */
const ERR_TAU = 0.08;
/** A correction eases out if it is under 1 m or under this much of the newest segment's motion (s). */
const ERR_REACH = 0.15;
/** A snapshot gap longer than this means the player stood still in between (s). */
const IDLE = 0.25;
/**
 * Fastest plausible motion between two samples (m/s) before it counts as a teleport: walking and sliding across,
 * and falling or slipping down a cliff face (traversal's capped slip drops ~40 m/s on the steepest faces).
 */
const MAX_ACROSS = 12;
const MAX_DOWN = 60;
/** History kept behind the newest sample or the render time (s), and the sample cap. */
const HISTORY = 1;
const MAX_SAMPLES = 48;
/**
 * Sample times: how far one may fall outside the tick window its pose reached the server in, on top of the
 * measured jitter (s), and the share of the distance to the window's middle each new sample closes. Both are
 * kept small: the window position is noise of ±25 ms, and every correction changes one segment's drawn speed.
 */
const SLACK = 0.03;
const PULL = 0.01;
/** The fastest snapshots set the clock offset; slower ones pull it down this much each (clock drift). */
const OFFSET_DECAY = 0.005;
/** A snapshot this much later than the fastest ones is an outlier, not jitter (s). */
const LATE = 0.5;
/**
 * If even the fastest snapshot over a second is this much (plus half the jitter, so a noisy link's slowest
 * second is not mistaken for it) later than the offset, the server lost time (s).
 */
const SHIFT = 0.05;
/** The render delay follows its estimate with this share per snapshot (about 1 s), so the clock barely warps. */
const DELAY_EASE = 0.05;

const TAU = Math.PI * 2;
/** Wraps an angle into [-π, π]. */
export const wrapPi = (a: number): number => a - TAU * Math.round(a / TAU);

function poseOf(sp: PlayerState, t: number): RemotePose {
  return { t, x: sp.x, y: sp.y, z: sp.z, yaw: sp.yaw, pitch: sp.pitch, speed: sp.speed, vy: sp.vy, grounded: sp.grounded };
}

/** Whether anyone in the snapshot stands on `id`'s shoulders. */
function carried(players: readonly PlayerState[], id: string): boolean {
  for (const q of players) if (q.ridingOn === id) return true;
  return false;
}

/** Transforms are copied verbatim, so a tick without a new one repeats every field exactly. */
function samePose(a: RemotePose, sp: PlayerState): boolean {
  return a.x === sp.x && a.y === sp.y && a.z === sp.z && a.yaw === sp.yaw && a.pitch === sp.pitch &&
    a.speed === sp.speed && a.vy === sp.vy && a.grounded === sp.grounded;
}

function copyPose(out: RemotePose, a: RemotePose): void {
  out.x = a.x;
  out.y = a.y;
  out.z = a.z;
  out.yaw = wrapPi(a.yaw);
  out.pitch = a.pitch;
  out.speed = a.speed;
  out.vy = a.vy;
  out.grounded = a.grounded;
}

/**
 * The pose at server time `t`: linear between the bracketing samples (yaw along the shorter arc), the first
 * sample before the history starts (so a reset lands at once), and past the newest sample a moving player
 * continues along its last segment for at most EXTRAPOLATE seconds, then holds. `stacked` (seated, or carrying
 * riders) never guesses: it holds at the newest sample.
 */
export function sampleAt(S: readonly RemotePose[], t: number, stacked: boolean, out: RemotePose): SampleMode {
  const n = S.length;
  const last = S[n - 1];
  out.t = t;
  if (t >= last.t) {
    copyPose(out, last);
    const prev = n > 1 ? S[n - 2] : null;
    if (stacked || !prev || last.speed <= 0.3) return 'idle';
    const span = last.t - prev.t;
    const vx = (last.x - prev.x) / span;
    const vz = (last.z - prev.z) / span;
    if (vx * vx + vz * vz <= 0.09) return 'idle';
    const ahead = Math.min(t - last.t, EXTRAPOLATE);
    out.x += vx * ahead;
    out.z += vz * ahead;
    return t - last.t > EXTRAPOLATE ? 'starved' : 'extrap';
  }
  let i = n - 2;
  while (i >= 0 && S[i].t > t) i--;
  if (i < 0) {
    copyPose(out, S[0]);
    return 'interp';
  }
  const a = S[i];
  const b = S[i + 1];
  const f = (t - a.t) / (b.t - a.t);
  out.x = a.x + (b.x - a.x) * f;
  out.y = a.y + (b.y - a.y) * f;
  out.z = a.z + (b.z - a.z) * f;
  out.yaw = wrapPi(a.yaw + wrapPi(b.yaw - a.yaw) * f);
  out.pitch = a.pitch + (b.pitch - a.pitch) * f;
  out.speed = a.speed + (b.speed - a.speed) * f;
  out.vy = a.vy + (b.vy - a.vy) * f;
  out.grounded = f < 0.5 ? a.grounded : b.grounded;
  return 'interp';
}

interface Track {
  /** Samples by time, at least one; the last is the newest distinct pose received. */
  samples: RemotePose[];
  /** Snapshot time the newest distinct pose arrived in. */
  rawSnapT: number;
  /** Moving average of the snapshot gap between distinct poses (s). */
  period: number;
  tp: number;
  ridingOn: string | null;
  /**
   * Someone rides this player. Its samples are seats the server already swept for the rider, so it is drawn
   * on them alone: a guess past the newest one or an easing offset could put the rider's seat in a wall the
   * server never went near, and the mirror tick would throw the rider off.
   */
  carries: boolean;
  /** The server's talk and hold flags, which the mirror tick would re-derive from the delayed pose. */
  talking: boolean;
  holding: string | null;
  /** The pose at the render time, plus offsets that ease out corrections (m, and rad for the look). */
  out: RemotePose;
  ex: number;
  ey: number;
  ez: number;
  eyaw: number;
  epitch: number;
  /** Snapshot generation that last listed this player. */
  gen: number;
}

/** Online only (Game.remotes): one track per remote player, bots included; the local player never has one. */
export class RemoteMotion {
  readonly tracks = new Map<string, Track>();
  /** Server time being drawn (s); null until the first snapshot. */
  renderT: number | null = null;
  /** Estimate of `snap.t - now` for the fastest snapshots (s). */
  offset = 0;
  /** Mean lateness of snapshots behind the fastest ones (s). */
  jitter = 0;
  /** How far behind the newest server time players are drawn (s). */
  delay = DELAY_MIN;
  private synced = false;
  private lastSnapT: number | null = null;
  private lastNow: number | null = null;
  private late = 0;
  private lateSince = 0;
  /** Fastest `snap.t - now` since `fastSince` (the once-a-second check for a server that lost time). */
  private fastest = -Infinity;
  private fastSince = 0;
  private gen = 0;
  // Diagnostics (stats()).
  private firstNow: number | null = null;
  private frames = 0;
  private extrapolated = 0;
  private starved = 0;
  private resets = 0;
  private clockResets = 0;

  /** Forgets every track and the clock (a welcome, i.e. a fresh join). */
  reset(): void {
    this.tracks.clear();
    this.renderT = null;
    this.offset = 0;
    this.jitter = 0;
    this.delay = DELAY_MIN;
    this.synced = false;
    this.lastSnapT = null;
    this.late = 0;
  }

  /** Records a decoded snapshot's remote poses (never `sim.players`, which hold drawn poses). `now` in seconds. */
  ingest(snap: Pick<WorldSnapshot, 't' | 'players'>, localId: string | null, now: number): void {
    const T = snap.t;
    // A catch-up update sent between ticks (someone joined) repeats the tick time; its poses arrive with the next tick.
    if (T === this.lastSnapT) return;
    // Server time only runs forwards within a room: anything earlier is a new timeline.
    if (this.lastSnapT !== null && T < this.lastSnapT) this.reset();
    this.firstNow ??= now;
    this.observe(T - now, now);
    if (this.renderT === null) {
      // The clock starts here, so the next frame advances it from this moment.
      this.renderT = now + this.offset - this.delay;
      this.lastNow = now;
    }
    const renderT = this.renderT;
    // A new pose reached the server after the previous broadcast and before this one; its sample time may sit
    // a little outside that window, as the sender's network delay varies too.
    const prevT = this.lastSnapT !== null && this.lastSnapT < T ? this.lastSnapT : T - 0.05;
    const slack = SLACK + this.jitter;
    const lo = prevT - slack;
    const hi = T + slack;
    const mid = (prevT + T) / 2;
    this.lastSnapT = T;
    const gen = ++this.gen;
    for (const sp of snap.players) {
      if (sp.id === localId) continue;
      const tr = this.tracks.get(sp.id);
      const riding = sp.ridingOn ?? null;
      const carries = carried(snap.players, sp.id);
      const stacked = !!riding || carries;
      if (!tr) {
        const samples = [poseOf(sp, T - 0.025)];
        const out = poseOf(sp, renderT);
        sampleAt(samples, renderT, stacked, out);
        this.tracks.set(sp.id, { samples, rawSnapT: T, period: 0.05, tp: sp.tp, ridingOn: riding, carries,
          talking: sp.talking, holding: sp.holding, out, ex: 0, ey: 0, ez: 0, eyaw: 0, epitch: 0, gen });
        continue;
      }
      tr.gen = gen;
      tr.carries = carries;
      tr.talking = sp.talking;
      tr.holding = sp.holding;
      let S = tr.samples;
      const last = S[S.length - 1];
      const gap = T - tr.rawSnapT;
      const span = Math.min(gap, IDLE);
      if (sp.tp !== tr.tp || riding !== tr.ridingOn || Math.hypot(sp.x - last.x, sp.z - last.z) > 3 + MAX_ACROSS * span ||
        last.y - sp.y > 3 + MAX_DOWN * span || sp.y - last.y > 3 + MAX_ACROSS * span) {
        // Climb, dismount, respawn or a jump no walk explains: land at once, with nothing to blend from.
        tr.samples = S = [poseOf(sp, T - 0.025)];
        tr.rawSnapT = T;
        tr.tp = sp.tp;
        tr.ridingOn = riding;
        tr.ex = tr.ey = tr.ez = tr.eyaw = tr.epitch = 0;
        sampleAt(S, renderT, stacked, tr.out);
        this.resets++;
        continue;
      }
      // A repeat means no new transform reached the server this tick, not that the player stopped.
      if (samePose(last, sp)) continue;
      const shownX = tr.out.x + tr.ex;
      const shownY = tr.out.y + tr.ey;
      const shownZ = tr.out.z + tr.ez;
      const shownYaw = tr.out.yaw + tr.eyaw;
      const shownPitch = tr.out.pitch + tr.epitch;
      const d = Math.hypot(sp.x - last.x, sp.z - last.z);
      const moved = sp.speed > 0.5 && d > 0.02;
      let t: number;
      if (gap > IDLE) {
        // Back from standing still: hold the old pose until one step before the new one, so the motion starts
        // from rest instead of creeping across the whole gap.
        t = mid;
        const hold = Math.max(t - (moved ? clamp(d / sp.speed, 0.02, 0.15) : tr.period), last.t + 0.004);
        S.push({ ...last, t: hold });
        t = Math.max(t, hold + 0.004);
      } else {
        // The sender's own speed recovers its true capture gap (50 or 67 ms at 60 Hz, 100 ms over a skipped
        // tick). Turning on the spot carries no speed, so the snapshot gap stands in: sample times then keep
        // their place relative to the snapshots. The window and a gentle pull to its middle keep the phase tied
        // to when poses reach the server.
        const pred = last.t + (moved ? clamp(d / sp.speed, 0.01, 0.2) : gap);
        t = Math.max(clamp(pred + PULL * (mid - pred), lo, hi), last.t + 0.004);
        if (gap <= 0.15) tr.period += 0.1 * (gap - tr.period);
      }
      // The segment this sample ends (from the hold, after standing still), for how fast it moves.
      const from = S[S.length - 1];
      const segSpeed = Math.hypot(sp.x - from.x, sp.y - from.y, sp.z - from.z) / Math.max(t - from.t, 0.02);
      S.push(poseOf(sp, t));
      tr.rawSnapT = T;
      // Keep a sample at or before the cut so the render time always has a left neighbour.
      const cut = Math.max(renderT, t) - HISTORY;
      let drop = Math.max(0, S.length - MAX_SAMPLES);
      while (S.length - drop > 2 && S[drop + 1].t <= cut) drop++;
      if (drop) S.splice(0, drop);
      // Same render time, new data: whatever that changes (a guess past the end replaced by the real path)
      // becomes an offset that eases out, so a snapshot never moves anyone between frames.
      sampleAt(S, renderT, stacked, tr.out);
      const ex = shownX - tr.out.x;
      const ey = shownY - tr.out.y;
      const ez = shownZ - tr.out.z;
      // Up to 1 m, or what this segment covers in ERR_REACH for fast movers (a slip down a cliff face, a fall).
      const reach = Math.max(1, ERR_REACH * segSpeed);
      if (!carries && ex * ex + ey * ey + ez * ez < reach * reach) {
        tr.ex = ex;
        tr.ey = ey;
        tr.ez = ez;
      } else tr.ex = tr.ey = tr.ez = 0;
      // The look the same way: a turn on the spot held past its newest sample catches up instead of snapping.
      tr.eyaw = wrapPi(shownYaw - tr.out.yaw);
      tr.epitch = shownPitch - tr.out.pitch;
      if (Math.abs(tr.eyaw) > 1) tr.eyaw = 0;
    }
    for (const [id, tr] of this.tracks) if (tr.gen !== gen) this.tracks.delete(id);
    // Long enough to bridge the slowest active sender's gaps and the network's jitter. Eased, as every change
    // of the delay is a change of the render clock's rate.
    let period = 0;
    for (const tr of this.tracks.values()) if (T - tr.rawSnapT <= IDLE && tr.period > period) period = tr.period;
    this.delay += DELAY_EASE * (clamp(1.5 * period + 2 * this.jitter, DELAY_MIN, DELAY_MAX) - this.delay);
  }

  /** Clock offset and jitter from one snapshot's `snap.t - now`. */
  private observe(o: number, now: number): void {
    if (!this.synced) {
      this.synced = true;
      this.offset = this.fastest = o;
      this.fastSince = now;
      return;
    }
    // Once a second: if even the fastest snapshot was well behind the offset, the server lost time (its clock
    // only advances by clamped steps) or the route got slower, and the offset follows. A burst of stale
    // snapshots after a main-thread stall cannot do this: the fresh ones at its end arrive at the same moment.
    if (now - this.fastSince >= 1) {
      if (this.fastest < this.offset - SHIFT - this.jitter / 2) {
        this.offset = this.fastest;
        this.clockResets++;
      }
      this.fastest = -Infinity;
      this.fastSince = now;
    }
    if (o > this.fastest) this.fastest = o;
    if (o < this.offset - LATE) {
      // Far behind: a burst after a stall here (ignored), or, when it persists over real time, a large loss.
      if (this.late++ === 0) this.lateSince = now;
      if (this.late >= 4 && now - this.lateSince >= 0.1) {
        this.offset = o;
        this.late = 0;
        this.clockResets++;
      }
      return;
    }
    this.late = 0;
    // The fastest snapshots set the offset at once; slower ones only pull it gently (clock drift).
    this.offset = o > this.offset ? o : this.offset + OFFSET_DECAY * (o - this.offset);
    this.jitter += 0.05 * (Math.min(this.offset - o, DELAY_MAX) - this.jitter);
  }

  /** Once per rendered frame, on real time (`now` in seconds), never on the clamped or substep dt. */
  advance(now: number): void {
    const dt = this.lastNow === null ? 0 : Math.max(0, now - this.lastNow);
    this.lastNow = now;
    if (this.renderT === null) return;
    const target = now + this.offset - this.delay;
    const error = target - (this.renderT + dt);
    // Real time, warped by at most ±10 % towards the target, so remote players never run backwards; a target
    // that moved further (a hidden tab, a stall, a server that lost time) is jumped to.
    if (Math.abs(error) > SNAP) this.renderT = target;
    else this.renderT += dt + clamp(error * Math.min(1, dt / WARP_TAU), -WARP * dt, WARP * dt);
    const decay = Math.exp(-dt / ERR_TAU);
    for (const tr of this.tracks.values()) {
      tr.ex *= decay;
      tr.ey *= decay;
      tr.ez *= decay;
      tr.eyaw *= decay;
      tr.epitch *= decay;
      const mode = sampleAt(tr.samples, this.renderT, !!tr.ridingOn || tr.carries, tr.out);
      this.frames++;
      if (mode === 'extrap') this.extrapolated++;
      else if (mode === 'starved') this.starved++;
    }
  }

  /**
   * Writes the drawn pose into the sim: look for every remote player, position and motion for those standing
   * on their own feet. Flags (pose, brace, ridingOn, carrying, holding, talking, tp...) stay as received.
   */
  writeBack(sim: SeatWorld, localId: string | null): void {
    for (const [id, tr] of this.tracks) {
      const p = id === localId ? undefined : sim.players.get(id);
      if (!p) continue;
      const o = tr.out;
      p.yaw = wrapPi(o.yaw + tr.eyaw);
      p.pitch = clamp(o.pitch + tr.epitch, PITCH_MIN, PITCH_MAX);
      // Seated below; a rider the mirror just dismounted keeps its predicted spot until the server answers.
      if (p.ridingOn || tr.ridingOn) continue;
      if (tr.carries) tr.ex = tr.ey = tr.ez = 0;
      p.x = o.x + tr.ex;
      p.y = o.y + tr.ey;
      p.z = o.z + tr.ez;
      p.speed = o.speed;
      p.vy = o.vy;
      p.grounded = o.grounded;
    }
    // Every rider, the local player included, sits on its stack base as drawn now. The mirror tick's seat sweep
    // is then zero length, so the gap between the newest snapshot and the drawn base cannot dismount anyone.
    for (const p of sim.players.values()) {
      if (!p.ridingOn) continue;
      const base = sim.stackBase(p);
      if (base === p) continue;
      p.x = base.x;
      p.z = base.z;
      p.y = base.y + sim.stackLevel(p) * STACK_HEIGHT;
    }
  }

  /** After each mirror tick: talk and hold are the server's word, not re-derived from a delayed pose. */
  reassertFlags(sim: Pick<WorldSim, 'players'>, localId: string | null): void {
    for (const [id, tr] of this.tracks) {
      const p = id === localId ? undefined : sim.players.get(id);
      if (!p) continue;
      p.talking = tr.talking;
      p.holding = tr.holding;
    }
  }

  /** Diagnostics (DEV console: `__remotes.stats()`). Percentages are of track-frames. */
  stats() {
    const minutes = this.firstNow === null || this.lastNow === null ? 0 : (this.lastNow - this.firstNow) / 60;
    const pct = (n: number) => (this.frames ? Math.round((1000 * n) / this.frames) / 10 : 0);
    return {
      delayMs: Math.round(this.delay * 1000),
      jitterMs: Math.round(this.jitter * 10000) / 10,
      offset: this.offset,
      extrapolatedPct: pct(this.extrapolated),
      starvedPct: pct(this.starved),
      resetsPerMin: minutes > 0 ? Math.round((this.resets / minutes) * 10) / 10 : 0,
      clockResets: this.clockResets,
      tracks: [...this.tracks].map(([id, tr]) => ({ id, periodMs: Math.round(tr.period * 1000), samples: tr.samples.length })),
    };
  }
}
