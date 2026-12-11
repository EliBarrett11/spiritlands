// Stage 11 effects: GPU particles. The CPU only writes a particle once, when
// it is born (where, how fast, how long it lives, its look); the vertex
// shader works out where it is at any moment from the effects clock (drag
// and gravity toward the planet's centre solved exactly, plus a smooth
// wander), its size, spin or stretch along its motion, its flipbook frame
// and its colour from a ramp over its life. So a pool of thousands costs
// nothing on the CPU from frame to frame, and only the newly born are
// uploaded.
//
// Each particle is a camera-facing quad from the procedural atlas
// (textures.ts), blended premultiplied: `add` 1 is pure additive light
// (fire, magic), 0 is plain alpha (smoke, dust, debris), in between both.
// Non-additive particles are lit like the ground (sun, sky, night, and the
// effects' point lights), so smoke is dark at night and glows over a fire.
// Soft edges: they fade where they meet the ground (always) and, on High,
// where they meet the terrain's depth (a depth pre-pass, distort.ts).

import * as THREE from 'three';
import { COMMON, lighting } from '../shaders';
import { ATLAS_TILES, RAMP_ROWS, createFxTextures } from './textures';

/** Everything about one particle at birth. Only `pos` and `life` are needed. */
export interface Emit {
  pos: THREE.Vector3;
  vel?: THREE.Vector3;
  /** Seconds. */
  life: number;
  /** World size (half-width of the quad) at birth and at death. */
  size: number;
  size1?: number;
  /** Colour multiplier (the ramp gives the colour over life). */
  color?: THREE.Color;
  /** Brightness multiplier on the colour. */
  bright?: number;
  /** Ramp row (textures.ts RAMP). */
  ramp?: number;
  /** Atlas tile (textures.ts TILE); `frames` > 1 plays a flipbook from it. */
  tile?: number;
  frames?: number;
  /** Flipbook frames a second (0: once over its life). */
  fps?: number;
  /** 1 additive light .. 0 alpha (lit). */
  add?: number;
  /** Velocity damping per second, and pull toward the planet (negative: rises). */
  drag?: number;
  grav?: number;
  rot?: number;
  spin?: number;
  /** Stretch along the motion on screen (sparks). */
  stretch?: number;
  /** Never smaller than this many pixels (readable when zoomed out). */
  minPx?: number;
  /** Radius of the ground under it (fades as it meets it); 0: no fade. */
  ground?: number;
  /** Wander amplitude (world units a second). */
  turb?: number;
}

const STRIDE = 7; // vec4 attributes
const ATTRS = ['aA', 'aB', 'aC', 'aD', 'aE', 'aF', 'aG'];

/** The shared effects clock (seconds; stands still while paused). */
export const fxClock = { uFxTime: { value: 0 } };

/** Pixel scale for sizes and minimum sizes: viewport height / (2 tan(fov/2)). */
export const fxScreen = {
  uPxScale: { value: 600 },
  uScreen: { value: new THREE.Vector2(1280, 800) },
  uDepthTex: { value: null as THREE.Texture | null },
  /** The camera's world matrix and projection scale (ground marks rebuild positions from the depth). */
  uCamWorld: { value: new THREE.Matrix4() },
  uProjInv: { value: new THREE.Matrix4() },
};

