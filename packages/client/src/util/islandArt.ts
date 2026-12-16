import { terrainHeight } from '@bigwalk/shared';
import { surveyCoords } from '../puzzles/craft';

/**
 * The island drawn as a surveyor's paper map: posterised elevation bands, an inked coastline, the
 * four-digit survey grid used for coordinates like 4166, 1899 and small marks for puzzle sites.
 */

/** Half-width of the mapped square; the island and its surf fit inside (matches the hub map board). */
export const MAP_HALF = 270;

let heights: { n: number; h: Float32Array } | null = null;

/** Terrain sampled once on an n x n grid spanning the whole world square. */
export function islandHeights(n = 160): { n: number; h: Float32Array } {
  if (heights && heights.n === n) return heights;
  const h = new Float32Array(n * n);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = -MAP_HALF + ((i + 0.5) / n) * MAP_HALF * 2,
        z = -MAP_HALF + ((j + 0.5) / n) * MAP_HALF * 2;
      h[j * n + i] = terrainHeight(x, z);
    }
  return (heights = { n, h });
}

const BANDS = ['#e9dfbd', '#dcd6a6', '#c9cf93', '#b5c584', '#a2b574', '#bba57a', '#d6c6a8'];

/** World point -> canvas pixel on a map of the given size. */
export function toMap(x: number, z: number, size: number): [number, number] {
  return [((x + MAP_HALF) / (MAP_HALF * 2)) * size, ((z + MAP_HALF) / (MAP_HALF * 2)) * size];
}

export function drawIslandMap(c: CanvasRenderingContext2D, size: number, sites: Array<{ x: number; z: number }> = []): void {
  const { n, h } = islandHeights();
  const small = Object.assign(document.createElement('canvas'), { width: n, height: n });
  const sc = small.getContext('2d')!;
  const img = sc.createImageData(n, n);
  for (let k = 0; k < n * n; k++) {
    const v = h[k];
    let col: string;
    if (v < -0.4) col = (Math.floor(k / n) + (k % n)) % 6 === 0 ? '#b6c9c9' : '#c9d8d3';
    else col = BANDS[Math.min(BANDS.length - 1, Math.max(0, Math.floor(v / 9)))];
    const r = parseInt(col.slice(1, 3), 16),
      g = parseInt(col.slice(3, 5), 16),
      b = parseInt(col.slice(5, 7), 16);
    img.data.set([r, g, b, 255], k * 4);
  }
  sc.putImageData(img, 0, 0);
  c.imageSmoothingEnabled = true;
  c.drawImage(small, 0, 0, size, size);
  // Inked coastline: mark sea cells that touch land.
  c.fillStyle = '#3b3326';
  const px = size / n;
  for (let j = 1; j < n - 1; j++)
    for (let i = 1; i < n - 1; i++) {
      const sea = h[j * n + i] < -0.4;
      if (!sea) continue;
      if (h[j * n + i + 1] >= -0.4 || h[j * n + i - 1] >= -0.4 || h[(j + 1) * n + i] >= -0.4 || h[(j - 1) * n + i] >= -0.4)
        c.fillRect(i * px, j * px, Math.max(1.5, px * 0.8), Math.max(1.5, px * 0.8));
    }
  // Survey grid every 50 m with four-digit labels on the margins.
  c.strokeStyle = 'rgba(70, 58, 40, 0.45)';
  c.lineWidth = Math.max(1, size / 400);
  c.fillStyle = '#4a3d2a';
  c.font = `bold ${Math.round(size / 34)}px monospace`;
  for (let w = -250; w <= 250; w += 50) {
    const [gx] = toMap(w, 0, size),
      [, gy] = toMap(0, w, size);
    c.beginPath();
    c.moveTo(gx, 0);
    c.lineTo(gx, size);
    c.moveTo(0, gy);
    c.lineTo(size, gy);
    c.stroke();
    if (w % 100 === 0) {
      const { e, n: no } = surveyCoords(w, w);
      c.textAlign = 'center';
      c.fillText(String(e), gx, size * 0.035);
      c.textAlign = 'left';
      c.fillText(String(no), size * 0.008, gy - size * 0.006);
    }
  }
  c.strokeStyle = '#7a2a1c';
  c.lineWidth = Math.max(1.5, size / 220);
  for (const s of sites) {
    const [sx, sy] = toMap(s.x, s.z, size);
    c.beginPath();
    c.arc(sx, sy, size / 70, 0, Math.PI * 2);
    c.stroke();
  }
}

/** Square around all land (plus a margin), for maps and dioramas that should fill their frame. */
export function landBounds(margin = 14): { cx: number; cz: number; half: number } {
  const { n, h } = islandHeights();
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      if (h[j * n + i] < 0.3) continue;
      const x = -MAP_HALF + ((i + 0.5) / n) * MAP_HALF * 2,
        z = -MAP_HALF + ((j + 0.5) / n) * MAP_HALF * 2;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
  return { cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, half: Math.max(maxX - minX, maxZ - minZ) / 2 + margin };
}
