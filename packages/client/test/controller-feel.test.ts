import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorldSim, type SimAction } from '@bigwalk/shared';
import { HAPTIC_CUES, HAPTIC_MIN_GAP_MS, Haptics, cuePulse, type HapticCue } from '../src/core/haptics';
import {
  DEADZONE_RANGE,
  DEFAULT_LOOK,
  LOOK_STORAGE_KEY,
  RESET_LOOK,
  clampDeadzone,
  loadLook,
  lookDeadzone,
  lookVibration,
  sameLook,
  sanitizeLook,
  saveLook,
  stepDeadzone,
} from '../src/core/lookSettings';
import { InputManager, stickLookResponse, type InputFrame } from '../src/core/InputManager';
import { PlayerController } from '../src/core/PlayerController';
import type { ActionName, UiAction } from '../src/core/inputLogic';
import { Game } from '../src/game/Game';
import { controllerMenuButtons, controllerReference, inviteFeedback } from '../src/ui/ControllerMenu';
import { settingsRows, sliderReadout, sliderValue } from '../src/ui/SettingsPanel';

afterEach(() => vi.unstubAllGlobals());

// ------------------------------------------------------------- Haptics

function rumbleRig(actuator: unknown = { playEffect: vi.fn(() => Promise.resolve('complete')) }) {
  let t = 1000;
  const pad = { vibrationActuator: actuator } as { vibrationActuator: unknown } | null;
  let current = pad;
  const haptics = new Haptics(() => current as never, () => t);
  return {
    haptics,
    actuator: actuator as { playEffect: ReturnType<typeof vi.fn> },
    advance: (ms: number) => { t += ms; },
    disconnect: () => { current = null; },
  };
}

