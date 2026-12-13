#!/usr/bin/env node
// Stage 11g (T): the v7 building textures for the modelled buildings.
//
// Reads Elliott's art in art/raw/v7/ (batch 1, the Lodge trial, and batch 2,
// stage 11h: everything else; tiles and decals on magenta) and writes small,
// palette-matched, pixel-art textures to public/assets/buildings7/:
//   tiles/<id>.png          tileable on both axes (band_blue: left to right)
//   tiles/<id>_preview.png  the tile repeated 2×2, to check the seams
//   decals/<id>.png         RGBA, magenta keyed out, trimmed
//   glow/<id>.png           how strongly each texel glows (grey): window,
//                           lantern, clay_hot (warm); flame_cyan, spiral,
//                           totem_face, diamond_glyph (their own cyan colour)
//   mask/<id>.png           255 = take the tribe colour: band_blue, banner_door,
//                           cloth_blue, patchwork, banner_tall, pennant
//   textures.json           palette, sizes and the files above
//
// Every step is plain JS on float buffers (sharp only reads and writes PNGs),
// so the output is the same on every run.
//
// Usage: npm run art (the last step of the chain), or
//   node tools/art7.mjs [--sheet docs/screenshots/stage-11g/textures/contact.jpg]

import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { keyMagenta, loadImage, markTribeColour } from './process-art.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RAW7 = join(ROOT, 'art/raw/v7');
const RAW6 = join(ROOT, 'art/raw/v6');
const OUT = join(ROOT, 'public/assets/buildings7');

/** Colours in the shared palette (taken from Elliott's v6 building sheets). */
export const PALETTE_SIZE = 48;
/** Width of the soft blend across a tile's wrap seam, as a share of the tile (both sides together). */
export const SEAM_BLEND = 0.1;
/**
 * Decals are shrunk for this texel density: a modelled Lodge about 2 steps
 * wide is drawn at roughly 64 to 96 texels per grid step, so 80 sits in the
 * middle. A decal's size is its part's size in steps × this.
 */
export const DECAL_TEXELS_PER_STEP = 213; // 11g(M): = the model's TEXELS_PER_STEP (a Kin sprite pixel: 128 px / 0.6 steps)
/** The sprites' tribe key level (reliefBatch/unitBatch uTribeKey: 214): a masked texel of grey v is tinted tribe × v / 214. */
export const TRIBE_KEY_LEVEL = 214;

/** Tiles: id → texel size [w, h]. band_blue is a horizontal band (repeats left to right only). */
export const TILES = {
  thatch: { size: [128, 128] },
  logs: { size: [128, 128] },
  // Bark's long vertical cracks can't meet across a 10% blend (a soft break shows where they cross the top and bottom seam): 30%.
  bark: { size: [128, 128], blend: 0.3 },
  planks: { size: [128, 128] },
  rope: { size: [64, 64] },
  stones: { size: [128, 128] },
  band_blue: { size: [128, 64], band: true, mask: true },
  // 11h(F): batch 2. `tone` moves the tile's mean colour to [r, g, b] (each
  // channel scaled), before the palette step.
  woven: { size: [128, 128] },
  stone_floor: { size: [128, 128] },
  standing_stone: { size: [128, 128] },
  // Plain clay: darker and browner than clay_hot, so the Ember Lodge's cracked hot walls stand out (raw mean 220, 105, 32).
  clay: { size: [128, 128], tone: [148, 84, 50] },
  // The glowing cracks glow (the 'ember' rule); its clay stays as painted.
  // Only the middle half of the art (cracks twice as thick per texel; they vanish at full size), glow ×2.5 after the shrink.
  clay_hot: { size: [128, 128], glow: 'ember', zoom: 0.5, glowGain: 2.5 },
  // The War Lodge's yard: toned 55% of the way from the art (224, 136, 59)
  // to the planet's dry earth (tex_earth's mean 157, 72, 26 × the terrain
  // shader's earth tint 0.86, 0.84, 0.86 = 135, 60, 22), so it doesn't glare.
  sand: { size: [128, 128], tone: [175, 94, 39] },
  cloth_blue: { size: [128, 128], mask: true },
  patchwork: { size: [128, 128], mask: true, periodic: true },
  // Wet stilts: the weed line is at the bottom of the art, so a post whose
  // uv starts at 0 at its foot (kit tube) has weeds at its foot, repeating
  // every 0.6 steps up.
  wet_wood: { size: [128, 128], blend: 0.2 },
};

/**
 * Decals: id → the part's size in grid steps along one side (`by`: its
 * width or height; the other side follows the art's aspect).
 *   thatch_fringe: hangs 0.28 steps below a roof skirt; its middle is made to repeat left to right (wrapX).
 *   banner_door: 0.46 wide, the rod spanning the door posts (the opening is 0.36 wide, 0.6 tall).
 *   window: 0.25 square in the wall (the walls are 0.68 tall).
 *   feather_*: 0.4 long, rising from the crown to the feather tips.
 *   crown_band: 0.55 wide round the roof peak, tusks to the front.
 *   lantern: 0.36 tall, hanging from the lantern arm.
 * `glow` is the box (fractions of the trimmed art: x0, y0, x1, y1) its glow is taken from.
 */
