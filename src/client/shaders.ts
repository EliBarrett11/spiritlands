// Custom shaders: terrain (7 textures, triplanar, bombed and blended by
// height, slope and moisture), water, clouds, atmosphere, and the shared
// lighting (warm sun, hemisphere sky light, aerial haze).

import * as THREE from 'three';
import { PLANET_RADIUS, HEIGHT_SCALE } from './planetMesh';
import { fogUniforms, FOG_VERTEX, FOG_FRAGMENT } from './fogView';
import { marksUniforms, MARKS_FRAGMENT } from './groundMarks'; // stage 14a: land borders and trodden paths
// Stage 11 fx: dynamic point lights from effects (fx/lights.ts).
import { FX_LIGHT_UNIFORMS, FX_LIGHTS_GLSL } from './fx/lights';

/** Shared lighting uniforms, updated once per frame. */
export const lighting = {
  uSunDir: { value: new THREE.Vector3(1, 0, 0) },
  uSunColor: { value: new THREE.Color(1.0, 0.93, 0.8) },
  /** Sky light from above (hemisphere ambient), and the bounce from the ground below. */
  uAmbient: { value: new THREE.Color(0.3, 0.38, 0.52) },
  uGroundAmbient: { value: new THREE.Color(0.2, 0.17, 0.12) },
  uNightAmbient: { value: new THREE.Color(0.05, 0.07, 0.15) },
  /**
   * Stage 11: the moon, on the far side from the sun: a cool, soft
   * blue-silver light that gives the night side shape. Its strength and the
   * night ambient follow the "Night brightness" setting (setNightBrightness).
   */
  uMoonDir: { value: new THREE.Vector3(-1, 0, 0) },
  uMoonColor: { value: new THREE.Color(0.3, 0.38, 0.6) },
  /** 0 (dark) .. 1 (bright): how readable the night is (rim light, marker glow, desaturation). */
  uNightLift: { value: 0.5 },
  uAtmoColor: { value: new THREE.Color(0.38, 0.62, 1.0) },
  uTime: { value: 0 },
  /** A spell's light pulse: where on the planet (unit direction), how bright (0 off) and how wide (chord). */
  uFlashDir: { value: new THREE.Vector3(1, 0, 0) },
  uFlash: { value: 0 },
  uFlashRadius: { value: 0.05 },
  /** Cloud shadows on the land (High quality): 0 off, 1 on. */
  uClouds: { value: 1 },
  /** Aerial haze per world unit of air between the camera and a point. */
  uHaze: { value: 0.0055 },
  /** Stage 11 fx: the effects' point lights (fx/lights.ts). */
  ...FX_LIGHT_UNIFORMS,
  /**
   * Stage 11c: the sun's shadow map (sunShadow.ts): the Shapes buildings seen
   * from the sun, round the camera's view. World to map [0, 1]^3, on (1) or
   * off (0), and texel size and depth bias.
   */
  uShadowMap: { value: null as THREE.Texture | null },
  uShadowMatrix: { value: new THREE.Matrix4() },
  uShadowOn: { value: 0 },
  uShadowParams: { value: new THREE.Vector4(1 / 2048, 0.002, 0.03, 0) },
};

/** Night ambient at "dark" and at "bright" (Night brightness 0 and 1). */
const NIGHT_DARK = new THREE.Color(0.035, 0.05, 0.11);
const NIGHT_BRIGHT = new THREE.Color(0.15, 0.19, 0.33);
/** Moonlight at "dark" and at "bright". */
const MOON_DARK = new THREE.Color(0.12, 0.15, 0.26);
const MOON_BRIGHT = new THREE.Color(0.42, 0.5, 0.74);
/** The "Night brightness" default: the middle of the slider. */
export const NIGHT_BRIGHTNESS_DEFAULT = 0.5;

/**
 * Stage 11: sets how readable the night is, 0 (dark) .. 1 (bright): the
 * night ambient, the moonlight, the rim light on sprites and the glow of
 * tribe markers. The default (0.5) keeps night clearly night.
 */
export function setNightBrightness(v: number): void {
  const k = Math.min(1, Math.max(0, v));
  lighting.uNightLift.value = k;
  lighting.uNightAmbient.value.copy(NIGHT_DARK).lerp(NIGHT_BRIGHT, k);
  lighting.uMoonColor.value.copy(MOON_DARK).lerp(MOON_BRIGHT, k);
}
setNightBrightness(NIGHT_BRIGHTNESS_DEFAULT);

/**
 * The moon's direction for a sun direction: opposite the sun, tilted a
 * little off the line so night light comes in at a slant (shape, not flat).
 */
export function moonDirection(sun: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  out.copy(sun).negate();
  // Tilt toward the planet's axis-ish direction for a slanted light.
  out.y += 0.45;
  out.x += 0.15 * sun.z;
  out.z -= 0.15 * sun.x;
  return out.normalize();
}

