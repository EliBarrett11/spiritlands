// Stage 11c: the sun's shadow map for the Shapes buildings (and, stage 11d,
// the relief units).
//
// An orthographic camera looks along the sun at the patch of planet round
// the camera's view (snapped to whole texels, so shadows don't crawl as the
// view moves) and draws the building proxies' depth (alpha-tested, so the
// picture's holes let light through). The terrain and the proxies sample it
// through the shared lighting uniforms (shaders.ts: sunShadowMap).

import * as THREE from 'three';
import { lighting } from './shaders';

/** Shadow map size (texels a side). */
export const SUN_SHADOW_SIZE = 2048;
/** The shadowed patch's half size: this share of the camera's distance, within these bounds (world units). */
export const SUN_SHADOW_REACH = 0.85;
export const SUN_SHADOW_MIN = 5;
export const SUN_SHADOW_MAX = 48;

const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _c = new THREE.Vector3();
const _m = new THREE.Matrix4();
const BIAS = new THREE.Matrix4().set(
  0.5, 0, 0, 0.5,
  0, 0.5, 0, 0.5,
  0, 0, 0.5, 0.5,
  0, 0, 0, 1,
);

export class SunShadow {
  readonly target: THREE.WebGLRenderTarget;
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  /** Whether the map was drawn this frame (and is being sampled). */
  on = false;

  constructor(size = SUN_SHADOW_SIZE) {
    const depth = new THREE.DepthTexture(size, size);
    depth.type = THREE.UnsignedIntType;
    depth.minFilter = THREE.NearestFilter;
    depth.magFilter = THREE.NearestFilter;
    this.target = new THREE.WebGLRenderTarget(size, size, { depthTexture: depth, depthBuffer: true });
    this.target.texture.generateMipmaps = false;
    lighting.uShadowMap.value = depth;
    lighting.uShadowParams.value.set(1 / size, 0.0015, 0.02, 0);
  }

  /**
   * Fits the sun camera round `centre` (a point on the ground) with half size
   * `half`, looking along -sunDir. Returns false (and turns sampling off) at
   * night, when the sun is under the horizon there.
   */
  fit(centre: THREE.Vector3, sunDir: THREE.Vector3, half: number): boolean {
    const up = _u.copy(centre).normalize();
    if (up.dot(sunDir) < -0.05) return (this.on = false);
    const size = this.target.width;
    const cam = this.camera;
    // A stable frame round the sun direction.
    _f.copy(sunDir).normalize();
    _r.set(0, 1, 0).cross(_f);
    if (_r.lengthSq() < 1e-6) _r.set(1, 0, 0).cross(_f);
    _r.normalize();
    _u.crossVectors(_f, _r).normalize();
    // Snap the centre to whole texels in the sun's frame.
    const texel = (2 * half) / size;
    const a = Math.round(centre.dot(_r) / texel) * texel;
    const b = Math.round(centre.dot(_u) / texel) * texel;
    const d = centre.dot(_f);
    _c.copy(_r).multiplyScalar(a).addScaledVector(_u, b).addScaledVector(_f, d);
    const back = Math.max(60, half * 4);
    cam.position.copy(_c).addScaledVector(_f, back);
    cam.up.copy(_u);
    cam.lookAt(_c);
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = 0.1;
    cam.far = back * 2;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    _m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    lighting.uShadowMatrix.value.multiplyMatrices(BIAS, _m);
    // Depth bias: about two texels' worth of slope, in map depth units.
    lighting.uShadowParams.value.set(1 / size, (texel * 1.5) / cam.far, texel * 1.2, 0);
    return (this.on = true);
  }

  /**
   * Draws the casters (already switched to their depth materials by the
   * caller) into the map. `clear` false (stage 11d) adds to what an earlier
   * call this frame drew (the relief units after the shapes).
   */
  render(renderer: THREE.WebGLRenderer, casters: THREE.Object3D, clear = true): void {
    const was = renderer.getRenderTarget();
    const auto = renderer.autoClear;
    renderer.setRenderTarget(this.target);
    renderer.autoClear = false;
    if (clear) renderer.clear(true, true, false);
    renderer.render(casters, this.camera);
    renderer.autoClear = auto;
    renderer.setRenderTarget(was);
  }

  /** Sampling on or off (lighting.uShadowOn). */
  setSampling(on: boolean): void {
    lighting.uShadowOn.value = on && this.on ? 1 : 0;
  }

  dispose(): void {
    this.target.dispose();
    this.target.depthTexture?.dispose();
  }
}
