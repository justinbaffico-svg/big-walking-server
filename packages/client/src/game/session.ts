import type { VoiceComms } from '../comms/VoiceComms';
import type { GameAudio } from '../fx/Audio';
import type { Game, GameOptions } from './Game';
import { CREW_CODE } from './crew';

export interface SessionResources {
  game: Game;
  audio: GameAudio;
  voice: VoiceComms | null;
}

/** Only recover an acknowledged save. Never replay checkpoint creation, an invite or test shortcuts. */
export function rejoinOptions(opts: GameOptions, saveCode?: string): GameOptions | null {
  if (!opts.online || !saveCode || !CREW_CODE.test(saveCode)) return null;
  return { online: true, bots: 0, name: opts.name, serverUrl: opts.serverUrl, saveCode };
}

/** A lost connection and a deliberate departure cancel the same input and microphone state. */
export function cancelSession(session: SessionResources): void {
  session.game.input.releaseAll();
  session.game.input.setUiOpen(true);
  session.voice?.dispose();
}

/** pagehide, Leave to title and React cleanup may all run; close the room only once. */
export function sessionStop(session: SessionResources): () => void {
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    cancelSession(session);
    session.game.input.detach();
    session.audio.dispose();
    session.game.net?.leave();
  };
}
