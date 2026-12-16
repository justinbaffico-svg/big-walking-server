import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  SERVER_TICK_HZ,
  STACK_HEIGHT,
  WALK_SPEED,
  WorldSim,
  canReach,
  createIslandSim,
  inVolume,
  itemCarryPosition,
  mulberry32,
  type PlayerState,
  type SimAction,
  type Solid,
  type TransformMsg,
  type WorldSnapshot,
} from '@bigwalk/shared';
import { CameraRig } from '../src/core/CameraRig';
import type { InputFrame } from '../src/core/InputManager';
import type { ActionName } from '../src/core/inputLogic';
import { PlayerController } from '../src/core/PlayerController';
import { PlayerStackManager } from '../src/character/PlayerStackManager';
import { Game } from '../src/game/Game';
import { DELAY_MAX, DELAY_MIN, EXTRAPOLATE, RemoteMotion, sampleAt, wrapPi, type RemotePose } from '../src/game/remoteMotion';

/**
 * Remote-player snapshot interpolation (game/remoteMotion.ts): senders on their own clocks, a 20 Hz server
 * and an observing mirror client, each link in order with random latency, exactly as GameLoop and net.ts
 * drive RemoteMotion (snapshots when they arrive, then advance + writeBack, then the mirror tick).
 */

type Intent = { moveX: number; moveZ: number; sprint?: boolean };
const STILL: Intent = { moveX: 0, moveZ: 0 };
const NORTH: Intent = { moveX: 0, moveZ: -1 }; // W at yaw 0
const TF = 1 / SERVER_TICK_HZ;
const FLOOR = 20;

/** A flat floor at y = 20 (as packages/shared/test/arms.test.ts) plus any extra solids. */
function world(opts: { mirror?: boolean; solids?: Solid[] } = {}): WorldSim {
  const sim = new WorldSim({ plugins: [], scatter: false, mirror: opts.mirror });
  sim.physics.add({ kind: 'box', x: 0, z: 0, hx: 300, hz: 300, yaw: 0, y0: FLOOR - 1, y1: FLOOR }, ...(opts.solids ?? []));
  return sim;
}

const tfOf = (p: PlayerState): TransformMsg => ({ x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, speed: p.speed, vy: p.vy, grounded: p.grounded });

/** A transform for a scripted player (a bot, or a perfectly regular sender) walking straight at `speed`. */
const walking = (x: number, z: number, yaw: number, speed: number): TransformMsg => ({ x, y: FLOOR, z, yaw, pitch: 0, speed, vy: 0, grounded: true });

interface Sender {
  /** Movement over time; default: stand still. Moved like PlayerController does, in the sender's own sim. */
  intent?: (t: number, p: PlayerState) => Intent;
  fps?: number;
  x?: number;
  z?: number;
  yaw?: number;
}

interface CrewOptions {
  seed?: number;
  seconds: number;
  /** Observer frame rate. */
  fps?: number;
  /** Extra solids for the server and the observer (senders only have the floor). */
  solids?: Solid[];
  /** Remote humans, each in its own sim on its own jittery frame clock, sending like Game.endFrame. */
  senders?: Record<string, Sender>;
  /** Players the server poses itself every tick (bots, or a perfectly regular sender). */
  scripted?: Record<string, (t: number) => TransformMsg>;
  /** The observer's own movement (client.movePlayer each frame, sent up like Game does). */
  local?: Sender;
  /** Server setup once every player exists (stacks, items, flags). */
  setup?: (server: WorldSim) => void;
  /** Server-side changes before each tick (teleports). */
  beforeTick?: (server: WorldSim, t: number) => void;
  /** Snapshots that would arrive inside this window wait for its end and then arrive together, in order. */
  stall?: [number, number];
  c2s?: [number, number];
  s2c?: [number, number];
  /** false emulates interpolation without seating the local rider on the drawn base (a control). */
  preSeat?: boolean;
  onSnapshot?: (c: Crew, snap: WorldSnapshot, before: Map<string, { x: number; y: number; z: number }>) => void;
  /** After advance + writeBack, before the local move and the mirror tick. */
  onBegin?: (c: Crew, now: number, dt: number) => void;
  /** After the mirror tick and the flag re-assert: what the avatars draw this frame. */
  onFrame?: (c: Crew, now: number, dt: number) => void;
}

interface Link {
  id: string;
  sim: WorldSim | null;
  cfg: Sender;
  next: number;
  last: number;
  timer: number;
  queue: { at: number; tf: TransformMsg }[];
  lastAt: number;
  truth: { t: number; x: number; z: number }[];
}

interface Crew {
  server: WorldSim;
  client: WorldSim;
  motion: RemoteMotion;
  /** Where a sender really was at time t (its own sim), for lag. */
  truthAt(id: string, t: number): { x: number; z: number };
}

