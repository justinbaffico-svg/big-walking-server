import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Client } from '@colyseus/core';
import { createIslandSim, dayPhase, forceBridgeDown, stepBots, type BotTask, type HubState, type IslandSave } from '@bigwalk/shared';

const storage = vi.hoisted(() => ({ write: vi.fn(), load: vi.fn(), newCode: vi.fn(() => 'ABC234'), shutdown: vi.fn() }));
vi.mock('@colyseus/core', () => ({
  // No sockets or real timers. WorldSim, puzzle reducers and IslandRoom lifecycle code stay real.
  Room: class {
    roomId = 'trigger-room';
    clients: unknown[] = [];
    clock = { setInterval: vi.fn() };
    setPrivate = vi.fn(async () => {});
    setPatchRate = vi.fn();
    onMessage = vi.fn();
    setSimulationInterval = vi.fn();
    broadcast = vi.fn();
    onBeforeShutdown() { storage.shutdown(); }
  },
  matchMaker: { create: vi.fn(), joinById: vi.fn() },
}));
vi.mock('../src/saves', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/saves')>(),
  saveStore: { write: storage.write, load: storage.load, newCode: storage.newCode },
}));
import { IslandRoom } from '../src/IslandRoom';
import { activeCrews } from '../src/crews';

let persisted: IslandSave | undefined;
beforeEach(() => {
  activeCrews.clear();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-29T10:00:00.000Z'));
  persisted = undefined;
  storage.write.mockImplementation((_code: string, save: IslandSave) => { persisted = structuredClone(save); });
});
afterEach(() => { activeCrews.clear(); vi.useRealTimers(); vi.restoreAllMocks(); });

function freshRoom() {
  const room = new IslandRoom();
  room.onCreate();
  expect(persisted?.puzzles.hub.solved).toBe(false);
  storage.write.mockClear();
  return room;
}

function unlockBridge(room: IslandRoom) {
  const hub = room.sim.puzzles.get('hub')!;
  forceBridgeDown(hub.state as HubState);
  hub.solved = true;
  hub.solvedAt = room.sim.time;
  vi.setSystemTime(new Date('2026-10-29T10:00:10.000Z'));
}

function expectUpdatedBridge() {
  expect(storage.write).toHaveBeenCalledTimes(1);
  expect(storage.write).toHaveBeenCalledWith('ABC234', expect.objectContaining({
    savedAt: '2026-10-29T10:00:10.000Z',
  }));
  const restored = createIslandSim();
  restored.importSave(persisted);
  expect(restored.puzzles.get('hub')!.solved).toBe(true);
  expect((restored.puzzles.get('hub')!.state as HubState).unlocked).toBe(true);
  expect((restored.puzzles.get('hub')!.state as HubState).bridge).toBe(1);
}

function latestCrew(room: IslandRoom) {
  return vi.mocked(room.broadcast).mock.calls.filter(([kind]) => kind === 'crew').at(-1)?.[1] as {
    status: string; savedAt: string; message?: string;
  } | undefined;
}

