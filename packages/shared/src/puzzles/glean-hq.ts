import { yawToward } from '../math/vec';
import { definePuzzle, type Interactable } from '../puzzle-api';
import { localFrame } from '../sim/frame';
import type { AnchorFrame } from '../world/terrain';

/**
 * Glean HQ — the corporate campus on the main island. Not a puzzle: a glassy indigo-and-white office
 * with a rooftop sign, a plaza with a fountain, a chai stall and an "Ask Glean" kiosk, and a crowd of
 * Glean salespeople, engineers and visiting customers wandering about. Walk up and talk to them (the
 * line appears in the HUD dialogue box, never as floating 3D text). Several of them drop real hints
 * for the island's puzzles.
 */

export type NpcRole = 'sales' | 'engineer' | 'customer';

export interface NpcLook {
  head: string;
  thorax: string;
  pelvis: string;
  arms: string;
  legs: string;
  hat?: 'none' | 'bun' | 'cone' | 'turban' | 'cap';
  hatColor?: string;
  tie?: string;
  badge?: boolean;
  laptop?: boolean;
  bag?: string;
  dupatta?: string;
}

export interface NpcDef {
  name: string;
  role: NpcRole;
  look: NpcLook;
  /** Closed loop in HQ-local coordinates (one point = stands still). */
  route: Array<[number, number]>;
  speed: number;
  lines: string[];
}

export const GLEAN_BLUE = '#3d4ef2';

export const ROLE_TITLE: Record<NpcRole, string> = {
  sales: 'Glean Sales',
  engineer: 'Glean Engineering',
  customer: 'Glean Customer',
};

const SUIT = { pelvis: '#1d2440', legs: '#1d2440', arms: '#1d2440' };

