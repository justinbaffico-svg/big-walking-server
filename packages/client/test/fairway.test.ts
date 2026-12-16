import { anchorFrame, PLOT_ANCHORS, WORLD_HALF, terrainHeight } from '@bigwalk/shared';
import * as THREE from 'three';
import { expect, it } from 'vitest';
import { buildFairway } from '../src/puzzles/20-heavy-ball-relay/fairway';

const frame = anchorFrame(PLOT_ANCHORS.find(a => a.puzzleId === '20-heavy-ball-relay')!);

// Places where a coarse terrain triangle cuts through the original mown surface.
it.each([
  [140, 119.8, -166.9], [180, 104.3, -166.3], [220, 104.2, -168],
  [240, 119.7, -166.5], [330, 119.1, -167.1],
])('shows the stripe above the terrain at %i segments', (segments, x, z) => {
  const step = WORLD_HALF * 2 / segments;
  const x0 = Math.floor((x + WORLD_HALF) / step) * step - WORLD_HALF;
  const z0 = Math.floor((z + WORLD_HALF) / step) * step - WORLD_HALF;
  const ground = new THREE.PlaneGeometry(step, step, 1, 1);
  ground.rotateX(-Math.PI / 2).translate(x0 + step / 2, 0, z0 + step / 2);
  const p = ground.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, terrainHeight(p.getX(i), p.getZ(i)));
  const fairway = buildFairway(frame, segments);
  const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const ray = new THREE.Raycaster(new THREE.Vector3(x, 60, z), new THREE.Vector3(0, -1, 0));
  const top = (g: THREE.BufferGeometry) => ray.intersectObject(new THREE.Mesh(g, mat))[0].point.y;
  expect(top(fairway)).toBeGreaterThan(top(ground) + 0.005);
  expect(top(fairway)).toBeLessThan(top(ground) + 0.08);
  fairway.dispose();
  ground.dispose();
  mat.dispose();
});
