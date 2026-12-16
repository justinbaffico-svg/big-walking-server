import { useFrame } from '@react-three/fiber';
import { useMemo, useRef, type ReactNode } from 'react';
import * as THREE from 'three';
import { type AnchorFrame, type BoxSolid, type PuzzleRuntime, type Vec3 } from '@bigwalk/shared';
import { GLOW_PRIORITY, Lamp, type LampLight } from '../fx/LightPool';
import type { Game } from '../game/Game';
import { canvasTexture, gleanPosterTexture } from '../util/canvasArt';
import { pictogramTexture, type Pictogram } from '../util/pictograms';
import { StaticBatch } from '../world/StaticBatch';
import { MAT, matte } from '../world/materials';
import { damp, doorLayout, leafTravel, type DoorLayout, type DoorMotion } from './craft';

/** Places children in a puzzle anchor's local frame (local -Z forward, y = pad height). */
export function AnchorGroup({ frame, children }: { frame: AnchorFrame; children: ReactNode }) {
  return (
    <group position={[frame.x, frame.y, frame.z]} rotation={[0, frame.yaw, 0]}>
      {children}
    </group>
  );
}

export function usePuzzle<S>(game: Game, id: string): { rt: PuzzleRuntime; state: () => S } {
  const rt = game.sim.puzzles.get(id)!;
  return { rt, state: () => game.sim.puzzles.get(id)!.state as S };
}

const bulbGeo = new THREE.SphereGeometry(0.13, 16, 12);
const cageGeo = new THREE.SphereGeometry(0.19, 8, 6);
const cageMat = new THREE.MeshStandardMaterial({ color: '#1b1c1f', wireframe: true, roughness: 0.5, metalness: 0.6 });

/**
 * Heavy industrial caged indicator bulb (refs: gif_11, jun26_06). `color()` is read every frame;
 * return null for "off".
 */
export function CagedBulb({ color, position, light = false, scale = 1 }: { color: () => string | null; position: [number, number, number]; light?: boolean; scale?: number }) {
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#333', emissive: '#000', roughness: 0.3, toneMapped: false }), []);
  const lightRef = useRef<LampLight>(null);
  useFrame(() => {
    const c = color();
    // Repaint only on change (~110 bulbs re-parsing colour strings every frame adds up). Tracked on the
    // material itself so a fresh material always gets painted.
    if (c !== mat.userData.shown) {
      mat.userData.shown = c;
      if (c) {
        mat.color.set(c);
        mat.emissive.set(c);
        mat.emissiveIntensity = 2.4;
      } else {
        mat.color.set('#3a3a3a');
        mat.emissive.set('#000000');
        mat.emissiveIntensity = 0;
      }
    }
    if (lightRef.current) {
      lightRef.current.intensity = c ? 3 : 0;
      if (c) lightRef.current.color.copy(mat.emissive);
    }
  });
  // The emissive bulb (toneMapped false) is the indicator; the pooled lamp only adds a glow when it wins a slot.
  return (
    <group position={position} scale={scale}>
      <mesh geometry={bulbGeo} material={mat} />
      <mesh geometry={cageGeo} material={cageMat} />
      <mesh material={MAT.iron} position={[0, 0.2, 0]}>
        <cylinderGeometry args={[0.09, 0.11, 0.08, 12]} />
      </mesh>
      {light && <Lamp ref={lightRef} distance={7} decay={2} intensity={0} priority={GLOW_PRIORITY} />}
    </group>
  );
}

/** Mount the status bulb on the tower side of its jar, above eye height.
 * Both the carrier and the helper approach from the outer side. */
export function ReceiverLamp({ angle, color }: { angle: number; color: () => string | null }) {
  const x = -Math.cos(angle) * 1.16, z = -Math.sin(angle) * 1.16;
  return (
    <group position={[x, 0, z]}>
      <Box size={[0.07, 2.51, 0.07]} position={[0, 1.255, 0]} material={MAT.iron} />
      <CagedBulb position={[0, 2.65, 0]} color={color} />
    </group>
  );
}

