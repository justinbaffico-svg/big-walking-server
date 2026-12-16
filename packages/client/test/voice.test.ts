import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoiceComms } from '../src/comms/VoiceComms';
import type { Game } from '../src/game/Game';
import type { GameAudio } from '../src/fx/Audio';

class FakeNode {
  disconnect = vi.fn();
  connect = vi.fn((_node: FakeNode) => _node);
  gain = { value: 0, setTargetAtTime: vi.fn(), setValueAtTime: vi.fn() };
  frequency = { value: 0, setTargetAtTime: vi.fn() };
  positionX = { value: 0 };
  positionY = { value: 0 };
  positionZ = { value: 0 };
  stream = { getTracks: () => [] };
}

class FakeAudio {
  static instances: FakeAudio[] = [];
  muted = false;
  autoplay = false;
  srcObject: unknown = null;
  pause = vi.fn();
  play = vi.fn(async () => undefined);
  constructor() {
    FakeAudio.instances.push(this);
  }
}

class FakePc {
  static instances: FakePc[] = [];
  config: unknown;
  connectionState = 'new';
  signalingState = 'stable';
  localDescription: { type: string; sdp: string } | null = null;
  remoteDescription: { type: string; sdp: string } | null = null;
  onicecandidate: ((event: { candidate: null }) => void) | null = null;
  ontrack: ((event: { streams: unknown[]; track: unknown }) => void) | null =
    null;
  /** The track on this connection's most recently updated sender. */
  senderTrack: unknown = null;
  /** Mirrors JSEP: a remote offer never adopts a transceiver added locally with addTransceiver. */
  transceivers: Array<{ mid: string | null; direction: string; sender: { track: unknown; replaceTrack: (track: unknown) => Promise<void> }; receiver: { track: { kind: string } } }> = [];
  addIceCandidate = vi.fn(async (_candidate: unknown) => undefined);
  close = vi.fn(() => {
    this.connectionState = 'closed';
  });
  private transceiver(mid: string | null, direction: string) {
    const sender = {
      track: null as unknown,
      replaceTrack: vi.fn(async (track: unknown) => {
        sender.track = track;
        this.senderTrack = track;
      }),
    };
    const t = { mid, direction, sender, receiver: { track: { kind: 'audio' } } };
    this.transceivers.push(t);
    return t;
  }
  addTransceiver = vi.fn((_kind: string, options: { direction: string }) => this.transceiver(null, options.direction));
  getTransceivers = () => this.transceivers;
  /** The track actually negotiated to reach the other player. */
  sentTrack(): unknown {
    return this.transceivers.find((t) => t.mid !== null && t.direction.startsWith('send'))?.sender.track ?? null;
  }
  createOffer = vi.fn(async () => ({ type: 'offer', sdp: 'offer-sdp' }));
  createAnswer = vi.fn(async () => ({ type: 'answer', sdp: 'answer-sdp' }));
  setLocalDescription = vi.fn(async (sdp: { type: string; sdp: string }) => {
    this.localDescription = sdp;
    this.signalingState = sdp.type === 'offer' ? 'have-local-offer' : 'stable';
    if (sdp.type === 'offer') this.transceivers.forEach((t, i) => { t.mid ??= String(i); });
  });
  setRemoteDescription = vi.fn(async (sdp: { type: string; sdp: string }) => {
    this.remoteDescription = sdp;
    this.signalingState = sdp.type === 'offer' ? 'have-remote-offer' : 'stable';
    if (sdp.type === 'offer' && !this.transceivers.some((t) => t.mid !== null)) this.transceiver('0', 'recvonly');
  });
  constructor(options: unknown) {
    this.config = options;
    FakePc.instances.push(this);
  }
}

function rig(localId = 'a', otherId = 'b') {
  FakePc.instances = [];
  FakeAudio.instances = [];
  let signal: (from: string, data: unknown) => void = () => undefined;
  const sent: Array<{ to: string; data: { type: string } }> = [];
  const me = { id: localId, isBot: false, x: 0, y: 0, z: 0, talking: false };
  const players = new Map([
    [localId, me],
    [otherId, { id: otherId, isBot: false, x: 1, y: 0, z: 0, talking: false }],
  ]);
  const game = {
    online: true,
    localId,
    me,
    muted: false,
    opts: { serverUrl: 'ws://localhost:2567' },
    sim: {
      players,
      puzzles: new Map(),
      proximityVoiceGain: () => 1,
      voiceLinkGain: () => 0,
      walkieJammed: () => false,
      canHearWalkie: () => false,
    },
    net: {
      onRtc: (handler: typeof signal) => {
        signal = handler;
      },
      send: (_type: string, msg: (typeof sent)[number]) => sent.push(msg),
    },
  } as unknown as Game;
  const nodes: FakeNode[] = [];
  const node = () => {
    const n = new FakeNode();
    nodes.push(n);
    return n;
  };
  const audio = {
    ctx: {
      currentTime: 0,
      createMediaStreamDestination: node,
      createMediaStreamSource: node,
      createBiquadFilter: node,
      createGain: node,
      createPanner: node,
      createWaveShaper: node,
    },
  } as unknown as GameAudio;
  const voice = new VoiceComms(game, audio);
  return {
    game,
    voice,
    sent,
    players,
    nodes,
    signal: (from: string, data: unknown) => signal(from, data),
  };
}

