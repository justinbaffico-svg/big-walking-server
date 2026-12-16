import { describe, expect, it } from 'vitest';
import { aimVector, applyLook, basisFromYaw, keysToAxes, worldMoveFromInput } from '../src/math/movement';

const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 10);

describe('right-handed WASD movement basis (VISUAL_AND_MOTION_BIBLE.md §2)', () => {
  const move = (keys: Parameters<typeof keysToAxes>[0], yaw = 0) => {
    const { moveForward, moveRight } = keysToAxes(keys);
    return worldMoveFromInput(yaw, moveForward, moveRight);
  };

  it('uses forward = (-sin, -cos) and right = (cos, -sin)', () => {
    for (const yaw of [0, 0.3, 1, -2, Math.PI]) {
      const b = basisFromYaw(yaw);
      close(b.forwardX, -Math.sin(yaw));
      close(b.forwardZ, -Math.cos(yaw));
      close(b.rightX, Math.cos(yaw));
      close(b.rightZ, -Math.sin(yaw));
      // right = cross(forward, up) = (-forwardZ, forwardX)
      close(b.rightX, -b.forwardZ);
      close(b.rightZ, b.forwardX);
    }
  });

  it('at yaw = 0: W -> -Z (forward)', () => {
    const m = move({ w: true });
    close(m.x, 0);
    close(m.z, -1);
  });

  it('at yaw = 0: S -> +Z (backward)', () => {
    const m = move({ s: true });
    close(m.x, 0);
    close(m.z, 1);
  });

  it('at yaw = 0: D -> +X (right), never inverted', () => {
    const m = move({ d: true });
    close(m.x, 1);
    close(m.z, 0);
  });

  it('at yaw = 0: A -> -X (left), never inverted', () => {
    const m = move({ a: true });
    close(m.x, -1);
    close(m.z, 0);
  });

  it('D stays to the right of W for any heading (screen-right = forward x up)', () => {
    for (let yaw = -Math.PI; yaw <= Math.PI; yaw += 0.25) {
      const f = move({ w: true }, yaw);
      const r = move({ d: true }, yaw);
      // y-component of cross(forward, right) must be negative in a right-handed Y-up world
      // (right is a clockwise quarter-turn of forward when viewed from above).
      expect(f.z * r.x - f.x * r.z).toBeLessThan(0);
      close(r.x, -f.z);
      close(r.z, f.x);
    }
  });

  it('diagonals are normalised', () => {
    const m = move({ w: true, d: true });
    close(Math.hypot(m.x, m.z), 1);
    expect(m.x).toBeGreaterThan(0);
    expect(m.z).toBeLessThan(0);
  });

  it('moving the mouse right turns the camera right', () => {
    const { yaw } = applyLook(0, 0, 0.1, 0);
    close(yaw, -0.1);
    const f = basisFromYaw(yaw);
    expect(f.forwardX).toBeGreaterThan(0);
  });

  it('moving the mouse down looks down and pitch is clamped', () => {
    expect(applyLook(0, 0, 0, 0.2).pitch).toBeCloseTo(-0.2);
    expect(applyLook(0, 0, 0, 10).pitch).toBeCloseTo(-1.25);
    expect(applyLook(0, 0, 0, -10).pitch).toBeCloseTo(1.15);
  });

  it('aim vector agrees with the movement forward vector', () => {
    const a = aimVector(0.7, 0);
    const b = basisFromYaw(0.7);
    close(a.x, b.forwardX);
    close(a.z, b.forwardZ);
    expect(aimVector(0, 0.5).y).toBeGreaterThan(0);
  });
});
