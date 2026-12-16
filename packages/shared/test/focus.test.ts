import { describe, expect, it, vi } from 'vitest';
import { WorldSim, createIslandSim, findFocus, handsPos, type ItemKind } from '../src';

function pair(kind: ItemKind) {
  const sim = new WorldSim({ plugins: [], scatter: false });
  const a = sim.addPlayer('guide', { x: 0, z: 214 });
  const b = sim.addPlayer('climber', { x: 0, z: 212.4, yaw: Math.PI });
  a.pitch = Math.atan2(handsPos(b).y - a.y - 2, a.z - handsPos(b).z);
  const item = sim.spawnItem({ kind, x: a.x, y: a.y + 1, z: a.z });
  sim.giveItem(item.id, a.id);
  return { sim, a, b, item };
}

describe('the action prompt agrees with the authoritative handover', () => {
  it('does not offer a handover through the pane, then succeeds after it opens', () => {
    const { sim, a, b, item } = pair('walkie');
    const pane = { kind: 'box' as const, x: 0, z: 213.2, hx: 2, hz: 0.05, y0: a.y - 1, y1: a.y + 3, yaw: 0, enabled: true };
    sim.physics.add(pane);
    const target = 'player:' + b.id;
    sim.act(a.id, { type: 'interact', target });
    expect(item.carriedBy).toBe(a.id);
    expect(findFocus(sim, a.id)).toBeNull();
    pane.enabled = false;
    expect(findFocus(sim, a.id)?.id).toBe(target);
    sim.act(a.id, { type: 'interact', target });
    expect(item.carriedBy).toBe(b.id);
  });
  it.each(['backpack', 'belt'] as const)('fits a %s to a busy hand exactly once', kind => {
    const { sim, a, b } = pair(kind);
    const radio = sim.spawnItem({kind: 'walkie', x: b.x, y: b.y + 1, z: b.z});
    sim.giveItem(radio.id, b.id);
    const target = 'player:' + b.id;
    expect(findFocus(sim, a.id)?.id).toBe(target);
    sim.act(a.id, {type:'interact', target});
    expect(b[kind]).toBe(true);
    expect(b.carrying).toBe(radio.id);
    const spare = sim.spawnItem({ kind, x: a.x, y: a.y + 1, z: a.z });
    sim.giveItem(spare.id, a.id);
    expect(findFocus(sim, a.id)).toBeNull();
    sim.act(a.id, {type:'interact', target});
    expect(a.carrying).toBe(spare.id);
  });
  it('skips remote board lookups at the beach but still supports a long range order', () => {
    const sim = createIslandSim({ seed: 7 });
    const p = sim.addPlayer('spotter');
    const query = vi.spyOn(sim, 'socketOccupant');
    findFocus(sim, p.id);
    expect(query).not.toHaveBeenCalled();
    const post = sim.interactable('hub:pot:0')!;
    const gourd = sim.spawnItem({ kind: 'gourd', x: post.x, y: post.y, z: post.z });
    sim.socketItem(gourd.id, post.id, post);
    Object.assign(p, { x: post.x, y: post.y - 2, z: post.z + 5, yaw: 0, pitch: 0 });
    expect(findFocus(sim, p.id)?.id).not.toBe(post.id);
    expect(findFocus(sim, p.id, { ignoreReach: true, forBotOrder: true, maxDist: 7 })?.id).toBe(post.id);
  });
});
