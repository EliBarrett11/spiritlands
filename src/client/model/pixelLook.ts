// Stage 11g (M): the pixel-art look for modelled buildings.
//
// - Crisp texels: the atlas is read with nearest filtering; up close (a texel
//   bigger than MIP_START_LOD allows) at mip level 0, further out through
//   nearest-mipmap-linear levels, never past ATLAS_MAX_LOD (the gutter).
//   TEXELS_PER_STEP sets the texel density on every tiled surface.
// - Stepped light: sun, moon and ambient each fall in LIGHT_STEPS soft steps
//   (an edge LIGHT_STEP_EDGE of a step wide), the sun's shadow folded in
//   before the steps. Kept from 11c/11f: BUILDING_LIGHT_MIX, the night look,
//   moonlight with a moon rim, the effects' light pools, the sun's shadow
//   map (cast and received), haze, glow from dusk.
// - Outline: ModelOutlinePass, a post pass over the model's own depth and
//   shell normals (rendered on MODEL_LAYER into a small target), drawing a
//   1-pixel line where depth jumps or the shell normal creases, coloured as
//   the colour under it × OUTLINE_DARKEN. Units and terrain are not in that
//   target, so they are never outlined; meshes put on MODEL_LAYER with an
//   occluder normal material (createOccluderNormalMaterial) hide the model's
//   lines behind them.
// - Half resolution (HALF_RES_DEFAULT off): the whole scene at half the
//   pixel ratio, scaled up with nearest filtering (setHalfRes).
// - Tribe colour: the band and banner texels under the tribe mask (maps G)
//   are baked grey; they take the tribe colour × their grey / the key's grey.

import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { COMMON, lighting } from '../shaders';
import { BUILDING_LIGHT_MIX, TRIBE_LINEAR } from './light';
import { KIN_HEIGHT_MILLI } from '../../sim/entities';
import { ATLAS_MAX_LOD, type ModelAtlas } from './atlas';
import { SLOTS } from './kit';
import { FX11I_FRAG, FX11I_VERT_DECL, FX11I_VERT_MAIN } from './texFx11i'; // 11i(1)
import { POLISH11I_FRAG } from './polish11i'; // 11i(2)

/** A Kin sprite's height in atlas pixels (atlas.json `unitHeight`: kin_idle is 128 px tall). */
export const KIN_SPRITE_PX = 128;
/**
 * Texels per grid step on every tiled surface. A Kin is KIN_SPRITE_PX sprite
 * pixels over KIN_HEIGHT_MILLI / 1000 steps (entityView kinPxScale), so at
 * this density a Lodge texel is exactly as big on screen as a Kin's sprite
 * pixel, at every zoom (213.3; a 128-texel tile covers 0.6 steps).
 */
export const TEXELS_PER_STEP = KIN_SPRITE_PX / (KIN_HEIGHT_MILLI / 1000);
/** Light steps for sun, moon and ambient (0 or 1: smooth). */
export const LIGHT_STEPS = 4;
/** The smoothed edge between two light steps, as a share of a step. */
export const LIGHT_STEP_EDGE = 0.1;
/** Below this mip level (log2 texels per pixel) the atlas is read at level 0 (crisp); above it, mipmapped. */
export const MIP_START_LOD = 1.0;
/** Outline colour: the colour under it × this. */
export const OUTLINE_DARKEN = 0.25; // 11i(4): was 0.35 (closer to the unit sprites' dark outlines)
/** Outline: a depth jump bigger than this share of the depth, or this many steps, is an edge. */
export const OUTLINE_DEPTH_REL = 0.012;
export const OUTLINE_DEPTH_STEPS = 0.05;
/** Outline: a shell-normal crease this sharp (degrees) is an edge; between different parts' groups, this. */
export const OUTLINE_CREASE_DEG = 70;
export const OUTLINE_GROUP_CREASE_DEG = 28;
/** Half resolution: off by default (see the notes for the cost). */
export const HALF_RES_DEFAULT = false;
/** Glow brightness at full night (windows, lantern). */
export const MODEL_GLOW = 1.7; // 11i(3): was 1.2
/** Feather sway (steps at the tip at wind strength 2.6) and cloth sway (steps at the hem). */
export const FEATHER_SWAY = 0.035;
export const CLOTH_SWAY = 0.03;
/** Charred: above this height (steps) the roof sinks by this share. */
export const CHAR_SINK_MODEL = { from: 0.4, amount: 0.6 } as const;
/** 11g(G): the moon rim's share (1 was M's; the painted Lodge has no rim, and a broad one turned the thatch mauve). */
export const MOON_RIM_SHARE = 0.3;
/** The layer the model meshes are on for the outline pass's normal render. */
export const MODEL_LAYER = 11;

/** The debug toggles (?debug=model flips these; the game can too). */
export const PIXEL_LOOK = {
  crisp: true,
  stepped: true,
  outline: true,
  halfRes: HALF_RES_DEFAULT,
  shadows: true,
  texelsPerStep: TEXELS_PER_STEP,
  /** 11i(1): the weak-texture shader fixes (rope strands, bark bump and log tint, night glow halo); texFx11i.ts. */
  fx11i: true,
};

