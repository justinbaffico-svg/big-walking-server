import { Canvas, useFrame } from '@react-three/fiber';
import { useMemo, useSyncExternalStore } from 'react';
import { BigWalkAvatar } from './character/BigWalkAvatar';
import type { VoiceComms } from './comms/VoiceComms';
import { GameLoop } from './core/GameLoop';
import { AdaptiveGraphics } from './core/AdaptiveGraphics';
import { DetailCulling } from './core/DetailCulling';
import { appliedShadows, graphicsDprCeiling } from './core/graphicsSettings';
import type { GameAudio } from './fx/Audio';
import { Effects } from './fx/Effects';
import { LightPool } from './fx/LightPool';
import type { Game } from './game/Game';
import { Items } from './items/Items';
import { IslandMap } from './world/IslandMap';

/** Avatars and items follow the player/item roster themselves, so a join or a dispensed gourd never re-renders the island. */
function Avatars({ game }: { game: Game }) {
  const version = useSyncExternalStore(game.subscribeStruct, game.getStruct);
  const ids = useMemo(() => [...game.sim.players.keys()], [game, version]);
  return (
    <>
      {ids.map((id) => (
        <BigWalkAvatar key={`${id}:${game.sim.players.get(id)?.palette}`} game={game} id={id} />
      ))}
    </>
  );
}

function ItemLayer({ game }: { game: Game }) {
  const version = useSyncExternalStore(game.subscribeStruct, game.getStruct);
  return <Items game={game} version={version} />;
}

function AudioDriver({ audio, voice }: { audio: GameAudio; voice: VoiceComms | null }) {
  useFrame(({ camera }, dt) => {
    audio.update(camera, dt);
    voice?.update();
  });
  return null;
}

export function Scene({ game, audio, voice }: { game: Game; audio: GameAudio; voice: VoiceComms | null }) {
  const graphics = useSyncExternalStore(game.subscribeHud, game.getGraphicsProfile);
  // Auto's downshift only dims shadows; flipping this prop would toggle gl.shadowMap and recompile every lit program.
  const shadows = useSyncExternalStore(game.subscribeHud, () => appliedShadows(game.hud.graphics, game.hud.graphicsProfile, game.input.isTouchDevice));
  // A graphics change re-renders this component; the world below must not re-render (and re-reconcile every puzzle) with it.
  const world = useMemo(
    () => (
      <>
        <GameLoop game={game} />
        <AdaptiveGraphics game={game} />
        <DetailCulling game={game} />
        <LightPool game={game} />
        <IslandMap game={game} />
        <Avatars game={game} />
        <ItemLayer game={game} />
        <Effects game={game} />
      </>
    ),
    [game],
  );
  return (
    <Canvas
      shadows={shadows === 'off' ? false : 'percentage'}
      // AdaptiveGraphics owns the density once frames run; re-rendering must not snap it back to the preset ceiling.
      dpr={game.renderDpr > 0 ? game.renderDpr : graphicsDprCeiling(graphics.level, window.devicePixelRatio, graphics.pixelRatioCap)}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      camera={{ fov: game.input.fov, near: 0.06, far: 2000, position: [0, 10, 220] }}
    >
      {world}
      <AudioDriver audio={audio} voice={voice} />
    </Canvas>
  );
}
