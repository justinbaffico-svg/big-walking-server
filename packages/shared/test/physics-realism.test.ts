import { describe, expect, it } from 'vitest';
import {
  BODY_HEIGHT, ITEM_PHYSICS, ITEM_RADIUS, SPRINT_SPEED, TURN_HOUSE, WALK_SPEED, SnapshotEncoder, SnapshotMirror, WorldSim,
  createIslandSim, findFocus, handsPos, itemCarryPosition, lookAt, rotateY,
  type ItemKind, type PlayerState,
} from '../src';

const DT = 0.05;
const FLOOR = 20;
const advance = (sim: WorldSim, seconds: number) => {
  for (let i = 0; i < Math.round(seconds / DT); i++) sim.tick(DT);
};

function platform() {
  const sim = new WorldSim({ plugins: [], scatter: false });
  sim.physics.add({ kind: 'box', x: 0, z: 0, hx: 50, hz: 50, yaw: 0, y0: FLOOR - 1, y1: FLOOR });
  return sim;
}

function carry(sim: WorldSim, p: PlayerState, kind: ItemKind) {
  const item = sim.spawnItem({ kind, x: p.x, y: p.y + 1, z: p.z });
  expect(sim.giveItem(item.id, p.id)).toBe(true);
  return item;
}

describe('heavy ball release and kicks', () => {
  it('drops straight down from the carry anchor despite a charged upward throw at the cup', () => {
    const sim = createIslandSim({ puzzles: ['20-heavy-ball-relay'], scatter: false });
    const relay = sim.puzzles.get('20-heavy-ball-relay')!;
    const ball = sim.items.get(relay.state.ballId)!;
    const cup = relay.geom.points.cup;
    const p = sim.addPlayer('finisher', { x: cup.x, z: cup.z + 0.95, yaw: 0 });
    expect(sim.giveItem(ball.id, p.id)).toBe(true);
    const release = itemCarryPosition(ball, p);
    sim.act(p.id, { type: 'throw', dir: { x: 0, y: 1, z: 0 }, power: 15 });
    expect(p.carrying).toBeNull();
    expect(ball).toMatchObject({
      ...release, vx: 0, vy: 0, vz: 0, carriedBy: null, thrownBy: null, thrownAt: sim.time, resting: false,
    });
    expect(sim.drainEvents()).toContainEqual(expect.objectContaining({ type: 'sfx', name: 'clunk' }));
    advance(sim, 0.15);
    expect(ball.vy).toBeLessThan(0);
    expect(relay.solved).toBe(false);
    expect(sim.socketOccupant('p20:cup')).toBeUndefined();
    advance(sim, 1);
    expect(sim.socketOccupant('p20:cup')).toBe(ball);
  });

  it('refuses a held kick and gives a resting ball only a dull horizontal nudge', () => {
    const sim = platform();
    const p = sim.addPlayer('kicker', { x: 0, z: 0, yaw: 0 });
    const ball = carry(sim, p, 'heavyBall');
    sim.act(p.id, { type: 'kick' });
    advance(sim, 0.35);
    expect(ball).toMatchObject({ carriedBy: p.id, vx: 0, vy: 0, vz: 0 });
    sim.act(p.id, { type: 'drop' });
    advance(sim, 1);
    expect(ball.resting).toBe(true);
    sim.drainEvents();
    sim.act(p.id, { type: 'kick' });
    advance(sim, 0.35);
    expect(ball.resting).toBe(false);
    expect(ball.thrownBy).toBeNull();
    expect(ball.vz).toBeLessThan(0);
    expect(Math.hypot(ball.vx, ball.vz)).toBeLessThanOrEqual(1.2);
    expect(ball.vy).toBe(0);
    expect(ball.y).toBe(FLOOR + ITEM_RADIUS.heavyBall);
    expect(sim.drainEvents()).toContainEqual(expect.objectContaining({ type: 'sfx', name: 'clunk' }));
  });

  it('caps sprint foot contact too', () => {
    const sim = platform();
    const p = sim.addPlayer('runner', { x: 0, z: 0 });
    const ball = sim.spawnItem({ kind: 'heavyBall', x: 0, y: FLOOR + ITEM_RADIUS.heavyBall, z: -1.15, resting: true });
    sim.movePlayer(p.id, { moveX: 0, moveZ: -1, sprint: true }, DT);
    sim.tick(DT);
    expect(ball.vz).toBeLessThan(0);
    expect(Math.hypot(ball.vx, ball.vz)).toBeLessThanOrEqual(1.2);
    expect(ball).toMatchObject({ vy: 0, thrownBy: null, y: FLOOR + ITEM_RADIUS.heavyBall });
  });
});

