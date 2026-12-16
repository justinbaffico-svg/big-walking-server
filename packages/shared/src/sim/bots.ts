import { aimVector } from '../math/movement';
import { yawToward, type Vec3 } from '../math/vec';
import type { BotOrder, PlayerState, SimAction } from '../protocol';
import { EYE_HEIGHT, canReach, findFocus } from './interaction';
import type { PuzzleRuntime, WorldSim } from './WorldSim';

/**
 * Bot toolkit. Bots are ordinary players driven by generator "tasks" that yield one intent per
 * simulation step. The same helpers power the automated puzzle solvers (verifyWithBots) and the
 * in-game Companion Bots that follow contextual orders ("hold this crank", "brace here").
 */

export interface BotIntent {
  moveX?: number;
  moveZ?: number;
  sprint?: boolean;
  jump?: boolean;
  yaw?: number;
  pitch?: number;
  actions?: SimAction[];
}

export type Gen<T = void> = Generator<BotIntent | undefined, T, unknown>;
export type BotTask = Gen<void>;

export interface BotPlanCtx {
  sim: WorldSim;
  bots: string[];
  puzzle: PuzzleRuntime;
  /** Shared scratchpad for coordinating bots (stands in for voice / walkie chatter). */
  board: Record<string, any>;
}

const get = (sim: WorldSim, id: string) => sim.players.get(id);

export function* wait(sim: WorldSim, seconds: number): Gen {
  const end = sim.time + seconds;
  while (sim.time < end) yield {};
}

export function* waitUntil(sim: WorldSim, pred: () => boolean, timeout = 600): Gen<boolean> {
  const end = sim.time + timeout;
  while (!pred()) {
    if (sim.time > end) return false;
    yield {};
  }
  return true;
}

export function* goTo(sim: WorldSim, id: string, x: number, z: number, opts: { tol?: number; sprint?: boolean; timeout?: number; maxDetours?: number } = {}): Gen<boolean> {
  const tol = opts.tol ?? 0.6;
  const maxDetours = opts.maxDetours ?? 14;
  const start = sim.time;
  let bestD = Infinity;
  let bestT = sim.time;
  let detourUntil = -1;
  let detours = 0;
  while (true) {
    const p = get(sim, id);
    if (!p) return false;
    if (p.ridingOn) {
      yield { jump: true };
      continue;
    }
    const dx = x - p.x;
    const dz = z - p.z;
    const d = Math.hypot(dx, dz);
    if (d <= tol) return true;
    if (opts.timeout !== undefined && sim.time - start > opts.timeout) return false;
    if (d < bestD - 0.25) {
      bestD = d;
      bestT = sim.time;
    } else if (sim.time - bestT > 1.0 && sim.time > detourUntil) {
      detours++;
      if (detours > maxDetours) return false;
      detourUntil = sim.time + 0.6 + Math.min(detours, 6) * 0.15;
      bestT = sim.time;
      bestD = d;
    }
    let mx = dx / d;
    let mz = dz / d;
    let jump = false;
    if (sim.time < detourUntil) {
      const side = detours % 2 ? 1 : -1;
      const px = -mz * side;
      const pz = mx * side;
      mx = px * 0.9 + mx * 0.1;
      mz = pz * 0.9 + mz * 0.1;
      const l = Math.hypot(mx, mz);
      mx /= l;
      mz /= l;
      jump = detours % 3 === 0;
    }
    const slow = d < 1.2 ? Math.max(0.3, d / 1.2) : 1;
    yield { moveX: mx * slow, moveZ: mz * slow, sprint: !!opts.sprint && d > 4, yaw: yawToward(mx, mz), jump };
  }
}

export function* followPath(sim: WorldSim, id: string, points: Array<{ x: number; z: number }>, opts: { tol?: number; sprint?: boolean } = {}): Gen<boolean> {
  for (let i = 0; i < points.length; i++) {
    const last = i === points.length - 1;
    const ok = yield* goTo(sim, id, points[i].x, points[i].z, { tol: last ? opts.tol ?? 0.6 : 1.0, sprint: opts.sprint });
    if (!ok) return false;
  }
  return true;
}

