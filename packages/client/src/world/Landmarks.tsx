import { useFrame } from '@react-three/fiber';
import { useMemo, useRef, type ReactNode } from 'react';
import * as THREE from 'three';
import { BILLBOARD, BILLBOARDS, CHHATRI, GATE, GOPURAM, HAWA, MONUMENTS, TAJ, billboardFrame, monumentFrame, type MonumentDef } from '@bigwalk/shared';
import type { Game } from '../game/Game';
import { gleanBillboardTexture, gleanSignTexture, inscriptionTexture } from '../util/canvasArt';
import { MAT, matte } from './materials';
import { StaticBatch } from './StaticBatch';

/**
 * The Indian-archipelago landmarks (Taj Mahal with its reflecting pool and cypress rows, a painted
 * Dravidian gopuram, the India Gate arch over the starter trail, the Hawa Mahal's pink honeycomb
 * facade, little chhatri pavilions), Glean billboards along the trails and a Glean blimp drifting
 * over the main island. Collision for all of it lives in @bigwalk/shared (world/landmarks.ts).
 */

const marble = matte('#f3efe6', 0.45);
const marbleShade = matte('#ddd5c6', 0.6);
const gold = new THREE.MeshStandardMaterial({ color: '#d9a53a', roughness: 0.3, metalness: 0.8 });
const sandstone = matte('#c9a37c', 0.9);
const redSandstone = matte('#b2553a', 0.9);
const hawaPink = matte('#e48b68', 0.85);
const hawaCream = matte('#f4dcc4', 0.85);
const cypress = matte('#2f5a2a', 0.9);
const poolWater = new THREE.MeshStandardMaterial({ color: '#2e8fb0', roughness: 0.08, metalness: 0.3 });

/** Remap a plane's UVs onto a sub-rectangle of a square canvas texture. */
function cropUV(g: THREE.BufferGeometry, u1: number, vSpan: number): THREE.BufferGeometry {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * u1, 1 - (1 - uv.getY(i)) * vSpan);
  return g;
}

const onionGeo = (() => {
  const pts = [[4.3, 0], [5.1, 1.2], [5.5, 2.8], [5.2, 4.6], [4.2, 6.3], [2.6, 7.8], [1.1, 9], [0.35, 9.8], [0.001, 10.1]].map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(pts, 40);
})();
const smallDome = (() => {
  const pts = [[1, 0], [1.15, 0.5], [1.05, 1.0], [0.6, 1.5], [0.15, 1.85], [0.001, 2]].map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(pts, 20);
})();

function Finial({ y, scale = 1 }: { y: number; scale?: number }) {
  return (
    <group position={[0, y, 0]} scale={scale}>
      <mesh material={gold} position={[0, 0.5, 0]}>
        <cylinderGeometry args={[0.06, 0.1, 1, 8]} />
      </mesh>
      <mesh material={gold} position={[0, 1.1, 0]}>
        <sphereGeometry args={[0.18, 12, 8]} />
      </mesh>
      <mesh material={gold} position={[0, 1.6, 0]}>
        <coneGeometry args={[0.08, 0.6, 8]} />
      </mesh>
    </group>
  );
}

function Chhatri({ size = 1, stone = marble }: { size?: number; stone?: THREE.Material }) {
  return (
    <group scale={size}>
      {[-1, 1].flatMap((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`${sx}${sz}`} position={[sx * 0.8, 0.8, sz * 0.8]} material={stone} castShadow>
            <cylinderGeometry args={[0.1, 0.12, 1.6, 8]} />
          </mesh>
        )),
      )}
      <mesh position={[0, 1.7, 0]} material={stone} castShadow>
        <boxGeometry args={[2.1, 0.2, 2.1]} />
      </mesh>
      <mesh geometry={smallDome} material={stone} position={[0, 1.8, 0]} scale={0.85} castShadow />
      <Finial y={3.4} scale={0.6} />
    </group>
  );
}

