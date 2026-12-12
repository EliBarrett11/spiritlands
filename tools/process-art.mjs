#!/usr/bin/env node
// Spiritlands art pipeline.
//
// Reads art/manifest.json, finds each raw image in art/raw/ (matching names
// loosely), keys out the magenta background, trims, scales and aligns sprites
// and animation frames, makes textures seamless, and writes everything to
// public/assets/ plus public/assets/atlas.json.
//
// Usage: npm run art
//   node tools/process-art.mjs [--raw dir] [--out dir] [--manifest file]

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

// ---------------------------------------------------------------------------
// Constants

/**
 * People come out this many pixels tall. Pixel-grid art (v3 stand-ins) lands
 * near it on a whole number of its own art pixels (see detectGrid); the
 * detailed v4 art is scaled smoothly to exactly this.
 */
export const UNIT_HEIGHT = 128;
export const TREE_HEIGHT = 256; // trees are scaled to this many pixels tall
export const PROP_WIDTH = 192; // props (stump, wood pile) are scaled to this many pixels wide
export const BUILDING_WIDTH = 320; // buildings are scaled to this many pixels wide
export const TEXTURE_SIZE = 1024;
export const ICON_SIZE = 128;
/** Stage 8: unit portraits for the selection panel, this many pixels square. */
export const PORTRAIT_SIZE = 64;
/** A portrait is the top of the unit's picture: this share of its height (head and shoulders). */
export const PORTRAIT_SHARE = 0.42;
export const ANIM_FPS = 8;
/** How far a unit's height may land from UNIT_HEIGHT on the art's own grid before even cells are used instead. */
export const UNIT_TOLERANCE = 0.06;

/** Distance from pure magenta (255, 0, 255) below which a pixel is background. */
const KEY_TOLERANCE = 110;
/** Edge pixels this close to magenta are removed too (they're mostly background). */
const FRINGE_REMOVE = 160;
/** Edge pixels with at least this much magenta spill (min(r, b) - g) get cleaned. */
const FRINGE_SPILL = 24;
/** Magenta spill (min(r, b) - g) above which a magenta-hued pixel gets despilled, and the ramp to full strength. */
const DESPILL_START = 28;
const DESPILL_RAMP = 25;
/** Opaque islands smaller than this fraction of the image area are treated as noise. */
const SPECK_FRACTION = 0.00003;

import { processSheet, processStages, autoBase, WIND_ALPHA_MIN, WIND_ALPHA_MAX } from './anim-sheets.mjs';
import { buildings3d, buildings6, propDepth, unitDepthStrip } from './art3d.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------------------
// Small image helpers. An image is { w, h, data: Uint8ClampedArray RGBA }.

export function makeImage(w, h) {
  return { w, h, data: new Uint8ClampedArray(w * h * 4) };
}

export async function loadImage(path) {
  const { data, info } = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length) };
}

export function toSharp(img) {
  return sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length), {
    raw: { width: img.w, height: img.h, channels: 4 },
  });
}

export async function savePng(img, path) {
  mkdirSync(dirname(path), { recursive: true });
  await toSharp(img).png({ compressionLevel: 9 }).toFile(path);
}

export async function resizeImage(img, w, h, kernel = 'mitchell') {
  if (w === img.w && h === img.h) return img;
  const { data, info } = await toSharp(img)
    .resize(w, h, { kernel, fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length) };
}

export function crop(img, x, y, w, h) {
  const out = makeImage(w, h);
  for (let yy = 0; yy < h; yy++) {
    const sy = y + yy;
    if (sy < 0 || sy >= img.h) continue;
    for (let xx = 0; xx < w; xx++) {
      const sx = x + xx;
      if (sx < 0 || sx >= img.w) continue;
      const s = (sy * img.w + sx) * 4;
      const d = (yy * w + xx) * 4;
      out.data[d] = img.data[s];
      out.data[d + 1] = img.data[s + 1];
      out.data[d + 2] = img.data[s + 2];
      out.data[d + 3] = img.data[s + 3];
    }
  }
  return out;
}

export function blit(dst, src, dx, dy) {
  for (let y = 0; y < src.h; y++) {
    const ty = dy + y;
    if (ty < 0 || ty >= dst.h) continue;
    for (let x = 0; x < src.w; x++) {
      const tx = dx + x;
      if (tx < 0 || tx >= dst.w) continue;
      const s = (y * src.w + x) * 4;
      if (src.data[s + 3] === 0) continue;
      const d = (ty * dst.w + tx) * 4;
      dst.data[d] = src.data[s];
      dst.data[d + 1] = src.data[s + 1];
      dst.data[d + 2] = src.data[s + 2];
      dst.data[d + 3] = src.data[s + 3];
    }
  }
}

/** Bounding box of pixels with alpha > 0, or null if empty. */
export function contentBounds(img) {
  let x0 = img.w, y0 = img.h, x1 = -1, y1 = -1;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (img.data[(y * img.w + x) * 4 + 3] > 0) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// ---------------------------------------------------------------------------
// Magenta keying

function magentaDistance(r, g, b) {
  const dr = 255 - r, db = 255 - b;
  return Math.sqrt(dr * dr + g * g + db * db);
}

/**
 * Drop shadows painted on the magenta background come out as dark magenta
 * (red and blue equal, almost no green). They are background too.
 */
export function isMagentaShadow(r, g, b) {
  const lo = Math.min(r, b), hi = Math.max(r, b);
  return lo > 24 && g <= lo * 0.18 && hi - lo <= hi * 0.2;
}

/**
 * Keys out the magenta background in place. Handles a background that drifts
 * between roughly (244, 22, 249) and (255, 0, 255), then cleans the pink
 * fringe on edge pixels and removes tiny stray specks.
 */
export function keyMagenta(img, { speckPx } = {}) {
  const { w, h, data } = img;
  const n = w * h;
  const bg = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (data[p + 3] < 8 || magentaDistance(data[p], data[p + 1], data[p + 2]) < KEY_TOLERANCE
        || isMagentaShadow(data[p], data[p + 1], data[p + 2])) bg[i] = 1;
  }

  // Distance (in pixels, up to 3) to the nearest background pixel.
  const near = new Uint8Array(n).fill(255);
  for (let i = 0; i < n; i++) if (bg[i]) near[i] = 0;
  for (let pass = 1; pass <= 3; pass++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (near[i] !== 255) continue;
        if ((x > 0 && near[i - 1] === pass - 1) || (x < w - 1 && near[i + 1] === pass - 1) ||
            (y > 0 && near[i - w] === pass - 1) || (y < h - 1 && near[i + w] === pass - 1)) {
          near[i] = pass;
        }
      }
    }
  }

  // Fringe pass 1: edge pixels that are still mostly magenta become background.
  for (let i = 0; i < n; i++) {
    if (bg[i] || near[i] > 1) continue;
    const p = i * 4;
    if (magentaDistance(data[p], data[p + 1], data[p + 2]) < FRINGE_REMOVE) bg[i] = 1;
  }

  // Fringe pass 2: pull partly-magenta edge pixels toward clean neighbours.
  const spill = (p) => Math.min(data[p], data[p + 2]) - data[p + 1];
  const fixed = new Uint8ClampedArray(data);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (bg[i] || near[i] > 3) continue;
      const p = i * 4;
      const s = spill(p);
      if (s < FRINGE_SPILL) continue;
      let sr = 0, sg = 0, sb = 0, cnt = 0;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (bg[j]) continue;
          const q = j * 4;
          if (spill(q) >= FRINGE_SPILL) continue;
          sr += data[q]; sg += data[q + 1]; sb += data[q + 2]; cnt++;
        }
      }
      if (cnt > 0) {
        // Blend toward the clean neighbour colour; the more spill, the stronger.
        const t = Math.min(1, s / 120 + 0.35);
        fixed[p] = data[p] * (1 - t) + (sr / cnt) * t;
        fixed[p + 1] = data[p + 1] * (1 - t) + (sg / cnt) * t;
        fixed[p + 2] = data[p + 2] * (1 - t) + (sb / cnt) * t;
      } else {
        // No clean neighbour: desaturate the magenta cast away.
        const g = data[p + 1];
        fixed[p] = g + (data[p] - g) * 0.25;
        fixed[p + 2] = g + (data[p + 2] - g) * 0.25;
      }
    }
  }
  data.set(fixed);

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (bg[i]) {
      data[p] = data[p + 1] = data[p + 2] = data[p + 3] = 0;
      continue;
    }
    // Despill: translucent art (smoke, glows, swoosh trails) has the magenta
    // background baked into its colour. Remove the magenta part from pixels
    // whose hue is clearly magenta; real reds, pinks and lavenders are not
    // magenta-hued enough (red and blue far apart, or little spill) to change.
    const r = data[p], g = data[p + 1], b = data[p + 2];
    const lo = Math.min(r, b), hi = Math.max(r, b);
    const spillAmt = lo - g;
    if (spillAmt > DESPILL_START && hi - lo < hi * 0.3) {
      const k = Math.min(1, (spillAmt - DESPILL_START) / DESPILL_RAMP);
      data[p] = r - spillAmt * k;
      data[p + 2] = b - spillAmt * k;
    }
  }
  // Stage 11e: the v6 sheets keep small loose bits (sparks, feather tips) for the split to place (`speckPx`).
  removeSpecks(img, speckPx ?? Math.max(6, Math.round(n * SPECK_FRACTION)));
  return img;
}

/** Clears 8-connected opaque islands smaller than minArea pixels. */
export function removeSpecks(img, minArea) {
  const { w, h, data } = img;
  const n = w * h;
  const label = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  const members = [];
  for (let start = 0; start < n; start++) {
    if (label[start] !== -1 || data[start * 4 + 3] === 0) continue;
    let sp = 0;
    stack[sp++] = start;
    label[start] = start;
    members.length = 0;
    while (sp > 0) {
      const i = stack[--sp];
      members.push(i);
      const x = i % w, y = (i / w) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (label[j] !== -1 || data[j * 4 + 3] === 0) continue;
          label[j] = start;
          stack[sp++] = j;
        }
      }
    }
    if (members.length < minArea) {
      for (const i of members) data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = data[i * 4 + 3] = 0;
    }
  }
}

