/**
 * Island layout: plot anchors for the 16 puzzles, the hub, the drawbridge and the spawn beach.
 *
 * Map (top-down, -Z is north):
 *   Main island (Sectors 1 & 2) north of a sea channel at z ~ 50.
 *   Starter islet (Sector 0) south of the channel, with the lighthouse hub near the bridge.
 */

import { rotateY } from '../math/vec';

export interface ExtraPad {
  key: string;
  x: number;
  z: number;
  r: number;
  /** Fixed pad height. Defaults to the natural terrain height at the pad centre. */
  y?: number;
}

export interface PlotAnchorDef {
  id: string;
  /** Puzzle id assigned to this plot, or null for an unbuilt (tarped) plot. */
  puzzleId: string | null;
  /** Catalog number shown on the physical map board. */
  catalog: number;
  sector: 0 | 1 | 2 | 3 | 4 | 5;
  x: number;
  z: number;
  yaw: number;
  padRadius: number;
  minY?: number;
  extraPads?: ExtraPad[];
}

export const CAVE_POS = { x: 50, z: 228 };
export const CLIFF_POS = { x: 92, z: 168 };
/** Puzzle 08: monorail station A (cannon) and the far platform B across the river gorge. */
export const STATION_A = { x: -105, z: -65 };
export const STATION_B = { x: -150, z: -75 };
const FIELD_Y = 9.5;
const STATION_YAW = Math.atan2(STATION_A.x - STATION_B.x, STATION_A.z - STATION_B.z);

/** The playable net field is on the near bank. B still defines the gorge and far trail. */
export function trainField(yaw = STATION_YAW) {
  const offset = rotateY(18, -14, yaw);
  return { x: STATION_A.x + offset.x, z: STATION_A.z + offset.z };
}
/** Puzzle 09: the pose overlook on the Red Tower hill and the five granite outcrops in the valley below. */
export const OVERLOOK = { x: -28, z: -140 };
export const OUTCROPS: Array<{ x: number; z: number }> = [
  { x: -56, z: -124 },
  { x: -68, z: -134 },
  { x: -54, z: -145 },
  { x: -69, z: -155 },
  { x: -58, z: -164 },
];

/** Puzzle 12: beach house A (main island shore) and B across the channel on the islet. */
export const SEASIDE_A = { x: -72, z: 22 };
export const SEASIDE_B = { x: -72, z: 78 };
/** Puzzle 20: heavy-ball tee and the green 36 m up the hill to the west. */
export const HEAVY_TEE = { x: 124, z: -170 };
export const HEAVY_GREEN = { x: 88, z: -170 };

/** Ground kept clear of grass, trees and boulders (e.g. the heavy-ball fairway), as wide segments. */
export const CLEAR_STRIPS: Array<{ ax: number; az: number; bx: number; bz: number; halfWidth: number }> = [
  { ax: HEAVY_TEE.x + 2, az: HEAVY_TEE.z, bx: HEAVY_GREEN.x - 3, bz: HEAVY_GREEN.z, halfWidth: 4.6 },
];

