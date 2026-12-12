// Stage 11c (relief): instanced depth relief.
//
// A relief is a grid of N x N cells laid in a picture's painted view plane
// (the plane the flat sprite lies in), each vertex pushed toward the painted
// viewer by the picture's depth map. A vertex keeps its texture position
// (it moves only along the painted view direction), so seen from the
// painted angle the relief is pixel for pixel the flat sprite; turned, it
// has real depth. Its base is planted: the push fades to nothing over the
// bottom rows above the anchor (the ground line).
//
// Every relief of one grid size is one instanced draw call. The picture is
// alpha-tested like the sprites and written to the depth buffer, so units
// behind a tree or building are hidden by its real shape. Trees take the
// depth of their geometry (pulled a little toward the camera with height so
// a hill behind can't cut into the top); buildings take the stage 11
// two-layer depth (each pixel as deep as the ground point it stands on), so
// a unit in a yard or behind a wall is hidden or shown exactly as in the
// flat look. The colour is the sprite's: same texture, tribe recolour,
// burning and charring, fog grey, lighting, night rim and effect lights.

import * as THREE from 'three';
import { COMMON, lighting } from '../shaders';
import { DEPTH_G_SCALE } from '../spriteAtlas';
import { TRIBE_RGB } from '../spriteBatch';

/** Grid cells a side: trees and props, and buildings. */
export const TREE_RELIEF_GRID = 32;
export const BUILDING_RELIEF_GRID = 40;
/** Share of the picture's height (from the anchor up) over which the push grows from 0: the base stays planted. */
export const RELIEF_PLANT = 0.12;
/** How much the relief's own surface normal shapes its lighting (0: lit exactly like the flat sprite). */
export const RELIEF_NORMAL_MIX = 0.22;

/** The grid's vertices (corner u, v in 0..1) and triangles. */
export function reliefGrid(n: number): { corners: Float32Array; index: number[] } {
  const corners = new Float32Array((n + 1) * (n + 1) * 2);
  let k = 0;
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) { corners[k++] = x / n; corners[k++] = y / n; }
  const index: number[] = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x, b = a + 1, c = a + n + 1, d = c + 1;
      index.push(a, b, d, a, d, c);
    }
  }
  return { corners, index };
}

/**
 * The vertex shader's placement on the CPU (kept in step with it, for tests
 * and tools): a grid corner's atlas uv (never touched by the push) and its
 * world position for a depth sampler `depth(u, v)` (0..1, white near).
 */
export function reliefVertex(
  cx: number, cy: number,
  r: { base: THREE.Vector3; right: THREE.Vector3; tall: THREE.Vector3; toward: THREE.Vector3; width: number; height: number; amp: number; uv: readonly [number, number, number, number]; anchorX: number; anchorY: number; flip?: boolean; shear?: number },
  depth: (u: number, v: number) => number,
  out: THREE.Vector3,
): { u: number; v: number; pos: THREE.Vector3; push: number } {
  const anchor = r.flip ? 1 - r.anchorX : r.anchorX;
  const uu = r.flip ? 1 - cx : cx;
  const u = r.uv[0] + (r.uv[2] - r.uv[0]) * uu;
  const v = r.uv[1] + (r.uv[3] - r.uv[1]) * cy;
  let lx = (cx - anchor) * r.width;
  const ly = (cy - r.anchorY) * r.height;
  lx += (r.shear ?? 0) * Math.max(ly, 0);
  const t = THREE.MathUtils.clamp((cy - r.anchorY) / RELIEF_PLANT, 0, 1);
  const plant = t * t * (3 - 2 * t);
  const push = depth(u, v) * r.amp * plant;
  out.copy(r.base).addScaledVector(r.right, lx).addScaledVector(r.tall, ly).addScaledVector(r.toward, push);
  return { u, v, pos: out, push };
}

