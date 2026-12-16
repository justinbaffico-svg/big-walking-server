import { useFrame } from '@react-three/fiber';
import { useEffect } from 'react';
import type { Game } from '../game/Game';
import { cullState, installDetailCulling, lensTargetFov, updateCullState } from './detailCull';

/**
 * Feeds small-detail culling (core/detailCull.ts) from the render camera every frame: after GameLoop (-10)
 * placed the camera and AdaptiveGraphics (-9), before the priority-0 callbacks that read cullState (NPC LOD).
 * Never a positive priority: that would take rendering away from R3F.
 */
export function DetailCulling({ game }: { game: Game }) {
  if (import.meta.env.DEV) Object.assign(window, { __cullState: cullState });
  useEffect(() => {
    installDetailCulling();
    return () => { cullState.enabled = false; };
  }, []);
  useFrame(({ camera, size, scene }) => {
    updateCullState(camera, size.height, scene.fog, game.camera.scope || game.camera.zoom, lensTargetFov(game));
  }, -8);
  return null;
}
