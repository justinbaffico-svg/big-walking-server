import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { ITEM_RADIUS, itemCarryPosition, POSES, type ItemState } from '@bigwalk/shared';
import { GEAR_MAT, HipBelt, PackBody } from '../character/Gear';
import type { Game } from '../game/Game';
import { keyBitHeights, surveyCoords } from '../puzzles/craft';
import { canvasTexture, countTileTexture, symbolTexture, poseTexture } from '../util/canvasArt';
import { drawIslandMap, toMap } from '../util/islandArt';
import { readableInk } from '../world/materials';
import { Speaker } from './Speaker';
import { Walkie } from './Walkie';

/** Gourds ("nubbins"), symbol tablets, glowing bulbs, keys and ticking timer spheres. */

const sphere = new THREE.SphereGeometry(1, 32, 22);

/** Gourd body: a smooth satin bulb with a dark charcoal spout (ref: bigwalk_jun26_01). */
const gourdBody = (() => {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const a = -Math.PI / 2 + t * Math.PI;
    const r = Math.cos(a) * 0.44 * (1 + 0.05 * Math.sin(t * Math.PI));
    pts.push(new THREE.Vector2(Math.max(0.001, r), Math.sin(a) * 0.42));
  }
  return new THREE.LatheGeometry(pts, 36);
})();
const gourdSpout = (() => {
  const pts = [
    new THREE.Vector2(0.2, 0),
    new THREE.Vector2(0.16, 0.06),
    new THREE.Vector2(0.09, 0.16),
    new THREE.Vector2(0.05, 0.3),
    new THREE.Vector2(0.065, 0.34),
    new THREE.Vector2(0.001, 0.35),
  ];
  return new THREE.LatheGeometry(pts, 24);
})();

const charcoal = new THREE.MeshStandardMaterial({
  color: '#26292e',
  roughness: 0.55,
});
const tabletEdge = new THREE.MeshStandardMaterial({
  color: '#e8e3d6',
  roughness: 0.9,
});
// BoxGeometry lays out ±X and ±Y first, then the two printed ±Z faces.
// Keep their original normals and UVs, but submit each material only once.
const tabletBody = new THREE.BoxGeometry(0.56, 0.56, 0.07);
tabletBody.clearGroups();
tabletBody.addGroup(0, 24, 0);
tabletBody.addGroup(24, 12, 1);
const tabletLoop = new THREE.TorusGeometry(0.1, 0.022, 8, 20);
const metal = new THREE.MeshStandardMaterial({
  color: '#b9bcc2',
  roughness: 0.3,
  metalness: 0.85,
});
const brass = new THREE.MeshStandardMaterial({
  color: '#d8ab3a',
  roughness: 0.3,
  metalness: 0.8,
});
const screw = new THREE.MeshStandardMaterial({
  color: '#8d8f92',
  roughness: 0.4,
  metalness: 0.6,
});

function GourdMesh({ color }: { color: string }) {
  const mat = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color,
        roughness: 0.45,
        clearcoat: 0.35,
        clearcoatRoughness: 0.5,
        sheen: 0.4,
        sheenColor: new THREE.Color(color).offsetHSL(0, 0, 0.2),
      }),
    [color],
  );
  return (
    <group>
      <mesh geometry={gourdBody} material={mat} castShadow receiveShadow />
      <mesh
        geometry={gourdSpout}
        material={charcoal}
        position={[0, 0.36, 0]}
        castShadow
      />
    </group>
  );
}

function TabletMesh({
  symbol,
  pose = false,
  count = false,
}: {
  symbol: number;
  pose?: boolean;
  count?: boolean;
}) {
  const face = useMemo(
    () =>
      readableInk(count ? countTileTexture(symbol) : pose ? poseTexture(POSES[symbol]) : symbolTexture(symbol), 0.92),
    [symbol, pose, count],
  );
  const mats = useMemo(() => [tabletEdge, face], [face]);
  return (
    <group>
      <mesh geometry={tabletLoop} material={metal} position={[0, 0.34, 0]} />
      <mesh geometry={tabletBody} material={mats} castShadow receiveShadow />
    </group>
  );
}

