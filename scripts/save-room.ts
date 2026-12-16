// Self-contained protocol + disk lifecycle test. Uses an isolated process, port and repo-local data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { spawn, type ChildProcess } from 'node:child_process';
import { Client, type Room } from '@colyseus/sdk';
import { createIslandSim, DAY_CYCLE_SECONDS, dayPhase, PROTOCOL_VERSION, SnapshotMirror, SPAWN, stepBots, type BotTask, type FullSnapshot, type SnapshotDelta, type WorldSnapshot } from '@bigwalk/shared';
import { SaveStore } from '../packages/server/src/saves';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cache = path.join(root, '.cache');
fs.mkdirSync(cache, { recursive: true });
const directory = fs.mkdtempSync(path.join(cache, 'save-room-'));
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
  const limit = Date.now() + 10_000;
  while (Date.now() < limit) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out: ${label}\n${logs}`);
}

async function start() {
  logs = '';
  server = spawn(process.execPath, ['--import', 'tsx', 'packages/server/src/index.ts', '--port', String(port)], {
    cwd: root, env: { ...process.env, HOST: '127.0.0.1', SAVE_DIR: directory }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout?.on('data', (chunk) => { logs += chunk; });
  server.stderr?.on('data', (chunk) => { logs += chunk; });
  await until('server health', async () => {
    try { return (await fetch(`${origin}/health`)).ok; } catch { return false; }
  });
}

async function stop() {
  if (!server || server.exitCode !== null) return;
  const processToStop = server;
  const exit = new Promise<void>((resolve) => processToStop.once('exit', () => resolve()));
  processToStop.kill('SIGTERM');
  const timeout = setTimeout(() => processToStop.kill('SIGKILL'), 5000);
  await exit;
  clearTimeout(timeout);
  server = undefined;
}

async function reserve(code?: string, tod?: string) {
  return fetch(`${origin}/crew`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Save lifecycle test', bots: 0, protocol: PROTOCOL_VERSION, ...(code ? { code } : {}), ...(tod ? { tod } : {}) }),
  });
}

async function join(code?: string, tod?: string) {
  const response = await reserve(code, tod);
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const room = await new Client(ws).consumeSeatReservation(await response.json());
  room.reconnection.enabled = false;
  rooms.add(room);
  let snapshot: WorldSnapshot | undefined;
  let crew: { code: string; savedAt: string; status: string } | undefined;
  const mirror = new SnapshotMirror();
  room.onMessage('delta', (delta: SnapshotDelta) => { snapshot = mirror.apply(delta) ?? snapshot; });
  room.onMessage('welcome', (full: FullSnapshot) => { snapshot = mirror.reset(full); });
  room.onMessage('crew', (value) => { crew = value; });
  room.onMessage('rtc', () => {});
  room.onError(() => {});
  room.onLeave(() => rooms.delete(room));
  room.send('ready');
  await until('welcome and saved crew metadata', () => !!snapshot && !!crew);
  assert.equal(crew!.status, 'saved');
  return { room, crew: crew!, snapshot: () => snapshot! };
}

try {
  // Stage genuine solved progress with the existing four-bot solver, then exercise only public APIs.
  const sim = createIslandSim({ seed: 3 });
  const runtime = sim.puzzles.get('01-blue-pegboard')!;
  const ids = Array.from({ length: 4 }, (_, i) => {
    const point = runtime.geom.spawns[i % runtime.geom.spawns.length];
    const id = `save-bot-${i}`;
    sim.addPlayer(id, { x: point.x, z: point.z, isBot: true });
    return id;
  });
  const tasks = new Map<string, BotTask>();
  runtime.plugin.bots({ sim, bots: ids, puzzle: runtime, board: {} }).forEach((task, i) => tasks.set(ids[i], task));
  while (sim.time < 240 && !runtime.solved) {
    stepBots(sim, tasks, 1 / 20);
    sim.tick(1 / 20);
    sim.drainEvents();
  }
  assert(runtime.solved, 'fixture solved through shared four-bot solver');
  sim.dayOffset = 675;
  const store = new SaveStore(directory);
  const initialSave = sim.exportSave();
  store.write('ABC234', initialSave);
  await start();

  const preflight = await fetch(`${origin}/crew`, { method: 'OPTIONS', headers: { Origin: 'http://localhost:5173' } });
  assert.equal(preflight.status, 204);
  assert(['*', 'http://localhost:5173'].includes(preflight.headers.get('Access-Control-Allow-Origin') ?? ''));
  const crew = await Promise.all(Array.from({ length: 4 }, () => join('ABC234', 'day')));
  assert.equal(new Set(crew.map((member) => member.room.roomId)).size, 1, 'parallel resumes share one island');
  for (const member of crew) {
    assert.equal(member.snapshot().puzzles['01-blue-pegboard'].solved, true);
    assert.equal(member.crew.code, 'ABC234');
    assert.equal(member.snapshot().dayOffset, initialSave.dayOffset, 'resume ignores URL test clock overrides');
  }
  console.log('PASS simultaneous code resumes share one island and restore four-bot-solved progress');
  const full = await reserve('ABC234');
  assert.equal(full.status, 409, await full.text());
  await assert.rejects(new Client(ws).create('island', { save: 'ABC234', protocol: PROTOCOL_VERSION }), /already has a live island/);
  assert.equal(store.load('ABC234').puzzles['01-blue-pegboard'].solved, true, 'failed duplicate creation cannot overwrite the live crew');
  console.log('PASS full crew rejects a fifth seat without forking its save');

  const oldRoomId = crew[0].room.roomId;
  const priorPlayer = crew[0].snapshot().players.find((player) => player.id === crew[0].room.sessionId)!;
  crew[0].room.send('tf', { x: priorPlayer.x + 0.75, y: priorPlayer.y, z: priorPlayer.z, yaw: 1, pitch: 0, speed: 0, vy: 0, grounded: true });
  await until('player movement', () => Math.abs((crew[1].snapshot().players.find((p) => p.id === crew[0].room.sessionId)?.x ?? Infinity) - priorPlayer.x - 0.75) < 0.001);
  await crew[0].room.leave();
  const returned = await join('ABC234', 'night');
  assert.equal(returned.snapshot().dayOffset, initialSave.dayOffset, 'joining a live crew cannot override its clock');
  assert.equal(returned.room.roomId, oldRoomId);
  const newPlayer = returned.snapshot().players.find((p) => p.id === returned.room.sessionId)!;
  assert(Math.hypot(newPlayer.x - SPAWN.x, newPlayer.z - SPAWN.z) < 8, 'returning player uses safe starting area rather than old position');
  assert.notEqual(newPlayer.x, priorPlayer.x + 0.75, 'old world position is not restored');
  console.log('PASS a departed player rejoins the same live crew at the safe starting spawn');

  await Promise.all([...rooms].map((room) => room.leave()));
  await new Promise((resolve) => setTimeout(resolve, 100));
  const savedDay = store.load('ABC234').dayOffset!;
  const resumed = await join('ABC234', 'night');
  assert.equal(resumed.snapshot().dayOffset, savedDay, 'empty-room resume restores saved island phase');
  assert(resumed.snapshot().t < 2, 'new room has a fresh simulation time base');
  assert.notEqual(resumed.room.roomId, oldRoomId, 'empty room disposed');
  assert.equal(resumed.snapshot().puzzles['01-blue-pegboard'].solved, true);
  assert(resumed.snapshot().players.every((p) => !p.isBot));
  console.log('PASS everyone leaves, room disposes, code restores progress with zero bots');

  await stop(); // while occupied: exercise the room graceful-shutdown hook, not just empty disposal.
  const shutdownDay = store.load('ABC234').dayOffset!;
  await start();
  const restarted = await join('ABC234', 'day');
  assert.equal(restarted.snapshot().dayOffset, shutdownDay, 'process restart restores the phase at graceful shutdown');
  assert.equal(restarted.snapshot().puzzles['01-blue-pegboard'].solved, true);
  assert.equal(restarted.crew.code, 'ABC234');
  console.log('PASS process restart preserves the crew and solved progress');

  const created = await join(undefined, 'night');
  assert.equal(created.snapshot().dayOffset, DAY_CYCLE_SECONDS / 2, 'new island creator chooses the test phase');
  assert(Math.abs(dayPhase(created.snapshot().t, created.snapshot().dayOffset) - 0.5) < 0.005, 'new island starts at night and keeps advancing');
  console.log('PASS shared day survives leave/disposal/restart; only a new island accepts its creator clock shortcut');
  assert.notEqual(created.crew.code, 'ABC234');
  assert.equal(created.snapshot().puzzles['01-blue-pegboard'].solved, false);
  const another = await join();
  assert.notEqual(store.load(created.crew.code).seed, store.load(another.crew.code).seed, 'two new crews must draw independent seeds');
  const partner = await join(created.crew.code);
  for (const id of ['01-blue-pegboard', '16-singing-booths']) {
    assert.deepEqual(partner.snapshot().puzzles[id].state, created.snapshot().puzzles[id].state, 'crew sees one shared deal');
  }
  console.log('PASS fresh islands draw independent seeds and late joiners see the same deal');
  const unknown = await reserve('ZZZ999');
  assert.equal(unknown.status, 400);
  assert(!fs.existsSync(path.join(directory, 'ZZZ999.json')));
  fs.writeFileSync(path.join(directory, 'BAD234.json'), '{broken');
  assert.equal((await reserve('BAD234')).status, 400);
  assert.equal(fs.readFileSync(path.join(directory, 'BAD234.json'), 'utf8'), '{broken');
  console.log('PASS new island gets a separate code; missing/corrupt saves are reported and preserved');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await Promise.allSettled([...rooms].map((room) => room.leave()));
  await stop();
  fs.rmSync(directory, { recursive: true, force: true });
}
