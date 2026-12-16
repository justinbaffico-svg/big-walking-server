import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorldSim } from '@bigwalk/shared';
import {
  BASE_SENSITIVITY,
  DEFAULT_LOOK,
  LOOK_RANGE,
  LOOK_STORAGE_KEY,
  clampLook,
  loadLook,
  sanitizeLook,
  saveLook,
  sensitivityFor,
  stepLook,
} from '../src/core/lookSettings';
import { GAMEPAD_UI_BINDINGS, KEY_BINDINGS, stickToUi, type UiAction } from '../src/core/inputLogic';
import { InputManager } from '../src/core/InputManager';
import { PlayerController } from '../src/core/PlayerController';
import type { Game } from '../src/game/Game';

afterEach(() => vi.unstubAllGlobals());

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}
const blocked = {
  getItem: () => { throw new Error('SecurityError'); },
  setItem: () => { throw new Error('QuotaExceededError'); },
  removeItem: () => { throw new Error('SecurityError'); },
};

describe('look settings validation', () => {
  it('garbage of any shape falls back to defaults', () => {
    for (const raw of [null, undefined, 3, 'fast', [], [2, 2], true]) expect(sanitizeLook(raw)).toEqual(DEFAULT_LOOK);
  });

  it('rejects non-finite, non-number and wrongly typed fields individually', () => {
    const s = sanitizeLook({ mouse: Number.NaN, trackpad: Infinity, controller: '2', touch: 1.5, invertY: 'true' });
    expect(s).toEqual({ ...DEFAULT_LOOK, touch: 1.5 });
  });

  it('clamps to the supported range and snaps to the slider grid', () => {
    const s = sanitizeLook({ mouse: 99, trackpad: -4, controller: 1.234, touch: 0, invertY: true });
    expect(s.mouse).toBe(LOOK_RANGE.max);
    expect(s.trackpad).toBe(LOOK_RANGE.min);
    expect(s.controller).toBe(1.25);
    expect(s.touch).toBe(LOOK_RANGE.min);
    expect(s.invertY).toBe(true);
    expect(clampLook(0.1 + 0.2)).toBe(0.3);
  });

  it('drops unknown fields so storage cannot inject extra state', () => {
    expect(Object.keys(sanitizeLook({ mouse: 2, __proto__: { invertY: true }, stick: 9, evil: 'x' })).sort()).toEqual(['controller', 'fov', 'invertX', 'invertY', 'mouse', 'touch', 'trackpad']);
    expect(sanitizeLook(JSON.parse('{"__proto__":{"invertY":true}}')).invertY).toBe(false);
  });

  it('stepping never leaves the range', () => {
    let v = 1;
    for (let i = 0; i < 200; i++) v = stepLook(v, 1);
    expect(v).toBe(LOOK_RANGE.max);
    for (let i = 0; i < 200; i++) v = stepLook(v, -1);
    expect(v).toBe(LOOK_RANGE.min);
    expect(stepLook(1, 1)).toBe(1.05);
  });

  it('left stick menu direction follows the dominant axis with a dead zone', () => {
    expect(stickToUi(0.2, 0.3)).toBeNull();
    expect(stickToUi(0, -0.9)).toBe('UI_UP');
    expect(stickToUi(0.3, 0.8)).toBe('UI_DOWN');
    expect(stickToUi(-0.9, 0.4)).toBe('UI_LEFT');
    expect(stickToUi(0.7, 0)).toBe('UI_RIGHT');
  });
});

