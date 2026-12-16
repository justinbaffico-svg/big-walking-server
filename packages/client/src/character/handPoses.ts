import type { ItemKind, Vec3 } from '@bigwalk/shared';

/** Hand centres sit just inside the surface so the ball hands wrap each actual mesh. */
export const CARRY_GRIP: Record<ItemKind, { halfWidth: number; y: number; z: number; oneHand?: boolean; worn?: boolean }> = {
  backpack: {halfWidth:.32,y:0,z:0}, belt:{halfWidth:.3,y:0,z:0}, map:{halfWidth:.3,y:0,z:0}, compass:{halfWidth:.1,y:0,z:0,oneHand:true},
  gourd: { halfWidth: 0.49, y: -0.08, z: 0.06 },
  tablet: { halfWidth: 0.34, y: -0.06, z: 0.015 },
  bulb: { halfWidth: 0.29, y: -0.05, z: 0.04 },
  timer: { halfWidth: 0.35, y: -0.06, z: 0.04 },
  // The right hand clamps the radio's outer edge, leaving its speaker grille and transmit LED in view.
  walkie: { halfWidth: 0.14, y: -0.05, z: 0.0, oneHand: true },
  key: { halfWidth: 0, y: -0.02, z: 0.06, oneHand: true },
  keyBlank: { halfWidth: 0, y: -0.02, z: 0.06, oneHand: true },
  // Both palms flat on either side of the big ball.
  heavyBall: { halfWidth: 0.55, y: -0.04, z: 0.06 },
  // Worn over the head: the hands stay free.
  goldenHead: { halfWidth: 0, y: 0, z: 0, worn: true },
  kettle: { halfWidth: 0.06, y: 0.1, z: 0.12, oneHand: true },
  speaker: { halfWidth: 0.04, y: 0.24, z: 0, oneHand: true },
};

export function nearerHand(target: Vec3, left: Vec3, right: Vec3): -1 | 1 {
  const distanceSq = (a: Vec3) => (target.x - a.x) ** 2 + (target.y - a.y) ** 2 + (target.z - a.z) ** 2;
  return distanceSq(left) < distanceSq(right) ? -1 : 1;
}
