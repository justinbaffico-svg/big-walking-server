import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Game } from '../game/Game';
import { canvasTexture } from '../util/canvasArt';
import { StaticBatch } from '../world/StaticBatch';
import { matte } from '../world/materials';

const rubber = matte('#253339', 0.76);
const shell = matte('#ffb311', 0.51);
const switchCap = matte('#dd4a23', 0.6);
const body = new RoundedBoxGeometry(0.245, 0.41, 0.162, 1, 0.026);
const boot = new RoundedBoxGeometry(0.249, 0.065, 0.166, 1, 0.016);
const rod = new THREE.CylinderGeometry(0.013, 0.017, 0.207, 9);
const knob = new THREE.CylinderGeometry(0.031, 0.031, 0.049, 12);
const stud = new THREE.SphereGeometry(0.014, 8, 6);
const label = new THREE.PlaneGeometry(0.19, 0.28);

function radioFace(channel: number) {
  return canvasTexture('walkie-face-' + channel, 256, c => {
    c.scale(1, 256 / 368);
    c.fillStyle = '#ffb311';
    c.fillRect(0, 0, 256, 368);
    c.fillStyle = '#253339';
    c.beginPath(); c.roundRect(5, 3, 246, 130, 16); c.fill();
    c.fillStyle = '#cfebaa';
    c.fillRect(20, 18, 216, 100);
    c.fillStyle = '#162b28';
    c.font = '900 35px monospace';
    c.fillText('CH', 34, 58);
    c.font = '900 81px monospace';
    c.fillText(String(channel), 146, 96);
    for (let i = 0; i < 4; i++) c.fillRect(35 + i * 17, 91 - i * 8, 11, 10 + i * 8);
    c.fillStyle = '#303b3c';
    for (let i = 0; i < 8; i++) {
      const margin = 13 + (3.5 - i) ** 2 * 2;
      c.beginPath(); c.roundRect(margin, 161 + i * 26, 256 - 2 * margin, 15, 7); c.fill();
    }
  });
}

/** The channel belongs to the item, including when it changes hands.
 * Four shared faces keep tuning and transmission free of canvas redraws. */
export function Walkie({ game, id }: { game: Game; id: string }) {
  const led = useRef<THREE.MeshBasicMaterial>(null!);
  const display = useRef<THREE.MeshBasicMaterial>(null!);
  const faces = useMemo(() => [1, 2, 3, 4].map(radioFace), []);
  useFrame(() => {
    const item = game.sim.items.get(id);
    if (!item) return;
    const carrier = item.carriedBy ? game.sim.players.get(item.carriedBy) : undefined;
    const live = carrier?.carrying === id && carrier.talking;
    display.current.map = faces[(item.radioChannel ?? 1) - 1] ?? faces[0];
    led.current.color.set(live ? 0xff4935 : 0x285542);
  });
  return <group>
    <StaticBatch>
      <mesh geometry={body} material={shell} castShadow receiveShadow />
      <mesh geometry={boot} material={rubber} position={[0, -0.1875, 0]} castShadow />
      <mesh geometry={knob} material={rubber} position={[0.07, 0.21, 0]} castShadow />
      <mesh geometry={rod} material={rubber} position={[0.07, 0.329, 0]} castShadow />
      <mesh geometry={knob} material={rubber} position={[-0.068, 0.222, 0]} castShadow />
      <mesh material={switchCap} position={[-0.124, 0.065, 0]} castShadow>
        <boxGeometry args={[0.018, 0.092, 0.08]} />
      </mesh>
    </StaticBatch>
    <mesh geometry={label} position={[0, -0.01, 0.082]}>
      <meshBasicMaterial ref={display} map={faces[0]} />
    </mesh>
    <mesh geometry={stud} position={[-0.075, 0.155, 0.081]}>
      <meshBasicMaterial ref={led} color="#285542" />
    </mesh>
  </group>;
}