export const PLOT_ANCHORS: PlotAnchorDef[] = [
  // Sector 0 — the starter islet
  { id: 'Plot_S0_A', puzzleId: '01-blue-pegboard', catalog: 1, sector: 0, x: -62, z: 120, yaw: 0.35, padRadius: 12 },
  { id: 'Plot_S0_B', puzzleId: '02-green-stilted-switches', catalog: 2, sector: 0, x: 60, z: 108, yaw: Math.PI, padRadius: 14 },
  { id: 'Plot_S0_C', puzzleId: '03-yellow-crane-stack', catalog: 3, sector: 0, x: -50, z: 182, yaw: 0.25, padRadius: 11 },
  {
    id: 'Plot_S0_D',
    puzzleId: '04-cave-telescope-box',
    catalog: 4,
    sector: 0,
    x: CLIFF_POS.x,
    z: CLIFF_POS.z,
    yaw: Math.atan2(-(CAVE_POS.x - CLIFF_POS.x), -(CAVE_POS.z - CLIFF_POS.z)),
    padRadius: 7,
    extraPads: [{ key: 'cave', x: CAVE_POS.x, z: CAVE_POS.z, r: 8, y: 1.1 }],
  },
  // Sector 1 — the Red Tower coast
  { id: 'Plot_S1_A', puzzleId: '05-gourd-hoop-dunk', catalog: 5, sector: 1, x: -38, z: -12, yaw: 0.78, padRadius: 12 },
  { id: 'Plot_S1_B', puzzleId: '06-checkerboard-button-room', catalog: 6, sector: 1, x: 60, z: -25, yaw: -1.1, padRadius: 10 },
  { id: 'Plot_S1_C', puzzleId: '07-yellow-maze-handoff', catalog: 7, sector: 1, x: 120, z: -80, yaw: -1.2, padRadius: 13 },
  {
    id: 'Plot_S1_D',
    puzzleId: '08-train-cannon-catch',
    catalog: 8,
    sector: 1,
    x: STATION_A.x,
    z: STATION_A.z,
    yaw: STATION_YAW,
    padRadius: 9,
    extraPads: [
      { key: 'far', ...STATION_B, r: 7.5 },
      { key: 'field', ...trainField(), r: 7.5, y: FIELD_Y },
    ],
  },
  // The pose overlook sits on the Red Tower hill's west flank, looking down over the bush valley.
  {
    id: 'Plot_S1_E',
    puzzleId: '09-mountain-pose-telescopes',
    catalog: 9,
    sector: 1,
    x: OVERLOOK.x,
    z: OVERLOOK.z,
    yaw: Math.PI / 2,
    padRadius: 8,
    extraPads: OUTCROPS.map((o, k) => ({ key: `rock${k}`, x: o.x, z: o.z, r: 5 })),
  },
  { id:'GreenGlass',puzzleId:'06-green-glass-triangles',catalog:6,sector:1,x:83,z:-48,yaw:0,padRadius:11 },
  // Sector 2+ — authentic puzzles from the research encyclopedia (Green, Blue, Yellow and Black routes).
  // Local +Z faces the arriving crew.
  { id: 'Plot_S2_A', puzzleId: '10-orange-barn', catalog: 10, sector: 2, x: 165, z: -62, yaw: -1.65, padRadius: 11 },
  { id: 'Plot_S2_B', puzzleId: '11-blue-signal', catalog: 11, sector: 2, x: 150, z: -122, yaw: -1.36, padRadius: 13 },
  // Two beach houses facing each other across the sea channel: A on the main island, B on the islet.
  {
    id: 'Plot_S2_C',
    puzzleId: '12-seaside-elevator',
    catalog: 12,
    sector: 2,
    x: SEASIDE_A.x,
    z: SEASIDE_A.z,
    yaw: 0,
    padRadius: 8,
    extraPads: [{ key: 'b', x: SEASIDE_B.x, z: SEASIDE_B.z, r: 8 }],
  },
  { id: 'Plot_S2_D', puzzleId: '13-playground-kettles', catalog: 13, sector: 2, x: 90, z: -205, yaw: -0.5, padRadius: 12 },
  { id: 'Plot_S2_E', puzzleId: '14-two-cliff-relay', catalog: 14, sector: 4, x: -95, z: -205, yaw: 0.4, padRadius: 21 },
  { id: 'Plot_S2_F', puzzleId: '15-dome-mic-check', catalog: 15, sector: 4, x: -165, z: -115, yaw: 1.46, padRadius: 11 },
  { id: 'Plot_S2_G', puzzleId: '16-singing-booths', catalog: 16, sector: 4, x: 10, z: -222, yaw: 0, padRadius: 11 },
  { id: 'Plot_S3_A', puzzleId: '17-golden-head-course', catalog: 17, sector: 3, x: 40, z: -62, yaw: 0, padRadius: 13 },
  { id: 'Plot_S3_B', puzzleId: '18-turnstile-house', catalog: 18, sector: 3, x: -58, z: -82, yaw: 0.74, padRadius: 9 },
  { id: 'Plot_BT_A', puzzleId: '19-one-way-mirror', catalog: 19, sector: 5, x: 96, z: -118, yaw: 0, padRadius: 9 },
  // Heavy ball relay: the tee sits at the foot of the Red Tower hill's east flank, the green 36 m uphill.
  {
    id: 'Plot_S1_F',
    puzzleId: '20-heavy-ball-relay',
    catalog: 20,
    sector: 1,
    x: HEAVY_TEE.x,
    z: HEAVY_TEE.z,
    yaw: Math.PI / 2,
    padRadius: 4.5,
    extraPads: [{ key: 'green', x: HEAVY_GREEN.x, z: HEAVY_GREEN.z, r: 4.5 }],
  },
];

