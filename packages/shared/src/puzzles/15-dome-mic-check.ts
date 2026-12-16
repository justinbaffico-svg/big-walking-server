import { GOURD_COLORS, type PlayerState } from '../protocol';
import { definePuzzle, type Interactable, type PuzzleCtx, type PuzzleZone, type VoiceLink } from '../puzzle-api';
import { collectReward, goTo, interactWith, lookAt, wait, waitUntil, type Gen } from '../sim/bots';
import { localFrame } from '../sim/frame';
import type { Solid } from '../world/physics';
import { tagged } from './architecture';
import { inVolume } from './mechanics';

/**
 * Red-and-white dome sound check (research S4-2, evidence 25). One player sits in the chair under a
 * giant pair of noise-cancelling headphones, facing the wall; seated there they hear nothing at all
 * except whoever is standing at the one live microphone of six, patched straight into the cans. The
 * other player works down the line of numbered mic stands talking into each; the listener raises an
 * arm when the voice comes through, and the talker presses that stand's yellow button. Five rounds
 * fill the meter; a wrong button empties it. Nothing on the stands shows which mic is live.
 */
const ID = '15-dome-mic-check';
export const DOME_R = 9;
export const MIC_COUNT = 6;
export const CHAIR = { x: 0, z: -6.4 };
export const MIC_ROUNDS = 5;
export const MIC_PAD = { width: 1.2, depth: 1.1, offset: 0.75 } as const;
export const micStand = (k: number) => {
  const x = -5 + k * 2;
  return { x, z: 1.4 + 0.07 * x * x };
};

export interface DomeState {
  live: number;
  round: number;
  /** Somebody is seated under the headphones. */
  listening: boolean;
  /** Seated listeners who have lowered their hands since sitting or last signaling. */
  ready: string[];
  signals: { listener: string; talker: string; mic: number }[];
  solved: boolean;
}

const handUp = (p: PlayerState) => p.leftArm === 'up' || p.rightArm === 'up';
const seated = (p: PlayerState, chair: PuzzleZone) => p.pose === 'sit' && inVolume(p, chair);

function nextMic(s: DomeState, ctx: PuzzleCtx) {
  const old = s.live;
  do s.live = Math.floor(ctx.rand() * MIC_COUNT);
  while (s.live === old);
}