/** Makes alpha either 0 or 255, which keeps pixel art edges crisp after scaling. */
export function hardenAlpha(img, threshold = 110) {
  const d = img.data;
  for (let p = 0; p < d.length; p += 4) {
    if (d[p + 3] < threshold) d[p] = d[p + 1] = d[p + 2] = d[p + 3] = 0;
    else if (d[p + 3] < 255) {
      // Un-premultiply look: sharp outputs straight alpha, so just make it opaque.
      d[p + 3] = 255;
    }
  }
  return img;
}

/** Counts opaque pixels that still look magenta (used by tests and the report). */
export function countMagentaPixels(img) {
  let c = 0;
  for (let p = 0; p < img.data.length; p += 4) {
    if (img.data[p + 3] === 0) continue;
    const r = img.data[p], g = img.data[p + 1], b = img.data[p + 2];
    if (r > 180 && b > 180 && g < 90 && Math.min(r, b) - g > 120) c++;
  }
  return c;
}

// ---------------------------------------------------------------------------
// Pixel grid: AI-made "pixel art" draws each art pixel as a block of several
// image pixels (about 4 to 8), with noise inside the blocks and blended
// edges. Smooth resizing smears those blocks together. Instead we find the
// block size and offset, then take one colour per block.

/** Edge energy along one axis: how much the image changes between neighbouring columns (axis 0) or rows (axis 1). */
export function edgeEnergy(img, axis) {
  const { w, h, data } = img;
  const len = axis === 0 ? w - 1 : h - 1;
  const e = new Float64Array(Math.max(0, len));
  for (let y = 0; y < h - (axis === 1 ? 1 : 0); y++) {
    for (let x = 0; x < w - (axis === 0 ? 1 : 0); x++) {
      const p = (y * w + x) * 4;
      const q = axis === 0 ? p + 4 : p + w * 4;
      if (data[p + 3] === 0 && data[q + 3] === 0) continue;
      const d = Math.abs(data[p] - data[q]) + Math.abs(data[p + 1] - data[q + 1]) + Math.abs(data[p + 2] - data[q + 2])
        + Math.abs(data[p + 3] - data[q + 3]);
      e[axis === 0 ? x : y] += d;
    }
  }
  return e;
}

/**
 * The best set of cuts along one axis with block widths between dMin and dMax:
 * dynamic programming that puts cuts on strong edges. Every cut earns its
 * edge energy minus the average energy, so cuts on flat colour cost score.
 * Returns the cut positions (0 and the length included) and the score.
 */
export function bestCuts(e, dMin, dMax, lambdaK = 1) {
  const L = e.length + 1; // pixels along the axis
  let mean = 0;
  for (const v of e) mean += v;
  mean = (mean / Math.max(1, e.length)) * lambdaK;
  const best = new Float64Array(L + 1).fill(-Infinity);
  const from = new Int32Array(L + 1).fill(-1);
  best[0] = 0;
  for (let t = 1; t <= L; t++) {
    const gain = t < L ? e[t - 1] - mean : 0;
    let b = -Infinity, f = -1;
    for (let d = dMin; d <= dMax; d++) {
      const s = t - d;
      if (s < 0) {
        // A partial block at the start.
        if (t <= dMax && 0 > b) { b = 0; f = 0; }
        continue;
      }
      if (best[s] > b) { b = best[s]; f = s; }
    }
    if (f < 0) continue;
    best[t] = b + gain;
    from[t] = f;
  }
  // A partial block at the end is fine too.
  let end = L, score = best[L];
  for (let t = Math.max(1, L - dMax + 1); t < L; t++) if (best[t] > score) { score = best[t]; end = t; }
  const cuts = [L];
  if (end !== L) cuts.push(end);
  for (let t = end; t > 0; t = from[t]) cuts.push(from[t]);
  cuts.reverse();
  return { cuts: cuts.filter((c, i) => i === 0 || c !== cuts[i - 1]), score };
}

/** Strength (0..1) of a period in an energy profile: the size of one Fourier coefficient. */
function periodStrength(e, a0, a1, period) {
  let re = 0, im = 0, sum = 0;
  const k = (2 * Math.PI) / period;
  for (let x = a0; x < a1; x++) {
    const v = e[x];
    if (v === 0) continue;
    re += v * Math.cos(x * k);
    im += v * Math.sin(x * k);
    sum += v;
  }
  return sum > 0 ? Math.hypot(re, im) : 0;
}

const WINDOW = 128;
const P_MIN = 3, P_MAX = 9, P_STEP = 0.05;

/**
 * Spectrum of block periods for one axis, summed over windows so that a grid
 * that drifts across the image still adds up (each window has its own phase).
 */
function blockSpectrum(img, axis, out) {
  const { w, h, data } = img;
  const L = axis === 0 ? w : h, M = axis === 0 ? h : w;
  const e = new Float64Array(WINDOW);
  for (let b0 = 0; b0 < M; b0 += WINDOW) {
    for (let a0 = 0; a0 + 16 < L; a0 += WINDOW) {
      const len = Math.min(WINDOW, L - a0) - 1;
      e.fill(0);
      let sum = 0;
      for (let bb = b0; bb < Math.min(M, b0 + WINDOW); bb++) {
        for (let a = 0; a < len; a++) {
          const x = axis === 0 ? a0 + a : bb, y = axis === 0 ? bb : a0 + a;
          const p = (y * w + x) * 4, q = axis === 0 ? p + 4 : p + w * 4;
          if (data[p + 3] === 0 || data[q + 3] === 0) continue; // inside the art only
          const d = Math.abs(data[p] - data[q]) + Math.abs(data[p + 1] - data[q + 1]) + Math.abs(data[p + 2] - data[q + 2]);
          e[a] += d;
          sum += d;
        }
      }
      if (sum === 0) continue;
      for (let i = 0; i < out.length; i++) out[i] += periodStrength(e, 0, len, P_MIN + i * P_STEP);
    }
  }
}

/**
 * The art pixel size (in image pixels) from both axes' spectra: the period
 * that stands out most above its neighbourhood. 1 when there's no clear grid.
 */
export function estimateBlockSize(img) {
  const n = Math.round((P_MAX - P_MIN) / P_STEP) + 1;
  const spec = new Float64Array(n);
  blockSpectrum(img, 0, spec);
  blockSpectrum(img, 1, spec);
  let best = -1, bestScore = 0;
  const scores = new Float64Array(n);
  const R = Math.round(1.0 / P_STEP);
  for (let i = 0; i < n; i++) {
    let base = 0, cnt = 0;
    for (let j = Math.max(0, i - R); j <= Math.min(n - 1, i + R); j++) {
      if (Math.abs(j - i) < R / 3) continue;
      base += spec[j];
      cnt++;
    }
    scores[i] = spec[i] / Math.max(1e-9, base / cnt);
    if (scores[i] > bestScore) { bestScore = scores[i]; best = i; }
  }
  // A comb of edges every p pixels also peaks at p/2 (its harmonic): when
  // the raw strength at double the period is nearly as high, that is the real size.
  if (best >= 0) {
    const p = P_MIN + best * P_STEP;
    const j = Math.round((2 * p - P_MIN) / P_STEP);
    if (j < n) {
      let k = j;
      for (let d = -4; d <= 4; d++) if (j + d >= 0 && j + d < n && spec[j + d] > spec[k]) k = j + d;
      // Edges every 2p are as strong at 2p as at p; edges every p cancel out at 2p.
      if (spec[k] >= 0.6 * spec[best] && scores[k] >= 1.05) { best = k; bestScore = Math.max(bestScore, 1.15); }
    }
  }
  if (best < 0 || bestScore < 1.15) return { size: 1, prominence: bestScore };
  return { size: P_MIN + best * P_STEP, prominence: bestScore };
}

/**
 * Finds the pixel grid of an image: the column and row positions of the
 * block edges (`xs`, `ys`, including 0 and the image size) and the block
 * size. Block widths may vary by a pixel (an art pixel can be 5 or 6 image
 * pixels wide), so the grid is a list of cuts placed on the actual edges
 * rather than a fixed period.
 */
export function detectGrid(img) {
  const { size } = estimateBlockSize(img);
  if (size <= 1.5) {
    const all = (n) => Array.from({ length: n + 1 }, (_, i) => i);
    return { xs: all(img.w), ys: all(img.h), size: 1 };
  }
  const dMin = Math.max(1, Math.floor(size)), dMax = Math.max(dMin, Math.ceil(size));
  const xs = bestCuts(edgeEnergy(img, 0), dMin, dMax).cuts;
  const ys = bestCuts(edgeEnergy(img, 1), dMin, dMax).cuts;
  return { xs, ys, size };
}

/** Keeps every k-th cut (k art pixels per output pixel), always keeping the last one. */
export function mergeCuts(cuts, k) {
  if (k <= 1) return cuts;
  const out = [];
  for (let i = 0; i < cuts.length; i += k) out.push(cuts[i]);
  if (out[out.length - 1] !== cuts[cuts.length - 1]) out.push(cuts[cuts.length - 1]);
  return out;
}

/** Cuts for a crop starting at `origin` of length `len` (shifted, clipped, ends added). */
export function shiftCuts(cuts, origin, len) {
  const out = [0];
  for (const c of cuts) {
    const v = c - origin;
    if (v > 0 && v < len) out.push(v);
  }
  out.push(len);
  return out;
}

/**
 * Downsamples to one pixel per grid cell (cells between consecutive cuts in
 * `xs` and `ys`). Each output pixel is the most common colour among the
 * pixels in the middle of its cell, so noise and blended edges are ignored
 * and no new colours are made up. A pixel is opaque when most of its cell is.
 */
