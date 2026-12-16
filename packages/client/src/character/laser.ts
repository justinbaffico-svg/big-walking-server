import type { WorldSim } from '@bigwalk/shared';

/** Marches a laser ray across terrain and solid tops (200 m range). */
export function laserHit(sim: WorldSim, from: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }) {
  let x = from.x;
  let y = from.y;
  let z = from.z;
  let dist = 0;
  let step = 0.15;
  while (dist < 200) {
    x += dir.x * step;
    y += dir.y * step;
    z += dir.z * step;
    dist += step;
    const g = sim.physics.groundAt(x, z, y);
    if (y <= g) return { hit: true, x, y: g, z, dist };
    step = Math.min(1.2, step * 1.08);
  }
  return { hit: false, x, y, z, dist: 200 };
}