export const NPCS: NpcDef[] = [
  {
    name: 'Priya',
    role: 'sales',
    look: { head: '#8a4b2c', thorax: '#f4f1ea', ...SUIT, hat: 'bun', hatColor: '#1a1210', tie: GLEAN_BLUE, badge: true },
    route: [[-3, 0.5], [-1.6, 1.4]],
    speed: 0.35,
    lines: [
      'Namaste! Welcome to Glean HQ. Have you heard about Glean? It finds that one doc you swore was in a chat thread.',
      'Lost a gourd? With Glean you just ask "where is the red gourd?" and it tells you. Well. In theory.',
      'I can get your crew a demo before the drawbridge even finishes lowering.',
      'Every Enterprise plan comes with complimentary masala chai. Legally I have to say "while stocks last".',
      'Tip from the field: in the checkerboard room, build your shoulder stack BEFORE you thump the plunger. The high switches show up from wave two.',
    ],
  },
  {
    name: 'Arjun',
    role: 'sales',
    look: { head: '#6b3a22', thorax: '#e9edf7', ...SUIT, hat: 'none', tie: '#d92b2b', badge: true },
    route: [[3.5, 1], [5, 2.5]],
    speed: 0.3,
    lines: [
      'Arjun, Glean. Quick question: how much time does your team spend searching for things? Ballpark. Gourds included.',
      'Our connectors reach everywhere. Docs, tickets, chat... we are in talks with the lighthouse.',
      'Between us? The Taj Mahal is a reference customer. Do not quote me.',
      'The monorail crew keep firing the cannon blind. The catchers should radio back long or short, then crank the elevation wheel one notch at a time.',
    ],
  },
  {
    name: 'Meera',
    role: 'sales',
    look: { head: '#9a5a36', thorax: GLEAN_BLUE, pelvis: '#f2efe8', legs: '#f2efe8', arms: GLEAN_BLUE, hat: 'bun', hatColor: '#2a1b14', badge: true, dupatta: '#f2c318' },
    route: [[5.6, 5.4]],
    speed: 0,
    lines: [
      'Try the kiosk! It cycles through island tips about gourds, the bridge, climbing, and more.',
      'I run solutions engineering for the archipelago. Mostly that means explaining the drawbridge.',
      'Glean Assistant drafted my whole quarterly review. It added a section on shoulder-stacking. Accurate, honestly.',
    ],
  },
  {
    name: 'Rohan',
    role: 'engineer',
    look: { head: '#7c4426', thorax: '#2f3138', pelvis: '#4b6a8f', legs: '#4b6a8f', arms: '#2f3138', hat: 'cap', hatColor: GLEAN_BLUE, laptop: true, badge: true },
    route: [[-5.5, -1], [-8.2, 2.6], [-4.5, 5.2], [-2.2, 2.2]],
    speed: 1.1,
    lines: [
      'Can not talk long, I am re-indexing the whole archipelago. The Taj Mahal has surprisingly clean metadata.',
      'We shipped a search ranking update. The yellow labyrinth now ranks "left at the next corner" above "wait, which left?"',
      'In the maze, the two catwalk plates are wired to the gates differently every time. Have your spotter test both before anyone grabs the timer.',
      'Standup is at the chhatri on the hill. Bring your own chai.',
    ],
  },
  {
    name: 'Ananya',
    role: 'engineer',
    look: { head: '#5c3320', thorax: '#c8e0d0', pelvis: '#2a2c30', legs: '#2a2c30', arms: '#c8e0d0', hat: 'bun', hatColor: '#100c0a', laptop: true, badge: true },
    route: [[9, -1], [10, 6], [4, 9.5], [2, 2.5]],
    speed: 1.0,
    lines: [
      'I am building permissions-aware search for walkie-talkie channels. Channel 3 is very gossipy.',
      'The mountain scopes? The cabinet only opens while someone stands on the plate. Classic access control.',
      'Our eval set is just 5,000 people asking where the key-cutter is.',
      'If you are stuck on the outcrops: arms up means use Stack Brace, three fingers means use Signal 3, and yes, sitting counts as a pose.',
    ],
  },
  {
    name: 'Dev',
    role: 'engineer',
    look: { head: '#83492a', thorax: '#f2c318', pelvis: '#3a3f47', legs: '#3a3f47', arms: '#f2c318', hat: 'turban', hatColor: '#c8231e', laptop: true },
    route: [[-4, 10.6]],
    speed: 0,
    lines: [
      'Working from the plaza today. The Wi-Fi is weaker but the fountain is very motivating.',
      'I named my test cluster after the Hawa Mahal. Nine hundred windows, one of them is always open.',
      'Pro tip: the gourd pips in your corner turn the colour of the gourd you earned. Very important feature. Took a sprint.',
    ],
  },
  {
    name: 'Mr. Kapoor',
    role: 'customer',
    look: { head: '#8b5a3c', thorax: '#e6dccb', pelvis: '#6b5236', legs: '#6b5236', arms: '#e6dccb', hat: 'none', bag: '#3a2a1c' },
    route: circle(0, 6, 3.4, 8),
    speed: 0.7,
    lines: [
      'I came for the demo. I stayed for the samosas.',
      'My team found our entire roadmap in 0.4 seconds. I cried a little. Then I found last year\'s roadmap and cried more.',
      'Is the lighthouse on the free trial too? It keeps sweeping me with that beam.',
    ],
  },
  {
    name: 'Lakshmi',
    role: 'customer',
    look: { head: '#6e3d24', thorax: '#c2185b', pelvis: '#f2c318', legs: '#f2c318', arms: '#c2185b', hat: 'bun', hatColor: '#1a1210', bag: '#f2efe8', dupatta: '#2ea836' },
    route: circle(0, 6, 4.4, 10).reverse(),
    speed: 0.8,
    lines: [
      'We rolled Glean out to the whole Hawa Mahal office. Now everyone knows which window is theirs.',
      'The salespeople are very persistent. One followed me onto the monorail.',
      'Five red gourds got me a blank key. Five cutters later I could finally unlock the Map Room. I took the stairs twice.',
    ],
  },
  {
    name: 'Vikram',
    role: 'customer',
    look: { head: '#9b6240', thorax: '#2e6b8f', pelvis: '#d9c9a8', legs: '#d9c9a8', arms: '#2e6b8f', hat: 'cap', hatColor: '#f2efe8', bag: '#c8231e' },
    route: [[-10, 9], [-6.5, 12.5], [-1.5, 13], [-7, 7]],
    speed: 0.9,
    lines: [
      'I am here for a "quick sync". That was three hours ago.',
      'Fun fact: the India Gate on the starter trail is exactly wide enough for a shoulder stack. I measured.',
      'I asked the kiosk for the meaning of life. It returned 42 results, all of them about gourds.',
    ],
  },
];

