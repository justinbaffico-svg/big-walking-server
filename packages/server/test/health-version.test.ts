import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import { CloseCode, OnMessageException, type Client } from '@colyseus/core';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parsePrivateReleaseArgs, validateReleasePort } from '../../../scripts/private-release.mjs';
import { IslandRoom } from '../src/IslandRoom';
import { activeCrews } from '../src/crews';
import { buildServerMeta, readReleaseIdentity, registerReleaseRoutes } from '../src/index';
import { saveStore } from '../src/saves';

vi.mock('node:child_process', async (importOriginal) => ({
  ...await importOriginal<typeof import('node:child_process')>(),
  execFileSync: vi.fn(),
}));

afterEach(() => {
  activeCrews.clear();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

const release = { version: '0.2.0-private.1', commit: 'abcd123' };

describe('release metadata', () => {
  it('prefers explicit build metadata and rounds uptime down to seconds', () => {
    const identity = readReleaseIdentity({ APP_VERSION: release.version, APP_COMMIT: release.commit });
    expect(execFileSync).not.toHaveBeenCalled();
    expect(buildServerMeta(identity, 42.9, 3)).toEqual({ ok: true, ...release, uptimeSec: 42, activeCrews: 3 });
  });

  it('falls back to the root manifest and the startup Git revision', () => {
    vi.mocked(execFileSync).mockReturnValue('abc1234\n');
    const manifest = JSON.parse(fs.readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
    expect(readReleaseIdentity({ APP_COMMIT: 'unknown' })).toEqual({ version: manifest.version, commit: 'abc1234' });
    expect(execFileSync).toHaveBeenCalledExactlyOnceWith('git', ['rev-parse', '--short', 'HEAD'], expect.any(Object));
  });

  it('has stable defaults when deployed without Git or the root manifest', () => {
    vi.spyOn(fs, 'readFileSync').mockImplementationOnce(() => { throw new Error('missing manifest'); });
    vi.mocked(execFileSync).mockImplementationOnce(() => { throw new Error('missing Git'); });
    expect(readReleaseIdentity({ APP_VERSION: ' ', APP_COMMIT: ' ' })).toEqual({ version: '0.1.0', commit: 'unknown' });
  });

  it('serves uncached JSON with live crew counts on both routes', async () => {
    const app = express();
    registerReleaseRoutes(app, release);
    const listener = app.listen(0, '127.0.0.1');
    try {
      await once(listener, 'listening');
      vi.spyOn(process, 'uptime').mockReturnValue(17.2);
      const { port } = listener.address() as AddressInfo;
      for (const [index, route] of ['/health', '/version'].entries()) {
        activeCrews.set(`crew-${index}`, `room-${index}`);
        const response = await fetch(`http://127.0.0.1:${port}${route}`);
        expect(response.status).toBe(200);
        expect(response.headers.get('access-control-allow-origin')).toBe('*');
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(await response.json()).toEqual({ ok: true, ...release, uptimeSec: 17, activeCrews: index + 1 });
      }
    } finally {
      await new Promise<void>((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
    }
  });
});

describe('private launcher arguments', () => {
  it('defaults to port 3000 and the checkout save directory', () => {
    expect(parsePrivateReleaseArgs([])).toMatchObject({
      port: 3000, httpsPort: 3443, saveDir: expect.stringMatching(/[/\\]data[/\\]saves$/), tunnel: false,
    });
  });

  it('resolves isolated saves and accepts custom HTTP and HTTPS ports with a tunnel', () => {
    expect(parsePrivateReleaseArgs(['--isolated', '--tunnel', '--https', '--port', '3025', '--https-port', '3445', '--dry-run']))
      .toMatchObject({
        port: 3025, https: true, httpsPort: 3445, tunnel: true, dryRun: true,
        saveDir: expect.stringMatching(/[/\\]\.cache[/\\]private-release-saves$/),
      });
    expect(parsePrivateReleaseArgs(['--build', '--save-dir', 'my saves'])).toMatchObject({ build: true, saveDir: 'my saves' });
  });

  it('requires explicit consent to use the reserved port for the server or proxy', () => {
    expect(() => validateReleasePort(42861, false)).toThrow(/--force-port/);
    expect(() => parsePrivateReleaseArgs(['--port', '42861'])).toThrow(/--force-port/);
    expect(() => parsePrivateReleaseArgs(['--https', '--https-port', '42861'])).toThrow(/--force-port/);
    expect(parsePrivateReleaseArgs(['--port', '42861', '--force-port']).port).toBe(42861);
  });

  it('rejects invalid and conflicting arguments', () => {
    for (const port of ['0', '65536', '2.5', 'not-a-port']) expect(() => validateReleasePort(port)).toThrow(/Invalid port/);
    expect(() => parsePrivateReleaseArgs(['--port'])).toThrow();
    expect(() => parsePrivateReleaseArgs(['--https', '--https-port', '3000'])).toThrow(/different ports/);
    expect(() => parsePrivateReleaseArgs(['--isolated', '--save-dir', 'custom'])).toThrow(/either/);
  });
});

describe('island connection diagnostics', () => {
  function createRoom() {
    vi.spyOn(saveStore, 'newCode').mockReturnValue('ABC234');
    vi.spyOn(saveStore, 'write').mockImplementation(() => {});
    const room = new IslandRoom();
    vi.spyOn(room, 'setPrivate').mockResolvedValue(undefined);
    vi.spyOn(room, 'setSimulationInterval').mockImplementation(() => {});
    vi.spyOn(room, 'broadcast').mockImplementation(() => {});
    room.onCreate();
    return room;
  }

  it('logs the unexpected close after the client is removed and still saves progress', () => {
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    const room = createRoom();
    const client = { sessionId: 'departing' } as Client;
    room.onJoin(client);
    room.clients.push({ sessionId: 'staying' } as Client);
    vi.mocked(performance.now).mockReturnValue(6250);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(saveStore.write).mockClear();

    room.onLeave(client, CloseCode.ABNORMAL_CLOSURE);
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(
      'crew=ABC234 sessionId=departing closeCode=1006 remainingClients=1 roomAgeSec=5',
    ));
    expect(room.sim.players.has(client.sessionId)).toBe(false);
    expect(saveStore.write).toHaveBeenCalledOnce();
  });

  it('keeps consented leaves and planned shutdowns out of the warning log', () => {
    const room = createRoom();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    room.onLeave({ sessionId: 'leaving' } as Client, CloseCode.CONSENTED);
    room.onLeave({ sessionId: 'shutdown' } as Client, CloseCode.SERVER_SHUTDOWN);
    expect(warn).not.toHaveBeenCalled();
  });

  it('routes Colyseus client exceptions to the client error log', () => {
    const room = createRoom();
    const client = { sessionId: 'walker' } as Client;
    const error = new Error('handler failed\nwith details');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    room.onUncaughtException(new OnMessageException(error, error.message, client, null, 'ready'), 'onMessage');
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(
      'crew=ABC234 sessionId=walker message="handler failed\\nwith details"',
    ));
  });
});
