import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PALETTES } from '@bigwalk/shared';
import type { Game } from '../game/Game';
import { summarizeProgress, RED_TOWER_POTS, type ProgressSummary } from '../game/progressSummary';
import { FpsCounter } from './FpsCounter';
import { glyphFor, MODE_LABEL, type ActionName, type ControllerFamily, type InputMode } from '../core/inputLogic';

/** 2D heads-up layer. All in-world information stays diegetic; the HUD only shows prompts and status. */

function useMode(game: Game): InputMode {
  return useSyncExternalStore(
    (fn) => game.input.subscribe(fn),
    () => game.input.mode,
  );
}

function useMouseLook(game: Game) {
  return useSyncExternalStore(
    (fn) => game.input.subscribe(fn),
    () => game.input.pointerLocked ? 'locked' : game.input.mouseLookActive ? 'free' : 'paused',
  );
}

/** Live tiered gourd progress. Cutter stages and tower pots change without a HUD patch, so also sample
 * a couple of times a second; the snapshot only changes identity when something shown changes. */
function useProgress(game: Game): ProgressSummary {
  const cache = useRef<{ key: string; value: ProgressSummary } | null>(null);
  const subscribe = useCallback((fn: () => void) => {
    const off = game.subscribeHud(fn);
    const t = setInterval(fn, 400);
    return () => { off(); clearInterval(t); };
  }, [game]);
  const snapshot = useCallback(() => {
    const value = summarizeProgress(game.sim);
    const key = [value.solved, value.total, value.starterSolved, value.islandSolved, value.milestone].join('|');
    if (cache.current?.key !== key) cache.current = { key, value };
    return cache.current.value;
  }, [game]);
  return useSyncExternalStore(subscribe, snapshot);
}

function useController(game: Game): ControllerFamily {
  return useSyncExternalStore(fn => game.input.subscribe(fn), () => game.input.padFamily);
}

const ARM_ICON = { down: '↓', point: '↗', up: '↑', side: '↔' };
const MODE_ICON: Record<InputMode, string> = { kbm: '⌨️', gamepad: '🎮', touch: '👆', 'touch-gamepad': '📱🎮' };