function runCrew(o: CrewOptions): Crew {
  const rnd = mulberry32(o.seed ?? 7);
  const span = ([a, b]: [number, number]) => a + (b - a) * rnd();
  const c2s = o.c2s ?? [0.005, 0.04];
  const s2c = o.s2c ?? [0.01, 0.06];
  const fps = o.fps ?? 60;
  const server = world({ solids: o.solids });
  const client = world({ mirror: true, solids: o.solids });
  const motion = new RemoteMotion();
  const links = new Map<string, Link>();
  const link = (id: string, cfg: Sender, own: WorldSim | null): Link => ({
    id, sim: own, cfg, next: 1 / (cfg.fps ?? 60), last: 0, timer: 0, queue: [], lastAt: 0, truth: [],
  });
  server.addPlayer('local', { x: o.local?.x ?? 8, z: o.local?.z ?? 0, yaw: o.local?.yaw ?? 0 });
  for (const [id, cfg] of Object.entries(o.senders ?? {})) {
    const at = { x: cfg.x ?? 0, z: cfg.z ?? 0, yaw: cfg.yaw ?? 0 };
    server.addPlayer(id, at);
    const own = world();
    own.addPlayer(id, at);
    links.set(id, link(id, cfg, own));
  }
  for (const [id, path] of Object.entries(o.scripted ?? {})) {
    const p = path(0);
    server.addPlayer(id, { x: p.x, z: p.z, yaw: p.yaw });
  }
  const local = link('local', o.local ?? {}, null);
  o.setup?.(server);
  const crew: Crew = {
    server, client, motion,
    truthAt(id, t) {
      const tr = links.get(id)!.truth;
      let i = tr.length - 1;
      while (i > 0 && tr[i].t > t) i--;
      return tr[i];
    },
  };

  // Game.endFrame: at most one transform per frame on a remainder-keeping 20 Hz timer, in order over the link.
  const timer = (l: Link, dt: number, t: number, p: PlayerState) => {
    l.timer += dt;
    if (l.timer < TF) return;
    l.lastAt = Math.max(t + span(c2s), l.lastAt);
    l.queue.push({ at: l.lastAt, tf: tfOf(p) });
    l.timer = Math.min(l.timer - TF, TF);
  };
  const down: { at: number; snap: WorldSnapshot }[] = [];
  let downLast = 0;
  let tickAt = TF + (rnd() - 0.5) * 0.004;
  let lastTick = 0;
  let frame = 1;
  let lastFrame = 0;
  const writeBack = () => {
    const me = client.players.get('local');
    const held = o.preSeat === false && me ? { x: me.x, y: me.y, z: me.z } : null;
    motion.writeBack(client, 'local');
    if (held && me) Object.assign(me, held);
  };

  for (;;) {
    let sender: Link | null = null;
    for (const l of links.values()) if (!sender || l.next < sender.next) sender = l;
    const frameAt = frame / fps;
    const t = Math.min(sender?.next ?? Infinity, tickAt, frameAt);
    if (t > o.seconds) break;
    if (sender && t === sender.next) {
      const dt = t - sender.last;
      sender.last = t;
      const p = sender.sim!.players.get(sender.id)!;
      sender.sim!.movePlayer(sender.id, sender.cfg.intent?.(t, p) ?? STILL, dt);
      sender.truth.push({ t, x: p.x, z: p.z });
      timer(sender, dt, t, p);
      sender.next += (1 / (sender.cfg.fps ?? 60)) * (1 + (rnd() - 0.5) * 0.1);
    } else if (t === tickAt) {
      // IslandRoom.step: transforms that arrived are applied, one tick, one snapshot (JSON over the wire).
      const dt = t - lastTick;
      lastTick = t;
      o.beforeTick?.(server, t);
      for (const l of [...links.values(), local])
        while (l.queue.length && l.queue[0].at <= t) server.setTransform(l.id, l.queue.shift()!.tf);
      for (const [id, path] of Object.entries(o.scripted ?? {})) server.setTransform(id, path(t));
      server.tick(Math.min(dt, 0.1));
      const snap = JSON.parse(JSON.stringify(server.snapshot(server.drainEvents()))) as WorldSnapshot;
      let at = Math.max(t + span(s2c), downLast);
      if (o.stall && at >= o.stall[0] && at < o.stall[1]) at = o.stall[1];
      downLast = at;
      down.push({ at, snap });
      tickAt += TF + (rnd() - 0.5) * 0.004;
    } else {
      // A rendered frame: net.ts handlers for what arrived (Game.receiveSnapshot), Game.beginFrame, the local
      // move, Game.simStep.
      const dt = t - lastFrame;
      lastFrame = t;
      while (down.length && down[0].at <= t) {
        const { at, snap } = down.shift()!;
        const before = new Map([...client.players].map(([id, p]) => [id, { x: p.x, y: p.y, z: p.z }]));
        client.applySnapshot(snap, 'local');
        motion.ingest(snap, 'local', at);
        writeBack();
        o.onSnapshot?.(crew, snap, before);
      }
      motion.advance(t);
      writeBack();
      o.onBegin?.(crew, t, dt);
      const me = client.players.get('local');
      if (o.local && me) {
        client.movePlayer('local', o.local.intent?.(t, me) ?? STILL, dt);
        timer(local, dt, t, me);
      }
      client.tick(dt);
      motion.reassertFlags(client, 'local');
      o.onFrame?.(crew, t, dt);
      frame++;
    }
  }
  return crew;
}

interface Drawn {
  t: number;
  dt: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  renderT: number;
}

/** Records one player's drawn pose (and the render clock) every frame. */
function recorder(id: string) {
  const frames: Drawn[] = [];
  const onFrame = (c: Crew, t: number, dt: number) => {
    const p = c.client.players.get(id);
    if (p) frames.push({ t, dt, x: p.x, y: p.y, z: p.z, yaw: p.yaw, renderT: c.motion.renderT ?? NaN });
  };
  return { frames, onFrame };
}

/** Drawn speed along -Z per frame and over ~100 ms windows, after `from` seconds. */
function speeds(frames: { t: number; dt: number; z: number }[], from: number) {
  const perFrame: number[] = [];
  const windowed: number[] = [];
  for (let i = 1; i < frames.length; i++) {
    if (frames[i - 1].t < from) continue;
    perFrame.push((frames[i - 1].z - frames[i].z) / frames[i].dt);
    let j = i;
    while (j < frames.length && frames[j].t - frames[i - 1].t < 0.1 - 1e-9) j++;
    if (j < frames.length) windowed.push((frames[i - 1].z - frames[j].z) / (frames[j].t - frames[i - 1].t));
  }
  return { perFrame, windowed };
}

const worst = (xs: number[], target: number) => Math.max(...xs.map((v) => Math.abs(v - target)));