/** The stage 11 wind, shared by every model material (buildingFx's setWind values: strength ~2.6, speed 1). */
export const MODEL_WIND = {
  uWind: { value: 2.6 },
  uWindSpeed: { value: 1 },
  /** World-space wind direction (as relief/buildingLife.ts WIND_DIR). */
  uWindDir: { value: new THREE.Vector3(0.8, 0.15, 0.58).normalize() },
};
/** Hook for buildingFx.update's wind callback (as SpriteBatch.setWind). */
export function setModelWind(strength: number, speed: number): void {
  MODEL_WIND.uWind.value = strength;
  MODEL_WIND.uWindSpeed.value = speed;
}

/** 14a: 'mixed' is all three in one mesh (its vertices carry aKind): one draw for a vehicle. */
export type ModelMeshKind = 'solid' | 'feathers' | 'cloth' | 'mixed';
export type ModelPassKind = 'colour' | 'depth' | 'normal';

// ---------------------------------------------------------------------------
// Shaders

const VERT = /* glsl */ `
  attribute vec4 aMat;     // slot, mode, sway weight, outline group
  attribute vec3 aShellN;
  attribute float aPart;
  attribute float aOrder;
  uniform vec4 uRects[${SLOTS.length}];
  uniform float uTime;
  uniform float uWind;
  uniform float uWindSpeed;
  uniform vec3 uWindDir;
  uniform float uSwayAmp;
  #ifdef MIXED_KINDS
    attribute float aKind; // 14a: 0 solid, 1 feathers, 2 cloth (a merged mesh)
    varying float vKind;
  #endif
  #ifdef USE_INSTANCING
    attribute vec4 iTint;  // tribe colour (linear), on (1) / off (0)
    attribute vec4 iFx;    // build progress (0..1), burn, charred (1), highlight
    attribute vec4 iFx2;   // 11h(H): grey (remembered under fog), part motion band (+ falling, - assembling), opacity, model height
  #else
    uniform vec4 uTint;
    uniform vec4 uFx;
    uniform vec4 uFx2;
  #endif
  varying vec2 vUv;
  varying vec4 vRect;
  varying vec3 vMat;       // mode, group, sway
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec3 vGroundN;
  varying vec3 vShellV;
  varying float vViewZ;
  varying float vOrder;
  varying float vLocalY;
  varying vec4 vTint;
  varying vec4 vFx;
  varying vec4 vFx2;
  ${FX11I_VERT_DECL}
  void main() {
    ${FX11I_VERT_MAIN}
    #ifdef USE_INSTANCING
      mat4 m = modelMatrix * instanceMatrix;
      vec4 tint = iTint; vec4 fx = iFx; vec4 fx2 = iFx2;
    #else
      mat4 m = modelMatrix;
      vec4 tint = uTint; vec4 fx = uFx; vec4 fx2 = uFx2;
    #endif
    vec3 p = position;
    float w = aMat.z;
    #if defined(SWAY_FEATHERS) || defined(SWAY_CLOTH) || defined(MIXED_KINDS)
      // The wind in the model's own frame (its scale is uniform).
      mat3 m3 = mat3(m);
      vec3 windL = normalize(transpose(m3) * uWindDir);
      windL.y = 0.0;
      float t = uTime * uWindSpeed;
      float k = uWind / 2.6;
      float gust = 0.6 + 0.4 * sin(t * 0.37 + aPart * 1.3);
      #ifdef MIXED_KINDS
        // 14a: one mesh holding all three kinds (a vehicle): each vertex's kind picks its sway.
        bool feathers = aKind > 0.5 && aKind < 1.5, cloth = aKind > 1.5;
        float amp = feathers ? ${FEATHER_SWAY.toFixed(4)} : ${CLOTH_SWAY.toFixed(4)};
      #elif defined(SWAY_FEATHERS)
        bool feathers = true, cloth = false;
        float amp = uSwayAmp;
      #else
        bool feathers = false, cloth = true;
        float amp = uSwayAmp;
      #endif
      if (feathers) {
        // Each feather bends from its root along the wind, with a slow flutter across it.
        vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), normalize(vec3(p.x, 0.0, p.z) + 1e-4)));
        float f1 = sin(t * 1.9 + aPart * 2.3), f2 = sin(t * 4.7 + aPart * 5.1);
        p += (windL * (0.55 + 0.45 * f1) * gust + side * 0.35 * f2) * w * amp * k;
      } else if (cloth) {
        if (w > 1.5) {
          // 11h(B3): breathing cloth (the Balloon Lodge's balloon): a sway weight of 2 + b
          // (b 0 at the tie .. 1 at the crown) swells and sinks along the normal with the
          // burner's slow pulse (wind or not), and leans downwind, more towards the crown.
          // 14a: along the shell normal (the cloth's own; a rope of the net takes the envelope's, so it rides on it).
          float b = w - 2.0;
          float breath = sin(uTime * 0.9 + aPart * 0.7) + 0.25 * sin(uTime * 2.3);
          p += aShellN * breath * b * amp * 0.9 + windL * b * b * amp * k * (1.4 + 0.6 * gust);
        } else {
          // Cloth swings from its top edge, along its normal, more at the hem.
          float s = sin(t * 2.1 + aPart) + 0.35 * sin(t * 5.3 + w * 6.0);
          p += (normal * s * 0.8 + windL * 0.5 * gust) * pow(max(w, 0.0), 1.4) * amp * k;
        }
      }
    #endif
    #ifdef MIXED_KINDS
      vKind = aKind;
    #endif
    // Charred: the roof sinks (11h(H): above a share of the model's height, by a share of what is above it).
    float hgt = fx2.w > 0.0 ? fx2.w : 2.0;
    if (fx.z > 0.5) p.y -= max(0.0, p.y - hgt * ${CHAR_SINK_MODEL.from.toFixed(2)}) * ${CHAR_SINK_MODEL.amount.toFixed(2)};
    // 11h(H): parts on the move. Falling (band > 0, caving in): the parts just past the progress drop
    // and tilt outward in order, top first, gone (discarded) once a whole band past it. Assembling
    // (band < 0, a site going up): the newest parts settle down into place from a little above.
    float band = abs(fx2.y);
    if (band > 1e-4) {
      if (fx2.y > 0.0) {
        float k = clamp((aOrder - fx.x) / band, 0.0, 1.0);
        vec2 out2 = vec2(p.x, p.z) * k * 0.35;
        p.y = mix(p.y, -0.05, k * k);
        p.xz += out2;
      } else if (fx.x < 0.999) {
        float k = 1.0 - clamp((fx.x - aOrder) / band, 0.0, 1.0);
        p.y += k * k * 0.35;
      }
    }
    vec4 wp = m * vec4(p, 1.0);
    vWorld = wp.xyz;
    vNormalW = normalize(mat3(m) * normal);
    vGroundN = normalize(mat3(m) * vec3(0.0, 1.0, 0.0));
    vec4 vp = viewMatrix * wp;
    vShellV = normalize(mat3(viewMatrix) * (mat3(m) * aShellN));
    vViewZ = -vp.z;
    vUv = uv;
    vRect = uRects[int(aMat.x + 0.5)];
    vMat = vec3(aMat.y, aMat.w, w);
    vOrder = aOrder;
    vLocalY = position.y;
    vTint = tint;
    vFx = fx;
    vFx2 = fx2;
    gl_Position = projectionMatrix * vp;
  }`;