function Iwan({ w, h, z, rot = 0 }: { w: number; h: number; z: number; rot?: number }) {
  // Pointed-arch recess (Persian iwan) painted as a shaded panel.
  const geo = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0);
    s.lineTo(-w / 2, h * 0.62);
    s.quadraticCurveTo(-w / 2, h * 0.9, 0, h);
    s.quadraticCurveTo(w / 2, h * 0.9, w / 2, h * 0.62);
    s.lineTo(w / 2, 0);
    s.closePath();
    return new THREE.ShapeGeometry(s, 12);
  }, [w, h]);
  return (
    <group rotation={[0, rot, 0]}>
      <mesh geometry={geo} position={[0, 0, z]} material={marbleShade} />
      <mesh geometry={geo} position={[0, 0.2, z + 0.01]} scale={[0.82, 0.86, 1]} material={matte('#a99d8a', 0.7)} />
    </group>
  );
}

function TajMahal() {
  const { plinth, plinthH, hall, hallH, minaretAt, minaretH } = TAJ;
  const poolLen = 14;
  return (
    <group>
      <mesh position={[0, (plinthH - 0.6) / 2, 0]} material={marble} castShadow receiveShadow>
        <boxGeometry args={[plinth * 2, plinthH + 0.6, plinth * 2]} />
      </mesh>
      <mesh position={[0, plinthH - 0.05, 0]} material={redSandstone} receiveShadow>
        <boxGeometry args={[plinth * 2 + 0.1, 0.12, plinth * 2 + 0.1]} />
      </mesh>
      {/* Ramp up from the pool side */}
      <mesh position={[0, plinthH / 2 - 0.1, plinth + 2.5]} rotation={[Math.atan2(plinthH, 5), 0, 0]} material={marbleShade} receiveShadow>
        <boxGeometry args={[6, 0.2, Math.hypot(5, plinthH)]} />
      </mesh>
      {/* The octagonal hall */}
      <mesh position={[0, plinthH + (hallH - plinthH) / 2, 0]} rotation={[0, Math.PI / 8, 0]} material={marble} castShadow receiveShadow>
        <cylinderGeometry args={[hall * 1.08, hall * 1.08, hallH - plinthH, 8]} />
      </mesh>
      {[0, Math.PI / 2, Math.PI, -Math.PI / 2].map((r) => (
        <group key={r} position={[0, plinthH, 0]}>
          <Iwan w={5} h={8.5} z={hall + 0.02} rot={r} />
        </group>
      ))}
      {/* Drum, onion dome and finial */}
      <mesh position={[0, hallH + 1, 0]} material={marble} castShadow>
        <cylinderGeometry args={[4.3, 4.6, 2, 32]} />
      </mesh>
      <mesh geometry={onionGeo} material={marble} position={[0, hallH + 2, 0]} castShadow />
      <Finial y={hallH + 12} scale={1.6} />
      {/* Corner chhatris on the roof */}
      {[-1, 1].flatMap((sx) =>
        [-1, 1].map((sz) => (
          <group key={`${sx}${sz}`} position={[sx * 5.2, hallH, sz * 5.2]}>
            <Chhatri size={1.1} />
          </group>
        )),
      )}
      {/* Minarets */}
      {[-1, 1].flatMap((sx) =>
        [-1, 1].map((sz) => (
          <group key={`m${sx}${sz}`} position={[sx * minaretAt, plinthH, sz * minaretAt]}>
            <mesh position={[0, (minaretH - plinthH) / 2, 0]} material={marble} castShadow>
              <cylinderGeometry args={[0.85, 1.1, minaretH - plinthH, 16]} />
            </mesh>
            {[6.5, 12.5, 18].map((y) => (
              <mesh key={y} position={[0, y, 0]} rotation={[Math.PI / 2, 0, 0]} material={marbleShade}>
                <torusGeometry args={[1.15, 0.18, 8, 20]} />
              </mesh>
            ))}
            <group position={[0, minaretH - plinthH, 0]}>
              <Chhatri size={0.9} />
            </group>
          </group>
        )),
      )}
      {/* Reflecting pool with cypress rows */}
      <group position={[0, 0, plinth + 4]}>
        <mesh position={[0, 0.08, poolLen / 2]} material={marble} receiveShadow>
          <boxGeometry args={[TAJ.poolW + 1.2, 0.16, poolLen + 1.2]} />
        </mesh>
        <mesh position={[0, 0.17, poolLen / 2]} rotation={[-Math.PI / 2, 0, 0]} material={poolWater}>
          <planeGeometry args={[TAJ.poolW, poolLen]} />
        </mesh>
        {Array.from({ length: 4 }, (_, i) => i * 4 + 1.5).flatMap((z) =>
          [-1, 1].map((sx) => (
            <mesh key={`${z}${sx}`} position={[sx * 4.2, 2.3, z]} material={cypress} castShadow>
              <coneGeometry args={[0.8, 4.6, 10]} />
            </mesh>
          )),
        )}
      </group>
    </group>
  );
}

