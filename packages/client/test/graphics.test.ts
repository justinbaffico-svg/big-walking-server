import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AdaptiveResolution, AutoQualityWatcher, DEFAULT_GRAPHICS, GRAPHICS_STORAGE_KEY, graphicsDprCeiling, grassBudget,
  loadGraphics, sanitizeGraphics, saveGraphics, stepGraphicsQuality, resolveGraphics, fogMultiplier, sceneryRange,
} from '../src/core/graphicsSettings';
import { Game } from '../src/game/Game';
import { captureContext } from '../src/game/BetaNotes';
import type { InputMode } from '../src/core/inputLogic';

afterEach(() => vi.unstubAllGlobals());

function store() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
}

function feed(r: AdaptiveResolution, seconds: number, fps: number, active = true) {
  for (let i = 0; i < seconds * fps; i++) r.sample(1 / fps, active);
  return r.dpr;
}

describe('local graphics preferences', () => {
  it('recovers from invalid or blocked storage and persists explicit Off', () => {
    const storage = store();
    storage.setItem(GRAPHICS_STORAGE_KEY, '{broken');
    expect(loadGraphics(storage)).toEqual(DEFAULT_GRAPHICS);
    expect(sanitizeGraphics({ quality: 'ultra', autoResolution: 'false' })).toEqual(DEFAULT_GRAPHICS);
    saveGraphics(storage, { ...DEFAULT_GRAPHICS, quality: 'low', autoResolution: false });
    expect(loadGraphics(storage)).toEqual({ ...DEFAULT_GRAPHICS, quality: 'low', autoResolution: false });
    const blocked = { getItem: () => { throw Error('blocked'); }, setItem: () => { throw Error('blocked'); } };
    expect(loadGraphics(blocked)).toEqual(DEFAULT_GRAPHICS);
    expect(() => saveGraphics(blocked, DEFAULT_GRAPHICS)).not.toThrow();
  });

  it.each<InputMode>(['kbm', 'gamepad', 'touch', 'touch-gamepad'])('applies live in %s, preserves play and survives a new game', (mode) => {
    const storage = store();
    vi.stubGlobal('localStorage', storage);
    const game = new Game({ online: false, name: 'test', bots: 0 });
    game.input.mode = mode;
    game.setLook({ fov: 80, invertX: true });
    const before = game.sim.snapshot();
    const input = game.input;
    const look = game.hud.look;
    game.setGraphics({ quality: 'low', autoResolution: false });
    expect(game.hud.graphics).toEqual({ ...DEFAULT_GRAPHICS, quality: 'low', autoResolution: false });
    expect(game.input).toBe(input);
    expect(game.input.mode).toBe(mode);
    expect(game.hud.look).toBe(look);
    expect(game.camera.mode).toBe('first');
    expect(game.sim.snapshot()).toEqual(before);
    expect(new Game({ online: false, name: 'next', bots: 0 }).hud.graphics).toEqual(game.hud.graphics);
    game.renderDpr = 0.85;
    const context = captureContext(game, false);
    game.setGraphics({ quality: 'high' });
    expect(context.graphics.quality).toBe('low'); // notes freeze the observation
    expect(context.graphicsProfile.level).toBe('low');
    expect(context.appliedGraphics).toEqual({ trees: 'low', terrainSegments: game.input.isTouchDevice ? 140 : 180, shadows: 'off' });
    expect(context.renderDpr).toBe(0.85);
  });

  it('quality navigation stops at both ends and every preset reduces mobile foliage', () => {
    expect(stepGraphicsQuality('auto', -1)).toBe('auto');
    expect(stepGraphicsQuality('low', -1)).toBe('auto');
    expect(stepGraphicsQuality('medium', 1)).toBe('high');
    expect(stepGraphicsQuality('high', 1)).toBe('high');
    const cost = (quality: 'low' | 'medium' | 'high', mobile: boolean) => {
      const b = grassBudget(quality, mobile);
      return (b.radius * 2 + 1) ** 2 * b.grass * b.blades * b.segments;
    };
    for (const mobile of [true, false]) {
      expect(cost('medium', mobile)).toBeLessThan(cost('high', mobile) / 2);
      expect(cost('low', mobile)).toBeLessThan(cost('high', mobile) / 6);
    }
    for (const quality of ['low', 'medium', 'high'] as const) expect(cost(quality, true)).toBeLessThan(cost(quality, false));
  });
});