const VERT = /* glsl */ `
  ${COMMON}
  attribute vec2 corner;
  attribute vec4 aA; // pos, birth
  attribute vec4 aB; // vel, life
  attribute vec4 aC; // tint rgb, additive
  attribute vec4 aD; // size0, size1, rot, spin
  attribute vec4 aE; // drag, gravity, tile, frames
  attribute vec4 aF; // ramp, stretch, min px, ground radius
  attribute vec4 aG; // wander, seed, fps, -
  uniform float uFxTime;
  uniform float uPxScale;
  varying vec2 vUv;
  varying vec2 vLocal;
  varying vec4 vRamp; // ramp u, ramp v, alpha mul, additive
  varying vec3 vCol;
  varying float vViewZ;
  varying float vSize;
  void main() {
    float t = uFxTime - aA.w;
    float life = aB.w;
    if (t < 0.0 || t >= life || life <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    float age = t / life;
    vec3 up = normalize(aA.xyz);
    float k = max(aE.x, 0.02);
    vec3 acc = -up * aE.y;
    float e = exp(-k * t);
    vec3 pos = aA.xyz + acc * (t / k) + (aB.xyz - acc / k) * ((1.0 - e) / k);
    vec3 vel = acc / k + (aB.xyz - acc / k) * e;
    if (aG.x > 0.0) {
      float s = aG.y * 6.283;
      pos += aG.x * min(t, 1.5) * vec3(sin(t * 2.3 + s), sin(t * 1.9 + s * 1.7 + 1.3), sin(t * 2.7 + s * 2.3 + 2.1));
    }
    vec4 mv = viewMatrix * vec4(pos, 1.0);
    float depth = max(-mv.z, 0.05);
    float size = mix(aD.x, aD.y, age);
    if (size * uPxScale / depth < aF.z) size = aF.z * depth / uPxScale;
    vec2 c = corner;
    vec2 q;
    if (aF.y > 0.0) {
      vec2 vv = (viewMatrix * vec4(vel, 0.0)).xy;
      float l = length(vv);
      vec2 dir = l > 1e-5 ? vv / l : vec2(1.0, 0.0);
      q = dir * c.x * (1.0 + aF.y * l) + vec2(-dir.y, dir.x) * c.y;
    } else {
      float ang = aD.z + aD.w * t;
      float cs = cos(ang), sn = sin(ang);
      q = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
    }
    mv.xy += q * size;
    gl_Position = projectionMatrix * mv;
    vViewZ = -mv.z;
    vSize = size;
    // Flipbook frame and atlas UV.
    float frames = max(aE.w, 1.0);
    float f = aG.z > 0.0 ? mod(floor(t * aG.z + aG.y * 7.0), frames) : min(floor(age * frames), frames - 1.0);
    float tile = aE.z + f;
    vec2 cell = vec2(mod(tile, ${ATLAS_TILES.toFixed(1)}), floor(tile / ${ATLAS_TILES.toFixed(1)}));
    vUv = (cell + c * 0.5 + 0.5) / ${ATLAS_TILES.toFixed(1)};
    vLocal = c;
    // Soft against the ground under it, and near the camera.
    float fade = smoothstep(0.0, 1.2, depth);
    if (aF.w > 0.0) {
      float h = length(pos) - aF.w;
      fade *= smoothstep(-size * 0.35, size * 0.55, h);
    }
    // Lit (the alpha part) or glowing (the additive part); glows a little stronger at night.
    float add = aC.w;
    float day = daylight(up);
    vec3 light = shade(vec3(1.0), up, up) + fxPointLights(pos, up) * 0.8;
    float glowNight = mix(1.0 + (uFxNight - 1.0) * 0.3, 1.0, day);
    vCol = aC.rgb * mix(light, vec3(glowNight), add);
    vRamp = vec4(age * ${(63 / 64).toFixed(5)} + ${(0.5 / 64).toFixed(5)}, (aF.x + 0.5) / ${RAMP_ROWS.toFixed(1)}, fade, add);
  }
`;

