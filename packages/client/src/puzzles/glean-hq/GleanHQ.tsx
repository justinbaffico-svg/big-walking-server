import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { HQ, NPCS, npcPose, type GleanHqState, type PlayerState } from '@bigwalk/shared';
import { BigWalkAvatar } from '../../character/BigWalkAvatar';
import type { Game } from '../../game/Game';
import { GLEAN_BLUE, gleanPosterTexture, gleanSignTexture } from '../../util/canvasArt';
import { MAT, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { AnchorGroup, Box, usePuzzle } from '../common';

/**
 * Glean HQ: a white-and-indigo glass office with a rooftop wordmark, a marigold-garlanded entrance,
 * posters, flags, a plaza with a fountain, a chai cart and the "Ask Glean" kiosk — plus the crowd of
 * salespeople, engineers and customers who wander it (talk to them with the interact button).
 */

const ID = 'glean-hq';

function cropUV(g: THREE.BufferGeometry, u1: number, vSpan: number): THREE.BufferGeometry {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * u1, 1 - (1 - uv.getY(i)) * vSpan);
  return g;
}

function Npc({ game, k }: { game: Game; k: number }) {
  const { rt, state } = usePuzzle<GleanHqState>(game, ID);
  const npc = NPCS[k];
  const p = useMemo<PlayerState>(
    () => ({
      id: `npc:${k}`,
      name: npc.name,
      palette: 0,
      isBot: true,
      x: 0,
      y: rt.geom.frame.y,
      z: 0,
      vy: 0,
      grounded: true,
      yaw: 0,
      pitch: 0,
      speed: 0,
      pose: 'stand',
      brace: false,
      ridingOn: null,
      carrying: null,
      holding: null,
      pointing: false,
      zoom: false,
      signal: 0,
      signalUntil: 0,
      channel: 1,
      talking: false,
      jumpAt: -10,
      tp: 0,
    }),
    [k, npc.name, rt.geom.frame.y],
  );
  const source = () => {
    const s = state();
    const pose = npcPose(rt.geom.frame, k, s.routeT[k]);
    const t = game.sim.time;
    const paused = t < s.pausedUntil[k];
    p.x = pose.x;
    p.z = pose.z;
    p.y = game.sim.physics.groundAt(pose.x, pose.z, rt.geom.frame.y + 1);
    p.yaw = paused ? s.faceYaw[k] : pose.yaw;
    p.speed = paused || !pose.moving ? 0 : npc.speed;
    // A little wave hello when you start chatting; salespeople gesture at the kiosk.
    p.signal = paused && s.pausedUntil[k] - t > 5.6 ? 1 : 0;
    p.talking = paused;
    return p;
  };
  return <BigWalkAvatar game={game} id={`npc:${k}`} source={source} look={npc.look} />;
}

