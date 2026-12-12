// Stage 11c, rewritten in stage 11e (C): the buildings' material: four painted views wrapped onto
// the fitted shape, and the cards.
//
// Shape (createShape6Material): each vertex carries its weights over the
// four views (aW, from B's viewA/viewB/weightB) and its unmoved position
// (aLocal). The vertex shader projects aLocal through all four painted
// cameras (contract section 1, as uniforms: v6.ts viewUvRows) to atlas UVs;
// the projection is affine, so the interpolated UVs are exact. The fragment
// shader takes the two heaviest views of the interpolated weights, samples
// the atlas and the packed maps at both and mixes them (premultiplied).
// Because the weights, not the view numbers, are interpolated, a triangle
// between two views blends smoothly instead of streaking.
//
// Then, as the 11c material: tribe colour, the light mix (BUILDING_LIGHT_MIX),
// night look, moon, spell flashes and point lights, bump (from the maps' R),
// glow from dusk (B warm with a flicker, A cyan with a slow pulse), cloth
// sway (G: the picture is read from a little upwind, more towards the hem),
// highlight, grey (remembered), haze, burning and charred. And the stage 11e
// per-building looks for part D (iFx2): rise (clip from the ground up), burn
// (towards charcoal with glowing cracks; charred sinks the roof) and the
// Balloon Lodge's painted balloon hidden.
//
// Edges: the atlas is mipmapped and anisotropic; the alpha is sharpened by
// its screen derivative and drawn with alpha-to-coverage (the game draws
// with 4× MSAA), so edges neither shimmer nor go soft.
//
// Cards (createCard6Material): an upright quad per card per building,
// turned about the building's up axis to face the camera (in the shadow pass
// the "camera" is the sun, so it casts its outline), showing the view nearest
// the camera's heading with a 15° cross-fade (v6.ts cardViews).

