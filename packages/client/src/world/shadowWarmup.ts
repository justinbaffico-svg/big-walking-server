import * as THREE from 'three';

/**
 * Prepare the alpha-cutout depth shader before the moving sun first includes a distant grating.
 * This is a compile-only proxy, never added to the scene or drawn. The small render target matches
 * the shadow pass's linear output/no tone mapping; compiling on the canvas would make another variant.
 * Keep the depth material until unmount so Three retains its cached program until real shadows use it.
 */
export function warmCutoutShadow(
  gl: THREE.WebGLRenderer,
  camera: THREE.Camera,
  scene: THREE.Scene,
  source: THREE.MeshStandardMaterial,
): () => void {
  if (!gl.shadowMap.enabled || !source.map || !(source.alphaTest > 0)) return () => {};
  const shadowSide = source.shadowSide ?? (source.side === THREE.FrontSide ? THREE.BackSide : source.side === THREE.BackSide ? THREE.FrontSide : THREE.DoubleSide);
  const depth = new THREE.MeshDepthMaterial({ map: source.map, alphaMap: source.alphaMap, alphaTest: source.alphaTest, side: shadowSide });
  const geometry = new THREE.BoxGeometry();
  const proxy = new THREE.Mesh(geometry, depth);
  // WebGLShadowMap renders depth against an empty scene (no fog/environment), while retaining the
  // current render state's light counts. Mirror that compile context without mutating the live island.
  const shadowContext = new THREE.Scene();
  scene.traverseVisible(object => {
    if ((object as THREE.Light).isLight) shadowContext.add(object.clone(false));
  });
  const target = new THREE.WebGLRenderTarget(1, 1);
  const previous = gl.getRenderTarget();
  const face = gl.getActiveCubeFace();
  const mip = gl.getActiveMipmapLevel();
  try {
    gl.setRenderTarget(target);
    gl.compile(proxy, camera, shadowContext);
  } catch (error) {
    depth.dispose();
    throw error;
  } finally {
    gl.setRenderTarget(previous, face, mip);
    target.dispose();
    geometry.dispose();
  }
  return () => depth.dispose();
}