function BulbMesh({ color }: { color: string }) {
  const glass = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 1.3,
        roughness: 0.25,
        toneMapped: true,
      }),
    [color],
  );
  return (
    <group>
      <mesh geometry={sphere} material={glass} scale={0.24} castShadow />
      <mesh material={screw} position={[0, -0.26, 0]}>
        <cylinderGeometry args={[0.09, 0.08, 0.12, 12]} />
      </mesh>
    </group>
  );
}

const keyGeo = {
  bow: new THREE.TorusGeometry(0.1, 0.035, 10, 24),
  shaft: new THREE.BoxGeometry(0.055, 0.46, 0.045),
  tooth: new THREE.BoxGeometry(1, 1, 0.045),
};

/**
 * Chunky key blank (ref: research evidence 06). The bit is five stacked teeth; each cutter stage mills
 * its tooth down to that stage's notch depth, so the key visibly changes at every booth. Carried keys
 * stand upright in the hand, socketed keys point into the machine, loose keys lie flat.
 */
function KeyMesh({ color, stage, pose }: { color: string; stage: number; pose: () => 'held' | 'flat' | 'slot' }) {
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color, roughness: 0.32, metalness: 0.75 }), [color]);
  const cut = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(color).offsetHSL(0, -0.1, 0.18), roughness: 0.18, metalness: 0.9 }), [color]);
  const root = useRef<THREE.Group>(null!);
  const heights = keyBitHeights(stage);
  useFrame(() => {
    const p = pose();
    if (p === 'held') root.current.rotation.set(0, 0, 0), root.current.position.set(0, 0.05, 0);
    else if (p === 'slot') root.current.rotation.set(-Math.PI / 2, 0, 0), root.current.position.set(0, 0, 0.12);
    else root.current.rotation.set(-Math.PI / 2, 0, Math.PI / 2), root.current.position.set(0, -0.12, 0);
  });
  return (
    <group ref={root}>
      <mesh geometry={keyGeo.bow} material={mat} position={[0, -0.27, 0]} castShadow />
      <mesh geometry={keyGeo.shaft} material={mat} position={[0, 0.0, 0]} castShadow />
      {heights.map((h, i) => (
        <mesh
          key={i}
          geometry={keyGeo.tooth}
          material={h < 1 ? cut : mat}
          position={[0.0275 + (0.15 * h) / 2, 0.06 + i * 0.034, 0]}
          scale={[0.15 * h, 0.031, 1]}
          castShadow
        />
      ))}
      <mesh geometry={keyGeo.tooth} material={mat} position={[0.035, 0.23, 0]} scale={[0.07, 0.04, 1]} />
    </group>
  );
}

const timerFace = new THREE.MeshStandardMaterial({
  color: '#f4f1e8',
  roughness: 0.6,
});
const timerBand = new THREE.MeshStandardMaterial({
  color: '#1b1c1f',
  roughness: 0.45,
  metalness: 0.4,
});
const ledGeo = new THREE.SphereGeometry(0.028, 8, 6);
const LEDS = 12;

/**
 * Ticking timer sphere (puzzles 07, 08): saffron shell, black equator band, a clock face with a sweeping
 * hand and a ring of 12 LEDs that go dark as the fuse burns down (red and flashing near the end).
 */
