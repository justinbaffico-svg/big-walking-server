import { describe, expect, it } from 'vitest';
import { dayPhase, timeOfDayOffset, verifyWithBots } from '../../src';

/** Night view fixes must retain the real four-bot solver and physical reward contracts. */
describe('four-bot night-start regressions for adjusted puzzle sites', () => {
  it.each(['04-cave-telescope-box', '09-mountain-pose-telescopes', '12-seaside-elevator'])('%s still solves and collects its gourd', (id) => {
    const report = verifyWithBots(id, {
      bots: 4,
      seed: 3,
      maxSeconds: 300,
      prepare(sim) {
        sim.dayOffset = timeOfDayOffset('night');
        expect(dayPhase(sim.time, sim.dayOffset)).toBe(0.5);
      },
    });
    expect(report.solved, JSON.stringify(report)).toBe(true);
    expect(report.rewardCollected, JSON.stringify(report)).toBe(true);
  });
});
