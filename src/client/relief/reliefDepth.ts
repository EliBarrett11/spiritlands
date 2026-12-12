// Stage 11c (relief): the depth maps the depth relief is pushed out by.
//
// One single-channel texture the size of the packed sprite atlas holds a
// depth value (0 far .. 1 near, toward the painted viewer) for every picture
// that can be drawn as relief: the trees, the stump, the wood pile and every
// finished building picture. It shares the atlas's UVs, so a relief vertex
// looks its depth up at its own texture position.
//
// Where the art pipeline made a depth map (atlas.json `maps.depth`, a grey
// picture the size of the processed frame: white near, black far; a
// hand-made art/raw/depth/<id>.png wins over the generated one in the
// pipeline) it is loaded over the region. Until then, and for anything
// without one, a fallback is worked out here from the picture itself: a
// smooth bulge from each opaque pixel's distance to the picture's edge,
// plus a little detail from its brightness, blurred.

import * as THREE from 'three';
import { ASSET_BASE, type Atlas } from '../assets';
import type { PackedAtlas, SpriteFrame } from '../spriteAtlas';

/** Props drawn as relief: the three trees, the stump and the wood pile. */
export const RELIEF_PROPS = ['tree_orange', 'tree_spirit', 'tree_pine', 'stump', 'woodpile'] as const;

/** How the fallback depth is made (see fallbackDepth). */
export const FALLBACK_DEPTH = {
  /** Share of the brightest-detail (brightness minus its blur) added on top of the bulge. */
  detail: 0.18,
  /** Blur radius of the brightness used for the detail, in pixels of the frame. */
  detailBlur: 6,
  /** Final blur radius (two box passes), in pixels of the frame. */
  blur: 2,
  /** The bulge reaches full depth this many pixels in from the edge, at most (a share of the frame's smaller side). */
  reach: 0.34,
} as const;

/**
 * The fallback depth of one picture: `rgba` is w x h RGBA rows (any row
 * order; the result uses the same). Returns 0..1 per pixel, 0 outside the
 * picture. Pure, for tests.
 */
export function fallbackDepth(rgba: ArrayLike<number>, w: number, h: number): Float32Array {
  const n = w * h;
  const inside = new Uint8Array(n);
  for (let i = 0; i < n; i++) inside[i] = rgba[i * 4 + 3]! >= 128 ? 1 : 0;
  // Chamfer distance (3-4) to the nearest transparent pixel or the frame's border.
  const INF = 1e9;
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = inside[i] ? INF : 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!inside[i]) continue;
      let v = d[i]!;
      v = Math.min(v, x > 0 ? d[i - 1]! + 3 : 3);
      v = Math.min(v, y > 0 ? d[i - w]! + 3 : 3);
      v = Math.min(v, x > 0 && y > 0 ? d[i - w - 1]! + 4 : 4);
      v = Math.min(v, x < w - 1 && y > 0 ? d[i - w + 1]! + 4 : 4);
      d[i] = v;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!inside[i]) continue;
      let v = d[i]!;
      v = Math.min(v, x < w - 1 ? d[i + 1]! + 3 : 3);
      v = Math.min(v, y < h - 1 ? d[i + w]! + 3 : 3);
      v = Math.min(v, x < w - 1 && y < h - 1 ? d[i + w + 1]! + 4 : 4);
      v = Math.min(v, x > 0 && y < h - 1 ? d[i + w - 1]! + 4 : 4);
      d[i] = v;
    }
  }
  let maxD = 0;
  for (let i = 0; i < n; i++) if (inside[i] && d[i]! > maxD) maxD = d[i]!;
  const reach = Math.max(3, Math.min(maxD / 3, Math.min(w, h) * FALLBACK_DEPTH.reach));
  // A round bulge: steep at the edge, flat on top.
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!inside[i]) continue;
    const t = Math.min(1, d[i]! / 3 / reach);
    out[i] = Math.sqrt(1 - (1 - t) * (1 - t));
  }
  // Detail: brightness above its own blur stands out a little (leaves, thatch tiers).
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    lum[i] = inside[i] ? (rgba[i * 4]! * 0.3 + rgba[i * 4 + 1]! * 0.55 + rgba[i * 4 + 2]! * 0.15) / 255 : 0;
  }
  const lumBlur = boxBlurMasked(boxBlurMasked(lum, inside, w, h, FALLBACK_DEPTH.detailBlur), inside, w, h, FALLBACK_DEPTH.detailBlur);
  for (let i = 0; i < n; i++) {
    if (inside[i]) out[i] = out[i]! + (lum[i]! - lumBlur[i]!) * FALLBACK_DEPTH.detail * out[i]!;
  }
  // Blurred (over every pixel, so the edge softens outward too), then clamped.
  const all = new Uint8Array(n).fill(1);
  const blurred = boxBlurMasked(boxBlurMasked(out, all, w, h, FALLBACK_DEPTH.blur), all, w, h, FALLBACK_DEPTH.blur);
  for (let i = 0; i < n; i++) blurred[i] = Math.max(0, Math.min(1, blurred[i]!));
  return blurred;
}

