/** Deterministic seeded RNG + 2D gradient noise shared by client terrain and server physics. */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer hash of a 2D cell -> [0, 1). */
export function hash2(x: number, z: number, seed = 0): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(seed | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const PERM = new Uint8Array(512);
const GRAD: Array<[number, number]> = [];
{
  const rand = mulberry32(1337);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    GRAD.push([Math.cos(a), Math.sin(a)]);
  }
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Classic 2D Perlin noise, roughly in [-1, 1]. */
export function perlin2(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const X = xi & 255;
  const Z = zi & 255;
  const g = (ix: number, iz: number, dx: number, dz: number) => {
    const gr = GRAD[PERM[PERM[ix] + iz] & 15];
    return gr[0] * dx + gr[1] * dz;
  };
  const n00 = g(X, Z, xf, zf);
  const n10 = g(X + 1, Z, xf - 1, zf);
  const n01 = g(X, Z + 1, xf, zf - 1);
  const n11 = g(X + 1, Z + 1, xf - 1, zf - 1);
  const u = fade(xf);
  const v = fade(zf);
  const a = n00 + u * (n10 - n00);
  const b = n01 + u * (n11 - n01);
  return (a + v * (b - a)) * 1.414;
}

/** Fractional Brownian motion, roughly in [-1, 1]. */
export function fbm(x: number, z: number, octaves = 4, lacunarity = 2.03, gain = 0.5): number {
  let sum = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += perlin2(x * freq + i * 17.3, z * freq - i * 9.1) * amp;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}