export function GleanHQ({ game }: { game: Game }) {
  const { rt } = usePuzzle<GleanHqState>(game, ID);
  const frame = rt.geom.frame;
  const indigo = useMemo(() => matte(GLEAN_BLUE, 0.5, 0.1), []);
  const white = useMemo(() => matte('#f4f3ef', 0.6), []);
  const glass = useMemo(() => new THREE.MeshStandardMaterial({ color: '#7fa6d9', roughness: 0.08, metalness: 0.6, envMapIntensity: 1 }), []);
  const paving = useMemo(() => matte('#ddd2bd', 0.9), []);
  const water = useMemo(() => new THREE.MeshStandardMaterial({ color: '#3fb8d6', roughness: 0.05, metalness: 0.2 }), []);
  const sign = useMemo(() => new THREE.MeshStandardMaterial({ map: gleanSignTexture('स्वागत है  ·  Welcome to Glean HQ'), transparent: true, alphaTest: 0.1, side: THREE.DoubleSide, roughness: 0.4 }), []);
  const signGeo = useMemo(() => cropUV(new THREE.PlaneGeometry(14, 4.5), 1, 340 / 1024), []);
  const posters = useMemo(() => [0, 1, 2, 3].map((v) => new THREE.MeshStandardMaterial({ map: gleanPosterTexture(v), roughness: 0.7 })), []);
  const posterGeo = useMemo(() => cropUV(new THREE.PlaneGeometry(1.4, 1.96), 366 / 512, 1), []);
  const screen = useMemo(() => new THREE.MeshBasicMaterial({ map: gleanSignTexture('Browse island tips'), toneMapped: false }), []);
  const screenGeo = useMemo(() => cropUV(new THREE.PlaneGeometry(0.8, 0.27), 1, 340 / 1024), []);
  // Made once: an inline material here was a new (leaked) one on every re-render.
  const sprayMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#bfefff', transparent: true, opacity: 0.6, roughness: 0.1 }), []);
  const spray = useRef<THREE.Mesh>(null!);
  const flags = useRef<THREE.Mesh[]>([]);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    spray.current.scale.y = 1 + Math.sin(t * 6) * 0.08;
    flags.current.forEach((f, i) => f && (f.rotation.y = Math.sin(t * 2 + i) * 0.25));
  });

  const { hx, hz, z: bz, height } = HQ;
  const front = bz + hz;
  return (
    <>
      <AnchorGroup frame={frame}>
        {/* The campus is one batch; only the flags and the fountain spray move. */}
        <StaticBatch>
          {/* Plaza */}
          <mesh position={[0, 0.02, 4]} rotation={[-Math.PI / 2, 0, 0]} material={paving} receiveShadow>
            <circleGeometry args={[13, 48]} />
          </mesh>
          {/* The office: white frame, glass curtain wall, indigo bands */}
          <Box size={[hx * 2, height, hz * 2]} position={[0, height / 2, bz]} material={white} />
          <mesh position={[0, height / 2 + 0.3, front + 0.02]} material={glass}>
            <planeGeometry args={[hx * 2 - 1.2, height - 2.2]} />
          </mesh>
          {Array.from({ length: 11 }, (_, i) => (
            <Box key={i} size={[0.08, height - 2.2, 0.08]} position={[-hx + 0.6 + i * ((hx * 2 - 1.2) / 10), height / 2 + 0.3, front + 0.05]} material={MAT.iron} cast={false} />
          ))}
          {[3.3, 6.3].map((y) => (
            <Box key={y} size={[hx * 2 + 0.1, 0.35, 0.2]} position={[0, y, front + 0.08]} material={indigo} />
          ))}
          <Box size={[hx * 2 + 0.4, 0.5, hz * 2 + 0.4]} position={[0, height + 0.25, bz]} material={indigo} />
          {/* Rooftop sign */}
          <mesh geometry={signGeo} material={sign} position={[0, height + 3, front - 0.4]} />
          <Box size={[0.15, 2.8, 0.15]} position={[-5, height + 1.4, front - 0.5]} material={MAT.iron} />
          <Box size={[0.15, 2.8, 0.15]} position={[5, height + 1.4, front - 0.5]} material={MAT.iron} />
          {/* Entrance: doors, canopy, marigold garland */}
          <Box size={[3.2, 2.6, 0.1]} position={[0, 1.3, front + 0.06]} material={matte('#1b2238', 0.2, 0.5)} cast={false} />
          <Box size={[4.6, 0.25, 2.4]} position={[0, 3, front + 1.1]} material={indigo} />
          {[-2.1, 2.1].map((x) => (
            <Box key={x} size={[0.15, 3, 0.15]} position={[x, 1.5, front + 2.2]} material={MAT.steel} />
          ))}
          <mesh position={[0, 2.85, front + 2.3]} material={matte('#ff8a1e', 0.8)}>
            <torusGeometry args={[2.1, 0.09, 6, 30, Math.PI]} />
          </mesh>
          {[-1.2, 0, 1.2].map((x) => (
            <mesh key={x} position={[x, 2.4, front + 2.32]} material={matte(x ? '#f2c318' : '#ff8a1e', 0.8)}>
              <cylinderGeometry args={[0.07, 0.07, 0.8, 6]} />
            </mesh>
          ))}
          {/* Posters on the facade */}
          {[-8.8, -5.4, 5.4, 8.8].map((x, i) => (
            <mesh key={x} geometry={posterGeo} material={posters[i]} position={[x, 1.6, front + 0.09]} />
          ))}
          {/* Flags: Glean, Glean, and the tricolour (the flags themselves wave every frame) */}
          {[-11.5, -9.8, 9.8].map((x, i) => (
            <group key={x} position={[x, 0, front + 3.5]}>
              <Box size={[0.08, 7, 0.08]} position={[0, 3.5, 0]} material={MAT.steel} />
              <mesh ref={(m) => void (m && (flags.current[i] = m))} position={[0.75, 6.4, 0]} material={i < 2 ? indigo : MAT.white} userData={{ noBatch: true }}>
                <planeGeometry args={[1.5, 0.95]} />
              </mesh>
              {i === 2 && (
                <>
                  <mesh position={[0.75, 6.72, 0.01]} material={matte('#ff9933', 0.8)}>
                    <planeGeometry args={[1.5, 0.32]} />
                  </mesh>
                  <mesh position={[0.75, 6.08, 0.01]} material={matte('#138808', 0.8)}>
                    <planeGeometry args={[1.5, 0.32]} />
                  </mesh>
                  <mesh position={[0.75, 6.4, 0.012]} material={matte('#000080', 0.8)}>
                    <ringGeometry args={[0.09, 0.12, 24]} />
                  </mesh>
                </>
              )}
            </group>
          ))}
          {/* Fountain */}
          <group position={[HQ.fountain.x, 0, HQ.fountain.z]}>
            <mesh position={[0, 0.3, 0]} material={white} castShadow receiveShadow>
              <cylinderGeometry args={[HQ.fountain.r, HQ.fountain.r + 0.1, 0.6, 32, 1, true]} />
            </mesh>
            <mesh position={[0, 0.5, 0]} rotation={[-Math.PI / 2, 0, 0]} material={water}>
              <circleGeometry args={[HQ.fountain.r - 0.05, 32]} />
            </mesh>
            <mesh position={[0, 0.9, 0]} material={indigo}>
              <cylinderGeometry args={[0.18, 0.3, 0.9, 12]} />
            </mesh>
            <mesh ref={spray} position={[0, 1.6, 0]} material={sprayMat} userData={{ noBatch: true }}>
              <coneGeometry args={[0.5, 1.2, 16, 1, true]} />
            </mesh>
          </group>
          {/* Chai cart */}
          <group position={[HQ.chai.x, 0, HQ.chai.z]} rotation={[0, 0.4, 0]}>
            <Box size={[3.2, 1.1, 1.8]} position={[0, 0.55, 0]} material={matte('#8a5a33', 0.8)} />
            <Box size={[3.4, 0.08, 2.0]} position={[0, 1.12, 0]} material={MAT.lightWood} />
            {[-1.5, 1.5].map((x) => (
              <Box key={x} size={[0.08, 1.6, 0.08]} position={[x, 1.9, -0.8]} material={MAT.wood} />
            ))}
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Box key={i} size={[0.56, 0.06, 2.2]} position={[-1.4 + i * 0.56, 2.75, -0.1]} rotation={[0.2, 0, 0]} material={matte(i % 2 ? '#f2c318' : '#d92b2b', 0.8)} />
            ))}
            <mesh position={[0.6, 1.35, 0]} material={MAT.steel}>
              <cylinderGeometry args={[0.18, 0.22, 0.4, 12]} />
            </mesh>
            {[-0.6, -0.3, 0].map((x) => (
              <mesh key={x} position={[x, 1.22, 0.4]} material={matte('#f2efe8', 0.6)}>
                <cylinderGeometry args={[0.05, 0.04, 0.12, 8]} />
              </mesh>
            ))}
          </group>
          {/* "Ask Glean" kiosk */}
          <group position={[HQ.kiosk.x, 0, HQ.kiosk.z]}>
            <Box size={[0.9, 1.25, 0.7]} position={[0, 0.62, 0]} material={indigo} />
            <mesh geometry={screenGeo} material={screen} position={[0, 1.15, 0.36]} rotation={[-0.4, 0, 0]} />
          </group>
          {/* Benches and potted palms */}
          {[
            [-4, 11.4, 0],
            [4.5, 11, 0.3],
            [-11, 6, 1.3],
          ].map(([x, z, r], i) => (
            <group key={i} position={[x, 0, z]} rotation={[0, r, 0]}>
              <Box size={[2.2, 0.1, 0.6]} position={[0, 0.48, 0]} material={MAT.lightWood} />
              <Box size={[2.2, 0.5, 0.08]} position={[0, 0.75, 0.3]} material={MAT.lightWood} />
              {[-0.9, 0.9].map((bx) => (
                <Box key={bx} size={[0.08, 0.48, 0.5]} position={[bx, 0.24, 0]} material={MAT.iron} />
              ))}
            </group>
          ))}
          {[-12, 12].map((x) => (
            <group key={x} position={[x, 0, front + 0.8]}>
              <mesh position={[0, 0.4, 0]} material={MAT.terracotta}>
                <cylinderGeometry args={[0.5, 0.38, 0.8, 14]} />
              </mesh>
              <mesh position={[0, 1.3, 0]} material={matte('#3f7a2a', 0.8)}>
                <sphereGeometry args={[0.8, 12, 8]} />
              </mesh>
            </group>
          ))}
        </StaticBatch>
      </AnchorGroup>
      {NPCS.map((_, k) => (
        <Npc key={k} game={game} k={k} />
      ))}
    </>
  );
}