function mic() {
  const track = { stop: vi.fn() };
  return {
    track,
    stream: { getTracks: () => [track], getAudioTracks: () => [track] },
  };
}

async function settle() {
  for (let i = 0; i < 32; i++) await Promise.resolve();
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('voice capture and peer negotiation', () => {
  it('deduplicates permission, keeps one sendrecv peer, and turns the mic off and on without renegotiating', async () => {
    let grant!: (stream: unknown) => void;
    const permission = new Promise((resolve) => {
      grant = resolve;
    });
    const getUserMedia = vi.fn(() => permission);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        json: async () => ({ iceServers: [{ urls: 'stun:test' }] }),
      })),
    );
    vi.stubGlobal('RTCPeerConnection', FakePc);
    vi.stubGlobal('Audio', FakeAudio);
    const { voice, sent } = rig();
    const first = voice.enableMic();
    const second = voice.enableMic();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    const capture = mic();
    grant(capture.stream);
    await Promise.all([first, second]);
    expect(voice.enabled).toBe(true);
    expect(FakePc.instances).toHaveLength(1);
    const pc = FakePc.instances[0];
    expect(pc.addTransceiver).toHaveBeenCalledWith('audio', {
      direction: 'sendrecv',
    });
    expect(pc.senderTrack).toBe(capture.track);
    expect(pc.sentTrack()).toBe(capture.track);
    expect(sent.filter((s) => s.data.type === 'offer')).toHaveLength(1);

    await voice.disableMic();
    expect(voice.enabled).toBe(false);
    expect(capture.track.stop).toHaveBeenCalledOnce();
    expect(pc.senderTrack).toBeNull();
    expect(pc.close).not.toHaveBeenCalled();
    const secondCapture = mic();
    getUserMedia.mockResolvedValueOnce(secondCapture.stream);
    await voice.enableMic();
    expect(pc.senderTrack).toBe(secondCapture.track);
    expect(FakePc.instances).toHaveLength(1);
    expect(sent.filter((s) => s.data.type === 'offer')).toHaveLength(1);
    voice.dispose();
    expect(secondCapture.track.stop).toHaveBeenCalledOnce();
  });

  it('buffers ICE before the answer and ignores repeated hello', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ json: async () => ({}) })),
    );
    vi.stubGlobal('RTCPeerConnection', FakePc);
    vi.stubGlobal('Audio', FakeAudio);
    const { voice, signal, sent } = rig();
    const ice = { candidate: 'candidate:early' };
    signal('b', { type: 'ice', candidate: ice });
    signal('b', { type: 'hello' });
    signal('b', { type: 'hello' });
    await settle();
    expect(FakePc.instances).toHaveLength(1);
    const pc = FakePc.instances[0];
    expect(pc.addIceCandidate).not.toHaveBeenCalled();
    expect(sent.filter((s) => s.data.type === 'offer')).toHaveLength(1);
    signal('b', { type: 'answer', sdp: { type: 'answer', sdp: 'answer-sdp' } });
    await settle();
    expect(pc.addIceCandidate).toHaveBeenCalledWith(ice);
    voice.dispose();
  });

  it('answers an offer with early ICE and releases remote audio when the player leaves', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ json: async () => ({}) })),
    );
    vi.stubGlobal('RTCPeerConnection', FakePc);
    vi.stubGlobal('Audio', FakeAudio);
    const { voice, signal, sent, players, nodes } = rig('b', 'a');
    const ice = { candidate: 'candidate:early' };
    signal('a', { type: 'ice', candidate: ice });
    signal('a', { type: 'offer', sdp: { type: 'offer', sdp: 'offer-sdp' } });
    await settle();
    const pc = FakePc.instances[0];
    expect(pc.addIceCandidate).toHaveBeenCalledWith(ice);
    expect(sent.filter((s) => s.data.type === 'answer')).toHaveLength(1);
    const remote = mic();
    pc.ontrack?.({ streams: [remote.stream], track: remote.track });
    expect(nodes.some((node) => node.connect.mock.calls.length > 0)).toBe(true);
    // update first sees the player; the following snapshot removes it.
    voice.update();
    players.delete('a');
    voice.update();
    expect(pc.close).toHaveBeenCalledOnce();
    expect(remote.track.stop).toHaveBeenCalledOnce();
    expect(
      nodes
        .filter((node) => node.connect.mock.calls.length > 0)
        .every((node) => node.disconnect.mock.calls.length > 0),
    ).toBe(true);
    expect(FakeAudio.instances[0].pause).toHaveBeenCalledOnce();
    voice.dispose();
  });

  it('stops a late permission grant after disposal and handles malformed or rejected signaling', async () => {
    let grant!: (stream: unknown) => void;
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: () =>
          new Promise((resolve) => {
            grant = resolve;
          }),
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ json: async () => ({}) })),
    );
    vi.stubGlobal('RTCPeerConnection', FakePc);
    vi.stubGlobal('Audio', FakeAudio);
    const { voice, signal, sent } = rig();
    signal('b', { type: 'offer', sdp: null });
    signal('b', { type: 'ice', candidate: 42 });
    expect(FakePc.instances).toHaveLength(0);
    const pending = voice.enableMic();
    voice.dispose();
    const capture = mic();
    grant(capture.stream);
    await pending;
    expect(capture.track.stop).toHaveBeenCalledOnce();
    expect(voice.enabled).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it('keeps a single pending permission request through off/on and catches a rejected answer', async () => {
    let grant!: (stream: unknown) => void;
    const getUserMedia = vi.fn(
      () =>
        new Promise((resolve) => {
          grant = resolve;
        }),
    );
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ json: async () => ({}) })),
    );
    vi.stubGlobal('RTCPeerConnection', FakePc);
    vi.stubGlobal('Audio', FakeAudio);
    const { voice, signal } = rig();
    const stale = voice.enableMic();
    await voice.disableMic();
    const current = voice.enableMic();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    const capture = mic();
    grant(capture.stream);
    await Promise.all([stale, current]);
    expect(voice.enabled).toBe(true);
    expect(capture.track.stop).not.toHaveBeenCalled();
    const pc = FakePc.instances[0];
    pc.setRemoteDescription.mockRejectedValueOnce(new Error('bad answer'));
    signal('b', { type: 'answer', sdp: { type: 'answer', sdp: 'answer-sdp' } });
    await settle();
    expect(voice.lastError).toBe('bad answer');
    voice.dispose();
    expect(capture.track.stop).toHaveBeenCalledOnce();
  });

  it('stops capture immediately if ICE config hangs, then ignores late config work', async () => {
    vi.useFakeTimers();
    const capture = mic();
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: vi.fn(async () => capture.stream) },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => undefined)),
    );
    vi.stubGlobal('RTCPeerConnection', FakePc);
    vi.stubGlobal('Audio', FakeAudio);
    const { voice, sent } = rig();
    const enabling = voice.enableMic();
    await settle();
    expect(voice.enabled).toBe(true);
    await voice.disableMic();
    expect(capture.track.stop).toHaveBeenCalledOnce();
    expect(voice.enabled).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    await enabling;
    expect(FakePc.instances).toHaveLength(0);
    expect(sent).toHaveLength(0);
    voice.dispose();
  });

  it('starts one receive-capable call when a human joins after the local player with mic off', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        json: async () => ({ iceServers: [{ urls: 'turn:test' }] }),
      })),
    );
    vi.stubGlobal('RTCPeerConnection', FakePc);
    vi.stubGlobal('Audio', FakeAudio);
    const { voice, players, sent } = rig();
    const remote = players.get('b')!;
    players.delete('b');
    voice.update();
    expect(FakePc.instances).toHaveLength(0);
    players.set('b', remote);
    voice.update();
    await settle();
    expect(voice.enabled).toBe(false);
    expect(FakePc.instances).toHaveLength(1);
    expect(FakePc.instances[0].config).toEqual({
      iceServers: [{ urls: 'turn:test' }],
    });
    expect(FakePc.instances[0].senderTrack).toBeNull();
    expect(sent.filter((s) => s.data.type === 'offer')).toHaveLength(1);
    voice.update();
    await settle();
    expect(sent.filter((s) => s.data.type === 'offer')).toHaveLength(1);
    voice.dispose();
  });

  it.each([true, false])('the answering player sends their microphone back on the offered m-line (mic on before offer: %s)', async (micFirst) => {
    const capture = mic();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => capture.stream) } });
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({}) })));
    vi.stubGlobal('RTCPeerConnection', FakePc);
    vi.stubGlobal('Audio', FakeAudio);
    const { voice, signal, sent } = rig('b', 'a');
    if (micFirst) await voice.enableMic();
    signal('a', { type: 'offer', sdp: { type: 'offer', sdp: 'offer-sdp' } });
    await settle();
    if (!micFirst) await voice.enableMic();
    await settle();
    const pc = FakePc.instances[0];
    expect(pc.addTransceiver).not.toHaveBeenCalled();
    expect(pc.transceivers).toHaveLength(1);
    expect(pc.transceivers[0].direction).toBe('sendrecv');
    expect(pc.sentTrack()).toBe(capture.track);
    expect(sent.filter((s) => s.data.type === 'answer')).toHaveLength(1);
    await voice.disableMic();
    expect(pc.sentTrack()).toBeNull();
    voice.dispose();
  });

  it('waits for ICE config before answering an early offer', async () => {
    let resolveConfig!: (response: unknown) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise((resolve) => {
            resolveConfig = resolve;
          }),
      ),
    );
    vi.stubGlobal('RTCPeerConnection', FakePc);
    vi.stubGlobal('Audio', FakeAudio);
    const { voice, signal, sent } = rig('b', 'a');
    signal('a', { type: 'offer', sdp: { type: 'offer', sdp: 'offer-sdp' } });
    await settle();
    expect(FakePc.instances).toHaveLength(0);
    resolveConfig({
      json: async () => ({ iceServers: [{ urls: 'turn:test' }] }),
    });
    await settle();
    expect(FakePc.instances[0].config).toEqual({
      iceServers: [{ urls: 'turn:test' }],
    });
    expect(sent.filter((s) => s.data.type === 'answer')).toHaveLength(1);
    voice.dispose();
  });
});

