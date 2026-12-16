import { backToProject, PUBLIC_EXPLORE } from './project';
import { ControllerMenu } from './ControllerMenu';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Game } from '../game/Game';
import { DEADZONE_RANGE, DEFAULT_LOOK, FOV_RANGE, LOOK_RANGE, RESET_LOOK, lookDeadzone, lookVibration, sameLook, stepDeadzone, stepFov, stepLook, type LookDevice, type LookSettings } from '../core/lookSettings';
import type { InputMode, UiAction } from '../core/inputLogic';
import { BetaNotesPanel } from './BetaNotesPanel';
import type { VoiceDiagnostics } from '../comms/VoiceComms';
import { diagnosticsLine } from '../game/BetaNotes';
import { DEFAULT_GRAPHICS, QUALITY_LABELS, stepGraphicsChoice, type GraphicsChoice } from '../core/graphicsSettings';
import { CheckpointMap } from './CheckpointMap';
import { CHECKPOINTS } from '@bigwalk/shared';

type SliderKey = LookDevice | 'fov' | 'controllerDeadzone';
type ToggleKey = 'invertX' | 'invertY' | 'sound' | 'mic' | 'autoResolution' | 'showFps' | 'vibration';
export type Row =
  | { kind: 'choice'; key: GraphicsChoice; label: string; hint: string }
  | { kind: 'slider'; key: SliderKey; label: string; hint: string }
  | { kind: 'toggle'; key: ToggleKey; label: string }
  | { kind: 'button'; key: 'reset' | 'resetGraphics' | 'resume' | 'notes' | 'invite' | 'leave' | 'map' | 'project'; label: string };

const ROWS: Row[] = [
  { kind: 'choice', key: 'quality', label: 'Graphics preset', hint: 'Auto steps down for smoother play; never up' },
  { kind: 'toggle', key: 'autoResolution', label: 'Automatic resolution' },
  { kind: 'choice', key: 'pixelRatio', label: 'Render resolution cap', hint: 'Higher values draw more pixels' },
  { kind: 'choice', key: 'shadows', label: 'Shadows', hint: 'Off is fastest; High has sharper shadows' },
  { kind: 'choice', key: 'grass', label: 'Grass & flowers', hint: 'Decorative foliage density and detail' },
  { kind: 'choice', key: 'trees', label: 'Tree detail', hint: 'Trunks stay visible at every level' },
  { kind: 'choice', key: 'leafShadows', label: 'Leaf shadows', hint: 'Dappled shadows cost extra graphics work' },
  { kind: 'choice', key: 'distance', label: 'Scenery distance / fog', hint: 'Distant leaves and haze; puzzle objects stay' },
  { kind: 'choice', key: 'water', label: 'Water quality', hint: 'Low keeps the shore with simpler waves' },
  { kind: 'toggle', key: 'showFps', label: 'Show FPS counter' },
  { kind: 'button', key: 'resetGraphics', label: 'Reset graphics to Auto' },
  { kind: 'slider', key: 'mouse', label: 'Mouse look', hint: 'Pointer-locked mouse' },
  { kind: 'slider', key: 'trackpad', label: 'Trackpad look', hint: 'Two-finger swipe' },
  { kind: 'slider', key: 'controller', label: 'Controller look', hint: 'Right stick' },
  { kind: 'slider', key: 'controllerDeadzone', label: 'Controller deadzone', hint: 'Raise it if the view drifts on its own' },
  { kind: 'toggle', key: 'vibration', label: 'Controller vibration' },
  { kind: 'slider', key: 'touch', label: 'Touch look', hint: 'Drag on the right side' },
  { kind: 'slider', key: 'fov', label: 'Field of view', hint: 'Vertical, in degrees' },
  { kind: 'toggle', key: 'invertX', label: 'Invert look left/right' },
  { kind: 'toggle', key: 'invertY', label: 'Invert look up/down' },
  { kind: 'toggle', key: 'sound', label: 'Listening sound' },
  { kind: 'button', key: 'notes', label: 'Beta field notes' },
  { kind: 'button', key: 'reset', label: 'Reset look to defaults' },
  { kind: 'button', key: 'resume', label: 'Resume' },
  { kind: 'button', key: 'leave', label: 'Leave to title' },
];