function Gopuram() {
  const { halfW, halfD, passage, passageH, height } = GOPURAM;
  const tiers = 7;
  const colors = ['#d8a33a', '#c8442e', '#2f8f8a', '#e6c26a', '#b84a8a', '#3a7fc0', '#e88a2e'].map((c) => matte(c, 0.8));
  const baseH = 5.5;
  const tierH = (height - baseH - 2.2) / tiers;
  const side = (halfW - passage) / 2;
  return (
    <group>
      {/* Base with the passage */}
      {[-1, 1].map((sx) => (
        <mesh key={sx} position={[sx * (passage + side), baseH / 2, 0]} material={sandstone} castShadow receiveShadow>
          <boxGeometry args={[side * 2, baseH, halfD * 2]} />
        </mesh>
      ))}
      <mesh position={[0, (passageH + baseH) / 2, 0]} material={sandstone} castShadow>
        <boxGeometry args={[passage * 2, baseH - passageH, halfD * 2]} />
      </mesh>
      {/* Tiers of painted sculpture */}
      {Array.from({ length: tiers }, (_, i) => {
        const k = 1 - (i / tiers) * 0.62;
        const w = halfW * 2 * k;
        const d = halfD * 2 * (1 - (i / tiers) * 0.35);
        const y = baseH + i * tierH;
        return (
          <group key={i} position={[0, y, 0]}>
            <mesh position={[0, tierH / 2, 0]} material={colors[i % colors.length]} castShadow>
              <boxGeometry args={[w, tierH, d]} />
            </mesh>
            <mesh position={[0, tierH - 0.08, 0]} material={matte('#f2e8d0', 0.8)}>
              <boxGeometry args={[w + 0.3, 0.16, d + 0.3]} />
            </mesh>
            {Array.from({ length: Math.max(2, Math.round(w / 1.2)) }, (_, j) => j).map((j, _k, arr) => (
              <mesh key={j} position={[-w / 2 + (j + 0.5) * (w / arr.length), tierH * 0.45, d / 2 + 0.12]} material={colors[(i + j + 2) % colors.length]}>
                <boxGeometry args={[0.45, tierH * 0.65, 0.25]} />
              </mesh>
            ))}
          </group>
        );
      })}
      {/* Barrel-vault crown with golden kalashas */}
      <mesh position={[0, height - 2.2 + 0.9, 0]} rotation={[0, 0, Math.PI / 2]} material={colors[1]} castShadow>
        <cylinderGeometry args={[0.95, 0.95, halfW * 2 * 0.38, 16, 1, false, 0, Math.PI]} />
      </mesh>
      {[-1.4, -0.7, 0, 0.7, 1.4].map((x) => (
        <group key={x} position={[x, height - 0.4, 0]}>
          <mesh material={gold}>
            <sphereGeometry args={[0.18, 10, 8]} />
          </mesh>
          <mesh material={gold} position={[0, 0.35, 0]}>
            <coneGeometry args={[0.08, 0.5, 8]} />
          </mesh>
        </group>
      ))}
      {/* Shrine behind */}
      <group position={[0, 0, -8]}>
        {[0, 1, 2, 3].map((i) => (
          <mesh key={i} position={[0, 0.75 + i * 1.5, 0]} material={i % 2 ? sandstone : colors[2]} castShadow>
            <boxGeometry args={[5 - i * 1.1, 1.5, 5 - i * 1.1]} />
          </mesh>
        ))}
        <mesh geometry={smallDome} material={gold} position={[0, 6, 0]} scale={0.6} />
      </group>
      {/* Brass bell + marigold garlands at the passage */}
      <mesh position={[0, passageH - 0.5, halfD + 0.05]} material={gold}>
        <coneGeometry args={[0.22, 0.4, 12, 1, true]} />
      </mesh>
      <mesh position={[0, passageH - 0.1, halfD + 0.1]} rotation={[0, 0, 0]} material={matte('#ff8a1e', 0.8)}>
        <torusGeometry args={[passage, 0.08, 6, 24, Math.PI]} />
      </mesh>
    </group>
  );
}

