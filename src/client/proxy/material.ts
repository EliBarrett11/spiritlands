// Stage 11c (Shapes): the proxies' material.
//
// Each proxy face shows its picture through the UVs geometry.ts gave it
// (front, back or, for flat tops, whichever side the camera is on). Light:
// the picture keeps the flat sprite's look, half lit like the ground it
// stands on (as the sprite is) and half by its own face (the sun's angle on
// it, the sun's shadow map, bump from the relief map): picture ×
// mix(ground light, face light, BUILDING_LIGHT_MIX). The night stays the
// stage 11 night: the moon, the effects' light pools, the night grade. A
// burning building chars from the bottom up with embers and, past charcoal,
// breaks up, as the flat picture does. The glow mask (living layers) lights
// doorways and charms from dusk.

import * as THREE from 'three';
import { COMMON, lighting } from '../shaders';
import { TRIBE_RGB } from '../spriteBatch';

/** How much of a shape's light comes from its own faces (0: lit flat like the sprite, 1: fully by its faces). */
export const BUILDING_LIGHT_MIX = 0.5;
/** Bump strength from the relief map (raw-pixel heights to normal tilt). */
export const BUMP_STRENGTH = 1.0;
/** Glow mask brightness at full night. */
export const GLOW_STRENGTH = 1.3;

const srgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);

/** Living layers: the most a cloth piece's bottom edge swings, in frame pixels. */
export const CLOTH_SWAY_PX = 2.5;
/** The most cloth pieces a building has (the War Lodge has five). */
export const MAX_CLOTH = 6;

/**
 * The light falling on a surface (shadeFull's, without the albedo): sun,
 * moon, hemisphere ambient and a spell's flash. Stage 11d: the relief
 * units light with it too (relief/unitBatch.ts).
 */
export const LIGHT_ON_GLSL = /* glsl */ `
  vec3 lightOn(vec3 n, vec3 up, float sunShadow) {
    float day = daylight(up);
    float ndl = dot(n, uSunDir);
    float diff = max(ndl, 0.0);
    float wrap = max((ndl + 0.25) / 1.25, 0.0) * 0.2;
    float fl = uFlash * (1.0 - smoothstep(0.0, uFlashRadius, length(up - uFlashDir)));
    return ambientLight(n, up) + sunLight(up) * (diff * 1.05 + wrap) * day * sunShadow + moonLight(n, up) + vec3(0.35, 1.0, 0.95) * fl;
  }`;

