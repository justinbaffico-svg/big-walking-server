import { CloseCode, Room, type Client, type RoomException, type RoomMethodName } from '@colyseus/core';
import { createCheckpointSim, createIslandSim, getCheckpoint, PROTOCOL_MISMATCH, PROTOCOL_VERSION, SERVER_TICK_HZ, SnapshotEncoder, timeOfDayOffset, type SimAction, type TransformMsg, type WorldSim } from '@bigwalk/shared';
import { activeCrews } from './crews';
import { saveStore, validateCrewCode } from './saves';

export const BOT_NAMES = ['Gumnut', 'Wattle', 'Bilby', 'Quokka', 'Banksia', 'Numbat'];

interface JoinOptions {
  name?: string;
  bots?: number;
  palette?: number;
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/**
 * One island session. The room owns the authoritative WorldSim (puzzles, items, stacking, bots);
 * clients own their own locomotion and stream transforms at 20 Hz. Every tick broadcasts a delta against the
 * previous broadcast (see shared/net/snapshotDelta.ts); joining or recovering clients get the full baseline.
 */
export class IslandRoom extends Room {
  override maxClients = 4;
  sim!: WorldSim;
  private snaps = new SnapshotEncoder();
  private botSeq = 0;
  private code = '';
  private readonly createdAt = performance.now();
  private savedAt: string | null = null;
  private saveError: string | null = null;

  override onCreate(options: { unlock?: boolean; save?: string; checkpoint?: string; tod?: unknown } = {}) {
    const requestedCheckpoint = options.checkpoint ?? (options.unlock ? 'CP-OPEN' : undefined);
    const checkpoint = typeof requestedCheckpoint === 'string' ? getCheckpoint(requestedCheckpoint)?.code : undefined;
    // Also guard direct room creation: a checkpoint can never become a writer for an existing save.
    if (requestedCheckpoint !== undefined && options.save !== undefined) throw new Error('A checkpoint starts a new island. Remove the existing crew code.');
    if (requestedCheckpoint !== undefined && !checkpoint) throw new Error('Unknown checkpoint code. Choose one from Checkpoints.');
    // One deal per fresh crew. Resumes take their seed from importSave below.
    const seed = options.save === undefined ? crypto.getRandomValues(new Uint32Array(1))[0] : undefined;
    this.sim = checkpoint ? createCheckpointSim(checkpoint, seed) : createIslandSim({ seed });
    // Test shortcut belongs to the island creator; saved/live crews always keep their own clock.
    if (options.save === undefined) this.sim.dayOffset = timeOfDayOffset(options.tod);
    this.code = options.save === undefined ? saveStore.newCode((code) => activeCrews.has(code)) : validateCrewCode(options.save);
    if (activeCrews.has(this.code)) throw new Error('This crew already has a live island. Join it using the crew code.');
    // Loading/initial disk write is synchronous: no other creation can acquire this code between them.
    // A bad/missing save is an error, never a fresh island that overwrites existing progress.
    if (options.save !== undefined) this.sim.importSave(saveStore.load(this.code));
    const initial = this.sim.exportSave();
    saveStore.write(this.code, initial);
    this.savedAt = initial.savedAt;
    activeCrews.set(this.code, this.roomId);
    void this.setPrivate(true);
    this.setPatchRate(null);
    this.snaps.encode(this.sim.snapshot());
    // The SDK resolves join before callers can install listeners; respond after the client is ready.
    this.onMessage('ready', (client: Client) => {
      client.send('welcome', { id: client.sessionId, ...this.baseline() });
      client.send('crew', this.crewStatus());
    });
    // A client that missed a delta (it should not happen on an ordered socket) asks for the baseline again.
    this.onMessage('resync', (client: Client) => client.send('full', this.baseline()));

    this.onMessage('tf', (client: Client, t: TransformMsg) => {
      if (![t?.x, t?.y, t?.z, t?.yaw, t?.pitch].every(finite)) return;
      this.sim.setTransform(client.sessionId, t);
    });
    this.onMessage('act', (client: Client, action: SimAction) => {
      if (!action || typeof action.type !== 'string') return;
      this.sim.act(client.sessionId, action);
    });
    this.onMessage('bots', (client: Client, n: number) => this.addBots(Math.max(0, Math.min(3, Number(n) || 0)), client.sessionId));
    // WebRTC signalling relay for proximity voice / walkie-talkies.
    this.onMessage('rtc', (client: Client, msg: { to: string; data: unknown }) => {
      const target = this.clients.find((c) => c.sessionId === msg?.to);
      target?.send('rtc', { from: client.sessionId, data: msg.data });
    });

    // Measure our own frame time: with patches disabled, Colyseus 0.18 also ticks the room clock from a
    // 16.6 ms fallback interval, so the delta it hands this callback covers only the time since that
    // tick and the world ran at about a quarter of real time.
    let last = performance.now();
    this.setSimulationInterval(() => {
      const now = performance.now();
      this.step((now - last) / 1000);
      last = now;
    }, 1000 / SERVER_TICK_HZ);
    this.clock.setInterval(() => { if (this.clients.length) this.saveProgress(); }, 60_000);
  }

