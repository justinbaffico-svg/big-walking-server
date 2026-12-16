import { describe, expect, it, vi } from 'vitest';
import { InputManager } from '../src/core/InputManager';

// Real DOM event wiring, with lightweight EventTargets instead of a GPU/browser dependency.
function mouseRig(run: (r: ReturnType<typeof setup>) => void) {
  const r = setup();
  try { run(r); } finally { r.input.detach(); vi.unstubAllGlobals(); }
}
function setup() {
  const win = Object.assign(new EventTarget(), { matchMedia: () => ({ matches: false }) });
  const canvas = Object.assign(new EventTarget(), { requestPointerLock: vi.fn() });
  const doc = Object.assign(new EventTarget(), { pointerLockElement: null as EventTarget | null, exitPointerLock: vi.fn() });
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', { maxTouchPoints: 0, getGamepads: () => [] });
  const input = new InputManager();
  input.attach(canvas as unknown as HTMLElement);
  const fire = (target: EventTarget, type: string, props = {}) => target.dispatchEvent(Object.assign(new Event(type), props));
  const move = (x: number, y = 0) => fire(canvas, 'mousemove', { movementX: x, movementY: y });
  const down = () => fire(canvas, 'mousedown', { button: 0 });
  const up = () => fire(win, 'mouseup', { button: 0 });
  const poll = () => input.poll(0.016);
  return { input, win, canvas, doc, fire, move, down, up, poll };
}

describe('mouse look and item actions have independent gestures', () => {
  it('moving over the canvas looks immediately without pressing any mouse button', () => mouseRig(({ move, poll }) => {
    move(30, -10);
    const f = poll();
    expect(f.lookX).toBeGreaterThan(0);
    expect(f.lookY).toBeLessThan(0);
    expect(f.pressed.size).toBe(0);
    expect(f.held.size).toBe(0);
  }));

  it('an unlocked mouse outside the canvas does not steer the player', () => mouseRig(({ win, fire, poll }) => {
    fire(win, 'mousemove', { movementX: 100, movementY: 100 });
    expect(poll().lookX).toBe(0);
  }));

  it('Ctrl, Q and LMB combine crouch with the left side gesture without throwing', () => mouseRig(({ input, win, fire, down, poll }) => {
    input.lockFailed = true;
    fire(win, 'keydown', { code: 'ControlLeft' });
    fire(win, 'keydown', { code: 'KeyQ', ctrlKey: true });
    down();
    const f = poll();
    expect(f.held.has('CROUCH')).toBe(true);
    expect(f.held.has('ARM_LEFT_POINT')).toBe(true);
    expect(f.held.has('ARM_LEFT_RAISE')).toBe(true);
    expect(f.pressed.has('THROW')).toBe(false);
  }));

  it('keyboard takeover clears a previously latched touch arm', () => mouseRig(({ input, win, fire, poll }) => {
    input.cycleVirtualArm('right');
    fire(win, 'keydown', { code: 'KeyQ' });
    const f = poll();
    expect(f.mode).toBe('kbm');
    expect(f.held.has('ARM_RIGHT_POINT')).toBe(false);
    expect(f.held.has('ARM_LEFT_POINT')).toBe(true);
  }));

  it('capture click cannot raise an arm even if pointer lock fails before mouseup', () => mouseRig(({ down, up, doc, fire, canvas, poll }) => {
    down();
    fire(doc, 'pointerlockerror');
    up();
    expect(canvas.requestPointerLock).toHaveBeenCalledOnce();
    const f = poll();
    expect(f.pressed.has('ARM_LEFT_RAISE')).toBe(false);
    expect(f.released.has('ARM_LEFT_RAISE')).toBe(false);
  }));

  it('capture click cannot raise an arm when pointer lock succeeds before mouseup', () => mouseRig(({ down, up, doc, canvas, fire, poll }) => {
    down();
    doc.pointerLockElement = canvas;
    fire(doc, 'pointerlockchange');
    up();
    const f = poll();
    expect(f.pressed.has('ARM_LEFT_RAISE')).toBe(false);
    expect(f.released.has('ARM_LEFT_RAISE')).toBe(false);
  }));

  it('failed capture still allows button-free aiming while intentionally raising the left arm', () => mouseRig(({ input, move, down, up, poll }) => {
    input.lockFailed = true;
    down();
    move(45, 10);
    let f = poll();
    expect(f.pressed.has('ARM_LEFT_RAISE')).toBe(true);
    expect(f.held.has('ARM_LEFT_RAISE')).toBe(true);
    expect(f.lookX).toBeGreaterThan(0);
    up();
    f = poll();
    expect(f.released.has('ARM_LEFT_RAISE')).toBe(true);
    expect(f.held.has('ARM_LEFT_RAISE')).toBe(false);
  }));

  it('Escape lowers arms, pauses look and consumes the next resume click', () => mouseRig(({ input, fire, win, down, up, move, poll }) => {
    input.lockFailed = true;
    down();
    poll();
    fire(win, 'keydown', { code: 'Escape' });
    up();
    move(40);
    let f = poll();
    expect(f.cancelled).toBe(true);
    expect(f.lookX).toBe(0);
    expect(input.mouseLookActive).toBe(false);
    down();
    up();
    f = poll();
    expect(f.pressed.has('ARM_LEFT_RAISE')).toBe(false);
    expect(f.released.has('ARM_LEFT_RAISE')).toBe(false);
    move(40);
    expect(poll().lookX).toBeGreaterThan(0);
    // Only a subsequent, intentional click raises the left arm.
    down();
    expect(poll().pressed.has('ARM_LEFT_RAISE')).toBe(true);
  }));

  it('disabled input and focus loss cannot leave mouse look active', () => mouseRig(({ input, fire, win, move, poll }) => {
    input.enabled = false;
    move(40);
    expect(poll().lookX).toBe(0);
    input.enabled = true;
    fire(win, 'blur');
    move(40);
    expect(poll().lookX).toBe(0);
    expect(input.mouseLookActive).toBe(false);
  }));
});

it('synthesised touch mouse events cannot turn the camera or hide the touch controls', () => mouseRig(({ input, canvas, fire, poll }) => {
  input.virtualButton('INTERACT', true);
  input.virtualButton('INTERACT', false);
  poll();
  const sourceCapabilities = { firesTouchEvents: true };
  fire(canvas, 'mousemove', { movementX: 100, movementY: 50, sourceCapabilities });
  fire(canvas, 'mousedown', { button: 0, sourceCapabilities });
  const f = poll();
  expect(f.mode).toBe('touch');
  expect(f.lookX).toBe(0);
  expect(f.pressed.has('ARM_LEFT_RAISE')).toBe(false);
}));
