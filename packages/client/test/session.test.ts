import { afterEach, describe, expect, it, vi } from 'vitest';
import { InputManager } from '../src/core/InputManager';
import { cancelSession, rejoinOptions, sessionStop, type SessionResources } from '../src/game/session';

afterEach(() => vi.unstubAllGlobals());

function sessionRig(online = true) {
  vi.stubGlobal('navigator', { maxTouchPoints: 0, getGamepads: () => [] });
  const input = new InputManager();
  const detach = vi.spyOn(input, 'detach');
  const voice = online ? { dispose: vi.fn() } : null;
  const audio = { dispose: vi.fn() };
  const net = online ? { leave: vi.fn() } : null;
  const session = { game: { input, net }, voice, audio } as unknown as SessionResources;
  return { session, input, detach, voice, audio, net };
}

describe('departing a walking session', () => {
  it('rejoins only the acknowledged island and keeps the player and server, even after a checkpoint start', () => {
    const opts = { online: true, bots: 3, name: 'Caro', serverUrl: 'ws://localhost:2567', roomId: 'old', checkpoint: 'CP-13-KETTLES', unlock: true, at: 'hub' };
    expect(rejoinOptions(opts, 'CKA234')).toEqual({ online: true, bots: 0, name: 'Caro', serverUrl: opts.serverUrl, saveCode: 'CKA234' });
    expect(rejoinOptions(opts)).toBeNull();
    expect(rejoinOptions(opts, 'CP-13-KETTLES')).toBeNull();
    expect(rejoinOptions({ ...opts, online: false }, 'CKA234')).toBeNull();
  });

  it('a disconnect and a departure cancel held input and dispose voice', () => {
    const { session, input, voice } = sessionRig();
    input.press('THROW', 'key:KeyF');
    input.press('WALKIE_PTT', 'key:KeyV');
    expect(input.poll(0.016).held.has('THROW')).toBe(true);
    cancelSession(session);
    const frame = input.poll(0.016);
    expect(frame.cancelled).toBe(true);
    expect(frame.held.size).toBe(0);
    expect(frame.pressed.size).toBe(0);
    expect(input.uiOpen).toBe(true);
    expect(voice!.dispose).toHaveBeenCalledOnce();
    input.press('INTERACT', 'key:KeyE');
    expect(input.poll(0.016).pressed.size).toBe(0);
  });

  it('Leave to title, pagehide and unmount cannot send several room departures', () => {
    const { session, detach, voice, audio, net } = sessionRig();
    const stop = sessionStop(session);
    stop();
    stop();
    stop();
    expect(detach).toHaveBeenCalledOnce();
    expect(voice!.dispose).toHaveBeenCalledOnce();
    expect(audio.dispose).toHaveBeenCalledOnce();
    expect(net!.leave).toHaveBeenCalledOnce();
    expect(voice!.dispose.mock.invocationCallOrder[0]).toBeLessThan(net!.leave.mock.invocationCallOrder[0]);
  });

  it('offline solo leaves cleanly without a microphone or room', () => {
    const { session, input, audio, detach } = sessionRig(false);
    input.setVirtualStick(1, -1);
    const stop = sessionStop(session);
    expect(() => stop()).not.toThrow();
    expect([input.poll(0.016).moveRight, input.poll(0.016).moveForward]).toEqual([0, 0]);
    expect(detach).toHaveBeenCalledOnce();
    expect(audio.dispose).toHaveBeenCalledOnce();
  });
});

it('a held A/Cross cannot confirm again on the title or jump on a newly mounted island', () => {
  const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: i === 0, value: i === 0 ? 1 : 0 }));
  vi.stubGlobal('navigator', { maxTouchPoints: 0, getGamepads: () => [{ connected: true, buttons, axes: [0, 0, 0, 0] }] });
  const title = new InputManager();
  title.setUiOpen(true);
  title.latchHeldGamepad();
  const confirm = vi.fn();
  title.onUi(confirm);
  title.poll(.016);
  expect(confirm).not.toHaveBeenCalled();
  const game = new InputManager();
  game.latchHeldGamepad();
  expect(game.poll(.016).pressed.has('JUMP')).toBe(false);
  buttons[0] = { pressed: false, value: 0 };
  title.poll(.016);
  game.poll(.016);
  buttons[0] = { pressed: true, value: 1 };
  title.poll(.016);
  expect(confirm).toHaveBeenCalledExactlyOnceWith('UI_CONFIRM');
  expect(game.poll(.016).pressed.has('JUMP')).toBe(true);
});