const FRAG = /* glsl */ `
  ${COMMON}
  #define MOON_RIM_SHARE ${MOON_RIM_SHARE.toFixed(3)}
  uniform sampler2D uColour;
  uniform sampler2D uMaps;
  uniform vec2 uAtlasSize;
  uniform float uTPS;
  uniform float uCrisp;
  uniform float uMipStart;
  uniform float uSteps;
  uniform float uStepEdge;
  uniform float uLightMix;
  uniform float uKeyGrey;     // the tribe key's grey (linear)
  uniform vec3 uKeyTint;      // the colour of untribed masked texels (the painted blue)
  uniform float uGlow;
  uniform float uSeaR; // 14a: the sea's radius (0: no sea): no outline below it (a canoe's keel, a sinking hull, a Dock's stilts)
  uniform float uUnlit;
  #ifdef MIXED_KINDS
    varying float vKind;
  #endif
  varying vec2 vUv;
  varying vec4 vRect;
  varying vec3 vMat;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec3 vGroundN;
  varying vec3 vShellV;
  varying float vViewZ;
  varying float vOrder;
  varying float vLocalY;
  varying vec4 vTint;
  varying vec4 vFx;
  varying vec4 vFx2;
  ${FX11I_FRAG}
  ${POLISH11I_FRAG}

  // One light term in soft steps.
  float stepL(float x) {
    if (uSteps < 1.5) return x;
    float n = uSteps - 1.0;
    float y = clamp(x, 0.0, 1.0) * n;
    float i = floor(y);
    return (i + smoothstep(0.5 - uStepEdge * 0.5, 0.5 + uStepEdge * 0.5, y - i)) / n;
  }
  // Sun, moon (with its rim) and hemisphere ambient, each stepped.
  vec3 lightStepped(vec3 n, vec3 up, float sh, vec3 V) {
    float day = daylight(up);
    float ndl = dot(n, uSunDir);
    float sun = stepL(max(ndl, 0.0) * sh);
    float wrap = max((ndl + 0.25) / 1.25, 0.0) * 0.2 * sh;
    float hemi = stepL(dot(n, up) * 0.5 + 0.5);
    vec3 sky = mix(uNightAmbient, uAmbient, day);
    vec3 grd = mix(uNightAmbient * 0.6, uGroundAmbient, day);
    vec3 amb = mix(grd, sky, hemi);
    float ndm = dot(n, uMoonDir);
    float above = smoothstep(-0.25, 0.35, dot(up, uMoonDir));
    float night = nightness(up);
    float moon = stepL(max(ndm, 0.0)) * 0.85 + max((ndm + 0.4) / 1.4, 0.0) * 0.3;
    // 11g(G): the rim only at the silhouette and faint: a broad blue rim on warm thatch read mauve (the painted Lodge has none).
    float rim = stepL(pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 5.0)) * (0.2 + 0.25 * uNightLift) * MOON_RIM_SHARE;
    float fl = uFlash * (1.0 - smoothstep(0.0, uFlashRadius, length(up - uFlashDir)));
    vec3 st = amb + sunLight(up) * (sun * 1.05 + wrap) * day + uMoonColor * (moon * above + rim) * night + vec3(0.35, 1.0, 0.95) * fl;
    // 11g(G): at night only the brightness is stepped; the colour is the painted Lodge's light (shadeFull's), so
    // the moon's tint on the thatch matches it (stepping each term apart shifted the mix toward mauve).
    vec3 un = ambientLight(n, up) + sunLight(up) * (max(ndl, 0.0) * sh * 1.05 + wrap) * day + moonLight(n, up)
      + uMoonColor * rim * night + vec3(0.35, 1.0, 0.95) * fl;
    const vec3 LUM = vec3(0.3, 0.55, 0.15);
    vec3 tinted = un * (dot(st, LUM) / max(dot(un, LUM), 1e-4));
    return mix(st, tinted, night);
  }

  void main() {
    #if defined(MIXED_KINDS) && !defined(PASS_DEPTH) && !defined(PASS_NORMAL)
      if (vKind < 0.5 && !gl_FrontFacing) discard; // 14a: the solid kind's own front-side culling, in a merged mesh
    #endif
    if (vOrder > vFx.x + max(vFx2.y, 0.0) + 1e-4) discard;
    // 11h(H): fading (a ruin going): a steady screen dither.
    if (vFx2.z < 0.999 && fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453) > vFx2.z) discard;
    float mode = vMat.x;
    vec2 sizePx = vRect.zw;
    vec2 t = mode < 0.5 ? vUv * uTPS / sizePx : mode < 1.5 ? vec2(vUv.x * sizePx.y / sizePx.x, vUv.y) : vUv;
    vec2 px = t * sizePx;
    vec2 ddx = dFdx(px), ddy = dFdy(px);
    float lod = 0.5 * log2(max(max(dot(ddx, ddx), dot(ddy, ddy)), 1e-8));
    lod = uCrisp > 0.5 ? (lod < uMipStart ? 0.0 : min(lod, ${ATLAS_MAX_LOD.toFixed(1)})) : clamp(lod, 0.0, ${ATLAS_MAX_LOD.toFixed(1)});
    vec2 f = vec2(mode < 1.5 ? fract(t.x) : clamp(t.x, 0.0, 1.0), mode < 0.5 ? fract(t.y) : clamp(t.y, 0.0, 1.0));
    f = clamp(f * sizePx, vec2(0.5), sizePx - 0.5);
    vec2 a = (vRect.xy + f) / uAtlasSize;
    vec4 c = textureLod(uColour, a, lod);
    // A wrapped decal (mode 3) is solid: its clear texels are dark bronze.
    if (mode > 2.5 && c.a < 0.5) c = vec4(0.09, 0.05, 0.03, 1.0);
    if (c.a < 0.5) discard;
    #ifdef PASS_DEPTH
      gl_FragColor = vec4(1.0);
      return;
    #elif defined(PASS_NORMAL)
      if (length(vWorld) < uSeaR) discard; // 14a: under the water the outline would draw over it
      vec3 sn = normalize(vShellV);
      if (!gl_FrontFacing) sn = -sn;
      // Octahedral normal, view depth, outline group.
      vec2 o = sn.xy / (abs(sn.x) + abs(sn.y) + abs(sn.z));
      if (sn.z < 0.0) o = (1.0 - abs(o.yx)) * vec2(o.x >= 0.0 ? 1.0 : -1.0, o.y >= 0.0 ? 1.0 : -1.0);
      gl_FragColor = vec4(o, vViewZ, vMat.y);
      return;
    #else
    vec4 maps = textureLod(uMaps, a, lod);
    vec3 rgb = polishSurface(fx11iSurface(c.rgb, mode, vRect, f, sizePx, lod), mode); // 11i(1), 11i(2)
    // Tribe colour: masked texels are baked grey.
    if (maps.g > 0.01) {
      vec3 tint = vTint.w > 0.5 ? vTint.rgb : uKeyTint;
      rgb = mix(rgb, tint * (rgb.g / uKeyGrey), maps.g);
    }
    if (uUnlit > 0.5) {
      gl_FragColor = vec4(rgb, 1.0);
      #include <colorspace_fragment>
      return;
    }
    vec3 up = normalize(vWorld);
    vec3 n = normalize(vNormalW);
    if (!gl_FrontFacing) n = -n;
    n = fx11iBump(n, mode, vRect, f, px, sizePx, lod); // 11i(1)
    vec3 V = normalize(cameraPosition - vWorld);
    // Burning darkens towards charcoal (more up the walls as it spreads); charred is dark.
    float burn = vFx.z > 0.5 ? 1.0 : clamp(vFx.y, 0.0, 1.0);
    if (burn > 0.001) {
      float lum = dot(rgb, vec3(0.3, 0.55, 0.15));
      float reach = vFx.z > 0.5 ? 1.0 : clamp(burn * 1.6 - vLocalY * 0.35, 0.0, 1.0);
      rgb = mix(rgb, vec3(0.05, 0.04, 0.035) + lum * vec3(0.16, 0.12, 0.1), reach);
    }
    // 11h(H): remembered under the fog: greyed and dimmed (as the sprites' grey).
    if (vFx2.x > 0.001) rgb = mix(rgb, vec3(dot(rgb, vec3(0.3, 0.55, 0.15))) * 0.75, vFx2.x);
    float sh = cloudShadow(vWorld) * sunShadowMap(vWorld, n);
    vec3 lg = lightStepped(normalize(vGroundN), up, sh, V);
    vec3 lf = lightStepped(n, up, sh, V);
    vec3 lit = nightGrade(rgb, up) * mix(lg, lf, uLightMix);
    lit *= polishBaseAO(vLocalY, n, normalize(vGroundN)); // 11i(2): dark where walls meet the ground
    lit += rgb * fxPointLights(vWorld, n);
    if (uGlow > 0.0 && maps.r > 0.004 && burn < 0.5) {
      float dusk = 1.0 - smoothstep(-0.12, 0.28, dot(up, uSunDir));
      float seed = hash13(floor(vWorld * 3.0));
      float flick = 0.84 + 0.16 * sin(uTime * 7.3 + seed * 30.0) * sin(uTime * 3.1 + seed * 11.0);
      // 11h(F): maps.b marks a self-coloured glow (the cyan spirit light): it glows in its own colour.
      vec3 glowCol = mix(vec3(1.0, 0.56, 0.2), rgb / max(max(rgb.r, max(rgb.g, rgb.b)), 0.05), clamp(maps.b * 4.0, 0.0, 1.0));
      lit += glowCol * maps.r * flick * dusk * uGlow;
    }
    // 11h(H): glowing edges while it burns: the burn front up the walls and the charcoal's
    // silhouette and cracks smoulder orange, flickering (fading once the ruin is cold).
    if (burn > 0.001) {
      float reach2 = vFx.z > 0.5 ? 1.0 : clamp(burn * 1.6 - vLocalY * 0.35, 0.0, 1.0);
      float front = vFx.z > 0.5 ? 0.0 : 1.0 - smoothstep(0.0, 0.25, abs(reach2 - 0.55));
      float rim = pow(1.0 - clamp(abs(dot(n, V)), 0.0, 1.0), 3.0) * reach2;
      float crack = smoothstep(0.82, 0.97, hash13(floor(vWorld * 9.0))) * reach2;
      float fl = 0.75 + 0.25 * sin(uTime * 9.0 + hash13(floor(vWorld * 3.0)) * 40.0);
      float hot = vFx.z > 0.5 ? 0.35 : burn;
      lit += vec3(1.0, 0.38, 0.08) * (front * 0.9 + rim * 0.8 + crack * 0.9) * hot * fl * (1.0 - vFx2.x);
    }
    lit += fx11iGlow(up, vRect, f, sizePx, maps.r, burn); // 11i(1)
    float hl = vFx.w;
    lit = mix(lit, vec3(1.0, 0.97, 0.85), hl * 0.3) + hl * 0.05;
    lit = haze(lit, vWorld);
    gl_FragColor = vec4(lit, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #endif
  }`;

