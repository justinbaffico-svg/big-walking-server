import { describe, expect, it } from 'vitest';
import { createIslandSim, DAY_CYCLE_SECONDS, dayPhase, timeOfDayOffset, type TimeOfDay } from '@bigwalk/shared';
import { Game } from '../src/game/Game';

const game = (online: boolean, tod?: TimeOfDay) => new Game({ online, tod, bots: 0, name: 'Clock test' });
const room = () => createIslandSim({ puzzles: [], scatter: false });

describe('Game consumes the island day', () => {
  it.each(['day', 'sunset', 'night', 'dawn'] as const)('starts offline %s at its URL test offset, then uses play time', (tod) => {
    const solo = game(false, tod);
    expect(solo.sim.dayOffset).toBe(timeOfDayOffset(tod));
    expect(solo.dayPhase).toBe(dayPhase(0, timeOfDayOffset(tod)));
    for (let i = 0; i < 20; i++) solo.update(0.05);
    expect(solo.dayPhase).toBeCloseTo(dayPhase(1, timeOfDayOffset(tod)), 12);
    expect(solo.dayPhase).not.toBe(dayPhase(0, timeOfDayOffset(tod)));
  });

  it('ignores a personal online test offset and adopts the authoritative island clock on welcome', () => {
    const online = game(true, 'night');
    expect(online.sim.dayOffset).toBe(0);
    expect(online.dayPhase).toBe(0);
    const server = room();
    server.time = 218.75;
    server.dayOffset = timeOfDayOffset('dawn');
    online.receiveSnapshot(server.snapshot(), 9000, true);
    expect(online.sim.time).toBe(server.time);
    expect(online.sim.dayOffset).toBe(server.dayOffset);
    expect(online.dayPhase).toBe(dayPhase(server.time, server.dayOffset));
  });

  it('gives two Game mirrors identical phase at the same server time despite different personal shortcuts and ages', () => {
    const a = game(true, 'night'), b = game(true, 'sunset');
    a.update(0.2);
    a.update(0.2);
    b.update(0.01);
    const server = room();
    server.time = 889.125;
    server.dayOffset = 222.75;
    a.receiveSnapshot(server.snapshot(), 10, true);
    b.receiveSnapshot(server.snapshot(), 1000, true);
    expect(a.dayPhase).toBe(b.dayPhase);
    expect(a.dayPhase).toBe(dayPhase(server.time, server.dayOffset));
    a.update(1 / 144);
    b.update(1 / 30);
    server.time += 0.05;
    a.receiveSnapshot(server.snapshot(), 10.05);
    b.receiveSnapshot(server.snapshot(), 1000.05);
    expect(a.dayPhase).toBe(b.dayPhase);
    expect(a.dayPhase).toBe(dayPhase(server.time, server.dayOffset));
    expect(a.sim.dayOffset).toBe(server.dayOffset);
    expect(b.sim.dayOffset).toBe(server.dayOffset);
  });

  it('holds online lighting before the first snapshot and bounds prediction on a stalled or disconnected link', () => {
    const online = game(true, 'night');
    online.update(0.2);
    expect(online.sim.time).toBe(0.2); // Mirror physics is free to predict independently.
    expect(online.dayPhase).toBe(0); // Lighting cannot invent a room clock before welcome.
    const server = room();
    server.time = 85;
    server.dayOffset = timeOfDayOffset('night');
    online.receiveSnapshot(server.snapshot(), 100, true);
    online.update(0.05);
    expect(online.dayPhase).toBeCloseTo(dayPhase(85.05, server.dayOffset), 12);
    for (let i = 0; i < 100; i++) online.update(0.1);
    expect(online.sim.time).toBeGreaterThan(90);
    expect(online.dayPhase).toBe(dayPhase(85.1, server.dayOffset));
    online.setHud({ status: 'Disconnected — reload to rejoin' });
    for (let i = 0; i < 100; i++) online.update(0.1);
    expect(online.dayPhase).toBe(dayPhase(85.1, server.dayOffset));
    server.time = 105;
    online.receiveSnapshot(server.snapshot(), 120);
    expect(online.dayPhase).toBe(dayPhase(105, server.dayOffset));
  });

  it('lets a restored offline island resume its saved phase rather than the new URL shortcut', () => {
    const prior = game(false, 'dawn');
    prior.sim.time = DAY_CYCLE_SECONDS + 87.125;
    const phase = prior.dayPhase;
    const save = prior.sim.exportSave();
    const resumed = game(false, 'day');
    // Save imports happen before joining players; clearing this local practice fixture models that path.
    resumed.sim.players.clear();
    resumed.sim.importSave(save);
    expect(resumed.sim.time).toBe(0);
    expect(resumed.dayPhase).toBeCloseTo(phase, 12);
  });
});