/** Lighthouse hub: gourd receiver, key-cutter, map board, campfire. */
export const HUB_ANCHOR: PlotAnchorDef = {
  id: 'Hub',
  puzzleId: 'hub',
  catalog: 0,
  sector: 0,
  x: 0,
  z: 98,
  yaw: 0,
  padRadius: 16,
  minY: 3,
};

/** The Red Tower: five crimson receiver pots for Sector 1's red gourds. */
export const RED_TOWER_ANCHOR: PlotAnchorDef = {
  extraPads: [{key:'map',x:20,z:-98,r:9},{key:'kiosk',x:-14,z:-107,r:5}],
  id: 'RedTower',
  puzzleId: 'red-tower',
  catalog: 0,
  sector: 1,
  x: 0,
  z: -112,
  yaw: 0,
  padRadius: 11,
};

/** Glean HQ campus on the main island, facing the walk in from the drawbridge. */
export const GLEAN_HQ_ANCHOR: PlotAnchorDef = {
  id: 'GleanHQ',
  puzzleId: 'glean-hq',
  catalog: 0,
  sector: 1,
  x: -80,
  z: -22,
  yaw: 1.34,
  padRadius: 16,
};

/** Non-plot anchors (hub, towers, HQ) that still get a flattened pad. */
export const LANDMARK_ANCHORS: PlotAnchorDef[] = [HUB_ANCHOR, RED_TOWER_ANCHOR, GLEAN_HQ_ANCHOR];

export type MonumentKind = 'taj' | 'gopuram' | 'gate' | 'hawa' | 'chhatri';

/** Indian landmarks dotted round the archipelago (scenery with collision; local +Z faces the visitor). */
export interface MonumentDef {
  id: string;
  kind: MonumentKind;
  x: number;
  z: number;
  yaw: number;
  padRadius: number;
  /** Extra flattened pads (e.g. the Taj's reflecting pool), world coords. */
  extraPads?: ExtraPad[];
}

const GATE_TRAIL = { x: 2.25, z: 155 };

export const MONUMENTS: MonumentDef[] = [
  // The Taj Mahal, across the bush valley from the pose overlook, its pool pointing back at the Red Tower hill.
  { id: 'taj', kind: 'taj', x: -118, z: -150, yaw: Math.PI / 2, padRadius: 16, extraPads: [{ key: 'pool', x: -97, z: -150, r: 9 }] },
  // A Dravidian gopuram gateway temple just along the spawn beach.
  { id: 'gopuram', kind: 'gopuram', x: 40, z: 202, yaw: Math.atan2(-40, 12), padRadius: 9 },
  // An India Gate arch the starter trail walks straight through.
  { id: 'gate', kind: 'gate', x: GATE_TRAIL.x, z: GATE_TRAIL.z, yaw: Math.atan2(6, 40), padRadius: 5 },
  // Hawa Mahal's pink honeycomb facade on the islet's west side.
  { id: 'hawa', kind: 'hawa', x: -88, z: 154, yaw: Math.atan2(0.96, -0.29), padRadius: 10 },
  // Little domed chhatri pavilions at viewpoints.
  { id: 'chhatri-islet', kind: 'chhatri', x: 24, z: 146, yaw: 0.4, padRadius: 4 },
  { id: 'chhatri-east', kind: 'chhatri', x: 88, z: -44, yaw: -0.8, padRadius: 4 },
  { id: 'chhatri-hill', kind: 'chhatri', x: -8, z: -56, yaw: 0.2, padRadius: 4 },
];