/** The uniforms that follow the atlas and the look's settings (shared by every model material). */
export const MODEL_UNIFORMS = {
  uColour: { value: null as THREE.Texture | null },
  uMaps: { value: null as THREE.Texture | null },
  uAtlasSize: { value: new THREE.Vector2(1, 1) },
  uRects: { value: SLOTS.map(() => new THREE.Vector4(0, 0, 1, 1)) },
  uTPS: { value: TEXELS_PER_STEP },
  uCrisp: { value: 1 },
  uMipStart: { value: MIP_START_LOD },
  uSteps: { value: LIGHT_STEPS },
  uStepEdge: { value: LIGHT_STEP_EDGE },
  uLightMix: { value: BUILDING_LIGHT_MIX },
  uKeyGrey: { value: 0.35 },
  uKeyTint: { value: TRIBE_LINEAR[1]!.clone() },
  uGlow: { value: MODEL_GLOW },
  /** 14a: the sea's radius in world units (the game sets it; 0 on the debug pages). */
  uSeaR: { value: 0 },
  uUnlit: { value: 0 },
  uFx11i: { value: 1 }, // 11i(1)
};

/** Points the shared uniforms at an atlas. */
export function useAtlas(atlas: ModelAtlas): void {
  MODEL_UNIFORMS.uColour.value = atlas.colour;
  MODEL_UNIFORMS.uMaps.value = atlas.maps;
  MODEL_UNIFORMS.uAtlasSize.value.set(atlas.width, atlas.height);
  atlas.rects.forEach((r, i) => MODEL_UNIFORMS.uRects.value[i]!.set(r[0], r[1], r[2], r[3]));
  MODEL_UNIFORMS.uKeyGrey.value = new THREE.Color().setRGB(atlas.keyGrey / 255, 0, 0, THREE.SRGBColorSpace).r;
}

