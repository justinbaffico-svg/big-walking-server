import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { applyProps } from '@react-three/fiber';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { GLOW_PRIORITY, LampLight, LightSlots, RAMP_SECONDS, lampScore, selectLamps, type LampSlot } from '../src/fx/LightPool';

const EYE = new THREE.Vector3();

/** A lit lamp at (x, 0, z) under `parent`; defaults to a CagedBulb's 7 m range. */
function lamp(parent: THREE.Object3D, x: number, z: number, fields: Partial<Pick<LampLight, 'intensity' | 'distance' | 'decay' | 'priority'>> = {}) {
  const l = Object.assign(new LampLight(), { intensity: 3, distance: 7 }, fields);
  l.position.set(x, 0, z);
  parent.add(l);
  return l;
}

const empty = (k: number): LampSlot[] => Array.from({ length: k }, () => ({ lamp: null, fade: 0 }));
const shown = (slots: LampSlot[]) => slots.map((s) => s.lamp);
function realLights(scene: THREE.Scene) {
  const out: THREE.Light[] = [];
  scene.traverse((o) => void ((o as THREE.Light).isLight && out.push(o as THREE.Light)));
  return out;
}

describe('LampLight', () => {
  it('is light-shaped but never a THREE.Light, so the renderer never counts it', () => {
    const l = new LampLight();
    const point = new THREE.PointLight();
    expect((l as unknown as THREE.Light).isLight).toBeFalsy();
    expect(l).not.toBeInstanceOf(THREE.Light);
    expect(l).toBeInstanceOf(THREE.Object3D);
    expect(l.isLampLight).toBe(true);
    expect(l.type).toBe('LampLight');
    // Same defaults as a PointLight (a `<pointLight>` without an intensity prop shines at 1); priority 1.
    expect([l.intensity, l.distance, l.decay, l.priority]).toEqual([point.intensity, point.distance, point.decay, 1]);
    expect(l.color.equals(point.color)).toBe(true);
    const scene = new THREE.Scene();
    for (let i = 0; i < 54; i++) lamp(scene, i, 0);
    expect(realLights(scene)).toHaveLength(0);
  });

  it('takes every <pointLight> usage: JSX props applied by R3F and ref writes from useFrame', () => {
    const cases: Record<string, unknown>[] = [
      { position: [0, 3, 1.4], distance: 14, decay: 1.6, intensity: 9, castShadow: false }, // PegboardHut
      { position: [0, 1.2, 0], color: '#ff9a4a', distance: 22, decay: 1.7 }, // hub fire: no intensity prop
      { intensity: 0, distance: 5, decay: 2, color: '#fff2a0' }, // TwoCliffRooms: moved in useFrame
      { color: new THREE.Color('#c8ffbf'), position: new THREE.Vector3(0, 4.2, -0.5), intensity: 2 },
      { color: 0x3dff6b, position: 2 },
    ];
    for (const props of cases) {
      const l = new LampLight();
      const p = new THREE.PointLight();
      applyProps(l, props);
      applyProps(p, props);
      expect(l.position.toArray()).toEqual(p.position.toArray());
      expect(l.color.toArray()).toEqual(p.color.toArray());
      expect([l.intensity, l.distance, l.decay]).toEqual([p.intensity, p.distance, p.decay]);
    }
    const l = new LampLight();
    applyProps(l, { priority: 4 });
    expect(l.priority).toBe(4);
    l.intensity = 3;
    l.color.set('#3dff6b');
    expect(l.color.getHexString()).toBe('3dff6b');
    l.color.copy(new THREE.Color('#ff3424'));
    expect(l.color.getHexString()).toBe('ff3424');
    l.position.set(1, 2, 3);
    expect(l.getWorldPosition(new THREE.Vector3()).toArray()).toEqual([1, 2, 3]);
  });
});

