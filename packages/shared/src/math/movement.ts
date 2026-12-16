/**
 * Right-handed camera & movement basis (VISUAL_AND_MOTION_BIBLE.md §2).
 *
 * Three.js world: +X right, +Y up, -Z forward when yaw = 0.
 *   forward = (-sin(yaw), 0, -cos(yaw))
 *   right   = ( cos(yaw), 0, -sin(yaw))   = cross(forward, up)
 * W = +forward, S = -forward, D = +right, A = -right. Never invert A/D.
 */

export const PITCH_MIN = -1.25;
export const PITCH_MAX = 1.15;

export interface MoveBasis {
  forwardX: number;
  forwardZ: number;
  rightX: number;
  rightZ: number;
}

export function basisFromYaw(yaw: number): MoveBasis {
  return {
    forwardX: -Math.sin(yaw),
    forwardZ: -Math.cos(yaw),
    rightX: Math.cos(yaw),
    rightZ: -Math.sin(yaw),
  };
}

/**
 * Converts stick/key axes into a world-space XZ move vector.
 * moveForward: +1 = W / stick up. moveRight: +1 = D / stick right.
 * The result is clamped to unit length so diagonals are not faster.
 */
export function worldMoveFromInput(yaw: number, moveForward: number, moveRight: number): { x: number; z: number } {
  const b = basisFromYaw(yaw);
  let x = b.forwardX * moveForward + b.rightX * moveRight;
  let z = b.forwardZ * moveForward + b.rightZ * moveRight;
  const len = Math.hypot(x, z);
  if (len > 1) {
    x /= len;
    z /= len;
  }
  return { x, z };
}

/**
 * Applies a look delta. lookDeltaX > 0 when the mouse/right stick moves right,
 * lookDeltaY > 0 when it moves down. Moving right must turn the camera right.
 */
export function applyLook(yaw: number, pitch: number, lookDeltaX: number, lookDeltaY: number): { yaw: number; pitch: number } {
  let nextYaw = yaw - lookDeltaX;
  if (nextYaw > Math.PI) nextYaw -= Math.PI * 2;
  else if (nextYaw < -Math.PI) nextYaw += Math.PI * 2;
  const nextPitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, pitch - lookDeltaY));
  return { yaw: nextYaw, pitch: nextPitch };
}

/** Unit 3D aim vector for a given yaw/pitch (pitch > 0 looks up). */
export function aimVector(yaw: number, pitch: number): { x: number; y: number; z: number } {
  const cp = Math.cos(pitch);
  return { x: -Math.sin(yaw) * cp, y: Math.sin(pitch), z: -Math.cos(yaw) * cp };
}

export interface DirectionKeys {
  w?: boolean;
  a?: boolean;
  s?: boolean;
  d?: boolean;
}

/** WASD -> semantic axes. */
export function keysToAxes(keys: DirectionKeys): { moveForward: number; moveRight: number } {
  return {
    moveForward: (keys.w ? 1 : 0) - (keys.s ? 1 : 0),
    moveRight: (keys.d ? 1 : 0) - (keys.a ? 1 : 0),
  };
}
