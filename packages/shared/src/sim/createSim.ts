import { PUZZLES, getPuzzle } from '../puzzles/registry';
import { forceBridgeDown, type HubState } from '../puzzles/hub';
import { WorldSim, ITEM_RADIUS } from './WorldSim';
import { RADIO_STAND } from '../world/anchors';
import { radioStandSolids } from '../world/landmarks';

export interface IslandOptions {
  /** Puzzle ids to load (default: all registered). */
  puzzles?: string[];
  seed?: number;
  scatter?: boolean;
  mirror?: boolean;
  unlockBridge?: boolean;
}

/** Creates the full island simulation used by the server, the offline client and the bot tests. */
export function createIslandSim(opts: IslandOptions = {}): WorldSim {
  const plugins = opts.puzzles ? opts.puzzles.map(getPuzzle) : PUZZLES;
  const sim = new WorldSim({ plugins, seed: opts.seed, scatter: opts.scatter, mirror: opts.mirror });
  // The counter must also exist in client mirrors. Only the authority deals the radios.
  if (!opts.puzzles) sim.physics.add(...radioStandSolids());
  if (!opts.puzzles && !opts.mirror) {
    let i = 0;
    for (const center of RADIO_STAND.centers) for (const slot of RADIO_STAND.slots) {
      const x = center + slot;
      const z = RADIO_STAND.z + RADIO_STAND.lip;
      sim.spawnItem({ id: `starter-walkie-${++i}`, kind: 'walkie', color: '#f2b705', radioChannel: 1,
        x, y: sim.physics.groundAt(x, z, 999) + ITEM_RADIUS.walkie, z, resting: true });
    }
  }
  if (opts.unlockBridge) {
    const rt = sim.puzzles.get('hub');
    if (rt) {
      forceBridgeDown(rt.state as HubState);
      rt.solved = true;
      rt.solvedAt = 0;
      rt.plugin.syncGeometry?.(rt.state, rt.geom, sim.time);
    }
  }
  return sim;
}