function TimerMesh({
  game,
  id,
  color,
}: {
  game: Game;
  id: string;
  color: string;
}) {
  const shell = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color,
        roughness: 0.4,
        metalness: 0.15,
      }),
    [color],
  );
  const leds = useMemo(
    () =>
      Array.from(
        { length: LEDS },
        () =>
          new THREE.MeshBasicMaterial({ color: '#2a2a22', toneMapped: false }),
      ),
    [],
  );
  const hand = useRef<THREE.Group>(null!);
  const knob = useRef<THREE.Mesh>(null!);
  useFrame(({ clock }) => {
    const it = game.sim.items.get(id);
    if (!it) return;
    const lit = it.fuseEnd != null;
    const left = lit
      ? Math.max(0, it.fuseEnd! - game.sim.time)
      : (it.fuseTotal ?? 1);
    const frac = lit ? left / (it.fuseTotal || 1) : 1;
    const urgent = lit && frac < 0.3;
    const blink = urgent ? Math.sin(clock.elapsedTime * 18) > 0 : true;
    leds.forEach((m, i) => {
      const on = !lit ? i % 3 === 0 : i < Math.ceil(frac * LEDS);
      m.color.set(
        on && blink
          ? urgent
            ? '#ff2a1a'
            : lit
              ? '#ffd21a'
              : '#5b6b33'
          : '#2a2a22',
      );
    });
    hand.current.rotation.z = lit ? -(1 - frac) * Math.PI * 2 : 0;
    knob.current.position.y =
      0.31 +
      (lit ? Math.abs(Math.sin(clock.elapsedTime * Math.PI * 2)) * 0.015 : 0);
  });
  return (
    <group>
      <mesh
        geometry={sphere}
        material={shell}
        scale={0.3}
        castShadow
        receiveShadow
      />
      <mesh material={timerBand} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.3, 0.025, 8, 32]} />
      </mesh>
      <group position={[0, 0.02, 0.255]}>
        <mesh material={timerFace}>
          <circleGeometry args={[0.15, 28]} />
        </mesh>
        <group ref={hand} position={[0, 0, 0.004]}>
          <mesh material={timerBand} position={[0, 0.055, 0]}>
            <planeGeometry args={[0.018, 0.11]} />
          </mesh>
        </group>
        {leds.map((m, i) => {
          const a = (i / LEDS) * Math.PI * 2;
          return (
            <mesh
              key={i}
              geometry={ledGeo}
              material={m}
              position={[Math.sin(a) * 0.185, Math.cos(a) * 0.185, 0.0]}
            />
          );
        })}
      </group>
      <mesh ref={knob} material={MAT_RED} position={[0, 0.31, 0]}>
        <cylinderGeometry args={[0.05, 0.06, 0.07, 12]} />
      </mesh>
    </group>
  );
}
const MAT_RED = new THREE.MeshStandardMaterial({
  color: '#c8231e',
  roughness: 0.5,
});

// ------------------------------------------------------------- loose-item physics feel (pure, unit tested)

/** Round items roll without slipping; everything else tumbles in flight and settles flat. */
export const ROLLING_ITEMS: ReadonlySet<ItemState['kind']> = new Set(['heavyBall', 'gourd', 'bulb', 'timer']);
/** Round items with a weighted base (spout, screw cap, clock face) wobble back upright once they stop. */
const SELF_RIGHTING: ReadonlySet<ItemState['kind']> = new Set(['gourd', 'bulb', 'timer']);
/** A per-frame jump longer than this is a snap or teleport, not a roll (m). */
const MAX_ROLL_STEP = 1.5;
/** Seconds an impact squash takes to recover. */
export const BOUNCE_SQUASH_SECONDS = 0.18;
/** Falling faster than this (m/s) and then stopping or bouncing counts as an impact. */
const IMPACT_VY = -2;

const rollAxis = new THREE.Vector3();
const rollStep = new THREE.Quaternion();

/**
 * Rolling without slipping: a ball of `radius` displaced by (dx, dz) on the ground turns about
 * cross(UP, moveDir) by dist / radius radians. The world-space step is premultiplied onto `q`, so
 * successive rolls in different directions compose the way a real ball's would.
 */
export function stepItemRollQuaternion(q: THREE.Quaternion, dx: number, dz: number, radius: number): void {
  const dist = Math.hypot(dx, dz);
  if (!(dist > 1e-6) || !(radius > 0) || !Number.isFinite(dist)) return;
  // UP x (dx, 0, dz) / dist = (dz, 0, -dx) / dist
  rollAxis.set(dz / dist, 0, -dx / dist);
  rollStep.setFromAxisAngle(rollAxis, dist / radius);
  q.premultiply(rollStep).normalize();
}

/** Tumble state of a loose prop: local pitch / roll angles and their spin rates (rad, rad/s). */
export interface TumbleState {
  pitch: number;
  roll: number;
  vPitch: number;
  vRoll: number;
}

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * One step of a prop's tumble. While `tumbling` (airborne or skidding fast) it spins end over end at a
 * rate set by its speed; otherwise the spin dies and both angles ease back to flat (0) without a
 * full extra turn. Exact exponential decay, so long frames never overshoot.
 */
