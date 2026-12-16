import { unrotateY, type Vec3 } from '../math/vec';
import type { PuzzleCtx, PuzzleGeometry, PuzzleZone } from '../puzzle-api';
import type { ItemState, PlayerState } from '../protocol';

/** Release any hand, pack or socket first. An easel is a display, not a physics
 * floor. Restore its authored pose before the next gravity step. */
export function returnToDisplay(ctx: PuzzleCtx, item: ItemState, at: Vec3, yaw: number): void {
  ctx.launchItem(item.id, at, { x: 0, y: 0, z: 0 });
  item.yaw = yaw;
  item.resting = true;
}

export interface RoomSealState {
  door: 'open' | 'sealed';
  cluesVisible: boolean;
  revision: number;
}
export const openRoom = (): RoomSealState => ({
  door: 'open',
  cluesVisible: false,
  revision: 0,
});
export function inVolume(p: Vec3, v: PuzzleZone): boolean {
  const l = unrotateY(p.x - v.x, p.z - v.z, v.yaw);
  return (
    Math.abs(l.x) < v.hx &&
    Math.abs(l.z) < v.hz &&
    p.y >= v.y0 - 0.15 &&
    p.y < v.y1
  );
}
export function roomOccupants(ctx: PuzzleCtx, zoneId?: string): PlayerState[] {
  const zone = zoneId
    ? ctx.geom.zones?.find((z) => z.id === zoneId)
    : ctx.geom.zones?.[0];
  return zone ? ctx.players.filter((p) => inVolume(p, zone)) : [];
}
// A spectator may leave a clue room without invalidating the team’s work.
// Once a reader moves to the answer side (or rejoins with a new ID), replace
// the current clue, even if a second reader kept the room occupied.
export function readerChangedSides(readers: string[], answerers: PlayerState[], crew: readonly PlayerState[]): boolean {
  return readers.some(id => answerers.some(p => p.id === id) || !crew.some(p => p.id === id));
}

/** Render/read a private clue only from its own chamber, after its authored gate opens. */
export function clueInRoom(geom: PuzzleGeometry, viewer: Vec3 | undefined, zoneId: string, gate: boolean): boolean {
  const zone = geom.zones?.find((z) => z.id === zoneId);
  return !!(gate && viewer && zone && inVolume(viewer, zone));
}
export function roomCrewReady(ctx: PuzzleCtx): boolean {
  const required = ctx.geom.zones?.filter((z) => z.requiredForSeal) ?? [];
  return required.length
    ? required.every((z) => roomOccupants(ctx, z.id).length > 0)
    : roomOccupants(ctx).length > 0;
}
/** Returns 'reset' on an unsolved reopen; callers clear their own uncommitted progress. */
export function toggleRoom(
  room: RoomSealState,
  solved: boolean,
  ctx: PuzzleCtx,
): 'reset' | 'sealed' | 'none' {
  if (solved) return 'none';
  if (room.door === 'sealed') {
    room.door = 'open';
    room.cluesVisible = false;
    room.revision++;
    ctx.sfx('ratchet', ctx.geom.dispense);
    return 'reset';
  }
  if (!roomCrewReady(ctx)) {
    ctx.sfx('buzz', ctx.geom.dispense);
    return 'none';
  }
  // Do not seal onto a player in the threshold.
  if (
    ctx.geom.doors?.some((d) =>
      ctx.players.some((p) =>
        inVolume(p, { ...d, hx: d.hx + 0.45, hz: d.hz + 0.45 }),
      ),
    )
  )
    return 'none';
  room.door = 'sealed';
  room.cluesVisible = true;
  ctx.sfx('clunk', ctx.geom.dispense);
  return 'sealed';
}
export function syncRoom(room: RoomSealState, geom: PuzzleGeometry): void {
  for (const d of geom.doors ?? []) d.enabled = room.door === 'sealed';
}
export function releaseRoom(room: RoomSealState): void {
  room.door = 'open';
  room.cluesVisible = false;
}

export type SlotEvaluation = 'pending' | 'checking' | 'pass' | 'fail';
export interface SubmitEvaluator {
  phase: 'idle' | 'ticking' | 'pass' | 'fail';
  slots: SlotEvaluation[];
  cursor: number;
  nextAt: number;
  /** Frozen at submit. Tile changes cannot race the relay checks. */
  answers: boolean[];
}
// Judging freezes the submitted layout. Keep the door available for a reset,
// but only advertise board actions when the crew can still edit the answer.
export function syncBoardControls(g: PuzzleGeometry, s: { solved: boolean; evaluator: SubmitEvaluator }): void {
  const editable = !s.solved && s.evaluator.phase !== 'ticking';
  for (const it of g.interactables) {
    if (it.kind === 'socket' || it.id.endsWith(':submit')) it.enabled = editable;
  }
}

export const newEvaluator = (n: number): SubmitEvaluator => ({
  phase: 'idle',
  slots: Array(n).fill('pending'),
  cursor: 0,
  nextAt: 0,
  answers: [],
});
export function submit(
  e: SubmitEvaluator,
  answers: boolean[],
  time: number,
): boolean {
  if (e.phase === 'ticking' || e.phase === 'pass') return false;
  e.phase = 'ticking';
  e.cursor = 0;
  e.answers = answers.slice();
  e.slots = answers.map((_, i) => (i === 0 ? 'checking' : 'pending'));
  e.nextAt = time + 0.4;
  return true;
}
/** Advances all elapsed relays, independent of tick size. Returns true exactly once on completion. */
export function tickEvaluator(
  e: SubmitEvaluator,
  ctx: PuzzleCtx,
  at: Vec3,
): boolean {
  if (e.phase !== 'ticking') return false;
  while (ctx.time + 1e-9 >= e.nextAt) {
    e.slots[e.cursor] = e.answers[e.cursor] ? 'pass' : 'fail';
    ctx.sfx('tick', at);
    e.cursor++;
    e.nextAt += 0.4;
    if (e.cursor >= e.slots.length) {
      e.phase = e.answers.every(Boolean) ? 'pass' : 'fail';
      ctx.sfx(e.phase === 'pass' ? 'chime' : 'buzz', at);
      return true;
    }
    e.slots[e.cursor] = 'checking';
  }
  return false;
}

