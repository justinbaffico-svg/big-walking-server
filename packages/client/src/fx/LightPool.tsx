import { useThree, type ThreeElements } from '@react-three/fiber';
import { useLayoutEffect, useMemo, type Ref } from 'react';
import * as THREE from 'three';
import type { Game } from '../game/Game';

/**
 * Fixed-size light pool. three.js shades every real light on every lit pixel and recompiles every lit
 * program whenever the NUMBER of lights changes, so puzzle lights are LampLight markers and only K real
 * PointLights exist for the whole session. Each render they show the lamps that matter most to the camera.
 */

/** A lamp may hold a slot until the camera is this far beyond its range (its lit area is then >30 m away). */
const RANGE_MARGIN = 30;
/** Incumbents' scores are scaled by this so near-ties never flip a slot back and forth. */
const HYSTERESIS = 0.85;
/** Fade-in for a lamp that takes a slot over from another lamp that is still shining. */
export const RAMP_SECONDS = 0.1;
/**
 * Pool priority for indicator-bulb glows: their emissive bulbs already read, so with a phone's two slots a
 * bulb lighting up next to a room must never take the room light's slot (a gap of 2.5x+ is needed in p19).
 */
export const GLOW_PRIORITY = 1 / 3;

/**
 * A light-like marker the renderer never counts (not a THREE.Light). It has a PointLight's fields and
 * defaults, so puzzle code keeps writing `intensity`, `color.set/copy` and `position.set` as before.
 */
export class LampLight extends THREE.Object3D {
  readonly isLampLight = true;
  override readonly type = 'LampLight';
  color = new THREE.Color(0xffffff);
  intensity = 1;
  /** Range like PointLight.distance; 0 = unlimited. */
  distance = 0;
  decay = 2;
  /** Pool weight: a higher priority wins a slot from further away. */
  priority = 1;
}

const registry = new Set<LampLight>();

/** `<pointLight>`'s props (castShadow is accepted and ignored) plus an optional pool `priority`. */
export type LampProps = Pick<ThreeElements['pointLight'], 'position' | 'color' | 'intensity' | 'distance' | 'decay' | 'visible' | 'castShadow'> & {
  priority?: number;
  ref?: Ref<LampLight>;
};

/**
 * Drop-in for `<pointLight>`. R3F applies the props exactly as it would to a PointLight and sets the ref at
 * commit, before any useFrame runs; the lamp is registered with the pool while mounted.
 */
export function Lamp({ castShadow: _castShadow, ...props }: LampProps) {
  const lamp = useMemo(() => new LampLight(), []);
  useLayoutEffect(() => {
    registry.add(lamp);
    return () => void registry.delete(lamp);
  }, [lamp]);
  return <primitive object={lamp} {...props} />;
}

/** One real light's assignment: the lamp it shows and how far that lamp's fade-in has got (0..1). */
export interface LampSlot {
  lamp: LampLight | null;
  fade: number;
}

const lampAt = new THREE.Vector3();
const cameraAt = new THREE.Vector3();
const best: LampLight[] = [];
const bestScore: number[] = [];
const placed: boolean[] = [];
const held: boolean[] = [];
const shining: boolean[] = [];

/** Pool score seen from `eye` (lower wins), or Infinity when the lamp may not take a slot. */
export function lampScore(lamp: LampLight, eye: THREE.Vector3): number {
  if (!(lamp.intensity > 0)) return Infinity;
  // The lamp and every ancestor must be visible, up to a scene root (three skips hidden subtrees).
  let o: THREE.Object3D = lamp;
  while (o.visible && o.parent) o = o.parent;
  if (!o.visible || !(o as THREE.Scene).isScene) return Infinity;
  const d = lamp.getWorldPosition(lampAt).distanceTo(eye);
  if (lamp.distance > 0 && d >= lamp.distance + RANGE_MARGIN) return Infinity;
  return d / Math.max(lamp.distance, 1) / Math.max(lamp.priority, 1e-3);
}

/**
 * Picks this render's lamps (pure: reads the lamps, writes only `slots`). Eligible lamps rank by score
 * with incumbents x0.85; incumbents that make the cut keep their own slot and the best newcomers fill the
 * rest. A newcomer fades in over RAMP_SECONDS only when it displaces a lamp that is still shining; a dark
 * or empty slot switches at once, so a bulb that just lit (the 0.14 s one-way-mirror flash) shows at once.
 */
