import { describe, expect, it, vi } from 'vitest';
import { KIOSK_RESULTS, NPCS, createIslandSim, type GleanHqState } from '@bigwalk/shared';
import { Game } from '../src/game/Game';
import { GameAudio } from '../src/fx/Audio';
import { VoiceoverPlayer, gleanVoiceClipId, gleanVoiceClipUrl } from '../src/fx/voiceover';

function fakeAudioContext() {
  const sources: Array<{ started: boolean; stopped: boolean; disconnected: boolean; onended: null | (() => void) }> = [];
  const gains: Array<{ gain: { value: number; setValueAtTime: ReturnType<typeof vi.fn>; linearRampToValueAtTime: ReturnType<typeof vi.fn> }; connected: unknown[] }> = [];
  const panners: Array<{ positionX: { value: number }; positionY: { value: number }; positionZ: { value: number }; refDistance: number; rolloffFactor: number; disconnected: boolean }> = [];

  const ctx = {
    state: 'running',
    currentTime: 10,
    decodeAudioData: vi.fn(async (raw: ArrayBuffer) => ({ duration: 2.5, byteLength: raw.byteLength }) as unknown as AudioBuffer),
    createGain: vi.fn(() => {
      const g = {
        gain: { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
        connected: [] as unknown[],
        connect: vi.fn((dest: unknown) => { g.connected.push(dest); return dest; }),
        disconnect: vi.fn(),
      };
      gains.push(g);
      return g;
    }),
    createBufferSource: vi.fn(() => {
      const s = {
        buffer: null as unknown,
        started: false,
        stopped: false,
        disconnected: false,
        onended: null as null | (() => void),
        connect: vi.fn((dest: unknown) => dest),
        disconnect: vi.fn(() => { s.disconnected = true; }),
        start: vi.fn(() => { s.started = true; }),
        stop: vi.fn(() => { s.stopped = true; }),
      };
      sources.push(s);
      return s;
    }),
  } as unknown as AudioContext;

  const createPanner = vi.fn((x: number, y: number, z: number) => {
    const p = {
      positionX: { value: x },
      positionY: { value: y },
      positionZ: { value: z },
      refDistance: 4,
      rolloffFactor: 1.2,
      disconnected: false,
      disconnect: vi.fn(() => { p.disconnected = true; }),
    };
    panners.push(p);
    return p as unknown as PannerNode;
  });

  return { ctx, createPanner, sources, gains, panners };
}

describe('Glean voiceover clip mapping & 3D playback', () => {
  it('maps every NPC and kiosk line to a unique deterministic clip ID and URL', () => {
    const seen = new Set<string>();
    NPCS.forEach((npc, k) => {
      npc.lines.forEach((line, i) => {
        const id = gleanVoiceClipId(k, line);
        expect(id).toBe(`npc-${k}-${i}`);
        expect(seen.has(id!)).toBe(false);
        seen.add(id!);
        expect(gleanVoiceClipUrl(id!)).toBe(`/audio/glean/npc-${k}-${i}.mp3`);
      });
    });
    KIOSK_RESULTS.forEach((line, i) => {
      const id = gleanVoiceClipId(-1, line);
      expect(id).toBe(`kiosk-${i}`);
      expect(seen.has(id!)).toBe(false);
      seen.add(id!);
    });
    expect(seen.size).toBe(38);
    expect(gleanVoiceClipId(0, 'Unregistered line')).toBeNull();
    expect(gleanVoiceClipId(99, 'Anything')).toBeNull();
  });

  it('loads manifest, caches decoded clips, interrupts on new dialogue, and fades out past 7.5 m', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/manifest.json')) {
        return {
          ok: true,
          json: async () => ({
            model: 'gemini-3.8-flash-tts',
            clips: { 'npc-0-0': { file: 'npc-0-0.mp3' }, 'kiosk-0': { file: 'kiosk-0.mp3' } },
          }),
        } as Response;
      }
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(128) } as Response;
    }) as unknown as typeof fetch;

    const player = new VoiceoverPlayer();
    await player.loadManifest(fetchMock);
    expect(player.hasClip('npc-0-0')).toBe(true);
    expect(player.hasClip('npc-0-1')).toBe(false);

    const hw = fakeAudioContext();
    const master = {} as GainNode;

    player.sync({
      dialogueKey: 1001,
      clipId: 'npc-0-0',
      speakerPos: { x: 2, y: 1.7, z: 4 },
      listenerPos: { x: 3, y: 1.6, z: 4 },
      ctx: hw.ctx,
      master,
      createPanner: hw.createPanner,
    });
    await vi.waitFor(() => expect(hw.sources).toHaveLength(1));
    expect(hw.sources[0].started).toBe(true);
    expect(hw.panners[0].positionX.value).toBe(2);

    // Text bubble timing out while player stands right beside NPC does not cut the clip short.
    player.sync({
      dialogueKey: null,
      clipId: null,
      speakerPos: null,
      listenerPos: { x: 3.5, y: 1.6, z: 4 },
      ctx: hw.ctx,
      master,
      createPanner: hw.createPanner,
    });
    expect(hw.gains[0].gain.linearRampToValueAtTime).not.toHaveBeenCalled();

    // Walking farther than 7.5 m triggers smooth fade-out.
    player.sync({
      dialogueKey: null,
      clipId: null,
      speakerPos: null,
      listenerPos: { x: 10.5, y: 1.6, z: 4 },
      ctx: hw.ctx,
      master,
      createPanner: hw.createPanner,
    });
    expect(hw.gains[0].gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.0001, 10.15);

    // Talking again replays using cached decoded AudioBuffer (no second fetch of npc-0-0.mp3).
    player.sync({
      dialogueKey: 2002,
      clipId: 'npc-0-0',
      speakerPos: { x: 2, y: 1.7, z: 4 },
      listenerPos: { x: 2.5, y: 1.6, z: 4 },
      ctx: hw.ctx,
      master,
      createPanner: hw.createPanner,
    });
    await vi.waitFor(() => expect(hw.sources).toHaveLength(2));
    expect(fetchMock).toHaveBeenCalledTimes(2); // manifest + 1 clip fetch

    // Switching immediately to kiosk interrupts previous clip.
    player.sync({
      dialogueKey: 3003,
      clipId: 'kiosk-0',
      speakerPos: { x: 7, y: 1.3, z: 4.2 },
      listenerPos: { x: 7, y: 1.6, z: 5.5 },
      ctx: hw.ctx,
      master,
      createPanner: hw.createPanner,
    });
    expect(hw.sources[1].stopped).toBe(true);
    await vi.waitFor(() => expect(hw.sources).toHaveLength(3));
    expect(hw.sources[2].started).toBe(true);
  });

  it('suppresses synthesized chatter when a recorded voiceover clip is available and falls back otherwise', async () => {
    const sim = createIslandSim({ puzzles: ['glean-hq'], scatter: false });
    const npc = sim.interactable('hq:npc:0')!;
    const p = sim.addPlayer('me', { x: npc.x + 0.8, z: npc.z });
    p.y = npc.y - 1.7;

    const game = new Game({ online: false, bots: 0, name: 'Test' }, sim);
    game.localId = p.id;
    const audio = new GameAudio(game) as unknown as {
      ctx: AudioContext;
      panner: (x: number, y: number, z: number) => PannerNode;
      release: () => void;
      tone: ReturnType<typeof vi.fn>;
      voiceover: VoiceoverPlayer;
      play: (name: 'chatter', x: number, y: number, z: number) => void;
    };
    const hw = fakeAudioContext();
    audio.ctx = hw.ctx;
    audio.panner = hw.createPanner;
    audio.release = vi.fn();
    audio.tone = vi.fn();

    // Before manifest loads, procedural chatter plays as fallback.
    sim.act(p.id, { type: 'interact', target: 'hq:npc:0' });
    audio.play('chatter', npc.x, npc.y, npc.z);
    expect(audio.tone).toHaveBeenCalledTimes(5);

    // Load manifest with npc-0-1 only (Priya's second line).
    await audio.voiceover.loadManifest(async () => ({
      ok: true,
      json: async () => ({ clips: { 'npc-0-1': { file: 'npc-0-1.mp3' } } }),
    } as unknown as Response));

    audio.tone.mockClear();
    sim.act(p.id, { type: 'interact', target: 'hq:npc:0' });
    const st = sim.puzzles.get('glean-hq')!.state as GleanHqState;
    expect(st.talk?.text).toBe(NPCS[0].lines[1]);
    audio.play('chatter', npc.x, npc.y, npc.z);
    expect(audio.tone).not.toHaveBeenCalled();
  });
});
