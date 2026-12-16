import { describe, expect, it } from 'vitest';
import {
  CANNON,
  FAR,
  farFrame,
  terrainHeight,
  GOURD_COLORS,
  MAZE,
  OUTCROPS,
  POSES,
  ROOM,
  SWITCHES,
  STATION_A,
  STATION_B,
  createIslandSim,
  localFrame,
  verifyWithBots,
  type CannonState,
  type CheckerState,
  type MazeState,
  type PoseState,
  type RedTowerState,
  type WorldSim,
} from '../../src/index';
import { canReach, handsPos } from '../../src/sim/interaction';

/**
 * Sector 1 (Red Tower coast): 4-bot verification of puzzles 06–09 through the real shared sim, plus
 * checks that each puzzle's co-op constraint actually holds (no solo shortcuts).
 */

const CASES: Array<{ id: string; bots: number[] }> = [
  { id: '06-checkerboard-button-room', bots: [4, 3, 2] },
  { id: '07-yellow-maze-handoff', bots: [4, 3, 2] },
  { id: '08-train-cannon-catch', bots: [4, 3, 2] },
  { id: '09-mountain-pose-telescopes', bots: [4, 3, 2] },
];

for (const c of CASES) {
  describe(`verifyWithBots: ${c.id}`, () => {
    for (const bots of c.bots) {
      for (const seed of [1, 2, 3]) {
        it(`${bots} bots, seed ${seed}: solves and dispenses its gourd`, () => {
          const r = verifyWithBots(c.id, { bots, seed, maxSeconds: 300 });
          expect(r.solved, JSON.stringify(r)).toBe(true);
          expect(r.rewardCollected, JSON.stringify(r)).toBe(true);
        });
      }
    }
  });
}

function walk(sim: WorldSim, id: string, x: number, z: number, seconds: number, jump = false): void {
  for (let t = 0; t < seconds; t += 0.05) {
    const p = sim.players.get(id)!;
    const dx = x - p.x;
    const dz = z - p.z;
    const d = Math.hypot(dx, dz);
    sim.movePlayer(id, d > 0.1 ? { moveX: dx / d, moveZ: dz / d, sprint: true, jump } : { moveX: 0, moveZ: 0, jump }, 0.05);
    sim.tick(0.05);
  }
}

describe('06 checkerboard room', () => {
  it('high switches need a shoulder stack (out of reach from the floor, even at the top of a jump)', () => {
    const sim = createIslandSim({ puzzles: ['06-checkerboard-button-room'] });
    const rt = sim.puzzles.get('06-checkerboard-button-room')!;
    const L = localFrame(rt.geom.frame);
    SWITCHES.forEach((s, i) => {
      const it = sim.interactable(`p06:sw:${i}`)!;
      const stand = L.p(s.x + s.nx * 0.9, 0, s.z + s.nz * 0.9);
      const ground = { ...stand, y: rt.geom.frame.y } as any;
      const jumpPeak = { ...ground, y: ground.y + 1.25 };
      const rider = { ...ground, y: ground.y + 2.05 };
      if (s.level === 'high') {
        expect(canReach(jumpPeak, it.x, it.y, it.z, it.reach)).toBe(false);
        expect(canReach(rider, it.x, it.y, it.z, it.reach)).toBe(true);
      } else expect(canReach(ground, it.x, it.y, it.z, it.reach)).toBe(true);
    });
    expect(SWITCHES.length).toBe(24);
    expect(SWITCHES.filter((s) => s.level === 'high').length).toBeGreaterThan(0);
  });

  it('a missed window buzzes and resets the run', () => {
    const sim = createIslandSim({ puzzles: ['06-checkerboard-button-room'] });
    const rt = sim.puzzles.get('06-checkerboard-button-room')!;
    const s = rt.state as CheckerState;
    const start = sim.interactable('p06:start')!;
    sim.addPlayer('p', { x: start.x + 0.6, z: start.z + 0.6 });
    sim.act('p', { type: 'interact', target: 'p06:start' });
    expect(s.phase).toBe('warn');
    for (let t = 0; t < ROOM.warn + 10; t += 0.05) sim.tick(0.05);
    expect(s.faults).toBe(1);
    for (let t = 0; t < 3; t += 0.05) sim.tick(0.05);
    expect(s.phase).toBe('idle');
    expect(s.green.some(Boolean)).toBe(false);
  });
});

