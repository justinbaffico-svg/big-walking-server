import { useEffect, useRef, useState } from 'react';
import { BetaNotes, captureContext, NOTE_TAGS, type NoteTag } from '../game/BetaNotes';
import { browserStorage } from '../core/lookSettings';
import type { Game } from '../game/Game';
import type { VoiceDiagnostics } from '../comms/VoiceComms';

export function BetaNotesPanel({ game, microphone, voice = null, back }: { game: Game; microphone: boolean; voice?: VoiceDiagnostics | null; back: () => void }) {
  const [book] = useState(() => new BetaNotes(browserStorage()));
  // Freeze the observation before the player starts writing or changes input device.
  const [context] = useState(() => captureContext(game, microphone, voice));
  const [tag, setTag] = useState<NoteTag>('Idea');
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');
  const [, refresh] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const current = useRef({ tag, text });
  current.current = { tag, text };
  const disconnected = game.hud.status.startsWith('Disconnected');

  const save = () => {
    const persisted = book.add(current.current.tag, current.current.text, context);
    setMessage(persisted ? 'Saved on this browser.' : 'Saved for this panel only — export before closing; browser storage is unavailable.');
    setText('');
    refresh((n) => n + 1);
  };
  const exportNotes = () => {
    const url = URL.createObjectURL(new Blob([book.export()], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `big-walking-beta-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage('Export requested. Check your browser downloads.');
  };

  useEffect(() => {
    root.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return game.input.onUi((action) => {
      if (action === 'UI_BACK') { back(); return; }
      const controls = [...(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled), textarea') ?? [])];
      const index = controls.indexOf(document.activeElement as HTMLElement);
      if (action === 'UI_UP' || action === 'UI_DOWN' || action === 'UI_LEFT' || action === 'UI_RIGHT') {
        const dir = action === 'UI_UP' || action === 'UI_LEFT' ? -1 : 1;
        controls[(index + dir + controls.length) % controls.length]?.focus();
      } else if (action === 'UI_CONFIRM') controls[index]?.click();
    });
  }, [game, back]);

  return (
    <div ref={root} className="beta-notes">
      <h3 id="settings-title">Beta field notes</h3>
      <p className="beta-intro">What made the walk better—or got in the way? Tag the moment; details are optional. Controller users can save a tag without typing.</p>
      <div className="beta-tags" aria-label="Observation category">
        {NOTE_TAGS.map((t) => <button key={t} aria-pressed={tag === t} onClick={() => setTag(t)}>{t}</button>)}
      </div>
      <label className="beta-detail">What happened? What would help?
        <textarea value={text} maxLength={1200} rows={3} onChange={(e) => setText(e.target.value)} placeholder="Expected → happened · steps to repeat · a better idea" />
      </label>
      {disconnected
        ? <p role="alert" className="beta-context"><strong>Connection lost. Mic off.</strong> Save your note before going back to rejoin.</p>
        : <p className="beta-context">{context.mode} · {context.humans} human(s) · {context.nearestPuzzle ?? 'Island'} · {context.build}</p>}
      <div className="beta-actions">
        <button onClick={save}>Save observation</button>
        <button onClick={exportNotes} disabled={!book.notes.length}>Export notes ({book.notes.length})</button>
        <button onClick={back}>{disconnected ? 'Back to connection options' : 'Back to settings'}</button>
      </div>
      <p role="status">{message}</p>
      <p className="beta-privacy">Local to this browser. Last 100 notes retained. Includes game position, puzzle, controls and frame timing. No voice recording or automatic upload. Review your text before sharing the export.</p>
      {book.notes.length > 0 && <ol className="beta-history">
        {book.notes.slice(-5).reverse().map((n) => <li key={n.id}><strong>{n.tag}</strong> — {n.text || 'Moment marked'}<small>{n.context.nearestPuzzle} · {new Date(n.at).toLocaleTimeString()}</small></li>)}
      </ol>}
    </div>
  );
}