export function lookAt(p: PlayerState, t: Vec3): { yaw: number; pitch: number } {
  const dx = t.x - p.x;
  const dz = t.z - p.z;
  const dy = t.y - (p.y + EYE_HEIGHT);
  return { yaw: yawToward(dx, dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
}

export function* face(sim: WorldSim, id: string, t: Vec3): Gen {
  const p = get(sim, id);
  if (!p) return;
  yield { ...lookAt(p, t) };
}

/** Walks until within a stand-off distance of a target. */
export function* approach(sim: WorldSim, id: string, t: Vec3, standOff = 1.1, sprint = false): Gen<boolean> {
  return yield* goTo(sim, id, t.x, t.z, { tol: standOff + 0.2, sprint });
}

export function* interactWith(sim: WorldSim, id: string, target: string, standOff = 1.0): Gen<boolean> {
  const pos = sim.targetPos(target);
  if (!pos) return false;
  const me = get(sim, id);
  // Already within reach (e.g. standing on a friend's shoulders)? Don't walk — or hop off.
  const reachable = !!me && canReach(me, pos.x, pos.y, pos.z, (sim.interactable(target)?.reach ?? 0) - 0.2) && Math.hypot(pos.x - me.x, pos.z - me.z) <= standOff + 0.6;
  if (!reachable) yield* approach(sim, id, pos, standOff);
  yield* face(sim, id, pos);
  const p = get(sim, id);
  yield { ...(p ? lookAt(p, pos) : {}), actions: [{ type: 'interact', target }] };
  return true;
}

export function* pickUp(sim: WorldSim, id: string, itemId: string, sprint = false): Gen<boolean> {
  for (let attempt = 0; attempt < 30; attempt++) {
    const p = get(sim, id);
    const item = sim.items.get(itemId);
    if (!p || !item) return false;
    if (p.carrying === itemId) return true;
    if (item.carriedBy && item.carriedBy !== id) {
      yield {};
      continue;
    }
    if (p.carrying) yield { actions: [{ type: 'drop' }] };
    if (item.resting === false && Math.hypot(item.vx, item.vy, item.vz) > 3) {
      yield {};
      continue;
    }
    const reached = yield* approach(sim, id, item, item.y < p.y - 0.5 ? 0.12 : 0.9, sprint);
    if (!reached) return false;
    const fresh = sim.items.get(itemId);
    if (!fresh) return false;
    yield { ...lookAt(p, fresh), actions: [{ type: 'interact', target: `item:${itemId}` }] };
    yield {};
  }
  return get(sim, id)?.carrying === itemId;
}

export function* placeInto(sim: WorldSim, id: string, socketId: string, standOff = 0.9): Gen<boolean> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const p = get(sim, id);
    if (!p?.carrying) return true;
    const carried = p.carrying;
    yield* interactWith(sim, id, socketId, standOff);
    yield {};
    if (sim.items.get(carried)?.socket === socketId || get(sim, id)?.carrying !== carried) return true;
  }
  return false;
}

export function* giveTo(sim: WorldSim, id: string, otherId: string): Gen<boolean> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const p = get(sim, id);
    const q = get(sim, otherId);
    if (!p || !q) return false;
    if (!p.carrying) return true;
    if (q.carrying) {
      yield {};
      continue;
    }
    const base = sim.stackBase(q);
    yield* approach(sim, id, base, 1.0);
    yield { ...lookAt(p, sim.handsOf(q)), actions: [{ type: 'interact', target: `player:${otherId}` }] };
    yield {};
  }
  return !get(sim, id)?.carrying;
}

export function* holdOn(sim: WorldSim, id: string, target: string, until: () => boolean): Gen {
  const pos = sim.targetPos(target);
  if (!pos) return;
  // Holding or cranking needs both hands: put down whatever we carry first.
  if (get(sim, id)?.carrying) yield { actions: [{ type: 'drop' }] };
  yield* approach(sim, id, pos, 0.95);
  while (!until()) {
    const p = get(sim, id);
    if (!p) return;
    if (p.holding !== target) yield { ...lookAt(p, pos), actions: [{ type: 'interact', target }] };
    else yield {};
  }
  yield { actions: [{ type: 'holdEnd' }] };
}

export function* braceAt(sim: WorldSim, id: string, x: number, z: number): Gen {
  yield* goTo(sim, id, x, z, { tol: 0.35 });
  yield { actions: [{ type: 'brace', on: true }] };
}

export function* climbOnto(sim: WorldSim, id: string, baseId: string, timeout = 60): Gen<boolean> {
  const end = sim.time + timeout;
  while (sim.time < end) {
    const p = get(sim, id);
    const base = get(sim, baseId);
    if (!p || !base) return false;
    if (p.ridingOn) return true;
    const b = sim.stackBase(base);
    if (Math.hypot(p.x - b.x, p.z - b.z) > 1.3) {
      yield* goTo(sim, id, b.x, b.z, { tol: 1.1, timeout: 4 });
      continue;
    }
    yield { actions: [{ type: 'climb', target: baseId }] };
    yield {};
  }
  return false;
}

