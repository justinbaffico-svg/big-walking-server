import { KeyStationPlate, locateStationKey } from '../KeyStationPlate';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import {
  KIOSK,
  PALETTES,
  STAIR_RAILS,
  TOWER,
  TOWER_POT_ANGLES,
  kioskOpening,
  terrainHeight,
  towerStairs,
  type BoxSolid,
  type RedTowerState,
} from '@bigwalk/shared';
import { Lamp } from '../../fx/LightPool';
import type { Game } from '../../game/Game';
import { drawIslandMap, landBounds } from '../../util/islandArt';
import { MAT, emissive, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { AnchorGroup, Box, PictogramPlate, ReceiverLamp, usePuzzle } from '../common';
import { drumArc, helixTreads, helixY } from '../craft';

/**
 * The Red Tower (refs: research evidence 07 and 10): a crimson shaft flaring into an upside-down cone,
 * wrapped in a walkable two-turn spiral stair with treads, stringers, a helicoid soffit and handrails
 * over the shared guard-rail solids. Five glass-jarred receivers ring the roof deck. Down the path the
 * Map Room holds a lit island diorama, and a blue circular kiosk keeps the backpack and hip belt.
 */

const potGeo = (() => {
  const pts = [new THREE.Vector2(0.001, 0), new THREE.Vector2(0.38, 0), new THREE.Vector2(0.55, 0.45), new THREE.Vector2(0.62, 0.85), new THREE.Vector2(0.7, 0.92), new THREE.Vector2(0.62, 0.95), new THREE.Vector2(0.52, 0.6), new THREE.Vector2(0.1, 0.3)];
  return new THREE.LatheGeometry(pts, 28);
})();

const crimson = matte('#b8241c', 0.8);
const crimsonDark = matte('#7e1712', 0.85);
const nosing = matte('#e9bd14', 0.6, 0.1);
const concrete = matte('#a49d92', 0.95);
const railMat = matte('#7e1712', 0.45, 0.4);
// Constant glows (Map Room pendants, kiosk ceiling): one shared material each, never re-made on re-render.
const pendantGlow = emissive('#ffe2b0', 2.2);
const kioskGlow = emissive('#fff3d6', 1.2);
const SHAFT_TOP = 8;
const CONE_TOP_R = 6.4;
const coneR = (y: number) => (y <= SHAFT_TOP ? TOWER.r : TOWER.r + ((y - SHAFT_TOP) / (TOWER.h - 0.3 - SHAFT_TOP)) * (CONE_TOP_R - TOWER.r));
const RING_YS = [10.2, 12.4, 14.6, 16.8, 19.0];
const STAIR_IN = 7.08,
  STAIR_OUT = 9.28;

export function RedTower({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<RedTowerState>(game, 'red-tower');
  // Restored saves return a loose blank to the tower base, not the roof: the plate names where it really is.
  const keyWhere = () => locateStationKey(game.sim.items.values(), 'red-tower', game.sim.puzzles.get('red-tower') ?? rt);
  const frame = rt.geom.frame;
  const ringGlow = useMemo(() => RING_YS.map(() => new THREE.MeshStandardMaterial({ color: '#3a0d0a', emissive: '#ff3a24', emissiveIntensity: 0, roughness: 0.5, toneMapped: false })), []);
  const lampMat = useMemo(() => emissive('#ffd6a0', 0), []);
  const beamMat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#ff6a4a', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }), []);
  const beams = useRef<THREE.Group>(null!);

  useFrame(({ clock }) => {
    const s = state();
    const filled = s.pots.filter(Boolean).length;
    ringGlow.forEach((m, i) => {
      const on = s.poweredAt !== null ? s.power * RING_YS.length > i : i < filled;
      m.emissiveIntensity = on ? 1.6 + (s.poweredAt !== null ? Math.sin(clock.elapsedTime * 2 - i * 0.7) * 0.5 : 0) : 0;
    });
    const lit = s.poweredAt !== null && s.power >= 1;
    lampMat.emissiveIntensity = lit ? 3 : 0;
    beamMat.opacity = lit ? 0.16 : 0;
    beams.current.rotation.y = clock.elapsedTime * 0.6;
  });

  return (
    <>
      <AnchorGroup frame={frame}>
        {/* The tower and its stair draw as a few merged meshes; the rings, beacon and bulbs only change colour. */}
        <StaticBatch>
          {/* Plinth, shaft and the upside-down cone */}
          <mesh position={[0, 0.1, 0]} material={MAT.darkConcrete} castShadow receiveShadow>
            <cylinderGeometry args={[TOWER.r + 0.4, TOWER.r + 0.7, 2.2, 32]} />
          </mesh>
          <mesh position={[0, SHAFT_TOP / 2, 0]} material={crimson} castShadow receiveShadow>
            <cylinderGeometry args={[TOWER.r, TOWER.r, SHAFT_TOP, 32]} />
          </mesh>
          <mesh position={[0, (SHAFT_TOP + TOWER.h - 0.3) / 2, 0]} material={crimson} castShadow receiveShadow>
            <cylinderGeometry args={[CONE_TOP_R, TOWER.r, TOWER.h - 0.3 - SHAFT_TOP, 48, 1]} />
          </mesh>
          <group rotation-y={-0.3}>
            <Box size={[2.55, 2.55, 0.4]} position={[0, 2.75, TOWER.r - 0.03]} material={crimsonDark} />
            <KeyStationPlate state={state} keyWhere={keyWhere} at={[0, 2.75, TOWER.r + 0.176]} width={2.4} />
          </group>
          {/* Fins down the cone and power rings that fill as gourds are seated */}
          {Array.from({ length: 8 }, (_, k) => {
            const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
            const len = Math.hypot(TOWER.h - 0.3 - SHAFT_TOP, CONE_TOP_R - TOWER.r);
            const tilt = Math.atan2(CONE_TOP_R - TOWER.r, TOWER.h - 0.3 - SHAFT_TOP);
            const mid = (TOWER.r + CONE_TOP_R) / 2 + 0.06;
            return (
              <group key={k} rotation={[0, -a, 0]}>
                <mesh material={crimsonDark} position={[mid, (SHAFT_TOP + TOWER.h - 0.3) / 2, 0]} rotation={[0, 0, -tilt]} castShadow>
                  <boxGeometry args={[0.16, len, 0.22]} />
                </mesh>
              </group>
            );
          })}
          {RING_YS.map((y, i) => (
            <mesh key={i} material={ringGlow[i]} position={[0, y, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[coneR(y) + 0.03, 0.1, 8, 64]} />
            </mesh>
          ))}
          {/* Roof deck, curb, landing from the stair and the beacon lamp */}
          <mesh position={[0, TOWER.h - 0.15, 0]} material={crimsonDark} receiveShadow castShadow>
            <cylinderGeometry args={[7.3, 7.3, 0.3, 64]} />
          </mesh>
          <mesh position={[0, TOWER.h + 0.12, 0]} material={crimson}>
            <cylinderGeometry args={[7.3, 7.3, 0.24, 64, 1, true]} />
          </mesh>
          <Box size={[2.4, 0.2, 2.2]} position={[0, TOWER.h - 0.2, 7.8]} material={crimsonDark} />
          <mesh position={[0, TOWER.h + 0.2, 0]} material={MAT.iron}>
            <cylinderGeometry args={[1.2, 1.4, 0.4, 24]} />
          </mesh>
          <mesh position={[0, TOWER.h + 1.2, 0]} material={lampMat}>
            <sphereGeometry args={[0.8, 20, 14]} />
          </mesh>
          <mesh position={[0, TOWER.h + 1.2, 0]}>
            <sphereGeometry args={[0.95, 10, 6]} />
            <meshStandardMaterial color="#1b1c1f" wireframe />
          </mesh>
          {/* Turns every frame */}
          <group ref={beams} position={[0, TOWER.h + 1.2, 0]} userData={{ noBatch: true }}>
            {[0, Math.PI].map((a) => (
              <mesh key={a} rotation={[0, a, Math.PI / 2]} position={[Math.cos(a) * 9, 0, -Math.sin(a) * 9]} material={beamMat}>
                <coneGeometry args={[2.4, 18, 20, 1, true]} />
              </mesh>
            ))}
          </group>
          {/* Receiver pots; their glass jars and hold buttons come from the shared mechanics */}
          {TOWER_POT_ANGLES.map((a, k) => {
            const x = Math.cos(a) * TOWER.potR;
            const z = Math.sin(a) * TOWER.potR;
            return (
              <group key={k} position={[x, TOWER.h, z]}>
                <mesh geometry={potGeo} material={MAT.terracotta} castShadow receiveShadow />
                <ReceiverLamp angle={a} color={() => (state().pots[k] ? '#ff3a24' : null)} />
              </group>
            );
          })}
          <SpiralStair />
        </StaticBatch>
        <MapRoom game={game} state={state} />
      </AnchorGroup>
      <GearKiosk game={game} at={rt.geom.points.kiosk} />
    </>
  );
}

/** Annular sector used for every tread, centred on angle 0. */
function sectorGeometry(r0: number, r1: number, span: number, thickness: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const n = 6;
  for (let i = 0; i <= n; i++) {
    const a = -span / 2 + (span * i) / n;
    if (i === 0) s.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
    else s.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
  }
  for (let i = n; i >= 0; i--) {
    const a = -span / 2 + (span * i) / n;
    s.lineTo(Math.cos(a) * r0, Math.sin(a) * r0);
  }
  const g = new THREE.ExtrudeGeometry(s, { depth: thickness, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  return g;
}

/** Ribbon following the helix between two radii (soffit) or two heights (stringer). */
function helixRibbon(stairs: Array<{ a: number; y: number }>, from: number, to: number, mode: 'radial' | 'vertical', r: number, y0: number, y1: number): THREE.BufferGeometry {
  const a0 = stairs[from].a,
    a1 = stairs[to].a;
  const N = (to - from) * 3;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= N; i++) {
    const a = a0 + ((a1 - a0) * i) / N;
    const y = helixY(stairs, a);
    const c = Math.cos(a),
      s = Math.sin(a);
    if (mode === 'radial') pos.push(c * y0, y + y1, s * y0, c * r, y + y1, s * r);
    else pos.push(c * r, y + y0, s * r, c * r, y + y1, s * r);
    if (i < N) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function railCurve(stairs: Array<{ a: number; y: number }>, from: number, to: number, r: number, h: number): THREE.TubeGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = from; i <= to; i++) {
    const a = stairs[i].a;
    pts.push(new THREE.Vector3(Math.cos(a) * r, stairs[i].y + h, Math.sin(a) * r));
  }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), (to - from) * 3, 0.045, 8, false);
}

/**
 * Two-turn spiral stair. The shared chord ramps remain the walking surface; treads, stringers and the
 * soffit follow the same helix, and the handrails sit exactly over the shared body-only rail solids.
 */
function SpiralStair() {
  const stairs = useMemo(() => towerStairs(), []);
  const treads = useMemo(() => helixTreads(stairs, 2), [stairs]);
  const last = stairs.length - 1;
  const parts = useMemo(() => {
    const span = treads[0].span;
    const tread = new THREE.InstancedMesh(sectorGeometry(STAIR_IN, STAIR_OUT, span + 0.004, 0.18), crimsonDark, treads.length);
    const edge = new THREE.InstancedMesh(new THREE.BoxGeometry(STAIR_OUT - STAIR_IN - 0.1, 0.03, 0.06), nosing, treads.length);
    const m = new THREE.Matrix4(),
      q = new THREE.Quaternion(),
      e = new THREE.Euler();
    treads.forEach((t, i) => {
      q.setFromEuler(e.set(0, -t.a, 0));
      m.compose(new THREE.Vector3(0, t.top - 0.18, 0), q, new THREE.Vector3(1, 1, 1));
      tread.setMatrixAt(i, m);
      // Yellow nosing on the lower (leading) edge of each tread.
      const a = t.a - t.span / 2 + 0.03,
        rm = (STAIR_IN + STAIR_OUT) / 2;
      m.compose(new THREE.Vector3(Math.cos(a) * rm, t.top + 0.005, Math.sin(a) * rm), q, new THREE.Vector3(1, 1, 1));
      edge.setMatrixAt(i, m);
    });
    tread.castShadow = tread.receiveShadow = true;
    // Balusters at every stair point that carries a rail.
    const posts: Array<[number, number, number]> = [];
    for (let i = STAIR_RAILS.outerFrom; i <= last; i++) {
      const a = stairs[i].a;
      posts.push([Math.cos(a) * STAIR_RAILS.outerR, stairs[i].y, Math.sin(a) * STAIR_RAILS.outerR]);
      if (i <= STAIR_RAILS.innerTo) posts.push([Math.cos(a) * STAIR_RAILS.innerR, stairs[i].y, Math.sin(a) * STAIR_RAILS.innerR]);
    }
    const baluster = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.028, 0.028, 1.0, 6), railMat, posts.length);
    posts.forEach(([x, y, z], i) => baluster.setMatrixAt(i, m.makeTranslation(x, y + 0.5, z)));
    // Radial struts cantilever the inner stringer off the shaft and cone.
    const strutIdx = Array.from({ length: Math.floor(last / 6) }, (_, k) => k * 6 + 3);
    const strut = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.22, 0.2), crimson, strutIdx.length);
    strutIdx.forEach((i, k) => {
      const a = stairs[i].a,
        y = stairs[i].y - 0.42;
      const r0 = coneR(Math.max(0, y)) - 0.05,
        len = STAIR_IN - r0 + 0.1;
      q.setFromEuler(e.set(0, -a, 0));
      m.compose(new THREE.Vector3(Math.cos(a) * (r0 + len / 2), y, Math.sin(a) * (r0 + len / 2)), q, new THREE.Vector3(len, 1, 1));
      strut.setMatrixAt(k, m);
    });
    return {
      tread,
      edge,
      baluster,
      strut,
      soffit: helixRibbon(stairs, 0, last, 'radial', STAIR_OUT, STAIR_IN, -0.36),
      outer: helixRibbon(stairs, 0, last, 'vertical', STAIR_OUT + 0.02, -0.4, 0.04),
      inner: helixRibbon(stairs, 0, last, 'vertical', STAIR_IN - 0.02, -0.4, 0.04),
      railOut: railCurve(stairs, STAIR_RAILS.outerFrom, last, STAIR_RAILS.outerR, 1.02),
      midOut: railCurve(stairs, STAIR_RAILS.outerFrom, last, STAIR_RAILS.outerR, 0.52),
      railIn: railCurve(stairs, STAIR_RAILS.innerFrom, STAIR_RAILS.innerTo, STAIR_RAILS.innerR, 1.02),
      midIn: railCurve(stairs, STAIR_RAILS.innerFrom, STAIR_RAILS.innerTo, STAIR_RAILS.innerR, 0.52),
    };
  }, [stairs, treads, last]);
  useEffect(
    () => () => {
      for (const v of Object.values(parts)) if ('dispose' in v) (v as { dispose(): void }).dispose();
    },
    [parts],
  );
  const doubleRed = useMemo(() => matte('#8a1a13', 0.85).clone(), []);
  doubleRed.side = THREE.DoubleSide;
  return (
    <group>
      <primitive object={parts.tread} />
      <primitive object={parts.edge} />
      <primitive object={parts.baluster} />
      <primitive object={parts.strut} />
      <mesh geometry={parts.soffit} material={doubleRed} receiveShadow />
      <mesh geometry={parts.outer} material={doubleRed} castShadow />
      <mesh geometry={parts.inner} material={doubleRed} />
      {[parts.railOut, parts.midOut, parts.railIn, parts.midIn].map((g, i) => (
        <mesh key={i} geometry={g} material={railMat} castShadow />
      ))}
    </group>
  );
}