describe('IslandRoom automatic save triggers', () => {
  it('starts checkpoint crews with fresh codes and keeps origin/exploration on resume', () => {
    const room = new IslandRoom();
    room.onCreate({ checkpoint: 'CP-OPEN' });
    expect(storage.load).not.toHaveBeenCalled();
    expect(storage.newCode).toHaveBeenCalledOnce();
    expect(persisted?.checkpoint?.code).toBe('CP-OPEN');
    expect(persisted?.checkpoint?.exploration).toBe(true);
    room.onJoin({ sessionId: 'explorer' } as Client);
    const explorer = room.sim.players.get('explorer')!;
    // Crew members receive small offsets around the checkpoint approach rather than overlapping.
    expect(Math.hypot(explorer.x - room.sim.checkpoint!.spawn.x, explorer.z - room.sim.checkpoint!.spawn.z)).toBeLessThan(4);
    room.onDispose();
    storage.load.mockReturnValue(persisted);
    const resumed = new IslandRoom();
    resumed.onCreate({ save: 'ABC234' });
    expect(resumed.sim.checkpoint?.code).toBe('CP-OPEN');
    expect(resumed.sim.checkpoint?.exploration).toBe(true);
  });

  it('rejects a direct checkpoint request that also names an existing save before any writes', () => {
    const existing = createIslandSim().exportSave();
    storage.load.mockReturnValue(existing);
    expect(() => new IslandRoom().onCreate({ checkpoint: 'CP-OPEN', save: 'ABC234' })).toThrow(/new island/);
    expect(() => new IslandRoom().onCreate({ checkpoint: 'CP-MISSING' })).toThrow(/Unknown checkpoint/);
    expect(storage.load).not.toHaveBeenCalled();
    expect(storage.newCode).not.toHaveBeenCalled();
    expect(storage.write).not.toHaveBeenCalled();
    expect(activeCrews.size).toBe(0);
  });

  it('advances play time only with a connected crew and preserves the departure phase while reserved seats wait', () => {
    const room = freshRoom();
    const roomStep = room as unknown as { step(dt: number): void };
    room.sim.dayOffset = 450;
    // An unconsumed seat may keep an empty Colyseus room alive before first play.
    for (let i = 0; i < 400; i++) roomStep.step(0.05);
    expect(room.sim.time).toBe(0);
    expect(dayPhase(room.sim.time, room.sim.dayOffset)).toBe(0.5);
    const client = { sessionId: 'present' } as Client;
    (room.clients as unknown as unknown[]).push(client);
    room.onJoin(client);
    roomStep.step(0.05);
    expect(room.sim.time).toBe(0.05);
    const departurePhase = dayPhase(room.sim.time, room.sim.dayOffset);
    (room.clients as unknown as unknown[]).pop();
    room.onLeave(client);
    // Another pending reservation can delay disposal after the final human leaves.
    for (let i = 0; i < 400; i++) roomStep.step(0.05);
    expect(room.sim.time).toBe(0.05);
    expect(dayPhase(room.sim.time, room.sim.dayOffset)).toBe(departurePhase);
    room.onDispose();
    const resumed = createIslandSim();
    resumed.importSave(persisted);
    expect(dayPhase(resumed.time, resumed.dayOffset)).toBeCloseTo(departurePhase, 12);
  });

  it('writes newly solved progress from the real four-bot solver during the room step', () => {
    const room = freshRoom();
    (room.clients as unknown as unknown[]).push({ sessionId: 'test-host' });
    const runtime = room.sim.puzzles.get('01-blue-pegboard')!;
    const ids = Array.from({ length: 4 }, (_, index) => {
      const start = runtime.geom.spawns[index % runtime.geom.spawns.length];
      const id = `solver-${index}`;
      room.sim.addPlayer(id, { x: start.x, z: start.z, isBot: true });
      return id;
    });
    const tasks = new Map<string, BotTask>();
    runtime.plugin.bots({ sim: room.sim, bots: ids, puzzle: runtime, board: {} }).forEach((task, i) => tasks.set(ids[i], task));
    const roomStep = room as unknown as { step(dt: number): void };
    while (room.sim.time < 240 && !runtime.solved) {
      stepBots(room.sim, tasks, 1 / 20);
      roomStep.step(1 / 20);
    }
    expect(runtime.solved).toBe(true);
    expect(storage.write).toHaveBeenCalledTimes(1);
    expect(persisted?.puzzles['01-blue-pegboard'].solved).toBe(true);
    expect(persisted?.puzzles['01-blue-pegboard'].rewardItemId).toBeTruthy();
    const restored = createIslandSim();
    restored.importSave(persisted);
    expect(restored.puzzles.get('01-blue-pegboard')!.solved).toBe(true);
    expect(latestCrew(room)?.status).toBe('saved');
  });

  it.each(['leave', 'dispose', 'shutdown', 'periodic'] as const)('%s writes current durable changes rather than the initial save', (trigger) => {
    const room = freshRoom();
    unlockBridge(room);
    if (trigger === 'leave') {
      const client = { sessionId: 'departing' } as Client;
      room.onJoin(client);
      room.onLeave(client);
      expect(room.sim.players.has('departing')).toBe(false);
    } else if (trigger === 'dispose') {
      room.onDispose();
      expect(activeCrews.has('ABC234')).toBe(false);
    } else if (trigger === 'shutdown') {
      room.onBeforeShutdown();
      expect(storage.shutdown).toHaveBeenCalledOnce();
    } else {
      (room.clients as unknown as unknown[]).push({ sessionId: 'present' });
      const [callback, delay] = vi.mocked(room.clock.setInterval).mock.calls[0];
      expect(delay).toBe(60_000);
      callback();
    }
    expectUpdatedBridge();
    expect(latestCrew(room)).toEqual(expect.objectContaining({ status: 'saved', savedAt: '2026-10-29T10:00:10.000Z' }));
  });

  it('reports a failed write while retaining the last confirmed timestamp/save, then recovers', () => {
    const room = freshRoom();
    const lastComplete = structuredClone(persisted);
    unlockBridge(room);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    storage.write.mockImplementationOnce(() => { throw new Error('disk full'); });
    room.onLeave({ sessionId: 'departing' } as Client);
    expect(persisted).toEqual(lastComplete);
    expect(latestCrew(room)).toEqual(expect.objectContaining({
      status: 'error', savedAt: '2026-10-29T10:00:00.000Z', message: expect.stringContaining('could not be saved'),
    }));
    room.onLeave({ sessionId: 'retry' } as Client);
    expect(persisted?.puzzles.hub.solved).toBe(true);
    expect(latestCrew(room)).toEqual(expect.objectContaining({ status: 'saved', savedAt: '2026-10-29T10:00:10.000Z' }));
    expect(latestCrew(room)?.message).toBeUndefined();
  });
});
