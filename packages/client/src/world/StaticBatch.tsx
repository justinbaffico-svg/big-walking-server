import { useFrame, type ThreeElements } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import type * as THREE from 'three';
import { mergeStaticMeshes, type StaticBatchHandle } from './staticMerge';

/**
 * `<StaticBatch>`: a `<group>` (same props) whose static meshes draw as one mesh per material.
 *
 * On the first frame after mount (child effects and first-frame `useFrame` setup have run) every plain, visible,
 * opaque, childless mesh below it is baked into the group's space and merged per material identity + castShadow +
 * receiveShadow + vertex layout; material-array walls split per face group. The originals stay mounted but hidden.
 * It merges once: re-renders never re-merge, meshes mounted later draw as usual, unmount restores everything.
 * Left alone automatically: transparent/transmissive, ShaderMaterial or onBeforeCompile materials, Instanced/
 * Skinned/Batched meshes, frustumCulled={false}, renderOrder, morph targets, meshes with children, hidden subtrees,
 * lights, points and lines, and any mesh whose material + shadow flags no other piece shares.
 *
 * Rules: wrap only parts that never move, hide or get a new geometry/material after mount (changing a material in
 * place - colour, emissive, map - is fine). Give every node inside that moves or toggles visibility
 * `userData={{ noBatch: true }}` (its whole subtree is skipped); such a rigid moving node may hold its own inner
 * `<StaticBatch>`. Keep each batch spatially compact: it is frustum-culled as one piece. In development it warns
 * once, with the mesh path, if a merged mesh later moves, reappears, is hidden by a parent, removed or changed.
 */
export function StaticBatch({ children, ...props }: Omit<ThreeElements['group'], 'ref'>) {
  const root = useRef<THREE.Group>(null!);
  const batch = useRef<StaticBatchHandle | null>(null);
  const live = useRef(false);
  const watch = useRef({ t: 0, warned: false });
  useEffect(() => {
    // Passive effects run after every child's, so the merge waits for them. StrictMode's simulated unmount lands
    // here too: it restores, and the remount merges again on the next frame.
    live.current = true;
    return () => {
      live.current = false;
      batch.current?.restore();
      batch.current = null;
    };
  }, []);
  // Priority 0 and subscribed after the children, so their first-frame writes are in place before the bake.
  useFrame((_, dt) => {
    if (!live.current) return;
    if (!batch.current) {
      batch.current = mergeStaticMeshes(root.current);
      return;
    }
    const w = watch.current;
    if (!import.meta.env.DEV || w.warned || (w.t += dt) < 2) return;
    w.t = 0;
    const problem = batch.current.check();
    if (problem) {
      w.warned = true;
      console.warn(problem);
    }
  });
  return (
    <group ref={root} {...props}>
      {children}
    </group>
  );
}