describe('Haptics', () => {
  it('sends a dual-rumble effect with clamped magnitudes and the cue duration', () => {
    const { haptics, actuator } = rumbleRig();
    expect(haptics.pickup()).toBe(true);
    expect(actuator.playEffect).toHaveBeenCalledWith('dual-rumble', {
      startDelay: 0, duration: 35, weakMagnitude: HAPTIC_CUES.pickup.weak, strongMagnitude: HAPTIC_CUES.pickup.strong,
    });
    for (const cue of Object.keys(HAPTIC_CUES) as HapticCue[]) {
      for (const scale of [-5, 0, 0.5, 1, 9, Number.NaN]) {
        const p = cuePulse(cue, scale);
        expect(p.weak).toBeGreaterThanOrEqual(0);
        expect(p.weak).toBeLessThanOrEqual(1);
        expect(p.strong).toBeGreaterThanOrEqual(0);
        expect(p.strong).toBeLessThanOrEqual(1);
      }
    }
  });

  it('names the documented cue durations', () => {
    expect([HAPTIC_CUES.pickup, HAPTIC_CUES.drop, HAPTIC_CUES.throwTick, HAPTIC_CUES.throwRelease, HAPTIC_CUES.interact,
      HAPTIC_CUES.crankTick, HAPTIC_CUES.kick, HAPTIC_CUES.land, HAPTIC_CUES.fail, HAPTIC_CUES.uiTick].map((c) => c.duration))
      .toEqual([35, 30, 20, 70, 35, 25, 65, 45, 110, 16]);
  });

  it('scales the throw punch by charge', () => {
    const { haptics, actuator, advance } = rumbleRig();
    haptics.throwRelease(0);
    advance(200);
    haptics.throwRelease(1);
    const [soft, hard] = actuator.playEffect.mock.calls.map((c) => c[1]);
    expect(hard.strongMagnitude).toBeGreaterThan(soft.strongMagnitude);
    expect(hard.weakMagnitude).toBeGreaterThan(soft.weakMagnitude);
    expect(hard.duration).toBe(70);
  });

  it('rate-limits weak periodic ticks to the minimum gap', () => {
    const { haptics, actuator, advance } = rumbleRig();
    expect(haptics.crankTick()).toBe(true);
    advance(10);
    expect(haptics.crankTick()).toBe(false);
    advance(HAPTIC_MIN_GAP_MS - 15); // pulse finished, gap not yet over
    expect(haptics.uiTick()).toBe(false);
    advance(5);
    expect(haptics.crankTick()).toBe(true);
    expect(actuator.playEffect).toHaveBeenCalledTimes(2);
  });

  it('stronger cues cut through weak ones, never the reverse', () => {
    const { haptics, advance } = rumbleRig();
    expect(haptics.crankTick()).toBe(true);
    advance(1);
    expect(haptics.throwRelease(0.5)).toBe(true);
    advance(HAPTIC_MIN_GAP_MS + 1); // the release (70 ms) is still playing
    expect(haptics.crankTick()).toBe(false);
    expect(haptics.pickup()).toBe(false);
    expect(haptics.solve()).toBe(true);
    advance(40);
    expect(haptics.fail()).toBe(false); // the solve swell wins
  });

  it('dedupes the same cue within the gap but lets it repeat after', () => {
    const { haptics, advance } = rumbleRig();
    expect(haptics.pickup()).toBe(true);
    expect(haptics.pickup()).toBe(false);
    advance(HAPTIC_MIN_GAP_MS);
    expect(haptics.pickup()).toBe(true);
  });

  it('does nothing while disabled', () => {
    const { haptics, actuator } = rumbleRig();
    haptics.enabled = false;
    expect(haptics.kick()).toBe(false);
    expect(actuator.playEffect).not.toHaveBeenCalled();
    haptics.enabled = true;
    expect(haptics.kick()).toBe(true);
  });

  it('is silent with no pad, no actuator, or an actuator without playEffect', () => {
    const none = rumbleRig();
    none.disconnect();
    expect(none.haptics.solve()).toBe(false);
    for (const actuator of [undefined, null, {}, { playEffect: 'nope' }])
      expect(new Haptics(() => ({ vibrationActuator: actuator }) as never, () => 0).solve()).toBe(false);
    expect(new Haptics(() => ({}) as never, () => 0).solve()).toBe(false);
    const throwingGetter = new Haptics(() => { throw new Error('getGamepads blocked'); }, () => 0);
    expect(throwingGetter.solve()).toBe(false);
  });

  it('swallows rejected promises, sync throws and undefined results', async () => {
    const rejected = rumbleRig({ playEffect: vi.fn(() => Promise.reject(new DOMException('preempted', 'AbortError'))) });
    expect(rejected.haptics.kick()).toBe(true);
    const undefinedResult = rumbleRig({ playEffect: vi.fn(() => undefined) });
    expect(undefinedResult.haptics.kick()).toBe(true);
    const sync = rumbleRig({ playEffect: vi.fn(() => { throw new Error('NotSupportedError'); }) });
    expect(sync.haptics.kick()).toBe(false);
    // A throw does not count as played, so the next cue is not throttled by it.
    expect(sync.haptics.crankTick()).toBe(false);
    await new Promise((r) => setTimeout(r, 0)); // an unhandled rejection would fail the run here
  });
});

// ------------------------------------------------------------- Look settings

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