describe('automatic canvas resolution', () => {
  it('caps Retina rendering and rejects invalid native pixel densities', () => {
    expect(graphicsDprCeiling('medium', 2)).toBe(1.5);
    expect(graphicsDprCeiling('high', 3)).toBe(2);
    expect(graphicsDprCeiling('high', 1)).toBe(1);
    expect(graphicsDprCeiling('low', NaN)).toBe(1);
  });

  it('reacts to sustained slow frames, stays bounded and recovers more slowly', () => {
    const r = new AdaptiveResolution();
    r.configure({ ...DEFAULT_GRAPHICS, quality: 'medium' }, 2);
    expect(feed(r, 3, 30)).toBe(1.5); // startup + one slow window cannot drop it
    expect(feed(r, 2, 30)).toBe(1.35);
    expect(feed(r, 30, 30)).toBe(0.65);
    expect(feed(r, 4, 60)).toBe(0.65); // a glance at the sky is insufficient
    expect(feed(r, 5, 60)).toBe(0.75);
    expect(feed(r, 80, 60)).toBe(1.5);
  });

  it('ignores a single spike, hidden tabs, menus and resume gaps', () => {
    const r = new AdaptiveResolution();
    r.configure({ ...DEFAULT_GRAPHICS, quality: 'medium' }, 2);
    feed(r, 5, 60);
    r.sample(0.2);
    expect(feed(r, 5, 60)).toBe(1.5);
    feed(r, 5, 30);
    const reduced = r.dpr;
    expect(reduced).toBeLessThan(1.5);
    expect(feed(r, 60, 10, false)).toBe(reduced);
    for (const gap of [4, Infinity, NaN, -1, 0]) expect(r.sample(gap)).toBe(reduced);
    expect(feed(r, 3, 30)).toBe(reduced); // resume has its own warmup
  });

  it('Off fixes resolution immediately; changing preset or display resets within its new cap', () => {
    const r = new AdaptiveResolution();
    r.configure({ ...DEFAULT_GRAPHICS, quality: 'medium' }, 2);
    feed(r, 20, 30);
    r.configure({ ...DEFAULT_GRAPHICS, quality: 'high', autoResolution: false }, 2);
    expect(feed(r, 30, 10)).toBe(2);
    r.configure({ ...DEFAULT_GRAPHICS, quality: 'low', autoResolution: true }, 2);
    expect(r.dpr).toBe(1);
    expect(feed(r, 20, 10)).toBe(0.65);
    r.configure({ ...DEFAULT_GRAPHICS, quality: 'low', autoResolution: true }, 0.5);
    expect(feed(r, 20, 30)).toBe(0.5);
  });
});


