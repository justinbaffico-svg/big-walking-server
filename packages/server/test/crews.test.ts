import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@colyseus/core', () => ({ matchMaker: { create: vi.fn(), joinById: vi.fn(), getLocalRoomById: vi.fn() } }));
import { matchMaker } from '@colyseus/core';
import { PROTOCOL_VERSION } from '@bigwalk/shared';
import { activeCrews, listCrews, reserveCrew } from '../src/crews';
import { saveStore } from '../src/saves';

beforeEach(() => { activeCrews.clear(); vi.restoreAllMocks(); vi.resetAllMocks(); });

describe('public crew listing', () => {
  it('labels live checkpoint islands without exposing their seeding state', () => {
    activeCrews.set('ABC234', 'checkpoint-room');
    vi.spyOn(saveStore, 'summaries').mockReturnValue([]);
    vi.mocked(matchMaker.getLocalRoomById).mockReturnValue({ clients: [{ sessionId: 'human' }], sim: {
      players: new Map([['human', { name: 'Ana' }]]), checkpoint: { code: 'CP-OPEN', exploration: true, spawn: { x: 0, z: 0 } },
    } } as never);
    expect(listCrews().live).toEqual([{ code: 'ABC234', humans: 1, names: ['Ana'], checkpoint: 'CP-OPEN' }]);
  });

  it('lists actual connected humans including a full private room, without bots or world state', () => {
    activeCrews.set('ABC234', 'full-room');
    const names = ['Ana', 'Ben', 'Cat', 'Dan'];
    const players = new Map(names.map((name, i) => [`human-${i}`, { name }]));
    players.set('bot-1', { name: 'Bilby' });
    vi.mocked(matchMaker.getLocalRoomById).mockReturnValue({
      clients: names.map((_name, i) => ({ sessionId: `human-${i}` })), sim: { players },
      locked: true, private: true,
    } as never);
    const summaries = vi.spyOn(saveStore, 'summaries').mockReturnValue([{ code: 'DEF567', solved: 3, lastPlayed: 123 }]);
    expect(listCrews()).toEqual({
      live: [{ code: 'ABC234', humans: 4, names }],
      saved: [{ code: 'DEF567', solved: 3, lastPlayed: 123 }],
    });
    expect(summaries).toHaveBeenCalledWith(new Set(['ABC234']));
  });

  it('skips disposed and transient empty rooms and bounds the live list', () => {
    vi.spyOn(saveStore, 'summaries').mockReturnValue([]);
    activeCrews.set('ABC234', 'disposed');
    activeCrews.set('BCD234', 'empty');
    vi.mocked(matchMaker.getLocalRoomById).mockImplementation((id) => id === 'disposed' ? undefined as never : {
      clients: id === 'empty' ? [] : [{ sessionId: 'human' }], sim: { players: new Map([['human', { name: 'Ana' }]]) },
    } as never);
    for (let i = 0; i < 12; i++) activeCrews.set(`CREW${i}`, `room-${i}`);
    expect(listCrews().live).toHaveLength(10);
    expect(listCrews().live.every((crew) => crew.humans === 1)).toBe(true);
  });
});