/** Map Room shell, lock, interior and the live island diorama. Local frame of the tower anchor. */
function MapRoom({ game, state }: { game: Game; state: () => RedTowerState }) {
  const X = TOWER.mapX,
    Z = TOWER.mapZ;
  const rt = game.sim.puzzles.get('red-tower')!;
  const L = rt.geom.frame;
  const wallOut = useMemo(() => matte('#b8241c', 0.85), []);
  const wallIn = useMemo(() => matte('#9c1c22', 0.92), []);
  const floorMat = useMemo(() => matte('#8a5a33', 0.8), []);
  const lockLamp = useRef<THREE.MeshStandardMaterial>(null!);
  const lock = rt.geom.interactables.find((it) => it.id === 'tower:map-lock')!;
  const posterMat = useMemo(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 512, height: 512 });
    drawIslandMap(c.getContext('2d')!, 512, [...game.sim.puzzles.values()].map((r) => r.geom.frame));
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.9 });
  }, [game]);
  useFrame(() => {
    lockLamp.current.emissive.set(rt.geom.doors?.find((d) => d.id === 'tower:map-door')?.enabled === false ? '#3dff6b' : '#ff3424');
  });
  // Shared solids drawn as architecture: plinth, steps, walls and roof.
  const solids = rt.geom.solids.filter((b): b is BoxSolid => b.kind === 'box' && !b.id && b.x > L.x + X - 5.5 && b.z > L.z + Z - 6);
  // The room and its diorama merge into one compact batch (24 m from the tower, so batched apart from it).
  return (
    <StaticBatch>
      {solids.map((b, i) => {
        const lx = b.x - L.x,
          lz = b.z - L.z,
          y0 = b.y0 - L.y,
          y1 = b.y1 - L.y;
        const isRoof = y0 >= 3.9,
          isTable = Math.abs(y1 - 1) < 1e-6 && Math.abs(y0) < 1e-6,
          isStep = y1 < -0.01 && b.hz < 0.5;
        if (isTable) return null;
        const mat = isRoof ? crimsonDark : y1 <= 0.01 ? concrete : wallOut;
        return (
          <mesh key={i} position={[lx, (y0 + y1) / 2, lz]} rotation={[0, b.yaw - L.yaw, 0]} material={mat} castShadow={!isStep} receiveShadow>
            <boxGeometry args={[b.hx * 2, y1 - y0, b.hz * 2]} />
          </mesh>
        );
      })}
      {/* Interior lining, floor boards and a parapet with a cornice */}
      <Box size={[7.7, 0.02, 9.7]} position={[X, 0.012, Z]} material={floorMat} cast={false} />
      <Box size={[0.02, 3.9, 9.6]} position={[X - 3.84, 2, Z]} material={wallIn} cast={false} />
      <Box size={[0.02, 3.9, 9.6]} position={[X + 3.84, 2, Z]} material={wallIn} cast={false} />
      <Box size={[7.6, 3.9, 0.02]} position={[X, 2, Z - 4.84]} material={wallIn} cast={false} />
      {[-1, 1].map((sx) => (
        <Box key={sx} size={[0.3, 0.45, 10.3]} position={[X + sx * 4.0, 4.42, Z]} material={crimson} />
      ))}
      {[-1, 1].map((sz) => (
        <Box key={sz} size={[8.3, 0.45, 0.3]} position={[X, 4.42, Z + sz * 5.0]} material={crimson} />
      ))}
      <Box size={[8.6, 0.12, 10.6]} position={[X, 4.2, Z]} material={MAT.iron} />
      {/* Pendant lamps */}
      {[-2, 2].map((dz) => (
        <group key={dz} position={[X, 3.4, Z + dz]}>
          <mesh material={MAT.iron} position={[0, 0.35, 0]}>
            <cylinderGeometry args={[0.012, 0.012, 0.7, 4]} />
          </mesh>
          <mesh material={MAT.iron}>
            <coneGeometry args={[0.32, 0.25, 16, 1, true]} />
          </mesh>
          <mesh material={pendantGlow} position={[0, -0.08, 0]}>
            <sphereGeometry args={[0.11, 12, 8]} />
          </mesh>
        </group>
      ))}
      <Lamp position={[X, 3.0, Z - 1]} color="#ffd9a8" intensity={14} distance={11} decay={1.7} />
      {/* Survey map poster on the back wall */}
      <group position={[X, 2.2, Z - 4.82]}>
        <Box size={[2.3, 2.3, 0.05]} position={[0, 0, 0]} material={MAT.wood} />
        <mesh material={posterMat} position={[0, 0, 0.03]}>
          <planeGeometry args={[2.1, 2.1]} />
        </mesh>
      </group>
      {/* Door furniture: map sign over the lintel and the red key lock */}
      <PictogramPlate kind="map" size={0.55} position={[X, 3.45, Z + 5.17]} bg="#7e1712" />
      <group position={[lock.x - L.x, lock.y - L.y, lock.z - L.z]}>
        <mesh material={MAT.iron} position={[0, 0, -0.06]}>
          <boxGeometry args={[0.36, 0.5, 0.12]} />
        </mesh>
        <mesh material={MAT.yellow} position={[0, 0, 0.005]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.1, 0.1, 0.03, 20]} />
        </mesh>
        <mesh position={[0, 0, 0.022]}>
          <boxGeometry args={[0.03, 0.12, 0.01]} />
          <meshBasicMaterial color="#050505" />
        </mesh>
        <mesh position={[0, 0.19, 0.005]}>
          <sphereGeometry args={[0.035, 10, 8]} />
          <meshStandardMaterial ref={lockLamp} color="#200" emissive="#ff3424" emissiveIntensity={2} toneMapped={false} />
        </mesh>
        <PictogramPlate kind="key-cuts" size={0.3} position={[0, 0.48, -0.0]} bg="#7e1712" />
      </group>
      <Diorama game={game} at={[X, 0, Z - 1]} />
    </StaticBatch>
  );
}

