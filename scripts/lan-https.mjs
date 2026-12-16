#!/usr/bin/env node
// HTTPS front door for a Wi-Fi playtest. Phones only allow the microphone on https:// (or localhost),
// so this terminates TLS with a short-lived self-signed certificate and forwards page, /config and
// WebSocket traffic to the built game server (`npm run start -w @bigwalk/server -- --port 3000`).
// Nothing is published: it listens on this computer's network interfaces only. Testers accept the
// certificate warning once per device. Certificates live in the ignored .cache/lan-https/.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LISTEN = Number(process.env.HTTPS_PORT ?? 3443);
const TARGET = Number(process.env.GAME_PORT ?? 3000);
const dir = path.join(root, '.cache', 'lan-https');
const keyFile = path.join(dir, 'key.pem');
const certFile = path.join(dir, 'cert.pem');
const sanFile = path.join(dir, 'san.txt');

const lanAddresses = Object.values(os.networkInterfaces()).flat()
  .filter((a) => a && a.family === 'IPv4' && !a.internal)
  .map((a) => a.address);
const san = ['DNS:localhost', 'IP:127.0.0.1', ...lanAddresses.map((ip) => `IP:${ip}`)].join(',');

// Re-issue when the Wi-Fi address changed or the certificate is older than 20 days (it lasts 30).
const stale = !fs.existsSync(certFile) || !fs.existsSync(keyFile) ||
  (fs.existsSync(sanFile) ? fs.readFileSync(sanFile, 'utf8') : '') !== san ||
  Date.now() - fs.statSync(certFile).mtimeMs > 20 * 86400e3;
if (stale) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '30',
    '-keyout', keyFile, '-out', certFile,
    '-subj', '/CN=Big Walking LAN playtest',
    '-addext', `subjectAltName=${san}`,
    '-addext', 'extendedKeyUsage=serverAuth',
  ], { stdio: 'ignore' });
  fs.writeFileSync(sanFile, san);
}

const forwardHeaders = (req) => ({ ...req.headers, 'x-forwarded-proto': 'https', 'x-forwarded-for': req.socket.remoteAddress ?? '' });

const server = https.createServer({ key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) }, (req, res) => {
  const upstream = http.request({ host: '127.0.0.1', port: TARGET, method: req.method, path: req.url, headers: forwardHeaders(req) }, (up) => {
    res.writeHead(up.statusCode ?? 502, up.headers);
    up.pipe(res);
  });
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
    res.end(`Big Walking game server is not running on port ${TARGET}.`);
  });
  req.pipe(upstream);
});

// Colyseus rooms are WebSockets: replay the upgrade request upstream, then splice the sockets.
server.on('upgrade', (req, socket, head) => {
  const upstream = net.connect(TARGET, '127.0.0.1', () => {
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (const [name, value] of Object.entries(forwardHeaders(req))) {
      for (const v of Array.isArray(value) ? value : [value]) lines.push(`${name}: ${v}`);
    }
    upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (head?.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  const close = () => { upstream.destroy(); socket.destroy(); };
  upstream.on('error', close);
  socket.on('error', close);
});

server.listen(LISTEN, '0.0.0.0', () => {
  console.log(`Big Walking LAN HTTPS on :${LISTEN} → game server :${TARGET}`);
  for (const ip of lanAddresses) console.log(`  Phones / other computers: https://${ip}:${LISTEN}/`);
  console.log(`  This computer: https://localhost:${LISTEN}/ (use the Wi-Fi address above for crew invites)`);
  console.log('  Self-signed certificate: accept the browser warning once on each device.');
});
