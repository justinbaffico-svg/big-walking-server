import { CREW_CODE, serverHttpUrl } from './crew';
import { CHECKPOINTS } from '@bigwalk/shared';

const checkpointLabel = (value: unknown): { checkpoint?: string } => typeof value === 'string' && CHECKPOINTS.some((p) => p.code === value) ? { checkpoint: value } : {};

export interface CrewList {
  live: Array<{ code: string; humans: number; names: string[]; checkpoint?: string }>;
  saved: Array<{ code: string; solved: number; lastPlayed: number; checkpoint?: string }>;
}

/** Treat an older build or an Access login page as unavailable, never as an empty server. */
export function readCrewList(value: unknown): CrewList {
  if (!value || typeof value !== 'object') throw new Error('Island list unavailable.');
  const { live, saved } = value as Record<string, unknown>;
  if (!Array.isArray(live) || !Array.isArray(saved)) throw new Error('Island list unavailable.');
  return {
    live: live.slice(0, 10).flatMap((crew) => {
      if (!crew || !CREW_CODE.test(crew.code) || !Number.isInteger(crew.humans) || crew.humans < 1 || crew.humans > 4 || !Array.isArray(crew.names)) return [];
      return [{ code: crew.code, humans: crew.humans, names: crew.names.filter((n: unknown): n is string => typeof n === 'string').slice(0, 4).map((n: string) => n.slice(0, 20)), ...checkpointLabel(crew.checkpoint) }];
    }),
    saved: saved.slice(0, 10).flatMap((crew) => {
      if (!crew || !CREW_CODE.test(crew.code) || !Number.isInteger(crew.solved) || crew.solved < 0 || !Number.isFinite(crew.lastPlayed) || crew.lastPlayed <= 0 || !Number.isFinite(new Date(crew.lastPlayed).getTime())) return [];
      return [{ code: crew.code, solved: crew.solved, lastPlayed: crew.lastPlayed, ...checkpointLabel(crew.checkpoint) }];
    }),
  };
}

export async function fetchCrewList(serverUrl: string, signal: AbortSignal): Promise<CrewList> {
  const response = await fetch(`${serverHttpUrl(serverUrl)}s`, { cache: 'no-store', signal });
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error('Island list unavailable.');
  return readCrewList(await response.json());
}
