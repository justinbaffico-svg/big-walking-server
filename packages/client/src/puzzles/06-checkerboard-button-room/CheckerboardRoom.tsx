import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { ROOM, SWITCHES, liveWindow, type CheckerState } from '@bigwalk/shared';
import { Lamp } from '../../fx/LightPool';
import type { Game } from '../../game/Game';
import { checkerTexture } from '../../util/canvasArt';
import { MAT, emissive, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { AnchorGroup, Box, CagedBulb, GleanPoster, usePuzzle } from '../common';

/**
 * Puzzle 06 — brutalist concrete room with a red-and-white checkerboard floor, an open skylight with
 * iron bars and a timber beam, a yellow pendant lamp, 24 little yellow switch boxes (floor, chest and
 * stack-height) with red buttons and status LEDs, a wave-counter bulb row + dot-matrix countdown over
 * the door, and a hazard-striped vault door (ref: bigwalk_gameplay_gif_11).
 */

const R = ROOM.half;
const H = ROOM.wallH;
const boxGeo = new THREE.BoxGeometry(0.36, 0.28, 0.14);
const floorBoxGeo = new THREE.BoxGeometry(0.4, 0.1, 0.3);
const buttonGeo = new THREE.CylinderGeometry(0.06, 0.07, 0.07, 14);
// Big enough to spot across the 12 m room in first person; lit switches also swell during warn / live.
const ledGeo = new THREE.SphereGeometry(0.085, 12, 10);
const COUNTDOWN_DOTS = 20;

function hazardTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f2c318';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#16161a';
  for (let i = -4; i < 8; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 32, 0);
    ctx.lineTo(i * 32 + 16, 0);
    ctx.lineTo(i * 32 + 16 + 128, 128);
    ctx.lineTo(i * 32 + 128, 128);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function CheckerboardRoom({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<CheckerState>(game, '06-checkerboard-button-room');
  const frame = rt.geom.frame;
  const floorMat = useMemo(() => {
    const t = checkerTexture().clone();
    t.repeat.set(1.5, 1.5);
    t.needsUpdate = true;
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.55 });
  }, []);
  const hazard = useMemo(() => new THREE.MeshStandardMaterial({ map: hazardTexture(), roughness: 0.7 }), []);
  const switchYellow = useMemo(() => matte('#f0c419', 0.5, 0.05), []);
  const buttonRed = useMemo(() => matte('#c8231e', 0.45), []);
  const leds = useMemo(() => SWITCHES.map(() => new THREE.MeshBasicMaterial({ color: '#332', toneMapped: false })), []);
  const buttons = useRef<THREE.Mesh[]>([]);
  const ledMeshes = useRef<THREE.Mesh[]>([]);
  const vault = useRef<THREE.Group>(null!);
  const lampMat = useMemo(() => emissive('#ffe08a', 2.2), []);
  const plunger = useRef<THREE.Mesh>(null!);
  const dots = useMemo(() => Array.from({ length: COUNTDOWN_DOTS }, () => new THREE.MeshBasicMaterial({ color: '#2b2a20', toneMapped: false })), []);

  useFrame(({ clock }) => {
    const s = state();
    const t = game.sim.time;
    const el = clock.elapsedTime;
    const blink = Math.sin(el * 14) > 0;
    SWITCHES.forEach((_, i) => {
      const lit = s.lit.includes(i) && !s.hit.includes(i);
      let c = '#3a3326';
      if (s.green[i]) c = '#3dff6b';
      if (lit && s.phase === 'warn') c = blink ? '#ffb02e' : '#3a3326';
      if (lit && s.phase === 'live') c = blink ? '#ff2a1a' : '#5a1410';
      if (s.phase === 'fault') c = Math.sin(el * 20) > 0 ? '#ff2a1a' : '#3a1410';
      leds[i].color.set(c);
      ledMeshes.current[i]?.scale.setScalar(lit && (s.phase === 'warn' || s.phase === 'live') ? 1.35 : 1);
      const b = buttons.current[i];
      const pushed = t - s.pressedAt[i] < 0.22 ? -0.03 : 0;
      if (b && SWITCHES[i].level === 'floor') b.position.y = 0.09 + pushed;
      else if (b) b.position.z = pushed;
    });
    plunger.current.position.y = 1.18 + (s.phase === 'idle' ? Math.sin(el * 3) * 0.01 : -0.05);
    // Dot-matrix countdown over the door drains through the live window.
    let frac = 0;
    if (s.phase === 'warn') frac = 1;
    if (s.phase === 'live') frac = Math.max(0, (s.phaseEnd - t) / liveWindow(game.sim.players.size));
    if (s.phase === 'clear' || s.phase === 'done') frac = 1;
    dots.forEach((m, i) => {
      const on = i < Math.ceil(frac * COUNTDOWN_DOTS);
      let c = on ? (frac < 0.3 && s.phase === 'live' ? '#ff3a1a' : '#ffd21a') : '#2b2a20';
      if (s.phase === 'done' || s.phase === 'clear') c = '#3dff6b';
      if (s.phase === 'fault') c = blink ? '#ff2a1a' : '#2b2a20';
      m.color.set(c);
    });
    const open = s.solved ? Math.min(1, (t - s.phaseStart) * 0.8) : 0;
    vault.current.rotation.y = -open * 1.9;
    lampMat.emissiveIntensity = s.phase === 'fault' ? (blink ? 3 : 0.3) : 2.2;
  });

  const sideHx = (R - ROOM.door) / 2 + 0.15;
  return (
    <AnchorGroup frame={frame}>
      {/* The room draws as one mesh per material. Buttons, LEDs, the plunger cap and the vault leaf move (noBatch);
          the caged bulbs, pendant bulb and countdown dots keep their own animated materials, which the merge leaves
          alone. */}
      <StaticBatch name="p06-room">
        {/* Floor + plinth */}
        <Box size={[2 * R + 0.6, 0.6, 2 * R + 0.6]} position={[0, -0.32, 0]} material={MAT.darkConcrete} cast={false} />
        <mesh position={[0, 0.005, 0]} rotation={[-Math.PI / 2, 0, 0]} material={floorMat} receiveShadow>
          <planeGeometry args={[2 * R, 2 * R]} />
        </mesh>
        {/* Concrete walls */}
        <Box size={[2 * R + 0.3, H, 0.3]} position={[0, H / 2, -R]} material={MAT.concrete} />
        <Box size={[0.3, H, 2 * R + 0.3]} position={[-R, H / 2, 0]} material={MAT.concrete} />
        <Box size={[0.3, H, 2 * R + 0.3]} position={[R, H / 2, 0]} material={MAT.concrete} />
        <Box size={[sideHx * 2, H, 0.3]} position={[-(ROOM.door + sideHx - 0.15), H / 2, R]} material={MAT.concrete} />
        <Box size={[sideHx * 2, H, 0.3]} position={[ROOM.door + sideHx - 0.15, H / 2, R]} material={MAT.concrete} />
        <Box size={[ROOM.door * 2, H - 3.1, 0.3]} position={[0, (H + 3.1) / 2, R]} material={MAT.concrete} />
        {/* Roof ring around a barred skylight, with a timber beam */}
        {[
          [0, -R + 1.5, 2 * R + 0.3, 3.3],
          [0, R - 1.5, 2 * R + 0.3, 3.3],
          [-R + 1.5, 0, 3.3, 2 * R - 6],
          [R - 1.5, 0, 3.3, 2 * R - 6],
        ].map(([x, z, w, d], i) => (
          <Box key={i} size={[w, 0.3, d]} position={[x, H + 0.15, z]} material={MAT.darkConcrete} />
        ))}
        {[-2, -1, 0, 1, 2].map((k) => (
          <mesh key={k} position={[k * 0.95, H + 0.1, 0]} rotation={[Math.PI / 2, 0, 0]} material={MAT.iron} castShadow>
            <cylinderGeometry args={[0.035, 0.035, 2 * R - 6, 6]} />
          </mesh>
        ))}
        <Box size={[2 * R, 0.35, 0.3]} position={[0, H - 0.25, 0]} material={MAT.wood} />
        {/* Yellow industrial pendant lamp */}
        <group position={[0, H - 0.4, 0]}>
          <mesh position={[0, -0.6, 0]} material={MAT.iron}>
            <cylinderGeometry args={[0.012, 0.012, 1.2, 4]} />
          </mesh>
          <mesh position={[0, -1.25, 0]} material={MAT.yellow} castShadow>
            <cylinderGeometry args={[0.12, 0.5, 0.32, 20, 1, true]} />
          </mesh>
          <mesh position={[0, -1.35, 0]} material={lampMat}>
            <sphereGeometry args={[0.12, 12, 8]} />
          </mesh>
          <Lamp position={[0, -1.5, 0]} intensity={14} distance={11} decay={1.6} color="#ffe2a0" />
        </group>
        {/* Switch boxes */}
        {SWITCHES.map((s, i) => {
          if (s.level === 'floor')
            return (
              <group key={i} position={[s.x, 0, s.z]}>
                <mesh geometry={floorBoxGeo} material={switchYellow} position={[0, 0.05, 0]} castShadow receiveShadow />
                <mesh ref={(m) => void (m && (buttons.current[i] = m))} userData={{ noBatch: true }} geometry={buttonGeo} material={buttonRed} position={[0.06, 0.09, 0]} />
                <mesh ref={(m) => void (m && (ledMeshes.current[i] = m))} userData={{ noBatch: true }} geometry={ledGeo} material={leds[i]} position={[-0.12, 0.1, 0]} />
              </group>
            );
          const yaw = Math.atan2(s.nx, s.nz);
          return (
            <group key={i} position={[s.x, s.y, s.z]} rotation={[0, yaw, 0]}>
              <mesh geometry={boxGeo} material={switchYellow} position={[0, 0, -0.06]} castShadow />
              <group ref={(g) => void (g && (buttons.current[i] = g as unknown as THREE.Mesh))} userData={{ noBatch: true }}>
                <mesh geometry={buttonGeo} material={buttonRed} position={[0.07, 0, 0.03]} rotation={[Math.PI / 2, 0, 0]} />
              </group>
              <mesh ref={(m) => void (m && (ledMeshes.current[i] = m))} userData={{ noBatch: true }} geometry={ledGeo} material={leds[i]} position={[-0.1, 0.06, 0.04]} />
            </group>
          );
        })}
        {/* Start plunger by the door */}
        <group position={[3.6, 0, 4.6]}>
          <mesh position={[0, 0.5, 0]} material={MAT.yellow} castShadow>
            <cylinderGeometry args={[0.28, 0.32, 1.0, 16]} />
          </mesh>
          <mesh ref={plunger} userData={{ noBatch: true }} position={[0, 1.18, 0]} material={MAT.safetyRed} castShadow>
            <sphereGeometry args={[0.22, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
          </mesh>
          <mesh position={[0, 1.03, 0]} material={MAT.iron}>
            <cylinderGeometry args={[0.05, 0.05, 0.2, 8]} />
          </mesh>
        </group>
        {/* Wave counter (5 caged bulbs) and dot-matrix countdown over the door, inside */}
        <Box size={[3.6, 0.9, 0.12]} position={[0, 3.75, R - 0.2]} material={MAT.iron} />
        {[0, 1, 2, 3, 4].map((k) => (
          <CagedBulb
            key={k}
            position={[(k - 2) * 0.7, 4.35, R - 0.35]}
            color={() => {
              const s = state();
              if (s.solved || k < s.wave || (k === s.wave && s.phase === 'clear')) return '#3dff6b';
              if (k === s.wave && (s.phase === 'warn' || s.phase === 'live')) return s.phase === 'warn' ? '#ffb02e' : '#ff3424';
              if (s.phase === 'fault') return '#ff3424';
              return null;
            }}
          />
        ))}
        {dots.map((m, i) => (
          <mesh key={i} material={m} position={[(i - (COUNTDOWN_DOTS - 1) / 2) * 0.16, 3.6, R - 0.29]}>
            <sphereGeometry args={[0.05, 10, 8]} />
          </mesh>
        ))}
        {/* Glean posters pasted on the facade */}
        <GleanPoster variant={0} position={[-3.6, 2, R + 0.17]} />
        <GleanPoster variant={3} position={[3.6, 2, R + 0.17]} />
        {/* Outside: a single caged bulb over the door says whether the room is done */}
        <CagedBulb position={[0, 3.6, R + 0.35]} light color={() => (state().solved ? '#3dff6b' : state().phase === 'idle' ? null : '#ffb02e')} />
        {/* Vault door in the back wall */}
        <Box size={[1.9, 2.3, 0.08]} position={[0, 1.15, -R + 0.17]} material={hazard} cast={false} />
        <Box size={[1.5, 2.0, 0.24]} position={[0, 1.0, -R + 0.05]} material={MAT.black} cast={false} />
        <group ref={vault} userData={{ noBatch: true }} position={[-0.7, 0, -R + 0.25]}>
          <Box size={[1.4, 1.95, 0.14]} position={[0.7, 1.0, 0]} material={MAT.steel} />
          <mesh position={[1.15, 1.05, 0.1]} rotation={[Math.PI / 2, 0, 0]} material={MAT.safetyRed}>
            <torusGeometry args={[0.16, 0.035, 8, 18]} />
          </mesh>
        </group>
      </StaticBatch>
    </AnchorGroup>
  );
}
