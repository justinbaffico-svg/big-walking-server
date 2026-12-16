import * as THREE from 'three';

/** Shared matte "brutalist primary" materials for puzzle architecture. */
const cache = new Map<string, THREE.MeshStandardMaterial>();

export function matte(color: string, roughness = 0.88, metalness = 0.02): THREE.MeshStandardMaterial {
  const key = `${color}:${roughness}:${metalness}`;
  let m = cache.get(key);
  if (!m) cache.set(key, (m = new THREE.MeshStandardMaterial({ color, roughness, metalness })));
  return m;
}

export const MAT = {
  cobalt: matte('#1f4fa8', 0.55, 0.3),
  crimson: matte('#9c1c22', 0.9),
  lime: matte('#a6c41c', 0.92),
  yellow: matte('#e9bd14', 0.55, 0.06),
  safetyRed: matte('#b8291c', 0.75),
  rust: matte('#8e3b22', 0.9),
  terracotta: matte('#c4572f', 0.92),
  concrete: matte('#a7a39b', 0.95),
  darkConcrete: matte('#7b776f', 0.95),
  wood: matte('#8a5a33', 0.85),
  lightWood: matte('#b88a55', 0.85),
  iron: matte('#1b1c1f', 0.5, 0.6),
  steel: matte('#9aa0a6', 0.35, 0.8),
  blueSteel: matte('#2b58b8', 0.45, 0.35),
  white: matte('#f1eee6', 0.8),
  black: matte('#121214', 0.6),
  glassDark: matte('#22303a', 0.15, 0.4),
  tarp: matte('#2f6db5', 0.8),
  rope: matte('#c9b48a', 0.95),
};

export function emissive(color: string, intensity = 2): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.4, toneMapped: false });
}

/**
 * A faint back-lit ink face. Sampling the same print for emission keeps black marks black instead of
 * washing them out, and keeps distant telescope clues readable when the local light pool is elsewhere.
 * The maps exist from construction, so crossing night never changes a material's shader variant.
 */
export function readableInk(map: THREE.Texture, roughness = 0.8, side: THREE.Side = THREE.FrontSide): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: '#ffffff', emissiveIntensity: 0.35, roughness, side });
  // Ink needs enough pixels to read; its faint backlight is not a distant signal beacon.
  material.userData.detailCullAsSurface = true;
  return material;
}
