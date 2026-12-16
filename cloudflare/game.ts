import { DurableObject } from 'cloudflare:workers';
import {
  createCheckpointSim, createIslandSim, getCheckpoint, PROTOCOL_MISMATCH, PROTOCOL_VERSION,
  SERVER_TICK_HZ, SnapshotEncoder, timeOfDayOffset, type WorldSim,
} from '@bigwalk/shared';

interface Island {
  code: string;
  sim: WorldSim;
  snaps: SnapshotEncoder;
  sockets: Map<string, WebSocket>;
  savedAt: string;
  saveFailed: boolean;
  tickAt: number;
  nextSave: number;
  timer?: ReturnType<typeof setInterval>;
}

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const send = (socket: WebSocket | undefined, type: string, data: unknown) => {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify([type, data]));
};
function broadcast(room: Island, type: string, data: unknown) {
  for (const socket of room.sockets.values()) send(socket, type, data);
}
function status(room: Island) {
  return { code: room.code, savedAt: room.savedAt, checkpoint: room.sim.checkpoint?.code,
    ...(room.saveFailed ? { status: 'error', message: 'Save failed. Ask the host to check Cloudflare storage and limits.' } : { status: 'saved' }) };
}

/** A deployment is a small trusted group. One object serializes joins, directory reads and writes.
 * Only occupied islands have a live WorldSim or a tick timer. Idle islands are SQLite rows. */