describe('teammate handoffs', () => {
  function pair() {
    const sim = platform();
    const a = sim.addPlayer('a', { x: 0, z: 0, yaw: 0 });
    const b = sim.addPlayer('b', { x: 0, z: -2.35, yaw: Math.PI });
    Object.assign(a, lookAt(a, handsPos(b)));
    Object.assign(b, lookAt(b, handsPos(a)));
    return { sim, a, b };
  }

  it.each(['heavyBall', 'walkie', 'gourd'] as const)('takes and hands back a %s at 2.35 m', kind => {
    const { sim, a, b } = pair();
    const item = carry(sim, a, kind);
    if (kind === 'walkie') {
      item.radioChannel = a.channel = 3;
      a.talking = true;
    }
    expect(findFocus(sim, b.id)).toMatchObject({ id: 'take:a', kind: 'player', verb: 'Take from teammate' });
    expect(findFocus(sim, a.id)).toMatchObject({ id: 'player:b', kind: 'player', verb: 'Hand over' });
    sim.act(b.id, { type: 'interact' }); // Resolve the offered Take on the authoritative path.
    expect(a.carrying).toBeNull();
    expect(b.carrying).toBe(item.id);
    expect(item.carriedBy).toBe(b.id);
    if (kind === 'walkie') {
      expect(a.talking).toBe(false);
      expect(b.channel).toBe(3);
    }
    sim.act(b.id, { type: 'interact', target: 'player:a' });
    expect(b.carrying).toBeNull();
    expect(a.carrying).toBe(item.id);
    expect(item.carriedBy).toBe(a.id);
  });

  it.each(['backpack', 'belt'] as const)('takes a spare %s into the hands of an already equipped teammate', kind => {
    const { sim, a, b } = pair();
    const item = carry(sim, a, kind);
    b[kind] = true;
    sim.act(b.id, { type: 'interact', target: 'take:a' });
    expect(b.carrying).toBe(item.id);
    expect(b[kind]).toBe(true);
    expect(a.carrying).toBeNull();
  });

  it('cannot take a worn mask', () => {
    const { sim, a, b } = pair();
    const mask = carry(sim, a, 'goldenHead');
    expect(findFocus(sim, b.id)).toBeNull();
    sim.act(b.id, { type: 'interact', target: 'take:a' });
    expect(a.carrying).toBe(mask.id);
    expect(b.carrying).toBeNull();
  });

  it('requires empty hands, line of sight and reach, and yields focus to a closer aimed-at item', () => {
    const { sim, a, b } = pair();
    const ball = carry(sim, a, 'heavyBall');
    const loose = sim.spawnItem({ kind: 'timer', x: 0, y: b.y + 1.8, z: b.z + 0.8, resting: true });
    Object.assign(b, lookAt(b, loose));
    expect(findFocus(sim, b.id)?.id).toBe(`item:${loose.id}`);
    sim.giveItem(loose.id, b.id);
    sim.act(b.id, { type: 'interact', target: 'take:a' });
    expect(b.carrying).toBe(loose.id);
    sim.socketItem(loose.id, 'test:occupied', loose);
    Object.assign(b, lookAt(b, handsPos(a)));
    const pane = { kind: 'box' as const, x: 0, z: -1.2, hx: 2, hz: 0.05, y0: FLOOR, y1: FLOOR + 3, yaw: 0, enabled: true };
    sim.physics.add(pane);
    expect(findFocus(sim, b.id)).toBeNull();
    sim.act(b.id, { type: 'interact', target: 'take:a' });
    expect(ball.carriedBy).toBe(a.id);
    pane.enabled = false;
    b.z = -2.41;
    expect(findFocus(sim, b.id)).toBeNull();
    sim.act(b.id, { type: 'interact', target: 'take:a' });
    expect(ball.carriedBy).toBe(a.id);
  });
});

