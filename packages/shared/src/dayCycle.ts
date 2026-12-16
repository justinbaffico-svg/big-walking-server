/** One island day is fifteen minutes of simulation/play time; offline time never advances a save. */
export const DAY_CYCLE_SECONDS = 15 * 60;
export type TimeOfDay = 'day' | 'sunset' | 'night' | 'dawn';

/** Normalized cyclic phase: midday 0, golden hour 1/4, night 1/2, dawn 3/4. */
export function dayPhase(t: number, offset = 0): number {
  const seconds = t + offset;
  return ((seconds % DAY_CYCLE_SECONDS) + DAY_CYCLE_SECONDS) % DAY_CYCLE_SECONDS / DAY_CYCLE_SECONDS;
}

/** Deliberate URL test shortcut, applied only offline or when creating a new island. */
export function timeOfDayOffset(value: unknown): number {
  switch (value) {
    case 'sunset': return DAY_CYCLE_SECONDS / 4;
    case 'night': return DAY_CYCLE_SECONDS / 2;
    case 'dawn': return DAY_CYCLE_SECONDS * 3 / 4;
    default: return 0;
  }
}