export function stepItemTumble(t: TumbleState, dt: number, tumbling: boolean, speed: number): void {
  if (!(dt > 0)) return;
  if (tumbling) {
    const target = Math.min(14, 2.4 * speed);
    const k = 1 - Math.exp(-dt * 6);
    t.vPitch += (target - t.vPitch) * k;
    t.vRoll += (target * 0.45 - t.vRoll) * k;
    t.pitch = wrapAngle(t.pitch + t.vPitch * dt);
    t.roll = wrapAngle(t.roll + t.vRoll * dt);
    return;
  }
  const k = 1 - Math.exp(-dt * 9);
  t.vPitch *= 1 - k;
  t.vRoll *= 1 - k;
  t.pitch = wrapAngle(t.pitch) * (1 - k);
  t.roll = wrapAngle(t.roll) * (1 - k);
}

/**
 * Vertical scale of a landing squash `age` seconds after an impact at `impactVy` (m/s, negative =
 * falling). Strongest at contact, recovering smoothly to 1 over BOUNCE_SQUASH_SECONDS.
 */
export function bounceSquashScale(age: number, impactVy: number): number {
  if (!(age >= 0) || age >= BOUNCE_SQUASH_SECONDS) return 1;
  const amp = Math.min(0.28, 0.06 + Math.abs(impactVy) * 0.015);
  const left = 1 - age / BOUNCE_SQUASH_SECONDS;
  return 1 - amp * left * left;
}

/** An impact: last frame it was falling fast, now it has stopped falling (landed or bounced). */
export function isItemImpact(prevVy: number, vy: number): boolean {
  return prevVy < IMPACT_VY && vy > prevVy * 0.5;
}

const baseEuler = new THREE.Euler();
const baseQuat = new THREE.Quaternion();
const tumbleEuler = new THREE.Euler(0, 0, 0, 'XZY');
const tumbleQuat = new THREE.Quaternion();

function ItemView({ game, id }: { game: Game; id: string }) {
  const ref = useRef<THREE.Group>(null!);
  const item = game.sim.items.get(id);
  const display = useRef({
    x: item?.x ?? 0,
    y: item?.y ?? 0,
    z: item?.z ?? 0,
    init: false,
  });
  // Rolling orientation, tumble angles and the last impact (all reset when the item is picked up).
  const feel = useRef({
    roll: new THREE.Quaternion(),
    tumble: { pitch: 0, roll: 0, vPitch: 0, vRoll: 0 } as TumbleState,
    prevVy: 0,
    impactAt: -10,
    impactVy: 0,
    t: 0,
  });
  useFrame((_, rawDt) => {
    const it = game.sim.items.get(id);
    if (!it || !ref.current) return;
    const dt = Math.min(rawDt, 0.1);
    const d = display.current;
    const f = feel.current;
    f.t += dt;
    const carrier = it.carriedBy
      ? game.sim.players.get(it.carriedBy)
      : undefined;
    const carry = carrier ? itemCarryPosition(it, carrier) : it;
    const px = d.x, pz = d.z, wasInit = d.init;
    // Carried items follow their carrier exactly; loose items are smoothed between snapshots.
    if (!d.init || it.carriedBy || !game.online) {
      d.x = carry.x;
      d.y = carry.y;
      d.z = carry.z;
      d.init = true;
    } else {
      const k = 1 - Math.exp(-dt * 18);
      d.x += (it.x - d.x) * k;
      d.y += (it.y - d.y) * k;
      d.z += (it.z - d.z) * k;
    }
    const loose = !it.carriedBy && !it.stowed && !it.socket;
    const round = ROLLING_ITEMS.has(it.kind);
    if (!loose) {
      f.roll.identity();
      f.tumble.pitch = f.tumble.roll = f.tumble.vPitch = f.tumble.vRoll = 0;
      f.impactAt = -10;
      f.prevVy = 0;
    } else {
      const speed = Math.hypot(it.vx, it.vy, it.vz);
      if (round) {
        const dx = d.x - px, dz = d.z - pz;
        if (wasInit && Math.hypot(dx, dz) < MAX_ROLL_STEP) stepItemRollQuaternion(f.roll, dx, dz, ITEM_RADIUS[it.kind]);
        // Weighted gourds, bulbs and timers wobble back upright once they come to rest.
        if (SELF_RIGHTING.has(it.kind) && it.resting && speed < 0.2) f.roll.slerp(IDENTITY, 1 - Math.exp(-dt * 3));
      } else stepItemTumble(f.tumble, dt, !it.resting && speed > 0.4, speed);
      if (isItemImpact(f.prevVy, it.vy)) {
        f.impactAt = f.t;
        f.impactVy = f.prevVy;
      }
      f.prevVy = it.vy;
    }
    // Stowed items ride the pack/holster: smaller, and they drop with the body when crouching or sitting.
    const stowDrop = it.stowed && carrier ? (carrier.pose === 'sit' ? -0.41 : carrier.pose === 'crouch' ? -0.52 : 0) : 0;
    ref.current.position.set(d.x, d.y + stowDrop, d.z);
    const sy = loose ? bounceSquashScale(f.t - f.impactAt, f.impactVy) : 1;
    const base = it.stowed ? 0.8 : 1;
    const sxz = base / Math.sqrt(sy);
    ref.current.scale.set(sxz, base * sy, sxz);
    baseEuler.set(
      it.kind === 'tablet' && !it.carriedBy && !it.socket && it.resting ? -0.35 : it.stowed === 'back' ? 0.18 : 0,
      carrier ? carrier.yaw + (it.kind === 'speaker' && !it.stowed ? Math.PI : 0) : it.yaw,
      it.kind === 'bulb' && !it.carriedBy ? Math.sin(it.x * 3 + it.z * 2) * 0.6 : 0,
      'XYZ', // the same Euler order the old per-axis rotation.x / .y / .z writes used
    );
    baseQuat.setFromEuler(baseEuler);
    if (loose && round) ref.current.quaternion.copy(f.roll).multiply(baseQuat);
    else if (loose) {
      tumbleEuler.set(f.tumble.pitch, 0, f.tumble.roll);
      ref.current.quaternion.copy(baseQuat).multiply(tumbleQuat.setFromEuler(tumbleEuler));
    } else ref.current.quaternion.copy(baseQuat);
    ref.current.visible = !(
      it.carriedBy === game.localId &&
      game.camera.mode === 'first' &&
      (game.camera.zoom || it.kind === 'goldenHead')
    );
  });
  if (!item) return null;
  return (
    <group ref={ref}>
      <ItemShape item={item} game={game} />
    </group>
  );
}
const IDENTITY = new THREE.Quaternion();