/** Radius of the air shell used for haze (and drawn by the atmosphere). */
export const AIR_RADIUS = PLANET_RADIUS * 1.14;
/** Height of the cloud layer above sea level. */
export const CLOUD_RADIUS = PLANET_RADIUS * 1.075;

/** Lighting helpers shared by every lit shader (terrain, water, sprites, decals). */
export const COMMON = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uAmbient;
  uniform vec3 uGroundAmbient;
  uniform vec3 uNightAmbient;
  uniform vec3 uMoonDir;
  uniform vec3 uMoonColor;
  uniform float uNightLift;
  uniform vec3 uAtmoColor;
  uniform float uTime;
  uniform vec3 uFlashDir;
  uniform float uFlash;
  uniform float uFlashRadius;
  uniform float uClouds;
  uniform float uHaze;
  uniform sampler2D uShadowMap;
  uniform mat4 uShadowMatrix;
  uniform float uShadowOn;
  uniform vec4 uShadowParams; // texel, depth bias, normal offset (world), -

  float hash13(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  float vnoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash13(i), hash13(i + vec3(1,0,0)), f.x), mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), f.x), mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), f.x), f.y),
      f.z);
  }
  float fbm3(vec3 p) {
    return vnoise(p) * 0.55 + vnoise(p * 2.03 + 7.1) * 0.3 + vnoise(p * 4.1 + 3.7) * 0.15;
  }
  // Day/night: how much sunlight reaches a point with this surface "up" vector.
  float daylight(vec3 up) {
    return smoothstep(-0.18, 0.25, dot(up, uSunDir));
  }
  // Cloud cover over a direction (0 clear .. 1 thick), drifting slowly.
  float cloudCover(vec3 dir) {
    vec3 q = dir * 5.0;
    float a = uTime * 0.012;
    q = vec3(q.x * cos(a) - q.z * sin(a), q.y, q.x * sin(a) + q.z * cos(a));
    float c = fbm3(q + vec3(0.0, uTime * 0.01, 0.0));
    return smoothstep(0.5, 0.72, c);
  }
  // Soft shadow of the cloud layer on the ground: look up toward the sun.
  float cloudShadow(vec3 p) {
    if (uClouds < 0.5) return 1.0;
    vec3 d = normalize(p + uSunDir * ${(PLANET_RADIUS * 0.075).toFixed(2)});
    return 1.0 - 0.42 * cloudCover(d);
  }
  // Stage 11c: the sun's shadow map (the Shapes buildings): 1 lit .. 0 in
  // shadow, softened over a few texels and faded out at the map's edge.
  float sunShadowMap(vec3 p, vec3 n) {
    if (uShadowOn < 0.5) return 1.0;
    vec4 c = uShadowMatrix * vec4(p + n * uShadowParams.z, 1.0);
    vec3 s = c.xyz / c.w;
    if (s.x <= 0.0 || s.x >= 1.0 || s.y <= 0.0 || s.y >= 1.0 || s.z >= 1.0) return 1.0;
    float t = uShadowParams.x;
    float z = s.z - uShadowParams.y;
    float lit = 0.0;
    lit += step(z, texture2D(uShadowMap, s.xy + vec2(-0.5, -0.5) * t).r);
    lit += step(z, texture2D(uShadowMap, s.xy + vec2(0.5, -0.5) * t).r);
    lit += step(z, texture2D(uShadowMap, s.xy + vec2(-0.5, 0.5) * t).r);
    lit += step(z, texture2D(uShadowMap, s.xy + vec2(0.5, 0.5) * t).r);
    lit += step(z, texture2D(uShadowMap, s.xy + vec2(1.5, 0.2) * t).r);
    lit += step(z, texture2D(uShadowMap, s.xy + vec2(-1.5, -0.2) * t).r);
    lit += step(z, texture2D(uShadowMap, s.xy + vec2(0.2, 1.5) * t).r);
    lit += step(z, texture2D(uShadowMap, s.xy + vec2(-0.2, -1.5) * t).r);
    float edge = smoothstep(0.0, 0.06, min(min(s.x, 1.0 - s.x), min(s.y, 1.0 - s.y)));
    return mix(1.0, lit / 8.0, edge);
  }
  // Sunlight colour: warm, golden near the day-night edge.
  vec3 sunLight(vec3 up) {
    float low = 1.0 - smoothstep(0.0, 0.45, dot(up, uSunDir));
    return mix(uSunColor, vec3(1.0, 0.56, 0.26), low * low * 0.9 + low * 0.1);
  }
  // Hemisphere ambient: cool sky from above, warm bounce from below; dark blue at night.
  vec3 ambientLight(vec3 n, vec3 up) {
    float day = daylight(up);
    float hemi = dot(n, up) * 0.5 + 0.5;
    vec3 sky = mix(uNightAmbient, uAmbient, day);
    vec3 ground = mix(uNightAmbient * 0.6, uGroundAmbient, day);
    return mix(ground, sky, hemi);
  }
  // Stage 11: how much it is night here (0 day .. 1 full night).
  float nightness(vec3 up) {
    return 1.0 - smoothstep(-0.3, 0.12, dot(up, uSunDir));
  }
  // Moonlight: soft and cool, from the moon's side; strongest deep in the night.
  vec3 moonLight(vec3 n, vec3 up) {
    float ndm = dot(n, uMoonDir);
    float above = smoothstep(-0.25, 0.35, dot(up, uMoonDir));
    return uMoonColor * (max(ndm, 0.0) * 0.85 + max((ndm + 0.4) / 1.4, 0.0) * 0.3) * above * nightness(up);
  }
  // Night colour: lower saturation, shifted toward blue, so night reads as night however bright.
  vec3 nightGrade(vec3 albedo, vec3 up) {
    float nt = nightness(up);
    float lum = dot(albedo, vec3(0.3, 0.55, 0.15));
    return mix(albedo, lum * vec3(0.78, 0.92, 1.2), nt * 0.45);
  }
  vec3 shadeFull(vec3 albedo, vec3 n, vec3 up, float ao, float sunShadow) {
    float day = daylight(up);
    float ndl = dot(n, uSunDir);
    float diff = max(ndl, 0.0);
    // Soft wrap so the terminator isn't a hard line.
    float wrap = max((ndl + 0.25) / 1.25, 0.0) * 0.2;
    // A spell's cyan light pulse, falling off with distance on the planet.
    float fl = uFlash * (1.0 - smoothstep(0.0, uFlashRadius, length(up - uFlashDir)));
    vec3 light = ambientLight(n, up) * ao + sunLight(up) * (diff * 1.05 + wrap) * day * sunShadow + moonLight(n, up) * mix(1.0, ao, 0.5);
    return nightGrade(albedo, up) * (light + vec3(0.35, 1.0, 0.95) * fl);
  }
  vec3 shade(vec3 albedo, vec3 n, vec3 up) {
    return shadeFull(albedo, n, up, 1.0, 1.0);
  }
  // Aerial haze: the light scattered by the air between the camera and a
  // point, so distant land fades toward the sky colour, strongest at the horizon.
  vec3 haze(vec3 col, vec3 p) {
    vec3 ro = cameraPosition;
    vec3 rv = p - ro;
    float L = length(rv);
    vec3 rd = rv / L;
    float b = dot(ro, rd);
    float c = dot(ro, ro) - ${(AIR_RADIUS * AIR_RADIUS).toFixed(1)};
    float t0 = 0.0;
    if (c > 0.0) {
      float disc = b * b - c;
      t0 = disc > 0.0 ? -b - sqrt(disc) : L;
    }
    float path = max(0.0, L - max(t0, 0.0));
    float f = 1.0 - exp(-path * uHaze);
    vec3 up = normalize(p);
    float day = daylight(up);
    float sunset = (1.0 - smoothstep(0.0, 0.4, abs(dot(up, uSunDir) - 0.05))) * day;
    vec3 air = mix(uAtmoColor * 0.75, vec3(1.0, 0.62, 0.38), sunset * 0.55) * (0.06 + 0.8 * day);
    // Light scattered toward the camera when it looks toward the sun.
    air += vec3(1.0, 0.85, 0.65) * pow(max(dot(rd, uSunDir), 0.0), 8.0) * 0.35 * day;
    return mix(col, air, f * 0.85);
  }
  // Stage 11 fx: fxPointLights(p, n), the effects' dynamic lights (fx/lights.ts).
  ${FX_LIGHTS_GLSL}