/** Simple box helper in local frame. */
export function Box({ size, position, material, rotation, cast = true }: { size: [number, number, number]; position: [number, number, number]; material: THREE.Material; rotation?: [number, number, number]; cast?: boolean }) {
  return (
    <mesh position={position} rotation={rotation} material={material} castShadow={cast} receiveShadow>
      <boxGeometry args={size} />
    </mesh>
  );
}

const posterGeo = (() => {
  const g = new THREE.PlaneGeometry(1.4, 1.96);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * (366 / 512));
  return g;
})();

/** A pasted-up Glean poster (1.4 x 1.96 m) with a thin frame; faces local +Z. */
export function GleanPoster({ variant, position, rotation, scale = 1 }: { variant: number; position: [number, number, number]; rotation?: [number, number, number]; scale?: number }) {
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ map: gleanPosterTexture(variant), roughness: 0.75 }), [variant]);
  return (
    <group position={position} rotation={rotation} scale={scale}>
      <mesh material={MAT.iron} position={[0, 0, -0.02]}>
        <boxGeometry args={[1.5, 2.06, 0.03]} />
      </mesh>
      <mesh geometry={posterGeo} material={mat} />
    </group>
  );
}

// ---------------------------------------------------------------------------------------------------
// Step 2 contraptions: tactile doors, soundproof glass, yellow turnstiles and push-button pedestals.
// Each one reads authoritative shared state every frame and only ever animates toward it.
// ---------------------------------------------------------------------------------------------------

const rubber = matte('#141414', 0.96, 0);
const chrome = matte('#c9ccd1', 0.25, 0.9);
const darkSteel = matte('#2a2d31', 0.5, 0.7);
const turnstileYellow = matte('#f2c318', 0.45, 0.25);
const glassMat = new THREE.MeshStandardMaterial({
  color: '#bfe4e2',
  transparent: true,
  opacity: 0.2,
  roughness: 0.04,
  metalness: 0.3,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const hazardMat = new THREE.MeshStandardMaterial({
  map: canvasTexture('hazard-stripes', 128, (c) => {
    c.fillStyle = '#f2c318';
    c.fillRect(0, 0, 128, 128);
    c.fillStyle = '#16161a';
    for (let i = -128; i < 256; i += 32) {
      c.beginPath();
      c.moveTo(i, 0);
      c.lineTo(i + 16, 0);
      c.lineTo(i + 16 + 128, 128);
      c.lineTo(i + 128, 128);
      c.closePath();
      c.fill();
    }
  }),
  roughness: 0.7,
});
hazardMat.map!.wrapS = hazardMat.map!.wrapT = THREE.RepeatWrapping;
hazardMat.map!.repeat.set(8, 1);

const BUTTON_COLORS = { yellow: '#f2c318', red: '#d8261c', green: '#2fb24c' } as const;
export type ButtonColor = keyof typeof BUTTON_COLORS;

/** A screen-printed enamel plate (no words). Faces local +Z. `kind` may be read live. */
export function PictogramPlate({
  kind,
  position,
  rotation,
  size = 0.3,
  bg,
  ink,
  glow,
}: {
  kind: Pictogram | (() => Pictogram);
  position?: [number, number, number];
  rotation?: [number, number, number];
  size?: number;
  bg?: string;
  ink?: string;
  /** Optional reader: plate lights up (back-lit enamel) while true. */
  glow?: () => boolean;
}) {
  const read = typeof kind === 'function' ? kind : () => kind;
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ emissive: '#000000', roughness: 0.55 }), []);
  const shown = useRef('');
  useFrame(() => {
    const k = read();
    if (k !== shown.current) {
      shown.current = k;
      mat.map = mat.emissiveMap = pictogramTexture(k, bg, ink);
      mat.needsUpdate = true;
    }
    if (glow) {
      // Back-lit enamel: a warm red glow that keeps the ink readable.
      mat.emissive.set(glow() ? '#ff5a46' : '#000000');
      mat.emissiveIntensity = 0.45;
    }
  });
  return (
    <group position={position} rotation={rotation}>
      <mesh material={darkSteel} position={[0, 0, -0.012]}>
        <boxGeometry args={[size + 0.04, size + 0.04, 0.02]} />
      </mesh>
      {/* A face whose pictogram changes stays out of static batches */}
      <mesh material={mat} userData={{ noBatch: typeof kind === 'function' }}>
        <planeGeometry args={[size, size]} />
      </mesh>
    </group>
  );
}