describe('a remote player walking at 4.4 m/s from 20 Hz snapshots', () => {
  it.each([30, 60, 144])('draws a steady walk at %s FPS through repeated and double steps', (fps) => {
    for (const seed of [1, 2, 3]) {
      const { frames, onFrame } = recorder('walker');
      let prev: PlayerState | null = null;
      let repeats = 0;
      let doubles = 0;
      const crew = runCrew({
        seed: seed * 1000 + fps,
        seconds: 8,
        fps,
        senders: { walker: { intent: () => NORTH } },
        onSnapshot: (_, snap) => {
          const sp = snap.players.find((p) => p.id === 'walker')!;
          if (prev && sp.speed > 4) {
            const d = Math.hypot(sp.x - prev.x, sp.z - prev.z);
            if (d === 0) repeats++;
            else if (d > 0.33) doubles++;
          }
          prev = sp;
        },
        onFrame,
      });
      // The harness really produces both kinds of uneven step.
      expect(repeats).toBeGreaterThan(0);
      expect(doubles).toBeGreaterThan(0);
      const { perFrame, windowed } = speeds(frames, 1);
      expect(worst(windowed, WALK_SPEED)).toBeLessThanOrEqual(0.25);
      // Within ±10 % every frame: never stopped by a repeated pose, never backwards.
      expect(worst(perFrame, WALK_SPEED)).toBeLessThanOrEqual(0.1 * WALK_SPEED);
      for (const f of frames) {
        if (f.t < 1) continue;
        const lag = (f.z - crew.truthAt('walker', f.t).z) / WALK_SPEED;
        expect(lag).toBeGreaterThan(0);
        expect(lag).toBeLessThanOrEqual(0.25);
      }
      // The render clock runs on real time, warped by at most ±10 %, and never backwards.
      for (let i = 1; i < frames.length; i++) {
        if (frames[i].t < 1) continue;
        const rate = (frames[i].renderT - frames[i - 1].renderT) / frames[i].dt;
        expect(rate).toBeGreaterThanOrEqual(1 - 0.1 - 1e-9);
        expect(rate).toBeLessThanOrEqual(1 + 0.1 + 1e-9);
      }
    }
  });

  it('the old avatar chase of the raw snapshot pose (documented bug) swings by more than 0.5 m/s', () => {
    // BigWalkAvatar used to ease towards the newest snapshot pose with k = 1 - exp(-14 dt).
    const chased: { t: number; dt: number; z: number }[] = [];
    let raw: number | null = null;
    let z: number | null = null;
    const { frames, onFrame } = recorder('walker');
    runCrew({
      seed: 60,
      seconds: 8,
      senders: { walker: { intent: () => NORTH } },
      onSnapshot: (_, snap) => void (raw = snap.players.find((p) => p.id === 'walker')!.z),
      onFrame: (c, t, dt) => {
        onFrame(c, t, dt);
        if (raw === null) return;
        z = z === null ? raw : z + (raw - z) * (1 - Math.exp(-14 * dt));
        chased.push({ t, dt, z });
      },
    });
    expect(worst(speeds(chased, 1).windowed, WALK_SPEED)).toBeGreaterThan(0.5);
    expect(worst(speeds(frames, 1).windowed, WALK_SPEED)).toBeLessThanOrEqual(0.25);
  });

  it('a server bot (a fresh pose every tick) is drawn within ±3 %', () => {
    const { frames, onFrame } = recorder('bot');
    runCrew({ seconds: 6, scripted: { bot: (t) => walking(0, -WALK_SPEED * t, 0, WALK_SPEED) }, onFrame });
    expect(worst(speeds(frames, 1).perFrame, WALK_SPEED)).toBeLessThanOrEqual(0.03 * WALK_SPEED);
  });

  it('a snapshot between frames never moves a continuing player: the raw pose is never drawn', () => {
    let checked = 0;
    runCrew({
      seconds: 6,
      senders: { walker: { intent: () => NORTH } },
      onSnapshot: (c, snap, before) => {
        const was = before.get('walker');
        const p = c.client.players.get('walker')!;
        const sp = snap.players.find((q) => q.id === 'walker')!;
        if (!was || snap.t < 0.5) return;
        // applySnapshot put the newest pose in; ingest + writeBack put the drawn pose back, unchanged.
        expect(Math.abs(p.x - was.x)).toBeLessThan(1e-9);
        expect(Math.abs(p.z - was.z)).toBeLessThan(1e-9);
        expect(Math.abs(p.z - sp.z)).toBeGreaterThan(1e-3);
        checked++;
      },
    });
    expect(checked).toBeGreaterThan(50);
  });
});

describe('starting, stopping and teleports', () => {
  it('starts from rest after standing still: the first moving frame moves at most 1.5 × v × dt', () => {
    const { frames, onFrame } = recorder('walker');
    runCrew({ seconds: 5, senders: { walker: { intent: (t) => (t < 3 ? STILL : NORTH) } }, onFrame });
    const i = frames.findIndex((f, k) => k > 0 && Math.abs(f.z - frames[k - 1].z) > 1e-6);
    expect(frames[i].t).toBeGreaterThan(3);
    expect(frames[i - 1].z - frames[i].z).toBeLessThanOrEqual(1.5 * WALK_SPEED * frames[i].dt);
    // ...and then walks steadily.
    expect(worst(speeds(frames, frames[i].t + 0.2).perFrame, WALK_SPEED)).toBeLessThanOrEqual(0.1 * WALK_SPEED);
  });

  it('a teleport (tp bump, 10 m) lands at once on the next writeBack, with no positions in between', () => {
    const path = (t: number) => walking(0, (t < 3 ? 0 : -10) - WALK_SPEED * t, 0, WALK_SPEED);
    let tp = 0;
    let landed = 0;
    const { frames, onFrame } = recorder('bot');
    runCrew({
      seconds: 5,
      scripted: { bot: path },
      // The server teleports the bot (as a dismount or a respawn does): tp goes up with the jump.
      beforeTick: (server, t) => {
        const p = server.players.get('bot')!;
        if (t >= 3 && p.tp === 0) p.tp = 1;
      },
      onSnapshot: (c, snap) => {
        const sp = snap.players.find((p) => p.id === 'bot')!;
        if (sp.tp === tp) return;
        tp = sp.tp;
        const p = c.client.players.get('bot')!;
        expect([p.x, p.z]).toEqual([sp.x, sp.z]);
        landed++;
      },
      onFrame,
    });
    expect(landed).toBe(1);
    // Exactly one frame jumps (by about 10 m); every other frame moves at walking speed or holds.
    const steps = frames.slice(1).map((f, k) => frames[k].z - f.z);
    const jumps = steps.filter((d) => d > 1);
    expect(jumps).toHaveLength(1);
    expect(jumps[0]).toBeGreaterThan(9);
    for (const [k, d] of steps.entries()) if (d <= 1) expect(d).toBeLessThanOrEqual(WALK_SPEED * frames[k + 1].dt * 1.15);
  });

  it('a ridingOn change or a jump no walk explains resets the history; a walk step does not', () => {
    const sim = world();
    const r = sim.addPlayer('r', { x: 0, z: 0 });
    const m = new RemoteMotion();
    let t = 1;
    const send = (patch: Partial<PlayerState>) => {
      Object.assign(r, patch);
      t += 0.05;
      m.ingest({ t, players: [{ ...r }] }, 'local', t);
      return m.tracks.get('r')!.samples;
    };
    send({});
    expect(send({ z: -0.22, speed: WALK_SPEED })).toHaveLength(2);
    expect(send({ z: -0.44 })).toHaveLength(3);
    // 4 m in one 50 ms tick: no walk (or sprint) explains it.
    const jumped = send({ z: -4.5 });
    expect(jumped).toHaveLength(1);
    expect(jumped[0].z).toBe(-4.5);
    expect(send({ z: -4.72 })).toHaveLength(2);
    const seated = send({ ridingOn: 'base', y: FLOOR + STACK_HEIGHT });
    expect(seated).toHaveLength(1);
    expect(seated[0].y).toBe(FLOOR + STACK_HEIGHT);
    expect(send({ ridingOn: null, y: FLOOR, tp: 1 })).toHaveLength(1);
    expect(m.stats().tracks[0].samples).toBe(1);
  });
});

const pose = (t: number, patch: Partial<RemotePose> = {}): RemotePose =>
  ({ t, x: 0, y: FLOOR, z: 0, yaw: 0, pitch: 0, speed: 0, vy: 0, grounded: true, ...patch });

