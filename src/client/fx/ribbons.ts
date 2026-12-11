// Stage 11 effects: ribbon trails. A ribbon is a strip through the recent
// positions of something moving (a fireball, a spirit orb, a debris rock),
// turned to face the camera, tapering and fading along its length, its
// surface scrolling through the noise texture: flame (hot at the head,
// licking), smoke (soft, widening), lightning (a sharp white core in a
// blue glow) and spirit (a bright core with a shimmering edge). Lightning
// bolts are static ribbons: all their points at once, flickering out.
// Every ribbon is in one draw call, rebuilt each frame.

import * as THREE from 'three';
import { fxClock } from './particles';
import { createFxTextures } from './textures';

export const RIBBON_FLAME = 0;
export const RIBBON_SMOKE = 1;
export const RIBBON_BOLT = 2;
export const RIBBON_SPIRIT = 3;

const MAX_VERTS = 24000;

export interface RibbonOpts {
  /** RIBBON_*. */
  kind: number;
  color: THREE.Color;
  /** Half-width at the head (world units), and how it scales at the tail. */
  width: number;
  tailWidth?: number;
  /** Seconds a point stays in the trail. */
  trail: number;
  /** 1 additive .. 0 alpha. */
  add?: number;
  bright?: number;
  /** Most points kept. */
  maxPoints?: number;
}

export class Ribbon {
  readonly pts: { p: THREE.Vector3; t: number }[] = [];
  released = false;
  /** Overall fade (0..1), the owner can set it. */
  alpha = 1;
  /** Static ribbons (lightning): die at this effects time. */
  until = Infinity;
  born = fxClock.uFxTime.value;
  constructor(readonly o: RibbonOpts) {}

  /** Adds the head's position this frame (skips tiny moves). */
  push(p: THREE.Vector3): void {
    const now = fxClock.uFxTime.value;
    const last = this.pts[this.pts.length - 1];
    if (last && last.p.distanceToSquared(p) < (this.o.width * 0.25) ** 2) {
      last.p.copy(p);
      last.t = now;
      return;
    }
    this.pts.push({ p: p.clone(), t: now });
    const max = this.o.maxPoints ?? 40;
    if (this.pts.length > max) this.pts.shift();
  }

  /** The owner is done: the trail fades out behind it. */
  release(): void {
    this.released = true;
  }
}

export class RibbonSet {
  readonly mesh: THREE.Mesh;
  private ribbons: Ribbon[] = [];
  private pos = new Float32Array(MAX_VERTS * 3);
  private col = new Float32Array(MAX_VERTS * 4);
  private uv = new Float32Array(MAX_VERTS * 4); // along, across, kind, additive
  private index: Uint32Array;
  vertsLast = 0;

