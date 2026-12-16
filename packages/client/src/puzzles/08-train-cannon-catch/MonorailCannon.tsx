import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { CANNON, FAR, ballistics, farFrame, terrainHeight, type CannonState } from '@bigwalk/shared';
import { Lamp } from '../../fx/LightPool';
import type { Game } from '../../game/Game';
import { GourdMesh } from '../../items/Items';
import { clockFaceTexture, meshTexture } from '../../util/canvasArt';
import { MAT, emissive, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { AnchorGroup, Box, CagedBulb, GleanPoster, usePuzzle } from '../common';

/**
 * Puzzle 08 — terracotta monorail station with a curved blue corrugated canopy, yellow slatted bench,
 * analog clock and pendant lamp (ref: bigwalk_jun26_06), a swivelling pneumatic cannon with yaw /
 * elevation handwheels and angle quadrants, the blue tubular monorail on a red beam arcing over the
 * river gorge, and the far red platform with three cushioned nets and a green receiver pot.
 */

const potGeo = (() => {
  const pts = [new THREE.Vector2(0.001, 0), new THREE.Vector2(0.4, 0), new THREE.Vector2(0.56, 0.4), new THREE.Vector2(0.6, 0.75), new THREE.Vector2(0.68, 0.82), new THREE.Vector2(0.6, 0.86), new THREE.Vector2(0.5, 0.55), new THREE.Vector2(0.1, 0.3)];
  return new THREE.LatheGeometry(pts, 28);
})();
const netGeo = (() => {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    pts.push(new THREE.Vector2(Math.max(0.001, Math.sin(t * Math.PI * 0.5) * FAR.netR), -Math.cos(t * Math.PI * 0.5) * 0.45));
  }
  return new THREE.LatheGeometry(pts, 24);
})();

function Handwheel({ spin }: { spin: (w: THREE.Group) => void }) {
  const ref = useRef<THREE.Group>(null!);
  useFrame(() => spin(ref.current));
  // The wheel turns as a whole: kept out of the station batch, its spokes merge inside it.
  return (
    <group ref={ref} userData={{ noBatch: true }}>
      <StaticBatch>
        <mesh material={MAT.yellow} castShadow>
          <torusGeometry args={[0.26, 0.035, 8, 24]} />
        </mesh>
        {[0, 1, 2, 3, 4].map((k) => (
          <mesh key={k} material={MAT.yellow} rotation={[0, 0, (k / 5) * Math.PI * 2]} position={[0, 0, 0]}>
            <boxGeometry args={[0.03, 0.5, 0.03]} />
          </mesh>
        ))}
        <mesh material={MAT.iron} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.06, 0.06, 0.1, 10]} />
        </mesh>
      </StaticBatch>
    </group>
  );
}

/** Quarter-circle angle gauge with five notches and a needle. */
function Quadrant({ value }: { value: () => number }) {
  const needle = useRef<THREE.Group>(null!);
  useFrame(() => {
    needle.current.rotation.z = Math.PI / 4 - (value() / (CANNON.steps - 1)) * (Math.PI / 2);
  });
  return (
    <group>
      <mesh material={MAT.white}>
        <circleGeometry args={[0.24, 20, Math.PI / 4, Math.PI / 2]} />
      </mesh>
      {[0, 1, 2, 3, 4].map((k) => {
        const a = Math.PI * 0.75 - (k / 4) * (Math.PI / 2);
        return (
          <mesh key={k} material={MAT.black} position={[Math.cos(a) * 0.2, Math.sin(a) * 0.2, 0.005]} rotation={[0, 0, a]}>
            <planeGeometry args={[0.06, 0.012]} />
          </mesh>
        );
      })}
      <group ref={needle} position={[0, 0, 0.01]} userData={{ noBatch: true }}>
        <mesh material={MAT.safetyRed} position={[0, 0.1, 0]}>
          <planeGeometry args={[0.018, 0.2]} />
        </mesh>
      </group>
    </group>
  );
}

