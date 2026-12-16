import type { ItemState } from './protocol';
import { DAY_CYCLE_SECONDS } from './dayCycle';

export const ISLAND_SAVE_FORMAT = 'big-walking-save';
export const ISLAND_SAVE_VERSION = 1;
export const MAX_ISLAND_SAVE_BYTES = 1_000_000;

export interface SavedPuzzle {
  solved: boolean;
  solvedAt: number | null;
  rewardItemId: string | null;
  state?: unknown;
}

/** Durable crew progress. Players, active attempts, voice and live physics are deliberately absent. */
export interface CheckpointOrigin {
  code: string;
  exploration: boolean;
  spawn: { x: number; z: number };
}

export interface IslandSave {
  format: typeof ISLAND_SAVE_FORMAT;
  version: typeof ISLAND_SAVE_VERSION;
  savedAt: string;
  seed: number;
  /** Current day elapsed seconds at save time (old v1 saves without it start at midday). */
  dayOffset?: number;
  checkpoint?: CheckpointOrigin;
  puzzles: Record<string, SavedPuzzle>;
  items: ItemState[];
}

export function saveRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid save object');
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new Error('Invalid save object prototype');
  return value as Record<string, unknown>;
}

export function saveId(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9:_-]{1,100}$/.test(value) || ['__proto__', 'constructor', 'prototype'].includes(value))
    throw new Error('Invalid save id');
  return value;
}

export function saveNumber(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error('Invalid save number');
  return value;
}

function checkJson(value: unknown, depth = 0): void {
  if (depth > 12) throw new Error('Save nesting limit exceeded');
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'number') { saveNumber(value, -1e12, 1e12); return; }
  if (typeof value === 'string' && value.length <= 256) return;
  if (Array.isArray(value)) {
    if (value.length > 256) throw new Error('Save array limit exceeded');
    value.forEach((v) => checkJson(v, depth + 1));
    return;
  }
  const record = saveRecord(value);
  if (Object.keys(record).length > 256) throw new Error('Save object limit exceeded');
  for (const [key, v] of Object.entries(record)) { saveId(key); checkJson(v, depth + 1); }
}

/** Parse an untrusted disk save into a bounded, detached value; plugin hooks validate their own state. */
export function validateIslandSave(value: unknown): IslandSave {
  const input = saveRecord(value);
  if (input.format !== ISLAND_SAVE_FORMAT || input.version !== ISLAND_SAVE_VERSION) throw new Error('Unsupported island save format/version');
  const json = JSON.stringify(value);
  if (json.length > MAX_ISLAND_SAVE_BYTES) throw new Error('Island save exceeds size limit');
  checkJson(value);
  const v = JSON.parse(json) as Record<string, unknown>;
  if (typeof v.savedAt !== 'string' || !Number.isFinite(Date.parse(v.savedAt))) throw new Error('Invalid save date');
  const seed = saveNumber(v.seed, 0, 0xffff_ffff);
  if (!Number.isInteger(seed)) throw new Error('Invalid save seed');
  if (v.dayOffset !== undefined) {
    saveNumber(v.dayOffset, 0, DAY_CYCLE_SECONDS);
    if (v.dayOffset === DAY_CYCLE_SECONDS) v.dayOffset = 0;
  }
  if (v.checkpoint !== undefined) {
    const cp = saveRecord(v.checkpoint);
    if (typeof cp.code !== 'string' || !/^(CP|EX)-[A-Z0-9-]{1,32}$/.test(cp.code) || typeof cp.exploration !== 'boolean')
      throw new Error('Invalid checkpoint origin');
    // Only deliberately named exploration checkpoints enable server-side travel.
    if (cp.exploration !== (cp.code === 'CP-OPEN' || cp.code.startsWith('EX-'))) throw new Error('Invalid exploration origin');
    const spawn = saveRecord(cp.spawn);
    saveNumber(spawn.x, -1000, 1000); saveNumber(spawn.z, -1000, 1000);
  }
  const puzzles = saveRecord(v.puzzles);
  if (Object.keys(puzzles).length > 128) throw new Error('Too many saved puzzles');
  for (const [id, raw] of Object.entries(puzzles)) {
    saveId(id);
    const puzzle = saveRecord(raw);
    if (typeof puzzle.solved !== 'boolean') throw new Error('Invalid saved completion');
    if (puzzle.solvedAt !== null) saveNumber(puzzle.solvedAt, 0, 1e12);
    if (puzzle.rewardItemId !== null) saveId(puzzle.rewardItemId);
  }
  if (!Array.isArray(v.items) || v.items.length > 256) throw new Error('Invalid saved items');
  const ids = new Set<string>();
  for (const raw of v.items) {
    const item = saveRecord(raw);
    const id = saveId(item.id);
    if (ids.has(id)) throw new Error('Duplicate saved item');
    ids.add(id);
    if (!['gourd', 'keyBlank', 'key'].includes(String(item.kind))) throw new Error('Invalid durable item kind');
    if (typeof item.color !== 'string' || !/^#[\da-fA-F]{6}$/.test(item.color)) throw new Error('Invalid saved item color');
    for (const field of ['x', 'y', 'z']) saveNumber(item[field], -10_000, 10_000);
    saveNumber(item.yaw, -1e6, 1e6);
    if (item.owner !== null) saveId(item.owner);
    if (item.rewardOf !== undefined) saveId(item.rewardOf);
    if (item.socket !== null) saveId(item.socket);
    if (item.cutStage !== undefined && (!Number.isInteger(item.cutStage) || Number(item.cutStage) < 0 || Number(item.cutStage) > 5)) throw new Error('Invalid key stage');
  }
  return v as unknown as IslandSave;
}