export function pixelDownsample(img, xs, ys) {
  const ow = xs.length - 1, oh = ys.length - 1;
  const out = makeImage(Math.max(1, ow), Math.max(1, oh));
  const counts = new Map();
  const inner = (a, b) => {
    const span = b - a;
    const m = span >= 12 ? Math.floor(span / 8) : span >= 4 ? Math.floor(span / 4) : 0; // skip the blended border
    return [a + m, b - m];
  };
  for (let Y = 0; Y < oh; Y++) {
    const [y0, y1] = inner(ys[Y], ys[Y + 1]);
    for (let X = 0; X < ow; X++) {
      const [x0, x1] = inner(xs[X], xs[X + 1]);
      counts.clear();
      let opaque = 0, total = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const p = (y * img.w + x) * 4;
          total++;
          if (img.data[p + 3] < 128) continue;
          opaque++;
          const r = img.data[p], g = img.data[p + 1], b = img.data[p + 2];
          const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
          let c = counts.get(key);
          if (!c) counts.set(key, (c = { n: 0, r: 0, g: 0, b: 0 }));
          c.n++; c.r += r; c.g += g; c.b += b;
        }
      }
      if (opaque * 2 <= total) continue;
      let best = null, bestKey = 0, sr = 0, sg = 0, sb = 0;
      for (const [key, c] of counts) {
        sr += c.r; sg += c.g; sb += c.b;
        if (!best || c.n > best.n || (c.n === best.n && key < bestKey)) { best = c; bestKey = key; }
      }
      const o = (Y * out.w + X) * 4;
      if (best.n * 4 < opaque) {
        // A big cell with no clear main colour (several art pixels or
        // dithering): use its average, still one flat colour.
        out.data[o] = Math.round(sr / opaque);
        out.data[o + 1] = Math.round(sg / opaque);
        out.data[o + 2] = Math.round(sb / opaque);
      } else {
        out.data[o] = Math.round(best.r / best.n);
        out.data[o + 1] = Math.round(best.g / best.n);
        out.data[o + 2] = Math.round(best.b / best.n);
      }
      out.data[o + 3] = 255;
    }
  }
  return out;
}

/** Cuts every `cell` pixels (rounded) from 0 to n. */
export function evenCuts(n, cell) {
  const c = [];
  for (let i = 0; Math.round(i * cell) < n; i++) c.push(Math.round(i * cell));
  c.push(n);
  return [...new Set(c)];
}

/** Height in pixels of an image's content (0 if empty). */
function opaqueArea(img) {
  let n = 0;
  for (let p = 3; p < img.data.length; p += 4) if (img.data[p] >= 128) n++;
  return n;
}

function contentHeight(img) {
  const b = contentBounds(img);
  return b ? b.h : 0;
}

/** Art pixels per output pixel so the content comes out near `targetPx`. */
function blocksFor(spanPx, grid, targetPx) {
  return Math.max(1, Math.round(spanPx / grid.size / targetPx));
}

/**
 * Turns a keyed image into crisp pixel art about `targetPx` tall (or wide,
 * with `byWidth`): one colour per k x k art pixels, k a whole number.
 */
export function toPixelArt(img, targetPx, { byWidth = false, tolerance = 0.2 } = {}) {
  const grid = detectGrid(img);
  const b = contentBounds(img);
  const span = b ? (byWidth ? b.w : b.h) : img.h;
  const k = blocksFor(span, grid, targetPx);
  const out = { img: pixelDownsample(img, mergeCuts(grid.xs, k), mergeCuts(grid.ys, k)), grid, k };
  // If the grid's whole steps miss the target size by a lot, sample even
  // cells of the right size instead (still one colour per cell, so crisp).
  const got = (byWidth ? contentBounds(out.img)?.w : contentBounds(out.img)?.h) ?? 0;
  if (Math.abs(got - targetPx) > targetPx * tolerance) {
    const cell = span / targetPx;
    return { img: pixelDownsample(img, evenCuts(img.w, cell), evenCuts(img.h, cell)), grid: { ...grid, size: cell }, k: 1 };
  }
  return out;
}

/**
 * Detailed (painted, not pixel-grid) art: the keyed content scaled smoothly
 * so its height (or width) is exactly `targetPx`, with a light sharpen to
 * keep the fine detail after downscaling, and hard alpha edges (sprites are
 * alpha-tested). The game magnifies these with nearest-neighbour filtering.
 * `scale` multiplies the target (an item drawn a little larger than its kin).
 */
export async function toSmoothArt(img, targetPx, { byWidth = false, scale = 1 } = {}) {
  const b = contentBounds(img);
  if (!b) throw new Error('image is empty after keying');
  const t = crop(img, b.x, b.y, b.w, b.h);
  const k = (targetPx * scale) / (byWidth ? b.w : b.h);
  const w = Math.max(1, Math.round(b.w * k)), h = Math.max(1, Math.round(b.h * k));
  const { data, info } = await toSharp(t)
    .resize(w, h, { kernel: 'lanczos3', fit: 'fill' })
    .sharpen({ sigma: 0.6, m1: 0.4, m2: 1.2 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const out = { w: info.width, h: info.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length) };
  hardenAlpha(out, 128);
  removeSpecks(out, 4);
  return { img: out, rawPerPx: 1 / k };
}

// ---------------------------------------------------------------------------
// Frames and anchors

/**
 * Anchor of a trimmed frame: bottom of the content, and horizontally the
 * centre of mass of the lowest rows (the feet or base), which stays steady
 * while arms, weapons or tools swing around.
 */
function baseAnchor(img) {
  const b = contentBounds(img);
  if (!b) return { x: img.w / 2, y: img.h };
  const band = Math.max(2, Math.round(b.h * 0.1));
  let sum = 0, cnt = 0;
  for (let y = b.y + b.h - band; y < b.y + b.h; y++) {
    for (let x = b.x; x < b.x + b.w; x++) {
      if (img.data[(y * img.w + x) * 4 + 3] > 0) { sum += x; cnt++; }
    }
  }
  return { x: cnt ? sum / cnt + 0.5 : b.x + b.w / 2, y: b.y + b.h };
}

/**
 * Stage 8: a unit's portrait: the top PORTRAIT_SHARE of its trimmed picture,
 * a square centred on the head (the middle of the opaque pixels from 8% to
 * 35% down: a spear or a raised hand is thin there next to the head), scaled to PORTRAIT_SIZE. Null for an empty picture.
 */
export async function portraitOf(img) {
  const t = trimmed(img);
  if (!t) return null;
  const side = Math.max(4, Math.round(t.h * PORTRAIT_SHARE));
  let sum = 0, cnt = 0;
  for (let y = Math.round(t.h * 0.08); y < Math.max(1, Math.round(t.h * 0.35)); y++) {
    for (let x = 0; x < t.w; x++) if (t.data[(y * t.w + x) * 4 + 3] > 0) { sum += x; cnt++; }
  }
  const cx = cnt ? sum / cnt : t.w / 2;
  const sq = makeImage(side, side);
  const x0 = Math.round(cx - side / 2);
  for (let y = 0; y < side && y < t.h; y++) {
    for (let x = 0; x < side; x++) {
      const sx = x0 + x;
      if (sx < 0 || sx >= t.w) continue;
      for (let c = 0; c < 4; c++) sq.data[(y * side + x) * 4 + c] = t.data[(y * t.w + sx) * 4 + c];
    }
  }
  return resizeImage(sq, PORTRAIT_SIZE, PORTRAIT_SIZE, 'lanczos3');
}

export function trimmed(img) {
  const b = contentBounds(img);
  if (!b) return null;
  return crop(img, b.x, b.y, b.w, b.h);
}

/** Splits a keyed sheet into frames separated by fully empty columns. */
export function splitByGaps(img, expected) {
  const colHas = new Uint8Array(img.w);
  for (let x = 0; x < img.w; x++) {
    for (let y = 0; y < img.h; y++) {
      if (img.data[(y * img.w + x) * 4 + 3] > 0) { colHas[x] = 1; break; }
    }
  }
  let segs = [];
  for (let x = 0; x < img.w; x++) {
    if (!colHas[x]) continue;
    const start = x;
    while (x < img.w && colHas[x]) x++;
    segs.push({ x0: start, x1: x - 1 });
  }
  // Too many segments: merge across the narrowest gap until the count matches.
  while (segs.length > expected) {
    let best = 0, bestGap = Infinity;
    for (let k = 0; k < segs.length - 1; k++) {
      // Prefer merging tiny fragments (a detached hand or prop) into their neighbour.
      const gap = segs[k + 1].x0 - segs[k].x1;
      const minW = Math.min(segs[k].x1 - segs[k].x0, segs[k + 1].x1 - segs[k + 1].x0);
      const score = gap + minW * 0.5;
      if (score < bestGap) { bestGap = score; best = k; }
    }
    segs.splice(best, 2, { x0: segs[best].x0, x1: segs[best + 1].x1 });
  }
  if (segs.length < expected) return null;
  return segs.map((s) => Object.assign(crop(img, s.x0, 0, s.x1 - s.x0 + 1, img.h), { x0: s.x0, y0: 0 }));
}

/**
 * Splits a sheet laid out as a grid of cols x rows cells, row-major.
 *
 * Figures in AI-made sheets are not always exactly inside their cell: a raised
 * axe or a wide headdress can cross into the next one. So instead of cutting
 * at the cell lines, each connected blob of pixels goes to the cell that holds
 * its centre, and is kept whole. A blob much wider than a cell (two figures
 * that touch) falls back to being cut at the cell lines.
 */
export function splitByGrid(img, cols, rows, count) {
  const { w, h, data } = img;
  const cw = w / cols, ch = h / rows;
  const n = w * h;
  const label = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  const comps = [];
  for (let start = 0; start < n; start++) {
    if (label[start] !== -1 || data[start * 4 + 3] === 0) continue;
    const id = comps.length;
    let sp = 0, sx = 0, sy = 0, cnt = 0, x0 = w, x1 = -1;
    stack[sp++] = start;
    label[start] = id;
    while (sp > 0) {
      const i = stack[--sp];
      const x = i % w, y = (i / w) | 0;
      sx += x; sy += y; cnt++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (label[j] !== -1 || data[j * 4 + 3] === 0) continue;
          label[j] = id;
          stack[sp++] = j;
        }
      }
    }
    const cell = Math.min(rows - 1, Math.floor(sy / cnt / ch)) * cols + Math.min(cols - 1, Math.floor(sx / cnt / cw));
    comps.push({ cell, split: x1 - x0 + 1 > cw * 1.4 });
  }
  const cellOf = (x, y) => Math.min(rows - 1, Math.floor(y / ch)) * cols + Math.min(cols - 1, Math.floor(x / cw));
  const out = [];
  for (let k = 0; k < count; k++) {
    // Bounds of everything that belongs to cell k.
    let bx0 = w, by0 = h, bx1 = -1, by1 = -1;
    const owns = (x, y, i) => {
      const c = comps[label[i]];
      return c.split ? cellOf(x, y) === k : c.cell === k;
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (label[i] < 0 || !owns(x, y, i)) continue;
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        if (y > by1) by1 = y;
      }
    }
    if (bx1 < 0) { out.push(makeImage(1, 1)); continue; }
    const f = Object.assign(makeImage(bx1 - bx0 + 1, by1 - by0 + 1), { x0: bx0, y0: by0 });
    for (let y = by0; y <= by1; y++) {
      for (let x = bx0; x <= bx1; x++) {
        const i = y * w + x;
        if (label[i] < 0 || !owns(x, y, i)) continue;
        const s = i * 4, d = ((y - by0) * f.w + (x - bx0)) * 4;
        f.data[d] = data[s]; f.data[d + 1] = data[s + 1]; f.data[d + 2] = data[s + 2]; f.data[d + 3] = data[s + 3];
      }
    }
    out.push(f);
  }
  return out;
}
/**
 * Aligns frames on a shared bottom-centre anchor and scales them all by the
 * same factor. Frames are first placed on one full-resolution canvas size so
 * every frame is resampled on the same grid: no jitter.
 */
