import { expect, it } from 'vitest';
import { verifyWithBots } from '../../src/index';

it('reports an unmet completion condition even when the crew collected its reward', () => {
  let checks = 0;
  const report = verifyWithBots('20-heavy-ball-relay', {
    bots: 4, seed: 37, maxSeconds: 90,
    done() { checks++; return false; },
  });
  expect(checks).toBeGreaterThan(0);
  expect(report.rewardCollected).toBe(true);
  expect(report.solved).toBe(false);
  expect(report.seconds).toBeGreaterThanOrEqual(90);
});