describe('loose item materials', () => {
  it.each([
    { label: 'capsule push-out', yaw: 0, wallX: 2, wallZ: 2, speed: 5, start: -0.49 },
    { label: 'sweep across a thin wall', yaw: 0, wallX: 2, wallZ: 2, speed: 24, start: -0.65 },
    { label: 'sweep across a rotated wall', yaw: Math.PI / 6, wallX: 2, wallZ: 2, speed: 24, start: -0.65 },
  ])('keeps tangential direction during $label', ({ yaw, wallX, wallZ, speed, start }) => {
    const sim = platform();
    sim.physics.add({ kind: 'box', x: wallX, z: wallZ, hx: 0.06, hz: 4, y0: FLOOR, y1: FLOOR + 5, yaw });
    const offset = rotateY(start, 0, yaw);
    const velocity = rotateY(speed, 4, yaw);
    const item = sim.spawnItem({ kind: 'timer', x: wallX + offset.x, y: FLOOR + 2, z: wallZ + offset.z, vx: velocity.x, vz: velocity.z });
    sim.tick(DT);
    const local = rotateY(item.vx, item.vz, -yaw);
    expect(local.x).toBeCloseTo(-speed * ITEM_PHYSICS.timer.wallRestitution);
    expect(local.z).toBeCloseTo(4 * 0.78);
    expect(item.vy).toBeLessThan(0);
  });

  it.each([
    ['gourd', 20, true], ['timer', 20, true], ['walkie', 20, false], ['walkie', 30, true],
  ] as const)('%s on a %i° natural slope rolls=%s', (kind, degrees, rolls) => {
    const sim = new WorldSim({ plugins: [], scatter: false });
    const dome = { kind: 'dome' as const, x: 0, z: 0, y: FLOOR, h: 10, r: 25 };
    sim.physics.add(dome);
    const slope = Math.tan(degrees * Math.PI / 180);
    const x = dome.r * slope / Math.hypot(dome.h / dome.r, slope);
    const y = sim.physics.groundAt(x, 0, FLOOR + dome.h);
    expect(sim.physics.supportAt(x, 0, y).gx).toBeCloseTo(-slope);
    const item = sim.spawnItem({ kind, x, y: y + ITEM_RADIUS[kind], z: 0 });
    advance(sim, 0.75);
    if (rolls) {
      expect(item.x).toBeGreaterThan(x + 0.3);
      expect(item.y).toBeLessThan(y + ITEM_RADIUS[kind]);
      expect(item.resting).toBe(false);
    } else {
      expect(item).toMatchObject({ x, z: 0, vx: 0, vy: 0, vz: 0, resting: true });
    }
  });

  it.each(['gourd', 'timer', 'walkie', 'heavyBall'] as const)('%s settles on a flat pad', kind => {
    const sim = platform();
    const item = sim.spawnItem({ kind, x: 0, y: FLOOR + 1.5, z: 0 });
    advance(sim, 2);
    expect(item).toMatchObject({ x: 0, y: FLOOR + ITEM_RADIUS[kind], z: 0, vx: 0, vy: 0, vz: 0, resting: true });
  });
});

