import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { lampsFor, lookFor, sunDirection, type Look } from '../src/world/timeOfDay';

/** Original art-direction values: changing the clock must not retune the three accepted looks. */
const ART = [
  {
    skyTop: '#2f6fd0', skyHorizon: '#a9cdee', fog: '#b4cfe6', fogDensity: 0.0042,
    sunColor: '#fff1dc', sunIntensity: 3.1, sunElevation: 0.95, sunAzimuth: 2.3,
    hemiSky: '#b6d3f2', hemiGround: '#6f7a48', hemiIntensity: 1.15,
    stars: 0, clouds: 1, cloudColor: '#ffffff', lamps: 0, exposure: 1,
    waterDeep: '#0f5f86', waterShallow: '#2fd0c4',
  },
  {
    skyTop: '#4b5fa8', skyHorizon: '#f39a6b', fog: '#e7a083', fogDensity: 0.0048,
    sunColor: '#ff9a55', sunIntensity: 2.6, sunElevation: 0.09, sunAzimuth: 2,
    hemiSky: '#f0a487', hemiGround: '#5e4635', hemiIntensity: 0.85,
    stars: 0.1, clouds: 0.9, cloudColor: '#ffc3a1', lamps: 0.55, exposure: 1.05,
    waterDeep: '#30406d', waterShallow: '#c97f6e',
  },
  {
    skyTop: '#050a1d', skyHorizon: '#18264b', fog: '#0f1834', fogDensity: 0.006,
    sunColor: '#9fb6ff', sunIntensity: 0.45, sunElevation: 0.75, sunAzimuth: -1,
    hemiSky: '#2a3a6e', hemiGround: '#1a1712', hemiIntensity: 0.32,
    stars: 1, clouds: 0.25, cloudColor: '#2c3a63', lamps: 1, exposure: 1.15,
    waterDeep: '#06122a', waterShallow: '#13314a',
  },
];

describe('continuous crew-day lighting', () => {
  it.each([0, 1, 2])('preserves every original look value at art point %i', (i) => {
    const actual = lookFor(i / 4);
    for (const [key, expected] of Object.entries(ART[i])) {
      const value = actual[key as keyof Look];
      if (typeof expected === 'string') expect((value as THREE.Color).getHexString()).toBe(expected.slice(1));
      else expect(value).toBe(expected);
    }
  });

  it('wraps dawn into midday continuously, including sun direction and lamp fade', () => {
    const before = lookFor(1 - 1e-6);
    const beforeDir = sunDirection(before);
    const beforeTop = before.skyTop.clone();
    const after = lookFor(1e-6);
    expect(beforeDir.distanceTo(sunDirection(after))).toBeLessThan(1e-8);
    for (const channel of ['r', 'g', 'b'] as const) expect(Math.abs(beforeTop[channel] - after.skyTop[channel])).toBeLessThan(1e-8);
    expect(lampsFor(1 - 1e-6)).toBeLessThan(1e-8);
    expect(lampsFor(1e-6)).toBeLessThan(1e-8);
    expect(lookFor(1).sunIntensity).toBe(3.1);
    expect(lookFor(-0.5).sunIntensity).toBe(0.45);
  });

  it('never becomes darker than the accepted night and keeps lamps in their fixed range', () => {
    for (let i = 0; i <= 900; i++) {
      const phase = i / 900;
      const look = lookFor(phase);
      expect(look.sunIntensity).toBeGreaterThanOrEqual(0.45);
      expect(look.hemiIntensity).toBeGreaterThanOrEqual(0.32);
      expect(look.lamps).toBeGreaterThanOrEqual(0);
      expect(look.lamps).toBeLessThanOrEqual(1);
      expect(look.lamps).toBe(lampsFor(phase));
    }
  });

  it('reuses its output and colour instances across a full cycle', () => {
    const look = lookFor(0);
    const colors = Object.values(look).filter((v) => v instanceof THREE.Color);
    for (let i = 1; i <= 900; i++) {
      expect(lookFor(i / 900)).toBe(look);
      Object.values(look).filter((v) => v instanceof THREE.Color).forEach((color, k) => expect(color).toBe(colors[k]));
    }
  });
});