export const domeMicCheck = definePuzzle<DomeState>({
  id: ID,
  title: 'The Dome Sound Check',
  catalog: 15,
  anchorId: 'Plot_S2_F',
  rewardColor: GOURD_COLORS.red,
  minPlayers: 2,
  idealPlayers: 2,
  build(frame) {
    const L = localFrame(frame);
    const solids: Solid[] = [];
    const n = 32;
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n) * Math.PI * 2;
      if (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < 0.13) continue;
      const len = (Math.PI * DOME_R) / n + 0.06;
      solids.push(tagged(L.box(Math.sin(a) * DOME_R, Math.cos(a) * DOME_R, len, 0.2, 0, 4.2, a), 'p15:dome'));
    }
    const zones: PuzzleZone[] = [{ ...L.box(CHAIR.x, CHAIR.z, 0.75, 0.75, 0, 3), id: 'p15:chair', headphones: true }];
    const voiceLinks: VoiceLink[] = [];
    const interactables: Interactable[] = [];
    for (let k = 0; k < MIC_COUNT; k++) {
      const m = micStand(k);
      solids.push({ ...L.cyl(m.x, m.z, 0.12, 0, 1.55), id: 'p15:stand' });
      // The talker stands just in front of the stand, facing the grille.
      zones.push({ ...L.box(m.x, m.z + MIC_PAD.offset, MIC_PAD.width / 2, MIC_PAD.depth / 2, 0, 2.6), id: `p15:mic:${k}` });
      voiceLinks.push({ id: `p15:link:${k}`, fromZone: `p15:mic:${k}`, toZone: 'p15:chair', enabled: false });
      interactables.push({ id: `p15:btn:${k}`, kind: 'button', verb: 'Press this microphone’s button', ...L.p(m.x, 1.05, m.z + 0.2) });
    }
    return {
      frame,
      interactables,
      zones,
      voiceLinks,
      solids,
      spawns: [L.p(-1.5, 0, 12), L.p(1.5, 0, 12), L.p(0, 0, 13.5), L.p(-3, 0, 13)],
      dispense: L.p(2.2, 1.0, -5.6),
      points: {
        door: L.p(0, 0, 10),
        inside: L.p(0, 0, 6.5),
        chair: L.p(CHAIR.x, 0, CHAIR.z),
        wall: L.p(0, 1.8, -DOME_R),
        meter: L.p(0, 0.05, -2.5),
        light: L.p(0, 3.2, -6.4),
        ...Object.fromEntries(
          Array.from({ length: MIC_COUNT }, (_, k) => {
            const m = micStand(k);
            return [`talk${k}`, L.p(m.x, 0, m.z + MIC_PAD.offset)];
          }),
        ),
      },
    };
  },
  createState(ctx) {
    const s: DomeState = { live: -1, round: 0, listening: false, ready: [], signals: [], solved: false };
    nextMic(s, ctx);
    return s;
  },
  interact(s, ev, ctx) {
    if (!ev.target.id.startsWith('p15:btn:')) return false;
    if (s.solved) return true;
    const k = Number(ev.target.id.split(':')[2]);
    const zones = ctx.geom.zones!;
    // Recheck both players at the instant of pressing, even between ticks.
    if (!inVolume(ev.player, zones[k + 1]) || !s.signals.some((signal) =>
      signal.mic === k && signal.talker === ev.player.id &&
      ctx.players.some((p) => p.id === signal.listener && seated(p, zones[0])))) {
      ctx.sfx('clunk', ev.target);
      return true;
    }
    s.signals = [];
    if (k !== s.live) {
      s.round = 0;
      nextMic(s, ctx);
      ctx.sfx('buzz', ev.target);
      return true;
    }
    s.round++;
    ctx.sfx('chime', ctx.geom.points.light);
    if (s.round >= MIC_ROUNDS) {
      s.solved = true;
      ctx.dispenseReward(ctx.geom.dispense);
    } else nextMic(s, ctx);
    return true;
  },
  tick(s, ctx) {
    const zones = ctx.geom.zones!;
    const listeners = s.solved ? [] : ctx.players.filter((p) => seated(p, zones[0]));
    const listening = listeners.length > 0;
    if (s.listening && !listening && !s.solved) {
      s.round = 0;
      nextMic(s, ctx);
    }
    s.listening = listening;
    if (!listening) {
      s.ready.length = s.signals.length = 0;
      return;
    }
    // A short wave is enough. It is valid only for the same people at the same
    // stands. Record every occupied pad alike, never disclose which mic is live.
    s.signals = s.signals.filter((signal) =>
      listeners.some((p) => p.id === signal.listener) &&
      ctx.players.some((p) => p.id === signal.talker && inVolume(p, zones[signal.mic + 1])));
    for (const listener of listeners) {
      if (!handUp(listener) || !s.ready.includes(listener.id)) continue;
      s.signals = s.signals.filter((signal) => signal.listener !== listener.id);
      for (const p of ctx.players) {
        if (p.id === listener.id) continue;
        const mic = zones.findIndex((zone, i) => i > 0 && inVolume(p, zone)) - 1;
        if (mic >= 0) s.signals.push({ listener: listener.id, talker: p.id, mic });
      }
    }
    s.ready = listeners.filter((p) => !handUp(p)).map((p) => p.id);
  },
  syncGeometry(s, g) {
    // Only the live microphone is patched into the headphones, and only while someone is listening.
    for (const link of g.voiceLinks ?? []) link.enabled = s.listening && link.id === `p15:link:${s.live}`;
    for (const button of g.interactables) {
      button.enabled = !s.solved;
      button.verb = s.listening ? 'Press after a raised hand' : 'Wait for a listener in the chair';
    }
  },
  restoreSolved(s) { s.solved = true; },
  isSolved: (s) => s.solved,
  bots({ sim, bots, puzzle, board }) {
    const g = puzzle.geom,
      s = () => puzzle.state as DomeState;
    const listenerId = bots[0],
      talkerId = bots[1];
    board.speaking = false;
    function* listener(id: string): Gen {
      yield* goTo(sim, id, g.points.door.x, g.points.door.z, { tol: 0.8 });
      yield* goTo(sim, id, g.points.chair.x, g.points.chair.z, { tol: 0.25 });
      yield { ...lookAt(sim.players.get(id)!, g.points.wall), actions: [{ type: 'sit', on: true }] };
      while (!s().solved) {
        // Raise a hand while a voice is coming through the headphones.
        const talker = sim.players.get(talkerId)!;
        const me = sim.players.get(id)!;
        const hear = !!board.speaking && sim.hearingGain(talker, me) > 0.5;
        const want = hear ? 'up' : 'down';
        yield me.rightArm !== want ? { actions: [{ type: 'arms', left: 'down', right: want }] } : {};
      }
      yield { actions: [{ type: 'arms', left: 'down', right: 'down' }, { type: 'sit', on: false }] };
      yield* collectReward(sim, id, ID);
    }
    function* talker(id: string): Gen {
      yield* goTo(sim, id, g.points.door.x, g.points.door.z, { tol: 0.8 });
      yield* goTo(sim, id, g.points.inside.x, g.points.inside.z, { tol: 0.6 });
      yield* waitUntil(sim, () => s().listening);
      let k = 0;
      while (!s().solved) {
        const spot = g.points[`talk${k}`];
        yield* goTo(sim, id, spot.x, spot.z, { tol: 0.25 });
        // "Mic k, check, check..."
        const round = s().round;
        board.speaking = true;
        yield* wait(sim, 0.8);
        board.speaking = false;
        const heard = sim.players.get(listenerId)!.rightArm === 'up';
        if (heard) {
          yield* interactWith(sim, id, `p15:btn:${k}`, 0.75);
          yield* waitUntil(sim, () => s().round !== round || s().solved, 2);
          yield* waitUntil(sim, () => sim.players.get(listenerId)!.rightArm !== 'up', 2);
        }
        k = (k + 1) % MIC_COUNT;
      }
    }
    return bots.map((bid, i) => (i === 0 ? listener(bid) : i === 1 ? talker(bid) : (function* (): Gen {})()));
  },
});
