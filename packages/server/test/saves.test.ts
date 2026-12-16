import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHECKPOINTS, createCheckpointSim, createIslandSim } from '@bigwalk/shared';
import { MAX_SAVE_BYTES, SaveStore, validateCrewCode } from '../src/saves';

const cache = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.cache');
let directory: string;
let store: SaveStore;
beforeEach(() => {
  fs.mkdirSync(cache, { recursive: true });
  directory = fs.mkdtempSync(path.join(cache, 'save-tests-'));
  store = new SaveStore(directory);
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(directory, { recursive: true, force: true }); });

describe('crew save storage', () => {
  it.each(CHECKPOINTS)('$code gets a new save and origin label while preserving existing crew bytes', ({ code: checkpointCode }) => {
    store.write('ABC234', createIslandSim().exportSave());
    const original = fs.readFileSync(path.join(directory, 'ABC234.json'), 'utf8');
    const checkpoint = createCheckpointSim(checkpointCode).exportSave();
    const code = store.newCode();
    expect(code).not.toBe('ABC234');
    store.write(code, checkpoint);
    expect(store.load(code).checkpoint?.code).toBe(checkpointCode);
    expect(store.summaries().find((entry) => entry.code === code)).toEqual(expect.objectContaining({ checkpoint: checkpointCode }));
    expect(fs.readFileSync(path.join(directory, 'ABC234.json'), 'utf8')).toBe(original);
  });

  it('lists only safe summaries, newest first, excluding live codes and limiting results', () => {
    const original = createIslandSim().exportSave();
    for (let i = 0; i < 12; i++) {
      const code = `ABCD${'ABCDEFGHJKLM'[i]}2`;
      const save = { ...original, savedAt: new Date(Date.UTC(2026, 9, i + 1)).toISOString() };
      const first = Object.values(save.puzzles)[0];
      first.solved = true;
      store.write(code, save);
    }
    const summaries = store.summaries(new Set(['ABCDM2']));
    expect(summaries).toHaveLength(10);
    expect(summaries[0]).toEqual({ code: 'ABCDL2', solved: 1, lastPlayed: Date.UTC(2026, 9, 11) });
    expect(summaries.every((s) => Object.keys(s).sort().join(',') === 'code,lastPlayed,solved')).toBe(true);
    expect(summaries.map((s) => s.code)).not.toContain('ABCDM2');
  });

  it('skips unsafe paths, symlinks, corrupt, unsupported and oversized saves while listing', () => {
    const good = createIslandSim().exportSave();
    store.write('ABC234', good);
    fs.writeFileSync(path.join(directory, 'BAD234.json'), '{broken');
    fs.writeFileSync(path.join(directory, 'BCD234.json'), JSON.stringify({ ...good, version: 999 }));
    fs.writeFileSync(path.join(directory, 'CDE234.json'), Buffer.alloc(MAX_SAVE_BYTES + 1));
    fs.writeFileSync(path.join(directory, 'ABC234.json.tmp'), '{}');
    fs.symlinkSync(path.join(directory, 'ABC234.json'), path.join(directory, 'LNK234.json'));
    fs.writeFileSync(path.join(directory, 'bad-name.json'), JSON.stringify(good));
    expect(store.summaries()).toEqual([{ code: 'ABC234', solved: 0, lastPlayed: Date.parse(good.savedAt) }]);
  });

  it('lists an absent save directory as empty', () => {
    expect(new SaveStore(path.join(directory, 'missing')).summaries()).toEqual([]);
  });

  it('reuses projected summaries but invalidates on atomic and external same-size writes', () => {
    const save = { ...createIslandSim().exportSave(), savedAt: '2026-10-10T00:00:00.000Z' };
    store.write('ABC234', save);
    const read = vi.spyOn(fs, 'readFileSync');
    expect(store.summaries()[0].lastPlayed).toBe(Date.parse(save.savedAt));
    store.summaries();
    expect(read).toHaveBeenCalledTimes(1);

    const newer = { ...save, savedAt: '2026-10-11T00:00:00.000Z' };
    store.write('ABC234', newer);
    expect(store.summaries()[0].lastPlayed).toBe(Date.parse(newer.savedAt));
    expect(read).toHaveBeenCalledTimes(2);

    const filename = path.join(directory, 'ABC234.json');
    const before = fs.statSync(filename);
    const external = { ...newer, savedAt: '2026-10-12T00:00:00.000Z' };
    fs.writeFileSync(filename, JSON.stringify(external));
    fs.utimesSync(filename, before.atime, before.mtime);
    expect(fs.statSync(filename).size).toBe(before.size);
    expect(store.summaries()[0].lastPlayed).toBe(Date.parse(external.savedAt));
    expect(read).toHaveBeenCalledTimes(3);

    fs.unlinkSync(filename);
    expect(store.summaries()).toEqual([]);
  });

  it('does not repeatedly parse corrupt files and notices their repair', () => {
    const filename = path.join(directory, 'ABC234.json');
    fs.writeFileSync(filename, '{broken');
    const read = vi.spyOn(fs, 'readFileSync');
    expect(store.summaries()).toEqual([]);
    expect(store.summaries()).toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
    store.write('ABC234', createIslandSim().exportSave());
    expect(store.summaries()).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('writes a versioned save atomically and reloads it', () => {
    const save = createIslandSim({ seed: 7 }).exportSave();
    store.write('ABC234', save);
    expect(store.load('ABC234')).toEqual(save);
    expect(fs.readdirSync(directory)).toEqual(['ABC234.json']);
    expect(fs.statSync(path.join(directory, 'ABC234.json')).mode & 0o777).toBe(0o600);
  });

  it('rejects unsafe codes before constructing a filename', () => {
    for (const code of ['../ABC', 'ABC23/', 'abc234', 'ABC014', 'ABCI23', null, 123456]) {
      expect(() => validateCrewCode(code)).toThrow('six-character');
    }
    expect(validateCrewCode('ABC234')).toBe('ABC234');
  });

  it('never silently replaces a missing, corrupt or unsupported save', () => {
    expect(() => store.load('ABC234')).toThrow('not found');
    const filename = path.join(directory, 'ABC234.json');
    fs.writeFileSync(filename, '{broken');
    expect(() => store.load('ABC234')).toThrow('file was preserved');
    expect(fs.readFileSync(filename, 'utf8')).toBe('{broken');
    const future = { ...createIslandSim().exportSave(), version: 999 };
    fs.writeFileSync(filename, JSON.stringify(future));
    expect(() => store.load('ABC234')).toThrow('file was preserved');
    expect(JSON.parse(fs.readFileSync(filename, 'utf8')).version).toBe(999);
  });

  it('rejects oversized saves before reading/parsing them', () => {
    fs.writeFileSync(path.join(directory, 'ABC234.json'), Buffer.alloc(MAX_SAVE_BYTES + 1));
    expect(() => store.load('ABC234')).toThrow('supported size');
  });

  it('retains the previous save and removes the temporary file after a failed replace', () => {
    const save = createIslandSim().exportSave();
    store.write('ABC234', save);
    vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('disk unavailable'); });
    expect(() => store.write('ABC234', { ...save, savedAt: '2026-10-29T01:00:00.000Z' })).toThrow('disk unavailable');
    expect(store.load('ABC234')).toEqual(save);
    expect(fs.readdirSync(directory)).toEqual(['ABC234.json']);
  });
});