/** Applies PIXEL_LOOK's toggles to the shared uniforms and the atlas filters. */
export function applyPixelLook(atlas?: ModelAtlas): void {
  MODEL_UNIFORMS.uTPS.value = PIXEL_LOOK.texelsPerStep;
  MODEL_UNIFORMS.uCrisp.value = PIXEL_LOOK.crisp ? 1 : 0;
  MODEL_UNIFORMS.uSteps.value = PIXEL_LOOK.stepped ? LIGHT_STEPS : 0;
  MODEL_UNIFORMS.uFx11i.value = PIXEL_LOOK.fx11i ? 1 : 0; // 11i(1)
  if (atlas) {
    for (const t of [atlas.colour, atlas.maps]) {
      const mag = PIXEL_LOOK.crisp ? THREE.NearestFilter : THREE.LinearFilter;
      const min = PIXEL_LOOK.crisp ? THREE.NearestMipmapLinearFilter : THREE.LinearMipmapLinearFilter;
      if (t.magFilter !== mag || t.minFilter !== min) {
        t.magFilter = mag;
        t.minFilter = min;
        t.needsUpdate = true;
      }
    }
  }
}

/**
 * The material for one model mesh kind and pass: 'colour' (lit), 'depth'
 * (the sun's shadow map), 'normal' (the outline pass's target). Works on a
 * plain Mesh (uniforms uTint, uFx) and an InstancedMesh (attributes iTint,
 * iFx: tribe colour and on flag; build progress, burn, charred, highlight).
 */
