import type { Game } from '../game/Game';
import { useSyncExternalStore } from 'react';
import { resolveGraphics, terrainSegments } from '../core/graphicsSettings';
import { PUZZLE_VIEWS } from '../puzzles/registry';
import { Atmosphere } from './Atmosphere';
import { Boulders } from './Boulders';
import { Grass } from './Grass';
import { Landmarks } from './Landmarks';
import { PlotRuins } from './PlotRuins';
import { RadioStands } from './RadioStands';
import { Terrain, TerrainSegmentsContext } from './Terrain';
import { TrailSigns } from './TrailSigns';
import { Trees } from './Trees';
import { Water } from './Water';

/**
 * The Indian archipelago: FBM heightmap terrain with beach / monsoon grass / forest floor blending and
 * red laterite trails, surf, granite boulders, coconut palms and banyans, instanced undergrowth, the
 * landmarks (Taj Mahal, gopuram, India Gate, Hawa Mahal, chhatris), Glean billboards and blimp, the
 * lighthouse hub, every registered puzzle on its plot anchor and tarped ruins on the empty ones.
 */
export function IslandMap({ game }: { game: Game }) {
  const mobile = game.input.isTouchDevice;
  // Terrain keeps the level Auto started with (the settings resolved without Auto's downshifted level):
  // rebuilding the island mid-play would stall the very frames a downshift is meant to rescue.
  const segments = useSyncExternalStore(game.subscribeHud, () => terrainSegments(resolveGraphics(game.hud.graphics, mobile).level, mobile));
  return (
    <TerrainSegmentsContext.Provider value={segments}>
      <Atmosphere game={game} />
      <Terrain segments={segments} />
      <Water game={game} />
      <Boulders />
      <Trees game={game} />
      <Grass game={game} />
      <PlotRuins />
      <Landmarks game={game} />
      <RadioStands />
      <TrailSigns />
      {[...game.sim.puzzles.keys()].map((id) => {
        const View = PUZZLE_VIEWS[id];
        return View ? <View key={id} game={game} /> : null;
      })}
    </TerrainSegmentsContext.Provider>
  );
}
