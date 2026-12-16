import { describe, expect, it } from 'vitest';
import {
  CLIFF_FIXTURES,
  COUNT_SUPPLY,
  FINISH_Z,
  ITEM_RADIUS,
  PUZZLES,
  SIGNAL_COLUMNS,
  SPEAKER_RACK,
  cliffFixture,
  createIslandSim,
  decompose,
  dealFive,
  eyePos,
  findFocus,
  handsPos,
  itemCarryPosition,
  localFrame,
  lookAt,
  signalVisible,
  verifyWithBots,
  type BarnState,
  type CliffState,
  type CourseState,
  type DomeState,
  type HeavyBallState,
  type MirrorState,
  type PlaygroundState,
  type SeasideState,
  type SignalState,
  type SingingState,
  type TurnstileHouseState,
  type WorldSim,
} from '../../src/index';

/**
 * Authentic puzzles from the research encyclopedia, Sections 4.3-4.9: each scripted crew solves its
 * puzzle through the real shared simulation, and each information barrier actually holds.
 */
const NEW = [
  '10-orange-barn',
  '11-blue-signal',
  '12-seaside-elevator',
  '13-playground-kettles',
  '14-two-cliff-relay',
  '15-dome-mic-check',
  '16-singing-booths',
  '17-golden-head-course',
  '18-turnstile-house',
  '19-one-way-mirror',
  '20-heavy-ball-relay',
];

for (const id of NEW)
  describe(`verifyWithBots: ${id}`, () => {
    for (const bots of [4, 3, 2])
      for (const seed of [1, 2, 3])
        it(`${bots} bots, seed ${seed}: solves and dispenses its gourd`, () => {
          const r = verifyWithBots(id, { bots, seed, maxSeconds: 300 });
          expect(r.solved, JSON.stringify(r)).toBe(true);
          expect(r.rewardCollected, JSON.stringify(r)).toBe(true);
        });
  });

const tick = (sim: WorldSim, seconds: number) => {
  for (let t = 0; t < seconds - 1e-8; t += 0.05) sim.tick(0.05);
};
function world(id: string, seed = 2) {
  const sim = createIslandSim({ puzzles: [id], scatter: false, seed });
  const rt = sim.puzzles.get(id)!;
  const L = localFrame(rt.geom.frame);
  /** Puts a player at a local point (y above the pad), adding them if needed. */
  const put = (pid: string, x: number, y: number, z: number, yaw = 0) => {
    const at = L.p(x, y, z);
    const p = sim.players.get(pid) ?? sim.addPlayer(pid, { x: at.x, z: at.z });
    Object.assign(p, { x: at.x, y: at.y, z: at.z, yaw, vy: 0, grounded: true });
    return p;
  };
  const press = (pid: string, target: string) => {
    const it = sim.interactable(target)!;
    const p = sim.players.get(pid)!;
    Object.assign(p, { reach: undefined });
    sim.act(pid, { type: 'interact', target });
    return it;
  };
  return { sim, rt, L, put, press, s: () => rt.state };
}
/** Stand just in front of an interactable (between it and a local point) and press it. */
function pressFrom(w: ReturnType<typeof world>, pid: string, target: string, lx: number, lz: number, ly = 0) {
  w.put(pid, lx, ly, lz);
  const p = w.sim.players.get(pid)!;
  const it = w.sim.interactable(target)!;
  p.yaw = Math.atan2(-(it.x - p.x), -(it.z - p.z));
  w.sim.act(pid, { type: 'interact', target });
}

