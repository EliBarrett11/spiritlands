// Stage 11i(1): weak textures at game size, fixed in the model shader (no new art).
// See docs/notes/stage-11i-textures.md.
//
// - Rope: drawn procedurally as turns of rope, each of twisted strands, in
//   the rope tile's own palette colours, quantised to the texel grid
//   (TEXELS_PER_STEP) so it stays pixel art. u runs along the rope in every
//   rope part (round the pole for a wrap, along a torus coil or loop tie).
//   Used for every tiled part in the `rope` slot.
// - Logs and bark: a bump from the tile's luminance (a normal perturbation
//   from the texel-to-texel gradient, constant per texel so the stepped light
//   steps on it), a little local contrast, and a per-part tint (a hash of
//   aPart: each log of a ring is its own part), deterministic.
// - Window and lantern: at night their glow is boosted (values above 1, for
//   bloom) and a small halo spills onto the frame texels next to the glow,
//   stepped in thirds.
//
// pixelLook.ts includes FX11I_VERT / FX11I_FRAG and calls the three hooks;
// PIXEL_LOOK.fx11i (uniform uFx11i) turns all of it off for comparison.
// Everything is additive: with uFx11i = 0 the shader is the 11h one.

import * as THREE from 'three';
import { slotIndex } from './kit';

/** Rope: the width of one turn (one rope's thickness) and the strand pitch along it, in texels (the art's strands were about 6). */
export const ROPE_TURN_TEXELS = 11;
export const ROPE_PITCH_TEXELS = 9;
/** Bark bump strength (normal tilt per unit of luminance step between neighbouring texels) and local contrast. */
export const BARK_BUMP = 2.6;
export const BARK_CONTRAST = 0.6;
/** Per-log tint: brightness spread (±half) and warm/cool spread. */
export const LOG_TINT_BRIGHT = 0.26;
export const LOG_TINT_WARM = 0.12;
/** Night glow boost on the glowing texels, and the halo on the texels round them. */
export const GLOW_BOOST_NIGHT = 0.35;
export const GLOW_HALO_NIGHT = 0.6;

/** The slots each effect applies to. */
export const ROPE_SLOT = slotIndex('rope');
export const BARK_SLOTS = [slotIndex('logs'), slotIndex('bark')] as const;
export const HALO_SLOTS = [slotIndex('window'), slotIndex('lantern')] as const;

/**
 * The rope tile's colours (its palette entries, sRGB, most to least used
 * apart), from the gap between strands to the highlight.
 */
export const ROPE_COLOURS_SRGB: [number, number, number][] = [
  [88, 37, 19], [125, 62, 26], [169, 69, 22], [204, 105, 33], [240, 148, 42], [249, 181, 59],
];

const lin = (c: [number, number, number]) => {
  const k = new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);
  return `vec3(${k.r.toFixed(4)}, ${k.g.toFixed(4)}, ${k.b.toFixed(4)})`;
};

/** The shader's hash13 (shaders.ts COMMON) on the CPU, in float64 (the GPU's float32 can differ in the last bits). */
export function hash13(x: number, y: number, z: number): number {
  const fr = (v: number) => v - Math.floor(v);
  let px = fr(x * 0.1031), py = fr(y * 0.1031), pz = fr(z * 0.1031);
  const d = px * (pz + 31.32) + py * (py + 31.32) + pz * (px + 31.32);
  px += d; py += d; pz += d;
  return fr((px + py) * pz);
}

/** A log part's brightness factor (the shader's per-log tint, warm/cool aside): a function of its part index only. */
export function logTintBrightness(part: number): number {
  return 1 + LOG_TINT_BRIGHT * (hash13(part, 1.7, 4.3) - 0.5);
}

export const FX11I_VERT_DECL = /* glsl */ `
  varying vec2 vI11i;      // 11i(1): slot, part
`;
export const FX11I_VERT_MAIN = /* glsl */ `
    vI11i = vec2(aMat.x, aPart); // 11i(1)
`;