/** Waits for a puzzle's reward gourd and picks it up. */
export function* collectReward(sim: WorldSim, id: string, puzzleId: string): Gen<boolean> {
  const rt = sim.puzzles.get(puzzleId);
  if (!rt) return false;
  yield* waitUntil(sim, () => !!rt.rewardItemId, 600);
  const gid = rt.rewardItemId!;
  yield* waitUntil(sim, () => {
    const g = sim.items.get(gid);
    return !!g && (g.resting || !!g.carriedBy);
  }, 20);
  if (get(sim, id)?.carrying === gid) return true;
  const g = sim.items.get(gid);
  if (g?.carriedBy) return true;
  return yield* pickUp(sim, id, gid);
}

export function* idleForever(): Gen {
  while (true) yield {};
}

/** Steps all bot tasks once. */
export function stepBots(sim: WorldSim, tasks: Map<string, BotTask>, dt: number): void {
  for (const [id, task] of tasks) {
    const r = task.next();
    const intent = r.done ? {} : r.value ?? {};
    sim.applyIntent(id, intent, dt);
    if (r.done) tasks.set(id, idleForever());
  }
}

/** Where the player's aim ray meets the ground (for "go stand there" orders). */
export function aimGroundPoint(sim: WorldSim, p: PlayerState, maxDist = 60): Vec3 | null {
  const aim = aimVector(p.yaw, p.pitch);
  let x = p.x;
  let y = p.y + EYE_HEIGHT;
  let z = p.z;
  for (let d = 0; d < maxDist; d += 0.4) {
    x += aim.x * 0.4;
    y += aim.y * 0.4;
    z += aim.z * 0.4;
    const g = sim.physics.groundAt(x, z, y + 0.5);
    if (y <= g) return { x, y: g, z };
  }
  return null;
}

/** Builds the context-sensitive companion order for "R" / RB / the BOT button. */
export function contextOrder(sim: WorldSim, playerId: string): BotOrder | null {
  const p = get(sim, playerId);
  if (!p) return null;
  // Bracing with nobody on top: the bot should climb up, even if a switch happens to be in view.
  if (p.brace && !sim.riderOf(playerId)) return { kind: 'climb', target: playerId, by: playerId };
  // What the player holds is irrelevant to what a bot can do (a walkie in hand must not hide the winch).
  const focus = findFocus(sim, playerId, { forBotOrder: true }) ?? findFocus(sim, playerId, { ignoreReach: true, maxDist: 25, forBotOrder: true });
  if (focus && focus.kind === 'interactable') {
    const it = sim.interactable(focus.id);
    if (it && (it.kind === 'hold' || it.kind === 'crank')) return { kind: 'hold', target: it.id, by: playerId };
    return { kind: 'use', target: focus.id, by: playerId };
  }
  if (focus && focus.kind === 'item') return { kind: 'fetch', target: focus.id.slice(5), by: playerId };
  if (p.brace) return { kind: 'climb', target: playerId, by: playerId };
  const g = aimGroundPoint(sim, p);
  if (g && Math.hypot(g.x - p.x, g.z - p.z) > 1.5) return { kind: 'brace', x: g.x, z: g.z, by: playerId };
  return { kind: 'follow', by: playerId };
}

interface Assignment {
  order: BotOrder;
  task: BotTask;
}

/** In-game Companion Bots that follow contextual orders. */
export class CompanionBrains {
  private assignments = new Map<string, Assignment>();
  private enrolled = new Set<string>();

  constructor(private sim: WorldSim) {}

  enroll(botId: string, leader?: string): void {
    this.enrolled.add(botId);
    if (leader) this.assign(botId, { kind: 'follow', by: leader });
  }

  remove(id: string): void {
    this.enrolled.delete(id);
    this.assignments.delete(id);
    for (const [botId, a] of this.assignments) if (a.order.by === id) this.assign(botId, { kind: 'stay' });
  }

  orderOf(botId: string): BotOrder | undefined {
    return this.assignments.get(botId)?.order;
  }

  /** Picks the most suitable bot (explicit, else nearest idle-ish) and gives it the order. */
  order(by: PlayerState, order: BotOrder, botId?: string): string | null {
    const bots = [...this.enrolled].map((id) => get(this.sim, id)).filter((b): b is PlayerState => !!b);
    if (!bots.length) return null;
    if (order.kind === 'follow' && !botId) {
      for (const b of bots) this.assign(b.id, { ...order, by: by.id });
      return bots[0].id;
    }
    let chosen = botId ? bots.find((b) => b.id === botId) : undefined;
    if (!chosen) {
      const target = order.target ? this.sim.targetPos(order.target.startsWith('i') && this.sim.items.has(order.target) ? `item:${order.target}` : order.target) : null;
      const tx = target?.x ?? order.x ?? by.x;
      const tz = target?.z ?? order.z ?? by.z;
      let bestScore = Infinity;
      for (const b of bots) {
        if (b.id === order.target) continue;
        const busy = this.assignments.get(b.id)?.order.kind;
        const penalty = busy && busy !== 'follow' && busy !== 'stay' ? 25 : 0;
        const score = Math.hypot(b.x - tx, b.z - tz) + penalty;
        if (score < bestScore) {
          bestScore = score;
          chosen = b;
        }
      }
    }
    if (!chosen) return null;
    this.assign(chosen.id, { ...order, by: by.id });
    this.sim.sfx('tick', chosen);
    return chosen.id;
  }