export function createModelMaterial(kind: ModelMeshKind, pass: ModelPassKind = 'colour'): THREE.ShaderMaterial {
  const defines: Record<string, number> = {};
  if (kind === 'feathers') defines.SWAY_FEATHERS = 1;
  if (kind === 'cloth') defines.SWAY_CLOTH = 1;
  if (kind === 'mixed') defines.MIXED_KINDS = 1;
  if (pass === 'depth') defines.PASS_DEPTH = 1;
  if (pass === 'normal') defines.PASS_NORMAL = 1;
  return new THREE.ShaderMaterial({
    uniforms: {
      ...lighting,
      ...MODEL_WIND,
      ...MODEL_UNIFORMS,
      uSwayAmp: { value: kind === 'feathers' ? FEATHER_SWAY : kind === 'cloth' ? CLOTH_SWAY : 0 },
      uTint: { value: new THREE.Vector4(0, 0, 0, 0) },
      uFx: { value: new THREE.Vector4(1, 0, 0, 0) },
      uFx2: { value: new THREE.Vector4(0, 0, 1, 0) },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    defines,
    side: kind === 'solid' && pass === 'colour' ? THREE.FrontSide : THREE.DoubleSide,
  });
}

/** A model mesh's three materials, kept on userData so passes can swap them (colour is the mesh's own). */
export interface ModelMaterials { colour: THREE.ShaderMaterial; depth: THREE.ShaderMaterial; normal: THREE.ShaderMaterial }

export function modelMaterials(kind: ModelMeshKind): ModelMaterials {
  return { colour: createModelMaterial(kind, 'colour'), depth: createModelMaterial(kind, 'depth'), normal: createModelMaterial(kind, 'normal') };
}

/** A mesh (or InstancedMesh) of model geometry with its materials, on MODEL_LAYER for the outline. */
export function modelMesh(geo: THREE.BufferGeometry, kind: ModelMeshKind): THREE.Mesh {
  const mats = modelMaterials(kind);
  const m = new THREE.Mesh(geo, mats.colour);
  m.userData.modelMaterials = mats;
  m.layers.enable(MODEL_LAYER);
  m.frustumCulled = false;
  return m;
}

/** Sets a plain model mesh's tribe colour (-1: none) and looks (build progress, burn, charred, highlight). */
export function setModelLook(mesh: THREE.Mesh, o: {
  tribe?: number; progress?: number; burn?: number; charred?: boolean; highlight?: number;
  /** 11h(H): grey (fog memory), part motion band, opacity, the model's height (steps, for the charred sink). */
  grey?: number; band?: number; opacity?: number; height?: number;
}): void {
  const mats = mesh.userData.modelMaterials as ModelMaterials | undefined;
  if (!mats) return;
  for (const m of [mats.colour, mats.depth, mats.normal]) {
    if (o.tribe !== undefined) {
      const c = TRIBE_LINEAR[o.tribe];
      if (c && o.tribe >= 0) m.uniforms.uTint!.value.set(c.r, c.g, c.b, 1);
      else m.uniforms.uTint!.value.set(0, 0, 0, 0);
    }
    const fx = m.uniforms.uFx!.value as THREE.Vector4;
    if (o.progress !== undefined) fx.x = o.progress;
    if (o.burn !== undefined) fx.y = o.burn;
    if (o.charred !== undefined) fx.z = o.charred ? 1 : 0;
    if (o.highlight !== undefined) fx.w = o.highlight;
    const fx2 = m.uniforms.uFx2!.value as THREE.Vector4;
    if (o.grey !== undefined) fx2.x = o.grey;
    if (o.band !== undefined) fx2.y = o.band;
    if (o.opacity !== undefined) fx2.z = o.opacity;
    if (o.height !== undefined) fx2.w = o.height;
  }
}

/** Swaps every model mesh under `root` to its depth / normal / colour material. */
export function useModelPass(root: THREE.Object3D, pass: ModelPassKind): void {
  root.traverse((o) => {
    const mats = o.userData.modelMaterials as ModelMaterials | undefined;
    if (mats && (o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = mats[pass];
  });
}

/**
 * A material for meshes that should hide the model's outline where they
 * stand in front of it (put them on MODEL_LAYER with
 * userData.modelMaterials = { normal: this, ... }): writes group 0 and its depth.
 */
export function createOccluderNormalMaterial(alphaMap?: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uMap: { value: alphaMap ?? null }, uHasMap: { value: alphaMap ? 1 : 0 } },
    vertexShader: /* glsl */ `
      varying float vViewZ; varying vec2 vUv;
      void main() {
        vec4 vp = modelViewMatrix * vec4(position, 1.0);
        vViewZ = -vp.z; vUv = uv;
        gl_Position = projectionMatrix * vp;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform float uHasMap;
      varying float vViewZ; varying vec2 vUv;
      void main() {
        if (uHasMap > 0.5 && texture2D(uMap, vUv).a < 0.5) discard;
        gl_FragColor = vec4(0.0, 0.0, vViewZ, -1.0);
      }`,
    side: THREE.DoubleSide,
  });
}

