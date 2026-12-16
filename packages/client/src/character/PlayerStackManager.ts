import type { PlayerState, WorldSim } from '@bigwalk/shared';

export type StackRole = 'solo' | 'base' | 'middle' | 'top';

export interface StackInfo {
  role: StackRole;
  level: number;
  /** Who stands on my shoulders. */
  rider: PlayerState | null;
  /** Whose shoulders I stand on. */
  below: PlayerState | null;
}

/**
 * Multi-player shoulder stacking (ref: bigwalk_jun26_07). The simulation owns who stands on whom;
 * this resolves each character's role in its totem pole so the rig can pose it: the base braces with
 * both hands gripping the rider's ankles, riders straddle the head below with dangling legs.
 */
export const PlayerStackManager = {
  info(sim: WorldSim, p: PlayerState): StackInfo {
    const rider = sim.riderOf(p.id) ?? null;
    const below = p.ridingOn ? sim.players.get(p.ridingOn) ?? null : null;
    const level = sim.stackLevel(p);
    const role: StackRole = below ? (rider ? 'middle' : 'top') : rider ? 'base' : 'solo';
    return { role, level, rider, below };
  },

  /** Visual drop so a rider's pelvis rests on the head below (sim keeps the full reach height). */
  riderSink: 0.32,

  /** Whole-stack wobble: higher stacks sway more, and sway when the base walks. */
  wobble(level: number, time: number, baseSpeed: number): { x: number; z: number } {
    if (level === 0) return { x: 0, z: 0 };
    const amp = 0.025 * level * (1 + Math.min(baseSpeed, 3) * 0.6);
    return { x: Math.sin(time * 2.3 + level) * amp, z: Math.cos(time * 1.7 + level * 2) * amp };
  },
};