export const DECALS = {
  thatch_fringe: { steps: 0.28, by: 'h', wrapX: true },
  banner_door: { steps: 0.46, by: 'w', mask: true },
  // 11i(1): `sharpen` (unsharp mask after the shrink, before the palette step), `rim` (a dark
  // outline from the alpha edge, inside the silhouette) and `spine` (a lighter quill down the
  // middle). Each also keeps the plain result in compare/<id>.png for ?debug=textures.
  window: { steps: 0.25, by: 'w', glow: [0.23, 0.25, 0.77, 0.75], sharpen: { amount: 1.1 } },
  feather_blue: { steps: 0.4, by: 'h', rim: 0.5, spine: 0.4 },
  feather_teal: { steps: 0.4, by: 'h', rim: 0.5, spine: 0.4 },
  feather_cream: { steps: 0.4, by: 'h', rim: 0.42, spine: 0.3 },
  crown_band: { steps: 0.55, by: 'w' },
  lantern: { steps: 0.36, by: 'h', glow: [0.05, 0.26, 0.95, 0.55], sharpen: { amount: 1.0 } },
  // 11h(F): batch 2, at the sizes the parts lists want after the door rule (about ×0.8 of the draft).
  //   banner_tall: 0.5 tall (Ember Lodge corners, War Lodge back door, the totem's back, the balloon deck's rail).
  //   canoe_top: 1.1 long, bow at the top of the image (the Dock's waiting canoe).
  //   crossed_spears: 0.5 wide (over the War Lodge's back door).
  //   diamond_glyph: 0.2 wide (on each standing stone).
  //   flame_cyan: 0.4 tall (the Spirit Circle's altar).
  //   pennant: 0.4 wide (the Tower's pole).
  //   spiral: 0.3 wide (the totem's back).
  //   spirit_eye: 0.4 wide (the Truthsinger Lodge's back wall).
  //   target: 0.35 wide (the War Lodge's yard, stand included).
  //   totem_face: 0.32 wide (the great totem's front).
  // `glow`: a box (fractions of the trimmed art) for the warm rule, or a rule
  // name over the whole art; `glowSelf`: the glow takes the texel's own
  // colour (cyan), not the warm firelight.
  banner_tall: { steps: 0.5, by: 'h', mask: true },
  canoe_top: { steps: 1.1, by: 'h' },
  crossed_spears: { steps: 0.5, by: 'w' },
  diamond_glyph: { steps: 0.2, by: 'w', glow: 'cyan', glowSelf: true },
  flame_cyan: { steps: 0.4, by: 'h', glow: 'flame', glowSelf: true },
  pennant: { steps: 0.4, by: 'w', mask: true },
  spiral: { steps: 0.3, by: 'w', glow: 'cyan', glowSelf: true },
  spirit_eye: { steps: 0.4, by: 'w' },
  target: { steps: 0.35, by: 'w' },
  totem_face: { steps: 0.32, by: 'w', glow: 'cyan', glowSelf: true },
};

/**
 * Glow rules (11h): which pixels glow and how strongly, from colour and
 * brightness (lum 0..1). A pixel's glow is smoothstep(lum0, lum1, lum).
 *   warm:  firelight (the batch 1 rule): red ≥ 190, green ≥ 60, blue ≤ green, hue 12 to 62°.
 *   ember: clay_hot's cracks: bright yellow-orange (red ≥ 235, green ≥ 120), hue 15 to 62°, well above the clay.
 *   cyan:  turquoise spirit light (eyes, gems, the spiral's groove): hue 165 to 200°, green and blue ≥ 150, the bright cores only.
 *   flame: the cyan flame: all of it, by brightness.
 */
export const GLOW_RULES = {
  warm: { test: (r, g, b, hh) => r >= 190 && g >= 60 && b <= g && hh >= 12 && hh <= 62, lum: [0.35, 0.85] },
  ember: { test: (r, g, b, hh) => r >= 235 && g >= 120 && b <= g && hh >= 15 && hh <= 62, lum: [0.6, 0.85] },
  cyan: { test: (r, g, b, hh) => g >= 150 && b >= 150 && hh >= 165 && hh <= 200, lum: [0.55, 0.85] },
  flame: { test: (r, g, b, hh) => g >= 90 && b >= 90 && hh >= 160 && hh <= 205, lum: [0.3, 0.75] },
};

// ---------------------------------------------------------------------------
// Float images: { w, h, data: Float32Array RGBA, 0..255 }

function toFloat(img) {
  return { w: img.w, h: img.h, data: Float32Array.from(img.data) };
}

function makeF(w, h) {
  return { w, h, data: new Float32Array(w * h * 4) };
}

function cropF(img, x0, y0, w, h) {
  const out = makeF(w, h);
  for (let y = 0; y < h; y++) {
    const s = ((y0 + y) * img.w + x0) * 4;
    out.data.set(img.data.subarray(s, s + w * 4), y * w * 4);
  }
  return out;
}

/** For each output index, the source indices it covers and their area weights (summing to 1). */
function areaWeights(sn, dn) {
  const s = sn / dn;
  const out = [];
  for (let d = 0; d < dn; d++) {
    const a = d * s, b = (d + 1) * s;
    const list = [];
    for (let i = Math.floor(a); i < Math.min(sn, Math.ceil(b)); i++) {
      const wgt = Math.min(b, i + 1) - Math.max(a, i);
      if (wgt > 1e-9) list.push(i, wgt / s);
    }
    out.push(list);
  }
  return out;
}

/** Shrinks by area averaging (every source pixel counts by how much of it each output texel covers). */
export function areaResize(img, W, H) {
  const wx = areaWeights(img.w, W), wy = areaWeights(img.h, H);
  const tmp = new Float32Array(W * img.h * 4);
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < W; x++) {
      const list = wx[x];
      const o = (y * W + x) * 4;
      for (let k = 0; k < list.length; k += 2) {
        const s = (y * img.w + list[k]) * 4, wgt = list[k + 1];
        tmp[o] += img.data[s] * wgt; tmp[o + 1] += img.data[s + 1] * wgt;
        tmp[o + 2] += img.data[s + 2] * wgt; tmp[o + 3] += img.data[s + 3] * wgt;
      }
    }
  }
  const out = makeF(W, H);
  for (let y = 0; y < H; y++) {
    const list = wy[y];
    for (let k = 0; k < list.length; k += 2) {
      const j = list[k], wgt = list[k + 1];
      for (let x = 0; x < W; x++) {
        const s = (j * W + x) * 4, o = (y * W + x) * 4;
        out.data[o] += tmp[s] * wgt; out.data[o + 1] += tmp[s + 1] * wgt;
        out.data[o + 2] += tmp[s + 2] * wgt; out.data[o + 3] += tmp[s + 3] * wgt;
      }
    }
  }
  return out;
}

