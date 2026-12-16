import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CHECKPOINTS, createCheckpointSim, localFrame } from '@bigwalk/shared';
import { Game } from '../src/game/Game';
import { readCrewList } from '../src/game/crewList';
import { inviteUrl } from '../src/game/net';
import { CheckpointMap } from '../src/ui/CheckpointMap';

describe('checkpoint client routes', () => {
  it.each([undefined, 'CP-OPEN'])('draws independent offline deals for a fresh game at %s', (checkpoint) => {
    const random = vi.spyOn(crypto, 'getRandomValues');
    try {
      const start = (seed: number) => {
        random.mockImplementationOnce((array) => {
          (array as Uint32Array)[0] = seed;
          return array;
        });
        const game = new Game({ online: false, bots: 0, name: 'Tester', checkpoint });
        const rt = game.sim.puzzles.get('01-blue-pegboard')!;
        const L = localFrame(rt.geom.frame);
        Object.assign(game.me!, L.p(0, 0, -3));
        Object.assign(game.sim.addPlayer('builder'), L.p(5.4, 0, 2.6));
        game.sim.act('builder', { type: 'interact', target: 'p01:door:workshop' });
        expect(rt.state.targets).toHaveLength(5);
        return rt.state.targets;
      };
      const first = start(123);
      expect(start(456)).not.toEqual(first);
      expect(start(123)).toEqual(first);
    } finally {
      random.mockRestore();
    }
  });

  it('offline practice uses the checkpoint spawn instead of overriding it with the starting shore', () => {
    const cp = CHECKPOINTS.find((p) => p.code === 'CP-S1')!;
    const game = new Game({ online: false, bots: 0, name: 'Tester', checkpoint: cp.code });
    expect(game.sim.checkpoint?.code).toBe(cp.code);
    expect(Math.hypot(game.me!.x - cp.spawn.x, game.me!.z - cp.spawn.z)).toBeLessThan(8);
    expect(game.sim.puzzles.get('red-tower')?.solved).toBe(false);
  });

  it('adopts server exploration permissions and never seeds a requested online checkpoint locally', () => {
    const game = new Game({ online: true, bots: 0, name: 'Tester', checkpoint: 'CP-OPEN' });
    expect(game.sim.checkpoint).toBeUndefined();
    const server = createCheckpointSim('CP-OPEN');
    game.receiveSnapshot(server.snapshot(), 1, true);
    expect(game.sim.checkpoint?.exploration).toBe(true);
    expect(game.sim.checkpoint?.code).toBe('CP-OPEN');
    expect([...game.sim.puzzles.values()].every((rt) => !rt.solved)).toBe(true);
  });

  it('folds the old offline unlock shortcut into an exploration checkpoint', () => {
    const game = new Game({ online: false, bots: 0, name: 'Tester', unlock: true });
    expect(game.sim.checkpoint?.code).toBe('CP-OPEN');
    expect(game.sim.puzzles.get('hub')?.solved).toBe(false);
  });

  it('preserves known checkpoint labels while discarding untrusted labels', () => {
    const list = readCrewList({
      live: [{ code: 'ABC234', humans: 2, names: ['A', 'B'], checkpoint: 'CP-S1' }],
      saved: [{ code: 'BCD234', solved: 0, lastPlayed: 12345, checkpoint: '<script>' }],
    });
    expect(list.live[0].checkpoint).toBe('CP-S1');
    expect(list.saved[0]).not.toHaveProperty('checkpoint');
  });

  it('invites join the existing crew and strip the checkpoint creation query', () => {
    const url = new URL(inviteUrl('https://example.test/?checkpoint=CP-OPEN&unlock=1', 'temporary', 'wss://example.test', 'ABC234'));
    expect([...url.searchParams]).toEqual([['save', 'ABC234'], ['server', 'wss://example.test']]);
  });
});

describe('paper map accessibility', () => {
  it('exposes every shared checkpoint as a named pin and a plain cheat-sheet row', () => {
    const html = renderToStaticMarkup(createElement(CheckpointMap, { selectedCode: 'CP-OPEN', onSelect: () => {} }));
    for (const cp of CHECKPOINTS) {
      expect(html).toContain(`data-map-pin="${cp.code}"`);
      expect(html).toContain(`${cp.code}:`);
    }
    expect(html).toContain('Checkpoint cheat sheet');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('Explore');
    expect(html).toContain('Spawn:');
  });
});
