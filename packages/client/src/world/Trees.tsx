import { useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Game } from '../game/Game';
import { resolveGraphics, sceneryRange, type GraphicsQuality } from '../core/graphicsSettings';
import * as THREE from 'three';
import { renderedHeight, TerrainSegmentsContext } from './Terrain';
import { distantBark, needsDetailedBark, propRootY } from './treeDetail';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fbm, getScatter, landMask, mulberry32, terrainHeight, type TreeSpec } from '@bigwalk/shared';

/**
 * Tropical Indian-archipelago trees on the shared scatter spots (so collisions are unchanged):
 * leaning coconut palms with drooping fronds and coconut clusters along the coasts and trails, and
 * great banyans with aerial prop-roots and broad glossy canopies inland. Leaf cards are alpha-tested so
 * the sun throws properly dappled shadows.
 */

const PALM_BARK = new THREE.Color('#9b8a72');
const PALM_RING = new THREE.Color('#6d5d49');
const BANYAN_BARK = new THREE.Color('#a39a8a');
const BANYAN_DARK = new THREE.Color('#6b6153');
const COCONUT = new THREE.Color('#7a5a2a');
const FROND_TINTS = ['#ffffff', '#f0f6d8', '#e4f0cc', '#fff4cc'].map((c) => new THREE.Color(c));
const LEAF_TINTS = ['#ffffff', '#e8f2dc', '#dcebd0', '#f4f6e0', '#d4e6c8'].map((c) => new THREE.Color(c));

type Kind = 'palm' | 'banyan';

function treeKind(t: TreeSpec): Kind {
  // Palms crowd the coasts; banyans own the inland groves.
  const coastal = landMask(t.x, t.z) < 0.32;
  const r = mulberry32(t.seed + 911)();
  return coastal || r < 0.65 ? 'palm' : 'banyan';
}