export interface CutterChainState {
  stage: number;
  millStart: number | null;
  itemId: string | null;
  arrows: boolean[];
}
export const newCutterChain = (): CutterChainState => ({
  stage: 0,
  millStart: null,
  itemId: null,
  arrows: Array(5).fill(false),
});
export function insertCutter(
  chain: CutterChainState,
  k: number,
  item: import('../protocol').ItemState | null,
  prefix: string,
  ctx: PuzzleCtx,
): void {
  if (
    !item ||
    item.kind !== 'keyBlank' ||
    item.owner !== prefix ||
    chain.millStart !== null ||
    k !== chain.stage ||
    (item.cutStage ?? 0) !== k
  )
    return;
  ctx.socketItem(
    item.id,
    `${prefix}:cutter:${k}`,
    ctx.geom.points[`cutter${k}`],
  );
  chain.itemId = item.id;
  chain.millStart = ctx.time;
  ctx.sfx('grind', ctx.geom.points[`cutter${k}`]);
}
export function tickCutter(
  chain: CutterChainState,
  prefix: string,
  ctx: PuzzleCtx,
): boolean {
  if (chain.millStart === null || ctx.time - chain.millStart < 1.2)
    return false;
  const item = chain.itemId && ctx.getItem(chain.itemId);
  if (!item) {
    chain.millStart = null;
    return false;
  }
  const k = chain.stage++;
  chain.arrows[k] = true;
  chain.millStart = null;
  item.cutStage = chain.stage;
  if (chain.stage === 5) item.kind = 'key';
  ctx.launchItem(item.id, ctx.geom.points[`cutterOut${k}`], {
    x: 0,
    y: 0.8,
    z: 0,
  });
  ctx.sfx('clunk', item);
  return true;
}

/**
 * Digital counter console (blue `+` / `-` box with a Submit plunger). Submitting freezes the dialled
 * number; the display then ticks down to zero, one relay click per step, before the green ✓ or red X.
 */
export interface CounterEvaluator {
  value: number;
  phase: 'idle' | 'ticking' | 'pass' | 'fail';
  /** Number currently on the display while ticking down. */
  shown: number;
  /** Frozen at submit. */
  answer: number;
  nextAt: number;
}
export const COUNTER_MAX = 39;
export const newCounter = (): CounterEvaluator => ({
  value: 0,
  phase: 'idle',
  shown: 0,
  answer: 0,
  nextAt: 0,
});
export function adjustCounter(c: CounterEvaluator, delta: number): boolean {
  if (c.phase === 'ticking' || c.phase === 'pass') return false;
  const next = Math.max(0, Math.min(COUNTER_MAX, c.value + delta));
  if (next === c.value) return false;
  c.value = next;
  if (c.phase === 'fail') c.phase = 'idle';
  return true;
}
export function submitCounter(c: CounterEvaluator, target: number, time: number, boardCorrect = true): boolean {
  if (c.phase === 'ticking' || c.phase === 'pass') return false;
  c.phase = 'ticking';
  c.answer = boardCorrect && c.value === target ? 1 : 0;
  c.shown = c.value;
  c.nextAt = time + 0.5;
  return true;
}
/** Advances the tick-down. Returns true exactly once, when the verdict lands. */
export function tickCounter(c: CounterEvaluator, ctx: PuzzleCtx, at: Vec3): boolean {
  if (c.phase !== 'ticking') return false;
  while (ctx.time + 1e-9 >= c.nextAt) {
    if (c.shown > 0) {
      c.shown--;
      c.nextAt += 0.11;
      ctx.sfx('tick', at);
      continue;
    }
    c.phase = c.answer ? 'pass' : 'fail';
    ctx.sfx(c.answer ? 'chime' : 'buzz', at);
    return true;
  }
  return false;
}

/** A single signalling bulb wired to a push-button in another room. */
export interface SignalLamp {
  /** Total flashes so far (monotonic, so a watcher can count a burst). */
  count: number;
  /** Recent flash start times, for rendering. */
  times: number[];
}
export const newLamp = (): SignalLamp => ({ count: 0, times: [] });
/** Records a press. Rapid double-taps under 0.18 s merge into one flash. */
export function flashLamp(lamp: SignalLamp, time: number): boolean {
  const last = lamp.times[lamp.times.length - 1];
  if (last !== undefined && time - last < 0.18) return false;
  lamp.times.push(time);
  lamp.count++;
  if (lamp.times.length > 12) lamp.times.splice(0, lamp.times.length - 12);
  return true;
}
export const FLASH_LENGTH = 0.14;
export const lampLit = (lamp: SignalLamp, time: number): boolean =>
  lamp.times.some((t) => time >= t && time - t < FLASH_LENGTH);
export const lastFlash = (lamp: SignalLamp): number => lamp.times[lamp.times.length - 1] ?? -99;

/** True when every listed control was pressed within `window` seconds of now. */
export function pressedTogether(
  pressedAt: Record<string, number>,
  ids: string[],
  time: number,
  window = 0.6,
): boolean {
  return ids.every((id) => time - (pressedAt[id] ?? -99) <= window);
}
