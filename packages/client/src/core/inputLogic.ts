/**
 * Pure, DOM-free input logic (unit tested): semantic actions, bindings for every device and the
 * automatic mode resolution between the 4 browser setups.
 */

export type ActionName =
  | 'ARM_LEFT_POINT'
  | 'ARM_LEFT_RAISE'
  | 'ARM_RIGHT_POINT'
  | 'ARM_RIGHT_RAISE'
  | 'CROUCH'
  | 'KICK'
  | 'HOLSTER'
  | 'TOOL_MODIFIER'
  | 'JUMP'
  | 'INTERACT'
  | 'THROW'
  | 'DROP_THROW'
  | 'MIC_TOGGLE'
  | 'STACK_BRACE'
  | 'SIT'
  | 'LASER_AIM'
  | 'WALKIE_PTT'
  | 'WALKIE_CHANNEL_NEXT'
  | 'SIGNAL_1'
  | 'SIGNAL_2'
  | 'SIGNAL_3'
  | 'SIGNAL_4'
  | 'FLARE'
  | 'BINOCULARS_ZOOM'
  | 'BOT_ORDER'
  | 'BOT_RECALL'
  | 'SPRINT'
  | 'DROP'
  | 'HELP'
  | 'MUTE'
  | 'SETTINGS';

/** Menu navigation, emitted only while a panel owns input; never reaches the player controller. */
export type UiAction = 'UI_UP' | 'UI_DOWN' | 'UI_LEFT' | 'UI_RIGHT' | 'UI_CONFIRM' | 'UI_BACK' | 'UI_HELP';

/** The four first-class browser configurations. */
export type InputMode = 'kbm' | 'gamepad' | 'touch' | 'touch-gamepad';
export type Device = 'kbm' | 'gamepad' | 'touch';

export const MODE_LABEL: Record<InputMode, string> = {
  kbm: 'Keyboard + Mouse',
  gamepad: 'Controller',
  touch: 'Touch',
  'touch-gamepad': 'Phone + Controller',
};

/**
 * Hot-swap rule: whichever device produced input last wins. On a touch device, physical gamepad input
 * switches to "touch-gamepad" (virtual joysticks hide); touching the screen brings them back.
 */
export function resolveMode(lastDevice: Device, isTouchDevice: boolean): InputMode {
  if (lastDevice === 'gamepad') return isTouchDevice ? 'touch-gamepad' : 'gamepad';
  if (lastDevice === 'touch') return 'touch';
  return 'kbm';
}

export const showTouchControls = (mode: InputMode) => mode === 'touch';

/** KeyboardEvent.code -> action. Movement keys are handled separately (WASD / arrows). */
export const KEY_BINDINGS: Record<string, ActionName> = {
  Space: 'JUMP',
  KeyE: 'INTERACT',
  KeyV: 'HOLSTER',
  KeyX: 'STACK_BRACE',
  KeyC: 'SIT',
  KeyQ: 'ARM_LEFT_POINT',
  KeyR: 'ARM_RIGHT_POINT',
  KeyP: 'LASER_AIM',
  ControlLeft: 'CROUCH',
  ControlRight: 'CROUCH',
  KeyK: 'KICK',
  KeyT: 'WALKIE_PTT',
  Tab: 'WALKIE_CHANNEL_NEXT',
  Digit1: 'SIGNAL_1',
  Digit2: 'SIGNAL_2',
  Digit3: 'SIGNAL_3',
  Digit4: 'SIGNAL_4',
  KeyF: 'THROW',
  KeyL: 'FLARE',
  KeyB: 'BINOCULARS_ZOOM',
  KeyZ: 'BINOCULARS_ZOOM',
  Backquote: 'BOT_ORDER',
  KeyG: 'DROP',
  KeyH: 'HELP',
  KeyM: 'MUTE',
  KeyO: 'SETTINGS',
  ShiftLeft: 'SPRINT',
  ShiftRight: 'SPRINT',
};

export const MOVE_KEYS: Record<string, 'w' | 'a' | 's' | 'd'> = {
  KeyW: 'w',
  KeyA: 'a',
  KeyS: 's',
  KeyD: 'd',
  ArrowUp: 'w',
  ArrowLeft: 'a',
  ArrowDown: 's',
  ArrowRight: 'd',
};

export const MOUSE_BINDINGS: Record<number, ActionName> = {
  0: 'ARM_LEFT_RAISE',
  2: 'ARM_RIGHT_RAISE',
  1: 'KICK',
  3: 'ARM_LEFT_POINT',
  4: 'ARM_RIGHT_POINT',
};

