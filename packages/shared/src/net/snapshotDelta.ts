import type { CheckpointOrigin } from '../island-save';
import type { FlareState, ItemState, PlayerState, PuzzleSnapshot, SimEvent, WorldSnapshot } from '../protocol';

/**
 * World updates as deltas. The room keeps the last world it broadcast (the baseline) and each tick sends only
 * what differs from it: changed fields of players and items, removed ids, changed top-level fields of puzzle
 * states, and the flare list when anything in it changed. Every client applies the same delta to its own copy of that baseline
 * and hands the game an ordinary, complete WorldSnapshot, so nothing downstream knows deltas exist.
 *
 * A client joins (or recovers) with a full copy of the baseline plus its sequence number; deltas then apply
 * strictly in order over the reliable, ordered WebSocket. A gap means the copy is unusable until a new full one.
 */

// Present in every supported runtime (browsers, Node 17+); shared code is compiled without DOM or Node types.
declare function structuredClone<T>(value: T): T;

type Rec = Record<string, unknown>;
/** Changed fields of one record (all fields for a new one), plus fields that no longer exist. */
export type RecordDelta<T> = Partial<T> & { id: string; $del?: string[] };

export interface SnapshotDelta {
  checkpoint?: CheckpointOrigin | null;
  /** One more than the sequence this delta applies on top of. */
  seq: number;
  t: number;
  /** Included only if the room clock offset changed; ordinary ticks send no clock field. */
  dayOffset?: number;
  players?: RecordDelta<PlayerState>[];
  gonePlayers?: string[];
  items?: RecordDelta<ItemState>[];
  goneItems?: string[];
  flares?: FlareState[];
  /** New puzzles, or puzzles whose state is not a plain object, sent whole. */
  puzzles?: Record<string, PuzzleSnapshot>;
  /** Changed top-level state fields of the other puzzles. */
  puzzleFields?: Record<string, PuzzleFields>;
  events?: SimEvent[];
}

export interface PuzzleFields {
  solved: boolean;
  solvedAt: number | null;
  set?: Record<string, unknown>;
  $del?: string[];
}

/** A complete baseline: welcome, resync. */
export interface FullSnapshot {
  seq: number;
  snapshot: WorldSnapshot;
}

/** Structural equality for the plain data snapshots carry (numbers compare with Object.is, so NaN equals NaN). */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameData(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  // Anything that is not a plain object (Map, Set, Date) is never treated as unchanged.
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
  const ka = Object.keys(a).filter((k) => (a as Rec)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Rec)[k] !== undefined);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!sameData((a as Rec)[k], (b as Rec)[k])) return false;
  return true;
}

const copy = <T>(v: T): T => (typeof v === 'object' && v !== null ? structuredClone(v) : v);

const isPlain = (v: unknown): v is Rec => typeof v === 'object' && v !== null && Object.getPrototypeOf(v) === Object.prototype;

/** Fields of `cur` that differ from `base`, written into `base`; undefined fields count as absent. */
function diffFields(base: Rec, cur: Rec): { set?: Rec; $del?: string[] } | null {
  let out: { set?: Rec; $del?: string[] } | null = null;
  for (const k in cur) {
    const v = cur[k];
    if (v === undefined || sameData(base[k], v)) continue;
    base[k] = copy(v);
    ((out ??= {}).set ??= {})[k] = base[k];
  }
  for (const k in base) {
    if (cur[k] !== undefined) continue;
    delete base[k];
    ((out ??= {}).$del ??= []).push(k);
  }
  return out;
}

function diffRecord(base: Rec, cur: Rec): RecordDelta<Rec> | null {
  const d = diffFields(base, cur);
  return d && { ...d.set, id: cur.id as string, ...(d.$del ? { $del: d.$del } : {}) };
}

function patchFields(base: Rec, set: Rec | undefined, del: string[] | undefined): void {
  if (set) Object.assign(base, set);
  for (const k of del ?? []) delete base[k];
}

function freshRecord(cur: Rec): Rec {
  const out: Rec = {};
  for (const k in cur) if (cur[k] !== undefined) out[k] = copy(cur[k]);
  return out;
}

/** Diffs a list of id'd records against a baseline map, updating the map. */
function diffList(base: Map<string, Rec>, list: readonly Rec[]): { changed: RecordDelta<Rec>[]; gone: string[] } {
  const changed: RecordDelta<Rec>[] = [];
  const seen = new Set<string>();
  for (const cur of list) {
    const id = cur.id as string;
    seen.add(id);
    const prev = base.get(id);
    if (!prev) {
      const rec = freshRecord(cur);
      base.set(id, rec);
      changed.push(rec as RecordDelta<Rec>);
      continue;
    }
    const d = diffRecord(prev, cur);
    if (d) changed.push(d);
  }
  const gone: string[] = [];
  for (const id of base.keys()) if (!seen.has(id)) gone.push(id);
  for (const id of gone) base.delete(id);
  return { changed, gone };
}

/** Server side: one per room, shared by every client because broadcasts go to all of them. */
export class SnapshotEncoder {
  private seq = 0;
  private t = 0;
  private dayOffset = 0;
  private checkpoint?: CheckpointOrigin;
  private players = new Map<string, Rec>();
  private items = new Map<string, Rec>();
  private flares: FlareState[] = [];
  private puzzles = new Map<string, PuzzleSnapshot>();