/** Glean billboards along the trails (face local +Z toward the trail). */
export interface BillboardDef {
  x: number;
  z: number;
  /** Point the board faces. */
  faceX: number;
  faceZ: number;
  slogan: number;
}

export const BILLBOARDS: BillboardDef[] = [
  { x: 15, z: 198, faceX: 4, faceZ: 192, slogan: 0 },
  { x: -10, z: 126, faceX: 0, faceZ: 124, slogan: 1 },
  { x: -10, z: 77, faceX: 0, faceZ: 86, slogan: 2 },
  { x: 12, z: 21, faceX: 0, faceZ: 30, slogan: 3 },
  { x: 33, z: 1, faceX: 26, faceZ: -9, slogan: 4 },
  // Moved west of the Red Tower gear kiosk (its pad and counter sat on this billboard's post).
  { x: -21, z: -103, faceX: -5, faceZ: -98, slogan: 5 },
  { x: 99, z: -42, faceX: 90, faceZ: -48, slogan: 6 },
  { x: -58, z: -45, faceX: -62, faceZ: -32, slogan: 7 },
  { x: -32, z: 2, faceX: -22, faceZ: 6, slogan: 8 },
];

/** Drawbridge across the channel between the starter islet and the main island. */
export const BRIDGE = {
  x: 0,
  southZ: 70,
  northZ: 30,
  deckY: 2.6,
  halfWidth: 2.4,
};

export const SPAWN = { x: 0, z: 214, yaw: 0 };

/** Two pairs of radios flank the trail. The four starting lines run past
 * the ends of the counters, so a walker can continue forward unimpeded. */
export const RADIO_STAND = {
  centers: [SPAWN.x - 3, SPAWN.x + 3], z: SPAWN.z - 2.01,
  halfWidth: 0.97, halfDepth: 0.38, counter: 1.24, top: 2.52,
  slots: [-0.55, 0.55], lip: 0.08,
} as const;
export const BEACH_LANES = [-1.5, 1.5, -4.5, 4.5].map(offset => SPAWN.x + offset);

/** Dirt trails drawn on the terrain (and kept free of trees/rocks). Polyline points in XZ. */
export const TRAILS: Array<Array<[number, number]>> = [
  [[SPAWN.x, SPAWN.z + 8], [0, 192], [6, 180], [0, 140], [HUB_ANCHOR.x, HUB_ANCHOR.z]],
  [[0, 112], [-30, 118], [-62, 120]],
  [[0, 108], [10, 105], [36, 104], [60, 108]],
  [[3, 160], [0, 160], [-24, 176], [-50, 182]],
  [[6, 170], [50, 160], [80, 165], [CLIFF_POS.x, CLIFF_POS.z]],
  [[CLIFF_POS.x, CLIFF_POS.z], [76, 196], [CAVE_POS.x + 3, CAVE_POS.z - 12]],
  [[HUB_ANCHOR.x, HUB_ANCHOR.z], [0, BRIDGE.southZ + 2]],
  [[0, BRIDGE.northZ - 2], [-12, 10], [-38, -12]],
  [[-12, 10], [30, -10], [60, -25]],
  // Continue through the trees from the bridge fork to the Red Tower trail.
  [[-12, 10], [-14, -4], [-19, -15], [-17, -28], [-20, -40], [-20, -92]],
  [[60, -25], [92, -48], [112, -76]],
  [[-38, -12], [-72, -40], [STATION_A.x, STATION_A.z]],
  [[STATION_A.x, STATION_A.z], [-107, -97], [-122, -124], [-142, -112], [STATION_B.x, STATION_B.z]],
  [[-20, -70], [-6, -96], [RED_TOWER_ANCHOR.x, RED_TOWER_ANCHOR.z]],
  [[RED_TOWER_ANCHOR.x, RED_TOWER_ANCHOR.z], [-14, -132], [OVERLOOK.x, OVERLOOK.z]],
  [[-38, -12], [-56, -16], [GLEAN_HQ_ANCHOR.x, GLEAN_HQ_ANCHOR.z]],
];

