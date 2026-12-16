import type { PuzzlePlugin } from '../puzzle-api';
import { bluePegboard } from './01-blue-pegboard';
import { greenStiltedSwitches } from './02-green-stilted-switches';
import { yellowCraneStack } from './03-yellow-crane-stack';
import { caveTelescopeBox } from './04-cave-telescope-box';
import { gourdHoopDunk } from './05-gourd-hoop-dunk';
import { checkerboardButtonRoom } from './06-checkerboard-button-room';
import { triangleRoom } from './06-green-glass-triangles';
import { yellowMazeHandoff } from './07-yellow-maze-handoff';
import { trainCannonCatch } from './08-train-cannon-catch';
import { mountainPoseTelescopes } from './09-mountain-pose-telescopes';
import { gleanHq } from './glean-hq';
import { hub } from './hub';
import { redTower } from './red-tower';
import { oneWayMirror } from './19-one-way-mirror';
import { turnstileHouse } from './18-turnstile-house';
import { orangeBarn } from './10-orange-barn';
import { blueSignal } from './11-blue-signal';
import { seasideElevator } from './12-seaside-elevator';
import { playgroundKettles } from './13-playground-kettles';
import { twoCliffRelay } from './14-two-cliff-relay';
import { domeMicCheck } from './15-dome-mic-check';
import { singingBooths } from './16-singing-booths';
import { goldenHeadCourse } from './17-golden-head-course';
import { heavyBallRelay } from './20-heavy-ball-relay';

/** Every enabled puzzle. Add one line here to drop a new puzzle onto its plot anchor. */
export const PUZZLES: PuzzlePlugin[] = [hub, bluePegboard, greenStiltedSwitches, yellowCraneStack, caveTelescopeBox, gourdHoopDunk, checkerboardButtonRoom, triangleRoom, yellowMazeHandoff, trainCannonCatch, mountainPoseTelescopes, redTower, gleanHq, orangeBarn, blueSignal, seasideElevator, playgroundKettles, twoCliffRelay, domeMicCheck, singingBooths, goldenHeadCourse, turnstileHouse, oneWayMirror, heavyBallRelay];

export function getPuzzle(id: string): PuzzlePlugin {
  const p = PUZZLES.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown puzzle ${id}`);
  return p;
}