const FOOTER: Record<InputMode, string> = {
  kbm: 'Tab / ↑↓ choose · ←→ adjust · Esc or O to close',
  gamepad: 'D-pad / stick ↑↓ choose · ←→ adjust · Ⓐ/✕ select · Ⓑ/○ or Options to close',
  'touch-gamepad': 'D-pad / stick ↑↓ choose · ←→ adjust · Ⓐ/✕ select · Ⓑ/○ or Options to close',
  touch: 'Drag a slider or tap a switch · Resume to play',
};

const range = (key: SliderKey) => (key === 'fov' ? FOV_RANGE : key === 'controllerDeadzone' ? DEADZONE_RANGE : LOOK_RANGE);
const step = (key: SliderKey, v: number, dir: -1 | 1) => (key === 'fov' ? stepFov(v, dir) : key === 'controllerDeadzone' ? stepDeadzone(v, dir) : stepLook(v, dir));
/** Effective slider value; the dead zone is stored sparsely (see lookSettings.ts). */
export const sliderValue = (look: LookSettings, key: SliderKey): number => (key === 'controllerDeadzone' ? lookDeadzone(look) : look[key]);
export const sliderReadout = (key: SliderKey, v: number) => (key === 'fov' ? `${v}°` : key === 'controllerDeadzone' ? `${Math.round(v * 100)}%` : `${v.toFixed(2)}×`);
const sliderValueText = (key: SliderKey, v: number) => (key === 'fov' ? `${v} degrees` : key === 'controllerDeadzone' ? `${Math.round(v * 100)} percent` : `${v.toFixed(2)} times`);

/** The panel's rows for the current session (exported for tests). */
export function settingsRows({ disconnected, crewSave, exploration, online, voiceBusy }: { disconnected: boolean; crewSave: boolean; exploration: boolean; online: boolean; voiceBusy: boolean }): Row[] {
  if (disconnected) return [
    ...(crewSave ? [{ kind: 'button' as const, key: 'resume' as const, label: 'Rejoin crew' }] : []),
    { kind: 'button', key: 'leave', label: 'Leave to title' },
    { kind: 'button', key: 'notes', label: 'Beta field notes' },
  ];
  return [...(exploration ? [{ kind: 'button' as const, key: 'map' as const, label: 'Map' }] : []),
    ...(PUBLIC_EXPLORE ? [{ kind: 'button' as const, key: 'project' as const, label: '← Back to project' }] : []),
    ...ROWS.flatMap((row): Row[] => online && row.key === 'notes' ? [
    { kind: 'toggle', key: 'mic', label: voiceBusy ? 'Microphone starting — select to cancel' : 'Microphone (nearby + radio)' },
    { kind: 'button', key: 'invite', label: 'Copy crew invite' }, row,
  ] : [row])];
}

/**
 * Modal settings: usable by mouse, keyboard (native focus), touch and a physical controller (UiAction
 * events from InputManager). While open, InputManager suppresses every gameplay input.
 */
