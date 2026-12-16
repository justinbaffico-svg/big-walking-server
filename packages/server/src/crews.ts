import { matchMaker } from '@colyseus/core';
import { getCheckpoint, PROTOCOL_MISMATCH, PROTOCOL_VERSION } from '@bigwalk/shared';
import type { IslandRoom } from './IslandRoom';
import { saveStore, validateCrewCode } from './saves';

/** Includes locked/full rooms. Never use joinOrCreate for a durable crew: it can fork a full room. */
export const activeCrews = new Map<string, string>();
const pending = new Map<string, Promise<unknown>>();

/** This server owns its rooms and saves. Include locked rooms so a full crew cannot look missing. */
export function listCrews() {
  const live = [...activeCrews].flatMap(([code, roomId]) => {
    const room = matchMaker.getLocalRoomById(roomId) as IslandRoom | undefined;
    if (!room?.sim || !room.clients.length) return [];
    const names = room.clients.map((client) => room.sim.players.get(client.sessionId)?.name ?? 'Walker');
    return [{ code, humans: names.length, names, ...(room.sim.checkpoint ? { checkpoint: room.sim.checkpoint.code } : {}) }];
  }).slice(0, 10);
  return { live, saved: saveStore.summaries(new Set(activeCrews.keys())) };
}

export async function reserveCrew(options: Record<string, unknown>) {
  if (options.protocol !== PROTOCOL_VERSION) throw new Error(PROTOCOL_MISMATCH);
  const code = options.code === undefined ? undefined : validateCrewCode(options.code);
  const requestedCheckpoint = options.checkpoint === undefined ? (options.unlock ? 'CP-OPEN' : undefined) : options.checkpoint;
  const checkpoint = typeof requestedCheckpoint === 'string' ? getCheckpoint(requestedCheckpoint)?.code : undefined;
  if (requestedCheckpoint !== undefined) {
    if (code) throw new Error('A checkpoint starts a new island. Remove the existing crew code.');
    if (!checkpoint) throw new Error('Unknown checkpoint code. Choose one from Checkpoints.');
  }
  // Accept only the deliberate client options. Do not let callers select an internal save filename.
  const join = { name: options.name, bots: options.bots, palette: options.palette, protocol: PROTOCOL_VERSION };
  if (!code) return matchMaker.create('island', { ...join, tod: options.tod, ...(checkpoint ? { checkpoint } : {}) });
  const previous = pending.get(code) ?? Promise.resolve();
  const operation = previous.catch(() => undefined).then(async () => {
    const roomId = activeCrews.get(code);
    if (roomId) return matchMaker.joinById(roomId, join);
    return matchMaker.create('island', { ...join, save: code });
  });
  pending.set(code, operation);
  try {
    return await operation;
  } finally {
    if (pending.get(code) === operation) pending.delete(code);
  }
}