function IndiaGate() {
  const { pierX, pierHx, depth, archY, height } = GATE;
  const ins = useMemo(() => new THREE.MeshStandardMaterial({ map: inscriptionTexture('INDIA'), roughness: 0.9 }), []);
  const insGeo = useMemo(() => cropUV(new THREE.PlaneGeometry(6, 1.5), 1, 0.5), []);
  return (
    <group>
      {[-1, 1].map((sx) => (
        <mesh key={sx} position={[sx * pierX, archY / 2, 0]} material={sandstone} castShadow receiveShadow>
          <boxGeometry args={[pierHx * 2, archY, depth * 2]} />
        </mesh>
      ))}
      <mesh position={[0, archY - 1.3, 0]} rotation={[Math.PI / 2, 0, 0]} material={sandstone} castShadow>
        <torusGeometry args={[pierX - pierHx, 0.5, 8, 24, Math.PI]} />
      </mesh>
      <mesh position={[0, (archY + height) / 2, 0]} material={sandstone} castShadow>
        <boxGeometry args={[(pierX + pierHx) * 2, height - archY, depth * 2]} />
      </mesh>
      <mesh position={[0, height + 0.15, 0]} material={matte('#b8906a', 0.9)}>
        <boxGeometry args={[(pierX + pierHx) * 2 + 0.6, 0.3, depth * 2 + 0.6]} />
      </mesh>
      <mesh position={[0, height + 0.9, 0]} material={sandstone}>
        <cylinderGeometry args={[1.6, 2.2, 1.2, 20]} />
      </mesh>
      {[-1, 1].map((side) => (
        <mesh key={side} geometry={insGeo} material={ins} position={[0, (archY + height) / 2 + 0.3, side * (depth + 0.01)]} rotation={[0, side > 0 ? 0 : Math.PI, 0]} />
      ))}
    </group>
  );
}

