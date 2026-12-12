// Types for tools/art7.mjs (stage 11g, part T): what the tests read.
export const PALETTE_SIZE: number;
export const SEAM_BLEND: number;
export const DECAL_TEXELS_PER_STEP: number;
export const TRIBE_KEY_LEVEL: number;
export const TILES: Record<string, { size: [number, number]; band?: boolean; mask?: boolean; blend?: number }>;
export const DECALS: Record<string, { steps: number; by: 'w' | 'h'; wrapX?: boolean; mask?: boolean; glow?: [number, number, number, number] }>;
/** Wrap seam measures on one axis (0 = x, 1 = y) of an RGBA image; see tools/art7.mjs. */
export function seamRatio(img: { w: number; h: number; data: ArrayLike<number> }, axis: number): { mean: number; p90: number; band: number };