  constructor() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('rib', new THREE.BufferAttribute(this.uv, 4).setUsage(THREE.DynamicDrawUsage));
    this.index = new Uint32Array((MAX_VERTS / 2) * 6);
    geo.setIndex(new THREE.BufferAttribute(this.index, 1).setUsage(THREE.DynamicDrawUsage));
    const tex = createFxTextures();
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...fxClock, uNoise: { value: tex.noise } },
      vertexShader: /* glsl */ `
        attribute vec4 color;
        attribute vec4 rib;
        varying vec4 vCol;
        varying vec4 vRib;
        varying vec3 vW;
        void main() {
          vCol = color;
          vRib = rib;
          vW = position;
          gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uNoise;
        uniform float uFxTime;
        varying vec4 vCol;
        varying vec4 vRib;
        varying vec3 vW;
        void main() {
          float u = vRib.x;          // 0 head .. 1 tail
          float v = vRib.y * 2.0 - 1.0;
          float kind = vRib.z;
          float a;
          vec3 col = vCol.rgb;
          if (kind < 0.5) {
            // Flame: licking noise, white-hot at the head, red at the tail.
            float n = texture2D(uNoise, vec2(u * 2.2 - uFxTime * 2.6, vRib.y * 0.7 + vCol.a * 0.0)).r;
            float n2 = texture2D(uNoise, vec2(u * 4.5 - uFxTime * 4.0, vRib.y * 1.3 + 0.37)).g;
            float body = 1.0 - smoothstep(0.25 + 0.5 * (1.0 - u), 1.0, abs(v) + (n - 0.5) * 0.9);
            a = body * smoothstep(0.15, 0.6, n2 + 0.45 * (1.0 - u)) * (1.0 - u);
            col *= mix(vec3(0.9, 0.35, 0.08), vec3(2.2, 1.7, 1.0), pow(1.0 - u, 3.0) * (1.0 - abs(v)));
          } else if (kind < 1.5) {
            // Smoke: soft, breaking up as it widens.
            float n = texture2D(uNoise, vec2(u * 1.5 - uFxTime * 0.3, vRib.y * 0.8)).r;
            a = (1.0 - smoothstep(0.2, 1.0, abs(v) + (n - 0.5) * 0.8)) * smoothstep(0.0, 0.15, u) * (1.0 - u) * (0.5 + 0.7 * n);
          } else if (kind < 2.5) {
            // Lightning: a white core in a blue glow.
            float core = exp(-v * v * 60.0);
            float glow = exp(-v * v * 5.0) * 0.45;
            a = core + glow;
            col = mix(col, vec3(1.0), core) * (1.0 + core * 3.0);
          } else {
            // Spirit: a bright core with a shimmering edge.
            float n = texture2D(uNoise, vec2(u * 3.0 - uFxTime * 1.8, vRib.y * 0.6)).g;
            a = (exp(-v * v * 8.0) + (1.0 - smoothstep(0.4, 1.0, abs(v))) * n * 0.6) * (1.0 - u);
            col *= 1.0 + exp(-v * v * 30.0) * 1.5;
          }
          a *= vCol.a;
          if (a < 0.003) discard;
          gl_FragColor = vec4(col * a, a * (1.0 - vRib.w));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6.5;
  }

  create(o: RibbonOpts): Ribbon {
    const r = new Ribbon(o);
    this.ribbons.push(r);
    return r;
  }

  /** A static ribbon through `points`, living `life` seconds (lightning). */
  bolt(points: THREE.Vector3[], o: RibbonOpts, life: number): Ribbon {
    const r = this.create({ ...o, maxPoints: points.length + 1 });
    const now = fxClock.uFxTime.value;
    for (const p of points) r.pts.push({ p: p.clone(), t: now });
    r.until = now + life;
    r.released = true;
    return r;
  }

  clear(): void {
    this.ribbons = [];
  }

  get count(): number {
    return this.ribbons.length;
  }

  /** Rebuilds the strips for this camera. */
  update(camera: THREE.Camera): void {
    const now = fxClock.uFxTime.value;
    const camPos = camera.position;
    const tan = new THREE.Vector3(), side = new THREE.Vector3(), toCam = new THREE.Vector3();
    let nv = 0, ni = 0;
    this.ribbons = this.ribbons.filter((r) => {
      const isStatic = r.until < Infinity;
      if (isStatic) {
        if (now >= r.until) return false;
      } else {
        // Drop points older than the trail.
        while (r.pts.length > 0 && now - r.pts[0]!.t > r.o.trail) r.pts.shift();
        if (r.released && r.pts.length < 2) return false;
      }
      const n = r.pts.length;
      if (n < 2 || nv + n * 2 > MAX_VERTS) return true;
      const life = isStatic ? r.until - r.born : 1;
      // Static ribbons flicker as they die.
      const fade = isStatic ? Math.max(0, 1 - (now - r.born) / life) ** 0.6 * (Math.sin((now - r.born) * 70) > -0.4 ? 1 : 0.35) : 1;
      const base = nv;
      const c = r.o.color, b = r.o.bright ?? 1;
      for (let k = 0; k < n; k++) {
        const pt = r.pts[n - 1 - k]!; // head first
        const p = pt.p;
        const nb = r.pts[Math.max(0, n - 2 - k)]!.p, pb = r.pts[Math.min(n - 1, n - k)]!.p;
        tan.subVectors(pb, nb);
        if (tan.lengthSq() < 1e-12) tan.set(0, 1, 0);
        toCam.subVectors(camPos, p);
        side.crossVectors(tan, toCam);
        if (side.lengthSq() < 1e-12) side.set(1, 0, 0);
        side.normalize();
        const u = isStatic ? k / (n - 1) * 0.0 : Math.min(1, (now - pt.t) / r.o.trail);
        const taper = 1 + ((r.o.tailWidth ?? 0.3) - 1) * (isStatic ? 0 : u);
        const w = r.o.width * taper;
        for (let s = 0; s < 2; s++) {
          const o3 = nv * 3, o4 = nv * 4;
          const sg = s === 0 ? -1 : 1;
          this.pos[o3] = p.x + side.x * w * sg;
          this.pos[o3 + 1] = p.y + side.y * w * sg;
          this.pos[o3 + 2] = p.z + side.z * w * sg;
          this.col[o4] = c.r * b; this.col[o4 + 1] = c.g * b; this.col[o4 + 2] = c.b * b;
          this.col[o4 + 3] = r.alpha * fade;
          this.uv[o4] = u; this.uv[o4 + 1] = s; this.uv[o4 + 2] = r.o.kind; this.uv[o4 + 3] = r.o.add ?? 1;
          nv++;
        }
        if (k > 0) {
          const a0 = base + (k - 1) * 2;
          this.index[ni++] = a0; this.index[ni++] = a0 + 1; this.index[ni++] = a0 + 2;
          this.index[ni++] = a0 + 1; this.index[ni++] = a0 + 3; this.index[ni++] = a0 + 2;
        }
      }
      return true;
    });
    const geo = this.mesh.geometry;
    for (const name of ['position', 'color', 'rib']) {
      const a = geo.getAttribute(name) as THREE.BufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, nv * a.itemSize);
      a.needsUpdate = true;
    }
    const idx = geo.getIndex()!;
    idx.clearUpdateRanges();
    idx.addUpdateRange(0, ni);
    idx.needsUpdate = true;
    geo.setDrawRange(0, ni);
    this.vertsLast = nv;
  }
}
