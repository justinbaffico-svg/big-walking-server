#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('..', import.meta.url));
const reservedPort = 42861;

export function validateReleasePort(port, allowReserved = false) {
  if (!/^\d+$/.test(String(port)) || !Number.isInteger(Number(port)) || port < 1 || port > 65535) {
    throw new Error(`Invalid port "${port}". Choose a whole number from 1 to 65535.`);
  }
  const number = Number(port);
  if (number === reservedPort && !allowReserved) {
    throw new Error(`Port ${reservedPort} is reserved for an existing test window. Pass --force-port to override.`);
  }
  return number;
}

export function parsePrivateReleaseArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      port: { type: 'string', default: '3000' },
      'force-port': { type: 'boolean' },
      build: { type: 'boolean' },
      'save-dir': { type: 'string' },
      isolated: { type: 'boolean' },
      https: { type: 'boolean' },
      'https-port': { type: 'string', default: '3443' },
      tunnel: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
    },
  });
  const port = validateReleasePort(values.port, values['force-port']);
  const httpsPort = validateReleasePort(values['https-port'], values['force-port']);
  if (values.https && port === httpsPort) throw new Error('The game and HTTPS proxy need different ports.');
  if (values['save-dir'] === '') throw new Error('--save-dir requires a directory path.');
  if (values.isolated && values['save-dir']) throw new Error('Choose either --isolated or --save-dir.');
  return {
    port,
    build: values.build ?? false,
    saveDir: values['save-dir'] ?? path.join(root, values.isolated ? '.cache/private-release-saves' : 'data/saves'),
    https: values.https ?? false,
    httpsPort,
    tunnel: values.tunnel ?? false,
    dryRun: values['dry-run'] ?? false,
  };
}

function printBanner(url, healthUrl, { port, saveDir }) {
  const lan = Object.values(networkInterfaces()).flat()
    .filter((address) => address?.family === 'IPv4' && !address.internal)
    .map(({ address }) => `http://${address}:${port}/`);
  console.log('\nBig Walking private release');
  console.log(`  Local        ${url}`);
  console.log(`  LAN / Wi-Fi  ${lan.join('  ') || 'No external IPv4 address found'}`);
  console.log(`  Health       ${healthUrl}`);
  console.log(`  Save folder  ${saveDir}`);
  console.log('  Controllers  Connect DualSense or Xbox before opening the game, then press a button.');
  console.log('  Crew invite  Start an online island and copy the invite from Settings using the address your crew can reach.\n');
}

async function waitForHealth(url, signal) {
  while (!signal.aborted) {
    try {
      const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]) });
      await response.body?.cancel();
      if (response.status === 200) return;
    } catch {
      // Allow the server time to finish starting.
    }
    await delay(200, undefined, { signal });
  }
  signal.throwIfAborted();
}

function childFailure(name, { code, signal, error }) {
  return new Error(`${name} ${error ? `could not start: ${error.message}` : `exited (${signal ?? code})`}.`);
}

async function runPrivateRelease(argv) {
  const config = parsePrivateReleaseArgs(argv);
  const saveDir = path.resolve(config.saveDir);
  const build = config.build || !existsSync(path.join(root, 'packages/client/dist/index.html'));
  const url = new URL(`http://127.0.0.1:${config.port}/`);
  const healthUrl = new URL('/health', url);
  if (config.dryRun) {
    console.log(JSON.stringify({ ...config, saveDir, build, url: url.href, healthUrl: healthUrl.href }, null, 2));
    return;
  }

  const children = new Map();
  const detached = process.platform !== 'win32';
  const stopping = new AbortController();
  const stopped = once(stopping.signal, 'abort');
  const stop = (signal) => {
    process.exitCode = signal === 'SIGINT' ? 130 : 143;
    stopping.abort();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  function start(name, command, args, options = {}) {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit', detached, ...options });
    const finished = new Promise((resolve) => {
      child.once('error', (error) => resolve({ error }));
      child.once('close', (code, signal) => resolve({ code, signal }));
    });
    children.set(child, finished);
    void finished.then(() => children.delete(child));
    return { child, finished, name };
  }

  function untilExit({ name, finished }) {
    return finished.then((result) => {
      if (!stopping.signal.aborted) throw childFailure(name, result);
    });
  }

  function terminate(child, signal) {
    if (!child.pid) return;
    try {
      // A build can have several npm and compiler descendants.
      if (detached) process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }

  try {
    if (build) {
      const buildTask = process.env.npm_execpath
        ? start('Build', process.execPath, [process.env.npm_execpath, 'run', 'build'])
        : start('Build', 'npm', ['run', 'build'], { shell: !detached });
      const result = await Promise.race([buildTask.finished, stopped]);
      if (stopping.signal.aborted) return;
      if (result.code !== 0) throw childFailure(buildTask.name, result);
    }

    const server = start('Game server', process.execPath, [
      '--import', 'tsx', 'packages/server/src/index.ts', '--port', String(config.port),
    ], {
      env: { ...process.env, HOST: '0.0.0.0', SAVE_DIR: saveDir },
      stdio: ['inherit', 'pipe', 'inherit'],
    });
    server.child.stdout.pipe(process.stdout, { end: false });
    const lines = createInterface({ input: server.child.stdout });
    // Wait for this child to bind before probing, in case a different server already owns the port.
    const startup = AbortSignal.any([stopping.signal, AbortSignal.timeout(30_000)]);
    const ready = async () => {
      for await (const line of lines) {
        if (line.startsWith(`Big Walking island server listening on :${config.port}`)) break;
      }
      await waitForHealth(healthUrl, startup);
    };
    const startupTimeout = once(startup, 'abort').then(() => startup.throwIfAborted());
    const serverExit = untilExit(server);
    await Promise.race([ready(), serverExit, stopped, startupTimeout]);
    if (stopping.signal.aborted) return;
    printBanner(url, healthUrl, { port: config.port, saveDir });

    const running = [serverExit];
    if (config.https) {
      running.push(untilExit(start('LAN HTTPS proxy', process.execPath, ['scripts/lan-https.mjs'], {
        env: { ...process.env, GAME_PORT: String(config.port), HTTPS_PORT: String(config.httpsPort) },
      })));
    }
    if (config.tunnel) {
      console.warn('Anyone with the random trycloudflare.com URL can join until the tunnel stops.');
      running.push(untilExit(start('Cloudflare quick tunnel', 'cloudflared', [
        'tunnel', '--no-autoupdate', '--url', url.origin,
      ])));
    }
    await Promise.race([stopped, ...running]);
  } finally {
    stopping.abort();
    for (const child of children.keys()) terminate(child, 'SIGTERM');
    await Promise.race([Promise.all(children.values()), delay(5000, undefined, { ref: false })]);
    for (const child of children.keys()) terminate(child, 'SIGKILL');
    await Promise.all(children.values());
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

if (import.meta.main) {
  try {
    await runPrivateRelease(process.argv.slice(2));
  } catch (error) {
    console.error(`Private release: ${error.message}`);
    process.exitCode ||= 1;
  }
}