describe('controller look settings', () => {
  it('older saves without the new fields keep every value and get the controller defaults', () => {
    const old = memoryStorage({ [LOOK_STORAGE_KEY]: JSON.stringify({ v: 1, mouse: 1.5, trackpad: 1, controller: 0.6, touch: 1, invertX: false, invertY: true, fov: 70 }) });
    const s = loadLook(old);
    expect(s).toEqual({ ...DEFAULT_LOOK, mouse: 1.5, controller: 0.6, invertY: true, fov: 70 });
    expect(lookDeadzone(s)).toBe(0.12);
    expect(lookVibration(s)).toBe(true);
  });

  it('defaults stay out of the sanitized record, so its shape is unchanged for older code', () => {
    expect(Object.keys(sanitizeLook({ controllerDeadzone: 0.12, vibration: true })).sort()).toEqual(Object.keys(DEFAULT_LOOK).sort());
    expect(sanitizeLook({ controllerDeadzone: 0.2, vibration: false })).toEqual({ ...DEFAULT_LOOK, controllerDeadzone: 0.2, vibration: false });
    expect(DEADZONE_RANGE).toMatchObject({ min: 0.06, max: 0.28, step: 0.02, default: 0.12 });
    expect(lookDeadzone(DEFAULT_LOOK)).toBe(0.12);
    expect(RESET_LOOK).toMatchObject({ controllerDeadzone: 0.12, vibration: true });
  });

  it('rejects tampered controller values individually', () => {
    for (const raw of [{ controllerDeadzone: '0.2' }, { controllerDeadzone: Number.NaN }, { controllerDeadzone: Infinity }, { vibration: 'false' }, { vibration: 0 }])
      expect(sanitizeLook(raw)).toEqual(DEFAULT_LOOK);
  });

  it('clamps and steps the dead zone on its grid', () => {
    expect(clampDeadzone(0)).toBe(0.06);
    expect(clampDeadzone(5)).toBe(0.28);
    expect(clampDeadzone(0.131)).toBe(0.14);
    expect(clampDeadzone(0.1 + 0.02)).toBe(0.12);
    expect(clampDeadzone(Number.NaN)).toBe(0.12);
    expect(stepDeadzone(0.12, 1)).toBe(0.14);
    expect(stepDeadzone(0.12, -1)).toBe(0.1);
    let v = 0.12;
    for (let i = 0; i < 50; i++) v = stepDeadzone(v, 1);
    expect(v).toBe(0.28);
    for (let i = 0; i < 50; i++) v = stepDeadzone(v, -1);
    expect(v).toBe(0.06);
    expect(sanitizeLook({ controllerDeadzone: 0.5 }).controllerDeadzone).toBe(0.28);
  });

  it('persists the new fields and a full reset removes the stored record', () => {
    const store = memoryStorage();
    saveLook(store, { ...DEFAULT_LOOK, controllerDeadzone: 0.2 });
    expect(JSON.parse(store.data.get(LOOK_STORAGE_KEY)!)).toMatchObject({ v: 1, controllerDeadzone: 0.2 });
    expect(lookDeadzone(loadLook(store))).toBe(0.2);
    saveLook(store, { ...DEFAULT_LOOK, vibration: false });
    expect(lookVibration(loadLook(store))).toBe(false);
    expect(sameLook(loadLook(store), DEFAULT_LOOK)).toBe(false);
    saveLook(store, { ...RESET_LOOK });
    expect(store.data.has(LOOK_STORAGE_KEY)).toBe(false);
    expect(sameLook(sanitizeLook(RESET_LOOK), DEFAULT_LOOK)).toBe(true);
  });
});

// ------------------------------------------------------------- InputManager

