import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { CHECKPOINTS } from '@bigwalk/shared';
import { drawIslandMap, landBounds, MAP_HALF, toMap } from '../util/islandArt';
import type { InputManager } from '../core/InputManager';

const SIZE = 960;

/** The same surveyor's paper map as the hub board, with native buttons over each destination. */
export function CheckpointMap({ selectedCode, onSelect, busy = false, players = [], onSpot, input, children }: {
  selectedCode: string;
  onSelect: (code: string) => void;
  busy?: boolean;
  players?: Array<{ id: string; name: string; x: number; z: number; own: boolean }>;
  onSpot?: (x: number, z: number) => void;
  input?: InputManager;
  children?: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hovered, setHovered] = useState('');
  const selected = CHECKPOINTS.find((c) => c.code === selectedCode);
  const preview = CHECKPOINTS.find((c) => c.code === hovered) ?? selected;
  const bounds = landBounds();
  const extent = bounds.half * 2;
  const position = (x: number, z: number) => {
    // Use toMap's world projection and crop it to the landBounds square, just as MapBoard does.
    const [px, py] = toMap(x, z, SIZE);
    const [left, top] = toMap(bounds.cx - bounds.half, bounds.cz - bounds.half, SIZE);
    const crop = extent / (MAP_HALF * 2) * SIZE;
    return { left: `${(px - left) / crop * 100}%`, top: `${(py - top) / crop * 100}%` };
  };

  useEffect(() => {
    const c = canvas.current?.getContext('2d');
    if (!c) return;
    const full = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE });
    drawIslandMap(full.getContext('2d')!, SIZE, CHECKPOINTS.map((p) => p.spawn));
    const [left, top] = toMap(bounds.cx - bounds.half, bounds.cz - bounds.half, SIZE);
    const crop = extent / (MAP_HALF * 2) * SIZE;
    c.drawImage(full, left, top, crop, crop, 0, 0, SIZE, SIZE);
  }, [bounds.cx, bounds.cz, extent]);

  // Settings already owns a running InputManager; the title supplies its own semantic UI handler.
  useEffect(() => {
    if (!input) return;
    return input.onUi((action) => {
      const element = root.current;
      if (!element) return;
      const controls = [...element.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      const pins = [...element.querySelectorAll<HTMLButtonElement>('[data-map-pin]:not(:disabled)')];
      const active = document.activeElement as HTMLButtonElement;
      const horizontal = action === 'UI_LEFT' || action === 'UI_RIGHT';
      const sequence = horizontal && active?.hasAttribute('data-map-pin') ? pins : controls;
      const current = sequence.indexOf(active);
      if (['UI_UP', 'UI_DOWN', 'UI_LEFT', 'UI_RIGHT'].includes(action) && sequence.length) {
        const dir = action === 'UI_UP' || action === 'UI_LEFT' ? -1 : 1;
        sequence[current < 0 ? 0 : (current + dir + sequence.length) % sequence.length]?.focus();
      } else if (action === 'UI_CONFIRM') active?.click();
    });
  }, [input]);

  return <div className="checkpoint-map-layout" ref={root}>
    <div className="checkpoint-map" aria-label="Island checkpoint map">
      <canvas ref={canvas} width={SIZE} height={SIZE} aria-hidden="true" onClick={onSpot ? (event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        onSpot(bounds.cx - bounds.half + (event.clientX - rect.left) / rect.width * extent, bounds.cz - bounds.half + (event.clientY - rect.top) / rect.height * extent);
      } : undefined} />
      {CHECKPOINTS.map((checkpoint, i) => {
        // Nearby code labels alternate sides. The pin's dot remains on the actual spawn coordinate.
        const near = CHECKPOINTS.slice(0, i).filter((p) => Math.hypot(p.spawn.x - checkpoint.spawn.x, p.spawn.z - checkpoint.spawn.z) < 9).length;
        return <button key={checkpoint.code} type="button" data-map-pin={checkpoint.code}
          className={`checkpoint-pin ${checkpoint.exploration ? 'explore' : ''} ${selectedCode === checkpoint.code ? 'selected' : ''} ${near % 2 ? 'label-left' : ''}`}
          style={{ ...position(checkpoint.spawn.x, checkpoint.spawn.z), '--label-offset': `${near * 18}px` } as CSSProperties}
          aria-label={`${checkpoint.code}: ${checkpoint.name}. ${checkpoint.description}. Spawn: ${checkpoint.spawnName}.`}
          aria-pressed={selectedCode === checkpoint.code} disabled={busy}
          onMouseEnter={() => setHovered(checkpoint.code)} onMouseLeave={() => setHovered('')}
          onFocus={() => setHovered(checkpoint.code)} onBlur={() => setHovered('')}
          onClick={() => onSelect(checkpoint.code)}><span>{checkpoint.code}</span></button>;
      })}
      {players.map((player) => <span key={player.id} className={`map-walker ${player.own ? 'own' : ''}`} style={position(player.x, player.z)} title={`${player.own ? 'You' : player.name}: ${Math.round(player.x)}, ${Math.round(player.z)}`}><span>{player.own ? 'You' : player.name}</span></span>)}
      <span className="map-north" aria-hidden="true">N ↑</span>
    </div>
    <div className="checkpoint-map-index">
      <div className="checkpoint-preview" aria-live="polite">
        {preview ? <><strong>{preview.code} · {preview.name}</strong><p>{preview.description}</p><p>Spawn: {preview.spawnName}</p></> : <><strong>Choose a checkpoint</strong><p>Focus a map pin or choose from the list to see where your crew will start.</p></>}
      </div>
      {children}
      <div className="checkpoint-plain-list" aria-label="Checkpoint cheat sheet">
        {['Checkpoints', 'Explore'].map((heading) => <section key={heading}>
          <h3>{heading}</h3>
          <ul>{CHECKPOINTS.filter((p) => heading === 'Explore' ? p.code.startsWith('EX-') : !p.code.startsWith('EX-')).map((checkpoint) => <li key={checkpoint.code}>
            <button type="button" disabled={busy} aria-pressed={selectedCode === checkpoint.code} onClick={() => onSelect(checkpoint.code)}>
              <strong>{checkpoint.code}</strong> {checkpoint.name}
              <small>{checkpoint.description} Spawn: {checkpoint.spawnName}.</small>
            </button>
          </li>)}</ul>
        </section>)}
      </div>
    </div>
  </div>;
}
