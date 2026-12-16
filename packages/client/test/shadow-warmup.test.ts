import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { warmCutoutShadow } from '../src/world/shadowWarmup';

function renderer(enabled = true) {
  let target: THREE.WebGLRenderTarget | null = null;
  const compile = vi.fn();
  const setRenderTarget = vi.fn((next: THREE.WebGLRenderTarget | null) => { target = next; });
  const gl = { shadowMap: { enabled }, compile, setRenderTarget, getRenderTarget: () => target, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0 } as unknown as THREE.WebGLRenderer;
  return { gl, compile, setRenderTarget };
}

describe('targeted cutout shadow warmup', () => {
  it('compiles a matching depth shader offscreen without drawing or touching the source', () => {
    const { gl, compile, setRenderTarget } = renderer();
    const map = new THREE.Texture();
    const source = new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide });
    const sourceVersion = source.version;
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
    const fog = new THREE.FogExp2('#112233', 0.006);
    scene.fog = fog;
    const sun = new THREE.DirectionalLight();
    sun.castShadow = true;
    scene.add(sun, new THREE.HemisphereLight(), ...Array.from({ length: 4 }, () => new THREE.PointLight()));
    let compiledInTarget: THREE.WebGLRenderTarget | null = null;
    compile.mockImplementation(() => { compiledInTarget = gl.getRenderTarget(); });
    const release = warmCutoutShadow(gl, camera, scene, source);
    expect(compile).toHaveBeenCalledTimes(1);
    const [proxy, usedCamera, usedScene] = compile.mock.calls[0] as [THREE.Mesh, THREE.Camera, THREE.Scene];
    const depth = proxy.material as THREE.MeshDepthMaterial;
    expect(depth.isMeshDepthMaterial).toBe(true);
    expect(depth.map).toBe(map);
    expect(depth.alphaTest).toBe(0.5);
    expect(depth.side).toBe(THREE.DoubleSide);
    expect(usedCamera).toBe(camera);
    expect(usedScene).not.toBe(scene);
    expect(usedScene.fog).toBeNull();
    expect(usedScene.environment).toBeNull();
    expect(usedScene.children.map(o => o.type)).toEqual(scene.children.map(o => o.type));
    expect(usedScene.children.filter(o => (o as THREE.Light).castShadow)).toHaveLength(1);
    expect(usedScene.children[0]).not.toBe(sun);
    expect(sun.parent).toBe(scene);
    expect(scene.fog).toBe(fog);
    expect(proxy.parent).toBeNull();
    expect(scene.children).toHaveLength(6);
    expect(compiledInTarget).toBeInstanceOf(THREE.WebGLRenderTarget);
    expect(gl.getRenderTarget()).toBeNull();
    expect(setRenderTarget).toHaveBeenCalledTimes(2);
    expect(source.version).toBe(sourceVersion);
    const dispose = vi.spyOn(depth, 'dispose');
    expect(dispose).not.toHaveBeenCalled();
    release();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('restores the prior target even if preparation fails', () => {
    const { gl, compile } = renderer();
    const prior = new THREE.WebGLRenderTarget(4, 4);
    gl.setRenderTarget(prior);
    compile.mockImplementation(() => { throw new Error('compile failed'); });
    const source = new THREE.MeshStandardMaterial({ map: new THREE.Texture(), alphaTest: 0.5 });
    expect(() => warmCutoutShadow(gl, new THREE.Camera(), new THREE.Scene(), source)).toThrow('compile failed');
    expect(gl.getRenderTarget()).toBe(prior);
  });

  it('skips the warmup when shadows are disabled', () => {
    const { gl, compile, setRenderTarget } = renderer(false);
    const source = new THREE.MeshStandardMaterial({ map: new THREE.Texture(), alphaTest: 0.5 });
    warmCutoutShadow(gl, new THREE.Camera(), new THREE.Scene(), source)();
    expect(compile).not.toHaveBeenCalled();
    expect(setRenderTarget).not.toHaveBeenCalled();
  });
});