describe('yaw', () => {
  it('interpolates across the ±π seam along the short arc, staying within [-π, π]', () => {
    const S = [pose(0, { yaw: 3 }), pose(1, { yaw: -3 })];
    const out = pose(0);
    for (let f = 0; f <= 1.0001; f += 0.05) {
      sampleAt(S, f, false, out);
      expect(Math.abs(out.yaw)).toBeGreaterThanOrEqual(3 - 1e-9);
      expect(Math.abs(out.yaw)).toBeLessThanOrEqual(Math.PI);
    }
    sampleAt(S, 0.5, false, out);
    expect(Math.abs(out.yaw)).toBeCloseTo(Math.PI, 9);
    expect(wrapPi(7)).toBeCloseTo(7 - 2 * Math.PI, 12);
  });

  it('a remote player turning through ±π is drawn turning steadily, never the long way round', () => {
    const { frames, onFrame } = recorder('turner');
    runCrew({
      seconds: 5,
      senders: { turner: { yaw: 2.5, intent: (t, p) => ((p.yaw = wrapPi(2.5 + 2 * t)), STILL) } },
      onFrame,
    });
    // Turning in place carries no speed to time the samples by, so a segment may run up to about twice as fast
    // as the true 2 rad/s; the long way round would be a whole turn in a few frames.
    let turned = 0;
    for (let i = 1; i < frames.length; i++) {
      expect(Math.abs(frames[i].yaw)).toBeLessThanOrEqual(Math.PI);
      const step = wrapPi(frames[i].yaw - frames[i - 1].yaw);
      expect(step).toBeGreaterThanOrEqual(-1e-9);
      if (frames[i].t > 1) expect(step).toBeLessThanOrEqual(3 * 2 * frames[i].dt);
      turned += step;
    }
    expect(turned).toBeGreaterThan(8);
  });
});

describe('extrapolation', () => {
  it('a moving player continues for at most 0.1 s past its newest sample, then holds; seated or stopped never', () => {
    const S = [pose(0, { z: 0, speed: WALK_SPEED }), pose(0.05, { z: -0.22, speed: WALK_SPEED })];
    const out = pose(0);
    expect(sampleAt(S, 0.025, false, out)).toBe('interp');
    expect(out.z).toBeCloseTo(-0.11, 12);
    expect(sampleAt(S, 0.1, false, out)).toBe('extrap');
    expect(out.z).toBeCloseTo(-0.22 - WALK_SPEED * 0.05, 12);
    expect(sampleAt(S, 0.5, false, out)).toBe('starved');
    expect(out.z).toBeCloseTo(-0.22 - WALK_SPEED * EXTRAPOLATE, 12);
    expect(sampleAt(S, 0.5, true, out)).toBe('idle');
    expect(out.z).toBe(-0.22);
    expect(sampleAt([S[0], { ...S[1], speed: 0 }], 0.5, false, out)).toBe('idle');
    expect(out.z).toBe(-0.22);
    // Before the history (a reset): the first sample, so a teleport lands when it is received.
    expect(sampleAt(S, -1, false, out)).toBe('interp');
    expect(out.z).toBe(0);
  });

  it('when snapshots stop a walker moves on at most 0.1 s × v, holds, and resumes without a pop', () => {
    let newestZ = 0;
    let held = 0;
    let resumed = 0;
    let lastZ: number | null = null;
    let lastOut: number | null = null;
    let lastErr = 0;
    const err = (c: Crew) => {
      const tr = c.motion.tracks.get('walker')!;
      return Math.hypot(tr.ex, tr.ey, tr.ez);
    };
    runCrew({
      seconds: 6,
      stall: [3, 3.3],
      senders: { walker: { intent: () => NORTH } },
      onSnapshot: (c, snap, before) => {
        newestZ = c.motion.tracks.get('walker')!.samples.at(-1)!.z;
        const was = before.get('walker');
        const p = c.client.players.get('walker')!;
        if (!was) return;
        // Data replacing a guess becomes an easing offset: the snapshot itself moves nobody.
        expect(Math.abs(p.z - was.z)).toBeLessThan(1e-9);
        lastErr = err(c);
        if (snap.t > 2.95 && snap.t < 3.3) resumed++;
      },
      onFrame: (c, t, dt) => {
        const p = c.client.players.get('walker');
        if (!p) return;
        const out = c.motion.tracks.get('walker')!.out.z;
        if (t > 3 && t < 3.3) {
          // Along the last segment, whose speed carries the sample timing's percent or so of noise.
          expect(newestZ - out).toBeLessThanOrEqual(1.05 * WALK_SPEED * EXTRAPOLATE);
          if (out === lastOut) held++;
        }
        // The drawn walker never moves faster than walking plus what the correction eases out this frame.
        if (lastZ !== null && t > 2) expect(lastZ - p.z).toBeLessThanOrEqual(WALK_SPEED * dt * 1.15 + lastErr - err(c) + 1e-9);
        lastZ = p.z;
        lastOut = out;
        lastErr = err(c);
      },
    });
    expect(held).toBeGreaterThan(3);
    expect(resumed).toBeGreaterThan(3);
  });
});

/** A RemoteMotion fed snapshots of one remote player standing still, `o` = snap.t - now. */
function clockRig() {
  const sim = world();
  const r = sim.addPlayer('r', { x: 0, z: 0 });
  const m = new RemoteMotion();
  const feed = (t: number, now: number) => m.ingest({ t, players: [{ ...r }] }, 'local', now);
  return { m, feed };
}