describe('drop momentum', () => {
  it.each([false, true])('inherits real strafe direction and caps a sprint (network transform=%s)', network => {
    const sim = platform();
    const p = sim.addPlayer('walker', { x: 0, z: 0, yaw: 0 });
    for (const sprint of [false, true]) {
      const item = carry(sim, p, 'walkie');
      const speed = sprint ? SPRINT_SPEED : WALK_SPEED;
      if (network) sim.setTransform(p.id, { ...p, x: p.x + speed * DT, speed });
      else sim.movePlayer(p.id, { moveX: 1, moveZ: 0, sprint }, DT);
      sim.act(p.id, { type: 'drop' });
      expect(item.vx).toBeCloseTo(Math.min(2, 0.35 * speed));
      expect(item).toMatchObject({ vy: 0, vz: 0, thrownBy: null });
    }
  });

  it.each(['stop', 'stale', 'teleport'] as const)('clears inherited momentum after %s', reason => {
    const sim = platform();
    const p = sim.addPlayer('walker', { x: 0, z: 0 });
    const item = carry(sim, p, 'walkie');
    sim.movePlayer(p.id, { moveX: 1, moveZ: 0, sprint: true }, DT);
    if (reason === 'stop') sim.movePlayer(p.id, { moveX: 0, moveZ: 0 }, DT);
    if (reason === 'stale') advance(sim, 0.3);
    if (reason === 'teleport') sim.setTransform(p.id, { ...p, x: p.x + 10, speed: SPRINT_SPEED });
    sim.act(p.id, { type: 'drop' });
    expect(item).toMatchObject({ vx: 0, vy: 0, vz: 0 });
  });
});

describe('hard-fall recovery', () => {
  it('slows movement on impact, initially blocks jumping and fully recovers', () => {
    const sim = platform();
    sim.physics.add({ kind: 'box', x: 0, z: 0, hx: 1.5, hz: 1.5, y0: FLOOR, y1: FLOOR + 5, yaw: 0 });
    const p = sim.addPlayer('faller', { x: 0, z: 0 });
    const run = { moveX: 1, moveZ: 0, sprint: true };
    for (let i = 0; i < 40 && p.fallImpactAt === undefined; i++) {
      sim.tick(DT);
      sim.movePlayer(p.id, run, DT);
    }
    const impact = p.fallImpactAt!;
    expect(impact).toBe(sim.time);
    expect(p.stumbleUntil).toBeCloseTo(impact + 0.65);
    sim.movePlayer(p.id, { ...run, jump: true }, DT);
    expect(p.speed).toBeCloseTo(SPRINT_SPEED * 0.25);
    expect(p).toMatchObject({ grounded: true, vy: 0 });
    advance(sim, 0.3);
    sim.movePlayer(p.id, { ...run, jump: true }, DT);
    expect(p.speed).toBeCloseTo(SPRINT_SPEED * (0.25 + 0.75 * 0.3 / 0.65));
    expect(p.grounded).toBe(true);
    advance(sim, 0.15);
    sim.movePlayer(p.id, { ...run, jump: true }, DT);
    expect(p.jumpAt).toBe(sim.time);
    expect(p.grounded).toBe(false);
    advance(sim, 0.25);
    sim.movePlayer(p.id, run, DT);
    expect(p.speed).toBeCloseTo(SPRINT_SPEED);
    expect(p.fallImpactAt).toBe(impact);
  });

  it('publishes network-transform impact fields to a mirrored local player', () => {
    const sim = platform();
    const p = sim.addPlayer('remote', { x: 0, z: 0 });
    const encoder = new SnapshotEncoder();
    const decoder = new SnapshotMirror();
    encoder.encode(sim.snapshot());
    decoder.reset(encoder.full());
    sim.setTransform(p.id, { ...p, y: FLOOR + 5, grounded: false });
    advance(sim, 0.6);
    sim.setTransform(p.id, { ...p, y: FLOOR, grounded: true, vy: 0 });
    expect(p.fallImpactAt).toBe(sim.time);
    expect(p.stumbleUntil).toBeCloseTo(sim.time + 0.65);
    const mirror = new WorldSim({ plugins: [], scatter: false, mirror: true });
    mirror.addPlayer(p.id);
    const snap = decoder.apply(encoder.encode(sim.snapshot()));
    expect(snap).not.toBeNull();
    mirror.applySnapshot(snap!, p.id);
    expect(mirror.players.get(p.id)).toMatchObject({ fallImpactAt: p.fallImpactAt, stumbleUntil: p.stumbleUntil });
  });
});

