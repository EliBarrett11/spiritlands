// Stage 11g (M): the model atlas. Every tile and decal a modelled building
// uses goes into one colour atlas (sRGB, with alpha) and one maps atlas of
// the same layout (R: glow, G: tribe mask), so each mesh has one material.
//
// Layout (docs/notes/stage-11g-model.md): slots in kit.ts SLOTS order, shelf
// packed (tallest first) into a 1024-wide canvas whose height is the next
// power of two (11h: all 35 slots use 1024×696, so 1024×1024 with about a
// third free for small extras), each in a cell with an 8-texel gutter, cells
// on 8-texel boundaries. A tile's gutter repeats the tile (wrapped), a strip's
// repeats it across and is clear above and below, a decal's is clear. The
// shader wraps a tile with fract() inside the tile's rect and reads the mip
// level from the unwrapped coordinate, so there is no seam at the wrap; mip
// levels are clamped to 3 (an 8-texel gutter is one texel there).
//
// The textures come from Part T's public/assets/buildings7/textures.json
// (tools/art7.mjs); a slot it lacks falls back to a flat colour.

import * as THREE from 'three';
import { ASSET_BASE } from '../assets';
import { SLOTS, TILE_SLOTS, type SlotId } from './kit';

/** Texels of gutter round every cell. */
export const ATLAS_GUTTER = 8;
/** The highest mip level the shader reads (the gutter is one texel there). */
export const ATLAS_MAX_LOD = 3;
export const ATLAS_WIDTH = 1024;

/** One slot's source: colour, and optional glow (grey) and tribe mask (grey: 255 takes the tribe colour). */
export interface SlotSource {
  colour: CanvasImageSource & { width: number; height: number };
  glow?: CanvasImageSource & { width: number; height: number };
  /** 11h(F): the glow takes the texel's own colour (cyan spirit light), not the warm firelight (maps atlas B). */
  glowSelf?: boolean;
  mask?: CanvasImageSource & { width: number; height: number };
}

export interface ModelAtlas {
  colour: THREE.Texture;
  maps: THREE.Texture;
  width: number;
  height: number;
  /** Per slot: [x, y, w, h] in texels of the inner rect (no gutter), top-left origin. */
  rects: [number, number, number, number][];
  /** Where the textures came from: 'buildings7' (Part T) or 'flat' (missing). */
  source: string;
  /** The tribe key's grey (sRGB 0..255) the masked texels are baked to. */
  keyGrey: number;
}

/** Flat colours for a missing texture (sRGB). */
const FLAT: Record<SlotId, string> = {
  thatch: '#d9a23c', logs: '#7a4a26', bark: '#7d4b27', planks: '#8a5530', rope: '#d4a54c', stones: '#8a857a',
  band_blue: '#2a3f9a', thatch_fringe: '#d9a23c', banner_door: '#e8d2a0', window: '#f0a030', feather_blue: '#2c4fb4',
  feather_teal: '#22c0b0', feather_cream: '#f0dcb0', crown_band: '#e0c070', lantern: '#e08830', dark: '#1e130d',
  // 11h(F): batch 2.
  woven: '#c89040', stone_floor: '#7a7570', standing_stone: '#857a6c', clay: '#94543a', clay_hot: '#d85a18', sand: '#af5e27',
  cloth_blue: '#2a3f9a', patchwork: '#c8b088', wet_wood: '#4a3020', banner_tall: '#2a3f9a', canoe_top: '#7a4a26',
  crossed_spears: '#7a4a26', diamond_glyph: '#30c8c0', flame_cyan: '#60f0f0', pennant: '#2a3f9a', spiral: '#857a6c',
  spirit_eye: '#2a3f9a', target: '#d9a23c', totem_face: '#857a6c',
};

/** The tribe key's grey when textures.json doesn't give one (the sprites' key level). */
export const FALLBACK_KEY_GREY = 214;

// ---------------------------------------------------------------------------
// Loading

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => resolve(null);
    im.src = url;
  });
}

const canvas = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  return c;
};

interface T7Json {
  palette?: string[];
  tribeKeyLevel?: number;
  tiles: Record<string, { file: string; size: [number, number]; mask?: string }>;
  decals: Record<string, { file: string; size: [number, number]; glow?: string; mask?: string; glowColour?: 'self' }>;
}

/** Part T's processed textures, or null if they aren't there. */
async function loadBuildings7(): Promise<{ sources: Partial<Record<SlotId, SlotSource>>; keyGrey: number } | null> {
  const base = `${ASSET_BASE}buildings7/`;
  const r = await fetch(`${base}textures.json`).catch(() => null);
  if (!r || !r.ok) return null;
  let j: T7Json;
  try { j = (await r.json()) as T7Json; } catch { return null; }
  const sources: Partial<Record<SlotId, SlotSource>> = {};
  const all = { ...j.tiles, ...j.decals } as Record<string, { file: string; glow?: string; mask?: string; glowColour?: 'self' }>;
  await Promise.all(Object.entries(all).map(async ([id, e]) => {
    if (!(SLOTS as readonly string[]).includes(id)) return;
    const colour = await loadImage(base + e.file);
    if (!colour) return;
    const glow = e.glow ? await loadImage(base + e.glow) : null;
    const mask = e.mask ? await loadImage(base + e.mask) : null;
    sources[id as SlotId] = { colour, glow: glow ?? undefined, mask: mask ?? undefined, glowSelf: e.glowColour === 'self' };
  }));
  return { sources, keyGrey: j.tribeKeyLevel ?? FALLBACK_KEY_GREY };
}

