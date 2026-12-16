import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { VoiceComms } from './comms/VoiceComms';
import { GameAudio } from './fx/Audio';
import { Game, botsFromParam, type GameOptions } from './game/Game';
import { connect, defaultServerUrl, inviteUrl } from './game/net';
import { cancelSession, rejoinOptions, sessionStop, type SessionResources } from './game/session';
import { Scene } from './Scene';
import { Hud } from './ui/Hud';
import { MobileHUD } from './ui/MobileHUD';
import { SettingsPanel } from './ui/SettingsPanel';
import { StartScreen, menuMusic } from './ui/StartScreen';

/** StrictMode runs effects twice in dev; never autostart (or connect) twice. */
let autostarted = false;

interface Running extends SessionResources { stop: () => void }

export function App() {
  const [run, setRun] = useState<Running | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [voiceOn, setVoiceOn] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState('');
  const [inviteStatus, setInviteStatus] = useState('');
  const starting = useRef(false);
  const voiceAttempt = useRef(0);
  const activeRun = useRef<Running | null>(null);
  activeRun.current = run;

  const start = useCallback(async (opts: GameOptions) => {
    if (starting.current) return;
    starting.current = true;
    setBusy(true);
    setError(null);
    menuMusic.stop(1.5);
    const game = new Game(opts);
    const audio = new GameAudio(game);
    audio.unlock();
    let voice: VoiceComms | null = null;
    if (opts.online) {
      try {
        await connect(game, opts.serverUrl ?? defaultServerUrl());
        voice = new VoiceComms(game, audio);
      } catch (e) {
        audio.dispose();
        game.net?.leave();
        setError(`Couldn't join the crew: ${(e as Error).message ?? e}`);
        starting.current = false;
        setBusy(false);
        return;
      }
    }
    const resources = { game, audio, voice };
    setRun({ ...resources, stop: sessionStop(resources) });
    setBusy(false);
    if (import.meta.env.DEV) Object.assign(window, { __game: game, __audio: audio, __menuMusic: menuMusic });
    // Desktop: grab the mouse straight away for a seamless first step.
    if (game.input.mode === 'kbm') requestAnimationFrame(() => game.input.requestPointerLock());
  }, []);

  // ?autostart=1 skips the title card (handy for testing and kiosk setups).
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    if (p.has('autostart') && !run && !autostarted) {
      autostarted = true;
      const publicExplore = import.meta.env.VITE_PUBLIC_EXPLORE === '1';
      void start({
        online: publicExplore ? false : p.has('online'),
        roomId: p.get('room') ?? undefined,
        saveCode: p.get('save') ?? undefined,
        checkpoint: p.get('checkpoint') ?? (p.has('unlock') || publicExplore ? 'CP-OPEN' : undefined),
        // Bots exist only for testing: they spawn solely from an explicit ?bots=N.
        bots: botsFromParam(p.get('bots')),
        name: 'Walker',
        unlock: p.has('unlock') || publicExplore,
        at: p.get('at') ?? undefined,
        tod: (p.get('tod') as GameOptions['tod']) ?? 'day',
      });
    }
  }, [run, start]);

  useEffect(() => {
    if (!run) return;
    const stop = () => { ++voiceAttempt.current; run.stop(); };
    let disconnected = false;
    const unsubscribe = run.game.subscribeHud(() => {
      if (!disconnected && run.game.hud.status.startsWith('Disconnected')) {
        disconnected = true;
        ++voiceAttempt.current;
        cancelSession(run);
        setVoiceOn(false);
        setVoiceBusy(false);
      }
    });
    window.addEventListener('pagehide', stop);
    return () => { unsubscribe(); window.removeEventListener('pagehide', stop); stop(); };
  }, [run]);

  const toggleVoice = async () => {
    if (!run?.voice) return;
    const attempt = ++voiceAttempt.current;
    if (voiceBusy || run.voice.enabled) {
      void run.voice.disableMic();
      setVoiceOn(false);
      setVoiceBusy(false);
      return;
    }
    setVoiceBusy(true);
    try {
      await run.voice.enableMic();
      if (attempt === voiceAttempt.current) setVoiceOn(run.voice.enabled);
    } catch (e) {
      if (attempt === voiceAttempt.current) run.game.toast(`Mic unavailable: ${(e as Error).message}`, '#d92b2b', 6);
    } finally { if (attempt === voiceAttempt.current) setVoiceBusy(false); }
  };

  useEffect(() => {
    if (!run?.voice) return;
    run.game.toggleMicrophone = () => {
      if (run.game.hud.status === 'Online') void toggleVoice();
    };
    return () => { run.game.toggleMicrophone = undefined; };
  }, [run, voiceBusy]);

  const leaveToTitle = useCallback(() => {
    if (!run) return;
    ++voiceAttempt.current;
    activeRun.current = null;
    run.stop();
    setVoiceOn(false);
    setVoiceBusy(false);
    setInvite('');
    setInviteStatus('');
    setError(null);
    starting.current = false;
    setRun(null);
  }, [run]);

  const rejoin = useCallback(() => {
    if (!run || activeRun.current !== run) return;
    const next = rejoinOptions(run.game.opts, run.game.hud.crewSave?.code);
    if (!next) return;
    leaveToTitle();
    void start(next);
  }, [run, leaveToTitle, start]);

  const copyInvite = useCallback(() => {
    if (!run?.game.net || !run.game.hud.crewSave) return;
    const game = run.game;
    const url = inviteUrl(location.href, game.net!.room.roomId, game.opts.serverUrl ?? defaultServerUrl(), game.hud.crewSave!.code);
    setInvite(url);
    const copied = () => {
      if (activeRun.current !== run) return;
      setInviteStatus('Copied. Send this link to your crew.');
      game.toast('Invite copied — send it to your crew.', '#f2c318');
    };
    const fallback = () => {
      if (activeRun.current !== run) return;
      setInviteStatus('Select and copy the invite below.');
      game.openSettings();
    };
    if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(url).then(copied, fallback);
    else fallback();
  }, [run]);

  const voice = run?.voice;
  const voiceStatus = useMemo(() => (voice ? () => voice.diagnostics() : undefined), [voice]);

  if (!run) return <StartScreen onStart={(o) => void start(o)} error={error} busy={busy} />;
  return (
    <div className="game" onPointerDown={() => run.audio.unlock()}>
      <Scene game={run.game} audio={run.audio} voice={run.voice} />
      <Hud
        game={run.game}
        voiceOn={voiceOn}
        voiceBusy={voiceBusy}
        onToggleVoice={() => void toggleVoice()}
        onInvite={copyInvite}
      />
      <MobileHUD game={run.game} />
      <SettingsPanel game={run.game} voiceOn={voiceOn} voiceBusy={voiceBusy} onToggleVoice={() => void toggleVoice()} voiceStatus={voiceStatus} onLeave={leaveToTitle} onRejoin={rejoin} onInvite={copyInvite} invite={invite} inviteStatus={inviteStatus} />
    </div>
  );
}