const MINI = 2.3;
const MINI_V = 0.008;

/**
 * The walk-in island diorama (ref: evidence 10): a vertex-coloured terrain relief on a heavy table
 * ringed by a red lattice rail, with a status lamp on every puzzle site (red waiting, green solved)
 * and a little bead for each walker.
 */
function Diorama({ game, at }: { game: Game; at: [number, number, number] }) {
  // Fit the land (not the whole sea square) to the table so the relief reads at walking distance.
  const view = useMemo(() => landBounds(), []);
  const relief = useMemo(() => {
    const n = 140;
    const geo = new THREE.PlaneGeometry(MINI, MINI, n, n);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const deep = new THREE.Color('#1f4f78'),
      shallow = new THREE.Color('#3c86a8'),
      sand = new THREE.Color('#d9c48d'),
      grass = new THREE.Color('#7f9a4c'),
      forest = new THREE.Color('#4f6e3a'),
      rock = new THREE.Color('#a39a8a'),
      c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = view.cx + (pos.getX(i) / MINI) * view.half * 2,
        z = view.cz + (pos.getZ(i) / MINI) * view.half * 2,
        h = terrainHeight(x, z);
      pos.setY(i, Math.max(-0.4, h) * MINI_V);
      if (h < -0.4) c.copy(deep).lerp(shallow, Math.max(0, Math.min(1, (h + 6) / 6)));
      else if (h < 1.5) c.copy(sand);
      else if (h < 18) c.copy(grass).lerp(forest, (h - 1.5) / 16.5);
      else c.copy(forest).lerp(rock, Math.min(1, (h - 18) / 25));
      colors.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    return geo;
  }, [view]);
  useEffect(() => () => relief.dispose(), [relief]);
  const lattice = useMemo(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 128, height: 32 });
    const x = c.getContext('2d')!;
    x.clearRect(0, 0, 128, 32);
    x.strokeStyle = '#c42a1e';
    x.lineWidth = 4;
    for (let i = -32; i < 160; i += 16) {
      x.beginPath();
      x.moveTo(i, 0);
      x.lineTo(i + 32, 32);
      x.moveTo(i + 32, 0);
      x.lineTo(i, 32);
      x.stroke();
    }
    x.fillStyle = '#c42a1e';
    x.fillRect(0, 0, 128, 4);
    x.fillRect(0, 28, 128, 4);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.repeat.set(3, 1);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
  const latticeMat = useMemo(() => new THREE.MeshStandardMaterial({ map: lattice, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6 }), [lattice]);
  const sites = useMemo(() => [...game.sim.puzzles.values()].filter((r) => !r.plugin.rewardless), [game]);
  const towers = useMemo(() => [...game.sim.puzzles.values()].filter((r) => r.plugin.rewardless), [game]);
  const toMini = (x: number, z: number): [number, number, number] => [((x - view.cx) / (view.half * 2)) * MINI, Math.max(0, terrainHeight(x, z)) * MINI_V, ((z - view.cz) / (view.half * 2)) * MINI];
  const beads = useRef<THREE.Mesh[]>([]);
  const beadMats = useMemo(() => PALETTES.map((p) => new THREE.MeshStandardMaterial({ color: p.thorax, emissive: p.thorax, emissiveIntensity: 0.4 })), []);
  useFrame(({ clock }) => {
    const players = [...game.sim.players.values()];
    beads.current.forEach((b, i) => {
      if (!b) return;
      const p = players[i];
      b.visible = !!p;
      if (!p) return;
      const [x, y, z] = toMini(p.x, p.z);
      b.position.set(x, y + 0.035 + Math.abs(Math.sin(clock.elapsedTime * 3 + i)) * 0.015, z);
      b.material = beadMats[p.palette % beadMats.length];
    });
  });
  const [tx, , tz] = at;
  return (
    <group position={[tx, 0, tz]}>
      {/* Heavy table on the shared 4 x 2.6 m table solid */}
      <Box size={[4.0, 0.12, 2.6]} position={[0, 0.94, 0]} material={MAT.wood} />
      {[
        [-1.85, -1.15],
        [1.85, -1.15],
        [-1.85, 1.15],
        [1.85, 1.15],
      ].map(([x, z]) => (
        <Box key={`${x}${z}`} size={[0.16, 0.88, 0.16]} position={[x, 0.44, z]} material={MAT.wood} />
      ))}
      <Box size={[3.7, 0.5, 2.3]} position={[0, 0.5, 0]} material={MAT.iron} cast={false} />
      <group position={[0, 1.0, -0.05]}>
        <mesh geometry={relief} position={[0, 0.02, 0]} receiveShadow castShadow>
          <meshStandardMaterial vertexColors roughness={0.9} />
        </mesh>
        <mesh position={[0, 0.0, 0]}>
          <boxGeometry args={[MINI + 0.06, 0.04, MINI + 0.06]} />
          <meshStandardMaterial color="#2b6e96" roughness={0.25} metalness={0.1} />
        </mesh>
        {/* Puzzle site lamps */}
        {sites.map((r) => {
          const [x, y, z] = toMini(r.geom.frame.x, r.geom.frame.z);
          return (
            <group key={r.plugin.id} position={[x, y + 0.02, z]}>
              <mesh material={MAT.iron} position={[0, 0.04, 0]}>
                <cylinderGeometry args={[0.006, 0.006, 0.08, 5]} />
              </mesh>
              <SiteLamp solved={() => r.solved} />
            </group>
          );
        })}
        {towers.map((r) => {
          const [x, y, z] = toMini(r.geom.frame.x, r.geom.frame.z);
          return (
            <mesh key={r.plugin.id} position={[x, y + 0.08, z]} material={r.plugin.id === 'red-tower' ? crimson : MAT.white}>
              <coneGeometry args={[0.035, 0.16, 10]} />
            </mesh>
          );
        })}
        {/* Walker beads move, show and swap material every frame: never merged */}
        {Array.from({ length: 8 }, (_, i) => (
          <mesh key={i} ref={(m) => void (m && (beads.current[i] = m))} visible={false} userData={{ noBatch: true }}>
            <sphereGeometry args={[0.02, 10, 8]} />
          </mesh>
        ))}
      </group>
      {/* Red lattice rail around the table edge */}
      {[
        [0, -1.3, 4.0, 0],
        [0, 1.3, 4.0, 0],
        [-2.0, 0, 2.6, Math.PI / 2],
        [2.0, 0, 2.6, Math.PI / 2],
      ].map(([x, z, w, r], i) => (
        <mesh key={i} position={[x, 1.15, z]} rotation={[0, r, 0]} material={latticeMat}>
          <planeGeometry args={[w, 0.3]} />
        </mesh>
      ))}
      {[
        [-2, -1.3],
        [2, -1.3],
        [-2, 1.3],
        [2, 1.3],
      ].map(([x, z]) => (
        <mesh key={`${x}${z}`} material={crimson} position={[x, 1.17, z]}>
          <cylinderGeometry args={[0.03, 0.03, 0.34, 6]} />
        </mesh>
      ))}
    </group>
  );
}