const FRAG = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform sampler2D uRamps;
  uniform sampler2D uDepthTex;
  uniform vec2 uScreen;
  uniform mat4 uProjInv;
  varying vec2 vUv;
  varying vec2 vLocal;
  varying vec4 vRamp;
  varying vec3 vCol;
  varying float vViewZ;
  varying float vSize;
  void main() {
    vec4 tex = texture2D(uAtlas, vUv);
    vec4 rc = texture2D(uRamps, vRamp.xy);
    float a = tex.a * rc.a * vRamp.z;
  #ifdef SOFT
    // Soft particles: fade where the terrain is just behind.
    vec2 suv = gl_FragCoord.xy / uScreen;
    float d = texture2D(uDepthTex, suv).x;
    vec4 vp = uProjInv * vec4(suv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    float sceneZ = -vp.z / vp.w;
    a *= smoothstep(0.0, max(vSize * 0.8, 0.05), sceneZ - vViewZ);
  #endif
    if (a < 0.002) discard;
    vec3 col = tex.rgb * rc.rgb * vCol;
    gl_FragColor = vec4(col * a, a * (1.0 - vRamp.w));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Heat haze and shockwaves: screen-space offsets into the distortion target (distort.ts). */
const DISTORT_FRAG = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform sampler2D uRamps;
  uniform sampler2D uNoise;
  uniform sampler2D uDepthTex;
  uniform vec2 uScreen;
  uniform mat4 uProjInv;
  uniform float uFxTime;
  varying vec2 vUv;
  varying vec2 vLocal;
  varying vec4 vRamp;
  varying vec3 vCol;
  varying float vViewZ;
  varying float vSize;
  void main() {
    float r = length(vLocal);
    if (r > 1.0) discard;
    float life = texture2D(uRamps, vRamp.xy).a * vRamp.z;
  #ifdef SOFT
    vec2 suv = gl_FragCoord.xy / uScreen;
    float d = texture2D(uDepthTex, suv).x;
    vec4 vp = uProjInv * vec4(suv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    float sceneZ = -vp.z / vp.w;
    if (sceneZ < vViewZ - vSize * 0.3) discard;
  #endif
    vec2 off;
    if (vCol.g > 0.5) {
      // Shockwave: a ring pushing the picture outward (vCol.b: how far out it has got).
      float ringR = vRamp.x;
      float band = exp(-pow((r - 0.75) / 0.12, 2.0));
      off = (vLocal / max(r, 1e-3)) * band * life;
    } else {
      // Heat haze: rising shimmer, strongest in the middle.
      vec2 q = vLocal * 0.6 + vec2(0.0, -uFxTime * 0.9);
      vec2 n = texture2D(uNoise, q + vRamp.yy * 3.0).rg - 0.5;
      off = n * (1.0 - smoothstep(0.2, 1.0, r)) * life;
    }
    gl_FragColor = vec4(off * vCol.r, 0.0, 1.0);
  }
`;

export type PoolMode = 'alpha' | 'glow' | 'distort';

/** A ring buffer of particles drawn in one call. */
export class ParticlePool {
  readonly mesh: THREE.Mesh;
  readonly capacity: number;
  private data: Float32Array[];
  private attrs: THREE.InstancedBufferAttribute[];
  private next = 0;
  /** The ring wraps here: the most alive at once (set per quality). */
  private limit: number;
  private pending = 0;
  private pendingStart = 0;
  /** Spawned since the last `takeSpawned()`. */
  private spawnedCount = 0;
  private seed = 1;

  constructor(capacity: number, readonly mode: PoolMode) {
    this.capacity = capacity;
    this.limit = capacity;
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('corner', new THREE.Float32BufferAttribute([-1, -1, 1, -1, 1, 1, -1, 1], 2));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.data = [];
    this.attrs = [];
    for (let k = 0; k < STRIDE; k++) {
      const arr = new Float32Array(capacity * 4);
      const a = new THREE.InstancedBufferAttribute(arr, 4);
      a.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(ATTRS[k]!, a);
      this.data.push(arr);
      this.attrs.push(a);
    }
    geo.instanceCount = capacity;
    const tex = createFxTextures();
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        ...lighting, ...fxClock, ...fxScreen,
        uAtlas: { value: tex.atlas }, uRamps: { value: tex.ramps }, uNoise: { value: tex.noise },
      },
      vertexShader: VERT,
      fragmentShader: mode === 'distort' ? DISTORT_FRAG : FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: mode === 'distort' ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = mode === 'alpha' ? 5 : 6;
    this.mesh.onBeforeRender = () => this.flush();
  }

  /** Soft particles on or off (needs the depth pre-pass). */
  setSoft(on: boolean): void {
    const m = this.mesh.material as THREE.ShaderMaterial;
    if (('SOFT' in m.defines) === on) return;
    if (on) m.defines.SOFT = '';
    else delete m.defines.SOFT;
    m.needsUpdate = true;
  }

  /** Caps the pool (at most `capacity`): Low quality keeps fewer alive. */
  setLimit(n: number): void {
    this.limit = Math.max(1, Math.min(this.capacity, Math.floor(n)));
    if (this.next >= this.limit) this.next = 0;
    (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = this.limit;
    this.clear();
  }

  get max(): number {
    return this.limit;
  }

  spawn(e: Emit): void {
    const i = this.next;
    this.next = (this.next + 1) % this.limit;
    if (this.pending === 0) this.pendingStart = i;
    this.pending = Math.min(this.limit, this.pending + 1);
    this.spawnedCount++;
    const o = i * 4;
    const [A, B, C, D, E, F, G] = this.data as [Float32Array, Float32Array, Float32Array, Float32Array, Float32Array, Float32Array, Float32Array];
    A[o] = e.pos.x; A[o + 1] = e.pos.y; A[o + 2] = e.pos.z; A[o + 3] = fxClock.uFxTime.value;
    const v = e.vel;
    B[o] = v ? v.x : 0; B[o + 1] = v ? v.y : 0; B[o + 2] = v ? v.z : 0; B[o + 3] = e.life;
    const c = e.color, b = e.bright ?? 1;
    C[o] = (c ? c.r : 1) * b; C[o + 1] = (c ? c.g : 1) * b; C[o + 2] = (c ? c.b : 1) * b; C[o + 3] = e.add ?? (this.mode === 'alpha' ? 0 : 1);
    D[o] = e.size; D[o + 1] = e.size1 ?? e.size; D[o + 2] = e.rot ?? 0; D[o + 3] = e.spin ?? 0;
    E[o] = e.drag ?? 1.5; E[o + 1] = e.grav ?? 0; E[o + 2] = e.tile ?? 0; E[o + 3] = e.frames ?? 1;
    F[o] = e.ramp ?? 0; F[o + 1] = e.stretch ?? 0; F[o + 2] = e.minPx ?? 0; F[o + 3] = e.ground ?? 0;
    this.seed = (this.seed * 16807) % 2147483647;
    G[o] = e.turb ?? 0; G[o + 1] = this.seed / 2147483647; G[o + 2] = e.fps ?? 0; G[o + 3] = 0;
  }

  /** Uploads what was born since the last draw. */
  flush(): void {
    if (this.pending === 0) return;
    const start = this.pendingStart, n = this.pending;
    const cap = this.limit;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      if (n >= cap) a.addUpdateRange(0, cap * 4);
      else if (start + n <= cap) a.addUpdateRange(start * 4, n * 4);
      else {
        a.addUpdateRange(start * 4, (cap - start) * 4);
        a.addUpdateRange(0, (start + n - cap) * 4);
      }
      a.needsUpdate = true;
    }
    this.pending = 0;
  }

  /** Alive at the current effects time (for the readout; walks the pool). */
  alive(): number {
    const now = fxClock.uFxTime.value;
    const A = this.data[0]!, B = this.data[1]!;
    let n = 0;
    for (let o = 3; o < this.limit * 4; o += 4) {
      const t = now - A[o]!;
      if (t >= 0 && t < B[o]!) n++;
    }
    return n;
  }

  /** Spawned since the last call. */
  takeSpawned(): number {
    const n = this.spawnedCount;
    this.spawnedCount = 0;
    return n;
  }

  /** Kills every particle. */
  clear(): void {
    this.data[1]!.fill(0);
    this.pending = this.limit;
    this.pendingStart = 0;
  }
}