const vertex = /* glsl */ `
  attribute vec2 uvB;
  attribute float aTex;
  attribute vec4 iTint;   // tribe colour (linear), tribe on (1) or off (0)
  attribute vec4 iFx;     // highlight, opacity, char (0..1, past 1 the ruin breaks up), grey (remembered)
  attribute vec4 iGround; // ground normal under the building, top of the proxy (local y)
  uniform vec3 uCamUp;
  varying vec2 vUv;
  varying vec2 vUvB;
  varying float vTex;
  varying float vSide;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec3 vGroundN;
  varying vec3 vFacing;
  varying vec4 vTint;
  varying vec4 vFx;
  varying float vHeight;
  void main() {
    mat4 m = modelMatrix * instanceMatrix;
    vec4 wp = m * vec4(position, 1.0);
    vWorld = wp.xyz;
    vNormalW = normalize(mat3(m) * normal);
    vec3 fwd = normalize((m * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
    vSide = dot(fwd, cameraPosition - wp.xyz);
    vec3 up = normalize(wp.xyz);
    vec3 away = uCamUp - up * dot(uCamUp, up);
    float al = length(away);
    vFacing = al > 1e-3 ? -away / al : fwd;
    vGroundN = dot(iGround.xyz, iGround.xyz) > 0.25 ? normalize(iGround.xyz) : up;
    vUv = uv;
    vUvB = uvB;
    vTex = aTex;
    vTint = iTint;
    vFx = iFx;
    vHeight = clamp(position.y / max(1.0, iGround.w), 0.0, 1.0);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

const fragment = /* glsl */ `
  ${COMMON}
  uniform sampler2D uAtlas;
  uniform vec4 uFrontRect;   // the front frame in the atlas: u0 v0 u1 v1
  uniform vec2 uAtlasSize;
  uniform sampler2D uHoled;  // the front with its cloth cut out (living layers)
  uniform float uUseHoled;
  uniform sampler2D uCloth;  // the cloth pieces where they hang, frame-sized
  uniform vec4 uClothRect[${MAX_CLOTH}]; // each piece: u0, v top, u1, v bottom (frame uv); unused: zero
  uniform float uClothCount;
  uniform sampler2D uBack;
  uniform vec2 uBackSize;
  uniform float uBackTribe;  // the back picture carries the tribe key (1), or is the raw painting (0)
  uniform sampler2D uRelief0;
  uniform sampler2D uRelief1;
  uniform float uBump;       // world units per unit of relief (0 off)
  uniform sampler2D uGlow0;
  uniform sampler2D uGlow1;
  uniform float uGlow;       // 0 off
  uniform float uTribeKey;
  uniform float uLightMix;
  uniform vec2 uFrameSize;   // the front frame's pixels
  uniform float uUnlit;      // debug: the picture as painted (no light, no tribe colour)
  varying vec2 vUv;
  varying vec2 vUvB;
  varying float vTex;
  varying float vSide;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec3 vGroundN;
  varying vec3 vFacing;
  varying vec4 vTint;
  varying vec4 vFx;
  varying float vHeight;
  float vnoise2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash13(vec3(i, 11.0)), b = hash13(vec3(i + vec2(1.0, 0.0), 11.0));
    float c = hash13(vec3(i + vec2(0.0, 1.0), 11.0)), d = hash13(vec3(i + vec2(1.0, 1.0), 11.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
  float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
  ${LIGHT_ON_GLSL}
  void main() {
    // Which picture: front (0), back (1), or a flat top's by the camera's side (2).
    bool dual = vTex > 1.5;
    bool back = vTex > 0.5 && (!dual || vSide < 0.0);
    vec2 uv = dual && back ? vUvB : vUv;
    vec4 c;
    vec2 texPx;
    if (back) {
      vec2 h = 0.5 / uBackSize;
      c = texture2D(uBack, clamp(uv, h, 1.0 - h));
      texPx = uv * uBackSize;
    } else {
      vec2 h = 0.5 / uAtlasSize;
      vec2 a = clamp(mix(uFrontRect.xy, uFrontRect.zw, uv), uFrontRect.xy + h, uFrontRect.zw - h);
      vec2 hf = 0.5 / uFrameSize;
      c = uUseHoled > 0.5 ? texture2D(uHoled, clamp(uv, hf, 1.0 - hf)) : texture2D(uAtlas, a);
      texPx = uv * uFrameSize;
      // Living layers: each cloth piece hangs from its top edge and sways in the wind.
      if (uUseHoled > 0.5) {
        for (int i = 0; i < ${MAX_CLOTH}; i++) {
          if (float(i) >= uClothCount) break;
          vec4 r = uClothRect[i];
          float hang = clamp((r.y - uv.y) / max(r.y - r.w, 1e-4), 0.0, 1.0);
          float fi = float(i);
          float gust = 0.6 + 0.4 * sin(uTime * 0.37 + fi * 2.3);
          float sway = (sin(uTime * 2.1 + fi * 1.7 + hang * 2.6) + 0.35 * sin(uTime * 5.3 + fi * 0.9 + hang * 6.0))
            * pow(hang, 1.4) * gust * ${CLOTH_SWAY_PX.toFixed(2)} / uFrameSize.x;
          vec2 q = vec2(uv.x - sway, uv.y + abs(sway) * 0.15);
          if (q.x < r.x || q.x > r.z || q.y > r.y || q.y < r.w) continue;
          vec4 cl = texture2D(uCloth, clamp(q, hf, 1.0 - hf));
          if (cl.a > 0.5) c = cl;
        }
      }
    }
    if (c.a < 0.5) discard;
    #ifdef DEPTH_ONLY
      gl_FragColor = vec4(1.0);
      return;
    #else
    if (uUnlit > 0.5) {
      gl_FragColor = vec4(c.rgb, 1.0);
      #include <colorspace_fragment>
      return;
    }
    // Stage 9b look, ported: past charcoal the ruin breaks up, holes eating in from the top.
    float holes = max(vFx.z - 1.0, 0.0);
    float scorch = 0.0;
    if (holes > 0.001) {
      float n = vnoise2(texPx / 26.0) * 0.65 + vnoise2(texPx / 9.0) * 0.35;
      float th = holes * (0.3 + 0.55 * vHeight);
      if (n < th) discard;
      scorch = 1.0 - smoothstep(th, th + 0.09, n);
    }
    if (vFx.y < 0.999 && bayer4(gl_FragCoord.xy) + 1.0 / 32.0 > vFx.y) discard;
    // Tribe colour: marked pixels are (r, 0, 0); r is the brightness.
    if (vTint.w > 0.5 && (!back || uBackTribe > 0.5) && c.g < 0.0005 && c.b < 0.0005 && c.r > 0.0) c.rgb = vTint.rgb * (c.r / uTribeKey);
    vec3 rgb = c.rgb;
    float ember = 0.0;
    if (vFx.z > 0.001) {
      float lum = dot(rgb, vec3(0.3, 0.55, 0.15));
      float reach = clamp(vFx.z * 1.6 - vHeight * 0.6, 0.0, 1.0);
      rgb = mix(rgb, vec3(0.05, 0.04, 0.035) + lum * vec3(0.16, 0.12, 0.1), reach);
      float hh = hash13(vec3(floor(texPx / 3.0), 7.0));
      float flick = 0.5 + 0.5 * sin(uTime * (6.0 + hh * 9.0) + hh * 40.0);
      ember = step(0.94, hh) * reach * flick * smoothstep(0.1, 0.5, vFx.z) * step(lum, 0.45);
      rgb = mix(rgb, vec3(dot(rgb, vec3(0.3, 0.55, 0.15))), min(1.0, vFx.z) * 0.6);
      rgb = mix(rgb, vec3(0.02, 0.015, 0.01), scorch);
      ember = max(ember, scorch * step(0.55, hh) * flick * (1.0 - holes * 0.7));
    }
    vec3 up = normalize(vWorld);
    vec3 n = normalize(vNormalW);
    if (!gl_FrontFacing) n = -n;
    // Bump: the relief map's slope tilts the normal (derivatives in screen space).
    if (uBump > 0.0) {
      float hgt = (back ? texture2D(uRelief1, uv).r : texture2D(uRelief0, uv).r) - 0.5;
      vec3 dpx = dFdx(vWorld), dpy = dFdy(vWorld);
      float dhx = dFdx(hgt), dhy = dFdy(hgt);
      vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
      float det = dot(dpx, r1);
      // uBump: world units per unit of relief (the relief amplitude, times the bump strength).
      vec3 grad = sign(det) * (dhx * r1 + dhy * r2) * uBump * 2.0;
      n = normalize(abs(det) * n - grad);
    }
    float sh = cloudShadow(vWorld) * sunShadowMap(vWorld, n);
    vec3 lg = lightOn(normalize(vGroundN * 0.8 + vFacing * 0.2), up, sh);
    vec3 lf = lightOn(n, up, sh);
    vec3 lit = nightGrade(rgb, up) * mix(lg, lf, uLightMix);
    lit += rgb * fxPointLights(vWorld, n);
    // Living layers: the glow mask lights doorways and charms from dusk, with a flicker.
    if (uGlow > 0.0) {
      vec3 gm = back ? texture2D(uGlow1, uv).rgb : texture2D(uGlow0, uv).rgb;
      float dusk = 1.0 - smoothstep(-0.12, 0.28, dot(up, uSunDir));
      float seed = hash13(floor(vWorld * 3.0));
      float flick = 0.86 + 0.14 * sin(uTime * 7.3 + seed * 30.0) * sin(uTime * 3.1 + seed * 11.0);
      lit += gm * dusk * flick * uGlow * ${GLOW_STRENGTH.toFixed(2)};
    }
    float hl = vFx.x;
    lit = mix(lit, vec3(1.0, 0.97, 0.85), hl * 0.3) + hl * 0.05;
    lit += vec3(2.4, 0.9, 0.25) * ember;
    // Remembered in the fog: darkened and grey.
    if (vFx.w > 0.0) lit = mix(lit, vec3(dot(lit, vec3(0.3, 0.55, 0.15))) * 0.5 + vec3(0.0, 0.004, 0.018), vFx.w);
    lit = haze(lit, vWorld);
    gl_FragColor = vec4(lit, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #endif
  }`;

const BLANK = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
BLANK.needsUpdate = true;
const BLACK = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
BLACK.needsUpdate = true;

export interface ProxyMaterialInput {
  atlas: THREE.Texture;
  frontRect: [number, number, number, number];
  atlasSize: [number, number];
  frameSize: [number, number];
  back?: THREE.Texture | null;
  backSize?: [number, number];
  backTribe?: boolean;
  relief?: [THREE.Texture | null, THREE.Texture | null];
  glow?: [THREE.Texture | null, THREE.Texture | null];
  holed?: THREE.Texture | null;
  cloth?: THREE.Texture | null;
  /** The cloth pieces' frame pixels (from the top-left). */
  clothRects?: [number, number, number, number][];
}

function clothRects(o: ProxyMaterialInput): THREE.Vector4[] {
  const [w, h] = o.frameSize;
  const out: THREE.Vector4[] = [];
  for (let i = 0; i < MAX_CLOTH; i++) {
    const r = o.clothRects?.[i];
    out.push(r ? new THREE.Vector4(r[0] / w, 1 - r[1] / h, r[2] / w, 1 - r[3] / h) : new THREE.Vector4());
  }
  return out;
}

/** The colour (linear) the tribe key turns into, per tribe. */
export const TRIBE_LINEAR = TRIBE_RGB.map(([r, g, b]) => srgb(r, g, b));

export function createProxyMaterial(o: ProxyMaterialInput, depthOnly = false): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...lighting,
      uAtlas: { value: o.atlas },
      uFrontRect: { value: new THREE.Vector4(...o.frontRect) },
      uAtlasSize: { value: new THREE.Vector2(...o.atlasSize) },
      uFrameSize: { value: new THREE.Vector2(...o.frameSize) },
      uHoled: { value: o.holed ?? BLANK },
      uUseHoled: { value: 0 },
      uCloth: { value: o.cloth ?? BLANK },
      uClothRect: { value: clothRects(o) },
      uClothCount: { value: Math.min(MAX_CLOTH, o.clothRects?.length ?? 0) },
      uBack: { value: o.back ?? BLANK },
      uBackSize: { value: new THREE.Vector2(...(o.backSize ?? [1, 1])) },
      uBackTribe: { value: o.backTribe === false ? 0 : 1 },
      uRelief0: { value: o.relief?.[0] ?? BLANK },
      uRelief1: { value: o.relief?.[1] ?? BLANK },
      uBump: { value: 0 },
      uGlow0: { value: o.glow?.[0] ?? BLACK },
      uGlow1: { value: o.glow?.[1] ?? BLACK },
      uGlow: { value: 0 },
      uTribeKey: { value: srgb(214, 0, 0).r },
      uLightMix: { value: BUILDING_LIGHT_MIX },
      uUnlit: { value: 0 },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
    },
    vertexShader: vertex,
    fragmentShader: fragment,
    defines: depthOnly ? { DEPTH_ONLY: 1 } : {},
    side: depthOnly ? THREE.DoubleSide : THREE.FrontSide,
  });
  return mat;
}
