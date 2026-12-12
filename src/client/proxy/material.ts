// Stage 11c, rewritten in stage 11e (C) and again in stage 11f (K): the buildings' material.
//
// Every building is an ordinary textured model now: tools/bake11f.mjs baked
// the four paintings onto it once, offline, by its surface (which painting
// sees each point best), so the picture on it never changes as the camera
// turns or zooms; only the light does. Per fragment: one read of the packed
// maps (bump, cloth, warm and cyan glow) and one of the colour atlas (sRGB,
// its alpha the tribe mask), both at the vertex's fixed atlas UV. Nothing in
// the texture lookup depends on the camera (tests/client/shapes6.test.ts
// checks the shader source for it).
//
// Then, as the 11c/11e material: tribe colour (from the baked mask), the
// light mix (BUILDING_LIGHT_MIX), night look, moon, spell flashes and point
// lights, bump (from the maps' R), glow from dusk (B warm with a flicker, A
// cyan with a slow pulse), cloth sway (G: the colour is read from a little
// upwind along the chart, more towards the hem; pennant quads with a
// `swayEdge` swing as geometry), highlight, grey (remembered), haze, burning
// and charred; and the stage 11e per-building looks for part D (iFx2): rise
// (clip from the ground up), burn (towards charcoal with glowing cracks;
// charred sinks the roof) and the Balloon Lodge's balloon hidden (its parts
// fold away).
//
// The shape is opaque (the bake fills every texel), so there is no alpha
// test and no alpha-to-coverage; the game's 4× MSAA smooths the outline.

import * as THREE from 'three';
import { COMMON, lighting } from '../shaders';
import { TRIBE_RGB } from '../spriteBatch';

/** How much of a shape's light comes from its own faces (0: lit flat like the sprite, 1: fully by its faces). */
export const BUILDING_LIGHT_MIX = 0.5;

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

const srgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);

/** The colour (linear) the tribe key turns into, per tribe. */
export const TRIBE_LINEAR = TRIBE_RGB.map(([r, g, b]) => srgb(r, g, b));

/** Bump strength (proxy units of height per unit of the bump map). */
export const BUMP_V6 = 6;
/** Glow brightness at full night. */
export const GLOW_V6 = 1.4;
/** Cloth: the most the hem swings (atlas texels at High; painted banners). */
export const CLOTH_SWAY_V6 = 3.5;
/** Pennant quads (`swayEdge`): the most the free edge swings, proxy units. */
export const PENNANT_SWAY_V6 = 9;
/** A little of the bump's brightness folded back in (the concept's look). */
export const BUMP_BRIGHT = 0.12;
/** Charred: how much of the roof (above this share of the height) sinks, and by how much. */
export const CHAR_SINK = { from: 0.5, amount: 0.3 } as const;

const WARM_GLOW = 'vec3(1.0, 0.56, 0.2)';
const CYAN_GLOW = 'vec3(0.25, 0.95, 0.85)';