/** Area resize with premultiplied alpha, so keyed-out background doesn't darken the edges. */
function areaResizeAlpha(img, W, H) {
  const pre = { w: img.w, h: img.h, data: new Float32Array(img.data) };
  for (let p = 0; p < pre.data.length; p += 4) {
    const a = pre.data[p + 3] / 255;
    pre.data[p] *= a; pre.data[p + 1] *= a; pre.data[p + 2] *= a;
  }
  const out = areaResize(pre, W, H);
  for (let p = 0; p < out.data.length; p += 4) {
    const a = out.data[p + 3] / 255;
    if (a > 1e-6) { out.data[p] /= a; out.data[p + 1] /= a; out.data[p + 2] /= a; }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Seams

/**
 * How visible a tile's wrap seam is on one axis (0 = x, 1 = y). A line step
 * is the mean colour difference between two neighbouring columns (x) or rows
 * (y). Returns
 *   mean: the wrap's step (last line to first) / the mean interior step;
 *   p90:  the wrap's step / the 90th percentile of interior steps;
 *   band: see below (a strip along the edge).
 * A wrap that looks like any other line pair has mean about 1 and p90 under
 * 1. Strongly striped tiles (thatch rows, plank joints) have some big
 * interior steps, so a wrap landing on a row edge has a high `mean` without
 * being a seam; `p90` asks whether the wrap stands out from the tile's own
 * big steps, and is what the tests hold under a limit.
 */
export function seamRatio(img, axis) {
  const { w, h, data } = img;
  const lenA = axis === 0 ? w : h, lenB = axis === 0 ? h : w;
  const step = (a0, a1) => {
    let s = 0;
    for (let b = 0; b < lenB; b++) {
      const p0 = (axis === 0 ? b * w + a0 : a0 * w + b) * 4, p1 = (axis === 0 ? b * w + a1 : a1 * w + b) * 4;
      for (let c = 0; c < 3; c++) s += Math.abs(data[p0 + c] - data[p1 + c]);
    }
    return s / (lenB * 3);
  };
  const inner = [];
  for (let a = 0; a < lenA - 1; a++) inner.push(step(a, a + 1));
  const edge = step(lenA - 1, 0);
  const mean = inner.reduce((x, y) => x + y, 0) / inner.length;
  const sorted = [...inner].sort((x, y) => x - y);
  const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
  // Edge band: a dark or light strip along an edge (bark arrives with one
  // down both sides) is not a single step, so it is measured as brightness:
  // how far the 4 lines round the wrap stray from the tile's mean, against
  // the 90th percentile of how far any 4 neighbouring lines do (plus 2
  // levels, so an axis the tile hardly varies along, logs top to bottom,
  // doesn't divide by almost nothing). Under 1: the edge is no darker or
  // lighter than the tile's own stripes.
  const line = [];
  for (let a = 0; a < lenA; a++) {
    let s = 0;
    for (let b = 0; b < lenB; b++) {
      const q = (axis === 0 ? b * w + a : a * w + b) * 4;
      s += 0.3 * data[q] + 0.59 * data[q + 1] + 0.11 * data[q + 2];
    }
    line.push(s / lenB);
  }
  const all = line.reduce((x, y) => x + y, 0) / lenA;
  const win = (a) => (line[(a - 2 + lenA) % lenA] + line[(a - 1 + lenA) % lenA] + line[a % lenA] + line[(a + 1) % lenA]) / 4;
  const devs = [];
  for (let a = 0; a < lenA; a++) devs.push(Math.abs(win(a) - all));
  devs.sort((x, y) => x - y);
  const band = Math.abs(win(0) - all) / (devs[Math.floor(lenA * 0.9)] + 2);
  return { mean: edge / Math.max(1e-6, mean), p90: edge / Math.max(1e-6, p90), band };
}

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * Makes a float tile wrap. The classic way is "offset by half, blend the
 * cross seam, offset back"; the result of that is the tile itself with a
 * band along its edges blended toward a copy shifted by half. Here the
 * shift is searched near half (30 to 70% of the tile) for the one whose
 * copy best lines up with the tile inside the blend band, so rows of
 * thatch, logs and rope ropes meet in step instead of ghosting. The band is
 * SEAM_BLEND of the tile wide across the seam (half each side), with a
 * smoothstep mask. `axes` picks which wraps are blended (band_blue: x only).
 */
export function makeTileable(img, { x = true, y = true, blend = SEAM_BLEND } = {}) {
  const { w, h, data } = img;
  const half = blend / 2;
  const mx = new Float32Array(w), my = new Float32Array(h);
  // Distance from the wrap seam (between the last and first texel), in texels, to a mask weight.
  for (let i = 0; i < w; i++) mx[i] = x ? 1 - smooth(Math.min(i + 0.5, w - i - 0.5) / (half * w)) : 0;
  for (let j = 0; j < h; j++) my[j] = y ? 1 - smooth(Math.min(j + 0.5, h - j - 0.5) / (half * h)) : 0;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) lum[i] = 0.3 * data[i * 4] + 0.59 * data[i * 4 + 1] + 0.11 * data[i * 4 + 2];
  // The band texels (mask > 0), to score each shift on.
  const band = [];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const m = Math.max(mx[i], my[j]); if (m > 0.001) band.push(i, j, m); }
  const range = (n, on) => {
    if (!on) return [0];
    const out = [];
    for (let d = Math.round(n * 0.3); d <= Math.round(n * 0.7); d++) out.push(d);
    return out;
  };
  let best = null;
  for (const dy of range(h, y)) {
    for (const dx of range(w, x)) {
      let cost = 0;
      for (let k = 0; k < band.length; k += 3) {
        const i = band[k], j = band[k + 1];
        const s = ((j + dy) % h) * w + ((i + dx) % w);
        cost += band[k + 2] * Math.abs(lum[j * w + i] - lum[s]);
      }
      if (!best || cost < best.cost - 1e-6) best = { cost, dx, dy };
    }
  }
  const out = makeF(w, h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const m = Math.max(mx[i], my[j]);
      const o = (j * w + i) * 4, s = (((j + best.dy) % h) * w + ((i + best.dx) % w)) * 4;
      for (let c = 0; c < 4; c++) out.data[o + c] = data[o + c] * (1 - m) + data[s + c] * m;
    }
  }
  return { img: out, shift: [best.dx, best.dy] };
}

// ---------------------------------------------------------------------------
// Palette (CIELAB)