describe('07 yellow maze', () => {
  it('the gate blocks the left track until someone stands on its catwalk plate', () => {
    const sim = createIslandSim({ puzzles: ['07-yellow-maze-handoff'] });
    const rt = sim.puzzles.get('07-yellow-maze-handoff')!;
    const L = localFrame(rt.geom.frame);
    const a = L.p(-1.9, 0, 5.25);
    const b = L.p(-1.9, 0, 1.75);
    sim.addPlayer('runner', { x: a.x, z: a.z });
    walk(sim, 'runner', b.x, b.z, 4);
    const r = sim.players.get('runner')!;
    expect(Math.hypot(r.x - b.x, r.z - b.z)).toBeGreaterThan(1.2);
    // A spotter on the right plate sinks the gate.
    const s = rt.state as MazeState;
    const plate = rt.geom.points[`plate${s.wiring[0]}`];
    sim.addPlayer('spotter', { x: plate.x, z: plate.z });
    Object.assign(sim.players.get('spotter')!, { y: plate.y });
    walk(sim, 'runner', b.x, b.z, 4);
    expect(s.gates[0]).toBe(1);
    expect(Math.hypot(r.x - b.x, r.z - b.z)).toBeLessThan(0.6);
  });

  it('the timer fuse lights on pickup and the timer fizzles back if it leaves the maze', () => {
    const sim = createIslandSim({ puzzles: ['07-yellow-maze-handoff'] });
    const rt = sim.puzzles.get('07-yellow-maze-handoff')!;
    const s = rt.state as MazeState;
    const timer = sim.items.get(s.timerId)!;
    for (let i = 0; i < 20; i++) sim.tick(0.05);
    sim.addPlayer('p', { x: timer.x + 0.5, z: timer.z });
    sim.act('p', { type: 'interact', target: `item:${timer.id}` });
    sim.tick(0.05);
    expect(timer.carriedBy).toBe('p');
    expect(timer.fuseEnd).toBeGreaterThan(sim.time);
    const out = localFrame(rt.geom.frame).p(-6.4, 0, 10);
    walk(sim, 'p', out.x, out.z, 4);
    expect(timer.carriedBy).toBe(null);
    expect(timer.fuseEnd).toBe(null);
    expect(s.attempt).toBe(1);
  });

  it('looking through the window is not a pass and looking down during a real handoff never drops the timer', () => {
    const id = '07-yellow-maze-handoff';
    const sim = createIslandSim({ puzzles: [id] });
    const rt = sim.puzzles.get(id)!;
    const s = rt.state as MazeState;
    const L = localFrame(rt.geom.frame);
    const timer = sim.items.get(s.timerId)!;
    const runner = sim.addPlayer('runner', L.p(-1.9, 0, MAZE.windowZ));
    const catcher = sim.addPlayer('catcher', L.p(0.7, 0, MAZE.windowZ));
    Object.assign(runner, { yaw: L.yaw(-Math.PI / 2), pitch: -0.11 });
    Object.assign(catcher, L.p(0.7, 0, MAZE.windowZ), { yaw: L.yaw(Math.PI / 2), pitch: -0.465 });
    sim.giveItem(timer.id, runner.id);
    sim.tick(0.05);
    const deadline = timer.fuseEnd;

    // Both wrists extend through the opening at these distances (four-client replay).
    Object.assign(runner, L.p(-0.75, 0, MAZE.windowZ));
    sim.tick(0.05);
    expect.soft(s.passedWindow).toBe(false);
    runner.pitch = -0.695;
    sim.tick(0.05);
    sim.act(runner.id, { type: 'interact', target: 'player:catcher' });
    sim.tick(0.05);
    expect(timer.carriedBy).toBe(catcher.id);
    expect.soft(s.passedWindow).toBe(true);
    Object.assign(catcher, { yaw: L.yaw(-Math.PI / 2), pitch: -0.11 });
    sim.tick(0.05);
    expect(timer.carriedBy).toBe(catcher.id);
    expect(timer.fuseEnd).toBe(deadline);
    expect(s.attempt).toBe(0);
    expect(s.passedWindow).toBe(true);
  });

  it('four players can deliver a single maze reward on the playtest seed', () => {
    const result = verifyWithBots('07-yellow-maze-handoff', { bots: 4, seed: 3783437727, maxSeconds: 150 });
    expect(result).toMatchObject({ solved: true, rewardCollected: true });
  });

  it('the thick spine only lets a hand-off through the window', () => {
    const sim = createIslandSim({ puzzles: ['07-yellow-maze-handoff'] });
    const rt = sim.puzzles.get('07-yellow-maze-handoff')!;
    const L = localFrame(rt.geom.frame);
    const left = L.p(-1.3, 0, -1.75);
    const right = L.p(1.3, 0, -1.75);
    const a = sim.addPlayer('a', { x: left.x, z: left.z });
    const b = sim.addPlayer('b', { x: right.x, z: right.z });
    walk(sim, 'a', L.p(0, 0, -1.75).x, L.p(0, 0, -1.75).z, 1);
    walk(sim, 'b', L.p(0, 0, -1.75).x, L.p(0, 0, -1.75).z, 1);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(2.3);
  });

  it('the waist-high window shows the other track but no body can jump or crouch through it', () => {
    // Seen from 1st person: the sill sits below hand height and the lintel well above the eye.
    expect(MAZE.sillY).toBeLessThan(1.25);
    expect(MAZE.lintelY).toBeGreaterThan(1.98 + 0.3);
    for (const [crouch, dz] of [[false, 0], [false, 0.35], [false, -0.6], [true, 0]] as const) {
      const sim = createIslandSim({ puzzles: ['07-yellow-maze-handoff'] });
      const rt = sim.puzzles.get('07-yellow-maze-handoff')!;
      const L = localFrame(rt.geom.frame);
      const leftSide = L.p(-1.4, 0, MAZE.windowZ);
      const rightSide = L.p(1.4, 0, MAZE.windowZ);
      const goal = L.p(3, 0, MAZE.windowZ + dz);
      const start = L.p(-1.4, 0, MAZE.windowZ + dz);
      const a = sim.addPlayer('a', { x: start.x, z: start.z });
      if (crouch) sim.act('a', { type: 'crouch', on: true });
      // Fine steps so the brief part of the jump arc level with the sill is never skipped.
      for (let i = 0; i < 6 * 120; i++) {
        const dx = goal.x - a.x;
        const dz = goal.z - a.z;
        const d = Math.hypot(dx, dz);
        sim.movePlayer('a', { moveX: dx / d, moveZ: dz / d, sprint: true, jump: !crouch }, 1 / 120);
        sim.tick(1 / 120);
      }
      expect(Math.hypot(a.x - leftSide.x, a.z - leftSide.z), `crouch=${crouch} dz=${dz}`).toBeLessThan(Math.hypot(a.x - rightSide.x, a.z - rightSide.z));
    }
  });
});