import * as THREE from 'three';
import { COMMON, lighting } from '../shaders';
import { TRIBE_RGB } from '../spriteBatch';
import { CARD_FADE_DEG } from './v6';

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
/** Cloth: the most the hem swings (sheet px). */
export const CLOTH_SWAY_V6 = 3.5;
/** A little of the bump's brightness folded back in (the concept's look). */
export const BUMP_BRIGHT = 0.12;
/** Most cards a building type has. */
export const MAX_CARDS6 = 8;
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
  uniform vec3 uCamUp;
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
    vec3 fwd = normalize((m * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
    vec3 up = normalize(wp.xyz);
    vec3 away = uCamUp - up * dot(uCamUp, up);
    float al = length(away);
    vFacing = al > 1e-3 ? -away / al : fwd;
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
  vec3 tribe(vec3 c) {
    if (vTint.w > 0.5 && c.g < 0.0005 && c.b < 0.0005 && c.r > 0.0) return vTint.rgb * (c.r / uTribeKey);
    return c;
  }`;

// ---------------------------------------------------------------------------
// The shape

const shapeVertex = /* glsl */ `
  attribute vec3 aLocal;
  attribute vec4 aW;
  attribute vec4 aVis;    // B's vis bits: view k sees this vertex (1) or not (0); all 0 without a vis file
  attribute vec2 aMisc;   // edge, part
  uniform vec4 uViewU[4];
  uniform vec4 uViewAzS;  // each view's azimuth (radians)
  uniform vec4 uSigma;    // each view's blend width (radians)
  uniform float uByCamera;
  uniform vec4 uViewV[4];
  uniform vec2 uBalloonPart; // the balloon's and basket's part indices (-1: none)
  uniform vec3 uBalloonC;
  uniform float uBalloonLife;
  varying vec4 vUv01;
  varying vec4 vUv23;
  varying vec4 vW;
  varying vec4 vVis;
  ${INSTANCE_DECL}
  vec2 proj(int k, vec4 p) { return vec2(dot(uViewU[k], p), dot(uViewV[k], p)); }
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
    p.y = sinkY(p.y);
    vec4 wp = m * vec4(p, 1.0);
    vec4 lp = vec4(aLocal, 1.0);
    vUv01 = vec4(proj(0, lp), proj(1, lp));
    vUv23 = vec4(proj(2, lp), proj(3, lp));
    // Blend by the camera's heading (B's recommendation, proxyDebug.ts cameraWeights): the views
    // that see this point, weighted by how near the camera is to each; the baked weights where none does.
    vW = aW;
    vVis = aVis;
    if (uByCamera > 0.5) {
      vec3 o = (m * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      vec3 rt = normalize((m * vec4(1.0, 0.0, 0.0, 0.0)).xyz), fw = normalize((m * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
      vec3 d = cameraPosition - o;
      float camAz = atan(dot(d, rt), dot(d, fw));
      vec4 dd = abs(mod(uViewAzS - camAz + 3.14159265, 6.2831853) - 3.14159265) / uSigma;
      vec4 wc = aVis * (exp(-dd * dd) + 1e-3);
      float ws = wc.x + wc.y + wc.z + wc.w;
      if (ws > 0.02) vW = wc / ws;
    }
    passInstance(m, wp, nl, aLocal.y);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

const shapeFragment = /* glsl */ `
  ${COMMON}
  ${FRAG_DECL}
  uniform vec4 uViewRect[4]; // each view's rect in the atlas (uv: u0 v0 u1 v1), inset half a texel
  uniform vec4 uBalloonRect[4];
  uniform float uClothPx;
  uniform float uForceView; // debug: every face from this view (-1: off)
  uniform float uFill;      // fill holes from the other views (1)
  varying vec4 vUv01;
  varying vec4 vUv23;
  varying vec4 vW;
  varying vec4 vVis;
  ${SHADE_GLSL}
  vec2 uvOfView(int k) { return k == 0 ? vUv01.xy : k == 1 ? vUv01.zw : k == 2 ? vUv23.xy : vUv23.zw; }
  vec4 rectOf(int k) { return k == 0 ? uViewRect[0] : k == 1 ? uViewRect[1] : k == 2 ? uViewRect[2] : uViewRect[3]; }
  vec4 balloonOf(int k) { return k == 0 ? uBalloonRect[0] : k == 1 ? uBalloonRect[1] : k == 2 ? uBalloonRect[2] : uBalloonRect[3]; }
  vec4 gDx01, gDy01, gDx23, gDy23;
  // One view's colour (premultiplied) and maps; cloth sways by reading from upwind.
  vec4 sampleView(int k, out vec4 maps) {
    vec2 uv = uvOfView(k);
    vec4 r = rectOf(k);
    // A point outside the view's own crop takes nothing from it.
    float inside = step(r.x, uv.x) * step(uv.x, r.z) * step(r.y, uv.y) * step(uv.y, r.w);
    uv = clamp(uv, r.xy, r.zw);
    // Screen derivatives taken up front in main (sampleView is called in branches).
    vec2 dx = k == 0 ? gDx01.xy : k == 1 ? gDx01.zw : k == 2 ? gDx23.xy : gDx23.zw;
    vec2 dy = k == 0 ? gDy01.xy : k == 1 ? gDy01.zw : k == 2 ? gDy23.xy : gDy23.zw;
    // One maps read (bump, cloth, glow) at the point itself; the colour is read from upwind on cloth.
    maps = textureGrad(uMaps, uv, dx, dy);
    float cloth = maps.g;
    float fk = float(k);
    float gust = 0.6 + 0.4 * sin(uTime * 0.37 + fk * 2.3);
    float sway = (sin(uTime * 2.1 + fk * 1.7 + cloth * 2.6) + 0.35 * sin(uTime * 5.3 + cloth * 6.0)) * pow(cloth, 1.4) * gust * uClothPx * uSway;
    uv.x = clamp(uv.x - sway / uAtlasSize.x, r.x, r.z);
    vec4 c = textureGrad(uColour, uv, dx, dy);
    vec4 b = balloonOf(k);
    if (vFx2.w > 0.5 && b.z > b.x && uv.x > b.x && uv.x < b.z && uv.y > b.y && uv.y < b.w) c.a = 0.0;
    c.a *= inside;
    c.rgb = tribe(c.rgb) * c.a;
    return c;
  }
  // The shadow pass: only the alpha of the heaviest view.
  float alphaOf(int k) {
    vec2 uv = uvOfView(k);
    vec4 r = rectOf(k);
    float inside = step(r.x, uv.x) * step(uv.x, r.z) * step(r.y, uv.y) * step(uv.y, r.w);
    return texture2D(uColour, clamp(uv, r.xy, r.zw)).a * inside;
  }
  void main() {
    gDx01 = dFdx(vUv01); gDy01 = dFdy(vUv01); gDx23 = dFdx(vUv23); gDy23 = dFdy(vUv23);
    // The two heaviest views of the interpolated weights.
    vec4 w = vW;
    if (uForceView >= 0.0) w = vec4(equal(vec4(0.0, 1.0, 2.0, 3.0), vec4(uForceView)));
    int a = 0; float wa = w.x;
    if (w.y > wa) { a = 1; wa = w.y; }
    if (w.z > wa) { a = 2; wa = w.z; }
    if (w.w > wa) { a = 3; wa = w.w; }
    int b = a; float wb = 0.0;
    for (int k = 0; k < 4; k++) {
      float wk = k == 0 ? w.x : k == 1 ? w.y : k == 2 ? w.z : w.w;
      if (k != a && wk > wb) { b = k; wb = wk; }
    }
    float t = wb / max(1e-5, wa + wb);
    #ifdef DEPTH_ONLY
      if (vFx2.x < 0.999 && vHeight > vFx2.x) discard;
      if (mix(alphaOf(a), alphaOf(b), t) < 0.5) discard;
      gl_FragColor = vec4(1.0);
      return;
    #endif
    vec4 mA, mB = vec4(0.0);
    vec4 cA = sampleView(a, mA);
    vec4 cB = vec4(0.0);
    // (textureGrad: the branch is safe.)
    if (t > 0.004) cB = sampleView(b, mB); else { cB = cA; mB = mA; }
    vec4 c = mix(cA, cB, t);
    vec4 maps = mix(mA, mB, t);
    // Never a hole: where the blended views show nothing on the shape, the
    // next view that sees the point (B's vis bits; any without them) fills in.
    if (c.a < 0.5 && uFill > 0.5) {
      bool anyVis = dot(vVis, vec4(1.0)) > 0.5;
      for (int k = 0; k < 4; k++) {
        float vk = k == 0 ? vVis.x : k == 1 ? vVis.y : k == 2 ? vVis.z : vVis.w;
        if (k == a || k == b || (anyVis && vk < 0.5)) continue;
        vec4 mk;
        vec4 ck = sampleView(k, mk);
        if (ck.a > c.a) { c = ck; maps = mk; }
        if (c.a >= 0.5) break;
      }
    }
    // Sharpened alpha (alpha-to-coverage smooths it over the samples).
    float alpha = (c.a - 0.5) / max(fwidth(c.a), 1e-4) + 0.5;
    if (uUnlit > 2.5) { gl_FragColor = vec4(1.0); return; } // the turning check: where the shape is
    if (alpha <= 0.02) discard;
    // Rise: clipped from the ground up.
    if (vFx2.x < 0.999 && vHeight > vFx2.x) discard;
    if (vFx.y < 0.999 && bayer4(gl_FragCoord.xy) + 1.0 / 32.0 > vFx.y) discard;
    float holes = max(vFx.z - 1.0, 0.0);
    vec2 texPx = mix(uvOfView(a), uvOfView(b), t) * uAtlasSize;
    if (holes > 0.001) {
      float nn = vnoise2(texPx / 26.0) * 0.65 + vnoise2(texPx / 9.0) * 0.35;
      if (nn < holes * (0.3 + 0.55 * vHeight)) discard;
    }
    #ifdef DEPTH_ONLY
      if (alpha < 0.5) discard;
      gl_FragColor = vec4(1.0);
      return;
    #else
    vec3 rgb = c.rgb / max(c.a, 1e-4);
    if (uUnlit > 1.5) {
      // The turning check: how stretched the picture is here (texels per pixel along the two screen axes).
      vec2 uvp = mix(uvOfView(a), uvOfView(b), t) * uAtlasSize;
      vec2 jx = dFdx(uvp), jy = dFdy(uvp);
      float aa = dot(jx, jx), bb = dot(jx, jy), cc = dot(jy, jy);
      float tr = aa + cc, dt = sqrt(max(0.0, (aa - cc) * (aa - cc) + 4.0 * bb * bb));
      float s1 = sqrt(max(0.0, 0.5 * (tr + dt))), s2 = sqrt(max(0.0, 0.5 * (tr - dt)));
      // A streak: one texel smeared over many pixels one way while the other way is not.
      float streak = s2 < 0.25 && s1 > s2 * 8.0 ? 1.0 : 0.0;
      gl_FragColor = vec4(rgb, streak > 0.5 ? 0.5 : 1.0);
      return;
    }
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
    gl_FragColor = vec4(lit, clamp(alpha, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #endif
  }`;

// ---------------------------------------------------------------------------
// The cards

const cardVertex = /* glsl */ `
  attribute vec2 corner;  // -0.5..0.5
  attribute vec4 iCard;   // pos (proxy), card index
  attribute vec4 iCardSize; // w, h, sway, seed
  uniform vec4 uViewAz;   // each view's azimuth (radians)
  uniform vec4 uCardRect[${MAX_CARDS6 * 4}]; // card k, view j at k*4+j: atlas uv u0 v0 u1 v1
  uniform float uFade;    // the cross-fade width (radians)
  uniform float uSway;
  varying vec2 vUvA;
  varying vec2 vUvB;
  varying float vT;
  varying vec4 vRectA;
  varying vec4 vRectB;
  varying vec4 vViewA;    // view A's and B's own atlas rects (uv): the card samples only inside them
  varying vec4 vViewB;
  varying vec3 vSky;      // skyline rows of view A and B, and the card's x (0..1)
  uniform vec4 uViewRect[4];
  ${INSTANCE_DECL}
  float adiff(float a, float b) { float d = mod(b - a + 3.14159265, 6.2831853) - 3.14159265; return abs(d); }
  void main() {
    mat4 m = modelMatrix * instanceMatrix;
    vec3 cp = iCard.xyz;
    cp.y = sinkY(cp.y);
    vec3 c = (m * vec4(cp, 1.0)).xyz;
    vec3 ax = (m * vec4(1.0, 0.0, 0.0, 0.0)).xyz, ay = (m * vec4(0.0, 1.0, 0.0, 0.0)).xyz, az = (m * vec4(0.0, 0.0, 1.0, 0.0)).xyz;
    float sx = length(ax), sy = length(ay);
    vec3 up = ay / sy, rt = ax / sx, fw = normalize(az);
    vec3 d = cameraPosition - c;
    // The camera's heading in the building's frame (positive towards +x).
    float camAz = atan(dot(d, rt), dot(d, fw));
    vec3 h = d - up * dot(d, up);
    vec3 right = length(h) > 1e-6 ? normalize(cross(up, h)) : rt;
    // The nearest view and the next, cross-faded within uFade of the half-way line.
    int a = 0, b = 0; float da = 1e9, db = 1e9;
    for (int k = 0; k < 4; k++) {
      float dk = adiff(camAz, uViewAz[k]);
      if (dk < da) { b = a; db = da; a = k; da = dk; } else if (dk < db) { b = k; db = dk; }
    }
    float past = (db - da) * 0.5;
    vT = 0.5 * (1.0 - smoothstep(0.0, uFade * 0.5, past));
    int ci = int(iCard.w + 0.5) * 4;
    vRectA = uCardRect[ci + a];
    vRectB = uCardRect[ci + b];
    vec2 q = corner + 0.5; // 0..1, y up
    vUvA = vec2(mix(vRectA.x, vRectA.z, q.x), mix(vRectA.w, vRectA.y, q.y));
    vUvB = vec2(mix(vRectB.x, vRectB.z, q.x), mix(vRectB.w, vRectB.y, q.y));
    // Feathers and pennants sway from their foot.
    float sw = iCardSize.z * uSway * (sin(uTime * 1.7 + iCardSize.w * 6.0) * 0.7 + sin(uTime * 4.1 + iCardSize.w * 3.0) * 0.3) * 0.06;
    vViewA = uViewRect[a];
    vViewB = uViewRect[b];
    vSky = vec3(float(ci + a), float(ci + b), q.x);
    // pos is the card's bottom middle.
    vec3 wp = c + right * (corner.x + sw * q.y) * iCardSize.x * sx + up * q.y * iCardSize.y * sy;
    passInstance(m, vec4(wp, 1.0), normalize(h + up * 0.2), cp.y + q.y * iCardSize.y);
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }`;

const cardFragment = /* glsl */ `
  ${COMMON}
  ${FRAG_DECL}
  varying vec2 vUvA;
  varying vec2 vUvB;
  varying float vT;
  varying vec4 vRectA;
  varying vec4 vRectB;
  varying vec4 vViewA;
  varying vec4 vViewB;
  varying vec3 vSky;
  uniform sampler2D uSky;   // per card and view (rows), 16 columns: the share of the height from the top below which the proxy covers the card
  ${SHADE_GLSL}
  float cardIn(vec2 uv, vec4 rect, vec4 view, float row) {
    float inside = step(view.x, uv.x) * step(uv.x, view.z) * step(view.y, uv.y) * step(uv.y, view.w);
    float sky = texture2D(uSky, vec2((floor(clamp(vSky.z, 0.0, 0.999) * 16.0) + 0.5) / 16.0, (row + 0.5) / ${MAX_CARDS6 * 4}.0)).r;
    float fromTop = (uv.y - rect.y) / max(1e-6, rect.w - rect.y);
    return inside * step(fromTop, sky + 0.002);
  }
  void main() {
    vec4 cA = texture2D(uColour, clamp(vUvA, vViewA.xy, vViewA.zw));
    vec4 cB = texture2D(uColour, clamp(vUvB, vViewB.xy, vViewB.zw));
    cA.a *= cardIn(vUvA, vRectA, vViewA, vSky.x);
    cB.a *= cardIn(vUvB, vRectB, vViewB, vSky.y);
    vec4 mA = texture2D(uMaps, vUvA), mB = texture2D(uMaps, vUvB);
    cA.rgb = tribe(cA.rgb) * cA.a;
    cB.rgb = tribe(cB.rgb) * cB.a;
    vec4 c = mix(cA, cB, vT);
    vec4 maps = mix(mA, mB, vT);
    float alpha = (c.a - 0.5) / max(fwidth(c.a), 1e-4) + 0.5;
    if (alpha <= 0.02) discard;
    if (vFx2.x < 0.999 && vHeight > vFx2.x) discard;
    if (vFx.y < 0.999 && bayer4(gl_FragCoord.xy) + 1.0 / 32.0 > vFx.y) discard;
    #ifdef DEPTH_ONLY
      if (alpha < 0.5) discard;
      gl_FragColor = vec4(1.0);
      return;
    #else
    vec3 rgb = c.rgb / max(c.a, 1e-4);
    if (uUnlit > 0.5) {
      gl_FragColor = vec4(rgb, 1.0);
      #include <colorspace_fragment>
      return;
    }
    vec2 texPx = mix(vUvA, vUvB, vT) * uAtlasSize;
    vec3 lit = shade(rgb, maps, texPx, normalize(vNormalW), maps.r);
    gl_FragColor = vec4(lit, clamp(alpha, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #endif
  }`;

const BLACK = new THREE.DataTexture(new Uint8Array([128, 0, 0, 0]), 1, 1);
BLACK.needsUpdate = true;

function commonUniforms(o: Shape6MaterialInput): Record<string, THREE.IUniform> {
  return {
    ...lighting,
    uColour: { value: o.colour },
    uMaps: { value: o.maps ?? BLACK },
    uAtlasSize: { value: new THREE.Vector2(o.atlasW, o.atlasH) },
    uBump: { value: 0 },
    uGlow: { value: 0 },
    uSway: { value: 1 },
    uTribeKey: { value: srgb(214, 0, 0).r },
    uLightMix: { value: BUILDING_LIGHT_MIX },
    uUnlit: { value: 0 },
    uCamUp: { value: new THREE.Vector3(0, 1, 0) },
    uCharSink: { value: 1 },
  };
}

export interface Shape6MaterialInput {
  colour: THREE.Texture;
  maps: THREE.Texture | null;
  atlasW: number;
  atlasH: number;
  /** Per view, proxy space to atlas uv (top-down). */
  uv: { U: readonly number[]; V: readonly number[] }[];
  /** Per view, its rect in the atlas (atlas px, end-exclusive). */
  rects: readonly (readonly [number, number, number, number])[];
  /** Per view, the painted balloon's rect (atlas px), if any. */
  balloon?: readonly (readonly [number, number, number, number])[];
  balloonParts?: readonly number[];
  balloonCentre?: [number, number, number];
  /** Per view azimuth (degrees), for the cards. */
  azimuthDeg?: readonly number[];
  /** Cards: per card, per view, B's skyline (16 shares of the height from the top; 1 = the whole card shows). */
  cardSkylines?: readonly (readonly (readonly number[] | undefined)[])[];
  /** Cards: per card, per view rect (atlas px). */
  cardRects?: readonly (readonly (readonly [number, number, number, number])[])[];
}

function azVec(az: readonly number[] = [0, 45, 180, -45]): THREE.Vector4 {
  return new THREE.Vector4(...az.map((d) => (d * Math.PI) / 180));
}

/** Each view's blend width: 0.4 x the gap to its nearest neighbour, 8 to 20 degrees (B's cameraWeights). */
export function sigmaDeg(az: readonly number[]): number[] {
  return az.map((a, k) => {
    const gap = Math.min(...az.filter((_, j) => j !== k).map((b) => Math.abs(((b - a + 540) % 360) - 180)));
    return Math.min(20, Math.max(8, 0.4 * gap));
  });
}

function sigmaVec(az: readonly number[] = [0, 45, 180, -45]): THREE.Vector4 {
  return new THREE.Vector4(...sigmaDeg(az).map((d) => (d * Math.PI) / 180));
}

function skyTexture(sky: Shape6MaterialInput['cardSkylines']): THREE.DataTexture {
  const px = new Uint8Array(16 * MAX_CARDS6 * 4 * 4).fill(255);
  sky?.slice(0, MAX_CARDS6).forEach((views, ci) => views.forEach((line, j) => {
    if (!line) return;
    for (let x = 0; x < 16; x++) px[((ci * 4 + j) * 16 + x) * 4] = Math.round(255 * Math.min(1, Math.max(0, line[x] ?? 1)));
  }));
  const t = new THREE.DataTexture(px, 16, MAX_CARDS6 * 4);
  t.needsUpdate = true;
  return t;
}

function rectUv(r: readonly number[] | undefined, w: number, h: number, inset = 0.5): THREE.Vector4 {
  if (!r) return new THREE.Vector4();
  return new THREE.Vector4((r[0]! + inset) / w, (r[1]! + inset) / h, (r[2]! - inset) / w, (r[3]! - inset) / h);
}

export function createShape6Material(o: Shape6MaterialInput, depthOnly = false): THREE.ShaderMaterial {
  const W = o.atlasW, H = o.atlasH;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...commonUniforms(o),
      uViewU: { value: o.uv.map((r) => new THREE.Vector4(...(r.U as [number, number, number, number]))) },
      uViewV: { value: o.uv.map((r) => new THREE.Vector4(...(r.V as [number, number, number, number]))) },
      uViewRect: { value: [0, 1, 2, 3].map((k) => rectUv(o.rects[k], W, H)) },
      uBalloonRect: { value: [0, 1, 2, 3].map((k) => rectUv(o.balloon?.[k], W, H, 0)) },
      uBalloonPart: { value: new THREE.Vector2(o.balloonParts?.[0] ?? -1, o.balloonParts?.[1] ?? o.balloonParts?.[0] ?? -1) },
      uViewAzS: { value: azVec(o.azimuthDeg) },
      uSigma: { value: sigmaVec(o.azimuthDeg) },
      uByCamera: { value: 1 },
      uBalloonC: { value: new THREE.Vector3(...(o.balloonCentre ?? [0, 0, 0])) },
      uBalloonLife: { value: 1 },
      uClothPx: { value: CLOTH_SWAY_V6 },
      uForceView: { value: -1 },
      uFill: { value: 1 },
    },
    vertexShader: shapeVertex,
    fragmentShader: shapeFragment,
    defines: depthOnly ? { DEPTH_ONLY: 1 } : {},
    side: depthOnly ? THREE.DoubleSide : THREE.FrontSide,
  });
  if (!depthOnly) mat.alphaToCoverage = true;
  return mat;
}

export function createCard6Material(o: Shape6MaterialInput, depthOnly = false): THREE.ShaderMaterial {
  const W = o.atlasW, H = o.atlasH;
  const rects: THREE.Vector4[] = [];
  for (let k = 0; k < MAX_CARDS6; k++) for (let j = 0; j < 4; j++) rects.push(rectUv(o.cardRects?.[k]?.[j], W, H));
  const az = o.azimuthDeg ?? [0, 45, 180, -45];
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...commonUniforms(o),
      uViewAz: { value: new THREE.Vector4(...az.map((d) => (d * Math.PI) / 180)) },
      uCardRect: { value: rects },
      uFade: { value: (CARD_FADE_DEG * Math.PI) / 180 },
      uViewRect: { value: [0, 1, 2, 3].map((k) => rectUv(o.rects[k], W, H)) },
      uSky: { value: skyTexture(o.cardSkylines) },
    },
    vertexShader: cardVertex,
    fragmentShader: cardFragment,
    defines: depthOnly ? { DEPTH_ONLY: 1 } : {},
    side: THREE.DoubleSide,
  });
  if (!depthOnly) mat.alphaToCoverage = true;
  return mat;
}
