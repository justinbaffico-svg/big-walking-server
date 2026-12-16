import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchCrewList, readCrewList } from '../src/game/crewList';

afterEach(() => vi.unstubAllGlobals());

describe('island discovery', () => {
  it('keeps only safe display fields, including full crews', () => {
    expect(readCrewList({ live: [{ code: 'ABC234', humans: 4, names: ['Ana', 'Ben'], world: 'private' }], saved: [{ code: 'BCD234', solved: 2, lastPlayed: 123456789, items: 'private' }] })).toEqual({ live: [{ code: 'ABC234', humans: 4, names: ['Ana', 'Ben'] }], saved: [{ code: 'BCD234', solved: 2, lastPlayed: 123456789 }] });
  });
  it('discards malformed rows rather than offering unusable join buttons', () => {
    expect(readCrewList({ live: [null, { code: '../bad', humans: 1, names: [] }, { code: 'ABC234', humans: 5, names: [] }], saved: [{ code: 'ABC234', solved: -1, lastPlayed: 1 }, { code: 'BCD234', solved: 1, lastPlayed: Infinity }] })).toEqual({ live: [], saved: [] });
    expect(() => readCrewList({})).toThrow('unavailable');
    expect(() => readCrewList('<html>Access login</html>')).toThrow('unavailable');
  });
  it('caps lists and player names even if a server sends too many', () => {
    const crew = { code: 'ABC234', humans: 4, names: Array(10).fill('a'.repeat(100)) };
    const list = readCrewList({ live: Array(30).fill(crew), saved: [] });
    expect(list.live).toHaveLength(10);
    expect(list.live[0].names).toEqual(Array(4).fill('a'.repeat(20)));
  });
  it('fetches the correct HTTP endpoint with cache disabled and propagates cancellation', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ live: [], saved: [] }), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetch);
    const signal = new AbortController().signal;
    expect(await fetchCrewList('wss://island.example.com/', signal)).toEqual({ live: [], saved: [] });
    expect(fetch).toHaveBeenCalledWith('https://island.example.com/crews', { cache: 'no-store', signal });
  });
  it('reports login pages and HTTP failures without breaking the code fallback', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>login</html>', { headers: { 'Content-Type': 'text/html' } })));
    await expect(fetchCrewList('ws://localhost:3000', new AbortController().signal)).rejects.toThrow('unavailable');
  });
});