function ItemShape({ item, game }: { item: ItemState; game: Game }) {
  switch (item.kind) {
    case 'gourd':
      return <GourdMesh color={item.color} />;
    case 'tablet':
      return (
        <TabletMesh symbol={item.symbol ?? 0} pose={item.tileSet === 'pose'} count={item.tileSet === 'count'} />
      );
    case 'bulb':
      return <BulbMesh color={item.color} />;
    case 'keyBlank':
    case 'key':
      return (
        <>
          <KeyMesh color={item.kind === 'key' ? brightKey(item.color) : item.color} stage={item.cutStage ?? (item.kind === 'key' ? 5 : 0)} pose={() => keyPose(game, item.id)} />
          <KeyGlint game={game} id={item.id} />
        </>
      );
    case 'walkie':
      return <Walkie game={game} id={item.id} />;
    case 'map':
      return <PaperMap game={game} id={item.id} />;
    case 'compass':
      return <Compass game={game} id={item.id} />;
    case 'backpack':
      return <BackpackMesh />;
    case 'belt':
      return <BeltMesh />;
    case 'timer':
      return <TimerMesh game={game} id={item.id} color={item.color} />;
    case 'heavyBall':
      return <HeavyBallMesh />;
    case 'goldenHead':
      return <GoldenHeadMesh />;
    case 'kettle':
      return <KettleMesh color={item.color} />;
    case 'speaker':
      return <Speaker game={game} id={item.id} />;
  }
}

/** Red-and-white heavy relay ball (evidence 36): a big, dense-looking sphere with a white equator. */
const heavyBallMat = new THREE.MeshStandardMaterial({
  map: canvasTexture('heavy-ball', 256, (c) => {
    c.fillStyle = '#c92a26';
    c.fillRect(0, 0, 256, 256);
    c.fillStyle = '#f2ece2';
    c.fillRect(0, 104, 256, 48);
    c.fillStyle = 'rgba(0,0,0,0.12)';
    for (let i = 0; i < 40; i++) c.fillRect((i * 53) % 256, (i * 97) % 256, 3, 3);
  }),
  roughness: 0.42,
  metalness: 0.05,
});
function HeavyBallMesh() {
  return (
    <group scale={0.5}>
      <mesh geometry={sphere} material={heavyBallMat} castShadow receiveShadow />
    </group>
  );
}

