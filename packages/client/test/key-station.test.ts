import { describe, expect, it } from 'vitest';
import { createIslandSim, GOURD_COLORS, type HubState, type RedTowerState, type WorldSim } from '@bigwalk/shared';
import { keyStationStep, locateStationKey, type KeyLocation } from '../src/puzzles/KeyStationPlate';

type Site = 'hub' | 'red-tower';

describe('live key station plates', () => {
  it.each(['hub', 'red-tower'])('shows each milestone in %s even if the save opens partway through', id => {
    const s = createIslandSim({ puzzles: [id] }).puzzles.get(id)!.state as HubState | RedTowerState;
    const map = 'mapUnlocked' in s;
    expect(keyStationStep(s)).toBe(map ? 'Fill roof pots' : 'Fill the pots');
    s.blankIssued = true;
    expect(keyStationStep(s)).toBe(map ? 'Roof to cutter 1' : 'Tray to cutter 1');
    for (let i = 1; i <= 5; i++) {
      s.chain.millStart = 0;
      expect(keyStationStep(s)).toBe('Cutting…');
      s.chain.millStart = null;
      s.chain.stage = i;
      if (i < 5) expect(keyStationStep(s)).toBe('Next cutter ' + (i + 1));
    }
    expect(keyStationStep(s)).toBe(map ? 'Unlock map room' : 'Unlock bridge');
    if (map) s.mapUnlocked = true;
    else {
      s.unlocked = true;
      expect(keyStationStep(s)).toBe('Lowering bridge');
      s.bridge = 1;
    }
    expect(keyStationStep(s)).toBe(map ? 'Map Room open' : 'Bridge down');
  });

  it.each(['hub', 'red-tower'])('names where the %s key really is at every stage', id => {
    const s = createIslandSim({ puzzles: [id] }).puzzles.get(id)!.state as HubState | RedTowerState;
    const map = 'mapUnlocked' in s;
    const home: KeyLocation = map ? 'base' : 'yard';
    const issue: KeyLocation = map ? 'roof' : 'tray';
    const Home = map ? 'Base' : 'Yard';
    // Nothing to locate before the pots are full, and milling wins over any location.
    expect(keyStationStep(s, home)).toBe(map ? 'Fill roof pots' : 'Fill the pots');
    s.blankIssued = true;
    expect(keyStationStep(s, issue)).toBe(map ? 'Roof to cutter 1' : 'Tray to cutter 1');
    expect(keyStationStep(s, home)).toBe(Home + ' to cutter 1');
    expect(keyStationStep(s, 'held')).toBe('Take to cutter 1');
    // Looked up but nowhere near the issue point, yard or base: the plate must not claim tray / roof.
    expect(keyStationStep(s, null)).toBe('Bring blank to cutter 1');
    expect(keyStationStep(s, undefined)).toBe(map ? 'Roof to cutter 1' : 'Tray to cutter 1');
    // The other site's words also resolve (one helper serves both plates).
    expect(keyStationStep(s, map ? 'yard' : 'base')).toBe((map ? 'Yard' : 'Base') + ' to cutter 1');
    expect(keyStationStep(s, map ? 'tray' : 'roof')).toBe(map ? 'Tray to cutter 1' : 'Roof to cutter 1');
    for (let stage = 1; stage < 5; stage++) {
      s.chain.stage = stage;
      expect(keyStationStep(s, 'held')).toBe('Take to cutter ' + (stage + 1));
      expect(keyStationStep(s, home)).toBe(Home + ' → cutter ' + (stage + 1));
      expect(keyStationStep(s, 'cutter')).toBe('Next cutter ' + (stage + 1));
      expect(keyStationStep(s, null)).toBe('Next cutter ' + (stage + 1));
      s.chain.millStart = 0;
      expect(keyStationStep(s, 'cutter')).toBe('Cutting…');
      s.chain.millStart = null;
    }
    s.chain.stage = 5;
    expect(keyStationStep(s, 'yard')).toBe('Yard → bridge lock');
    expect(keyStationStep(s, 'base')).toBe('Base → map lock');
    for (const where of ['held', 'cutter', null] as KeyLocation[])
      expect(keyStationStep(s, where)).toBe(map ? 'Unlock map room' : 'Unlock bridge');
    if (map) s.mapUnlocked = true;
    else Object.assign(s, { unlocked: true, bridge: 1 });
    expect(keyStationStep(s, home)).toBe(map ? 'Map Room open' : 'Bridge down');
  });
});