function lin(c) {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function labF(t) {
  return t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
}
export function toLab(r, g, b) {
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
  const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const fx = labF(X), fy = labF(Y), fz = labF(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const hex = (c) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/**
 * The shared palette: PALETTE_SIZE colours from Elliott's v6 building sheets
 * (art/raw/v6/*_4v.png, magenta keyed out). Colours are binned (6 bits a
 * channel), each bin weighted by the square root of its pixel count so small
 * accents (turquoise, cream trim) get a say beside the big thatch and wood
 * areas, then split by median cut in CIELAB (always the box with the most
 * weighted error, on its widest axis) and refined by 8 rounds of k-means.
 * Returns RGB triples sorted dark to light.
 */
export async function buildPalette(dir = RAW6, size = PALETTE_SIZE) {
  const files = readdirSync(dir).filter((f) => f.endsWith('_4v.png')).sort();
  const bins = new Map();
  for (const f of files) {
    const img = keyMagenta(await loadImage(join(dir, f)));
    const d = img.data;
    for (let p = 0; p < d.length; p += 4) {
      if (d[p + 3] < 255) continue;
      const key = ((d[p] >> 2) << 12) | ((d[p + 1] >> 2) << 6) | (d[p + 2] >> 2);
      let b = bins.get(key);
      if (!b) bins.set(key, (b = [0, 0, 0, 0]));
      b[0] += d[p]; b[1] += d[p + 1]; b[2] += d[p + 2]; b[3]++;
    }
  }
  const keys = [...bins.keys()].sort((a, b) => a - b);
  const n = keys.length;
  const rgb = new Float64Array(n * 3), lab = new Float64Array(n * 3), wt = new Float64Array(n);
  keys.forEach((k, i) => {
    const b = bins.get(k);
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = b[c] / b[3];
    const L = toLab(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
    lab[i * 3] = L[0]; lab[i * 3 + 1] = L[1]; lab[i * 3 + 2] = L[2];
    wt[i] = Math.sqrt(b[3]);
  });
  const stats = (idx) => {
    let sw = 0; const m = [0, 0, 0];
    for (const i of idx) { sw += wt[i]; for (let c = 0; c < 3; c++) m[c] += wt[i] * lab[i * 3 + c]; }
    for (let c = 0; c < 3; c++) m[c] /= sw;
    const v = [0, 0, 0];
    for (const i of idx) for (let c = 0; c < 3; c++) v[c] += wt[i] * (lab[i * 3 + c] - m[c]) ** 2;
    return { idx, mean: m, err: v[0] + v[1] + v[2], axis: v.indexOf(Math.max(...v)), sw };
  };
  const boxes = [stats([...Array(n).keys()])];
  while (boxes.length < size) {
    let bi = -1;
    for (let i = 0; i < boxes.length; i++) if (boxes[i].idx.length > 1 && (bi < 0 || boxes[i].err > boxes[bi].err)) bi = i;
    if (bi < 0) break;
    const box = boxes[bi];
    const ax = box.axis;
    const sorted = [...box.idx].sort((a, b) => lab[a * 3 + ax] - lab[b * 3 + ax] || a - b);
    let acc = 0, cut = 1;
    for (let k = 0; k < sorted.length - 1; k++) { acc += wt[sorted[k]]; if (acc >= box.sw / 2) { cut = k + 1; break; } }
    boxes.splice(bi, 1, stats(sorted.slice(0, cut)), stats(sorted.slice(cut)));
  }
  let cent = boxes.map((b) => [...b.mean]);
  for (let it = 0; it < 8; it++) {
    const acc = cent.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < n; i++) {
      let bj = 0, bd = Infinity;
      for (let j = 0; j < cent.length; j++) {
        const d = (lab[i * 3] - cent[j][0]) ** 2 + (lab[i * 3 + 1] - cent[j][1]) ** 2 + (lab[i * 3 + 2] - cent[j][2]) ** 2;
        if (d < bd) { bd = d; bj = j; }
      }
      for (let c = 0; c < 3; c++) acc[bj][c] += wt[i] * lab[i * 3 + c];
      acc[bj][3] += wt[i];
    }
    cent = cent.map((c, j) => (acc[j][3] > 0 ? [acc[j][0] / acc[j][3], acc[j][1] / acc[j][3], acc[j][2] / acc[j][3]] : c));
  }
  // Each centre becomes the mean RGB of its bins (an actual art colour, not a Lab round trip).
  const sum = cent.map(() => [0, 0, 0, 0]);
  for (let i = 0; i < n; i++) {
    let bj = 0, bd = Infinity;
    for (let j = 0; j < cent.length; j++) {
      const d = (lab[i * 3] - cent[j][0]) ** 2 + (lab[i * 3 + 1] - cent[j][1]) ** 2 + (lab[i * 3 + 2] - cent[j][2]) ** 2;
      if (d < bd) { bd = d; bj = j; }
    }
    for (let c = 0; c < 3; c++) sum[bj][c] += wt[i] * rgb[i * 3 + c];
    sum[bj][3] += wt[i];
  }
  const pal = sum.filter((s) => s[3] > 0).map((s) => [0, 1, 2].map((c) => Math.round(s[c] / s[3])));
  const uniq = [...new Map(pal.map((c) => [hex(c), c])).values()];
  uniq.sort((a, b) => toLab(...a)[0] - toLab(...b)[0] || hex(a).localeCompare(hex(b)));
  return uniq;
}

/** A matcher: RGB → nearest palette colour in CIELAB (cached per colour). */
export function paletteMatcher(palette) {
  const labs = palette.map((c) => toLab(...c));
  const cache = new Map();
  return (r, g, b) => {
    const key = (r << 16) | (g << 8) | b;
    let hit = cache.get(key);
    if (hit === undefined) {
      const L = toLab(r, g, b);
      let bd = Infinity;
      hit = 0;
      for (let j = 0; j < labs.length; j++) {
        const d = (L[0] - labs[j][0]) ** 2 + (L[1] - labs[j][1]) ** 2 + (L[2] - labs[j][2]) ** 2;
        if (d < bd) { bd = d; hit = j; }
      }
      cache.set(key, hit);
    }
    return palette[hit];
  };
}

/** Float image → 8-bit RGBA with every opaque texel snapped to the palette (alpha 0 or 255). */
function quantize(img, match) {
  const out = { w: img.w, h: img.h, data: new Uint8ClampedArray(img.w * img.h * 4) };
  for (let p = 0; p < img.data.length; p += 4) {
    if (img.data[p + 3] < 128) continue;
    const c = match(Math.round(clamp255(img.data[p])), Math.round(clamp255(img.data[p + 1])), Math.round(clamp255(img.data[p + 2])));
    out.data[p] = c[0]; out.data[p + 1] = c[1]; out.data[p + 2] = c[2]; out.data[p + 3] = 255;
  }
  return out;
}

const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

// ---------------------------------------------------------------------------
// 11i(1): small-decal clean-up (after the shrink, before the palette step)

/**
 * Unsharp mask on a shrunk float image: colour += amount × (colour − its
 * 3×3 blur), the blur weighted by alpha (clear texels don't pull the edge
 * toward the magenta key). Alpha is unchanged. Restores the lattice and net
 * lines the area shrink averaged away.
 */
export function unsharp(img, amount = 1) {
  const out = { w: img.w, h: img.h, data: new Float32Array(img.data) };
  const K = [1, 2, 1];
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const o = (y * img.w + x) * 4;
    if (img.data[o + 3] < 128) continue;
    let r = 0, g = 0, b = 0, wsum = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= img.w || yy >= img.h) continue;
      const s = (yy * img.w + xx) * 4;
      const wgt = K[dx + 1] * K[dy + 1] * (img.data[s + 3] / 255);
      r += img.data[s] * wgt; g += img.data[s + 1] * wgt; b += img.data[s + 2] * wgt; wsum += wgt;
    }
    if (wsum <= 0) continue;
    out.data[o] = clamp255(img.data[o] + amount * (img.data[o] - r / wsum));
    out.data[o + 1] = clamp255(img.data[o + 1] + amount * (img.data[o + 1] - g / wsum));
    out.data[o + 2] = clamp255(img.data[o + 2] + amount * (img.data[o + 2] - b / wsum));
  }
  return out;
}