/** Canned results for the "Ask Glean" kiosk in the plaza. */
export const KIOSK_RESULTS = [
  'Any 5 red gourds power Red Tower. Try the hoop, maze or singing booths. Take the blank down the stairs, use all 5 cutters, then unlock the Map Room.',
  'Take 4 green gourds to the lighthouse. A teammate holds each button while you fill its pot. Run the blank through all 5 cutters to unlock the drawbridge.',
  'Top result: "Who has the Q3 deck?" — Arjun, Glean Sales. He would also like to schedule a call.',
  'Top result: "Best chai on the island" — the plaza stall, 4.9 stars, 312 reviews, 311 from Priya.',
  'Top result: "How do I climb onto a friend?" — ask them to use Stack Brace, then use Jump next to them.',
  'Top result: "Is the Taj Mahal open?" — yes, and the ramp up the plinth faces the reflecting pool.',
];

function circle(cx: number, cz: number, r: number, n: number): Array<[number, number]> {
  return Array.from({ length: n }, (_, i) => [cx + Math.cos((i / n) * Math.PI * 2) * r, cz + Math.sin((i / n) * Math.PI * 2) * r] as [number, number]);
}

export const HQ = { hx: 11, hz: 5, z: -8, height: 9, fountain: { x: 0, z: 6, r: 1.8 }, chai: { x: -8.5, z: 4.5 }, kiosk: { x: 7, z: 4.2 } };

export interface TalkLine {
  /** NPC index, or -1 for the kiosk. */
  npc: number;
  text: string;
  by: string;
  at: number;
}

export interface GleanHqState {
  routeT: number[];
  pausedUntil: number[];
  faceYaw: number[];
  lineIdx: number[];
  kioskIdx: number;
  /** One recent line per player so overlapping conversations do not replace each other. */
  talks?: Record<string, TalkLine>;
  /** Last line globally, retained for older clients and renderers. */
  talk: TalkLine | null;
}

const ID = 'glean-hq';
const TALK_SECONDS = 9;

function rememberTalk(state: GleanHqState, line: TalkLine): void {
  state.talk = line;
  (state.talks ??= {})[line.by] = line;
}

function routeLength(route: Array<[number, number]>): number {
  let len = 0;
  for (let i = 0; i < route.length; i++) {
    const [ax, az] = route[i];
    const [bx, bz] = route[(i + 1) % route.length];
    len += Math.hypot(bx - ax, bz - az);
  }
  return len;
}

/** Where an NPC is (world coords) and which way it walks, given its distance travelled along the loop. */
export function npcPose(frame: AnchorFrame, k: number, distance: number): { x: number; y: number; z: number; yaw: number; moving: boolean } {
  const L = localFrame(frame);
  const npc = NPCS[k];
  const route = npc.route;
  if (route.length === 1 || npc.speed === 0) {
    const p = L.p(route[0][0], 0, route[0][1]);
    return { ...p, yaw: L.yaw(0), moving: false };
  }
  const total = routeLength(route);
  let d = ((distance % total) + total) % total;
  for (let i = 0; i < route.length; i++) {
    const [ax, az] = route[i];
    const [bx, bz] = route[(i + 1) % route.length];
    const seg = Math.hypot(bx - ax, bz - az);
    if (d <= seg || i === route.length - 1) {
      const t = seg > 0 ? Math.min(1, d / seg) : 0;
      const p = L.p(ax + (bx - ax) * t, 0, az + (bz - az) * t);
      const a = L.p(ax, 0, az);
      const b = L.p(bx, 0, bz);
      return { ...p, yaw: yawToward(b.x - a.x, b.z - a.z), moving: true };
    }
    d -= seg;
  }
  const p = L.p(route[0][0], 0, route[0][1]);
  return { ...p, yaw: 0, moving: false };
}

