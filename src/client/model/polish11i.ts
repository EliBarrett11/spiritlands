// Stage 11i (items 2-4): grounding and tone fixes in the model shader.
//
// - Base occlusion: walls darken a little where they meet the ground, by the
//   vertex's height in the model (steps) and only on upright faces (floors,
//   decks and the yard sand keep their light). Stepped in BASE_AO_BANDS so it
//   reads as pixel art, not a smooth gradient.
// - Stone floor: the Spirit Circle's `stone_floor` tile is a cool mid grey
//   (mean sRGB 110, 99, 103); the painting's floor is warm sandstone. The tile
//   is lifted and warmed in the shader (no new art).
//
// pixelLook.ts has only the hooks, marked `11i(2)`. Behind `uFx11i` with the
// other 11i shader fixes.

import { SLOTS, type SlotId } from './kit';

/** Height of the darkened band at the wall foot (steps; a Kin is 0.6 steps tall). */
export const BASE_AO_HEIGHT = 0.34;
/** How dark the very foot of a wall gets (share of its light taken away). */
export const BASE_AO_DARK = 0.5;
/** Bands the darkening is stepped in. */
export const BASE_AO_BANDS = 3;
/** The stone floor's lift (linear multiplier per channel): toward warm sandstone. */
export const STONE_FLOOR_LIFT: [number, number, number] = [2.6, 2.1, 1.35];

const slotIndex = (s: SlotId) => SLOTS.indexOf(s);
export const STONE_FLOOR_SLOT = slotIndex('stone_floor');

/** Darkening at local height `y` (steps) for a face whose normal is `upright` (0 flat, 1 a wall). Pure, mirrors the GLSL. */
export function baseAO(y: number, upright: number): number {
  const t = Math.min(1, Math.max(0, y / BASE_AO_HEIGHT));
  const s = t * t * (3 - 2 * t);
  const k = Math.ceil((1 - s) * BASE_AO_BANDS - 1e-6) / BASE_AO_BANDS;
  return 1 - BASE_AO_DARK * k * upright * upright;
}

/** GLSL, after FX11I_FRAG (uses vI11i, uFx11i). */
export const POLISH11I_FRAG = /* glsl */ `
  vec3 polishSurface(vec3 rgb, float mode) {
    if (uFx11i < 0.5 || mode > 0.5) return rgb;
    if (abs(vI11i.x - ${STONE_FLOOR_SLOT}.0) < 0.5) rgb *= vec3(${STONE_FLOOR_LIFT.map((v) => v.toFixed(3)).join(', ')});
    return rgb;
  }
  float polishBaseAO(float y, vec3 n, vec3 gn) {
    if (uFx11i < 0.5) return 1.0;
    float up = 1.0 - abs(dot(n, gn));
    float s = smoothstep(0.0, ${BASE_AO_HEIGHT.toFixed(3)}, y);
    float k = ceil((1.0 - s) * ${BASE_AO_BANDS}.0 - 1e-6) / ${BASE_AO_BANDS}.0;
    return 1.0 - ${BASE_AO_DARK.toFixed(3)} * k * up * up;
  }
`;
