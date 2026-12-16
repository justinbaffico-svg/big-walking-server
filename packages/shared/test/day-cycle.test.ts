import { describe, expect, it } from 'vitest';
import {
  createIslandSim, DAY_CYCLE_SECONDS, dayPhase, SnapshotEncoder, SnapshotMirror,
  timeOfDayOffset, validateIslandSave,
} from '../src';

const island = (mirror = false) => createIslandSim({ puzzles: [], scatter: false, mirror });

describe('shared fifteen-minute island day', () => {
  it('passes every art phase and wraps back to midday after exactly fifteen minutes', () => {
    expect(DAY_CYCLE_SECONDS).toBe(900);
    for (const [label, phase] of [['day', 0], ['sunset', 0.25], ['night', 0.5], ['dawn', 0.75]] as const) {
      expect(dayPhase(0, timeOfDayOffset(label))).toBe(phase);
      expect(dayPhase(900, timeOfDayOffset(label))).toBe(phase);
    }
    expect(dayPhase(-225)).toBe(0.75);
    expect(timeOfDayOffset('invalid')).toBe(0);
    expect(timeOfDayOffset(450)).toBe(0);
  });

  it('gives two mirrors the same phase at the same server t despite different join times and local clocks', () => {
    const server = island();
    server.dayOffset = timeOfDayOffset('sunset');
    const encoder = new SnapshotEncoder();
    encoder.encode(server.snapshot());
    const a = new SnapshotMirror(), b = new SnapshotMirror();
    const simA = island(true), simB = island(true);
    simA.applySnapshot(a.reset(encoder.full()), null);
    server.tick(0.05);
    simA.applySnapshot(a.apply(encoder.encode(server.snapshot()))!, null);
    // Late join has no knowledge of client A's local runtime or previous world tick.
    simB.time = 8123;
    simB.dayOffset = timeOfDayOffset('night');
    simB.applySnapshot(b.reset(encoder.full()), null);
    expect(dayPhase(simA.time, simA.dayOffset)).toBe(dayPhase(simB.time, simB.dayOffset));
    server.tick(0.05);
    const delta = encoder.encode(server.snapshot());
    expect(delta.dayOffset).toBeUndefined(); // No new clock payload on ordinary ticks.
    simA.applySnapshot(a.apply(delta)!, null);
    simB.applySnapshot(b.apply(delta)!, null);
    expect(simA.time).toBe(server.time);
    expect(simB.time).toBe(server.time);
    expect(dayPhase(simA.time, simA.dayOffset)).toBe(dayPhase(server.time, server.dayOffset));
    expect(dayPhase(simB.time, simB.dayOffset)).toBe(dayPhase(server.time, server.dayOffset));
  });

  it('propagates a changed offset through a delta and a later full resync', () => {
    const sim = island(), encoder = new SnapshotEncoder(), mirror = new SnapshotMirror();
    encoder.encode(sim.snapshot());
    mirror.reset(encoder.full());
    sim.dayOffset = timeOfDayOffset('dawn');
    const delta = encoder.encode(sim.snapshot());
    expect(delta.dayOffset).toBe(675);
    expect(mirror.apply(delta)!.dayOffset).toBe(675);
    expect(encoder.full().snapshot.dayOffset).toBe(675);
    expect(encoder.encode(sim.snapshot()).dayOffset).toBeUndefined();
  });

  it('saves current phase, resumes it with reset sim time, and advances only with resumed play', () => {
    const sim = island();
    sim.time = 1743.25;
    sim.dayOffset = timeOfDayOffset('dawn');
    const phase = dayPhase(sim.time, sim.dayOffset);
    const save = JSON.parse(JSON.stringify(sim.exportSave()));
    expect(save.dayOffset).toBeCloseTo(phase * DAY_CYCLE_SECONDS, 10);
    // Saved date may be arbitrarily old: elapsed calendar time is not play time.
    save.savedAt = '2020-01-01T00:00:00.000Z';
    const resumed = island();
    resumed.time = 59;
    resumed.importSave(save);
    expect(resumed.time).toBe(0);
    expect(dayPhase(resumed.time, resumed.dayOffset)).toBeCloseTo(phase, 12);
    resumed.tick(0.05);
    expect(dayPhase(resumed.time, resumed.dayOffset)).toBeCloseTo(dayPhase(0.05, save.dayOffset), 12);
    const secondResume = island();
    secondResume.importSave(resumed.exportSave());
    expect(dayPhase(secondResume.time, secondResume.dayOffset)).toBeCloseTo(dayPhase(resumed.time, resumed.dayOffset), 12);
  });

  it('imports old version-one saves at midday and bounds untrusted saved offsets', () => {
    const save = island().exportSave();
    delete save.dayOffset;
    const sim = island();
    sim.dayOffset = 450;
    sim.importSave(save);
    expect(dayPhase(sim.time, sim.dayOffset)).toBe(0);
    for (const value of [-1, 901, NaN, Infinity, '450', null]) {
      expect(() => validateIslandSave({ ...save, dayOffset: value })).toThrow();
    }
    expect(validateIslandSave({ ...save, dayOffset: 900 }).dayOffset).toBe(0);
  });
});
