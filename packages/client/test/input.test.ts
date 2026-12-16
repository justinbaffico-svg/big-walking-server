import { describe, expect, it, vi } from 'vitest';
import { ARM_POSES, armPoseFromButtons, worldMoveFromInput } from '@bigwalk/shared';
import { GAMEPAD_BINDINGS, GAMEPAD_TOOL_BINDINGS, KEY_BINDINGS, MOUSE_BINDINGS, MOVE_KEYS, applyDeadzone, resolveMode, showTouchControls, stickToMove } from '../src/core/inputLogic';

describe('4-mode input hot-swap', () => {
  it('laptop: keyboard+mouse <-> controller', () => {
    expect(resolveMode('kbm', false)).toBe('kbm');
    expect(resolveMode('gamepad', false)).toBe('gamepad');
    expect(resolveMode('kbm', false)).toBe('kbm');
  });

  it('phone: touch <-> Backbone-style controller hides the virtual joysticks', () => {
    expect(resolveMode('touch', true)).toBe('touch');
    expect(showTouchControls(resolveMode('touch', true))).toBe(true);
    const withPad = resolveMode('gamepad', true);
    expect(withPad).toBe('touch-gamepad');
    expect(showTouchControls(withPad)).toBe(false);
    // Touching the screen again brings the joysticks back.
    expect(showTouchControls(resolveMode('touch', true))).toBe(true);
  });

  it('every semantic action reachable from keyboard is also on the controller', () => {
    const kb = new Set([...Object.values(KEY_BINDINGS), ...Object.values(MOUSE_BINDINGS)]);
    const pad = new Set([...Object.values(GAMEPAD_BINDINGS), ...Object.values(GAMEPAD_TOOL_BINDINGS)]);
    for (const a of ['ARM_LEFT_POINT', 'ARM_LEFT_RAISE', 'ARM_RIGHT_POINT', 'ARM_RIGHT_RAISE', 'CROUCH', 'KICK', 'THROW', 'DROP', 'JUMP', 'INTERACT', 'STACK_BRACE', 'SIT', 'LASER_AIM', 'WALKIE_PTT', 'FLARE', 'BINOCULARS_ZOOM', 'HELP', 'BOT_ORDER', 'SPRINT', 'SIGNAL_1', 'SIGNAL_2', 'SIGNAL_3', 'SIGNAL_4'] as const) {
      expect(kb.has(a), a).toBe(true);
      expect(pad.has(a), a).toBe(true);
    }
  });

  it('WASD and arrows map to the right axes', () => {
    expect(MOVE_KEYS.KeyW).toBe('w');
    expect(MOVE_KEYS.KeyA).toBe('a');
    expect(MOVE_KEYS.KeyS).toBe('s');
    expect(MOVE_KEYS.KeyD).toBe('d');
    expect(MOVE_KEYS.ArrowRight).toBe('d');
  });
});

describe('controller sticks are never inverted', () => {
  it('stick up = forward (-Z at yaw 0), stick right = +X', () => {
    const up = stickToMove(0, -1);
    const right = stickToMove(1, 0);
    const mUp = worldMoveFromInput(0, up.moveForward, up.moveRight);
    const mRight = worldMoveFromInput(0, right.moveForward, right.moveRight);
    expect(mUp.z).toBeCloseTo(-1);
    expect(mUp.x).toBeCloseTo(0);
    expect(mRight.x).toBeCloseTo(1);
    expect(mRight.z).toBeCloseTo(0);
  });

  it('dead-zone swallows drift and rescales the rest', () => {
    expect(applyDeadzone(0.1, 0.1)).toEqual({ x: 0, y: 0 });
    const full = applyDeadzone(1, 0);
    expect(full.x).toBeCloseTo(1);
  });
});

// These checks exercise InputManager's real edge queue and W3C button polling.
describe('interaction input lifecycle', () => {
  it('focus loss cancels rather than fires release actions, and clears stale press edges', async () => {
    const { InputManager } = await import('../src/core/InputManager');
    const input = new InputManager();
    input.press('THROW', 'mouse:0');
    input.releaseAll();
    const f = input.poll(0.016);
    expect(f.cancelled).toBe(true);
    expect(f.pressed.has('THROW')).toBe(false);
    expect(f.held.has('THROW')).toBe(false);
    expect(input.poll(0.016).cancelled).toBe(false);
  });
});