  /** Advances the baseline to `snap` and returns what changed. Events always travel with their tick. */
  encode(snap: WorldSnapshot): SnapshotDelta {
    const delta: SnapshotDelta = { seq: ++this.seq, t: snap.t };
    this.t = snap.t;
    if (!sameData(this.checkpoint, snap.checkpoint)) {
      this.checkpoint = copy(snap.checkpoint);
      delta.checkpoint = this.checkpoint ?? null;
    }
    if (this.dayOffset !== snap.dayOffset) delta.dayOffset = this.dayOffset = snap.dayOffset;
    const players = diffList(this.players, snap.players as unknown as Rec[]);
    if (players.changed.length) delta.players = players.changed as RecordDelta<PlayerState>[];
    if (players.gone.length) delta.gonePlayers = players.gone;
    const items = diffList(this.items, snap.items as unknown as Rec[]);
    if (items.changed.length) delta.items = items.changed as RecordDelta<ItemState>[];
    if (items.gone.length) delta.goneItems = items.gone;
    if (!sameData(this.flares, snap.flares)) delta.flares = this.flares = structuredClone(snap.flares);
    for (const [id, ps] of Object.entries(snap.puzzles)) {
      const prev = this.puzzles.get(id);
      if (prev && isPlain(prev.state) && isPlain(ps.state)) {
        const d = diffFields(prev.state, ps.state);
        if (!d && prev.solved === ps.solved && prev.solvedAt === ps.solvedAt) continue;
        prev.solved = ps.solved;
        prev.solvedAt = ps.solvedAt;
        (delta.puzzleFields ??= {})[id] = { solved: ps.solved, solvedAt: ps.solvedAt, ...d };
        continue;
      }
      if (prev && prev.solved === ps.solved && prev.solvedAt === ps.solvedAt && sameData(prev.state, ps.state)) continue;
      const next = structuredClone(ps);
      this.puzzles.set(id, next);
      (delta.puzzles ??= {})[id] = next;
    }
    if (snap.events.length) delta.events = snap.events;
    return delta;
  }

  /** The baseline as a complete snapshot (no events: they went out with their own deltas). */
  full(): FullSnapshot {
    return {
      seq: this.seq,
      snapshot: {
        t: this.t,
        dayOffset: this.dayOffset,
        ...(this.checkpoint ? { checkpoint: this.checkpoint } : {}),
        players: [...this.players.values()] as unknown as PlayerState[],
        items: [...this.items.values()] as unknown as ItemState[],
        flares: this.flares,
        puzzles: Object.fromEntries(this.puzzles),
        events: [],
      },
    };
  }
}

/** Client side: rebuilds full snapshots from a FullSnapshot and the deltas that follow it. */
export class SnapshotMirror {
  /** -1 until a full snapshot arrives; deltas before that belong to an older baseline and are ignored. */
  seq = -1;
  private t = 0;
  private dayOffset = 0;
  private checkpoint?: CheckpointOrigin;
  private players = new Map<string, Rec>();
  private items = new Map<string, Rec>();
  private flares: FlareState[] = [];
  private puzzles: Record<string, PuzzleSnapshot> = {};

  get ready(): boolean {
    return this.seq >= 0;
  }

  reset(full: FullSnapshot): WorldSnapshot {
    const s = full.snapshot;
    this.seq = full.seq;
    this.t = s.t;
    this.dayOffset = s.dayOffset;
    this.checkpoint = s.checkpoint;
    this.players = new Map(s.players.map((p) => [p.id, { ...p } as unknown as Rec]));
    this.items = new Map(s.items.map((i) => [i.id, { ...i } as unknown as Rec]));
    this.flares = s.flares;
    this.puzzles = { ...s.puzzles };
    return this.current(s.events);
  }

  /** The rebuilt snapshot, or null when the delta does not follow on (not joined yet, or a gap). */
  apply(delta: SnapshotDelta): WorldSnapshot | null {
    if (this.seq < 0 || delta.seq !== this.seq + 1) return null;
    this.seq = delta.seq;
    this.t = delta.t;
    if (delta.checkpoint !== undefined) this.checkpoint = delta.checkpoint ?? undefined;
    if (delta.dayOffset !== undefined) this.dayOffset = delta.dayOffset;
    patchList(this.players, delta.players, delta.gonePlayers);
    patchList(this.items, delta.items, delta.goneItems);
    if (delta.flares) this.flares = delta.flares;
    if (delta.puzzles) Object.assign(this.puzzles, delta.puzzles);
    for (const [id, f] of Object.entries(delta.puzzleFields ?? {})) {
      const ps = this.puzzles[id];
      if (!ps) continue;
      ps.solved = f.solved;
      ps.solvedAt = f.solvedAt;
      patchFields(ps.state as Rec, f.set, f.$del);
    }
    return this.current(delta.events ?? []);
  }

  /** Fresh objects every time, exactly like a decoded message: the game may keep and mutate what it is given. */
  private current(events: SimEvent[]): WorldSnapshot {
    return structuredClone({
      t: this.t,
      dayOffset: this.dayOffset,
      ...(this.checkpoint ? { checkpoint: this.checkpoint } : {}),
      players: [...this.players.values()] as unknown as PlayerState[],
      items: [...this.items.values()] as unknown as ItemState[],
      flares: this.flares,
      puzzles: this.puzzles,
      events,
    });
  }
}

function patchList(base: Map<string, Rec>, changed: RecordDelta<unknown>[] | undefined, gone: string[] | undefined): void {
  for (const id of gone ?? []) base.delete(id);
  for (const d of changed ?? []) {
    const { $del, ...fields } = d as RecordDelta<Rec>;
    const rec = base.get(d.id);
    if (rec) patchFields(rec, fields, $del);
    else base.set(d.id, fields);
  }
}
