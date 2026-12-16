import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import express from 'express';
import { IslandRoom } from './IslandRoom';
import { activeCrews, listCrews, reserveCrew } from './crews';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.resolve(here, '../../client/dist');
const root = path.resolve(here, '../../..');

interface ReleaseIdentity {
  version: string;
  commit: string;
}

export function readReleaseIdentity(env: NodeJS.ProcessEnv): ReleaseIdentity {
  let version = env.APP_VERSION?.trim();
  if (!version) {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
      if (typeof manifest.version === 'string') version = manifest.version.trim();
    } catch {
      // Standalone deployments may omit the root manifest.
    }
  }
  let commit = env.APP_COMMIT?.trim();
  if (!commit || commit === 'unknown') {
    try {
      commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
        cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      commit = 'unknown';
    }
  }
  return { version: version || '0.1.0', commit: commit || 'unknown' };
}

export function buildServerMeta(release: ReleaseIdentity, uptime: number, crewCount: number) {
  return { ok: true as const, ...release, uptimeSec: Math.floor(uptime), activeCrews: crewCount };
}

export function registerReleaseRoutes(app: express.Application, release: ReleaseIdentity) {
  app.get(['/health', '/version'], (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildServerMeta(release, process.uptime(), activeCrews.size));
  });
}

function iceServers(): Array<{ urls: string | string[]; username?: string; credential?: string }> {
  const out: Array<{ urls: string | string[]; username?: string; credential?: string }> = [{ urls: process.env.STUN_URL ?? 'stun:stun.l.google.com:19302' }];
  const turn = (process.env.TURN_URLS ?? '').split(',').map((u) => u.trim()).filter(Boolean);
  if (turn.length) out.push({ urls: turn, username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
  return out;
}

function createServer(release: ReleaseIdentity) {
  const server = new Server({
    // Deltas are about 0.4 KB and join snapshots about 20 KB. Deflate with context takeover
    // compresses both. At similar measured CPU cost, level 6 compressed 4.5× better than level 1.
    transport: new WebSocketTransport({
      pingInterval: 5000,
      pingMaxRetries: 4,
      perMessageDeflate: { zlibDeflateOptions: { level: 6 }, threshold: 512 },
    }),
    greet: false,
    express: (app) => configureHttp(app, release),
  });
  server.define('island', IslandRoom);
  return server;
}

function configureHttp(app: express.Application, release: ReleaseIdentity) {
  // Dev may use a separate Vite origin. Production Cloudflare Access uses the same HTTPS origin.
  app.use(['/crew', '/crews'], (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') { res.sendStatus(204); return; }
    next();
  });
  app.get('/crews', (_req, res) => {
    try { res.json(listCrews()); }
    catch { res.status(503).json({ error: 'Islands could not be listed. Try again, or use your crew code.' }); }
  });
  app.post('/crew', express.json({ limit: '8kb' }), async (req, res) => {
    try {
      if (!req.body || Array.isArray(req.body) || typeof req.body !== 'object') throw new Error('Invalid crew request.');
      res.json(await reserveCrew(req.body));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not join this crew.';
      const full = /locked|full|seat reservation/i.test(message);
      res.status(full ? 409 : 400).json({ error: full ? 'This crew is full (four players). Wait for a seat to open, then retry the same code.' : message });
    }
  });
  registerReleaseRoutes(app, release);
  // Voice chat ICE servers. STUN is enough on most home networks; players on phone / strict
  // corporate networks need a TURN relay — set TURN_URLS (comma separated), TURN_USERNAME and
  // TURN_CREDENTIAL in .env (see HOSTING.md).
  app.get('/config', (_req, res) => {
    // Public browser ICE configuration; Vite and the room server use different dev ports.
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.json({ iceServers: iceServers() });
  });
  // Mini PC / Docker mode: serve the built web client from the same origin.
  if (fs.existsSync(clientDist)) app.use(express.static(clientDist));
}

if (import.meta.main) {
  const portArg = process.argv.indexOf('--port');
  // `--port` wins over $PORT so the dev script can't collide with Vite's port; $PORT is for Docker / hosting.
  const port = Number(portArg > 0 ? process.argv[portArg + 1] : process.env.PORT ?? 2567);
  const server = createServer(readReleaseIdentity(process.env));
  await server.listen(port, process.env.HOST ?? '0.0.0.0');
  console.log(`Big Walking island server listening on :${port}${fs.existsSync(clientDist) ? ' (serving client/dist)' : ''}`);
}