async function buildAnimation(rawFrames, scaleFor) {
  const frames = rawFrames.map(trimmed).map((f, k) => {
    if (!f) throw new Error(`frame ${k} is empty`);
    return f;
  });
  const anchors = frames.map(baseAnchor);
  let left = 0, right = 0, up = 0;
  frames.forEach((f, k) => {
    const a = anchors[k];
    left = Math.max(left, Math.ceil(a.x));
    right = Math.max(right, Math.ceil(f.w - a.x));
    up = Math.max(up, Math.ceil(a.y));
  });
  const scale = scaleFor(frames);
  // Make the canvas a size that scales to whole pixels, anchor on a pixel edge.
  const outLeft = Math.ceil(left * scale) + 1;
  const outRight = Math.ceil(right * scale) + 1;
  const outUp = Math.ceil(up * scale) + 1;
  const cw = Math.round((outLeft + outRight) / scale);
  const ch = Math.round(outUp / scale);
  const ax = Math.round(outLeft / scale);
  const ow = outLeft + outRight;
  const oh = outUp;

  const scaled = [];
  for (let k = 0; k < frames.length; k++) {
    const canvas = makeImage(cw, ch);
    blit(canvas, frames[k], Math.round(ax - anchors[k].x), Math.round(ch - anchors[k].y));
    scaled.push(hardenAlpha(await resizeImage(canvas, ow, oh)));
  }

  // Trim the shared empty margin so the strip is tight.
  let ux0 = ow, uy0 = oh, ux1 = -1, uy1 = -1;
  for (const f of scaled) {
    const b = contentBounds(f);
    if (!b) continue;
    ux0 = Math.min(ux0, b.x); uy0 = Math.min(uy0, b.y);
    ux1 = Math.max(ux1, b.x + b.w - 1); uy1 = Math.max(uy1, b.y + b.h - 1);
  }
  if (ux1 < 0) throw new Error('all frames empty after scaling');
  const fw = ux1 - ux0 + 1;
  const fh = oh - uy0; // keep the anchor row as the bottom edge
  const out = scaled.map((f) => crop(f, ux0, uy0, fw, fh));
  return { frames: out, frameW: fw, frameH: fh, anchor: [outLeft - ux0, fh], scale };
}

// ---------------------------------------------------------------------------
// Textures

function hash2(x, y, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Mean absolute colour step across the wrap seam vs. inside the image. */
function seamRatio(img) {
  const { w, h, data } = img;
  const px = (x, y, c) => data[(y * w + x) * 4 + c];
  let seam = 0, inner = 0;
  for (let y = 0; y < h; y++) {
    for (let c = 0; c < 3; c++) {
      seam += Math.abs(px(0, y, c) - px(w - 1, y, c));
      inner += Math.abs(px(w >> 1, y, c) - px((w >> 1) - 1, y, c));
    }
  }
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 3; c++) {
      seam += Math.abs(px(x, 0, c) - px(x, h - 1, c));
      inner += Math.abs(px(x, h >> 1, c) - px(x, (h >> 1) - 1, c));
    }
  }
  return seam / Math.max(1, inner);
}

/**
 * Makes an image tile seamlessly: offset by half on one axis and cross-fade the
 * seam band, then repeat for the other axis. The cross-fade is dithered per
 * pixel so the result keeps hard pixel-art pixels instead of a blurry blend.
 */
export function makeSeamless(img, band = Math.round(img.w * 0.22), { dither = true } = {}) {
  const pass = (src, axis) => {
    const { w, h } = src;
    const out = makeImage(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = axis === 0 ? Math.min(x, w - 1 - x) : Math.min(y, h - 1 - y);
        // Weight of the shifted copy: 1 at the edge, 0 beyond the band.
        let t = 1 - Math.min(1, d / band);
        t = t * t * (3 - 2 * t);
        const sx = axis === 0 ? (x + (w >> 1)) % w : x;
        const sy = axis === 1 ? (y + (h >> 1)) % h : y;
        const s = (sy * w + sx) * 4, o = (y * w + x) * 4, q = (y * w + x) * 4;
        if (dither) {
          // Pixel art: pick one source per pixel, so pixels stay hard.
          const from = hash2(x, y, axis + 7) < t ? s : q;
          out.data[o] = src.data[from];
          out.data[o + 1] = src.data[from + 1];
          out.data[o + 2] = src.data[from + 2];
        } else {
          // Painted art: a smooth cross-fade.
          for (let c = 0; c < 3; c++) out.data[o + c] = src.data[q + c] * (1 - t) + src.data[s + c] * t;
        }
        out.data[o + 3] = 255;
      }
    }
    return out;
  };
  return pass(pass(img, 0), 1);
}

const PLACEHOLDER_PALETTES = {
  tex_grass: [[62, 122, 52], [76, 140, 58], [94, 158, 64], [52, 104, 48], [120, 170, 72]],
  tex_sand: [[222, 196, 142], [208, 180, 128], [232, 210, 160], [196, 166, 116], [240, 222, 176]],
  tex_earth: [[128, 92, 62], [112, 80, 54], [142, 104, 70], [96, 68, 46], [156, 118, 80]],
  tex_rock: [[118, 118, 112], [100, 102, 98], [134, 134, 126], [86, 90, 86], [92, 116, 76]],
  tex_snow: [[236, 242, 250], [222, 232, 246], [248, 250, 255], [204, 218, 238], [190, 208, 232]],
};

/** A tileable procedural pixel-art texture for when the real one is missing. */
export function placeholderTexture(id, size = TEXTURE_SIZE) {
  const palette = PLACEHOLDER_PALETTES[id] ?? [[160, 160, 160], [140, 140, 140], [180, 180, 180]];
  const cells = 64; // 64x64 "art pixels", each 4x4 real pixels
  const seed = [...id].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) | 0;
  const noise = (x, y, period) => {
    // Tileable value noise: lattice wraps at `period`.
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0;
    const v = (i, j) => hash2(((i % period) + period) % period, ((j % period) + period) % period, seed);
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = v(x0, y0) + (v(x0 + 1, y0) - v(x0, y0)) * sx;
    const b = v(x0, y0 + 1) + (v(x0 + 1, y0 + 1) - v(x0, y0 + 1)) * sx;
    return a + (b - a) * sy;
  };
  const img = makeImage(size, size);
  const k = size / cells;
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      let v = 0.55 * noise((cx / cells) * 4, (cy / cells) * 4, 4) + 0.3 * noise((cx / cells) * 8, (cy / cells) * 8, 8)
        + 0.15 * hash2(cx, cy, seed + 1);
      let col;
      if (id === 'tex_earth' || id === 'tex_rock') {
        // Cracks: thin dark lines along noise ridges.
        const r = Math.abs(noise((cx / cells) * 6, (cy / cells) * 6, 6) - 0.5);
        if (r < 0.035) v = -1;
      }
      if (v < 0) col = palette[3].map((c) => c * 0.75);
      else col = palette[Math.min(palette.length - 1, Math.floor(v * palette.length))];
      if (id === 'tex_rock' && noise((cx / cells) * 3, (cy / cells) * 3, 3) > 0.62) col = palette[4];
      for (let y = 0; y < k; y++) {
        for (let x = 0; x < k; x++) {
          const p = ((cy * k + y) * size + cx * k + x) * 4;
          img.data[p] = col[0]; img.data[p + 1] = col[1]; img.data[p + 2] = col[2]; img.data[p + 3] = 255;
        }
      }
    }
  }
  return img;
}

// ---------------------------------------------------------------------------
// File matching

