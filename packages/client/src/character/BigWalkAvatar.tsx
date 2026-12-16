import { useFrame } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { PALETTES, aimVector, itemCarryPosition, type ArmPose, type NpcLook, type PlayerState } from '@bigwalk/shared';
import { cullState, type CullState } from '../core/detailCull';
import type { Game } from '../game/Game';
import { HoseGeometry } from './HoseGeometry';
import { PlayerStackManager } from './PlayerStackManager';
import { laserHit } from './laser';
import { CARRY_GRIP, nearerHand } from './handPoses';
import { HipBelt, PackBody, PackStraps } from './Gear';

/**
 * The Big Walk character (VISUAL_AND_MOTION_BIBLE.md §3): pelvis + thorax + head spheres, a snout and
 * two big side eyes, curved rubber-hose arms and legs with ball hands and bean shoes, khaki belt with
 * a utility belt and a backpack frame. Fully procedural animation, no skeletons.
 */

const UP = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

const toy = (color: string) => new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.04 });

const sphere = new THREE.SphereGeometry(1, 28, 20);
const eyeWhite = new THREE.CircleGeometry(0.13, 28);
const pupil = new THREE.CircleGeometry(0.075, 24);
const chevronBar = new THREE.PlaneGeometry(0.11, 0.028);
const noseGeo = new THREE.CylinderGeometry(0.08, 0.088, 0.3, 16);
noseGeo.rotateX(Math.PI / 2);
const footGeo = new THREE.SphereGeometry(1, 16, 12);
footGeo.scale(0.11, 0.07, 0.2);
footGeo.translate(0, 0, -0.07);
const fingerGeo = new THREE.CapsuleGeometry(0.03, 0.1, 4, 8);
const binoGeo = new THREE.CylinderGeometry(0.055, 0.065, 0.2, 14);
binoGeo.rotateX(Math.PI / 2);
const beamGeo = new THREE.CylinderGeometry(0.012, 0.012, 1, 6, 1, true);
beamGeo.translate(0, 0.5, 0);
beamGeo.rotateX(Math.PI / 2);

const ACCESSORY = ['none', 'bun', 'cone', 'none', 'bun', 'cone'] as const;

/** Longest step the body animation takes: real time down to 4 FPS, as the sim itself no longer slows below 20. */
export const MAX_ANIM_DT = 0.25;

/** Walk cycle: the stride blends towards the speed, the phase runs with the cadence and settles on a stance at rest. */
export function stepGait(g: { phase: number; stride: number }, dt: number, speed: number, moving: boolean): void {
  g.stride += ((moving ? Math.min(1, speed / 4.4) : 0) - g.stride) * Math.min(1, dt * 8);
  g.phase += dt * (moving ? 2.2 + speed * 1.15 : 0);
  if (!moving) g.phase += (Math.round(g.phase / Math.PI) * Math.PI - g.phase) * Math.min(1, dt * 6);
}

/** Falling faster than this (m/s) flails the limbs. */
export const FLAIL_VY = -4.5;
/** Landing faster than this (m/s downward) is a hard fall: squash and a forward stumble. */
export const HARD_LAND_VY = 11;
/** Seconds a hard-fall stumble takes to recover. */
export const AVATAR_STUMBLE_SECONDS = 0.65;
/** Slip speed (m/s) on steep ground that throws the arms out for balance. */
export const SLIP_BALANCE_SPEED = 0.6;

/**
 * Hard-fall stumble `age` seconds after the impact: vertical squash (scale.y) and forward pitch (rad,
 * positive = top of the body tips forward). A fast crunch, then a springy recovery that ends at rest.
 */
export function avatarStumble(age: number): { squash: number; pitch: number } {
  if (!(age >= 0) || age >= AVATAR_STUMBLE_SECONDS) return { squash: 1, pitch: 0 };
  const p = age / AVATAR_STUMBLE_SECONDS;
  const crunch = p < 0.18 ? Math.sin((p / 0.18) * Math.PI * 0.5) : 1;
  const recover = 1 - THREE.MathUtils.smoothstep(p, 0.18, 1);
  const wobble = Math.cos((p - 0.18) * Math.PI * 3) * 0.5 + 0.5;
  return {
    squash: 1 - 0.3 * crunch * recover * (p < 0.18 ? 1 : 0.55 + 0.45 * wobble),
    pitch: 0.42 * crunch * recover,
  };
}

/** NPC figure height and the height of its middle, which the LOD measures from (m). */
const NPC_HEIGHT = 2.3;
const NPC_MID = 1.2;

/**
 * NPC LOD: whether a figure whose middle is at (x, y, z) is worth drawing, from its projected height in CSS px
 * (lens-aware through cullState.pxPerUnit) and its fog transmittance at view depth. It hides under 10 px or 2 %
 * and shows again over 12 px and 3 %. Behind the eye it is sized by distance, as it will look once the player
 * turns round, so nearby NPCs (and their shadows) stay. Everything shows until culling has its first frame.
 */
export function npcLodVisible(x: number, y: number, z: number, shown: boolean, s: CullState = cullState): boolean {
  if (!s.enabled) return true;
  const dx = x - s.camX, dy = y - s.camY, dz = z - s.camZ;
  const depth = dx * s.fwdX + dy * s.fwdY + dz * s.fwdZ;
  const d = depth > s.near ? depth : Math.hypot(dx, dy, dz);
  const px = NPC_HEIGHT * s.pxPerUnit / d;
  const fog = s.fogDensity * d;
  const clear = Math.exp(-fog * fog);
  return shown ? !(px < 10 || clear < 0.02) : px > 12 && clear > 0.03;
}

/** Opts every mesh under `root` out of small-detail culling (core/detailCull.ts). */
export function keepDetail(root: THREE.Object3D | null): void {
  root?.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) o.userData.keepDetail = true;
  });
}

interface Props {
  game: Game;
  id: string;
  /** NPCs: where to read the pose from (defaults to the sim player with this id). */
  source?: () => PlayerState | undefined;
  /** NPCs: outfit + accessories instead of a player palette. */
  look?: NpcLook;
}

