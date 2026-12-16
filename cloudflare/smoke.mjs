// Creates one real checkpoint save. Use only on your own test deployment.
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {WebSocket} from 'ws';
import {PROTOCOL_VERSION, SnapshotMirror} from '@bigwalk/shared';

const origin = new URL(process.argv[2] || 'http://localhost:8787').origin;
assert(origin.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin));
const password = process.env.CREW_PASSWORD;
assert(password, 'Set CREW_PASSWORD in the test environment.');
const request = (path, init = {}) => fetch(origin + path, {redirect:'manual', signal:AbortSignal.timeout(12000), ...init});
const login = value => request('/?save=ABC234', {method:'POST', headers:{origin}, body:new URLSearchParams({password:value})});
for (const path of ['/crews','/config','/socket','/health','/index.html']) assert.equal((await request(path)).status, 401, path);
assert.equal((await login('wrong')).status, 401);
const response = await login(password);
assert.equal(response.status, 303);
assert.equal(new URL(response.headers.get('location'), origin).search, '?save=ABC234');
const cookie = response.headers.get('set-cookie').split(';')[0];
const read = path => request(path, {headers:{cookie}});
assert.match(await (await read('/')).text(), /<title>Big Walking<\/title>/);
assert.equal((await (await read('/health')).json()).ok,true);
assert((await (await read('/config')).json()).iceServers.length);
const list = async () => (await read('/crews')).json();
const sockets = [];
async function until(test, hint) {
  const start = Date.now();
  while (!await test()) {
    if (Date.now()-start > 10000) throw new Error('Timeout waiting for ' + hint);
    await sleep(25);
  }
}
async function join(options, expectedError) {
  const ws = new WebSocket(origin.replace(/^http/,'ws') + '/socket', {headers:{cookie, origin}});
  sockets.push(ws);
  const mirror = new SnapshotMirror();
  const peer = {ws, send: (type,msg) => ws.send(JSON.stringify([type,msg])), ticks:0};
  ws.on('open', () => peer.send('join', {name:'Player '+sockets.length,protocol:PROTOCOL_VERSION,...options}));
  ws.on('error', e => peer.error = e.message);
  ws.on('message', buf => {
    const [type,data] = JSON.parse(buf.toString());
    if (type === 'joined') { peer.id = data.id; peer.send('ready'); }
    if (type === 'welcome' || type === 'full') peer.world = mirror.reset(data);
    if (type === 'delta' && mirror.ready) {
      peer.world = mirror.apply(data);
      assert(peer.world, 'lost update');
      ++peer.ticks;
    }
    peer[type] = data;
  });
  await until(() => peer.error || (peer.crew && peer.world), 'join');
  if (expectedError) assert.match(peer.error,expectedError);
  else { assert.ifError(peer.error); assert.equal(peer.crew.status,'saved'); }
  return peer;
}
try {
  await join({protocol:0}, /updated/);
  const host = await join({checkpoint:'CP-HUB'});
  const code = host.crew.code;
  assert.match(code,/^[A-HJ-NP-Z2-9]{6}$/);
  assert(host.world.puzzles.hub.solved);
  await join({code,checkpoint:'CP-OPEN'},/new island/);
  const peers = await Promise.all([join({code}),join({code}),join({code})]);
  await join({code},/full/);
  assert.equal((await list()).live.find(c => c.code===code).humans,4);
  host.send('act',{type:'point',on:true});
  const me = host.world.players.find(p => p.id === host.id);
  host.send('tf',{...me,yaw:1.25});
  host.send('rtc',{to:peers[0].id,data:{type:'hello'}});
  await until(() => peers.every(p => p.world.players.some(player => player.id===host.id && player.pointing && player.yaw===1.25)) && peers[0].rtc, 'action, transform and signaling');
  assert.equal(peers[0].rtc.from,host.id);
  assert.equal(peers[1].rtc,undefined);
  host.send('resync');
  await until(() => host.full && host.ticks>=20,'20 ordered updates and resync');
  assert.equal(host.full.snapshot.players.length,4);
  for (const peer of [host,...peers]) peer.ws.close();
  await until(async () => (await list()).saved.some(s => s.code===code && s.solved>=5), 'save after last leave');
  const resume = await join({code});
  assert.equal(resume.crew.code,code);
  assert.equal(resume.crew.checkpoint,'CP-HUB');
  assert(resume.world.puzzles.hub.solved);
  assert.equal(resume.world.players.length,1);
  console.log('Passed: authentication, four seats, full crew rejection, movement, action, snapshots, voice signaling, checkpoint save and rejoin.');
} finally {
  for (const socket of sockets) socket.close();
}
