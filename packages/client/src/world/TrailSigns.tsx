import { WAYFINDER, WAYFINDERS, mulberry32, terrainHeight } from '@bigwalk/shared';
import { useMemo } from 'react';
import * as THREE from 'three';
import { canvasTexture } from '../util/canvasArt';
import { matte, readableInk } from './materials';
import { StaticBatch } from './StaticBatch';

const { width, height, depth, middle, pitch, post, top } = WAYFINDER;
const timber = matte('#744829');
const ochre = matte('#f7b937');
const block = new THREE.BoxGeometry();
type Junction = typeof WAYFINDERS[number];

/** Atlas of the three slats front and back. On the way home the branches
 * trade places and the top arrow points to the previous landmark. */
function paint(sign: Junction) {
  return readableInk(canvasTexture('trail-' + sign.ahead, 512, c => {
    const rng = mulberry32(7194);
    c.scale(1, 512 / 510);
    const rows = [sign.ahead, sign.left, sign.right, sign.back, sign.right, sign.left];
    rows.forEach((label, i) => {
      const turn = i % 3;
      const green = '#105448';
      c.save();
      c.translate(0, i * 85);
      c.fillStyle = turn ? green : label === 'Red Tower' ? '#9b3027' : '#18486b';
      c.fillRect(0, 0, 512, 85);
      c.strokeStyle = '#ffedb9';
      c.lineWidth = 2;
      c.strokeRect(5, 5, 502, 75);
      c.fillStyle = '#fff3d2';
      c.font = '900 55px Arial, sans-serif';
      c.textAlign = 'center';
      c.fillText(label, turn === 2 ? 225 : 287, 61, 377);
      c.save();
      c.translate(turn === 2 ? 448 : 64, 42);
      c.rotate(turn === 1 ? -Math.PI / 2 : turn === 2 ? Math.PI / 2 : 0);
      c.strokeStyle = '#ffcb44';
      c.lineCap = c.lineJoin = 'round';
      c.lineWidth = 12;
      c.beginPath(); c.moveTo(0, 23); c.lineTo(0, -23);
      c.moveTo(-22, -1); c.lineTo(0, -23); c.lineTo(22, -1); c.stroke();
      c.restore();
      // Countersunk tacks and wear along the grain.
      for (const x of [17, 495]) {
        c.fillStyle = '#092c31';
        c.beginPath(); c.arc(x, 43, 6, 0, 2 * Math.PI); c.fill();
        c.fillStyle = '#d6b780';
        c.beginPath(); c.arc(x, 41, 4, 0, 2 * Math.PI); c.fill();
      }
      for (let k = 0; k < 93; k++) {
        c.fillStyle = k % 2 ? '#ffc97415' : '#2d110616';
        c.fillRect(rng() * 512, rng() * 82, 6 + rng() * 94, 0.6 + rng());
      }
      c.restore();
    });
  }));
}

function slatFace(row: number) {
  const face = new THREE.PlaneGeometry(width, height);
  const uv = face.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - (row + 1 - uv.getY(i)) / 6);
  return face;
}
const faces = Array.from({ length: 6 }, (_, row) => slatFace(row));

function TrailSign({ sign }: { sign: Junction }) {
  const { x, z, yaw } = sign;
  const ink = useMemo(() => paint(sign), [sign]);
  return (
    <StaticBatch name={'Trail to ' + sign.ahead} position={[x, terrainHeight(x, z), z]} rotation-y={yaw}>
      <mesh geometry={block} material={timber} castShadow receiveShadow
        position={[0, (top - 0.7) / 2, 0]} scale={[post, top + 0.7, post * 0.75]} />
      {[0.35, 0.52, top - 0.06].map(y => <mesh key={y} geometry={block} material={ochre}
        position={[0, y, 0]} scale={[post + 0.03, 0.12, post + 0.02]} />)}
      {[0, 1, 2].map(row => (
        <group key={row} position={[0, middle + (1 - row) * pitch, 0]}>
          <mesh geometry={block} material={timber} scale={[width, height, depth]} castShadow receiveShadow />
          <mesh geometry={faces[row]} material={ink} position-z={depth / 2 + 0.002} />
          <mesh geometry={faces[row + 3]} material={ink} rotation-y={Math.PI} position-z={-depth / 2 - 0.002} />
        </group>
      ))}
    </StaticBatch>
  );
}

export function TrailSigns() {
  return <>{WAYFINDERS.map(sign => <TrailSign key={sign.ahead} sign={sign} />)}</>;
}
