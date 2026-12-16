import { rotateY, type Vec3 } from '../math/vec';
import type { BoxSolid, CylSolid, DomeSolid, RampSolid } from '../world/physics';
import { terrainHeight, type AnchorFrame } from '../world/terrain';

/** Helpers for authoring puzzle geometry in an anchor's local frame. */
export interface LocalFrame {
  frame: AnchorFrame;
  /** Local (x, y above pad, z) -> world point. */
  p(x: number, y: number, z: number): Vec3;
  /** Local point placed on the real terrain height (+ y). */
  ground(x: number, y: number, z: number): Vec3;
  box(x: number, z: number, hx: number, hz: number, y0: number, y1: number, yaw?: number): BoxSolid;
  cyl(x: number, z: number, r: number, y0: number, y1: number): CylSolid;
  dome(x: number, z: number, r: number, h: number, y?: number): DomeSolid;
  ramp(x: number, z: number, hx: number, hz: number, yLow: number, yHigh: number, yaw?: number): RampSolid;
  yaw(localYaw: number): number;
}

export function localFrame(frame: AnchorFrame): LocalFrame {
  const toWorld = (x: number, z: number) => {
    const r = rotateY(x, z, frame.yaw);
    return { x: frame.x + r.x, z: frame.z + r.z };
  };
  return {
    frame,
    p(x, y, z) {
      const w = toWorld(x, z);
      return { x: w.x, y: frame.y + y, z: w.z };
    },
    ground(x, y, z) {
      const w = toWorld(x, z);
      return { x: w.x, y: terrainHeight(w.x, w.z) + y, z: w.z };
    },
    box(x, z, hx, hz, y0, y1, yaw = 0) {
      const w = toWorld(x, z);
      return { kind: 'box', x: w.x, z: w.z, hx, hz, yaw: frame.yaw + yaw, y0: frame.y + y0, y1: frame.y + y1 };
    },
    cyl(x, z, r, y0, y1) {
      const w = toWorld(x, z);
      return { kind: 'cyl', x: w.x, z: w.z, r, y0: frame.y + y0, y1: frame.y + y1 };
    },
    dome(x, z, r, h, y = -0.3) {
      const w = toWorld(x, z);
      return { kind: 'dome', x: w.x, z: w.z, r, h, y: frame.y + y };
    },
    ramp(x, z, hx, hz, yLow, yHigh, yaw = 0) {
      const w = toWorld(x, z);
      return { kind: 'ramp', x: w.x, z: w.z, hx, hz, yaw: frame.yaw + yaw, yLow: frame.y + yLow, yHigh: frame.y + yHigh, thickness: 0.5 };
    },
    yaw(localYaw) {
      return frame.yaw + localYaw;
    },
  };
}