export const FX11I_FRAG = /* glsl */ `
  // ---- 11i(1) ----
  uniform float uFx11i;
  varying vec2 vI11i;
  bool fx11iIs(float s) { return abs(vI11i.x - s) < 0.5; }
  float fx11iLum(vec4 rect, vec2 f, vec2 sizePx, vec2 off) {
    vec2 g = mod(floor(f) + off, sizePx) + 0.5;
    return dot(textureLod(uColour, (rect.xy + g) / uAtlasSize, 0.0).rgb, vec3(0.3, 0.55, 0.15));
  }
  // Rope from the tile UVs (steps), quantised to texels. u runs along the rope (round the pole
  // for a wrap, along a coil or tie), v across it: turns ROPE_TURN_TEXELS wide, each of twisted
  // strands (diagonal, ROPE_PITCH_TEXELS apart), shaded round in both directions and mapped to
  // the rope tile's palette colours.
  vec3 fx11iRope(vec2 uvSteps, float tps) {
    vec2 q = floor(uvSteps * tps) + 0.5;
    float turn = floor(q.y / ${ROPE_TURN_TEXELS.toFixed(1)});
    float yt = fract(q.y / ${ROPE_TURN_TEXELS.toFixed(1)});
    float ph = (q.x + q.y * 1.1 + turn * ${(ROPE_PITCH_TEXELS * 0.5).toFixed(1)}) / ${ROPE_PITCH_TEXELS.toFixed(1)};
    float strand = floor(ph);
    float d = fract(ph);
    float fib = hash13(vec3(q.x, q.y, strand)) - 0.5;
    float v = pow(sin(3.14159 * d), 0.6) * (0.35 + 0.65 * pow(sin(3.14159 * yt), 0.5)) + fib * 0.12;
    v *= mod(strand, 3.0) < 0.5 ? 0.82 : 1.0;
    float k = floor(clamp(v, 0.0, 0.999) * 6.0);
    return k < 0.5 ? ${lin(ROPE_COLOURS_SRGB[0]!)} : k < 1.5 ? ${lin(ROPE_COLOURS_SRGB[1]!)} : k < 2.5 ? ${lin(ROPE_COLOURS_SRGB[2]!)} :
      k < 3.5 ? ${lin(ROPE_COLOURS_SRGB[3]!)} : k < 4.5 ? ${lin(ROPE_COLOURS_SRGB[4]!)} : ${lin(ROPE_COLOURS_SRGB[5]!)};
  }
  // Surface colour: rope strands; bark local contrast and per-log tint.
  vec3 fx11iSurface(vec3 rgb, float mode, vec4 rect, vec2 f, vec2 sizePx, float lod) {
    if (uFx11i < 0.5 || mode > 0.5) return rgb;
    float near = 1.0 - smoothstep(1.0, 2.0, lod);
    if (fx11iIs(${ROPE_SLOT}.0)) return mix(rgb, fx11iRope(vUv, uTPS), near);
    if (fx11iIs(${BARK_SLOTS[0]}.0) || fx11iIs(${BARK_SLOTS[1]}.0)) {
      float l0 = fx11iLum(rect, f, sizePx, vec2(0.0));
      float la = 0.25 * (fx11iLum(rect, f, sizePx, vec2(1.0, 0.0)) + fx11iLum(rect, f, sizePx, vec2(-1.0, 0.0))
        + fx11iLum(rect, f, sizePx, vec2(0.0, 1.0)) + fx11iLum(rect, f, sizePx, vec2(0.0, -1.0)));
      rgb *= clamp(1.0 + ${BARK_CONTRAST.toFixed(2)} * (l0 - la) / max(la, 0.02) * near, 0.55, 1.5);
      float h1 = hash13(vec3(vI11i.y, 1.7, 4.3)), h2 = hash13(vec3(vI11i.y, 8.1, 2.9));
      rgb *= (1.0 + ${LOG_TINT_BRIGHT.toFixed(3)} * (h1 - 0.5)) * mix(vec3(1.0 + ${LOG_TINT_WARM.toFixed(3)}, 1.0, 1.0 - ${LOG_TINT_WARM.toFixed(3)}),
        vec3(1.0 - ${LOG_TINT_WARM.toFixed(3)} * 0.5, 1.0, 1.0 + ${LOG_TINT_WARM.toFixed(3)} * 0.5), h2);
    }
    return rgb;
  }
  // Bark bump: tilt the normal by the luminance gradient (per texel), in the surface's texel frame.
  vec3 fx11iBump(vec3 n, float mode, vec4 rect, vec2 f, vec2 px, vec2 sizePx, float lod) {
    vec3 dp1 = dFdx(vWorld), dp2 = dFdy(vWorld);
    vec2 du1 = dFdx(px), du2 = dFdy(px);
    if (uFx11i < 0.5 || mode > 0.5 || !(fx11iIs(${BARK_SLOTS[0]}.0) || fx11iIs(${BARK_SLOTS[1]}.0))) return n;
    vec3 p2 = cross(dp2, n), p1 = cross(n, dp1);
    vec3 T = p2 * du1.x + p1 * du2.x, B = p2 * du1.y + p1 * du2.y;
    float im = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-12));
    // Two texels either side: the cracks and ridges, not the single-texel speckle.
    float gx = fx11iLum(rect, f, sizePx, vec2(2.0, 0.0)) - fx11iLum(rect, f, sizePx, vec2(-2.0, 0.0))
      + 0.5 * (fx11iLum(rect, f, sizePx, vec2(1.0, 0.0)) - fx11iLum(rect, f, sizePx, vec2(-1.0, 0.0)));
    float gy = fx11iLum(rect, f, sizePx, vec2(0.0, 2.0)) - fx11iLum(rect, f, sizePx, vec2(0.0, -2.0))
      + 0.5 * (fx11iLum(rect, f, sizePx, vec2(0.0, 1.0)) - fx11iLum(rect, f, sizePx, vec2(0.0, -1.0)));
    float near = 1.0 - smoothstep(1.0, 2.0, lod);
    return normalize(n - ${BARK_BUMP.toFixed(2)} * near * (gx * T + gy * B) * im);
  }
  // Night glow: a boost on the glowing texels, a stepped halo on the texels round them.
  vec3 fx11iGlow(vec3 up, vec4 rect, vec2 f, vec2 sizePx, float glow, float burn) {
    if (uFx11i < 0.5 || uGlow <= 0.0 || burn > 0.5 || !(fx11iIs(${HALO_SLOTS[0]}.0) || fx11iIs(${HALO_SLOTS[1]}.0))) return vec3(0.0);
    float night = 1.0 - smoothstep(-0.12, 0.28, dot(up, uSunDir));
    if (night < 0.01) return vec3(0.0);
    float halo = 0.0;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.7854;
      for (int r = 2; r <= 3; r++) {
        vec2 g = clamp(floor(f) + floor(vec2(cos(a), sin(a)) * float(r) + 0.5), vec2(0.0), sizePx - 1.0) + 0.5;
        halo = max(halo, textureLod(uMaps, (rect.xy + g) / uAtlasSize, 0.0).r * (r == 2 ? 1.0 : 0.6));
      }
    }
    halo = floor(max(halo - glow, 0.0) * 3.0 + 0.5) / 3.0;
    return vec3(1.0, 0.56, 0.2) * (glow * ${GLOW_BOOST_NIGHT.toFixed(2)} + halo * ${GLOW_HALO_NIGHT.toFixed(2)}) * night * uGlow;
  }
  // ---- end 11i(1) ----
`;