describe('render clock', () => {
  it('adopts faster snapshots at once and follows slower ones only gently', () => {
    const { m, feed } = clockRig();
    feed(10, 100);
    expect(m.offset).toBeCloseTo(-90, 12);
    expect(m.delay).toBe(DELAY_MIN);
    feed(10.05, 100.03);
    expect(m.offset).toBeCloseTo(-89.98, 12);
    feed(10.1, 100.14);
    expect(m.offset).toBeLessThan(-89.98);
    expect(m.offset).toBeGreaterThan(-89.981);
    expect(m.jitter).toBeGreaterThan(0);
  });

  it('runs on real time warped by at most ±10 %, never backwards, and jumps a target over 0.25 s away', () => {
    const { m, feed } = clockRig();
    let now = 100;
    // The server ticks every 50 ms of real time (its clock 90 s behind ours); each snapshot arrives `lag` later.
    let tick = 100;
    let lag = 0.2;
    const frames = (seconds: number) => {
      for (const end = now + seconds; now < end - 1e-9;) {
        now += 1 / 60;
        while (tick + TF + lag <= now) feed((tick += TF) - 90, now);
        const before = m.renderT!;
        m.advance(now);
        const step = m.renderT! - before;
        expect(step).toBeGreaterThanOrEqual((1 - 0.1) / 60 - 1e-9);
        expect(step).toBeLessThanOrEqual((1 + 0.1) / 60 + 1e-9);
      }
    };
    const error = () => now + m.offset - m.delay - m.renderT!;
    feed(10 - lag, now);
    frames(2);
    expect(Math.abs(error())).toBeLessThan(0.002);
    // Snapshots arrive 0.15 s sooner (a faster route): within reach, so the clock runs up to 10 % fast.
    lag = 0.05;
    frames(4);
    expect(Math.abs(error())).toBeLessThan(0.02);
    // And 0.15 s later again: the offset follows within about a second and the clock runs up to 10 % slow.
    lag = 0.2;
    frames(6);
    expect(Math.abs(error())).toBeLessThan(0.02);
    // The server's clock 0.6 s ahead at once: the render clock jumps straight to the target.
    feed((tick += TF) - 90 + 0.6, now);
    now += 1 / 60;
    m.advance(now);
    expect(Math.abs(error())).toBeLessThan(1e-9);
  });

  it('a server that lost time is followed: at once over 0.5 s (4 late snapshots), within about a second below', () => {
    // A burst of stale snapshots after a main-thread stall is not a loss: they all arrive at one moment.
    const burst = clockRig();
    burst.feed(10, 100);
    for (let i = 1; i <= 6; i++) burst.feed(10 + i * TF, 101);
    expect(burst.m.offset).toBeCloseTo(-90, 12);
    expect(burst.m.stats().clockResets).toBe(0);
    // 4 late snapshots in a row over real time are: the server's clock lost 0.7 s.
    const big = clockRig();
    big.feed(10, 100);
    for (let i = 1; i <= 4; i++) {
      expect(big.m.offset).toBeCloseTo(-90, 12);
      big.feed(10 + i * TF, 100.7 + i * TF);
    }
    expect(big.m.offset).toBeCloseTo(-90.7, 9);
    expect(big.m.stats().clockResets).toBe(1);
    // 0.2 s lost (a server step that took 0.3 s is clamped to 0.1): every later snapshot is 0.2 s "late".
    const small = clockRig();
    let t = 10;
    let now = 100;
    for (let i = 0; i < 40; i++) small.feed((t += TF), (now += TF));
    expect(small.m.offset).toBeCloseTo(-90, 9);
    now += 0.2;
    let followed = Infinity;
    for (let i = 1; i <= 60; i++) {
      small.feed((t += TF), (now += TF));
      if (followed === Infinity && small.m.offset < -90.15) followed = i * TF;
    }
    expect(followed).toBeLessThanOrEqual(1.1);
    expect(small.m.offset).toBeCloseTo(-90.2, 9);
  });

  it('the delay starts at 0.1 s, grows with jitter and never leaves [0.1, 0.25]', () => {
    const { m, feed } = clockRig();
    const rnd = mulberry32(3);
    let t = 10;
    const run = (spread: number, n: number) => {
      for (let i = 0; i < n; i++) {
        t += TF;
        feed(t, t + 90 + rnd() * spread);
        expect(m.delay).toBeGreaterThanOrEqual(DELAY_MIN);
        expect(m.delay).toBeLessThanOrEqual(DELAY_MAX);
      }
    };
    // A quiet link keeps the floor.
    run(0.01, 200);
    expect(m.delay).toBe(DELAY_MIN);
    // A noisy one (snapshots up to 0.4 s late) pushes it to the ceiling, and no further.
    run(0.4, 400);
    expect(m.jitter).toBeGreaterThan(0.1);
    expect(m.delay).toBeGreaterThan(0.24);
    expect(m.stats().clockResets).toBe(0);
  });

  it('handles snapshots before the welcome, a welcome reset and a new room whose clock starts over', () => {
    const sim = world();
    const r = sim.addPlayer('r', { x: 0, z: 0 });
    const me = sim.addPlayer('me', { x: 4, z: 0 });
    const m = new RemoteMotion();
    m.ingest({ t: 50, players: [{ ...r }, { ...me }] }, 'me', 10);
    m.ingest({ t: 50.05, players: [{ ...r, z: -0.22, speed: WALK_SPEED }, { ...me }] }, 'me', 10.05);
    expect([...m.tracks.keys()]).toEqual(['r']);
    // net.ts: the welcome starts over (Game.receiveSnapshot resets before ingesting).
    m.reset();
    expect(m.tracks.size).toBe(0);
    expect(m.renderT).toBeNull();
    m.ingest({ t: 50.1, players: [{ ...r, z: -0.44 }, { ...me }] }, 'me', 10.1);
    expect(m.renderT).toBeCloseTo(10.1 + (50.1 - 10.1) - DELAY_MIN, 9);
    expect(m.tracks.get('r')!.samples).toHaveLength(1);
    // A snapshot from an earlier server time is a new room: everything starts over.
    m.ingest({ t: 3, players: [{ ...r }, { ...me }] }, 'me', 10.15);
    expect(m.offset).toBeCloseTo(3 - 10.15, 9);
    expect(m.tracks.get('r')!.samples[0].t).toBeCloseTo(3 - 0.025, 12);
  });
});

describe('writing back', () => {
  it('the local player is never interpolated or written while on its own feet', () => {
    let after: { x: number; y: number; z: number; yaw: number; pitch: number } | null = null;
    let frames = 0;
    runCrew({
      seconds: 4,
      local: { x: 3, intent: (t) => (t > 1 ? { moveX: 0.6, moveZ: -0.8 } : STILL) },
      senders: { walker: { intent: () => NORTH } },
      onSnapshot: (c) => {
        expect(c.motion.tracks.has('local')).toBe(false);
      },
      onBegin: (c) => {
        const me = c.client.players.get('local');
        if (!me) return;
        // Only the local controller (movePlayer) moved it since the last frame.
        if (after) expect({ x: me.x, y: me.y, z: me.z, yaw: me.yaw, pitch: me.pitch }).toEqual(after);
        frames++;
      },
      onFrame: (c) => {
        const me = c.client.players.get('local');
        if (me) after = { x: me.x, y: me.y, z: me.z, yaw: me.yaw, pitch: me.pitch };
      },
    });
    expect(frames).toBeGreaterThan(200);
  });

  it('a carried item follows the drawn carrier', () => {
    let checked = 0;
    runCrew({
      seconds: 4,
      senders: { walker: { intent: () => NORTH } },
      setup: (server) => {
        const it = server.spawnItem({ id: 'gourd', kind: 'gourd', x: 0, y: FLOOR + 1, z: 0 });
        server.giveItem(it.id, 'walker');
      },
      onFrame: (c, t) => {
        if (t < 1) return;
        const it = c.client.items.get('gourd')!;
        const p = c.client.players.get('walker')!;
        expect(it.carriedBy).toBe('walker');
        const want = itemCarryPosition(it, p);
        expect([it.x, it.y, it.z]).toEqual([want.x, want.y, want.z]);
        checked++;
      },
    });
    expect(checked).toBeGreaterThan(100);
  });
});

/**
 * Traversal falls (shared WorldSim trackFooting) with remote interpolation: the drawn pose of a remote player is
 * written into the mirror sim every frame, but only the room server decides falls. A 6 m built ledge.
 */