/**
 * A dark rim inside the silhouette: every opaque texel (alpha ≥ 128) with a
 * clear 4-neighbour (or on the image's edge) is scaled by `dark`. The shape
 * is unchanged (no texel gains or loses alpha).
 */
export function alphaRim(img, dark = 0.5) {
  const out = { w: img.w, h: img.h, data: new Float32Array(img.data) };
  const solid = (x, y) => x >= 0 && y >= 0 && x < img.w && y < img.h && img.data[(y * img.w + x) * 4 + 3] >= 128;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    if (!solid(x, y)) continue;
    if (solid(x - 1, y) && solid(x + 1, y) && solid(x, y - 1) && solid(x, y + 1)) continue;
    const o = (y * img.w + x) * 4;
    for (let k = 0; k < 3; k++) out.data[o + k] *= dark;
  }
  return out;
}

/**
 * A lighter spine: in each row whose opaque span is at least 5 texels wide,
 * the span's middle texel moves `light` of the way to warm white (a quill
 * that follows the feather's curve). Rows within 8% of either end are left
 * alone (the tip and the bare quill end).
 */
export function spine(img, light = 0.4) {
  const out = { w: img.w, h: img.h, data: new Float32Array(img.data) };
  const y0 = Math.round(img.h * 0.08), y1 = Math.round(img.h * 0.92);
  for (let y = y0; y < y1; y++) {
    let a = -1, b = -1;
    for (let x = 0; x < img.w; x++) if (img.data[(y * img.w + x) * 4 + 3] >= 128) { if (a < 0) a = x; b = x; }
    if (a < 0 || b - a + 1 < 5) continue;
    const o = (y * img.w + Math.round((a + b) / 2)) * 4;
    const W = [250, 240, 214];
    for (let k = 0; k < 3; k++) out.data[o + k] += (W[k] - out.data[o + k]) * light;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Masks and glow

/**
 * The tribe mask, with the v5 royal-blue key (process-art markTribeColour,
 * key 'blue': royal-blue seeds grown through the wider blue range, never
 * turquoise). Masked texels are baked to grey (v, v, v), v = blue × 1.4,
 * the same brightness the sprites store in their red key, so the shader can
 * tint them as the sprites do: colour = tribe × v / 214 where the mask is set.
 * Changes `img` in place; returns the mask (255 = tribe colour) and its count.
 */
export function tribeMask(img) {
  const copy = { w: img.w, h: img.h, data: new Uint8ClampedArray(img.data) };
  markTribeColour(copy, false, { key: 'blue', fillHoles: 1 });
  const mask = { w: img.w, h: img.h, data: new Uint8ClampedArray(img.w * img.h * 4) };
  let count = 0;
  for (let p = 0; p < copy.data.length; p += 4) {
    mask.data[p + 3] = 255;
    if (img.data[p + 3] === 0) continue;
    if (copy.data[p] > 0 && copy.data[p + 1] === 0 && copy.data[p + 2] === 0) {
      const v = copy.data[p];
      img.data[p] = img.data[p + 1] = img.data[p + 2] = v;
      mask.data[p] = mask.data[p + 1] = mask.data[p + 2] = 255;
      count++;
    }
  }
  return { mask, count };
}

function hue(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d === 0) return 0;
  let h;
  if (mx === r) h = 60 * (((g - b) / d) % 6);
  else if (mx === g) h = 60 * ((b - r) / d + 2);
  else h = 60 * ((r - g) / d + 4);
  return h < 0 ? h + 360 : h;
}

/**
 * Glow from warm bright pixels, on the full-size keyed art: warm orange to
 * yellow-white pixels (red ≥ 190, green ≥ 60, blue ≤ green, hue 12 to 62°)
 * inside the decal's glow box (fractions of its trimmed art: the window pane,
 * the lantern globe). The box is needed because the golden rope ties are
 * exactly the fire's orange (both about 252, 170, 10 in the art), so colour
 * alone can't tell them apart. A pixel's glow is its brightness ramped from
 * 0.35 to 0.85 (smoothstep), so the hot core glows fully and the dim orange
 * edge of the pane about half. Returns a float image with the glow in every
 * channel (alpha from the art).
 */
export function glowMap(img, box, bounds, rule = 'warm') {
  const { w, h, data } = img;
  box = box ?? [0, 0, 1, 1];
  bounds = bounds ?? { x: 0, y: 0, w, h };
  const R = GLOW_RULES[rule];
  const bx0 = bounds.x + box[0] * bounds.w, bx1 = bounds.x + box[2] * bounds.w;
  const by0 = bounds.y + box[1] * bounds.h, by1 = bounds.y + box[3] * bounds.h;
  const out = makeF(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const r = data[p], g = data[p + 1], b = data[p + 2];
      let v = 0;
      if (data[p + 3] >= 128 && x >= bx0 && x < bx1 && y >= by0 && y < by1) {
        const hh = hue(r, g, b);
        if (R.test(r, g, b, hh)) v = smooth(((0.3 * r + 0.59 * g + 0.11 * b) / 255 - R.lum[0]) / (R.lum[1] - R.lum[0])) * 255;
      }
      out.data[p] = out.data[p + 1] = out.data[p + 2] = v;
      out.data[p + 3] = data[p + 3];
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Output helpers

async function writePng(img, path, channels = 4) {
  mkdirSync(dirname(path), { recursive: true });
  let buf = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length);
  if (channels === 3) {
    const rgb = Buffer.alloc(img.w * img.h * 3);
    for (let i = 0; i < img.w * img.h; i++) { rgb[i * 3] = buf[i * 4]; rgb[i * 3 + 1] = buf[i * 4 + 1]; rgb[i * 3 + 2] = buf[i * 4 + 2]; }
    buf = rgb;
  } else if (channels === 1) {
    const g = Buffer.alloc(img.w * img.h);
    for (let i = 0; i < img.w * img.h; i++) g[i] = buf[i * 4];
    buf = g;
  }
  await sharp(buf, { raw: { width: img.w, height: img.h, channels } }).png({ compressionLevel: 9, adaptiveFiltering: false }).toFile(path);
}

function repeat(img, nx, ny) {
  const out = { w: img.w * nx, h: img.h * ny, data: new Uint8ClampedArray(img.w * nx * img.h * ny * 4) };
  for (let y = 0; y < out.h; y++) {
    for (let x = 0; x < out.w; x++) {
      const s = ((y % img.h) * img.w + (x % img.w)) * 4, o = (y * out.w + x) * 4;
      for (let c = 0; c < 4; c++) out.data[o + c] = img.data[s + c];
    }
  }
  return out;
}

/** Bounding box of texels with alpha > 0. */
function alphaBounds(img) {
  let x0 = img.w, y0 = img.h, x1 = -1, y1 = -1;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (img.data[(y * img.w + x) * 4 + 3] > 0) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * The period of a horizontal band, in source pixels: the lag (between 6% and
 * 50% of its width) at which columns best match columns that far along.
 */
function bandPeriod(img) {
  const { w, h, data } = img;
  const col = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = (y * w + x) * 4; col[x * h + y] = 0.3 * data[p] + 0.59 * data[p + 1] + 0.11 * data[p + 2]; }
  let best = null;
  const scores = [];
  for (let L = Math.round(w * 0.06); L <= Math.round(w * 0.5); L++) {
    let s = 0;
    for (let x = 0; x + L < w; x += 2) for (let y = 0; y < h; y += 4) s += Math.abs(col[x * h + y] - col[(x + L) * h + y]);
    scores.push([L, s / (Math.floor((w - L) / 2) * Math.ceil(h / 4))]);
  }
  // The first lag within 15% of the best score: the fundamental, not a multiple of it.
  const min = Math.min(...scores.map((q) => q[1]));
  best = scores.find((q) => q[1] <= min * 1.15);
  return best[0];
}

/** 11h(F): the same seam blend makeTileable gave a tile (its chosen shift), on another image of the same size (a glow map). */
function blendLike(img, shift, { x = true, y = true, blend = SEAM_BLEND } = {}) {
  const { w, h, data } = img;
  const half = blend / 2;
  const out = makeF(w, h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const mx = x ? 1 - smooth(Math.min(i + 0.5, w - i - 0.5) / (half * w)) : 0;
      const my = y ? 1 - smooth(Math.min(j + 0.5, h - j - 0.5) / (half * h)) : 0;
      const m = Math.max(mx, my);
      const o = (j * w + i) * 4, s = (((j + shift[1]) % h) * w + ((i + shift[0]) % w)) * 4;
      for (let c = 0; c < 4; c++) out.data[o + c] = data[o + c] * (1 - m) + data[s + c] * m;
    }
  }
  return out;
}

function rollF(img, dx, dy) {
  const out = makeF(img.w, img.h);
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const s = (((y + dy) % img.h) * img.w + ((x + dx) % img.w)) * 4, o = (y * img.w + x) * 4;
    for (let c = 0; c < 4; c++) out.data[o + c] = img.data[s + c];
  }
  return out;
}

