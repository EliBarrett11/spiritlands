// Instanced billboards and ground decals.
//
// SpriteBatch draws every unit, tree and building in one draw call from the
// packed atlas. Each sprite stands on the planet with its up axis along the
// surface normal and turns only about that axis to face the camera. Edges are
// alpha tested. Since stage 5d sprites are sorted by their base point (far to
// near) and drawn in that order without writing depth: whatever stands
// nearer the camera at the ground covers what stands behind it, so a Kin
// walking behind a hut is hidden by the hut, never cut through by it. They
// still test against the terrain's depth, so hills hide what is behind them.
//
// DecalBatch draws flat things lying on the ground in one more draw call,
// before the sprites: soft shadows, selection rings, hover rings and move markers.

import * as THREE from 'three';
import { DEPTH_G_SCALE, type SpriteFrame } from './spriteAtlas';
import { COMMON, lighting } from './shaders';

function growAttr(old: THREE.InstancedBufferAttribute, count: number): THREE.InstancedBufferAttribute {
  const arr = new Float32Array(count * old.itemSize);
  arr.set(old.array as Float32Array);
  const a = new THREE.InstancedBufferAttribute(arr, old.itemSize);
  a.setUsage(THREE.DynamicDrawUsage);
  return a;
}

function makeAttr(count: number, size: number): THREE.InstancedBufferAttribute {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(count * size), size);
  a.setUsage(THREE.DynamicDrawUsage);
  return a;
}

abstract class Batch {
  readonly mesh: THREE.Mesh;
  protected geo = new THREE.InstancedBufferGeometry();
  protected capacity: number;
  count = 0;
  private names: string[];
  private sizes: number[];

  constructor(material: THREE.ShaderMaterial, attrs: Record<string, number>, quad: number[], capacity = 256) {
    this.capacity = capacity;
    this.geo.setAttribute('corner', new THREE.Float32BufferAttribute(quad, 2));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.names = Object.keys(attrs);
    this.sizes = Object.values(attrs);
    this.names.forEach((n, k) => this.geo.setAttribute(n, makeAttr(capacity, this.sizes[k]!)));
    this.mesh = new THREE.Mesh(this.geo, material);
    this.mesh.frustumCulled = false;
  }

  protected attr(name: string): Float32Array {
    return (this.geo.getAttribute(name) as THREE.InstancedBufferAttribute).array as Float32Array;
  }

  /** Starts a frame: instances are added again from scratch. */
  begin(): void {
    this.count = 0;
  }

