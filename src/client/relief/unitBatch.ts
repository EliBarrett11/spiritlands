// Stage 11d: units drawn as relief.
//
// A unit's flat quad becomes a grid of N x N cells in the same place and
// size: it faces the camera as the flat sprite does (stage 4b lean), with
// the same mirror, pose (scale, shear, rotation about the anchor: ragdoll
// spin and fall), cross-fades, opacity, tribe colour, flash and fog grey.
// The vertex shader looks the frame's depth up at the vertex's own atlas
// UV and pushes the vertex along the picture's normal (toward the camera)
// by depth x UNIT_RELIEF x the frame's height. The UV is worked out from the
// grid corner alone, before the push, so the push never changes which
// texel a vertex shows: seen straight on a unit is its flat frame.
//
// Light: the normal comes from the depth's slope (four depth samples in the
// fragment shader, so every distance step lights alike), and the unit is lit
// with the 11c buildings' light (proxy/material.ts lightOn: sun, moon,
// hemisphere ambient) and the stage 11 effect light pools:
//   lit = flat sprite's colour + picture x (light on the relief - light on the plane) x UNIT_LIGHT_MIX
// (the picture's painted shading stays in charge: a part of the picture
// facing straight out keeps exactly its flat colour, and the bulges
// brighten on the light's side and darken on the other). With the mix at 0
// the relief is lit exactly like the flat sprite. The stage 11 moonlit rim
// stays.
//
// Depth: as the flat sprite, every pixel takes the depth of the ground at
// the unit's feet (stage 11), so buildings hide units exactly as before and
// the silhouettes of hidden own units still work.
//
// Shadows: the same shader with SHADOW_PASS draws the depth into the 11c
// sun shadow map, alpha-tested (the true outline) with the same push. In
// that pass the picture turns about its up axis to face the sun (keeping
// the side nearer the camera's), standing straight up: a card facing the
// camera would cast a thin sliver when the sun is to one side.
//
// One instanced draw call per grid size covers every unit: the packed atlas
// holds every sheet, and each instance carries its frame's UVs.

import * as THREE from 'three';
import { COMMON, lighting } from '../shaders';
import { LIGHT_ON_GLSL } from '../proxy/material';
import { TRIBE_RGB, type SpriteExtra } from '../spriteBatch';
import type { SpriteFrame } from '../spriteAtlas';
import { UNIT_DEPTH_MAX } from './unitDepth';

/** The push at depth 1, as a share of the frame's height. */
export const UNIT_RELIEF = 0.17;
/** How much the relief's own normal changes the light (0: lit exactly like the flat sprite). */
export const UNIT_LIGHT_MIX = 0.5;
/** Grid cells a side: near, mid and far (far is the flat quad). */
export const UNIT_GRID_NEAR = 40;
export const UNIT_GRID_MID = 16;
export const UNIT_GRID_FAR = 1;