describe('08 monorail cannon', () => {
  it('the gorge is too deep to wade straight across', () => {
    const sim = createIslandSim({ puzzles: ['08-train-cannon-catch'] });
    const p = sim.addPlayer('p', { x: STATION_A.x, z: STATION_A.z });
    walk(sim, 'p', STATION_B.x, STATION_B.z, 30);
    expect(Math.hypot(p.x - STATION_B.x, p.z - STATION_B.z)).toBeGreaterThan(20);
  });

  it('the platform pot rejects an unlaunched timer, and the fuse resets it', () => {
    const sim = createIslandSim({ puzzles: ['08-train-cannon-catch'] });
    const rt = sim.puzzles.get('08-train-cannon-catch')!;
    const s = rt.state as CannonState;
    const pot = sim.interactable('p08:pot')!;
    const timer = sim.items.get(s.timerId)!;
    sim.addPlayer('p', { x: pot.x + 0.8, z: pot.z });
    sim.giveItem(timer.id, 'p');
    sim.act('p', { type: 'interact', target: 'p08:pot' });
    expect(s.solved).toBe(false);
    expect(timer.carriedBy).toBe('p');
    // A running fuse alone is insufficient. Expiry resets the attempt.
    timer.fuseEnd = sim.time + CANNON.fuse;
    for (let t = 0; t < CANNON.fuse + 0.5; t += 0.05) sim.tick(0.05);
    expect(timer.fuseEnd).toBe(null);
    expect(s.attempt).toBe(1);
  });

  it('only the sweet-spot elevation drops the timer into a net', () => {
    const sim = createIslandSim({ puzzles: ['08-train-cannon-catch'], seed: 4 });
    const rt = sim.puzzles.get('08-train-cannon-catch')!;
    const s = rt.state as CannonState;
    const fire = sim.interactable('p08:fire')!;
    sim.addPlayer('p', { x: fire.x, z: fire.z });
    const hits: number[] = [];
    for (let pitch = 0; pitch < CANNON.steps; pitch++) {
      const t = sim.items.get(s.timerId)!;
      t.fuseEnd = null;
      sim.socketItem(t.id, 'p08:breech', sim.interactable('p08:breech')!);
      Object.assign(s, { loaded: true, yaw: 2, pitch, netted: -1 });
      sim.act('p', { type: 'interact', target: 'p08:fire' });
      for (let k = 0; k < 120 && !t.resting; k++) sim.tick(0.05);
      if (s.netted >= 0) hits.push(pitch);
    }
    expect(hits).toEqual([s.sweet]);
  });
});