describe('indoor jump ceiling clearance', () => {
  it('raises the blue speaker house ceiling and keeps jumps under every indoor roof without clipping or getting flung', () => {
    expect(TURN_HOUSE.h).toBeGreaterThanOrEqual(4.0);

    const cases: Array<{ puzzle: string; spot: string; roofTag: string; ceilingLimit?: number }> = [
      { puzzle: '18-turnstile-house', spot: 'inL', roofTag: 'p18:roof' },
      { puzzle: '18-turnstile-house', spot: 'inR', roofTag: 'p18:roof' },
      { puzzle: '13-playground-kettles', spot: 'inK', roofTag: 'p13:roof' },
      { puzzle: '13-playground-kettles', spot: 'inB', roofTag: 'p13:roof' },
      { puzzle: '14-two-cliff-relay', spot: 'inA', roofTag: 'p14:a:roof' },
      { puzzle: '14-two-cliff-relay', spot: 'inB', roofTag: 'p14:b:roof' },
      { puzzle: '16-singing-booths', spot: 'hall', roofTag: 'p16:roof' },
      { puzzle: '16-singing-booths', spot: 'doorRoom', roofTag: 'p16:roof' },
      { puzzle: '12-seaside-elevator', spot: 'landing', roofTag: 'p12:roof' },
      { puzzle: '12-seaside-elevator', spot: 'inB', roofTag: 'p12:b-roof' },
    ];

    for (const { puzzle: puzzleId, spot: spotName } of cases) {
      const sim = createIslandSim({ puzzles: [puzzleId], scatter: false });
      const rt = sim.puzzles.get(puzzleId)!;
      const pt = rt.geom.points[spotName];
      const p = sim.addPlayer('jumper', { x: pt.x, z: pt.z });
      p.y = pt.y;
      const ceil = sim.physics.ceilingAt(pt.x, pt.z, pt.y, BODY_HEIGHT);
      expect(Number.isFinite(ceil), `${puzzleId}:${spotName} ceiling`).toBe(true);

      // Stationary repeated jumps for 3 seconds: must stay horizontally still and clear the roof.
      let maxY = p.y;
      for (let i = 0; i < 60; i++) {
        sim.tick(DT);
        sim.movePlayer(p.id, { moveX: 0, moveZ: 0, jump: i === 0 || i === 30 }, DT);
        maxY = Math.max(maxY, p.y);
        expect(p.y + BODY_HEIGHT, `${puzzleId}:${spotName} head`).toBeLessThan(ceil);
        expect(Math.hypot(p.x - pt.x, p.z - pt.z), `${puzzleId}:${spotName} drift`).toBeLessThan(0.3);
      }
      expect(maxY).toBeGreaterThan(pt.y + 0.4);
      expect(p.grounded).toBe(true);
      expect(p.vy).toBe(0);
      expect(p.y).toBeCloseTo(pt.y, 4);

      // Walking while jumping repeatedly for 3 seconds: must never clip above ceiling or leave the room.
      const w = sim.addPlayer('mover', { x: pt.x, z: pt.z });
      w.y = pt.y;
      for (let i = 0; i < 60; i++) {
        sim.tick(DT);
        sim.movePlayer(w.id, { moveX: 0.12, moveZ: 0.05, jump: i % 15 === 0 }, DT);
        const curCeil = sim.physics.ceilingAt(w.x, w.z, pt.y, BODY_HEIGHT);
        if (Number.isFinite(curCeil)) {
          expect(w.y + BODY_HEIGHT, `${puzzleId}:${spotName} move head`).toBeLessThan(curCeil);
        }
        expect(Math.hypot(w.x - pt.x, w.z - pt.z)).toBeLessThan(3.5);
      }
      for (let i = 0; i < 20; i++) {
        sim.tick(DT);
        sim.movePlayer(w.id, { moveX: 0, moveZ: 0, jump: false }, DT);
      }
      expect(w.grounded).toBe(true);
      expect(w.vy).toBe(0);
    }
  });
});
