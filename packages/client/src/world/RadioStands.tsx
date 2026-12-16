import { RADIO_STAND, getPad } from '@bigwalk/shared';
import { useMemo } from 'react';
import * as THREE from 'three';
import { canvasTexture } from '../util/canvasArt';
import { MAT, matte, readableInk } from './materials';
import { StaticBatch } from './StaticBatch';

const cabinet = matte('#17656a', 0.66, 0.12);
const inset = matte('#123e48');
const enamel = matte('#f4dfad', 0.65);
const rim = matte('#c55227', 0.6);
const unit = new THREE.BoxGeometry(1, 1, 1);

/** Paint the sign once. The two counters share the same lettering and radio pictogram. */
function rackSign() {
  return readableInk(canvasTexture('radio-stand', 512, c => {
    c.scale(1, 4);
    c.fillStyle = '#133f4b';
    c.fillRect(0, 0, 512, 128);
    c.strokeStyle = '#ffdfa0';
    c.lineWidth = 3;
    c.strokeRect(5, 5, 502, 118);
    c.lineCap = 'round';
    for (const x of [65, 447]) {
      c.fillStyle = '#ffcb48';
      c.beginPath(); c.arc(x, 64, 44, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#133f4b';
      c.lineWidth = 6;
      for (const a of [0, Math.PI]) {
        for (const radius of [16, 28]) {
          c.beginPath(); c.arc(x, 55, radius, a - 0.71, a + 0.71); c.stroke();
        }
      }
      c.beginPath(); c.moveTo(x, 55); c.lineTo(x, 90); c.stroke();
      c.fillStyle = '#133f4b';
      c.beginPath(); c.arc(x, 55, 7, 0, Math.PI * 2); c.fill();
    }
    c.textAlign = 'center';
    c.fillStyle = '#fff2d0';
    c.font = '900 50px Arial, sans-serif';
    c.fillText('RADIOS', 256, 64, 255);
    c.fillStyle = '#ffcf68';
    c.font = 'bold 28px Arial, sans-serif';
    c.fillText('Match channels', 256, 99, 247);
  }));
}

export function RadioStands() {
  const sign = useMemo(rackSign, []);
  const { centers, z, halfWidth, halfDepth, counter, top, slots, lip } = RADIO_STAND;
  const y = getPad('Spawn').y;
  const width = halfWidth * 2;
  return <>{centers.map(x => (
    <StaticBatch key={x} name="Trailhead radio counter" position={[x, y, z]}>
      <mesh geometry={unit} material={inset} position={[0, 0, 0]} scale={[width - 0.14, 0.38, 0.62]} receiveShadow />
      <mesh geometry={unit} material={cabinet} position={[0, 0.65, 0]} scale={[width - 0.06, 1.06, 0.68]} castShadow receiveShadow />
      <mesh geometry={unit} material={enamel} position={[0, counter - 0.06, 0]} scale={[width, 0.12, halfDepth * 2]} castShadow receiveShadow />
      <mesh geometry={unit} material={cabinet} position={[0, (top + counter) / 2, -0.33]} scale={[width - 0.05, top - counter, 0.09]} castShadow receiveShadow />
      <mesh geometry={unit} material={rim} position={[0, top - 0.045, -0.31]} scale={[width, 0.09, 0.21]} castShadow receiveShadow />
      <mesh position={[0, top - 0.35, -0.28]} material={sign}>
        <planeGeometry args={[width - 0.14, 0.45]} />
      </mesh>
      {slots.map(dx => (
        <group key={dx} position={[dx, 0, 0]}>
          <mesh geometry={unit} material={inset} position={[0, counter + 0.003, lip]} scale={[0.54, 0.009, 0.41]} receiveShadow />
          {[-1, 1].map(s => <mesh key={s} geometry={unit} material={rim} position={[s * 0.243, counter + 0.025, lip]} scale={[0.047, 0.05, 0.41]} receiveShadow />)}
          <mesh geometry={unit} material={inset} position={[-dx * 0.15, 0.65, 0.345]} scale={[0.873, 0.91, 0.025]} />
          <mesh geometry={unit} material={cabinet} position={[-dx * 0.15, 0.65, 0.36]} scale={[0.846, 0.881, 0.02]} castShadow receiveShadow />
          {[0.48, 0.55, 0.62].map(h => <mesh key={h} geometry={unit} material={inset} position={[-dx * 0.15, h, 0.371]} scale={[0.4, 0.028, 0.01]} />)}
          <mesh geometry={unit} material={MAT.steel} position={[-dx * 0.64, 0.94, 0.38]} scale={[0.07, 0.12, 0.05]} />
        </group>
      ))}
    </StaticBatch>
  ))}</>;
}
