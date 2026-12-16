/**
 * Pure, DOM-free look settings (unit tested): per-device sensitivity multipliers, invert X / Y, the
 * vertical field of view, the right-stick dead zone and controller vibration, validated before they
 * reach InputManager / CameraRig / Haptics and persisted per browser.
 *
 * The two controller fields are stored sparsely: a sanitized record only carries them when they
 * differ from the default, so older saves (and the shape older code and tests expect) stay unchanged.
 * Read them through `lookDeadzone` / `lookVibration`, never directly.
 */

export const LOOK_DEVICES = ['mouse', 'trackpad', 'controller', 'touch'] as const;
export type LookDevice = (typeof LOOK_DEVICES)[number];

export type LookSettings = Record<LookDevice, number> & {
  invertX: boolean;
  invertY: boolean;
  fov: number;
  /** Right-stick radial dead zone (0..1 of full deflection). Absent = DEADZONE_RANGE.default. */
  controllerDeadzone?: number;
  /** Controller rumble. Absent = on. */
  vibration?: boolean;
};

/** Multipliers on the tuned base rates; 1 = the shipped feel. */
export const LOOK_RANGE = { min: 0.25, max: 3, step: 0.05 } as const;

/** Vertical field of view in degrees. Big Walk ships near 60°; a little wider reads better on laptops. */
export const FOV_RANGE = { min: 50, max: 90, step: 2, default: 64 } as const;

/** Right-stick dead zone. 0.12 is the shipped value; worn sticks drift and want more. */
export const DEADZONE_RANGE = { min: 0.06, max: 0.28, step: 0.02, default: 0.12 } as const;

export const DEFAULT_VIBRATION = true;

export const DEFAULT_LOOK: Readonly<LookSettings> = Object.freeze({ mouse: 1, trackpad: 1, controller: 1, touch: 1, invertX: false, invertY: false, fov: FOV_RANGE.default });

/** Every field spelled out. Use this to reset, because a patch without a key keeps the old value. */
export const RESET_LOOK: Readonly<Required<LookSettings>> = Object.freeze({
  ...DEFAULT_LOOK,
  controllerDeadzone: DEADZONE_RANGE.default,
  vibration: DEFAULT_VIBRATION,
});

/** Effective right-stick dead zone of a settings record. */
export const lookDeadzone = (s: Pick<LookSettings, 'controllerDeadzone'>): number => s.controllerDeadzone ?? DEADZONE_RANGE.default;

/** Effective controller vibration of a settings record. */
export const lookVibration = (s: Pick<LookSettings, 'vibration'>): boolean => s.vibration ?? DEFAULT_VIBRATION;

/** Radians per pixel (mouse, trackpad, touch) and radians per second at full stick deflection. */
export const BASE_SENSITIVITY = Object.freeze({ mouse: 0.0022, stick: 2.8, touch: 0.006, trackpad: 0.0035 });

export const LOOK_STORAGE_KEY = 'bigwalk:look-settings';
const VERSION = 1;

export const clampLook = (v: number): number => {
  const snapped = Math.round(Math.min(LOOK_RANGE.max, Math.max(LOOK_RANGE.min, v)) / LOOK_RANGE.step) * LOOK_RANGE.step;
  return Number(snapped.toFixed(2));
};

export const clampFov = (v: number): number =>
  Math.round((Math.min(FOV_RANGE.max, Math.max(FOV_RANGE.min, v)) - FOV_RANGE.min) / FOV_RANGE.step) * FOV_RANGE.step + FOV_RANGE.min;

export const clampDeadzone = (v: number): number => {
  if (!Number.isFinite(v)) return DEADZONE_RANGE.default;
  const c = Math.min(DEADZONE_RANGE.max, Math.max(DEADZONE_RANGE.min, v));
  return Number((Math.round((c - DEADZONE_RANGE.min) / DEADZONE_RANGE.step) * DEADZONE_RANGE.step + DEADZONE_RANGE.min).toFixed(2));
};

/** One dead-zone slider step, always on the grid and inside the range. */
export function stepDeadzone(value: number, dir: -1 | 1): number {
  return clampDeadzone(value + dir * DEADZONE_RANGE.step);
}

/** One field-of-view slider step, always on the grid and inside the range. */
export function stepFov(value: number, dir: -1 | 1): number {
  return clampFov(value + dir * FOV_RANGE.step);
}

/** Keeps only well-formed values; anything missing or corrupt falls back to its default. */
export function sanitizeLook(raw: unknown): LookSettings {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out: LookSettings = { ...DEFAULT_LOOK };
  for (const d of LOOK_DEVICES) {
    const v = src[d];
    if (typeof v === 'number' && Number.isFinite(v)) out[d] = clampLook(v);
  }
  out.invertX = src.invertX === true;
  out.invertY = src.invertY === true;
  if (typeof src.fov === 'number' && Number.isFinite(src.fov)) out.fov = clampFov(src.fov);
  // Sparse: only non-default controller values are carried (see the module note).
  if (typeof src.controllerDeadzone === 'number' && Number.isFinite(src.controllerDeadzone)) {
    const dz = clampDeadzone(src.controllerDeadzone);
    if (dz !== DEADZONE_RANGE.default) out.controllerDeadzone = dz;
  }
  if (src.vibration === false) out.vibration = false;
  return out;
}

/** One slider step in either direction, always landing on the grid and inside the range. */
export function stepLook(value: number, dir: -1 | 1): number {
  return clampLook(value + dir * LOOK_RANGE.step);
}

export function sameLook(a: LookSettings, b: LookSettings): boolean {
  return (
    LOOK_DEVICES.every((d) => a[d] === b[d]) &&
    a.invertX === b.invertX &&
    a.invertY === b.invertY &&
    a.fov === b.fov &&
    lookDeadzone(a) === lookDeadzone(b) &&
    lookVibration(a) === lookVibration(b)
  );
}

type ReadStore = Pick<Storage, 'getItem'>;
type WriteStore = Pick<Storage, 'setItem' | 'removeItem'>;

export function loadLook(storage: ReadStore | null | undefined): LookSettings {
  try {
    const text = storage?.getItem(LOOK_STORAGE_KEY);
    return text ? sanitizeLook(JSON.parse(text)) : { ...DEFAULT_LOOK };
  } catch {
    return { ...DEFAULT_LOOK };
  }
}

/** Defaults are stored as "nothing", so a reset leaves no stale record behind. Returns false when storage is blocked. */
export function saveLook(storage: WriteStore | null | undefined, s: LookSettings): boolean {
  if (!storage) return false;
  try {
    const clean = sanitizeLook(s);
    if (sameLook(clean, DEFAULT_LOOK)) storage.removeItem(LOOK_STORAGE_KEY);
    else storage.setItem(LOOK_STORAGE_KEY, JSON.stringify({ v: VERSION, ...clean }));
    return true;
  } catch {
    return false;
  }
}

/** Effective InputManager.sensitivity for a set of multipliers. */
export function sensitivityFor(s: LookSettings): { mouse: number; stick: number; touch: number; trackpad: number } {
  return {
    mouse: BASE_SENSITIVITY.mouse * s.mouse,
    trackpad: BASE_SENSITIVITY.trackpad * s.trackpad,
    stick: BASE_SENSITIVITY.stick * s.controller,
    touch: BASE_SENSITIVITY.touch * s.touch,
  };
}

/** Browser storage when it is available; null in private modes or sandboxes that block it. */
export function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
