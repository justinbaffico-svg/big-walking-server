import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { Game } from '../game/Game';
import { AdaptiveResolution, AutoQualityWatcher, appliedShadows, graphicsDprCeiling } from './graphicsSettings';
import { summarizeFrames } from './GraphicsProbe';

/** Adjust only the 3D canvas; the HUD and puzzle logic keep their normal resolution and timing. */
export function AdaptiveGraphics({ game }: { game: Game }) {
  const setDpr = useThree((s) => s.setDpr);
  const gl = useThree((s) => s.gl);
  const resolution = useMemo(() => new AdaptiveResolution(), [game]);
  const auto = useMemo(() => new AutoQualityWatcher(), [game]);
  const shadows = useSyncExternalStore(game.subscribeHud, () => appliedShadows(game.hud.graphics, game.hud.graphicsProfile, game.input.isTouchDevice));
  const previous = useRef(game.hud.graphics);
  const meter = useMemo(() => ({ times: [] as number[], triangles: [] as number[], calls: [] as number[], elapsed: 0 }), [game]);
  useEffect(() => {
    gl.shadowMap.enabled = shadows !== 'off';
    // Dimmed (Auto's downshift) skips the shadow pass but keeps every lit program's shadow variant: no recompile.
    gl.shadowMap.autoUpdate = shadows !== 'dimmed';
    gl.shadowMap.needsUpdate = true;
  }, [gl, shadows]);
  useEffect(() => {
    const pause = () => { resolution.suspend(); auto.reset(); };
    document.addEventListener('visibilitychange', pause);
    return () => document.removeEventListener('visibilitychange', pause);
  }, [resolution, auto]);
  useFrame((_, dt) => {
    if (previous.current !== game.hud.graphics) {
      previous.current = game.hud.graphics;
      resolution.suspend(); auto.reset();
    }
    const visible = document.visibilityState === 'visible' && game.hud.ready;
    const lens = game.camera.scope || game.camera.zoom;
    const active = visible && !game.hud.settings && !lens;
    const lower = game.hud.graphics.quality === 'auto' ? auto.sample(dt, active, game.hud.graphicsProfile.level) : null;
    if (lower) game.lowerAutoGraphics(lower);
    resolution.configure(game.hud.graphics, window.devicePixelRatio, game.input.isTouchDevice, game.hud.graphicsProfile.level);
    const adaptiveDpr = resolution.sample(dt, active);
    // Deliberately looking through a lens restores its preset cap so distant symbols stay readable.
    const dpr = lens ? graphicsDprCeiling(game.hud.graphics.quality, window.devicePixelRatio, game.hud.graphicsProfile.pixelRatioCap) : adaptiveDpr;
    if (Math.abs(gl.getPixelRatio() - dpr) > 0.001) setDpr(dpr);
    game.renderDpr = dpr;
    if (visible && dt > 0 && dt <= 0.5) {
      meter.times.push(dt); meter.triangles.push(gl.info.render.triangles); meter.calls.push(gl.info.render.calls); meter.elapsed += dt;
      if (meter.elapsed >= 1) {
        game.renderStats = summarizeFrames(meter.times, meter.triangles, meter.calls);
        meter.times.length = meter.triangles.length = meter.calls.length = 0; meter.elapsed = 0;
      }
    } else { meter.times.length = meter.triangles.length = meter.calls.length = 0; meter.elapsed = 0; }
  }, -9);
  return null;
}
