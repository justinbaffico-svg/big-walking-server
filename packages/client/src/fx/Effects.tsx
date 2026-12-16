import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { Game } from '../game/Game';
import { Lamp, type LampLight } from './LightPool';

/** Sky flares (with drifting smoke) and gourd-reward confetti bursts. */

const MAX_CONFETTI = 600;
const CONFETTI_COLORS = ['#d92b2b', '#f2c318', '#3b6fc4', '#2ea836', '#ffffff', '#ff8a2a'];

export function Effects({ game }: { game: Game }) {
  // ---- Confetti (instanced quads with simple physics)
  const confetti = useMemo(() => {
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.09, 0.14), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }), MAX_CONFETTI);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CONFETTI * 3), 3);
    mesh.count = 0;
    mesh.frustumCulled = false;
    return mesh;
  }, []);
  const parts = useRef<Array<{ p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; w: THREE.Vector3; life: number; c: THREE.Color }>>([]);

  useEffect(
    () =>
      game.onEvent((e) => {
        if (e.type !== 'confetti') return;
        for (let i = 0; i < 140; i++) {
          if (parts.current.length >= MAX_CONFETTI) parts.current.shift();
          const a = Math.random() * Math.PI * 2;
          const s = 2 + Math.random() * 5;
          parts.current.push({
            p: new THREE.Vector3(e.x, e.y, e.z),
            v: new THREE.Vector3(Math.cos(a) * s * 0.6, 4 + Math.random() * 6, Math.sin(a) * s * 0.6),
            r: new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6),
            w: new THREE.Vector3(Math.random() * 10 - 5, Math.random() * 10 - 5, Math.random() * 10 - 5),
            life: 4 + Math.random() * 2,
            c: new THREE.Color(i % 3 === 0 ? e.color : CONFETTI_COLORS[i % CONFETTI_COLORS.length]),
          });
        }
      }),
    [game],
  );

  // ---- Flares
  const flareMesh = useMemo(() => {
    const m = new THREE.InstancedMesh(new THREE.SphereGeometry(0.35, 12, 8), new THREE.MeshBasicMaterial({ toneMapped: false }), 16);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(16 * 3), 3);
    m.frustumCulled = false;
    return m;
  }, []);
  const smoke = useMemo(() => {
    const m = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.35, depthWrite: false, roughness: 1 }), 16 * 24);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(16 * 24 * 3), 3);
    m.frustumCulled = false;
    return m;
  }, []);
  const trails = useRef(new Map<string, Array<{ p: THREE.Vector3; t: number }>>());
  const flareLight = useRef<LampLight>(null!);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const col = useMemo(() => new THREE.Color(), []);

  useFrame(({ clock }, dt) => {
    const now = clock.elapsedTime;
    // Confetti
    const list = parts.current;
    for (let i = list.length - 1; i >= 0; i--) {
      const c = list[i];
      c.life -= dt;
      if (c.life <= 0) {
        list.splice(i, 1);
        continue;
      }
      c.v.y -= 9 * dt;
      c.v.multiplyScalar(1 - dt * 1.6);
      c.p.addScaledVector(c.v, dt);
      c.r.x += c.w.x * dt;
      c.r.y += c.w.y * dt;
      c.r.z += c.w.z * dt;
    }
    list.forEach((c, i) => {
      dummy.position.copy(c.p);
      dummy.rotation.copy(c.r);
      dummy.scale.setScalar(Math.min(1, c.life));
      dummy.updateMatrix();
      confetti.setMatrixAt(i, dummy.matrix);
      confetti.setColorAt(i, c.c);
    });
    confetti.count = list.length;
    confetti.instanceMatrix.needsUpdate = true;
    if (confetti.instanceColor) confetti.instanceColor.needsUpdate = true;

    // Flares + smoke trails
    const flares = game.sim.flares;
    let brightest: { x: number; y: number; z: number; color: string } | null = null;
    flares.slice(0, 16).forEach((f, i) => {
      const age = game.sim.time - f.born;
      const glow = age < 11 ? 1 : Math.max(0, 1 - (age - 11) / 3);
      dummy.position.set(f.x, f.y, f.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(glow * (1 + Math.sin(now * 25 + i) * 0.15));
      dummy.updateMatrix();
      flareMesh.setMatrixAt(i, dummy.matrix);
      flareMesh.setColorAt(i, col.set(f.color).multiplyScalar(3));
      let trail = trails.current.get(f.id);
      if (!trail) trails.current.set(f.id, (trail = []));
      if (!trail.length || trail[trail.length - 1].p.distanceTo(dummy.position) > 1.5) trail.push({ p: dummy.position.clone(), t: now });
      if (trail.length > 24) trail.shift();
      if (!brightest || f.y > brightest.y) brightest = f;
    });
    flareMesh.count = Math.min(16, flares.length);
    flareMesh.instanceMatrix.needsUpdate = true;
    if (flareMesh.instanceColor) flareMesh.instanceColor.needsUpdate = true;

    const alive = new Set(flares.map((f) => f.id));
    for (const id of trails.current.keys()) if (!alive.has(id)) trails.current.delete(id);
    let k = 0;
    for (const [id, trail] of trails.current) {
      const f = flares.find((x) => x.id === id);
      for (const s of trail) {
        if (k >= 16 * 24) break;
        const age = now - s.t;
        dummy.position.copy(s.p).add(new THREE.Vector3(Math.sin(age * 0.3) * age * 0.2, age * 0.15, 0));
        dummy.scale.setScalar(0.4 + age * 0.35);
        dummy.updateMatrix();
        smoke.setMatrixAt(k, dummy.matrix);
        smoke.setColorAt(k, col.set(f?.color ?? '#ffffff').lerp(new THREE.Color('#ffffff'), 0.5));
        k++;
      }
    }
    smoke.count = k;
    smoke.instanceMatrix.needsUpdate = true;
    if (smoke.instanceColor) smoke.instanceColor.needsUpdate = true;

    if (brightest) {
      const b = brightest as { x: number; y: number; z: number; color: string };
      flareLight.current.position.set(b.x, b.y, b.z);
      flareLight.current.color.set(b.color);
      flareLight.current.intensity = 60;
    } else flareLight.current.intensity = 0;
  });

  return (
    <>
      <primitive object={confetti} />
      <primitive object={flareMesh} />
      <primitive object={smoke} />
      {/* Priority 4: a live flare outranks room lamps for a pool slot. */}
      <Lamp ref={flareLight} distance={120} decay={1.4} intensity={0} priority={4} />
    </>
  );
}