/** A box blur of radius r that averages only pixels inside the mask (and writes only those). */
function boxBlurMasked(src: Float32Array, mask: Uint8Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let s = 0, c = 0;
    for (let x = -r; x < w + r; x++) {
      const xa = x + r, xr = x - r - 1;
      if (xa < w && xa >= 0 && mask[y * w + xa]) { s += src[y * w + xa]!; c++; }
      if (xr >= 0 && xr < w && mask[y * w + xr]) { s -= src[y * w + xr]!; c--; }
      if (x >= 0 && x < w) tmp[y * w + x] = c > 0 ? s / c : 0;
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0, c = 0;
    for (let y = -r; y < h + r; y++) {
      const ya = y + r, yr = y - r - 1;
      if (ya < h && ya >= 0 && mask[ya * w + x]) { s += tmp[ya * w + x]!; c++; }
      if (yr >= 0 && yr < h && mask[yr * w + x]) { s -= tmp[yr * w + x]!; c--; }
      if (y >= 0 && y < h) out[y * w + x] = mask[y * w + x] ? (c > 0 ? s / c : 0) : 0;
    }
  }
  return out;
}

/** Where each relief picture's depth comes from: the pipeline's map (a path under the assets) or 'fallback'. */
export function depthSources(atlas: Atlas | null, buildings: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  const mapOf = (e: unknown): string | null => {
    const m = (e as { maps?: { depth?: unknown } } | undefined)?.maps?.depth;
    return typeof m === 'string' && m.length > 0 ? m : null;
  };
  for (const id of RELIEF_PROPS) out.set(id, mapOf(atlas?.sprites?.[id]) ?? 'fallback');
  for (const id of buildings) out.set(`${id}.front`, mapOf(atlas?.views?.[id]) ?? 'fallback');
  return out;
}

/** The relief depth texture, and which atlas frames have depth in it. */
export interface ReliefDepth {
  texture: THREE.DataTexture;
  frames: Set<SpriteFrame>;
  /** Atlas set id -> where its depth came from ('fallback' or a map path), filled in as maps load. */
  sources: Map<string, string>;
  /** Resolves once every pipeline map has been loaded (or failed and kept its fallback). */
  ready: Promise<void>;
}

/**
 * Builds the relief depth texture for `ids` (atlas set ids). Must run while
 * the packed atlas still has its pixels (before EntityView builds the
 * stage 11 depth map, which drops them).
 */
export function buildReliefDepth(packed: PackedAtlas, atlas: Atlas | null, buildings: readonly string[]): ReliefDepth {
  const W = packed.width, H = packed.height;
  const data = new Uint8Array(W * H);
  const frames = new Set<SpriteFrame>();
  const sources = depthSources(atlas, buildings);
  const px = packed.pixels;
  const regions: { id: string; f: SpriteFrame; x0: number; y0: number }[] = [];
  for (const id of sources.keys()) {
    const f = packed.sets.get(id)?.frames[0];
    if (!f) continue;
    const x0 = Math.round(f.u0 * W), y0 = Math.round(f.v0 * H);
    regions.push({ id, f, x0, y0 });
    frames.add(f);
    if (!px) continue;
    // The packed pixels run bottom row first; the depth keeps that order.
    const rgba = new Uint8Array(f.w * f.h * 4);
    for (let y = 0; y < f.h; y++) rgba.set(px.subarray(((y0 + y) * W + x0) * 4, ((y0 + y) * W + x0 + f.w) * 4), y * f.w * 4);
    const dep = fallbackDepth(rgba, f.w, f.h);
    for (let y = 0; y < f.h; y++) {
      for (let x = 0; x < f.w; x++) data[(y0 + y) * W + x0 + x] = Math.round(dep[y * f.w + x]! * 255);
    }
  }
  const texture = new THREE.DataTexture(data, W, H, THREE.RedFormat, THREE.UnsignedByteType);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  // The pipeline's maps (and hand-made ones it passes on) replace the fallback where they exist.
  const loads = regions.filter((r) => sources.get(r.id) !== 'fallback').map(async (r) => {
    const path = sources.get(r.id)!;
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      if (typeof Image === 'undefined') { resolve(null); return; }
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = `${ASSET_BASE}${path}`;
    });
    if (!img) { sources.set(r.id, 'fallback'); return; }
    const c = document.createElement('canvas');
    c.width = r.f.w;
    c.height = r.f.h;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0, r.f.w, r.f.h);
    const d = g.getImageData(0, 0, r.f.w, r.f.h).data;
    for (let y = 0; y < r.f.h; y++) {
      // Picture rows go down; the texture's go up.
      const row = (r.y0 + r.f.h - 1 - y) * W + r.x0;
      for (let x = 0; x < r.f.w; x++) data[row + x] = d[(y * r.f.w + x) * 4]!;
    }
    texture.needsUpdate = true;
  });
  return { texture, frames, sources, ready: Promise.all(loads).then(() => undefined) };
}
