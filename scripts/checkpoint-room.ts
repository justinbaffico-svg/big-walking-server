// Public HTTP/WebSocket checkpoint lifecycle and teleport replication. All data is repo-local and isolated.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { spawn, type ChildProcess } from 'node:child_process';
import { Client, type Room } from '@colyseus/sdk';
import { CHECKPOINTS, createIslandSim, getCheckpoint, PROTOCOL_VERSION, SnapshotMirror, type FullSnapshot, type SnapshotDelta, type WorldSnapshot } from '@bigwalk/shared';
import { SaveStore } from '../packages/server/src/saves';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cache = path.join(root, '.cache');
fs.mkdirSync(cache, { recursive: true });
const directory = fs.mkdtempSync(path.join(cache, 'checkpoint-room-'));
const store = new SaveStore(directory);
const listener = net.createServer();
await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
const port = (listener.address() as net.AddressInfo).port;
await new Promise<void>((resolve) => listener.close(() => resolve()));
const origin = `http://127.0.0.1:${port}`;
const ws = origin.replace('http:', 'ws:');
const rooms = new Set<Room>();
let server: ChildProcess | undefined;
let logs = '';

async function until(label: string, check: () => boolean | Promise<boolean>) {
  const limit = Date.now() + 15_000;
  while (Date.now() < limit) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error(`Timed out: ${label}\n${logs}`);
}

async function reserve(options: Record<string, unknown>) {
  return fetch(`${origin}/crew`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ protocol: PROTOCOL_VERSION, name: 'Checkpoint lifecycle', ...options }) });
}