/** Rotates a Box-solid's local frame so canonical +X spans the doorway and canonical +Z is the normal. */
function canonical(layout: DoorLayout, side: 1 | -1) {
  return layout.long === 'x' ? { rot: 0, n: side } : { rot: -Math.PI / 2, n: -side as 1 | -1 };
}

export interface SealingDoorProps {
  solid: BoxSolid;
  /** Target openness 0 (sealed) .. 1 (clear). Defaults to the shared solid's enabled flag. */
  open?: () => number;
  motion?: DoorMotion;
  /** Slide direction along the doorway width, in the solid's local axis. */
  dir?: 1 | -1;
  /** Exterior side along the solid's local normal axis. */
  side?: 1 | -1;
  /** Leaf plane offset from the solid centre toward `side` (0 = pocket door inside the wall). */
  inset?: number;
  height?: number;
  paint?: THREE.Material;
  /** Fills the doorway above the leaf up to the solid's full height. */
  lintel?: THREE.Material | null;
  glass?: boolean;
}

/**
 * Heavy industrial sealing door. Pocket doors (inset 0) vanish into the wall; exterior doors roll on a
 * top track with hangers. Black rubber weather-stripping lines the jambs, header and leading edge, a
 * steel threshold plate marks the seal line and an amber beacon spins while the leaf travels.
 */
