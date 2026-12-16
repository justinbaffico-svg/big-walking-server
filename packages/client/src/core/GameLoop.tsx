import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import type * as THREE from 'three';
import type { Game } from '../game/Game';
import { CameraRig } from './CameraRig';
import { PlayerController } from './PlayerController';
import { GraphicsProbe } from './GraphicsProbe';
import { runFrame } from './frameSteps';

/** Per-frame driver: input -> local player -> world tick (bounded substeps) -> camera. Runs before everything else. */
export function GameLoop({ game }: { game: Game }) {
  const { gl, camera, scene } = useThree();
  if (import.meta.env.DEV) Object.assign(window, { __gl: gl, __scene: scene, __camera: camera });
  const controller = useMemo(() => new PlayerController(game), [game]);
  const rig = useMemo(() => new CameraRig(game), [game]);
  const frames = useRef(0);
  const probe = useMemo(() => import.meta.env.DEV ? new GraphicsProbe() : null, [game]);
  if (import.meta.env.DEV) Object.assign(window, { __graphicsProbe: probe, __remotes: game.remotes });

  useEffect(() => {
    game.input.attach(gl.domElement);
    return () => game.input.detach();
  }, [game, gl]);

  useFrame((_, rawDt) => {
    probe?.frame(rawDt, gl.info.render.triangles, gl.info.render.calls, document.visibilityState === 'visible' && game.hud.ready);
    if (rawDt > 0 && rawDt < 1) game.frameMs = game.frameMs ? game.frameMs * 0.95 + rawDt * 1000 * 0.05 : rawDt * 1000;
    // First, before input and the substeps: remote players take this frame's interpolated pose (real time, the
    // clock the snapshot handlers use), so every consumer sees one pose per frame.
    game.beginFrame(performance.now() / 1000);
    const { simDt } = runFrame(game, controller, rawDt);
    rig.update(camera as THREE.PerspectiveCamera, simDt);
    if (!game.hud.ready && ++frames.current > 2) game.setHud({ ready: true });
  }, -10);

  return null;
}
