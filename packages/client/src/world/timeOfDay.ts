import * as THREE from 'three';

/** Midday blue sky → golden hour → starry campfire night → dawn → midday. */
export interface Look {
  skyTop: THREE.Color;
  skyHorizon: THREE.Color;
  fog: THREE.Color;
  fogDensity: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  sunElevation: number;
  sunAzimuth: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  stars: number;
  clouds: number;
  cloudColor: THREE.Color;
  lamps: number;
  exposure: number;
  waterDeep: THREE.Color;
  waterShallow: THREE.Color;
}

const c = (hex: string) => new THREE.Color(hex);

const PRESETS: Look[] = [
  {
    skyTop: c('#2f6fd0'),
    skyHorizon: c('#a9cdee'),
    fog: c('#b4cfe6'),
    fogDensity: 0.0042,
    sunColor: c('#fff1dc'),
    sunIntensity: 3.1,
    sunElevation: 0.95,
    sunAzimuth: 2.3,
    hemiSky: c('#b6d3f2'),
    hemiGround: c('#6f7a48'),
    hemiIntensity: 1.15,
    stars: 0,
    clouds: 1,
    cloudColor: c('#ffffff'),
    lamps: 0,
    exposure: 1.0,
    waterDeep: c('#0f5f86'),
    waterShallow: c('#2fd0c4'),
  },
  {
    skyTop: c('#4b5fa8'),
    skyHorizon: c('#f39a6b'),
    fog: c('#e7a083'),
    fogDensity: 0.0048,
    sunColor: c('#ff9a55'),
    sunIntensity: 2.6,
    sunElevation: 0.09,
    sunAzimuth: 2.0,
    hemiSky: c('#f0a487'),
    hemiGround: c('#5e4635'),
    hemiIntensity: 0.85,
    stars: 0.1,
    clouds: 0.9,
    cloudColor: c('#ffc3a1'),
    lamps: 0.55,
    exposure: 1.05,
    waterDeep: c('#30406d'),
    waterShallow: c('#c97f6e'),
  },
  {
    skyTop: c('#050a1d'),
    skyHorizon: c('#18264b'),
    fog: c('#0f1834'),
    fogDensity: 0.006,
    sunColor: c('#9fb6ff'),
    sunIntensity: 0.45,
    sunElevation: 0.75,
    sunAzimuth: -1.0,
    hemiSky: c('#2a3a6e'),
    hemiGround: c('#1a1712'),
    hemiIntensity: 0.32,
    stars: 1,
    clouds: 0.25,
    cloudColor: c('#2c3a63'),
    lamps: 1,
    exposure: 1.15,
    waterDeep: c('#06122a'),
    waterShallow: c('#13314a'),
  },
  {
    skyTop: c('#526fa5'),
    skyHorizon: c('#efbd9d'),
    fog: c('#bdafba'),
    fogDensity: 0.0048,
    sunColor: c('#ffd2a3'),
    sunIntensity: 1.8,
    sunElevation: 0.12,
    sunAzimuth: -1.9,
    hemiSky: c('#a9badd'),
    hemiGround: c('#635e4c'),
    hemiIntensity: 0.8,
    stars: 0.08,
    clouds: 0.8,
    cloudColor: c('#ffdbc4'),
    lamps: 0.5,
    exposure: 1.05,
    waterDeep: c('#304f79'),
    waterShallow: c('#9eafae'),
  },
];

const out: Look = {
  ...PRESETS[0],
  skyTop: new THREE.Color(),
  skyHorizon: new THREE.Color(),
  fog: new THREE.Color(),
  sunColor: new THREE.Color(),
  hemiSky: new THREE.Color(),
  hemiGround: new THREE.Color(),
  cloudColor: new THREE.Color(),
  waterDeep: new THREE.Color(),
  waterShallow: new THREE.Color(),
};

const LOOK_KEYS = Object.keys(PRESETS[0]) as Array<keyof Look>;
const TAU = Math.PI * 2;

/** Quarter-cycle position; accepts a wrapped or unwrapped clock phase. */
function quarter(phase: number): number {
  return Number.isFinite(phase) ? ((phase % 1 + 1) % 1) * 4 : 0;
}

/** Zero slope at each art-directed preset keeps the moving light smooth through each phase point. */
function fade(f: number): number {
  return f * f * (3 - 2 * f);
}

/** Night-lamp/ambience weight, also fading back to zero through dawn (no wrap jump). */
export function lampsFor(phase: number): number {
  const q = quarter(phase);
  const i = Math.floor(q);
  return THREE.MathUtils.lerp(PRESETS[i].lamps, PRESETS[(i + 1) % 4].lamps, fade(q - i));
}

/**
 * Cyclic look for a normalized shared clock: 0 midday, .25 sunset, .5 night, .75 dawn.
 * Returns one reused object; consume its values immediately. Colours/uniforms change without allocation
 * or material recompilation, and the original three looks are exact at their phase points.
 */
export function lookFor(phase: number): Look {
  const q = quarter(phase);
  const i = Math.floor(q);
  const f = fade(q - i);
  const a = PRESETS[i];
  const b = PRESETS[(i + 1) % 4];
  for (const k of LOOK_KEYS) {
    const va = a[k];
    const vb = b[k];
    if (va instanceof THREE.Color) (out[k] as THREE.Color).copy(va).lerp(vb as THREE.Color, f);
    else (out as unknown as Record<string, number>)[k] = THREE.MathUtils.lerp(va as number, vb as number, f);
  }
  // Directions interpolate around the short arc, including dawn crossing the ±π azimuth seam.
  const azimuthDelta = ((b.sunAzimuth - a.sunAzimuth + Math.PI) % TAU + TAU) % TAU - Math.PI;
  out.sunAzimuth = a.sunAzimuth + azimuthDelta * f;
  return out;
}

export function sunDirection(look: Look, target = new THREE.Vector3()): THREE.Vector3 {
  const el = look.sunElevation;
  return target.set(Math.cos(el) * Math.sin(look.sunAzimuth), Math.sin(el), Math.cos(el) * Math.cos(look.sunAzimuth)).normalize();
}