function transposeF(img) {
  const out = makeF(img.h, img.w);
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const s = (y * img.w + x) * 4, o = (x * img.h + y) * 4;
    for (let c = 0; c < 4; c++) out.data[o + c] = img.data[s + c];
  }
  return out;
}

/** 11h(F): scales each channel so the image's mean colour becomes `target` (in place; the texture's own variation is kept). */
export function toneTo(img, target) {
  const m = [0, 0, 0];
  const n = img.w * img.h;
  for (let p = 0; p < img.data.length; p += 4) for (let c = 0; c < 3; c++) m[c] += img.data[p + c];
  const k = m.map((v, c) => target[c] / Math.max(1e-6, v / n));
  for (let p = 0; p < img.data.length; p += 4) for (let c = 0; c < 3; c++) img.data[p + c] = clamp255(img.data[p + c] * k[c]);
}

// ---------------------------------------------------------------------------
// The pipeline

async function processTile(id, spec, match) {
  const src = toFloat(await loadImage(join(RAW7, `${id}.png`)));
  const [W, H] = spec.size;
  let cropBox;
  if (spec.band) {
    // A wide strip: the full height, and a whole number of pattern repeats
    // as close as possible to the tile's aspect, from the middle.
    const period = bandPeriod(src);
    const want = src.h * (W / H);
    const k = Math.max(1, Math.min(Math.floor(src.w / period), Math.round(want / period)));
    const cw = Math.round(k * period);
    cropBox = { x: Math.floor((src.w - cw) / 2), y: 0, w: cw, h: src.h, period, repeats: k };
  } else if (spec.periodic) {
    // 11h(F): a strongly periodic tile (patchwork's checks): a whole number of
    // pattern repeats on each axis from the middle, so the wrap lands on a
    // repeat instead of halfway through a square.
    const px = bandPeriod(src);
    const py = bandPeriod(transposeF(src));
    const kx = Math.max(1, Math.floor(src.w / px)), ky = Math.max(1, Math.floor(src.h / py));
    const cw = Math.round(kx * px), ch = Math.round(ky * py);
    cropBox = { x: Math.floor((src.w - cw) / 2), y: Math.floor((src.h - ch) / 2), w: cw, h: ch, period: `${px}×${py}`, repeats: `${kx}×${ky}` };
  } else {
    // `zoom` < 1 keeps only the middle share (bigger features per texel: clay_hot's thin cracks).
    const s = Math.round(Math.min(src.w, src.h) * (spec.zoom ?? 1));
    cropBox = { x: Math.floor((src.w - s) / 2), y: Math.floor((src.h - s) / 2), w: s, h: s };
  }
  const small = areaResize(cropF(src, cropBox.x, cropBox.y, cropBox.w, cropBox.h), W, H);
  if (spec.tone) toneTo(small, spec.tone);
  // A tile's glow is found on the full-size art (thin cracks vanish in the shrink), shrunk and
  // strengthened (glowGain), then given the same seam blend as the colour.
  let glowSmall = null;
  if (spec.glow) {
    glowSmall = areaResize(cropF(glowMap(src, null, null, spec.glow), cropBox.x, cropBox.y, cropBox.w, cropBox.h), W, H);
    for (let p = 0; p < glowSmall.data.length; p += 4) for (let c = 0; c < 3; c++) glowSmall.data[p + c] = clamp255(glowSmall.data[p + c] * (spec.glowGain ?? 1));
  }
  const before = spec.band ? [seamRatio(small, 0)] : [seamRatio(small, 0), seamRatio(small, 1)];
  const tiled = makeTileable(small, { x: true, y: !spec.band, blend: spec.blend });
  if (spec.periodic) {
    // Roll by a quarter of a repeat (half a check), so the wrap runs through
    // the middle of a row of checks, not along their hard edges (a pure roll:
    // the tile repeats exactly as before).
    const rx = Math.round(W / (cropBox.w / Number.parseFloat(cropBox.period)) / 4);
    const ry = Math.round(H / (cropBox.h / Number.parseFloat(cropBox.period.split('×')[1])) / 4);
    tiled.img = rollF(tiled.img, rx, ry);
    tiled.shift = [tiled.shift[0], tiled.shift[1]];
    cropBox.roll = [rx, ry];
  }
  const out = quantize(tiled.img, match);
  const entry = { file: `tiles/${id}.png`, size: [W, H] };
  let maskInfo = null;
  if (spec.mask) {
    maskInfo = tribeMask(out);
    await writePng(maskInfo.mask, join(OUT, `mask/${id}.png`), 1);
    entry.mask = `mask/${id}.png`;
  }
  let glowCount = -1, glowImgT = null;
  if (spec.glow) {
    // 11h(F): from the tileable float tile (before the palette step), so the glow wraps with it.
    const g = blendLike(glowSmall, tiled.shift, { x: true, y: !spec.band, blend: spec.blend });
    const glow = { w: W, h: H, data: new Uint8ClampedArray(W * H * 4) };
    glowCount = 0;
    for (let p = 0; p < g.data.length; p += 4) {
      const v = Math.round(clamp255(g.data[p]));
      glow.data[p] = glow.data[p + 1] = glow.data[p + 2] = v;
      glow.data[p + 3] = 255;
      if (v > 64) glowCount++;
    }
    await writePng(glow, join(OUT, `glow/${id}.png`), 1);
    entry.glow = `glow/${id}.png`;
    glowImgT = glow;
  }
  const after = spec.band ? [seamRatio(out, 0)] : [seamRatio(out, 0), seamRatio(out, 1)];
  if (spec.band) entry.wrap = 'x';
  // Seam numbers per axis [x, y] (band_blue: x only), before (cropped and shrunk) and after (tileable, palette-matched).
  const r3 = (v) => +v.toFixed(2);
  entry.seam = {
    before: { mean: before.map((q) => r3(q.mean)), p90: before.map((q) => r3(q.p90)), band: before.map((q) => r3(q.band)) },
    after: { mean: after.map((q) => r3(q.mean)), p90: after.map((q) => r3(q.p90)), band: after.map((q) => r3(q.band)) },
  };
  await writePng(out, join(OUT, `tiles/${id}.png`), 3);
  await writePng(repeat(out, 2, 2), join(OUT, `tiles/${id}_preview.png`), 3);
  const notes = [`crop ${cropBox.w}×${cropBox.h}${cropBox.period ? ` (${cropBox.repeats} repeats of ${cropBox.period} px)` : ''}`, `shift ${tiled.shift.join(',')}`];
  if (maskInfo) notes.push(`${maskInfo.count} tribe texels`);
  if (glowCount >= 0) notes.push(`${glowCount} glowing texels`);
  if (spec.tone) notes.push(`toned to ${spec.tone.join(',')}`);
  return { entry, out, notes, mask: maskInfo?.mask, glow: glowImgT };
}

