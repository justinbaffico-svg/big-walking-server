import { afterEach, describe, expect, it, vi } from 'vitest';
import { createIslandSim, SnapshotEncoder } from '@bigwalk/shared';
import { connect } from '../src/game/net';
import type { Game } from '../src/game/Game';

const join = vi.hoisted(() => vi.fn());
vi.mock('@colyseus/sdk', () => ({ Client: class { joinById = join; } }));
afterEach(() => vi.useRealTimers());

async function crew() {
  vi.useFakeTimers();
  const events = new Map<string, (...args: any[]) => void>();
  const emit = (key: string, ...args: unknown[]) => events.get(key)!(...args);
  const room = {
    sessionId: 'test', connection: { isOpen: true }, reconnection: { enabled: true },
    send: vi.fn(), leave: vi.fn(),
    onMessage: (key: string, fn: () => void) => events.set(key, fn),
    onLeave: (fn: () => void) => events.set('leave', fn),
    onError: (fn: () => void) => events.set('error', fn),
  };
  join.mockResolvedValueOnce(room);
  const game = {
    opts: { roomId: 'test' }, input: { releaseAll: vi.fn() },
    attachNet: vi.fn(), receiveSnapshot: vi.fn(), setHud: vi.fn(), openSettings: vi.fn(),
  };
  const net = await connect(game as unknown as Game, 'ws://127.0.0.1');
  const sim = createIslandSim({ puzzles: [], scatter: false });
  const encoder = new SnapshotEncoder();
  encoder.encode(sim.snapshot());
  const welcome = { id: 'test', ...encoder.full() };
  emit('welcome', welcome);
  return { net, room, game, emit, welcome, full: () => emit('full', encoder.full()), delta: () => emit('delta', encoder.encode(sim.snapshot())) };
}

describe('a crew with an open socket and no island updates', () => {
  it('stops held input, opens recovery and ignores late messages before transport close', async () => {
    const { net, room, game, emit, welcome, delta } = await crew();
    const rtc = vi.fn();
    net.onRtc(rtc);
    vi.advanceTimersByTime(15_000);
    expect(game.input.releaseAll).toHaveBeenCalledOnce();
    expect(game.openSettings).toHaveBeenCalledOnce();
    expect(room.leave).toHaveBeenCalledWith(false);
    emit('welcome', welcome);
    emit('full', welcome);
    delta();
    emit('error', 500, 'too late');
    emit('rtc', { from: 'other', data: { type: 'hello' } });
    emit('leave');
    net.send('tf', {});
    net.leave();
    expect(game.setHud).toHaveBeenLastCalledWith({ status: expect.stringMatching(/^Disconnected/) });
    expect(game.receiveSnapshot).toHaveBeenCalledOnce();
    expect(game.openSettings).toHaveBeenCalledOnce();
    expect(rtc).not.toHaveBeenCalled();
    expect(room.send).toHaveBeenCalledOnce();
    expect(room.leave).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('allows brief gaps and lets queued snapshots arrive after a suspended tab wakes', async () => {
    const { net, room, game, full, delta } = await crew();
    vi.advanceTimersByTime(9500);
    delta();
    vi.advanceTimersByTime(9500);
    full();
    vi.advanceTimersByTime(12_000);
    delta();
    vi.advanceTimersByTime(3000);
    expect(game.input.releaseAll).not.toHaveBeenCalled();
    net.leave();
    vi.advanceTimersByTime(30_000);
    expect(room.leave).toHaveBeenCalledOnce();
    expect(game.openSettings).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('handles immediate transport loss once and cancels the silence check', async () => {
    const { room, game, emit } = await crew();
    emit('leave');
    vi.advanceTimersByTime(30_000);
    expect(game.openSettings).toHaveBeenCalledOnce();
    expect(room.leave).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