export function SealingDoorMesh({
  solid,
  open = () => (solid.enabled === false ? 1 : 0),
  motion = 'slide',
  dir = 1,
  side = 1,
  inset = 0,
  height,
  paint = MAT.cobalt,
  lintel = null,
  glass = false,
}: SealingDoorProps) {
  const L = useMemo(() => doorLayout(solid, height), [solid, height]);
  const C = canonical(L, side);
  const W = L.width,
    H = L.height,
    T = 0.11;
  const zLeaf = C.n * inset;
  const leaf = useRef<THREE.Group>(null!);
  const beacon = useRef<THREE.Group>(null!);
  const lamp = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#4a2a05', emissive: '#ffae1a', emissiveIntensity: 0, roughness: 0.35, toneMapped: false }),
    [],
  );
  const sealLamp = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#3a0d0a', emissive: '#ff3424', emissiveIntensity: 0, roughness: 0.35, toneMapped: false }),
    [],
  );
  const st = useRef({ t: -1 });
  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    const target = open();
    const s = st.current;
    if (s.t < 0) s.t = target;
    const before = s.t;
    const step = dt / (glass ? 1.1 : 0.85);
    s.t = target > s.t ? Math.min(target, s.t + step) : Math.max(target, s.t - step);
    const tr = leafTravel(L, motion, s.t, dir);
    leaf.current.position.set(tr.along, tr.up, zLeaf);
    const moving = s.t !== before;
    beacon.current.rotation.y += moving ? dt * 9 : 0;
    lamp.emissiveIntensity = moving ? 2.6 : 0;
    sealLamp.emissiveIntensity = s.t <= 0.001 && target <= 0.001 ? 2.2 : 0;
  });
  const face = C.n * (L.thickness / 2 + 0.03);
  const parkEnd = dir * (W + 0.08);
  return (
    <group position={[solid.x, solid.y0, solid.z]} rotation={[0, solid.yaw, 0]}>
      <group rotation={[0, C.rot, 0]}>
        {/* Threshold plate and rubber weather-stripping on the jambs and header */}
        <mesh material={chrome} position={[0, 0.012, 0]} receiveShadow>
          <boxGeometry args={[W + 0.1, 0.024, Math.max(L.thickness, Math.abs(zLeaf) * 2) + 0.26]} />
        </mesh>
        {[-1, 1].map((e) => (
          <mesh key={e} material={rubber} position={[(e * W) / 2, H / 2, inset ? zLeaf - C.n * (T / 2 + 0.035) : 0]}>
            <boxGeometry args={[0.07, H, inset ? 0.05 : L.thickness + 0.02]} />
          </mesh>
        ))}
        <mesh material={rubber} position={[0, H + 0.03, inset ? zLeaf - C.n * (T / 2 + 0.035) : 0]}>
          <boxGeometry args={[W + 0.07, 0.07, inset ? 0.05 : L.thickness + 0.02]} />
        </mesh>
        {lintel && solid.y1 - solid.y0 > H + 0.08 && (
          <mesh material={lintel} position={[0, (H + 0.06 + (solid.y1 - solid.y0)) / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[W + 0.02, solid.y1 - solid.y0 - H - 0.06, L.thickness]} />
          </mesh>
        )}
        {/* Top track with end stops and wall brackets for surface-mounted leaves */}
        {inset !== 0 && (
          <group position={[0, H + 0.14, zLeaf]}>
            <mesh material={darkSteel} position={[parkEnd / 2, 0, 0]} castShadow>
              <boxGeometry args={[W * 2 + 0.3, 0.1, 0.12]} />
            </mesh>
            {[-dir * (W / 2 + 0.12), parkEnd + dir * (W / 2 + 0.12)].map((x) => (
              <mesh key={x} material={rubber} position={[x, 0, 0]}>
                <boxGeometry args={[0.08, 0.16, 0.16]} />
              </mesh>
            ))}
            {[-1, 0, 1].map((k) => (
              <mesh key={k} material={darkSteel} position={[parkEnd / 2 + k * (W + 0.05), 0.02, -zLeaf / 2]}>
                <boxGeometry args={[0.08, 0.08, Math.abs(zLeaf) + 0.1]} />
              </mesh>
            ))}
          </group>
        )}
        {/* Beacon: spins amber while the door travels; a red seal lamp shows it is locked shut */}
        <group position={[0, H + (inset ? 0.3 : 0.26), inset ? zLeaf : face]}>
          <mesh material={darkSteel} position={[0, -0.06, 0]}>
            <cylinderGeometry args={[0.09, 0.1, 0.06, 14]} />
          </mesh>
          <group ref={beacon} userData={{ noBatch: true }}>
            <mesh material={lamp}>
              <cylinderGeometry args={[0.075, 0.075, 0.13, 14]} />
            </mesh>
            <mesh material={chrome} position={[0.04, 0, 0]}>
              <boxGeometry args={[0.012, 0.11, 0.1]} />
            </mesh>
          </group>
          <mesh material={sealLamp} position={[0.24 * (dir > 0 ? -1 : 1), -0.03, 0]}>
            <sphereGeometry args={[0.05, 12, 8]} />
          </mesh>
        </group>
        {/* The leaf travels, so it stays out of the site batch and merges its own rigid parts instead */}
        <group ref={leaf} userData={{ noBatch: true }}>
          <StaticBatch>
            {glass ? (
              <GlassPane width={W} height={H} />
            ) : (
              <>
                <mesh material={paint} position={[0, H / 2, 0]} castShadow receiveShadow>
                  <boxGeometry args={[W + 0.02, H, T]} />
                </mesh>
                {[-1, 1].map((f) => (
                  <group key={f} position={[0, 0, f * (T / 2 + 0.012)]}>
                    <mesh material={hazardMat} position={[0, 0.16, 0]}>
                      <boxGeometry args={[W - 0.08, 0.22, 0.022]} />
                    </mesh>
                    {[0.42, 0.7].map((y) => (
                      <mesh key={y} material={paint} position={[0, H * y, 0]} castShadow>
                        <boxGeometry args={[W - 0.12, 0.07, 0.03]} />
                      </mesh>
                    ))}
                    <mesh material={chrome} position={[-dir * (W / 2 - 0.16), 1.05, f * 0.06]}>
                      <cylinderGeometry args={[0.022, 0.022, 0.5, 8]} />
                    </mesh>
                    {[0.85, 1.25].map((y) => (
                      <mesh key={y} material={chrome} position={[-dir * (W / 2 - 0.16), y, f * 0.03]} rotation={[Math.PI / 2, 0, 0]}>
                        <cylinderGeometry args={[0.014, 0.014, 0.06, 6]} />
                      </mesh>
                    ))}
                  </group>
                ))}
                {/* Leading and trailing rubber seals */}
                {[-1, 1].map((e) => (
                  <mesh key={e} material={rubber} position={[(e * (W + 0.02)) / 2, H / 2, 0]}>
                    <cylinderGeometry args={[0.045, 0.045, H - 0.02, 8]} />
                  </mesh>
                ))}
                <mesh material={rubber} position={[0, 0.02, 0]}>
                  <boxGeometry args={[W, 0.04, T + 0.03]} />
                </mesh>
              </>
            )}
            {inset !== 0 &&
              [-W / 3, W / 3].map((x) => (
                <group key={x} position={[x, H + 0.14, 0]}>
                  <mesh material={darkSteel} position={[0, -0.08, 0]}>
                    <boxGeometry args={[0.06, 0.16, 0.04]} />
                  </mesh>
                  <mesh material={chrome} rotation={[Math.PI / 2, 0, 0]}>
                    <cylinderGeometry args={[0.06, 0.06, 0.05, 14]} />
                  </mesh>
                </group>
              ))}
          </StaticBatch>
        </group>
      </group>
    </group>
  );
}