function padRig(phone = false) {
  let t = 1000;
  vi.stubGlobal('performance', { now: () => t });
  const actuator = { playEffect: vi.fn(() => Promise.resolve('complete')) };
  const pad = { id: 'Xbox Wireless Controller', index: 0, connected: true, axes: [0, 0, 0, 0], vibrationActuator: actuator,
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  vi.stubGlobal('window', phone ? { matchMedia: () => ({ matches: true }) } : {});
  vi.stubGlobal('navigator', { maxTouchPoints: phone ? 1 : 0, getGamepads: () => [pad] });
  const input = new InputManager();
  const poll = (ms = 16) => { t += ms; return input.poll(ms / 1000); };
  const set = (i: number, on: boolean) => { pad.buttons[i] = { pressed: on, value: +on }; };
  return { input, pad, poll, set, actuator };
}

describe('InputManager controller feel', () => {
  it('the right-stick dead zone follows the setting', () => {
    const { input, pad, poll } = padRig();
    pad.axes[2] = 0.1;
    expect(poll().lookX).toBe(0);
    input.applyLookSettings({ ...DEFAULT_LOOK, controllerDeadzone: 0.06 });
    expect(input.stickDeadzone).toBe(0.06);
    expect(poll().lookX).toBeGreaterThan(0);
    input.applyLookSettings({ ...DEFAULT_LOOK });
    expect(input.stickDeadzone).toBe(0.12);
    expect(poll().lookX).toBe(0);
  });

  it('the response curve is smooth, monotonic and keeps full deflection at the shipped speed', () => {
    expect(stickLookResponse(0)).toBe(0);
    expect(stickLookResponse(1)).toBe(1);
    expect(stickLookResponse(2)).toBe(1);
    let prev = 0;
    for (let m = 0.05; m <= 1.0001; m += 0.05) {
      const v = stickLookResponse(m);
      expect(v).toBeGreaterThan(prev);
      expect(v).toBeLessThanOrEqual(m + 1e-9); // gentler than linear: precision near the centre
      prev = v;
    }
    // The outer rim turns fast: the last fifth of travel covers far more than a fifth of the speed.
    expect(stickLookResponse(1) - stickLookResponse(0.8)).toBeGreaterThan(0.35);
  });

  it('is purely radial: a partial diagonal keeps its direction', () => {
    const { pad, poll } = padRig();
    pad.axes[2] = 0.48; pad.axes[3] = -0.36; // magnitude 0.6
    const diagonal = poll();
    pad.axes[2] = 0.6; pad.axes[3] = 0;
    const horizontal = poll();
    expect(diagonal.lookX).toBeCloseTo(horizontal.lookX * 0.8, 6);
    expect(diagonal.lookY).toBeCloseTo(-horizontal.lookX * 0.6 * 0.75, 6);
  });

  it('activeGamepad is null on keyboard / touch and the live pad once it is used', () => {
    const desk = padRig();
    expect(desk.input.activeGamepad()).toBeNull();
    desk.pad.axes[0] = 0.9;
    desk.poll();
    expect(desk.input.mode).toBe('gamepad');
    expect(desk.input.activeGamepad()).toBe(desk.pad);
    desk.pad.connected = false;
    desk.poll();
    expect(desk.input.activeGamepad()).toBeNull();
    vi.unstubAllGlobals();

    const phone = padRig(true);
    expect(phone.input.mode).toBe('touch');
    expect(phone.input.activeGamepad()).toBeNull();
    phone.pad.axes[0] = 0.9;
    phone.poll();
    expect(phone.input.mode).toBe('touch-gamepad');
    expect(phone.input.activeGamepad()).toBe(phone.pad);
    phone.input.setVirtualStick(0, -1);
    expect(phone.input.activeGamepad()).toBeNull();
  });

  it('controller menu actions reach the feedback hook with the pad already active', () => {
    const { input, poll, set } = padRig();
    const seen: Array<[UiAction, boolean]> = [];
    input.onUiFeedback = (a) => seen.push([a, input.activeGamepad() !== null]);
    const ui: UiAction[] = [];
    input.onUi((a) => ui.push(a));
    input.setUiOpen(true);
    poll();
    set(13, true); poll(); set(13, false); poll();
    set(0, true); poll(); set(0, false); poll();
    expect(seen).toEqual([['UI_DOWN', true], ['UI_CONFIRM', true]]);
    expect(ui).toEqual(['UI_DOWN', 'UI_CONFIRM']);
    // Gameplay presses are not menu feedback.
    input.setUiOpen(false);
    set(0, true); poll();
    expect(seen.length).toBe(2);
  });
});

// ------------------------------------------------------------- PlayerController cues

function controllerRig() {
  const sim = new WorldSim({ plugins: [], scatter: false });
  const me = sim.addPlayer('local');
  const item = sim.spawnItem({ kind: 'timer', x: me.x, y: me.y + 1, z: me.z });
  sim.giveItem(item.id, me.id);
  const cues: string[] = [];
  const haptics = new Proxy({}, { get: (_, cue: string) => (arg?: number) => { cues.push(arg === undefined ? cue : `${cue}:${arg.toFixed(2)}`); return true; } });
  const acts: SimAction[] = [];
  const game = {
    sim, me, localId: me.id, haptics, online: false,
    camera: { mode: 'first', scope: false, zoom: false, scopeId: '' },
    hud: { settings: false, help: false, throwCharge: 0, bots: 0, focus: null as unknown },
    act: (a: SimAction) => { acts.push(a); sim.act(me.id, a); },
    setHud(p: object) { Object.assign(game.hud, p); },
    openSettings() { game.hud.settings = true; },
    toast: () => {},
  } as unknown as Game & { hud: { focus: unknown } };
  const controller = new PlayerController(game);
  const step = (pressed: ActionName[] = [], released: ActionName[] = [], held: ActionName[] = pressed, dt = 0.05) =>
    controller.step({ mode: 'gamepad', pressed: new Set(pressed), released: new Set(released), held: new Set(held), moveForward: 0, moveRight: 0, lookX: 0, lookY: 0, wheel: 0 } as InputFrame, dt);
  return { sim, me, item, cues, acts, game, step };
}

describe('PlayerController tactile cues', () => {
  it('ticks the throw charge at each third, then punches on release', () => {
    const { step, cues, me } = controllerRig();
    step(['THROW']);
    for (let i = 0; i < 30; i++) step([], [], ['THROW']);
    step([], ['THROW'], []);
    expect(cues.filter((c) => c.startsWith('throwTick')).length).toBe(3);
    expect(cues.at(-1)).toBe('throwRelease:1.00');
    expect(me.carrying).toBeNull();
  });

  it('a quick shoulder tap drops softly; D-pad drop and kick have their own cues', () => {
    const tap = controllerRig();
    tap.step(['DROP_THROW']);
    tap.step([], ['DROP_THROW'], []);
    expect(tap.cues).toEqual(['drop']);
    expect(tap.acts.some((a) => a.type === 'drop')).toBe(true);

    const pad = controllerRig();
    pad.step(['DROP']);
    pad.step(['KICK']);
    expect(pad.cues).toEqual(['drop', 'kick']);
    pad.step(['DROP']); // empty hands: no drop tap
    expect(pad.cues).toEqual(['drop', 'kick']);
  });

  it('picking up an item taps; using an interactable is a lighter interact', () => {
    const { step, cues, game, sim, me } = controllerRig();
    sim.act(me.id, { type: 'drop' });
    game.hud.focus = { id: 'item:x', kind: 'item', verb: 'Pick up' };
    step(['INTERACT']);
    step([], ['INTERACT'], []);
    game.hud.focus = { id: 'lever', kind: 'interactable', verb: 'Pull' };
    step(['INTERACT']);
    expect(cues).toEqual(['pickup', 'interact']);
  });

  it('a held crank ticks periodically until released', () => {
    const { step, cues, game } = controllerRig();
    game.hud.focus = { id: 'crank', kind: 'interactable', verb: 'Turn', interactKind: 'crank' };
    step(['INTERACT']);
    for (let i = 0; i < 20; i++) step([], [], ['INTERACT']);
    const ticks = cues.filter((c) => c === 'crankTick').length;
    expect(ticks).toBeGreaterThanOrEqual(6);
    expect(ticks).toBeLessThanOrEqual(8);
    step([], ['INTERACT'], []);
    for (let i = 0; i < 10; i++) step();
    expect(cues.filter((c) => c === 'crankTick').length).toBe(ticks);
  });

  it('lands with a bump only after real airtime', () => {
    const fall = (height: number) => {
      const rig = controllerRig();
      for (let i = 0; i < 5; i++) rig.step([], [], [], 1 / 60); // settle on the ground
      rig.cues.length = 0;
      rig.me.y += height;
      rig.me.vy = 0;
      rig.me.grounded = false;
      for (let i = 0; i < 180 && !rig.me.grounded; i++) rig.step([], [], [], 1 / 60);
      rig.step([], [], [], 1 / 60);
      expect(rig.me.grounded).toBe(true);
      return rig.cues;
    };
    expect(fall(0.05).some((c) => c.startsWith('land'))).toBe(false);
    const big = fall(3);
    expect(big.filter((c) => c.startsWith('land')).length).toBe(1);
  });
});

// ------------------------------------------------------------- Game wiring

function stubPad() {
  const actuator = { playEffect: vi.fn(() => Promise.resolve('complete')) };
  const pad = { id: 'DualSense Wireless Controller', index: 0, connected: true, axes: [0, 0, 0, 0], vibrationActuator: actuator,
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  vi.stubGlobal('navigator', { maxTouchPoints: 0, getGamepads: () => [pad] });
  return { pad, actuator };
}

describe('Game haptics wiring', () => {
  it('nearby puzzle events rumble only for an active controller, and the setting turns it off', () => {
    const { actuator } = stubPad();
    const game = new Game({ online: false, name: 'feel', bots: 0, initialController: 'playstation' });
    const me = game.me!;
    expect(game.input.mode).toBe('gamepad');
    game.sim.sfx('buzz', { x: me.x + 1, y: me.y, z: me.z });
    game.endFrame(0.016, 0.016);
    expect(actuator.playEffect).toHaveBeenCalledTimes(1);
    expect(actuator.playEffect.mock.calls[0][1]).toMatchObject({ duration: 110 });

    // Far away, or caused by someone else: no rumble.
    game.sim.sfx('success', { x: me.x + 200, y: me.y, z: me.z });
    game.sim.sfx('place', { x: me.x, y: me.y, z: me.z }, 'someone-else');
    game.endFrame(0.5, 0.5);
    expect(actuator.playEffect).toHaveBeenCalledTimes(1);

    game.setLook({ vibration: false });
    expect(game.haptics.enabled).toBe(false);
    game.sim.sfx('buzz', { x: me.x, y: me.y, z: me.z }, me.id);
    game.endFrame(0.5, 0.5);
    expect(actuator.playEffect).toHaveBeenCalledTimes(1);
    game.setLook({ vibration: true });
    expect(game.haptics.enabled).toBe(true);
  });

  it('keyboard players never feel puzzle events', () => {
    const { actuator } = stubPad();
    const game = new Game({ online: false, name: 'feel', bots: 0 });
    expect(game.input.mode).toBe('kbm');
    game.sim.sfx('buzz', { x: game.me!.x, y: 0, z: game.me!.z });
    game.endFrame(0.016, 0.016);
    expect(actuator.playEffect).not.toHaveBeenCalled();
  });

  it('the controller mic toast follows the real transition', () => {
    stubPad();
    const game = new Game({ online: true, name: 'crew', bots: 0 });
    const toasts = () => game.hud.toasts.map((t) => t.text);
    game.toggleMicWithToast();
    expect(toasts()).toEqual(['Microphone unavailable in this session']);
    const toggle = vi.fn();
    game.toggleMicrophone = toggle;
    game.toggleMicWithToast(); // still connecting: App would ignore it
    expect(toggle).not.toHaveBeenCalled();
    expect(toasts().at(-1)).toBe('Mic waits for the crew connection');
    game.setHud({ status: 'Online' });
    game.toggleMicWithToast();
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(toasts().at(-1)).toBe('Mic starting…');
    game.setVoiceState(false, true); // permission prompt pending
    expect(toasts().at(-1)).toBe('Mic starting…');
    game.setVoiceState(true, false);
    expect(toasts().at(-1)).toBe('Mic on');
    game.toggleMicWithToast();
    expect(toasts().at(-1)).toBe('Mic off');
    game.setVoiceState(false, false);
    game.toggleMicWithToast();
    game.setVoiceState(false, true);
    game.toggleMicWithToast();
    expect(toasts().at(-1)).toBe('Mic start cancelled');
    game.setVoiceState(false, false);
    expect(toasts().at(-1)).toBe('Mic start cancelled'); // no stale "Mic on"
  });

  it('a failed microphone start shows no false "Mic on"', () => {
    stubPad();
    const game = new Game({ online: true, name: 'crew', bots: 0 });
    game.toggleMicrophone = () => {};
    game.setHud({ status: 'Online' });
    game.toggleMicWithToast();
    game.setVoiceState(false, true);
    game.setVoiceState(false, false);
    expect(game.hud.toasts.map((t) => t.text)).toEqual(['Mic starting…']);
  });
});

// ------------------------------------------------------------- Menus

describe('settings and quick menu wiring', () => {
  const base = { disconnected: false, crewSave: true, exploration: false, online: true, voiceBusy: false };

  it('deadzone slider and vibration toggle sit right below Controller look', () => {
    const keys = settingsRows(base).map((r) => r.key);
    const i = keys.indexOf('controller');
    expect(keys.slice(i, i + 4)).toEqual(['controller', 'controllerDeadzone', 'vibration', 'touch']);
    const offline = settingsRows({ ...base, online: false }).map((r) => r.key);
    expect(offline).toContain('controllerDeadzone');
    expect(offline).not.toContain('invite');
    expect(settingsRows({ ...base, disconnected: true }).map((r) => r.key)).toEqual(['resume', 'leave', 'notes']);
  });

  it('deadzone reads out as a percentage from the sparse setting', () => {
    expect(sliderValue(DEFAULT_LOOK, 'controllerDeadzone')).toBe(0.12);
    expect(sliderReadout('controllerDeadzone', sliderValue({ ...DEFAULT_LOOK, controllerDeadzone: 0.2 }, 'controllerDeadzone'))).toBe('20%');
    expect(sliderReadout('controllerDeadzone', 0.06)).toBe('6%');
    expect(sliderReadout('fov', 64)).toBe('64°');
    expect(sliderReadout('mouse', 1)).toBe('1.00×');
  });

  it('the quick menu offers invite and map only when they can work', () => {
    const labels = (o: Partial<Parameters<typeof controllerMenuButtons>[0]>) =>
      controllerMenuButtons({ online: true, hasVoice: true, voiceOn: false, voiceBusy: false, canInvite: true, canMap: false, ...o }).map((b) => b.label);
    expect(labels({})).toEqual(['Resume', 'Controls', 'Settings', 'Enable microphone', 'Copy crew invite', 'Leave to title']);
    expect(labels({ canInvite: false })).not.toContain('Copy crew invite');
    expect(labels({ online: false, hasVoice: false })).toEqual(['Resume', 'Controls', 'Settings', 'Leave to title']);
    expect(labels({ canMap: true })).toContain('Map');
    expect(labels({ voiceBusy: true })).toContain('Cancel microphone');
    expect(labels({ voiceOn: true })).toContain('Turn mic off');
  });

  it('invite feedback reports the clipboard result without guessing', () => {
    expect(inviteFeedback(false, 'Copied. Send this link to your crew.')).toBeNull();
    expect(inviteFeedback(true, '')).toBe('Copying invite…');
    expect(inviteFeedback(true, 'Copied. Send this link to your crew.')).toBe('Invite copied!');
    expect(inviteFeedback(true, 'Select and copy the invite below.')).toBe('Copy the invite from Settings');
  });

  it('the quick reference lists mic toggle (PlayStation, online) and radio chords', () => {
    const ps = Object.fromEntries(controllerReference('playstation', true));
    expect(ps['Mic toggle']).toBe('△');
    expect(ps['Radio talk / ch']).toBe('Options + △ / □');
    expect(ps['Jump']).toBe('✕');
    expect(Object.fromEntries(controllerReference('playstation', false))['Mic toggle']).toBeUndefined();
    const xbox = Object.fromEntries(controllerReference('generic', true));
    expect(xbox['Mic toggle']).toBeUndefined();
    expect(xbox['Radio talk / ch']).toBe('Menu + Y / X');
  });
});
