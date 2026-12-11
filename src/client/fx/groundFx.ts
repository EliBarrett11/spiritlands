// Stage 11 effects: marks on the ground, in one draw call. Glow decals
// (the lights that didn't make the real-light pool, and the halo round
// every fire), scorch (fresh ones glow), shock and dust rings, lava with a
// bright crust and glowing rivers, bubbling mire, glowing cracks, the
// ward's runes, cooled rock, wet ground. Seeded by world position, so the
// per-point decals of a lava flow or a mire join up into one surface.
// Non-glowing parts are lit like the terrain (sun, night, point lights).
//
// They are projected decals: each mark draws a box round its patch of
// ground, and every pixel rebuilds the terrain point behind it from the
// half-size terrain depth (distort.ts), so a mark hugs hills and the
// planet's curve however big it is, and is hidden behind hills in front.

import * as THREE from 'three';
import { COMMON, lighting } from '../shaders';
import { fxClock, fxScreen } from './particles';
import { createFxTextures } from './textures';

export const G_GLOW = 0;
export const G_SCORCH = 1;
export const G_SHOCK = 2;
export const G_LAVA = 3;
export const G_MIRE = 4;
export const G_CRACKS = 5;
export const G_RUNES = 6;
export const G_ROCK = 7;
export const G_DUSTRING = 8;
export const G_WET = 9;

