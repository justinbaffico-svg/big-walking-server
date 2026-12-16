import { PUZZLES, verifyWithBots } from '@bigwalk/shared';

/** `npm run bots` — headless 4-bot solve of every registered puzzle with a summary table. */
let failed = 0;
for (const p of PUZZLES) {
  if (p.rewardless) continue;
  const t0 = performance.now();
  const r = verifyWithBots(p.id, { bots: 4 });
  const ok = r.solved && r.rewardCollected;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${p.id.padEnd(28)} solved at ${String(r.solvedAt?.toFixed(1) ?? '-').padStart(6)}s sim  (${(performance.now() - t0).toFixed(0)} ms)`);
}
process.exit(failed ? 1 : 0);