export function Hud({ game, onToggleVoice, voiceOn, voiceBusy, onInvite }: { game: Game; onToggleVoice?: () => void; voiceOn: boolean; voiceBusy?: boolean; onInvite?: () => void }) {
  const hud = useSyncExternalStore(game.subscribeHud, game.getHud);
  const disconnected = hud.status.startsWith('Disconnected');
  const mode = useMode(game);
  const family = useController(game);
  const pad = mode === 'gamepad' || mode === 'touch-gamepad';
  const ps = pad && family === 'playstation';
  const glyph = (action: ActionName) => glyphFor(mode, action, family);
  const mouseLook = useMouseLook(game);
  // Teach toss/drop on pickup or input change. Looking between the board
  // and a signal must not restart this timer or hide active interactions.
  const carryTip = useTimedFlag(3000, hud.carrying && `${hud.carrying}:${mode}`);
  const watchPartner = hud.focus ? game.sim.interactable(hud.focus.id)?.watchPartner : hud.heavy;
  const radioStatus = hud.walkieJammed ? 'No signal'
    : hud.talking ? game.online && !voiceOn ? 'Mic off' : 'Talking' : '';
  const me = game.me;
  const palette = PALETTES[(me?.palette ?? 0) % PALETTES.length];

  const prompt = (() => {
    if (hud.help || hud.settings) return null;
    if (hud.scope) return `${glyph('INTERACT')} / move — step away${hud.hasWalkie ? ` · ${glyph('WALKIE_PTT')} radio · CH ${hud.channel}` : ''}`;
    if (hud.focus) {
      if (hud.focus.hint) return hud.focus.hint;
      // The blue touch button already uses the first word of the action.
      if (mode === 'touch') {
        const hold = hud.focus.interactKind === 'hold' || hud.focus.interactKind === 'crank';
        return hold && !/^Hold\b/i.test(hud.focus.verb) ? `Hold · ${hud.focus.verb}` : hud.focus.verb;
      }
      const key = glyph('INTERACT');
      if (hud.focus.interactKind === 'hold' || hud.focus.interactKind === 'crank') {
        return `Hold ${key} · ${hud.focus.verb.replace(/^Hold /i, '')}`;
      }
      return `${key}  ${hud.focus.verb}`;
    }
    if (hud.stack === 'carrying') return `Teammate on shoulders · ${glyph('STACK_BRACE')} release`;
    if (hud.stack === 'climb') return `${glyph('JUMP')} climb onto shoulders`;
    // The persistent channel chip and touch controls remain available after
    // teaching the action. Leave the player's sightline clear for timed clues.
    if ((hud.hasWalkie || hud.heavy) && !carryTip) return null;
    if (hud.walkieJammed) return null;
    // Phone buttons carry the action labels; keep supporting hints out of both thumb clusters.
    if (mode === 'touch') {
      if (hud.heavy) return 'Too heavy to walk or throw · hand over or DROP';
      if (hud.hasWalkie) return 'TALK to talk · CH to tune';
      if (hud.carrying) return carryTip ? 'Tap THROW to toss · hold to charge' : null;
      if (hud.riding) return 'JUMP to hop off';
      if (hud.bracing) return 'Braced · BRACE to release';
    }
    if (hud.heavy) return `Too heavy to walk or throw — pass hand-to-hand or ${ps ? 'R1' : glyph('DROP')} drop`;
    if (hud.hasWalkie) return `${glyph('WALKIE_PTT')} talk · ${glyph('WALKIE_CHANNEL_NEXT')} channel · ${ps ? 'Tap R1' : glyph('DROP')} drop`;
    if (hud.carrying && ps) return carryTip ? 'Tap R1 to drop · hold to throw' : null;
    if (hud.carrying) return carryTip ? `${glyph('THROW')} toss / hold to throw · ${glyph('DROP')} drop${hud.equipped ? ` · ${glyph('HOLSTER')} stow / retrieve` : ''}` : null;
    if (hud.riding) return `${glyph('JUMP')} hop off · friend below carries you`;
    if (hud.bracing) return `Ready for a climber · ${glyph('STACK_BRACE')} release`;
    return null;
  })();

  const progress = useProgress(game);
  const solvedCount = progress.solved;
  const total = progress.total;

  const showStatus = useTimedFlag(4000, [hud.ready, mode, family, hud.humans, hud.status, voiceOn, voiceBusy, hud.settings, hud.help, solvedCount, progress.milestone].join('|'));
  const quiet = pad && !showStatus && !hud.settings && !hud.help && !disconnected && hud.crewSave?.status !== 'error';

  if (!hud.ready)
    return (
      <div className="loading">
        <div className="loading-dots">
          <span className="dot red" />
          <span className="dot yellow" />
          <span className="dot blue" />
        </div>
        <p>Painting the island…</p>
      </div>
    );

  return (
    <div className={`hud ${mode === 'touch' ? 'touch-mode' : ''}${pad ? ' pad-mode' : ''}${quiet ? ' quiet' : ''}`}>
      {hud.blind && <div className="golden-blind" aria-label="Wearing the Golden Head" />}
      {hud.scope && <div className="scope-overlay" />}
      {hud.zoom && !hud.scope && (
        <div className="bino-overlay">
          <div className="bino-hands" style={{ background: palette.arms }} />
          <div className="bino-hands right" style={{ background: palette.arms }} />
        </div>
      )}
      {/* Leave the centre of a telescope clear for the distant clue. */}
      {!hud.blind && !hud.scope && !hud.help && !hud.settings && (
        <div className={`reticle ${hud.focus ? 'active' : ''}${pad && !hud.focus ? ' resting' : ''}`} aria-hidden="true">
          <span className="reticle-brackets" />
          <span className="reticle-dot" />
        </div>
      )}
      {hud.throwCharge > 0 && (
        <div className="charge">
          <div style={{ width: `${hud.throwCharge * 100}%` }} />
        </div>
      )}
      {prompt && !hud.blind && <div className={`prompt ${hud.scope ? 'low' : watchPartner ? 'signal' : hud.carrying ? 'carry' : ''}`}>{prompt}</div>}

      <div className="chips">
        <span className="chip" title={MODE_LABEL[mode]}>
          {MODE_ICON[mode]} {ps ? 'PlayStation' : MODE_LABEL[mode]}
        </span>
        {hud.hasWalkie && <span className={`chip walkie ${radioStatus === 'Talking' ? 'on' : radioStatus ? 'blocked' : ''}`}>📻 CH {hud.channel}{radioStatus && ` · ${radioStatus}`}</span>}
        {hud.bots > 0 && <span className="chip">🤖 ×{hud.bots}</span>}
        <span className={`chip ${hud.status === 'Online' ? 'ok' : ''}`}>{hud.status}</span>
        {game.online && !disconnected && hud.crewSave && <div className="chip crew-chip">
          <span><strong>{hud.crewSave.code}</strong> · {hud.humans}/4 connected{hud.crewSave.checkpoint ? ` · from ${hud.crewSave.checkpoint}` : ''}</span>
          <button type="button" onClick={onInvite} aria-label="Copy crew invite">Invite</button>
        </div>}
        {mode !== 'touch' && (
          <button className="chip button" onClick={() => game.openSettings()} aria-label="Settings">
            ⚙ {glyph('SETTINGS')}
          </button>
        )}
        {game.online && !disconnected && onToggleVoice && (
          <button className={`chip button${voiceOn || voiceBusy ? ' mic-live' : ''}`} disabled={hud.status !== 'Online'} aria-pressed={voiceOn} onClick={onToggleVoice} title="Microphone for nearby conversation and held walkie. Sound mute only affects listening.">
            🎙️ {voiceBusy ? 'Mic starting · cancel' : voiceOn ? 'Mic on · turn off' : 'Mic off · enable'}
          </button>
        )}
        <div className={`arm-indicator left ${hud.leftArm}`} aria-label={`Left arm: ${hud.leftArm}`}>L {ARM_ICON[hud.leftArm]}</div>
        <div className={`arm-indicator right ${hud.rightArm}`} aria-label={`Right arm: ${hud.rightArm}`}>R {ARM_ICON[hud.rightArm]}</div>
        {hud.graphics.showFps && <FpsCounter game={game} />}
      </div>

      <div className="gourds" aria-label={`${solvedCount} of ${total} gourds`}>
        <div className="gourd-row" aria-hidden="true">
          <span className="gourd-tier green" title="Green gourds open the drawbridge">
            {pips(progress.starterSolved, progress.starterTotal)}
          </span>
          {progress.islandTotal > 0 && <span className="gourd-divider" />}
          {progress.islandTotal > 0 && (
            <span className="gourd-tier red" title={`The first ${RED_TOWER_POTS} red gourds fill the Red Tower`}>
              {progress.islandTotal > RED_TOWER_POTS ? (
                <>
                  <span className="gourd-tower">{pips(progress.islandSolved, RED_TOWER_POTS)}</span>
                  {pips(progress.islandSolved - RED_TOWER_POTS, progress.islandTotal - RED_TOWER_POTS)}
                </>
              ) : pips(progress.islandSolved, progress.islandTotal)}
            </span>
          )}
          <span className="gourd-count">{solvedCount}/{total}</span>
        </div>
        <div className="gourd-milestone">{progress.milestone}</div>
      </div>

      {hud.dialogue && (
        <div key={hud.dialogue.key} className={`dialogue ${hud.dialogue.kiosk ? 'kiosk' : ''}`}>
          <div className="dialogue-head">
            <span className="dialogue-name">{hud.dialogue.name}</span>
            <span className="dialogue-title">{hud.dialogue.title}</span>
          </div>
          <p>{hud.dialogue.text}</p>
        </div>
      )}

      <div className="toasts">
        {hud.toasts.map((t) => (
          <div key={t.id} className="toast" style={{ borderColor: t.color ?? '#f2c318' }}>
            {t.text}
          </div>
        ))}
      </div>

      {mode === 'kbm' && !hud.settings && !hud.help && (
        mouseLook === 'paused' ? (
          <div className="click-hint">Mouse released · Click to resume · Esc / O settings · H help</div>
        ) : mouseLook === 'free' && <MouseTip hidden={!!prompt || !!hud.carrying || hud.blind || hud.zoom} />
      )}
      {pad && showStatus && !prompt && !hud.carrying && !hud.settings && !hud.help && !hud.blind && !hud.scope && !hud.zoom &&
        <div className="pad-tip">{ps ? 'Options · Menu' : 'Menu · Options'}　{ps ? 'Create' : 'View'} · Controls</div>}
      {hud.help && <HelpPanel game={game} mode={mode} bots={hud.bots} family={family} />}
    </div>
  );
}

