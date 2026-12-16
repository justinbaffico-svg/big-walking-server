import { Client } from '@colyseus/sdk';
import { joinWorker, type GameRoom } from './workerRoom';
import { PROTOCOL_VERSION, SnapshotMirror, type FullSnapshot, type SnapshotDelta } from '@bigwalk/shared';
import type { Game } from './Game';
import { CREW_CODE, normalizeCrewCode, rememberCrew, serverHttpUrl } from './crew';

export interface Net {
  room: GameRoom;
  send(type: string, msg: unknown): void;
  onRtc(fn: (from: string, data: unknown) => void): void;
  leave(): void;
}

export const WORKER_BUILD = import.meta.env?.MODE === 'cloudflare';

/** True only in the Vite dev server (and tests); production bundles compile this to false. */
const DEV_BUILD = import.meta.env?.DEV === true;

/**
 * The room server for this page. Only the Vite dev server (:5173, or a dev-mode preview on :4173) talks
 * to a separate room server on :2567; any production build connects to its own origin, whatever its port.
 * `dev` is injectable for tests.
 */
export function defaultServerUrl(dev: boolean = DEV_BUILD): string {
  const params = new URLSearchParams(location.search);
  const explicit = params.get('server');
  if (!WORKER_BUILD && explicit) return explicit;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  if (dev && (location.port === '5173' || location.port === '4173')) return `${proto}://${location.hostname}:2567`;
  return `${proto}://${location.host}`;
}

export async function connect(game: Game, url: string): Promise<Net> {
  const checkpoint = game.opts.checkpoint ?? (game.opts.unlock ? 'CP-OPEN' : undefined);
  const options = { name: game.opts.name, bots: game.opts.bots, protocol: PROTOCOL_VERSION, ...(checkpoint ? { checkpoint } : {}), ...(game.opts.tod ? { tod: game.opts.tod } : {}) };
  // An invitation joins exactly that crew. A full/expired room must never silently start another.
  const code = normalizeCrewCode(game.opts.saveCode ?? '');
  if (code && !CREW_CODE.test(code)) throw new Error('Crew save codes contain six letters or digits 2–9');
  let room: GameRoom;
  if (WORKER_BUILD) {
    room = await joinWorker({ ...options, ...(code ? { code } : {}) });
  } else {
    const client = new Client(url);
    let colyseus;
    if (game.opts.roomId && !code) colyseus = await client.joinById(game.opts.roomId, options);
    else {
      const response = await fetch(serverHttpUrl(url), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...options, ...(code ? { code } : {}) }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error('The server returned a login page or an older build. Open the hosted game address, sign in to Cloudflare Access, and try again.');
      }
      const reservation = await response.json();
      if (!response.ok) throw new Error(reservation.error ?? 'Could not open this crew save');
      colyseus = await client.consumeSeatReservation(reservation);
    }
    // This server releases disconnected players immediately. Rejoin by durable code instead of the
    // SDK's default session-token retries, which would target a removed player/disposed room.
    colyseus.reconnection.enabled = false;
    room = colyseus;
  }
  game.localId = room.sessionId;
  let connected = true;
  const rtcHandlers: Array<(from: string, data: unknown) => void> = [];
  // A stalled socket can stay OPEN while the separate voice mesh is still live. Only
  // applied world updates renew the crew's last known positions and hearing rules.
  let lastWorld = performance.now();
  let silent = false;
  const arrival = () => {
    silent = false;
    lastWorld = performance.now();
    return lastWorld / 1000;
  };
  const disconnect = (status: string) => {
    if (!connected) return;
    connected = false;
    clearInterval(watch);
    game.input.releaseAll();
    game.setHud({ status });
    game.openSettings();
  };
  const watch = setInterval(() => {
    if (performance.now() - lastWorld < 12_000) return;
    // Give queued snapshots one turn to catch up when a suspended tab wakes.
    if (!silent) { silent = true; return; }
    disconnect('Disconnected · island updates stopped');
    if (room.connection.isOpen) void room.leave(false);
  }, 1000);

  room.onMessage('crew', (crew: NonNullable<Game['hud']['crewSave']>) => {
    if (!connected || !CREW_CODE.test(crew.code)) return;
    game.setHud({ crewSave: crew });
    rememberCrew(url, crew.code);
    // Reloading after a drop must return to this island, even if it has since been disposed.
    const link = new URL(location.href);
    link.searchParams.set('save', crew.code);
    if (WORKER_BUILD) link.searchParams.delete('server');
    else link.searchParams.set('server', url);
    link.searchParams.delete('room');
    link.searchParams.delete('checkpoint');
    link.searchParams.delete('unlock');
    history.replaceState(null, '', link);
  });

  // The server sends one full world, then only what changed each tick; the mirror rebuilds whole snapshots.
  // Snapshots carry the time they arrive on the same clock as GameLoop's frames (remote-player interpolation).
  const world = new SnapshotMirror();
  room.onMessage('welcome', (msg: FullSnapshot & { id: string }) => {
    if (!connected) return;
    game.localId = msg.id;
    game.receiveSnapshot(world.reset(msg), arrival(), true);
    game.setHud({ status: 'Online' });
  });
  room.onMessage('full', (msg: FullSnapshot) => {
    if (connected) game.receiveSnapshot(world.reset(msg), arrival());
  });
  room.onMessage('delta', (delta: SnapshotDelta) => {
    if (!connected || !world.ready) return;
    const snap = world.apply(delta);
    if (!snap) {
      // A missed update leaves the copy wrong; ignore the rest until the server sends a whole one.
      world.seq = -1;
      room.send('resync');
      return;
    }
    game.receiveSnapshot(snap, arrival());
    game.setHud({ status: 'Online' });
  });
  room.onMessage('rtc', (msg: { from: string; data: unknown }) => {
    if (connected) rtcHandlers.forEach((fn) => fn(msg.from, msg.data));
  });
  room.onLeave(() => disconnect('Disconnected'));
  room.onError((_code, message) => {
    if (connected) game.setHud({ status: `Error: ${message ?? 'unknown'}` });
  });

  const net: Net = {
    room,
    send: (type, msg) => { if (connected && room.connection.isOpen) room.send(type, msg); },
    onRtc: (fn) => rtcHandlers.push(fn),
    leave: () => {
      if (!connected) return;
      connected = false;
      clearInterval(watch);
      if (room.connection.isOpen) void room.leave();
    },
  };
  game.attachNet(net);
  room.send('ready');
  return net;
}

/** Only deliberate invitation data, never test shortcuts or autostart flags. */
export function inviteUrl(pageUrl: string, roomId: string, serverUrl: string, saveCode?: string): string {
  const link = new URL(pageUrl);
  link.search = '';
  link.hash = '';
  if (saveCode && CREW_CODE.test(saveCode)) link.searchParams.set('save', saveCode);
  else link.searchParams.set('room', roomId);
  if (!WORKER_BUILD) link.searchParams.set('server', serverUrl);
  return link.href;
}