function HawaMahal() {
  const tiers = [18, 15, 11.5, 8, 4.5];
  const tierH = HAWA.height / tiers.length;
  const windows = useMemo(() => {
    const out: Array<[number, number, number]> = [];
    tiers.forEach((w, i) => {
      const n = Math.floor(w / 1.25);
      for (let j = 0; j < n; j++) out.push([-w / 2 + (j + 0.5) * (w / n), i * tierH + tierH * 0.55, HAWA.halfD + 0.25]);
    });
    return out;
  }, [tierH]);
  return (
    <group>
      {tiers.map((w, i) => (
        <mesh key={i} position={[0, i * tierH + tierH / 2, 0]} material={hawaPink} castShadow receiveShadow>
          <boxGeometry args={[w, tierH, HAWA.halfD * 2]} />
        </mesh>
      ))}
      {tiers.map((w, i) => (
        <mesh key={`c${i}`} position={[0, (i + 1) * tierH, HAWA.halfD + 0.1]} material={hawaCream}>
          <boxGeometry args={[w + 0.2, 0.18, 0.4]} />
        </mesh>
      ))}
      <instancedMesh
        ref={(m) => {
          if (!m) return;
          const d = new THREE.Object3D();
          windows.forEach((p, i) => {
            d.position.set(...p);
            d.updateMatrix();
            m.setMatrixAt(i, d.matrix);
          });
          m.instanceMatrix.needsUpdate = true;
        }}
        args={[undefined, undefined, windows.length]}
        material={hawaCream}
        castShadow
      >
        <boxGeometry args={[0.85, 1.4, 0.5]} />
      </instancedMesh>
      <instancedMesh
        ref={(m) => {
          if (!m) return;
          const d = new THREE.Object3D();
          windows.forEach(([x, y, z], i) => {
            d.position.set(x, y + 0.7, z);
            d.scale.set(0.42, 0.3, 0.3);
            d.updateMatrix();
            m.setMatrixAt(i, d.matrix);
          });
          m.instanceMatrix.needsUpdate = true;
        }}
        args={[undefined, undefined, windows.length]}
        material={hawaPink}
      >
        <sphereGeometry args={[1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2]} />
      </instancedMesh>
      {/* Little dark lattice windows */}
      <instancedMesh
        ref={(m) => {
          if (!m) return;
          const d = new THREE.Object3D();
          windows.forEach(([x, y, z], i) => {
            d.position.set(x, y, z + 0.26);
            d.updateMatrix();
            m.setMatrixAt(i, d.matrix);
          });
          m.instanceMatrix.needsUpdate = true;
        }}
        args={[undefined, undefined, windows.length]}
        material={matte('#5a2a22', 0.8)}
      >
        <planeGeometry args={[0.45, 0.8]} />
      </instancedMesh>
      {[-5, 0, 5].map((x) => (
        <mesh key={x} position={[x, 1.3, HAWA.halfD + 0.02]} material={matte('#4a2018', 0.8)}>
          <planeGeometry args={[1.6, 2.6]} />
        </mesh>
      ))}
    </group>
  );
}

function Monument({ m }: { m: MonumentDef }) {
  const L = useMemo(() => monumentFrame(m), [m]);
  const f = L.frame;
  let body: ReactNode;
  switch (m.kind) {
    case 'taj':
      body = <TajMahal />;
      break;
    case 'gopuram':
      body = <Gopuram />;
      break;
    case 'gate':
      body = <IndiaGate />;
      break;
    case 'hawa':
      body = <HawaMahal />;
      break;
    case 'chhatri':
      body = (
        <group>
          <mesh position={[0, -0.05, 0]} material={redSandstone} receiveShadow castShadow>
            <boxGeometry args={[4.4, 0.9, 4.4]} />
          </mesh>
          <group position={[0, 0.4, 0]} scale={[CHHATRI.post / 0.8, CHHATRI.height / 1.6 / 1.4, CHHATRI.post / 0.8]}>
            <Chhatri stone={redSandstone} />
          </group>
        </group>
      );
      break;
  }
  // Monuments never move: each merges whole into a few meshes per material. One batch per monument keeps its
  // silhouette whole (no finial or minaret cap is size-culled alone) and lets each monument be culled separately.
  return (
    <StaticBatch position={[f.x, f.y, f.z]} rotation={[0, f.yaw, 0]}>
      {body}
    </StaticBatch>
  );
}