/** A glowing bead on a pin: red while a puzzle waits, green once solved (pulses gently). */
function SiteLamp({ solved }: { solved: () => boolean }) {
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#ff3424', emissive: '#ff3424', emissiveIntensity: 1.6, toneMapped: false }), []);
  useFrame(({ clock }) => {
    const c = solved() ? '#3dff6b' : '#ff3424';
    mat.color.set(c);
    mat.emissive.set(c);
    mat.emissiveIntensity = 1.4 + Math.sin(clock.elapsedTime * 3) * 0.4;
  });
  return (
    <mesh material={mat} position={[0, 0.1, 0]}>
      <sphereGeometry args={[0.028, 12, 8]} />
    </mesh>
  );
}

/**
 * Small blue circular kiosk (ref: evidence 20) on its own terrain pad: a drum wall with porthole
 * windows over the shared wall solids, a domed roof and a display counter holding the gear.
 */
function GearKiosk({ game, at }: { game: Game; at: { x: number; y: number; z: number } }) {
  const rt = game.sim.puzzles.get('red-tower')!;
  const f = rt.geom.frame;
  const open = kioskOpening();
  const blue = useMemo(() => matte('#2d6fd6', 0.55, 0.15), []);
  const blueDark = useMemo(() => matte('#1d4a96', 0.6, 0.15), []);
  // Darker navy inside the drum so the open doorway reads from outside.
  const drumIn = useMemo(() => {
    const m = matte('#173a78', 0.8).clone();
    m.side = THREE.BackSide;
    return m;
  }, []);
  // One glass for the three portholes, so they merge.
  const glass = useMemo(() => new THREE.MeshStandardMaterial({ color: '#132235', roughness: 0.1, metalness: 0.5, side: THREE.DoubleSide }), []);
  const { thetaStart, thetaLength: arc } = drumArc(open, KIOSK.openArc);
  // Nothing in the kiosk moves: its own compact batch on its pad.
  return (
    <StaticBatch position={[at.x, at.y, at.z]} rotation={[0, f.yaw, 0]}>
      <mesh material={concrete} position={[0, -0.24, 0]} receiveShadow>
        <cylinderGeometry args={[KIOSK.r, KIOSK.r + 0.15, 0.72, 40]} />
      </mesh>
      <mesh material={MAT.white} position={[0, 0.125, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[KIOSK.r - 0.03, 0.03, 6, 48]} />
      </mesh>
      {[blue, drumIn].map((m, i) => (
        <mesh key={i} material={m} position={[0, 0.12 + (KIOSK.wallH - 0.12) / 2, 0]} castShadow={i === 0} receiveShadow>
          <cylinderGeometry args={[KIOSK.wallR + (i ? -0.02 : 0.02), KIOSK.wallR + (i ? -0.02 : 0.02), KIOSK.wallH - 0.12, 48, 1, true, thetaStart, arc]} />
        </mesh>
      ))}
      {/* Porthole windows */}
      {[0.25, 0.5, 0.75].map((t) => {
        const a = open + KIOSK.openArc / 2 + arc * t;
        return (
          <group key={t} position={[Math.cos(a) * (KIOSK.wallR + 0.02), 1.7, Math.sin(a) * (KIOSK.wallR + 0.02)]} rotation={[0, Math.PI / 2 - a, 0]}>
            <mesh material={MAT.white}>
              <torusGeometry args={[0.32, 0.05, 8, 24]} />
            </mesh>
            <mesh material={glass}>
              <circleGeometry args={[0.31, 24]} />
            </mesh>
          </group>
        );
      })}
      {/* Door jambs at the opening */}
      {[-1, 1].map((sgn) => {
        const a = open + (sgn * KIOSK.openArc) / 2;
        return (
          <mesh key={sgn} material={MAT.white} position={[Math.cos(a) * KIOSK.wallR, KIOSK.wallH / 2, Math.sin(a) * KIOSK.wallR]}>
            <boxGeometry args={[0.16, KIOSK.wallH, 0.16]} />
          </mesh>
        );
      })}
      {/* Roof: deck, yellow fascia, shallow cone and finial */}
      <mesh material={blueDark} position={[0, KIOSK.wallH + 0.08, 0]} castShadow>
        <cylinderGeometry args={[3.15, 3.15, 0.16, 48]} />
      </mesh>
      <mesh material={MAT.yellow} position={[0, KIOSK.wallH + 0.08, 0]}>
        <cylinderGeometry args={[3.17, 3.17, 0.12, 48, 1, true]} />
      </mesh>
      <mesh material={blue} position={[0, KIOSK.wallH + 0.46, 0]} castShadow>
        <coneGeometry args={[3.0, 0.6, 48, 1, true]} />
      </mesh>
      <mesh material={MAT.yellow} position={[0, KIOSK.wallH + 0.82, 0]}>
        <sphereGeometry args={[0.16, 14, 10]} />
      </mesh>
      {/* Gear sign over the doorway */}
      <group position={[Math.cos(open) * 3.18, KIOSK.wallH + 0.08, Math.sin(open) * 3.18]} rotation={[0, Math.PI / 2 - open, 0]}>
        <PictogramPlate kind="gear-fit" size={0.5} position={[0, 0.0, 0.02]} bg="#1d4a96" />
      </group>
      {/* Display counter on the shared counter solid */}
      <Box size={[2.5, KIOSK.counterTop, 0.84]} position={[0, KIOSK.counterTop / 2, 0]} material={blueDark} />
      <Box size={[2.58, 0.04, 0.92]} position={[0, KIOSK.counterTop + 0.02, 0]} material={MAT.white} />
      <mesh material={kioskGlow} position={[0, KIOSK.wallH - 0.05, 0]}>
        <cylinderGeometry args={[0.5, 0.5, 0.05, 24]} />
      </mesh>
    </StaticBatch>
  );
}