const LEDGE = 6;
const LEDGE_BOX: Solid = { kind: 'box', x: 0, z: 0, hx: 4, hz: 4, yaw: 0, y0: FLOOR, y1: FLOOR + LEDGE };
const EDGE_X = 4.4;
/** Walks east off the ledge at 3 m/s from t = 0.5, falls under 18 m/s², lands and stops at x = 7. */
function offTheLedge(t: number): TransformMsg {
  const x = Math.min(7, -3 + 3 * Math.max(0, t - 0.5));
  const tEdge = 0.5 + (EDGE_X + 3) / 3;
  const tf = Math.max(0, t - tEdge);
  const y = FLOOR + LEDGE - 9 * tf * tf;
  if (tf === 0) return { x, y: FLOOR + LEDGE, z: 0, yaw: -Math.PI / 2, pitch: 0, speed: t > 0.5 ? 3 : 0, vy: 0, grounded: true };
  if (y > FLOOR) return { x, y, z: 0, yaw: -Math.PI / 2, pitch: 0, speed: 3, vy: -18 * tf, grounded: false };
  return { x, y: FLOOR, z: 0, yaw: -Math.PI / 2, pitch: 0, speed: x < 7 ? 3 : 0, vy: 0, grounded: true };
}

describe('traversal falls drawn from snapshot history', () => {
  const sfx = (events: { type: string; name?: string }[], name: string) => events.filter((e) => e.type === 'sfx' && e.name === name).length;

  it.each([30, 60, 144])('a real fall knocks the item loose once, by the server; the mirror follows and draws it smoothly (%s FPS)', (fps) => {
    let serverClunks = 0, serverDrops = 0, clientClunks = 0, clientDrops = 0;
    let lastCarrier: string | null = 'faller';
    let prev: { t: number; x: number; y: number; z: number } | null = null;
    let worstStep = 0, frames = 0;
    runCrew({
      seconds: 6,
      fps,
      solids: [LEDGE_BOX],
      local: { x: 8, z: 8 },
      scripted: { faller: offTheLedge },
      setup: (server) => {
        const it = server.spawnItem({ id: 'walkie', kind: 'walkie', x: -3, y: FLOOR + LEDGE + 1, z: 0 });
        expect(server.giveItem(it.id, 'faller')).toBe(true);
      },
      onSnapshot: (_, snap) => {
        serverClunks += sfx(snap.events, 'clunk');
        serverDrops += sfx(snap.events, 'drop');
        lastCarrier = snap.items.find((i) => i.id === 'walkie')!.carriedBy;
      },
      onFrame: (c, t) => {
        const events = c.client.drainEvents() as { type: string; name?: string }[];
        clientClunks += sfx(events, 'clunk');
        clientDrops += sfx(events, 'drop');
        // The mirror never takes the item out of the drawn hands itself: only a snapshot does.
        if (!c.client.items.has('walkie')) return;
        expect(c.client.items.get('walkie')!.carriedBy).toBe(lastCarrier);
        const p = c.client.players.get('faller')!;
        if (prev && t > 1) {
          const step = Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z) / (t - prev.t);
          worstStep = Math.max(worstStep, step);
          frames++;
        }
        prev = { t, x: p.x, y: p.y, z: p.z };
      },
    });
    // One knock-loose (the body's thud; the walkie's own landing clunks too), decided by the server.
    expect(serverDrops).toBe(1);
    expect(serverClunks).toBeGreaterThanOrEqual(1);
    // Exactly the server's sounds, relayed: no extra thud or drop from the drawn pose.
    expect(clientClunks).toBe(serverClunks);
    expect(clientDrops).toBe(1);
    expect(lastCarrier).toBeNull();
    // Drawn speed never exceeds the real one (≤ 3 m/s across, ≈ 15 m/s down at landing) by more than a margin.
    expect(frames).toBeGreaterThan(100);
    expect(worstStep).toBeLessThan(20);
  });

  it.each([
    [60, 'a late snapshot'], [144, 'a late snapshot'], [60, 'skipped ticks'], [144, 'skipped ticks'],
  ] as const)('a teammate slipping down a near-vertical face at ~42 m/s is drawn without a snap at %s FPS, through %s', (fps, how) => {
    // Grounded on a 74° face: 12 m/s across, 42 m/s down, as traversal's capped slip produces on the 04 cliff.
    const slide = (t: number): TransformMsg => {
      const z = 12 * Math.min(0.5, Math.max(0, t - 1));
      return { x: 0, y: FLOOR + 20 - 3.5 * z, z, yaw: Math.PI, pitch: 0, speed: t > 1 && t < 1.5 ? 12 : 0, vy: 0, grounded: true };
    };
    const { frames, onFrame } = recorder('slider');
    // Skipped ticks: a new pose reaches the server only every 100 ms, so each distinct sample is 4.2 m lower.
    const path = how === 'skipped ticks' ? (t: number) => slide(Math.floor(t * 10) / 10) : slide;
    runCrew({ seed: fps, seconds: 3, fps, local: { x: 8, z: 8 }, scripted: { slider: path }, onFrame,
      ...(how === 'a late snapshot' ? { stall: [1.2, 1.32] as [number, number] } : {}) });
    let worst = 0;
    for (let i = 1; i < frames.length; i++) worst = Math.max(worst, Math.abs(frames[i].y - frames[i - 1].y));
    const drawnEnd = frames[frames.length - 1];
    expect(drawnEnd.y).toBeCloseTo(FLOOR + 20 - 3.5 * 6, 3);
    // The real per-frame drop is 42 / fps (0.7 m at 60 FPS). A late snapshot leaves a 3–5 m error and a 4.2 m
    // step looked like a teleport: either snapped in a single 4–6 m frame. Now no frame moves more than 0.8 m
    // beyond the real drop.
    expect(worst).toBeLessThan(42 / fps + 0.8);
  });

  it('a drawn 6 m drop that the server did not call a fall (its teleport) never fires in the mirror', () => {
    let clunks = 0, drops = 0, checked = 0;
    const path = (t: number): TransformMsg => t < 2
      ? { x: 0, y: FLOOR + LEDGE, z: 0, yaw: 0, pitch: 0, speed: 0, vy: 0, grounded: true }
      : { x: 6, y: FLOOR, z: 0, yaw: 0, pitch: 0, speed: 0, vy: 0, grounded: true };
    runCrew({
      seconds: 4,
      solids: [LEDGE_BOX],
      local: { x: 8, z: 8 },
      scripted: { hopper: path },
      setup: (server) => {
        const it = server.spawnItem({ id: 'walkie', kind: 'walkie', x: 0, y: FLOOR + LEDGE + 1, z: 0 });
        expect(server.giveItem(it.id, 'hopper')).toBe(true);
      },
      // The server's own move (its steep-ground rescue, a puzzle teleport): a new transform epoch.
      beforeTick: (server, t) => {
        const p = server.players.get('hopper')!;
        if (t >= 2 && p.y > FLOOR + 1) {
          Object.assign(p, { x: 6, y: FLOOR, z: 0, vy: 0, grounded: true });
          p.tp++;
        }
      },
      onSnapshot: (_, snap) => {
        clunks += sfx(snap.events, 'clunk');
        drops += sfx(snap.events, 'drop');
      },
      onFrame: (c) => {
        const events = c.client.drainEvents() as { type: string; name?: string }[];
        clunks += sfx(events, 'clunk');
        drops += sfx(events, 'drop');
        if (!c.client.items.has('walkie')) return;
        expect(c.client.items.get('walkie')!.carriedBy).toBe('hopper');
        expect(c.client.players.get('hopper')!.carrying).toBe('walkie');
        checked++;
      },
    });
    expect(checked).toBeGreaterThan(100);
    expect([clunks, drops]).toEqual([0, 0]);
  });
});

