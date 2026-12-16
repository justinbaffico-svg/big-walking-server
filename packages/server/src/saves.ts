import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { getCheckpoint, ISLAND_SAVE_FORMAT, ISLAND_SAVE_VERSION, MAX_ISLAND_SAVE_BYTES, validateIslandSave, type IslandSave } from '@bigwalk/shared';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CREW_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;
export const MAX_SAVE_BYTES = MAX_ISLAND_SAVE_BYTES;
export const defaultSaveDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data/saves');

export interface SavedCrewSummary {
  code: string;
  solved: number;
  lastPlayed: number;
  checkpoint?: string;
}

export function validateCrewCode(code: unknown): string {
  if (typeof code !== 'string' || !CREW_CODE_PATTERN.test(code)) {
    throw new Error('Enter a six-character crew code (letters and 2–9; no I or O).');
  }
  return code;
}

/** One Node server owns this directory. Atomic replace leaves the last complete save on failure. */
export class SaveStore {
  private readonly summaryCache = new Map<string, { fingerprint: string; summary: SavedCrewSummary | null }>();

  constructor(readonly directory = process.env.SAVE_DIR || defaultSaveDir) {}

  private filename(code: string): string {
    return path.join(this.directory, `${validateCrewCode(code)}.json`);
  }

  newCode(inUse: (code: string) => boolean = () => false): string {
    for (let attempt = 0; attempt < 100; attempt++) {
      const code = [...randomBytes(6)].map((n) => CODE_ALPHABET[n % CODE_ALPHABET.length]).join('');
      if (!inUse(code) && !fs.existsSync(this.filename(code))) return code;
    }
    throw new Error('Could not allocate a crew code. Try again.');
  }

  load(code: string): IslandSave {
    const filename = this.filename(code);
    let bytes: Buffer;
    try {
      const stat = fs.statSync(filename);
      if (!stat.isFile() || stat.size > MAX_SAVE_BYTES) throw new Error('Save exceeds the supported size.');
      bytes = fs.readFileSync(filename);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('Crew code not found on this server. Check the code and server address.');
      throw error;
    }
    if (bytes.byteLength > MAX_SAVE_BYTES) throw new Error('Save exceeds the supported size.');
    try {
      return validateIslandSave(JSON.parse(bytes.toString('utf8')));
    } catch (error) {
      throw new Error(`This crew save could not be loaded; its file was preserved. ${error instanceof Error ? error.message : 'Invalid save.'}`);
    }
  }

  /** Public listing is an explicit projection. Puzzle state, item data and file paths never leave here. */
  summaries(exclude: ReadonlySet<string> = new Set(), limit = 10): SavedCrewSummary[] {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(this.directory, { withFileTypes: true }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const summaries: SavedCrewSummary[] = [];
    const present = new Set<string>();
    for (const entry of entries) {
      const code = entry.name.replace(/\.json$/, '');
      if (!entry.isFile() || entry.name !== `${code}.json` || !CREW_CODE_PATTERN.test(code) || exclude.has(code)) continue;
      present.add(code);
      let descriptor: number | undefined;
      let fingerprint: string | undefined;
      try {
        // Do not follow a replaced entry outside the save directory; bound reads before parsing JSON.
        descriptor = fs.openSync(this.filename(code), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
        const stat = fs.fstatSync(descriptor);
        if (!stat.isFile() || stat.size > MAX_SAVE_BYTES) continue;
        // Atomic writes replace the inode. Also detect external in-place edits, including same-size edits
        // or edits whose mtime was restored. Unchanged files need no JSON read/parse on a title refresh.
        fingerprint = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
        const cached = this.summaryCache.get(code);
        if (cached?.fingerprint === fingerprint) {
          if (cached.summary) summaries.push({ ...cached.summary });
          continue;
        }
        const bytes = fs.readFileSync(descriptor);
        if (bytes.byteLength > MAX_SAVE_BYTES) continue;
        this.summaryCache.set(code, { fingerprint, summary: null });
        const save: unknown = JSON.parse(bytes.toString('utf8'));
        if (!save || typeof save !== 'object' || Array.isArray(save)) continue;
        const { format, version, savedAt, puzzles, checkpoint } = save as Record<string, unknown>;
        if (format !== ISLAND_SAVE_FORMAT || version !== ISLAND_SAVE_VERSION || typeof savedAt !== 'string') continue;
        const lastPlayed = Date.parse(savedAt);
        if (!Number.isFinite(lastPlayed) || !puzzles || typeof puzzles !== 'object' || Array.isArray(puzzles)) continue;
        const puzzleValues = Object.values(puzzles);
        if (puzzleValues.length > 128 || puzzleValues.some((p) => !p || typeof p !== 'object' || Array.isArray(p) || typeof p.solved !== 'boolean')) continue;
        // Project only known catalog labels, never arbitrary text or internal checkpoint/save data.
        const checkpointCode = checkpoint && typeof checkpoint === 'object' && !Array.isArray(checkpoint)
          ? (checkpoint as Record<string, unknown>).code : undefined;
        const checkpointEntry = typeof checkpointCode === 'string' ? getCheckpoint(checkpointCode) : undefined;
        const summary: SavedCrewSummary = { code, solved: puzzleValues.filter((p) => p.solved === true).length, lastPlayed,
          ...(checkpointEntry ? { checkpoint: checkpointEntry.code } : {}) };
        this.summaryCache.set(code, { fingerprint, summary });
        summaries.push({ ...summary });
      } catch {
        // A corrupt/old/deleted save must not hide the other islands or expose parser/disk errors.
        if (fingerprint) this.summaryCache.set(code, { fingerprint, summary: null });
      } finally {
        if (descriptor !== undefined) fs.closeSync(descriptor);
      }
    }
    for (const code of this.summaryCache.keys()) if (!present.has(code)) this.summaryCache.delete(code);
    return summaries.sort((a, b) => b.lastPlayed - a.lastPlayed || a.code.localeCompare(b.code)).slice(0, Math.max(0, Math.min(10, limit)));
  }

  write(code: string, save: IslandSave): void {
    const filename = this.filename(code);
    const json = JSON.stringify(validateIslandSave(save));
    if (Buffer.byteLength(json) > MAX_SAVE_BYTES) throw new Error('Save exceeds the supported size.');
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const temporary = `${filename}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    let descriptor: number | undefined;
    try {
      descriptor = fs.openSync(temporary, 'wx', 0o600);
      fs.writeFileSync(descriptor, json, 'utf8');
      fs.fsyncSync(descriptor);
      fs.closeSync(descriptor);
      descriptor = undefined;
      fs.renameSync(temporary, filename);
    } finally {
      if (descriptor !== undefined) fs.closeSync(descriptor);
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
  }
}

export const saveStore = new SaveStore();
