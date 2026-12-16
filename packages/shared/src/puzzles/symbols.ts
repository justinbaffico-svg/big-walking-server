/** Hand-drawn brush symbols painted on white foam tablets (rendered client-side onto <canvas> textures). */
export const SYMBOLS = ['starburst', 'clover', 'spiral', 'slash', 'triangle', 'wave', 'dots', 'squiggle', 'circle'] as const;
export type SymbolName = (typeof SYMBOLS)[number];

/** Lockbox / dial symbols for Puzzle 04. */
export const SHAPES = ['triangle', 'circle', 'square'] as const;

export function shuffle<T>(arr: T[], rand: () => number): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Deal five distinct pictures, switches or sounds when the crew closes the room.
 * No position can be solved by remembering that slot from the preceding attempt.
 */
export function dealFive(poolSize: number, rand: () => number, previous: readonly number[] = []): number[] {
  const pool = Array.from({ length: poolSize }, (_, i) => i);
  for (let attempt = 0; attempt < 24; attempt++) {
    const next = shuffle(pool, rand).slice(0, 5);
    if (next.every((value, i) => value !== previous[i])) return next;
  }
  // A constant test RNG must not hang the simulation. A rotation has no fixed
  // positions because the previous five values are distinct.
  return [...previous.slice(1), previous[0]];
}