/**
 * A base circling 12 mm outside an overhead post that clears its own head but not a rider's. The server sweeps
 * the rider's seat over each 0.22 m tick step, whose chord sags 5 mm inside the circle: clear. A client that
 * left the rider at the newest snapshot's seat until its mirror tick would sweep the longer chord from there to
 * the drawn seat, which cuts into the post.
 */
const RING = 1.2;
const POST: Solid = { kind: 'cyl', x: 0, z: 0, r: RING - 0.012, y0: FLOOR + 2.6, y1: FLOOR + 5 };
function circling(t: number): TransformMsg {
  const a = (Math.max(0, t - 1.5) * WALK_SPEED) / RING;
  return walking(RING * Math.cos(a), RING * Math.sin(a), Math.atan2(Math.sin(a), -Math.cos(a)), t < 1.5 ? 0 : WALK_SPEED);
}

describe('stacks', () => {
  /** The local player rides a remote base circling the post (preSeat false: riders are not seated on the drawn base). */
  function rideAroundPost(preSeat: boolean, s2c?: [number, number]) {
    const cam = new THREE.PerspectiveCamera(70, 1, 0.06, 1000);
    let rig: CameraRig | null = null;
    let seatedFrames = 0;
    let dismounted = 0;
    let whoosh = 0;
    runCrew({
      seconds: 6,
      preSeat,
      s2c,
      solids: [POST],
      local: { x: RING + 0.8, z: 0 },
      scripted: { base: circling },
      setup: (server) => {
        server.act('base', { type: 'brace', on: true });
        server.act('local', { type: 'climb', target: 'base' });
        expect(server.players.get('local')!.ridingOn).toBe('base');
      },
      onBegin: (c) => {
        const me = c.client.players.get('local');
        const base = c.client.players.get('base');
        if (!preSeat || !me?.ridingOn || !base) return;
        expect([me.x, me.y, me.z]).toEqual([base.x, base.y + STACK_HEIGHT, base.z]);
      },
      onFrame: (c, _, dt) => {
        const me = c.client.players.get('local');
        const base = c.client.players.get('base');
        whoosh += c.client.drainEvents().filter((e) => e.type === 'sfx' && e.name === 'whoosh').length;
        if (!me || !base) return;
        if (me.ridingOn !== 'base') {
          dismounted++;
          return;
        }
        seatedFrames++;
        // The camera sits on the head of the base as drawn.
        rig ??= new CameraRig({ me, sim: c.client, camera: { mode: 'first', zoom: false, scope: false, scopeId: '' }, input: { fov: 70 } } as unknown as Game);
        rig.update(cam, dt);
        const lean = 0.16;
        expect(cam.position.x).toBeCloseTo(base.x - Math.sin(me.yaw) * lean, 9);
        expect(cam.position.y).toBeCloseTo(base.y + STACK_HEIGHT - PlayerStackManager.riderSink + 1.98, 9);
        expect(cam.position.z).toBeCloseTo(base.z - Math.cos(me.yaw) * lean, 9);
      },
    });
    return { seatedFrames, dismounted, whoosh };
  }

  it('the local player riding a walking remote base sits on the drawn base every frame, past a wall it grazes', () => {
    const run = rideAroundPost(true);
    expect(run.dismounted).toBe(0);
    expect(run.whoosh).toBe(0);
    expect(run.seatedFrames).toBeGreaterThan(340);
    // On a very noisy link too (snapshots up to 0.25 s late): a carrying base is drawn on its own samples
    // only, never past them or off them by an easing offset.
    const noisy = rideAroundPost(true, [0.01, 0.25]);
    expect(noisy.dismounted).toBe(0);
    expect(noisy.whoosh).toBe(0);
    // Control: without seating riders on the drawn base, the jump from the newest snapshot's seat to the drawn
    // one cuts into the post and the mirror throws the rider off (the server never does).
    const control = rideAroundPost(false);
    expect(control.whoosh).toBeGreaterThan(0);
    expect(control.dismounted).toBeGreaterThan(0);
  });

  it('a remote rider on the local player sits on the current local pose every frame', () => {
    let checked = 0;
    runCrew({
      seconds: 4,
      local: { x: 0, z: 0, intent: (t) => (t > 1.5 ? NORTH : STILL) },
      senders: { rider: { x: 1, z: 0 } },
      setup: (server) => {
        server.act('local', { type: 'brace', on: true });
        server.act('rider', { type: 'climb', target: 'local' });
        expect(server.players.get('rider')!.ridingOn).toBe('local');
      },
      onFrame: (c, t) => {
        if (t < 0.5) return;
        const me = c.client.players.get('local')!;
        const rider = c.client.players.get('rider')!;
        expect(rider.ridingOn).toBe('local');
        expect([rider.x, rider.y, rider.z]).toEqual([me.x, me.y + STACK_HEIGHT, me.z]);
        if (t > 2) expect(me.z).toBeLessThan(-0.5);
        checked++;
      },
    });
    expect(checked).toBeGreaterThan(150);
  });

  it('a remote rider on a remote base sits on the drawn base', () => {
    let checked = 0;
    runCrew({
      seconds: 4,
      senders: { rider: { x: 1, z: 0 } },
      scripted: { base: (t) => walking(0, -Math.max(0, t - 1.5) * WALK_SPEED, 0, t < 1.5 ? 0 : WALK_SPEED) },
      setup: (server) => {
        server.act('base', { type: 'brace', on: true });
        server.act('rider', { type: 'climb', target: 'base' });
      },
      onBegin: (c, now) => {
        if (now < 2) return;
        const base = c.client.players.get('base')!;
        const rider = c.client.players.get('rider')!;
        expect(rider.ridingOn).toBe('base');
        expect([rider.x, rider.y, rider.z]).toEqual([base.x, base.y + STACK_HEIGHT, base.z]);
        // The base itself is drawn about 0.1 s behind the server's newest pose.
        const newest = c.server.players.get('base')!;
        expect(base.z - newest.z).toBeGreaterThan(0.05 * WALK_SPEED);
        checked++;
      },
    });
    expect(checked).toBeGreaterThan(100);
  });

  it.each(['kbm', 'gamepad', 'touch', 'touch-gamepad'] as const)('%s: JUMP next to a drawn, braced remote base climbs', (mode) => {
    const acts: SimAction[] = [];
    let tried = false;
    runCrew({
      seconds: 3,
      local: { x: 0, z: -4.2 },
      scripted: { base: (t) => walking(0, -Math.min(t, 0.8) * WALK_SPEED, 0, t < 0.8 ? WALK_SPEED : 0) },
      setup: (server) => server.act('base', { type: 'brace', on: true }),
      onBegin: (c, now) => {
        if (now < 2.5 || tried) return;
        tried = true;
        const me = c.client.players.get('local')!;
        const base = c.client.players.get('base')!;
        // The base walked up and stopped, braced: its drawn pose is what the climb check reads.
        expect(Math.hypot(base.x - me.x, base.z - me.z)).toBeLessThan(1.7);
        expect(base.speed).toBe(0);
        const game = { sim: c.client, me, localId: 'local', camera: { mode: 'first', zoom: false, scope: false },
          hud: { focus: null }, act: (a: SimAction) => acts.push(a), setHud: () => {} } as unknown as Game;
        const jump = new Set<ActionName>(['JUMP']);
        const f: InputFrame = { mode, moveForward: 0, moveRight: 0, lookX: 0, lookY: 0, wheel: 0, pressed: jump, held: jump, released: new Set() };
        new PlayerController(game).step(f, 1 / 60);
      },
    });
    expect(tried).toBe(true);
    expect(acts).toContainEqual({ type: 'climb' });
  });
});

