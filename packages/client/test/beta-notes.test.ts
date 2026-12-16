import { describe, expect, it } from 'vitest';
import { BetaNotes, captureContext, diagnosticsLine, NOTE_KEY, NOTE_LIMIT } from '../src/game/BetaNotes';
import { Game } from '../src/game/Game';
import { inviteUrl } from '../src/game/net';

describe('local beta field notes', () => {
  it('captures reproducible game context without participant names or connection secrets', () => {
    const game = new Game({ name: 'Private player name', online: false, bots: 0, serverUrl: 'wss://private.example/?secret=x' });
    game.frameMs = 16.6666;
    game.hud.focus = { id: 'player:secret-session' } as typeof game.hud.focus;
    const context = captureContext(game, false);
    const json = JSON.stringify(context);
    expect(json).not.toContain('Private player');
    expect(json).not.toContain('private.example');
    expect(json).not.toContain('secret-session');
    expect(context.focus).toBe('player');
    expect(context.position).not.toBeNull();
    expect(context.frameMs).toBe(16.7);
    expect(context.humans).toBe(1);
    expect(context.bots).toBe(0);
  });

  it('reads voice health and frame time as one line without identities', () => {
    const voice = { remote: 3, connected: 2, pending: ['failed'], receiving: 2, output: 'blocked' as const, audio: 'interrupted', error: null };
    expect(diagnosticsLine(16.66, voice)).toBe('Frame 16.7 ms · voice links 2/3 (failed) · hearing 2/3 · voice output blocked · sound interrupted — tap the game');
    expect(diagnosticsLine(0, null)).toBe('Frame – ms');
    const game = new Game({ name: 'n', online: false, bots: 0 });
    expect(captureContext(game, true, voice).voice).toEqual(voice);
    expect(captureContext(game, false).voice).toBeNull();
  });

  it('persists across reopening, bounds history, and exports notes', () => {
    const data = new Map<string, string>();
    const store = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) };
    const context = captureContext(new Game({ name: 'Test', online: false, bots: 0 }), false);
    const book = new BetaNotes(store);
    for (let i = 0; i < NOTE_LIMIT + 3; i++) expect(book.add('Idea', `Note ${i}`, context)).toBe(true);
    const reopened = new BetaNotes(store);
    expect(reopened.notes).toHaveLength(NOTE_LIMIT);
    expect(reopened.notes[0].text).toBe('Note 3');
    expect(JSON.parse(reopened.export()).notes).toEqual(reopened.notes);
    expect(data.has(NOTE_KEY)).toBe(true);
  });

  it('blocked or corrupt storage retains the current note for explicit export', () => {
    const store = { getItem: () => '{broken', setItem: () => { throw new Error('blocked'); } };
    const book = new BetaNotes(store);
    const context = captureContext(new Game({ name: 'Test', online: false, bots: 0 }), false);
    expect(book.add('Stuck', 'x'.repeat(1300), context)).toBe(false);
    expect(JSON.parse(book.export()).notes[0].text).toHaveLength(1200);
    expect(new BetaNotes(store).notes).toHaveLength(0);
  });
});

describe('crew invitations', () => {
  it('targets exactly one room and removes test shortcuts and fragments', () => {
    const url = new URL(inviteUrl('http://localhost:5173/?bots=3&autostart=1&at=09#debug', 'crew-id', 'ws://localhost:2567'));
    expect([...url.searchParams.keys()]).toEqual(['room', 'server']);
    expect(url.searchParams.get('room')).toBe('crew-id');
    expect(url.hash).toBe('');
  });
});