// ---------------------------------------------------------------------------
// The outline pass

const OUTLINE_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform sampler2D tModel;
  uniform vec2 uTexel;       // 1 / target size
  uniform float uWidth;      // pixels between a pixel and its neighbours
  uniform float uDarken;
  uniform float uDepthRel;
  uniform float uDepthAbs;
  uniform float uCrease;     // cos of the crease angle
  uniform float uGroupCrease;
  uniform float uShow;       // 1: draw the lines; 2: the lines alone (debug)
  // 11g(G): the main render's depth: where something else (a unit, a sprite, a tree) stands in front of the model, no line.
  uniform sampler2D tSceneDepth;
  uniform float uHasSceneDepth;
  uniform float uNear;
  uniform float uFar;
  varying vec2 vUv;
  vec3 octDecode(vec2 o) {
    vec3 n = vec3(o, 1.0 - abs(o.x) - abs(o.y));
    if (n.z < 0.0) n.xy = (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
    return normalize(n);
  }
  float edgeWith(vec4 p, vec3 np, vec2 off) {
    vec4 q = texture2D(tModel, vUv + off);
    // Background (nothing drawn): the outer edge.
    if (q.b <= 0.0) return 1.0;
    float jump = q.b - p.b;
    float thr = max(uDepthAbs, p.b * uDepthRel);
    // An occluder (unit) or model nearer than this pixel: the line belongs to it, not here.
    if (q.a < -0.5) return jump > thr ? 1.0 : 0.0;
    if (jump > thr) return 1.0;
    if (jump < -thr) return 0.0;
    float c = dot(np, octDecode(q.rg));
    bool other = abs(q.a - p.a) > 0.5;
    // Creases: drawn on one side only (the higher group, or the nearer pixel).
    bool mine = other ? p.a > q.a : jump >= 0.0;
    if (!mine) return 0.0;
    if (c < uCrease) return 1.0;
    if (other && c < uGroupCrease) return 1.0;
    return 0.0;
  }
  void main() {
    vec4 col = texture2D(tDiffuse, vUv);
    vec4 p = texture2D(tModel, vUv);
    float e = 0.0;
    bool hidden = false;
    if (uHasSceneDepth > 0.5 && p.b > 0.0) {
      float d = texture2D(tSceneDepth, vUv).x;
      float sceneZ = (uNear * uFar) / (uFar - d * (uFar - uNear));
      hidden = sceneZ < p.b - max(uDepthAbs * 0.5, p.b * 0.004);
    }
    if (p.b > 0.0 && p.a > -0.5 && !hidden) {
      vec3 np = octDecode(p.rg);
      vec2 d = uTexel * uWidth;
      e = max(max(edgeWith(p, np, vec2(d.x, 0.0)), edgeWith(p, np, vec2(-d.x, 0.0))),
              max(edgeWith(p, np, vec2(0.0, d.y)), edgeWith(p, np, vec2(0.0, -d.y))));
    }
    if (uShow > 1.5) { gl_FragColor = vec4(vec3(1.0 - e), 1.0); return; }
    gl_FragColor = vec4(mix(col.rgb, col.rgb * uDarken, e * uShow), col.a);
  }`;

/**
 * The outline as an EffectComposer pass (G: composer.insertPass(pass, 1),
 * after the RenderPass, before bloom). Each frame it draws the model meshes
 * (everything on MODEL_LAYER, with their userData.modelMaterials.normal) into
 * its own half-float target: octahedral shell normal, view depth, outline
 * group; then darkens the edges of the colour it reads.
 * `worldPerStep` turns the step-based depth threshold into world units.
 */
export class ModelOutlinePass extends Pass {
  readonly target: THREE.WebGLRenderTarget;
  readonly material: THREE.ShaderMaterial;
  private quad: FullScreenQuad;
  /** 0 off, 1 on, 2 the lines alone (debug). */
  show = 1;
  /**
   * 11g(G): draw only this object's model meshes (the game's Lodges) instead
   * of searching the whole scene each frame.
   */
  root: THREE.Object3D | null = null;
  /**
   * 11g(G): use the depth the RenderPass wrote (the composer's targets carry
   * a DepthTexture): a pixel where the scene is nearer than the model (a unit,
   * a sprite, a tree in front) gets no line. Needs a perspective camera.
   */
  sceneDepth = false;

  constructor(public scene: THREE.Scene, public camera: THREE.Camera, public worldPerStep = 1) {
    super();
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: true, samples: 0 });
    this.target.texture.minFilter = this.target.texture.magFilter = THREE.NearestFilter;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null }, tModel: { value: this.target.texture }, uTexel: { value: new THREE.Vector2() },
        uWidth: { value: 1 }, uDarken: { value: OUTLINE_DARKEN }, uDepthRel: { value: OUTLINE_DEPTH_REL },
        uDepthAbs: { value: OUTLINE_DEPTH_STEPS }, uCrease: { value: Math.cos((OUTLINE_CREASE_DEG * Math.PI) / 180) },
        uGroupCrease: { value: Math.cos((OUTLINE_GROUP_CREASE_DEG * Math.PI) / 180) }, uShow: { value: 1 },
        tSceneDepth: { value: null }, uHasSceneDepth: { value: 0 }, uNear: { value: 0.1 }, uFar: { value: 1000 }, // 11g(G)
      },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: OUTLINE_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  override setSize(width: number, height: number): void {
    this.target.setSize(width, height);
    this.material.uniforms.uTexel!.value.set(1 / width, 1 / height);
  }

  /** Draws the model's shell normals and depth into `this.target` (also usable alone). */
  renderModel(renderer: THREE.WebGLRenderer): void {
    const scene = this.scene, cam = this.camera;
    const bg = scene.background, fog = scene.fog, mask = cam.layers.mask, ov = scene.overrideMaterial;
    const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
    (this.root ?? scene).traverse((o) => { // 11g(G): or only the root's
      const mats = o.userData.modelMaterials as { normal?: THREE.Material } | undefined;
      if (mats?.normal && (o as THREE.Mesh).isMesh && o.layers.isEnabled(MODEL_LAYER)) {
        swapped.push([o as THREE.Mesh, (o as THREE.Mesh).material]);
        (o as THREE.Mesh).material = mats.normal;
      }
    });
    scene.background = null;
    scene.fog = null;
    scene.overrideMaterial = null;
    cam.layers.set(MODEL_LAYER);
    const was = renderer.getRenderTarget();
    const clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(this.root ?? scene, cam); // 11g(G)
    renderer.setRenderTarget(was);
    renderer.setClearColor(clear, alpha);
    cam.layers.mask = mask;
    scene.background = bg;
    scene.fog = fog;
    scene.overrideMaterial = ov;
    for (const [m, mat] of swapped) m.material = mat;
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    if (this.target.width !== readBuffer.width || this.target.height !== readBuffer.height) this.setSize(readBuffer.width, readBuffer.height);
    this.renderModel(renderer);
    const u = this.material.uniforms;
    u.tDiffuse!.value = readBuffer.texture;
    u.uShow!.value = this.show;
    u.uDepthAbs!.value = OUTLINE_DEPTH_STEPS * this.worldPerStep;
    // 11g(G): the scene's depth, for what stands in front of the model.
    const cam = this.camera as THREE.PerspectiveCamera;
    const depth = this.sceneDepth && cam.isPerspectiveCamera ? readBuffer.depthTexture : null;
    u.tSceneDepth!.value = depth;
    u.uHasSceneDepth!.value = depth ? 1 : 0;
    if (depth) { u.uNear!.value = cam.near; u.uFar!.value = cam.far; }
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (this.clear) renderer.clear();
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.target.dispose();
    this.material.dispose();
    this.quad.dispose();
  }
}

/**
 * Half resolution: the renderer (and composer) at half the pixel ratio, the
 * canvas scaled up with nearest filtering. Returns the pixel ratio now used.
 */
export function setHalfRes(renderer: THREE.WebGLRenderer, basePixelRatio: number, on: boolean, composer?: { setPixelRatio(r: number): void }): number {
  const r = on ? basePixelRatio / 2 : basePixelRatio;
  renderer.setPixelRatio(r);
  composer?.setPixelRatio(r);
  renderer.domElement.style.imageRendering = on ? 'pixelated' : '';
  return r;
}