  private assign(botId: string, order: BotOrder): void {
    const sim = this.sim;
    const bot = get(sim, botId);
    if (!bot) return;
    if (bot.holding) sim.act(botId, { type: 'holdEnd' });
    if (bot.brace && order.kind !== 'brace') sim.act(botId, { type: 'brace', on: false });
    const target=order.target?sim.targetPos(order.target):null;
    const ridingUse=order.kind==='use'&&target&&canReach(bot,target.x,target.y,target.z,sim.interactable(order.target!)?.reach??0);
    if (bot.ridingOn && order.kind !== 'climb' && !ridingUse) sim.act(botId, { type: 'dismount' });
    this.assignments.set(botId, { order, task: this.taskFor(botId, order) });
  }

  private *follow(botId: string, leaderId: string): Gen {
    const sim = this.sim;
    while (true) {
      const me = get(sim, botId);
      const leader = get(sim, leaderId);
      if (!me || !leader) {
        yield {};
        continue;
      }
      const base = sim.stackBase(leader);
      const d = Math.hypot(base.x - me.x, base.z - me.z);
      if (me.carrying && !leader.carrying && d < 2.6) {
        yield* giveTo(sim, botId, leaderId);
        continue;
      }
      if (d > 3.6) yield* goTo(sim, botId, base.x, base.z, { tol: 2.6, sprint: d > 9, timeout: 1.5 });
      else yield { ...lookAt(me, { x: leader.x, y: leader.y + 1.8, z: leader.z }) };
    }
  }

  /** Up on someone's shoulders: use whatever the puzzles say is waiting overhead once it comes into reach. */
  private *ride(botId: string): Gen {
    const sim = this.sim;
    let nextTry = 0;
    while (true) {
      const me = get(sim, botId);
      if (!me?.ridingOn) return;
      if (sim.time < nextTry) {
        yield {};
        continue;
      }
      const carried = me.carrying ? sim.items.get(me.carrying) : undefined;
      const target = [...sim.puzzles.values()]
        .flatMap((rt) => rt.plugin.riderTargets?.(rt.state, rt.geom) ?? [])
        .map((tid) => sim.interactable(tid))
        .find((it) => {
          if (!it || it.enabled === false || !canReach(me, it.x, it.y, it.z, it.reach ?? 0)) return false;
          return it.kind !== 'socket' || (!!carried && !!it.accepts?.includes(carried.kind));
        });
      if (target) {
        yield { ...lookAt(me, target), actions: [{ type: 'interact', target: target.id }] };
        nextTry = sim.time + 0.5;
      } else yield {};
    }
  }

  private *taskFor(botId: string, order: BotOrder): BotTask {
    const sim = this.sim;
    const leader = order.by ?? botId;
    switch (order.kind) {
      case 'follow':
        yield* this.follow(botId, leader);
        return;
      case 'stay':
        yield* idleForever();
        return;
      case 'goto':
        yield* goTo(sim, botId, order.x ?? 0, order.z ?? 0, { tol: 0.6, sprint: true });
        yield* idleForever();
        return;
      case 'brace':
        yield* braceAt(sim, botId, order.x ?? 0, order.z ?? 0);
        yield* idleForever();
        return;
      case 'hold':
        if (order.target) yield* holdOn(sim, botId, order.target, () => false);
        return;
      case 'use':
        if (order.target) yield* interactWith(sim, botId, order.target);
        yield* wait(sim, 0.4);
        yield* this.follow(botId, leader);
        return;
      case 'fetch':
        if (order.target) yield* pickUp(sim, botId, order.target, true);
        yield* this.follow(botId, leader);
        return;
      case 'climb':
        if (order.target && (yield* climbOnto(sim, botId, order.target))) yield* this.ride(botId);
        yield* idleForever();
        return;
    }
  }

  tick(dt: number): void {
    for (const id of this.enrolled) {
      const bot = get(this.sim, id);
      if (!bot) continue;
      let a = this.assignments.get(id);
      if (!a) {
        const human = [...this.sim.players.values()].find((p) => !p.isBot);
        if (!human) continue;
        this.assign(id, { kind: 'follow', by: human.id });
        a = this.assignments.get(id)!;
      }
      const r = a.task.next();
      if (r.done) a.task = idleForever();
      this.sim.applyIntent(id, r.done ? {} : r.value ?? {}, dt);
    }
  }
}