/** The shared fragment code: the light and looks of a sampled picture colour. */
const SHADE_GLSL = /* glsl */ `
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
  // rgb: the picture (tribe coloured); maps: bump, cloth, warm, cyan; texPx: atlas px (noise).
  vec3 shade(vec3 rgb, vec4 maps, vec2 texPx, vec3 n, float bumpH) {
    vec3 up = normalize(vWorld);
    float burn = max(vFx.z, vFx2.y);
    float charred = vFx2.z;
    float ember = 0.0;
    float holes = max(vFx.z - 1.0, 0.0);
    float scorch = 0.0;
    if (holes > 0.001) {
      float nn = vnoise2(texPx / 26.0) * 0.65 + vnoise2(texPx / 9.0) * 0.35;
      float th = holes * (0.3 + 0.55 * vHeight);
      scorch = 1.0 - smoothstep(th, th + 0.09, nn);
    }
    float crack = 0.0;
    if (burn > 0.001 || charred > 0.5) {
      float level = charred > 0.5 ? 1.0 : min(burn, 1.0);
      float lum = dot(rgb, vec3(0.3, 0.55, 0.15));
      float reach = clamp(level * 1.6 - vHeight * 0.6, 0.0, 1.0);
      if (charred > 0.5) reach = 1.0;
      rgb = mix(rgb, vec3(0.05, 0.04, 0.035) + lum * vec3(0.16, 0.12, 0.1), reach);
      rgb = mix(rgb, vec3(dot(rgb, vec3(0.3, 0.55, 0.15))), level * 0.6);
      rgb = mix(rgb, vec3(0.02, 0.015, 0.01), scorch);
      // Glowing cracks: thin veins of a slow noise, brighter as it burns, dull embers once charred.
      float vein = 1.0 - smoothstep(0.0, 0.045, abs(vnoise2(texPx / 22.0 + vec2(3.1, 7.7)) - 0.5));
      float hh = hash13(vec3(floor(texPx / 3.0), 7.0));
      float flick = 0.55 + 0.45 * sin(uTime * (5.0 + hh * 7.0) + hh * 40.0);
      crack = vein * reach * flick * (charred > 0.5 ? 0.25 : smoothstep(0.15, 0.6, level));
      ember = step(0.94, hh) * reach * flick * smoothstep(0.1, 0.5, level) * step(lum, 0.45);
      ember = max(ember, scorch * step(0.55, hh) * flick * (1.0 - holes * 0.7));
    }
    // Bump: the bump map's slope tilts the normal (derivatives in screen space).
    if (uBump > 0.0) {
      vec3 dpx = dFdx(vWorld), dpy = dFdy(vWorld);
      float dhx = dFdx(bumpH), dhy = dFdy(bumpH);
      vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
      float det = dot(dpx, r1);
      vec3 grad = sign(det) * (dhx * r1 + dhy * r2) * uBump;
      n = normalize(abs(det) * n - grad);
      rgb *= 1.0 + BUMP_BRIGHT_V * (bumpH - 0.5) * 2.0;
    }
    float sh = cloudShadow(vWorld) * sunShadowMap(vWorld, n);
    vec3 lg = lightOn(normalize(vGroundN * 0.8 + vFacing * 0.2), up, sh);
    vec3 lf = lightOn(n, up, sh);
    vec3 lit = nightGrade(rgb, up) * mix(lg, lf, uLightMix);
    lit += rgb * fxPointLights(vWorld, n);
    if (uGlow > 0.0 && burn < 0.5) {
      float dusk = 1.0 - smoothstep(-0.12, 0.28, dot(up, uSunDir));
      float seed = hash13(floor(vWorld * 3.0));
      float flick = 0.84 + 0.16 * sin(uTime * 7.3 + seed * 30.0) * sin(uTime * 3.1 + seed * 11.0);
      float pulse = 0.72 + 0.28 * sin(uTime * 1.3 + seed * 2.0);
      // The spirit flames glow a little by day too (they are painted lit).
      lit += (${WARM_GLOW} * maps.b * flick * dusk + ${CYAN_GLOW} * maps.a * pulse * (0.25 + 0.75 * dusk)) * uGlow * GLOW_V;
    }
    float hl = vFx.x;
    lit = mix(lit, vec3(1.0, 0.97, 0.85), hl * 0.3) + hl * 0.05;
    lit += vec3(2.4, 0.9, 0.25) * ember + vec3(2.2, 0.75, 0.2) * crack;
    if (vFx.w > 0.0) lit = mix(lit, vec3(dot(lit, vec3(0.3, 0.55, 0.15))) * 0.5 + vec3(0.0, 0.004, 0.018), vFx.w);
    return haze(lit, vWorld);
  }`;

const INSTANCE_DECL = /* glsl */ `
  attribute vec4 iTint;   // tribe colour (linear), tribe on (1) or off (0)
  attribute vec4 iFx;     // highlight, opacity, char (past 1 the ruin breaks up), grey
  attribute vec4 iGround; // ground normal, top of the shape (local y)
  attribute vec4 iFx2;    // rise (1 standing), burn level, charred (1), balloon hidden (1)
  uniform float uCharSink;
  uniform float uTime;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec3 vGroundN;
  varying vec3 vFacing;
  varying vec4 vTint;
  varying vec4 vFx;
  varying vec4 vFx2;
  varying float vHeight;
  varying float vLocalY;
  void passInstance(mat4 m, vec4 wp, vec3 nLocal, float localY) {
    vWorld = wp.xyz;
    vNormalW = normalize(mat3(m) * nLocal);
    // The flat part of the light (as the sprite) is lit along the building's own front, not the camera's (11f).
    vFacing = normalize((m * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
    vec3 up = normalize(wp.xyz);
    vGroundN = dot(iGround.xyz, iGround.xyz) > 0.25 ? normalize(iGround.xyz) : up;
    vTint = iTint;
    vFx = iFx;
    vFx2 = iFx2;
    vHeight = clamp(localY / max(1.0, iGround.w), 0.0, 1.0);
    vLocalY = localY;
  }
  // Charred: the roof sinks (local y above a share of the height comes down).
  float sinkY(float y) {
    if (iFx2.z < 0.5) return y;
    float top = max(1.0, iGround.w), from = top * ${CHAR_SINK.from.toFixed(2)};
    return y - max(0.0, y - from) * ${CHAR_SINK.amount.toFixed(2)} * uCharSink;
  }`;

