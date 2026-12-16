import { useEffect, useRef, useState } from 'react';
import { MenuMusic } from '../fx/MenuMusic';
import type { GameOptions } from '../game/Game';
import { defaultServerUrl, WORKER_BUILD } from '../game/net';
import { CREW_CODE, normalizeCrewCode, rememberedCrew, voiceContextMessage } from '../game/crew';
import { audioActivationActive, useTitleControls } from './useTitleControls';
import { fetchCrewList, type CrewList } from '../game/crewList';
import { CHECKPOINTS } from '@bigwalk/shared';
import { CheckpointMap } from './CheckpointMap';
import { backToProject, PROJECT_PAGE, PUBLIC_EXPLORE } from './project';

/** One theme player for the title screen (App stops it when the walk starts). */
export const menuMusic = new MenuMusic();
if (import.meta.env.DEV) Object.assign(window, { __menuMusic: menuMusic });

function storedMute(): boolean {
  try {
    return localStorage.getItem('bigwalk:muted') === '1';
  } catch {
    return false;
  }
}

/** Title card in the spirit of the Big Walk key art: primary-colour circles, hand-lettered type. */
export function StartScreen({ onStart, error, busy = false }: { onStart: (o: GameOptions) => void; error?: string | null; busy?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const params = new URLSearchParams(location.search);
  const [name, setName] = useState(() => {
    try { return localStorage.getItem('bw:name') ?? 'Walker'; } catch { return 'Walker'; }
  });
  const [serverUrl, setServerUrl] = useState(defaultServerUrl());
  const [saveCode, setSaveCode] = useState(() => normalizeCrewCode(params.get('checkpoint') ?? params.get('save') ?? (params.has('unlock') ? 'CP-OPEN' : params.has('room') ? '' : rememberedCrew(defaultServerUrl()))));
  const base = { name, at: params.get('at') ?? undefined, tod: (params.get('tod') as GameOptions['tod']) ?? 'day' };
  const [advanced, setAdvanced] = useState(false);
  const [checkpointsOpen, setCheckpointsOpen] = useState(() => params.has('checkpoint') || params.has('unlock'));
  const [crews, setCrews] = useState<CrewList>({ live: [], saved: [] });
  const [listError, setListError] = useState('');
  const [musicOn, setMusicOn] = useState(() => !storedMute());
  // ○ / B backs out one level: the checkpoint map first, then the Advanced drawer.
  const back = () => {
    if (checkpointsOpen) setCheckpointsOpen(false);
    else if (advanced) {
      setAdvanced(false);
      requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('.advanced-toggle')?.focus());
    }
  };
  // A controller press starts the theme too, where the browser counts it as a gesture. MenuMusic marks
  // itself playing even when audio is still blocked, so never call it without an activation, or the
  // later click / key listener could no longer start it.
  const padMusic = () => { if (musicOn && !menuMusic.playing && audioActivationActive()) menuMusic.start(); };
  const { controller, activatedBy } = useTitleControls(root, back, padMusic);
  const legend = controller && <div className="pad-legend">↕ Choose　{controller === 'playstation' ? '✕ Select　○ Back' : 'A Select　B Back'}</div>;

  useEffect(() => {
    if (error) root.current?.querySelector<HTMLElement>('.error')?.scrollIntoView({ block: 'nearest' });
  }, [error]);

  // Only poll while the title is mounted. Abort old-server requests and skip hidden tabs.
  useEffect(() => {
    if (PUBLIC_EXPLORE) return;
    let stopped = false;
    let pending: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout>;
    setCrews({ live: [], saved: [] });
    const refresh = async () => {
      if (document.hidden || stopped || pending) return;
      pending = new AbortController();
      const timeout = window.setTimeout(() => pending?.abort(), 8_000);
      try {
        const list = await fetchCrewList(serverUrl, pending.signal);
        if (!stopped) { setCrews(list); setListError(''); }
      } catch {
        if (!stopped) {
          setCrews({ live: [], saved: [] });
          setListError('Can’t load islands right now. You can still join with a code or start a new island.');
        }
      } finally {
        window.clearTimeout(timeout);
        pending = undefined;
        if (!stopped) timer = setTimeout(() => void refresh(), 4_000);
      }
    };
    const visible = () => {
      if (!document.hidden) { clearTimeout(timer); void refresh(); }
    };
    void refresh();
    document.addEventListener('visibilitychange', visible);
    return () => { stopped = true; pending?.abort(); clearTimeout(timer); document.removeEventListener('visibilitychange', visible); };
  }, [serverUrl]);

  // Browsers only allow audio after a gesture: the first click / key on the title card starts the theme.
  useEffect(() => {
    if (!musicOn) {
      menuMusic.stop(0.6);
      return;
    }
    const go = () => menuMusic.start();
    window.addEventListener('pointerdown', go, { once: true });
    window.addEventListener('keydown', go, { once: true });
    return () => {
      window.removeEventListener('pointerdown', go);
      window.removeEventListener('keydown', go);
    };
  }, [musicOn]);

  const toggleMusic = () => {
    const next = !musicOn;
    setMusicOn(next);
    try {
      localStorage.setItem('bigwalk:muted', next ? '0' : '1');
    } catch {
      /* storage blocked */
    }
    if (next) menuMusic.start();
  };

  const start = (o: Partial<GameOptions>) => {
    try {
      localStorage.setItem('bw:name', name);
    } catch {
      /* private mode */
    }
    // Bots are test-only (?bots=N / npm run test:puzzles); every walk from this screen is human.
    onStart({ online: false, ...base, ...o, bots: 0, initialController: activatedBy.current });
  };

  const checkpoint = CHECKPOINTS.find((p) => p.code === saveCode);
  const startCheckpoint = () => {
    if (!checkpoint) return;
    if (PUBLIC_EXPLORE) start({ online: false, checkpoint: checkpoint.code, unlock: checkpoint.exploration });
    else start({ online: true, serverUrl, checkpoint: checkpoint.code });
  };
  const codeEntry = <div className="code-fallback">
    <label className="field" htmlFor="crew-code">Have a crew or checkpoint code?</label>
    <div className="code-entry">
      <input id="crew-code" aria-label="Crew or checkpoint code" value={saveCode} maxLength={40} autoCapitalize="characters" autoCorrect="off" spellCheck={false} placeholder="Crew code or CP-HUB" disabled={busy} onChange={(e) => setSaveCode(normalizeCrewCode(e.target.value))} />
      {!checkpoint && <button data-play={params.has('save') || undefined} disabled={busy || !CREW_CODE.test(saveCode)} onClick={() => start({ online: true, serverUrl, saveCode })}>Join with code</button>}
    </div>
    {checkpoint && <button data-play className="primary" disabled={busy} onClick={startCheckpoint}>Start new island from checkpoint: {checkpoint.name}</button>}
    {saveCode && !checkpoint && !CREW_CODE.test(saveCode) && <p className="small">Enter a six-character crew code or a checkpoint from the map.</p>}
    {params.has('room') && !params.has('save') && !params.has('checkpoint') && <button disabled={busy} onClick={() => start({ online: true, serverUrl, roomId: params.get('room') ?? undefined })}>Join invited crew</button>}
  </div>;

  if (checkpointsOpen) return <div className={`start checkpoints-start${controller ? ' pad-navigation' : ''}`} ref={root}>
    <section className="checkpoint-view" aria-labelledby="checkpoint-title">
      <div className="checkpoint-heading"><h1 id="checkpoint-title">Checkpoints</h1><button onClick={() => setCheckpointsOpen(false)}>Back to title</button></div>
      <p>{PUBLIC_EXPLORE ? 'Pick any landmark on the archipelago to explore solo right in your browser.' : 'Choose where a new island begins. Each start gets its own crew code. Existing islands keep their progress.'}</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!PUBLIC_EXPLORE && codeEntry}
      <CheckpointMap selectedCode={saveCode} onSelect={setSaveCode} busy={busy}>
        <button className="primary checkpoint-go" disabled={busy || !checkpoint} onClick={startCheckpoint}>{PUBLIC_EXPLORE ? 'Explore from here' : 'Start new island here'}</button>
      </CheckpointMap>
      <p className="small">Choose a pin with Tab or the D-pad. Explore codes open all progression gates while leaving the puzzles playable.</p>
      {legend}
    </section>
  </div>;

  return (
    <div className={`start${controller ? ' pad-navigation' : ''}`} ref={root}>
      <div className="logo">
        <span className="dot red" />
        <span className="dot yellow" />
        <span className="dot blue" />
        <h1>
          Big
          <br />
          Walking
        </h1>
      </div>
      <p className="tag">A co-op wander across a sunlit Indian archipelago — temples, the Taj, and a suspicious number of Glean billboards. Talk, point, stack up, and figure it out together.</p>
      <div className="actions title-actions">
        {PUBLIC_EXPLORE && <button type="button" className="pill" onClick={backToProject}>← Back to project</button>}
        <button className={`pill music ${musicOn ? 'on' : ''}`} onClick={toggleMusic} aria-pressed={musicOn}>
          {musicOn ? '♪ Music on' : '♪ Music off'}
        </button>
      </div>
      <label className="field">
        Your name
        <input disabled={busy} value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="island-menu">
        {PUBLIC_EXPLORE ? (
          <>
            <button data-play className="primary" disabled={busy} onClick={() => start({ online: false, checkpoint: 'CP-OPEN', unlock: true })}>Explore open world (all gates open)</button>
            <button className="solo" disabled={busy} onClick={() => start({ online: false })}>Start from the beach (solo)</button>
            <button className="solo" disabled={busy} onClick={() => { if (!checkpoint) setSaveCode('CP-OPEN'); setCheckpointsOpen(true); }}>Pick a landmark on the map</button>
            <p className="small explorer-note">Solo preview · No login needed. Some puzzles need teammates.<br />
              <a href={PROJECT_PAGE + '#self-host'}>Host four-player co-op on Cloudflare →</a>
            </p>
          </>
        ) : (
          <>
            <button data-play={!params.has('save') || !CREW_CODE.test(saveCode) || undefined} className="primary" disabled={busy} onClick={() => start({ online: true, serverUrl })}>Start a new island</button>
            {crews.live.length > 0 && <section className="island-section" aria-labelledby="live-islands">
              <h2 id="live-islands">Your crew is playing</h2>
              <ul className="island-list">
                {crews.live.map((crew) => <li className="island-row" key={crew.code}>
                  <div><strong>Island {crew.code}</strong>{crew.checkpoint && <span className="island-origin">from {crew.checkpoint}</span>}<p>{crew.humans}/4 connected: {crew.names.join(', ')}</p></div>
                  <button disabled={busy || crew.humans >= 4} aria-label={`${crew.humans >= 4 ? 'Full' : 'Join'} island ${crew.code}`} onClick={() => start({ online: true, serverUrl, saveCode: crew.code })}>{crew.humans >= 4 ? 'Full' : 'Join'}</button>
                </li>)}
              </ul>
            </section>}
            {crews.saved.length > 0 && <section className="island-section" aria-labelledby="saved-islands">
              <h2 id="saved-islands">Continue an island</h2>
              <ul className="island-list">
                {crews.saved.map((crew) => <li className="island-row" key={crew.code}>
                  <div><strong>Island {crew.code}</strong>{crew.checkpoint && <span className="island-origin">from {crew.checkpoint}</span>}<p>{crew.solved} {crew.solved === 1 ? 'puzzle' : 'puzzles'} solved · Last played <time dateTime={new Date(crew.lastPlayed).toISOString()}>{new Date(crew.lastPlayed).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time></p></div>
                  <button disabled={busy} aria-label={`Continue island ${crew.code}`} onClick={() => start({ online: true, serverUrl, saveCode: crew.code })}>Continue</button>
                </li>)}
              </ul>
            </section>}
            {codeEntry}
            {listError && <p className="small list-error" role="status">{listError}</p>}
            <button className="solo" disabled={busy} onClick={() => start({ online: false })}>Solo practice (offline)</button>
            <div className="advanced">
              <button className="advanced-toggle" aria-expanded={advanced} aria-controls="advanced-options" onClick={() => setAdvanced(!advanced)}>{advanced ? '▾' : '▸'} Advanced</button>
              {advanced && <div className="advanced" id="advanced-options"><button className="checkpoint-link" onClick={() => setCheckpointsOpen(true)}>Checkpoints</button>{!WORKER_BUILD && <label className="field" id="room-server">
                Room server
                <input value={serverUrl} disabled={busy} onChange={(e) => { setServerUrl(e.target.value); setSaveCode(rememberedCrew(e.target.value)); }} />
              </label>}</div>}
            </div>
            <p className="small">Up to four players per island. Progress saves here so you can all leave and return. Use Invite in game to bring friends straight to your island.</p>
            <p className="small">{voiceContextMessage(window.isSecureContext, !!navigator.mediaDevices?.getUserMedia)}</p>
            {busy && <p className="small" role="status">Joining your crew…</p>}
          </>
        )}
      </div>
      {legend ?? <p className="small hint">Switch between a controller, keyboard and mouse, or touch at any time.</p>}
    </div>
  );
}