describe('lamp selection', () => {
  it('ranks by camera distance over range, so a long-range lamp can beat a nearer short one', () => {
    const scene = new THREE.Scene();
    const a = lamp(scene, 0, -5); // 5/7 = 0.71
    const b = lamp(scene, 10, 0, { distance: 22 }); // 10/22 = 0.45
    const c = lamp(scene, 0, 2); // 2/7 = 0.29
    const d = lamp(scene, -6, 0); // 6/7 = 0.86
    expect(lampScore(a, EYE)).toBeCloseTo(5 / 7);
    expect(lampScore(b, EYE)).toBeCloseTo(10 / 22);
    expect(shown(selectLamps(empty(2), [a, b, c, d], EYE, 0))).toEqual([c, b]);
    expect(shown(selectLamps(empty(3), [d, c, b, a], EYE, 0))).toEqual([c, b, a]);
    // Exact ties keep registration order.
    const twin = lamp(scene, 0, 2);
    expect(shown(selectLamps(empty(1), [c, twin], EYE, 0))).toEqual([c]);
    expect(shown(selectLamps(empty(1), [twin, c], EYE, 0))).toEqual([twin]);
  });

  it('never gives a slot to dark, hidden, out-of-range or unmounted lamps, even with free slots', () => {
    const scene = new THREE.Scene();
    const room = new THREE.Group();
    scene.add(room);
    const off = lamp(scene, 0, -1, { intensity: 0 });
    const nan = lamp(scene, 0, -1, { intensity: NaN });
    const hidden = lamp(scene, 0, -1);
    hidden.visible = false;
    const inRoom = lamp(room, 0, -1);
    const edge = lamp(scene, 36.9, 0); // 36.9 < 7 + 30
    const beyond = lamp(scene, 37, 0);
    const unlimited = lamp(scene, 500, 0, { distance: 0 });
    const loose = lamp(new THREE.Group(), 0, -1); // not in any scene
    const all = [off, nan, hidden, inRoom, edge, beyond, unlimited, loose];
    room.visible = false;
    for (const l of [off, nan, hidden, inRoom, beyond, loose]) expect(lampScore(l, EYE)).toBe(Infinity);
    expect(lampScore(unlimited, EYE)).toBeCloseTo(500);
    expect(shown(selectLamps(empty(4), all, EYE, 0))).toEqual([edge, unlimited, null, null]);
    room.visible = true;
    expect(shown(selectLamps(empty(4), all, EYE, 0))).toEqual([inRoom, edge, unlimited, null]);
  });

  it('lets priority pull a far, long-range flare ahead of a nearby bulb', () => {
    const scene = new THREE.Scene();
    const bulb = lamp(scene, 0, -3); // 3/7 = 0.43
    const flare = lamp(scene, 0, 0, { intensity: 60, distance: 120 });
    flare.position.set(0, 60, -80); // 100 m away: 100/120 = 0.83
    expect(shown(selectLamps(empty(1), [bulb, flare], EYE, 0))).toEqual([bulb]);
    flare.priority = 4; // 0.21
    expect(lampScore(flare, EYE)).toBeCloseTo(100 / 120 / 4);
    expect(shown(selectLamps(empty(1), [bulb, flare], EYE, 0))).toEqual([flare]);
  });

  it('keeps incumbents in their own slot unless a newcomer beats them by more than 15%', () => {
    const scene = new THREE.Scene();
    const a = lamp(scene, 0, -2); // 0.29
    const b = lamp(scene, 0, -4); // 0.57
    const c = lamp(scene, 0, -6); // 0.86
    const lamps = [c, b, a];
    const slots = selectLamps(empty(2), lamps, EYE, 1 / 60);
    expect(shown(slots)).toEqual([a, b]);
    // c beats b's raw score (0.514 < 0.571) but not its incumbent score (0.571 * 0.85 = 0.486).
    c.position.set(0, 0, -3.6);
    expect(shown(selectLamps(slots, lamps, EYE, 1 / 60))).toEqual([a, b]);
    // 0.457 < 0.486: c takes b's slot and a stays where it is.
    c.position.set(0, 0, -3.2);
    expect(shown(selectLamps(slots, lamps, EYE, 1 / 60))).toEqual([a, c]);
    // Incumbents swapping rank never trade slots.
    a.position.set(0, 0, -3.5);
    c.position.set(0, 0, -1);
    for (let f = 0; f < 10; f++) expect(shown(selectLamps(slots, lamps, EYE, 1 / 60))).toEqual([a, c]);
    expect(slots).toHaveLength(2);
  });
});

