import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('keeps the checked-in checkpoint cheat sheet identical to its shared catalog', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const output = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/generate-cheat-sheet.ts', '--check'], { cwd: root, encoding: 'utf8' });
  expect(output).toContain('matches the catalog');
});