function flatSource(id: SlotId): SlotSource {
  const tile = TILE_SLOTS.includes(id);
  const c = canvas(tile ? 16 : 16, 16);
  const g = c.getContext('2d')!;
  g.fillStyle = FLAT[id];
  g.fillRect(0, 0, c.width, c.height);
  return { colour: c };
}

// ---------------------------------------------------------------------------
// Packing

/** Shelf-packs slot sizes into a fixed-width atlas; returns the inner rects and the height (a power of two). */
export function packRects(sizes: [number, number][], width = ATLAS_WIDTH, gutter = ATLAS_GUTTER): { rects: [number, number, number, number][]; height: number } {
  const align = (v: number) => Math.ceil(v / 8) * 8;
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b]![1] - sizes[a]![1] || a - b);
  const rects: [number, number, number, number][] = sizes.map(() => [0, 0, 0, 0]);
  let x = 0, y = 0, shelf = 0;
  for (const i of order) {
    const [w, h] = sizes[i]!;
    const cw = align(w + gutter * 2), ch = align(h + gutter * 2);
    if (x + cw > width) { x = 0; y += shelf; shelf = 0; }
    rects[i] = [x + gutter, y + gutter, w, h];
    x += cw;
    shelf = Math.max(shelf, ch);
  }
  let height = 8;
  while (height < y + shelf) height *= 2;
  return { rects, height };
}

/** Draws `src` into ctx at the rect, with the gutter wrapped (tiles), wrapped across only (strips) or left clear (decals). */
function drawCell(g: CanvasRenderingContext2D, src: CanvasImageSource & { width: number; height: number }, rect: number[], wrapX: boolean, wrapY: boolean): void {
  const [x, y, w, h] = rect as [number, number, number, number];
  g.imageSmoothingEnabled = false;
  const G = ATLAS_GUTTER;
  for (let dy = -1; dy <= 1; dy++) {
    if (dy !== 0 && !wrapY) continue;
    for (let dx = -1; dx <= 1; dx++) {
      if (dx !== 0 && !wrapX) continue;
      g.save();
      g.beginPath();
      g.rect(x - G, y - G, w + 2 * G, h + 2 * G);
      g.clip();
      g.drawImage(src, x + dx * w, y + dy * h, w, h);
      g.restore();
    }
  }
}

/** Builds the two atlases from the slot sources. */
export function buildAtlas(sources: Partial<Record<SlotId, SlotSource>>, source: string, keyGrey: number): ModelAtlas {
  const src = SLOTS.map((id) => sources[id] ?? flatSource(id));
  const sizes = src.map((s) => [s.colour.width, s.colour.height] as [number, number]);
  const { rects, height } = packRects(sizes);
  const cc = canvas(ATLAS_WIDTH, height), mc = canvas(ATLAS_WIDTH, height);
  const cg = cc.getContext('2d')!, mg = mc.getContext('2d')!;
  mg.fillStyle = '#000';
  mg.fillRect(0, 0, ATLAS_WIDTH, height);
  SLOTS.forEach((id, i) => {
    const s = src[i]!;
    const tile = TILE_SLOTS.includes(id);
    const strip = id === 'thatch_fringe';
    drawCell(cg, s.colour, rects[i]!, tile || strip, tile);
    // Maps: glow in R, mask in G, self-coloured glow also in B (drawn with 'lighter' so they add).
    mg.globalCompositeOperation = 'lighter';
    if (s.glow) { drawChannel(mg, s.glow, rects[i]!, tile || strip, tile, 0); }
    if (s.glow && s.glowSelf) { drawChannel(mg, s.glow, rects[i]!, tile || strip, tile, 2); }
    if (s.mask) { drawChannel(mg, s.mask, rects[i]!, tile || strip, tile, 1); }
    mg.globalCompositeOperation = 'source-over';
  });
  const mk = (c: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(c);
    t.flipY = false;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestMipmapLinearFilter;
    t.generateMipmaps = true;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.needsUpdate = true;
    return t;
  };
  return { colour: mk(cc, true), maps: mk(mc, false), width: ATLAS_WIDTH, height, rects, source, keyGrey };
}

/** Draws one grey map into one channel (0 R, 1 G, 2 B) of the maps atlas. */
function drawChannel(g: CanvasRenderingContext2D, src: CanvasImageSource & { width: number; height: number }, rect: number[], wrapX: boolean, wrapY: boolean, ch: number): void {
  const c = canvas(src.width, src.height);
  const cg = c.getContext('2d', { willReadFrequently: true })!;
  cg.drawImage(src, 0, 0);
  const d = cg.getImageData(0, 0, c.width, c.height);
  for (let k = 0; k < d.data.length; k += 4) {
    const v = d.data[k]!;
    d.data[k] = ch === 0 ? v : 0;
    d.data[k + 1] = ch === 1 ? v : 0;
    d.data[k + 2] = ch === 2 ? v : 0;
    d.data[k + 3] = 255;
  }
  cg.putImageData(d, 0, 0);
  drawCell(g, c, rect, wrapX, wrapY);
}

let cached: Promise<ModelAtlas> | null = null;

/** The model atlas (Part T's textures). Loaded once. */
export function loadModelAtlas(): Promise<ModelAtlas> {
  if (cached) return cached;
  cached = (async () => {
    const t7 = await loadBuildings7();
    if (t7 && Object.keys(t7.sources).length > 0) return buildAtlas(t7.sources, 'buildings7', t7.keyGrey);
    return buildAtlas({}, 'flat', FALLBACK_KEY_GREY);
  })();
  return cached;
}