/** Double-glazed acoustic pane in a steel frame with thick black gaskets. Origin at the bottom centre. */
function GlassPane({ width: W, height: H }: { width: number; height: number }) {
  const f = 0.1,
    g = 0.035;
  return (
    <group>
      {[-0.03, 0.03].map((z) => (
        <mesh key={z} material={glassMat} position={[0, H / 2, z]}>
          <planeGeometry args={[W - 2 * f, H - 2 * f]} />
        </mesh>
      ))}
      {[
        [0, f / 2, W, f],
        [0, H - f / 2, W, f],
        [-W / 2 + f / 2, H / 2, f, H],
        [W / 2 - f / 2, H / 2, f, H],
      ].map(([x, y, w, h], i) => (
        <mesh key={i} material={chrome} position={[x, y, 0]} castShadow>
          <boxGeometry args={[w, h, 0.1]} />
        </mesh>
      ))}
      {[
        [0, f + g / 2, W - 2 * f, g],
        [0, H - f - g / 2, W - 2 * f, g],
        [-W / 2 + f + g / 2, H / 2, g, H - 2 * f],
        [W / 2 - f - g / 2, H / 2, g, H - 2 * f],
      ].map(([x, y, w, h], i) => (
        <mesh key={i} material={rubber} position={[x, y, 0]}>
          <boxGeometry args={[w, h, 0.12]} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * A soundproof glass partition. As a door it drops from a ceiling cassette; as a fixed wall it just
 * stands. While sealed, a back-lit "no sound" plate on its frame glows red.
 */
export function SoundproofGlassMesh({
  solid,
  sealed = () => solid.enabled !== false,
  motion = 'drop',
  height,
  side = 1,
}: {
  solid: BoxSolid;
  sealed?: () => boolean;
  motion?: 'drop' | 'static';
  height?: number;
  side?: 1 | -1;
}) {
  // A dropping pane parks in a cassette above the doorway, so pane + cassette must fit the wall height.
  const fit = motion === 'drop' ? Math.min(2.6, (solid.y1 - solid.y0 - 0.2) / 2) : solid.y1 - solid.y0;
  const L = useMemo(() => doorLayout(solid, height ?? fit), [solid, height, fit]);
  const C = canonical(L, side);
  if (motion === 'drop')
    return (
      <group>
        <SealingDoorMesh solid={solid} motion="drop" glass height={L.height} side={side} open={() => (sealed() ? 0 : 1)} />
        {/* Cassette that houses the raised pane */}
        <group position={[solid.x, solid.y0 + L.height, solid.z]} rotation={[0, solid.yaw, 0]}>
          <group rotation={[0, C.rot, 0]}>
            <mesh material={darkSteel} position={[0, L.height / 2 + 0.12, 0]} castShadow>
              <boxGeometry args={[L.width + 0.3, L.height + 0.2, Math.max(0.3, L.thickness)]} />
            </mesh>
            <PictogramPlate kind="soundproof" size={0.32} position={[0, 0.5, C.n * (Math.max(0.3, L.thickness) / 2 + 0.01)]} rotation={[0, C.n > 0 ? 0 : Math.PI, 0]} bg="#3a0d0a" glow={sealed} />
          </group>
        </group>
      </group>
    );
  return (
    <group position={[solid.x, solid.y0, solid.z]} rotation={[0, solid.yaw, 0]}>
      <group rotation={[0, C.rot, 0]}>
        <GlassPane width={L.width} height={L.height} />
        <PictogramPlate kind="soundproof" size={0.26} position={[L.width / 2 - 0.3, L.height - 0.3, C.n * 0.07]} rotation={[0, C.n > 0 ? 0 : Math.PI, 0]} bg="#3a0d0a" glow={sealed} />
      </group>
    </group>
  );
}

/**
 * Floor-to-ceiling yellow rotating turnstile spanning a shared turnstile threshold. Rotors spin with
 * the walkers who push through them; the curved cages make it read as one-way-at-a-time from afar.
 */
export function YellowTurnstileMesh({ solid, game, height = 2.5 }: { solid: BoxSolid; game: Game; height?: number }) {
  const L = useMemo(() => doorLayout(solid, height), [solid, height]);
  const C = canonical(L, 1);
  const n = Math.max(1, Math.round(L.width / 2.3));
  const cell = L.width / n;
  const r = Math.min(1.15, cell / 2 - 0.08);
  const H = L.height;
  const rotors = useRef<THREE.Group[]>([]);
  const last = useRef(new Map<string, number>());
  const spin = useRef<number[]>(Array(n).fill(0));
  useFrame(() => {
    // Offsets into the solid's frame (unrotateY inlined: no object per player per frame).
    const cos = Math.cos(solid.yaw),
      sin = Math.sin(solid.yaw);
    for (const p of game.sim.players.values()) {
      const dx = p.x - solid.x,
        dz = p.z - solid.z;
      const lx = dx * cos - dz * sin,
        lz = dx * sin + dz * cos;
      const u = L.long === 'x' ? lx : lz,
        v = L.long === 'x' ? lz : -lx;
      const prev = last.current.get(p.id);
      last.current.set(p.id, v);
      if (prev === undefined || Math.abs(u) > L.width / 2 || Math.abs(v) > r + 0.6) continue;
      const k = Math.min(n - 1, Math.max(0, Math.floor((u + L.width / 2) / cell)));
      // A body pushing a wing on one side of the post turns the rotor about its axis.
      const off = u - (-L.width / 2 + cell * (k + 0.5));
      spin.current[k] -= Math.max(-0.4, Math.min(0.4, (v - prev) / r)) * Math.sign(off || 1) * 0.8;
    }
    rotors.current.forEach((g, k) => g && (g.rotation.y += (spin.current[k] - g.rotation.y) * 0.25));
  });
  const bars = 9;
  return (
    <group position={[solid.x, solid.y0, solid.z]} rotation={[0, solid.yaw, 0]}>
      <group rotation={[0, C.rot, 0]}>
        <mesh material={turnstileYellow} position={[0, H + 0.08, 0]} castShadow>
          <boxGeometry args={[L.width + 0.2, 0.16, 2 * r + 0.4]} />
        </mesh>
        <mesh material={rubber} position={[0, H - 0.01, 0]}>
          <boxGeometry args={[L.width + 0.22, 0.03, 2 * r + 0.42]} />
        </mesh>
        {Array.from({ length: n }, (_, k) => {
          const cx = -L.width / 2 + cell * (k + 0.5);
          return (
            <group key={k} position={[cx, 0, 0]}>
              <mesh material={chrome} position={[0, 0.01, 0]} receiveShadow>
                <cylinderGeometry args={[r + 0.1, r + 0.1, 0.02, 32]} />
              </mesh>
              {/* Curved cages on both sides of the passage */}
              {[0, Math.PI].map((base) =>
                Array.from({ length: 9 }, (_, i) => {
                  const a = base + (-0.9 + (i / 8) * 1.8);
                  return (
                    <mesh key={`${base}-${i}`} material={turnstileYellow} position={[Math.cos(a) * (r + 0.08), H / 2, Math.sin(a) * (r + 0.08)]}>
                      <cylinderGeometry args={[0.028, 0.028, H, 6]} />
                    </mesh>
                  );
                }),
              )}
              {/* The rotor turns, so it stays out of the site batch and merges its 31 rigid parts on its own */}
              <group ref={(g) => void (g && (rotors.current[k] = g))} userData={{ noBatch: true }}>
                <StaticBatch>
                  <mesh material={turnstileYellow} position={[0, H / 2, 0]} castShadow>
                    <cylinderGeometry args={[0.08, 0.08, H, 12]} />
                  </mesh>
                  {[0, 1, 2].map((w) => (
                    <group key={w} rotation={[0, (w * Math.PI * 2) / 3, 0]}>
                      {Array.from({ length: bars }, (_, b) => (
                        <mesh key={b} material={turnstileYellow} position={[(r - 0.06) / 2 + 0.06, 0.2 + (b * (H - 0.4)) / (bars - 1), 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
                          <cylinderGeometry args={[0.025, 0.025, r - 0.08, 6]} />
                        </mesh>
                      ))}
                      <mesh material={turnstileYellow} position={[r - 0.04, H / 2, 0]}>
                        <cylinderGeometry args={[0.03, 0.03, H - 0.3, 6]} />
                      </mesh>
                    </group>
                  ))}
                </StaticBatch>
              </group>
            </group>
          );
        })}
      </group>
    </group>
  );
}

/**
 * Push-button furniture. Pedestals carry a slanted console with a mushroom cap; wall boxes and the big
 * Submit plunger mount flush to a wall behind them (local -Z). Faces local +Z toward the user.
 */
export function ButtonPedestal({
  at,
  yaw = 0,
  color = 'yellow',
  mount = 'pedestal',
  pictogram,
  pressed = () => false,
  floorY,
  wallGap = 0.2,
}: {
  at: Vec3;
  yaw?: number;
  color?: ButtonColor;
  mount?: 'pedestal' | 'wall' | 'plunger';
  pictogram?: Pictogram | (() => Pictogram);
  pressed?: () => boolean;
  /** Ground under a pedestal (defaults to 1.1 m below the button). */
  floorY?: number;
  /** Distance from the button face back to the wall for wall mounts. */
  wallGap?: number;
}) {
  const cap = useRef<THREE.Group>(null!);
  const capMat = useMemo(() => new THREE.MeshStandardMaterial({ color: BUTTON_COLORS[color], roughness: 0.35, emissive: BUTTON_COLORS[color], emissiveIntensity: 0 }), [color]);
  const ledMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#173a1f', emissive: '#3dff6b', emissiveIntensity: 0, toneMapped: false }), []);
  const depth = useRef(0);
  const travel = mount === 'plunger' ? 0.09 : 0.045;
  useFrame((_, dt) => {
    const on = pressed();
    depth.current = damp(depth.current, on ? 1 : 0, 26, Math.min(dt, 0.1));
    cap.current.position.z = -depth.current * travel;
    capMat.emissiveIntensity = on ? 0.35 : 0;
    ledMat.emissiveIntensity = on ? 2.4 : 0;
  });
  const capR = mount === 'plunger' ? 0.15 : 0.12;
  // The cap presses in, so it stays out of static batches (the plunger rod is shared chrome).
  const Cap = (
    <group ref={cap} userData={{ noBatch: true }}>
      <mesh material={capMat} rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.035]} castShadow>
        <cylinderGeometry args={[capR, capR * 1.05, 0.07, 20]} />
      </mesh>
      <mesh material={capMat} position={[0, 0, 0.07]} scale={[1, 1, 0.45]}>
        <sphereGeometry args={[capR, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
      </mesh>
      {mount === 'plunger' && (
        <mesh material={chrome} rotation={[Math.PI / 2, 0, 0]} position={[0, 0, -0.12]}>
          <cylinderGeometry args={[0.03, 0.03, 0.2, 10]} />
        </mesh>
      )}
    </group>
  );
  const bezel = (
    <mesh material={chrome} rotation={[Math.PI / 2, 0, 0]} position={[0, 0, -0.005]}>
      <torusGeometry args={[capR + 0.02, 0.018, 8, 24]} />
    </mesh>
  );
  if (mount === 'pedestal') {
    const h = floorY === undefined ? 1.1 : Math.max(0.3, at.y - floorY);
    return (
      <group position={[at.x, at.y, at.z]} rotation={[0, yaw, 0]}>
        <mesh material={darkSteel} position={[0, -h + 0.02, -0.05]} receiveShadow>
          <boxGeometry args={[0.42, 0.04, 0.42]} />
        </mesh>
        <mesh material={MAT.iron} position={[0, -h / 2 - 0.08, -0.05]} castShadow>
          <cylinderGeometry args={[0.06, 0.075, h - 0.12, 12]} />
        </mesh>
        <group rotation={[-0.55, 0, 0]}>
          <mesh material={darkSteel} position={[0, -0.02, -0.11]} castShadow>
            <boxGeometry args={[0.46, 0.4, 0.2]} />
          </mesh>
          <mesh material={rubber} position={[0, -0.02, -0.005]}>
            <boxGeometry args={[0.44, 0.38, 0.012]} />
          </mesh>
          <group position={[0, 0.05, 0]}>
            {bezel}
            {Cap}
          </group>
          {pictogram && <PictogramPlate kind={pictogram} size={0.13} position={[-0.13, -0.15, 0.004]} />}
          <mesh material={ledMat} position={[0.15, -0.15, 0.01]}>
            <sphereGeometry args={[0.025, 10, 8]} />
          </mesh>
        </group>
      </group>
    );
  }
  const big = mount === 'plunger';
  const bw = big ? 0.5 : 0.36,
    bh = big ? 0.62 : 0.48;
  return (
    <group position={[at.x, at.y, at.z]} rotation={[0, yaw, 0]}>
      <mesh material={big ? MAT.iron : turnstileYellow} position={[0, big ? 0.05 : 0.06, -wallGap / 2 - 0.02]} castShadow>
        <boxGeometry args={[bw, bh, wallGap]} />
      </mesh>
      {bezel}
      {Cap}
      {pictogram && <PictogramPlate kind={pictogram} size={big ? 0.2 : 0.15} position={[0, big ? 0.26 : 0.2, 0.002]} bg={big ? '#1d2a33' : '#16161a'} />}
      <mesh material={ledMat} position={[bw / 2 - 0.06, -bh / 2 + 0.12, 0.004]}>
        <sphereGeometry args={[0.022, 10, 8]} />
      </mesh>
    </group>
  );
}