describe('durable crew matchmaking', () => {
  it('creates a checkpoint as a separate new island on every request', async () => {
    activeCrews.set('ABC234', 'existing-room');
    await reserveCrew({ protocol: PROTOCOL_VERSION, checkpoint: ' cp-open ', save: 'ABC234' });
    await reserveCrew({ protocol: PROTOCOL_VERSION, checkpoint: 'CP-OPEN' });
    expect(matchMaker.create).toHaveBeenCalledTimes(2);
    for (const [_name, options] of vi.mocked(matchMaker.create).mock.calls) {
      expect(options).toEqual(expect.objectContaining({ checkpoint: 'CP-OPEN' }));
      expect(options).not.toHaveProperty('save');
    }
    expect(matchMaker.joinById).not.toHaveBeenCalled();
    expect(activeCrews.get('ABC234')).toBe('existing-room');
  });

  it('rejects checkpoint/crew conflicts and unknown checkpoints before matchmaking', async () => {
    for (const options of [
      { checkpoint: 'CP-OPEN', code: 'ABC234' }, { checkpoint: 'CP-MISSING' }, { checkpoint: 42 },
      { unlock: true, code: 'ABC234' },
    ]) await expect(reserveCrew({ protocol: PROTOCOL_VERSION, ...options })).rejects.toThrow(/checkpoint/i);
    expect(matchMaker.create).not.toHaveBeenCalled();
    expect(matchMaker.joinById).not.toHaveBeenCalled();
  });

  it('folds the legacy bridge shortcut into the exploration checkpoint', async () => {
    await reserveCrew({ protocol: PROTOCOL_VERSION, unlock: true });
    expect(matchMaker.create).toHaveBeenCalledWith('island', expect.objectContaining({ checkpoint: 'CP-OPEN' }));
    expect(vi.mocked(matchMaker.create).mock.calls[0][1]).not.toHaveProperty('unlock');
  });

  it('tells a page from an older build to reload before touching any room or save', async () => {
    await expect(reserveCrew({ code: 'ABC234' })).rejects.toThrow(/updated\. Reload/);
    await expect(reserveCrew({ protocol: PROTOCOL_VERSION - 1 })).rejects.toThrow(/Reload/);
    expect(matchMaker.create).not.toHaveBeenCalled();
    expect(matchMaker.joinById).not.toHaveBeenCalled();
  });

  it('creates a private new crew without forwarding client internal save options', async () => {
    await reserveCrew({ protocol: PROTOCOL_VERSION, name: 'Walker', save: 'ABC234' });
    expect(matchMaker.create).toHaveBeenCalledWith('island', expect.not.objectContaining({ save: 'ABC234' }));
  });

  it('forwards the clock test shortcut only for a new island, never a live or saved crew', async () => {
    await reserveCrew({ protocol: PROTOCOL_VERSION, tod: 'night' });
    expect(matchMaker.create).toHaveBeenLastCalledWith('island', expect.objectContaining({ tod: 'night' }));
    activeCrews.set('ABC234', 'live-room');
    await reserveCrew({ protocol: PROTOCOL_VERSION, code: 'ABC234', tod: 'dawn' });
    expect(matchMaker.joinById).toHaveBeenCalledWith('live-room', expect.not.objectContaining({ tod: expect.anything() }));
    await reserveCrew({ protocol: PROTOCOL_VERSION, code: 'DEF567', tod: 'sunset' });
    expect(matchMaker.create).toHaveBeenLastCalledWith('island', expect.objectContaining({ save: 'DEF567' }));
    expect(vi.mocked(matchMaker.create).mock.calls.at(-1)![1]).not.toHaveProperty('tod');
  });

  it('joins a live crew by exact room ID even when a full room rejects the join', async () => {
    activeCrews.set('ABC234', 'full-room');
    vi.mocked(matchMaker.joinById).mockRejectedValue(new Error('room is locked'));
    await expect(reserveCrew({ protocol: PROTOCOL_VERSION, code: 'ABC234' })).rejects.toThrow('locked');
    expect(matchMaker.create).not.toHaveBeenCalled();
  });

  it('serializes simultaneous resumes so only one room is created', async () => {
    vi.mocked(matchMaker.create).mockImplementation(async (_name, opts) => {
      await Promise.resolve();
      activeCrews.set(opts.save, 'restored-room');
      return { room: { roomId: 'restored-room' } } as never;
    });
    await Promise.all(Array.from({ length: 4 }, () => reserveCrew({ protocol: PROTOCOL_VERSION, code: 'ABC234' })));
    expect(matchMaker.create).toHaveBeenCalledTimes(1);
    expect(matchMaker.joinById).toHaveBeenCalledTimes(3);
    expect(matchMaker.joinById).toHaveBeenCalledWith('restored-room', expect.any(Object));
  });

  it('propagates missing/corrupt save errors without making a new-code fallback', async () => {
    vi.mocked(matchMaker.create).mockRejectedValue(new Error('Crew code not found'));
    await expect(reserveCrew({ protocol: PROTOCOL_VERSION, code: 'ABC234' })).rejects.toThrow('not found');
    expect(matchMaker.create).toHaveBeenCalledTimes(1);
    expect(matchMaker.create).toHaveBeenCalledWith('island', expect.objectContaining({ save: 'ABC234' }));
  });
});