/** One relief's placement and look (all vectors in world space). */
export interface ReliefInstance {
  /** The anchor point (the picture's base on the ground). */
  base: THREE.Vector3;
  /** Unit vectors: the picture's right, its tall axis (up the picture), and toward the painted viewer. */
  right: THREE.Vector3;
  tall: THREE.Vector3;
  toward: THREE.Vector3;
  width: number;
  height: number;
  /** Push at full depth (world units). */
  amp: number;
  uv: { u0: number; v0: number; u1: number; v1: number };
  anchorX: number;
  anchorY: number;
  flip: boolean;
  /** Ground normal under it (lighting), and the horizontal direction toward the viewer (lighting). */
  normal: THREE.Vector3;
  facing: THREE.Vector3;
  tribe?: number;
  highlight?: number;
  /** Flash 0..1, or (stage 10) grey in the fog 0..1 (wins). */
  flash?: number;
  grey?: number;
  opacity?: number;
  char?: number;
  /** Share drawn by the flat sprite instead (dithered LOD fade): 0 all relief. */
  flatShare?: number;
  /** Lean of the top sideways (a struck tree's shake, a caving ruin), as shear. */
  shear?: number;
  /** A building with stage 11 depth data (two-layer depth). */
  building?: boolean;
}

const vertex = /* glsl */ `
  attribute vec2 corner;
  attribute vec3 iBase;
  attribute vec4 iRight;  // unit right, width
  attribute vec4 iTall;   // unit tall axis, height
  attribute vec4 iToward; // unit toward the painted viewer, push at full depth
  attribute vec4 iUv;
  attribute vec4 iMisc;   // anchor x, anchor y, flip, tribe (-1 none)
  attribute vec4 iFx;     // flash (negative: fog grey), opacity, char, flat share
  attribute vec4 iNormal; // ground normal, highlight
  attribute vec4 iFacing; // horizontal toward the viewer, shear
  attribute float iBuilding;
  uniform sampler2D uReliefDepth;
  uniform vec2 uDepthTexel;
  uniform float uPlant;
  uniform float uDepthPull;
  uniform float uFootBias;
  uniform vec3 uTribe0;
  uniform vec3 uTribe1;
  uniform vec3 uTribe2;
  uniform vec3 uTribe3;
  varying vec2 vUv;
  varying vec4 vRect;
  varying vec4 vFx;
  varying vec3 vTint;
  varying float vTribeOn;
  varying float vHighlight;
  varying float vCornerY;
  varying vec3 vWorld;
  varying vec3 vPlane;
  varying vec3 vBase;
  varying vec3 vTall;
  varying vec3 vUp;
  varying vec3 vNormal;
  varying vec3 vFacing;
  varying vec3 vReliefN;
  varying float vBuilding;
  float depthAt(vec2 uv) { return texture2D(uReliefDepth, uv).r; }
  void main() {
    float flip = iMisc.z;
    float anchor = flip > 0.5 ? 1.0 - iMisc.x : iMisc.x;
    float u = flip > 0.5 ? 1.0 - corner.x : corner.x;
    vec2 uv = vec2(mix(iUv.x, iUv.z, u), mix(iUv.y, iUv.w, corner.y));
    float lx = (corner.x - anchor) * iRight.w;
    float ly = (corner.y - iMisc.y) * iTall.w;
    lx += iFacing.w * max(ly, 0.0);
    // The push: depth toward the painted viewer, nothing at the base (planted).
    float plant = smoothstep(0.0, uPlant, corner.y - iMisc.y);
    float d = depthAt(uv);
    float push = d * iToward.w * plant;
    vec3 plane = iBase + iRight.xyz * lx + iTall.xyz * ly;
    vec3 p = plane + iToward.xyz * push;
    // The relief's own surface normal, from the depth's slope across the grid.
    vec2 du = vec2((iUv.z - iUv.x) * 0.03, 0.0), dv = vec2(0.0, (iUv.w - iUv.y) * 0.03);
    float sx = (depthAt(uv + du) - depthAt(uv - du)) * iToward.w * plant / max(1e-4, 0.06 * iRight.w) * (flip > 0.5 ? -1.0 : 1.0);
    float sy = (depthAt(uv + dv) - depthAt(uv - dv)) * iToward.w * plant / max(1e-4, 0.06 * iTall.w);
    vReliefN = normalize(iToward.xyz - iRight.xyz * sx - iTall.xyz * sy);
    vUv = uv;
    vRect = vec4(min(iUv.x, iUv.z), min(iUv.y, iUv.w), max(iUv.x, iUv.z), max(iUv.y, iUv.w));
    vFx = iFx;
    float tribe = iMisc.w;
    vTint = tribe < -0.5 ? vec3(0.0) : tribe < 0.5 ? uTribe0 : tribe < 1.5 ? uTribe1 : tribe < 2.5 ? uTribe2 : uTribe3;
    vTribeOn = tribe < -0.5 ? 0.0 : 1.0;
    vHighlight = iNormal.w;
    vCornerY = corner.y;
    vWorld = p;
    vPlane = plane;
    vBase = iBase;
    vTall = iTall.xyz * iTall.w;
    vUp = normalize(iBase);
    vNormal = dot(iNormal.xyz, iNormal.xyz) > 0.25 ? normalize(iNormal.xyz) : vUp;
    vFacing = iFacing.xyz;
    vBuilding = iBuilding;
    vec4 pv = viewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * pv;
    // Depth (not position) pulled toward the camera: a little at the feet,
    // more with height, so a hillside behind can't cut into the top.
    float dist = length(pv.xyz);
    float pull = uFootBias + max(0.0, ly) * uDepthPull;
    vec4 cq = projectionMatrix * vec4(pv.xyz * max(0.05, 1.0 - pull / dist), 1.0);
    gl_Position.z = cq.z / cq.w * gl_Position.w;
  }`;