/** W3C "standard" gamepad mapping (Xbox / DualSense / Switch Pro / Backbone). */
export const GAMEPAD_BINDINGS: Record<number, ActionName> = {
  0: 'JUMP',
  1: 'CROUCH',
  2: 'INTERACT',
  3: 'THROW',
  4: 'ARM_LEFT_POINT',
  5: 'ARM_RIGHT_POINT',
  6: 'ARM_LEFT_RAISE',
  7: 'ARM_RIGHT_RAISE',
  // View / Create / Share: there is no third-person camera, so it opens the controls overlay.
  8: 'HELP',
  9: 'TOOL_MODIFIER',
  10: 'SPRINT',
  11: 'BINOCULARS_ZOOM',
  12: 'STACK_BRACE',
  13: 'SIT',
  14: 'DROP',
  15: 'BOT_ORDER',
};

/** Menu/Options modifies these buttons; shoulders always belong to the arms. */
export const GAMEPAD_TOOL_BINDINGS: Record<number, ActionName> = {
  0: 'FLARE', 1: 'KICK', 2: 'WALKIE_CHANNEL_NEXT', 3: 'WALKIE_PTT',
  8: 'HELP', 10: 'LASER_AIM', 11: 'HOLSTER',
  12: 'SIGNAL_1', 15: 'SIGNAL_2', 13: 'SIGNAL_3', 14: 'SIGNAL_4',
};

/** Index of Menu/Options in the standard mapping: a held tool modifier, and a clean tap opens settings. */
export const GAMEPAD_OPTIONS = 9;
/** A tap shorter than this, with no chorded button, opens settings on release. */
export const OPTIONS_TAP_SECONDS = 0.45;

/** Standard-mapping buttons while a menu is open (Cross/A confirms, Circle/B or Options backs out). */
export const GAMEPAD_UI_BINDINGS: Record<number, UiAction> = {
  0: 'UI_CONFIRM',
  1: 'UI_BACK',
  8: 'UI_HELP',
  9: 'UI_BACK',
  12: 'UI_UP',
  13: 'UI_DOWN',
  14: 'UI_LEFT',
  15: 'UI_RIGHT',
};

/** Left stick direction for menu navigation along its dominant axis. */
export function stickToUi(x: number, y: number, threshold = 0.6): UiAction | null {
  if (Math.max(Math.abs(x), Math.abs(y)) < threshold) return null;
  if (Math.abs(y) >= Math.abs(x)) return y < 0 ? 'UI_UP' : 'UI_DOWN';
  return x < 0 ? 'UI_LEFT' : 'UI_RIGHT';
}

/** Actions that toggle on press (instead of being held) for each device. */
export const TOGGLE_ACTIONS: ActionName[] = ['STACK_BRACE', 'SIT'];

/** Radial dead-zone with rescale, so small stick drift never moves the player. */
export function applyDeadzone(x: number, y: number, dz = 0.18): { x: number; y: number } {
  const m = Math.hypot(x, y);
  if (m < dz) return { x: 0, y: 0 };
  const scaled = Math.min(1, (m - dz) / (1 - dz));
  return { x: (x / m) * scaled, y: (y / m) * scaled };
}

/**
 * Converts a stick (x right, y down — the Gamepad API convention) into semantic movement axes.
 * Stick up = forward, stick right = right. Never inverted.
 */
export function stickToMove(x: number, y: number): { moveForward: number; moveRight: number } {
  const d = applyDeadzone(x, y);
  return { moveForward: -d.y, moveRight: d.x };
}