describe('look settings persistence', () => {
  it('round-trips through storage', () => {
    const store = memoryStorage();
    const s = { ...DEFAULT_LOOK, mouse: 1.5, controller: 0.6, invertY: true };
    expect(saveLook(store, s)).toBe(true);
    expect(loadLook(store)).toEqual(s);
    expect(JSON.parse(store.data.get(LOOK_STORAGE_KEY)!).v).toBe(1);
  });

  it('corrupt JSON or tampered values load safely', () => {
    expect(loadLook(memoryStorage({ [LOOK_STORAGE_KEY]: '{not json' }))).toEqual(DEFAULT_LOOK);
    expect(loadLook(memoryStorage({ [LOOK_STORAGE_KEY]: '{"v":1,"mouse":1e308,"touch":-1}' }))).toEqual({ ...DEFAULT_LOOK, mouse: LOOK_RANGE.max, touch: LOOK_RANGE.min });
  });

  it('blocked or missing storage never throws and keeps defaults', () => {
    expect(loadLook(blocked)).toEqual(DEFAULT_LOOK);
    expect(loadLook(null)).toEqual(DEFAULT_LOOK);
    expect(saveLook(blocked, { ...DEFAULT_LOOK, mouse: 2 })).toBe(false);
    expect(saveLook(null, DEFAULT_LOOK)).toBe(false);
  });

  it('reset to defaults removes the stored record', () => {
    const store = memoryStorage();
    saveLook(store, { ...DEFAULT_LOOK, touch: 2 });
    expect(store.data.has(LOOK_STORAGE_KEY)).toBe(true);
    saveLook(store, { ...DEFAULT_LOOK });
    expect(store.data.has(LOOK_STORAGE_KEY)).toBe(false);
  });

  it('sanitizes again on save, so an invalid in-memory value is never written', () => {
    const store = memoryStorage();
    saveLook(store, { ...DEFAULT_LOOK, mouse: Number.NaN, trackpad: 50 } as typeof DEFAULT_LOOK);
    expect(JSON.parse(store.data.get(LOOK_STORAGE_KEY)!)).toMatchObject({ mouse: 1, trackpad: LOOK_RANGE.max });
  });
});

// ------------------------------------------------------------- InputManager integration

type Btn = { pressed: boolean; value: number };
function padRig() {
  let t = 1000;
  vi.stubGlobal('performance', { now: () => t });
  const buttons: Btn[] = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
  const axes = [0, 0, 0, 0];
  vi.stubGlobal('navigator', { maxTouchPoints: 0, getGamepads: () => [{ connected: true, buttons, axes }] });
  const input = new InputManager();
  const ui: UiAction[] = [];
  input.onUi((a) => ui.push(a));
  const set = (i: number, on: boolean) => (buttons[i] = { pressed: on, value: on ? 1 : 0 });
  const poll = (ms = 16) => {
    t += ms;
    return input.poll(ms / 1000);
  };
  return { input, buttons, axes, set, poll, ui };
}

describe('look settings drive InputManager', () => {
  it('multipliers scale each device and invert Y flips only the vertical axis', () => {
    const { input, axes, poll } = padRig();
    axes[2] = 1;
    axes[3] = 1;
    const base = poll();
    input.applyLookSettings({ ...DEFAULT_LOOK, controller: 2, invertY: true });
    const fast = poll();
    expect(fast.lookX).toBeCloseTo(base.lookX * 2);
    expect(fast.lookY).toBeCloseTo(-base.lookY * 2);
    expect(input.sensitivity).toEqual(sensitivityFor({ ...DEFAULT_LOOK, controller: 2, invertY: true }));
    expect(input.sensitivity.mouse).toBe(BASE_SENSITIVITY.mouse);
  });

  it('touch look uses the touch multiplier', () => {
    const input = new InputManager();
    input.addVirtualLook(10, 10);
    const base = input.poll(0.016);
    input.applyLookSettings({ ...DEFAULT_LOOK, touch: 0.5, invertY: true });
    input.addVirtualLook(10, 10);
    const slow = input.poll(0.016);
    expect(slow.lookX).toBeCloseTo(base.lookX / 2);
    expect(slow.lookY).toBeCloseTo(-base.lookY / 2);
  });
});