export function selectLamps(slots: LampSlot[], lamps: Iterable<LampLight>, eye: THREE.Vector3, dt: number): LampSlot[] {
  const k = slots.length;
  const step = dt > 0 ? dt / RAMP_SECONDS : 0;
  for (let j = 0; j < k; j++) held[j] = shining[j] = false;
  // Keep the k best scores in ascending order; ties keep registration order.
  let n = 0;
  for (const lamp of lamps) {
    let s = lampScore(lamp, eye);
    if (!(s < Infinity)) continue;
    for (let j = 0; j < k; j++)
      if (slots[j].lamp === lamp) {
        shining[j] = true;
        s *= HYSTERESIS;
        break;
      }
    if (n === k && !(s < bestScore[n - 1])) continue;
    let i = n < k ? n++ : n - 1;
    for (; i > 0 && bestScore[i - 1] > s; i--) {
      bestScore[i] = bestScore[i - 1];
      best[i] = best[i - 1];
    }
    bestScore[i] = s;
    best[i] = lamp;
  }
  // Incumbents that made the cut stay in their own slot (no shuffling).
  for (let i = 0; i < n; i++) {
    placed[i] = false;
    for (let j = 0; j < k; j++)
      if (slots[j].lamp === best[i]) {
        held[j] = placed[i] = true;
        break;
      }
  }
  // The best newcomers fill the other slots in order; whatever is left goes dark.
  let i = 0;
  for (let j = 0; j < k; j++) {
    const slot = slots[j];
    if (held[j]) {
      slot.fade = Math.min(1, slot.fade + step);
      continue;
    }
    while (i < n && placed[i]) i++;
    slot.lamp = i < n ? best[i++] : null;
    slot.fade = !slot.lamp ? 0 : shining[j] ? Math.min(1, step) : 1;
  }
  return slots;
}

/** The K real point lights (fixed for the session) and the lamp each one currently shows. */
export class LightSlots {
  readonly lights: THREE.PointLight[] = [];
  readonly slots: LampSlot[] = [];

  constructor(count: number, readonly lamps: Iterable<LampLight> = registry) {
    for (let i = 0; i < count; i++) {
      const light = new THREE.PointLight(0xffffff, 0);
      light.name = `light-pool-${i}`;
      light.castShadow = false;
      this.lights.push(light);
      this.slots.push({ lamp: null, fade: 0 });
    }
  }

  /** Picks lamps for `camera` and copies them into the real lights; run after every useFrame write. */
  update(camera: THREE.Camera, dt: number) {
    selectLamps(this.slots, this.lamps, camera.getWorldPosition(cameraAt), dt);
    for (let i = 0; i < this.lights.length; i++) {
      const light = this.lights[i];
      const { lamp, fade } = this.slots[i];
      if (lamp) {
        lamp.getWorldPosition(light.position);
        light.color.copy(lamp.color);
        light.distance = lamp.distance;
        light.decay = lamp.decay;
        light.intensity = lamp.intensity * fade;
      } else light.intensity = 0;
      // The scene's matrices were already updated for this render.
      light.updateMatrixWorld();
    }
  }

  /**
   * Adds the lights at the scene root (never under a group that could be hidden) and updates them from
   * scene.onBeforeRender, which three calls inside gl.render after every useFrame. Returns the undo.
   */
  attach(scene: THREE.Scene): () => void {
    for (const light of this.lights) scene.add(light);
    const prev = scene.onBeforeRender;
    let live = true;
    let last = -1;
    const hook: THREE.Object3D['onBeforeRender'] = (...args) => {
      prev.apply(scene, args);
      if (!live) return;
      const now = performance.now();
      this.update(args[2], last < 0 ? 0 : (now - last) / 1000);
      last = now;
    };
    scene.onBeforeRender = hook;
    return () => {
      live = false;
      // Unhook only if nothing chained after us; otherwise the dead hook just passes through.
      if (scene.onBeforeRender === hook) scene.onBeforeRender = prev;
      for (const light of this.lights) scene.remove(light);
    };
  }
}

/** Mount once inside the Canvas: 4 real lights on desktop, 2 on touch devices, for the whole session. */
export function LightPool({ game }: { game: Game }) {
  const scene = useThree((s) => s.scene);
  const pool = useMemo(() => new LightSlots(game.input.isTouchDevice ? 2 : 4), [game]);
  if (import.meta.env.DEV) Object.assign(window, { __lightPool: pool });
  useLayoutEffect(() => pool.attach(scene), [pool, scene]);
  return null;
}