const fragment = /* glsl */ `
  ${COMMON}
  uniform sampler2D uMap;
  uniform sampler2D uDepthMap; // stage 11: the two-layer building depth (spriteAtlas buildDepthMap)
  uniform vec2 uMapSize;
  uniform float uTribeKey;
  uniform float uBuildBias;
  uniform float uNormalMix;
  uniform mat4 uProj;
  varying vec2 vUv;
  varying vec4 vRect;
  varying vec4 vFx;
  varying vec3 vTint;
  varying float vTribeOn;
  varying float vHighlight;
  varying float vCornerY;
  varying vec3 vWorld;
  varying vec3 vPlane;
  varying vec3 vBase;
  varying vec3 vTall;
  varying vec3 vUp;
  varying vec3 vNormal;
  varying vec3 vFacing;
  varying vec3 vReliefN;
  varying float vBuilding;
  float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
  float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
  float vnoise2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash13(vec3(i, 11.0)), b = hash13(vec3(i + vec2(1.0, 0.0), 11.0));
    float c = hash13(vec3(i + vec2(0.0, 1.0), 11.0)), d = hash13(vec3(i + vec2(1.0, 1.0), 11.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  // As the sprite shader's: the depth of the ground point a building pixel
  // stands on, from its place in the (unpushed) picture plane.
  float buildingDepth(vec4 dm) {
    vec3 P = vPlane - vTall * dm.r;
    vec3 C = cameraPosition;
    float den = dot(P - C, vUp);
    float t = abs(den) > 1e-4 ? dot(vBase - C, vUp) / den : 1.0;
    vec3 G = C + (P - C) * clamp(t, 0.0, 4.0);
    G += normalize(C - G) * (uBuildBias + 0.5 * length(G - vBase));
    vec4 cl = uProj * viewMatrix * vec4(G, 1.0);
    return cl.z / cl.w * 0.5 + 0.5;
  }
  void main() {
    vec4 dm = vec4(0.0);
    float depth = gl_FragCoord.z;
    if (vBuilding > 0.5) {
      dm = texture2D(uDepthMap, vUv);
      if (dm.b > 0.5) depth = buildingDepth(dm);
    }
    gl_FragDepth = depth;
    vec4 c = texture2D(uMap, vUv);
    if (c.a < 0.5) discard;
    float th = bayer4(gl_FragCoord.xy) + 1.0 / 32.0;
    // LOD: the flat sprite draws the share th <= flat share; the relief the rest.
    if (vFx.w > 0.0 && th <= vFx.w) discard;
    if (vFx.y < 0.999 && th > vFx.y) discard;
    float sink = 1.0;
    if (dm.b > 0.5 && dm.g < 0.999) {
      float above = dm.g / ${DEPTH_G_SCALE.toFixed(1)};
      if (th > smoothstep(0.0, 0.03, above)) discard;
      sink = mix(0.5, 1.0, smoothstep(0.0, 0.09, above));
    }
    float holes = max(vFx.z - 1.0, 0.0);
    float scorch = 0.0;
    if (holes > 0.001) {
      vec2 tp = vUv * uMapSize;
      float n = vnoise2(tp / 26.0) * 0.65 + vnoise2(tp / 9.0) * 0.35;
      float hth = holes * (0.3 + 0.55 * vCornerY);
      if (n < hth) discard;
      scorch = 1.0 - smoothstep(hth, hth + 0.09, n);
    }
    if (vTribeOn > 0.5 && c.g < 0.0005 && c.b < 0.0005 && c.r > 0.0) c.rgb = vTint * (c.r / uTribeKey);
    vec3 rgb = c.rgb;
    float ember = 0.0;
    if (vFx.z > 0.001) {
      float lum = dot(rgb, vec3(0.3, 0.55, 0.15));
      float reach = clamp(vFx.z * 1.6 - vCornerY * 0.6, 0.0, 1.0);
      rgb = mix(rgb, vec3(0.05, 0.04, 0.035) + lum * vec3(0.16, 0.12, 0.1), reach);
      float h = hash13(vec3(floor(vUv * uMapSize / 3.0), 7.0));
      float flick = 0.5 + 0.5 * sin(uTime * (6.0 + h * 9.0) + h * 40.0);
      ember = step(0.94, h) * reach * flick * smoothstep(0.1, 0.5, vFx.z) * step(lum, 0.45);
      rgb = mix(rgb, vec3(dot(rgb, vec3(0.3, 0.55, 0.15))), min(1.0, vFx.z) * 0.6);
      rgb = mix(rgb, vec3(0.02, 0.015, 0.01), scorch);
      ember = max(ember, scorch * step(0.55, h) * flick * (1.0 - holes * 0.7));
    }
    // Lit as the flat sprite is (ground normal and facing), with a touch of the relief's own shape.
    vec3 n0 = normalize(vNormal * 0.8 + vFacing * 0.2);
    vec3 n = normalize(mix(n0, vReliefN, uNormalMix));
    vec3 lit = shade(rgb, n, vUp) * sink;
    float nt = nightness(vUp);
    if (nt > 0.01) {
      vec2 tx = max(fwidth(vUv) * 1.5, 1.5 / uMapSize);
      vec2 lo = vRect.xy, hi = vRect.zw;
      float a = min(min(texture2D(uMap, clamp(vUv + vec2(tx.x, 0.0), lo, hi)).a, texture2D(uMap, clamp(vUv - vec2(tx.x, 0.0), lo, hi)).a),
                    texture2D(uMap, clamp(vUv + vec2(0.0, tx.y), lo, hi)).a);
      float edge = 1.0 - step(0.5, a);
      lit += uMoonColor * edge * nt * (0.18 + 0.45 * uNightLift) * (0.2 + 0.8 * vCornerY);
    }
    lit += rgb * fxPointLights(vWorld, normalize(vNormal * 0.5 + n * 0.5)) * sink;
    lit = mix(lit, vec3(1.0, 0.97, 0.85), vHighlight * 0.3) + vHighlight * 0.05;
    lit += vec3(2.4, 0.9, 0.25) * ember;
    if (vFx.x >= 0.0) lit = mix(lit, vec3(1.6), vFx.x);
    else lit = mix(lit, vec3(dot(lit, vec3(0.3, 0.55, 0.15))) * 0.5 + vec3(0.0, 0.004, 0.018), -vFx.x);
    lit = haze(lit, vWorld);
    gl_FragColor = vec4(lit, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

const BLANK = new THREE.DataTexture(new Uint8Array(4), 1, 1);
BLANK.needsUpdate = true;

function srgb(r: number, g: number, b: number): THREE.Color {
  return new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
}

const ATTRS: Record<string, number> = {
  iBase: 3, iRight: 4, iTall: 4, iToward: 4, iUv: 4, iMisc: 4, iFx: 4, iNormal: 4, iFacing: 4, iBuilding: 1,
};

/** One instanced relief mesh (one grid size). */
export class ReliefBatch {
  readonly mesh: THREE.Mesh;
  readonly grid: number;
  private geo = new THREE.InstancedBufferGeometry();
  private capacity: number;
  count = 0;

  constructor(map: THREE.Texture, depth: THREE.Texture, grid: number, capacity = 256) {
    this.grid = grid;
    const { corners, index } = reliefGrid(grid);
    this.geo.setAttribute('corner', new THREE.Float32BufferAttribute(corners, 2));
    this.geo.setIndex(index);
    this.capacity = capacity;
    for (const [name, size] of Object.entries(ATTRS)) this.geo.setAttribute(name, this.makeAttr(capacity, size));
    const img = map.image as { width?: number; height?: number } | undefined;
    const material = new THREE.ShaderMaterial({
      uniforms: {
        ...lighting,
        uMap: { value: map },
        uReliefDepth: { value: depth },
        uDepthMap: { value: BLANK },
        uDepthTexel: { value: new THREE.Vector2(1, 1) },
        uMapSize: { value: new THREE.Vector2(img?.width ?? 1, img?.height ?? 1) },
        uPlant: { value: RELIEF_PLANT },
        uDepthPull: { value: 0.3 },
        uFootBias: { value: 0.05 },
        uBuildBias: { value: 0.12 },
        uNormalMix: { value: RELIEF_NORMAL_MIX },
        uProj: { value: new THREE.Matrix4() },
        uTribe0: { value: srgb(...TRIBE_RGB[0]!) },
        uTribe1: { value: srgb(...TRIBE_RGB[1]!) },
        uTribe2: { value: srgb(...TRIBE_RGB[2]!) },
        uTribe3: { value: srgb(...TRIBE_RGB[3]!) },
        uTribeKey: { value: srgb(214, 0, 0).r },
      },
      vertexShader: vertex,
      fragmentShader: fragment,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this.geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1.7;
  }

  private makeAttr(count: number, size: number): THREE.InstancedBufferAttribute {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(count * size), size);
    a.setUsage(THREE.DynamicDrawUsage);
    return a;
  }

  get uniforms(): Record<string, THREE.IUniform> {
    return (this.mesh.material as THREE.ShaderMaterial).uniforms;
  }

  /** Triangles drawn per relief. */
  get trianglesEach(): number {
    return this.grid * this.grid * 2;
  }

  begin(): void {
    this.count = 0;
  }

  private attr(name: string): Float32Array {
    return (this.geo.getAttribute(name) as THREE.InstancedBufferAttribute).array as Float32Array;
  }

  add(r: ReliefInstance): void {
    if (this.count >= this.capacity) {
      this.capacity *= 2;
      for (const [name, size] of Object.entries(ATTRS)) {
        const old = this.geo.getAttribute(name) as THREE.InstancedBufferAttribute;
        const a = this.makeAttr(this.capacity, size);
        (a.array as Float32Array).set(old.array as Float32Array);
        this.geo.setAttribute(name, a);
      }
      // three.js fixes the most instances it may draw on the first draw (see spriteBatch.ts).
      (this.geo as unknown as { _maxInstanceCount?: number })._maxInstanceCount = undefined;
    }
    const k = this.count++;
    const set4 = (name: string, x: number, y: number, z: number, w: number) => {
      const a = this.attr(name); a[k * 4] = x; a[k * 4 + 1] = y; a[k * 4 + 2] = z; a[k * 4 + 3] = w;
    };
    const b = this.attr('iBase');
    b[k * 3] = r.base.x; b[k * 3 + 1] = r.base.y; b[k * 3 + 2] = r.base.z;
    set4('iRight', r.right.x, r.right.y, r.right.z, r.width);
    set4('iTall', r.tall.x, r.tall.y, r.tall.z, r.height);
    set4('iToward', r.toward.x, r.toward.y, r.toward.z, r.amp);
    set4('iUv', r.uv.u0, r.uv.v0, r.uv.u1, r.uv.v1);
    set4('iMisc', r.anchorX, r.anchorY, r.flip ? 1 : 0, r.tribe ?? -1);
    const grey = r.grey ?? 0;
    set4('iFx', grey > 0 ? -grey : r.flash ?? 0, r.opacity ?? 1, r.char ?? 0, r.flatShare ?? 0);
    set4('iNormal', r.normal.x, r.normal.y, r.normal.z, r.highlight ?? 0);
    set4('iFacing', r.facing.x, r.facing.y, r.facing.z, r.shear ?? 0);
    this.attr('iBuilding')[k] = r.building ? 1 : 0;
  }

  end(): void {
    for (const name of Object.keys(ATTRS)) {
      const a = this.geo.getAttribute(name) as THREE.InstancedBufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
      a.needsUpdate = true;
    }
    this.geo.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
  }

  setCamera(camera: THREE.Camera): void {
    (this.uniforms.uProj!.value as THREE.Matrix4).copy(camera.projectionMatrix);
  }
}
export { vertex as RELIEF_VERTEX_SHADER };