`;

const terrainVertex = /* glsl */ `
  ${FOG_VERTEX}
  attribute float ao;
  varying vec3 vPos;
  varying vec3 vNormal;
  varying float vAO;
  void main() {
    vPos = position;
    vNormal = normal;
    vAO = ao;
    vFogUV = fogUV;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const terrainFragment = /* glsl */ `
  ${COMMON}
  ${FOG_FRAGMENT}
  uniform sampler2D tSand;
  uniform sampler2D tGrass;
  uniform sampler2D tGrassDry;
  uniform sampler2D tEarth;
  uniform sampler2D tRock;
  uniform sampler2D tRockMoss;
  uniform sampler2D tSnow;
  uniform float uTexScale;
  uniform float uRadius;
  uniform float uHeightScale;
  uniform float uSnowLine;
  uniform float uBump;
  varying vec3 vPos;
  varying vec3 vNormal;
  varying float vAO;

  // Texture bombing: two lookups at offsets that change smoothly across the
  // land (a different offset per "cell" of a slow noise), blended, so a tile
  // never repeats visibly. Derivatives come from the unshifted coordinates,
  // so mipmaps stay right across the offset jumps.
  vec3 bombed(sampler2D t, vec2 uv, vec2 dx, vec2 dy, float k) {
  #ifdef HIGH
    float l = k * 8.0;
    float ia = floor(l);
    float f = fract(l);
    vec2 offa = sin(vec2(3.0, 7.0) * ia);
    vec2 offb = sin(vec2(3.0, 7.0) * (ia + 1.0));
    vec3 a = textureGrad(t, uv + offa, dx, dy).rgb;
    vec3 b = textureGrad(t, uv + offb, dx, dy).rgb;
    float w = smoothstep(0.2, 0.8, f - 0.1 * dot(a - b, vec3(1.0)));
    return mix(a, b, w);
  #else
    return textureGrad(t, uv, dx, dy).rgb;
  #endif
  }

  // Triplanar: each projection axis bombed, only where it has weight.
  vec3 tri(sampler2D t, vec3 p, vec3 dpx, vec3 dpy, vec3 bw, float k) {
    vec3 c = vec3(0.0);
    if (bw.x > 0.02) c += bw.x * bombed(t, p.zy, dpx.zy, dpy.zy, k);
    if (bw.y > 0.02) c += bw.y * bombed(t, p.xz, dpx.xz, dpy.xz, k);
    if (bw.z > 0.02) c += bw.z * bombed(t, p.xy, dpx.xy, dpy.xy, k);
    return c;
  }

  ${MARKS_FRAGMENT}

  // Sunlight dancing on the sea bed: a web of bright lines where two moving
  // noise layers cross.
  float caustics(vec3 p) {
    float t = uTime * 0.35;
    float a = vnoise(p * 1.6 + vec3(t, -t * 0.7, t * 0.4));
    float b = vnoise(p * 1.6 * 1.21 + vec3(-t * 0.8, t * 0.5, 4.0 - t * 0.3));
    float web = 1.0 - smoothstep(0.0, 0.09, abs(a - b));
    float a2 = vnoise(p * 3.3 + vec3(t * 1.3, 2.0, -t));
    float b2 = vnoise(p * 3.3 * 1.17 + vec3(5.0, -t * 1.1, t * 0.9));
    web += 0.6 * (1.0 - smoothstep(0.0, 0.07, abs(a2 - b2)));
    return web;
  }

  void main() {
    vec3 up = normalize(vPos);
    vec3 n = normalize(vNormal);
    float h = (length(vPos) - uRadius) / uHeightScale; // height units
    float slope = 1.0 - dot(n, up);

    // Noise fields: moisture (large), variation (medium), and edge breakup (fine).
    float moist = fbm3(vPos * 0.045 + 13.0);
    float vari = vnoise(vPos * 0.22 + 3.0);
    float nz = vnoise(vPos * 0.6) * 2.0 - 1.0;
    float nz2 = vnoise(vPos * 2.1 + 11.0) * 2.0 - 1.0;
    float edge = nz * 0.6 + nz2 * 0.4;

    // North-facing: the slope's downhill side points toward the pole.
    vec3 pole = vec3(0.0, 1.0, 0.0);
    vec3 poleT = pole - up * dot(pole, up);
    poleT = dot(poleT, poleT) > 1e-6 ? normalize(poleT) : vec3(1.0, 0.0, 0.0);
    vec3 nt = n - up * dot(n, up);
    float north = dot(nt, poleT) / max(length(nt), 1e-4) * smoothstep(0.02, 0.08, slope);

    // Wetness: near the water and in moist places.
    float nearWater = 1.0 - smoothstep(0.0, 10.0, h + edge * 3.0);
    float wet = clamp(moist * 1.2 - 0.2 + nearWater * 0.45, 0.0, 1.0);

    // Grass: lush in wet lowlands, dry on drier, higher ground.
    float dryness = (1.0 - moist) * 0.9 + smoothstep(8.0, 60.0, h) * 0.5 + vari * 0.25 - nearWater * 0.4;
    float dry = smoothstep(0.55, 0.8, dryness + edge * 0.08);
    float wGrass = 1.0 - dry, wDry = dry;
    float wSand = 0.0, wEarth = 0.0, wRock = 0.0, wMoss = 0.0, wSnow = 0.0;
    float a;
    // Earth on mid slopes and in worn patches.
    a = smoothstep(0.035, 0.075, slope + edge * 0.015);
    a = max(a, smoothstep(0.7, 0.85, vari + nz2 * 0.1) * smoothstep(6.0, 20.0, h) * 0.8);
    wGrass *= 1.0 - a; wDry *= 1.0 - a; wEarth = a;
    // Rock on steep slopes and high up; mossy where it is wet and low.
    a = smoothstep(0.09, 0.15, slope + edge * 0.02);
    a = max(a, smoothstep(52.0, 68.0, h + nz * 8.0));
    float moss = smoothstep(0.45, 0.7, wet + (1.0 - smoothstep(0.0, 30.0, h)) * 0.25 + nz2 * 0.1);
    wGrass *= 1.0 - a; wDry *= 1.0 - a; wEarth *= 1.0 - a;
    wRock = a * (1.0 - moss); wMoss = a * moss;
    // Sand at the shore (and the shallow sea bed), not on steep banks.
    a = 1.0 - smoothstep(1.8, 4.2, h + edge * 1.4);
    a *= 1.0 - smoothstep(0.1, 0.2, slope);
    a = max(a, h < 0.0 ? 1.0 - smoothstep(0.12, 0.22, slope) : 0.0);
    wGrass *= 1.0 - a; wDry *= 1.0 - a; wEarth *= 1.0 - a; wRock *= 1.0 - a; wMoss *= 1.0 - a; wSand = a;
    // Snow on peaks, and down onto steep north-facing tops.
    a = smoothstep(uSnowLine - 6.0, uSnowLine + 4.0, h + nz * 10.0 + nz2 * 3.0 + north * 14.0);
    a *= 1.0 - smoothstep(0.2, 0.34, slope - max(north, 0.0) * 0.18);
    wGrass *= 1.0 - a; wDry *= 1.0 - a; wEarth *= 1.0 - a; wRock *= 1.0 - a; wMoss *= 1.0 - a; wSand *= 1.0 - a; wSnow = a;

    // Triplanar projection weights (sharpened so most pixels use one axis).
    vec3 bw = pow(abs(n), vec3(8.0));
    bw /= (bw.x + bw.y + bw.z);
    vec3 p = vPos * uTexScale;
    vec3 dpx = dFdx(p);
    vec3 dpy = dFdy(p);
    // The slow noise that picks the bombing offsets.
    float k = vnoise(vPos * 0.11 + 21.0);

    vec3 col = vec3(0.0);
    if (wSand > 0.01) col += wSand * tri(tSand, p, dpx, dpy, bw, k);
    if (wGrass > 0.01) col += wGrass * tri(tGrass, p, dpx, dpy, bw, k);
    if (wDry > 0.01) col += wDry * tri(tGrassDry, p, dpx, dpy, bw, k);
    if (wEarth > 0.01) col += wEarth * tri(tEarth, p * 0.9, dpx * 0.9, dpy * 0.9, bw, k) * vec3(0.86, 0.84, 0.86);
    if (wRock > 0.01) col += wRock * tri(tRock, p * 0.7, dpx * 0.7, dpy * 0.7, bw, k);
    if (wMoss > 0.01) col += wMoss * tri(tRockMoss, p * 0.7, dpx * 0.7, dpy * 0.7, bw, k);
    if (wSnow > 0.01) col += wSnow * tri(tSnow, p * 0.8, dpx * 0.8, dpy * 0.8, bw, k);
    col /= max(0.001, wSand + wGrass + wDry + wEarth + wRock + wMoss + wSnow);

    // A large, slow colour variation, so wide plains don't read as one tile.
    float macro = fbm3(vPos * 0.07 + 5.0);
    col *= mix(vec3(0.84, 0.86, 0.8), vec3(1.1, 1.06, 0.98), macro);
    col = mix(col, col * vec3(1.06, 0.98, 0.86), smoothstep(0.55, 0.8, vnoise(vPos * 0.03 + 40.0)) * 0.6);
    // Stage 14a: trodden earth paths between the doors (groundMarks.ts).
    if (h > 0.0) col = trodden(col, p, dpx, dpy, bw, k);

    // Surface detail in the light: bump from the texture's brightness.
    float lum = dot(col, vec3(0.3, 0.59, 0.11));
  #ifdef HIGH
    {
      vec3 sx = dFdx(vPos), sy = dFdy(vPos);
      float hx = dFdx(lum), hy = dFdy(lum);
      vec3 r1 = cross(sy, n), r2 = cross(n, sx);
      float det = dot(sx, r1);
      vec3 grad = sign(det) * (hx * r1 + hy * r2);
      float near = 1.0 - smoothstep(12.0, 40.0, length(cameraPosition - vPos));
      vec3 bn = normalize(abs(det) * n - grad * uBump * near);
      if (dot(bn, n) > 0.2) n = bn;
    }
  #endif

    // Wet sand: a darker, glossy band just above the waterline, with the
    // reach of the waves moving up and down it.
    float reach = 0.7 + 0.45 * sin(uTime * 0.9 + vnoise(vPos * 0.8) * 6.0);
    float wetBand = (1.0 - smoothstep(reach, reach + 0.9, h)) * step(0.0, h);
    col *= 1.0 - 0.38 * wetBand;

    // Under the water: the sea bed darkens a little with depth (the water
    // drawn over it adds the colour), with caustics in the shallows.
    float underwater = step(h, 0.0);
    float depth = max(0.0, -h);
    // Water absorbs red first, then green: the sea bed turns turquoise, then blue-green, then dark.
    col *= mix(vec3(1.0), exp(-depth * vec3(0.3, 0.075, 0.06)) * 0.9 + 0.04, underwater);

    float ao = mix(1.0, vAO, 0.85);
    float sunShadow = cloudShadow(vPos) * sunShadowMap(vPos, up); // stage 11c: the Shapes buildings' shadows
    vec3 lit = shadeFull(col, n, up, ao, sunShadow * mix(1.0, ao, 0.4));

    if (underwater > 0.5) {
      float cs = caustics(vPos) * (1.0 - smoothstep(0.5, 14.0, depth)) * smoothstep(0.0, 0.6, depth);
      lit += col * vec3(0.55, 0.9, 0.85) * cs * 0.7 * daylight(up) * sunShadow;
    }
    // Gloss on the wet sand.
    {
      vec3 V = normalize(cameraPosition - vPos);
      vec3 Hh = normalize(uSunDir + V);
      lit += sunLight(up) * pow(max(dot(n, Hh), 0.0), 60.0) * 0.5 * wetBand * daylight(up);
    }

    lit += col * ao * fxPointLights(vPos, n); // stage 11 fx: lights from fire and spells
    lit = landMarks(lit); // stage 14a: land borders (groundMarks.ts)
    lit = haze(lit, vPos);
    lit = applyFog(lit, vPos);
    gl_FragColor = vec4(lit, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Graphics quality: High adds texture bombing, bump detail, cloud shadows, vertex waves and bloom. */
export type Quality = 'high' | 'low';

export function createTerrainMaterial(textures: Record<string, THREE.Texture>, quality: Quality = 'high'): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...lighting,
      ...fogUniforms,
      ...marksUniforms,
      tSand: { value: textures.tex_sand },
      tGrass: { value: textures.tex_grass },
      tGrassDry: { value: textures.tex_grass_dry },
      tEarth: { value: textures.tex_earth },
      tRock: { value: textures.tex_rock },
      tRockMoss: { value: textures.tex_rock_moss },
      tSnow: { value: textures.tex_snow },
      uTexScale: { value: 1 / 6 },
      uRadius: { value: PLANET_RADIUS },
      uHeightScale: { value: HEIGHT_SCALE },
      uSnowLine: { value: 72 },
      uBump: { value: 0.35 },
    },
    defines: quality === 'high' ? { HIGH: '' } : {},
    vertexShader: terrainVertex,
    fragmentShader: terrainFragment,
  });
}

/** Switches a material made here between High and Low quality. */
export function setMaterialQuality(mat: THREE.ShaderMaterial, quality: Quality): void {
  const has = 'HIGH' in mat.defines;
  if (has === (quality === 'high')) return;
  if (quality === 'high') mat.defines.HIGH = '';
  else delete mat.defines.HIGH;
  mat.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// Water

/**
 * A tiling wave normal map, made in code: a sum of sine waves whose
 * frequencies are whole numbers of cycles across the tile, so it wraps.
 */
export function createWaveNormalMap(size = 256): THREE.DataTexture {
  const hgt = new Float32Array(size * size);
  const waves: [number, number, number, number][] = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 24; k++) {
    const kx = Math.round((rnd() - 0.5) * 2 * (2 + k * 0.6));
    const ky = Math.round((rnd() - 0.5) * 2 * (2 + k * 0.6)) || 1;
    waves.push([kx, ky, rnd() * Math.PI * 2, 1 / Math.pow(Math.hypot(kx, ky), 1.3)]);
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0;
      for (const [kx, ky, ph, amp] of waves) v += amp * Math.sin(((kx * x + ky * y) / size) * Math.PI * 2 + ph);
      // Sharper crests, wider troughs.
      hgt[y * size + x] = v;
    }
  }
  let lo = Infinity, hi = -Infinity;
  for (const v of hgt) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = (xx: number, yy: number) => (hgt[((yy + size) % size) * size + ((xx + size) % size)]! - lo) / (hi - lo);
      const dx = (at(x + 1, y) - at(x - 1, y)) * 3;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 3;
      const len = Math.hypot(dx, dy, 1);
      const p = (y * size + x) * 4;
      data[p] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      data[p + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      data[p + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      data[p + 3] = Math.round(at(x, y) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const waterVertex = /* glsl */ `
  ${FOG_VERTEX}
  attribute float depth;
  uniform float uTime;
  varying vec3 vPos;
  varying float vDepth;
  void main() {
    vec3 p = position;
    vec3 up = normalize(p);
  #ifdef HIGH
    // Gentle swell, fading out toward the shore so the coast stays put.
    float sw = sin(dot(p, vec3(0.31, 0.12, 0.22)) * 1.3 + uTime * 0.9) + sin(dot(p, vec3(-0.15, 0.27, 0.19)) * 1.7 - uTime * 1.1) * 0.6;
    p += up * sw * 0.025 * smoothstep(1.0, 8.0, depth);
  #endif
    vPos = p;
    vDepth = depth;
    vFogUV = fogUV;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const waterFragment = /* glsl */ `
  ${COMMON}
  ${FOG_FRAGMENT}
  uniform sampler2D tWaves;
  varying vec3 vPos;
  varying float vDepth;

  // A wave normal map, triplanar on the sphere, scrolled; returns a tangent-space-free world normal offset.
  vec3 waveNormal(vec3 p, vec3 up, float scale, vec2 drift, float strength) {
    vec3 bw = pow(abs(up), vec3(4.0));
    bw /= (bw.x + bw.y + bw.z);
    vec3 q = p * scale;
    vec3 nx = texture2D(tWaves, q.zy + drift).xyz * 2.0 - 1.0;
    vec3 ny = texture2D(tWaves, q.xz + drift).xyz * 2.0 - 1.0;
    vec3 nz = texture2D(tWaves, q.xy + drift).xyz * 2.0 - 1.0;
    // Swizzle each projection's slope into world axes (whiteout-style).
    vec3 d = bw.x * vec3(0.0, nx.y, nx.x) + bw.y * vec3(ny.x, 0.0, ny.y) + bw.z * vec3(nz.x, nz.y, 0.0);
    return d * strength;
  }

  void main() {
    vec3 up = normalize(vPos);
    float depth = vDepth;
    if (depth < -0.3) discard;
    float day = daylight(up);
    vec3 V = normalize(cameraPosition - vPos);
    float dist = length(cameraPosition - vPos);

    // Moving surface: two wave maps at different scales, scrolling different ways.
    float detail = 1.0 - smoothstep(60.0, 260.0, dist);
    vec3 d = waveNormal(vPos, up, 0.075, vec2(uTime * 0.013, uTime * 0.008), 0.55);
    d += waveNormal(vPos, up, 0.21, vec2(-uTime * 0.021, uTime * 0.017), 0.35);
  #ifdef HIGH
    d += waveNormal(vPos, up, 0.6, vec2(uTime * 0.04, -uTime * 0.03), 0.2);
  #endif
    d -= up * dot(d, up);
    vec3 n = normalize(up + d * detail * 0.9);

    // Colour by depth: clear turquoise shallows to dark blue-green deeps.
    float shallowT = exp(-depth * 0.16);
    vec3 deep = vec3(0.012, 0.075, 0.12);
    vec3 midc = vec3(0.03, 0.26, 0.36);
    vec3 shallow = vec3(0.05, 0.55, 0.56);
    vec3 col = mix(deep, midc, exp(-depth * 0.05));
    col = mix(col, shallow, shallowT);

    // Lit body colour: the water scatters ambient and sun light.
    vec3 body = col * (ambientLight(up, up) * 1.1 + sunLight(up) * max(dot(up, uSunDir), 0.0) * day * 0.9 * cloudShadow(vPos) + moonLight(up, up) * 1.2);

    // Sky reflection (fresnel), sun glint and sparkle.
    float ndv = max(dot(n, V), 0.0);
    float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
    vec3 R = reflect(-V, n);
    float skyUp = max(dot(R, up), 0.0);
    vec3 sky = mix(uAtmoColor * 0.9 + 0.1, uAtmoColor * 0.55, skyUp) * (0.08 + 0.9 * day);
    sky = mix(sky, vec3(1.0, 0.6, 0.35) * day, (1.0 - smoothstep(0.0, 0.4, abs(dot(up, uSunDir) - 0.05))) * 0.35);
    vec3 lit = mix(body, sky, fres * 0.6);
    vec3 Hh = normalize(uSunDir + V);
    float nh = max(dot(n, Hh), 0.0);
    float glint = pow(nh, 1200.0) * 5.0 + pow(nh, 260.0) * 0.12;
    // Sparkle: tiny wave facets catching the sun.
    float sp = hash13(floor(vPos * 9.0 + vec3(floor(uTime * 6.0))));
    glint += step(0.985, sp) * pow(nh, 60.0) * 1.6 * detail;
    lit += sunLight(up) * glint * day * cloudShadow(vPos);
    // Stage 11: a silver path of moonlight on the water at night.
    float mh = max(dot(n, normalize(uMoonDir + V)), 0.0);
    lit += uMoonColor * (pow(mh, 400.0) * 3.0 + pow(mh, 60.0) * 0.12) * nightness(up) * smoothstep(-0.2, 0.3, dot(up, uMoonDir));

    // Shore foam: lines that lap in and out along every coast.
    float t = uTime;
    float wob = vnoise(vPos * 0.9 + vec3(0.0, t * 0.15, 0.0)) * 2.0;
    float lap = 0.35 + 0.3 * sin(t * 0.9 + wob * 2.5);
    float line1 = 1.0 - smoothstep(0.0, 0.35, abs(depth - lap));
    float lap2 = 1.2 + 0.5 * sin(t * 0.9 - 1.8 + wob * 2.0);
    float line2 = (1.0 - smoothstep(0.0, 0.3, abs(depth - lap2))) * 0.6;
    float edgeFoam = 1.0 - smoothstep(0.0, 0.3, depth);
    float foamTex = smoothstep(0.35, 0.75, vnoise(vPos * 4.0 + vec3(t * 0.4, 0.0, -t * 0.3)) * 0.7 + vnoise(vPos * 11.0) * 0.4);
    float foam = clamp(max(edgeFoam, max(line1, line2) * foamTex), 0.0, 1.0) * (1.0 - smoothstep(2.5, 3.5, depth));
    vec3 foamCol = vec3(0.95, 0.98, 1.0) * (ambientLight(up, up) + sunLight(up) * day * 0.9 + moonLight(up, up));
    lit = mix(lit, foamCol, foam * 0.85);

    // See-through in the shallows (the sea bed and its caustics show), opaque deeper.
    float alpha = mix(0.3, 0.97, 1.0 - exp(-depth * 0.12));
    alpha = max(alpha, fres * 0.8);
    alpha = max(alpha, foam * 0.9);
    // Feather the very edge so the coastline isn't a hard cut.
    alpha *= smoothstep(-0.3, 0.05, depth);
    lit = haze(lit, vPos);
    lit = applyFog(lit, vPos);
    gl_FragColor = vec4(lit, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createWaterMaterial(quality: Quality = 'high'): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...lighting, ...fogUniforms, tWaves: { value: createWaveNormalMap() } },
    defines: quality === 'high' ? { HIGH: '' } : {},
    vertexShader: waterVertex,
    fragmentShader: waterFragment,
    transparent: true,
    depthWrite: false,
  });
}

// ---------------------------------------------------------------------------
// Clouds (High quality): a thin, slowly drifting layer above the land. Its
// shadows on the ground come from the same cover function (cloudShadow).

const cloudVertex = /* glsl */ `
  varying vec3 vPos;
  void main() {
    vPos = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
  }
`;

const cloudFragment = /* glsl */ `
  ${COMMON}
  varying vec3 vPos;
  void main() {
    vec3 up = normalize(vPos);
    float c = cloudCover(up);
    if (c < 0.01) discard;
    float day = daylight(up);
    vec3 col = mix(vec3(0.08, 0.1, 0.18), sunLight(up) * 0.95 + uAmbient * 0.4, day);
    // Gone when the camera is down at the village (only their shadows show),
    // fading in as it climbs, and densest seen from space.
    float camAlt = length(cameraPosition) - ${PLANET_RADIUS.toFixed(1)};
    float a = c * 0.55 * smoothstep(30.0, 90.0, camAlt);
    if (a < 0.005) discard;
    gl_FragColor = vec4(haze(col, vPos), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createClouds(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...lighting },
    vertexShader: cloudVertex,
    fragmentShader: cloudFragment,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(CLOUD_RADIUS, 128, 96), mat);
  mesh.renderOrder = 4;
  return mesh;
}

// ---------------------------------------------------------------------------
// Atmosphere: a back-faced shell. For each pixel we find where the view ray
// passes closest to the planet and use the air density there, so it glows as
// a rim from space and fills the sky when the camera is close to the ground.

const atmoVertex = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const atmoFragment = /* glsl */ `
  ${COMMON}
  uniform float uRadius;
  uniform float uScaleHeight;
  uniform float uIntensity;
  varying vec3 vWorld;
  void main() {
    vec3 ro = cameraPosition;
    vec3 rd = normalize(vWorld - ro);
    float t = max(0.0, -dot(ro, rd));
    vec3 p = ro + rd * t;
    float alt = max(length(p) - uRadius, 0.0);
    float density = exp(-alt / uScaleHeight);
    vec3 up = normalize(p);
    float day = smoothstep(-0.35, 0.35, dot(up, uSunDir));
    // Sunset band near the terminator.
    float sunset = (1.0 - smoothstep(0.0, 0.5, abs(dot(up, uSunDir) + 0.05))) * 0.8;
    vec3 col = mix(uAtmoColor, vec3(1.0, 0.5, 0.25), sunset * 0.6);
    // Forward scattering glow around the sun.
    float mie = pow(max(dot(rd, uSunDir), 0.0), 16.0) * 0.6;
    float night = 0.05;
    vec3 c = (col * density * (day + night) + vec3(1.0, 0.8, 0.6) * mie * density * day) * uIntensity;
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export const ATMOSPHERE_RADIUS = AIR_RADIUS;

export function createAtmosphere(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...lighting, uRadius: { value: PLANET_RADIUS }, uScaleHeight: { value: PLANET_RADIUS * 0.03 }, uIntensity: { value: 0.42 } },
    vertexShader: atmoVertex,
    fragmentShader: atmoFragment,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(ATMOSPHERE_RADIUS, 96, 64), mat);
  mesh.renderOrder = 2;
  return mesh;
}