function Billboard({ i }: { i: number }) {
  const L = useMemo(() => billboardFrame(i), [i]);
  const f = L.frame;
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ map: gleanBillboardTexture(BILLBOARDS[i].slogan), roughness: 0.6 }), [i]);
  const geo = useMemo(() => cropUV(new THREE.PlaneGeometry(BILLBOARD.boardW, BILLBOARD.boardH), 1, 546 / 1024), []);
  const top = BILLBOARD.height;
  return (
    <StaticBatch position={[f.x, f.y, f.z]} rotation={[0, f.yaw, 0]}>
      {[-1, 1].map((sx) => (
        <mesh key={sx} position={[sx * BILLBOARD.postX, top / 2 - 0.3, -0.18]} material={MAT.steel} castShadow>
          <cylinderGeometry args={[0.13, 0.16, top + 0.6, 10]} />
        </mesh>
      ))}
      <mesh position={[0, top - BILLBOARD.boardH / 2, 0.06]} material={MAT.darkConcrete} castShadow>
        <boxGeometry args={[BILLBOARD.boardW + 0.3, BILLBOARD.boardH + 0.3, 0.14]} />
      </mesh>
      <mesh geometry={geo} material={mat} position={[0, top - BILLBOARD.boardH / 2, 0.14]} />
      {/* Catwalk + lamps */}
      <mesh position={[0, top - BILLBOARD.boardH - 0.2, 0.35]} material={MAT.iron}>
        <boxGeometry args={[BILLBOARD.boardW, 0.06, 0.6]} />
      </mesh>
    </StaticBatch>
  );
}

/** A Glean blimp drifting round the main island. */
function Blimp({ game }: { game: Game }) {
  const ref = useRef<THREE.Group>(null!);
  const side = useMemo(() => new THREE.MeshStandardMaterial({ map: gleanSignTexture(), transparent: true, alphaTest: 0.1, side: THREE.DoubleSide, roughness: 0.5 }), []);
  const sideGeo = useMemo(() => cropUV(new THREE.PlaneGeometry(14, 3.4), 1, 256 / 1024), []);
  useFrame(() => {
    const t = game.sim.time * 0.025;
    const x = Math.cos(t) * 120;
    const z = -70 + Math.sin(t) * 95;
    ref.current.position.set(x, 78 + Math.sin(t * 3) * 3, z);
    ref.current.rotation.y = Math.atan2(-Math.sin(t) * 120, Math.cos(t) * 95) + Math.PI;
  });
  // The blimp flies every frame: never part of an outer batch, its rigid parts merge inside it.
  return (
    <group ref={ref} userData={{ noBatch: true }}>
      <StaticBatch>
        <mesh scale={[1, 1, 3.2]} material={matte('#f4f2ec', 0.5)} castShadow>
          <sphereGeometry args={[4, 32, 20]} />
        </mesh>
        <mesh scale={[1.01, 1.01, 3.2]} material={matte('#3d4ef2', 0.5)}>
          <sphereGeometry args={[4, 32, 20, 0, Math.PI * 2, Math.PI * 0.62, Math.PI * 0.38]} />
        </mesh>
        {[-1, 1].map((s) => (
          <mesh key={s} geometry={sideGeo} material={side} position={[s * 4.05, 0.6, 0]} rotation={[0, (s * Math.PI) / 2, 0]} />
        ))}
        {[0, Math.PI / 2, Math.PI, -Math.PI / 2].map((a) => (
          <mesh key={a} position={[Math.sin(a) * 2.2, Math.cos(a) * 2.2, 11]} rotation={[0, 0, -a]} material={matte('#3d4ef2', 0.5)}>
            <boxGeometry args={[0.2, 3, 2.6]} />
          </mesh>
        ))}
        <mesh position={[0, -4.3, 0]} material={matte('#2b2f3a', 0.4)}>
          <boxGeometry args={[1.4, 1.1, 4]} />
        </mesh>
      </StaticBatch>
    </group>
  );
}

export function Landmarks({ game }: { game: Game }) {
  return (
    <>
      {MONUMENTS.map((m) => (
        <Monument key={m.id} m={m} />
      ))}
      {BILLBOARDS.map((_, i) => (
        <Billboard key={i} i={i} />
      ))}
      <Blimp game={game} />
    </>
  );
}
