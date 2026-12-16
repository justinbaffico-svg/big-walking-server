import { useEffect, useState } from 'react';
import type { Game } from '../game/Game';

/** Optional local readout; no recording, positions, puzzle state or uploads. */
export function FpsCounter({ game }: { game: Game }) {
  const [text, setText] = useState('Measuring frame rate…');
  useEffect(() => {
    const read = () => {
      const s = game.renderStats;
      if (s) setText(`${s.fps.toFixed(0)} FPS · ${s.meanMs.toFixed(1)} ms · ${(s.triangles / 1000).toFixed(0)}k triangles`);
    };
    read(); const timer = window.setInterval(read, 500);
    return () => window.clearInterval(timer);
  }, [game]);
  return <output className="fps-counter" aria-label="Frame rate">{text}</output>;
}