export function normalizeName(name) {
  return name
    .toLowerCase()
    .replace(/\.(png|jpe?g|webp)$/i, '')
    .replace(/\(\d+\)/g, '')
    .replace(/[\s_\-'’‘`.,()]/g, '');
}

/** Finds a file in `files` whose name matches `wanted` loosely. */
export function findRawFile(wanted, files, id) {
  const target = normalizeName(wanted);
  const candidates = files.filter((f) => /\.(png|jpe?g|webp)$/i.test(f));
  const norm = candidates.map((f) => ({ f, n: normalizeName(f) }));
  // Exact, then with a leading id prefix (e.g. "17 - Name.png" or "kin_walk_Name.png").
  let hit = norm.find((c) => c.n === target);
  if (!hit) hit = norm.find((c) => c.n.endsWith(target) && /^[a-z0-9]*$/.test(c.n.slice(0, c.n.length - target.length)));
  if (!hit && id) hit = norm.find((c) => c.n === normalizeName(id));
  return hit ? hit.f : null;
}

// ---------------------------------------------------------------------------
// Main

function parseArgs(argv) {
  const args = { raw: join(ROOT, 'art/raw'), out: join(ROOT, 'public/assets'), manifest: join(ROOT, 'art/manifest.json'), art: join(ROOT, 'art') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--raw') args.raw = resolve(argv[++i]);
    else if (argv[i] === '--out') args.out = resolve(argv[++i]);
    else if (argv[i] === '--manifest') args.manifest = resolve(argv[++i]);
    else if (argv[i] === '--art') args.art = resolve(argv[++i]);
  }
  return args;
}

const round2 = (v) => Math.round(v * 100) / 100;
const warn = (msg) => console.warn(`\x1b[33mWARNING\x1b[0m ${msg}`);

export async function processArt({ raw, out, manifest, art }) {
  const man = JSON.parse(readFileSync(manifest, 'utf8'));
  const files = existsSync(raw) ? readdirSync(raw) : [];
  if (!existsSync(raw)) warn(`raw art folder ${raw} does not exist`);
  // Stage 11c: the depth, relief and glow maps are kept in art/depth/ too (next to the manifest unless given).
  const artDir = art ?? dirname(manifest);

  for (const sub of ['textures', 'sprites', 'anims', 'icons', 'portraits', 'depth', 'buildings6']) rmSync(join(out, sub), { recursive: true, force: true });
  rmSync(join(artDir, 'depth'), { recursive: true, force: true });
  const lib3d = { savePng, loadImage, keyMagenta, contentBounds, toSmoothArt, markTribeColour, tribeOptions, warn };
  const on3d = (ctx) => buildings3d({ ...ctx, rawDir: raw, outDir: out, artDir, lib: lib3d });
  mkdirSync(out, { recursive: true });

  const atlas = {
    version: 2,
    unitHeight: UNIT_HEIGHT,
    treeHeight: TREE_HEIGHT,
    propWidth: PROP_WIDTH,
    buildingWidth: BUILDING_WIDTH,
    textures: {},
    sprites: {},
    views: {},
    animations: {},
    icons: {},
    portraits: {},
    missing: [],
  };
  const report = [];
  /** Processed idle images (content height, opaque area), for sizing sheets. */
  const refs = new Map();
  const sheetReports = [];

  for (const item of man.items) {
    if (item.kind === 'views') {
      await processViews(item, raw, out, atlas, report, on3d);
      continue;
    }
    if (item.kind === 'fourViews') {
      // Stage 11e: a v6 four-view sheet (tools/art3d.mjs buildings6); its front view becomes the flat picture.
      try {
        await processFourViews(item, raw, out, atlas, report, artDir);
      } catch (err) {
        warn(`${item.id}: failed to process the four-view sheet: ${err.message}`);
        atlas.missing.push({ id: item.id, file: join(item.dir ?? '', item.file), kind: 'fourViews', error: err.message });
      }
      continue;
    }
    if (item.kind === 'stages') {
      try {
        await processStages(item, raw, out, atlas, report, { loadImage, toSmoothArt, findRawFile, BUILDING_WIDTH, readdirSync, existsSync, buildings3d: on3d });
      } catch (err) {
        warn(`${item.id}: failed to process stages: ${err.message}`);
        atlas.missing.push({ id: item.id, file: item.dir ?? '', kind: 'stages', error: err.message });
      }
      continue;
    }
    const itemDir = item.dir ? join(raw, item.dir) : raw;
    const itemFiles = item.dir ? (existsSync(itemDir) ? readdirSync(itemDir) : []) : files;
    const name = findRawFile(item.file, itemFiles, item.id);
    if (!name) {
      warn(`${item.id}: file "${item.file}" not found in ${itemDir}${item.kind === 'texture' ? ' (using a placeholder texture)' : ''}`);
      atlas.missing.push({ id: item.id, file: item.file, kind: item.kind });
      if (item.kind === 'texture') {
        const file = `textures/${item.id}.png`;
        await savePng(placeholderTexture(item.id), join(out, file));
        atlas.textures[item.id] = { file, size: TEXTURE_SIZE, placeholder: true };
      }
      continue;
    }
    const src = join(itemDir, name);
    try {
      const img = await loadImage(src);
      if (item.kind === 'texture') {
        const side = Math.min(img.w, img.h);
        let tex = crop(img, (img.w - side) >> 1, (img.h - side) >> 1, side, side);
        tex = await resizeImage(tex, TEXTURE_SIZE, TEXTURE_SIZE, 'lanczos3');
        const ratio = seamRatio(tex);
        // Detailed (painted) textures blend their seams smoothly; pixel-art ones dithered.
        const blended = item.smooth ? true : ratio > 1.3;
        if (blended) tex = makeSeamless(tex, Math.round(TEXTURE_SIZE * 0.22), { dither: !item.smooth });
        const after = seamRatio(tex);
        // Painted textures are photographic in detail: JPEG keeps them small.
        const file = `textures/${item.id}.${item.smooth ? 'jpg' : 'png'}`;
        if (item.smooth) {
          mkdirSync(dirname(join(out, file)), { recursive: true });
          await toSharp(tex).removeAlpha().jpeg({ quality: 88, mozjpeg: true, chromaSubsampling: '4:4:4' }).toFile(join(out, file));
        } else {
          await savePng(tex, join(out, file));
        }
        atlas.textures[item.id] = {
          file, size: TEXTURE_SIZE, placeholder: false, seamBlended: blended,
          seamRatio: round2(ratio), seamRatioAfter: round2(after),
        };
        report.push(`${item.id}: texture ${img.w}x${img.h} -> ${TEXTURE_SIZE}² (seam ratio ${ratio.toFixed(2)}${blended ? `, blended to ${after.toFixed(2)}` : ''})`);
      } else if (item.kind === 'icon') {
        keyMagenta(img);
        const t = trimmed(img);
        if (!t) throw new Error('image is empty after keying');
        const s = Math.min(ICON_SIZE / t.w, ICON_SIZE / t.h);
        const w = Math.max(1, Math.round(t.w * s)), h = Math.max(1, Math.round(t.h * s));
        const scaled = hardenAlpha(await resizeImage(t, w, h));
        const icon = makeImage(ICON_SIZE, ICON_SIZE);
        blit(icon, scaled, (ICON_SIZE - w) >> 1, (ICON_SIZE - h) >> 1);
        const file = `icons/${item.id}.png`;
        await savePng(icon, join(out, file));
        atlas.icons[item.id] = { file, w: ICON_SIZE, h: ICON_SIZE };
        report.push(`${item.id}: icon ${img.w}x${img.h} -> ${ICON_SIZE}²`);
      } else if (item.kind === 'sprite') {
        keyMagenta(img);
        const cat = item.category;
        const target = cat === 'unit' ? UNIT_HEIGHT : cat === 'tree' ? TREE_HEIGHT : cat === 'prop' ? PROP_WIDTH : BUILDING_WIDTH;
        const byWidth = cat === 'prop' || cat === 'building';
        let px;
        if (item.smooth) {
          // Detailed art has no clean pixel grid to snap to: scale smoothly.
          const sm = await toSmoothArt(img, target, { byWidth, scale: item.scale ?? 1 });
          px = { img: sm.img, grid: { size: sm.rawPerPx }, k: 1 };
        } else {
          // Pixel-grid art (stand-ins): units must all come out the same height, so they get a tight tolerance.
          px = toPixelArt(img, target, { byWidth, tolerance: cat === 'unit' ? UNIT_TOLERANCE : 0.2 });
        }
        const anim = await buildAnimation([px.img], () => 1);
        if (item.portrait) {
          // Stage 8: head and shoulders, cropped square, before the tribe colour is marked.
          const pf = await portraitOf(anim.frames[0]);
          if (pf) {
            const pfile = `portraits/${item.id}.png`;
            await savePng(pf, join(out, pfile));
            atlas.portraits[item.id] = { file: pfile, w: PORTRAIT_SIZE, h: PORTRAIT_SIZE };
          }
        }
        // Stage 11d: a unit still's depth (a one-cell strip), from the colours before tribe marking.
        let unitDepth;
        if (cat === 'unit') {
          const f0 = anim.frames[0];
          unitDepth = (await unitDepthStrip({ id: item.id, img: f0, fw: f0.w, fh: f0.h, count: 1, rawDir: raw, outDir: out, artDir })).depth;
        }
        let tribePixels = 0;
        if (item.tribeColour) tribePixels = markTribeColour(anim.frames[0], cat === 'unit', tribeOptions(item)).count;
        else if (cat === 'unit') clearStrayKey(anim.frames[0]);
        const file = `sprites/${item.id}.png`;
        await savePng(anim.frames[0], join(out, file));
        refs.set(item.id, { contentHeight: contentHeight(anim.frames[0]), area: opaqueArea(anim.frames[0]) });
        // Stage 11c: a depth map for every tree, stump and wood pile (tools/art3d.mjs).
        let maps3d;
        if (cat === 'tree' || (cat === 'prop' && /stump|woodpile/.test(item.id))) {
          const sb = contentBounds(px.img), fb = contentBounds(anim.frames[0]);
          const d = await propDepth({
            id: item.id, rawDir: raw, outDir: out, artDir, frame: anim.frames[0], raw: img, rawContent: contentBounds(img),
            smSize: [px.img.w, px.img.h], frameOffset: [fb.x - sb.x, fb.y - sb.y], rawPerPx: px.grid.size,
          });
          maps3d = d.maps;
        }
        atlas.sprites[item.id] = {
          file, category: cat, w: anim.frameW, h: anim.frameH, anchor: anim.anchor,
          refH: contentHeight(anim.frames[0]), pixelBlock: round2(px.grid.size), blocksPerPixel: px.k,
          smooth: !!item.smooth, tribePixels,
          ...(maps3d ? { maps: maps3d } : {}),
          ...(unitDepth ? { depth: unitDepth } : {}),
        };
        report.push(`${item.id}: ${cat} sprite ${img.w}x${img.h}, ${item.smooth ? `smooth, ${px.grid.size.toFixed(2)} raw px per px` : `art pixels ${px.grid.size.toFixed(2)} px x${px.k}`} -> ${anim.frameW}x${anim.frameH}${item.tribeColour ? `, ${tribePixels} tribe px` : ''}`);
      } else if (item.kind === 'anim') {
        // Stage 5d: an animation sheet reviewed and rebuilt frame by frame.
        const ref = refs.get(item.ref);
        if (!ref) throw new Error(`reference image ${item.ref} must be processed first`);
        const res = await processSheet(item, img, ref, out, { rawDir: raw, outDir: out, artDir });
        atlas.animations[item.id] = res.atlasEntry;
        sheetReports.push(res.report);
        report.push(`${item.id}: ${res.report.frames.length}-frame sheet -> ${res.atlasEntry.frames.length} frames of ${res.atlasEntry.frameW}x${res.atlasEntry.frameH}, order ${res.report.order.join(' ')}${res.report.inBetweens ? `, ${res.report.inBetweens} in-betweens` : ''}`);
      } else if (item.kind === 'sheet') {
        keyMagenta(img);
        let frames;
        if (item.mode === 'gaps') {
          frames = splitByGaps(img, item.frames);
          if (!frames) {
            warn(`${item.id}: found fewer than ${item.frames} gap-separated frames; falling back to an equal grid`);
            frames = splitByGrid(img, item.frames, 1, item.frames);
          }
        } else {
          frames = splitByGrid(img, item.cols ?? item.frames, item.rows ?? 1, item.frames);
        }
        const empty = frames.findIndex((f) => !contentBounds(f));
        if (empty >= 0) throw new Error(`frame ${empty} is empty`);
        // One grid for the whole sheet, so every frame is sampled on the same art pixels.
        const grid = detectGrid(img);
        const ref = item.scaleRef ?? 'median';
        const refHeight = (fs) => {
          const hs = fs.map(contentHeight).sort((a, b) => a - b);
          return ref === 'max' ? hs[hs.length - 1] : hs[hs.length >> 1];
        };
        const rh = refHeight(frames);
        let k = blocksFor(rh, grid, UNIT_HEIGHT);
        let xs = mergeCuts(grid.xs, k), ys = mergeCuts(grid.ys, k);
        if (Math.abs(rh / (grid.size * k) - UNIT_HEIGHT) > UNIT_HEIGHT * UNIT_TOLERANCE) {
          // The grid's whole steps miss the unit height: even cells instead.
          const cell = rh / UNIT_HEIGHT;
          xs = evenCuts(img.w, cell); ys = evenCuts(img.h, cell); k = 1;
          grid.size = cell;
        }
        const small = frames.map((f) =>
          pixelDownsample(f, shiftCuts(xs, f.x0 ?? 0, f.w), shiftCuts(ys, f.y0 ?? 0, f.h)));
        const anim = await buildAnimation(small, () => 1);
        const strip = makeImage(anim.frameW * anim.frames.length, anim.frameH);
        anim.frames.forEach((f, k) => blit(strip, f, k * anim.frameW, 0));
        const file = `anims/${item.id}.png`;
        await savePng(strip, join(out, file));
        // Stage 11d: unit sheets get a depth strip.
        const unitDepth = (item.category ?? 'unit') === 'unit'
          ? (await unitDepthStrip({ id: item.id, img: strip, fw: anim.frameW, fh: anim.frameH, count: anim.frames.length, rawDir: raw, outDir: out, artDir })).depth
          : null;
        atlas.animations[item.id] = {
          file,
          category: item.category ?? 'unit',
          fps: ANIM_FPS,
          frameW: anim.frameW,
          frameH: anim.frameH,
          anchor: anim.anchor,
          refH: refHeight(anim.frames),
          pixelBlock: round2(grid.size),
          blocksPerPixel: k,
          frames: anim.frames.map((_, n) => ({ x: n * anim.frameW, y: 0, w: anim.frameW, h: anim.frameH })),
          ...(unitDepth ? { depth: unitDepth } : {}),
        };
        report.push(`${item.id}: ${frames.length}-frame ${item.mode} sheet ${img.w}x${img.h}, art pixels ${grid.size.toFixed(2)} px x${k} -> ${anim.frameW}x${anim.frameH} per frame`);
      } else {
        warn(`${item.id}: unknown kind "${item.kind}"`);
      }
    } catch (err) {
      warn(`${item.id}: failed to process ${name}: ${err.message}`);
      atlas.missing.push({ id: item.id, file: item.file, kind: item.kind, error: err.message });
    }
  }

  writeFileSync(join(out, 'atlas.json'), JSON.stringify(atlas, null, 2) + '\n');
  if (sheetReports.length) writeFileSync(join(out, 'anims/report.json'), JSON.stringify(sheetReports, null, 1) + '\n');
  for (const line of report) console.log('  ' + line);
  const okCount = man.items.length - atlas.missing.length;
  console.log(`Processed ${okCount}/${man.items.length} items into ${out}${atlas.missing.length ? ` (${atlas.missing.length} missing)` : ''}.`);
  return atlas;
}

// ---------------------------------------------------------------------------
// Building views: a front, right and back picture of one building (left is
// the right view mirrored by the client). Every view is downsampled on the
// front view's pixel grid, so all views share one scale, and each view's
// base centre goes to the same anchor, so switching views never hops.

/** Output pixels across the full raw canvas of a view (before trimming). */
export const VIEW_CANVAS_PX = 260;

/** The tribe red in the building art, and how close a pixel must be to count as tribe colour. */
export const TRIBE_KEY = [214, 32, 26];
const TRIBE_HUE_DEG = 9;
const TRIBE_SAT = [0.72, 0.97];
const TRIBE_VAL = [0.5, 0.96];
/** The wider tribe-colour range for people (see isTribeColour). */
const TRIBE_LOOSE = { hue: 10, sat: 0.6, val: 0.3 };

function hsv(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let hdeg = 0;
  if (d > 0) {
    if (mx === r) hdeg = 60 * (((g - b) / d) % 6);
    else if (mx === g) hdeg = 60 * ((b - r) / d + 2);
    else hdeg = 60 * ((r - g) / d + 4);
  }
  if (hdeg < 0) hdeg += 360;
  return [hdeg, mx > 0 ? d / mx : 0, mx / 255];
}

/** Whether an opaque pixel is tribe colour (close to TRIBE_KEY's hue, saturation and brightness). */
export function isTribeColour(r, g, b, loose = false) {
  const [hh, ss, vv] = hsv(r, g, b);
  const kh = hsv(TRIBE_KEY[0], TRIBE_KEY[1], TRIBE_KEY[2])[0];
  let dh = Math.abs(hh - kh);
  if (dh > 180) dh = 360 - dh;
  // Loose (people): smoothly scaled art shades its red sash and paint into
  // darker, softer reds, which should follow the tribe colour too.
  if (loose) return dh <= TRIBE_LOOSE.hue && ss >= TRIBE_LOOSE.sat && vv >= TRIBE_LOOSE.val;
  return dh <= TRIBE_HUE_DEG && ss >= TRIBE_SAT[0] && ss <= TRIBE_SAT[1] && vv >= TRIBE_VAL[0] && vv <= TRIBE_VAL[1];
}

/**
 * The wide tribe-red range a marked patch grows through: reds from deep
 * crimson to orange-red. Skin (soft orange-reds), wood (darker, browner) and
 * fire (bright orange) fall outside it, and the patch only grows from seeds
 * (isTribeColour), so a lone reddish pixel elsewhere is never marked.
 */
const TRIBE_GROW = { hueLow: -24, hueHigh: 18, sat: 0.5, val: 0.2, skinHue: 8, skinSat: 0.62, includeHue: 34, includeSat: 0.35 };

/** Whether an opaque pixel is in the wide tribe-red range a marked patch grows through. */
export function isTribeRedWide(r, g, b, included = false) {
  const [hh, ss, vv] = hsv(r, g, b);
  const h = hh > 180 ? hh - 360 : hh;
  // Inside a tribeInclude box (a flag known to be all tribe cloth) the patch
  // also takes its orange highlights.
  if (h < TRIBE_GROW.hueLow || h > (included ? TRIBE_GROW.includeHue : TRIBE_GROW.hueHigh)) return false;
  if (ss < (included ? TRIBE_GROW.includeSat : TRIBE_GROW.sat) || vv < TRIBE_GROW.val) return false;
  if (!included && h >= TRIBE_GROW.skinHue && ss < TRIBE_GROW.skinSat) return false; // skin, tan leather
  return true;
}

/**
 * Stage 9b: v5 art (Elliott's new set) is painted with deep royal-blue
 * cloth instead of red ("tribeKey": "blue" in art/manifest.json). Seeds are
 * well-saturated royal blues (hue 208 to 240 degrees); a patch grows through
 * blues from 203 degrees up, so its shading comes along but the turquoise
 * and teal accents (hue 150 to 200) never do. Marked blue pixels are stored
 * like red ones, (v, 0, 0), with v the blue channel lifted by BLUE_GAIN so a
 * typical royal blue (blue channel about 130 to 150) lands near the red art's
 * brightness (about 200): blue and red tribes then look equally strong
 * whichever key the art was painted in, and the shading is kept (a straight
 * scale; only the brightest few highlights clip).
 */
export const TRIBE_BLUE = { seedHue: [208, 240], seedSat: 0.5, seedVal: [0.22, 0.97], growHue: [203, 246], growSat: 0.38, growVal: 0.03, darkHue: 268, darkVal: 0.3 };
export const BLUE_GAIN = 1.4;

/** Whether an opaque pixel is a royal-blue seed (stage 9b, blue-keyed art). */
export function isTribeBlue(r, g, b) {
  const [hh, ss, vv] = hsv(r, g, b);
  const k = TRIBE_BLUE;
  return hh >= k.seedHue[0] && hh <= k.seedHue[1] && ss >= k.seedSat && vv >= k.seedVal[0] && vv <= k.seedVal[1];
}

/** Whether an opaque pixel is in the wider blue range a marked patch grows through (never turquoise or teal). */
export function isTribeBlueWide(r, g, b, k = TRIBE_BLUE) {
  const [hh, ss, vv] = hsv(r, g, b);
  // Dark shading and outline inside the cloth runs navy to indigo: let it grow too.
  const top = vv < k.darkVal ? k.darkHue : k.growHue[1];
  return hh >= k.growHue[0] && hh <= top && ss >= k.growSat && vv >= k.growVal;
}

/** Whether pixel (x, y) of a frame cell lies in one of `boxes` (fractions of the cell: [x0, y0, x1, y1]). */
function inBoxes(boxes, x, y, cw, ch) {
  if (!boxes) return false;
  const fx = (x % cw) / cw, fy = y / ch;
  return boxes.some((b) => fx >= b[0] && fx < b[2] && fy >= b[1] && fy < b[3]);
}

/**
 * Marks tribe-colour pixels for the game to recolour: they keep their red
 * (brightness) and lose green and blue, so (r, 0, 0) means "tribe colour at
 * this brightness". Seeds (pixels close to the key, isTribeColour) grow to
 * the whole connected red patch (isTribeRedWide), so a flag or sash shaded
 * into crimson or orange is recoloured as one piece.
 *
 * Options, per image from art/manifest.json:
 *   exclude: boxes never marked, e.g. painted flames that should stay
 *     fire-coloured (fractions of a frame cell, [x0, y0, x1, y1]);
 *   include: boxes whose reds and orange-reds are all marked (a flag known
 *     to be all tribe cloth);
 *   colours: [[r, g, b, tolerance]] always marked;
 *   accents: bands painted in code (see paintAccents);
 *   cellW: width of one frame cell in a strip (default the whole image);
 *   key: 'red' (v4 art, the default) or 'blue' (v5 art: royal-blue cloth).
 * Returns how many were marked and which colours were caught (5-bit
 * buckets), to check nothing else got recoloured.
 */
export function markTribeColour(img, loose = false, opts = {}) {
  const { w, h, data } = img;
  const cw = opts.cellW ?? w;
  const blue = opts.key === 'blue';
  // Stage 11b: a picture may widen the range its blue patches grow through ("tribeGrow" in the manifest).
  const growKey = opts.grow ? { ...TRIBE_BLUE, ...opts.grow } : TRIBE_BLUE;
  const n = w * h;
  const mark = new Uint8Array(n); // 1 = seed or grown
  const wide = new Uint8Array(n);
  const stack = [];
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (data[p + 3] === 0) continue;
    const x = i % w, y = (i / w) | 0;
    if (inBoxes(opts.exclude, x, y, cw, h)) continue;
    const r = data[p], g = data[p + 1], b = data[p + 2];
    const forced = opts.colours?.some(([cr, cg, cb, tol]) => Math.hypot(r - cr, g - cg, b - cb) <= tol);
    const included = inBoxes(opts.include, x, y, cw, h);
    if (blue ? isTribeBlueWide(r, g, b, growKey) : isTribeRedWide(r, g, b, included)) wide[i] = 1;
    if (forced || (blue ? isTribeBlue(r, g, b) : isTribeColour(r, g, b, loose)) || (wide[i] && included)) {
      mark[i] = 1;
      stack.push(i);
    }
  }
  // Grow each seed through 4-connected wide-range reds in the same frame cell.
  while (stack.length) {
    const i = stack.pop();
    const x = i % w, y = (i / w) | 0;
    const tryN = (j) => { if (!mark[j] && wide[j]) { mark[j] = 1; stack.push(j); } };
    if (x % cw > 0) tryN(i - 1);
    if (x % cw < cw - 1 && x + 1 < w) tryN(i + 1);
    if (y > 0) tryN(i - w);
    if (y < h - 1) tryN(i + w);
  }
  // Stage 11b: fill speckles. A cool or grey pixel (never skin, leather or
  // gold) with most of its neighbours marked is cloth the grow missed: a
  // dull fleck in the weave, a fold gone grey. Without this a recoloured
  // cloak is freckled with the art's own blue.
  for (let pass = 0; pass < (opts.fillHoles ?? 0); pass++) {
    const add = [];
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      if (mark[i] || data[p + 3] === 0) continue;
      const x = i % w, y = (i / w) | 0;
      if (x % cw === 0 || x % cw === cw - 1 || y === 0 || y === h - 1) continue;
      if (inBoxes(opts.exclude, x, y, cw, h)) continue;
      const [hh, ss] = hsv(data[p], data[p + 1], data[p + 2]);
      if (!(ss < 0.22 || (hh >= 170 && hh <= 300))) continue;
      let k = 0;
      for (const j of [i - 1, i + 1, i - w, i + w, i - w - 1, i - w + 1, i + w - 1, i + w + 1]) k += mark[j];
      if (k >= 5) add.push(i);
    }
    for (const i of add) mark[i] = 1;
  }
  // Stage 11e: blended rims. At full size (the v6 atlases are 1:1) the
  // anti-aliased pixel between royal-blue cloth and its cream trim is a pale
  // or greyish blue the grow doesn't take, and a red tribe's cloth would get
  // a thin blue outline. A blue-ish pixel (hue 190 to 275) touching at least
  // two marked pixels is marked too, at its marked neighbours' brightness,
  // so the cloth keeps a crisp edge. `edgeBlend` passes (blue key only).
  const edgeVal = new Float32Array(blue && opts.edgeBlend ? n : 0);
  const keyVal = (j) => (edgeVal.length && edgeVal[j] > 0 ? edgeVal[j] : Math.max(1, Math.min(255, Math.round(data[j * 4 + 2] * BLUE_GAIN))));
  for (let pass = 0; pass < (blue ? opts.edgeBlend ?? 0 : 0); pass++) {
    const add = [];
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      if (mark[i] || data[p + 3] === 0) continue;
      const x = i % w, y = (i / w) | 0;
      if (x % cw === 0 || x % cw === cw - 1 || y === 0 || y === h - 1) continue;
      if (inBoxes(opts.exclude, x, y, cw, h)) continue;
      const [hh, ss] = hsv(data[p], data[p + 1], data[p + 2]);
      if (hh < 190 || hh > 275 || ss < 0.08) continue;
      let k = 0, sum = 0;
      for (const j of [i - 1, i + 1, i - w, i + w, i - w - 1, i - w + 1, i + w - 1, i + w + 1]) if (mark[j] && data[j * 4 + 3]) { k++; sum += keyVal(j); }
      if (k >= 2) add.push([i, sum / k]);
    }
    for (const [i, v] of add) { mark[i] = 1; edgeVal[i] = Math.max(1, Math.round(v)); }
  }
  // Accents drawn in code (a sash, a door cloth) where the art has too little tribe colour.
  const accent = paintAccents(img, opts.accents, cw);
  let count = 0;
  const caught = new Map();
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (data[p + 3] === 0) continue;
    if (accent[i]) { count++; continue; }
    const r = data[p], g = data[p + 1], b = data[p + 2];
    if (!mark[i]) {
      if (g === 0 && b === 0) data[p + 1] = 1; // keep stray pure reds out of the key
      continue;
    }
    count++;
    const key = `${r >> 3 << 3},${g >> 3 << 3},${b >> 3 << 3}`;
    caught.set(key, (caught.get(key) ?? 0) + 1);
    if (edgeVal.length && edgeVal[i] > 0) { data[p] = edgeVal[i]; data[p + 1] = 0; data[p + 2] = 0; continue; }
    // Brightness: the red channel (red key), or the blue channel lifted by
    // BLUE_GAIN (blue key, stage 9b).
    data[p] = blue ? Math.max(1, Math.min(255, Math.round(b * BLUE_GAIN))) : Math.max(1, r);
    data[p + 1] = 0;
    data[p + 2] = 0;
  }
  return { count, caught };
}