it.each([true, false])('soundproof/headphone gates silence both WebAudio voice routes immediately (radio jammed: %s)', async (jammed) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ json: async () => ({}) })),
  );
  vi.stubGlobal('RTCPeerConnection', FakePc);
  vi.stubGlobal('Audio', FakeAudio);
  const { voice, game, signal, nodes } = rig('b', 'a');
  signal('a', { type: 'offer', sdp: { type: 'offer', sdp: 'offer-sdp' } });
  await settle();
  const remote = mic();
  FakePc.instances[0].ontrack?.({
    streams: [remote.stream],
    track: remote.track,
  });
  game.sim.proximityVoiceGain = () => 0;
  game.sim.walkieJammed = () => jammed;
  voice.update();
  expect(
    nodes.filter((n) =>
      n.gain.setValueAtTime.mock.calls.some((call) => call[0] === 0),
    ),
  ).toHaveLength(2);
  voice.dispose();
});

it('an intercom or live microphone carries a voice through soundproofing at full volume', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ json: async () => ({}) })),
  );
  vi.stubGlobal('RTCPeerConnection', FakePc);
  vi.stubGlobal('Audio', FakeAudio);
  const { voice, game, signal, nodes } = rig('b', 'a');
  signal('a', { type: 'offer', sdp: { type: 'offer', sdp: 'offer-sdp' } });
  await settle();
  const remote = mic();
  FakePc.instances[0].ontrack?.({
    streams: [remote.stream],
    track: remote.track,
  });
  // 40 m away behind sealed glass, but patched through a voice link.
  (game.sim.players.get('a') as { x: number }).x = 40;
  game.sim.proximityVoiceGain = () => 0;
  (game.sim as unknown as { voiceLinkGain: () => number }).voiceLinkGain = () => 1;
  voice.update();
  expect(nodes.some((n) => n.gain.setTargetAtTime.mock.calls.some((call) => call[0] === 1))).toBe(true);
  voice.dispose();
});