async function processDecal(id, spec, match) {
  const keyed = keyMagenta(await loadImage(join(RAW7, `${id}.png`)));
  const b = alphaBounds(keyed);
  let src = cropF(toFloat(keyed), b.x, b.y, b.w, b.h);
  const glowBox = Array.isArray(spec.glow) ? spec.glow : null;
  const glowRule = typeof spec.glow === 'string' ? spec.glow : 'warm';
  let glowSrc = spec.glow ? cropF(glowMap(keyed, glowBox, b, glowRule), b.x, b.y, b.w, b.h) : null;
  if (spec.wrapX) {
    // The fringe's ends curl in; keep its straight middle (the middle 80%).
    const cut = Math.round(src.w * 0.1);
    src = cropF(src, cut, 0, src.w - 2 * cut, src.h);
  }
  const aspect = src.w / src.h;
  const px = Math.round(spec.steps * DECAL_TEXELS_PER_STEP);
  const W = spec.by === 'w' ? px : Math.max(1, Math.round(px * aspect));
  const H = spec.by === 'h' ? px : Math.max(1, Math.round(px / aspect));
  let small = areaResizeAlpha(src, W, H);
  if (spec.wrapX) small = makeTileable(small, { x: true, y: false }).img;
  // 11i(1): the plain shrink, kept for ?debug=textures' before/after; then the clean-up.
  const plain = spec.sharpen || spec.rim || spec.spine ? quantize(small, match) : null;
  if (spec.sharpen) small = unsharp(small, spec.sharpen.amount);
  if (spec.spine) small = spine(small, spec.spine);
  if (spec.rim) small = alphaRim(small, spec.rim);
  const out = quantize(small, match);
  // Trim rows and columns the shrink left empty.
  const t = alphaBounds(out);
  const trim = (img) => {
    const o = { w: t.w, h: t.h, data: new (img.data.constructor)(t.w * t.h * 4) };
    for (let y = 0; y < t.h; y++) o.data.set(img.data.subarray(((t.y + y) * img.w + t.x) * 4, ((t.y + y) * img.w + t.x + t.w) * 4), y * t.w * 4);
    return o;
  };
  const final = trim(out);
  const entry = { file: `decals/${id}.png`, size: [final.w, final.h], steps: spec.steps };
  if (spec.wrapX) entry.wrap = 'x';
  const notes = [];
  let glowImg = null, maskImg = null;
  if (glowSrc) {
    const g = trim(areaResizeAlpha(glowSrc, W, H));
    const glow = { w: g.w, h: g.h, data: new Uint8ClampedArray(g.w * g.h * 4) };
    let lit = 0;
    for (let p = 0; p < g.data.length; p += 4) {
      const v = final.data[p + 3] ? Math.round(clamp255(g.data[p])) : 0;
      glow.data[p] = glow.data[p + 1] = glow.data[p + 2] = v;
      glow.data[p + 3] = 255;
      if (v > 64) lit++;
    }
    await writePng(glow, join(OUT, `glow/${id}.png`), 1);
    entry.glow = `glow/${id}.png`;
    if (spec.glowSelf) entry.glowColour = 'self';
    glowImg = glow;
    notes.push(`${lit} glowing texels`);
  }
  if (spec.mask) {
    const m = tribeMask(final);
    await writePng(m.mask, join(OUT, `mask/${id}.png`), 1);
    entry.mask = `mask/${id}.png`;
    maskImg = m.mask;
    notes.push(`${m.count} tribe texels`);
  }
  await writePng(final, join(OUT, `decals/${id}.png`), 4);
  if (plain) {
    // 11i(1): same trim as the result (the clean-up never changes alpha).
    mkdirSync(join(OUT, 'compare'), { recursive: true });
    await writePng(trim(plain), join(OUT, `compare/${id}.png`), 4);
    entry.before = `compare/${id}.png`;
  }
  return { entry, out: final, notes, glow: glowImg, mask: maskImg };
}