export function SettingsPanel({ game, voiceOn = false, voiceBusy = false, onToggleVoice, voiceStatus, onLeave, onRejoin, onInvite, invite = '', inviteStatus = '' }: { game: Game; voiceOn?: boolean; voiceBusy?: boolean; onToggleVoice?: () => void; voiceStatus?: () => VoiceDiagnostics; onLeave: () => void; onRejoin: () => void; onInvite: () => void; invite?: string; inviteStatus?: string }) {
  const hud = useSyncExternalStore(game.subscribeHud, game.getHud);
  const mode = useSyncExternalStore(
    (fn) => game.input.subscribe(fn),
    () => game.input.mode,
  );
  const family = useSyncExternalStore(fn => game.input.subscribe(fn), () => game.input.padFamily);
  const [quick, setQuick] = useState(false);
  useLayoutEffect(() => {
    setQuick(hud.settings && game.input.lastDevice === 'gamepad');
  }, [game, hud.settings]);
  const menu = quick && !hud.status.startsWith('Disconnected');
  const [sel, setSel] = useState(0);
  const refs = useRef<Array<HTMLElement | null>>([]);
  const inviteRef = useRef<HTMLInputElement>(null);
  const selRef = useRef(sel);
  selRef.current = sel;
  const [notes, setNotes] = useState(false);
  const [map, setMap] = useState(false);
  const back = useCallback(() => setNotes(false), []);
  const [diag, setDiag] = useState('');
  const disconnected = hud.status.startsWith('Disconnected');
  const rows = settingsRows({ disconnected, crewSave: !!hud.crewSave, exploration: !!game.sim.checkpoint?.exploration, online: game.online, voiceBusy });

  // SettingsPanel is always mounted, so it mirrors App's microphone state for controller feedback.
  useEffect(() => { game.setVoiceState?.(voiceOn, voiceBusy); }, [game, voiceOn, voiceBusy]);

  const look = hud.look;
  // Compares every field, including the sparsely stored controller ones.
  const isDefault = sameLook(look, DEFAULT_LOOK);

  const isOn = (key: ToggleKey) => (key === 'mic' ? voiceOn : key === 'sound' ? !game.muted : key === 'autoResolution' || key === 'showFps' ? game.hud.graphics[key] : key === 'vibration' ? lookVibration(game.hud.look) : game.hud.look[key]);
  const toggle = (key: ToggleKey) => {
    if (key === 'mic') { if (hud.status === 'Online') onToggleVoice?.(); }
    else if (key === 'sound') game.toggleMute();
    else if (key === 'autoResolution' || key === 'showFps') game.setGraphics({ [key]: !game.hud.graphics[key] });
    else if (key === 'vibration') game.setLook({ vibration: !lookVibration(game.hud.look) });
    else game.setLook({ [key]: !game.hud.look[key] });
  };
  const activate = (row: Row) => {
    if (row.kind === 'choice') game.setGraphics({ [row.key]: stepGraphicsChoice(row.key, game.hud.graphics[row.key], 1, true) });
    else if (row.kind === 'toggle') toggle(row.key);
    else if (row.kind === 'button') {
      if (row.key === 'reset') game.setLook({ ...RESET_LOOK });
      else if (row.key === 'resetGraphics') game.setGraphics({ ...DEFAULT_GRAPHICS });
      else if (row.key === 'notes') setNotes(true);
      else if (row.key === 'map') setMap(true);
      else if (row.key === 'invite') onInvite();
      else if (row.key === 'project') backToProject();
      else if (row.key === 'leave') onLeave();
      else if (disconnected) onRejoin();
      else game.closeSettings();
    }
  };

  // Focus follows the controller selection so keyboard and controller agree on one highlighted row.
  const select = (i: number) => {
    const n = (i + rows.length) % rows.length;
    setSel(n);
    refs.current[n]?.focus({ preventScroll: false });
  };

  useEffect(() => {
    if (!hud.settings) { setNotes(false); setMap(false); return; }
    if (disconnected && map) { setMap(false); return; }
    if (notes || map || menu) return;
    setSel(0);
    const frame = requestAnimationFrame(() => refs.current[0]?.focus());
    return () => cancelAnimationFrame(frame);
  }, [hud.settings, notes, map, disconnected, menu]);

  useEffect(() => {
    // Also runs when the controller quick menu hands over after a refused clipboard write.
    if (!hud.settings || menu || disconnected || notes || map || !invite || !inviteStatus.startsWith('Select')) return;
    const frame = requestAnimationFrame(() => inviteRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [hud.settings, menu, disconnected, notes, map, invite, inviteStatus]);

  useEffect(() => {
    if (!hud.settings || menu || notes) return;
    if (map) return game.input.onUi((a: UiAction) => { if (a === 'UI_BACK') setMap(false); });
    return game.input.onUi((a: UiAction) => {
      const i = selRef.current;
      const row = rows[i];
      if (!row) return;
      switch (a) {
        case 'UI_UP':
          return select(i - 1);
        case 'UI_DOWN':
          return select(i + 1);
        case 'UI_LEFT':
        case 'UI_RIGHT': {
          const dir = a === 'UI_LEFT' ? -1 : 1;
          if (row.kind === 'slider') game.setLook({ [row.key]: step(row.key, sliderValue(game.hud.look, row.key), dir) });
          else if (row.kind === 'choice') game.setGraphics({ [row.key]: stepGraphicsChoice(row.key, game.hud.graphics[row.key], dir) });
          else if (row.kind === 'toggle' && isOn(row.key) !== (dir > 0)) toggle(row.key);
          return;
        }
        case 'UI_CONFIRM':
          return row.kind === 'slider' ? select(i + 1) : activate(row);
        case 'UI_BACK':
          return disconnected ? undefined : game.closeSettings();
      }
    });
  }, [hud.settings, game, menu, notes, map, voiceOn, voiceBusy, hud.status, onToggleVoice, onLeave, onRejoin, onInvite]);

  useEffect(() => {
    if (!hud.settings) return;
    const read = () => {
      const s = game.renderStats;
      setDiag(`${s ? `${s.fps.toFixed(0)} FPS · ${(s.triangles / 1000).toFixed(0)}k triangles · ` : ''}${diagnosticsLine(game.frameMs, voiceStatus?.() ?? null)} · Resolution ${game.renderDpr ? `${game.renderDpr.toFixed(2)}×` : '–'}`);
    };
    read();
    const id = window.setInterval(read, 500);
    return () => window.clearInterval(id);
  }, [hud.settings, game, voiceStatus]);

  const choiceLabel = (key: GraphicsChoice): string => {
    const value = hud.graphics[key];
    if (key === 'quality') return value === 'auto' ? `Auto (${QUALITY_LABELS[hud.graphicsProfile.level]})` : QUALITY_LABELS[hud.graphics.quality];
    return typeof value === 'number' ? `${value}×` : value.charAt(0).toUpperCase() + value.slice(1);
  };
  if (!hud.settings) return null;
  if (menu) return <ControllerMenu game={game} voiceOn={voiceOn} voiceBusy={voiceBusy} onToggleVoice={onToggleVoice} onSettings={() => setQuick(false)} onLeave={onLeave}
    onInvite={onInvite} inviteStatus={inviteStatus} onMap={() => { setQuick(false); setMap(true); }} />;

  return (
    <div className="settings-backdrop" onPointerDown={(e) => e.target === e.currentTarget && !disconnected && game.closeSettings()}>
      <div className={`settings ${map ? 'map-settings' : ''}`} role="dialog" aria-modal="true" aria-labelledby="settings-title">
        {map ? <ExplorationMap game={game} back={() => setMap(false)} /> : notes ? <BetaNotesPanel game={game} microphone={voiceOn} voice={voiceStatus?.() ?? null} back={back} /> : <>
        {disconnected ? <>
          <h3 id="settings-title" role="alert">Connection lost</h3>
          {hud.crewSave ? <p className="beta-intro">
            <strong>Crew {hud.crewSave.code}</strong> · Your microphone is off. You’ll return at the starting point. Carried items stay on the island.
            {hud.crewSave.status === 'error' && <strong> The last save failed. Recent progress may be lost.</strong>}
          </p> : <p className="beta-intro">Your microphone is off. Return to the title to choose your crew.</p>}
        </> : <>
        <h3 id="settings-title">Settings</h3>
        {hud.crewSave && <div className="beta-intro" aria-live="polite">
          <strong>Crew save code: {hud.crewSave.code}</strong>
          {hud.crewSave.checkpoint && <p>Started from {hud.crewSave.checkpoint}.</p>}
          <p>{hud.crewSave.status === 'error' ? `Save failed: ${hud.crewSave.message ?? 'server storage unavailable'}. Progress since the last save may be lost.` : `Saved on the room server${hud.crewSave.savedAt ? ` at ${new Date(hud.crewSave.savedAt).toLocaleTimeString()}` : ''}.`}</p>
          <p>Keep this code or the invite to rejoin at the start. When the room closes, unfinished puzzles reset. Loose gourds and keys return to their puzzle entrances. Look for the cave gourd by the cliff telescope.</p>
        </div>}
        {game.online && <p className="beta-intro">Crew {hud.humans}/4 · Mic {voiceBusy ? 'starting — select Microphone to cancel' : voiceOn ? 'on' : 'off'}. With the mic on, nearby players hear you automatically. Hold a walkie to talk farther on its channel. Channels control gameplay audibility, not private calls. Listening sound does not mute your microphone.</p>}
        {invite && <label className="beta-detail"><span role="status">{inviteStatus}</span><input ref={inviteRef} aria-label="Crew invite" readOnly value={invite} onFocus={(e) => e.target.select()} /></label>}
        <p className="beta-context" aria-live="off">{diag}</p>
        <p className="beta-intro">Automatic resolution lowers the 3D view when frames slow down. Text stays sharp. Auto never raises detail on its own.</p>
        </>}
        <ul>
          {rows.map((row, i) => {
            const common = {
              ref: (el: HTMLElement | null) => {
                refs.current[i] = el;
              },
              // Focus/click owns selection: scrolling a long menu under the cursor must not steal it.
              onFocus: () => setSel(i),
            };
            return (
              <li key={row.key} className={`settings-row ${row.kind} ${sel === i ? 'sel' : ''}`}>
                {row.key === 'quality' && <h4 className="settings-section-title">Graphics</h4>}
                {row.key === 'mouse' && <h4 className="settings-section-title">Look & sound</h4>}
                {row.kind === 'choice' && (
                  <button {...common} type="button" className="settings-choice" aria-label={`${row.label}: ${choiceLabel(row.key)}`} onClick={() => activate(row)}>
                    <span className="settings-label">{row.label}<small>{row.hint}</small></span>
                    <span className="switch-state">{choiceLabel(row.key)}</span>
                  </button>
                )}
                {row.kind === 'slider' && (
                  <label>
                    <span className="settings-label">
                      {row.label}
                      <small>{row.hint}</small>
                    </span>
                    <input
                      {...common}
                      type="range"
                      min={range(row.key).min}
                      max={range(row.key).max}
                      step={range(row.key).step}
                      value={sliderValue(look, row.key)}
                      aria-valuetext={sliderValueText(row.key, sliderValue(look, row.key))}
                      onChange={(e) => game.setLook({ [row.key]: Number(e.target.value) })}
                    />
                    <output>{sliderReadout(row.key, sliderValue(look, row.key))}</output>
                  </label>
                )}
                {row.kind === 'toggle' && (
                  <button
                    {...common}
                    type="button"
                    role="switch"
                    aria-checked={isOn(row.key)}
                    aria-disabled={row.key === 'mic' && hud.status !== 'Online'}
                    onClick={() => activate(row)}
                    className="settings-switch"
                  >
                    <span className="settings-label">{row.label}</span>
                    <span className="switch-state">{isOn(row.key) ? 'On' : 'Off'}</span>
                  </button>
                )}
                {row.kind === 'button' && (
                  <button {...common} type="button" className={`settings-button ${row.key}`} disabled={(row.key === 'reset' && isDefault) || (row.key === 'invite' && !hud.crewSave)} onClick={() => activate(row)}>
                    {row.label}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {!disconnected && invite && /localhost|127\.0\.0\.1/.test(invite) && <p className="beta-privacy">This localhost invite works on this computer. Open the hosted HTTPS site and copy the invite there for friends on other devices.</p>}
        {!disconnected && <p className="settings-footer">{family === 'playstation' && (mode === 'gamepad' || mode === 'touch-gamepad')
          ? 'D-pad or stick ↑↓ choose · ←→ adjust · ✕ select · ○ back' : FOOTER[mode]}</p>}
        </>}
      </div>
    </div>
  );
}

/** Only exploration saves expose this view; WorldSim validates every destination again on the server. */
function ExplorationMap({ game, back }: { game: Game; back: () => void }) {
  const [selected, setSelected] = useState(game.sim.checkpoint?.code ?? 'CP-OPEN');
  const [players, setPlayers] = useState<Array<{ id: string; name: string; x: number; z: number; own: boolean }>>([]);
  const [message, setMessage] = useState('Choose a pin or tap a dry spot on the map to travel there. Only you move.');
  useEffect(() => {
    const read = () => setPlayers([...game.sim.players.values()].map((p) => ({ id: p.id, name: p.name, x: p.x, z: p.z, own: p.id === game.localId })));
    read();
    const timer = setInterval(read, 250);
    return () => clearInterval(timer);
  }, [game]);
  const teleport = (x: number, z: number, label: string) => {
    if (!game.sim.checkpoint?.exploration || (game.online && game.hud.status !== 'Online')) return;
    game.act({ type: 'exploreTeleport', x, z });
    setMessage(`Travel requested: ${label}. The island chooses a safe landing outside closed puzzle rooms.`);
  };
  return <>
    <div className="checkpoint-heading"><h3 id="settings-title">Map</h3><button className="settings-button" onClick={back}>Back to Settings</button></div>
    <p className="beta-intro" role="status">{message}</p>
    <CheckpointMap selectedCode={selected} input={game.input} players={players} onSelect={(code) => {
      setSelected(code);
      const p = CHECKPOINTS.find((c) => c.code === code);
      if (p) teleport(p.spawn.x, p.spawn.z, p.spawnName);
    }} onSpot={(x, z) => { setSelected(''); teleport(x, z, `${Math.round(x)}, ${Math.round(z)}`); }}>
      <button className="settings-button" onClick={back}>Back to Settings</button>
    </CheckpointMap>
    <p className="settings-footer">Tab / D-pad to choose a pin · A/✕ to travel · B/○ to return</p>
  </>;
}