/** Button glyphs for HUD prompts per mode. */
export const GLYPHS: Record<InputMode, Partial<Record<ActionName, string>>> = {
  kbm: {
    INTERACT: 'E',
    THROW: 'F',
    ARM_LEFT_POINT: 'Q', ARM_RIGHT_POINT: 'R', ARM_LEFT_RAISE: 'LMB', ARM_RIGHT_RAISE: 'RMB',
    CROUCH: 'Ctrl', KICK: 'K / MMB',
    JUMP: 'Space',
    STACK_BRACE: 'X',
    SIT: 'C',
    LASER_AIM: 'P',
    WALKIE_PTT: 'T',
    WALKIE_CHANNEL_NEXT: 'Tab',
    FLARE: 'L',
    BINOCULARS_ZOOM: 'B',
    HELP: 'H',
    BOT_ORDER: '`',
    BOT_RECALL: 'Shift+`',
    DROP: 'G', HOLSTER:'V',
    MUTE: 'M',
    SETTINGS: 'O',
    SIGNAL_1: '1-4',
  },
  gamepad: {
    INTERACT: 'X / □',
    THROW: 'Y / △',
    ARM_LEFT_POINT: 'LB / L1', ARM_RIGHT_POINT: 'RB / R1', ARM_LEFT_RAISE: 'LT / L2', ARM_RIGHT_RAISE: 'RT / R2',
    CROUCH: 'B / ○', KICK: 'Menu+B / Options+○',
    JUMP: 'Ⓐ',
    STACK_BRACE: 'D-pad ↑',
    SIT: 'D-pad ↓',
    LASER_AIM: 'Menu+L3',
    WALKIE_PTT: 'Menu+Y / Options+△',
    WALKIE_CHANNEL_NEXT: 'Menu+X / Options+□',
    FLARE: 'Menu+A',
    BINOCULARS_ZOOM: 'R3',
    HELP: 'View / Create',
    BOT_ORDER: 'D-pad →',
    BOT_RECALL: 'Hold D-pad →',
    DROP: 'D-pad ←', HOLSTER:'Menu+R3 / Options+R3',
    SIGNAL_1: 'Menu+D-pad',
    SETTINGS: 'Tap Menu / Options',
  },
  touch: {
    INTERACT: 'USE',
    THROW: 'THROW',
    ARM_LEFT_POINT: 'L ARM', ARM_RIGHT_POINT: 'R ARM', ARM_LEFT_RAISE: 'L ARM', ARM_RIGHT_RAISE: 'R ARM',
    CROUCH: 'CROUCH', KICK: 'KICK',
    DROP: 'DROP', HOLSTER:'STOW',
    JUMP: 'JUMP',
    STACK_BRACE: 'BRACE',
    SIT: 'SIT',
    LASER_AIM: 'POINT',
    WALKIE_PTT: 'TALK',
    FLARE: 'FLARE',
    BINOCULARS_ZOOM: 'ZOOM',
    HELP: '?',
    BOT_ORDER: 'BOT',
    SETTINGS: '⚙',
  },
  'touch-gamepad': {},
};
GLYPHS['touch-gamepad'] = GLYPHS.gamepad;


export type ControllerFamily = 'playstation' | 'generic';
export type PadContext = { focus: unknown; scope: boolean; carrying: unknown };

export function controllerFamily(id = ''): ControllerFamily {
  return /dualsense|dualshock|playstation|\b054c\b/i.test(id) ? 'playstation' : 'generic';
}

/** Decide once on the button edge. A focus change or a catch mid-gesture must
 * never turn an existing point into a pickup, drop or throw. */
export function padAction(i: number, family: ControllerFamily, tools: boolean, context?: PadContext): ActionName | undefined {
  if (tools && GAMEPAD_TOOL_BINDINGS[i]) return GAMEPAD_TOOL_BINDINGS[i];
  if (family === 'playstation') {
    if (i === 3) return 'MIC_TOGGLE';
    if (i === 4 && !tools && (context?.scope || context?.focus)) return 'INTERACT';
    if (i === 5 && !tools && context?.carrying) return 'DROP_THROW';
    if (i === 11) return 'SIT';
    if (i === 13) return 'BINOCULARS_ZOOM';
  }
  return GAMEPAD_BINDINGS[i];
}

const PLAYSTATION_GLYPHS: Partial<Record<ActionName, string>> = {
  ...GLYPHS.gamepad,
  JUMP: '✕', CROUCH: '○', INTERACT: 'L1', THROW: 'R1', DROP_THROW: 'R1', MIC_TOGGLE: '△',
  ARM_LEFT_POINT: 'L1', ARM_RIGHT_POINT: 'R1', ARM_LEFT_RAISE: 'L2', ARM_RIGHT_RAISE: 'R2',
  SPRINT: 'L3', SIT: 'R3', BINOCULARS_ZOOM: 'D-pad ↓', HELP: 'Create', SETTINGS: 'Options',
  KICK: 'Options + ○', FLARE: 'Options + ✕', SIGNAL_1: 'Options + D-pad',
  HOLSTER: 'Options + R3', LASER_AIM: 'Options + L3',
  WALKIE_PTT: 'Options + △', WALKIE_CHANNEL_NEXT: 'Options + □',
};

/** Never substitute a keyboard shortcut for an unavailable controller action. */
export function glyphFor(mode: InputMode, action: ActionName, family: ControllerFamily): string | undefined {
  if ((mode === 'gamepad' || mode === 'touch-gamepad') && family === 'playstation') return PLAYSTATION_GLYPHS[action];
  return GLYPHS[mode][action];
}