async function start() {
  logs = '';
  server = spawn(process.execPath, ['--import', 'tsx', 'packages/server/src/index.ts', '--port', String(port)], {
    cwd: root, env: { ...process.env, HOST: '127.0.0.1', SAVE_DIR: directory }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout?.on('data', (chunk) => { logs += chunk; });
  server.stderr?.on('data', (chunk) => { logs += chunk; });
  await until('server health', async () => { try { return (await fetch(`${origin}/health`)).ok; } catch { return false; } });
}

async function stop() {
  if (!server || server.exitCode !== null) return;
  const processToStop = server;
  const stopped = new Promise<void>((resolve) => processToStop.once('exit', () => resolve()));
  const timeout = setTimeout(() => processToStop.kill('SIGKILL'), 5000);
  processToStop.kill('SIGTERM');
  await stopped;
  clearTimeout(timeout);
  server = undefined;
}

async function join(options: Record<string, unknown>) {
  const response = await reserve(options);
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const room = await new Client(ws).consumeSeatReservation(await response.json());
  room.reconnection.enabled = false;
  rooms.add(room);
  let snapshot: WorldSnapshot | undefined;
  let crew: { code: string; checkpoint?: string; status: string } | undefined;
  const mirror = new SnapshotMirror();
  room.onMessage('delta', (delta: SnapshotDelta) => { snapshot = mirror.apply(delta) ?? snapshot; });
  room.onMessage('welcome', (full: FullSnapshot) => { snapshot = mirror.reset(full); });
  room.onMessage('crew', (value) => { crew = value; });
  room.onMessage('rtc', () => {});
  room.onError(() => {});
  room.onLeave(() => rooms.delete(room));
  room.send('ready');
  await until('welcome and origin label', () => !!snapshot && !!crew);
  return { room, crew: crew!, snapshot: () => snapshot! };
}

try {
  store.write('ABC234', createIslandSim().exportSave());
  const preserved = fs.readFileSync(path.join(directory, 'ABC234.json'), 'utf8');
  await start();

  const codes = new Set(['ABC234']);
  for (const checkpoint of CHECKPOINTS) {
    const created = await join({ checkpoint: checkpoint.code });
    assert.match(created.crew.code, /^[A-HJ-NP-Z2-9]{6}$/);
    assert(!codes.has(created.crew.code), `${checkpoint.code} allocates its own crew`);
    codes.add(created.crew.code);
    assert.equal(created.crew.checkpoint, checkpoint.code);
    assert.equal(created.snapshot().checkpoint?.code, checkpoint.code);
    assert.equal(created.snapshot().checkpoint?.exploration, checkpoint.exploration);
    const player = created.snapshot().players.find((p) => p.id === created.room.sessionId)!;
    assert(Math.hypot(player.x - checkpoint.spawn.x, player.z - checkpoint.spawn.z) < 8, `${checkpoint.code} uses the checkpoint approach`);
    const live = await (await fetch(`${origin}/crews`)).json();
    assert.equal(live.live.find((entry: { code: string }) => entry.code === created.crew.code)?.checkpoint, checkpoint.code);
    await created.room.leave();
    assert.equal(store.load(created.crew.code).checkpoint?.code, checkpoint.code);
    assert.equal(fs.readFileSync(path.join(directory, 'ABC234.json'), 'utf8'), preserved, `${checkpoint.code} preserves existing save bytes`);
  }
  console.log(`PASS ${CHECKPOINTS.length} public checkpoint creations allocate separate crews, label live/saved state and preserve existing crew bytes`);

  const first = await join({ checkpoint: 'CP-OPEN' });
  assert(!codes.has(first.crew.code), 'the same checkpoint starts a fresh crew on a later request');
  const second = await join({ code: first.crew.code });
  const firstBefore = first.snapshot().players.find((p) => p.id === first.room.sessionId)!;
  const secondBefore = second.snapshot().players.find((p) => p.id === second.room.sessionId)!;
  const target = getCheckpoint('EX-TAJ') ?? CHECKPOINTS.find((entry) => entry.exploration && entry.code !== 'CP-OPEN')!;
  first.room.send('act', { type: 'exploreTeleport', x: target.spawn.x, z: target.spawn.z });
  await until('teleport replicated to another client', () => second.snapshot().players.find((p) => p.id === first.room.sessionId)!.tp > firstBefore.tp);
  const moved = second.snapshot().players.find((p) => p.id === first.room.sessionId)!;
  assert(Math.hypot(moved.x - target.spawn.x, moved.z - target.spawn.z) < 12);
  const stayed = second.snapshot().players.find((p) => p.id === second.room.sessionId)!;
  assert.equal(stayed.tp, secondBefore.tp);
  assert.equal(stayed.x, secondBefore.x);
  assert.equal(stayed.z, secondBefore.z);
  console.log('PASS exploration teleport snaps in a second client and moves only its requesting player');

  const normal = await join({ code: 'ABC234' });
  const before = normal.snapshot().players.find((p) => p.id === normal.room.sessionId)!;
  normal.room.send('act', { type: 'exploreTeleport', x: target.spawn.x, z: target.spawn.z });
  await new Promise((resolve) => setTimeout(resolve, 200));
  const after = normal.snapshot().players.find((p) => p.id === normal.room.sessionId)!;
  assert.equal(after.tp, before.tp);
  assert.equal(after.x, before.x);
  assert.equal(after.z, before.z);
  assert.equal((await reserve({ checkpoint: 'CP-OPEN', code: first.crew.code })).status, 400);
  assert.equal((await reserve({ checkpoint: 'CP-NOT-REAL' })).status, 400);
  console.log('PASS normal island rejects teleport; conflicting/unknown checkpoint options reject before creation');

  const originMetadata = first.snapshot().checkpoint!;
  const checkpointCrewCode = first.crew.code;
  await Promise.all([...rooms].map((room) => room.leave()));
  await stop();
  const savedCheckpoint = store.load(checkpointCrewCode);
  assert.deepEqual(savedCheckpoint.checkpoint, originMetadata);
  await start();
  const resumed = await join({ code: checkpointCrewCode });
  assert.equal(resumed.crew.checkpoint, 'CP-OPEN');
  assert.deepEqual(resumed.snapshot().checkpoint, originMetadata, 'process restart retains origin, exploration permission and safe crew spawn');
  const returned = resumed.snapshot().players.find((p) => p.id === resumed.room.sessionId)!;
  assert(Math.hypot(returned.x - originMetadata.spawn.x, returned.z - originMetadata.spawn.z) < 8);
  resumed.room.send('act', { type: 'exploreTeleport', x: target.spawn.x, z: target.spawn.z });
  await until('restored exploration permission', () => resumed.snapshot().players.find((p) => p.id === resumed.room.sessionId)!.tp > returned.tp);
  console.log('PASS checkpoint origin, safe crew spawn and exploration teleport permission survive disposal and process restart');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await Promise.allSettled([...rooms].map((room) => room.leave()));
  await stop();
  fs.rmSync(directory, { recursive: true, force: true });
}