describe('registry', () => {
  it('registers every new puzzle once, on its own anchor, with unique interactable ids', () => {
    for (const id of NEW) expect(PUZZLES.filter((p) => p.id === id)).toHaveLength(1);
    const anchors = PUZZLES.map((p) => p.anchorId);
    expect(new Set(anchors).size).toBe(anchors.length);
    const sim = createIslandSim({ scatter: false });
    const ids = sim.allInteractables().map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('10 orange barn: dual buttons, soundproof glass, hidden post switch', () => {
  const barn = () => {
    const w = world('10-orange-barn');
    w.put('trapped', -4.6, 0, 3.0);
    w.put('partner', 4.6, 0, 3.0);
    return w;
  };
  it('one doorway button, or two presses too far apart, never drops the glass', () => {
    const w = barn();
    pressFrom(w, 'trapped', 'p10:btn:a', -4.6, 3.0);
    expect(w.s().door).toBe('open');
    tick(w.sim, 1.0);
    pressFrom(w, 'partner', 'p10:btn:b', 4.6, 3.0);
    expect(w.s().door).toBe('open');
    expect(w.rt.geom.doors!.every((d) => d.enabled === false)).toBe(true);
  });
  it('pressing together seals glass and west door: no voice across, dead walkies, caged rack', () => {
    const w = barn();
    pressFrom(w, 'trapped', 'p10:btn:a', -4.6, 3.0);
    pressFrom(w, 'partner', 'p10:btn:b', 4.6, 3.0);
    const s = w.s() as BarnState;
    expect(s.door).toBe('sealed');
    expect(w.rt.geom.doors!.every((d) => d.enabled)).toBe(true);
    const a = w.sim.players.get('trapped')!,
      b = w.sim.players.get('partner')!;
    expect(w.sim.proximityVoiceGain(a, b)).toBe(0);
    expect(w.sim.proximityVoiceGain(b, a)).toBe(0);
    expect(w.sim.walkieJammed(a)).toBe(true);
    expect(w.rt.geom.interactables.filter((i) => i.id.startsWith('p10:rack:')).every((i) => i.enabled === false)).toBe(true);
    // The trapped player can't walk out of the sealed west doorway.
    w.put('trapped', -3.5, 0, 3.6);
    const out = w.L.p(-3.5, 0, 6);
    w.sim.setTransform('trapped', { ...out, yaw: 0, pitch: 0, speed: 4, vy: 0, grounded: true });
    expect(a.z).not.toBeCloseTo(out.z, 1);
  });
  it('only the free side can press the hidden switch; it uncages the rack', () => {
    const w = barn();
    pressFrom(w, 'trapped', 'p10:btn:a', -4.6, 3.0);
    pressFrom(w, 'partner', 'p10:btn:b', 4.6, 3.0);
    pressFrom(w, 'trapped', 'p10:switch', -0.6, -2.4);
    expect((w.s() as BarnState).unlocked).toBe(false);
    pressFrom(w, 'partner', 'p10:switch', 0.72, -2.4);
    expect((w.s() as BarnState).unlocked).toBe(true);
    expect(w.rt.geom.interactables.filter((i) => i.id.startsWith('p10:rack:')).every((i) => i.enabled)).toBe(true);
  });
  it('the red reset lifts the glass, re-racks tiles and changes the pattern', () => {
    const w = barn();
    pressFrom(w, 'trapped', 'p10:btn:a', -4.6, 3.0);
    pressFrom(w, 'partner', 'p10:btn:b', 4.6, 3.0);
    const before = [...(w.s() as BarnState).targets];
    pressFrom(w, 'trapped', 'p10:reset', -1.0, 3.4);
    const s = w.s() as BarnState;
    expect(s.door).toBe('open');
    expect(s.targets).not.toEqual(before);
    expect(s.rack.every(Boolean)).toBe(true);
  });
});

describe('11 blue signal: split viewing angles and re-randomised flashes', () => {
  it('no spot in the arena can read more than one bank of five lamp faces', () => {
    const { rt, L } = world('11-blue-signal');
    let best = 0;
    for (let x = -9; x <= 9; x += 0.5)
      for (let z = -9; z <= 9; z += 0.5) {
        if (Math.hypot(x, z) > 9.6) continue;
        const eye = L.p(x, 2, z);
        best = Math.max(best, SIGNAL_COLUMNS.filter((_, k) => signalVisible(rt.geom, k, eye)).length);
      }
    expect(best).toBeLessThanOrEqual(5);
    const west = SIGNAL_COLUMNS.map((_, k) => signalVisible(rt.geom, k, rt.geom.points.west && { ...rt.geom.points.west, y: rt.geom.points.west.y + 2 }));
    expect(west.filter(Boolean)).toHaveLength(5);
    expect(west.slice(0, 5).every(Boolean)).toBe(true);
  });
  it('a submit before any flash is refused; a miss re-rolls the heads', () => {
    const w = world('11-blue-signal');
    pressFrom(w, 'a', 'p11:submit', 0.4, 6.2);
    expect((w.s() as SignalState).counter.phase).toBe('idle');
    w.put('east', 7.4, 0, 0);
    pressFrom(w, 'a', 'p11:start', -7.4, 0.6);
    tick(w.sim, 6);
    const s = w.s() as SignalState;
    expect(s.answer).toBe(s.total);
    const heads = JSON.stringify(s.heads);
    pressFrom(w, 'a', 'p11:submit', 0.4, 6.2);
    tick(w.sim, 6);
    expect(s.counter.phase).toBe('fail');
    expect(JSON.stringify(s.heads)).not.toBe(heads);
    expect(s.answer).toBeNull();
  });
});

describe('12 seaside houses: sealed counting house and rooftop board', () => {
  it('every count the screens can show fits on the seven-hook board with the tray supply', () => {
    for (const tri of [8, 10])
      for (let n = 11; n <= 29; n++) {
        const tiles = decompose(n, tri);
        if (!tiles.length) continue;
        expect(tiles.length).toBeLessThanOrEqual(7);
        for (let k = 0; k < 3; k++) expect(tiles.filter((t) => t === k).length).toBeLessThanOrEqual(COUNT_SUPPLY[k]);
        expect(tiles.reduce((a, t) => a + [tri, 5, 1][t], 0)).toBe(n);
      }
  });
  it('seals from inside, jams walkies, mutes voice; B cannot submit until A has a count', () => {
    const w = world('12-seaside-elevator');
    pressFrom(w, 'b', 'p12:submit', 2.34, 56.6, -1.81);
    expect((w.s() as SeasideState).counter.phase).toBe('idle');
    pressFrom(w, 'a', 'p12:seal', 1.5, -2.4);
    const s = w.s() as SeasideState;
    expect(s.door).toBe('sealed');
    const a = w.sim.players.get('a')!;
    w.put('outside', 0, 0, -6);
    expect(w.sim.walkieJammed(a)).toBe(true);
    expect(w.sim.proximityVoiceGain(a, w.sim.players.get('outside')!)).toBe(0);
    expect(w.sim.proximityVoiceGain(w.sim.players.get('outside')!, a)).toBe(0);
  });
  it('tiles ride the elevator up and cannot be touched while it is raised', () => {
    const w = world('12-seaside-elevator');
    pressFrom(w, 'a', 'p12:seal', 1.5, -2.4);
    const tile = [...w.sim.items.values()].find((i) => i.owner === '12-seaside-elevator')!;
    const hook = w.sim.interactable('p12:hook:3')!;
    w.sim.socketItem(tile.id, 'p12:hook:3', hook);
    (w.s() as SeasideState).hooks[3] = tile.id;
    const y0 = tile.y;
    w.put('a', 2.45, 3.4, 2.4);
    pressFrom(w, 'a', 'p12:raise', 2.45, 2.4, 3.4);
    tick(w.sim, 3);
    expect(tile.y).toBeGreaterThan(y0 + 3);
    expect(w.sim.interactable('p12:hook:3')!.enabled).toBe(false);
  });
});

describe('13 playground rooms: walkies at the door, kettles through the window', () => {
  it('walkies are dropped at the doorway, other things come in', () => {
    const w = world('13-playground-kettles');
    const p = w.put('a', -1.45, 0, 1.4);
    const radio = w.sim.spawnItem({ kind: 'walkie', ...p, y: p.y + 1 });
    w.sim.act('a', { type: 'interact', target: `item:${radio.id}` });
    expect(p.carrying).toBe(radio.id);
    for (let i = 0; i < 40; i++) w.sim.movePlayer('a', { moveX: -Math.sin(w.rt.geom.frame.yaw), moveZ: -Math.cos(w.rt.geom.frame.yaw) }, 0.05);
    expect(p.carrying).toBeNull();
    expect(radio.carriedBy).toBeNull();
  });
  it('sealed rooms: no voice through the window, presses count only for lit squares', () => {
    const w = world('13-playground-kettles');
    w.put('k', -2.2, 0, -1.2);
    w.put('b', 2.2, 0, -1.2);
    pressFrom(w, 'k', 'p13:door:k', -2.7, -0.9);
    const s = w.s() as PlaygroundState;
    expect(s.door).toBe('sealed');
    expect(w.sim.proximityVoiceGain(w.sim.players.get('k')!, w.sim.players.get('b')!)).toBe(0);
    const wrong = [...Array(16).keys()].find((i) => !s.lit.includes(i))!;
    const lit = s.lit.join();
    const kettles = [...w.sim.items.values()].filter(it => it.kind === 'kettle');
    s.lit.forEach((i, k) => {
      const socket = `p13:floor:${i}`;
      w.sim.socketItem(kettles[k].id, socket, w.sim.interactable(socket)!);
      s.floor[i] = kettles[k].id;
    });
    pressFrom(w, 'b', `p13:btn:${wrong}`, 1.6 + (wrong % 4) * 0.55, -4.9);
    expect(s.lit.join()).not.toBe(lit);
    expect(s.round).toBe(0);
  });
});

describe('14 two-cliff rooms: shouting distance, and no presses without a light-room crew', () => {
  it('room B mirrors room A turned half a circle, 24 distinct fixtures', () => {
    expect(CLIFF_FIXTURES).toHaveLength(24);
    const keys = new Set(CLIFF_FIXTURES.map((f) => `${f.u.toFixed(2)},${f.v.toFixed(2)},${f.y.toFixed(2)}`));
    expect(keys.size).toBe(24);
    for (let i = 0; i < 24; i++) {
      const a = cliffFixture(i, 'A'),
        b = cliffFixture(i, 'B');
      expect(b.x).toBeCloseTo(-a.x, 6);
      expect(b.z).toBeCloseTo(-a.z, 6);
    }
  });
  it('a button press with nobody in the light room does nothing; a wrong one empties the meter', () => {
    const w = world('14-two-cliff-relay');
    const s = w.s() as CliffState;
    const f = cliffFixture(s.lit, 'B');
    const standAt = (i: number) => {
      const c = cliffFixture(i, 'B');
      return [c.x + Math.sin(c.yaw) * 0.9, c.z + Math.cos(c.yaw) * 0.9] as const;
    };
    pressFrom(w, 'b', `p14:btn:${s.lit}`, ...standAt(s.lit), 5);
    expect(s.round).toBe(0);
    void f;
    w.put('a', 0, 5, -8);
    tick(w.sim, 0.1);
    pressFrom(w, 'b', `p14:btn:${s.lit}`, ...standAt(s.lit), 5);
    expect(s.round).toBe(1);
    const wrong = (s.lit + 1) % 24;
    pressFrom(w, 'b', `p14:btn:${wrong}`, ...standAt(wrong), 5);
    expect(s.round).toBe(0);
  });
  it('the two balcony cages are within easy shouting range', () => {
    const w = world('14-two-cliff-relay');
    const a = w.put('a', 0, 5, -3.1),
      b = w.put('b', 0, 5, 3.1);
    expect(w.sim.hearingGain(a, b)).toBeGreaterThan(0.8);
  });
});

describe('15 dome: noise-cancelling headphones and one live microphone', () => {
  it('seated under the headphones you hear only the live microphone, at any distance', () => {
    const w = world('15-dome-mic-check');
    const s = w.s() as DomeState;
    const listener = w.put('l', 0, 0, -6.4);
    w.sim.act('l', { type: 'sit', on: true });
    tick(w.sim, 0.1);
    expect(s.listening).toBe(true);
    const talk = (k: number) => w.rt.geom.points[`talk${k}`];
    const t = w.put('t', 0, 0, -5.4);
    expect(w.sim.hearingGain(t, listener)).toBe(0);
    const live = talk(s.live);
    Object.assign(t, { x: live.x, z: live.z, y: live.y });
    expect(w.sim.hearingGain(t, listener)).toBe(1);
    const other = talk((s.live + 1) % 6);
    Object.assign(t, { x: other.x, z: other.z, y: other.y });
    expect(w.sim.hearingGain(t, listener)).toBe(0);
    // Standing up takes the cans off.
    w.sim.act('l', { type: 'sit', on: false });
    tick(w.sim, 0.1);
    expect(w.sim.hearingGain(t, listener)).toBeGreaterThan(0.3);
  });
  it('requires a new signal for each round and resets on a confirmed wrong microphone', () => {
    const w = world('15-dome-mic-check');
    const s = w.s() as DomeState;
    const talker = w.put('t', 0, 0, 0);
    const listener = w.put('l', 0, 0, -6.4);
    const move = (k: number) => Object.assign(talker, w.rt.geom.points[`talk${k}`]);
    const press = (k: number) => w.press(talker.id, `p15:btn:${k}`);
    const arm = (left: 'up' | 'down') => {
      w.sim.act(listener.id, { type: 'arms', left, right: 'down' });
      tick(w.sim, 0.1);
    };
    move(s.live);
    press(s.live);
    expect(s.round).toBe(0);
    w.sim.act(listener.id, { type: 'sit', on: true });
    tick(w.sim, 0.1);
    press(s.live);
    expect(s.round).toBe(0); // Idle listener, even a correct guess must fail.
    arm('up');
    press(s.live);
    expect(s.round).toBe(1);
    move(s.live);
    tick(w.sim, 0.15);
    press(s.live);
    expect(s.round).toBe(1); // Holding a hand up cannot confirm all five.
    arm('down');
    arm('up');
    arm('down'); // A short response must survive the trip to the button.
    press(s.live);
    expect(s.round).toBe(2);
    const wrong = (s.live + 1) % 6;
    move(wrong);
    arm('up');
    press(wrong);
    expect(s.round).toBe(0);
  });

  it('four players cannot borrow a signal, plant it before sitting, or reuse it on another pad', () => {
    const w = world('15-dome-mic-check');
    const s = w.s() as DomeState;
    const [listener, talker, peer, spare] = ['l', 't', 'p', 's'].map((id, i) => w.put(id, i, 0, 6));
    Object.assign(listener, w.rt.geom.points.chair);
    const live = w.rt.geom.points[`talk${s.live}`];
    const elsewhere = w.rt.geom.points[`talk${(s.live + 2) % 6}`];
    const target = `p15:btn:${s.live}`;
    const respond = () => {
      w.sim.act(listener.id, { type: 'arms', left: 'down', right: 'down' });
      tick(w.sim, 0.1);
      w.sim.act(listener.id, { type: 'arms', left: 'down', right: 'up' });
      tick(w.sim, 0.1);
    };
    Object.assign(talker, live);
    Object.assign(peer, elsewhere);
    respond();
    w.sim.act(listener.id, { type: 'sit', on: true });
    tick(w.sim, 0.1);
    w.press(talker.id, target);
    expect(s.round).toBe(0);
    respond();
    Object.assign(talker, elsewhere);
    Object.assign(peer, live);
    tick(w.sim, 0.1);
    w.press(peer.id, target);
    expect(s.round).toBe(0);
    Object.assign(talker, live);
    tick(w.sim, 0.1);
    w.press(talker.id, target);
    expect(s.round).toBe(0);
    respond();
    w.sim.removePlayer(listener.id);
    Object.assign(spare, w.rt.geom.points.chair);
    w.sim.act(spare.id, { type: 'sit', on: true });
    w.press(talker.id, target);
    expect(s.round).toBe(0);
  });

  it('four bots finish the sound check through the live headphones and fresh hand signals', () => {
    const r = verifyWithBots('15-dome-mic-check', { bots: 4, seed: 162779407, maxSeconds: 180 });
    expect(r).toMatchObject({ solved: true, rewardCollected: true });
  });
});

describe('16 singing booths: the intercom is the only way out, and only one way', () => {
  it('changes the rack and every matching speaker on each seal, even when four players swap roles', () => {
    const w = world('16-singing-booths', 149);
    const speakers = [...w.sim.items.values()].filter(i => i.kind === 'speaker');
    const s = w.s() as SingingState;
    const rack = () => speakers.map(it => it.symbol!);
    const doors = (id: string) => pressFrom(w, id, 'p16:door:hall', -4.6, 0.4);
    const initial = rack();
    doors('op');
    expect(rack()).toEqual(initial);
    expect(s.door).toBe('open');
    w.put('other', 0, 0, 2);
    w.put('extra', 2, 0, -2.5);
    let last: number[] = [];
    for (let round = 0; round < 24; round++) {
      const [caller, op] = round % 2 ? ['op', 'singer'] : ['singer', 'op'];
      w.put(caller, -1.8, 0, -2.5);
      const before = rack();
      doors(op);
      const now = rack();
      expect(s.door).toBe('sealed');
      expect(new Set(now)).toEqual(new Set(initial));
      expect(now.every((m, i) => m !== before[i])).toBe(true);
      const matches = s.targets.map(m => now.indexOf(m));
      expect(matches.every((k, i) => k >= 0 && k !== last[i])).toBe(true);
      last = matches;
      tick(w.sim, 0.5);
      expect(rack()).toEqual(now);
      doors(op);
      expect(s.targets).toEqual([]);
      expect(rack()).toEqual(now);
      tick(w.sim, 0.5);
      SPEAKER_RACK.forEach(([x, z], i) => {
        const slot = w.L.p(x, 1, z);
        expect(speakers[i].x).toBeCloseTo(slot.x);
        expect(speakers[i].z).toBeCloseTo(slot.z);
      });
    }
  });

  it('four bots solve the retuned speaker rack after a previous deal', () => {
    const r = verifyWithBots('16-singing-booths', { bots: 4, seed: 149, maxSeconds: 300,
      prepare(sim) { sim.puzzles.get('16-singing-booths')!.state.previousDeal = [1, 7, 2, 5, 4]; },
      done(sim) {
        const rt = sim.puzzles.get('16-singing-booths')!;
        for (let k = 0; k < 5; k++) {
          const box = sim.socketOccupant('p16:hook:' + k)!;
          expect(box.kind).toBe('speaker');
          expect(Math.cos(box.yaw - rt.geom.frame.yaw)).toBeCloseTo(-1);
          const booth = localFrame(rt.geom.frame).p(0, 0, 0);
          expect(box.y - booth.y).toBeCloseTo(1.44);
          expect(box.z - booth.z - 0.13).toBeGreaterThan(-0.86);
          expect(sim.interactable('p16:hook:' + k)!.enabled).toBe(false);
        }
        return true;
      },
    });
    expect(r).toMatchObject({ solved: true, rewardCollected: true });
  });

  it('sealed: silence both ways; holding the intercom carries the room into the hall only', () => {
    const w = world('16-singing-booths');
    const singer = w.put('s', 2.6, 0, -2.6);
    const op = w.put('o', 0, 0, 2.8);
    w.put('o', -4.6, 0, 0.4);
    pressFrom(w, 'o', 'p16:door:hall', -4.6, 0.4);
    expect((w.s() as SingingState).door).toBe('sealed');
    w.put('o', 0, 0, 1.0);
    expect(w.sim.hearingGain(singer, op)).toBe(0);
    w.put('s', 3.0, 0, -2.1);
    singer.yaw = Math.PI;
    w.sim.act('s', { type: 'interact', target: 'p16:intercom' });
    expect(singer.holding).toBe('p16:intercom');
    expect(w.sim.hearingGain(singer, op)).toBe(1);
    expect(w.sim.hearingGain(op, singer)).toBe(0);
  });
});

describe('17 golden head course', () => {
  it('turns anyone without the head straight back to the start', () => {
    const w = world('17-golden-head-course');
    const p = w.put('guide', -6, 0, 2);
    tick(w.sim, 0.1);
    const l = { x: p.x - w.rt.geom.frame.x, z: p.z - w.rt.geom.frame.z };
    expect(Math.hypot(l.x, l.z)).toBeGreaterThan(9);
    expect((w.s() as CourseState).ejections).toBe(1);
  });
  it('the gate stays shut to an unmasked player and opens for the wearer', () => {
    const w = world('17-golden-head-course');
    const s = w.s() as CourseState;
    w.put('a', -6, 0, 8.2);
    tick(w.sim, 0.1);
    expect(s.gateOpen).toBe(false);
    const head = [...w.sim.items.values()].find((i) => i.kind === 'goldenHead')!;
    w.sim.giveItem(head.id, 'a');
    tick(w.sim, 0.1);
    expect(s.gateOpen).toBe(true);
    expect(w.rt.geom.doors!.find((d) => d.id === 'p17:gate')!.enabled).toBe(false);
  });
  it('taking the head off inside sends it home and the runner back out', () => {
    const w = world('17-golden-head-course');
    const head = [...w.sim.items.values()].find((i) => i.kind === 'goldenHead')!;
    const runner = w.put('r', -6, 0, 0);
    w.sim.giveItem(head.id, 'r');
    tick(w.sim, 0.2);
    expect((w.s() as CourseState).ejections).toBe(0);
    w.sim.act('r', { type: 'drop' });
    tick(w.sim, 1.5);
    expect(head.carriedBy).toBeNull();
    const hl = { x: head.x - w.rt.geom.frame.x, z: head.z - w.rt.geom.frame.z };
    expect(Math.hypot(hl.x, hl.z)).toBeGreaterThan(10);
    expect((w.s() as CourseState).ejections).toBeGreaterThan(0);
    void runner;
  });
  it('red privacy walls hide the far lane from the east berm', () => {
    const w = world('17-golden-head-course');
    const guide = w.put('g', 8.6, 2.4, 2);
    const runner = w.L.p(-6, 1.3, 2);
    expect(w.sim.physics.segmentBlocked(eyePos(guide), runner)).toBe(true);
    const west = w.put('g', -8.6, 2.4, 2);
    expect(w.sim.physics.segmentBlocked(eyePos(west), runner)).toBe(false);
    expect(FINISH_Z).toHaveLength(3);
  });
});

describe('18 turnstile house', () => {
  it('a tile carried through a turnstile is left outside it', () => {
    const w = world('18-turnstile-house');
    const tile = [...w.sim.items.values()].find((i) => i.kind === 'tablet')!;
    const p = w.put('a', -3, 0, 2.6);
    w.sim.giveItem(tile.id, 'a');
    for (let i = 0; i < 40; i++) w.sim.movePlayer('a', { moveX: Math.sin(w.rt.geom.frame.yaw), moveZ: Math.cos(w.rt.geom.frame.yaw) }, 0.05);
    expect(p.carrying).toBeNull();
    expect(tile.carriedBy).toBeNull();
  });
  it('the targets show only with both rooms occupied; emptying the right room re-deals', () => {
    const w = world('18-turnstile-house');
    const s = w.s() as TurnstileHouseState;
    w.put('r', 3, 0, -1);
    tick(w.sim, 0.1);
    expect(s.lit).toBe(false);
    w.put('l', -3, 0, -1);
    tick(w.sim, 0.1);
    expect(s.lit).toBe(true);
    const before = [...s.targets];
    w.put('r', 3, 0, 9);
    tick(w.sim, 0.1);
    expect(s.lit).toBe(false);
    expect(s.targets).not.toEqual(before);
  });
});

describe('19 one-way mirror', () => {
  const sealed = () => {
    const w = world('19-one-way-mirror');
    w.put('builder', -3, 0, 1);
    w.put('observer', 3, 0, 1);
    pressFrom(w, 'builder', 'p19:door:a', -4.4, 3.2);
    return w;
  };
  it('sealed rooms are silent to each other and to the outside, and walkies are dead', () => {
    const w = sealed();
    const a = w.sim.players.get('builder')!,
      b = w.sim.players.get('observer')!;
    expect((w.s() as MirrorState).door).toBe('sealed');
    expect(w.sim.hearingGain(a, b)).toBe(0);
    expect(w.sim.hearingGain(b, a)).toBe(0);
    expect(w.sim.walkieJammed(a) && w.sim.walkieJammed(b)).toBe(true);
  });
  it('the red bulb only answers the observer side, one flash per press', () => {
    const w = sealed();
    const s = w.s() as MirrorState;
    pressFrom(w, 'builder', 'p19:light', -0.9, 0.6);
    expect(s.lamp.count).toBe(0);
    pressFrom(w, 'observer', 'p19:light', 2.0, 0.6);
    tick(w.sim, 0.3);
    pressFrom(w, 'observer', 'p19:light', 2.0, 0.6);
    expect(s.lamp.count).toBe(2);
  });
  it('keeps the observer view clear and lets four bots finish the blink relay', () => {
    const r = verifyWithBots('19-one-way-mirror', { bots: 4, seed: 176, maxSeconds: 300,
      prepare(sim) {
        expect(sim.interactable('p19:light')?.watchPartner).toBe(true);
        expect(sim.interactable('p19:submit')?.watchPartner).toBeFalsy();
      },
    });
    expect(r).toMatchObject({ solved: true, rewardCollected: true });
  });
});

describe('20 heavy ball relay (shared heavy-item rules)', () => {
  const course = () => {
    const w = world('20-heavy-ball-relay');
    const s = w.s() as HeavyBallState;
    const ball = w.sim.items.get(s.ballId)!;
    return { ...w, ball, st: s };
  };
  it('drops an attempted upward throw at the hands with no launch or cup score', () => {
    const w = course(), end = w.L.ground(-1, 0, -34.8);
    const yaw = w.rt.geom.frame.yaw;
    const p = w.put('finisher', -1, end.y - w.rt.geom.frame.y, -34.8, yaw);
    p.pitch = 0.982;
    w.sim.giveItem(w.ball.id, p.id);
    const release = itemCarryPosition(w.ball, p);
    w.sim.act(p.id, { type: 'throw', power: 4.63, dir: {
      x: -Math.sin(yaw) * Math.cos(1.1), y: Math.sin(1.1), z: -Math.cos(yaw) * Math.cos(1.1),
    } });
    expect(w.ball).toMatchObject({ ...release, vx: 0, vy: 0, vz: 0, thrownBy: null, resting: false });
    tick(w.sim, 0.25);
    expect(w.st.solved).toBe(false);
    expect(w.ball.y).toBeLessThan(release.y);
    expect(w.ball.vy).toBeLessThan(0);
    expect(w.rt.rewardItemId).toBeNull();
    tick(w.sim, 1.5);
    expect(w.st.solved).toBe(false);
    expect(w.ball.socket).toBeNull();
  });
  it('requires green contact and low speed, then retires the cup and keeps the same reward on reload', () => {
    const w = course(), cup = w.rt.geom.points.cup;
    Object.assign(w.ball, { ...cup, y: cup.y + 1, resting: false });
    tick(w.sim, 0.1);
    expect(w.st.sunk).toBe(false);
    Object.assign(w.ball, { ...cup, y: cup.y + 0.18, vx: 3, vy: 0, resting: false });
    tick(w.sim, 0.05);
    expect(w.st.sunk).toBe(false);
    Object.assign(w.ball, { ...cup, y: cup.y + 0.18, vx: 0.5, resting: false });
    tick(w.sim, 0.5);
    expect(w.st.sunk).toBe(true);
    expect(w.sim.interactable('p20:cup')?.enabled).toBe(false);
    const reward = w.rt.rewardItemId;
    expect(reward).toBeTruthy();
    const restored = course();
    restored.sim.importSave(w.sim.exportSave());
    tick(restored.sim, 0.5);
    expect(restored.s().sunk).toBe(true);
    expect(restored.sim.socketOccupant('p20:cup')?.id).toBe(restored.s().ballId);
    expect(restored.sim.interactable('p20:cup')?.enabled).toBe(false);
    expect([...restored.sim.items.values()].filter(item => item.rewardOf === w.rt.plugin.id).map(item => item.id)).toEqual([reward]);
  });
  it.each([2, 3, 4])('verifyWithBots: %i bots seat one ball, collect one gourd and retire the Take prompt', bots => {
    const r = verifyWithBots('20-heavy-ball-relay', { bots, seed: 37, maxSeconds: 300, done(sim) {
      const rewards = [...sim.items.values()].filter(item => item.rewardOf === '20-heavy-ball-relay');
      const ball = sim.socketOccupant('p20:cup');
      const cup = sim.interactable('p20:cup')!;
      return rewards.length === 1 && !!rewards[0].carriedBy && ball?.kind === 'heavyBall'
        && Math.hypot(ball.x - cup.x, ball.z - cup.z) < 0.1 && cup.enabled === false;
    } });
    expect(r.solved && r.rewardCollected).toBe(true);
  });
  it.each([2, 3, 4])('%i teammates can alternate giving and taking from station to station', count => {
    const w = course();
    const players = Array.from({ length: count }, (_, i) => w.put(`relay${i}`, 0, 0, 0));
    const standAt = (player: typeof players[number], station: number) => Object.assign(player, w.rt.geom.points[`station${station}`]);
    standAt(players[0], 0);
    w.sim.giveItem(w.ball.id, players[0].id);
    for (let i = 0; i < 17; i++) {
      const a = players[i % count], b = players[(i + 1) % count];
      standAt(b, i + 1);
      const source = i % 2 === 0 ? a : b;
      const target = i % 2 === 0 ? b : a;
      const actionTarget = `${i % 2 === 0 ? 'player' : 'take'}:${target.id}`;
      Object.assign(source, lookAt(source, handsPos(target)));
      expect(findFocus(w.sim, source.id)?.id).toBe(actionTarget);
      w.sim.act(source.id, { type: 'interact', target: actionTarget });
      expect(a.carrying).toBeNull();
      expect(b.carrying).toBe(w.ball.id);
    }
    w.sim.act(players[17 % count].id, { type: 'interact', target: 'p20:cup' });
    expect(w.sim.socketOccupant('p20:cup')).toBe(w.ball);
    expect(w.st.solved).toBe(true);
  });
  it('whoever holds the ball cannot walk, jump or be carried along by a rider', () => {
    const w = course();
    const p = w.put('a', 0, 0, 0.6);
    expect(w.sim.giveItem(w.ball.id, 'a')).toBe(true);
    const x0 = p.x,
      z0 = p.z;
    for (let i = 0; i < 40; i++) w.sim.movePlayer('a', { moveX: 1, moveZ: 0, sprint: true, jump: true }, 0.05);
    expect(Math.hypot(p.x - x0, p.z - z0)).toBeLessThan(1e-6);
    w.sim.setTransform('a', { x: x0 + 3, y: p.y, z: z0, yaw: 1, pitch: 0, speed: 4, vy: 0, grounded: true });
    expect(p.x).toBe(x0);
    expect(p.yaw).toBe(1);
    // Base carries a rider who holds the ball: the base is pinned too.
    const base = w.put('base', 2, 0, 0.6);
    w.sim.act('a', { type: 'drop' });
    tick(w.sim, 1);
    w.sim.act('base', { type: 'brace', on: true });
    const rider = w.put('rider', 2.4, 0, 0.6);
    w.sim.act('rider', { type: 'climb', target: 'base' });
    expect(rider.ridingOn).toBe('base');
    w.ball.resting = true;
    w.ball.vx = w.ball.vy = w.ball.vz = 0;
    w.sim.giveItem(w.ball.id, 'rider');
    const bx = base.x;
    for (let i = 0; i < 20; i++) w.sim.movePlayer('base', { moveX: 1, moveZ: 0 }, 0.05);
    expect(base.x).toBe(bx);
  });
  it('cannot be stowed or auto-caught after dropping it', () => {
    const w = course();
    const p = w.put('a', 0, 0, 0.6);
    p.backpack = true;
    w.sim.giveItem(w.ball.id, 'a');
    w.sim.act('a', { type: 'holster', slot: 'back' });
    expect(p.carrying).toBe(w.ball.id);
    w.sim.act('a', { type: 'throw', dir: { x: 0, y: 1, z: 0 }, power: 6 });
    for (let i = 0; i < 40; i++) {
      w.sim.tick(0.05);
      expect(w.ball.carriedBy).toBeNull();
    }
  });
  it('a ball dropped on the slope rolls back to the tee and cannot be scooped up on the move', () => {
    const w = course();
    const slope = w.rt.geom.points.station9;
    const p = w.put('a', 0, slope.y - w.rt.geom.frame.y, -18.8, w.rt.geom.frame.yaw);
    w.sim.giveItem(w.ball.id, 'a');
    const startY = w.ball.y;
    w.sim.act('a', { type: 'drop' });
    let rolledDownhill = false;
    let grabbed = false;
    for (let i = 0; i < 400; i++) {
      w.sim.tick(0.05);
      // A lone player chasing it can't scoop it up while it rolls.
      if (!w.ball.resting && Math.hypot(w.ball.vx, w.ball.vy, w.ball.vz) > 0.3) {
        rolledDownhill ||= w.ball.y < startY - 2 && w.ball.vx > 0.5;
        Object.assign(p, { x: w.ball.x + 0.5, z: w.ball.z, y: w.sim.physics.groundAt(w.ball.x + 0.5, w.ball.z, 99) });
        w.sim.act('a', { type: 'interact', target: `item:${w.ball.id}` });
        grabbed ||= p.carrying === w.ball.id;
      }
    }
    expect(rolledDownhill).toBe(true);
    expect(grabbed).toBe(false);
    const tee = w.rt.geom.points.tee;
    expect(Math.hypot(w.ball.x - tee.x, w.ball.z - tee.z)).toBeLessThan(5);
    expect(w.ball.y - ITEM_RADIUS.heavyBall).toBeLessThan(tee.y + 0.5);
  });
});

// Step 4: adversarial gates. Fixtures arrange attempts; every attack uses the real action/transform path.
describe('Step 4 private clue presentation', () => {
  it.each([
    ['01-blue-pegboard', 'p01:observer'], ['06-green-glass-triangles', 'tri:inside'],
    ['10-orange-barn', 'p10:free'], ['13-playground-kettles', 'p13:kettles'],
    ['14-two-cliff-relay', 'p14:lights'], ['18-turnstile-house', 'p18:right'], ['19-one-way-mirror', 'p19:observer'],
  ])('%s: solo/open-door peek and wrong-side window/mirror never render a clue', async (id, zoneId) => {
    const { clueInRoom } = await import('../../src/index');
    const w = world(id), z = w.rt.geom.zones!.find((v) => v.id === zoneId)!;
    const inside = { x: z.x, y: z.y0, z: z.z };
    expect(clueInRoom(w.rt.geom, inside, zoneId, false)).toBe(false);
    expect(clueInRoom(w.rt.geom, inside, zoneId, true)).toBe(true);
    for (const outside of [w.L.p(20, 0, 0), { ...inside, y: z.y1 + 1 }, { ...inside, x: z.x + 2 * z.hx + 8 }])
      expect(clueInRoom(w.rt.geom, outside, zoneId, true)).toBe(false);
  });
  it('12: downstairs silhouettes are readable only inside the sealed flash window', async () => {
    const { seasideHeadsVisible } = await import('../../src/index');
    const w = world('12-seaside-elevator'), s = w.s() as SeasideState;
    const a = w.put('a', 0, 0, 0);
    s.flashAt = 10;
    expect(seasideHeadsVisible(w.rt.geom, a, s, 10)).toBe(false);
    s.door = 'sealed'; s.cluesVisible = true;
    expect(seasideHeadsVisible(w.rt.geom, a, s, 9.99)).toBe(false);
    expect(seasideHeadsVisible(w.rt.geom, a, s, 10)).toBe(true);
    expect(seasideHeadsVisible(w.rt.geom, a, s, 14.99)).toBe(true);
    expect(seasideHeadsVisible(w.rt.geom, a, s, 15)).toBe(false);
    w.put('a', 0, 3.4, 0);
    expect(seasideHeadsVisible(w.rt.geom, a, s, 11)).toBe(false);
    w.put('a', 0, 0, 10);
    expect(seasideHeadsVisible(w.rt.geom, a, s, 11)).toBe(false);
  });
});

describe('Step 4 acoustic boundary attacks', () => {
  it.each(['10-orange-barn', '12-seaside-elevator', '13-playground-kettles', '16-singing-booths', '19-one-way-mirror'])(
    '%s: standing, crouching, sitting and high stack riders cannot bypass silence/jamming', (id) => {
      const w = world(id), z = w.rt.geom.zones!.find((z) => z.soundproof)!;
      for (const d of w.rt.geom.doors!) d.enabled = true;
      const p = w.put('in', 0, 0, 0), out = w.put('out', 20, 0, 0);
      Object.assign(p, { x: z.x, y: z.y0, z: z.z });
      for (const q of [p, out]) {
        const radio = w.sim.spawnItem({ kind: 'walkie', x: q.x, y: q.y + 1, z: q.z });
        w.sim.giveItem(radio.id, q.id); q.talking = true;
      }
      for (const pose of ['stand', 'crouch', 'sit'] as const) {
        p.pose = pose;
        expect(w.sim.proximityVoiceGain(p, out)).toBe(0);
        expect(w.sim.proximityVoiceGain(out, p)).toBe(0);
        expect(w.sim.canHearWalkie(p, out)).toBe(false);
        expect(w.sim.canHearWalkie(out, p)).toBe(false);
      }
      // Keep the feet just inside every rotated edge; pose/eye height cannot escape the zone.
      const edge = localFrame({ ...w.rt.geom.frame, x: z.x, y: z.y0, z: z.z, yaw: z.yaw });
      for (const [x, zz] of [[z.hx - 0.01, 0], [-z.hx + 0.01, 0], [0, z.hz - 0.01], [0, -z.hz + 0.01]]) {
        Object.assign(p, edge.p(x, 0, zz));
        for (const pose of ['stand', 'crouch', 'sit'] as const) {
          p.pose = pose;
          expect(w.sim.proximityVoiceGain(p, out)).toBe(0);
          expect(w.sim.proximityVoiceGain(out, p)).toBe(0);
          expect(w.sim.canHearWalkie(p, out)).toBe(false);
          expect(w.sim.canHearWalkie(out, p)).toBe(false);
        }
      }
      Object.assign(p, { x: z.x, y: z.y0, z: z.z });
      const rider = w.put('rider', 0, 0, 0);
      Object.assign(rider, { x: p.x, z: p.z, y: z.y1 + 2, ridingOn: p.id });
      expect(w.sim.walkieJammed(rider)).toBe(true);
      expect(w.sim.proximityVoiceGain(rider, out)).toBe(0);
      expect(w.sim.proximityVoiceGain(out, rider)).toBe(0);
    });
  it('13: entry strips held/stowed walkies only; acquiring another inside still gives dead radio', () => {
    const w = world('13-playground-kettles'), z = w.rt.geom.zones![0];
    const p = w.put('a', -1.45, 0, 1.4); p.backpack = p.belt = true;
    const tile = w.sim.spawnItem({ kind: 'tablet', x: p.x, y: p.y + 1, z: p.z });
    w.sim.giveItem(tile.id, p.id); w.sim.act(p.id, { type: 'holster', slot: 'back' });
    const radio = w.sim.spawnItem({ kind: 'walkie', x: p.x, y: p.y + 1, z: p.z });
    w.sim.giveItem(radio.id, p.id); w.sim.act(p.id, { type: 'holster', slot: 'hip' });
    const kettle = w.sim.spawnItem({ kind: 'kettle', x: p.x, y: p.y + 1, z: p.z });
    w.sim.giveItem(kettle.id, p.id);
    w.sim.setTransform(p.id, { ...w.L.p(-1.45, 0, -1.4), yaw: 0, pitch: 0, speed: 4, vy: 0, grounded: true });
    expect(radio.carriedBy).toBeNull(); expect(p.hipItem).toBeNull();
    expect(p.carrying).toBe(kettle.id); expect(p.backItem).toBe(tile.id);
    w.sim.act(p.id, { type: 'drop' }); w.sim.giveItem(radio.id, p.id);
    w.sim.act(p.id, { type: 'walkie', talking: true });
    expect(p.talking).toBe(false); expect(w.sim.walkieJammed(p)).toBe(true);
    expect(z.disableWalkie).toBe(true);
  });
  it('15: headphones also reject walkies; standing up makes a press dead immediately', () => {
    const w = world('15-dome-mic-check'), s = w.s() as DomeState;
    const listener = w.put('l', 0, 0, -6.4), talker = w.put('t', 0, 0, 5);
    for (const p of [listener, talker]) {
      const radio = w.sim.spawnItem({ kind: 'walkie', x: p.x, y: p.y + 1, z: p.z });
      w.sim.giveItem(radio.id, p.id); p.talking = true;
    }
    w.sim.act('l', { type: 'sit', on: true }); tick(w.sim, 0.1);
    expect(w.sim.canHearWalkie(talker, listener)).toBe(false);
    w.sim.act('l', { type: 'sit', on: false });
    const spot = w.rt.geom.points[`talk${s.live}`];
    Object.assign(talker, spot); talker.yaw = 0;
    w.sim.act('t', { type: 'interact', target: `p15:btn:${s.live}` });
    expect(s.round).toBe(0);
  });
  it('16: a stale intercom hold after moving away carries no voice', () => {
    const w = world('16-singing-booths');
    const singer = w.put('s', 3, 0, -2.1), op = w.put('o', 0, 0, 1);
    singer.holding = 'p16:intercom';
    expect(w.sim.voiceLinkGain(singer, op)).toBe(1);
    w.put('s', -3, 0, -3);
    expect(w.sim.voiceLinkGain(singer, op)).toBe(0);
    expect(w.sim.voiceLinkGain(op, singer)).toBe(0);
  });
});

// Stage an already raised, correct board for the timer and interruption fixtures.
function stageRoof(w: ReturnType<typeof world>) {
  const s = w.s() as SeasideState;
  decompose(s.count, s.triangle).forEach((kind, i) => {
    const tile = [...w.sim.items.values()].find(it => it.kind === 'tablet' && it.symbol === kind && !it.socket)!;
    const id = `p12:hook:${i}`;
    w.sim.socketItem(tile.id, id, w.sim.interactable(id)!);
    s.hooks[i] = tile.id;
  });
  s.raised = true;
  s.lift = 1;
  w.rt.plugin.syncGeometry?.(s, w.rt.geom, w.sim.time);
}

describe('Step 4 board evaluation and reset', () => {
  for (const id of ['11-blue-signal', '12-seaside-elevator']) {
    it(`${id}: a correct counter waits for Submit and the entire frozen tick-down`, () => {
      const w = world(id), s = w.s(), prefix = id.startsWith('11') ? 'p11' : 'p12';
      const caller = w.put('caller', 0, 0, 0);
      if (prefix === 'p11') Object.assign(s, { answer: 17, startAt: -99 });
      else {
        Object.assign(s, { door: 'sealed', cluesVisible: true, count: 17, flashAt: 0 });
        stageRoof(w);
      }
      s.counter.value = 17; tick(w.sim, 1);
      expect(s.solved).toBe(false); expect(w.rt.rewardItemId).toBeNull();
      const console = w.rt.geom.points[prefix === 'p11' ? 'console' : 'consoleSpot'];
      const dialer = w.put('dialer', 0, 0, 0); Object.assign(dialer, console);
      w.sim.act(dialer.id, { type: 'interact', target: `${prefix}:submit` });
      expect(s.counter.phase).toBe('ticking');
      w.sim.act(dialer.id, { type: 'interact', target: `${prefix}:plus` });
      expect(s.counter.value).toBe(17);
      if (prefix === 'p11') {
        // Start cannot re-deal a submitted answer while the evaluator runs.
        const start = w.rt.geom.interactables.find((v) => v.id === 'p11:start')!;
        Object.assign(dialer, { x: start.x, y: w.rt.geom.frame.y, z: start.z });
        w.sim.act(dialer.id, { type: 'interact', target: start.id });
        s.answer = 99;
      } else {
        const tile = w.sim.items.get(s.hooks[0])!;
        // Stay on the upper floor. Moving the caller to the raised hook would
        // empty House A, which legitimately cancels the attempt.
        Object.assign(caller, w.L.p(-1.5, 3.4, 1.5));
        w.sim.act(caller.id, { type: 'interact', target: 'p12:hook:0' });
        expect(s.hooks[0]).toBe(tile.id);
        s.count = 99;
      }
      tick(w.sim, 2.3); expect(s.counter.phase).toBe('ticking'); expect(s.solved).toBe(false);
      tick(w.sim, 0.1); expect(s.counter.phase).toBe('pass'); expect(s.solved).toBe(true);
    });
  }
  it('12: opening during tick-down cancels the verdict, clears the board and changes the count', () => {
    const w = world('12-seaside-elevator'), s = w.s() as SeasideState;
    pressFrom(w, 'caller', 'p12:seal', 1.5, -2.4);
    const caller = w.put('caller', -1.5, 0, -2.2);
    stageRoof(w);
    const before = [...s.heads]; s.counter.value = s.count;
    const dialer = w.put('dialer', 0, 0, 0); Object.assign(dialer, w.rt.geom.points.consoleSpot);
    w.sim.act(dialer.id, { type: 'interact', target: 'p12:submit' });
    expect(s.counter.phase).toBe('ticking'); tick(w.sim, 0.3);
    w.sim.act(caller.id, { type: 'interact', target: 'p12:open' });
    expect(s.counter.phase).toBe('idle'); expect(s.heads).not.toEqual(before);
    expect(s.hooks.every((v) => v === null)).toBe(true);
    tick(w.sim, 5); expect(s.solved).toBe(false);
  });
  for (const [id, prefix, field, zone, spot] of [
    ['10-orange-barn', 'p10', 'pegs', 'p10:trapped', [-5.3, -2.9]],
    ['16-singing-booths', 'p16', 'hooks', 'p16:hall', [6.1, 0.2]],
    ['18-turnstile-house', 'p18', 'pegs', 'p18:left', [-0.55, -2.8]],
    ['19-one-way-mirror', 'p19', 'pegs', 'p19:builder', [-4.8, -2.6]],
  ] as const) {
    const attempt = () => {
      const w = world(id), s = w.s();
      for (const [i, z] of w.rt.geom.zones!.slice(0, 2).entries()) {
        const p = w.put(`p${i}`, 0, 0, 0); Object.assign(p, { x: z.x, y: z.y0, z: z.z });
      }
      Object.assign(s, { door: 'sealed', cluesVisible: true, unlocked: true, lit: true, targets: [4, 1, 2, 0, 3] });
      w.rt.plugin.syncGeometry?.(s, w.rt.geom, w.sim.time);
      s.targets.forEach((target: number, i: number) => {
        const item = [...w.sim.items.values()].find((it) => it.owner === id && it.symbol === target)!;
        const socket = `${prefix}:${field === 'hooks' ? 'hook' : 'peg'}:${i}`;
        w.sim.socketItem(item.id, socket, w.sim.interactable(socket)!); s[field][i] = item.id;
      });
      const builder = w.rt.geom.zones!.findIndex((z) => z.id === zone);
      return { ...w, st: s, builder: `p${builder}` };
    };
    it(`${id}: an unsubmitted board stays locked; all five ticks use frozen answers`, () => {
      const w = attempt(); tick(w.sim, 3);
      expect(w.st.solved).toBe(false); expect(w.rt.rewardItemId).toBeNull();
      pressFrom(w, w.builder, `${prefix}:submit`, spot[0], spot[1]);
      expect(w.st.evaluator.phase).toBe('ticking');
      const first = w.st[field][0];
      w.sim.act(w.builder, { type: 'interact', target: `${prefix}:${field === 'hooks' ? 'hook' : 'peg'}:0` });
      expect(w.st[field][0]).toBe(first);
      // Even a changed item symbol cannot alter the frozen submitted result.
      w.sim.items.get(first)!.symbol = -1;
      tick(w.sim, 1.9); expect(w.st.solved).toBe(false);
      tick(w.sim, 0.15); expect(w.st.solved).toBe(true);
    });
    it(`${id}: losing either room mid-evaluation cancels, clears and re-deals`, () => {
      for (const leaving of ['p0', 'p1']) {
        const w = attempt();
        pressFrom(w, w.builder, `${prefix}:submit`, spot[0], spot[1]);
        tick(w.sim, 0.5); const before = [...w.st.targets];
        w.sim.removePlayer(leaving); tick(w.sim, 0.1);
        expect(w.st.targets).not.toEqual(before);
        expect(w.st[field].every((v: string | null) => v === null)).toBe(true);
        expect(w.st.evaluator.phase).toBe('idle');
        tick(w.sim, 3); expect(w.st.solved).toBe(false);
      }
    });
  }
  it('14 and 15 clear the meter and re-deal when the light room/seat is emptied', () => {
    for (const id of ['14-two-cliff-relay', '15-dome-mic-check']) {
      const w = world(id), s = w.s();
      const z = w.rt.geom.zones![0], p = w.put('a', 0, 0, 0);
      Object.assign(p, { x: z.x, y: z.y0, z: z.z, pose: 'sit' }); tick(w.sim, 0.1);
      const before = id.startsWith('14') ? s.lit : s.live;
      s.round = 3; w.sim.removePlayer('a'); tick(w.sim, 0.1);
      expect(s.round).toBe(0);
      expect(id.startsWith('14') ? s.lit : s.live).not.toBe(before);
    }
  });
});

describe('Step 4 heavy ball and worn head escapes', () => {
  it('heavy carrier cannot sit-slide or mount, and cannot jump by dismounting', () => {
    const w = world('20-heavy-ball-relay'), ball = w.sim.items.get(w.s().ballId)!;
    const p = w.put('a', 0, 3, -12), base = w.put('base', 0.7, 3, -12);
    w.sim.giveItem(ball.id, p.id); base.brace = true;
    const before = { x: p.x, y: p.y, z: p.z };
    p.pose = 'sit'; for (let i = 0; i < 20; i++) w.sim.movePlayer(p.id, { moveX: 0, moveZ: 0 }, 0.05);
    expect({ x: p.x, y: p.y, z: p.z }).toEqual(before);
    w.sim.act(p.id, { type: 'climb', target: base.id }); expect(p.ridingOn).toBeNull();
    Object.assign(p, { ridingOn: base.id, x: base.x, z: base.z, y: base.y + 2.05 });
    const x = p.x, z = p.z; w.sim.act(p.id, { type: 'dismount' });
    expect(p.x).toBe(x); expect(p.z).toBe(z); expect(p.vy).toBe(0);
    const tp = p.tp;
    w.sim.setTransform(p.id, { x, y: p.y + 8, z, yaw: 0, pitch: 0, speed: 0, vy: 0, grounded: true });
    expect(p.tp).toBeGreaterThan(tp);
  });
  it('a rolling heavy ball cannot be scooped by automatic teammate catch', () => {
    const w = world('20-heavy-ball-relay'), ball = w.sim.items.get(w.s().ballId)!;
    const p = w.put('a', 0, 0, 0), q = w.put('b', 0, 0, -1.5);
    const h = { x: q.x - 0.55 * Math.sin(q.yaw), z: q.z - 0.55 * Math.cos(q.yaw) };
    Object.assign(ball, { ...h, y: q.y + ITEM_RADIUS.heavyBall, vx: 0, vy: 0, vz: 3, resting: false, thrownBy: p.id, thrownAt: -1 });
    tick(w.sim, 0.05); expect(q.carrying).toBeNull();
  });
  it('throwing the Golden Head out of the course still resets the wearer and finish choice', () => {
    const w = world('17-golden-head-course'), s = w.s() as CourseState;
    const p = w.put('r', -6, 0, 2), head = [...w.sim.items.values()].find((it) => it.kind === 'goldenHead')!;
    w.sim.giveItem(head.id, p.id); tick(w.sim, 0.1);
    const attempts = s.attempts;
    w.sim.act(p.id, { type: 'throw', dir: { x: 0, y: 1, z: 0 }, power: 15 });
    Object.assign(head, w.L.p(-10, 10, 8)); tick(w.sim, 0.1);
    expect(s.attempts).toBe(attempts + 1); expect(s.ejections).toBe(1);
    expect(head.carriedBy).toBeNull();
  });
});

it('11: a solo sprinter cannot start or run between banks to read both during one flash', async () => {
  const { signalFlashing } = await import('../../src/index');
  const w = world('11-blue-signal'), s = w.s() as SignalState;
  pressFrom(w, 'west', 'p11:start', -7.4, 0.6);
  expect(s.startAt).toBeLessThan(0);
  w.put('east', 7.4, 0, 0);
  pressFrom(w, 'west', 'p11:start', -7.4, 0.6);
  tick(w.sim, 2.1); expect(signalFlashing(s, w.sim.time)).toBe(true);
  const old = JSON.stringify(s.heads);
  w.put('east', 0, 0, 0); tick(w.sim, 0.05);
  expect(signalFlashing(s, w.sim.time)).toBe(false);
  expect(s.answer).toBeNull(); expect(JSON.stringify(s.heads)).not.toBe(old);
});

describe('Step 4 solver honesty: secret reads throw outside the bot’s perception gate', () => {
  for (const id of [
    '01-blue-pegboard', '06-green-glass-triangles', '07-yellow-maze-handoff', '08-train-cannon-catch',
    '09-mountain-pose-telescopes', '10-orange-barn', '11-blue-signal', '12-seaside-elevator',
    '13-playground-kettles', '14-two-cliff-relay', '15-dome-mic-check', '16-singing-booths',
    '17-golden-head-course', '18-turnstile-house', '19-one-way-mirror',
  ]) it(`${id}: a two-bot crew solves without an out-of-gate clue read`, async () => {
    const { clueInRoom, inVolume, signalFlashing, seasideHeadsVisible } = await import('../../src/index');
    const plugin = PUZZLES.find((p) => p.id === id)!, original = plugin.bots;
    plugin.bots = function(ctx) {
      const s = ctx.puzzle.state, geom = ctx.puzzle.geom;
      let observer: string | null = null;
      const viewer = () => ctx.sim.players.get(observer!)!;
      const room = (zone: string, gate: boolean) => clueInRoom(geom, viewer(), zone, gate);
      const guards: Record<string, (index?: number) => boolean> = {};
      if (id.startsWith('01-')) guards.targets = () => room('p01:observer', s.cluesVisible);
      if (id === '06-green-glass-triangles') guards.sequence = () => room('tri:inside', s.cluesVisible);
      if (id.startsWith('07-')) guards.wiring = () => false;
      if (id.startsWith('08-')) guards.sweet = () => false;
      if (id.startsWith('09-')) guards.poses = (i) => {
        if (i === undefined) return true;
        const t = geom.points[`rock${i}`], p = viewer();
        return Math.hypot(t.x - p.x, t.z - p.z) < 1.8 && Math.abs(t.y - p.y) < 1.2;
      };
      if (id.startsWith('10-')) guards.targets = () => room('p10:free', s.cluesVisible && s.unlocked);
      if (id.startsWith('11-')) {
        guards.total = () => false;
        guards.heads = (i) => signalFlashing(s, ctx.sim.time) && (i === undefined || signalVisible(geom, i, eyePos(viewer())));
      }
      if (id.startsWith('12-')) {
        guards.count = () => false;
        guards.heads = () => seasideHeadsVisible(geom, viewer(), s, ctx.sim.time);
      }
      if (id.startsWith('13-')) guards.lit = () => room('p13:kettles', s.cluesVisible);
      if (id.startsWith('14-')) guards.lit = () => room('p14:lights', s.live);
      if (id.startsWith('15-')) guards.live = () => false;
      if (id.startsWith('16-')) guards.targets = (i) => s.cluesVisible && (i === undefined || inVolume(viewer(), geom.zones!.find((z) => z.id === `p16:booth:${i}`)!));
      if (id.startsWith('17-')) guards.active = () => viewer().id === ctx.bots[1] && FINISH_Z.every((_, k) => !ctx.sim.physics.segmentBlocked(eyePos(viewer()), geom.points[`finishLamp${k}`]));
      if (id.startsWith('18-')) guards.targets = () => room('p18:right', s.lit);
      if (id.startsWith('19-')) guards.targets = () => room('p19:observer', s.cluesVisible);
      for (const [key, allowed] of Object.entries(guards)) {
        let value = s[key];
        Object.defineProperty(s, key, {
          configurable: true, enumerable: true,
          get() {
            if (observer) expect(allowed(), `${id}: ${observer} read ${key} outside its gate`).toBe(true);
            return Array.isArray(value) ? new Proxy(value, { get(array, k, receiver) {
              if (observer && typeof k === 'string' && /^\d+$/.test(k)) expect(allowed(Number(k)), `${id}: ${observer} read ${key}[${k}] outside view`).toBe(true);
              return Reflect.get(array, k, receiver);
            } }) : value;
          },
          set(next) { value = next; },
        });
      }
      return original(ctx).map((task, i) => (function* () {
        while (true) {
          observer = ctx.bots[i];
          let result;
          try { result = task.next(); } finally { observer = null; }
          if (result.done) return;
          yield result.value;
        }
      })());
    };
    try {
      const r = verifyWithBots(id, { bots: 2, seed: 2, maxSeconds: 300 });
      expect(r.solved && r.rewardCollected, JSON.stringify(r)).toBe(true);
    } finally { plugin.bots = original; }
  });
});

describe('four players reopening and closing an unfinished challenge', () => {
  it('a repeating random source cannot hang a seal or preserve one slot', () => {
    const fixed = () => 0;
    const old = dealFive(5, fixed);
    const next = dealFive(5, fixed, old);
    expect(new Set(next)).toEqual(new Set(old));
    expect(next.every((v, i) => v !== old[i])).toBe(true);
  });

  for (const id of [
    '01-blue-pegboard', '06-green-glass-triangles', '10-orange-barn',
    '16-singing-booths', '18-turnstile-house', '19-one-way-mirror',
  ]) {
    it(`${id}: every position changes, including after the two active players trade roles`, () => {
      const w = world(id, 23);
      const s = w.s();
      const deal = (): number[] => id.startsWith('01-')
        ? s.targets.map((t: { symbol: number }) => t.symbol)
        : [...(s.sequence ?? s.targets)];
      const visible = () => s.cluesVisible ?? s.lit;
      const toggle = (a: string, b: string, close: boolean) => {
        switch (id) {
          case '01-blue-pegboard':
            w.put(a, 0, 0, -3);
            pressFrom(w, b, 'p01:door:workshop', 5.4, 2.6);
            break;
          case '06-green-glass-triangles':
            w.put(a, 0, 0, 1);
            pressFrom(w, b, 'tri:door:out', 1.8, 5.1);
            break;
          case '10-orange-barn':
            if (close) {
              pressFrom(w, a, 'p10:btn:a', -4.6, 3);
              pressFrom(w, b, 'p10:btn:b', 4.6, 3);
            } else pressFrom(w, a, 'p10:reset', -1, 3.4);
            break;
          case '16-singing-booths':
            w.put(a, 2.6, 0, -2.6);
            pressFrom(w, b, 'p16:door:hall', -4.6, 0.4);
            break;
          case '18-turnstile-house':
            w.put(a, 3, 0, close ? -1 : 9);
            w.put(b, -3, 0, -1);
            tick(w.sim, 0.05);
            break;
          case '19-one-way-mirror':
            w.put(a, 3, 0, 1);
            pressFrom(w, b, 'p19:door:a', -4.4, 3.2);
        }
      };
      w.put('watch', 10, 0, 10);
      w.put('relay', -10, 0, 10);
      let last: number[] = [];
      for (let attempt = 0; attempt < 12; attempt++) {
        const [a, b] = attempt % 2 ? ['two', 'one'] : ['one', 'two'];
        expect(visible()).toBe(false);
        expect(deal()).toEqual([]);
        toggle(a, b, true);
        expect(visible()).toBe(true);
        const next = deal();
        expect(new Set(next).size).toBe(5);
        expect(next.every((v, i) => v !== last[i])).toBe(true);
        tick(w.sim, 0.2);
        expect(deal()).toEqual(next);
        toggle(a, b, false);
        expect(s.revision).toBe(attempt + 1);
        expect(s.evaluator.phase).toBe('idle');
        expect(w.rt.rewardItemId).toBeNull();
        last = next;
      }
    });
    it(`${id}: a four-bot crew can earn and take the reward on the new deal`, () => {
      const result = verifyWithBots(id, {
        bots: 4, seed: 23, maxSeconds: 300,
        prepare(sim) {
          const state = sim.puzzles.get(id)!.state;
          state.previousDeal = [0, 1, 2, 3, 4];
          state.revision = 1;
        },
      });
      expect(result.solved && result.rewardCollected, JSON.stringify(result)).toBe(true);
    });
  }
});

describe('physical clue relays', () => {
  it('a caller cannot teach a memorised triangle prefix by trial and error', () => {
    const w = world('06-green-glass-triangles');
    w.put('caller', 0, 0, 1);
    pressFrom(w, 'operator', 'tri:door:out', 1.8, 5.1);
    const s = w.s(), before = [...s.sequence];
    const wrong = before[0] === 0 ? 1 : 0;
    pressFrom(w, 'operator', 'tri:sw:' + wrong, -5, wrong ? -2 : 1);
    expect(s.door).toBe('sealed');
    expect(s.round).toBe(0);
    expect(s.sequence[0]).not.toBe(before[0]);
  });

  it('the seaside controls describe the current action and retire after success', () => {
    const w = world('12-seaside-elevator');
    const s = w.s() as SeasideState;
    const control = (key: string) => w.sim.interactable('p12:' + key)!;
    const sync = () => w.rt.plugin.syncGeometry!(s, w.rt.geom, w.sim.time);
    sync();
    expect(control('seal').verb).toMatch(/Seal/);
    expect(control('raise').enabled).toBe(false);
    pressFrom(w, 'a', 'p12:seal', 1.5, -2.4);
    sync();
    expect(control('seal').verb).toMatch(/Replay/);
    expect(control('raise').enabled).toBe(true);
    pressFrom(w, 'a', 'p12:raise', 2.45, 2.4, 3.4);
    tick(w.sim, 2);
    expect(control('raise').verb).toMatch(/Lower/);
    expect(control('submit').verb).toMatch(/Submit/);
    s.counter.phase = 'ticking';
    sync();
    for (const k of ['submit', 'raise', 'plus', 'minus']) expect(control(k).enabled).toBe(false);
    s.counter.phase = 'fail';
    sync();
    expect(control('raise').enabled).toBe(true);
    expect(control('submit').enabled).toBe(true);
    s.solved = true;
    sync();
    for (const k of ['submit', 'raise', 'plus', 'minus', 'hook:0', 'open', 'seal']) expect(control(k).enabled).toBe(false);
    expect(control('scope').enabled).not.toBe(false);
  });

  it('a guessed seaside total cannot bypass the elevator or reuse the preceding count', () => {
    const w = world('12-seaside-elevator');
    const s = w.s() as SeasideState;
    pressFrom(w, 'a', 'p12:seal', 1.5, -2.4);
    const total = s.count, first = [...s.heads];
    expect(first.reduce((a, b) => a + b, 0)).toBe(total);
    const b = w.put('b', 0, 0, 0);
    Object.assign(b, w.rt.geom.points.consoleSpot);
    s.counter.value = total;
    w.sim.act(b.id, { type: 'interact', target: 'p12:submit' });
    expect(s.counter.phase).toBe('idle');
    pressFrom(w, 'a', 'p12:seal', 1.5, -2.4);
    expect(s.heads).toEqual(first);
    pressFrom(w, 'a', 'p12:raise', 2.45, 2.4, 3.4);
    tick(w.sim, 2);
    expect(s.lift).toBe(1);
    w.sim.act(b.id, { type: 'interact', target: 'p12:submit' });
    tick(w.sim, 6);
    expect(s.solved).toBe(false);
    pressFrom(w, 'a', 'p12:open', -1.5, -2.2);
    expect(s.count).toBe(0);
    expect(s.heads).toEqual([]);
    pressFrom(w, 'a', 'p12:seal', 1.5, -2.4);
    expect(s.count).not.toBe(total);
    expect(s.heads).toHaveLength(12);
  });

  it('guessing every lit square without moving a kettle cannot advance a round', () => {
    const w = world('13-playground-kettles');
    w.put('b', 2.2, 0, -1.2);
    const s = w.s() as PlaygroundState;
    let previous: number[] = [];
    for (let attempt = 0; attempt < 8; attempt++) {
      pressFrom(w, 'k', 'p13:door:k', -2.7, -0.9);
      const before = [...s.lit];
      expect(before.length).toBe(2);
      expect(before).not.toEqual(previous);
      previous = before;
      for (const i of before) pressFrom(w, 'b', 'p13:btn:' + i, 1.6 + (i % 4) * 0.55, -4.9);
      expect(s.round).toBe(0);
      expect(s.pressed).toEqual([]);
      pressFrom(w, 'k', 'p13:door:k', -2.7, -0.9);
      expect(s.lit).toEqual([]);
      expect(s.solved).toBe(false);
    }
  });

  it.each(['12-seaside-elevator', '13-playground-kettles'])('%s: four bots complete the physical relay', (id) => {
    for (const seed of [23, 4159508609]) {
      const r = verifyWithBots(id, { bots: 4, seed, maxSeconds: 300 });
      expect(r.solved && r.rewardCollected, JSON.stringify(r)).toBe(true);
    }
  });
});

describe('Golden Head finish needs a current call from the east rail', () => {
  const start = () => {
    const w = world('17-golden-head-course');
    const state = w.s() as CourseState;
    const head = [...w.sim.items.values()].find(it => it.kind === 'goldenHead')!;
    const runner = w.put('runner', 6.5, 0.7, 3.4);
    w.sim.giveItem(head.id, runner.id);
    tick(w.sim, 0.1);
    const choose = (k: number) => pressFrom(w, runner.id, 'p17:finish:' + k, 6.5, FINISH_Z[k], 0.7);
    return { w, runner, state, choose };
  };
  it('blocks a memorized solo press and a helper behind the wrong wall', () => {
    const { w, state, choose } = start();
    choose(state.active);
    expect(state.solved).toBe(false);
    w.put('friend', -8.6, 2.4, 2.4);
    tick(w.sim, 0.1);
    choose(state.active);
    expect(state.solved).toBe(false);
    expect(state.finishLive).toBe(false);
  });
  it('extinguishes the lamp on departure, changes the call once, and lifts the mask on success', () => {
    const { w, state, runner, choose } = start();
    w.put('guide', 8.6, 2.4, 2.4);
    tick(w.sim, 0.1);
    expect(state.finishLive).toBe(true);
    const first = state.active, attempts = state.attempts;
    w.put('guide', 8.6, 2.4, -3);
    tick(w.sim, 0.4);
    expect(state.finishLive).toBe(false);
    expect(state.active).not.toBe(first);
    expect(state.attempts).toBe(attempts + 1);
    w.put('guide', 8.6, 2.4, 1);
    tick(w.sim, 0.1);
    choose(state.active);
    expect(state.solved).toBe(true);
    expect(runner.carrying).toBeNull();
    tick(w.sim, 0.1);
    expect(w.rt.geom.interactables.every(button => button.enabled === false)).toBe(true);
    expect([...w.sim.items.values()].filter(it => it.rewardOf === w.rt.plugin.id)).toHaveLength(1);
  });
  it('a wrong finish ejects the wearer exactly once and cannot roll straight back to the same lamp', () => {
    const { w, state, choose } = start();
    w.put('guide', 8.6, 2.4, 2.4);
    tick(w.sim, 0.1);
    const first = state.active, attempts = state.attempts;
    choose((first + 1) % 3);
    tick(w.sim, 0.25);
    expect(state.ejections).toBe(1);
    expect(state.attempts).toBe(attempts + 1);
    expect(state.active).not.toBe(first);
    expect(state.runnerId).toBeNull();
  });
});

describe('Three and four walkers at the Double-Turnstile Pattern House', () => {
  it('a second reader cannot cross to the workshop with the active answer', () => {
    const w = world('18-turnstile-house'), s = w.s() as TurnstileHouseState;
    w.put('reader', 3, 0, 0);
    w.put('builder', -3, 0, 0);
    w.put('switch', 2, 0, 1);
    tick(w.sim, 0.1);
    const first = [...s.targets];
    w.put('switch', 0, 0, 7);
    tick(w.sim, 0.1);
    expect(s.targets).toEqual(first);
    w.put('switch', -3, 0, 1);
    tick(w.sim, 0.2);
    expect(s.revision).toBe(1);
    expect(s.lit).toBe(true);
    expect(s.targets.every((v, i) => v !== first[i])).toBe(true);
    expect(s.pegs).toEqual(Array(5).fill(null));
    const next = [...s.targets];
    w.put('helper', -2, 0, -1);
    tick(w.sim, 0.25);
    expect(s.targets).toEqual(next);
  });
  it('routes speech from the clue room to the workshop only, then restores normal voice', () => {
    const w = world('18-turnstile-house');
    const a = w.put('caller', 2, 0, 0), b = w.put('builder', -2, 0, 0);
    const c = w.put('second', -3, 0, 1), d = w.put('outside', 0, 0, 6);
    tick(w.sim, 0.1);
    expect(w.sim.hearingGain(a, b)).toBe(1);
    expect(w.sim.hearingGain(b, a)).toBe(0);
    expect(w.sim.hearingGain(b, c)).toBe(1);
    expect(w.sim.hearingGain(a, d)).toBe(0);
    expect(w.sim.walkieJammed(b)).toBe(true);
    w.put('caller', 3, 0, 6);
    tick(w.sim, 0.1);
    expect(w.sim.hearingGain(b, a)).toBeGreaterThan(0);
    expect(w.sim.walkieJammed(b)).toBe(false);
  });
});

it.each(['17-golden-head-course', '18-turnstile-house'])('four bots actually retrieve the single reward after role checks at %s', (id) => {
  const result = verifyWithBots(id, { bots: 4, seed: 17318, maxSeconds: 300 });
  expect(result.solved, JSON.stringify(result)).toBe(true);
  expect(result.rewardCollected).toBe(true);
});

describe('a re-opened room restores the height and facing of the whole display', () => {
  for (const id of ['12-seaside-elevator', '16-singing-booths', '18-turnstile-house', '19-one-way-mirror']) {
    it(id + ' returns carried and socketed pieces to their original mounts', () => {
      const w = world(id);
      const pieces = [...w.sim.items.values()].filter(it => it.owner === id && (it.kind === 'tablet' || it.kind === 'speaker'));
      const poses = () => pieces.map(({ id, x, y, z, yaw, resting, socket, carriedBy }) => ({ id, x, y, z, yaw, resting, socket, carriedBy }));
      const original = poses();
      expect(pieces.length).toBeGreaterThan(1);
      if (id === '12-seaside-elevator') {
        pressFrom(w, 'a', 'p12:seal', 1.5, -2.4);
        w.put('a', -1.5, 0, -2.2);
      } else if (id === '16-singing-booths') {
        w.put('a', 2.6, 0, -2.6);
        pressFrom(w, 'b', 'p16:door:hall', -4.6, 0.4);
      } else if (id === '18-turnstile-house') {
        w.put('a', 3, 0, -1);
        w.put('b', -3, 0, -1);
      } else {
        w.put('a', 3, 0, 1);
        pressFrom(w, 'b', 'p19:door:a', -4.4, 3.2);
      }
      tick(w.sim, 0.1);
      expect(w.s().lit ?? w.s().cluesVisible).toBe(true);
      w.sim.giveItem(pieces[0].id, 'a');
      w.sim.socketItem(pieces[1].id, 'fixture:hook', w.L.p(0, 2, 0), 1.26);
      w.sim.removePlayer('a');
      tick(w.sim, 1.5);
      expect(w.s().lit ?? w.s().cluesVisible).toBe(false);
      expect(poses()).toEqual(original);
    });
    it(id + ' stays solvable by four bots with the restored display poses', () => {
      const result = verifyWithBots(id, { bots: 4, seed: 16218, maxSeconds: 300 });
      expect(result.solved && result.rewardCollected, JSON.stringify(result)).toBe(true);
    });
  }
});

describe('14 cliff relay roles', () => {
  const id = '14-two-cliff-relay';
  it('requires both speakers in the open air to bridge the concrete rooms', () => {
    const w = world(id);
    const a = w.put('caller', 0, 5, -8);
    const b = w.put('operator', 0, 5, 8);
    const c = w.put('friend', 1, 5, -8);
    expect(w.sim.hearingGain(a, c)).toBe(1);
    expect(w.sim.hearingGain(a, b)).toBe(0);
    expect(w.sim.hearingGain(b, a)).toBe(0);
    expect(w.sim.walkieJammed(a)).toBe(true);
    expect(w.sim.walkieJammed(b)).toBe(true);
    w.put(a.id, 0, 5, -3.1);
    expect(w.sim.hearingGain(a, b)).toBe(0);
    w.put(b.id, 0, 5, 3.1);
    expect(w.sim.hearingGain(a, b)).toBeGreaterThan(0.8);
    expect(w.sim.hearingGain(b, a)).toBeGreaterThan(0.8);
    expect(w.sim.hearingGain(c, b)).toBe(0);
  });
  it.each(['crossing', 'disconnect'])('changes a memorized clue on reader %s with another reader still present', how => {
    const w = world(id);
    const s = w.s() as CliffState;
    w.put('caller', -1, 5, -8);
    w.put('visitor', 1, 5, -8);
    w.put('operator', 1, 5, 8);
    tick(w.sim, 0.1);
    const seen = s.lit;
    w.put('visitor', -5, 5, -8);
    tick(w.sim, 0.1);
    expect(s.lit).toBe(seen);
    if (how === 'disconnect') w.sim.removePlayer('visitor');
    else w.put('visitor', 1.5, 5, 8);
    tick(w.sim, 0.1);
    expect(s.live).toBe(true);
    expect(s.lit).not.toBe(seen);
    const fresh = s.lit;
    tick(w.sim, 0.5);
    expect(s.lit).toBe(fresh);
  });
  it('rejects the memorized press even when it arrives before the next tick', () => {
    const w = world(id);
    const s = w.s() as CliffState;
    w.put('caller', -1, 5, -8);
    w.put('visitor', 1, 5, -8);
    tick(w.sim, 0.1);
    const f = cliffFixture(s.lit, 'B');
    pressFrom(w, 'visitor', 'p14:btn:' + s.lit, f.x + Math.sin(f.yaw), f.z + Math.cos(f.yaw), 5);
    expect(s.round).toBe(0);
  });
  it('lets four bots use the balconies for all five calls and collect a single reward', () => {
    const r = verifyWithBots(id, { bots: 4, seed: 44, maxSeconds: 300 });
    expect(r.solved && r.rewardCollected, JSON.stringify(r)).toBe(true);
  });
});

describe('10 barn visibility and controls', () => {
  const id = '10-orange-barn';
  it('keeps all five panels visible from the authored reading spot on a 4:3 display', async () => {
    const { BARN_TERMINAL } = await import('../../src/index');
    const w = world(id);
    const c = w.L.p(BARN_TERMINAL.x + 0.23, 0, BARN_TERMINAL.z);
    const p = w.rt.geom.points.read;
    // Default vertical FOV is 64 degrees, outer symbol faces are 3.7 m apart edge-to-edge.
    expect(Math.hypot(p.x - c.x, p.z - c.z) * Math.tan(32 * Math.PI / 180) * 4/3).toBeGreaterThan(1.85);
  });
  it('only offers the hidden switch while it can release a sealed rack', () => {
    const w = world(id);
    const show = () => w.sim.interactable('p10:switch')!.enabled;
    expect(show()).toBe(false);
    pressFrom(w, 'a', 'p10:btn:a', -4.6, 3);
    pressFrom(w, 'b', 'p10:btn:b', 4.6, 3);
    expect(show()).toBe(true);
    pressFrom(w, 'b', 'p10:switch', 0.72, -2.4);
    expect(show()).toBe(false);
    w.s().solved = true;
    tick(w.sim, 0.1);
    expect(w.rt.geom.interactables.filter(it => it.enabled !== false)).toHaveLength(0);
  });
  it('lets four bots relay the five symbols from the updated reading spot', () => {
    const r = verifyWithBots(id, { bots: 4, seed: 79, maxSeconds: 300 });
    expect(r.solved && r.rewardCollected, JSON.stringify(r)).toBe(true);
  });
});

describe('11 multi-viewer signals', () => {
  const id = '11-blue-signal';
  const stage = () => {
    const w = world(id);
    const east = w.put('east', 7.4, 0, 0);
    const extra = w.put('extra', 8, 0, 1);
    const start = () => pressFrom(w, 'west', 'p11:start', -7.4, 0.6);
    start();
    tick(w.sim, 2.15);
    return { ...w, east, extra, start, st: w.s() as SignalState };
  };
  it('a third person sprinting between occupied pads cannot read both banks in a single flash', async () => {
    const { canReadSignal } = await import('../../src/index');
    const w = stage();
    const read = (p: typeof w.extra) => SIGNAL_COLUMNS.map((_, k) => canReadSignal(w.rt.geom, w.st, w.sim.time, k, p)).filter(Boolean).length;
    expect(read(w.extra)).toBe(5);
    w.put('extra', -7.5, 0, 1);
    expect(read(w.extra)).toBe(0);
    tick(w.sim, 0.1);
    expect(read(w.extra)).toBe(0);
    expect(read(w.east)).toBe(5);
    expect(read(w.put('late', 6.8, 0, -1))).toBe(0);
    expect(read(w.sim.players.get('west')!)).toBe(5);
  });
  it('a substitute cannot preserve an interrupted flash when all original readers leave that side', () => {
    const w = stage();
    w.put('late', -7.2, 0, 1);
    w.put('west', -4, 0, 0);
    tick(w.sim, 0.1);
    expect(w.st.startAt).toBeLessThan(0);
    expect(w.st.answer).toBeNull();
  });
  it('changes both counts and the total after a miss or a replay', () => {
    const w = stage();
    const counts = () => [w.st.heads.slice(0, 5), w.st.heads.slice(5)].map(h => h.flat().filter(Boolean).length);
    for (let i = 0; i < 45; i++) {
      tick(w.sim, 5.8);
      const old = counts();
      const total = w.st.total;
      if (i % 2 === 0) {
        pressFrom(w, 'extra', 'p11:submit', 0.4, 6.2);
        tick(w.sim, 6);
        expect(w.st.counter.phase).toBe('fail');
      }
      w.start();
      expect(w.st.total).not.toBe(total);
      const current = counts();
      expect(current[0]).not.toBe(old[0]);
      expect(current[1]).not.toBe(old[1]);
      expect(current[0] + current[1]).toBe(w.st.total);
      expect(w.st.total).toBeGreaterThanOrEqual(11);
      expect(w.st.total).toBeLessThanOrEqual(24);
    }
  });
  it('lets four bots count from their assigned pads and earn the gourd', () => {
    const r = verifyWithBots(id, { bots: 4, seed: 79, maxSeconds: 300 });
    expect(r.solved && r.rewardCollected, JSON.stringify(r)).toBe(true);
  });
});

describe('board prompts follow the actions available to the crew', () => {
  const boards = ['01-blue-pegboard', '16-singing-booths', '18-turnstile-house', '19-one-way-mirror'];
  for (const id of boards) {
    it(id + ' locks the board during judging and releases it for a retry', () => {
      const w = world(id);
      const controls = w.rt.geom.interactables.filter(it => it.kind === 'socket' || it.id.endsWith(':submit'));
      expect(controls).toHaveLength(6);
      for (const phase of ['ticking', 'fail', 'idle']) {
        w.s().evaluator.phase = phase;
        w.rt.plugin.syncGeometry?.(w.s(), w.rt.geom, 0);
        expect(controls.map(it => it.enabled !== false)).toEqual(controls.map(() => phase !== 'ticking'));
      }
    });
  }
  it('kettle squares only accept presses inside a sealed puzzle', () => {
    const w = world('13-playground-kettles');
    const panel = w.rt.geom.interactables.filter(it => it.id.startsWith('p13:btn:'));
    expect(panel).toHaveLength(16);
    for (const door of ['open', 'sealed', 'open']) {
      w.s().door = door;
      w.rt.plugin.syncGeometry?.(w.s(), w.rt.geom, 0);
      expect(panel.every(it => (it.enabled !== false) === (door === 'sealed'))).toBe(true);
    }
  });
  for (const id of [...boards, '13-playground-kettles']) {
    it('verifyWithBots ' + id + ' retires finished prompts and pays once', () => {
      const r = verifyWithBots(id, { bots: 4, seed: 26, maxSeconds: 300, done(sim) {
        const rewards = [...sim.items.values()].filter(item => item.rewardOf === id);
        if (rewards.length !== 1 || !rewards[0].carriedBy) return false;
        const controls = sim.puzzles.get(id)!.geom.interactables.filter(it =>
          id === '13-playground-kettles' ? it.id.startsWith('p13:btn:') : it.kind === 'socket' || it.id.endsWith(':submit'));
        return controls.length > 0 && controls.every(it => it.enabled === false);
      } });
      expect(r.solved && r.rewardCollected, JSON.stringify(r)).toBe(true);
    });
  }
});