describe('light pool', () => {
  it('keeps exactly K real lights at the scene root whatever the lamps do', () => {
    const scene = new THREE.Scene();
    const room = new THREE.Group();
    scene.add(room);
    const lamps = Array.from({ length: 16 }, (_, i) => lamp(i % 2 ? room : scene, (i % 4) * 6 - 9, Math.floor(i / 4) * 6 - 9));
    const pool = new LightSlots(4, lamps);
    const undo = pool.attach(scene);
    const camera = new THREE.PerspectiveCamera();
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let f = 0; f < 400; f++) {
      for (const l of lamps) {
        if (rnd() < 0.1) l.intensity = rnd() < 0.4 ? 0 : 1 + rnd() * 8;
        if (rnd() < 0.02) l.visible = !l.visible;
      }
      if (rnd() < 0.03) room.visible = !room.visible;
      camera.position.set(rnd() * 90 - 45, 1.7, rnd() * 90 - 45);
      pool.update(camera, rnd() * 0.05);
      const real = realLights(scene);
      expect(real).toHaveLength(4);
      expect(pool.slots).toHaveLength(4);
      const assigned: LampLight[] = [];
      pool.lights.forEach((light, i) => {
        expect(real).toContain(light);
        expect([light.parent, light.visible, light.castShadow]).toEqual([scene, true, false]);
        const l = pool.slots[i].lamp;
        if (!l) return expect(light.intensity).toBe(0);
        assigned.push(l);
        expect(lampScore(l, camera.position)).toBeLessThan(Infinity);
        expect(light.intensity).toBeLessThanOrEqual(l.intensity);
      });
      expect(new Set(assigned).size).toBe(assigned.length);
      // With a slot to spare, every eligible lamp is shown.
      if (assigned.length < 4) for (const l of lamps) if (lampScore(l, camera.position) < Infinity) expect(assigned).toContain(l);
    }
    undo();
    expect(realLights(scene)).toHaveLength(0);
  });

  it('copies the world position, colour, range and decay of the chosen lamp', () => {
    const scene = new THREE.Scene();
    const anchor = new THREE.Group();
    anchor.position.set(10, 2, -112);
    anchor.rotation.y = 1.352;
    const group = new THREE.Group();
    group.position.set(1, 1, 0);
    group.scale.setScalar(1.4);
    anchor.add(group);
    scene.add(anchor);
    const l = lamp(group, 0.5, 0, { intensity: 6, distance: 8, decay: 1.8 });
    l.color.set('#ffd890');
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(10, 2, -110);
    const pool = new LightSlots(2, [l]);
    pool.update(camera, 0);
    const light = pool.lights[0];
    const world = l.getWorldPosition(new THREE.Vector3());
    expect(light.position.distanceTo(world)).toBeLessThan(1e-9);
    // The scene's matrices are already updated by the time the pool runs, so the light refreshes its own.
    expect(new THREE.Vector3().setFromMatrixPosition(light.matrixWorld).distanceTo(world)).toBeLessThan(1e-9);
    expect(light.color.equals(l.color)).toBe(true);
    expect([light.intensity, light.distance, light.decay]).toEqual([6, 8, 1.8]);
    expect(pool.lights[1].intensity).toBe(0);
  });

  it('fades a newcomer in over ~0.1 s only when it displaces a lamp that is still shining', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const far = lamp(scene, 0, -5); // 0.71
    const near = lamp(scene, 0, -1, { intensity: 0 }); // 0.14 once lit
    near.color.set('#ff2a1a');
    const pool = new LightSlots(1, [far, near]);
    const light = pool.lights[0];
    const dt = 0.02;
    pool.update(camera, dt);
    expect(pool.slots[0]).toEqual({ lamp: far, fade: 1 }); // an empty slot switches at once
    expect(light.intensity).toBe(3);
    near.intensity = 2;
    pool.update(camera, dt);
    expect(pool.slots[0].lamp).toBe(near);
    expect(light.intensity).toBeCloseTo(2 * (dt / RAMP_SECONDS));
    expect(light.position.toArray()).toEqual([0, 0, -1]);
    expect(light.color.equals(near.color)).toBe(true);
    let t = dt;
    let before = light.intensity;
    while (pool.slots[0].fade < 1) {
      pool.update(camera, dt);
      t += dt;
      expect(light.intensity).toBeGreaterThan(before);
      expect(light.intensity).toBeLessThanOrEqual(2);
      before = light.intensity;
    }
    expect(t).toBeGreaterThanOrEqual(RAMP_SECONDS - 1e-9);
    expect(t).toBeLessThanOrEqual(RAMP_SECONDS + dt + 1e-9);
    expect(light.intensity).toBe(2);
    near.intensity = 1.25; // the output follows the lamp's own flicker
    pool.update(camera, dt);
    expect(light.intensity).toBe(1.25);
    near.intensity = 0; // near goes dark: far takes the slot back instantly
    pool.update(camera, dt);
    expect(pool.slots[0]).toEqual({ lamp: far, fade: 1 });
    expect(light.intensity).toBe(3);
    expect(light.position.toArray()).toEqual([0, 0, -5]);
  });

  it('lets a lamp that just lit take a free slot in the same frame (0.14 s signal flash)', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const panel = lamp(scene, 2, -2);
    const signal = lamp(scene, -2, -3, { intensity: 0 });
    signal.color.set('#ff2a1a');
    const pool = new LightSlots(2, [panel, signal]);
    pool.update(camera, 1 / 60);
    expect(shown(pool.slots)).toEqual([panel, null]);
    signal.intensity = 3;
    pool.update(camera, 1 / 60);
    expect(shown(pool.slots)).toEqual([panel, signal]);
    expect(pool.lights[1].intensity).toBe(3);
    expect(pool.lights[1].color.equals(signal.color)).toBe(true);
    signal.intensity = 0;
    pool.update(camera, 1 / 60);
    expect(shown(pool.slots)).toEqual([panel, null]);
    expect(pool.lights.map((l) => l.intensity)).toEqual([3, 0]);
  });

  it('updates from scene.onBeforeRender after the previous handler and unhooks cleanly (StrictMode-safe)', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const bulb = lamp(scene, 0, -2);
    const pool = new LightSlots(4, [bulb]);
    const seen: number[] = [];
    const original = vi.fn(() => void seen.push(pool.lights[0].intensity));
    scene.onBeforeRender = original;
    // three calls it as scene.onBeforeRender(renderer, scene, camera, renderTarget) inside gl.render.
    const render = () => (scene.onBeforeRender as (...args: unknown[]) => void)(null, scene, camera, null);
    // StrictMode: mount, unmount, mount.
    pool.attach(scene)();
    expect(scene.onBeforeRender).toBe(original);
    const undo = pool.attach(scene);
    expect(realLights(scene)).toHaveLength(4);
    render();
    expect(original).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([0]); // the previous handler ran first
    expect(pool.lights[0].intensity).toBe(3);
    // A handler chained on top of ours keeps working after we unmount; ours just passes through.
    const ours = scene.onBeforeRender;
    const outer = vi.fn((...args: Parameters<THREE.Object3D['onBeforeRender']>) => ours.apply(scene, args));
    scene.onBeforeRender = outer;
    undo();
    expect(scene.onBeforeRender).toBe(outer);
    expect(realLights(scene)).toHaveLength(0);
    bulb.intensity = 9;
    render();
    expect(original).toHaveBeenCalledTimes(2);
    expect(pool.lights[0].intensity).toBe(3);
    // Unhooking with nothing on top restores the previous handler exactly.
    scene.onBeforeRender = original;
    const undo2 = pool.attach(scene);
    expect(scene.onBeforeRender).not.toBe(original);
    undo2();
    expect(scene.onBeforeRender).toBe(original);
  });
});

