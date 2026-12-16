import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Game } from '../game/Game';
import { canvasTexture } from '../util/canvasArt';
import { matte } from '../world/materials';

const rubber = matte('#202b31', 0.8);
const yellow = matte('#ffc023', 0.49);
const cabinet = new RoundedBoxGeometry(0.34, 0.4, 0.26, 1, 0.024);
const fittings = mergeGeometries([
  // Both feet of the loop enter the case. The grip clears the rail and sits on the peg.
  new THREE.TorusGeometry(0.086, 0.014, 7, 20, Math.PI).translate(0, 0.19, 0),
  ...[-1, 1].flatMap(side => [
    new THREE.BoxGeometry(0.064, 0.02, 0.06).translate(side * 0.086, 0.202, 0),
    new THREE.BoxGeometry(0.06, 0.048, 0.2).translate(side * 0.106, -0.216, 0),
  ]),
]);
const face = new THREE.PlaneGeometry(0.296, 0.35);
const indicator = new THREE.SphereGeometry(0.014, 10, 6);

/** Identical enclosures. The only changing mark identifies which box the
 * local listener is hearing. It never identifies a tune or a correct hook. */
const grille = new THREE.MeshStandardMaterial({
  roughness: 0.71,
  map: canvasTexture('portable-speaker', 256, c => {
    c.fillStyle = '#d88716';
    c.fillRect(0, 0, 256, 256);
    c.fillStyle = '#18262e';
    c.fillRect(3, 3, 250, 250);
    c.fillStyle = '#ffbe26';
    c.fillRect(7, 7, 242, 40);
    c.fillStyle = '#202935';
    for (let i = 0; i < 7; i++) {
      const h = [5, 13, 20, 30, 14, 23, 9][i];
      c.fillRect(101 + i * 8, 27 - h / 2, 5, h);
    }
    c.save();
    c.translate(128, 149);
    c.scale(1, 0.846);
    function disc(x: number, y: number, r: number, color: string) {
      c.fillStyle = color;
      c.beginPath(); c.arc(x, y, r, 0, 2 * Math.PI); c.fill();
    }
    disc(0, 0, 116, '#84541e');
    disc(0, 0, 111, '#d2b279');
    disc(0, 0, 105, '#0f1319');
    disc(0, 0, 96, '#434d50');
    disc(0, 0, 79, '#303b43');
    disc(0, 0, 49, '#1c252a');
    disc(0, 0, 36, '#536469');
    for (let j = -11; j <= 11; j++) for (let i = -11; i <= 11; i++) {
      const x = i * 9 + (j % 2) * 4.5, y = j * 8;
      if (x*x + y*y < 93*93) disc(x, y, 3.1, '#10171b');
    }
    c.restore();
    for (const x of [17, 239]) for (const y of [60, 239]) disc(x, y, 5, '#b4ad96');
    disc(214, 27, 17, '#15232d');
  }),
});

/** The speaker front faces local -Z. The shelf and each hook rotate the
 * whole item into position, and the hand tips the grille toward its owner. */
export function Speaker({ game, id }: { game: Game; id: string }) {
  const led = useRef<THREE.MeshBasicMaterial>(null!);
  useFrame(() => {
    led.current.color.set(game.auditioning === id ? '#63ff87' : '#31443e');
  });
  return (
    <group>
      <mesh geometry={cabinet} material={yellow} castShadow receiveShadow />
      <mesh geometry={fittings} material={rubber} castShadow />
      <mesh geometry={face} material={grille} position-z={-0.131} rotation-y={Math.PI} />
      <mesh geometry={indicator} position={[-0.1, 0.138, -0.132]}>
        <meshBasicMaterial ref={led} color="#31443e" toneMapped={false} />
      </mesh>
    </group>
  );
}
