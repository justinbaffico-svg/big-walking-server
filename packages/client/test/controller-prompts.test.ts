import { afterEach, describe, expect, it, vi } from 'vitest';
import { InputManager } from '../src/core/InputManager';
import { controllerFamily, glyphFor, type InputMode } from '../src/core/inputLogic';

afterEach(() => vi.unstubAllGlobals());

const dualSense = 'DualSense Wireless Controller (STANDARD GAMEPAD)';
function rig(phone = false) {
  const pad = { id: dualSense, index: 1, connected: true, axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })) };
  vi.stubGlobal('window', {});
  vi.stubGlobal('navigator', { maxTouchPoints: phone ? 1 : 0, getGamepads: () => [null, pad, null, null] });
  const input = new InputManager();
  const poll = () => input.poll(1 / 60);
  const press = (n: number, down: boolean) => { pad.buttons[n] = { pressed: down, value: +down }; return poll(); };
  return { pad, input, poll, press };
}

describe('controller prompts', () => {
  it.each([false, true])('retains title input through loading, then returns to the fallback on disconnect (phone %s)', phone => {
    const { pad } = rig(phone);
    pad.buttons[0] = { pressed: true, value: 1 };
    const input = new InputManager(undefined, 'playstation');
    input.latchHeldGamepad();
    expect(input.padFamily).toBe('playstation');
    expect(input.mode).toBe(phone ? 'touch-gamepad' : 'gamepad');
    expect(input.poll(1 / 60).pressed.size).toBe(0);
    pad.buttons[0] = { pressed: false, value: 0 };
    expect(input.poll(1 / 60).mode).toBe(phone ? 'touch-gamepad' : 'gamepad');
    pad.connected = false;
    expect(input.poll(1 / 60).mode).toBe(phone ? 'touch' : 'kbm');
  });
  it('recognizes USB, Bluetooth and vendor-only PlayStation descriptions', () => {
    for (const name of [dualSense, 'DualShock 4', 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', '054c-09cc-Wireless Controller'])
      expect(controllerFamily(name)).toBe('playstation');
    for (const name of [undefined, 'Wireless Controller', 'Backbone', 'Xbox Wireless Controller'])
      expect(controllerFamily(name)).toBe('generic');
  });
  for (const mode of ['gamepad', 'touch-gamepad'] as InputMode[]) {
    it(mode + ' uses a single button alphabet across gameplay and the overlay', () => {
      const ps = (a: Parameters<typeof glyphFor>[1]) => glyphFor(mode, a, 'playstation');
      expect([ps('JUMP'), ps('INTERACT'), ps('CROUCH'), ps('THROW')]).toEqual(['✕', 'L1', '○', 'R1']);
      expect([ps('ARM_LEFT_POINT'), ps('ARM_RIGHT_POINT'), ps('ARM_LEFT_RAISE'), ps('ARM_RIGHT_RAISE')]).toEqual(['L1', 'R1', 'L2', 'R2']);
      expect([ps('SETTINGS'), ps('HELP'), ps('WALKIE_PTT'), ps('WALKIE_CHANNEL_NEXT')]).toEqual(['Options', 'Create', 'Options + △', 'Options + □']);
      expect([ps('SIT'), ps('MIC_TOGGLE'), ps('BINOCULARS_ZOOM')]).toEqual(['R3', '△', 'D-pad ↓']);
      expect(ps('MUTE')).toBeUndefined();
      expect(glyphFor('kbm', 'INTERACT', 'playstation')).toBe('E');
      expect(glyphFor('touch', 'INTERACT', 'playstation')).toBe('USE');
    });
    it(mode + ' uses the same threshold for actual movement and prompts, even in slot two', () => {
      const { pad, input, poll } = rig(mode === 'touch-gamepad');
      pad.axes[0] = 0.11;
      expect(poll().mode).toBe(mode === 'gamepad' ? 'kbm' : 'touch');
      pad.axes[0] = 0.23;
      const frame = poll();
      expect(frame.moveRight).toBeGreaterThan(0);
      expect(frame.mode).toBe(mode);
      expect(input.padFamily).toBe('playstation');
      pad.id = 'Xbox Wireless Controller';
      poll();
      expect(input.padFamily).toBe('generic');
      pad.connected = false;
      expect(poll().mode).toBe(mode === 'gamepad' ? 'kbm' : 'touch');
    });
  }
  it('routes Create, scroll and back to an open panel, including after a reconnect', () => {
    const { input, pad, poll, press } = rig();
    const actions: string[] = [];
    input.onUi(a => actions.push(a));
    input.setUiOpen(true);
    press(8, true); press(8, false);
    expect(press(13, true).pressed.size).toBe(0);
    pad.connected = false; poll();
    pad.connected = true; pad.buttons[13].pressed = false; pad.buttons[13].value = 0;
    poll();
    press(1, true);
    expect(actions).toEqual(['UI_HELP', 'UI_DOWN', 'UI_BACK']);
    input.setUiOpen(false);
    expect(poll().held.has('CROUCH')).toBe(false);
  });
});

describe('stick response and shoulder context', () => {
  it('keeps the horizontal and vertical proportions of a diagonal aim after sensitivity scaling', () => {
    const { pad, poll } = rig();
    pad.axes[2] = 0.8;
    pad.axes[3] = -0.6;
    const diagonal = poll();
    pad.axes[2] = 1;
    pad.axes[3] = 0;
    const horizontal = poll();
    expect(diagonal.lookX).toBeCloseTo(horizontal.lookX * 0.8, 5);
    expect(diagonal.lookY).toBeCloseTo(-horizontal.lookX * 0.6 * 0.75, 5);
  });
  it('resolves shoulder intent on press, preserving independent arms, tools and the release after a catch', () => {
    const { pad } = rig();
    const context = { focus: false, scope: false, carrying: false };
    const input = new InputManager(() => context);
    function step(...buttons: number[]) {
      pad.buttons.forEach((b, i) => { b.pressed = buttons.includes(i); b.value = +b.pressed; });
      return input.poll(1 / 60);
    }
    expect([...step(4, 5).held]).toEqual(['ARM_LEFT_POINT', 'ARM_RIGHT_POINT']);
    context.focus = context.carrying = true;
    expect([...step(4, 5).held]).toEqual(['ARM_LEFT_POINT', 'ARM_RIGHT_POINT']);
    step();
    expect([...step(4, 5).held]).toEqual(['INTERACT', 'DROP_THROW']);
    context.carrying = false;
    expect([...step().released]).toEqual(['INTERACT', 'DROP_THROW']);
    context.carrying = true;
    expect([...step(4, 5, 9).held]).toEqual(['ARM_LEFT_POINT', 'ARM_RIGHT_POINT', 'TOOL_MODIFIER']);
    expect(step().pressed.has('SETTINGS')).toBe(false);
    expect(step(3, 9).held).toEqual(new Set(['WALKIE_PTT', 'TOOL_MODIFIER']));
    expect(step(3).held.has('MIC_TOGGLE')).toBe(false);
    step();
    expect([...step(3).pressed]).toEqual(['MIC_TOGGLE']);
    step();
    expect([...step(11).pressed]).toEqual(['SIT']);
    step();
    context.focus = false;
    context.scope = true;
    expect([...step(4).pressed]).toEqual(['INTERACT']);
  });
});