/** The Golden Head: an oversized gold character head with a snout and two big white eyes. */
const goldMat = new THREE.MeshStandardMaterial({ color: '#e3b22c', roughness: 0.22, metalness: 0.85 });
const eyeWhite = new THREE.MeshStandardMaterial({ color: '#fbfaf5', roughness: 0.3 });
const eyePupil = new THREE.MeshStandardMaterial({ color: '#111114', roughness: 0.4 });
function GoldenHeadMesh() {
  return (
    <group>
      <mesh geometry={sphere} material={goldMat} scale={0.46} castShadow />
      <mesh material={goldMat} position={[0, -0.04, -0.46]} rotation={[Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[0.13, 0.15, 0.24, 18]} />
      </mesh>
      {[-1, 1].map((sx) => (
        <group key={sx} position={[sx * 0.3, 0.08, -0.3]} rotation={[0, sx * 0.9, 0]}>
          <mesh geometry={sphere} material={eyeWhite} scale={[0.15, 0.15, 0.06]} />
          <mesh geometry={sphere} material={eyePupil} scale={[0.06, 0.06, 0.03]} position={[0, 0, -0.05]} />
        </group>
      ))}
    </group>
  );
}

/** Blue enamel tea kettle with spout, handle and knob lid (evidence 22). */
function KettleMesh({ color }: { color: string }) {
  const enamel = useMemo(() => new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.15 }), [color]);
  return (
    <group position={[0, -0.04, 0]}>
      <mesh geometry={sphere} material={enamel} scale={[0.21, 0.17, 0.21]} castShadow receiveShadow />
      <mesh material={enamel} position={[0, -0.13, 0]}>
        <cylinderGeometry args={[0.15, 0.13, 0.06, 18]} />
      </mesh>
      <mesh material={enamel} position={[0, 0.17, 0]}>
        <cylinderGeometry args={[0.08, 0.1, 0.04, 16]} />
      </mesh>
      <mesh material={charcoal} position={[0, 0.21, 0]} geometry={sphere} scale={0.035} />
      <mesh material={enamel} position={[0, 0.02, -0.24]} rotation={[-1.0, 0, 0]}>
        <cylinderGeometry args={[0.025, 0.045, 0.18, 10]} />
      </mesh>
      <mesh material={charcoal} position={[0, 0.12, 0.14]} rotation={[0, Math.PI / 2, 0]}>
        <torusGeometry args={[0.09, 0.015, 8, 16, Math.PI]} />
      </mesh>
    </group>
  );
}

export function Items({ game, version }: { game: Game; version: number }) {
  const ids = useMemo(() => [...game.sim.items.keys()], [game, version]);
  return (
    <>
      {ids.map((id) => (
        <ItemView key={id} game={game} id={id} />
      ))}
    </>
  );
}

export { GourdMesh };


/** The fully milled key gets a brighter, polished finish of its blank's colour. */
function brightKey(color: string): string {
  return '#' + new THREE.Color(color).offsetHSL(0, 0.05, 0.08).getHexString();
}

function keyPose(game: Game, id: string): 'held' | 'flat' | 'slot' {
  const it = game.sim.items.get(id);
  if (!it || it.carriedBy) return 'held';
  return it.socket ? 'slot' : 'flat';
}

/** A loose key's soft golden ground ring: unlit, no point light and no text, so a restored key in the grass is
 * easy to spot. One tiny additive draw per key (at most one per key station exists). */
const glintGeo = new THREE.RingGeometry(0.2, 0.36, 32).rotateX(-Math.PI / 2);
function KeyGlint({ game, id }: { game: Game; id: string }) {
  const ref = useRef<THREE.Mesh>(null!);
  const mat = useMemo(() => new THREE.MeshBasicMaterial({
    color: '#ffd45a', transparent: true, opacity: 0, depthWrite: false, toneMapped: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2,
  }), []);
  useFrame(({ clock }) => {
    const it = game.sim.items.get(id);
    const loose = !!it && !it.carriedBy && !it.stowed && !it.socket;
    ref.current.visible = loose;
    if (!loose) return;
    const t = clock.elapsedTime;
    mat.opacity = 0.22 + 0.16 * Math.sin(t * 2.4);
    ref.current.scale.setScalar(1 + 0.08 * Math.sin(t * 2.4));
  });
  useEffect(() => () => mat.dispose(), [mat]);
  // The item origin is its centre: the ring sits just above the ground under it.
  return <mesh ref={ref} geometry={glintGeo} material={mat} position={[0, -0.13, 0]} visible={false} renderOrder={2} />;
}