it('reports link, receive and refused-playback state for playtest diagnostics', async () => {
  class RefusedAudio extends FakeAudio {
    paused = true;
    override play = vi.fn(async () => { throw new Error('NotAllowedError'); });
  }
  vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({}) })));
  vi.stubGlobal('RTCPeerConnection', FakePc);
  vi.stubGlobal('Audio', RefusedAudio);
  const { voice, signal } = rig('b', 'a');
  expect(voice.diagnostics()).toMatchObject({ remote: 1, connected: 0, pending: [], receiving: 0, output: 'idle' });
  signal('a', { type: 'offer', sdp: { type: 'offer', sdp: 'offer-sdp' } });
  await settle();
  const pc = FakePc.instances[0];
  pc.ontrack?.({ streams: [{ getTracks: () => [] }], track: {} });
  expect(voice.diagnostics().pending).toEqual(['new']);
  pc.connectionState = 'connected';
  await settle();
  expect(voice.diagnostics()).toMatchObject({ remote: 1, connected: 1, pending: [], receiving: 1, output: 'blocked' });
  voice.dispose();
});

describe('recovering one voice link without rejoining the room', () => {
  function mesh(local = 'a', other = 'b') {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({}) })));
    vi.stubGlobal('RTCPeerConnection', FakePc);
    vi.stubGlobal('Audio', FakeAudio);
    const capture = mic();
    const request = vi.fn(async () => capture.stream);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: request } });
    return { ...rig(local, other), capture, request };
  }

  it('only rebuilds the broken link and keeps the same enabled microphone', async () => {
    const { voice, players, capture, request, sent } = mesh();
    players.set('c', { ...players.get('b')!, id: 'c' });
    await voice.enableMic();
    const [broken, healthy] = FakePc.instances;
    broken.connectionState = 'failed';
    healthy.connectionState = 'connected';
    voice.update();
    await settle();
    expect(broken.close).toHaveBeenCalledOnce();
    expect(healthy.close).not.toHaveBeenCalled();
    expect(FakePc.instances).toHaveLength(3);
    expect(FakePc.instances[2].sentTrack()).toBe(capture.track);
    expect(request).toHaveBeenCalledOnce();
    expect(sent.filter(m => m.data.type === 'offer').map(m => m.to)).toEqual(['b', 'c', 'b']);
    voice.dispose();
  });

  it('lets the answerer request a fresh offer once and ignores stale negotiation messages', async () => {
    const { voice, signal, sent, request } = mesh('b', 'a');
    const offer = (attempt: number) => signal('a', { type: 'offer', attempt, sdp: { type: 'offer', sdp: 'offer-' + attempt } });
    offer(1);
    await settle();
    FakePc.instances[0].connectionState = 'closed';
    voice.update();
    voice.update();
    await settle();
    expect(sent.filter(m => m.data.type === 'retry')).toEqual([{ to: 'a', data: { type: 'retry', attempt: 1 } }]);
    offer(2);
    offer(1);
    signal('a', { type: 'ice', attempt: 1, candidate: { candidate: 'stale' } });
    await settle();
    expect(FakePc.instances).toHaveLength(2);
    expect(FakePc.instances[1].remoteDescription?.sdp).toBe('offer-2');
    expect(FakePc.instances[1].addIceCandidate).not.toHaveBeenCalled();
    expect(FakePc.instances[1].sentTrack()).toBeNull();
    expect(sent.filter(m => m.data.type === 'answer')).toHaveLength(2);
    expect(request).not.toHaveBeenCalled();
    voice.dispose();
  });

  it('takes only one restart request per current offer and ignores a late answer', async () => {
    const { voice, signal, sent } = mesh();
    voice.update();
    await settle();
    const retry = { type: 'retry', attempt: 1 };
    signal('b', retry);
    signal('b', retry);
    signal('b', { type: 'answer', attempt: 1, sdp: { type: 'answer', sdp: 'late' } });
    await settle();
    expect(sent.filter(m => m.data.type === 'offer')).toHaveLength(2);
    expect(FakePc.instances[1].remoteDescription).toBeNull();
    voice.dispose();
  });

  it('tolerates a brief interruption, recovers a lost offer and bounds retries for unreachable peers', async () => {
    const { voice, sent, players } = mesh();
    voice.update();
    await settle();
    const first = FakePc.instances[0];
    first.connectionState = 'disconnected';
    voice.update();
    vi.advanceTimersByTime(2500);
    first.connectionState = 'connected';
    voice.update();
    expect(first.close).not.toHaveBeenCalled();
    first.connectionState = 'disconnected';
    voice.update();
    vi.advanceTimersByTime(6500);
    voice.update();
    await settle();
    expect(FakePc.instances).toHaveLength(2);
    vi.advanceTimersByTime(16_000);
    voice.update();
    await settle();
    expect(FakePc.instances).toHaveLength(3);
    for (let i = 0; i < 30; i++) {
      FakePc.instances.at(-1)!.connectionState = 'failed';
      vi.advanceTimersByTime(500);
      voice.update();
      await settle();
    }
    expect(sent.filter(m => m.data.type === 'offer')).toHaveLength(4);
    players.delete('b');
    voice.update();
    vi.advanceTimersByTime(90_000);
    voice.update();
    await settle();
    expect(FakePc.instances).toHaveLength(4);
    voice.dispose();
  });
});