describe('graphics presets, overrides and Auto', () => {
  it('starts Auto at Medium on desktop and Low on a phone', () => {
    expect(resolveGraphics(DEFAULT_GRAPHICS, false)).toMatchObject({level: 'medium', shadows: 'low', trees: 'medium', water: 'medium'});
    expect(resolveGraphics(DEFAULT_GRAPHICS, true)).toMatchObject({level: 'low', shadows: 'off', trees: 'low', water: 'low'});
    expect(resolveGraphics({...DEFAULT_GRAPHICS, quality: 'high'}, true).pixelRatioCap).toBe(1.5);
  });
  it('validates each override and migrates the first graphics pass without losing explicit Off', () => {
    const migrated = sanitizeGraphics({quality: 'medium', autoResolution: false});
    expect(migrated).toEqual({...DEFAULT_GRAPHICS, quality: 'medium', autoResolution: false});
    const s = sanitizeGraphics({quality: 'low', pixelRatio: 1.5, shadows: 'high', grass: 'off', trees: 'high', leafShadows: 'on', distance: 'far', water: 'high', showFps: true});
    expect(resolveGraphics(s, false)).toEqual({level: 'low', pixelRatioCap: 1.5, shadows: 'high', grass: 'off', trees: 'high', leafShadows: true, distance: 'far', water: 'high'});
    const storage = store(); saveGraphics(storage, s); expect(loadGraphics(storage)).toEqual(s);
    expect(sanitizeGraphics({pixelRatio: Infinity, shadows: 'yes', grass: 'none', trees: 0, distance: 'gone', water: 'ultra', showFps: 'yes', leafShadows: true})).toEqual(DEFAULT_GRAPHICS);
  });
  it('keeps manual overrides through an Auto downshift and refuses upgrades', () => {
    const game = new Game({online: false, name: 'auto', bots: 0});
    game.setGraphics({...DEFAULT_GRAPHICS, shadows: 'high'});
    const before = game.sim.snapshot();
    game.lowerAutoGraphics('low');
    expect(game.hud.graphicsProfile).toMatchObject({level: 'low', shadows: 'high', water: 'low'});
    expect(game.hud.graphics.quality).toBe('auto');
    game.lowerAutoGraphics('high');
    expect(game.hud.graphicsProfile.level).toBe('low');
    expect(game.sim.snapshot()).toEqual(before);
    game.setGraphics({quality: 'high'});
    game.lowerAutoGraphics('low');
    expect(game.hud.graphicsProfile.level).toBe('high');
  });
  it('observes a full window of sustained load and never steps up', () => {
    const watcher = new AutoQualityWatcher();
    let level: 'low' | 'medium' | 'high' = 'high';
    const run = (seconds: number, fps: number, active = true) => {
      for (let i=0; i<seconds*fps; i++) { const lower=watcher.sample(1/fps, active, level); if(lower) level=lower; }
    };
    run(10, 30); expect(level).toBe('high');
    run(4, 30); expect(level).toBe('medium');
    run(60, 60); expect(level).toBe('medium');
    run(8, 30); run(30, 30, false); run(5, 30); expect(level).toBe('medium');
    run(9, 30); expect(level).toBe('low');
  });
  it('does not raise a reduced Auto resolution when quality drops or the sky gets faster', () => {
    const r = new AdaptiveResolution();
    r.configure(DEFAULT_GRAPHICS, 2, false, 'medium');
    feed(r, 12, 30);
    const reduced = r.dpr;
    r.configure(DEFAULT_GRAPHICS, 2, false, 'low');
    expect(r.dpr).toBeLessThanOrEqual(reduced);
    expect(feed(r, 120, 60)).toBeLessThanOrEqual(reduced);
  });
  it('keeps authored lens visibility and never uses a short camera clip distance for puzzles', () => {
    for (const distance of ['near', 'medium', 'far'] as const) {
      expect(sceneryRange(distance, true)).toBeGreaterThan(1000);
      expect(fogMultiplier(distance, true)).toBe(1);
      expect(fogMultiplier(distance)).toBeLessThanOrEqual(1.2);
    }
  });
});

describe('Auto downshift diagnostics', () => {
  it('beta notes record what is drawn: the start level\'s trees and terrain, with shadows dimmed', () => {
    vi.stubGlobal('localStorage', store());
    const game = new Game({ online: false, name: 'test', bots: 0 });
    game.setGraphics({ quality: 'auto' });
    game.lowerAutoGraphics('low');
    const context = captureContext(game, false);
    expect(context.graphicsProfile).toMatchObject({ level: 'low', trees: 'low', shadows: 'off' });
    expect(context.appliedGraphics).toEqual({ trees: 'medium', terrainSegments: 240, shadows: 'dimmed' });
  });
});