export function BigWalkAvatar({ game, id, source, look }: Props) {
  const get = source ?? (() => game.sim.players.get(id));
  const p0 = get();
  const palette = look ?? PALETTES[(p0?.palette ?? 0) % PALETTES.length];
  const accessory = look ? look.hat ?? 'none' : ACCESSORY[(p0?.palette ?? 0) % ACCESSORY.length];
  const isLocal = !source && id === game.localId;
  /** A Glean HQ NPC: LOD'd, and its scripted pose never zooms, points, wears gear or shows more than one finger. */
  const npc = !!source;

  const mats = useMemo(
    () => ({
      head: toy(palette.head),
      thorax: toy(palette.thorax),
      pelvis: toy(palette.pelvis),
      arms: toy(palette.arms),
      legs: toy(palette.legs),
      belt: toy('#8c7a5b'),
      white: new THREE.MeshStandardMaterial({ color: '#fbfaf5', roughness: 0.4, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 }),
      black: new THREE.MeshStandardMaterial({ color: '#0d0d0f', roughness: 0.3, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 }),
      frame: new THREE.MeshStandardMaterial({ color: '#5ea3a3', roughness: 0.35, metalness: 0.5 }),
      binoBlue: toy('#2f5fb3'),
      binoYellow: toy('#f2c318'),
      hat: toy(look?.hatColor ?? palette.thorax),
      tie: toy(look?.tie ?? '#3d4ef2'),
      badge: toy('#f6f3ec'),
      lanyard: toy('#3d4ef2'),
      laptop: new THREE.MeshStandardMaterial({ color: '#b9bec7', roughness: 0.3, metalness: 0.7 }),
      bag: toy(look?.bag ?? '#3a2a1c'),
      dupatta: new THREE.MeshStandardMaterial({ color: look?.dupatta ?? '#2ea836', roughness: 0.7, side: THREE.DoubleSide }),
      laser: new THREE.MeshBasicMaterial({ color: 'laser' in palette ? palette.laser : '#ff4a4a', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      dot: new THREE.MeshBasicMaterial({ color: 'laser' in palette ? palette.laser : '#ff4a4a', toneMapped: false }),
      halo: new THREE.MeshBasicMaterial({ color: 'laser' in palette ? palette.laser : '#ff4a4a', transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    }),
    [palette, look],
  );

  const hoses = useMemo(
    () => ({
      armL: new HoseGeometry(0.05, 14, 8, 0.044),
      armR: new HoseGeometry(0.05, 14, 8, 0.044),
      legL: new HoseGeometry(0.058, 14, 8, 0.05),
      legR: new HoseGeometry(0.058, 14, 8, 0.05),
    }),
    [],
  );

  const rig = useRef<THREE.Group>(null!);
  const pelvis = useRef<THREE.Group>(null!);
  const thorax = useRef<THREE.Mesh>(null!);
  const chest = useRef<THREE.Group>(null!);
  const head = useRef<THREE.Group>(null!);
  const pupils = useRef<THREE.Group[]>([]);
  const chevrons = useRef<THREE.Group[]>([]);
  const eyes = useRef<THREE.Group[]>([]);
  const handL = useRef<THREE.Mesh>(null!);
  const handR = useRef<THREE.Mesh>(null!);
  const armMeshL = useRef<THREE.Mesh>(null!);
  const armMeshR = useRef<THREE.Mesh>(null!);
  const footL = useRef<THREE.Mesh>(null!);
  const footR = useRef<THREE.Mesh>(null!);
  const fingers = useRef<THREE.Mesh[]>([]);
  const bino = useRef<THREE.Group>(null!);
  const beam = useRef<THREE.Mesh>(null!);
  const dot = useRef<THREE.Group>(null!);
  const pack = useRef<THREE.Group>(null!);
  const beltGear = useRef<THREE.Group>(null!);
  const carrierFrame = useRef<THREE.Group>(null!);

  // Player poses are clues read through telescopes (puzzle 09 at 26-44 m), so detail culling must never drop a
  // finger, hand or eye. After every commit, so a part mounted later is covered too.
  useLayoutEffect(() => {
    if (!npc) for (const o of [rig.current, beam.current, dot.current]) keepDetail(o);
  });

  const anim = useRef({
    init: false,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    phase: 0,
    stride: 0,
    landAt: -10,
    wasGrounded: true,
    blinkAt: 2 + Math.random() * 3,
    t: 0,
    /** Last teleport count seen, and the visual hop out of the old spot (remote climbs and dismounts). */
    tp: 0,
    hopAt: -10,
    hopX: 0,
    hopY: 0,
    hopZ: 0,
    /** Fastest fall (m/s downward) of the current airtime, for a hard-landing stumble. */
    peakVy: 0,
    stumbleAt: -10,
    /** Last server stumble / impact stamps seen. */
    lastImpact: null as number | null,
    lastStumbleUntil: null as number | null,
    /** 0..1 blends: falling flail and steep-slope balance. */
    flail: 0,
    slip: 0,
  });

  const armSpring = useRef({ init: false, leftHand: new THREE.Vector3(), rightHand: new THREE.Vector3(), leftElbow: new THREE.Vector3(), rightElbow: new THREE.Vector3() });
  const tmp = useMemo(
    () => ({
      a: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
      b: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
      c: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
      d: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
      v: new THREE.Vector3(),
      w: new THREE.Vector3(),
      eye: new THREE.Vector3(),
      aim: new THREE.Vector3(),
      q: new THREE.Quaternion(),
    }),
    [],
  );

  // Eye placement on the sides of the head, ±55° from the snout.
  const eyeDirs = useMemo(
    () =>
      [-1, 1].map((side) => {
        const a = THREE.MathUtils.degToRad(58);
        const dir = new THREE.Vector3(side * Math.sin(a), 0.16, -Math.cos(a)).normalize();
        const q = new THREE.Quaternion().setFromUnitVectors(Z, dir);
        return { pos: dir.clone().multiplyScalar(0.333), q, side };
      }),
    [],
  );

  useFrame((state, rawDt) => {
    const A = anim.current;
    let reshown = false;
    if (npc && A.init) {
      // NPC LOD: a figure under ~10 CSS px or lost in fog is hidden and skips source(), IK and hoses. It is judged
      // where it was last drawn (NPCs stroll at about 1 m/s). Players are never LOD'd.
      const shown = rig.current.visible;
      if (!npcLodVisible(A.x, A.y + NPC_MID, A.z, shown)) {
        rig.current.visible = false;
        return;
      }
      if (!shown) {
        // Back in sight: snap root and arms to the current pose rather than easing from where it vanished.
        rig.current.visible = true;
        A.init = armSpring.current.init = false;
        reshown = true;
      }
    }
    const p = get();
    if (!p || !rig.current) return;
    const firstFrame = !A.init;
    if (reshown) A.wasGrounded = p.grounded; // no false landing squash
    // Real time below 20 FPS too, so the stride keeps pace with the body.
    const dt = Math.min(rawDt, MAX_ANIM_DT);
    const time = state.clock.elapsedTime;
    A.t = time;
    const sim = game.sim;
    const stack = PlayerStackManager.info(sim, p);
    const firstPerson = isLocal && game.camera.mode === 'first' && !game.camera.scope;

    // ---- Root transform. Players stand at their sim pose, which for remote players is already interpolated
    // (game/remoteMotion.ts), so hands, carried items and riders agree with the body. Only online NPCs, whose
    // puzzle state arrives at 20 Hz, are eased.
    const sink = stack.level * PlayerStackManager.riderSink;
    const base = stack.level ? sim.stackBase(p) : p;
    const wob = PlayerStackManager.wobble(stack.level, time, base.speed);
    const tx = p.x + wob.x;
    const ty = p.y - sink;
    const tz = p.z + wob.z;
    if (npc && game.online && A.init && Math.hypot(tx - A.x, tz - A.z) <= 6) {
      const k = 1 - Math.exp(-dt * 14);
      A.x += (tx - A.x) * k;
      A.y += (ty - A.y) * k;
      A.z += (tz - A.z) * k;
      let dy = p.yaw - A.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      A.yaw += dy * k;
    } else {
      // A remote climb or dismount (tp bump) eases out of where it was drawn: a 0.12 s hop that is never written
      // to the sim. The local body stays locked to the camera.
      if (A.init && !npc && !isLocal && p.tp !== A.tp && Math.hypot(tx - A.x, ty - A.y, tz - A.z) < 6) {
        A.hopAt = time;
        A.hopX = A.x - tx;
        A.hopY = A.y - ty;
        A.hopZ = A.z - tz;
      }
      const hop = 1 - THREE.MathUtils.smoothstep(time - A.hopAt, 0, 0.12);
      A.x = tx + A.hopX * hop;
      A.y = ty + A.hopY * hop;
      A.z = tz + A.hopZ * hop;
      A.yaw = p.yaw;
      A.init = true;
    }
    A.tp = p.tp;
    rig.current.position.set(A.x, A.y, A.z);
    rig.current.rotation.y = A.yaw;

    // ---- Locomotion phase
    const speed = Math.min(p.speed, 8);
    const moving = speed > 0.3 && p.grounded && !p.ridingOn && p.pose !== 'sit';
    stepGait(A, dt, speed, moving);
    const s = A.stride;

    // ---- Squash & stretch
    const riding = !!p.ridingOn;
    const sitting = p.pose === 'sit';
    if (!p.grounded && !riding) A.peakVy = Math.max(A.peakVy, -p.vy);
    if (p.grounded && !A.wasGrounded) {
      A.landAt = time;
      if (A.peakVy > HARD_LAND_VY && !reshown) A.stumbleAt = time;
    }
    if (p.grounded || riding) A.peakVy = 0;
    A.wasGrounded = p.grounded;
    // The room may also stamp a hard fall (fallImpactAt / stumbleUntil); each new stamp stumbles once.
    const fall = p as { stumbleUntil?: number; fallImpactAt?: number };
    const recentStumble = time - A.stumbleAt < 0.5;
    if (firstFrame) {
      A.lastImpact = fall.fallImpactAt ?? null;
      A.lastStumbleUntil = fall.stumbleUntil ?? null;
    } else {
      if (typeof fall.fallImpactAt === 'number') {
        if ((A.lastImpact === null || fall.fallImpactAt > A.lastImpact) && !recentStumble) A.stumbleAt = time;
        A.lastImpact = fall.fallImpactAt;
      }
      if (typeof fall.stumbleUntil === 'number') {
        if ((A.lastStumbleUntil === null || fall.stumbleUntil > A.lastStumbleUntil) && fall.stumbleUntil > sim.time && !recentStumble)
          A.stumbleAt = time - Math.max(0, AVATAR_STUMBLE_SECONDS - (fall.stumbleUntil - sim.time));
        A.lastStumbleUntil = fall.stumbleUntil;
      }
    }
    const stumble = avatarStumble(time - A.stumbleAt);
    let sy = 1;
    if (!p.grounded && p.vy > 0) sy = 1.1;
    const sinceLand = time - A.landAt;
    if (sinceLand < 0.22) sy = 1 - 0.16 * Math.sin((sinceLand / 0.22) * Math.PI);
    sy = Math.min(sy, stumble.squash);
    const breathe = 1 + Math.sin(time * 1.6 + id.length) * 0.008;
    rig.current.scale.set(1 / Math.sqrt(sy), sy * breathe, 1 / Math.sqrt(sy));
    // Your own view keeps its framing (the camera stumbles instead); everyone else sees the body tip forward.
    rig.current.rotation.order = 'YXZ';
    rig.current.rotation.x = firstPerson ? 0 : -stumble.pitch;

    // ---- Fall flail and steep-slope balance, eased in and out
    const flailing = !p.grounded && p.vy < FLAIL_VY && !riding;
    const slipSpeed = Math.hypot(p.slipX ?? 0, p.slipZ ?? 0);
    const slipping = p.grounded && !sitting && !riding && slipSpeed > SLIP_BALANCE_SPEED;
    A.flail += ((flailing ? 1 : 0) - A.flail) * (1 - Math.exp(-dt * (flailing ? 10 : 6)));
    A.slip += ((slipping ? Math.min(1, 0.4 + (slipSpeed - SLIP_BALANCE_SPEED) / 3) : 0) - A.slip) * (1 - Math.exp(-dt * 7));
    // Downhill in the rig's own frame (the slip is world space).
    const cy = Math.cos(A.yaw), syaw = Math.sin(A.yaw);
    const slipLX = slipSpeed > 1e-3 ? ((p.slipX ?? 0) * cy - (p.slipZ ?? 0) * syaw) / slipSpeed : 0;
    const slipLZ = slipSpeed > 1e-3 ? ((p.slipX ?? 0) * syaw + (p.slipZ ?? 0) * cy) / slipSpeed : 0;
    const carriedNow = p.carrying ? sim.items.get(p.carrying) : undefined;
    // Cradling the heavy relay ball: lower, wider and leaning back against the weight.
    const heavy = carriedNow?.kind === 'heavyBall' && !riding && !sitting;

    // ---- Body stack
    const crouching = p.pose === 'crouch';
    const bob = Math.abs(Math.sin(A.phase)) * 0.06 * s;
    const pelvisY = sitting ? 0.47 : crouching ? 0.36 : riding ? 0.72 : 0.88 + bob - 0.03 * s - (heavy ? 0.1 : 0) - A.slip * 0.06;
    pelvis.current.position.y = pelvisY;
    pelvis.current.rotation.z = Math.sin(A.phase) * 0.06 * s;
    const thoraxY = pelvisY + 0.6 + Math.sin(A.phase * 2 + 0.6) * 0.015 * s;
    thorax.current.position.y = thoraxY;
    thorax.current.position.x = Math.sin(A.phase) * 0.02 * s;
    // Lean back into the slope (uphill = against the slip) and back against a heavy load. Remote view only,
    // so your own first-person framing never shifts.
    const leanAmt = firstPerson ? 0 : A.slip * 0.16;
    const leanX = -slipLX * leanAmt;
    thorax.current.position.x += leanX;
    const thoraxZ = (firstPerson ? 0 : -slipLZ * leanAmt) + (heavy && !firstPerson ? 0.05 : 0);
    thorax.current.position.z = thoraxZ;
    chest.current.position.set(thorax.current.position.x, thoraxY, thoraxZ);
    // Fitted wearables ride the body (a teammate straps them on; see WorldSim fit rules). Players only.
    if (pack.current) {
      pack.current.visible = !!p.backpack;
      pack.current.position.set(thorax.current.position.x, thoraxY, thoraxZ);
    }
    if (beltGear.current) beltGear.current.visible = !!p.belt;
    if (carrierFrame.current) carrierFrame.current.visible = !look && !p.backpack;
    const headY = thoraxY + 0.5;
    head.current.position.set(leanX * 1.4, headY, thoraxZ * 1.4);
    head.current.rotation.x = THREE.MathUtils.clamp(p.pitch, -1.1, 1.1) * 0.6;
    head.current.visible = !firstPerson;

    // Eyes: blink + squint chevrons while using binoculars (ref: gif_10).
    if (time > A.blinkAt) A.blinkAt = time + 2.5 + Math.random() * 4;
    const blink = A.blinkAt - time < 0.12 ? 0.12 : 1;
    eyes.current.forEach((e) => e && (e.scale.y = blink));
    const squint = p.zoom;
    pupils.current.forEach((g) => g && (g.visible = !squint));
    chevrons.current.forEach((g) => g && (g.visible = squint));

    // ---- Legs
    const [hL, kL, fL] = tmp.a;
    const [hR, kR, fR] = tmp.b;
    const legs = (side: number, h: THREE.Vector3, k: THREE.Vector3, f: THREE.Vector3, foot: THREE.Mesh) => {
      h.set(side * 0.2, pelvisY - 0.26, 0.02);
      let footPitch = 0;
      if (sitting) {
        // Cross-legged (ref: bigwalk_jun26_01). In first person the knees fold out in front of the belly so
        // looking down shows them (ref: gif_09); a downhill butt-slide pushes both feet out ahead (gif_12).
        k.set(side * 0.62, 0.2, firstPerson ? -0.68 : -0.32);
        f.set(-side * 0.18, 0.09, (firstPerson ? -0.82 : -0.5) - (side > 0 ? 0.04 : 0));
        foot.rotation.set(0, side * 1.2, 0);
        if (p.speed > 0.4) {
          if (firstPerson) {
            k.set(side * 0.38, 0.55, -0.75);
            f.set(side * 0.24, 0.38, -1.25);
          } else {
            f.set(side * 0.28, 0.12, -0.95);
            k.set(side * 0.45, 0.23, -0.4);
          }
          foot.rotation.set(0.25, 0, 0);
        }
      } else if (crouching && p.grounded) {
        k.set(side * 0.5, 0.22, -0.35);
        f.set(side * 0.3, 0.075, -0.04 - Math.sin(A.phase + side) * 0.12 * s);
        foot.rotation.set(0, side * 0.2, 0);
      } else if (riding) {
        // Straddling the head below, legs dangling.
        k.set(side * 0.46, 0.18, -0.22);
        f.set(side * 0.36, -0.2 + Math.sin(time * 2 + side) * 0.03, -0.18);
        foot.rotation.set(0.5, 0, 0);
      } else if (!p.grounded) {
        k.set(side * 0.3, 0.32, -0.2);
        f.set(side * 0.2, 0.22 - (side > 0 ? 0.05 : 0), -0.08);
        foot.rotation.set(0.4, 0, 0);
        if (A.flail > 0.01) {
          // Pedalling the air: knees splay and the feet kick about on rubber hoses.
          const w = A.flail;
          const kick = Math.sin(time * 13 + side * 1.9);
          k.lerp(tmp.v.set(side * 0.46, 0.36 + kick * 0.06, -0.12 + kick * 0.12), w);
          f.lerp(tmp.v.set(side * 0.42, 0.16 - kick * 0.1, 0.06 - kick * 0.16), w);
          foot.rotation.set(0.4 + kick * 0.5 * w, 0, side * 0.3 * w);
        }
      } else {
        const ph = A.phase + (side > 0 ? Math.PI : 0);
        const stride = 0.34 * s;
        const lift = Math.max(0, Math.cos(ph)) * 0.2 * s;
        // A heavy load plants the feet wider; sliding braces them out toward the downhill side.
        const wide = (heavy ? 0.09 : 0) + A.slip * 0.07;
        f.set(side * (0.17 + wide), 0.075 + lift, -Math.sin(ph) * stride - 0.04);
        k.set(side * (0.27 + wide * 1.4), (h.y + f.y) * 0.5 + 0.02, (h.z + f.z) * 0.5 - 0.12 - lift * 0.4);
        if (A.slip > 0.01 && !firstPerson) {
          f.x += slipLX * 0.12 * A.slip;
          f.z += slipLZ * 0.12 * A.slip;
        }
        footPitch = -Math.cos(ph) * 0.35 * s;
        foot.rotation.set(footPitch, 0, 0);
      }
      const kickAge = sim.time - (p.kickAt ?? -10);
      if (side < 0 && kickAge >= 0 && kickAge < 0.9 && !riding && !sitting) {
        if (kickAge < 0.18) {
          const wind = kickAge / 0.18;
          f.set(-0.2, 0.1 + wind * 0.3, wind * 0.45);
        } else if (kickAge < 0.28) {
          // Arrive at the item at the same 0.28 s contact used by WorldSim.
          const swing = THREE.MathUtils.smoothstep(kickAge, 0.18, 0.28);
          f.set(-0.2, 0.4 + swing * 0.18, 0.45 - swing * (firstPerson ? 1.9 : 1.5));
        } else {
          const follow = (kickAge - 0.28) / 0.62;
          const arc = Math.sin(follow * Math.PI);
          const recover = THREE.MathUtils.smoothstep(follow, 0.35, 1);
          f.set(-0.2, (0.58 + arc * (firstPerson ? 0.6 : 0.45)) * (1 - recover) + 0.1 * recover,
            -1.05 - arc * 0.25 + recover * 1.01 - (firstPerson ? 0.4 * (1 - recover) : 0));
        }
        k.copy(h).lerp(f, 0.55); k.x -= 0.16; k.z += 0.14;
        foot.rotation.set(-0.5, 0, 0);
      }
      if (firstPerson && !sitting && !riding) {
        // Looking down in 1st person: knees arch up and the feet step out in front of the belly so you can
        // see both curved legs in the lower centre of the view (ref: gif_09, gif_12).
        const down = THREE.MathUtils.smoothstep(-p.pitch, 0.35, 1.0);
        f.z -= down * 1.0;
        f.x += side * down * 0.12;
        k.z -= down * 0.95;
        k.y += down * 0.45;
        k.x += side * down * 0.08;
      }
      foot.position.copy(f);
    };
    legs(-1, hL, kL, fL, footL.current);
    legs(1, hR, kR, fR, footR.current);
    hoses.legL.update(tmp.a);
    hoses.legR.update(tmp.b);

    // ---- Arms
    const [sL, eL, wL] = tmp.c;
    const [sR, eR, wR] = tmp.d;
    sL.set(-0.22, thoraxY + 0.02, 0);
    sR.set(0.22, thoraxY + 0.02, 0);
    const relax = (side: number, sh: THREE.Vector3, el: THREE.Vector3, hand: THREE.Vector3) => {
      const swing = Math.sin(A.phase + (side > 0 ? 0 : Math.PI)) * 0.22 * s;
      if (firstPerson && !riding) {
        // Empty hands hang at the hips, out of the horizon view, swinging naturally with each stride
        // (ref: psblog_clip1 — a clean first-person view at rest).
        const pump = Math.sin(A.phase + (side > 0 ? 0 : Math.PI)) * 0.18 * s;
        const lift = Math.abs(Math.sin(A.phase + (side > 0 ? 0 : Math.PI))) * 0.04 * s;
        hand.set(side * 0.46, headY - 0.58 + lift + Math.sin(time * 1.6 + side) * 0.008, -0.22 - pump);
        el.set(side * 0.44, (sh.y + hand.y) / 2 + 0.03, (sh.z + hand.z) / 2 + 0.05);
        return;
      }
      hand.set(side * (sitting ? 0.48 : 0.44), sitting ? 0.42 : pelvisY + 0.08, sitting ? -0.32 : -swing);
      el.set(side * 0.5, (sh.y + hand.y) / 2 + 0.06, (sh.z + hand.z) / 2 + 0.04);
    };
    const reachTo = (side: number, sh: THREE.Vector3, el: THREE.Vector3, hand: THREE.Vector3, target: THREE.Vector3, maxLen = 2.5) => {
      hand.copy(target).sub(sh);
      if (hand.length() > maxLen) hand.setLength(maxLen);
      hand.add(sh);
      el.copy(sh).lerp(hand, 0.5);
      el.x += side * 0.12;
      el.y += 0.04;
    };
    // Include squash, breathing and stack offsets so hands meet the world-space object.
    rig.current.updateMatrixWorld();
    const toLocal = (wx: number, wy: number, wz: number, out: THREE.Vector3) => rig.current.worldToLocal(out.set(wx, wy, wz));
    // First person: the camera's own eye, in this rig's space, so poses can be framed in the view.
    if (firstPerson) toLocal(state.camera.position.x, state.camera.position.y, state.camera.position.z, tmp.eye);
    /** A point `right` / `up` / `ahead` metres from the eye in the camera's own frame (it pitches with the view). */
    const cp = Math.cos(p.pitch);
    const sp = Math.sin(p.pitch);
    const inView = (right: number, up: number, ahead: number, out: THREE.Vector3) =>
      out.set(tmp.eye.x + right, tmp.eye.y + up * cp + ahead * sp, tmp.eye.z + up * sp - ahead * cp);

    const carried = carriedNow;
    const showSignal = p.signal > 0;
    let rightBusy = false;
    let leftBusy = false;

    if (carried && !CARRY_GRIP[carried.kind].worn) {
      const grip = CARRY_GRIP[carried.kind];
      const carry = itemCarryPosition(carried, p);
      // Offsets follow the item's yaw even while a remote avatar turns smoothly.
      const setGrip = (side: -1 | 1, shoulder: THREE.Vector3, elbow: THREE.Vector3, hand: THREE.Vector3) => {
        const x = carry.x + Math.cos(p.yaw) * side * grip.halfWidth + Math.sin(p.yaw) * grip.z;
        const z = carry.z - Math.sin(p.yaw) * side * grip.halfWidth + Math.cos(p.yaw) * grip.z;
        reachTo(side, shoulder, elbow, hand, toLocal(x, carry.y + grip.y, z, tmp.w));
      };
      if (!grip.oneHand) {
        setGrip(-1, sL, eL, wL);
        leftBusy = true;
      }
      if (!grip.oneHand || !leftBusy) {
        setGrip(1, sR, eR, wR);
        rightBusy = true;
      }
      if (heavy) {
        // Strained two-handed cradle: elbows drop and splay under the weight.
        eL.x -= 0.1; eL.y -= 0.12; eL.z += 0.04;
        eR.x += 0.1; eR.y -= 0.12; eR.z += 0.04;
      }
    } else if (stack.rider) {
      // Gripping the ankles of whoever stands on my shoulders.
      wL.set(-0.38, headY - 0.05, -0.16);
      eL.set(-0.56, thoraxY + 0.15, -0.02);
      wR.set(0.38, headY - 0.05, -0.16);
      eR.set(0.56, thoraxY + 0.15, -0.02);
      leftBusy = rightBusy = true;
    } else if (p.brace && firstPerson) {
      // Your own brace: both hands up at the top of the view, in front of the eye, so you can see you are ready.
      wL.set(-0.4, headY + 0.3, tmp.eye.z - 0.58);
      eL.set(-0.5, thoraxY + 0.18, tmp.eye.z - 0.18);
      wR.set(0.4, headY + 0.3, tmp.eye.z - 0.58);
      eR.set(0.5, thoraxY + 0.18, tmp.eye.z - 0.18);
      leftBusy = rightBusy = true;
    } else if (p.brace) {
      // Overhead "U" — ready for someone to climb up (ref: bigwalk_jun26_07).
      wL.set(-0.34, headY + 0.55, -0.06);
      eL.set(-0.58, headY + 0.05, 0);
      wR.set(0.34, headY + 0.55, -0.06);
      eR.set(0.58, headY + 0.05, 0);
      leftBusy = rightBusy = true;
    } else if (p.holding || (p.reach && p.reach.until > sim.time)) {
      const it = p.holding ? sim.interactable(p.holding) : p.reach;
      if (it) {
        const t = toLocal(it.x, it.y, it.z, tmp.v);
        const crank = p.holding && sim.interactable(p.holding)?.kind === 'crank';
        if (crank && Math.abs(t.x) < 0.3 && Math.abs(t.y - thoraxY) < 0.5) {
          const turn = Math.sin(time * 6) * 0.06;
          reachTo(-1, sL, eL, wL, tmp.w.set(t.x - 0.12, t.y + turn, t.z));
          reachTo(1, sR, eR, wR, tmp.w.set(t.x + 0.12, t.y - turn, t.z));
          leftBusy = rightBusy = true;
        } else if (nearerHand(t, sL, sR) === -1) {
          reachTo(-1, sL, eL, wL, t);
          leftBusy = true;
        } else {
          reachTo(1, sR, eR, wR, t);
          rightBusy = true;
        }
      }
    }

    // In first person the binocular view is the HUD lens overlay; 3D hands there would block both lenses.
    const hideOwnArms = firstPerson && p.zoom;
    if (p.zoom && !firstPerson && !leftBusy && !rightBusy) {
      // Binoculars up at the eyes.
      wL.set(-0.13, headY - 0.04, -0.46);
      eL.set(-0.42, thoraxY + 0.05, -0.2);
      wR.set(0.13, headY - 0.04, -0.46);
      eR.set(0.42, thoraxY + 0.05, -0.2);
      leftBusy = rightBusy = true;
    }
    if (p.pointing && !rightBusy) {
      // Arm stretched straight along the aim (ref: gif_02, gif_10).
      const aim = tmp.v.set(0, Math.sin(p.pitch), -Math.cos(p.pitch));
      wR.copy(sR).addScaledVector(aim, 1.1);
      eR.copy(sR).addScaledVector(aim, 0.55);
      rightBusy = true;
    } else if (showSignal && !rightBusy && (!p.rightArm || p.rightArm === 'down')) {
      if (firstPerson) {
        // Held up in the upper right of your own view so you can check the finger count you are showing.
        inView(0.24, 0.02, 0.62, wR);
        inView(0.42, -0.36, 0.25, eR);
      } else {
        wR.set(0.36, headY + 0.6, -0.12);
        eR.set(0.55, headY + 0.05, -0.05);
      }
      rightBusy = true;
    }
    let pointL = false;
    let pointR = false;
    const gesture = (side: -1 | 1, pose: ArmPose, shoulder: THREE.Vector3, elbow: THREE.Vector3, hand: THREE.Vector3) => {
      if (pose === 'point' && firstPerson) {
        // The pointing hand rises from the lower corner to just below-beside the ( • ) reticle and tracks the
        // camera pitch (ref: psblog_clip4). Remote players still see a straight pitch-tracking arm.
        inView(side * 0.2, -0.08, 0.62, hand);
        inView(side * 0.3, -0.3, 0.3, elbow);
        if (side < 0) pointL = true;
        else pointR = true;
      } else if (pose === 'point') {
        const aim = tmp.v.set(0, Math.sin(p.pitch), -Math.cos(p.pitch));
        hand.copy(shoulder).addScaledVector(aim, 1.18);
        elbow.copy(shoulder).addScaledVector(aim, 0.56); elbow.x += side * 0.08;
      } else if (pose === 'up' && firstPerson) {
        // Arms rise vertically from the outer shoulders, in front of the face, so glancing up shows them.
        hand.set(side * 0.38, headY + 0.52, tmp.eye.z - 0.55);
        elbow.set(side * 0.48, thoraxY + 0.18, tmp.eye.z - 0.18);
      } else if (pose === 'up') {
        hand.set(side * 0.36, headY + 0.58, -0.08);
        elbow.set(side * 0.62, headY + 0.02, 0);
      } else if (pose === 'side') {
        hand.set(side * 1.4, thoraxY + 0.02, 0);
        elbow.set(side * 0.8, thoraxY + 0.02, 0);
      } else relax(side, shoulder, elbow, hand);
    };
    if (!leftBusy) gesture(-1, p.leftArm ?? 'down', sL, eL, wL);
    if (!rightBusy) gesture(1, p.rightArm ?? 'down', sR, eR, wR);
    // Falling fast: free arms fly up and out, wobbling on their rubber hoses. Sliding down a steep face:
    // they windmill for balance. Deliberate arm signals (puzzle 09 poses) and grips are never overridden.
    const balance = (side: -1 | 1, shoulder: THREE.Vector3, elbow: THREE.Vector3, hand: THREE.Vector3, pose: ArmPose | undefined) => {
      if (pose && pose !== 'down') return;
      if (A.flail > 0.01) {
        const w = A.flail;
        const wob = Math.sin(time * 15 + side * 2.3);
        const wob2 = Math.cos(time * 11.5 + side);
        // In first person they flap at the very edges of the view rather than over the middle of it.
        const up = firstPerson ? 0.05 : 0.42;
        tmp.v.set(side * (0.7 + wob2 * 0.08), headY + up + wob * 0.12, (firstPerson ? tmp.eye.z - 0.3 : -0.05) + wob2 * 0.1);
        hand.lerp(tmp.v, w);
        elbow.lerp(tmp.w.set(side * 0.58, thoraxY + 0.22 + wob * 0.05, shoulder.z + 0.04), w);
      } else if (A.slip > 0.01 && !firstPerson) {
        const w = A.slip;
        const a = time * 9 + (side > 0 ? 0 : Math.PI);
        tmp.v.set(shoulder.x + side * 0.42, shoulder.y + 0.12 + Math.cos(a) * 0.38, shoulder.z + Math.sin(a) * 0.38);
        hand.lerp(tmp.v, w);
        elbow.lerp(tmp.w.set(shoulder.x + side * 0.3, shoulder.y + 0.08 + Math.cos(a) * 0.16, shoulder.z + Math.sin(a) * 0.16), w);
      }
    };
    if (!leftBusy && !pointL && !npc) balance(-1, sL, eL, wL, p.leftArm);
    if (!rightBusy && !pointR && !npc) balance(1, sR, eR, wR, p.rightArm);
    // Ease gestures in about 0.15 s. Carrying hands keep exact contact with the shared item anchor. The ease is
    // exact first order, so a long frame lands where substeps would: it keeps real time and never overshoots.
    const spring = armSpring.current;
    const k = 1 - Math.exp(-dt * 22);
    const smooth = (hand: THREE.Vector3, elbow: THREE.Vector3, sh: THREE.Vector3, se: THREE.Vector3, attached: boolean) => {
      if (!spring.init || attached) { sh.copy(hand); se.copy(elbow); }
      else { sh.lerp(hand, k); se.lerp(elbow, k); }
      hand.copy(sh); elbow.copy(se);
    };
    smooth(wL, eL, spring.leftHand, spring.leftElbow, !!carried && leftBusy);
    smooth(wR, eR, spring.rightHand, spring.rightElbow, !!carried && rightBusy);
    spring.init = true;
    hoses.armL.update(tmp.c);
    hoses.armR.update(tmp.d);
    handL.current.position.copy(wL);
    handR.current.position.copy(wR);
    // Up close in first person a pointing ball hand reads smaller, so it never swamps the reticle.
    handL.current.scale.setScalar(pointL ? 0.095 : 0.11);
    handR.current.scale.setScalar(pointR ? 0.095 : 0.11);
    handL.current.visible = handR.current.visible = !hideOwnArms;
    armMeshL.current.visible = armMeshR.current.visible = !hideOwnArms;

    // Finger-count signal on the raised right hand.
    fingers.current.forEach((f, i) => {
      if (!f) return;
      f.visible = showSignal && !hideOwnArms && !p.pointing && (!p.rightArm || p.rightArm === 'down') && i < p.signal;
      f.position.set(wR.x + (i - 1.5) * 0.055, wR.y + 0.14, wR.z);
      f.rotation.z = (i - 1.5) * -0.18;
    });

    if (bino.current) {
      bino.current.visible = p.zoom && !firstPerson;
      bino.current.position.set(0, headY - 0.02, -0.5);
    }

    // ---- Laser pointer beam + dot (players only: NPCs never point)
    if (!beam.current) return;
    if (p.pointing) {
      const aim = aimVector(p.yaw, p.pitch);
      const hand = tmp.w.copy(wR).applyAxisAngle(UP, A.yaw).add(rig.current.position);
      const hit = laserHit(sim, hand, aim);
      const len = hit.dist;
      beam.current.visible = true;
      beam.current.position.copy(hand);
      beam.current.quaternion.setFromUnitVectors(Z, tmp.v.set(aim.x, aim.y, aim.z));
      beam.current.scale.set(1, 1, len);
      dot.current.visible = hit.hit;
      dot.current.position.set(hit.x, hit.y + 0.03, hit.z);
      const pulse = 1 + Math.sin(time * 12) * 0.2;
      dot.current.scale.setScalar(pulse * Math.max(1, len / 30));
    } else {
      beam.current.visible = false;
      dot.current.visible = false;
    }
  });

  const cast = true;
  return (
    <>
      <group ref={rig}>
        <group ref={pelvis} position={[0, 0.88, 0]}>
          <mesh geometry={sphere} material={mats.pelvis} scale={0.46} castShadow={cast} receiveShadow />
          <mesh material={mats.belt} rotation={[Math.PI / 2, 0, 0]} position={[0, -0.02, 0]} castShadow={cast}>
            <torusGeometry args={[0.452, 0.045, 10, 40]} />
          </mesh>
          {!npc && (
            <group ref={beltGear} position={[0, 0.02, 0]} visible={false}>
              <HipBelt cast={cast} />
            </group>
          )}
        </group>
        {!npc && (
          <group ref={pack} position={[0, 1.48, 0]} visible={false}>
            <PackBody cast={cast} />
            <PackStraps cast={cast} />
          </group>
        )}
        <mesh ref={thorax} geometry={sphere} material={mats.thorax} scale={0.26} position={[0, 1.48, 0]} castShadow={cast} />
        {/* Outfit accessories that ride on the chest (NPC staff + customers) */}
        <group ref={chest} position={[0, 1.48, 0]}>
          {look?.tie && (
            <group position={[0, -0.04, -0.25]} rotation={[0.25, 0, 0]}>
              <mesh material={mats.tie} position={[0, 0.07, 0]}>
                <boxGeometry args={[0.07, 0.06, 0.03]} />
              </mesh>
              <mesh material={mats.tie} position={[0, -0.07, -0.01]}>
                <boxGeometry args={[0.07, 0.22, 0.02]} />
              </mesh>
            </group>
          )}
          {look?.badge && (
            <group>
              <mesh material={mats.lanyard} rotation={[Math.PI / 2 - 0.25, 0, 0]} position={[0, 0.06, -0.06]}>
                <torusGeometry args={[0.2, 0.012, 6, 20, Math.PI]} />
              </mesh>
              <mesh material={mats.badge} position={[0.08, -0.12, -0.25]} rotation={[0.3, 0, 0]}>
                <boxGeometry args={[0.09, 0.12, 0.012]} />
              </mesh>
              <mesh material={mats.lanyard} position={[0.08, -0.1, -0.258]} rotation={[0.3, 0, 0]}>
                <boxGeometry args={[0.07, 0.03, 0.004]} />
              </mesh>
            </group>
          )}
          {look?.dupatta && (
            <mesh material={mats.dupatta} rotation={[0.1, 0, 0.6]} castShadow>
              <torusGeometry args={[0.28, 0.05, 6, 24, Math.PI * 1.2]} />
            </mesh>
          )}
          {look?.laptop && (
            <group position={[-0.36, -0.42, -0.02]} rotation={[0, 0, 0.12]}>
              <mesh material={mats.laptop} castShadow>
                <boxGeometry args={[0.03, 0.26, 0.36]} />
              </mesh>
            </group>
          )}
        </group>
        {look?.bag && (
          <group position={[0.5, 0.95, 0.02]} rotation={[0, 0, -0.15]}>
            <mesh material={mats.bag} castShadow>
              <boxGeometry args={[0.1, 0.26, 0.32]} />
            </mesh>
            <mesh material={mats.bag} position={[-0.05, 0.4, 0]} rotation={[0, 0, 0.35]}>
              <cylinderGeometry args={[0.012, 0.012, 0.6, 5]} />
            </mesh>
          </group>
        )}
        {/* Backpack carrier frame (replaced by the real pack once one is fitted; NPC outfits have none) */}
        {!look && (
          <group ref={carrierFrame} position={[0, 1.46, 0.27]}>
            {[-0.12, 0.12].map((x) => (
              <mesh key={x} material={mats.frame} position={[x, 0, 0]}>
                <cylinderGeometry args={[0.016, 0.016, 0.52, 6]} />
              </mesh>
            ))}
            {[-0.18, 0.05, 0.22].map((y) => (
              <mesh key={y} material={mats.frame} position={[0, y, 0]} rotation={[0, 0, Math.PI / 2]}>
                <cylinderGeometry args={[0.014, 0.014, 0.26, 6]} />
              </mesh>
            ))}
          </group>
        )}
        <group ref={head} position={[0, 1.98, 0]}>
          <mesh geometry={sphere} material={mats.head} scale={0.34} castShadow={cast} />
          <mesh geometry={noseGeo} material={mats.head} position={[0, -0.03, -0.44]} castShadow={cast} />
          <mesh geometry={sphere} material={mats.head} scale={0.085} position={[0, -0.03, -0.59]} />
          {accessory === 'bun' && <mesh geometry={sphere} material={look ? mats.hat : mats.thorax} scale={0.11} position={[0, 0.36, 0.02]} castShadow={cast} />}
          {accessory === 'cone' && (
            <mesh material={look ? mats.hat : mats.thorax} position={[0, 0.4, 0.02]} castShadow={cast}>
              <coneGeometry args={[0.12, 0.22, 16]} />
            </mesh>
          )}
          {accessory === 'turban' && (
            <group position={[0, 0.2, 0.02]}>
              <mesh geometry={sphere} material={mats.hat} scale={[0.36, 0.2, 0.36]} castShadow={cast} />
              <mesh material={mats.hat} rotation={[Math.PI / 2 + 0.2, 0, 0]} position={[0, 0.02, 0]}>
                <torusGeometry args={[0.3, 0.06, 8, 24]} />
              </mesh>
              <mesh material={mats.badge} position={[0, 0.06, -0.33]}>
                <sphereGeometry args={[0.035, 8, 6]} />
              </mesh>
            </group>
          )}
          {accessory === 'cap' && (
            <group position={[0, 0.22, 0]}>
              <mesh geometry={sphere} material={mats.hat} scale={[0.33, 0.17, 0.33]} castShadow={cast} />
              <mesh material={mats.hat} position={[0, -0.02, -0.33]}>
                <boxGeometry args={[0.32, 0.03, 0.22]} />
              </mesh>
            </group>
          )}
          {eyeDirs.map((e, i) => (
            <group key={e.side} position={e.pos} quaternion={e.q} ref={(g) => void (g && (eyes.current[i] = g))}>
              <mesh geometry={eyeWhite} material={mats.white} />
              <group ref={(g) => void (g && (pupils.current[i] = g))} position={[e.side * 0.022, 0.004, 0.003]}>
                <mesh geometry={pupil} material={mats.black} />
              </group>
              {!npc && (
                <group ref={(g) => void (g && (chevrons.current[i] = g))} position={[0, 0, 0.004]} visible={false}>
                  <mesh geometry={chevronBar} material={mats.black} position={[0, 0.026, 0]} rotation={[0, 0, e.side * 0.5]} />
                  <mesh geometry={chevronBar} material={mats.black} position={[0, -0.026, 0]} rotation={[0, 0, -e.side * 0.5]} />
                </group>
              )}
            </group>
          ))}
        </group>
        {/* Hoses keep rig-space bounds that follow the limb (HoseGeometry), so they frustum cull in both passes. */}
        <mesh ref={armMeshL} geometry={hoses.armL} material={mats.arms} castShadow={cast} />
        <mesh ref={armMeshR} geometry={hoses.armR} material={mats.arms} castShadow={cast} />
        <mesh geometry={hoses.legL} material={mats.legs} castShadow={cast} />
        <mesh geometry={hoses.legR} material={mats.legs} castShadow={cast} />
        <mesh ref={handL} geometry={sphere} material={mats.arms} scale={0.11} castShadow={cast} />
        <mesh ref={handR} geometry={sphere} material={mats.arms} scale={0.11} castShadow={cast} />
        <mesh ref={footL} geometry={footGeo} material={mats.legs} castShadow={cast} />
        <mesh ref={footR} geometry={footGeo} material={mats.legs} castShadow={cast} />
        {/* An NPC only ever waves one finger. */}
        {(npc ? [0] : [0, 1, 2, 3]).map((i) => (
          <mesh key={i} ref={(m) => void (m && (fingers.current[i] = m))} geometry={fingerGeo} material={mats.arms} visible={false} castShadow={cast} />
        ))}

        {!npc && (
          <group ref={bino} visible={false}>
            <mesh geometry={binoGeo} material={mats.binoBlue} position={[-0.09, 0, 0]} />
            <mesh geometry={binoGeo} material={mats.binoBlue} position={[0.09, 0, 0]} />
            <mesh material={mats.binoYellow} position={[0, 0, 0.02]}>
              <boxGeometry args={[0.1, 0.05, 0.08]} />
            </mesh>
          </group>
        )}
      </group>
      {!npc && (
        <>
          <mesh ref={beam} geometry={beamGeo} material={mats.laser} visible={false} frustumCulled={false} />
          <group ref={dot} visible={false}>
            <mesh geometry={sphere} material={mats.dot} scale={0.06} />
            <mesh geometry={sphere} material={mats.halo} scale={0.2} />
          </group>
        </>
      )}
    </>
  );
}