/**
 * Paints tribe-colour accents in code onto a picture's opaque pixels: each
 * is a band (a sash, a cloth) from `a` to `b`, `width` thick, all given as
 * fractions of the frame cell's content box, so it follows the figure from
 * frame to frame. Each painted pixel keeps the art's shading (its
 * brightness) in tribe key colour, so it lights like the art. Returns which
 * pixels were painted.
 */
function paintAccents(img, accents, cw) {
  const { w, h, data } = img;
  const painted = new Uint8Array(w * h);
  if (!accents?.length) return painted;
  for (let x0 = 0; x0 < w; x0 += cw) {
    // Content box of this cell.
    let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = x0; x < Math.min(w, x0 + cw); x++) {
        if (data[(y * w + x) * 4 + 3] < 128) continue;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
    if (maxX < 0) continue;
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    for (const ac of accents) {
      const ax = minX + ac.a[0] * bw, ay = minY + ac.a[1] * bh;
      const bx = minX + ac.b[0] * bw, by = minY + ac.b[1] * bh;
      const half = (ac.width * bh) / 2;
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
      const lo = Math.max(x0, Math.floor(Math.min(ax, bx) - half)), hi = Math.min(x0 + cw - 1, w - 1, Math.ceil(Math.max(ax, bx) + half));
      for (let y = Math.max(0, Math.floor(Math.min(ay, by) - half)); y <= Math.min(h - 1, Math.ceil(Math.max(ay, by) + half)); y++) {
        for (let x = lo; x <= hi; x++) {
          const i = y * w + x, p = i * 4;
          if (data[p + 3] < 200) continue;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
          const ex = x - (ax + t * dx), ey = y - (ay + t * dy);
          if (ex * ex + ey * ey > half * half) continue;
          // The art's brightness, lifted a little (dark fur would make a dull cloth), as key red.
          const lum = 0.3 * data[p] + 0.59 * data[p + 1] + 0.11 * data[p + 2];
          data[p] = Math.max(1, Math.min(240, Math.round(70 + lum * 1.1)));
          data[p + 1] = 0;
          data[p + 2] = 0;
          painted[i] = 1;
        }
      }
    }
  }
  return painted;
}