  protected reserve(): number {
    if (this.count >= this.capacity) {
      this.capacity *= 2;
      for (const n of this.names) {
        this.geo.setAttribute(n, growAttr(this.geo.getAttribute(n) as THREE.InstancedBufferAttribute, this.capacity));
      }
      // three.js works out the most instances it may draw once, on the first
      // draw, and never again: without this, instances past the old capacity
      // are silently not drawn (lava decals vanished in big battles, stage 9).
      (this.geo as unknown as { _maxInstanceCount?: number })._maxInstanceCount = undefined;
    }
    return this.count++;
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

/** A colour given in sRGB 0-255, as the shaders' linear value. */
/** The tribe colours (sRGB 0..255): red, blue, gold, violet. Sprites, ground markers and the minimap all use these. */
export const TRIBE_RGB: readonly (readonly [number, number, number])[] = [[214, 32, 26], [52, 110, 214], [214, 186, 40], [140, 70, 200]];
/** How much brighter than the cloth colour the ground markers (and minimap dots) are drawn. */
export const TRIBE_MARKER_GAIN = 1.15;

function srgb(r: number, g: number, b: number): THREE.Color {
  return new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
}

/** Optional extras for one sprite. */
export interface SpriteExtra {
  /** Cross-fade progress 0..1 (1: fully shown), and whether this is the picture fading out. */
  fade?: number;
  fadeOut?: boolean;
  /** Tribe whose colour replaces the marked tribe-colour pixels (stage 4c art). */
  tribe?: number;
  /** Lean-back angle for this grounded sprite (radians), instead of the default. */
  leanRad?: number;
  /** Lie on the ground (lean back), rather than stand as a billboard facing the camera. */
  grounded?: boolean;
  /** A procedural pose (people): scale, lean and tilt about the anchor (see poses.ts). */
  pose?: { sx: number; sy: number; shear: number; rot: number };
  /** White hit flash 0..1. */
  flash?: number;
  /** Stage 10: seen in the fog (remembered), 0..1: darkened and grey. Wins over flash. */
  grey?: number;
  /** Opacity 0..1, dithered (sprites are alpha-tested). */
  opacity?: number;
  /** Share of the picture shown, from the bottom up (a lodge rising as it is built). */
  reveal?: number;
  /** Burnt toward charcoal, 0..1, with glowing embers. */
  char?: number;
  /** Where to sort this sprite by (default: its position, the base point). */
  sortPos?: THREE.Vector3;
  /** Draw as a faint tribe-coloured silhouette, over everything (an own unit hidden behind a building). */
  silhouette?: boolean;
  /** Stage 11: a building picture with a depth map (two layers: ground and upright). */
  depthMap?: boolean;
}

/**
 * How far grounded sprites (buildings) lean back from upright, away from the
 * camera: the v3 art is drawn from about 55 degrees above.
 */
export const GROUNDED_LEAN_DEG = leanOverride() ?? 55;

/** `?lean=N` (debug, stage 9b): try another lean for every building, in degrees. */
function leanOverride(): number | null {
  if (typeof location === 'undefined') return null;
  const v = Number(new URLSearchParams(location.search).get('lean'));
  return v > 0 && v < 90 ? v : null;
}
/** Depth pull toward the camera per unit of sprite height, for grounded sprites. */
export const GROUNDED_DEPTH_PULL = 0.6;

const spriteVertex = /* glsl */ `
  attribute vec2 corner;
  attribute vec3 iPos;
  attribute vec3 iSize;  // width, height, lean-back override in radians (0: uBackLean)
  attribute vec4 iExtra; // anchor height (share of height), fade, fade side (0 in, 1 out), tribe (-1 none)
  attribute vec4 iPose;  // scale x, scale y, shear (lean), rotation about the anchor (radians)
  attribute vec4 iFx;    // flash, opacity, reveal (share shown from the bottom), char
  varying vec4 vFx;
  varying float vCornerY;
  varying vec3 vWorld;
  varying vec4 vRect;
  varying float vGrounded;
  uniform vec3 uTribe0;
  uniform vec3 uTribe1;
  uniform vec3 uTribe2;
  uniform vec3 uTribe3;
  varying vec3 vFade;    // fade, side, tribe-colour on (1) or off (0)
  varying vec3 vTint;
  attribute vec4 iUv;
  attribute vec4 iMisc; // anchor x, flip, highlight, ghost (0 none, 1 valid, 2 invalid) + 4 if grounded
  attribute vec3 iNormal; // ground normal under the sprite (zero: the sphere's normal)
  attribute vec3 iDepthPos; // stage 11: the ground point whose depth the sprite takes (its feet, or its sort point)
  uniform float uFootBias;  // stage 11: depth pulled toward the camera at the feet (world units)
  varying vec3 vBase;
  varying vec3 vTall;
  varying float vFootDepth;
  varying float vBuilding;
  uniform float uLean;
  uniform vec3 uCamUp;
  uniform float uGrounded;  // 1: grounded sprites stand planted (stage 4b look); 0: the old look
  uniform float uBackLean;  // grounded lean-back angle, radians
  uniform float uDepthPull; // grounded depth pull toward the camera, per unit of height
  varying vec2 vUv;
  varying float vHighlight;
  varying float vGhost;
  varying vec3 vUp;
  varying vec3 vFacing;
  varying vec3 vNormal;
  void main() {
    vec3 up = normalize(iPos);
    vec3 toCam = cameraPosition - iPos;
    vec3 f = toCam - up * dot(toCam, up);
    float fl = length(f);
    f = fl > 1e-5 ? f / fl : normalize(cross(up, vec3(0.0, 1.0, 0.01)));
    // Seen from high above, an upright sprite shrinks to a sliver, and
    // perspective tips sprites near the screen edges over. So as the view
    // steepens, the sprite blends toward facing the screen squarely (its up
    // toward the screen's up). From the side it stands on the surface normal
    // and turns only about it.
    vec3 view = normalize(toCam);
    float elev = dot(view, up);
    float lean = uLean * smoothstep(0.3, 0.9, elev);
    vec3 screenUp = uCamUp - view * dot(uCamUp, view);
    float su = length(screenUp);
    screenUp = su > 1e-3 ? screenUp / su : up;
    vec3 tallAxis = normalize(mix(up, screenUp, lean));
    vec3 right = cross(tallAxis, view);
    float rl = length(right);
    right = rl > 1e-4 ? right / rl : normalize(cross(up, f));
    // Grounded sprites (buildings, trees) never tip toward the screen: they
    // stand on the ground and lean back from the camera by a fixed angle,
    // turning only about the up axis, so the base stays planted.
    // iMisc.w: ghost (0..3) + 4 if grounded + 8 if a building with a depth map (stage 11).
    float misc8 = mod(iMisc.w, 8.0);
    float grounded = step(3.5, misc8) * uGrounded;
    if (grounded > 0.5) {
      // The art is drawn from high above: lean back by that angle, so the
      // picture faces a camera looking down at it. (The camera never looks
      // down less than 40 degrees, so the lean never shows as a tilted disc.)
      float back = iSize.z > 0.0 ? iSize.z : uBackLean;
      // Face along the camera's view, not toward its position: buildings
      // nearly under the camera would otherwise fan round to face it.
      vec3 away = uCamUp - up * dot(uCamUp, up);
      float al = length(away);
      vec3 g = al > 1e-3 ? -away / al : f;
      tallAxis = normalize(up * cos(back) - g * sin(back));
      right = normalize(cross(up, g));
      f = g;
    }
    float flip = iMisc.y;
    float anchor = flip > 0.5 ? 1.0 - iMisc.x : iMisc.x;
    float lx = (corner.x - anchor) * iSize.x;
    float ly = corner.y - iExtra.x;
    // Procedural pose about the anchor: scale, lean (shear), then tilt.
    vec2 q = vec2(lx * iPose.x, ly * iSize.y * iPose.y);
    q.x += iPose.z * q.y;
    float cr = cos(iPose.w), sr = sin(iPose.w);
    q = vec2(q.x * cr - q.y * sr, q.x * sr + q.y * cr);
    vec3 p = iPos + right * q.x + tallAxis * q.y;
    vFx = iFx;
    vCornerY = corner.y;
    vWorld = p;
    float tribe = iExtra.w;
    vTint = tribe < -0.5 ? vec3(0.0) : tribe < 0.5 ? uTribe0 : tribe < 1.5 ? uTribe1 : tribe < 2.5 ? uTribe2 : uTribe3;
    vFade = vec3(iExtra.y, iExtra.z, tribe < -0.5 ? 0.0 : 1.0);
    float u = flip > 0.5 ? 1.0 - corner.x : corner.x;
    vUv = vec2(mix(iUv.x, iUv.z, u), mix(iUv.y, iUv.w, corner.y));
    vRect = vec4(min(iUv.x, iUv.z), min(iUv.y, iUv.w), max(iUv.x, iUv.z), max(iUv.y, iUv.w));
    vGrounded = grounded;
    vHighlight = iMisc.z;
    vGhost = mod(misc8, 4.0);
    vBuilding = step(7.5, iMisc.w);
    vBase = iPos;
    vTall = tallAxis * iSize.y * iPose.y;
    // Stage 11: sprites write depth (alpha-tested), each taking the depth of
    // the ground it stands on, a little toward the camera: a unit's whole
    // body is as deep as its feet. Buildings work theirs out per pixel.
    vec3 fp = iDepthPos + normalize(cameraPosition - iDepthPos) * uFootBias;
    vec4 fc = projectionMatrix * viewMatrix * vec4(fp, 1.0);
    vFootDepth = fc.z / fc.w * 0.5 + 0.5;
    vUp = up;
    vFacing = f;
    // Lit by the slope it stands on, like the terrain around it.
    vNormal = dot(iNormal, iNormal) > 0.25 ? normalize(iNormal) : up;
    vec4 pv = viewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * pv;
    if (grounded > 0.5) {
      // Depth only (not position) is pulled toward the camera with height:
      // the base tests exactly against the ground, while the leaned-back top
      // doesn't sink into the hillside behind it.
      float d = length(pv.xyz);
      float pull = max(0.0, q.y) * uDepthPull;
      vec4 cq = projectionMatrix * vec4(pv.xyz * max(0.05, 1.0 - pull / d), 1.0);
      gl_Position.z = cq.z / cq.w * gl_Position.w;
    }
  }`;

const spriteFragment = /* glsl */ `
  ${COMMON}
  uniform sampler2D uMap;
  varying vec2 vUv;
  varying float vHighlight;
  varying float vGhost;
  varying vec3 vUp;
  varying vec3 vFacing;
  varying vec3 vNormal;
  varying vec3 vFade;
  varying vec3 vTint;
  varying vec4 vFx;
  varying float vCornerY;
  varying vec3 vWorld;
  varying vec4 vRect;
  varying float vGrounded;
  varying vec3 vBase;
  varying vec3 vTall;
  varying float vFootDepth;
  varying float vBuilding;
  uniform sampler2D uDepthMap;
  uniform float uBuildBias; // stage 11: building pixels' depth pulled toward the camera (world units)
  uniform mat4 uProj;       // the camera's projection (three.js gives fragment shaders only the view matrix)
  uniform float uTribeKey;
  uniform float uWind;      // wind strength (0: still), in texels of flutter
  uniform float uWindSpeed; // how fast the cloth flutters
  uniform vec2 uMapSize;
  // Wind (stage 5e): cloth the art pipeline marked (alpha 196..250, higher
  // toward the loose end) flutters. Each pixel looks up a displaced spot in
  // its own frame: cloth there is drawn; cloth left behind is cut away.
  // Only near full size: at smaller mip levels the averaged alpha would
  // mark every soft edge as cloth.
  bool isWind(float a) { return a > 195.5 / 255.0 && a < 250.5 / 255.0; }
  vec4 windSample(vec4 c) {
    vec2 tpp = fwidth(vUv * uMapSize);
    if (uWind <= 0.0 || vGrounded < 0.5 || max(tpp.x, tpp.y) > 1.6) return c;
    float k = isWind(c.a) ? (c.a * 255.0 - 196.0) / 54.0 : 1.0;
    vec2 texel = 1.0 / uMapSize;
    float x = vUv.x * uMapSize.x;
    float t = uTime * uWindSpeed;
    float wave = sin(t * 3.1 - x * 0.11 + vRect.x * 900.0) * 0.7 + sin(t * 5.7 - x * 0.23) * 0.3;
    vec2 off = vec2(0.35 * (0.5 + 0.5 * sin(t * 1.3 + vRect.y * 700.0)), wave) * uWind * (0.35 + 0.65 * k) * texel;
    vec2 uv = clamp(vUv + off, vRect.xy + texel * 0.5, vRect.zw - texel * 0.5);
    vec4 d = texture2D(uMap, uv);
    if (isWind(d.a)) return d;
    if (isWind(c.a)) return vec4(0.0);
    return c;
  }
  // Smooth value noise in atlas texels (stage 9b: a burning ruin's holes).
  float vnoise2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash13(vec3(i, 11.0)), b = hash13(vec3(i + vec2(1.0, 0.0), 11.0));
    float c = hash13(vec3(i + vec2(0.0, 1.0), 11.0)), d = hash13(vec3(i + vec2(1.0, 1.0), 11.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
  float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
  // Stage 11: the depth of the ground point a building pixel stands on (see
  // buildDepthMap): down the picture to its base row, then along the
  // camera's ray onto the ground plane under the building.
  float buildingDepth(vec4 dm) {
    vec3 P = vWorld - vTall * dm.r;
    vec3 C = cameraPosition;
    vec3 up = vUp;
    float den = dot(P - C, up);
    float t = abs(den) > 1e-4 ? dot(vBase - C, up) / den : 1.0;
    vec3 G = C + (P - C) * clamp(t, 0.0, 4.0);
    // Pulled toward the camera, more the further behind the base it lies: on
    // sloping ground the flat plane runs under the hill behind, which would
    // otherwise cut into the picture; a unit behind the building stays behind.
    G += normalize(C - G) * (uBuildBias + 0.5 * length(G - vBase));
    vec4 cl = uProj * viewMatrix * vec4(G, 1.0);
    return cl.z / cl.w * 0.5 + 0.5;
  }
  void main() {
    vec4 dm = vec4(0.0);
    float depth = vFootDepth;
    if (vBuilding > 0.5) {
      dm = texture2D(uDepthMap, vUv);
      if (dm.b > 0.5) depth = buildingDepth(dm);
    }
    gl_FragDepth = depth;
    // A lodge being built rises out of the ground: only the bottom part
    // shows, with a slightly ragged top edge.
    if (vFx.z < 0.999) {
      float rag = (hash13(vec3(floor(vUv * uMapSize / 4.0), 3.0)) - 0.5) * 0.015;
      if (vCornerY > vFx.z + rag) discard;
    }
    vec4 c = windSample(texture2D(uMap, vUv));
    if (c.a < 0.5) discard;
    // Stage 11: the bottom rows of a building fade (dithered) and darken into
    // its foundation, so there is no hard line where the picture meets the ground.
    float sink = 1.0;
    if (dm.b > 0.5 && dm.g < 0.999) {
      float above = dm.g / ${DEPTH_G_SCALE.toFixed(1)};
      if (bayer4(gl_FragCoord.xy) + 1.0 / 32.0 > smoothstep(0.0, 0.03, above)) discard;
      sink = mix(0.5, 1.0, smoothstep(0.0, 0.09, above));
    }
    // Stage 9b: past charcoal (char above 1) a burning ruin breaks up:
    // holes eat in from the top, edged with scorch and a few live embers.
    float holes = max(vFx.w - 1.0, 0.0);
    float scorch = 0.0;
    if (holes > 0.001) {
      vec2 tp = vUv * uMapSize;
      float n = vnoise2(tp / 26.0) * 0.65 + vnoise2(tp / 9.0) * 0.35;
      float th = holes * (0.3 + 0.55 * vCornerY);
      if (n < th) discard;
      scorch = 1.0 - smoothstep(th, th + 0.09, n);
    }
    if (vFx.y < 0.999 && bayer4(gl_FragCoord.xy) + 1.0 / 32.0 > vFx.y) discard;
    // Cross-fades are dithered (sprites are alpha-tested): the incoming and
    // outgoing pictures use complementary halves of the same pattern.
    if (vFade.x < 0.999) {
      float th = bayer4(gl_FragCoord.xy) + 1.0 / 32.0;
      if (vFade.y < 0.5 ? th > vFade.x : th <= vFade.x) discard;
    }
    // Tribe colour: marked pixels are (r, 0, 0); r is the brightness.
    if (vFade.z > 0.5 && c.g < 0.0005 && c.b < 0.0005 && c.r > 0.0) c.rgb = vTint * (c.r / uTribeKey);
    // Silhouettes (an own unit hidden behind a building): a faint, sparse
    // tribe-coloured shape, so it can still be found and clicked.
    if (vGhost > 2.5) {
      if (bayer4(gl_FragCoord.xy) > 0.55) discard;
      gl_FragColor = vec4(mix(vTint, vec3(1.0), 0.35), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      return;
    }
    // Build ghosts are see-through: a pixel checkerboard, tinted green or red.
    if (vGhost > 0.5 && mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0) > 0.5) discard;
    vec3 rgb = c.rgb;
    // Burning: darken toward charcoal from the bottom up, with embers.
    float ember = 0.0;
    if (vFx.w > 0.001) {
      float lum = dot(rgb, vec3(0.3, 0.55, 0.15));
      float reach = clamp(vFx.w * 1.6 - vCornerY * 0.6, 0.0, 1.0);
      rgb = mix(rgb, vec3(0.05, 0.04, 0.035) + lum * vec3(0.16, 0.12, 0.1), reach);
      // Hashed on texels (stage 9b): on the atlas's UVs the cells were tall streaks.
      float h = hash13(vec3(floor(vUv * uMapSize / 3.0), 7.0));
      float flick = 0.5 + 0.5 * sin(uTime * (6.0 + h * 9.0) + h * 40.0);
      ember = step(0.94, h) * reach * flick * smoothstep(0.1, 0.5, vFx.w) * step(lum, 0.45);
      // Stage 9b: a ruin is desaturated, and its hole edges scorched black with embers glowing in them.
      rgb = mix(rgb, vec3(dot(rgb, vec3(0.3, 0.55, 0.15))), min(1.0, vFx.w) * 0.6);
      rgb = mix(rgb, vec3(0.02, 0.015, 0.01), scorch);
      ember = max(ember, scorch * step(0.55, h) * flick * (1.0 - holes * 0.7));
    }
    // Lit like the ground beneath (mostly by the surface normal), so sprites
    // follow the day-night cycle. A touch of the facing direction adds shape.
    vec3 lit = shade(rgb, normalize(vNormal * 0.8 + vFacing * 0.2), vUp) * sink;
    // Stage 11: a faint cool rim of moonlight round the silhouette at night,
    // stronger toward the top, so people and buildings read in the dark.
    float nt = nightness(vUp);
    if (nt > 0.01 && vGhost < 0.5) {
      vec2 tx = max(fwidth(vUv) * 1.5, 1.5 / uMapSize);
      vec2 lo = vRect.xy, hi = vRect.zw;
      // Top and sides only (the moon is above): the bottom edge stays dark.
      float a = min(min(texture2D(uMap, clamp(vUv + vec2(tx.x, 0.0), lo, hi)).a, texture2D(uMap, clamp(vUv - vec2(tx.x, 0.0), lo, hi)).a),
                    texture2D(uMap, clamp(vUv + vec2(0.0, tx.y), lo, hi)).a);
      float edge = 1.0 - step(0.5, a);
      lit += uMoonColor * edge * nt * (0.18 + 0.45 * uNightLift) * (0.2 + 0.8 * vCornerY);
    }
    lit += rgb * fxPointLights(vWorld, normalize(vNormal * 0.5 + vFacing * 0.5)) * sink; // stage 11 fx: lights from fire and spells
    lit = mix(lit, vec3(1.0, 0.97, 0.85), vHighlight * 0.3) + vHighlight * 0.05;
    lit += vec3(2.4, 0.9, 0.25) * ember;
    // Flash (positive) or, stage 10, remembered in the fog (negative): darkened and grey.
    if (vFx.x >= 0.0) lit = mix(lit, vec3(1.6), vFx.x);
    else lit = mix(lit, vec3(dot(lit, vec3(0.3, 0.55, 0.15))) * 0.5 + vec3(0.0, 0.004, 0.018), -vFx.x);
    lit = haze(lit, vWorld);
    if (vGhost > 0.5) {
      vec3 tint = vGhost < 1.5 ? vec3(0.35, 1.0, 0.45) : vec3(1.0, 0.3, 0.25);
      lit = mix(rgb, tint, 0.4);
    }
    gl_FragColor = vec4(lit, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** A 1 x 1 depth map with no data (before the real one is built). */
const BLANK_DEPTH = new THREE.DataTexture(new Uint8Array(4), 1, 1);
BLANK_DEPTH.needsUpdate = true;

export class SpriteBatch extends Batch {
  constructor(texture: THREE.Texture, depthMap?: THREE.Texture, readonly silhouettes = false) {
    const material = new THREE.ShaderMaterial({
      uniforms: {
        ...lighting,
        uMap: { value: texture },
        uWind: { value: 0 },
        uWindSpeed: { value: 1 },
        uMapSize: { value: new THREE.Vector2(1, 1) },
        uLean: { value: 0.85 },
        uCamUp: { value: new THREE.Vector3(0, 1, 0) },
        uGrounded: { value: 1 },
        uTribe0: { value: srgb(...TRIBE_RGB[0]!) },
        uTribe1: { value: srgb(...TRIBE_RGB[1]!) },
        uTribe2: { value: srgb(...TRIBE_RGB[2]!) },
        uTribe3: { value: srgb(...TRIBE_RGB[3]!) },
        uTribeKey: { value: srgb(214, 0, 0).r },
        uBackLean: { value: THREE.MathUtils.degToRad(GROUNDED_LEAN_DEG) },
        uDepthPull: { value: GROUNDED_DEPTH_PULL },
        uDepthMap: { value: depthMap ?? BLANK_DEPTH },
        uFootBias: { value: 0.05 },
        uBuildBias: { value: 0.12 },
        uProj: { value: new THREE.Matrix4() },
      },
      vertexShader: spriteVertex,
      fragmentShader: spriteFragment,
      side: THREE.DoubleSide,
      // Drawn in sorted order with the transparent pass (after the decals on
      // the ground), testing depth against the terrain but not writing it.
      transparent: true,
      blending: THREE.NoBlending,
      // Stage 11: sprites write depth (each pixel the depth of the ground it
      // stands on), so a unit behind a building's standing parts is hidden
      // pixel by pixel, and shows through the gaps. Silhouettes (an own unit
      // hidden behind something) draw only where something nearer covers it.
      depthWrite: !silhouettes,
      depthFunc: silhouettes ? THREE.GreaterDepth : THREE.LessEqualDepth,
    });
    super(material, { iPos: 3, iSize: 3, iUv: 4, iMisc: 4, iNormal: 3, iExtra: 4, iPose: 4, iFx: 4, iDepthPos: 3 }, [0, 0, 1, 0, 1, 1, 0, 1], 512);
    this.mesh.renderOrder = silhouettes ? 1.9 : 1.8;
  }

  /** Stage 11: the depth map (buildDepthMap), and the depth pulls toward the camera for feet and building pixels. */
  setDepth(map: THREE.Texture | null, footBias: number, buildBias: number): void {
    const u = (this.mesh.material as THREE.ShaderMaterial).uniforms;
    if (map) u.uDepthMap!.value = map;
    u.uFootBias!.value = footBias;
    u.uBuildBias!.value = buildBias;
  }

  /** Sort keys (squared distance of each sprite's base point from the eye). */
  private keys = new Float64Array(512);
  private eye = new THREE.Vector3();
  /** Whether sprites are sorted by base point (stage 5d); off draws them in the order added. */
  sortByBase = true;

  /** Starts a frame; sprites are sorted by their distance from `eye`. */
  beginFrom(eye: THREE.Vector3): void {
    this.eye.copy(eye);
    this.begin();
  }

  /** Uploads the frame, far sprites first and silhouettes last. */
  override end(): void {
    if (this.sortByBase && this.count > 1) this.sortInstances();
    super.end();
  }

  private sortInstances(): void {
    const n = this.count;
    const keys = this.keys;
    const order = new Uint32Array(n);
    for (let k = 0; k < n; k++) order[k] = k;
    order.sort((a, b) => keys[b]! - keys[a]! || a - b);
    let sorted = true;
    for (let k = 0; k < n && sorted; k++) if (order[k] !== k) sorted = false;
    if (sorted) return;
    for (const name of ['iPos', 'iSize', 'iUv', 'iMisc', 'iNormal', 'iExtra', 'iPose', 'iFx', 'iDepthPos']) {
      const a = this.attr(name);
      const size = (this.geo.getAttribute(name) as THREE.InstancedBufferAttribute).itemSize;
      const copy = a.slice(0, n * size);
      for (let k = 0; k < n; k++) {
        const src = order[k]! * size;
        for (let c = 0; c < size; c++) a[k * size + c] = copy[src + c]!;
      }
    }
  }

  /** Switches between the grounded look (buildings and trees planted) and the old one. */
  setGrounded(on: boolean): void {
    (this.mesh.material as THREE.ShaderMaterial).uniforms.uGrounded!.value = on ? 1 : 0;
  }

  /** Call once per frame with the camera, before rendering. */
  /** Wind on marked cloth: strength in texels of flutter (0: still), and flutter speed. */
  setWind(strength: number, speed: number): void {
    const m = this.mesh.material as THREE.ShaderMaterial;
    m.uniforms.uWind!.value = strength;
    m.uniforms.uWindSpeed!.value = speed;
    const img = (m.uniforms.uMap!.value as THREE.Texture).image as { width?: number; height?: number } | undefined;
    if (img?.width && img.height) (m.uniforms.uMapSize!.value as THREE.Vector2).set(img.width, img.height);
  }

  setCamera(camera: THREE.Camera): void {
    const m = this.mesh.material as THREE.ShaderMaterial;
    (m.uniforms.uCamUp!.value as THREE.Vector3).setFromMatrixColumn(camera.matrixWorld, 1).normalize();
    (m.uniforms.uProj!.value as THREE.Matrix4).copy(camera.projectionMatrix);
  }

  /**
   * Adds one sprite standing at `pos` (world), `height` world units tall,
   * keeping the frame's aspect ratio. The ground normal lights it like the
   * slope it stands on; `extra.grounded` leans it back (buildings).
   */
  /** Stage 10: grey applied to every sprite added while set (things seen in the fog). */
  grey = 0;

  /**
   * Stage 11d: a hook that may take a sprite to draw elsewhere (the relief
   * units, relief/unitRelief.ts): it returns true if it drew it.
   */
  divert: ((
    pos: THREE.Vector3, frame: SpriteFrame, height: number, flip: boolean, highlight: number, ghost: number,
    ground: THREE.Vector3 | undefined, extra: SpriteExtra | undefined, grey: number,
  ) => boolean) | null = null;

  add(
    pos: THREE.Vector3, frame: SpriteFrame, height: number, flip = false, highlight = 0, ghost = 0,
    ground?: THREE.Vector3, extra?: SpriteExtra,
  ): void {
    if (this.divert?.(pos, frame, height, flip, highlight, ghost, ground, extra, this.grey)) return;
    const k = this.reserve();
    if (k >= this.keys.length) {
      const grown = new Float64Array(this.keys.length * 2);
      grown.set(this.keys);
      this.keys = grown;
    }
    this.keys[k] = extra?.silhouette ? -1 : this.eye.distanceToSquared(extra?.sortPos ?? pos);
    const ex = this.attr('iExtra');
    ex[k * 4] = frame.anchorY;
    ex[k * 4 + 1] = extra?.fade ?? 1;
    ex[k * 4 + 2] = extra?.fadeOut ? 1 : 0;
    ex[k * 4 + 3] = extra?.tribe ?? -1;
    const po = this.attr('iPose'), fx = this.attr('iFx');
    const pose = extra?.pose;
    po[k * 4] = pose?.sx ?? 1; po[k * 4 + 1] = pose?.sy ?? 1; po[k * 4 + 2] = pose?.shear ?? 0; po[k * 4 + 3] = pose?.rot ?? 0;
    const grey = extra?.grey ?? this.grey;
    fx[k * 4] = grey > 0 ? -grey : extra?.flash ?? 0; fx[k * 4 + 1] = extra?.opacity ?? 1; fx[k * 4 + 2] = extra?.reveal ?? 1; fx[k * 4 + 3] = extra?.char ?? 0;
    const p = this.attr('iPos'), s = this.attr('iSize'), uv = this.attr('iUv'), m = this.attr('iMisc');
    const nm = this.attr('iNormal');
    if (ground) { nm[k * 3] = ground.x; nm[k * 3 + 1] = ground.y; nm[k * 3 + 2] = ground.z; }
    else { nm[k * 3] = 0; nm[k * 3 + 1] = 0; nm[k * 3 + 2] = 0; }
    p[k * 3] = pos.x; p[k * 3 + 1] = pos.y; p[k * 3 + 2] = pos.z;
    s[k * 3] = (height * frame.w) / frame.h; s[k * 3 + 1] = height; s[k * 3 + 2] = extra?.leanRad ?? 0;
    uv[k * 4] = frame.u0; uv[k * 4 + 1] = frame.v0; uv[k * 4 + 2] = frame.u1; uv[k * 4 + 3] = frame.v1;
    // Buildings lean back on the ground; units and trees are billboards (lit by the ground normal if given).
    const grounded = extra?.grounded ?? false;
    const g = extra?.silhouette ? 3 : ghost;
    m[k * 4] = frame.anchorX; m[k * 4 + 1] = flip ? 1 : 0; m[k * 4 + 2] = highlight; m[k * 4 + 3] = g + (grounded ? 4 : 0) + (extra?.depthMap ? 8 : 0);
    // Stage 11: the depth it takes: its sort point if given (a scaffold pole in front of its site), else its feet.
    const dp = this.attr('iDepthPos'), dpos = extra?.sortPos ?? pos;
    dp[k * 3] = dpos.x; dp[k * 3 + 1] = dpos.y; dp[k * 3 + 2] = dpos.z;
  }
}

export const DECAL_SHADOW = 0;
export const DECAL_SELECT = 1;
export const DECAL_HOVER = 2;
export const DECAL_MARKER = 3;
/** Stage 10: a building plot, a chalky patch with a dashed outline (a rectangle; aspect stretches it along the axis). */
export const DECAL_PLOT = 4;
/** Contact shadow right at the base of a building or tree. */
export const DECAL_CONTACT = 5;
/** Unused since stage 5d (the circle stands on the terrain). */
export const DECAL_FLAGSTONE = 6;
/** The build ghost's door arrow (points along the decal's axis). */
export const DECAL_ARROW = 7;
/** A Spirit Bolt's expanding shockwave ring (alpha fades it). */
export const DECAL_SHOCK = 8;
/** A soft cyan glow on the ground (the bolt's light pulse, a respawn). */
export const DECAL_GLOW = 9;
/** A thin ring (the blast radius under the spell cursor). */
export const DECAL_RING = 10;
/** An enemy under the cursor (stage 6): a dashed red ring. */
export const DECAL_ENEMY = 11;
/**
 * A tribe's ground marker (stage 7): a soft ellipse in the tribe's colour
 * under each of its units, so a crowd reads by tribe when zoomed out.
 * DECAL_TRIBE + tribe (0..3).
 */
export const DECAL_TRIBE = 12;
/** Stage 8: a fireball's scorch mark (alpha fades it over 20 s). */
export const DECAL_SCORCH = 16;
/** Stage 8: warm firelight on the ground under a fireball. */
export const DECAL_FIRELIGHT = 17;
/** Stage 8: a Truthsinger's chant ring (gold, spreading on each beat). */
export const DECAL_CHANT = 18;
/** Stage 8: a Shade's sabotage glow (violet) at the building it works on. */
export const DECAL_SABOTAGE = 19;
/** Stage 9: ground left by spells, one per point (radius about a cell): bubbling mire, flowing lava, cooled rock. */
export const DECAL_MIRE = 20;
export const DECAL_LAVA = 21;
export const DECAL_ROCK = 22;
/** Stage 9: Earthshake's cracks (jagged dark lines). */
export const DECAL_CRACK = 23;
/** Stage 9: Sky Spear's scorch (a glowing ember-ringed blot). */
export const DECAL_SKYSCORCH = 24;
/** Stage 9: a Spirit Ward's rune ring on the ground under its dome. */
export const DECAL_RUNES = 25;
/**
 * Stage 11: plots and foundations lined up with the building's picture (their
 * axis is the camera's right, see EntityView.plotFrame), not with the grid.
 * A round plot (round buildings).
 */
export const DECAL_PLOT_ROUND = 26;
/** Stage 11: an earthy foundation under a finished building: packed dirt, flat stones, a dark edge and soft occlusion. */
export const DECAL_FOUNDATION = 27;
export const DECAL_FOUNDATION_ROUND = 28;
/** Stage 11: the Campfire's ring of ash and trodden earth. */
export const DECAL_ASH_RING = 29;
/** Stage 11: the Dock's muddy bank. */
export const DECAL_MUD_BANK = 30;
/** Stage 11: the Spirit Circle's worn earth ring. */
export const DECAL_WORN_RING = 31;
/** Stage 11: the build ghost's plot, green (fits) or red (doesn't): square, then round. */
export const DECAL_GHOST_PLOT = 32;
export const DECAL_GHOST_PLOT_ROUND = 34;
/** 11f(R): the Spirit Circle's worn prayer path: a thin circle of pale trodden earth (its band at 0.9 of the radius; model/buildingRules PRAYER_PATH_BAND). */
export const DECAL_PRAYER_PATH = 36;

const decalVertex = /* glsl */ `
  attribute vec2 corner;
  attribute vec4 iPos;  // xyz, radius
  attribute vec2 iKind; // kind, alpha
  attribute vec3 iNormal; // ground normal (zero: the sphere's normal)
  attribute vec4 iAxis; // direction of the decal's local x (zero: any), and its stretch along it
  varying vec2 vLocal;
  varying vec2 vKind;
  varying vec3 vUp;
  varying vec3 vN;
  varying float vAspect;
  void main() {
    vec3 up = dot(iNormal, iNormal) > 0.25 ? normalize(iNormal) : normalize(iPos.xyz);
    vec3 ax = iAxis.xyz - up * dot(iAxis.xyz, up);
    vec3 t1 = dot(ax, ax) > 1e-8 ? normalize(ax) : normalize(cross(up, abs(up.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
    vec3 t2 = cross(up, t1);
    float r = iPos.w;
    float aspect = iAxis.w > 0.0 ? iAxis.w : 1.0;
    vec3 p = iPos.xyz + up * (0.04 + r * 0.12) + (t1 * corner.x * aspect + t2 * corner.y) * r;
    vLocal = corner;
    vKind = iKind;
    vUp = normalize(iPos.xyz);
    vN = up;
    vAspect = aspect;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }`;

const decalFragment = /* glsl */ `
  ${COMMON}
  varying vec2 vLocal;
  varying vec2 vKind;
  varying vec3 vUp;
  varying vec3 vN;
  varying float vAspect;
  uniform vec3 uTribe0;
  uniform vec3 uTribe1;
  uniform vec3 uTribe2;
  uniform vec3 uTribe3;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  // Smooth value noise (no hard cell edges), for lava and mire.
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  void main() {
    float kind = vKind.x;
    vec4 c;
    if (kind > 35.5) {
      // 11f(R): the worn prayer path: a thin, broken band of pale trodden earth at 0.9 of the radius.
      float r = length(vLocal);
      if (r > 1.0) discard;
      vec2 w = vLocal * 9.0 + vUp.xy * 53.0 + vUp.z * 29.0;
      float n = vnoise(w * 1.7) * 0.6 + vnoise(w * 5.3) * 0.4;
      float hw = 0.045 + 0.02 * n;
      float band = 1.0 - smoothstep(hw, hw + 0.035, abs(r - 0.9 + 0.012 * (vnoise(w * 0.6) - 0.5)));
      vec3 earth = mix(vec3(0.3, 0.24, 0.16), vec3(0.42, 0.35, 0.24), n);
      c = vec4(earth, band * (0.55 + 0.3 * n));
    } else if (kind > 25.5) {
      // Stage 11: plots, foundations and the ghost's plot, lined up with the picture.
      bool round = (kind > 25.5 && kind < 26.5) || (kind > 27.5 && kind < 31.5) || kind > 33.5;
      vec2 q = abs(vLocal);
      // Rounded rectangle (or circle) distance: 1 at the edge.
      float m = round ? length(vLocal) : pow(pow(q.x, 6.0) + pow(q.y, 6.0), 1.0 / 6.0);
      if (m > 1.0) discard;
      vec2 w = vLocal * vec2(vAspect, 1.0) * 3.0 + vUp.xy * 53.0 + vUp.z * 29.0;
      float n = vnoise(w * 2.1) * 0.6 + vnoise(w * 6.3) * 0.4;
      if (kind < 26.5 || kind > 31.5) {
        // A plot: scuffed chalky ground with a dashed chalk outline. The ghost's is tinted green or red.
        float plotFill = (0.34 + 0.3 * n) * (1.0 - smoothstep(0.82, 0.97, m));
        float line = smoothstep(0.86, 0.9, m) * (1.0 - smoothstep(0.95, 0.99, m));
        float along = round ? atan(vLocal.y, vLocal.x) * 2.0 : (q.x > q.y ? vLocal.y : vLocal.x * vAspect);
        float dash = step(0.35, fract(along * 3.0));
        vec3 chalk = mix(vec3(0.72, 0.66, 0.55), vec3(0.88, 0.84, 0.74), n);
        if (kind > 31.5) {
          bool bad = (kind > 32.5 && kind < 33.5) || kind > 34.5;
          vec3 tint = bad ? vec3(1.0, 0.32, 0.24) : vec3(0.42, 1.0, 0.5);
          c = vec4(mix(chalk * tint, tint, line * dash), max(plotFill * 0.8, line * dash));
        } else {
          c = vec4(mix(chalk, vec3(0.98, 0.96, 0.9), line * dash), max(plotFill, line * dash * 0.95));
        }
      } else if (kind < 28.5) {
        // Foundation: packed dirt with a few flat stones, darker where it meets the grass,
        // and darkest in under the building so it sits in the ground.
        // (Linear colours: these read as warm mid browns once shown.)
        vec3 dirt = mix(vec3(0.115, 0.075, 0.044), vec3(0.2, 0.135, 0.078), n);
        vec2 sc = w * 1.15 + (vec2(vnoise(w * 3.1), vnoise(w * 3.1 + 9.0)) - 0.5) * 0.7;
        vec2 cell = floor(sc), f = fract(sc) - 0.5;
        float hs = hash(cell);
        vec2 off = vec2(hash(cell + 7.1), hash(cell + 3.3)) - 0.5;
        float sd = length((f - off * 0.5) * vec2(1.0, 1.1 + hs * 0.8));
        float isStone = step(0.74, hs);
        float stone = isStone * (1.0 - smoothstep(0.17, 0.22, sd));
        float stoneEdge = isStone * smoothstep(0.13, 0.22, sd) * (1.0 - smoothstep(0.22, 0.27, sd));
        vec3 rock = mix(vec3(0.17, 0.155, 0.135), vec3(0.28, 0.26, 0.225), vnoise(w * 9.0));
        vec3 col = mix(dirt, rock, stone * smoothstep(0.82, 0.6, m));
        col *= 1.0 - stoneEdge * 0.35;
        float rim = smoothstep(0.62, 0.9, m);
        col *= mix(1.0, 0.62, rim);
        col *= mix(0.55, 1.0, smoothstep(0.1, 0.6, m));
        float ragged = 0.86 + 0.1 * n;
        c = vec4(col, (1.0 - smoothstep(ragged - 0.12, ragged + 0.1, m)) * 0.96);
      } else if (kind < 29.5) {
        // Campfire: grey-black ash in the middle, trodden earth round it.
        vec3 ash = mix(vec3(0.02, 0.018, 0.017), vec3(0.1, 0.095, 0.09), n);
        vec3 earth = mix(vec3(0.075, 0.05, 0.03), vec3(0.13, 0.09, 0.055), n);
        float ashA = 1.0 - smoothstep(0.32, 0.55 + 0.1 * n, m);
        vec3 col = mix(earth, ash, ashA);
        col *= mix(1.0, 0.7, smoothstep(0.7, 0.95, m));
        c = vec4(col, (1.0 - smoothstep(0.78 + 0.1 * n, 1.0, m)) * 0.92);
      } else if (kind < 30.5) {
        // Dock: a muddy bank, wet and dark, with a damp sheen.
        vec3 mud = mix(vec3(0.03, 0.02, 0.012), vec3(0.075, 0.05, 0.03), n);
        float wet = smoothstep(0.45, 0.8, vnoise(w * 1.3 + 3.0));
        mud = mix(mud, mud * 0.6 + vec3(0.04, 0.05, 0.06), wet);
        c = vec4(mud, (1.0 - smoothstep(0.75 + 0.12 * n, 1.0, m)) * 0.94);
      } else {
        // Spirit Circle: a worn earth ring where feet have walked round it.
        float ring = smoothstep(0.45, 0.6, m) * (1.0 - smoothstep(0.85 + 0.08 * n, 1.0, m));
        float inner = (1.0 - smoothstep(0.4, 0.6, m)) * 0.55;
        vec3 earth = mix(vec3(0.085, 0.058, 0.035), vec3(0.16, 0.11, 0.065), n);
        c = vec4(earth * mix(0.75, 1.0, n), max(ring * (0.75 + 0.2 * n), inner * n) * 0.92);
      }
    } else if (kind > 19.5) {
      // Stage 9 spell ground. (Seeded by world position so neighbouring points join up.)
      float r = length(vLocal);
      if (r > 1.0) discard;
      vec2 w = vLocal + vUp.xy * 61.0 + vUp.z * 17.0;
      float edge = 1.0 - smoothstep(0.55, 1.0, r);
      if (kind < 20.5) {
        // Mire: dark wet mud, slow rings spreading from bubbling points.
        float ring = sin(length(fract(w * 0.9) - 0.5) * 30.0 - uTime * 2.2) * 0.5 + 0.5;
        // Round bubbles that pop up here and there.
        vec2 bc = w * 3.0;
        float bub = step(0.9, hash(floor(bc) + floor(uTime * 1.5))) * (1.0 - smoothstep(0.12, 0.3, length(fract(bc) - 0.5)));
        vec3 mud = mix(vec3(0.12, 0.09, 0.05), vec3(0.2, 0.16, 0.09), ring * 0.6);
        c = vec4(mud + bub * vec3(0.18, 0.15, 0.08), edge * 0.92);
      } else if (kind < 21.5) {
        // Lava: bright orange channels under a dark crust that cracks and flows.
        vec2 q = w * 1.6 + vec2(uTime * 0.35, uTime * 0.2);
        float n = vnoise(q) * 0.6 + vnoise(q * 2.3) * 0.4;
        float crust = smoothstep(0.45, 0.7, n);
        float pulse = 0.85 + 0.15 * sin(uTime * 3.0 + n * 9.0);
        vec3 hot = mix(vec3(1.0, 0.5, 0.08), vec3(0.8, 0.12, 0.02), smoothstep(0.2, 0.6, n)) * pulse;
        c = vec4(mix(hot, vec3(0.1, 0.04, 0.03), crust * 0.85), edge);
      } else if (kind < 22.5) {
        // Cooled rock: dark basalt with a faint glow in its cracks (fading as it cools, vKind.y).
        float n = vnoise(w * 4.0);
        float crack = smoothstep(0.82, 0.9, vnoise(w * 7.0));
        c = vec4(mix(vec3(0.09, 0.08, 0.08), vec3(0.17, 0.15, 0.14), n) + crack * vec3(0.5, 0.15, 0.03) * 0.5, edge * 0.95);
      } else if (kind < 23.5) {
        // Cracks: jagged dark lines across the ground.
        float a = atan(vLocal.y, vLocal.x);
        float spokes = abs(sin(a * 3.0 + hash(vUp.xy) * 6.0 + r * 4.0 * (hash(vUp.yz) - 0.5)));
        float line = 1.0 - smoothstep(0.0, 0.08 + 0.05 * r, spokes);
        c = vec4(0.05, 0.035, 0.02, line * (1.0 - smoothstep(0.75, 1.0, r)) * 0.95);
      } else if (kind < 24.5) {
        // Sky Spear scorch: black blot, an ember rim.
        float n = vnoise(vLocal * 7.0 + vUp.xy * 31.0);
        float rim = smoothstep(0.45, 0.7, r) * (1.0 - smoothstep(0.75, 0.95, r));
        c = vec4(mix(vec3(0.03, 0.02, 0.02), vec3(1.0, 0.45, 0.1) * 1.5, rim * (0.5 + 0.5 * n)), (1.0 - smoothstep(0.75, 1.0, r)) * 0.9);
      } else {
        // Ward runes: a ring of turning marks.
        float a = atan(vLocal.y, vLocal.x) + uTime * 0.25;
        float marks = step(0.55, fract(a * 2.546)) * step(fract(a * 2.546), 0.8);
        float band = smoothstep(0.78, 0.84, r) * (1.0 - smoothstep(0.94, 0.99, r));
        c = vec4(0.6, 1.0, 0.95, max(band * marks, band * 0.25) * 0.9 + (1.0 - r) * 0.05);
      }
    } else if (kind > 15.5) {
      float r = length(vLocal);
      if (r > 1.0) discard;
      if (kind < 16.5) {
        // Scorch: a ragged dark blot.
        float n = hash(floor(vLocal * 6.0));
        float edge = 0.7 + 0.25 * n;
        c = vec4(0.05, 0.035, 0.02, (1.0 - smoothstep(edge - 0.35, edge, r)) * 0.75);
      } else if (kind < 17.5) {
        c = vec4(1.0, 0.55, 0.18, pow(1.0 - r, 1.8) * 0.8);
      } else if (kind < 18.5) {
        float band = smoothstep(0.8, 0.88, r) * (1.0 - smoothstep(0.93, 1.0, r));
        c = vec4(1.0, 0.85, 0.4, band * 0.9 + (1.0 - r) * 0.06);
      } else {
        c = vec4(0.62, 0.3, 1.0, pow(1.0 - r, 1.4) * 0.8);
      }
    } else if (kind > 11.5) {
      // Tribe marker: a soft disc (an ellipse in perspective) with a brighter rim.
      float r = length(vLocal);
      if (r > 1.0) discard;
      float t = kind - 12.0;
      vec3 col = t < 0.5 ? uTribe0 : t < 1.5 ? uTribe1 : t < 2.5 ? uTribe2 : uTribe3;
      float fill = (1.0 - smoothstep(0.25, 1.0, r)) * 0.55;
      float rim = smoothstep(0.72, 0.82, r) * (1.0 - smoothstep(0.9, 1.0, r)) * 0.5;
      c = vec4(col * ${TRIBE_MARKER_GAIN.toFixed(2)}, max(fill, rim));
    } else if (kind > 3.5 && kind < 4.5) {
      // Stage 10: a building plot: scuffed chalky ground with a dashed chalk outline.
      vec2 q = abs(vLocal);
      float m = max(q.x, q.y);
      if (m > 1.0) discard;
      float n = vnoise(vLocal * 7.0 + vUp.xy * 40.0) * 0.6 + vnoise(vLocal * 19.0 + vUp.yz * 23.0) * 0.4;
      float plotFill = (0.34 + 0.3 * n) * (1.0 - smoothstep(0.82, 0.97, m));
      float line = smoothstep(0.86, 0.9, m) * (1.0 - smoothstep(0.95, 0.99, m));
      float along = q.x > q.y ? vLocal.y : vLocal.x * vAspect;
      float dash = step(0.35, fract(along * 3.0));
      vec3 chalk = mix(vec3(0.72, 0.66, 0.55), vec3(0.88, 0.84, 0.74), n);
      c = vec4(mix(chalk, vec3(0.98, 0.96, 0.9), line * dash), max(plotFill, line * dash * 0.95));
    } else if (kind > 6.5 && kind < 7.5) {
      // Door arrow: a chevron pointing along +x, with a short shaft.
      vec2 q = vLocal;
      float head = step(abs(q.y), (0.95 - q.x) * 0.9) * step(0.25, q.x) * step(q.x, 0.95);
      float shaft = step(abs(q.y), 0.17) * step(-0.75, q.x) * step(q.x, 0.3);
      float a = max(head, shaft);
      if (a < 0.5) discard;
      c = vec4(1.0, 0.92, 0.55, 0.95);
    } else if (kind > 7.5 && kind < 8.5) {
      float r = length(vLocal);
      if (r > 1.0) discard;
      float band = smoothstep(0.72, 0.86, r) * (1.0 - smoothstep(0.9, 1.0, r));
      c = vec4(mix(vec3(0.5, 1.0, 1.0), vec3(0.2, 0.85, 0.95), r), band);
    } else if (kind > 8.5 && kind < 9.5) {
      float r = length(vLocal);
      if (r > 1.0) discard;
      c = vec4(0.45, 1.0, 0.98, pow(1.0 - r, 1.6) * 0.85);
    } else if (kind > 9.5 && kind < 10.5) {
      float r = length(vLocal);
      if (r > 1.0) discard;
      float band = smoothstep(0.86, 0.92, r) * (1.0 - smoothstep(0.96, 1.0, r));
      c = vec4(0.55, 1.0, 0.95, band * 0.9);
    } else {
      float r = length(vLocal);
      if (r > 1.0) discard;
      if (kind > 4.5) {
        // Contact shadow: darkest right at the base.
        c = vec4(0.03, 0.025, 0.02, (1.0 - smoothstep(0.3, 1.0, r)) * 0.6);
      } else if (kind < 0.5) {
        c = vec4(0.02, 0.03, 0.02, (1.0 - smoothstep(0.35, 1.0, r)) * 0.42);
      } else if (kind > 10.5) {
        // Enemy: a dashed red ring with an inner glow.
        float band = smoothstep(0.62, 0.7, r) * (1.0 - smoothstep(0.88, 0.96, r));
        float dash = step(0.35, fract(atan(vLocal.y, vLocal.x) * 1.9099));
        c = vec4(1.0, 0.16, 0.1, max(band * dash, (1.0 - smoothstep(0.0, 0.7, r)) * 0.18));
      } else if (kind < 1.5) {
        // Selected: a ring in the player's tribe colour (red; stage 6).
        float band = smoothstep(0.66, 0.74, r) * (1.0 - smoothstep(0.9, 0.98, r));
        c = vec4(1.0, 0.42, 0.3, band * 0.95);
      } else if (kind < 2.5) {
        float band = smoothstep(0.7, 0.78, r) * (1.0 - smoothstep(0.9, 0.98, r));
        c = vec4(1.0, 1.0, 1.0, band * 0.6);
      } else {
        float band = smoothstep(0.62, 0.72, r) * (1.0 - smoothstep(0.86, 0.96, r));
        float dot = 1.0 - smoothstep(0.12, 0.2, r);
        c = vec4(0.55, 1.0, 0.55, max(band, dot) * 0.95);
      }
    }
    // Stage 11: ground marks that are earth or paint (shadows, plots, scorch,
    // mud, rock, cracks, foundations) take the light, so they darken at night;
    // ones that glow (rings, tribe markers, lava, runes) glow brighter at night.
    float nt = nightness(vUp);
    bool lit = kind < 0.5 || (kind > 3.5 && kind < 5.5) || (kind > 15.5 && kind < 16.5) || (kind > 19.5 && kind < 20.5)
      || (kind > 21.5 && kind < 24.5) || (kind > 25.5 && kind < 31.5) || kind > 35.5; // 11f(R): the prayer path takes the light
    if (lit) {
      c.rgb *= mix(min(shade(vec3(1.0), vN, vUp), vec3(1.0)), vec3(1.0), daylight(vUp) * 0.85);
    } else {
      // They keep their own light, but against the dark ground full strength
      // reads as solid paint: tone the fill down and let the edges glow softly.
      bool marker = kind > 11.5 && kind < 15.5;
      float keep = mix(0.62 + 0.2 * uNightLift, 1.0, 1.0 - nt);
      c.rgb *= keep * (1.0 + nt * 0.25);
      if (marker) c.a *= mix(0.55, 1.0, 1.0 - nt);
    }
    c.a *= vKind.y;
    if (c.a < 0.01) discard;
    gl_FragColor = c;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export class DecalBatch extends Batch {
  constructor() {
    const material = new THREE.ShaderMaterial({
      uniforms: {
        ...lighting,
        uTribe0: { value: srgb(...TRIBE_RGB[0]!) },
        uTribe1: { value: srgb(...TRIBE_RGB[1]!) },
        uTribe2: { value: srgb(...TRIBE_RGB[2]!) },
        uTribe3: { value: srgb(...TRIBE_RGB[3]!) },
      },
      vertexShader: decalVertex,
      fragmentShader: decalFragment,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    super(material, { iPos: 4, iKind: 2, iNormal: 3, iAxis: 4 }, [-1, -1, 1, -1, 1, 1, -1, 1], 512);
    // On the ground, under the sprites (which are drawn after them, sorted).
    this.mesh.renderOrder = 1.6;
  }

  /**
   * Adds a decal; `normal` tilts it to lie along sloped ground. `axis` turns
   * its local x that way, and `aspect` stretches it along x (a long pad).
   */
  add(pos: THREE.Vector3, radius: number, kind: number, alpha = 1, normal?: THREE.Vector3, axis?: THREE.Vector3, aspect = 1): void {
    const k = this.reserve();
    const p = this.attr('iPos'), m = this.attr('iKind'), nm = this.attr('iNormal'), ax = this.attr('iAxis');
    if (axis) { ax[k * 4] = axis.x; ax[k * 4 + 1] = axis.y; ax[k * 4 + 2] = axis.z; }
    else { ax[k * 4] = 0; ax[k * 4 + 1] = 0; ax[k * 4 + 2] = 0; }
    ax[k * 4 + 3] = aspect;
    p[k * 4] = pos.x; p[k * 4 + 1] = pos.y; p[k * 4 + 2] = pos.z; p[k * 4 + 3] = radius;
    m[k * 2] = kind; m[k * 2 + 1] = alpha;
    if (normal) { nm[k * 3] = normal.x; nm[k * 3 + 1] = normal.y; nm[k * 3 + 2] = normal.z; }
    else { nm[k * 3] = 0; nm[k * 3 + 1] = 0; nm[k * 3 + 2] = 0; }
  }
}
