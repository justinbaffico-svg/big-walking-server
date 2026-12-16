import { HUT, unrotateY, type PlayerState } from '@bigwalk/shared';
import type { Game } from '../game/Game';
import { defaultServerUrl } from '../game/net';
import type { GameAudio } from '../fx/Audio';

/**
 * Proximity spatial voice + 4-channel walkie-talkies over a WebRTC peer mesh (the room server only
 * relays signalling). Each remote voice is routed two ways in WebAudio:
 *   proximity: HRTF panner, 0-6 m clear, fades to silence at 30 m (nobody across the island hears
 *              you unless you key the walkie), muffled through the wire-mesh hut
 *   walkie:    band-passed 350-2800 Hz, soft clipped, with hiss + squelch chirps, heard island-wide
 *              when the speaker holds push-to-talk on your channel.
 */

interface Peer {
  pc: RTCPeerConnection;
  attempt: number;
  unhealthySince: number | null;
  retryRequested: boolean;
  /** Null on the answering side until the remote offer has created the negotiated audio transceiver. */
  sender: RTCRtpSender | null;
  senderTask: Promise<void>;
  el: HTMLAudioElement;
  stream?: MediaStream;
  source?: MediaStreamAudioSourceNode;
  muffle?: BiquadFilterNode;
  prox?: GainNode;
  panner?: PannerNode;
  hp?: BiquadFilterNode;
  lp?: BiquadFilterNode;
  shaper?: WaveShaperNode;
  walkie?: GainNode;
  wasTalking: boolean;
  seenInRoom: boolean;
}

// Older clients do not tag offers. Their first exchange still works unchanged.
type Signal = { attempt?: number } & (
  { type: 'hello' } | { type: 'retry'; attempt: number } |
  { type: 'offer' | 'answer'; sdp: RTCSessionDescriptionInit } |
  { type: 'ice'; candidate: RTCIceCandidateInit }
);

/** Voice health for playtesters: counts and states only, never audio or identities. */
export interface VoiceDiagnostics {
  /** Other humans in the room. */
  remote: number;
  /** Peer connections that reached `connected`. */
  connected: number;
  /** Every other peer's RTCPeerConnection state, e.g. `connecting` or `failed` (TURN needed). */
  pending: string[];
  /** Peers whose audio track has arrived. */
  receiving: number;
  /** The single voice playback element: not created yet, playing, or refused by the browser. */
  output: 'idle' | 'playing' | 'blocked';
  /** WebAudio context state (`interrupted` is Safari's phone-call / app-switch state). */
  audio: string;
  error: string | null;
}

const DEFAULT_ICE: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

/** The room server's HTTP origin for a ws(s):// room URL. */
function httpOrigin(wsUrl: string): string {
  return wsUrl.replace(/^ws/, 'http').replace(/\/+$/, '');
}

export class VoiceComms {
  private peers = new Map<string, Peer>();
  private signalTasks = new Map<string, Promise<void>>();
  private pendingIce = new Map<string, Array<{ candidate: RTCIceCandidateInit; attempt?: number }>>();
  private retries = new Map<string, number[]>();
  private discovered = new Set<string>();
  private mic: MediaStream | null = null;
  private micRequest: Promise<MediaStream> | null = null;
  private enableTask: Promise<void> | null = null;
  private micEpoch = 0;
  private wantMic = false;
  private disposed = false;
  private localTalking = false;
  /** All voice audio is mixed here and played through an <audio> element, so the browser's echo
   * cancellation can hear it and keep your mic from feeding other players' voices back round. */
  private out: MediaStreamAudioDestinationNode | null = null;
  /** STUN + optional TURN relays handed out by the server (/config). */
  private ice: RTCIceServer[] = DEFAULT_ICE;
  private outEl: HTMLAudioElement | null = null;
  private outBlocked = false;
  enabled = false;
  lastError: string | null = null;

