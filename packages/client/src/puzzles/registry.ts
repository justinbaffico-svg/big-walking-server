import { type ComponentType } from 'react';
import type { Game } from '../game/Game';
import { PegboardHut } from './01-blue-pegboard/PegboardHut';
import { StiltedPavilion } from './02-green-stilted-switches/StiltedPavilion';
import { YellowCrane } from './03-yellow-crane-stack/YellowCrane';
import { CliffAndCave } from './04-cave-telescope-box/CliffAndCave';
import { HoopMachine } from './05-gourd-hoop-dunk/HoopMachine';
import { CheckerboardRoom } from './06-checkerboard-button-room/CheckerboardRoom';
import { YellowMaze } from './07-yellow-maze-handoff/YellowMaze';
import { MonorailCannon } from './08-train-cannon-catch/MonorailCannon';
import { PoseOverlook } from './09-mountain-pose-telescopes/PoseOverlook';
import { GleanHQ } from './glean-hq/GleanHQ';
import { LighthouseHub } from './hub/LighthouseHub';
import { RedTower } from './red-tower/RedTower';

/** Client-side visuals for each registered puzzle plugin (logic lives in @bigwalk/shared). */
export const PUZZLE_VIEWS: Record<string, ComponentType<{ game: Game }>> = {
  hub: LighthouseHub,
  '01-blue-pegboard': PegboardHut,
  '02-green-stilted-switches': StiltedPavilion,
  '03-yellow-crane-stack': YellowCrane,
  '04-cave-telescope-box': CliffAndCave,
  '05-gourd-hoop-dunk': HoopMachine,
  '06-checkerboard-button-room': CheckerboardRoom,
  '07-yellow-maze-handoff': YellowMaze,
  '08-train-cannon-catch': MonorailCannon,
  '09-mountain-pose-telescopes': PoseOverlook,
  'red-tower': RedTower,
  'glean-hq': GleanHQ,
};

import { GreenGlassRoom } from './06-green-glass-triangles/GreenGlassRoom';
import { withMechanics } from './Mechanics';
for(const [id,View] of Object.entries(PUZZLE_VIEWS)) PUZZLE_VIEWS[id]=withMechanics(View,id);
PUZZLE_VIEWS['06-green-glass-triangles']=GreenGlassRoom;

// Encyclopedia puzzles (Sections 4.3-4.9). Each view draws its own doors/turnstiles layer.
import { OrangeBarn } from './10-orange-barn/OrangeBarn';
import { SignalArena } from './11-blue-signal/SignalArena';
import { SeasideHouses } from './12-seaside-elevator/SeasideHouses';
import { PlaygroundRooms } from './13-playground-kettles/PlaygroundRooms';
import { TwoCliffRooms } from './14-two-cliff-relay/TwoCliffRooms';
import { MicDome } from './15-dome-mic-check/MicDome';
import { SingingHall } from './16-singing-booths/SingingHall';
import { GoldenHeadCourse } from './17-golden-head-course/GoldenHeadCourse';
import { TurnstileHouse } from './18-turnstile-house/TurnstileHouse';
import { MirrorRooms } from './19-one-way-mirror/MirrorRooms';
import { HeavyBallCourse } from './20-heavy-ball-relay/HeavyBallCourse';
Object.assign(PUZZLE_VIEWS, {
  '10-orange-barn': OrangeBarn,
  '11-blue-signal': SignalArena,
  '12-seaside-elevator': SeasideHouses,
  '13-playground-kettles': PlaygroundRooms,
  '14-two-cliff-relay': TwoCliffRooms,
  '15-dome-mic-check': MicDome,
  '16-singing-booths': SingingHall,
  '17-golden-head-course': GoldenHeadCourse,
  '18-turnstile-house': TurnstileHouse,
  '19-one-way-mirror': MirrorRooms,
  '20-heavy-ball-relay': HeavyBallCourse,
});