/** Loose backpack: the same frame pack a teammate straps on, scaled to rest on its item radius. */
function BackpackMesh() {
  return (
    <group scale={0.62} position={[0, 0.12, -0.38]}>
      <PackBody />
      {[-1, 1].map((sx) => (
        <mesh key={sx} material={GEAR_MAT.webbing} position={[sx * 0.13, -0.05, 0.2]} rotation={[0, -Math.PI / 2, 0.4]}>
          <torusGeometry args={[0.2, 0.022, 6, 16, Math.PI]} />
        </mesh>
      ))}
    </group>
  );
}

/** Loose hip belt: coiled upright with its holster ring hanging off the clip. */
function BeltMesh() {
  return (
    <group scale={0.46} position={[-0.06, 0.02, 0]} rotation={[Math.PI / 2 - 0.35, 0, 0]}>
      <HipBelt />
    </group>
  );
}

const paperEdge = new THREE.MeshStandardMaterial({ color: '#e8dcb8', roughness: 0.95 });
const mapBase = new Map<number, HTMLCanvasElement>();

/**
 * Foldable paper map (research evidence 10): a tri-fold survey sheet with the four-digit grid. Loose it
 * stands folded in a zigzag; in someone's hands it unfolds flat and marks where its holder stands.
 */
function PaperMap({ game, id }: { game: Game; id: string }) {
  const size = 512;
  const canvas = useMemo(() => Object.assign(document.createElement('canvas'), { width: size, height: size }), []);
  const tex = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, [canvas]);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, side: THREE.DoubleSide }), [tex]);
  const panels = useMemo(
    () =>
      [0, 1, 2].map((i) => {
        const g = new THREE.PlaneGeometry(0.29, 0.5);
        const uv = g.attributes.uv as THREE.BufferAttribute;
        for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / 3);
        return g;
      }),
    [],
  );
  const left = useRef<THREE.Group>(null!);
  const right = useRef<THREE.Group>(null!);
  const fold = useRef(1);
  const last = useRef('');
  useFrame((_, dt) => {
    const it = game.sim.items.get(id);
    const holder = it?.carriedBy ? game.sim.players.get(it.carriedBy) : undefined;
    fold.current += ((holder ? 0 : 1) - fold.current) * Math.min(1, dt * 6);
    const a = fold.current * 1.05;
    left.current.rotation.y = a;
    right.current.rotation.y = -a;
    const where = holder ?? game.me;
    const { e, n } = where ? surveyCoords(where.x, where.z) : { e: 0, n: 0 };
    const key = holder ? `${e},${n}` : 'folded';
    if (key === last.current) return;
    last.current = key;
    let base = mapBase.get(size);
    if (!base) {
      base = Object.assign(document.createElement('canvas'), { width: size, height: size });
      const b = base.getContext('2d')!;
      b.fillStyle = '#efe4c4';
      b.fillRect(0, 0, size, size);
      drawIslandMap(b, size, [...game.sim.puzzles.values()].map((r) => r.geom.frame));
      mapBase.set(size, base);
    }
    const c = canvas.getContext('2d')!;
    c.drawImage(base, 0, 0);
    if (holder) {
      const [px, py] = toMap(holder.x, holder.z, size);
      c.fillStyle = '#d72b24';
      c.strokeStyle = '#2a1c12';
      c.lineWidth = 3;
      c.beginPath();
      c.arc(px, py, 9, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      // Ink a note of the holder's grid reference in the margin, like a surveyor would.
      c.fillStyle = 'rgba(239,228,196,0.92)';
      c.fillRect(size * 0.62, size * 0.9, size * 0.36, size * 0.08);
      c.fillStyle = '#2a1c12';
      c.font = `bold ${Math.round(size / 22)}px monospace`;
      c.textAlign = 'center';
      c.fillText(`${e}, ${n}`, size * 0.8, size * 0.955);
    }
    tex.needsUpdate = true;
  });
  return (
    <group>
      <mesh geometry={panels[1]} material={mat} castShadow />
      <group ref={left} position={[-0.145, 0, 0]}>
        <mesh geometry={panels[0]} material={mat} position={[-0.145, 0, 0]} castShadow />
      </group>
      <group ref={right} position={[0.145, 0, 0]}>
        <mesh geometry={panels[2]} material={mat} position={[0.145, 0, 0]} castShadow />
      </group>
      <mesh material={paperEdge} position={[0, -0.252, 0]}>
        <boxGeometry args={[0.29, 0.004, 0.004]} />
      </mesh>
    </group>
  );
}