describe('Options: tool modifier and settings tap', () => {
  it('a clean tap opens settings on release, never on press', () => {
    const { set, poll } = padRig();
    set(9, true);
    const down = poll();
    expect(down.pressed.has('SETTINGS')).toBe(false);
    expect(down.held.has('TOOL_MODIFIER')).toBe(true);
    set(9, false);
    expect(poll().pressed.has('SETTINGS')).toBe(true);
  });

  it('every Options chord keeps its tool and never opens settings', () => {
    for (const [i, tool] of [[3, 'WALKIE_PTT'], [2, 'WALKIE_CHANNEL_NEXT'], [0, 'FLARE'], [1, 'KICK'], [10, 'LASER_AIM'], [8, 'HELP'], [12, 'SIGNAL_1']] as const) {
      const { set, poll } = padRig();
      set(9, true);
      poll();
      set(i, true);
      expect(poll().pressed.has(tool), tool).toBe(true);
      set(i, false);
      poll();
      set(9, false);
      expect(poll().pressed.has('SETTINGS'), tool).toBe(false);
      vi.unstubAllGlobals();
    }
  });

  it('pressing Options together with a button in the same frame is a chord', () => {
    const { set, poll } = padRig();
    set(9, true);
    set(3, true);
    expect(poll().pressed.has('WALKIE_PTT')).toBe(true);
    set(3, false);
    set(9, false);
    expect(poll().pressed.has('SETTINGS')).toBe(false);
  });

  it('a long Options hold (a modifier the player changed their mind about) does not open settings', () => {
    const { set, poll } = padRig();
    set(9, true);
    poll();
    poll(600);
    set(9, false);
    expect(poll().pressed.has('SETTINGS')).toBe(false);
  });

  it('shoulder arm combinations while holding Options stay arms and cancel the tap', () => {
    const { set, poll } = padRig();
    set(9, true);
    poll();
    set(4, true);
    set(7, true);
    const f = poll();
    expect(f.held.has('ARM_LEFT_POINT')).toBe(true);
    expect(f.held.has('ARM_RIGHT_RAISE')).toBe(true);
    set(4, false);
    set(7, false);
    set(9, false);
    expect(poll().pressed.has('SETTINGS')).toBe(false);
  });
});

describe('a menu owns input while open', () => {
  it('opening cancels held actions; gameplay presses, movement and look are suppressed', () => {
    const { input, set, axes, poll } = padRig();
    set(3, true);
    axes[0] = 1;
    axes[2] = 1;
    expect(poll().held.has('THROW')).toBe(true);
    input.setUiOpen(true);
    const f = poll();
    expect(f.cancelled).toBe(true);
    expect(f.released.has('THROW')).toBe(true);
    expect(f.held.size).toBe(0);
    set(0, true);
    input.press('INTERACT', 'key:KeyE');
    input.virtualButton('DROP', true);
    input.setVirtualStick(0, -1);
    input.addVirtualLook(50, 50);
    const g = poll();
    expect(g.pressed.size).toBe(0);
    expect(g.held.size).toBe(0);
    expect([g.moveForward, g.moveRight, g.lookX, g.lookY]).toEqual([0, 0, 0, 0]);
  });

  it('controller navigates with D-pad, stick repeat, confirm and back', () => {
    const { input, set, axes, poll, ui } = padRig();
    input.setUiOpen(true);
    poll();
    for (const [i, a] of Object.entries(GAMEPAD_UI_BINDINGS)) {
      set(Number(i), true);
      poll();
      set(Number(i), false);
      poll();
      expect(ui.pop()).toBe(a);
    }
    ui.length = 0;
    axes[1] = -1;
    poll();
    expect(ui).toEqual(['UI_UP']);
    poll(300);
    expect(ui).toEqual(['UI_UP']);
    poll(150);
    poll(120);
    expect(ui).toEqual(['UI_UP', 'UI_UP', 'UI_UP']);
    axes[1] = 0;
    poll(500);
    expect(ui.length).toBe(3);
  });

  it('the button that closes the menu is latched and cannot act in the world', () => {
    const { input, set, poll } = padRig();
    input.onUi((a) => a === 'UI_BACK' && input.setUiOpen(false));
    input.setUiOpen(true);
    poll();
    set(1, true); // Circle: back in the menu, crouch in the world
    const closing = poll();
    expect(input.uiOpen).toBe(false);
    expect(closing.pressed.has('CROUCH')).toBe(false);
    const after = poll();
    expect(after.pressed.has('CROUCH')).toBe(false);
    expect(after.held.has('CROUCH')).toBe(false);
    set(1, false);
    expect(poll().released.has('CROUCH')).toBe(false);
    set(1, true);
    expect(poll().pressed.has('CROUCH')).toBe(true);
  });

  it('Options closes the menu without leaving a pending settings tap or tool modifier', () => {
    const { input, set, poll } = padRig();
    input.onUi((a) => a === 'UI_BACK' && input.setUiOpen(false));
    input.setUiOpen(true);
    poll();
    set(9, true);
    poll();
    expect(input.uiOpen).toBe(false);
    expect(poll().held.has('TOOL_MODIFIER')).toBe(false);
    set(9, false);
    expect(poll().pressed.has('SETTINGS')).toBe(false);
  });
});