/** The grid's vertices (corner x, y in 0..1) and triangles. */
export function unitGrid(n: number): { corners: Float32Array; index: number[] } {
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

/** One unit's placement, as the vertex shader sees it (world vectors; see unitReliefVertex). */
export interface UnitPlacement {
  pos: THREE.Vector3;
  /** The picture's right and tall axes (unit vectors) and its normal toward the viewer. */
  right: THREE.Vector3;
  tall: THREE.Vector3;
  out: THREE.Vector3;
  width: number;
  height: number;
  uv: readonly [number, number, number, number];
  anchorX: number;
  anchorY: number;
  flip: boolean;
  pose?: { sx: number; sy: number; shear: number; rot: number };
  relief?: number;
}

/**
 * The vertex shader's placement on the CPU (kept in step with it, for
 * tests): a grid corner's atlas uv (never touched by the push) and its world
 * position for a depth sampler `depth(u, v)` (0..1, white near).
 */
export function unitReliefVertex(cx: number, cy: number, r: UnitPlacement, depth: (u: number, v: number) => number, out: THREE.Vector3): { u: number; v: number; pos: THREE.Vector3; push: number } {
  const anchor = r.flip ? 1 - r.anchorX : r.anchorX;
  const pose = r.pose ?? { sx: 1, sy: 1, shear: 0, rot: 0 };
  const lx = (cx - anchor) * r.width;
  const ly = cy - r.anchorY;
  let qx = lx * pose.sx;
  let qy = ly * r.height * pose.sy;
  qx += pose.shear * qy;
  const c = Math.cos(pose.rot), s = Math.sin(pose.rot);
  [qx, qy] = [qx * c - qy * s, qx * s + qy * c];
  const uu = r.flip ? 1 - cx : cx;
  const u = r.uv[0] + (r.uv[2] - r.uv[0]) * uu;
  const v = r.uv[1] + (r.uv[3] - r.uv[1]) * cy;
  const amp = (r.relief ?? UNIT_RELIEF) * UNIT_DEPTH_MAX * r.height * pose.sy;
  const push = depth(u, v) * amp;
  out.copy(r.pos).addScaledVector(r.right, qx).addScaledVector(r.tall, qy).addScaledVector(r.out, push);
  return { u, v, pos: out, push };
}

/**
 * The fragment shader's relief normal on the CPU: the surface's normal from
 * the depth's slope in the picture's own terms (`dDdu`, `dDdv`: change of
 * the stored depth per unit of the frame's u and v, 0..1 across the frame),
 * for a picture `width` x `height` world units, pushed by `amp` at depth 1.
 * Returns it in the picture's frame: x along the picture's right on screen,
 * y up the picture, z toward the viewer. Mirroring flips the sideways part.
 */
export function unitReliefNormal(dDdu: number, dDdv: number, width: number, height: number, amp: number, flip: boolean): THREE.Vector3 {
  // The surface p(cx, cy) = right * cx * width + tall * cy * height + out * D * amp; u runs against cx when mirrored.
  const dDdcx = dDdu * (flip ? -1 : 1);
  const tx = new THREE.Vector3(width, 0, dDdcx * amp);
  const ty = new THREE.Vector3(0, height, dDdv * amp);
  const n = new THREE.Vector3().crossVectors(tx, ty).normalize();
  return n.z < 0 ? n.negate() : n;
}

const vertex = /* glsl */ `
  attribute vec2 corner;
  attribute vec3 iPos;
  attribute vec2 iSize;    // width, height
  attribute vec4 iUv;
  attribute vec4 iMisc;    // anchor x, anchor y, flip, highlight
  attribute vec3 iNormal;  // ground normal under the unit (zero: the sphere's normal)
  attribute vec4 iExtra;   // cross-fade, fade side (0 in, 1 out), tribe (-1 none), flash (negative: fog grey)
  attribute vec4 iPose;    // scale x, scale y, shear, rotation about the anchor
  attribute vec4 iFx;      // opacity, distance step drawn between (lo, hi] of the dither threshold, -
  attribute vec3 iDepthPos;
  uniform sampler2D uUnitDepth;
  uniform vec3 uSunDir;
  uniform vec3 uEye;       // the game camera (also in the shadow pass)
  uniform vec3 uCamUp;
  uniform float uLean;
  uniform float uRelief;   // UNIT_RELIEF
  uniform float uDepthMax;
  uniform float uFootBias;
  uniform vec3 uTribe0;
  uniform vec3 uTribe1;
  uniform vec3 uTribe2;
  uniform vec3 uTribe3;
  varying vec2 vUv;
  varying vec4 vRect;
  varying vec4 vFade;      // fade, side, tribe on, flash
  varying vec4 vFx;
  varying vec3 vTint;
  varying float vHighlight;
  varying float vCornerY;
  varying vec3 vWorld;
  varying vec3 vUp;
  varying vec3 vNormal;
  varying vec3 vFacing;
  varying vec3 vEx;        // world change per unit of corner x, and of corner y (the posed picture)
  varying vec3 vEy;
  varying vec3 vOut;       // the picture's normal, toward the viewer
  varying vec3 vDuv;       // atlas u per corner x (negative when mirrored), v per corner y, push at depth 1 (world)
  varying float vFootDepth;
  void main() {
    vec3 up = normalize(iPos);
    vec3 toCam = uEye - iPos;
    vec3 f = toCam - up * dot(toCam, up);
    float fl = length(f);
    f = fl > 1e-5 ? f / fl : normalize(cross(up, vec3(0.0, 1.0, 0.01)));
    vec3 view = normalize(toCam);
    // The flat sprite's stage 4b lean: from high above it turns toward the screen.
    float elev = dot(view, up);
    float lean = uLean * smoothstep(0.3, 0.9, elev);
    vec3 screenUp = uCamUp - view * dot(uCamUp, view);
    float su = length(screenUp);
    screenUp = su > 1e-3 ? screenUp / su : up;
    vec3 tallAxis = normalize(mix(up, screenUp, lean));
    vec3 right = cross(tallAxis, view);
    float rl = length(right);
    right = rl > 1e-4 ? right / rl : normalize(cross(up, f));
    #ifdef SHADOW_PASS
      // Shadows: standing straight up, turned to face the sun (the side nearer the camera's).
      vec3 s = uSunDir - up * dot(uSunDir, up);
      float sl = length(s);
      vec3 g = sl > 0.05 ? s / sl : f;
      if (dot(g, f) < 0.0) g = -g;
      tallAxis = up;
      right = normalize(cross(up, g));
    #endif
    vec3 outN = normalize(cross(right, tallAxis));
    float flip = iMisc.z;
    float anchor = flip > 0.5 ? 1.0 - iMisc.x : iMisc.x;
    float lx = (corner.x - anchor) * iSize.x;
    float ly = corner.y - iMisc.y;
    vec2 q = vec2(lx * iPose.x, ly * iSize.y * iPose.y);
    q.x += iPose.z * q.y;
    float cr = cos(iPose.w), sr = sin(iPose.w);
    q = vec2(q.x * cr - q.y * sr, q.x * sr + q.y * cr);
    // The texture position comes from the corner alone (the push never moves it).
    float u = flip > 0.5 ? 1.0 - corner.x : corner.x;
    vec2 uv = vec2(mix(iUv.x, iUv.z, u), mix(iUv.y, iUv.w, corner.y));
    float amp = uRelief * uDepthMax * iSize.y * iPose.y;
    float d = texture2D(uUnitDepth, uv).r;
    vec3 plane = iPos + right * q.x + tallAxis * q.y;
    vec3 p = plane + outN * (d * amp);
    vUv = uv;
    vRect = vec4(min(iUv.x, iUv.z), min(iUv.y, iUv.w), max(iUv.x, iUv.z), max(iUv.y, iUv.w));
    float tribe = iExtra.z;
    vTint = tribe < -0.5 ? vec3(0.0) : tribe < 0.5 ? uTribe0 : tribe < 1.5 ? uTribe1 : tribe < 2.5 ? uTribe2 : uTribe3;
    vFade = vec4(iExtra.x, iExtra.y, tribe < -0.5 ? 0.0 : 1.0, iExtra.w);
    vFx = iFx;
    vHighlight = iMisc.w;
    vCornerY = corner.y;
    vWorld = p;
    vUp = up;
    vFacing = f;
    vNormal = dot(iNormal, iNormal) > 0.25 ? normalize(iNormal) : up;
    // The posed picture's axes (the derivatives of the placement above).
    vec2 ex = vec2(iSize.x * iPose.x, 0.0);
    vec2 ey = vec2(iPose.z * iSize.y * iPose.y, iSize.y * iPose.y);
    ex = vec2(ex.x * cr - ex.y * sr, ex.x * sr + ex.y * cr);
    ey = vec2(ey.x * cr - ey.y * sr, ey.x * sr + ey.y * cr);
    vEx = right * ex.x + tallAxis * ex.y;
    vEy = right * ey.x + tallAxis * ey.y;
    vOut = outN;
    vDuv = vec3((iUv.z - iUv.x) * (flip > 0.5 ? -1.0 : 1.0), iUv.w - iUv.y, amp);
    // Stage 11: the whole unit takes the depth of the ground at its feet.
    vec3 fp = iDepthPos + normalize(uEye - iDepthPos) * uFootBias;
    vec4 fc = projectionMatrix * viewMatrix * vec4(fp, 1.0);
    vFootDepth = fc.z / fc.w * 0.5 + 0.5;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }`;

const fragment = /* glsl */ `
  ${COMMON}
  ${LIGHT_ON_GLSL}
  uniform sampler2D uMap;
  uniform sampler2D uUnitDepth;
  uniform vec2 uDepthTexel;
  uniform vec2 uMapSize;
  uniform float uTribeKey;
  uniform float uLightMix;
  uniform float uRealDepth; // 1: the relief's own depth (the turntable), 0: the feet's (the game)
  varying vec2 vUv;
  varying vec4 vRect;
  varying vec4 vFade;
  varying vec4 vFx;
  varying vec3 vTint;
  varying float vHighlight;
  varying float vCornerY;
  varying vec3 vWorld;
  varying vec3 vUp;
  varying vec3 vNormal;
  varying vec3 vFacing;
  varying vec3 vEx;
  varying vec3 vEy;
  varying vec3 vOut;
  varying vec3 vDuv;
  varying float vFootDepth;
  float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
  float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
  float depthAt(vec2 uv) { return texture2D(uUnitDepth, clamp(uv, vRect.xy, vRect.zw)).r; }
  void main() {
    #ifndef SHADOW_PASS
    gl_FragDepth = uRealDepth > 0.5 ? gl_FragCoord.z : vFootDepth;
    #endif
    vec4 c = texture2D(uMap, vUv);
    if (c.a < 0.5) discard;
    float th = bayer4(gl_FragCoord.xy) + 1.0 / 32.0;
    // The distance steps cross-fade (dithered): each draws its share of the pattern.
    if (th <= vFx.y || th > vFx.z) discard;
    if (vFx.x < 0.999 && th > vFx.x) discard;
    // Cross-fades between clips: the incoming and outgoing pictures use complementary halves.
    if (vFade.x < 0.999) {
      if (vFade.y < 0.5 ? th > vFade.x : th <= vFade.x) discard;
    }
    #ifdef SHADOW_PASS
      gl_FragColor = vec4(1.0);
      return;
    #else
    if (vFade.z > 0.5 && c.g < 0.0005 && c.b < 0.0005 && c.r > 0.0) c.rgb = vTint * (c.r / uTribeKey);
    vec3 rgb = c.rgb;
    // The flat sprite's light (ground normal and a touch of the facing).
    vec3 nFlat = normalize(vNormal * 0.8 + vFacing * 0.2);
    vec3 lit = shade(rgb, nFlat, vUp);
    // The relief's normal from the depth's slope (central differences over a depth texel).
    vec2 e = uDepthTexel;
    float dDu = (depthAt(vUv + vec2(e.x, 0.0)) - depthAt(vUv - vec2(e.x, 0.0))) / (2.0 * e.x);
    float dDv = (depthAt(vUv + vec2(0.0, e.y)) - depthAt(vUv - vec2(0.0, e.y))) / (2.0 * e.y);
    vec3 tx = vEx + vOut * (dDu * vDuv.x * vDuv.z);
    vec3 ty = vEy + vOut * (dDv * vDuv.y * vDuv.z);
    vec3 nRel = normalize(cross(tx, ty));
    if (dot(nRel, vOut) < 0.0) nRel = -nRel;
    // The relief's light: the flat sprite's, plus UNIT_LIGHT_MIX of the change
    // the relief's own normal makes (light on the relief - light on the flat picture).
    vec3 lr = lightOn(nRel, vUp, 1.0);
    vec3 lp = lightOn(vOut, vUp, 1.0);
    lit = max(lit + nightGrade(rgb, vUp) * (lr - lp) * uLightMix, vec3(0.0));
    // Stage 11: a faint cool rim of moonlight round the silhouette at night, stronger toward the top.
    float nt = nightness(vUp);
    if (nt > 0.01) {
      vec2 tpx = max(fwidth(vUv) * 1.5, 1.5 / uMapSize);
      vec2 lo = vRect.xy, hi = vRect.zw;
      float a = min(min(texture2D(uMap, clamp(vUv + vec2(tpx.x, 0.0), lo, hi)).a, texture2D(uMap, clamp(vUv - vec2(tpx.x, 0.0), lo, hi)).a),
                    texture2D(uMap, clamp(vUv + vec2(0.0, tpx.y), lo, hi)).a);
      float edge = 1.0 - step(0.5, a);
      lit += uMoonColor * edge * nt * (0.18 + 0.45 * uNightLift) * (0.2 + 0.8 * vCornerY);
    }
    // Stage 11 fx light pools, on the relief's normal as much as the light mix says.
    vec3 nFx = normalize(vNormal * 0.5 + vFacing * 0.5);
    lit += rgb * fxPointLights(vWorld, normalize(mix(nFx, nRel, uLightMix)));
    lit = mix(lit, vec3(1.0, 0.97, 0.85), vHighlight * 0.3) + vHighlight * 0.05;
    if (vFade.w >= 0.0) lit = mix(lit, vec3(1.6), vFade.w);
    else lit = mix(lit, vec3(dot(lit, vec3(0.3, 0.55, 0.15))) * 0.5 + vec3(0.0, 0.004, 0.018), -vFade.w);
    lit = haze(lit, vWorld);
    gl_FragColor = vec4(lit, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #endif
  }`;

function srgb(r: number, g: number, b: number): THREE.Color {
  return new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
}

const ATTRS: Record<string, number> = {
  iPos: 3, iSize: 2, iUv: 4, iMisc: 4, iNormal: 3, iExtra: 4, iPose: 4, iFx: 4, iDepthPos: 3,
};

/** The uniforms every unit batch shares (main and shadow materials alike). */
export function unitUniforms(map: THREE.Texture, depth: THREE.DataTexture, ownLight = false): Record<string, THREE.IUniform> {
  const img = map.image as { width?: number; height?: number } | undefined;
  return {
    // The game's shared light, or (ownLight: the turntable) a copy to move about.
    ...(ownLight ? THREE.UniformsUtils.clone(lighting) : lighting),
    uRealDepth: { value: 0 },
    uMap: { value: map },
    uUnitDepth: { value: depth },
    uDepthTexel: { value: new THREE.Vector2(1 / depth.image.width, 1 / depth.image.height) },
    uMapSize: { value: new THREE.Vector2(img?.width ?? 1, img?.height ?? 1) },
    uEye: { value: new THREE.Vector3() },
    uCamUp: { value: new THREE.Vector3(0, 1, 0) },
    uLean: { value: 0.85 },
    uRelief: { value: UNIT_RELIEF },
    uDepthMax: { value: UNIT_DEPTH_MAX },
    uLightMix: { value: UNIT_LIGHT_MIX },
    uFootBias: { value: 0.05 },
    uTribe0: { value: srgb(...TRIBE_RGB[0]!) },
    uTribe1: { value: srgb(...TRIBE_RGB[1]!) },
    uTribe2: { value: srgb(...TRIBE_RGB[2]!) },
    uTribe3: { value: srgb(...TRIBE_RGB[3]!) },
    uTribeKey: { value: srgb(214, 0, 0).r },
  };
}

/** One instanced relief mesh (one grid size) for units. */
export class UnitReliefBatch {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  readonly depthMaterial: THREE.ShaderMaterial;
  readonly grid: number;
  private geo = new THREE.InstancedBufferGeometry();
  /** The grid drawn into the sun's shadow map (coarser near: the outline comes from the alpha test, not the grid). */
  private shadowGeo: THREE.InstancedBufferGeometry;
  readonly shadowGrid: number;
  private capacity: number;
  count = 0;

  constructor(uniforms: Record<string, THREE.IUniform>, grid: number, capacity = 256, shadowGrid = grid) {
    this.grid = grid;
    this.shadowGrid = shadowGrid;
    const { corners, index } = unitGrid(grid);
    this.geo.setAttribute('corner', new THREE.Float32BufferAttribute(corners, 2));
    this.geo.setIndex(index);
    if (shadowGrid === grid) this.shadowGeo = this.geo;
    else {
      this.shadowGeo = new THREE.InstancedBufferGeometry();
      const sg = unitGrid(shadowGrid);
      this.shadowGeo.setAttribute('corner', new THREE.Float32BufferAttribute(sg.corners, 2));
      this.shadowGeo.setIndex(sg.index);
    }
    this.capacity = capacity;
    for (const [name, size] of Object.entries(ATTRS)) this.geo.setAttribute(name, this.makeAttr(capacity, size));
    this.material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: vertex,
      fragmentShader: fragment,
      side: THREE.DoubleSide,
      // As the flat sprites: drawn with the transparent pass (after the ground decals), opaque, writing depth.
      transparent: true,
      blending: THREE.NoBlending,
      depthWrite: true,
    });
    this.depthMaterial = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: vertex,
      fragmentShader: fragment,
      defines: { SHADOW_PASS: 1 },
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1.8;
  }

  private makeAttr(count: number, size: number): THREE.InstancedBufferAttribute {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(count * size), size);
    a.setUsage(THREE.DynamicDrawUsage);
    return a;
  }

  /** Triangles drawn per unit. */
  get trianglesEach(): number {
    return this.grid * this.grid * 2;
  }

  begin(): void {
    this.count = 0;
  }

  private attr(name: string): Float32Array {
    return (this.geo.getAttribute(name) as THREE.InstancedBufferAttribute).array as Float32Array;
  }

  /**
   * Adds one unit: the flat sprite's arguments (SpriteBatch.add), and the
   * share of the dither pattern this distance step draws, (lo, hi].
   */
  add(
    pos: THREE.Vector3, frame: SpriteFrame, height: number, flip: boolean, highlight: number,
    ground: THREE.Vector3 | undefined, extra: SpriteExtra | undefined, grey: number, lo: number, hi: number,
  ): void {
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
    const set = (name: string, size: number, ...v: number[]) => {
      const a = this.attr(name);
      for (let i = 0; i < size; i++) a[k * size + i] = v[i]!;
    };
    set('iPos', 3, pos.x, pos.y, pos.z);
    set('iSize', 2, (height * frame.w) / frame.h, height);
    set('iUv', 4, frame.u0, frame.v0, frame.u1, frame.v1);
    set('iMisc', 4, frame.anchorX, frame.anchorY, flip ? 1 : 0, highlight);
    if (ground) set('iNormal', 3, ground.x, ground.y, ground.z);
    else set('iNormal', 3, 0, 0, 0);
    const g = extra?.grey ?? grey;
    set('iExtra', 4, extra?.fade ?? 1, extra?.fadeOut ? 1 : 0, extra?.tribe ?? -1, g > 0 ? -g : extra?.flash ?? 0);
    const pose = extra?.pose;
    set('iPose', 4, pose?.sx ?? 1, pose?.sy ?? 1, pose?.shear ?? 0, pose?.rot ?? 0);
    set('iFx', 4, extra?.opacity ?? 1, lo, hi, 0);
    const dp = extra?.sortPos ?? pos;
    set('iDepthPos', 3, dp.x, dp.y, dp.z);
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
    if (this.shadowGeo !== this.geo) {
      // The shadow grid shares the instances (the same buffers).
      for (const name of Object.keys(ATTRS)) {
        if (this.shadowGeo.getAttribute(name) !== this.geo.getAttribute(name)) {
          this.shadowGeo.setAttribute(name, this.geo.getAttribute(name));
          (this.shadowGeo as unknown as { _maxInstanceCount?: number })._maxInstanceCount = undefined;
        }
      }
      this.shadowGeo.instanceCount = this.count;
    }
  }

  /** Triangles drawn per unit into the shadow map. */
  get shadowTrianglesEach(): number {
    return this.shadowGrid * this.shadowGrid * 2;
  }

  /** Uses the shadow material and grid (true) or the main ones. */
  shadowPass(on: boolean): void {
    this.mesh.material = on ? this.depthMaterial : this.material;
    this.mesh.geometry = on ? this.shadowGeo : this.geo;
  }

  dispose(): void {
    this.geo.dispose();
    if (this.shadowGeo !== this.geo) this.shadowGeo.dispose();
    this.material.dispose();
    this.depthMaterial.dispose();
  }
}
export { vertex as UNIT_RELIEF_VERTEX_SHADER, fragment as UNIT_RELIEF_FRAGMENT_SHADER };