/**
 * Stage 11b: a picture with no tribe colour (the Wanderer) must never be
 * recoloured, even where a tribe tint is applied to it: any pixel that
 * happens to read as the key (pure red, (r, 0, 0)) gets a touch of green.
 * Returns how many were nudged.
 */
export function clearStrayKey(img) {
  const { data } = img;
  let n = 0;
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3] > 0 && data[p] > 0 && data[p + 1] === 0 && data[p + 2] === 0) { data[p + 1] = 1; n++; }
  }
  return n;
}

/** markTribeColour's options for a manifest item (and view, for building views). */
export function tribeOptions(item, view) {
  const pick = (v) => {
    if (!v) return undefined;
    if (Array.isArray(v)) return v;
    return [...(v.all ?? []), ...(view ? v[view] ?? [] : [])];
  };
  return {
    exclude: pick(item.tribeExclude), include: pick(item.tribeInclude), colours: item.tribeColours, accents: pick(item.tribeAccent), key: item.tribeKey ?? 'red',
    grow: item.tribeGrow, fillHoles: item.tribeFillHoles, edgeBlend: item.tribeEdgeBlend,
  };
}

/**
 * Base of a view: the lowest row with a solid run of opaque pixels (at
 * least a quarter of the content width; stray pixels and fringe tips are
 * shorter), and the centre of that run.
 */
export function findBase(img) {
  const b = contentBounds(img);
  if (!b) return null;
  const need = Math.max(3, Math.round(b.w * 0.25));
  for (let y = b.y + b.h - 1; y >= b.y; y--) {
    let run = 0, best = 0, bestEnd = -1;
    for (let x = 0; x < img.w; x++) {
      if (img.data[(y * img.w + x) * 4 + 3] > 0) {
        run++;
        if (run > best) { best = run; bestEnd = x; }
      } else run = 0;
    }
    if (best >= need) return { y, x: bestEnd - (best - 1) / 2, run: best };
  }
  return { y: b.y + b.h - 1, x: b.x + b.w / 2, run: 0 };
}