describe('focus cancellation holds for a controller (PR #1 follow-up)', () => {
  it('a trigger still held after focus loss does not re-press and restart a throw charge', () => {
    const { input, set, poll } = padRig();
    set(3, true);
    expect(poll().pressed.has('THROW')).toBe(true);
    input.releaseAll();
    expect(poll().cancelled).toBe(true);
    const next = poll();
    expect(next.pressed.has('THROW')).toBe(false);
    expect(next.held.has('THROW')).toBe(false);
    set(3, false);
    poll();
    set(3, true);
    expect(poll().pressed.has('THROW')).toBe(true);
  });
});

// Real DOM listeners on lightweight EventTargets.
function domRig() {
  const win = Object.assign(new EventTarget(), { matchMedia: () => ({ matches: false }) });
  const canvas = Object.assign(new EventTarget(), { requestPointerLock: vi.fn() });
  const doc = Object.assign(new EventTarget(), { pointerLockElement: null as EventTarget | null, exitPointerLock: vi.fn() });
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', { maxTouchPoints: 0, getGamepads: () => [] });
  const input = new InputManager();
  input.attach(canvas as unknown as HTMLElement);
  const ui: UiAction[] = [];
  input.onUi((a) => ui.push(a));
  const fire = (target: EventTarget, type: string, props = {}) => {
    const e = Object.assign(new Event(type, { cancelable: true }), props);
    target.dispatchEvent(e);
    return e;
  };
  return { input, win, canvas, doc, fire, ui };
}