/** Palm frond: a midrib with feathery pinnae on transparent ground. */
function frondTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(31);
  const greens = ['#4f7a2a', '#5e8a32', '#6c9638', '#45702a'];
  ctx.strokeStyle = '#6b6a2a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(32, 0);
  ctx.lineTo(32, 256);
  ctx.stroke();
  for (let y = 6; y < 250; y += 5) {
    const len = 28 * Math.sin((y / 256) * Math.PI) + 4;
    for (const side of [-1, 1]) {
      ctx.strokeStyle = greens[Math.floor(rand() * greens.length)];
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(32, y);
      ctx.quadraticCurveTo(32 + side * len * 0.6, y + 4, 32 + side * len, y + 10 + rand() * 4);
      ctx.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Broad, glossy banyan / mango leaves. */
function leafTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(78);
  const greens = ['#3f6b2a', '#4c7a30', '#58873a', '#355e24', '#628f40', '#2f5520'];
  for (let i = 0; i < 260; i++) {
    const x = 18 + rand() * 220;
    const y = 18 + rand() * 220;
    if (Math.hypot(x - 128, (y - 128) * 1.2) > 116 + rand() * 10) continue;
    const ang = rand() * Math.PI * 2;
    const len = 14 + rand() * 12;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.fillStyle = greens[Math.floor(rand() * greens.length)];
    ctx.beginPath();
    ctx.ellipse(len / 2, 0, len / 2, len * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function limbGeometry(from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, seed: number, palm: boolean, segs = 6, detail: GraphicsQuality = 'high'): THREE.CylinderGeometry {
  const len = from.distanceTo(to);
  const g = new THREE.CylinderGeometry(r1, r0, len, {low: 5, medium: 6, high: 8}[detail], detail === 'high' ? Math.max(segs, palm ? Math.ceil(len * 3) : segs) : detail === 'medium' ? 3 : 2, true);
  g.translate(0, len / 2, 0);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const n = fbm(pos.getX(i) * 3 + seed, y * 1.7 + seed * 0.3, 2);
    if (palm) {
      // Ringed palm trunk.
      const ring = Math.abs(Math.sin(y * 9 + seed)) < 0.25;
      c.copy(PALM_BARK).lerp(PALM_RING, ring ? 0.7 : THREE.MathUtils.clamp(n + 0.2, 0, 0.4));
    } else {
      c.copy(BANYAN_BARK).lerp(BANYAN_DARK, THREE.MathUtils.clamp(n * 1.6 + 0.3, 0, 0.85));
    }
    colors.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const dir = to.clone().sub(from).normalize();
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
  g.translate(from.x, from.y, from.z);
  g.deleteAttribute('uv');
  return g;
}

/** One drooping frond as a bent strip, from the crown outward. */
function frond(crown: THREE.Vector3, yaw: number, len: number, droop: number, tint: THREE.Color, detail: GraphicsQuality): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1.1, len, 1, {low: 3, medium: 5, high: 8}[detail]);
  g.translate(0, len / 2, 0);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / len;
    const x = pos.getX(i) * (0.35 + Math.sin(t * Math.PI) * 0.9);
    // Arch up a little, then droop.
    const out = t * len;
    const up = Math.sin(t * Math.PI * 0.6) * len * 0.22 - t * t * droop * len;
    pos.setXYZ(i, x, up, -out);
  }
  g.rotateY(yaw);
  g.translate(crown.x, crown.y, crown.z);
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) colors.set([tint.r, tint.g, tint.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  const n = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, n.getX(i) * 0.3, Math.abs(n.getY(i)) + 0.8, n.getZ(i) * 0.3);
  return g;
}

/** Spatial batches let WebGL cull trees outside the camera view, rather than submit the whole island. */
function chunkBy<T>(parts: T[], center: (p: T) => THREE.Vector3): T[][] {
  const cells = new Map<string, T[]>();
  for (const part of parts) {
    const p = center(part); const key = `${Math.floor(p.x / 64)},${Math.floor(p.z / 64)}`;
    const list = cells.get(key) ?? []; list.push(part); cells.set(key, list);
  }
  return [...cells.values()];
}
function geometryBatches<T extends THREE.BufferGeometry>(parts: T[], mat: THREE.Material, name: string, onCell?: (cell: T[], mesh: THREE.Mesh) => void): THREE.Mesh[] {
  const cells = chunkBy(parts, (g) => { g.computeBoundingSphere(); return g.boundingSphere!.center; });
  const meshes = cells.map((cell, i) => {
    const geo = mergeGeometries(cell)!; geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat); mesh.name = `${name}-${i}`;
    mesh.castShadow = mesh.receiveShadow = true;
    onCell?.(cell, mesh);
    return mesh;
  });
  parts.forEach((p) => p.dispose());
  return meshes;
}
export function Trees({ game }: { game: Game }) {
  const mobile = game.input.isTouchDevice;
  // Under Auto the trees keep the detail Auto started with (settings resolved without its downshifted
  // level): a rebuild stalls ~0.1 s mid-play, while leaves and nuts still thin out with the scenery distance.
  const detail = useSyncExternalStore(game.subscribeHud, () => resolveGraphics(game.hud.graphics, mobile).trees);
  const leafShadows = useSyncExternalStore(game.subscribeHud, () => game.hud.graphicsProfile.leafShadows);
  return <TreeLayer key={detail} game={game} detail={detail} leafShadows={leafShadows} />;
}
function TreeLayer({ game, detail, leafShadows }: { game: Game; detail: GraphicsQuality; leafShadows: boolean }) {
  const segments = useContext(TerrainSegmentsContext);
  const { trunks, trunkDetail, fronds, nuts, canopy } = useMemo(() => {
    const surface = segments === null ? terrainHeight : renderedHeight(segments);
    const limb: typeof limbGeometry = (from, to, r0, r1, seed, palm, segs = 6) => limbGeometry(from, to, r0, r1, seed, palm, segs, detail);
    const { trees } = getScatter();
    const bark: THREE.CylinderGeometry[] = [];
    const frondParts: THREE.BufferGeometry[] = [];
    const nutSpots: THREE.Vector3[] = [];
    const clumps: Array<{ p: THREE.Vector3; s: THREE.Vector3; c: THREE.Color; r: number }> = [];

    for (const t of trees) {
      const rand = mulberry32(t.seed);
      if (treeKind(t) === 'palm') {
        const stems = Math.min(t.trunks, 2);
        for (let k = 0; k < stems; k++) {
          const ang = rand() * Math.PI * 2;
          const h = (8 + rand() * 6) * t.scale;
          const lean = 0.18 + Math.abs(t.lean) + rand() * 0.25 + k * 0.15;
          // A gently curving trunk in three segments.
          let p = new THREE.Vector3(t.x + Math.cos(ang) * 0.3 * k, t.y - 0.4, t.z + Math.sin(ang) * 0.3 * k);
          const r0 = (0.22 + rand() * 0.05) * t.scale;
          for (let s = 0; s < 3; s++) {
            const bend = lean * (0.5 + s * 0.35);
            const next = p.clone().add(new THREE.Vector3(Math.cos(ang) * bend * h * 0.33, h * 0.33, Math.sin(ang) * bend * h * 0.33));
            bark.push(limb(p, next, r0 * (1 - s * 0.18), r0 * (0.82 - s * 0.18), t.seed + s, true, 4));
            p = next;
          }
          const fr = 8 + Math.floor(rand() * 4);
          for (let f = 0; f < fr; f++) {
            const yaw = (f / fr) * Math.PI * 2 + rand() * 0.4;
            const len = (3.2 + rand() * 1.6) * t.scale;
            const droop = 0.55 + rand() * 0.35;
            const tint = FROND_TINTS[Math.floor(rand() * FROND_TINTS.length)];
            // Consume the same random draws at every detail, preserving tree/coconut placement.
            if (detail === 'high' || (detail === 'medium' ? f % 3 !== 2 : f % 2 === 0)) frondParts.push(frond(p, yaw, len, droop, tint, detail));
          }
          const nn = 2 + Math.floor(rand() * 3);
          for (let i = 0; i < nn; i++) {
            const a = rand() * Math.PI * 2;
            nutSpots.push(p.clone().add(new THREE.Vector3(Math.cos(a) * 0.28, -0.35 - rand() * 0.2, Math.sin(a) * 0.28)));
          }
        }
      } else {
        // Banyan: a fat trunk, spreading limbs, aerial prop-roots and a wide glossy canopy.
        const s = t.scale * 1.25;
        const base = new THREE.Vector3(t.x, t.y - 0.4, t.z);
        const top = base.clone().add(new THREE.Vector3(t.lean * 2, 5.5 * s, 0));
        bark.push(limb(base, top, 0.55 * s, 0.38 * s, t.seed, false));
        const limbs = 4 + Math.floor(rand() * 3);
        for (let l = 0; l < limbs; l++) {
          const a = (l / limbs) * Math.PI * 2 + rand() * 0.6;
          const reach = (4 + rand() * 3) * s;
          const tip = top.clone().add(new THREE.Vector3(Math.cos(a) * reach, (0.8 + rand() * 1.4) * s, Math.sin(a) * reach));
          bark.push(limb(top.clone().add(new THREE.Vector3(0, -0.6 * s, 0)), tip, 0.24 * s, 0.1 * s, t.seed + l * 3, false, 4));
          // Prop roots dropping from the limbs.
          for (let r = 0; r < 2; r++) {
            const at = top.clone().lerp(tip, 0.45 + r * 0.35);
            if (rand() >= 0.75) continue; // Same draw per root, even when the foot would land on a path.
            const y = propRootY(at.x, at.z, at.y, surface);
            if (y === null) continue;
            const foot = new THREE.Vector3(at.x, y, at.z);
            bark.push(limb(foot, at, 0.07 * s, 0.04 * s, t.seed + l * 5 + r, false, 3));
          }
          const n = 8 + Math.floor(rand() * 3);
          for (let j = 0; j < n; j++) {
            const r = (1.2 + rand() * 0.9) * s;
            const along = top.clone().lerp(tip, 0.35 + rand() * 0.75);
            clumps.push({
              p: along.add(new THREE.Vector3((rand() - 0.5) * 3 * s, (0.4 + rand() * 1.4) * s, (rand() - 0.5) * 3 * s)),
              s: new THREE.Vector3(r * 1.35, r * 0.8, r * 1.35),
              c: LEAF_TINTS[Math.floor(rand() * LEAF_TINTS.length)].clone().multiplyScalar(0.85 + rand() * 0.2),
              r: rand() * Math.PI,
            });
          }
        }
        for (let j = 0; j < 6; j++) {
          const r = (1.3 + rand() * 0.8) * s;
          clumps.push({
            p: top.clone().add(new THREE.Vector3((rand() - 0.5) * 4 * s, (1.2 + rand() * 1.4) * s, (rand() - 0.5) * 4 * s)),
            s: new THREE.Vector3(r * 1.3, r * 0.85, r * 1.3),
            c: LEAF_TINTS[Math.floor(rand() * LEAF_TINTS.length)].clone().multiplyScalar(0.85 + rand() * 0.2),
            r: rand() * Math.PI,
          });
        }
      }
    }
    const barkMat = detail === 'low' ? new THREE.MeshLambertMaterial({ vertexColors: true }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
    const frondMat = new THREE.MeshStandardMaterial({ map: frondTexture(), vertexColors: true, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.6 });
    const trunkDetail: Array<{ mesh: THREE.Mesh; full: THREE.BufferGeometry; far: THREE.BufferGeometry }> = [];
    const trunkMeshes = geometryBatches(bark, barkMat, 'tree-trunk', (cell, mesh) => {
      trunkDetail.push({ mesh, full: mesh.geometry, far: distantBark(cell, mesh.geometry) });
    });
    const frondMeshes = geometryBatches(frondParts, frondMat, 'tree-frond');
    const nutGeo = new THREE.SphereGeometry(0.17, detail === 'high' ? 10 : 6, detail === 'high' ? 8 : 4);
    const nutMat = new THREE.MeshStandardMaterial({ color: COCONUT, roughness: 0.6 });
    const dummy = new THREE.Object3D();
    const nutMeshes = chunkBy(nutSpots, (p) => p).map((spots, cell) => {
      const mesh = new THREE.InstancedMesh(nutGeo, nutMat, spots.length);
      spots.forEach((p, i) => {
        dummy.position.copy(p); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1.15, 1); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.name = `tree-nuts-${cell}`; mesh.castShadow = true; mesh.computeBoundingSphere();
      return mesh;
    });
    const cards: THREE.BufferGeometry[] = [];
    const crand = mulberry32(4242);
    for (let k = 0; k < 6; k++) {
      const q = new THREE.PlaneGeometry(2.3, 1.7);
      q.rotateX((crand() - 0.5) * 0.9); q.rotateY(crand() * Math.PI);
      q.translate((crand() - 0.5) * 0.7, (crand() - 0.5) * 0.4, (crand() - 0.5) * 0.7);
      if (k < {low: 2, medium: 4, high: 6}[detail]) cards.push(q); else q.dispose();
    }
    const leafGeo = mergeGeometries(cards)!; cards.forEach((g) => g.dispose());
    const leafMat = new THREE.MeshStandardMaterial({ map: leafTexture(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.55 });
    leafMat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        'float faceDirection = gl_FrontFacing ? 1.0 : -1.0;\nvec3 normal = normalize(vNormal) * faceDirection;\nnormal = normalize(normal + vec3(0.0, 0.6, 0.0));\nvec3 nonPerturbedNormal = normal;',
      );
    };
    const canopyMeshes = chunkBy(clumps, (c) => c.p).map((clumps, cell) => {
      const mesh = new THREE.InstancedMesh(leafGeo, leafMat, clumps.length);
      clumps.forEach((c, i) => {
        dummy.position.copy(c.p); dummy.rotation.set(0, c.r, 0); dummy.scale.copy(c.s); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix); mesh.setColorAt(i, c.c);
      });
      mesh.name = `tree-canopy-${cell}`; mesh.castShadow = mesh.receiveShadow = true; mesh.computeBoundingSphere(); return mesh;
    });
    return { trunks: trunkMeshes, trunkDetail, fronds: frondMeshes, nuts: nutMeshes, canopy: canopyMeshes };
  }, [detail, segments]);
  const meshes = useMemo(() => [...trunks, ...fronds, ...nuts, ...canopy], [trunks, fronds, nuts, canopy]);
  const scenery = useMemo(() => [...fronds, ...nuts, ...canopy], [fronds, nuts, canopy]);
  useEffect(() => {
    fronds.forEach((m) => { m.castShadow = leafShadows; });
    canopy.forEach((m) => { m.castShadow = leafShadows; });
  }, [fronds, canopy, leafShadows]);
  useEffect(() => () => {
    const geometries = new Set<THREE.BufferGeometry>(); const materials = new Set<THREE.Material>();
    for (const mesh of meshes) { geometries.add(mesh.geometry); materials.add(mesh.material as THREE.Material); if (mesh instanceof THREE.InstancedMesh) mesh.dispose(); }
    for (const { full, far } of trunkDetail) { geometries.add(full); geometries.add(far); }
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => { (m as THREE.MeshStandardMaterial).map?.dispose(); m.dispose(); });
  }, [meshes, trunkDetail]);
  useFrame(({ camera }) => {
    const lens = game.camera.scope || game.camera.zoom;
    const range = sceneryRange(game.hud.graphicsProfile.distance, lens);
    for (const { mesh, full, far } of trunkDetail) {
      const sphere = full.boundingSphere!;
      const dist = sphere.center.distanceTo(camera.position) - sphere.radius;
      mesh.geometry = needsDetailedBark(dist, lens, mesh.geometry === full) ? full : far;
    }
    for (const mesh of scenery) {
      const sphere = mesh instanceof THREE.InstancedMesh ? mesh.boundingSphere : mesh.geometry.boundingSphere;
      mesh.visible = !sphere || Math.hypot(camera.position.x - sphere.center.x, camera.position.z - sphere.center.z) < range + sphere.radius;
    }
  });
  return <group name="trees">{meshes.map((mesh) => <primitive key={mesh.name} object={mesh} dispose={null} />)}</group>;
}
