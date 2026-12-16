import { SPAWN } from '@bigwalk/shared';
import type { GraphicsProbe } from '../core/GraphicsProbe';
import { appliedShadows } from '../core/graphicsSettings';
if (!import.meta.env.DEV) throw new Error('Graphics measurements are dev only');
const w = window as unknown as { __game: any; __gl: any; __scene: any; __graphicsProbe: GraphicsProbe };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const preferences = localStorage.getItem('bigwalk:graphics-settings:v1');
window.addEventListener('pagehide', () => {
  if (preferences === null) localStorage.removeItem('bigwalk:graphics-settings:v1');
  else localStorage.setItem('bigwalk:graphics-settings:v1', preferences);
});
void (async () => {
  for (let i = 0; i < 600 && !w.__game?.hud.ready; i++) await pause(100);
  if (!w.__game?.hud.ready) return parent.postMessage({ type: 'graphics-ready', error: 'Game failed to become ready' }, '*');
  parent.postMessage({ type: 'graphics-ready' }, '*');
})();
window.addEventListener('message', async (event) => {
  if (event.source !== parent || event.data.type !== 'graphics-measure') return;
  const { id, site, quality } = event.data;
  try {
    const game = w.__game;
    game.input.enabled = false;
    if (quality !== 'main') game.setGraphics({ quality, autoResolution: quality === 'auto', pixelRatio: 'preset', shadows: 'preset', grass: 'preset', trees: 'preset', leafShadows: 'preset', distance: 'preset', water: 'preset', showFps: false });
    let x = SPAWN.x, z = SPAWN.z, yaw = SPAWN.yaw;
    if (site !== 'spawn') {
      const rt = game.sim.puzzles.get(site);
      const s = rt.geom.spawns[0];
      x = s.x; z = s.z;
      yaw = Math.atan2(-(rt.geom.frame.x - x), -(rt.geom.frame.z - z));
    }
    Object.assign(game.me, { x, y: game.sim.physics.groundAt(x, z, 999), z, yaw, pitch: 0, vy: 0, speed: 0, grounded: true });
    await pause(quality === 'auto' ? 12000 : 3000);
    const measurement = await w.__graphicsProbe.measure(5);
    const inventory: Array<{name: string; type: string; triangles: number}> = [];
    w.__scene.traverseVisible((o: any) => {
      if (!o.isMesh || !o.geometry) return;
      const count = Math.min(o.geometry.drawRange.count, o.geometry.index?.count ?? o.geometry.attributes.position?.count ?? 0);
      const n = count / 3 * (o.isInstancedMesh ? o.count : 1);
      if (n > 20000) inventory.push({ name: o.name || o.parent?.name || '(unnamed)', type: o.geometry.type, triangles: n });
    });
    inventory.sort((a,b)=>b.triangles-a.triangles);
    const canvas = w.__gl.domElement;
    parent.postMessage({ type: 'graphics-result', id, site, quality, ...measurement, dpr: w.__gl.getPixelRatio(), shadows: appliedShadows(game.hud.graphics, game.hud.graphicsProfile, game.input.isTouchDevice), backing: [canvas.width, canvas.height], viewport: [innerWidth, innerHeight], autoLevel: game.hud.graphicsProfile?.level, inventory: inventory.slice(0,8) }, '*');
  } catch (error) { parent.postMessage({ type: 'graphics-result', id, site, quality, error: String(error) }, '*'); }
});