/** `got` pips fill from the left, so each tier reads as a count (and the tower bracket as its five). */
function pips(got: number, n: number) {
  return Array.from({ length: n }, (_, i) => <span key={i} className={`gourd-pip ${i < got ? 'got' : ''}`} />);
}

/** Bot rows only appear in explicit `?bots=N` test sessions; normal play is a four-human crew. */
export const BOT_ACTIONS: ReadonlySet<string> = new Set(['BOT_ORDER', 'BOT_RECALL']);

function HelpPanel({ game, mode, bots, family }: { game: Game; mode: InputMode; bots: number; family: ControllerFamily }) {
  const panel = useRef<HTMLDivElement>(null);
  const pad = mode === 'gamepad' || mode === 'touch-gamepad';
  const ps = pad && family === 'playstation';
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    return game.input.onUi(action => {
      if (action === 'UI_BACK' || action === 'UI_HELP' || action === 'UI_CONFIRM') game.setHud({ help: false });
      if (action === 'UI_UP' || action === 'UI_DOWN') panel.current?.scrollBy(0, action === 'UI_UP' ? -90 : 90);
    });
  }, [game]);
  const rows: Array<[ActionName | 'MOVE' | 'LOOK', string]> = [
    ['MOVE', 'Walk (sprint while holding)'],
    ['LOOK', 'Look around'],
    ['JUMP', 'Jump · climb onto a bracing friend · hop off'],
    ['INTERACT', 'Use / pick up / place (hold for cranks)'],
    ['THROW', ps ? 'Tap to drop · hold and release to throw' : 'Tap to toss · hold to charge a throw'],
    ['DROP', 'Drop gently at your hands'],
    ['HOLSTER', 'Stow / retrieve back or hip item (teammate fits gear)'],
    ['KICK', 'Wind up a foot punt (held or resting object)'],
    ['CROUCH', 'Crouch (hold; touch toggles)'],
    ['ARM_LEFT_POINT', ps ? 'Point left when there’s no target' : 'Point left · raise too for sideways'],
    ['ARM_RIGHT_POINT', ps ? 'Point right with empty hands' : 'Point right · raise too for sideways'],
    ['ARM_LEFT_RAISE', 'Raise left arm'],
    ['ARM_RIGHT_RAISE', 'Raise right arm; both raises lift the held object'],
    ['STACK_BRACE', 'Brace arms up for a shoulder stack'],
    ['SIT', 'Sit cross-legged'],
    ['LASER_AIM', 'Laser pointer'],
    ['SIGNAL_1', 'Finger-count signals 1–4'],
    ['BINOCULARS_ZOOM', 'Binoculars'],
    ['WALKIE_PTT', 'Transmit with the walkie you are holding'],
    ['WALKIE_CHANNEL_NEXT', 'Tune the walkie you are holding'],
    ['FLARE', 'Fire a sky flare'],
    ['BOT_ORDER', 'Ask a bot friend for help (context)'],
    ['BOT_RECALL', 'All bots: follow me'],
    ['HELP', 'Show / hide these controls'],
    ['MIC_TOGGLE', 'Turn your microphone on or off'],
    ['MUTE', 'Mute / unmute sound'],
    ['SETTINGS', 'Settings: look sensitivity, field of view, invert look, sound'],
  ];
  const special: Record<string, Partial<Record<InputMode, string>>> = {
    MOVE: { kbm: 'WASD + Shift', gamepad: 'Left stick + L3', touch: 'Left joystick', 'touch-gamepad': 'Left stick + L3' },
    LOOK: { kbm: 'Move mouse · Esc releases mouse', gamepad: 'Right stick', touch: 'Drag right side', 'touch-gamepad': 'Right stick' },
  };
  return (
    <div className="help-backdrop">
    <div className="help" role="dialog" aria-modal="true" aria-label="Controls" ref={panel} tabIndex={-1}>
      <header>
        <h3>{ps ? 'PlayStation controls' : 'Controls · ' + MODE_LABEL[mode]}</h3>
        <button type="button" onClick={() => game.setHud({ help: false })}>{pad ? (ps ? '○ ' : 'B ') : ''}Back</button>
      </header>
      {pad && <p>{ps ? 'D-pad or left stick to scroll. Hold Options for tools and to point with either hand.' : 'D-pad or left stick to scroll. Hold Menu for tools.'}</p>}
      <table>
        <tbody>
          {rows.filter(([a]) => bots > 0 || !BOT_ACTIONS.has(a)).map(([a, label]) => {
            if (a === 'MIC_TOGGLE' && !game.online) return null;
            const g = special[a]?.[mode] ?? glyphFor(mode, a as ActionName, family);
            if (!g) return null;
            return (
              <tr key={a}>
                <td>
                  <kbd>{g}</kbd>
                </td>
                <td>{label}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {bots > 0 ? (
        <p>Test bots follow you. Look at a crank and ask one to hold it, point at the ground to have one brace there, or brace yourself and ask one to climb up.</p>
      ) : (
        <p>Big Walking is a four-player crew game: talk on the walkies, point, signal and stack up together.</p>
      )}
    </div>
    </div>
  );
}

/** Free-look browsers may never acquire pointer lock. Leave the view clear after onboarding. */
function MouseTip({ hidden }: { hidden: boolean }) {
  const visible = useTimedFlag(6000);
  return visible && !hidden ? <div className="click-hint">Move mouse to look · Esc releases mouse · O settings · H help</div> : null;
}

export function useTimedFlag(ms: number, trigger?: string | null): boolean {
  const [on, setOn] = useState(true);
  useEffect(() => {
    setOn(true);
    if (trigger === null) return;
    const t = setTimeout(() => setOn(false), ms);
    return () => clearTimeout(t);
  }, [ms, trigger]);
  return on;
}