export function MonorailCannon({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<CannonState>(game, '08-train-cannon-catch');
  const frame = rt.geom.frame;
  const B = useMemo(() => farFrame(frame.yaw), [frame.yaw]);
  const g = rt.geom;
  const terracotta = useMemo(() => matte('#b8361f', 0.9), []);
  const canopy = useMemo(() => new THREE.MeshStandardMaterial({ color: '#2b58b8', roughness: 0.5, metalness: 0.35, side: THREE.DoubleSide }), []);
  const blueTube = useMemo(() => matte('#1f3f9a', 0.35, 0.4), []);
  const netMat = useMemo(() => {
    const t = meshTexture().clone();
    t.repeat.set(10, 3);
    t.needsUpdate = true;
    return new THREE.MeshStandardMaterial({ map: t, alphaTest: 0.4, transparent: false, side: THREE.DoubleSide, color: '#e8e0c8', roughness: 0.9 });
  }, []);
  const green = useMemo(() => matte('#2e8a3a', 0.6), []);
  const lampMat = useMemo(() => emissive('#ffe2a0', 2.4), []);
  const yawGroup = useRef<THREE.Group>(null!);
  const pitchGroup = useRef<THREE.Group>(null!);
  const recoil = useRef<THREE.Group>(null!);
  const secondHand = useRef<THREE.Group>(null!);
  const gondola = useRef<THREE.Group>(null!);
  const gondolaGourd = useRef<THREE.Group>(null!);
  const smooth = useRef({ yaw: 0, pitch: 0 });
  const sweetBallistics = useRef<{ sweet: number; b: ReturnType<typeof ballistics> } | null>(null);

  // Monorail: from the station's side to the far platform, sagging a little over the gorge.
  const track = useMemo(() => {
    const a = g.points.gondolaA;
    const b = g.points.gondolaB;
    const mid = new THREE.Vector3((a.x + b.x) / 2, Math.max(a.y, b.y) - 1.2, (a.z + b.z) / 2);
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(a.x, a.y, a.z),
      new THREE.Vector3(a.x + (mid.x - a.x) * 0.4, a.y - 0.3, a.z + (mid.z - a.z) * 0.4),
      mid,
      new THREE.Vector3(b.x + (mid.x - b.x) * 0.4, b.y - 0.3, b.z + (mid.z - b.z) * 0.4),
      new THREE.Vector3(b.x, b.y, b.z),
    ]);
    const rail = new THREE.CatmullRomCurve3(curve.points.map((p) => p.clone().add(new THREE.Vector3(0, 0.42, 0))));
    const tube = new THREE.TubeGeometry(rail, 80, 0.16, 10, false);
    const beam = new THREE.TubeGeometry(curve, 80, 0.3, 4, false);
    const pillars: Array<{ x: number; z: number; top: number; bottom: number }> = [];
    for (let i = 1; i < 6; i++) {
      const p = curve.getPoint(i / 6);
      pillars.push({ x: p.x, z: p.z, top: p.y - 0.25, bottom: Math.min(terrainHeight(p.x, p.z), 0) - 3 });
    }
    return { curve, tube, beam, pillars };
  }, [g]);

  useFrame(({ clock }, dt) => {
    const s = state();
    const t = game.sim.time;
    if (!sweetBallistics.current || sweetBallistics.current.sweet !== s.sweet) sweetBallistics.current = { sweet: s.sweet, b: ballistics(frame, s.sweet) };
    const b = sweetBallistics.current.b;
    const sm = smooth.current;
    const k = Math.min(1, dt * 5);
    sm.yaw += (b.yaws[s.yaw] - sm.yaw) * k;
    sm.pitch += (b.pitches[s.pitch] - sm.pitch) * k;
    yawGroup.current.rotation.y = -sm.yaw;
    pitchGroup.current.rotation.x = sm.pitch;
    const since = t - s.firedAt;
    recoil.current.position.z = since < 0.5 ? Math.sin(Math.min(1, since * 6) * Math.PI) * 0.25 : 0;
    // Station clock: ticks along normally; after a shot the hand sweeps the red 12-second sector.
    const timer = game.sim.items.get(s.timerId);
    const live = timer?.fuseEnd != null && !s.solved;
    const sec = live ? Math.min(CANNON.fuse, t - s.firedAt) : Math.floor(clock.elapsedTime) % 60;
    secondHand.current.rotation.z = -(sec / 60) * Math.PI * 2;
    // Gondola: parked at the far platform until the solve, then glides home with the gourd.
    const ride = s.solved ? Math.min(1, (t - s.solvedAt) / CANNON.gondolaSeconds) : 0;
    const u = 1 - (ride * ride * (3 - 2 * ride));
    const p = track.curve.getPoint(Math.min(0.98, Math.max(0.02, u)));
    const tan = track.curve.getTangent(Math.min(0.98, Math.max(0.02, u)));
    gondola.current.position.set(p.x, p.y + 0.3, p.z);
    gondola.current.rotation.y = Math.atan2(tan.x, tan.z);
    gondolaGourd.current.visible = s.solved && !s.rewarded;
  });

  const pv = {...CANNON.pivot,y:CANNON.pivot.y-3};
  return (
    <>
      {/* The station is one batch; the cannon, handwheels, gauge needles and clock hand move and stay out of it. */}
      <AnchorGroup frame={frame}><StaticBatch><group position={[0,3,0]}>
        {/* Station platform + steps */}
        <Box size={[8, 1.6, 7.2]} position={[0, 0.2, -2.6]} material={terracotta} />
        <Box size={[3.2, 0.34, 0.6]} position={[0, 0.5, 1.3]} material={terracotta} />
        <Box size={[3.2, 0.34, 0.6]} position={[0, 0.17, 1.9]} material={terracotta} />
        {/* Curved blue corrugated canopy on two bent posts */}
        <mesh position={[-2.6, 1.4, -0.9]} rotation={[0, 0, Math.PI / 2]} material={canopy} castShadow>
          <cylinderGeometry args={[2.8, 2.8, 3.0, 28, 1, true, Math.PI * 0.05, Math.PI * 0.55]} />
        </mesh>
        {[-3.9, -1.3].map((x) => (
          <group key={x}>
            <mesh position={[x, 2.4, 0.6]} material={MAT.steel} castShadow>
              <cylinderGeometry args={[0.07, 0.07, 2.8, 10]} />
            </mesh>
          </group>
        ))}
        {/* Yellow slatted bench */}
        <group position={[-2.6, 1.0, -1.2]}>
          {[0, 1, 2, 3].map((i) => (
            <Box key={i} size={[2.3, 0.05, 0.11]} position={[0, 0.45, -0.18 + i * 0.13]} material={MAT.yellow} />
          ))}
          {[0, 1, 2].map((i) => (
            <Box key={i} size={[2.3, 0.1, 0.04]} position={[0, 0.65 + i * 0.14, 0.27]} material={MAT.yellow} />
          ))}
          {[-1, 1].map((sx) => (
            <Box key={sx} size={[0.06, 0.45, 0.5]} position={[sx * 1.05, 0.22, 0]} material={MAT.yellow} />
          ))}
        </group>
        {/* Analog clock + pendant lamp on a post */}
        <group position={[1.8, 1.0, 0.55]}>
          <Box size={[0.08, 2.4, 0.08]} position={[0, 1.2, 0]} material={MAT.steel} />
          <group position={[0, 2.1, 0.08]}>
            <mesh rotation={[Math.PI / 2, 0, 0]} material={MAT.cobalt}>
              <cylinderGeometry args={[0.32, 0.32, 0.1, 28]} />
            </mesh>
            <mesh position={[0, 0, 0.056]}>
              <circleGeometry args={[0.28, 28]} />
              <meshStandardMaterial map={clockFaceTexture()} roughness={0.6} />
            </mesh>
            <group ref={secondHand} position={[0, 0, 0.065]} userData={{ noBatch: true }}>
              <mesh material={MAT.safetyRed} position={[0, 0.1, 0]}>
                <planeGeometry args={[0.015, 0.24]} />
              </mesh>
            </group>
          </group>
          <Box size={[0.9, 0.05, 0.05]} position={[-0.45, 2.5, 0]} material={MAT.steel} />
          <mesh position={[-0.9, 2.3, 0]} material={MAT.iron}>
            <cylinderGeometry args={[0.08, 0.3, 0.2, 16, 1, true]} />
          </mesh>
          <mesh position={[-0.9, 2.2, 0]} material={lampMat}>
            <sphereGeometry args={[0.08, 10, 8]} />
          </mesh>
          <Lamp position={[-0.9, 2.0, 0]} intensity={6} distance={8} decay={1.8} color="#ffd890" />
        </group>
        {/* Railings along the sides */}
        {[-4, 4].map((x) => (
          <group key={x}>
            <mesh position={[x, 2.0, -2.6]} rotation={[Math.PI / 2, 0, 0]} material={MAT.steel}>
              <cylinderGeometry args={[0.035, 0.035, 7, 6]} />
            </mesh>
            {[-5.6, -2.6, 0.4].map((z) => (
              <mesh key={z} position={[x, 1.5, z]} material={MAT.steel}>
                <cylinderGeometry args={[0.035, 0.035, 1.0, 6]} />
              </mesh>
            ))}
          </group>
        ))}
        {/* Red-framed station ad panel (ref: jun26_06) — currently showing Glean */}
        <Box size={[1.7, 2.3, 0.12]} position={[3.2, 2.35, 0.55]} material={MAT.safetyRed} />
        <GleanPoster variant={2} position={[3.2, 2.35, 0.63]} scale={1} />
        <Box size={[0.08, 1.4, 0.08]} position={[3.2, 0.7 + 0.5, 0.55]} material={MAT.steel} />
        <mesh geometry={potGeo} material={green} position={[-2,1,-3]} castShadow receiveShadow/>
        {/* Timer rack (a crate) */}
        <Box size={[0.7, 0.55, 0.7]} position={[-3.0, 1.27, -2.6]} material={MAT.lightWood} />
        {/* Cannon: turret, swivel, elevating barrel, handwheels, quadrants, fire plunger */}
        <mesh position={[pv.x, 1.35, pv.z]} material={MAT.cobalt} castShadow>
          <cylinderGeometry args={[0.5, 0.6, 0.7, 20]} />
        </mesh>
        {/* Swivels as a whole; its yoke merges inside it, the barrel pitches and recoils on its own */}
        <group ref={yawGroup} position={[pv.x, pv.y, pv.z]} userData={{ noBatch: true }}>
          <StaticBatch>
            <Box size={[0.9, 0.25, 0.5]} position={[0, -0.25, 0]} material={MAT.blueSteel} />
            {[-0.38, 0.38].map((x) => (
              <Box key={x} size={[0.1, 0.5, 0.3]} position={[x, 0, 0]} material={MAT.blueSteel} />
            ))}
          </StaticBatch>
          <group ref={pitchGroup}>
            <group ref={recoil}>
              <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, -0.55]} material={blueTube} castShadow>
                <cylinderGeometry args={[0.2, 0.25, 1.9, 18]} />
              </mesh>
              <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, -1.5]} material={MAT.safetyRed}>
                <torusGeometry args={[0.21, 0.05, 8, 18]} />
              </mesh>
              <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.45]} material={MAT.steel}>
                <cylinderGeometry args={[0.28, 0.28, 0.3, 18]} />
              </mesh>
            </group>
          </group>
        </group>
        {/* Breech cradle where the timer is loaded */}
        <mesh position={[pv.x, 1.7, pv.z + 0.75]} material={MAT.iron}>
          <cylinderGeometry args={[0.3, 0.2, 0.18, 16, 1, true]} />
        </mesh>
        <group position={[-1.15, 1.75, pv.z + 0.35]} rotation={[0, Math.PI / 2, 0]}>
          <Handwheel spin={(w) => void (w.rotation.z = (state().yaw / CANNON.steps) * Math.PI * 2)} />
        </group>
        <group position={[-1.15, 2.2, pv.z + 0.35]} rotation={[0, -Math.PI / 2, 0]}>
          <Quadrant value={() => state().yaw} />
        </group>
        <group position={[1.15, 1.75, pv.z + 0.35]} rotation={[0, -Math.PI / 2, 0]}>
          <Handwheel spin={(w) => void (w.rotation.z = (state().pitch / CANNON.steps) * Math.PI * 2)} />
        </group>
        <group position={[1.15, 2.2, pv.z + 0.35]} rotation={[0, Math.PI / 2, 0]}>
          <Quadrant value={() => state().pitch} />
        </group>
        {[-1.15, 1.15].map((x) => (
          <Box key={x} size={[0.12, 0.75, 0.12]} position={[x, 1.37, pv.z + 0.35]} material={MAT.iron} />
        ))}
        <group position={[2.1, 1.0, pv.z + 1.2]}>
          <Box size={[0.35, 0.5, 0.35]} position={[0, 0.25, 0]} material={MAT.safetyRed} />
          <mesh position={[0, 0.6, 0]} material={MAT.iron}>
            <cylinderGeometry args={[0.03, 0.03, 0.25, 8]} />
          </mesh>
          <Box size={[0.36, 0.06, 0.06]} position={[0, 0.72, 0]} material={MAT.safetyRed} />
        </group>
        <CagedBulb
          position={[2.1, 2.05, pv.z + 1.2]}
          color={() => {
            const s = state();
            if (s.solved) return '#3dff6b';
            if (s.loaded) return '#ffb02e';
            return null;
          }}
        />
      </group>
      {Array.from({length:12},(_,i)=><Box key={i} size={[3.2,(i+1)/3,.6]} position={[0,(i+1)/6,7.6-i*.55]} material={terracotta}/>)}
      </StaticBatch></AnchorGroup>

      {/* Monorail beam, blue tube and pillars down into the gorge (a batch of their own between the platforms) */}
      <StaticBatch>
        <mesh geometry={track.beam} material={terracotta} castShadow receiveShadow />
        <mesh geometry={track.tube} material={blueTube} castShadow />
        {track.pillars.map((p, i) => (
          <mesh key={i} position={[p.x, (p.top + p.bottom) / 2, p.z]} material={terracotta} castShadow>
            <cylinderGeometry args={[0.35, 0.5, p.top - p.bottom, 10]} />
          </mesh>
        ))}
      </StaticBatch>
      {/* The gondola rides the track after the solve: never batched */}
      <group ref={gondola}>
        <Box size={[0.9, 0.8, 1.3]} position={[0, -0.75, 0]} material={MAT.safetyRed} />
        <Box size={[0.95, 0.1, 1.35]} position={[0, -0.32, 0]} material={MAT.white} />
        <Box size={[0.08, 0.35, 0.08]} position={[0, -0.18, 0]} material={MAT.iron} />
        <group ref={gondolaGourd} position={[0, -0.05, 0]} scale={0.8}>
          <GourdMesh color="#d92b2b" />
        </group>
      </group>

      {/* Far platform: three nets and the green receiver pot (static, batched apart from the station) */}
      <AnchorGroup frame={B.frame}>
        <StaticBatch>
          <Box size={[FAR.half * 2, FAR.top + 0.6, FAR.depth * 2]} position={[0, (FAR.top - 0.6) / 2, 0]} material={terracotta} />
          <Box size={[0.7, FAR.top / 2 + 0.6, 4]} position={[-FAR.half - 0.35, (FAR.top / 2 - 0.6) / 2, 0]} material={terracotta} />
          <Box size={[0.7, FAR.top / 2 + 0.6, 4]} position={[FAR.half + 0.35, (FAR.top / 2 - 0.6) / 2, 0]} material={terracotta} />
          <Box size={[4, FAR.top / 2 + 0.6, 0.7]} position={[0, (FAR.top / 2 - 0.6) / 2, -FAR.depth - 0.35]} material={terracotta} />
          {FAR.netX.map((x) => (
            <group key={x} position={[x, FAR.top + 0.55, 0]}>
              <mesh geometry={netGeo} material={netMat} castShadow />
              <mesh rotation={[Math.PI / 2, 0, 0]} material={MAT.yellow}>
                <torusGeometry args={[FAR.netR, 0.06, 8, 32]} />
              </mesh>
              {[0, 1, 2, 3].map((k) => {
                const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
                return (
                  <mesh key={k} position={[Math.cos(a) * FAR.netR, -0.28, Math.sin(a) * FAR.netR]} material={MAT.iron}>
                    <cylinderGeometry args={[0.04, 0.04, 0.56, 6]} />
                  </mesh>
                );
              })}
            </group>
          ))}
          {/* Track end buffer */}
          <Box size={[0.8, 2.6, 0.8]} position={[-FAR.half - 0.6, FAR.top + 0.7, 2]} material={terracotta} />
        </StaticBatch>
      </AnchorGroup>
    </>
  );
}
