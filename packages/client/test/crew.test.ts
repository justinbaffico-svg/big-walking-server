import { afterEach, describe, expect, it, vi } from 'vitest';
import { CREW_CODE, normalizeCrewCode, rememberCrew, rememberedCrew, serverHttpUrl, voiceContextMessage } from '../src/game/crew';
import { inviteUrl } from '../src/game/net';

afterEach(() => vi.unstubAllGlobals());

describe('persistent crew invitations', () => {
  it('keeps the durable code and deliberate server, removes expired room IDs and test shortcuts', () => {
    const link = new URL(inviteUrl('https://island.example.com/?room=expired&bots=3&unlock=1&at=20&autostart=1#debug', 'temporary', 'wss://island.example.com', 'ABC234'));
    expect([...link.searchParams]).toEqual([['save', 'ABC234'], ['server', 'wss://island.example.com']]);
    expect(link.hash).toBe('');
  });
  it('retains compatibility with a room invitation without a save code', () => {
    expect(new URL(inviteUrl('http://localhost:5173', 'old-room', 'ws://localhost:2567')).searchParams.get('room')).toBe('old-room');
  });
  it('normalizes manually entered codes and rejects incomplete or path-shaped input', () => {
    expect(normalizeCrewCode(' abc234 ')).toBe('ABC234');
    for (const code of ['ABC', '../ABC', 'ABC001', 'A B234', 'ABC234.json']) expect(CREW_CODE.test(code)).toBe(false);
  });
  it('remembers one crew per server and works when browser storage is blocked', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v) });
    rememberCrew('wss://island.example.com/', 'ABC234');
    expect(rememberedCrew('wss://island.example.com')).toBe('ABC234');
    expect(rememberedCrew('ws://localhost:2568')).toBe('');
    vi.stubGlobal('localStorage', { getItem() { throw Error(); }, setItem() { throw Error(); } });
    expect(rememberedCrew('wss://island.example.com')).toBe('');
    expect(() => rememberCrew('wss://island.example.com', 'ABC234')).not.toThrow();
  });
});

describe('hosted game connection and microphone context', () => {
  it('uses HTTPS for the reservation endpoint of a WSS server', () => {
    expect(serverHttpUrl('wss://island.example.com/')).toBe('https://island.example.com/crew');
    expect(serverHttpUrl('ws://localhost:2568')).toBe('http://localhost:2568/crew');
    expect(() => serverHttpUrl('https://island.example.com')).toThrow('ws://');
  });
  it('reports secure pages as ready and distinguishes an insecure page from the room URL', () => {
    expect(voiceContextMessage(true, true)).toContain('Secure page');
    expect(voiceContextMessage(true, false)).toContain('does not offer microphone');
    expect(voiceContextMessage(false, false)).toContain('WSS room address only secures');
  });
});