describe('09 pose outcrops', () => {
  it('a rock records a pose only when a separate overlook spotter watches it for 3 seconds', () => {
    const sim = createIslandSim({ puzzles: ['09-mountain-pose-telescopes'] });
    const rt = sim.puzzles.get('09-mountain-pose-telescopes')!;
    const s = rt.state as PoseState;
    const k = s.poses.indexOf(POSES.indexOf('sit'));
    const wrong = s.poses.indexOf(POSES.indexOf('point'));
    const top = rt.geom.points[`rock${k}`];
    const spot=rt.geom.points.plate;sim.addPlayer('spotter',{x:spot.x,z:spot.z});
    const p = sim.addPlayer('p', { x: OUTCROPS[k].x, z: OUTCROPS[k].z });
    p.y = sim.physics.groundAt(p.x, p.z, 99);
    expect(Math.abs(p.y - top.y)).toBeLessThan(0.5);
    sim.act('p', { type: 'point', on: true });
    for (let t = 0; t < 4; t += 0.05) sim.tick(0.05);
    expect(s.lit[k]).toBe(wrong === k);
    sim.act('p', { type: 'point', on: false });
    sim.act('p', { type: 'sit', on: true });
    for (let t = 0; t < 2.5; t += 0.05) sim.tick(0.05);
    expect(s.lit[k]).toBe(false);
    for (let t = 0; t < 1; t += 0.05) sim.tick(0.05);
    expect(s.lit[k]).toBe(true);
  });

  it('the overlook cabinet never reveals the field targets', () => {
    const sim = createIslandSim({ puzzles: ['09-mountain-pose-telescopes'] });
    const rt=sim.puzzles.get('09-mountain-pose-telescopes')!;
    const plate=rt.geom.points.plate;sim.addPlayer('p',{x:plate.x,z:plate.z});
    for(let i=0;i<30;i++)sim.tick(.05);
    expect(rt.state.shutter).toBe(0);expect(rt.state.solved).toBe(false);
  });
});

describe('Red Tower receiver', () => {
  it('4 bots deliver five red gourds and power the tower (green gourds are refused)', () => {
    const r = verifyWithBots('red-tower', {
      bots: 4,
      maxSeconds: 1000,
      prepare(sim) {
        const g = sim.puzzles.get('red-tower')!.geom;
        for (let i = 0; i < 5; i++) {
          const s = g.spawns[i % 4];
          sim.spawnItem({ kind: 'gourd', color: GOURD_COLORS.red, x: s.x + (i - 2) * 1.3, y: s.y + 1, z: s.z + 2.5 });
        }
      },
      done: (sim) => {
        const rt = sim.puzzles.get('red-tower')!;
        const courier = sim.players.get('bot1')!;
        const inside = rt.geom.points.mapInside;
        const tower = rt.state as RedTowerState;
        return tower.power >= 1 && tower.pots.filter(Boolean).length === 5 && tower.chain.stage === 5 &&
          rt.geom.interactables.every(it => it.enabled === false) &&
          Math.hypot(courier.x - inside.x, courier.z - inside.z) < 0.5;
      },
    });
    expect(r.solved, JSON.stringify(r)).toBe(true);
    expect(r.seconds, 'the key courier entered the Map Room before the timeout').toBeLessThan(1000);

    const sim = createIslandSim({ puzzles: ['red-tower'] });
    const pot = sim.interactable('tower:pot:0')!;
    sim.addPlayer('p', { x: pot.x + 1, z: pot.z });
    const green = sim.spawnItem({ kind: 'gourd', color: GOURD_COLORS.starter, x: pot.x, y: pot.y, z: pot.z });
    sim.giveItem(green.id, 'p');
    sim.act('p', { type: 'interact', target: 'tower:pot:0' });
    expect((sim.puzzles.get('red-tower')!.state as RedTowerState).pots[0]).toBe(null);
  });
});

