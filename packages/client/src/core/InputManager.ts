import { keysToAxes, armPoseFromButtons, ARM_POSES, type ArmPose } from '@bigwalk/shared';
import { DEFAULT_LOOK, lookDeadzone, sensitivityFor, type LookSettings } from './lookSettings';
import {
  controllerFamily,
  padAction,
  type ControllerFamily,
  type PadContext,
  GAMEPAD_OPTIONS,
  GAMEPAD_UI_BINDINGS,
  KEY_BINDINGS,
  MOUSE_BINDINGS,
  MOVE_KEYS,
  OPTIONS_TAP_SECONDS,
  applyDeadzone,
  resolveMode,
  stickToMove,
  stickToUi,
  type ActionName,
  type Device,
  type InputMode,
  type UiAction,
} from './inputLogic';

export interface InputFrame {
  mode: InputMode;
  moveForward: number;
  moveRight: number;
  /** Look deltas in radians this frame (x > 0 = turn right, y > 0 = look down). */
  lookX: number;
  lookY: number;
  held: ReadonlySet<ActionName>;
  pressed: ReadonlySet<ActionName>;
  released: ReadonlySet<ActionName>;
  wheel: number;
  /** Focus loss, disconnection or a cancelled pointer must not release a charged throw. */
  cancelled?: boolean;
}

const LONG_PRESS = 0.6;
/** Menu repeat for a held D-pad / stick direction. */
const UI_REPEAT_DELAY = 0.4;
const UI_REPEAT_RATE = 0.11;

/**
 * Right-stick look response: output deflection (0..1) for a dead-zoned radial deflection (0..1).
 * A small linear term keeps a slow, controllable creep near the centre for fine aim; the steep power
 * term makes the outer rim turn quickly. f(0) = 0, f(1) = 1, strictly increasing. It is applied to the
 * stick's distance from the centre only, so diagonal aim keeps its direction.
 */
export const LOOK_CURVE = { linear: 0.15, exponent: 2.6 } as const;
export function stickLookResponse(mag: number): number {
  const m = Math.min(1, Math.max(0, mag));
  return LOOK_CURVE.linear * m + (1 - LOOK_CURVE.linear) * m ** LOOK_CURVE.exponent;
}

/**
 * Every Gamepad API read goes through here. `Permissions-Policy: gamepad=()` (some embeds and hosts)
 * makes getGamepads() throw a SecurityError; that must read as "no controllers", never blank the page.
 */
export function safeGamepads(): readonly (Gamepad | null)[] {
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    const pads = nav?.getGamepads?.();
    return pads ? [...pads] : [];
  } catch {
    return [];
  }
}

/** A pad's slot: its own `index`, or its position in the list for minimal test doubles. */
const slotOf = (p: Gamepad, i: number) => (typeof p.index === 'number' ? p.index : i);

