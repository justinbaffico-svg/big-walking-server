/** Dev measurement uses real animation-frame intervals and the preceding WebGL render's counters. */
export interface FrameMeasurement {
  fps: number; meanMs: number; p95Ms: number; frames: number; seconds: number;
  triangles: number; drawCalls: number; excludedGaps: number;
}

export function summarizeFrames(times: number[], triangles: number[], calls: number[], excludedGaps = 0): FrameMeasurement {
  const seconds = times.reduce((a, b) => a + b, 0);
  const sorted = [...times].sort((a, b) => a - b);
  return {
    fps: times.length / seconds, meanMs: seconds * 1000 / times.length,
    p95Ms: sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] * 1000,
    frames: times.length, seconds, triangles: triangles.reduce((a, b) => a + b, 0) / times.length,
    drawCalls: calls.reduce((a, b) => a + b, 0) / times.length, excludedGaps,
  };
}

export class GraphicsProbe {
  private capture: { times: number[]; triangles: number[]; calls: number[]; seconds: number; target: number; gaps: number; finish: (value: FrameMeasurement) => void } | null = null;

  measure(seconds = 5): Promise<FrameMeasurement> {
    if (this.capture) return Promise.reject(new Error('A measurement is already running'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.capture = null; reject(new Error('No complete visible-frame sample (browser may be throttled)')); }, Math.max(20000, seconds * 4000));
      this.capture = { times: [], triangles: [], calls: [], seconds: 0, target: seconds, gaps: 0, finish: (value) => { clearTimeout(timer); resolve(value); } };
    });
  }

  frame(dt: number, triangles: number, calls: number, active: boolean): void {
    const c = this.capture;
    if (!c) return;
    if (!active || !Number.isFinite(dt) || dt <= 0 || dt > 1) { c.gaps++; return; }
    c.times.push(dt); c.triangles.push(triangles); c.calls.push(calls); c.seconds += dt;
    if (c.seconds >= c.target) {
      this.capture = null;
      c.finish(summarizeFrames(c.times, c.triangles, c.calls, c.gaps));
    }
  }
}
