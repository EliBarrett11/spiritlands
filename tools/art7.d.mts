// Types for tools/art7.mjs (stage 11g part T, 11h part F): what the tests read.
export const PALETTE_SIZE: number;
export const SEAM_BLEND: number;
export const DECAL_TEXELS_PER_STEP: number;
export const TRIBE_KEY_LEVEL: number;
export type GlowRule = 'warm' | 'ember' | 'cyan' | 'flame';
export const TILES: Record<string, {
  size: [number, number]; band?: boolean; mask?: boolean; blend?: number; tone?: [number, number, number];
  glow?: GlowRule; glowGain?: number; zoom?: number; periodic?: boolean;
}>;
export const DECALS: Record<string, {
  steps: number; by: 'w' | 'h'; wrapX?: boolean; mask?: boolean; glow?: [number, number, number, number] | GlowRule; glowSelf?: boolean;
}>;
export const GLOW_RULES: Record<GlowRule, { test: (r: number, g: number, b: number, hue: number) => boolean; lum: [number, number] }>;
/** Wrap seam measures on one axis (0 = x, 1 = y) of an RGBA image; see tools/art7.mjs. */
export function seamRatio(img: { w: number; h: number; data: ArrayLike<number> }, axis: number): { mean: number; p90: number; band: number };
