// Stage 11 effects: the terrain's depth (a cheap half-resolution pre-pass:
// the ground marks are projected with it, and on High particles fade softly
// where they meet the ground), and, High only, the screen distortion: heat haze over fires and lava and
// shockwave rings from blasts, drawn as offsets into their own target and
// applied by a pass in the composer before the bloom.

import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { fxScreen } from './particles';

export class DistortStage {
  readonly scene = new THREE.Scene();
  readonly pass: ShaderPass;
  private target: THREE.WebGLRenderTarget;
  private depthTarget: THREE.WebGLRenderTarget;
  private depthMat = new THREE.MeshDepthMaterial();
  private swapped: { mesh: THREE.Mesh; mat: THREE.Material | THREE.Material[]; visible: boolean }[] = [];
  /** Strength of the distortion (screen fraction per unit offset). */
  strength = 0.012;
  enabled = true;

  constructor() {
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.depthTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
    this.depthTarget.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    this.depthMat.depthPacking = THREE.BasicDepthPacking;
    this.pass = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, tDistort: { value: null }, uStrength: { value: this.strength } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D tDistort;
        uniform float uStrength;
        varying vec2 vUv;
        void main() {
          vec2 off = texture2D(tDistort, vUv).rg * uStrength;
          // A touch of colour split on strong offsets (shockwaves).
          float k = length(off) * 6.0;
          vec4 c = texture2D(tDiffuse, vUv + off);
          c.r = mix(c.r, texture2D(tDiffuse, vUv + off * (1.0 + k)).r, min(0.6, k * 20.0));
          gl_FragColor = c;
        }`,
    });
    // (Set after: ShaderPass clones its uniforms, and render target textures can't be cloned.)
    this.pass.uniforms.tDistort!.value = this.target.texture;
    fxScreen.uDepthTex.value = this.depthTarget.depthTexture;
  }

  /** The screen size the targets were last sized for (0 until the first frame). */
  width = 0;
  height = 0;

  setSize(w: number, h: number): void {
    this.width = w;
    this.height = h;
    this.target.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    this.depthTarget.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    this.depthTarget.depthTexture!.image.width = Math.max(1, w >> 1);
    this.depthTarget.depthTexture!.image.height = Math.max(1, h >> 1);
    fxScreen.uScreen.value.set(Math.max(1, w), Math.max(1, h));
  }

  /** Draws the terrain's depth (opaque meshes of `ground`) into the half-size depth texture. */
  renderDepth(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, ground: THREE.Object3D): void {
    this.swapped.length = 0;
    ground.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      // Water too: splashes and rings sit on its surface.
      this.swapped.push({ mesh: m, mat: m.material, visible: m.visible });
      m.material = this.depthMat;
    });
    const prev = renderer.getRenderTarget();
    const auto = renderer.autoClear;
    renderer.autoClear = true;
    renderer.setRenderTarget(this.depthTarget);
    renderer.render(ground, camera);
    renderer.setRenderTarget(prev);
    renderer.autoClear = auto;
    for (const s of this.swapped) {
      s.mesh.material = s.mat;
      s.mesh.visible = s.visible;
    }
  }

  /** Draws the distortion particles into their target. */
  renderDistort(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    this.pass.uniforms.uStrength!.value = this.enabled ? this.strength : 0;
    const prev = renderer.getRenderTarget();
    const clear = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    if (this.enabled) renderer.render(this.scene, camera);
    renderer.setRenderTarget(prev);
    renderer.setClearColor(clear, alpha);
  }
}