export class GameServer extends DurableObject<unknown> {
  private active = new Map<string, Island>();
  private sql = this.ctx.storage.sql;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    this.sql.exec('CREATE TABLE IF NOT EXISTS islands(code TEXT PRIMARY KEY, lastPlayed INTEGER, solved INTEGER, checkpoint TEXT, progress TEXT NOT NULL)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS recent ON islands(lastPlayed DESC)');
  }

  override async fetch(req: Request) {
    const path = new URL(req.url).pathname;
    const headers = { 'Cache-Control': 'private, no-store' };
    if (path === '/health') return Response.json({ ok: true, activeCrews: this.active.size, protocol: PROTOCOL_VERSION }, { headers });
    if (path === '/crews') {
      const live = Array.from(this.active.values(), ({code, sim, sockets}) => ({
        code, humans: sockets.size, names: Array.from(sim.players.values(), p => p.name), checkpoint: sim.checkpoint?.code,
      }));
      const saved = this.sql.exec('SELECT code, lastPlayed, solved, checkpoint FROM islands ORDER BY lastPlayed DESC LIMIT 14')
        .toArray().filter(row => !this.active.has(String(row.code))).slice(0, 10);
      return Response.json({ live, saved }, { headers });
    }
    if (path !== '/socket' || req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response(null, {status: 404});
    const [client, socket] = Object.values(new WebSocketPair());
    socket.accept();
    this.listen(socket);
    return new Response(null, {status: 101, webSocket: client});
  }

  private listen(socket: WebSocket) {
    const id = crypto.randomUUID();
    let room: Island | undefined;
    let lastSeen = Date.now();
    const timeout = setInterval(() => {
      if (Date.now() - lastSeen > (room ? 45_000 : 10_000)) close();
    }, 5000);
    const close = () => {
      clearInterval(timeout);
      if (room?.sockets.delete(id)) {
        room.sim.removePlayer(id);
        this.save(room);
        if (!room.sockets.size) {
          if (room.timer !== undefined) clearInterval(room.timer);
          this.active.delete(room.code);
        }
      }
      if (socket.readyState === WebSocket.OPEN) socket.close(1000);
    };
    socket.addEventListener('close', close);
    socket.addEventListener('error', close);
    socket.addEventListener('message', ({data}) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (typeof data !== 'string' || data.length > 32768) return close();
      lastSeen = Date.now();
      try {
        const [type, msg] = JSON.parse(data);
        if (!room) {
          if (type !== 'join' || msg?.protocol !== PROTOCOL_VERSION) throw new JoinError(PROTOCOL_MISMATCH);
          room = this.open(msg.code, msg.checkpoint, msg.tod);
          room.sockets.set(id, socket);
          room.sim.addPlayer(id, { name: typeof msg.name === 'string' ? msg.name.slice(0, 20) : 'Walker' });
          send(socket, 'joined', {id, code: room.code});
          return;
        }
        switch (type) {
          case 'ready':
          case 'resync':
            // Bring existing mirrors up to date before emitting the new baseline.
            broadcast(room, 'delta', room.snaps.encode(room.sim.snapshot()));
            send(socket, type === 'ready' ? 'welcome' : 'full', {id, ...room.snaps.full()});
            send(socket, 'crew', status(room));
            break;
          case 'tf':
            if (typeof msg?.grounded === 'boolean' &&
              [msg.x,msg.y,msg.z,msg.yaw,msg.pitch,msg.speed,msg.vy].every(v => Number.isFinite(v) && Math.abs(v) < 100000))
              room.sim.setTransform(id, msg);
            break;
          case 'act':
            if (typeof msg?.type === 'string' && msg.type !== 'order') room.sim.act(id, msg);
            break;
          case 'rtc':
            send(room.sockets.get(msg?.to), 'rtc', {from: id, data: msg?.data});
            break;
        }
      } catch (e) {
        send(socket, 'error', e instanceof JoinError ? e.message : 'Unable to handle this request. Check the Worker logs.');
        if (!(e instanceof JoinError)) console.error(e);
        close();
      }
    });
  }

  private open(code: unknown, checkpoint: unknown, tod: unknown): Island {
    if (code !== undefined) {
      if (typeof code !== 'string' || !/^[A-HJ-NP-Z2-9]{6}$/.test(code)) throw new JoinError('Invalid crew code.');
      if (checkpoint !== undefined) throw new JoinError('A checkpoint must start a new island.');
      const live = this.active.get(code);
      if (live) {
        if (live.sockets.size >= 4) throw new JoinError('This crew is full (four players). Try this code again when a seat opens.');
        return live;
      }
    }
    if (this.active.size >= 4) throw new JoinError('Four islands are already running. Join one or wait for one to empty.');
    const cp = getCheckpoint(checkpoint);
    if (checkpoint !== undefined && !cp) throw new JoinError('Unknown checkpoint.');
    let key: string;
    let sim: WorldSim;
    let savedAt = '';
    if (typeof code === 'string') {
      const [row] = this.sql.exec('SELECT progress FROM islands WHERE code = ?', code).toArray();
      if (!row) throw new JoinError('Crew code not found on this server. Check your invitation.');
      key = code;
      sim = createIslandSim();
      const save = JSON.parse(String(row.progress));
      sim.importSave(save);
      savedAt = save.savedAt;
    } else {
      do {
        key = Array.from(crypto.getRandomValues(new Uint8Array(6)), n => alphabet[n % alphabet.length]).join('');
      } while (this.active.has(key) || this.sql.exec('SELECT 1 FROM islands WHERE code = ?', key).toArray().length);
      const seed = crypto.getRandomValues(new Uint32Array(1))[0];
      sim = cp ? createCheckpointSim(cp.code, seed) : createIslandSim({ seed });
      sim.dayOffset = timeOfDayOffset(tod);
    }
    const room: Island = {code: key, sim, snaps: new SnapshotEncoder(), sockets: new Map(), savedAt, saveFailed: false, tickAt: Date.now(), nextSave: Date.now() + 60000};
    if (!savedAt) {
      this.save(room);
      if (room.saveFailed) throw new JoinError('Could not create an island. Ask the host to check Cloudflare storage.');
    }
    room.snaps.encode(sim.snapshot());
    room.timer = setInterval(() => this.tick(room), 1000 / SERVER_TICK_HZ);
    this.active.set(key, room);
    return room;
  }

  private tick(room: Island) {
    if (!room.sockets.size) return;
    const now = Date.now();
    room.sim.tick(Math.min(0.1, Math.max(0, now - room.tickAt) / 1000));
    room.tickAt = now;
    const events = room.sim.drainEvents();
    if (now >= room.nextSave || events.some(e => e.type === 'solved')) this.save(room);
    broadcast(room, 'delta', room.snaps.encode(room.sim.snapshot(events)));
  }

  private save(room: Island) {
    room.nextSave = Date.now() + 60000;
    try {
      const save = room.sim.exportSave();
      const solved = Object.values(save.puzzles).filter(p => p.solved).length;
      this.sql.exec('INSERT OR REPLACE INTO islands(code, lastPlayed, solved, checkpoint, progress) VALUES(?,?,?,?,?)',
        room.code, Date.parse(save.savedAt), solved, save.checkpoint?.code ?? null, JSON.stringify(save));
      room.savedAt = save.savedAt;
      room.saveFailed = false;
    } catch (e) {
      room.saveFailed = true;
      console.error('Could not save island', e);
    }
    broadcast(room, 'crew', status(room));
  }
}

class JoinError extends Error {}