const FRAG_DECL = /* glsl */ `
  uniform sampler2D uColour;
  uniform sampler2D uMaps;
  uniform vec2 uAtlasSize;
  uniform float uBump;
  uniform float uGlow;
  uniform float uTribeKey;
  uniform float uLightMix;
  uniform float uUnlit;
  uniform float uSway;    // cloth sway on (1) or off (0)
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec3 vGroundN;
  varying vec3 vFacing;
  varying vec4 vTint;
  varying vec4 vFx;
  varying vec4 vFx2;
  varying float vHeight;
  varying float vLocalY;
  const float BUMP_BRIGHT_V = ${BUMP_BRIGHT.toFixed(3)};
  const float GLOW_V = ${GLOW_V6.toFixed(3)};
  // The tribe colour, from the baked mask (the keyed texels are stored grey, their brightness the key's).
  vec3 tribe(vec3 c, float mask) {
    if (mask < 0.002) return c;
    vec3 tint = vTint.w > 0.5 ? vTint.rgb : vec3(uTribeKey, 0.0, 0.0);
    return mix(c, tint * (dot(c, vec3(1.0 / 3.0)) / uTribeKey), mask);
  }`;

// ---------------------------------------------------------------------------
// The shape

const shapeVertex = /* glsl */ `
  attribute vec3 aMisc;   // edge, part, sway (pennant quads: 0 at the fixed edge, 1 at the free one)
  uniform vec2 uBalloonPart; // the balloon's and basket's part indices (-1: none)
  uniform vec3 uBalloonC;
  uniform float uBalloonLife;
  uniform float uSwayV;   // pennant swing (proxy units at the free edge), 0 off
  varying vec2 vUv;
  ${INSTANCE_DECL}
  void main() {
    mat4 m = modelMatrix * instanceMatrix;
    vec3 p = position;
    vec3 nl = normal;
    // The Balloon Lodge's balloon: it breathes and leans a little with the wind; hidden, it is gone.
    if (uBalloonPart.x >= 0.0 && (abs(aMisc.y - uBalloonPart.x) < 0.5 || abs(aMisc.y - uBalloonPart.y) < 0.5)) {
      if (iFx2.w > 0.5) p = uBalloonC;
      else {
        float br = 1.0 + 0.018 * sin(uTime * 0.9) * uBalloonLife;
        vec3 q = (p - uBalloonC) * br;
        float lean = (0.035 + 0.02 * sin(uTime * 0.31)) * uBalloonLife;
        q.x += max(0.0, q.y) * lean;
        p = uBalloonC + q;
      }
    }
    // Pennants swing from their fixed edge, along their normal.
    if (aMisc.z > 0.0) {
      float gust = 0.6 + 0.4 * sin(uTime * 0.37 + aMisc.y * 2.3);
      p += nl * (sin(uTime * 2.1 + aMisc.y * 1.7 + aMisc.z * 2.6) + 0.35 * sin(uTime * 5.3 + aMisc.z * 6.0)) * pow(aMisc.z, 1.4) * gust * uSwayV;
    }
    p.y = sinkY(p.y);
    vec4 wp = m * vec4(p, 1.0);
    vUv = uv;
    passInstance(m, wp, nl, position.y);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

const shapeFragment = /* glsl */ `
  ${COMMON}
  ${FRAG_DECL}
  uniform float uClothPx;
  varying vec2 vUv;
  ${SHADE_GLSL}
  void main() {
    // Rise: clipped from the ground up.
    if (vFx2.x < 0.999 && vHeight > vFx2.x) discard;
    if (vFx.y < 0.999 && bayer4(gl_FragCoord.xy) + 1.0 / 32.0 > vFx.y) discard;
    vec2 texPx = vUv * uAtlasSize;
    float holes = max(vFx.z - 1.0, 0.0);
    if (holes > 0.001) {
      float nn = vnoise2(texPx / 26.0) * 0.65 + vnoise2(texPx / 9.0) * 0.35;
      if (nn < holes * (0.3 + 0.55 * vHeight)) discard;
    }
    #ifdef DEPTH_ONLY
      gl_FragColor = vec4(1.0);
      return;
    #else
    if (uUnlit > 1.5) {
      // The stability test: the atlas UV, 16 bits each (R.G = u, B.A = v).
      vec2 q = clamp(vUv, 0.0, 1.0) * 65535.0;
      gl_FragColor = vec4(floor(q.x / 256.0), mod(q.x, 256.0), floor(q.y / 256.0), mod(q.y, 256.0)) / 255.0;
      return;
    }
    // One maps read, one colour read (from a little upwind on painted cloth).
    vec4 maps = texture2D(uMaps, vUv);
    vec2 uv = vUv;
    float cloth = maps.g;
    if (cloth > 0.004 && uSway > 0.0) {
      float gust = 0.6 + 0.4 * sin(uTime * 0.37);
      float sway = (sin(uTime * 2.1 + cloth * 2.6) + 0.35 * sin(uTime * 5.3 + cloth * 6.0)) * pow(cloth, 1.4) * gust * uClothPx;
      uv.x -= sway / uAtlasSize.x;
    }
    vec4 c = texture2D(uColour, uv);
    vec3 rgb = tribe(c.rgb, c.a);
    if (uUnlit > 0.5) {
      gl_FragColor = vec4(rgb, 1.0);
      #include <colorspace_fragment>
      return;
    }
    vec3 n = normalize(vNormalW);
    if (!gl_FrontFacing) n = -n;
    vec3 lit = shade(rgb, maps, texPx, n, maps.r);
    // The dusty band at the rising cut.
    if (vFx2.x < 0.999) lit = mix(lit, vec3(0.55, 0.47, 0.36) * length(lit), 0.6 * (1.0 - smoothstep(0.0, 0.03, vFx2.x - vHeight)));
    gl_FragColor = vec4(lit, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #endif
  }`;

const BLACK = new THREE.DataTexture(new Uint8Array([128, 0, 0, 0]), 1, 1);
BLACK.needsUpdate = true;

export interface Shape6MaterialInput {
  colour: THREE.Texture;
  maps: THREE.Texture | null;
  /** The atlas size in texels (for the cloth sway and the burn noise). */
  atlasW: number;
  atlasH: number;
  balloonParts?: readonly number[];
  balloonCentre?: [number, number, number];
}

export function createShape6Material(o: Shape6MaterialInput, depthOnly = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...lighting,
      uColour: { value: o.colour },
      uMaps: { value: o.maps ?? BLACK },
      uAtlasSize: { value: new THREE.Vector2(o.atlasW, o.atlasH) },
      uBump: { value: 0 },
      uGlow: { value: 0 },
      uSway: { value: 1 },
      uSwayV: { value: PENNANT_SWAY_V6 },
      uTribeKey: { value: srgb(214, 0, 0).r },
      uLightMix: { value: BUILDING_LIGHT_MIX },
      uUnlit: { value: 0 },
      uCharSink: { value: 1 },
      uBalloonPart: { value: new THREE.Vector2(o.balloonParts?.[0] ?? -1, o.balloonParts?.[1] ?? o.balloonParts?.[0] ?? -1) },
      uBalloonC: { value: new THREE.Vector3(...(o.balloonCentre ?? [0, 0, 0])) },
      uBalloonLife: { value: 1 },
      uClothPx: { value: CLOTH_SWAY_V6 * (o.atlasW / 2048) },
    },
    vertexShader: shapeVertex,
    fragmentShader: shapeFragment,
    defines: depthOnly ? { DEPTH_ONLY: 1 } : {},
    side: depthOnly ? THREE.DoubleSide : THREE.FrontSide,
  });
}

/** The shader sources (for the tests: nothing in the texture lookup may depend on the camera). */
export const SHAPE6_SHADERS = { vertex: shapeVertex, fragment: shapeFragment };
