import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { backToProject, PUBLIC_EXPLORE } from './project';
import type { Game } from '../game/Game';
import { glyphFor, type ActionName, type ControllerFamily } from '../core/inputLogic';
import { summarizeProgress } from '../game/progressSummary';

export type MenuKey = 'resume' | 'controls' | 'settings' | 'map' | 'mic' | 'invite' | 'leave' | 'project';

/** The quick menu's buttons, in order (exported for tests). */
export function controllerMenuButtons({ online, hasVoice, voiceOn, voiceBusy, canInvite, canMap }: {
  online: boolean; hasVoice: boolean; voiceOn: boolean; voiceBusy: boolean; canInvite: boolean; canMap: boolean;
}): Array<{ key: MenuKey; label: string }> {
  return [
    { key: 'resume', label: 'Resume' },
    { key: 'controls', label: 'Controls' },
    { key: 'settings', label: 'Settings' },
    ...(canMap ? [{ key: 'map' as const, label: 'Map' }] : []),
    ...(online && hasVoice ? [{ key: 'mic' as const, label: voiceBusy ? 'Cancel microphone' : voiceOn ? 'Turn mic off' : 'Enable microphone' }] : []),
    ...(online && canInvite ? [{ key: 'invite' as const, label: 'Copy crew invite' }] : []),
    { key: 'leave', label: 'Leave to title' },
    ...(PUBLIC_EXPLORE ? [{ key: 'project' as const, label: 'Back to project' }] : []),
  ];
}

/** Controller quick reference rows: [label, glyph] (exported for tests). */
export function controllerReference(family: ControllerFamily, online: boolean): Array<[string, string]> {
  const ps = family === 'playstation';
  const items: [ActionName, string][] = [
    ['INTERACT', 'Pick up / use'], ['THROW', ps ? 'Drop / hold to throw' : 'Toss / hold to throw'],
    ['JUMP', 'Jump'], ['CROUCH', 'Crouch'], ['SIT', 'Sit'], ['STACK_BRACE', 'Brace for a friend'],
  ];
  return [
    ...items.map(([action, label]): [string, string] => [label, glyphFor('gamepad', action, family) ?? '']),
    ['Raise arms', ps ? 'L2 · R2' : 'LT · RT'],
    ['Point', ps ? 'L1 · R1' : 'LB · RB'],
    // △ is the mic toggle only on PlayStation pads, and only with a crew to talk to.
    ...(ps && online ? [['Mic toggle', '△'] as [string, string]] : []),
    ['Radio talk / ch', ps ? 'Options + △ / □' : 'Menu + Y / X'],
  ];
}

/** Short inline feedback for the invite button; null hides it. */
export function inviteFeedback(requested: boolean, status: string): string | null {
  if (!requested) return null;
  if (status.startsWith('Copied')) return 'Invite copied!';
  if (status.startsWith('Select')) return 'Copy the invite from Settings';
  return 'Copying invite…';
}

/** The island keeps running while a crew member checks their controls. */
export function ControllerMenu({ game, onSettings, onLeave, voiceOn, voiceBusy, onToggleVoice, onInvite, inviteStatus = '', onMap }: {
  game: Game; onSettings: () => void; onLeave: () => void;
  voiceOn: boolean; voiceBusy: boolean; onToggleVoice?: () => void;
  /** Copies the crew invite (App); its result arrives as inviteStatus. */
  onInvite?: () => void; inviteStatus?: string;
  /** Opens the exploration map (only offered on exploration checkpoints). */
  onMap?: () => void;
}) {
  const hud = useSyncExternalStore(game.subscribeHud, game.getHud);
  const family = useSyncExternalStore(fn => game.input.subscribe(fn), () => game.input.padFamily);
  const ps = family === 'playstation';
  const [index, setIndex] = useState(0);
  const [inviteRequested, setInviteRequested] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const openControls = () => game.setHud({ settings: false, help: true });
  const run: Record<MenuKey, () => void> = {
    resume: () => game.closeSettings(),
    controls: openControls,
    settings: onSettings,
    map: () => onMap?.(),
    mic: () => onToggleVoice?.(),
    invite: () => { setInviteRequested(true); onInvite?.(); },
    leave: onLeave,
    project: backToProject,
  };
  const buttons = controllerMenuButtons({
    online: game.online, hasVoice: !!onToggleVoice, voiceOn, voiceBusy,
    canInvite: !!hud.crewSave && !!onInvite, canMap: !!game.sim.checkpoint?.exploration && !!onMap,
  });
  const feedback = inviteFeedback(inviteRequested, inviteStatus);
  // The clipboard refused (common for controller presses, which are not a user gesture in every
  // browser): the full panel shows the invite field selected, ready to copy by hand.
  useEffect(() => {
    if (inviteRequested && inviteStatus.startsWith('Select')) onSettings();
  }, [inviteRequested, inviteStatus, onSettings]);
  const progress = summarizeProgress(game.sim);
  useEffect(() => {
    ref.current?.querySelector('button')?.focus();
    return game.input.onUi(action => {
      if (action === 'UI_BACK') return game.closeSettings();
      if (action === 'UI_HELP') return openControls();
      const choices = Array.from(ref.current?.querySelectorAll('button') ?? []);
      const i = choices.findIndex(el => el === document.activeElement);
      if (action === 'UI_CONFIRM') choices[Math.max(i, 0)]?.click();
      if (action === 'UI_UP' || action === 'UI_DOWN') {
        const step = action === 'UI_UP' ? -1 : 1;
        choices[(i + step + choices.length) % choices.length]?.focus();
      }
    });
  }, [game]);
  return (
    <div className="settings-backdrop" onPointerDown={e => { if (e.target === e.currentTarget) game.closeSettings(); }}>
      <div className="crew-menu" role="dialog" aria-modal="true" aria-label="Island menu" ref={ref}>
        <div className="crew-actions">
          <h3>{game.online ? 'Crew ' + (hud.crewSave?.code ?? '') : 'Solo practice'}</h3>
          <p>{game.online && hud.humans + '/4 here · '}{progress.solved} / {progress.total} gourds<br /><span>{progress.milestone}</span></p>
          {hud.crewSave?.status === 'error' && <strong role="alert">Save failed. Check Settings.</strong>}
          {buttons.map(({ key, label }, i) =>
            <button className={index === i ? 'selected' : ''} key={key} onFocus={() => setIndex(i)} onClick={run[key]}>{label}</button>)}
          {feedback && <p role="status">{feedback}</p>}
        </div>
        <section>
          <h3>{ps ? 'PlayStation' : 'Controller'}</h3>
          <dl>
            {controllerReference(family, game.online).map(([label, glyph]) => <div key={label}><dt>{label}</dt><dd>{glyph}</dd></div>)}
          </dl>
          <p>{ps ? '✕ Select　○ Back' : 'A Select　B Back'}</p>
        </section>
      </div>
    </div>
  );
}
