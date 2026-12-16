import { describe, expect, it, vi } from 'vitest';
import { createIslandSim, type SingingState, type Vec3 } from '@bigwalk/shared';
import { GameAudio } from '../src/fx/Audio';
import type { Game } from '../src/game/Game';

function rig() {
  const sim = createIslandSim({ puzzles: ['16-singing-booths'], scatter: false });
  const puzzle = sim.puzzles.get('16-singing-booths')!;
  const state = puzzle.state as SingingState;
  const me = sim.addPlayer('operator', {});
  Object.assign(me, puzzle.geom.points.rackSpot);
  const speakers = [...sim.items.values()].filter(i => i.kind === 'speaker');
  const game = { sim, me, localId: me.id, hud: { focus: null as null | { id: string } } };
  // Exercise scheduling and disconnection with only the audio hardware stubbed.
  const mix = new GameAudio(game as unknown as Game) as unknown as {
    updateMelodies(ear: Vec3, t: number, ducked: boolean): void;
    panner: () => unknown;
    tone: () => void;
  };
  const active = new Set<unknown>();
  mix.panner = () => {
    const out = { positionX: { value: 0 }, positionY: { value: 0 }, positionZ: { value: 0 }, disconnect: () => active.delete(out) };
    active.add(out);
    return out;
  };
  mix.tone = vi.fn();
  const play = (t: number, ducked = false) => mix.updateMelodies({ ...me, y: me.y + 1.9 }, t, ducked);
  return { game, state, puzzle, me, speakers, active, play };
}

describe('Singing Booths listening', () => {
  it('plays one tune, following the selected box, then the held box, then the nearest', () => {
    const { game, speakers, active, play } = rig();
    const [first, second] = speakers;
    game.hud.focus = { id: 'item:' + first.id };
    play(0);
    expect(active.size).toBe(1);
    expect([...active][0]).toMatchObject({ positionZ: { value: first.z } });
    second.carriedBy = game.localId;
    play(0.1);
    expect(active.size).toBe(1);
    expect([...active][0]).toMatchObject({ positionZ: { value: second.z } });
    second.carriedBy = null;
    game.hud.focus = null;
    play(0.2);
    expect(active.size).toBe(1);
    const nearest = speakers.reduce((a, b) => Math.abs(a.z - game.me.z) < Math.abs(b.z - game.me.z) ? a : b);
    expect([...active][0]).toMatchObject({ positionZ: { value: nearest.z } });
    play(0.3, true);
    expect(active.size).toBe(0);
  });

  it('cuts scheduled notes on a seal or booth exit and never lets a box mask the booth tune', () => {
    const { game, state, puzzle, me, speakers, active, play } = rig();
    Object.assign(me, puzzle.geom.points.doorRoom);
    play(0);
    expect(active.size).toBe(1);
    state.door = 'sealed';
    state.targets = [0, 1, 2, 3, 4];
    puzzle.geom.doors![0].enabled = true;
    play(0.1);
    expect(active.size).toBe(0);
    Object.assign(me, puzzle.geom.points.booth0);
    speakers[0].carriedBy = game.localId;
    play(0.2);
    expect(active.size).toBe(1);
    expect([...active][0]).toMatchObject({ positionX: { value: puzzle.geom.points.booth0.x } });
    speakers[0].carriedBy = null;
    Object.assign(me, puzzle.geom.points.intercomSpot);
    play(0.3);
    expect(active.size).toBe(0);
  });
});