  constructor(
    private game: Game,
    private audio: GameAudio,
  ) {
    game.net?.onRtc((from, data) => {
      if (this.disposed || !from || from === this.game.localId || !this.validSignal(data)) return;
      void this.queueSignal(from, () => this.onSignal(from, data)).catch((error) => this.report(error));
    });
    this.iceReady = this.loadIce();
  }

  private iceReady: Promise<void>;

  private async loadIce(): Promise<void> {
    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timeoutId = setTimeout(() => {
        controller.abort();
        reject(new Error('Voice ICE configuration timed out'));
      }, 5000);
    });
    try {
      const url = this.game.opts.serverUrl ?? defaultServerUrl();
      const response = await Promise.race([fetch(`${httpOrigin(url)}/config`, { signal: controller.signal }), timeout]);
      const cfg = (await Promise.race([response.json(), timeout])) as { iceServers?: RTCIceServer[] };
      if (!this.disposed && Array.isArray(cfg?.iceServers) && cfg.iceServers.length) this.ice = cfg.iceServers;
    } catch {
      /* older server: STUN only */
    } finally {
      clearTimeout(timeoutId);
      controller.abort();
    }
  }

  private send(to: string, data: Signal): void {
    if (this.disposed) return;
    this.game.net?.send('rtc', { to, data });
  }

  private report(error: unknown): void {
    this.lastError = error instanceof Error ? error.message : String(error);
  }

  private validSignal(data: unknown): data is Signal {
    if (!data || typeof data !== 'object') return false;
    const s = data as Partial<Signal>;
    if (s.attempt !== undefined && (!Number.isSafeInteger(s.attempt) || s.attempt < 1)) return false;
    if (s.type === 'retry') return s.attempt !== undefined;
    if (s.type === 'hello') return true;
    if (s.type === 'offer' || s.type === 'answer') return !!s.sdp && s.sdp.type === s.type && typeof s.sdp.sdp === 'string';
    return s.type === 'ice' && !!s.candidate && typeof s.candidate.candidate === 'string';
  }

  /** Serialize signaling from each remote player so offer/answer and ICE cannot overtake each other. */
  private queueSignal(id: string, action: () => Promise<void>): Promise<void> {
    const previous = this.signalTasks.get(id) ?? Promise.resolve();
    const task = previous.catch(() => undefined).then(action);
    this.signalTasks.set(id, task);
    void task.then(
      () => { if (this.signalTasks.get(id) === task) this.signalTasks.delete(id); },
      () => { if (this.signalTasks.get(id) === task) this.signalTasks.delete(id); },
    );
    return task;
  }

  private humans(): PlayerState[] {
    return [...this.game.sim.players.values()].filter((p) => !p.isBot && p.id !== this.game.localId);
  }

  async enableMic(): Promise<void> {
    if (this.enabled || !this.game.online || this.disposed) return;
    if (this.enableTask) return this.enableTask;
    this.wantMic = true;
    const epoch = ++this.micEpoch;
    // Request capture in the user gesture. Reuse a still-pending permission prompt after off/on.
    if (!this.micRequest) {
      const request = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      this.micRequest = request;
      void request.then(
        () => { if (this.micRequest === request) this.micRequest = null; },
        () => { if (this.micRequest === request) this.micRequest = null; },
      );
    }
    const task = (async () => {
      const stream = await this.micRequest!;
      if (this.disposed || epoch !== this.micEpoch || !this.wantMic) {
        if (this.disposed || !this.wantMic) stream.getTracks().forEach((track) => track.stop());
        return;
      }
      if (!stream.getAudioTracks().length) {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error('Microphone returned no audio track');
      }
      this.mic = stream;
      this.enabled = true;
      try {
        await Promise.all([...this.peers.values()].map((peer) => this.syncSender(peer)));
        await this.iceReady;
        if (this.disposed || epoch !== this.micEpoch || !this.wantMic) return;
        const me = this.game.localId;
        const calls = this.humans().map((player) => me < player.id
          ? this.queueSignal(player.id, () => this.call(player.id))
          : Promise.resolve(this.send(player.id, { type: 'hello' })));
        for (const result of await Promise.allSettled(calls)) if (result.status === 'rejected') this.report(result.reason);
      } catch (error) {
        // Capture is still live; a signaling failure does not make microphone permission fail.
        this.report(error);
      }
    })();
    this.enableTask = task;
    void task.then(
      () => { if (this.enableTask === task) this.enableTask = null; },
      (error) => { this.report(error); if (this.enableTask === task) this.enableTask = null; },
    );
    return task;
  }

  /** Stops capture immediately while leaving remote voice connections available for listening. */
  async disableMic(): Promise<void> {
    this.wantMic = false;
    ++this.micEpoch;
    this.enableTask = null;
    this.enabled = false;
    this.mic?.getTracks().forEach((track) => track.stop());
    this.mic = null;
    await Promise.all([...this.peers.values()].map((peer) => this.syncSender(peer)));
  }

  private syncSender(peer: Peer): Promise<void> {
    const task = peer.senderTask.catch(() => undefined).then(async () => {
      if (this.disposed || !peer.sender || ![...this.peers.values()].includes(peer)) return;
      await peer.sender.replaceTrack(this.mic?.getAudioTracks()[0] ?? null);
    });
    peer.senderTask = task.catch((error) => this.report(error));
    return peer.senderTask;
  }

  private makePeer(id: string, attempt: number): Peer {
    const existing = this.peers.get(id);
    if (existing && existing.attempt === attempt) return existing;
    if (existing) this.removePeer(id);
    const pc = new RTCPeerConnection({ iceServers: this.ice });
    const el = new Audio();
    el.muted = true; // Chrome only feeds remote WebRTC audio into WebAudio when it is attached to an element.
    // The caller (lower session ID) offers one sendrecv m-line even before mic permission; replaceTrack can
    // turn capture on later. The answerer adopts the transceiver the offer creates: browsers never pair a
    // remote offer with a locally added transceiver, so adding one here would answer recvonly (one-way voice).
    const sender = this.game.localId < id ? pc.addTransceiver('audio', { direction: 'sendrecv' }).sender : null;
    const peer: Peer = { pc, attempt, unhealthySince: performance.now(), retryRequested: false,
      sender, senderTask: Promise.resolve(), el, wasTalking: false, seenInRoom: this.game.sim.players.has(id) };
    pc.onicecandidate = (e) => {
      if (e.candidate && this.peers.get(id) === peer) this.send(id, { type: 'ice', attempt, candidate: e.candidate.toJSON() });
    };
    pc.ontrack = (e) => {
      if (this.disposed || this.peers.get(id) !== peer) return;
      const stream = e.streams[0] ?? new MediaStream([e.track]);
      el.srcObject = stream;
      void el.play().catch(() => undefined);
      this.wire(peer, stream);
    };
    this.peers.set(id, peer);
    if (this.mic) void this.syncSender(peer);
    return peer;
  }

  private async call(id: string, attempt?: number): Promise<void> {
    if (this.disposed || this.game.localId >= id) return;
    await this.iceReady;
    if (this.disposed || !this.game.sim.players.has(id)) return;
    const peer = this.makePeer(id, attempt ?? this.peers.get(id)?.attempt ?? 1);
    if (peer.pc.signalingState !== 'stable' || peer.pc.localDescription) return;
    await peer.senderTask;
    const offer = await peer.pc.createOffer();
    await peer.pc.setLocalDescription(offer);
    if (!this.disposed && this.peers.get(id) === peer) this.send(id, { type: 'offer', attempt: peer.attempt, sdp: peer.pc.localDescription ?? offer });
  }

  /** Only the original caller can replace a pair. Leave healthy links and capture untouched. */
  private async retry(id: string, peer: Peer): Promise<void> {
    if (this.disposed || this.peers.get(id) !== peer || !this.game.sim.players.has(id)) return;
    if (this.game.localId > id) {
      if (!peer.retryRequested) this.send(id, { type: 'retry', attempt: peer.attempt });
      peer.retryRequested = true;
      return;
    }
    const now = performance.now();
    const recent = (this.retries.get(id) ?? []).filter(t => now - t < 60_000);
    if (recent.length >= 3) return;
    this.retries.set(id, [...recent, now]);
    await this.call(id, peer.attempt + 1);
  }

  private maintainLink(id: string, peer: Peer, now: number): void {
    const state = peer.pc.connectionState;
    if (state === 'connected') {
      peer.unhealthySince = null;
      peer.retryRequested = false;
      return;
    }
    if (peer.retryRequested || this.signalTasks.has(id)) return;
    peer.unhealthySince ??= now;
    // Disconnected can be a brief Wi-Fi hiccup. A lost offer may never leave "new".
    const grace = state === 'failed' || state === 'closed' ? 0 : state === 'disconnected' ? 6000 : 15_000;
    if (now - peer.unhealthySince < grace) return;
    const history = this.retries.get(id);
    if (history && history.length >= 3 && now - history[0] < 60_000) return;
    void this.queueSignal(id, () => this.retry(id, peer)).catch(error => this.report(error));
  }

  private async onSignal(from: string, s: Signal): Promise<void> {
    if (this.disposed) return;
    if (s.type === 'hello') {
      if (this.game.localId < from) await this.call(from);
    } else if (s.type === 'retry') {
      const peer = this.peers.get(from);
      if (this.game.localId < from && peer?.attempt === s.attempt) await this.retry(from, peer);
    } else if (s.type === 'offer') {
      if (from >= this.game.localId) return;
      await this.iceReady;
      if (this.disposed) return;
      const existing = this.peers.get(from);
      if (existing && (s.attempt ?? 1) <= existing.attempt) return;
      const peer = this.makePeer(from, s.attempt ?? 1);
      if (peer.pc.signalingState !== 'stable') return;
      await peer.senderTask;
      await peer.pc.setRemoteDescription(s.sdp);
      this.adoptOfferedAudio(peer);
      await this.drainIce(from, peer);
      const answer = await peer.pc.createAnswer();
      await peer.pc.setLocalDescription(answer);
      if (!this.disposed && this.peers.get(from) === peer) this.send(from, { type: 'answer', attempt: peer.attempt, sdp: peer.pc.localDescription ?? answer });
    } else if (s.type === 'answer') {
      const peer = this.peers.get(from);
      if (!peer || from <= this.game.localId || peer.pc.signalingState !== 'have-local-offer') return;
      if (s.attempt !== undefined && s.attempt !== peer.attempt) return;
      await peer.pc.setRemoteDescription(s.sdp);
      await this.drainIce(from, peer);
    } else if (s.type === 'ice') {
      const peer = this.peers.get(from);
      if (peer && s.attempt !== undefined && s.attempt < peer.attempt) return;
      if (peer?.pc.remoteDescription && (s.attempt === undefined || s.attempt === peer.attempt)) await peer.pc.addIceCandidate(s.candidate).catch((error) => this.report(error));
      else {
        const pending = this.pendingIce.get(from) ?? [];
        if (pending.length < 64) pending.push(s);
        this.pendingIce.set(from, pending);
      }
    }
  }

  /** Answer sendrecv on the offered audio m-line so this player's microphone reaches the caller too. */
  private adoptOfferedAudio(peer: Peer): void {
    if (peer.sender) return;
    const transceiver = peer.pc.getTransceivers().find((t) => t.mid !== null && t.receiver.track.kind === 'audio');
    if (!transceiver) return;
    transceiver.direction = 'sendrecv';
    peer.sender = transceiver.sender;
    void this.syncSender(peer);
  }

  private async drainIce(id: string, peer: Peer): Promise<void> {
    const pending = this.pendingIce.get(id) ?? [];
    this.pendingIce.delete(id);
    for (const { candidate, attempt } of pending) {
      if (this.disposed || this.peers.get(id) !== peer) return;
      if (attempt !== undefined && attempt !== peer.attempt) continue;
      await peer.pc.addIceCandidate(candidate).catch((error) => this.report(error));
    }
  }

  private unwire(peer: Peer): void {
    for (const node of [peer.source, peer.muffle, peer.prox, peer.panner, peer.hp, peer.lp, peer.shaper, peer.walkie]) node?.disconnect();
    peer.source = peer.muffle = peer.prox = peer.panner = peer.hp = peer.lp = peer.shaper = peer.walkie = undefined;
  }

  private removePeer(id: string): void {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    peer.pc.onicecandidate = null;
    peer.pc.ontrack = null;
    peer.pc.close();
    this.unwire(peer);
    peer.el.pause();
    peer.el.srcObject = null;
    peer.stream?.getTracks().forEach((track) => track.stop());
  }

  private output(ctx: AudioContext): AudioNode {
    if (!this.out) {
      this.out = ctx.createMediaStreamDestination();
      this.outEl = new Audio();
      this.outEl.autoplay = true;
      this.outEl.srcObject = this.out.stream;
      this.outEl.play().then(() => { this.outBlocked = false; }, () => { this.outBlocked = true; });
    }
    return this.out;
  }

  diagnostics(): VoiceDiagnostics {
    const peers = [...this.peers.values()];
    return {
      remote: this.humans().length,
      connected: peers.filter((p) => p.pc.connectionState === 'connected').length,
      pending: peers.map((p) => p.pc.connectionState).filter((state) => state !== 'connected'),
      receiving: peers.filter((p) => !!p.stream).length,
      output: !this.outEl ? 'idle' : this.outBlocked || this.outEl.paused ? 'blocked' : 'playing',
      audio: this.audio.ctx ? String(this.audio.ctx.state) : 'none',
      error: this.lastError,
    };
  }

  private wire(peer: Peer, stream: MediaStream): void {
    this.unwire(peer);
    peer.stream = stream;
    const ctx = this.audio.ctx;
    if (!ctx) return;
    const out = this.output(ctx);
    const src = ctx.createMediaStreamSource(stream);
    // Proximity path
    const muffle = ctx.createBiquadFilter();
    muffle.type = 'lowpass';
    muffle.frequency.value = 18000;
    const prox = ctx.createGain();
    prox.gain.value = 0;
    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'linear';
    panner.refDistance = 1;
    panner.maxDistance = 1000;
    panner.rolloffFactor = 0;
    src.connect(muffle).connect(prox).connect(panner).connect(out);
    // Walkie path: telephone band + soft clipping
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 350;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2800;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * 2 - 1;
      curve[i] = Math.tanh(x * 3);
    }
    shaper.curve = curve;
    const walkie = ctx.createGain();
    walkie.gain.value = 0;
    src.connect(hp).connect(lp).connect(shaper).connect(walkie).connect(out);
    Object.assign(peer, { source: src, muffle, prox, panner, hp, lp, shaper, walkie });
  }

  private hutSide(p: { x: number; z: number }): 'outside' | 'observer' | 'workshop' {
    const rt = this.game.sim.puzzles.get('01-blue-pegboard');
    if (!rt) return 'outside';
    const f = rt.geom.frame;
    const l = unrotateY(p.x - f.x, p.z - f.z, f.yaw);
    if (Math.abs(l.x) > HUT.hx || Math.abs(l.z) > HUT.wallZ) return 'outside';
    return l.z < HUT.partitionZ ? 'observer' : 'workshop';
  }

  /** Per-frame gain/position update + squelch chirps. */
  update(): void {
    if (this.disposed) return;
    const now = performance.now();
    for (const [id, peer] of this.peers) {
      if (this.game.sim.players.has(id)) {
        peer.seenInRoom = true;
        this.maintainLink(id, peer, now);
      }
      else if (peer.seenInRoom) {
        this.removePeer(id);
        this.pendingIce.delete(id);
        this.retries.delete(id);
        this.discovered.delete(id);
      }
    }
    for (const id of this.discovered) {
      if (!this.game.sim.players.has(id)) this.discovered.delete(id);
    }
    // The lower session ID starts the listen-capable mesh, even when neither mic is enabled.
    for (const player of this.humans()) {
      if (this.game.localId >= player.id || this.discovered.has(player.id)) continue;
      this.discovered.add(player.id);
      if (!this.peers.has(player.id) && !this.signalTasks.has(player.id)) {
        void this.queueSignal(player.id, () => this.call(player.id)).catch((error) => this.report(error));
      }
    }
    const ctx = this.audio.ctx;
    const me = this.game.me;
    if (!ctx || !me) return;
    const t = ctx.currentTime;
    if (this.outEl) this.outEl.muted = this.game.muted;
    if (me.talking !== this.localTalking) {
      this.localTalking = me.talking;
      this.chirp(me.talking);
    }
    for (const [id, peer] of this.peers) {
      const p = this.game.sim.players.get(id);
      if (!p) continue;
      if (!peer.prox || !peer.panner || !peer.walkie || !peer.muffle) continue;
      const d = Math.hypot(p.x - me.x, p.y - me.y, p.z - me.z);
      // Proximity only: full voice up close, smooth fade, silent past 30 m.
      const k = Math.min(1, Math.max(0, (d - 6) / 24));
      let gain = (1 - k) * (1 - k) * this.game.sim.proximityVoiceGain(p, me);
      const a = this.hutSide(me);
      const b = this.hutSide(p);
      let muffled = a !== b && (a !== 'outside' || b !== 'outside');
      if (muffled) gain *= a !== 'outside' && b !== 'outside' ? 0.35 : 0.55;
      // Intercoms and live microphones patch a voice straight through, one way, at full volume.
      const link = this.game.sim.voiceLinkGain(p, me);
      if (link > gain) {
        gain = link;
        muffled = false;
      }
      peer.muffle.frequency.setTargetAtTime(muffled ? 320 : 18000, t, 0.05);
      const onAir = this.game.sim.canHearWalkie(p, me);
      if (gain === 0) peer.prox.gain.setValueAtTime(0, t);
      else peer.prox.gain.setTargetAtTime(gain * (onAir ? 0.6 : 1), t, 0.05);
      if (!onAir) peer.walkie.gain.setValueAtTime(0, t);
      else peer.walkie.gain.setTargetAtTime(onAir ? 0.9 : 0, t, 0.03);
      peer.panner.positionX.value = p.x;
      peer.panner.positionY.value = p.y + 1.9;
      peer.panner.positionZ.value = p.z;
      if (onAir !== peer.wasTalking) {
        peer.wasTalking = onAir;
        this.chirp(onAir);
      }
    }
  }

  private chirp(on: boolean): void {
    const me = this.game.me;
    if (!me) return;
    this.audio.play(on ? 'tick' : 'ratchet', me.x, me.y + 1.2, me.z);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.wantMic = false;
    ++this.micEpoch;
    this.enabled = false;
    this.mic?.getTracks().forEach((t) => t.stop());
    this.mic = null;
    for (const id of this.peers.keys()) this.removePeer(id);
    this.discovered.clear();
    this.retries.clear();
    this.pendingIce.clear();
    this.outEl?.pause();
    if (this.outEl) this.outEl.srcObject = null;
    this.outEl = null;
    this.out?.stream.getTracks().forEach((track) => track.stop());
    this.out?.disconnect();
    this.out = null;
  }
}