/** Horizontal centre of the content bounds of the lower half of the content. */
export function lowerHalfCentre(img) {
  const b = contentBounds(img);
  if (!b) return null;
  let x0 = img.w, x1 = -1;
  for (let y = b.y + (b.h >> 1); y < b.y + b.h; y++) {
    for (let x = b.x; x < b.x + b.w; x++) {
      if (img.data[(y * img.w + x) * 4 + 3] > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
    }
  }
  return x1 < 0 ? null : (x0 + x1) / 2;
}

async function processViews(item, raw, out, atlas, report, on3d) {
  const dir = join(raw, item.dir ?? '');
  const files = existsSync(dir) ? readdirSync(dir) : [];
  const names = {};
  const missing = [];
  for (const [view, file] of Object.entries(item.views)) {
    const name = findRawFile(file, files, `${item.id}_${view}`);
    if (name) names[view] = name;
    else missing.push(view);
  }
  for (const view of missing) {
    warn(`${item.id}: ${view} view "${item.views[view]}" not found in ${dir}`);
    atlas.missing.push({ id: `${item.id}_${view}`, file: join(item.dir ?? '', item.views[view]), kind: 'views' });
  }
  if (!names.front) {
    warn(`${item.id}: no front view; the game keeps the old art for it`);
    return;
  }
  try {
    const imgs = {};
    for (const [view, name] of Object.entries(names)) {
      imgs[view] = await loadImage(join(dir, name));
      keyMagenta(imgs[view]);
    }
    // The front view sets the grid size and the scale for every view.
    const front = imgs.front;
    const grid = detectGrid(front);
    const canvasW = front.w;
    // Every view set shares one output resolution (VIEW_CANVAS_PX across the
    // raw canvas), so world sizes compare between buildings. The front
    // view's grid is used when its whole steps land near that cell size;
    // otherwise even cells of that size.
    const target = canvasW / (item.canvasPx ?? VIEW_CANVAS_PX);
    let k = Math.max(1, Math.round(target / Math.max(1, grid.size)));
    let cell = grid.size * k;
    const useGrid = !item.smooth && grid.size > 1.5 && Math.abs(cell - target) <= target * 0.2;
    if (!useGrid) { cell = target; k = 1; }
    const small = {};
    if (item.smooth) {
      // Detailed art: every view scaled smoothly by one factor, set by the
      // front view's content width (BUILDING_WIDTH), so views share a scale.
      const fb = contentBounds(front);
      cell = fb.w / BUILDING_WIDTH;
      k = 1;
    }
    for (const [view, img] of Object.entries(imgs)) {
      if (item.smooth) {
        const b = contentBounds(img);
        const sm = await toSmoothArt(img, Math.round(b.w / cell), { byWidth: true });
        small[view] = sm.img;
        continue;
      }
      let xs, ys;
      if (useGrid && Math.abs(img.w - canvasW) <= 1) {
        const dMin = Math.floor(grid.size), dMax = Math.max(dMin, Math.ceil(grid.size));
        xs = view === 'front' ? grid.xs : bestCuts(edgeEnergy(img, 0), dMin, dMax).cuts;
        ys = view === 'front' ? grid.ys : bestCuts(edgeEnergy(img, 1), dMin, dMax).cuts;
        xs = mergeCuts(xs, k); ys = mergeCuts(ys, k);
      } else {
        xs = evenCuts(img.w, cell); ys = evenCuts(img.h, cell);
      }
      small[view] = pixelDownsample(img, xs, ys);
      removeSpecks(small[view], 3);
    }
    // Line every view's base centre up on one anchor.
    const bases = {};
    let left = 0, right = 0, up = 0, down = 0;
    for (const [view, img] of Object.entries(small)) {
      const b = findBase(img);
      if (!b) throw new Error(`${view} view is empty`);
      // A building with one view centres on its lower half (smoke and tall
      // tops ignored); with several views, on the base so views line up.
      const single = Object.keys(small).length === 1;
      const lower = single ? lowerHalfCentre(img) : null;
      const bx = Math.round((lower ?? b.x) + 0.5); // base centre as a pixel edge
      const by = b.y + 1; // bottom edge of the base row
      bases[view] = { x: bx, y: by, run: b.run, img };
      const cb = contentBounds(img);
      left = Math.max(left, bx - cb.x);
      right = Math.max(right, cb.x + cb.w - bx);
      up = Math.max(up, by - cb.y);
      down = Math.max(down, cb.y + cb.h - by);
    }
    const fw = left + right, fh = up + down;
    const outViews = {};
    let extra3d, notes3d = [];
    const caughtAll = new Map();
    let tribePixels = 0;
    for (const [view, b] of Object.entries(bases)) {
      const frame = makeImage(fw, fh);
      blit(frame, b.img, left - b.x, up - b.y);
      if (item.tribeColour) {
        const t = markTribeColour(frame, false, tribeOptions(item, view));
        tribePixels += t.count;
        for (const [key, n] of t.caught) caughtAll.set(key, (caughtAll.get(key) ?? 0) + n);
      }
      const file = `sprites/${item.id}_${view}.png`;
      await savePng(frame, join(out, file));
      outViews[view] = { file, baseRun: b.run };
      // Stage 11c: the raw block, maps and living layers of a smooth picture with a measured view angle (tools/art3d.mjs).
      if (view === 'front' && item.smooth && on3d && item.viewAngleDeg !== undefined) {
        const r3 = await on3d({
          item, id: item.id, rawFile: join(item.dir ?? '', names.front), raw: imgs.front, b: contentBounds(imgs.front),
          size: [b.img.w, b.img.h], offset: [left - b.x, up - b.y], frameSize: [fw, fh], frame, cell,
        });
        extra3d = r3.add;
        notes3d = r3.notes;
      }
    }
    // Colours caught as tribe colour that are far from the key, for the build log.
    const far = [...caughtAll.entries()]
      .map(([key, n]) => ({ rgb: key.split(',').map(Number), n }))
      .filter(({ rgb }) => Math.hypot(rgb[0] - TRIBE_KEY[0], rgb[1] - TRIBE_KEY[1], rgb[2] - TRIBE_KEY[2]) > 60)
      .sort((a, b) => b.n - a.n)
      .slice(0, 8);
    atlas.views[item.id] = {
      category: item.category ?? 'building',
      w: fw, h: fh, anchor: [left, up],
      rawPerPx: round2(cell), canvasPx: round2(canvasW / cell),
      pixelBlock: round2(grid.size), blocksPerPixel: k,
      worldScale: item.worldScale ?? 1,
      leanDeg: item.leanDeg ?? null,
      views: outViews,
      mirrored: item.mirrored ?? {},
      tribePixels,
      tribeCaughtFar: far,
      // Stage 11: the picture's ground split (its footprint outline; see entityView groundSplits).
      ground: item.ground ?? undefined,
      ...(extra3d ?? {}),
    };
    report.push(`${item.id}: ${Object.keys(names).join('/')} views ${front.w}x${front.h}, art pixels ${grid.size.toFixed(2)} px x${k} -> ${fw}x${fh}, anchor ${left},${up}, ${tribePixels} tribe px${notes3d.length ? `, ${notes3d.join(', ')}` : ''}`);
  } catch (err) {
    warn(`${item.id}: failed to process views: ${err.message}`);
    atlas.missing.push({ id: item.id, file: item.dir ?? '', kind: 'views', error: err.message });
  }
}

/**
 * Stage 11e: one v6 four-view sheet. tools/art3d.mjs (buildings6) writes
 * public/assets/buildings6/<id>.json and its atlas textures; here the
 * front view's flat picture replaces the v5 picture in `views.<id>` (the
 * entry `item.replaces` names, which must come earlier in the manifest). The
 * v5 picture's own frame is kept under `v5` (its 11c blocks raw, back, maps,
 * cloth and living were measured on it and are stale for the v6 picture).
 */
/**
 * Stage 11e: the v6 picture's footprint ellipse. Its centre is the v6 front
 * view's anchor guess; its size is the v5 picture's tuned ellipse, kept the
 * same in world terms (shares of the frame scale by the frame sizes and
 * structPx), so a building keeps its ground size. With no v5 ellipse, the v6
 * ellipse measured from the base line is used whole.
 */
function keepGroundSize(f, old, structPx) {
  const g = old.ground;
  if (!g) return f.ground;
  const r3 = (x) => Math.round(x * 1000) / 1000;
  const s = structPx / (old.structPx ?? old.w);
  return {
    cx: r3(f.ground.cx), cy: r3(f.ground.cy),
    rx: r3((g.rx * old.w * s) / f.w), ry: r3((g.ry * old.h * s) / f.h),
    ...(g.round || f.ground.round ? { round: true } : {}),
  };
}

async function processFourViews(item, raw, out, atlas, report, artDir) {
  const lib = {
    loadImage, keyMagenta, removeSpecks, contentBounds, toSmoothArt, markTribeColour, tribeOptions, savePng,
    autoBase, WIND_ALPHA_MIN, WIND_ALPHA_MAX, BUILDING_WIDTH, warn,
  };
  const res = await buildings6({ item, rawDir: raw, outDir: out, artDir, lib });
  const id = res.json.id;
  const old = atlas.views[id];
  if (!old) throw new Error(`views.${id} (the v5 picture it replaces) is not in the atlas yet`);
  const f = res.flat;
  // structPx: the picture's width that is `cells` wide in the world (entityView BUILDING_ART). A
  // manifest `flatStructScale` keeps the v5 footprint size where the v6 drawing is framed differently.
  const structPx = Math.round(f.structPx * (item.flatStructScale ?? 1));
  atlas.views[id] = {
    ...old,
    w: f.w, h: f.h, anchor: f.anchor, rawPerPx: f.rawPerPx, base: f.base, structPx,
    views: { front: { file: f.file, baseRun: 0 } }, mirrored: {}, tribePixels: f.tribePixels,
    ground: keepGroundSize(f, old, structPx),
    padDebug: undefined,
    v6: `buildings6/${id}.json`,
    v5: {
      file: old.views.front.file, w: old.w, h: old.h, anchor: old.anchor, rawPerPx: old.rawPerPx, base: old.base,
      structPx: old.structPx, ground: old.ground,
      note: 'Stage 11e: raw, back, maps, cloth, living and viewAngleDeg in this entry were measured on this v5 picture; they are stale for the v6 front.',
    },
  };
  report.push(`${id}: v6 four views from ${item.file}: ${res.notes.join(', ')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  processArt(parseArgs(process.argv.slice(2))).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