/**
 * Graded footpaths, cut and filled into the ground where a trail would otherwise cross natural ground
 * too steep to walk up (physics MAX_WALK_SLOPE). Each runs straight from A to B at a constant grade
 * (all ≤ 35°) between the heights the ground had at its ends, then blends back into the hillside.
 */
export interface GradedPath {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfWidth?: number;
  /** Start height when A abuts built footing (a platform's edge): the ground behind A rises to meet it. */
  ya?: number;
  /** Likewise at B. */
  yb?: number;
  /** Widest bank allowed for a cut (default: scaled to the cut's depth, up to 12 m). */
  maxBank?: number;
}

export const GRADED_PATHS: GradedPath[] = [
  // The west shoulder of the beach was too steep for two of the four arrivals.
  // Give them a level cross-slope through the rise, with the worn trail down its centre.
  { ax: 0, az: 208, bx: 0, bz: 190, halfWidth: 2.8 },
  // Hub plaza rim down to the drawbridge's south landing, wide enough for the key-cutter chain beside the trail.
  { ax: 2.5, az: 90, bx: 1.5, bz: 70.5, halfWidth: 6 },
  // Drawbridge north landing up onto the main-island plateau.
  { ax: -1, az: 26, bx: -13.4, bz: 8 },
  // West approach onto the Puzzle 04 overlook headland, across the cut below the cliff.
  { ax: 50, az: 160, bx: 84, bz: 166 },
  // Cliff path from the overlook pad's edge down to the sea-cave beach.
  { ax: 89.3, az: 172.8, bx: 70.4, bz: 203.2 },
  // Puzzle 08 chaser's return: from the downrange ledge's north end up the gorge wall to the station.
  // Starts flush with the platform's north step (field frame y 9.5 + 0.3).
  // Its uphill side is the gorge wall below the station, which stays a wall (maxBank keeps the station pad intact).
  { ax: -116.1, az: -78.4, bx: -113.2, bz: -64.5, ya: FIELD_Y + 0.3, maxBank: 4 },
  // Causeway over the tapered end of the Puzzle 08 gorge.
  // Starts beyond the downrange platform's east step so its fill never buries it.
  { ax: -107.5, az: -96, bx: -117, bz: -113, halfWidth: 4 },
  // Red Tower hill: up from the north trail, and down toward the Puzzle 09 overlook.
  { ax: -11, az: -86, bx: -4, bz: -102 },
  { ax: -11, az: -128, bx: -21, bz: -136 },
  // Heavy-ball fairway: an even run-up across the full width onto the green's raised pad.
  { ax: 106, az: -170, bx: 90.5, bz: -170, halfWidth: 4.5 },
  // Red Tower key run: from the stair foot down to the key-cutter row, then along the row up to the Map Room.
  { ax: 0.6, az: -101, bx: 9.5, bz: -87.5, maxBank: 6 },
  // Ends flush with the first of the built Map Room stairs (25.6 m), which climb south to the door.
  { ax: 8.5, az: -86.6, bx: 18.3, bz: -86.2, yb: 25.6 },
  // Level the landing across the full width of the stairs. Without this apron the hillside
  // cuts through the lower steps and drops away beside the last key return.
  { ax: 18, az: -86.5, bx: 21.6, bz: -86.5, ya: 25.6, yb: 25.6, halfWidth: 2.4, maxBank: 4 },
];
