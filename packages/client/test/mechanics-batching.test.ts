import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement, Fragment, type ReactNode } from 'react';
import { advance, createRoot, extend, type RootState } from '@react-three/fiber';
import * as THREE from 'three';
import { createIslandSim, rotateY, type CounterEvaluator, type CutterChainState, type PlayerState, type SubmitEvaluator } from '@bigwalk/shared';
import type { Game } from '../src/game/Game';
import type { Pictogram } from '../src/util/pictograms';
import { MAT } from '../src/world/materials';
import { doorLayout, mechanicsButtons } from '../src/puzzles/craft';

/**
 * The shared puzzle machines live inside static batches: PuzzleMechanics' own per-site batches and the views' site
 * batches. Anything that moves, blinks or swaps must opt out with userData.noBatch, or the batch keeps drawing a
 * frozen copy of it. These tests mount the real machines headlessly, drive every motion for longer than
 * StaticBatch's 2 s development check (which warns once if a merged source moved, reappeared, was hidden or
 * changed) and require that no check fires, that batches really formed, and that every opted-out node really moves.
 */

// Plates and screens are painted on 2D canvases, some at import time; Node has no DOM, so each canvas is inert.
function fakeCanvas() {
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({} as Record<PropertyKey, unknown>, {
    get: (t, k) => (k in t ? t[k] : k === 'createLinearGradient' || k === 'createRadialGradient' ? () => gradient : k === 'measureText' ? () => ({ width: 0 }) : () => {}),
    set: (t, k, v) => ((t[k] = v), true),
  });
  return { width: 300, height: 150, style: {}, dataset: {}, getContext: () => ctx };
}

let mods: {
  mechanics: typeof import('../src/puzzles/Mechanics');
  common: typeof import('../src/puzzles/common');
  contraptions: typeof import('../src/puzzles/contraptions');
  authentic: typeof import('../src/puzzles/authentic');
  batch: typeof import('../src/world/StaticBatch');
};

beforeAll(async () => {
  vi.stubGlobal('document', { createElement: () => fakeCanvas() });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  extend(THREE as unknown as Parameters<typeof extend>[0]);
  mods = {
    mechanics: await import('../src/puzzles/Mechanics'),
    common: await import('../src/puzzles/common'),
    contraptions: await import('../src/puzzles/contraptions'),
    authentic: await import('../src/puzzles/authentic'),
    batch: await import('../src/world/StaticBatch'),
  };
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => vi.unstubAllGlobals());

let clock = 0;

/** A headless R3F root (stub renderer, manual 30 fps frames) that records what every opted-out node does. */
async function stage(children: ReactNode) {
  const canvas = { width: 800, height: 600, style: {}, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
  const gl = { render() {}, setSize() {}, setPixelRatio() {}, shadowMap: { enabled: false } } as unknown as THREE.WebGLRenderer;
  let state: RootState | null = null;
  const root = createRoot(canvas);
  await root.configure({ gl, frameloop: 'never', dpr: 1, size: { width: 800, height: 600, top: 0, left: 0 }, onCreated: (s) => void (state = s) });
  await act(async () => void root.render(children));
  const scene = state!.scene;
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const frame = () => act(() => advance((clock += 1 / 30), true, state!));
  const before = draws(scene);
  frame(); // every batch merges on its first frame
  const flagged: THREE.Object3D[] = [];
  scene.traverse((o) => void (o.userData.noBatch && o.name !== 'static-batch' && flagged.push(o)));
  const start = new Map(flagged.map((o) => [o, { pose: poseOf(o), visible: o.visible }]));
  const active = new Set<THREE.Object3D>();
  return {
    scene,
    root,
    before,
    flagged,
    /** Opted-out nodes that moved or changed visibility at some frame so far. */
    active,
    /** StaticBatch development warnings: a merged source that moved, reappeared, was hidden or changed. */
    stale: () => warn.mock.calls.map(([message]) => String(message)).filter((m) => m.startsWith('StaticBatch:')),
    /** Runs `seconds` of frames, calling `each(elapsed)` before every frame. */
    run(seconds: number, each: (elapsed: number) => void = () => {}) {
      for (let i = 1; i <= Math.round(seconds * 30); i++) {
        each(i / 30);
        frame();
        for (const o of flagged) {
          const s = start.get(o)!;
          if (o.visible !== s.visible || poseOf(o).some((v, k) => Math.abs(v - s.pose[k]) > 1e-9)) active.add(o);
        }
      }
    },
  };
}

const poseOf = (o: THREE.Object3D) => [...o.position.toArray(), ...o.quaternion.toArray(), ...o.scale.toArray()];

/** Main-pass draws: one per visible mesh. */
function draws(root: THREE.Object3D): number {
  let n = 0;
  root.traverseVisible((o) => void ((o as THREE.Mesh).isMesh && n++));
  return n;
}

/** Merged meshes directly under a named batch group. */
const merged = (scene: THREE.Object3D, name: string) => scene.getObjectByName(name)?.children.filter((c) => c.name === 'static-batch').length ?? -1;

/** Batch roots (anything holding merged meshes) that sit inside an opted-out, moving node: rigid sub-batches. */
function rigidBatches(scene: THREE.Object3D): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if (!o.children.some((c) => c.name === 'static-batch')) return;
    for (let p = o.parent; p; p = p.parent) if (p.userData.noBatch) return void out.push(o);
  });
  return out;
}