export const gleanHq = definePuzzle<GleanHqState>({
  id: ID,
  title: 'Glean HQ',
  catalog: 0,
  anchorId: 'GleanHQ',
  rewardColor: GLEAN_BLUE,
  minPlayers: 1,
  idealPlayers: 1,
  rewardless: true,

  build(frame) {
    const L = localFrame(frame);
    const interactables: Interactable[] = NPCS.map((n, k) => ({
      id: `hq:npc:${k}`,
      kind: 'talk',
      verb: `Talk to ${n.name} (${ROLE_TITLE[n.role]})`,
      reach: 0.6,
      ...L.p(n.route[0][0], 1.7, n.route[0][1]),
    }));
    interactables.push({ id: 'hq:kiosk', kind: 'button', verb: 'Browse island tips', reach: 0.3, ...L.p(HQ.kiosk.x, 1.3, HQ.kiosk.z) });
    return {
      frame,
      interactables,
      solids: [
        L.box(0, HQ.z, HQ.hx, HQ.hz, -0.5, HQ.height),
        L.cyl(HQ.fountain.x, HQ.fountain.z, HQ.fountain.r, -0.2, 0.7),
        L.box(HQ.chai.x, HQ.chai.z, 1.6, 0.9, -0.2, 1.1),
        L.box(HQ.kiosk.x, HQ.kiosk.z, 0.45, 0.35, -0.2, 1.25),
      ],
      spawns: [L.p(-2, 0, 15), L.p(0, 0, 15.5), L.p(2, 0, 15), L.p(4, 0, 15.5)],
      dispense: L.p(0, 1, 0),
      points: {
        entrance: L.p(0, 0, HQ.z + HQ.hz + 0.2),
        sign: L.p(0, HQ.height + 1.6, HQ.z + HQ.hz),
        fountain: L.p(HQ.fountain.x, 0, HQ.fountain.z),
      },
    };
  },

  createState(ctx) {
    return {
      routeT: NPCS.map(() => ctx.rand() * 20),
      pausedUntil: NPCS.map(() => -1),
      faceYaw: NPCS.map(() => 0),
      lineIdx: NPCS.map(() => 0),
      kioskIdx: 0,
      talks: {},
      talk: null,
    };
  },

  interact(state, ev, ctx) {
    const id = ev.target.id;
    if (id === 'hq:kiosk') {
      rememberTalk(state, { npc: -1, text: KIOSK_RESULTS[state.kioskIdx % KIOSK_RESULTS.length], by: ev.player.id, at: ctx.time });
      state.kioskIdx++;
      ctx.sfx('press', ev.target);
      ctx.sfx('chime', ev.target);
      return true;
    }
    if (!id.startsWith('hq:npc:')) return false;
    const k = Number(id.split(':')[2]);
    const npc = NPCS[k];
    rememberTalk(state, { npc: k, text: npc.lines[state.lineIdx[k] % npc.lines.length], by: ev.player.id, at: ctx.time });
    state.lineIdx[k]++;
    state.pausedUntil[k] = ctx.time + 7;
    state.faceYaw[k] = yawToward(ev.player.x - ev.target.x, ev.player.z - ev.target.z);
    ctx.sfx('chatter', ev.target);
    return true;
  },

  tick(state, ctx) {
    const active = new Set(ctx.players.map((p) => p.id));
    for (const [id, line] of Object.entries(state.talks ?? {})) {
      if (!active.has(id) || ctx.time - line.at > TALK_SECONDS) delete state.talks![id];
    }
    if (state.talk && (!active.has(state.talk.by) || ctx.time - state.talk.at > TALK_SECONDS)) state.talk = null;
    NPCS.forEach((n, k) => {
      if (ctx.time >= state.pausedUntil[k]) state.routeT[k] += n.speed * ctx.dt;
    });
  },

  syncGeometry(state, geom) {
    NPCS.forEach((_, k) => {
      const it = geom.interactables[k];
      const p = npcPose(geom.frame, k, state.routeT[k]);
      it.x = p.x;
      it.z = p.z;
    });
  },

  isSolved: () => false,

  bots() {
    return [];
  },
});
