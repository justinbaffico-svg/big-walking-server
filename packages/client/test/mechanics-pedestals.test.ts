import { describe, expect, it } from 'vitest';
import { createIslandSim, type PlayerState, type PuzzleRuntime } from '@bigwalk/shared';
import { buttonStyle, heldBy, mechanicsButtons } from '../src/puzzles/craft';

/**
 * PuzzleMechanics draws generic push-button furniture only where no view builds its own. The old `:btn:` rule also
 * caught p02, p10, p13, p14 and p15, so each of their buttons had a second pedestal at the same point (in game the
 * Mechanics pedestal's dark top pierced p02's own red pedestal and dome).
 */

const sim = createIslandSim({ scatter: false });
const runtimes = [...sim.puzzles.values()];
const owner = new Map<string, PuzzleRuntime>(runtimes.flatMap((rt) => rt.geom.interactables.map((it) => [it.id, rt] as const)));
const pressable = runtimes.flatMap((rt) => rt.geom.interactables).filter((it) => it.kind === 'hold' || it.kind === 'button');
const range = (prefix: string, n: number) => Array.from({ length: n }, (_, k) => `${prefix}${k}`);

describe('Mechanics push-button furniture', () => {
  it('dresses exactly the hub and Red Tower jar holds, the p01 buttons, the green-glass room and the p04 pedal', () => {
    const dressed = runtimes.flatMap((rt) => mechanicsButtons(rt).map((b) => b.it.id));
    expect(dressed.sort()).toEqual(
      [
        ...range('hub:btn:', 4),
        ...range('tower:btn:', 5),
        'p01:door:observer',
        'p01:door:workshop',
        'p01:submit',
        'p04:hold',
        ...range('tri:sw:', 5),
        'tri:door:in',
        'tri:door:out',
        'tri:submit',
      ].sort(),
    );
    expect(new Set(dressed).size).toBe(dressed.length);
  });

  it('leaves the buttons that p02, p10, p13, p14 and p15 build themselves to their views', () => {
    const own = pressable.filter((it) => /^p(02|10|13|14|15):btn:/.test(it.id));
    // The rule must stay meaningful: these interactables exist and still share the `:btn:` spelling.
    expect(own.map((it) => it.id.split(':')[0]).reduce<Record<string, number>>((n, p) => ({ ...n, [p]: (n[p] ?? 0) + 1 }), {})).toEqual({
      p02: 4,
      p10: 2,
      p13: 16,
      p14: 24,
      p15: 6,
    });
    for (const it of own) expect(buttonStyle(it, owner.get(it.id)!), it.id).toBeNull();
  });

  it('keeps the jar holds and the p04 pedal as yellow hold-dome pedestals, the jar ones facing out from the centre', () => {
    const holds = pressable.filter((it) => /^(hub|tower):btn:|^p04:hold$/.test(it.id));
    expect(holds).toHaveLength(10);
    for (const it of holds) {
      const rt = owner.get(it.id)!;
      const f = rt.geom.frame;
      expect(buttonStyle(it, rt), it.id).toMatchObject({ color: 'yellow', mount: 'pedestal', pictogram: 'hold-dome' });
      if (it.id !== 'p04:hold') expect(buttonStyle(it, rt)!.yaw).toBeCloseTo(Math.atan2(it.x - f.x, it.z - f.z), 12);
    }
  });

  it('shows a hold pressed only while someone holds it', () => {
    const player = (holding: string | null) => ({ holding }) as PlayerState;
    expect(heldBy([], 'hub:btn:0')).toBe(false);
    expect(heldBy([player(null), player('hub:btn:1')], 'hub:btn:0')).toBe(false);
    expect(heldBy([player(null), player('hub:btn:0')], 'hub:btn:0')).toBe(true);
    expect(heldBy(new Map([['a', player('hub:btn:0')]]).values(), 'hub:btn:0')).toBe(true);
  });
});