/** Brass pocket compass with a painted dial and a needle that always swings to north (-Z). */
function Compass({ game, id }: { game: Game; id: string }) {
  const dial = useMemo(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#f3ecd6';
    c.fillRect(0, 0, 256, 256);
    c.translate(128, 128);
    c.strokeStyle = '#2a2318';
    for (let i = 0; i < 36; i++) {
      c.lineWidth = i % 9 === 0 ? 5 : 2;
      c.beginPath();
      c.moveTo(0, -112);
      c.lineTo(0, i % 9 === 0 ? -86 : -100);
      c.stroke();
      c.rotate((Math.PI * 2) / 36);
    }
    c.fillStyle = '#2a2318';
    c.font = 'bold 36px serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    ['N', 'E', 'S', 'W'].forEach((d, i) => {
      const a = (i * Math.PI) / 2;
      c.fillStyle = d === 'N' ? '#b8241c' : '#2a2318';
      c.fillText(d, Math.sin(a) * 64, -Math.cos(a) * 64);
    });
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
  const needle = useRef<THREE.Group>(null!);
  const tilt = useRef<THREE.Group>(null!);
  const swing = useRef({ a: 0, v: 0 });
  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const it = game.sim.items.get(id);
    if (!it) return;
    const holder = it.carriedBy ? game.sim.players.get(it.carriedBy) : undefined;
    const yaw = holder?.yaw ?? it.yaw;
    // Damped needle: a little overshoot when the holder turns.
    const s = swing.current;
    let d = -yaw - s.a;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    s.v += (d * 60 - s.v * 7) * dt;
    s.a += s.v * dt;
    needle.current.rotation.y = s.a;
    // Held compasses tip toward the holder's eye so the dial reads.
    tilt.current.rotation.x = holder ? 0.9 : 0;
  });
  return (
    <group ref={tilt} position={[0, -0.11, 0]}>
      <mesh material={brass} castShadow>
        <cylinderGeometry args={[0.14, 0.15, 0.06, 28]} />
      </mesh>
      <mesh position={[0, 0.031, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.12, 28]} />
        <meshStandardMaterial map={dial} roughness={0.6} />
      </mesh>
      <group ref={needle} position={[0, 0.04, 0]}>
        <mesh position={[0, 0, -0.05]} rotation={[-Math.PI / 2, 0, 0]}>
          <coneGeometry args={[0.018, 0.1, 4]} />
          <meshStandardMaterial color="#c8231e" roughness={0.4} />
        </mesh>
        <mesh position={[0, 0, 0.05]} rotation={[Math.PI / 2, 0, 0]}>
          <coneGeometry args={[0.018, 0.1, 4]} />
          <meshStandardMaterial color="#e8e6e0" roughness={0.4} />
        </mesh>
        <mesh material={brass}>
          <sphereGeometry args={[0.012, 8, 6]} />
        </mesh>
      </group>
      <mesh position={[0, 0.045, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.125, 28]} />
        <meshStandardMaterial color="#d8eef0" transparent opacity={0.18} roughness={0.05} />
      </mesh>
      {/* Hinged lid standing open behind the dial */}
      <group position={[0, 0.03, 0.14]} rotation={[-1.25, 0, 0]}>
        <mesh material={brass} position={[0, 0, -0.14]}>
          <cylinderGeometry args={[0.14, 0.14, 0.02, 28]} />
        </mesh>
      </group>
      <mesh material={brass} position={[0, 0, -0.16]} rotation={[0, 0, Math.PI / 2]}>
        <torusGeometry args={[0.025, 0.008, 6, 12]} />
      </mesh>
    </group>
  );
}