/** A site with its pots full and a blank issued at the given cut, plus a save round-trip helper. */
function issuedSite(site: Site, stage: number) {
  const sim = createIslandSim({ puzzles: [site], scatter: false });
  const rt = sim.puzzles.get(site)!;
  const s = rt.state as HubState | RedTowerState;
  const prefix = site === 'hub' ? 'hub:pot' : 'tower:pot';
  const color = site === 'hub' ? GOURD_COLORS.starter : GOURD_COLORS.red;
  s.pots.forEach((_, k) => {
    const socket = rt.geom.interactables.find((t) => t.id === `${prefix}:${k}`)!;
    sim.spawnItem({ id: `pot-${k}`, kind: 'gourd', color, x: socket.x, y: socket.y + 0.15, z: socket.z,
      socket: socket.id, owner: null, resting: true });
    s.pots[k] = `pot-${k}`;
  });
  s.blankIssued = true;
  s.chain.stage = stage;
  s.chain.arrows = s.chain.arrows.map((_, k) => k < stage);
  // The blank lands next to its issue point: the lighthouse tray, or the tower roof chute.
  const issue = site === 'hub' ? rt.geom.points.chute : rt.geom.dispense!;
  const key = sim.spawnItem({ id: 'station-key', kind: stage === 5 ? 'key' : 'keyBlank', color: '#e2b53b', cutStage: stage,
    owner: site, x: issue.x + 0.9, y: issue.y - 0.4, z: issue.z + 0.6, resting: true });
  return { sim, rt, s, key };
}

function roundTrip(sim: WorldSim) {
  const restored = createIslandSim({ puzzles: [...sim.puzzles.keys()], scatter: false });
  restored.importSave(JSON.parse(JSON.stringify(sim.exportSave())));
  return restored;
}

describe('locateStationKey', () => {
  it.each([
    ['hub', 'tray', 'yard', 'Tray to cutter 1', 'Yard to cutter 1'],
    ['red-tower', 'roof', 'base', 'Roof to cutter 1', 'Base to cutter 1'],
  ] as const)('%s: a fresh blank sits at the %s, a restored one comes back to the %s', (site, issued, home, before, after) => {
    const { sim, rt, s } = issuedSite(site, 0);
    expect(locateStationKey(sim.items.values(), site, rt)).toBe(issued);
    expect(keyStationStep(s, locateStationKey(sim.items.values(), site, rt))).toBe(before);

    // Save restore (TRAYAA / RDTWER style) puts the loose blank at the yard / tower base spawn.
    const restored = roundTrip(sim);
    const rrt = restored.puzzles.get(site)!;
    const key = restored.items.get('station-key')!;
    const spawn = rrt.geom.spawns[0];
    expect(Math.hypot(key.x - spawn.x, key.z - spawn.z)).toBeLessThan(1e-6);
    const where = locateStationKey(restored.items.values(), site, rrt);
    expect(where).toBe(home);
    expect(keyStationStep(rrt.state, where)).toBe(after);
    // The 1-argument call keeps the old wording for anything that does not pass a location.
    expect(keyStationStep(rrt.state)).toBe(before);
  });

  it.each(['hub', 'red-tower'] as const)('%s: held, stowed, socketed, ejected and absent keys', (site) => {
    const { sim, rt, key, s: s0 } = issuedSite(site, 2);
    key.carriedBy = 'p1';
    expect(locateStationKey(sim.items.values(), site, rt)).toBe('held');
    key.carriedBy = null;
    key.stowed = 'hip';
    expect(locateStationKey(sim.items.values(), site, rt)).toBe('held');
    key.stowed = null;
    const cutter = rt.geom.points.cutter2;
    Object.assign(key, { ...cutter, socket: `${site}:cutter:2` });
    expect(locateStationKey(sim.items.values(), site, rt)).toBe('cutter');
    // Ejected in front of a cutter: the generic "Next cutter" wording is the accurate one.
    Object.assign(key, { ...rt.geom.points.cutterOut2, socket: null });
    expect(locateStationKey(sim.items.values(), site, rt)).toBeNull();
    expect(keyStationStep(rt.state, null)).toBe('Next cutter 3');
    // Dropped far from the station before the first cut: the plate says to bring it, not where it was issued.
    s0.chain.stage = 0;
    Object.assign(key, { x: rt.geom.frame.x + 40, y: rt.geom.frame.y, z: rt.geom.frame.z + 40, socket: null });
    expect(locateStationKey(sim.items.values(), site, rt)).toBeNull();
    expect(keyStationStep(s0, locateStationKey(sim.items.values(), site, rt))).toBe('Bring blank to cutter 1');
    expect(keyStationStep(s0)).toBe(site === 'hub' ? 'Tray to cutter 1' : 'Roof to cutter 1');
    s0.chain.stage = 2;
    // Another site's key is ignored.
    key.owner = site === 'hub' ? 'red-tower' : 'hub';
    Object.assign(key, rt.geom.spawns[0]);
    expect(locateStationKey(sim.items.values(), site, rt)).toBeNull();
  });

  it('a restored, fully cut key points at its lock from the yard or base', () => {
    for (const site of ['hub', 'red-tower'] as const) {
      const { sim } = issuedSite(site, 5);
      const restored = roundTrip(sim);
      const rrt = restored.puzzles.get(site)!;
      const where = locateStationKey(restored.items.values(), site, rrt);
      expect(where).toBe(site === 'hub' ? 'yard' : 'base');
      expect(keyStationStep(rrt.state, where)).toBe(site === 'hub' ? 'Yard → bridge lock' : 'Base → map lock');
    }
  });
});