describe('keyboard and mouse with the settings panel', () => {
  it('O opens settings; a second Escape after the mouse is released also opens it', () => {
    expect(KEY_BINDINGS.KeyO).toBe('SETTINGS');
    const { input, win, fire } = domRig();
    try {
      fire(win, 'keydown', { code: 'KeyO' });
      expect(input.poll(0.016).pressed.has('SETTINGS')).toBe(true);
      fire(win, 'keyup', { code: 'KeyO' });
      input.lockFailed = true;
      fire(win, 'keydown', { code: 'Escape' });
      expect(input.poll(0.016).pressed.has('SETTINGS')).toBe(false);
      expect(input.mouseLookActive).toBe(false);
      fire(win, 'keydown', { code: 'Escape' });
      expect(input.poll(0.016).pressed.has('SETTINGS')).toBe(true);
    } finally { input.detach(); }
  });

  it('while open: Escape/O go back, arrows navigate, WASD, mouse buttons and mouse look do nothing', () => {
    const { input, win, canvas, doc, fire, ui } = domRig();
    try {
      doc.pointerLockElement = canvas;
      doc.dispatchEvent(new Event('pointerlockchange'));
      input.setUiOpen(true);
      expect(doc.exitPointerLock).toHaveBeenCalled();
      expect(input.mouseLookActive).toBe(false);
      input.poll(0.016);
      fire(win, 'keydown', { code: 'KeyW' });
      fire(win, 'keydown', { code: 'KeyF' });
      fire(canvas, 'mousedown', { button: 0 });
      fire(win, 'mousemove', { movementX: 80, movementY: 80 });
      fire(canvas, 'mousemove', { movementX: 80, movementY: 80 });
      const f = input.poll(0.016);
      expect([f.moveForward, f.lookX, f.lookY, f.pressed.size, f.held.size]).toEqual([0, 0, 0, 0, 0]);
      const tab = fire(win, 'keydown', { code: 'Tab' });
      expect(tab.defaultPrevented).toBe(false); // native focus navigation stays available
      fire(win, 'keydown', { code: 'ArrowDown' });
      fire(win, 'keydown', { code: 'ArrowUp' });
      fire(win, 'keydown', { code: 'ArrowRight' });
      fire(win, 'keydown', { code: 'Escape' });
      fire(win, 'keydown', { code: 'KeyO' });
      expect(ui).toEqual(['UI_DOWN', 'UI_UP', 'UI_RIGHT', 'UI_BACK', 'UI_BACK']);
    } finally { input.detach(); }
  });

  it('closing re-enables play: keys held through the menu do not leak, new input works', () => {
    const { input, win, fire } = domRig();
    try {
      input.lockFailed = true;
      input.setUiOpen(true);
      fire(win, 'keydown', { code: 'KeyW' });
      input.setUiOpen(false);
      expect(input.mouseLookActive).toBe(true);
      expect(input.poll(0.016).moveForward).toBe(0);
      fire(win, 'keyup', { code: 'KeyW' });
      fire(win, 'keydown', { code: 'KeyW' });
      expect(input.poll(0.016).moveForward).toBe(1);
    } finally { input.detach(); }
  });
});

describe('opening settings mid-throw through the real controller', () => {
  it('a charged controller throw is cancelled, not released, and closing does not crouch', () => {
    const { input, set, poll } = padRig();
    const sim = new WorldSim({ plugins: [], scatter: false });
    const me = sim.addPlayer('local');
    const item = sim.spawnItem({ kind: 'timer', x: me.x, y: me.y + 1, z: me.z });
    sim.giveItem(item.id, me.id);
    const hud = { focus: null, settings: false, help: false, throwCharge: 0 };
    const game = {
      sim, me, localId: me.id, input, camera: { mode: 'first', zoom: false, scope: false }, hud,
      act: (action: Parameters<WorldSim['act']>[1]) => sim.act(me.id, action),
      setHud: (p: Partial<typeof hud>) => Object.assign(hud, p),
      openSettings: () => { input.setUiOpen(true); hud.settings = true; },
      closeSettings: () => { input.setUiOpen(false); hud.settings = false; },
      toast: () => {},
    } as unknown as Game;
    input.onUi((a) => a === 'UI_BACK' && game.closeSettings());
    const control = new PlayerController(game);
    const step = (ms = 16) => control.step(poll(ms), ms / 1000);

    set(3, true); // Triangle: start charging
    for (let i = 0; i < 40; i++) step();
    expect(hud.throwCharge).toBeGreaterThan(0.4);
    set(9, true); // tap Options while still holding Triangle
    step();
    set(9, false);
    step();
    expect(hud.settings).toBe(true);
    step();
    set(3, false); // releasing the trigger inside the menu must not throw
    step();
    expect(me.carrying).toBe(item.id);
    expect(hud.throwCharge).toBe(0);
    set(1, true); // Circle closes the menu
    step();
    expect(hud.settings).toBe(false);
    for (let i = 0; i < 5; i++) step();
    expect(me.pose).not.toBe('crouch');
    expect(me.carrying).toBe(item.id);
  });
});