/** Royal blue as a tribe colour, for showing masked texels tinted in the contact sheet. */
const SHEET_TINT = [40, 70, 200];

/** A copy of an RGBA image with its masked (grey key) texels tinted like the shader does. */
function tinted(img, mask) {
  const out = { w: img.w, h: img.h, data: new Uint8ClampedArray(img.data) };
  for (let p = 0; p < out.data.length; p += 4) {
    if (!mask[p]) continue;
    for (let k = 0; k < 3; k++) out.data[p + k] = clamp255(SHEET_TINT[k] * img.data[p] / TRIBE_KEY_LEVEL);
  }
  return out;
}

function onChecker(c) {
  const bg = { w: c.w, h: c.h, data: new Uint8ClampedArray(c.w * c.h * 4) };
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
    const p = (y * c.w + x) * 4;
    const chk = ((x >> 2) + (y >> 2)) & 1 ? 150 : 110;
    const a = c.data[p + 3] / 255;
    for (let k = 0; k < 3; k++) bg.data[p + k] = c.data[p + k] * a + chk * (1 - a);
    bg.data[p + 3] = 255;
  }
  return bg;
}

/**
 * Writes a contact sheet (JPEG): every tile repeated 3×3 at 2× and every
 * decal on a checker at 6×, both scaled with nearest filtering. Masked
 * textures also appear tinted royal blue, glow maps beside their decal.
 */
async function contactSheet(results, path) {
  const pad = 16;
  const items = [];
  for (const r of Object.values(results.tiles)) {
    items.push({ img: repeat(r.out, 3, r.entry.wrap === 'x' ? 1 : 3), S: 2 });
    if (r.mask) items.push({ img: repeat(tinted(r.out, r.mask.data), 3, 1), S: 2 });
    if (r.glow) items.push({ img: r.glow, S: 2 });
  }
  for (const r of Object.values(results.decals)) {
    // 11h(F): bigger decals at a smaller zoom, so the sheet's rows still fit.
    const S = Math.max(1, Math.min(8, Math.floor(240 / Math.max(r.out.w, r.out.h))));
    items.push({ img: wrapIf(onChecker(r.out), r.entry.wrap === 'x'), S: r.entry.wrap === 'x' ? 1 : S, row: true });
    if (r.mask) items.push({ img: onChecker(tinted(r.out, r.mask.data)), S });
    if (r.glow) items.push({ img: r.glow, S });
  }
  const maxW = 1900;
  // 11g(G): decals are shrunk at 213 texels per step now (the model's density), up to 376 texels wide:
  // each item's scale comes down until it fits the sheet's width (and about 600 px of height).
  for (const it of items) it.S = Math.max(1, Math.min(it.S, Math.floor((maxW - 2 * pad) / it.img.w), Math.floor(600 / it.img.h)));
  let x = pad, y = pad, rowH = 0;
  const placed = [];
  for (const it of items) {
    const w = it.img.w * it.S, h = it.img.h * it.S;
    if (x + w + pad > maxW && x > pad) { x = pad; y += rowH + pad; rowH = 0; }
    placed.push({ ...it, x, y });
    x += w + pad; rowH = Math.max(rowH, h);
  }
  const W = maxW, H = y + rowH + pad;
  const comps = await Promise.all(placed.map(async (p) => ({
    input: await sharp(Buffer.from(p.img.data.buffer, p.img.data.byteOffset, p.img.data.length), { raw: { width: p.img.w, height: p.img.h, channels: 4 } })
      .resize(p.img.w * p.S, p.img.h * p.S, { kernel: 'nearest' }).png().toBuffer(),
    left: p.x, top: p.y,
  })));
  mkdirSync(dirname(path), { recursive: true });
  await sharp({ create: { width: W, height: H, channels: 3, background: { r: 40, g: 44, b: 52 } } }).composite(comps).jpeg({ quality: 90 }).toFile(path);
}

function wrapIf(img, on) {
  return on ? repeat(img, 3, 1) : img;
}

export async function art7({ sheet } = {}) {
  if (!existsSync(RAW7)) throw new Error('art/raw/v7/ is missing: Elliott\'s v7 textures are needed');
  const t0 = Date.now();
  const palette = await buildPalette();
  if (palette.length !== PALETTE_SIZE) throw new Error(`palette has ${palette.length} colours, not ${PALETTE_SIZE}`);
  const match = paletteMatcher(palette);
  rmSync(OUT, { recursive: true, force: true });
  const json = {
    $comment: 'Written by tools/art7.mjs (npm run art). Sizes are in texels. Masked texels are baked grey (v, v, v): tint = tribe × v / tribeKeyLevel.',
    palette: palette.map(hex),
    decalTexelsPerStep: DECAL_TEXELS_PER_STEP,
    tribeKeyLevel: TRIBE_KEY_LEVEL,
    tiles: {},
    decals: {},
  };
  const results = { tiles: {}, decals: {} };
  for (const [id, spec] of Object.entries(TILES)) {
    const r = await processTile(id, spec, match);
    json.tiles[id] = r.entry;
    results.tiles[id] = r;
    const sm = r.entry.seam, ax = (k) => sm.before.p90.map((v, i) => `${'xy'[i]} ${v}→${sm.after.p90[i]} (mean ${sm.before.mean[i]}→${sm.after.mean[i]}, band ${sm.before.band[i]}→${sm.after.band[i]})`).join(', ');
    console.log(`art7: tile ${id} ${r.entry.size.join('×')}, seam p90 ${ax()}; ${r.notes.join(', ')}`);
  }
  for (const [id, spec] of Object.entries(DECALS)) {
    const r = await processDecal(id, spec, match);
    json.decals[id] = r.entry;
    results.decals[id] = r;
    console.log(`art7: decal ${id} ${r.entry.size.join('×')}${r.notes.length ? `; ${r.notes.join(', ')}` : ''}`);
  }
  writeFileSync(join(OUT, 'textures.json'), `${JSON.stringify(json, null, 2)}\n`);
  if (sheet) await contactSheet(results, resolve(ROOT, sheet));
  console.log(`art7: done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return json;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--sheet');
  await art7({ sheet: i > 0 ? process.argv[i + 1] : undefined });
}