describe('08 return relay', () => {
  it('keeps the three nets and the walking surface clear of the gorge wall', () => {
    const sim = createIslandSim({ puzzles: ['08-train-cannon-catch'], scatter: false });
    const field = farFrame(sim.puzzles.get('08-train-cannon-catch')!.geom.frame.yaw);
    for (let x = -FAR.half; x <= FAR.half; x += 0.5) {
      for (let z = -FAR.depth; z <= FAR.depth; z += 0.5) {
        const pt = field.p(x, FAR.top, z);
        expect(terrainHeight(pt.x, pt.z), 'field at ' + [x, z]).toBeLessThan(pt.y);
      }
    }
  });

  // Fixture starts just after a field return throw. Taking possession on the
  // ground is not a platform catch, even if the receiver walks upstairs later.
  it.each(['ground', 'rested', 'self', 'off-platform'] as const)('rejects the %s return even after a carry to the receiver', (how) => {
    const sim = createIslandSim({ puzzles: ['08-train-cannon-catch'], scatter: false });
    const rt = sim.puzzles.get('08-train-cannon-catch')!, g = rt.geom;
    const state = rt.state as CannonState, timer = sim.items.get(state.timerId)!;
    const runner = sim.addPlayer('runner', g.points.returnBase);
    const receiver = sim.addPlayer('receiver', g.points.returnBase);
    Object.assign(runner, g.points.returnBase);
    Object.assign(receiver, g.points.returnBase);
    Object.assign(state, { firedBy: 'receiver', fieldCarrier: 'runner', returnedBy: 'runner' });
    Object.assign(timer, { fuseEnd: 15, thrownBy: 'runner', thrownAt: sim.time });
    if (how === 'rested') {
      Object.assign(timer, { ...g.points.catchStand, resting: true, thrownBy: null });
      sim.tick(0.05);
    }
    if (how === 'self') {
      sim.giveItem(timer.id, runner.id);
      sim.tick(0.05);
      sim.act(runner.id, { type: 'drop' });
    }
    if (how === 'off-platform') {
      Object.assign(timer, { ...handsPos(receiver), thrownAt: sim.time - 0.25, vy: 4, resting: false });
      sim.tick(0.05);
      expect(timer.carriedBy).toBe(receiver.id);
    } else {
      sim.giveItem(timer.id, receiver.id);
      sim.tick(0.05);
    }
    Object.assign(receiver, g.points.catchStand);
    sim.tick(0.05);
    const pot = sim.interactable('p08:pot')!;
    Object.assign(receiver, { x: pot.x + 0.65, z: pot.z });
    sim.act(receiver.id, { type: 'interact', target: pot.id });
    expect(sim.drainEvents()).toContainEqual(expect.objectContaining({ type: 'sfx', name: 'buzz' }));
    expect(state.returnCaughtBy).toBeNull();
    expect(state.solved).toBe(false);
  });

  it('hides the false Take prompt and retires all controls after a successful return', () => {
    const sim = createIslandSim({ puzzles: ['08-train-cannon-catch'], scatter: false });
    const rt = sim.puzzles.get('08-train-cannon-catch')!;
    (rt.state as CannonState).solved = true;
    sim.tick(0.05);
    for (const button of rt.geom.interactables) expect(button.enabled, button.id).toBe(false);
  });

  it('still pays the 4-bot crew for a real pass onto the platform', () => {
    const result = verifyWithBots('08-train-cannon-catch', { bots: 4, seed: 122, maxSeconds: 300 });
    expect(result.solved && result.rewardCollected, JSON.stringify(result)).toBe(true);
  });
});
