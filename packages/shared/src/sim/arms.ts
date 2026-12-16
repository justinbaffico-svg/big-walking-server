import type { ArmPose, ItemKind, PlayerState } from '../protocol';

export const ARM_POSES: readonly ArmPose[] = ['down', 'point', 'up', 'side'];

/** Two independent buttons give each arm four stable poses, including the side chord. */
export function armPoseFromButtons(point: boolean, raise: boolean): ArmPose {
  return point ? (raise ? 'side' : 'point') : (raise ? 'up' : 'down');
}

export function oneHanded(kind: ItemKind): boolean {
  return kind === 'key' || kind === 'keyBlank' || kind === 'walkie' || kind === 'kettle' || kind === 'speaker';
}

export function postureDrop(p: Pick<PlayerState, 'pose'>): number {
  return p.pose === 'crouch' ? 0.52 : p.pose === 'sit' ? 0.41 : 0;
}