const VERT = /* glsl */ `
  attribute vec3 corner;
  attribute vec4 iPos;   // xyz, radius
  attribute vec4 iKind;  // kind, alpha, seed, heat
  attribute vec3 iNormal;
  attribute vec4 iColor; // rgb, extra
  varying vec4 vKind;
  varying vec4 vColor;
  varying vec3 vUp;
  varying vec3 vC;
  varying vec3 vT1;
  varying vec3 vT2;
  varying vec3 vN;
  varying float vR;
  varying float vH;
  void main() {
    vec3 up = dot(iNormal, iNormal) > 0.25 ? normalize(iNormal) : normalize(iPos.xyz);
    vec3 t1 = normalize(cross(up, abs(up.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
    vec3 t2 = cross(up, t1);
    float r = iPos.w;
    // Tall enough for the planet's curve and the hills under the mark.
    float h = 1.2 + r * 0.45;
    vec3 p = iPos.xyz + (t1 * corner.x + t2 * corner.y) * r + up * corner.z * h;
    vKind = iKind;
    vColor = iColor;
    vUp = normalize(iPos.xyz);
    vC = iPos.xyz;
    vT1 = t1; vT2 = t2; vN = up;
    vR = r;
    vH = h;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const FRAG = /* glsl */ `
  ${COMMON}
  uniform sampler2D uNoise;
  uniform float uFxTime;
  uniform sampler2D uDepthTex;
  uniform vec2 uScreen;
  uniform mat4 uCamWorld;
  uniform mat4 uProjInv;
  varying vec4 vKind;
  varying vec3 vC;
  varying vec3 vT1;
  varying vec3 vT2;
  varying vec3 vN;
  varying float vH;
  varying vec4 vColor;
  varying vec3 vUp;
  varying float vR;
  vec2 vLocal;
  vec3 vW;
  // Noise on the planet's surface by world position (the dominant axis's plane).
  vec4 wn(float scale, vec2 drift) {
    vec3 a = abs(vUp);
    vec2 p = a.x > a.y && a.x > a.z ? vW.yz : a.y > a.z ? vW.xz : vW.xy;
    return texture2D(uNoise, p * scale + drift);
  }
  void main() {
    // The terrain point behind this pixel, from the depth pre-pass.
    vec2 suv = gl_FragCoord.xy / uScreen;
    float d = texture2D(uDepthTex, suv).x;
    if (d >= 1.0) discard;
    vec4 vp = uProjInv * vec4(suv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    vW = (uCamWorld * vec4(vp.xyz / vp.w, 1.0)).xyz;
    vec3 dd = vW - vC;
    if (abs(dot(dd, vN)) > vH) discard;
    vLocal = vec2(dot(dd, vT1), dot(dd, vT2)) / vR;
    float r = length(vLocal);
    if (r > 1.0) discard;
    float kind = vKind.x;
    float heat = vKind.w;
    float seed = vKind.z;
    vec3 base = vec3(0.0);  // lit (albedo)
    vec3 glow = vec3(0.0);  // emitted
    float a = 0.0;
    if (kind < 0.5) {
      // Glow: soft light on the ground.
      glow = vColor.rgb * pow(1.0 - r, 1.7);
      a = 0.0;
    } else if (kind < 1.5) {
      // Scorch: ragged black blot, ash speckle; glowing embers while fresh.
      vec4 n = texture2D(uNoise, vLocal * 0.25 + seed);
      vec4 f = wn(0.9, vec2(seed));
      float edge = 1.0 - smoothstep(0.4, 0.95, r + (n.r - 0.5) * 0.7);
      base = mix(vec3(0.03, 0.025, 0.02), vec3(0.13, 0.11, 0.1), f.g * 0.9);
      a = edge * 0.9;
      float emb = smoothstep(0.7, 0.86, f.b) * edge * heat * (0.6 + 0.4 * sin(uFxTime * 5.0 + f.a * 20.0));
      glow = vec3(2.6, 0.8, 0.15) * emb + vec3(1.2, 0.3, 0.05) * heat * pow(1.0 - r, 2.0) * 0.4;
    } else if (kind < 2.5) {
      // Shock ring.
      // A ripple of thrown-up earth (dark behind, a thin bright front).
      vec4 n = wn(0.3, vec2(seed));
      float band = exp(-pow((r - 0.8) / 0.09, 2.0)) * (0.7 + 0.6 * n.r);
      float front = exp(-pow((r - 0.9) / 0.03, 2.0));
      glow = vColor.rgb * front * 0.3;
      base = vec3(0.16, 0.13, 0.1);
      a = band * 0.3 * vColor.a;
    } else if (kind < 3.5) {
      // Lava: a dark crust broken into plates, bright rivers flowing between.
      vec4 n1 = wn(0.11, vec2(uFxTime * 0.018, uFxTime * 0.011));
      vec4 n2 = wn(0.27, vec2(-uFxTime * 0.03, uFxTime * 0.024));
      float plates = n1.a; // cells: 0 at plate centres
      float river = 1.0 - smoothstep(0.35, 0.75, plates + (n2.r - 0.5) * 0.5);
      float crust = smoothstep(0.35, 0.8, plates) * (0.7 + 0.3 * n2.g);
      float pulse = 0.8 + 0.2 * sin(uFxTime * 2.5 + n1.r * 12.0);
      vec3 hot = mix(vec3(5.0, 2.2, 0.45), vec3(2.2, 0.45, 0.06), n2.r);
      glow = hot * river * pulse * heat + vec3(1.0, 0.18, 0.03) * (1.0 - crust) * 0.6 * heat;
      base = mix(vec3(0.06, 0.035, 0.03), vec3(0.16, 0.1, 0.08), n2.b);
      a = (1.0 - smoothstep(0.7, 1.0, r)) * (1.0 - river * 0.9);
      glow *= 1.0 - smoothstep(0.75, 1.0, r);
    } else if (kind < 4.5) {
      // Mire: wet dark mud, slow rings, bubbles swelling and popping.
      // (By world position, so the marks of neighbouring points join up into one bog.)
      vec4 n = wn(0.13, vec2(uFxTime * 0.004, 0.0));
      vec4 m = wn(0.45, vec2(0.0, uFxTime * 0.012));
      float wet = smoothstep(0.35, 0.7, n.g + (m.r - 0.5) * 0.4);
      base = mix(vec3(0.15, 0.11, 0.06), vec3(0.06, 0.045, 0.025), wet);
      base = mix(base, vec3(0.14, 0.15, 0.07), smoothstep(0.8, 0.95, m.b) * 0.4);
      // Standing water in the hollows catching the sky.
      float sheen = wet * pow(m.g, 8.0) * 0.35;
      glow = vec3(0.32, 0.38, 0.42) * sheen * daylight(vUp);
      a = (1.0 - smoothstep(0.5, 1.0, r)) * (0.8 + 0.15 * wet);
    } else if (kind < 5.5) {
      // Cracks: jagged lines along cell edges, glowing hot inside.
      vec4 n = wn(0.09, vec2(seed));
      vec4 m = wn(0.35, vec2(seed * 2.0));
      // Thin wandering lines where the noise crosses its middle (the fissures), finer ones off them.
      float w1 = fwidth(n.r) * 1.6 + 0.004, w2 = fwidth(m.r) * 1.1 + 0.002;
      float line = 1.0 - smoothstep(0.0, w1, abs(n.r - 0.5));
      line = max(line, (1.0 - smoothstep(0.0, w2, abs(m.r - 0.5))) * smoothstep(0.35, 0.6, m.g) * 0.8);
      float fade = 1.0 - smoothstep(0.6, 1.0, r);
      base = vec3(0.04, 0.03, 0.02);
      a = line * fade * 0.95;
      glow = vColor.rgb * line * fade * heat * (0.8 + 0.2 * sin(uFxTime * 4.0 + n.r * 9.0));
    } else if (kind < 6.5) {
      // Ward runes: an inner circle, a band of turning runes, a soft fill.
      float ang = atan(vLocal.y, vLocal.x) + uFxTime * 0.3;
      float seg = fract(ang * 2.546);
      float id = floor(ang * 2.546);
      vec2 rp = vec2(seg - 0.5, (r - 0.86) / 0.07);
      float h = fract(sin(id * 12.9898) * 43758.5);
      float rune = step(abs(rp.y), 0.9) * step(0.2, seg) * step(seg, 0.8) *
        max(step(abs(rp.x - (h - 0.5) * 0.4), 0.05), step(abs(rp.y - (h - 0.5) * 1.2), 0.2) * step(abs(rp.x), 0.22));
      float band = exp(-pow((r - 0.97) / 0.015, 2.0)) + exp(-pow((r - 0.74) / 0.012, 2.0)) * 0.7;
      float fill = (1.0 - r) * 0.08;
      glow = vColor.rgb * vec3(0.45, 0.9, 1.0) * (rune * 0.4 + band * 0.45 + fill);
    } else if (kind < 7.5) {
      // Cooled rock: dark basalt, its cracks still faintly glowing.
      vec4 n = wn(0.2, vec2(0.0));
      vec4 m = wn(0.55, vec2(0.3));
      base = mix(vec3(0.07, 0.065, 0.065), vec3(0.17, 0.155, 0.15), n.r);
      // Thin wandering fissures (where the noise crosses its middle), only in places.
      float crack = (1.0 - smoothstep(0.0, fwidth(m.r) * 1.4 + 0.003, abs(m.r - 0.5))) * smoothstep(0.45, 0.7, n.g);
      glow = vec3(2.2, 0.55, 0.08) * crack * heat * 0.45;
      base *= 1.0 - crack * 0.5;
      a = (1.0 - smoothstep(0.75, 1.0, r)) * 0.96;
    } else if (kind < 8.5) {
      // Dust ring: a soft brown band (rolling dust seen from above).
      vec4 n = texture2D(uNoise, vLocal * 0.4 + seed);
      float band = exp(-pow((r - 0.8 + (n.r - 0.5) * 0.15) / 0.12, 2.0));
      base = vec3(0.5, 0.42, 0.31);
      a = band * 0.22 * (0.6 + 0.8 * n.g);
    } else {
      // Wet ground.
      vec4 n = texture2D(uNoise, vLocal * 0.3 + seed);
      base = vec3(0.0);
      a = (1.0 - smoothstep(0.3, 1.0, r + (n.r - 0.5) * 0.4)) * 0.3;
    }
    float alpha = a * vKind.y;
    vec3 n = vUp;
    vec3 lit = base * (ambientLight(n, vUp) + sunLight(vUp) * max(dot(n, uSunDir), 0.0) * daylight(vUp)) + base * fxPointLights(vW, n);
    float night = mix(uFxNight, 1.0, daylight(vUp));
    vec3 em = glow * vKind.y * (kind < 0.5 ? night : mix(1.0, night, 0.4));
    if (alpha < 0.002 && dot(em, em) < 1e-6) discard;
    gl_FragColor = vec4(lit * alpha + em, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class GroundFx {
  readonly mesh: THREE.Mesh;
  private geo = new THREE.InstancedBufferGeometry();
  private capacity = 1024;
  count = 0;
  private names = ['iPos', 'iKind', 'iNormal', 'iColor'];
  private sizes = [4, 4, 3, 4];

  constructor() {
    // A box round each mark (its back faces, so it draws with the camera inside it too).
    const box = new THREE.BoxGeometry(2, 2, 2);
    this.geo.setAttribute('corner', box.getAttribute('position'));
    this.geo.setIndex(box.getIndex());
    this.names.forEach((n, k) => this.geo.setAttribute(n, this.attr(this.capacity, this.sizes[k]!)));
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...lighting, ...fxClock, ...fxScreen, uNoise: { value: createFxTextures().noise } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: THREE.BackSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    // On the ground over the entity decals, under the sprites.
    this.mesh.renderOrder = 1.7;
  }

  private attr(count: number, size: number): THREE.InstancedBufferAttribute {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(count * size), size);
    a.setUsage(THREE.DynamicDrawUsage);
    return a;
  }

  /** The ground's slope under a mark (set by the engine): marks are projected along it, so they don't stretch down hillsides. */
  normalAt: ((pos: THREE.Vector3, radius: number, out: THREE.Vector3) => THREE.Vector3) | null = null;

  begin(): void {
    this.count = 0;
  }

  /** A mark this frame: `heat` 0..1 is how much it glows; `color` tints glows, rings, runes and cracks. */
  add(pos: THREE.Vector3, radius: number, kind: number, alpha = 1, color?: THREE.Color, heat = 1, normal?: THREE.Vector3, seed = 0): void {
    if (this.count >= this.capacity) {
      const old = this.capacity;
      this.capacity *= 2;
      this.names.forEach((n, k) => {
        const prev = this.geo.getAttribute(n) as THREE.InstancedBufferAttribute;
        const a = this.attr(this.capacity, this.sizes[k]!);
        (a.array as Float32Array).set((prev.array as Float32Array).subarray(0, old * this.sizes[k]!));
        this.geo.setAttribute(n, a);
      });
      (this.geo as unknown as { _maxInstanceCount?: number })._maxInstanceCount = undefined;
    }
    if (!normal && this.normalAt) normal = this.normalAt(pos, radius, _n);
    const k = this.count++;
    const P = (this.geo.getAttribute('iPos') as THREE.InstancedBufferAttribute).array as Float32Array;
    const K = (this.geo.getAttribute('iKind') as THREE.InstancedBufferAttribute).array as Float32Array;
    const N = (this.geo.getAttribute('iNormal') as THREE.InstancedBufferAttribute).array as Float32Array;
    const C = (this.geo.getAttribute('iColor') as THREE.InstancedBufferAttribute).array as Float32Array;
    P[k * 4] = pos.x; P[k * 4 + 1] = pos.y; P[k * 4 + 2] = pos.z; P[k * 4 + 3] = radius;
    K[k * 4] = kind; K[k * 4 + 1] = alpha; K[k * 4 + 2] = seed; K[k * 4 + 3] = heat;
    if (normal) { N[k * 3] = normal.x; N[k * 3 + 1] = normal.y; N[k * 3 + 2] = normal.z; }
    else { N[k * 3] = 0; N[k * 3 + 1] = 0; N[k * 3 + 2] = 0; }
    C[k * 4] = color ? color.r : 1; C[k * 4 + 1] = color ? color.g : 1; C[k * 4 + 2] = color ? color.b : 1; C[k * 4 + 3] = 1;
  }

  end(): void {
    for (const n of this.names) {
      const a = this.geo.getAttribute(n) as THREE.InstancedBufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
      a.needsUpdate = true;
    }
    this.geo.instanceCount = this.count;
  }
}

const _n = new THREE.Vector3();
