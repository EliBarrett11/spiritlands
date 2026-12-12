// Types for tools/outlines6.mjs (stage 11e, part B).
export interface ViewOutline {
  crop: [number, number, number, number];
  atlasRect: [number, number, number, number];
  w: number;
  h: number;
  /** 1 where the view has a pixel, w × h over the crop. */
  a: Uint8Array;
  source: 'A' | 'fallback';
}
export const IDS: string[];
export function isKey(r: number, g: number, b: number): boolean;
export function fallbackSplit(id: string): Promise<ViewOutline[]>;
export function loadOutlines(id: string): Promise<ViewOutline[]>;
