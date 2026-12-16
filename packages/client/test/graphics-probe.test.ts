import { afterEach, expect, it, vi } from 'vitest';
import { GraphicsProbe, summarizeFrames } from '../src/core/GraphicsProbe';
afterEach(() => vi.useRealTimers());
it('computes FPS by elapsed time and reports p95 plus actual render submissions', () => {
  const stats = summarizeFrames([.01,.02,.03,.04], [100,200,300,400], [2,4,6,8]);
  expect(stats).toEqual({fps:40, meanMs:25, p95Ms:40, frames:4, seconds:.1, triangles:250, drawCalls:5, excludedGaps:0});
});
it('ignores hidden-frame gaps and times out rather than fabricating results', async () => {
  vi.useFakeTimers();
  const probe = new GraphicsProbe();
  const pending = probe.measure(1);
  probe.frame(3, 99999, 999, true); probe.frame(.5, 100, 2, false);
  probe.frame(.5, 1000, 10, true); probe.frame(.5, 2000, 20, true);
  expect(await pending).toMatchObject({fps:2, triangles:1500, drawCalls:15, excludedGaps:2});
  const noFrames = probe.measure(1);
  const rejected = expect(noFrames).rejects.toThrow('No complete visible-frame sample');
  await vi.advanceTimersByTimeAsync(20000); await rejected;
});