it('D-pad left drops without borrowing a shoulder input', async () => {
  const { InputManager } = await import('../src/core/InputManager');
  const input = new InputManager();
  const buttons = Array.from({ length: 16 }, (_, i) => ({ pressed: i === 14, value: i === 14 ? 1 : 0 }));
  vi.stubGlobal('navigator', { getGamepads: () => [{ connected: true, buttons, axes: [0, 0, 0, 0] }] });
  try {
    const f = input.poll(0.016);
    expect([...f.pressed]).toEqual(['DROP']);
    buttons[14] = { pressed: false, value: 0 };
    expect(input.poll(0.016).released.has('DROP')).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});

it('releasing Options before a tool button cannot leave push-to-talk stuck', async () => {
  const { InputManager } = await import('../src/core/InputManager');
  const input = new InputManager();
  const buttons = Array.from({ length: 16 }, (_, i) => ({ pressed: i === 9 || i === 3, value: i === 9 || i === 3 ? 1 : 0 }));
  vi.stubGlobal('navigator', { getGamepads: () => [{ connected: true, buttons, axes: [0, 0, 0, 0] }] });
  try {
    const f = input.poll(0.016);
    expect(f.pressed.has('WALKIE_PTT')).toBe(true);
    expect(f.pressed.has('THROW')).toBe(false);
    buttons[9] = { pressed: false, value: 0 }; input.poll(0.016);
    buttons[3] = { pressed: false, value: 0 };
    expect(input.poll(0.016).released.has('WALKIE_PTT')).toBe(true);
    expect(input.isHeld('WALKIE_PTT')).toBe(false);
  } finally { vi.unstubAllGlobals(); }
});

it('controller disconnect cancels a held trigger and neutralises gamepad state', async () => {
  const { InputManager } = await import('../src/core/InputManager');
  const input = new InputManager();
  let connected = true;
  const buttons = Array.from({ length: 16 }, (_, i) => ({ pressed: i === 7, value: i === 7 ? 1 : 0 }));
  vi.stubGlobal('navigator', { getGamepads: () => connected ? [{ connected: true, buttons, axes: [0, 0, 0, 0] }] : [] });
  try {
    expect(input.poll(0.016).held.has('ARM_RIGHT_RAISE')).toBe(true);
    connected = false;
    const f = input.poll(0.016);
    expect(f.held.has('ARM_RIGHT_RAISE')).toBe(false);
    expect(f.cancelled).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});

it('physical controller activity neutralises the previous touch stick and sprint', async () => {
  const { InputManager } = await import('../src/core/InputManager');
  const input = new InputManager();
  input.setVirtualStick(0, -1);
  input.press('SPRINT', 'touch:stick');
  const buttons = Array.from({ length: 16 }, (_, i) => ({ pressed: i === 2, value: i === 2 ? 1 : 0 }));
  vi.stubGlobal('navigator', { getGamepads: () => [{ connected: true, buttons, axes: [0, 0, 0, 0] }] });
  try {
    const f = input.poll(0.016);
    expect(f.mode).toBe('gamepad');
    expect(f.moveForward).toBe(0);
    expect(f.held.has('SPRINT')).toBe(false);
  } finally { vi.unstubAllGlobals(); }
});

it('switching to a controller cancels a touch throw before hiding its button', async () => {
  const { InputManager } = await import('../src/core/InputManager');
  const input = new InputManager();
  input.virtualButton('THROW', true);
  const buttons = Array.from({ length: 16 }, (_, i) => ({ pressed: i === 2, value: i === 2 ? 1 : 0 }));
  vi.stubGlobal('navigator', { getGamepads: () => [{ connected: true, buttons, axes: [0, 0, 0, 0] }] });
  try {
    const f = input.poll(0.016);
    expect(f.held.has('THROW')).toBe(false);
    expect(f.cancelled).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});

for (const mobile of [false, true]) {
  it(`${mobile ? 'phone' : 'desktop'} controller: all 16 shoulder combinations are independent from item actions`, async () => {
    const { InputManager } = await import('../src/core/InputManager');
    vi.stubGlobal('window', { matchMedia: () => ({ matches: mobile }) });
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    vi.stubGlobal('navigator', { maxTouchPoints: mobile ? 1 : 0, getGamepads: () => [{ connected: true, buttons, axes: [0, 0, 0, 0] }] });
    const input = new InputManager();
    try {
      for (const left of ARM_POSES) for (const right of ARM_POSES) {
        for (const [i, on] of [[4, left === 'point' || left === 'side'], [6, left === 'up' || left === 'side'], [5, right === 'point' || right === 'side'], [7, right === 'up' || right === 'side']] as const) buttons[i] = { pressed: on, value: on ? 1 : 0 };
        const f = input.poll(0.016);
        expect(armPoseFromButtons(f.held.has('ARM_LEFT_POINT'), f.held.has('ARM_LEFT_RAISE'))).toBe(left);
        expect(armPoseFromButtons(f.held.has('ARM_RIGHT_POINT'), f.held.has('ARM_RIGHT_RAISE'))).toBe(right);
        for (const action of ['THROW', 'DROP', 'INTERACT', 'WALKIE_PTT', 'LASER_AIM'] as const) expect(f.held.has(action)).toBe(false);
        if (left !== 'down' || right !== 'down') expect(f.mode).toBe(mobile ? 'touch-gamepad' : 'gamepad');
      }
    } finally { vi.unstubAllGlobals(); }
  });
}

it('touch cycles each arm independently and controller takeover clears both latched poses', async () => {
  const { InputManager } = await import('../src/core/InputManager');
  const input = new InputManager();
  for (const pose of ['point', 'up', 'side', 'down'] as const) {
    input.cycleVirtualArm('left');
    const f = input.poll(0.016);
    expect(armPoseFromButtons(f.held.has('ARM_LEFT_POINT'), f.held.has('ARM_LEFT_RAISE'))).toBe(pose);
    expect(f.held.has('ARM_RIGHT_POINT')).toBe(false);
    expect(f.held.has('ARM_RIGHT_RAISE')).toBe(false);
    expect(f.mode).toBe('touch');
  }
  input.cycleVirtualArm('left'); input.cycleVirtualArm('right');
  const buttons = Array.from({ length: 16 }, (_, i) => ({ pressed: i === 7, value: i === 7 ? 1 : 0 }));
  vi.stubGlobal('navigator', { getGamepads: () => [{ connected: true, buttons, axes: [0, 0, 0, 0] }] });
  try {
    const f = input.poll(0.016);
    expect([...f.held]).toEqual(['ARM_RIGHT_RAISE']);
  } finally { vi.unstubAllGlobals(); }
});

// Only these DualSense bindings have first-party evidence (Sony's March 2026 hands-on text and the
// in-game showroom plaques). Everything else on the pad is this project's choice; see
// research_notes/Big Walk controls and motion/ARGON_FINDINGS.md before changing these.
describe('verified PS5 / DualSense bindings stay exactly as in Big Walk', () => {
  const VERIFIED: Record<number, string> = {
    4: 'ARM_LEFT_POINT', // L1 points the left arm
    5: 'ARM_RIGHT_POINT', // R1 points the right arm
    6: 'ARM_LEFT_RAISE', // L2 raises the left arm
    7: 'ARM_RIGHT_RAISE', // R2 raises the right arm
    1: 'CROUCH', // Circle — showroom plaque
    13: 'SIT', // D-pad down — showroom plaque
  };
  it('standard-mapping indices match the verified actions', () => {
    for (const [i, action] of Object.entries(VERIFIED)) expect(GAMEPAD_BINDINGS[Number(i)], `button ${i}`).toBe(action);
  });
  it('no modifier chord can repurpose a shoulder button', () => {
    for (const i of [4, 5, 6, 7]) expect(GAMEPAD_TOOL_BINDINGS[i]).toBeUndefined();
  });
});
