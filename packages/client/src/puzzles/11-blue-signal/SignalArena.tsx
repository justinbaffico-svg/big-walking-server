import { useFrame } from '@react-three/fiber';
import { useMemo } from 'react';
import * as THREE from 'three';
import { SIGNAL_COLUMNS, SIGNAL_FLASH, SIGNAL_LEAD_IN, SIGNAL_PADS, SIGNAL_SEGMENTS, canReadSignal, type SignalState } from '@bigwalk/shared';
import type { Game } from '../../game/Game';
import { headsTexture } from '../../util/canvasArt';
import { MAT, matte } from '../../world/materials';
import { StaticBatch } from '../../world/StaticBatch';
import { PuzzleMechanics } from '../Mechanics';
import { AnchorGroup, Box, usePuzzle } from '../common';
import { GourdClamp } from '../contraptions';
import { CounterConsole, PressButton, SolidShell, wireMeshMaterial, worldOf } from '../authentic';

/**
 * Green Tower blue signal arena (research S2-2, evidence 13-14): a green wire-fence ring around ten
 * tall blue lamp columns, five turned to each viewing pad behind deep side blinders. Each lamp is a
 * stack of three panes; on Start they glow white for 3.5 s with black head silhouettes in some panes.
 * Amber pilot lamps blink through the lead-in. The blue `+`/`-` counter console waits by the gate.
 */
const ID = '11-blue-signal';
const blue = matte('#2b56c9', 0.5, 0.25);
const deepBlue = matte('#1b3a8f', 0.6, 0.2);

function Column({ k, state, game }: { k: number; state: () => SignalState; game: Game }) {
  const c = SIGNAL_COLUMNS[k];
  const panes = useMemo(() => Array.from({ length: SIGNAL_SEGMENTS }, () => new THREE.MeshBasicMaterial({ color: '#0d1420', toneMapped: false })), []);
  const pilot = useMemo(() => new THREE.MeshBasicMaterial({ color: '#3a2a08', toneMapped: false }), []);
  useFrame(() => {
    const s = state();
    const t = game.sim.time;
    const geom = game.sim.puzzles.get(ID)!.geom;
    const on = canReadSignal(geom, s, t, k, game.me ?? undefined);
    panes.forEach((m, j) => {
      const head = on && s.heads[k]?.[j];
      const map = head ? headsTexture(1, k * 3 + j) : null;
      // Only a map change needs a program update; the colour is a plain uniform.
      if (m.map !== map) {
        m.map = map;
        m.needsUpdate = true;
      }
      m.color.set(on ? '#ffffff' : '#0d1420');
    });
    const lead = t >= s.startAt && t < s.startAt + SIGNAL_LEAD_IN;
    pilot.color.set(lead ? (Math.sin(t * 12) > 0 ? '#ffb02e' : '#3a2a08') : on ? '#ffb02e' : '#3a2a08');
  });
  const top = c.base + 1.7;
  return (
    <group position={[c.x, 0, c.z]} rotation={[0, c.yaw, 0]}>
      {/* Lamp housing: three panes up the front, deep blinders either side, blue back. */}
      <Box size={[0.62, 1.7, 0.5]} position={[0, c.base + 0.85, -0.05]} material={blue} />
      {[-1, 1].map((sx) => (
        <Box key={sx} size={[0.05, 1.75, 0.62]} position={[sx * 0.33, c.base + 0.85, 0.32]} material={deepBlue} />
      ))}
      <Box size={[0.72, 0.08, 0.7]} position={[0, top + 0.04, 0.12]} material={deepBlue} />
      {panes.map((m, j) => (
        <mesh key={j} material={m} position={[0, c.base + 0.3 + j * 0.55, 0.205]}>
          <planeGeometry args={[0.46, 0.46]} />
        </mesh>
      ))}
      <mesh material={pilot} position={[0.22, top + 0.12, 0.3]}>
        <sphereGeometry args={[0.05, 10, 8]} />
      </mesh>
      {/* Blue rail bracing between lamp and post. */}
      <Box size={[0.08, 0.08, 0.7]} position={[0, c.base - 0.1, 0.05]} material={blue} />
    </group>
  );
}

export function SignalArena({ game }: { game: Game }) {
  const { rt, state } = usePuzzle<SignalState>(game, ID);
  const f = rt.geom.frame;
  const fence = useMemo(() => wireMeshMaterial('#2f6b2a', 6), []);
  const s = () => state();
  void SIGNAL_FLASH;
  const at = (id: string) => ({ ...game.sim.interactable(id)!, id });
  // One batch for the arena: the panes and pilots only recolour their own materials, so they may sit inside it.
  return (
    <StaticBatch name={ID}>
      <SolidShell rt={rt} paint={(b) => (b.id === 'p11:fence' ? fence : b.id === 'p11:column' ? blue : b.id === 'p11:console' ? deepBlue : null)} />
      <AnchorGroup frame={f}>
        {/* Green tubular top rail round the fence and a dusty ring path inside it. */}
        <mesh position={[0, 2.4, 0]} rotation={[Math.PI / 2, 0, 0]} material={matte('#2f6b2a', 0.5, 0.3)}>
          <torusGeometry args={[10, 0.05, 6, 64]} />
        </mesh>
        <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} material={matte('#a99a72', 0.98)} receiveShadow>
          <ringGeometry args={[0.4, 9.9, 48]} />
        </mesh>
        {/* Viewing pads painted on the ground. */}
        {[SIGNAL_PADS.west, SIGNAL_PADS.east].map((p, i) => (
          <mesh key={i} position={[p.x, 0.03, p.z]} rotation={[-Math.PI / 2, 0, 0]} material={matte('#f2c318', 0.8)}>
            <ringGeometry args={[0.55, 0.75, 28]} />
          </mesh>
        ))}
        {SIGNAL_COLUMNS.map((_, k) => (
          <Column key={k} k={k} state={s} game={game} />
        ))}
        {/* The start button's blue post at the west pad. */}
        <Box size={[0.16, 1.0, 0.16]} position={[SIGNAL_PADS.west.x - 0.9, 0.5, 1.3]} material={blue} />
        <GourdClamp at={{ x: 1.9, y: 1.0, z: 7.3 }} ground={0} yaw={Math.PI / 2} color={rt.plugin.rewardColor} released={() => s().solved} />
      </AnchorGroup>
      <PressButton game={game} id="p11:start" yaw={f.yaw + Math.PI / 2} color="red" mount="wall" wallGap={0.1} />
      <CounterConsole
        game={game}
        at={worldOf(f, 0, 0, 6.95)}
        yaw={f.yaw + Math.PI}
        counter={() => s().counter}
        plus={at('p11:plus')}
        minus={at('p11:minus')}
        submit={at('p11:submit')}
        screenAt={[-0.05, 1.42]}
        verdictAt={[-0.05, 0.78]}
      />
      <PuzzleMechanics game={game} id={ID} />
    </StaticBatch>
  );
}