/** A pictogram face only repaints (map/emissive), so opting it out never shows up as motion. */
const repaintOnly = (o: THREE.Object3D) => !!((o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined)?.emissiveMap;

const player = (id: string, holding: string | null, x = 0, z = 0) => ({ id, holding, x, y: 0, z }) as PlayerState;

function stubGame() {
  const sim = createIslandSim({ scatter: false });
  const players = new Map<string, PlayerState>();
  const game = { sim: { puzzles: sim.puzzles, players, time: 0, interactable: (id: string) => sim.interactable(id) } } as unknown as Game;
  return { sim, players, game };
}

describe('shared machines inside static batches', () => {
  it('PuzzleMechanics batches each site and every door, turnstile, button, jar and cutter keeps moving', async () => {
    const { sim, players, game } = stubGame();
    const ids = [...sim.puzzles.keys()];
    const tree = () => createElement(Fragment, null, ids.map((id) => createElement(mods.mechanics.PuzzleMechanics, { key: id, game, id })));
    const s = await stage(tree());
    const after = draws(s.scene);
    expect(after).toBeLessThan(s.before * 0.55);

    // Sites with something to share merged it; the hub and the tower batch their jars apart from the cutter trail.
    for (const id of ['hub', 'red-tower', '01-blue-pegboard', '06-green-glass-triangles', '10-orange-barn', '12-seaside-elevator', '13-playground-kettles', '16-singing-booths', '17-golden-head-course', '18-turnstile-house', '19-one-way-mirror'])
      expect(merged(s.scene, `mechanics:${id}`), id).toBeGreaterThan(0);
    expect(merged(s.scene, 'mechanics:hub:jars')).toBeGreaterThan(0);
    expect(merged(s.scene, 'mechanics:red-tower:jars')).toBeGreaterThan(0);
    // The duplicate pedestals are gone: p14's Mechanics layer draws nothing at all now.
    expect(draws(s.scene.getObjectByName('mechanics:14-two-cliff-relay')!)).toBe(0);

    const runtimes = [...sim.puzzles.values()];
    const doors = runtimes.flatMap((rt) => rt.geom.doors ?? []);
    const turnstiles = runtimes.flatMap((rt) => rt.geom.turnstiles ?? []);
    const holds = runtimes.flatMap((rt) => mechanicsButtons(rt).map((b) => b.it));
    const cells = turnstiles.reduce((n, t) => n + Math.max(1, Math.round(doorLayout(t, 2.5).width / 2.3)), 0);
    const jarSites = ['hub', 'red-tower'].map((id) => sim.puzzles.get(id)!.state as { covers: boolean[]; chain: CutterChainState });
    const pots = jarSites.reduce((n, st) => n + st.covers.length, 0);
    const hoop = sim.puzzles.get('05-gourd-hoop-dunk')!.state as { scores: number; required: number };
    // Leaf, rotor and jar each merge their rigid parts inside the moving node.
    const rigid = rigidBatches(s.scene);
    expect(rigid).toHaveLength(doors.length + cells + pots);
    const rigidAt = new Map(rigid.map((o) => [o, o.matrixWorld.clone()]));

    // A walker crosses each turnstile slightly off its post, so the rotor turns.
    const walk = turnstiles.map((t, i) => {
      const L = doorLayout(t, 2.5);
      const id = `walker${i}`;
      players.set(id, player(id, null, t.x, t.z));
      return (f: number) => {
        const u = 0.3,
          v = -1.5 + 3 * f;
        const w = L.long === 'x' ? rotateY(u, v, t.yaw) : rotateY(-v, u, t.yaw);
        Object.assign(players.get(id)!, { x: t.x + w.x, z: t.z + w.z });
      };
    });
    // Everything opens: doors slide or drop, every button is held, jars rise, the key is milled stage by stage
    // (each wheel spins and sparks, each arrow flips) and the hoop scoreboard lights all 16.
    for (const d of doors) d.enabled = false;
    holds.forEach((it, i) => players.set(`holder${i}`, player(`holder${i}`, it.id)));
    s.run(2.5, (e) => {
      walk.forEach((step) => step(Math.min(1, e / 1.5)));
      for (const st of jarSites) {
        st.covers.fill(true);
        st.chain.stage = Math.min(5, Math.floor(e / 0.4));
        st.chain.millStart = 0;
      }
      hoop.required = hoop.scores = 16;
    });
    // The stub renderer skips three's matrix update, so refresh before comparing.
    const rigidMoved = new Set<THREE.Object3D>();
    const sampleRigid = () => {
      s.scene.updateMatrixWorld(true);
      for (const o of rigid) if (!o.matrixWorld.equals(rigidAt.get(o)!)) rigidMoved.add(o);
    };
    sampleRigid();
    // A re-render (a graphics change re-renders every view) hands the cables fresh endpoints: nothing may rebuild.
    await act(async () => void s.root.render(tree()));
    // ...and everything closes again.
    for (const d of doors) d.enabled = true;
    for (const id of [...players.keys()]) if (id.startsWith('holder')) players.delete(id);
    s.run(2.5, (e) => {
      walk.forEach((step) => step(Math.max(0, 1 - e / 1.5)));
      for (const st of jarSites) {
        st.covers.fill(false);
        st.chain.stage = 0;
        st.chain.millStart = null;
      }
      hoop.required = hoop.scores = 0;
    });
    sampleRigid();
    s.run(2.1); // one more development check once everything has settled

    expect(s.stale()).toEqual([]);
    // Each rigid batch (doors that start open only move as they close) travelled with its leaf, rotor or jar.
    expect(rigidMoved.size).toBe(rigid.length);
    // Every opted-out node really moves or blinks: leaves and beacons, rotors, caps, jars, cutter hinges, wheels and
    // sparks, score lights. Only the live pictogram faces (p01 door buttons, tri door button) just repaint.
    const quiet = s.flagged.filter((o) => !s.active.has(o));
    expect(quiet.every(repaintOnly)).toBe(true);
    expect(quiet).toHaveLength(3);
    expect(s.active.size).toBe(doors.length * 2 + cells + holds.length + pots + 10 * 3 + 16);
    await act(async () => void s.root.unmount());
  });

  it('the view kit merges its static frames while screens, flaps, clamps, buttons and plates stay live', async () => {
    const { players, game } = stubGame();
    const { SymbolScreen, EvaluationPanel, GourdClamp } = mods.contraptions;
    const { CounterConsole, DotPlate, HookRail, PressButton } = mods.authentic;
    const { Box, CagedBulb, GleanPoster, PictogramPlate } = mods.common;
    const evaluator: SubmitEvaluator = { phase: 'idle', slots: Array(5).fill('pending'), cursor: 0, nextAt: 0, answers: [] };
    const counter: CounterEvaluator = { value: 3, phase: 'idle', shown: 3, answer: 0, nextAt: 0 };
    const live = { symbol: null as number | null, shown: true, released: false, kind: 'doors-close' as Pictogram, glow: false, bulb: null as string | null };
    const at = (x: number, y = 1, z = 0) => ({ x, y, z });
    const button = (id: string, x: number) => ({ id, x, y: 1.3, z: 0.4 });
    const kit = createElement(
      mods.batch.StaticBatch,
      { name: 'kit' },
      createElement(SymbolScreen, { at: at(0), symbol: () => live.symbol }),
      createElement(SymbolScreen, { at: at(1), symbol: () => live.symbol }),
      createElement(SymbolScreen, { at: at(2), symbol: () => live.symbol, visible: () => live.shown }),
      createElement(EvaluationPanel, { at: at(0, 2.6, -2), state: () => evaluator }),
      createElement(EvaluationPanel, { at: at(5, 2.6, -2), state: () => evaluator, lamp: 'side' }),
      createElement(GourdClamp, { at: at(8), ground: 0, color: '#d8261c', released: () => live.released }),
      createElement(GourdClamp, { at: at(10), ground: 0, color: '#2fb24c', released: () => live.released }),
      createElement(CounterConsole, { at: at(12, 0), yaw: 0, counter: () => counter, plus: button('kit:plus', 12), minus: button('kit:minus', 12.4), submit: button('kit:submit', 12.8), game }),
      createElement(PictogramPlate, { kind: () => live.kind, glow: () => live.glow, position: [14, 1, 0] }),
      createElement(PictogramPlate, { kind: 'walkie-off', position: [15, 1, 0] }),
      createElement(DotPlate, { k: 2, position: [16, 1, 0] }),
      createElement(HookRail, { position: [0, 1.5, 3], length: 4.6, hooks: [-2, -1, 0, 1, 2] }),
      createElement(CagedBulb, { position: [18, 2, 0], color: () => live.bulb, light: true }),
      createElement(CagedBulb, { position: [19, 2, 0], color: () => live.bulb }),
      createElement(PressButton, { game, id: 'p11:start', yaw: 0 }),
      createElement(PressButton, { game, id: 'p16:door:hall', yaw: 0, pictogram: () => live.kind }),
      createElement(GleanPoster, { variant: 0, position: [20, 2, 0] }),
      createElement(Box, { size: [1, 1, 1], position: [22, 0.5, 0], material: MAT.iron }),
      createElement(Box, { size: [1, 1, 1], position: [23, 0.5, 0], material: MAT.iron }),
    );
    const s = await stage(kit);
    expect(draws(s.scene)).toBeLessThan(s.before * 0.6);
    expect(merged(s.scene, 'kit')).toBeGreaterThan(0);

    for (const id of ['kit:plus', 'kit:minus', 'kit:submit', 'p11:start', 'p16:door:hall']) players.set(id, player(id, id));
    s.run(2.5, (e) => {
      live.symbol = e < 0.2 ? null : e < 1.2 ? 3 : 4;
      live.shown = e < 0.5 || (e > 1 && e < 1.8);
      live.released = e > 0.3;
      live.kind = e < 0.6 ? 'doors-close' : 'doors-reset';
      live.glow = e > 0.9;
      live.bulb = e > 0.4 ? '#3dff6b' : null;
      evaluator.phase = e < 1 ? 'ticking' : 'fail';
      evaluator.slots = e < 0.3 ? Array(5).fill('pending') : e < 1.4 ? ['pass', 'fail', 'pass', 'fail', 'pass'] : Array(5).fill('fail');
      Object.assign(counter, e < 1 ? { phase: 'ticking', shown: 2 } : e < 1.6 ? { phase: 'pass', value: 5 } : { phase: 'fail', value: 6 });
    });
    players.clear();
    s.run(2.5, (e) => {
      live.symbol = null;
      live.shown = e > 1;
      live.released = false;
      live.glow = false;
      live.bulb = null;
      evaluator.phase = 'idle';
      evaluator.slots = Array(5).fill('pending');
      Object.assign(counter, { phase: 'idle', value: 3 });
    });
    s.run(2.1); // one more development check once everything has settled

    expect(s.stale()).toEqual([]);
    // Every opted-out node moves or blinks (flaps, jaws, prizes, caps, lit planes, the toggled screen) except the
    // two live pictogram faces, which only repaint.
    const quiet = s.flagged.filter((o) => !s.active.has(o));
    expect(quiet.every(repaintOnly)).toBe(true);
    expect(quiet).toHaveLength(2);
    expect(s.active.size).toBe(10 + 6 + 2 + 5 + 3 + 1);

    // CPU: the console's verdict screen and the clue screens' canvases update only when what they show changes
    // (here: first paint or dark, two symbols or verdicts, dark again), never every frame.
    const updates: number[] = [];
    s.scene.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
      if (!mat) return;
      if ('look' in mat.userData) updates.push(mat.version);
      else if (o.userData.noBatch && mat.isMeshBasicMaterial && mat.map) updates.push(mat.map.version);
    });
    expect(updates).toEqual([4, 4, 4, 4]);
    await act(async () => void s.root.unmount());
  });
});