  private crewStatus() {
    return { code: this.code, savedAt: this.savedAt, status: this.saveError ? 'error' : 'saved', ...(this.sim.checkpoint ? { checkpoint: this.sim.checkpoint.code } : {}), ...(this.saveError ? { message: this.saveError } : {}) };
  }

  private saveProgress() {
    // Failed creations (bad file, duplicate code, unavailable disk) never own a writer.
    if (!this.code || !this.sim || activeCrews.get(this.code) !== this.roomId) return;
    try {
      const save = this.sim.exportSave();
      saveStore.write(this.code, save);
      this.savedAt = save.savedAt;
      this.saveError = null;
    } catch (error) {
      this.saveError = 'Progress could not be saved. Ask the host to check disk space and SAVE_DIR permissions.';
      console.error(`Crew ${this.code} save failed; last complete save retained:`, error);
    }
    this.broadcast('crew', this.crewStatus());
  }

  private step(dt: number) {
    // Reserved seats can keep a room alive with nobody playing; that wait is not island play time.
    if (!this.clients.length) return;
    this.sim.tick(Math.min(dt, 0.1));
    const events = this.sim.drainEvents();
    if (events.some((event) => event.type === 'solved')) this.saveProgress();
    this.broadcast('delta', this.snaps.encode(this.sim.snapshot(events)));
  }

  /**
   * The full world for one client, current to this moment. Joins and actions arrive between ticks, so the
   * baseline is first brought up to date and that catch-up delta goes to everyone else (the requester ignores
   * it: it is still waiting for this full copy, which follows it on the same socket). Pending events stay
   * queued for the next tick.
   */
  private baseline() {
    this.broadcast('delta', this.snaps.encode(this.sim.snapshot()));
    return this.snaps.full();
  }

  /** Crew joins pass reserveCrew's check; this also covers direct room-ID invitations. */
  override onAuth(_client: Client, options: { protocol?: number } = {}) {
    if (options.protocol !== PROTOCOL_VERSION) throw new Error(PROTOCOL_MISMATCH);
    return true;
  }

  override onJoin(client: Client, options: JoinOptions = {}) {
    this.sim.addPlayer(client.sessionId, { name: String(options.name ?? 'Walker').slice(0, 20), palette: options.palette });
    if (options.bots) this.addBots(Math.min(3, options.bots), client.sessionId);
  }

  override onLeave(client: Client, code?: number) {
    if (code !== undefined && code !== CloseCode.CONSENTED && code !== CloseCode.SERVER_SHUTDOWN) {
      const ageSec = Math.floor((performance.now() - this.createdAt) / 1000);
      console.warn(`[Big Walking] Unexpected disconnect crew=${this.code} sessionId=${client.sessionId} closeCode=${code} remainingClients=${this.clients.length} roomAgeSec=${ageSec}`);
    }
    this.sim.removePlayer(client.sessionId);
    for (const p of [...this.sim.players.values()]) {
      if (p.isBot && !this.clients.length) this.sim.removePlayer(p.id);
    }
    this.saveProgress();
  }

  // Colyseus 0.18 forwards room exceptions through this hook, including the client when available.
  override onUncaughtException(err: RoomException, method: RoomMethodName) {
    if ('client' in err) this.onError(err.client, err);
    else console.error(`[Big Walking] Room error crew=${this.code} method=${method} message=${JSON.stringify(err.message)}`);
  }

  onError(client: Client, err: Error) {
    console.error(`[Big Walking] Client error crew=${this.code} sessionId=${client.sessionId} message=${JSON.stringify(err.message)}`);
  }

  override onBeforeShutdown() {
    this.saveProgress();
    super.onBeforeShutdown();
  }

  override onDispose() {
    this.saveProgress();
    if (activeCrews.get(this.code) === this.roomId) activeCrews.delete(this.code);
  }

  private addBots(n: number, leader: string) {
    const lead = this.sim.players.get(leader);
    for (let i = 0; i < n; i++) {
      const id = `bot-${++this.botSeq}`;
      this.sim.addPlayer(id, {
        name: BOT_NAMES[(this.botSeq - 1) % BOT_NAMES.length],
        isBot: true,
        x: lead ? lead.x + Math.cos(i * 2.1) * 2.5 : undefined,
        z: lead ? lead.z + Math.sin(i * 2.1) * 2.5 : undefined,
      });
      this.sim.companions.enroll(id, leader);
    }
  }
}
