import { describe, expect, it } from 'vitest';
import { GRADED_PATHS, terrainHeight, trailMask } from '@bigwalk/shared';
import { grassBudget } from '../src/core/graphicsSettings';
import { GRASS_CHUNK, GrassPlacements } from '../src/world/grassField';

/**
 * Traversal's graded footpaths (shared terrain.ts cut-and-fill) with the time-sliced grass field: undergrowth
 * keeps off the dirt and sits on the regraded ground, not on the old surface above a cut or below a fill.
 */
describe('undergrowth on the graded footpaths', () => {
  const b = grassBudget('high', false);
  const budgets = [b.grass, b.ferns, b.flowers];
  const field = new GrassPlacements(4096);

  let near = 0;

  it.each(GRADED_PATHS.map((g, i) => [i, g] as const))('path %i is dirt, clear of tufts, and tufts beside it sit on the graded surface', (_, g) => {
    const len = Math.hypot(g.bx - g.ax, g.bz - g.az);
    const chunks = new Set<string>();
    for (let s = 0; s <= len; s += 1) {
      const x = g.ax + ((g.bx - g.ax) * s) / len, z = g.az + ((g.bz - g.az) * s) / len;
      // Drawn as trail by Terrain.tsx (dirt above a mask of 0.3) all along the centre line.
      expect(trailMask(x, z), `${x.toFixed(1)}, ${z.toFixed(1)}`).toBeGreaterThan(0.5);
      chunks.add(`${Math.floor(x / GRASS_CHUNK)},${Math.floor(z / GRASS_CHUNK)}`);
    }
    for (const key of chunks) {
      const [cx, cz] = key.split(',').map(Number);
      for (const kind of field.get(cx, cz, budgets)) {
        for (let i = 0; i < kind.index.length; i++) {
          const x = kind.matrices[i * 16 + 12], y = kind.matrices[i * 16 + 13], z = kind.matrices[i * 16 + 14];
          expect(y).toBeCloseTo(terrainHeight(x, z) - 0.02, 3);
          // Distance to the path's centre line, within its span (past either end it meets ordinary ground).
          const t = ((x - g.ax) * (g.bx - g.ax) + (z - g.az) * (g.bz - g.az)) / len;
          if (t < 0 || t > len) continue;
          const d = Math.hypot(x - (g.ax + ((g.bx - g.ax) * t) / len), z - (g.az + ((g.bz - g.az) * t) / len));
          expect(d, `tuft at ${x.toFixed(1)}, ${z.toFixed(1)}`).toBeGreaterThan(1);
          if (d < (g.halfWidth ?? 3) + 4) near++;
        }
      }
    }
  });

  it('the check is not vacuous: undergrowth grows up to the banks of the graded paths', () => {
    expect(near).toBeGreaterThan(50);
  });
});