describe('server flags stand while the drawn pose lags', () => {
  it('holding and talking survive a mirror tick with the drawn pose out of reach or in a walkie-dead zone', () => {
    const puzzles = ['04-cave-telescope-box', '19-one-way-mirror'];
    const server = createIslandSim({ puzzles });
    const client = createIslandSim({ puzzles, mirror: true });
    const m = new RemoteMotion();
    const hold = server.interactable('p04:hold')!;
    const quiet = [...server.puzzles.values()].flatMap((rt) => rt.geom.zones ?? []).find((z) => z.disableWalkie)!;
    // The quiet room's edge along +X, at its floor: just inside and just outside.
    const at = (x: number) => ({ x, y: quiet.y0, z: quiet.z });
    let edge = quiet.x;
    while (inVolume(at(edge + 0.05), quiet)) edge += 0.05;
    server.addPlayer('local', { x: hold.x + 30, z: hold.z });
    const holder = server.addPlayer('holder', { x: hold.x + 3.5, z: hold.z });
    const talker = server.addPlayer('talker');
    Object.assign(talker, at(edge - 0.3));
    const walkie = server.spawnItem({ id: 'w', kind: 'walkie', ...at(edge - 0.3) });
    server.giveItem(walkie.id, 'talker');
    // Snapshots crafted straight from the server's state (no server tick in between).
    const send = (t: number, now: number) => {
      server.time = t;
      const snap = JSON.parse(JSON.stringify(server.snapshot())) as WorldSnapshot;
      client.applySnapshot(snap, 'local');
      m.ingest(snap, 'local', now);
      m.writeBack(client, 'local');
    };
    // First: the holder 3.5 m from the control and the talker just inside the quiet room, both idle.
    send(10, 100);
    // Then (one tick later on the server): the holder at the control, holding it; the talker just outside the
    // room, talking. Drawn about 0.1 s in the past, both are still where they were.
    Object.assign(holder, { x: hold.x + 0.6, holding: 'p04:hold', speed: WALK_SPEED });
    Object.assign(talker, { ...at(edge + 0.3), talking: true, speed: WALK_SPEED });
    expect(server.walkieJammed(talker)).toBe(false);
    send(10.05, 100.05);
    m.advance(100.06);
    m.writeBack(client, 'local');
    const h = client.players.get('holder')!;
    const k = client.players.get('talker')!;
    expect(canReach(h, hold.x, hold.y, hold.z, (hold.reach ?? 0) + 0.5)).toBe(false);
    expect(client.walkieJammed(k)).toBe(true);
    client.tick(1 / 60);
    // The mirror tick re-derived both flags from the drawn pose...
    expect(h.holding).toBeNull();
    expect(k.talking).toBe(false);
    m.reassertFlags(client, 'local');
    // ...and the server's word is restored before anything reads them.
    expect(h.holding).toBe('p04:hold');
    expect(k.talking).toBe(true);
  });
});

describe('Game wiring', () => {
  it('offline there is no history and beginFrame does nothing', () => {
    const game = new Game({ online: false, name: 'solo', bots: 0 });
    expect(game.remotes).toBeNull();
    const me = { ...game.me! };
    game.beginFrame(1);
    expect(game.me).toEqual(me);
  });

  it('online, snapshots and frames draw remote players from history, the local player as predicted', () => {
    const game = new Game({ online: true, name: 'crew', bots: 0 });
    game.localId = 'me';
    const server = world();
    server.addPlayer('me', { x: 4, z: 0 });
    const r = server.addPlayer('r', { x: 0, z: 0 });
    const snap = (t: number) => {
      server.time = t;
      return JSON.parse(JSON.stringify(server.snapshot())) as WorldSnapshot;
    };
    game.receiveSnapshot(snap(20), 100, true);
    const me = game.me!;
    // Our own prediction, ahead of the server's idea of us.
    Object.assign(me, { x: 5, z: 1, yaw: 0.3, pitch: -0.2 });
    const mine = () => [me.x, me.z, me.yaw, me.pitch];
    // The remote player takes a step; the snapshot carries the step, the sim keeps the drawn pose.
    Object.assign(r, { z: -0.22, speed: WALK_SPEED, talking: true });
    game.receiveSnapshot(snap(20.05), 100.05);
    const drawn = game.sim.players.get('r')!;
    expect(drawn.z).toBe(0);
    expect(mine()).toEqual([5, 1, 0.3, -0.2]);
    // GameLoop: beginFrame first in every frame, on real time. 0.1 s after the welcome the step is half drawn.
    for (const now of [100.05, 100.075, 100.1]) game.beginFrame(now);
    expect(drawn.z).toBeCloseTo(-0.11, 6);
    expect(mine()).toEqual([5, 1, 0.3, -0.2]);
    // The mirror tick drops talk for anyone without a walkie; the server's flag stands.
    game.simStep(1 / 60);
    expect(drawn.talking).toBe(true);
    // A welcome is a fresh join: the history starts over from it.
    game.receiveSnapshot(snap(20.1), 101, true);
    expect(game.remotes!.tracks.get('r')!.samples).toHaveLength(1);
  });
});
