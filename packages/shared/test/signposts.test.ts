import { describe, expect, it } from 'vitest';
import {
  TRAILS, WAYFINDER, WAYFINDERS, createIslandSim, distToSegment2D, getScatter, terrainHeight, trailMask,
} from '../src';

describe('posted trail forks', () => {
  it('keeps the entire sign clear of travel lanes and vegetation, with solid timber on both peers', () => {
    const { trees, boulders } = getScatter();
    const sims = [false, true].map(mirror => createIslandSim({ mirror }));
    for (const { x, z, yaw } of WAYFINDERS) {
      for (const side of [-1, 0, 1]) {
        const dx = side * WAYFINDER.width / 2;
        const a = x + Math.cos(yaw) * dx, b = z - Math.sin(yaw) * dx;
        const near = Math.min(...TRAILS.flatMap(path => path.slice(1).map(([ex, ez], i) =>
          distToSegment2D(a, b, ...path[i], ex, ez))));
        expect(near).toBeGreaterThan(2.3);
        expect(trailMask(a, b)).toBeLessThan(0.1);
        expect(trees.some(t => Math.hypot(a - t.x, b - t.z) < 2)).toBe(false);
        expect(boulders.some(t => Math.hypot(a - t.x, b - t.z) < t.r + 1)).toBe(false);
        for (const sim of sims) {
          const pos = sim.physics.collide(a, b, terrainHeight(a, b));
          expect(Math.hypot(pos.x - a, pos.z - b)).toBeGreaterThan(0.3);
        }
      }
    }
  });

  it('joins the north landing to the previously isolated tower trail without a break', () => {
    const route = TRAILS.find(t => t.some(([x, z]) => x === -20 && z === -40))!;
    expect(route[0]).toEqual([-12, 10]);
    for (let i = 1; i < route.length; i++) {
      const [x, z] = route[i - 1], [endX, endZ] = route[i];
      for (let u = 0; u < 1; u += 0.05) expect(trailMask(x + u * (endX - x), z + u * (endZ - z))).toBe(1);
    }
  });
});