describe('indicator glows on a phone (two slots)', () => {
  // p19 as mounted (MirrorRooms): the signal bulb (1.4 scale) and the verdict bulb register before the two room lamps.
  function p19() {
    const scene = new THREE.Scene();
    const anchor = new THREE.Group();
    anchor.position.set(96, 4.2, -118);
    scene.add(anchor);
    const add = (p: [number, number, number], fields: Partial<Pick<LampLight, 'intensity' | 'distance' | 'decay' | 'priority'>>, scale = 1) => {
      const g = new THREE.Group();
      g.position.set(...p);
      g.scale.setScalar(scale);
      anchor.add(g);
      return lamp(g, 0, 0, fields);
    };
    const signal = add([-0.3, 3.05, 0.6], { intensity: 0, distance: 7, decay: 2, priority: GLOW_PRIORITY }, 1.4);
    const verdict = add([-5.72, 3.17, 0], { intensity: 0, distance: 7, decay: 2, priority: GLOW_PRIORITY });
    const rooms = [add([-3, 3.2, 0], { intensity: 8, distance: 9, decay: 1.6 }), add([3, 3.2, 0], { intensity: 8, distance: 9, decay: 1.6 })];
    return { anchor, signal, verdict, rooms, lamps: [signal, verdict, ...rooms] };
  }

  it('a flashing signal bulb never takes a room light\'s slot anywhere in either room', () => {
    let checked = 0;
    for (let x = -5.7; x <= 5.71; x += 0.3)
      for (let z = -4.2; z <= 4.21; z += 0.3) {
        const { anchor, signal, rooms, lamps } = p19();
        const pool = new LightSlots(2, lamps);
        const camera = new THREE.PerspectiveCamera();
        camera.position.set(anchor.position.x + x, anchor.position.y + 1.98, anchor.position.z + z);
        camera.updateMatrixWorld(true);
        for (let f = 0; f < 5; f++) pool.update(camera, 1 / 60);
        const held = rooms.filter((r) => pool.slots.some((s) => s.lamp === r));
        signal.intensity = 3; // the 0.14 s flash
        for (let f = 0; f < 8; f++) {
          pool.update(camera, 1 / 60);
          for (const r of held) expect(pool.slots.some((s) => s.lamp === r), `room lamp lost at (${x.toFixed(1)}, ${z.toFixed(1)})`).toBe(true);
        }
        checked++;
      }
    expect(checked).toBeGreaterThan(1000);
  });

  it('a glow still takes a free slot at once, so desktop rooms keep their red flash', () => {
    const { anchor, signal, lamps } = p19();
    const pool = new LightSlots(4, lamps);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(anchor.position.x + 1.8, anchor.position.y + 1.98, anchor.position.z + 0.6);
    camera.updateMatrixWorld(true);
    pool.update(camera, 1 / 60);
    signal.intensity = 3;
    pool.update(camera, 1 / 60);
    expect(pool.slots.find((s) => s.lamp === signal)?.fade).toBe(1);
  });
});

describe('real point lights', () => {
  it('only the pool creates them; every other light is a pooled <Lamp>', () => {
    // A stray real light changes the light count, recompiling every lit program, and is shaded on every pixel.
    const root = join(__dirname, '../src');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(p)) files.push(p);
      }
    };
    walk(root);
    for (const f of files) {
      if (f.endsWith(join('fx', 'LightPool.tsx'))) continue;
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/<(pointLight|spotLight)[\s/>]|new THREE\.(PointLight|SpotLight)\(/);
    }
  });
});