const userActivationActive = () =>
  typeof navigator !== 'undefined' && (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive === true;

/**
 * Unified input for all 4 browser setups with live hot-swapping:
 *  1. Laptop keyboard + pointer-lock mouse (button-free mouse look and trackpad look as fallbacks)
 *  2. Laptop + Xbox / DualSense / Switch Pro controller (W3C Gamepad API)
 *  3. Phone touch screen (virtual joysticks from MobileHUD)
 *  4. Phone + Backbone-style controller (virtual joysticks auto-hide on gamepad input)
 * Everything downstream consumes semantic actions only.
 */
export class InputManager {
  mode: InputMode;
  lastDevice: Device;
  readonly isTouchDevice: boolean;
  pointerLocked = false;
  /** Pointer lock was refused (embedded browser panes, some trackpad setups): fall back to button-free look over the canvas. */
  lockFailed = false;
  /** Effective look rates; set through applyLookSettings so stored values are always validated. */
  sensitivity = sensitivityFor(DEFAULT_LOOK);
  invertX = false;
  invertY = false;
  /** Vertical field of view (degrees) chosen in settings; CameraRig reads it every frame. */
  fov: number = DEFAULT_LOOK.fov;
  /** Right-stick radial dead zone chosen in settings. */
  stickDeadzone: number = lookDeadzone(DEFAULT_LOOK);
  /** Called for every menu action a controller produces (not keyboard), e.g. for a light rumble tick. */
  onUiFeedback?: (a: UiAction) => void;
  enabled = true;
  /** A menu owns input: no gameplay presses, movement or look; the controller navigates instead. */
  uiOpen = false;
  /** Escape / focus loss releases mouse look; the resume click never performs an action. */
  mouseLookActive = true;

  private move = { w: false, a: false, s: false, d: false };
  private sources = new Map<ActionName, Set<string>>();
  private pressedQ = new Set<ActionName>();
  private releasedQ = new Set<ActionName>();
  private mouseDX = 0;
  private mouseDY = 0;
  private wheel = 0;
  private cancelledQ = false;
  private suppressedMouseUps = new Set<number>();
  private trackpadX = 0;
  private trackpadY = 0;
  private touchLookX = 0;
  private touchLookY = 0;
  private touchStick = { x: 0, y: 0 };
  private padPrev: boolean[] = [];
  private padActions = new Map<number, ActionName>();
  private longPress = new Map<string, { t: number; fired: boolean; short: ActionName; long: ActionName }>();
  private listeners = new Set<() => void>();
  private uiListeners = new Set<(a: UiAction) => void>();
  private uiRepeat: { action: UiAction; source: string; next: number } | null = null;
  private uiStick: UiAction | null = null;
  /**
   * The controller that owns gameplay input (its Gamepad.index), or null when none does. Another pad
   * takes over only by being used; a disconnect clears ownership until a connected pad is used.
   */
  private activePadIndex: number | null = null;
  /** The owning pad disconnected and no other has been used since. */
  private orphaned = false;
  /** Slot of the pad read last frame (null when none was), so a switch can latch the new pad. */
  private readPadSlot: number | null = null;
  private optionsTap: { t: number; chorded: boolean } | null = null;
  private canvas: HTMLElement | null = null;
  private cleanup: Array<() => void> = [];

  padFamily: ControllerFamily = 'generic';

  constructor(private readonly padContext?: () => PadContext, initialController?: ControllerFamily) {
    this.isTouchDevice =
      typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window || navigator.maxTouchPoints > 0);
    this.padFamily = initialController ?? 'generic';
    this.lastDevice = initialController ? 'gamepad' : this.isTouchDevice ? 'touch' : 'kbm';
    this.mode = resolveMode(this.lastDevice, this.isTouchDevice);
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private setDevice(d: Device): void {
    if (d === this.lastDevice) return;
    if (d !== 'touch') {
      if (this.lastDevice === 'touch') this.cancelledQ = true;
      this.touchStick = { x: 0, y: 0 };
      this.release('SPRINT', 'touch:stick');
      for (const [action, sources] of this.sources) {
        for (const source of [...sources]) {
          if (!source.startsWith('touch:')) continue;
          this.release(action, source);
          if (action === 'THROW') this.cancelledQ = true;
        }
      }
      this.longPress.delete('touch:BOT');
    }
    this.lastDevice = d;
    const next = resolveMode(d, this.isTouchDevice);
    if (next !== this.mode) {
      this.mode = next;
      this.listeners.forEach((fn) => fn());
    }
  }

  /** Menu navigation events (controller, Escape / O). Mouse, touch and Tab/arrow focus are native DOM. */
  onUi(fn: (a: UiAction) => void): () => void {
    this.uiListeners.add(fn);
    return () => this.uiListeners.delete(fn);
  }

  private emitUi(a: UiAction): void {
    this.uiListeners.forEach((fn) => fn(a));
  }

  /** A controller menu action: the pad becomes the active device first, so feedback can reach it. */
  private emitPadUi(a: UiAction): void {
    this.setDevice('gamepad');
    this.onUiFeedback?.(a);
    this.emitUi(a);
  }

  applyLookSettings(s: LookSettings): void {
    this.sensitivity = sensitivityFor(s);
    this.invertX = s.invertX;
    this.invertY = s.invertY;
    this.fov = s.fov;
    this.stickDeadzone = lookDeadzone(s);
  }

  /**
   * The controller the player is using right now, or null on keyboard / mouse / touch or when none is
   * connected. Re-read from navigator each call: some browsers hand out per-frame snapshots.
   */
  activeGamepad(): Gamepad | null {
    if (this.lastDevice !== 'gamepad') return null;
    // After the owner disconnects nothing rumbles until a connected pad is actually used.
    if (this.activePadIndex === null && this.orphaned) return null;
    const pads = safeGamepads();
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (!p || !p.connected) continue;
      // Unowned (a controller chosen on the title screen, not yet used here): the first connected pad.
      if (this.activePadIndex === null || slotOf(p, i) === this.activePadIndex) return p;
    }
    return null;
  }

  /** Any held button or a stick past its dead zone: the pad is being used right now. */
  private padInUse(pad: Gamepad): boolean {
    for (const b of pad.buttons) if (b && (b.pressed || b.value > 0.35)) return true;
    const l = stickToMove(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
    const r = applyDeadzone(pad.axes[2] ?? 0, pad.axes[3] ?? 0, this.stickDeadzone);
    return !!(l.moveForward || l.moveRight || r.x || r.y);
  }

  /** Records a pad's currently held buttons as already down, so a handoff or new screen never re-presses them. */
  private latchPadButtons(pad: Gamepad | null | undefined): void {
    this.padPrev = pad ? pad.buttons.map((b) => !!b && (b.pressed || b.value > 0.35)) : [];
    this.uiStick = pad ? stickToUi(pad.axes[0] ?? 0, pad.axes[1] ?? 0) : null;
    this.uiRepeat = null;
  }

  /**
   * The pad to read this frame. The owner keeps it while connected unless another pad is actively
   * used; then ownership moves and the new pad's held buttons are latched (they never fire on handoff).
   * With no owner the first pad in use, or else the first connected one, is read (unowned until used).
   */
  private selectPad(): Gamepad | null {
    const pads = safeGamepads();
    let owner: Gamepad | null = null;
    let first: Gamepad | null = null;
    let firstActive: Gamepad | null = null;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (!p || !p.connected) continue;
      first ??= p;
      if (slotOf(p, i) === this.activePadIndex) owner = p;
      else if (!firstActive && this.padInUse(p)) firstActive = p;
    }
    const at = (p: Gamepad) => slotOf(p, pads.indexOf(p));
    if (this.activePadIndex !== null && !owner) {
      // The owner disconnected: cancel what it held (a charged throw never fires) and start clean;
      // nothing owns the controls until a connected pad is used.
      this.activePadIndex = null;
      this.orphaned = true;
      if (this.padPrev.some(Boolean) || this.padActions.size || this.longPress.has('pad:order')) this.releaseAll();
      this.padPrev = [];
    }
    let pick: Gamepad | null = first;
    if (owner) {
      pick = owner;
      // Another pad in use while the owner is idle takes over; the owner's held actions are let go.
      if (firstActive && !this.padInUse(owner)) {
        this.releasePadSources();
        this.activePadIndex = at(firstActive);
        pick = firstActive;
      }
    } else if (firstActive) {
      this.activePadIndex = at(firstActive);
      this.orphaned = false;
      pick = firstActive;
    }
    const slot = pick ? at(pick) : null;
    // Switching from a different pad that was being read: its button state means nothing for this one,
    // so buttons already held on the new pad are latched (they never fire on handoff).
    if (pick && this.readPadSlot !== null && slot !== this.readPadSlot) this.latchPadButtons(pick);
    this.readPadSlot = slot;
    return pick;
  }

  /** Releases every action a controller button is holding (a handoff or disconnect). */
  private releasePadSources(): void {
    for (const [action, sources] of this.sources) for (const src of [...sources]) if (src.startsWith('pad:')) this.release(action, src);
    this.longPress.delete('pad:order');
    this.padActions.clear();
    this.optionsTap = null;
  }

  /**
   * Opening a panel cancels every held action (a charged throw never fires) and frees the mouse.
   * Closing cancels again, so the button that closed the menu cannot act in the world, and restores
   * mouse look only where the browser will allow it; otherwise the next click resumes (and is consumed).
   */
  setUiOpen(open: boolean): void {
    if (open === this.uiOpen) return;
    this.releaseAll();
    this.uiOpen = open;
    this.uiRepeat = null;
    this.uiStick = null;
    if (open) {
      this.setMouseLookActive(false);
      if (this.pointerLocked) document.exitPointerLock?.();
    } else if (this.mode === 'kbm' && !this.isTouchDevice) {
      if (this.lockFailed) this.setMouseLookActive(true);
      else if (userActivationActive()) this.requestPointerLock();
    }
    this.listeners.forEach((fn) => fn());
  }

  private setMouseLookActive(active: boolean): void {
    if (active === this.mouseLookActive) return;
    this.mouseLookActive = active;
    this.listeners.forEach((fn) => fn());
  }

  isHeld(a: ActionName): boolean {
    return (this.sources.get(a)?.size ?? 0) > 0;
  }

  press(a: ActionName, source: string): void {
    if (this.uiOpen) return;
    let set = this.sources.get(a);
    if (!set) this.sources.set(a, (set = new Set()));
    if (set.size === 0) this.pressedQ.add(a);
    set.add(source);
  }

  release(a: ActionName, source: string): void {
    const set = this.sources.get(a);
    if (!set || !set.has(source)) return;
    set.delete(source);
    if (set.size === 0) this.releasedQ.add(a);
  }

  releaseAll(): void {
    this.cancelledQ = true;
    this.pressedQ.clear();
    this.longPress.clear();
    this.optionsTap = null;
    this.suppressedMouseUps.clear();
    this.mouseDX = this.mouseDY = 0;
    this.trackpadX = this.trackpadY = 0;
    this.touchLookX = this.touchLookY = 0;
    this.wheel = 0;
    // padPrev is kept: a controller button still held after a cancel stays latched until it is
    // released, so it cannot immediately re-press (restart a throw charge, or act after closing a menu).
    this.padActions.clear();
    this.uiRepeat = null;
    this.uiStick = null;
    for (const [a, set] of this.sources) if (set.size) this.releasedQ.add(a);
    this.sources.clear();
    this.move = { w: false, a: false, s: false, d: false };
    this.touchStick = { x: 0, y: 0 };
  }

  /** A newly mounted title/game must not inherit the button that selected it on the previous screen. */
  latchHeldGamepad(): void {
    const pads = safeGamepads();
    const owned = this.activePadIndex === null ? undefined : pads.find((p, i) => !!p && p.connected && slotOf(p, i) === this.activePadIndex);
    const pad = owned ?? pads.find((p): p is Gamepad => !!p && p.connected);
    this.latchPadButtons(pad);
  }

  // ------------------------------------------------------------- DOM wiring

  attach(canvas: HTMLElement): void {
    this.latchHeldGamepad();
    this.canvas = canvas;
    const on = <K extends keyof WindowEventMap>(target: Window | HTMLElement | Document, type: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      target.addEventListener(type, fn as EventListener, opts);
      this.cleanup.push(() => target.removeEventListener(type, fn as EventListener, opts));
    };
    const typing = (e: Event) => {
      const t = e.target as HTMLElement | null;
      return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    };

    on(window, 'keydown', (e) => {
      if (!this.enabled) return;
      if (this.uiOpen) {
        // Tab, arrows, Space and Enter stay native so the panel's own controls work.
        this.setDevice('kbm');
        const t = e.target as HTMLInputElement | null;
        const textEntry = typing(e) && t?.type !== 'range' && t?.type !== 'checkbox';
        if (e.code === 'KeyH' && !textEntry && !e.repeat) {
          this.emitUi('UI_HELP');
        } else if (e.code === 'Escape' || (e.code === 'KeyO' && !textEntry && !e.repeat)) {
          e.preventDefault();
          this.emitUi('UI_BACK');
        } else if (!textEntry && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) {
          // Up/down always changes row (a focused slider would otherwise swallow it as a value change).
          e.preventDefault();
          this.emitUi(e.code === 'ArrowUp' ? 'UI_UP' : 'UI_DOWN');
        } else if (!textEntry && (e.code === 'ArrowLeft' || e.code === 'ArrowRight') && t?.type !== 'range') {
          e.preventDefault();
          this.emitUi(e.code === 'ArrowLeft' ? 'UI_LEFT' : 'UI_RIGHT');
        }
        return;
      }
      if (typing(e)) return;
      this.setDevice('kbm');
      if (e.code === 'Escape') {
        // A second Escape, once the mouse is already released, opens settings.
        if (!this.pointerLocked && !this.mouseLookActive && !e.repeat) {
          this.pressedQ.add('SETTINGS');
          this.releasedQ.add('SETTINGS');
          return;
        }
        this.releaseAll();
        this.setMouseLookActive(false);
        if (this.pointerLocked) document.exitPointerLock?.();
        return;
      }
      if (e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (e.repeat) return;
      const mv = MOVE_KEYS[e.code];
      if (mv) {
        if (this.uiOpen) return;
        this.move[mv] = true;
        return;
      }
      let a = KEY_BINDINGS[e.code];
      if (e.code === 'Backquote' && e.shiftKey) a = 'BOT_RECALL';
      if (a) this.press(a, `key:${e.code}`);
    });
    on(window, 'keyup', (e) => {
      const mv = MOVE_KEYS[e.code];
      if (mv) {
        this.move[mv] = false;
        return;
      }
      const a = KEY_BINDINGS[e.code];
      if (a) this.release(a, `key:${e.code}`);
      if (e.code === 'Backquote') this.release('BOT_RECALL', `key:${e.code}`);
    });
    const fromTouch = (e: MouseEvent) => (e as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities?.firesTouchEvents === true;
    on(canvas, 'mousedown', (e) => {
      if (fromTouch(e)) return;
      if (!this.enabled || this.uiOpen) return;
      this.setDevice('kbm');
      if (e.button === 1 || e.button === 3 || e.button === 4) e.preventDefault();
      // A capture/resume gesture is never also pickup, throw or laser input.
      if (!this.mouseLookActive || (!this.pointerLocked && !this.lockFailed && !this.isTouchDevice)) {
        this.setMouseLookActive(true);
        this.suppressedMouseUps.add(e.button);
        if (!this.isTouchDevice && !this.lockFailed) this.requestPointerLock();
        return;
      }
      const a = MOUSE_BINDINGS[e.button];
      if (a) this.press(a, `mouse:${e.button}`);
    });
    on(window, 'mouseup', (e) => {
      if (this.suppressedMouseUps.delete(e.button)) return;
      const a = MOUSE_BINDINGS[e.button];
      if (a) this.release(a, `mouse:${e.button}`);
    });
    const mouseLook = (e: MouseEvent) => {
      if (!this.enabled || this.uiOpen || !this.mouseLookActive || fromTouch(e)) return;
      this.setDevice('kbm');
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    };
    // Locked movement can arrive anywhere. Unlocked movement only affects the game canvas,
    // so moving over menus or outside the game never rotates the camera. No button is needed.
    on(window, 'mousemove', (e) => { if (this.pointerLocked) mouseLook(e); });
    on(canvas, 'mousemove', (e) => { if (!this.pointerLocked) mouseLook(e); });
    on(
      canvas,
      'wheel',
      (e) => {
        if (!this.enabled || this.uiOpen || !this.mouseLookActive) return;
        e.preventDefault();
        // A trackpad pinch arrives as ctrl+wheel: binocular zoom.
        if (e.ctrlKey) {
          this.wheel += Math.sign(e.deltaY);
          return;
        }
        // Notched mouse wheels send whole lines or big integer steps with no sideways component.
        const notched = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY));
        if (notched) {
          this.wheel += Math.sign(e.deltaY);
          return;
        }
        // Two-finger trackpad swipe: look around (the view turns the way your fingers move).
        this.setDevice('kbm');
        this.trackpadX -= e.deltaX;
        this.trackpadY -= e.deltaY;
      },
      { passive: false },
    );
    on(canvas, 'contextmenu', (e) => e.preventDefault());
    on(canvas, 'auxclick', (e) => { if (e.button >= 1) e.preventDefault(); });
    on(window, 'touchstart', () => this.setDevice('touch'), { passive: true });
    const onLockChange = () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      if (this.pointerLocked) {
        this.lockFailed = false;
        this.setMouseLookActive(true);
      } else {
        this.releaseAll();
        this.setMouseLookActive(false);
      }
      this.listeners.forEach((fn) => fn());
    };
    const onLockError = () => {
      this.lockFailed = true;
      this.listeners.forEach((fn) => fn());
    };
    document.addEventListener('pointerlockchange', onLockChange);
    document.addEventListener('pointerlockerror', onLockError);
    this.cleanup.push(() => document.removeEventListener('pointerlockchange', onLockChange));
    this.cleanup.push(() => document.removeEventListener('pointerlockerror', onLockError));
    on(window, 'blur', () => {
      this.releaseAll();
      this.setMouseLookActive(false);
    });
    on(window, 'gamepadconnected', () => this.listeners.forEach((fn) => fn()));
  }

  detach(): void {
    this.cleanup.forEach((fn) => fn());
    this.cleanup = [];
  }

  requestPointerLock(): void {
    const el = this.canvas as (HTMLElement & { requestPointerLock?: (o?: unknown) => Promise<void> | void }) | null;
    if (!el?.requestPointerLock) return;
    const quiet = (r: unknown) => {
      if (r && typeof (r as Promise<void>).catch === 'function') return (r as Promise<void>).catch(() => undefined);
      return undefined;
    };
    try {
      const r = el.requestPointerLock({ unadjustedMovement: true });
      if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => quiet(el.requestPointerLock?.()));
    } catch {
      try {
        quiet(el.requestPointerLock());
      } catch {
        /* pointer lock unavailable (embedded / headless) */
      }
    }
  }

  // ------------------------------------------------------------- virtual touch HUD API

  setVirtualStick(x: number, y: number): void {
    this.setDevice('touch');
    if (this.uiOpen) return;
    this.touchStick = { x, y };
  }

  addVirtualLook(dx: number, dy: number): void {
    this.setDevice('touch');
    if (this.uiOpen) return;
    this.touchLookX += dx;
    this.touchLookY += dy;
  }

  virtualButton(a: ActionName, down: boolean): void {
    this.setDevice('touch');
    if (this.uiOpen && down) return;
    if (a === 'BOT_ORDER') {
      this.longPressButton('touch:BOT', down, 'BOT_ORDER', 'BOT_RECALL');
      return;
    }
    if (down) this.press(a, `touch:${a}`);
    else this.release(a, `touch:${a}`);
  }

  cycleVirtualArm(side: 'left' | 'right'): void {
    this.setDevice('touch');
    if (this.uiOpen) return;
    const point: ActionName = side === 'left' ? 'ARM_LEFT_POINT' : 'ARM_RIGHT_POINT';
    const raise: ActionName = side === 'left' ? 'ARM_LEFT_RAISE' : 'ARM_RIGHT_RAISE';
    const source = `touch:arm:${side}`;
    const current = armPoseFromButtons(!!this.sources.get(point)?.has(source), !!this.sources.get(raise)?.has(source));
    const pose: ArmPose = ARM_POSES[(ARM_POSES.indexOf(current) + 1) % ARM_POSES.length];
    for (const [a, on] of [[point, pose === 'point' || pose === 'side'], [raise, pose === 'up' || pose === 'side']] as const) {
      if (on) this.press(a, source); else this.release(a, source);
    }
  }

  private longPressButton(key: string, down: boolean, short: ActionName, long: ActionName): void {
    if (down) {
      this.longPress.set(key, { t: performance.now() / 1000, fired: false, short, long });
    } else {
      const lp = this.longPress.get(key);
      this.longPress.delete(key);
      if (lp && !lp.fired) {
        this.pressedQ.add(lp.short);
        this.releasedQ.add(lp.short);
      }
    }
  }

  // ------------------------------------------------------------- per-frame

  private pollGamepad(dt: number): { moveForward: number; moveRight: number; lookX: number; lookY: number; active: boolean } {
    const out = { moveForward: 0, moveRight: 0, lookX: 0, lookY: 0, active: false };
    const pad = this.selectPad();
    if (!pad) {
      const hadPad = this.padPrev.some(Boolean) || this.longPress.has('pad:order') || [...this.sources.values()].some((sources) => [...sources].some((s) => s.startsWith('pad:')));
      if (hadPad) this.releaseAll();
      this.padPrev = [];
      if (this.lastDevice === 'gamepad') this.setDevice(this.isTouchDevice ? 'touch' : 'kbm');
      return out;
    }
    const family = controllerFamily(pad.id);
    if (this.padFamily !== family) {
      this.padFamily = family;
      this.listeners.forEach(fn => fn());
    }
    const btn = (i: number) => {
      const b = pad.buttons[i];
      return !!b && (b.pressed || b.value > 0.35);
    };
    if (this.uiOpen) return this.pollGamepadUi(pad, btn);
    const t = performance.now() / 1000;
    const optionsWas = this.padPrev[GAMEPAD_OPTIONS] ?? false;
    let otherPressed = false;
    let activity = false;
    for (let i = 0; i < pad.buttons.length; i++) {
      const now = btn(i);
      const prev = this.padPrev[i] ?? false;
      if (now) activity = true;
      if (now && !prev && i !== GAMEPAD_OPTIONS) otherPressed = true;
      if (now !== prev) {
        // Save the action chosen on press so releasing the modifier first cannot stick an input.
        const a = now ? padAction(i, family, btn(GAMEPAD_OPTIONS), this.padContext?.()) : this.padActions.get(i);
        if (now && a) this.padActions.set(i, a);
        if (a === 'BOT_ORDER') this.longPressButton('pad:order', now, 'BOT_ORDER', 'BOT_RECALL');
        else if (a) now ? this.press(a, `pad:${i}`) : this.release(a, `pad:${i}`);
        if (!now) this.padActions.delete(i);
      }
      this.padPrev[i] = now;
    }
    // Options stays a held tool modifier. Only a short tap with no chorded button opens settings,
    // and only on release, so no Options+button chord can ever also open the menu.
    const optionsNow = btn(GAMEPAD_OPTIONS);
    if (optionsNow && !optionsWas) this.optionsTap = { t, chorded: otherPressed };
    else if (this.optionsTap && otherPressed) this.optionsTap.chorded = true;
    if (!optionsNow && optionsWas && this.optionsTap) {
      if (!this.optionsTap.chorded && t - this.optionsTap.t <= OPTIONS_TAP_SECONDS) {
        this.pressedQ.add('SETTINGS');
        this.releasedQ.add('SETTINGS');
      }
      this.optionsTap = null;
    }
    const lx = pad.axes[0] ?? 0;
    const ly = pad.axes[1] ?? 0;
    const rx = pad.axes[2] ?? 0;
    const ry = pad.axes[3] ?? 0;
    const m = stickToMove(lx, ly);
    out.moveForward = m.moveForward;
    out.moveRight = m.moveRight;
    const r = applyDeadzone(rx, ry, this.stickDeadzone);
    // The first meaningful stick movement also owns the prompts on a phone.
    if (m.moveForward || m.moveRight || r.x || r.y) activity = true;
    // Apply the response curve to distance from the centre. Curving each axis
    // independently drags diagonal aim toward the nearest cardinal direction.
    const mag = Math.hypot(r.x, r.y);
    const speed = (mag > 0 ? stickLookResponse(mag) / mag : 0) * this.sensitivity.stick * dt;
    out.lookX = r.x * speed;
    out.lookY = r.y * speed * 0.75;
    out.active = activity;
    if (activity) this.setDevice('gamepad');
    return out;
  }

  /** Menu navigation: button edges and a repeating D-pad / left-stick direction. Never moves or looks. */
  private pollGamepadUi(pad: Gamepad, btn: (i: number) => boolean): { moveForward: number; moveRight: number; lookX: number; lookY: number; active: boolean } {
    const t = performance.now() / 1000;
    let activity = false;
    const isDir = (a: UiAction) => a === 'UI_UP' || a === 'UI_DOWN' || a === 'UI_LEFT' || a === 'UI_RIGHT';
    for (let i = 0; i < pad.buttons.length; i++) {
      const now = btn(i);
      const prev = this.padPrev[i] ?? false;
      if (now) activity = true;
      this.padPrev[i] = now;
      const a = GAMEPAD_UI_BINDINGS[i];
      if (!a || now === prev) continue;
      const source = `pad:${i}`;
      // Once a press has closed the panel, keep recording edges (latching) but emit nothing more.
      if (now && this.uiOpen) {
        if (isDir(a)) this.uiRepeat = { action: a, source, next: t + UI_REPEAT_DELAY };
        this.emitPadUi(a);
      } else if (!now && this.uiRepeat?.source === source) this.uiRepeat = null;
    }
    const stick = stickToUi(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
    if (stick) activity = true;
    if (this.uiOpen && stick !== this.uiStick) {
      this.uiStick = stick;
      if (this.uiRepeat?.source === 'stick') this.uiRepeat = null;
      if (stick) {
        this.uiRepeat = { action: stick, source: 'stick', next: t + UI_REPEAT_DELAY };
        this.emitPadUi(stick);
      }
    }
    if (this.uiOpen && this.uiRepeat && t >= this.uiRepeat.next) {
      this.uiRepeat.next = t + UI_REPEAT_RATE;
      this.emitPadUi(this.uiRepeat.action);
    }
    if (activity) this.setDevice('gamepad');
    return { moveForward: 0, moveRight: 0, lookX: 0, lookY: 0, active: activity };
  }

  poll(dt: number): InputFrame {
    const pad = this.pollGamepad(dt);
    const now = performance.now() / 1000;
    for (const lp of this.longPress.values()) {
      if (!lp.fired && now - lp.t > LONG_PRESS) {
        lp.fired = true;
        this.pressedQ.add(lp.long);
        this.releasedQ.add(lp.long);
      }
    }

    const keys = keysToAxes(this.move);
    const stick = stickToMove(this.touchStick.x, this.touchStick.y);
    let moveForward = keys.moveForward + pad.moveForward + stick.moveForward;
    let moveRight = keys.moveRight + pad.moveRight + stick.moveRight;
    const len = Math.hypot(moveForward, moveRight);
    if (len > 1) {
      moveForward /= len;
      moveRight /= len;
    }
    const xSign = this.invertX ? -1 : 1;
    const ySign = this.invertY ? -1 : 1;
    const live = this.enabled && !this.uiOpen;
    const frame: InputFrame = {
      mode: this.mode,
      moveForward: live ? moveForward : 0,
      moveRight: live ? moveRight : 0,
      lookX: (this.mouseDX * this.sensitivity.mouse + pad.lookX + this.touchLookX * this.sensitivity.touch + this.trackpadX * this.sensitivity.trackpad) * xSign,
      lookY: (this.mouseDY * this.sensitivity.mouse + pad.lookY + this.touchLookY * this.sensitivity.touch + this.trackpadY * this.sensitivity.trackpad) * ySign,
      held: new Set([...this.sources].filter(([, s]) => s.size > 0).map(([a]) => a)),
      pressed: this.pressedQ,
      released: this.releasedQ,
      wheel: this.wheel,
      cancelled: this.cancelledQ,
    };
    this.cancelledQ = false;
    this.pressedQ = new Set();
    this.releasedQ = new Set();
    this.mouseDX = this.mouseDY = 0;
    this.trackpadX = this.trackpadY = 0;
    this.touchLookX = this.touchLookY = 0;
    this.wheel = 0;
    return frame;
  }
}
