#!/usr/bin/env node
// Live protocol smoke against an already-running Big Walking room server.
// These are synthetic network clients, not human play or device tests. Run: node --import tsx scripts/beta-room.mjs
import assert from 'node:assert/strict';
import { Client } from '@colyseus/sdk';
import { SnapshotMirror } from '../packages/shared/src/net/snapshotDelta.ts';
import { PROTOCOL_VERSION as protocol } from '../packages/shared/src/protocol.ts';

const url = process.env.BETA_SERVER_URL ?? 'ws://localhost:2567';
const timeoutMs = Number(process.env.BETA_TIMEOUT_MS ?? 5000);
const rooms = [];
const snapshots = new Map();
const welcomes = new Map();
const failures = [];

async function until(label, check) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function track(room) {
  rooms.push(room);
  const mirror = new SnapshotMirror();
  room.onMessage('delta', (delta) => {
    const snap = mirror.apply(delta);
    if (snap) snapshots.set(room.sessionId, snap);
    else if (mirror.ready) failures.push(`delta ${delta.seq} out of order for ${room.sessionId}`);
  });
  room.onMessage('welcome', (msg) => {
    welcomes.set(room.sessionId, msg);
    snapshots.set(room.sessionId, mirror.reset(msg));
  });
  room.onMessage('crew', () => {}); // Save metadata is exercised by test:saves:room.
  room.send('ready');
  return room;
}

function player(room, id = room.sessionId) {
  return snapshots.get(room.sessionId)?.players.find((p) => p.id === id);
}

try {
  const health = await fetch(new URL('/health', url.replace(/^ws/, 'http')));
  assert.equal(health.status, 200, '/health status');
  assert.equal((await health.json()).ok, true, '/health body');
  console.log('PASS health endpoint');

  const clients = Array.from({ length: 5 }, () => new Client(url));
  const first = track(await clients[0].create('island', { name: 'Beta synthetic 1', bots: 0, protocol }));
  const crew = [first];
  for (let i = 1; i < 4; i++) {
    crew.push(track(await clients[i].joinById(first.roomId, { name: `Beta synthetic ${i + 1}`, bots: 0, protocol })));
  }
  await until('welcome after each ready message', () => crew.every((r) => welcomes.has(r.sessionId)));
  for (const room of crew) {
    const welcome = welcomes.get(room.sessionId);
    assert.equal(welcome.id, room.sessionId, 'welcome identifies the recipient');
    assert(welcome.snapshot.players.some((p) => p.id === room.sessionId), 'welcome contains the recipient');
  }
  console.log('PASS each client receives welcome after ready');
  // Deltas are small, but joins send the ~20 KB full world, which compression shrinks several times.
  for (const room of crew) assert.match(room.connection.transport.ws.extensions ?? '', /permessage-deflate/, 'room socket negotiates compression');
  console.log('PASS room sockets negotiate permessage-deflate');
  await until('all four clients to see one crew', () => crew.every((r) => snapshots.get(r.sessionId)?.players.length === 4));
  const ids = new Set(crew.map((r) => r.sessionId));
  assert.equal(ids.size, 4, 'unique session IDs');
  for (const room of crew) {
    const snap = snapshots.get(room.sessionId);
    assert.deepEqual(new Set(snap.players.map((p) => p.id)), ids, 'same crew in every snapshot');
    assert(snap.players.every((p) => !p.isBot), 'normal online crew contains no bots');
    assert(Object.keys(snap.puzzles).length > 0, 'authoritative puzzle state is present');
  }
  console.log(`PASS four synthetic clients share room ${first.roomId}, with no bots and puzzle snapshots`);

  const mover = crew[0];
  const start = player(mover);
  assert(start, 'mover exists');
  const target = { x: start.x + 0.75, y: start.y, z: start.z, yaw: 0.3, pitch: 0.1, speed: 1, vy: 0, grounded: true };
  mover.send('tf', target);
  await until('transform propagation', () => crew.every((r) => Math.abs((player(r, mover.sessionId)?.x ?? Infinity) - target.x) < 0.001));
  mover.send('act', { type: 'signal', count: 3 });
  await until('semantic action propagation', () => crew.every((r) => player(r, mover.sessionId)?.signal === 3));
  console.log('PASS transform and semantic action propagate to all four clients');

  const recipient = crew[1];
  const bystander = crew[2];
  const otherBystander = crew[3];
  const token = `beta-${Date.now()}`;
  const received = [];
  recipient.onMessage('rtc', (msg) => received.push(['recipient', msg]));
  bystander.onMessage('rtc', (msg) => received.push(['bystander', msg]));
  otherBystander.onMessage('rtc', (msg) => received.push(['other bystander', msg]));
  mover.send('rtc', { to: recipient.sessionId, data: { token } });
  await until('targeted RTC relay', () => received.length > 0);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(received, [['recipient', { from: mover.sessionId, data: { token } }]], 'RTC goes only to its target');
  console.log('PASS targeted RTC signalling relay');

  const beforeRejectedJoin = new Map(crew.map((r) => [r.sessionId, snapshots.get(r.sessionId).t]));
  let fifthJoined = false;
  try {
    const extra = await clients[4].joinById(first.roomId, { name: 'Beta overflow', bots: 0, protocol });
    track(extra);
    fifthJoined = true;
  } catch {
    // A full four-person room is expected to reject the fifth join.
  }
  if (fifthJoined) {
    failures.push('a fifth human session entered the four-person room');
    console.error('FAIL fifth client entered the four-person room');
    const extra = rooms.pop();
    await extra.leave();
  } else {
    console.log('PASS fifth client rejected');
    await until('four-person snapshots remain unchanged after rejected join', () => crew.every((r) => {
      const snap = snapshots.get(r.sessionId);
      return snap?.t > beforeRejectedJoin.get(r.sessionId) && snap.players.length === 4 &&
        snap.players.every((p) => ids.has(p.id));
    }));
    console.log('PASS rejected join leaves no ghost player');
  }

  await recipient.leave();
  rooms.splice(rooms.indexOf(recipient), 1);
  await until('departure reflected in snapshots', () => [crew[0], crew[2], crew[3]].every((r) => {
    const players = snapshots.get(r.sessionId)?.players;
    return players?.length === 3 && !players.some((p) => p.id === recipient.sessionId);
  }));
  console.log('PASS departure removes the player from all remaining clients');

  const replacement = track(await new Client(url).joinById(first.roomId, { name: 'Beta replacement', bots: 0, protocol }));
  await until('replacement player to fill the fourth seat', () => [crew[0], crew[2], crew[3], replacement].every((r) => {
    const players = snapshots.get(r.sessionId)?.players;
    return players?.length === 4 && players.some((p) => p.id === replacement.sessionId) &&
      !players.some((p) => p.id === recipient.sessionId);
  }));
  console.log('PASS replacement joins after a departure without reviving the old player');
  if (failures.length) process.exitCode = 1;
} catch (error) {
  console.error(`FAIL ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await Promise.allSettled(rooms.map((room) => Promise.race([
    room.leave(),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ])));
}
