import type { SavedPuzzle } from './island-save';
import type { ItemState } from './protocol';
import solvedFixtures from './fixtures/checkpoint-solves.json';
import { PUZZLES, getPuzzle } from './puzzles/registry';
import { SPAWN, MONUMENTS } from './world/anchors';
import { anchorFrame, getAnchorDef } from './world/terrain';
import { monumentFrame } from './world/landmarks';
import { createIslandSim } from './sim/createSim';
import type { WorldSim } from './sim/WorldSim';

export interface Checkpoint {
  code: string;
  name: string;
  solvedPuzzleIds: string[];
  description: string;
  spawn: { x: number; z: number };
  spawnName: string;
  exploration: boolean;
}

type Fixture = { puzzle: SavedPuzzle; items: ItemState[] };
const fixtures = solvedFixtures as Record<string, Fixture>;
const starter = PUZZLES.filter((p) => p.catalog >= 1 && p.catalog <= 4).map((p) => p.id);
const sector1 = PUZZLES.filter((p) => p.catalog >= 1 && p.catalog <= 9).map((p) => p.id);
const early = [...sector1, 'hub', 'red-tower'];
const later = PUZZLES.filter((p) => p.catalog >= 10).sort((a, b) => a.catalog - b.catalog);
const siteCodes: Record<number, string> = { 10:'BARN', 11:'SIGNAL', 12:'SEASIDE', 13:'KETTLES', 14:'CLIFFS', 15:'DOME', 16:'SINGING', 17:'GOLDEN', 18:'TURNSTILE', 19:'MIRROR', 20:'HEAVY' };
const approach = (id: string) => {
  const plugin = getPuzzle(id);
  const p = plugin.build(anchorFrame(getAnchorDef(plugin.anchorId))).spawns[0];
  return { x: p.x, z: p.z };
};
const monumentApproach = (id: string) => {
  const monument = MONUMENTS.find((m) => m.id === id)!;
  const p = monumentFrame(monument).p(0, 0, monument.padRadius + 3);
  return { x: p.x, z: p.z };
};
function checkpoint(code: string, name: string, solved: string[], spawn: {x:number;z:number}, spawnName: string, exploration = false): Checkpoint {
  return { code, name, solvedPuzzleIds: [...solved], spawn, spawnName, exploration,
    description: exploration ? 'All progression access open; every puzzle unsolved and playable. Personal map travel enabled.'
      : solved.length ? `Already solved: ${solved.map((id) => getPuzzle(id).title).join(', ')}.` : 'Fresh island; no puzzles solved.' };
}

/** Single catalog feeds creation, map pins, accessible lists and the generated cheat sheet. */
export const CHECKPOINTS: Checkpoint[] = [
  checkpoint('CP-START', 'Start of the game', [], SPAWN, 'Starting beach'),
  checkpoint('CP-HUB', 'Drawbridge down / hub unlocked', [...starter, 'hub'], approach('hub'), 'Lighthouse plaza, by the bridge trail'),
  checkpoint('CP-S1', 'Sector 1 done', [...sector1, 'hub'], approach('red-tower'), 'Red Tower south approach; receivers and map key still playable'),
  checkpoint('CP-RED', 'Red Tower / Map Room unlocked', early, { x: 18.865685424949238, z: -85.63431457505077 }, 'Foot of the Map Room stairs'),
  ...later.map((p, k) => checkpoint(`CP-${p.catalog}-${siteCodes[p.catalog]}`,
    p.title, [...early, ...later.slice(0, k).map((prior) => prior.id)], approach(p.id), `${p.title} exterior approach`)),
  checkpoint('CP-ALL', 'Everything solved', PUZZLES.filter((p) => p.id !== 'glean-hq').map((p) => p.id), approach('glean-hq'), 'Glean HQ plaza'),
  checkpoint('CP-OPEN', 'Everything unlocked / exploration', [], { x: -12, z: 10 }, 'Main-island bridge landing', true),
  checkpoint('EX-TAJ', 'Taj Mahal', [], monumentApproach('taj'), 'Taj Mahal reflecting-pool approach', true),
  checkpoint('EX-TEMPLE', 'Beach temple', [], monumentApproach('gopuram'), 'Gopuram temple approach', true),
  checkpoint('EX-HAWA', 'Hawa Mahal', [], monumentApproach('hawa'), 'Hawa Mahal forecourt', true),
  checkpoint('EX-VIEW', 'Hill viewpoint', [], monumentApproach('chhatri-hill'), 'Hilltop chhatri viewpoint', true),
  checkpoint('EX-BEACH', 'Starting shore', [], { x: -20, z: 218 }, 'Quiet starting beach', true),
];

export function getCheckpoint(code: unknown): Checkpoint | undefined {
  return typeof code === 'string' ? CHECKPOINTS.find((cp) => cp.code === code.trim().toUpperCase()) : undefined;
}

/** Every fixture is a real four-bot solve, including the receivers and five-stage cutter chains. */
export function createCheckpointSim(code: string, seed?: number): WorldSim {
  const cp = getCheckpoint(code);
  if (!cp) throw new Error('Unknown checkpoint code');
  const sim = createIslandSim({ seed });
  const save = sim.exportSave();
  const items = new Map<string, ItemState>();
  for (const id of cp.solvedPuzzleIds) {
    const fixture = fixtures[id];
    if (!fixture) throw new Error(`Missing bot checkpoint fixture for ${id}`);
    save.puzzles[id] = fixture.puzzle;
    for (const item of fixture.items) items.set(item.id, item);
  }
  // Progression fixture receiver contents replace the original loose rewards of those same ids.
  for (const id of ['hub', 'red-tower']) if (cp.solvedPuzzleIds.includes(id))
    for (const item of fixtures[id].items) items.set(item.id, item);
  save.items = [...items.values()];
  save.checkpoint = { code: cp.code, exploration: cp.exploration, spawn: { ...cp.spawn } };
  sim.importSave(save);
  const safe = sim.safeTravelSpot(cp.spawn.x, cp.spawn.z);
  if (!safe) throw new Error(`Checkpoint has no safe dry approach: ${cp.code}`);
  // The catalog pin and actual landing are checked to agree in checkpoint tests.
  sim.checkpoint!.spawn = { x: safe.x, z: safe.z };
  return sim;
}

/** Exact audited progression/access barriers. Attempt seals remain part of their own puzzle. */
export const EXPLORATION_GATES = [
  { puzzleId: 'hub', solidId: 'bridge-deck', enabled: true, reason: 'Drawbridge deck connects starter islet to main island, without spending gourds or keys.' },
  { puzzleId: 'red-tower', solidId: 'tower:map-door', enabled: false, reason: 'Map Room key door opens without filling receiver pots or cutting the red key.' },
  { puzzleId: '07-yellow-maze-handoff', solidId: 'p07:gate:0', enabled: false, reason: 'First plate-controlled maze access gate is lowered.' },
  { puzzleId: '07-yellow-maze-handoff', solidId: 'p07:gate:1', enabled: false, reason: 'Second plate-controlled maze access gate is lowered.' },
  { puzzleId: '17-golden-head-course', solidId: 'p17:gate', enabled: false, reason: 'Golden Head entry gate opens; unmasked visitors are not ejected in exploration.' },
  { puzzleId: '17-golden-head-course', solidId: 'p17:exit', enabled: false, reason: 'Golden Head finish exit opens before the puzzle is solved.' },
] as const;
