// Stage 11c, part A: the art pipeline for 3D buildings made from the
// pictures themselves (see docs/notes/stage-11c-contract.md and
// docs/notes/stage-11c-art.md).
//
// For every v5 building picture (and the Spirit Circle and the Campfire) it
// writes, next to the flat sprite the game already draws:
//   - a `raw` block: the raw-pixel rectangle the processed frame was cut
//     from, the footprint centre (the 4c base line moved back by half the
//     footprint's depth) and the painted look-down angle;
//   - the back picture (art/raw/v5/<id>_back.png), processed like the front
//     on the front's scale, with its own raw block lined up with the front;
//   - maps the size of the processed frame: a depth bulge, a signed
//     brightness band-pass (relief) for front and back, and a night glow
//     mask (doorways warm, spirit diamonds and charms turquoise);
//   - the living layers: cut-out cloth pieces, the front with the cloth's
//     hole filled with the doorway colour, and smoke and doorway-light
//     points in proxy-local raw pixels.
// Trees, stumps and wood piles get the depth map only.
//
// Every map is computed on the raw picture (blur radii are in raw pixels)
// and then resampled exactly as the sprite was (see placeLikeSprite), so a
// map pixel lines up with the sprite pixel it belongs to.

import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import sharp from 'sharp';

/** The painted camera's look-down angle when a picture has no measured one (degrees). */
export const DEFAULT_VIEW_ANGLE_DEG = 55;
/** A back picture whose width differs from its front's by more than this share gets a `scale`. */
export const BACK_WIDTH_TOLERANCE = 0.02;
/** Relief band-pass: a fine blur minus a coarse blur of brightness (gaussian sigma, raw pixels). */
export const RELIEF_FINE_PX = 2.5;
export const RELIEF_COARSE_PX = 16;
/** The relief's |band| percentile that maps to ±1 (each picture is normalised on its own). */
export const RELIEF_PERCENTILE = 0.98;
/** Depth: share of the bulge and of the brightness detail, and the final blur (raw pixels). */
export const DEPTH_DETAIL = 0.14;
export const DEPTH_BLUR_PX = 4;
/** Depth: the bulge reaches full height this far in from the edge, as a share of the deepest point. */
export const DEPTH_SHOULDER = 0.55;
/** Glow: a doorway is the dark (value below this) region flood-filled from a hand-placed seed. */
export const DOOR_MAX_VALUE = 0.3;
/** Glow: dark lines thinner than twice this (raw px) don't carry a doorway fill. */
export const DOOR_OPEN_PX = 4;
/** Glow: how far (raw px) a doorway fill may spread from its seed. */
export const DOOR_REACH_PX = 160;
/** Height of a doorway light above the ground, raw px. */
export const GLOW_LIGHT_Y = 120;
/** Glow: turquoise is hue 160–200°, saturation ≥ 0.45 and value ≥ 0.55. */
export const TURQ = { hue: [160, 200], sat: 0.45, val: 0.55 };
/** Glow: a turquoise patch can glow when its area (raw px) lies in this range (bigger is cloth, like the Shade Lodge's curtain; smaller is speckle). */
export const TURQ_AREA = [12, 6000];
/** Colours of the glow mask (RGB at full strength). */
export const GLOW_WARM = [255, 138, 48];
export const GLOW_SPIRIT = [56, 236, 214];
/** The dark doorway colour behind a cut-out cloth, when the picture has no door to sample. */
export const DOOR_FALLBACK = [36, 24, 18];

// ---------------------------------------------------------------------------
// Small helpers

export function hsv(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 0) {
    if (mx === r) h = 60 * (((g - b) / d) % 6);
    else if (mx === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  return [h, mx > 0 ? d / mx : 0, mx / 255];
}

const round2 = (v) => Math.round(v * 100) / 100;
const deg = (r) => (r * 180) / Math.PI;
const rad = (d) => (d * Math.PI) / 180;

/** Brightness (0..1) and opacity (0/1) of an RGBA image. */
export function lumaAlpha(img) {
  const n = img.w * img.h;
  const L = new Float32Array(n), A = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (img.data[p + 3] < 128) continue;
    A[i] = 1;
    L[i] = (0.299 * img.data[p] + 0.587 * img.data[p + 1] + 0.114 * img.data[p + 2]) / 255;
  }
  return { L, A };
}

/** Box sizes whose three passes approximate a gaussian of this sigma. */
function boxesForGauss(sigma, n = 3) {
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
  return Array.from({ length: n }, (_, i) => (i < m ? wl : wu));
}

function boxPass(src, dst, w, h, r, horizontal) {
  const len = horizontal ? w : h, lines = horizontal ? h : w;
  const step = horizontal ? 1 : w;
  const k = 1 / (2 * r + 1);
  for (let l = 0; l < lines; l++) {
    const base = horizontal ? l * w : l;
    // Clamp to the edge value outside the image.
    const first = src[base], last = src[base + (len - 1) * step];
    // The window for j = 0 is [-r, r]: r copies of the edge, then src[0 .. r-1] (src[r] is added in the loop).
    let acc = first * r;
    for (let j = 0; j < r; j++) acc += j < len ? src[base + j * step] : last;
    for (let j = 0; j < len; j++) {
      const add = j + r < len ? src[base + (j + r) * step] : last;
      acc += add;
      dst[base + j * step] = acc * k;
      const sub = j - r >= 0 ? src[base + (j - r) * step] : first;
      acc -= sub;
    }
  }
}

/** Gaussian-like blur (three box passes per axis) of a float field. */
export function blur(field, w, h, sigma) {
  if (sigma <= 0.3) return Float32Array.from(field);
  let a = Float32Array.from(field), b = new Float32Array(field.length);
  for (const size of boxesForGauss(sigma)) {
    const r = (size - 1) >> 1;
    boxPass(a, b, w, h, r, true);
    boxPass(b, a, w, h, r, false);
  }
  return a;
}

/** Blur of `v` inside the opaque area only (transparent pixels neither give nor take). */
export function maskedBlur(v, A, w, h, sigma) {
  const va = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) va[i] = v[i] * A[i];
  const num = blur(va, w, h, sigma), den = blur(A, w, h, sigma);
  for (let i = 0; i < v.length; i++) num[i] = den[i] > 1e-4 ? num[i] / den[i] : 0;
  return num;
}

/** Chamfer (3-4) distance, in pixels, from every opaque pixel to the nearest transparent one or the image edge. */
export function edgeDistance(A, w, h) {
  const INF = 1e9;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = A[i] ? INF : 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!d[i]) continue;
    d[i] = Math.min(d[i], at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4);
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x;
    if (!d[i]) continue;
    d[i] = Math.min(d[i], at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4);
  }
  for (let i = 0; i < d.length; i++) d[i] /= 3;
  return d;
}

function percentile(values, q) {
  if (!values.length) return 0;
  const s = Float32Array.from(values).sort();
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

// ---------------------------------------------------------------------------
// The maps (each returns 8-bit pixels the size of the image it was given)

/**
 * Relief: the signed band-pass of brightness, a RELIEF_FINE_PX blur minus a
 * RELIEF_COARSE_PX blur (in the image's own pixels times `pxScale`, which is
 * image pixels per raw pixel), so thatch tiers, posts and banding stand out
 * and broad shading doesn't. Normalised by the picture's RELIEF_PERCENTILE
 * of |band| to -1..1 and stored as 128 + 127 v (128 = 0); transparent
 * pixels are 128. Returns the grey pixels and the brightness per unit.
 */
export function reliefMap(img, pxScale = 1) {
  const { w, h } = img;
  const { L, A } = lumaAlpha(img);
  const fine = maskedBlur(L, A, w, h, RELIEF_FINE_PX * pxScale);
  const coarse = maskedBlur(L, A, w, h, RELIEF_COARSE_PX * pxScale);
  const band = new Float32Array(w * h);
  const mags = [];
  for (let i = 0; i < band.length; i++) {
    if (!A[i]) continue;
    band[i] = fine[i] - coarse[i];
    mags.push(Math.abs(band[i]));
  }
  const scale = Math.max(1e-3, percentile(mags, RELIEF_PERCENTILE));
  const out = new Uint8Array(w * h).fill(128);
  for (let i = 0; i < band.length; i++) {
    if (!A[i]) continue;
    const v = Math.max(-1, Math.min(1, band[i] / scale));
    out[i] = Math.round(128 + 127 * v);
  }
  return { grey: out, scale };
}

/**
 * Depth (white near, black far): a smooth bulge from the distance to the
 * picture's edge (a rounded shoulder that reaches full height at
 * DEPTH_SHOULDER of the deepest point, so a building's middle is a broad
 * dome, not a spike), plus DEPTH_DETAIL of brightness detail (lit parts a
 * little nearer), blurred by DEPTH_BLUR_PX (raw pixels times `pxScale`).
 * Transparent pixels are 0.
 */
export function depthMap(img, pxScale = 1) {
  const { w, h } = img;
  const { L, A } = lumaAlpha(img);
  const dist = edgeDistance(A, w, h);
  let dmax = 0;
  for (let i = 0; i < dist.length; i++) if (dist[i] > dmax) dmax = dist[i];
  const reach = Math.max(1, dmax * DEPTH_SHOULDER);
  const fine = maskedBlur(L, A, w, h, 1.5 * pxScale);
  const coarse = maskedBlur(L, A, w, h, 12 * pxScale);
  const v = new Float32Array(w * h);
  for (let i = 0; i < v.length; i++) {
    if (!A[i]) continue;
    const t = Math.min(1, dist[i] / reach);
    const bulge = Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t)));
    const detail = Math.max(-1, Math.min(1, (fine[i] - coarse[i]) * 6));
    v[i] = (1 - DEPTH_DETAIL) * bulge + DEPTH_DETAIL * (0.5 + 0.5 * detail);
  }
  const sm = maskedBlur(v, A, w, h, DEPTH_BLUR_PX * pxScale);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) if (A[i]) out[i] = Math.max(1, Math.min(255, Math.round(sm[i] * 255)));
  return out;
}

/** Whether an RGB colour is the art's bright turquoise (diamonds, gems, charms). */
export function isGlowTurquoise(r, g, b) {
  const [hh, s, v] = hsv(r, g, b);
  return hh >= TURQ.hue[0] && hh <= TURQ.hue[1] && s >= TURQ.sat && v >= TURQ.val;
}

function inAnyBox(boxes, x, y) {
  return !!boxes?.some((b) => x >= b[0] && x < b[2] && y >= b[1] && y < b[3]);
}

/**
 * The night glow mask (RGB, black = none), on the raw picture:
 *  - doorways, warm orange: from each hand-placed seed (`doors`, raw px), a
 *    flood fill through opaque dark pixels (value < DOOR_MAX_VALUE) no
 *    further than DOOR_REACH_PX from the seed. The dark area is first opened
 *    by DOOR_OPEN_PX (only pixels at least that far inside it can carry the
 *    flood, so it cannot leak along thin dark outlines into posts), and the
 *    flood is then grown back by the same distance inside the dark area;
 *    darker pixels glow more (the deep inside of the opening);
 *  - spirit diamonds and charms, turquoise: 4-connected patches of bright
 *    turquoise (isGlowTurquoise) that touch one of the hand-placed `spirit`
 *    boxes (raw px, one round each diamond, gem or charm: the art's
 *    turquoise rope bindings on posts are the same colour and stay dark),
 *    with an area in TURQ_AREA (bigger patches are cloth, like the Shade
 *    Lodge's curtain); brighter pixels glow more.
 * Returns the RGBA mask (alpha 255 where lit), the door pixels' median
 * colour (the dark doorway colour), each seed's flooded box (raw px, for the
 * doorway light pools), and counts for the report.
 */
export function glowMask(img, { doors = [], spirit = [] } = {}) {
  const { w, h, data } = img;
  const n = w * h;
  const out = { w, h, data: new Uint8ClampedArray(n * 4) };
  const val = (i) => Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) / 255;
  const opaque = (i) => data[i * 4 + 3] >= 128;
  // Doorways: the dark area opened by DOOR_OPEN_PX (thin dark outlines of
  // posts and planks drop out, so the fill can't run along them), flooded
  // from each seed, then grown back by the same distance inside the dark area.
  const dark = new Float32Array(n);
  for (let i = 0; i < n; i++) if (opaque(i) && val(i) < DOOR_MAX_VALUE) dark[i] = 1;
  const inDark = edgeDistance(dark, w, h);
  const core = (i) => inDark[i] >= DOOR_OPEN_PX;
  const flooded = new Float32Array(n);
  const doorBoxes = [];
  for (const [sx, sy] of doors) {
    const x = Math.round(sx), y = Math.round(sy);
    let start = -1, bestD = Infinity;
    for (let dy = -12; dy <= 12; dy++) for (let dx = -12; dx <= 12; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const i = yy * w + xx;
      if (core(i) && dx * dx + dy * dy < bestD) { bestD = dx * dx + dy * dy; start = i; }
    }
    if (start < 0) continue;
    const stack = [start];
    flooded[start] = 1;
    const box = { x0: w, y0: h, x1: -1, y1: -1, px: 0, seed: [sx, sy] };
    doorBoxes.push(box);
    while (stack.length) {
      const i = stack.pop();
      const cx = i % w, cy = (i / w) | 0;
      box.px++;
      if (cx < box.x0) box.x0 = cx;
      if (cx > box.x1) box.x1 = cx;
      if (cy < box.y0) box.y0 = cy;
      if (cy > box.y1) box.y1 = cy;
      for (const j of [cx > 0 ? i - 1 : -1, cx < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= n || flooded[j] || !core(j)) continue;
        const jx = j % w, jy = (j / w) | 0;
        if (Math.abs(jx - x) > DOOR_REACH_PX || Math.abs(jy - y) > DOOR_REACH_PX) continue;
        flooded[j] = 1;
        stack.push(j);
      }
    }
  }
  const notFlooded = new Float32Array(n);
  for (let i = 0; i < n; i++) notFlooded[i] = flooded[i] ? 0 : 1;
  const toFlood = edgeDistance(notFlooded, w, h);
  const closed = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (dark[i] && (flooded[i] || toFlood[i] <= DOOR_OPEN_PX + 0.5)) closed[i] = 1;
  let doorPx = 0;
  const doorCols = [];
  for (let i = 0; i < n; i++) {
    if (!closed[i]) continue;
    doorPx++;
    const v = val(i);
    const k = Math.min(1, 1.15 - 0.6 * (v / DOOR_MAX_VALUE));
    const p = i * 4;
    out.data[p] = GLOW_WARM[0] * k; out.data[p + 1] = GLOW_WARM[1] * k; out.data[p + 2] = GLOW_WARM[2] * k; out.data[p + 3] = 255;
    if (flooded[i]) doorCols.push([data[p], data[p + 1], data[p + 2], v]);
  }
  // Turquoise diamonds and charms.
  const turq = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!opaque(i)) continue;
    const p = i * 4;
    if (!isGlowTurquoise(data[p], data[p + 1], data[p + 2])) continue;
    turq[i] = 1;
  }
  const seen = new Uint8Array(n);
  let spiritPx = 0, patches = 0;
  for (let s = 0; s < n; s++) {
    if (!turq[s] || seen[s]) continue;
    const members = [s];
    seen[s] = 1;
    for (let k = 0; k < members.length; k++) {
      const i = members[k], x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= n || seen[j] || !turq[j]) continue;
        seen[j] = 1;
        members.push(j);
      }
    }
    if (members.length < TURQ_AREA[0] || members.length > TURQ_AREA[1]) continue;
    if (!members.some((i) => inAnyBox(spirit, i % w, (i / w) | 0))) continue;
    patches++;
    for (const i of members) {
      const p = i * 4;
      const k = Math.min(1, 0.45 + 0.6 * val(i));
      out.data[p] = GLOW_SPIRIT[0] * k; out.data[p + 1] = GLOW_SPIRIT[1] * k; out.data[p + 2] = GLOW_SPIRIT[2] * k; out.data[p + 3] = 255;
      spiritPx++;
    }
  }
  // The doorway colour: the median of the door's pixels, channel by channel.
  let doorColour = null;
  if (doorCols.length) {
    const half = doorCols;
    const med = (c) => half.map((d) => d[c]).sort((a, b) => a - b)[half.length >> 1];
    doorColour = [med(0), med(1), med(2)];
  }
  return { mask: out, doorColour, doorPx, spiritPx, patches, doorBoxes };
}

/** Whether a colour is cloth for the cut-out ('blue+pale' as the wind masks: royal blue and turquoise cloth, pale hide and fringe). */
export function isClothColour(r, g, b, colour = 'blue+pale') {
  const [hh, s, v] = hsv(r, g, b);
  const blue = hh >= 165 && hh <= 250 && s > 0.3 && v > 0.12;
  const pale = s < 0.35 && v > 0.55;
  if (colour === 'blue') return blue;
  if (colour === 'pale') return pale;
  // Stage 11e: the v6 banners are tan hide, as saturated as the thatch, with royal-blue patterns, so
  // they are told from the dark door, posts and outlines behind them by brightness alone (`banner`).
  if (colour === 'banner') return blue || v > 0.38;
  return blue || pale;
}

/**
 * The cloth inside a raw rectangle: opaque cloth-coloured pixels
 * (isClothColour), its connected pieces of at least a tenth of the biggest
 * kept (so stray flecks of blue on a post stay put), then closed by two
 * pixels so the dark outlines and folds inside the cloth come with it.
 * Returns a mask over the whole image.
 */
export function clothMask(img, rect, colour) {
  const { w, h, data } = img;
  const [x0, y0, x1, y1] = rect.map(Math.round);
  const n = w * h;
  const m = new Uint8Array(n);
  for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
    const p = (y * w + x) * 4;
    if (data[p + 3] >= 128 && isClothColour(data[p], data[p + 1], data[p + 2], colour)) m[y * w + x] = 1;
  }
  // Connected pieces.
  const lab = new Int32Array(n).fill(-1);
  const sizes = [];
  for (let s = 0; s < n; s++) {
    if (!m[s] || lab[s] >= 0) continue;
    const id = sizes.length;
    const st = [s];
    lab[s] = id;
    let cnt = 0;
    while (st.length) {
      const i = st.pop();
      cnt++;
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= n || !m[j] || lab[j] >= 0) continue;
        lab[j] = id;
        st.push(j);
      }
    }
    sizes.push(cnt);
  }
  const big = Math.max(0, ...sizes);
  for (let i = 0; i < n; i++) if (m[i] && sizes[lab[i]] < big * 0.1) m[i] = 0;
  // Close by two pixels inside the rectangle (dilate twice, erode twice), on opaque pixels only.
  const inRect = (i) => { const x = i % w, y = (i / w) | 0; return x >= x0 && x < x1 && y >= y0 && y < y1; };
  const usable = (i) => i >= 0 && i < n && inRect(i) && data[i * 4 + 3] >= 128;
  const nbrs = (i) => { const x = i % w; return [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]; };
  let cur = m;
  for (const grow of [true, true, false, false]) {
    const nx = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (!usable(i)) continue;
      if (grow) nx[i] = cur[i] || nbrs(i).some((j) => usable(j) && cur[j]) ? 1 : 0;
      else nx[i] = cur[i] && nbrs(i).every((j) => !usable(j) || cur[j]) ? 1 : 0;
    }
    cur = nx;
  }
  // Fill holes: a charm painted on the banner (enclosed by cloth) moves with it.
  const outside = new Uint8Array(n);
  const st = [];
  for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
    if (x !== Math.max(0, x0) && x !== Math.min(w, x1) - 1 && y !== Math.max(0, y0) && y !== Math.min(h, y1) - 1) continue;
    const i = y * w + x;
    if (!cur[i]) { outside[i] = 1; st.push(i); }
  }
  while (st.length) {
    const i = st.pop();
    for (const j of nbrs(i)) {
      if (j < 0 || j >= n || !inRect(j) || cur[j] || outside[j]) continue;
      outside[j] = 1;
      st.push(j);
    }
  }
  for (let i = 0; i < n; i++) if (!cur[i] && !outside[i] && usable(i)) cur[i] = 1;
  return cur;
}

// ---------------------------------------------------------------------------
// Measuring a picture

/**
 * The 4c base line of a building picture (raw pixels): the lowest row solid
 * across at least 15% of the content width (anim-sheets autoBase), the
 * extent of the bottom eighth above it (the front walls, posts or stones),
 * and its centre.
 */
export function baseLine(img) {
  const { w, data } = img;
  let bx0 = w, by0 = img.h, bx1 = -1, by1 = -1;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3] < 128) continue;
    if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
  }
  const cw = bx1 - bx0 + 1, ch = by1 - by0 + 1;
  const count = (y) => { let k = 0; for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] >= 128) k++; return k; };
  let bottom = by1;
  for (let y = by1; y > by0; y--) if (count(y) >= cw * 0.15) { bottom = y; break; }
  let x0 = w, x1 = -1;
  for (let y = bottom - Math.round(ch / 8); y <= bottom; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3] >= 128) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
  }
  return { row: bottom + 1, x0, x1: x1 + 1, cx: (x0 + x1 + 1) / 2, content: { x: bx0, y: by0, w: cw, h: ch } };
}

/**
 * The footprint centre on the ground (raw pixels): the base line's centre,
 * moved up the picture by half the footprint's depth seen at the view
 * angle: anchorRow = baseRow - halfDepth * sin(angle). The half depth is
 * half the base line's width times the plan's depth-to-width ratio (1 for
 * square and round plans). `anchor` in the manifest overrides it where the
 * picture's base line isn't the footprint's front edge (the Dock's pier, the
 * tower's splayed legs).
 */
export function footprintAnchor(base, angleDeg, { planRatio = 1, anchor } = {}) {
  const halfW = (base.x1 - base.x0) / 2;
  const halfDepth = halfW * planRatio;
  if (anchor) return { anchorX: anchor[0], anchorRow: anchor[1], halfW, halfDepth, measured: false };
  return { anchorX: base.cx, anchorRow: base.row - halfDepth * Math.sin(rad(angleDeg)), halfW, halfDepth, measured: true };
}

/** Proxy-local (x right, y up, z toward the viewer) to raw pixels, with a raw block (contract section 4). */
export function projectToRaw(raw, x, y, z) {
  const t = rad(raw.angleDeg);
  const k = 1 / (raw.scale ?? 1);
  const up = y * Math.cos(t) - z * Math.sin(t);
  return [raw.anchorX + x * k, raw.anchorRow - up * k];
}

/** Raw pixels to proxy-local, for a point whose depth z is known (or assumed). */
export function rawToLocal(raw, rx, ry, z) {
  const t = rad(raw.angleDeg);
  const s = raw.scale ?? 1;
  return { x: (rx - raw.anchorX) * s, y: ((raw.anchorRow - ry) * s + z * Math.sin(t)) / Math.cos(t), z };
}

// ---------------------------------------------------------------------------
// Placing raw-resolution maps onto the processed frame

/**
 * Resamples a raw-resolution layer (RGBA image or 1-channel grey) the way
 * the sprite was made: the raw content box `b` scaled to `size` (smooth,
 * 'fill'), then placed at `offset` on a frame of `frame` size.
 */
export async function placeLikeSprite(layer, channels, b, size, offset, frame, fill = 0) {
  const src = channels === 1 ? Buffer.from(layer.grey.buffer, layer.grey.byteOffset, layer.grey.length)
    : Buffer.from(layer.data.buffer, layer.data.byteOffset, layer.data.length);
  let pipe = sharp(src, { raw: { width: layer.w, height: layer.h, channels } })
    .extract({ left: b.x, top: b.y, width: b.w, height: b.h })
    .resize(size[0], size[1], { kernel: 'lanczos3', fit: 'fill' });
  // sharp hands one-channel input back as sRGB: keep a single channel.
  if (channels === 1) pipe = pipe.extractChannel(0);
  const cropped = await pipe.raw().toBuffer();
  const out = new Uint8ClampedArray(frame[0] * frame[1] * channels).fill(fill);
  const [ox, oy] = offset;
  for (let y = 0; y < size[1]; y++) {
    const ty = y + oy;
    if (ty < 0 || ty >= frame[1]) continue;
    for (let x = 0; x < size[0]; x++) {
      const tx = x + ox;
      if (tx < 0 || tx >= frame[0]) continue;
      for (let c = 0; c < channels; c++) out[(ty * frame[0] + tx) * channels + c] = cropped[(y * size[0] + x) * channels + c];
    }
  }
  return out;
}

async function saveGrey(grey, w, h, path) {
  mkdirSync(dirname(path), { recursive: true });
  await sharp(Buffer.from(grey.buffer, grey.byteOffset, grey.length), { raw: { width: w, height: h, channels: 1 } })
    .png({ compressionLevel: 9 }).toFile(path);
}

async function saveRgb(rgb, w, h, path) {
  mkdirSync(dirname(path), { recursive: true });
  await sharp(Buffer.from(rgb.buffer, rgb.byteOffset, rgb.length), { raw: { width: w, height: h, channels: 3 } })
    .png({ compressionLevel: 9 }).toFile(path);
}

/** A grey map from the opaque pixels of a frame: values outside the sprite are forced to `outside`. */
function maskToSprite(grey, frameImg, outside) {
  for (let i = 0; i < grey.length; i++) if (frameImg.data[i * 4 + 3] === 0) grey[i] = outside;
  return grey;
}

/** A hand-made depth map (art/raw/depth/<id>.png, white near, the raw picture's size), or null. */
export async function handDepth(rawDir, id, rawW, rawH) {
  const p = join(rawDir, 'depth', `${id}.png`);
  if (!existsSync(p)) return null;
  const { data, info } = await sharp(p).greyscale().resize(rawW, rawH, { fit: 'fill' }).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, grey: new Uint8Array(data.buffer, data.byteOffset, data.length), file: p };
}

// ---------------------------------------------------------------------------
// The whole set for one building picture

/**
 * Everything stage 11c needs from one building picture. `ctx` comes from
 * processStages / processViews (tools/anim-sheets.mjs, tools/process-art.mjs):
 *   item, id, rawDir, rawFile (under art/raw/), outDir, artDir,
 *   raw (the keyed raw RGBA picture, as it was cut), b (its content box),
 *   size [w, h] (the scaled content), offset [x, y] (where it sits on the
 *   frame), frameSize [fw, fh], frame (the saved, tribe-marked frame),
 *   cell (raw px per frame px), lib (process-art helpers).
 * Writes the files and returns the atlas additions and report lines.
 */
export async function buildings3d(ctx) {
  const { item, id, rawDir, outDir, artDir, raw, b, size, offset, frameSize, frame, cell, lib } = ctx;
  const m3 = item.measure3d ?? {};
  const angle = item.viewAngleDeg ?? DEFAULT_VIEW_ANGLE_DEG;
  const notes = [];
  const add = {};

  // The raw block: the raw rectangle that maps exactly onto the frame.
  const kx = size[0] / b.w, ky = size[1] / b.h;
  const crop = [b.x - offset[0] / kx, b.y - offset[1] / ky, 0, 0];
  crop[2] = crop[0] + frameSize[0] / kx;
  crop[3] = crop[1] + frameSize[1] / ky;
  const base = baseLine(raw);
  const fa = footprintAnchor(base, angle, { planRatio: m3.planRatio ?? 1, anchor: m3.anchor });
  // Where the flat game puts the footprint centre: its frontCells in front of the base line (entityView families).
  const gameAnchorRow = m3.game ? base.row - m3.game.frontCells * (b.w / m3.game.cells) * Math.sin(rad(m3.game.leanDeg ?? 55)) : undefined;
  add.raw = {
    file: ctx.rawFile, w: raw.w, h: raw.h, crop: crop.map(round2),
    anchorX: round2(fa.anchorX), anchorRow: round2(fa.anchorRow), angleDeg: angle,
    // Beyond the contract (see the notes): the base line and its width, the
    // plan's half depth, and where the flat game puts the footprint centre.
    baseRow: base.row, baseWidth: base.x1 - base.x0, halfDepth: round2(fa.halfDepth),
    anchorMeasured: fa.measured,
    ...(gameAnchorRow !== undefined ? { gameAnchorRow: round2(gameAnchorRow) } : {}),
  };
  notes.push(`raw crop ${add.raw.crop.join(',')}, anchor ${add.raw.anchorX},${add.raw.anchorRow}${fa.measured ? '' : ' (given)'}, ${angle}°`);

  // Raw px -> frame px, for rectangles and points.
  const toFrame = (rx, ry) => [(rx - crop[0]) * kx, (ry - crop[1]) * ky];

  // The maps.
  const maps = {};
  const depthDir = join(outDir, 'depth');
  const artDepth = join(artDir, 'depth');
  const [fw, fh] = frameSize;
  const hand = await handDepth(rawDir, id, raw.w, raw.h);
  let depthGrey;
  if (hand) {
    depthGrey = await placeLikeSprite(hand, 1, b, size, offset, frameSize, 0);
    notes.push(`hand-made depth map ${hand.file}`);
  } else {
    const d = depthMap(raw, 1);
    depthGrey = await placeLikeSprite({ w: raw.w, h: raw.h, grey: d }, 1, b, size, offset, frameSize, 0);
  }
  maskToSprite(depthGrey, frame, 0);
  await saveGrey(depthGrey, fw, fh, join(depthDir, `${id}.png`));
  await saveGrey(depthGrey, fw, fh, join(artDepth, `${id}.png`));
  maps.depth = `depth/${id}.png`;

  const rel = reliefMap(raw, 1);
  const relGrey = maskToSprite(await placeLikeSprite({ w: raw.w, h: raw.h, grey: rel.grey }, 1, b, size, offset, frameSize, 128), frame, 128);
  await saveGrey(relGrey, fw, fh, join(depthDir, `${id}_relief.png`));
  await saveGrey(relGrey, fw, fh, join(artDepth, `${id}_relief.png`));
  maps.relief = `depth/${id}_relief.png`;
  add.raw.reliefScale = round2(rel.scale * 1000) / 1000;

  const glowOpts = item.glow ?? {};
  const g = glowMask(raw, { doors: glowOpts.doors, spirit: glowOpts.spirit });
  const glowRgba = await placeLikeSprite(g.mask, 4, b, size, offset, frameSize, 0);
  const glowRgb = new Uint8ClampedArray(fw * fh * 3);
  for (let i = 0; i < fw * fh; i++) {
    if (frame.data[i * 4 + 3] === 0) continue;
    for (let c = 0; c < 3; c++) glowRgb[i * 3 + c] = glowRgba[i * 4 + c];
  }
  await saveRgb(glowRgb, fw, fh, join(depthDir, `${id}_glow.png`));
  await saveRgb(glowRgb, fw, fh, join(artDepth, `${id}_glow.png`));
  maps.glow = `depth/${id}_glow.png`;
  notes.push(`glow: ${g.doorPx} doorway px, ${g.patches} spirit patches (${g.spiritPx} px)`);
  const doorColour = g.doorColour ?? DOOR_FALLBACK;

  // The back picture.
  const backName = findBack(rawDir, ctx.rawFile);
  if (backName) {
    const back = await processBack({ ...ctx, backName, angle, m3, frontAnchor: fa, glowOpts, notes, depthDir, artDepth });
    add.back = back.entry;
    maps.backRelief = back.relief;
    maps.backGlow = back.glow;
  }

  // Living layers: the cloth cut out of the front, and the front with the hole filled.
  const living = item.living ?? {};
  if (living.cloth?.length) {
    const hole = new Uint8Array(fw * fh);
    add.cloth = [];
    for (let k = 0; k < living.cloth.length; k++) {
      const c = living.cloth[k];
      const mRaw = clothMask(raw, c.rect, c.colour);
      const grey = new Uint8Array(raw.w * raw.h);
      for (let i = 0; i < grey.length; i++) grey[i] = mRaw[i] ? 255 : 0;
      const mFrame = await placeLikeSprite({ w: raw.w, h: raw.h, grey }, 1, b, size, offset, frameSize, 0);
      const [fx0, fy0] = toFrame(c.rect[0], c.rect[1]);
      const [fx1, fy1] = toFrame(c.rect[2], c.rect[3]);
      const r = [Math.max(0, Math.floor(fx0)), Math.max(0, Math.floor(fy0)), Math.min(fw, Math.ceil(fx1)), Math.min(fh, Math.ceil(fy1))];
      const cw = r[2] - r[0], chh = r[3] - r[1];
      const piece = { w: cw, h: chh, data: new Uint8ClampedArray(cw * chh * 4) };
      let px = 0;
      for (let y = r[1]; y < r[3]; y++) for (let x = r[0]; x < r[2]; x++) {
        const i = y * fw + x;
        if (mFrame[i] < 128 || frame.data[i * 4 + 3] === 0) continue;
        hole[i] = 1;
        px++;
        const d = ((y - r[1]) * cw + (x - r[0])) * 4;
        piece.data[d] = frame.data[i * 4]; piece.data[d + 1] = frame.data[i * 4 + 1]; piece.data[d + 2] = frame.data[i * 4 + 2];
        piece.data[d + 3] = 255;
      }
      const file = `sprites/${id}_cloth${k}.png`;
      await lib.savePng(piece, join(outDir, file));
      add.cloth.push({ file, w: cw, h: chh, rect: c.rect, frameRect: r, px });
    }
    const holed = { w: fw, h: fh, data: new Uint8ClampedArray(frame.data) };
    for (let i = 0; i < hole.length; i++) {
      if (!hole[i]) continue;
      holed.data[i * 4] = doorColour[0]; holed.data[i * 4 + 1] = doorColour[1]; holed.data[i * 4 + 2] = doorColour[2]; holed.data[i * 4 + 3] = 255;
    }
    await lib.savePng(holed, join(outDir, `sprites/${id}_holed.png`));
    maps.holed = `sprites/${id}_holed.png`;
    notes.push(`${add.cloth.length} cloth piece(s), hole filled with ${doorColour.join(',')}`);
  }
  add.maps = maps;

  // Smoke and doorway-light points, in proxy-local raw px (contract section 2).
  // Smoke is picked on the picture (`raw`, with a guessed depth `z`, 0 = the
  // footprint's middle row); points given as x, y, z are checked instead.
  const r2 = (v) => Math.round(v * 10) / 10;
  const smoke = (living.smoke ?? []).map((p) => {
    if (p.x !== undefined) {
      const [rx, ry] = projectToRaw(add.raw, p.x, p.y, p.z);
      if (p.raw && Math.hypot(rx - p.raw[0], ry - p.raw[1]) > 8) lib.warn(`${id}: living.smoke point (${p.x}, ${p.y}, ${p.z}) projects to ${rx.toFixed(0)},${ry.toFixed(0)}, not ${p.raw.join(',')}: re-measure it`);
      return { ...p, raw: p.raw ?? [r2(rx), r2(ry)] };
    }
    const q = rawToLocal(add.raw, p.raw[0], p.raw[1], p.z ?? 0);
    return { x: r2(q.x), y: r2(q.y), z: r2(q.z), rate: p.rate ?? 1, ...(p.what ? { what: p.what } : {}), raw: p.raw };
  });
  // Doorway lights: one per lit door, GLOW_LIGHT_Y above the ground just in
  // front of the door's sill (its lowest flooded row, taken as standing on the
  // ground), unless the manifest gives them.
  const sinT = Math.sin(rad(angle));
  const glowLights = living.glowLights ?? g.doorBoxes.filter((d) => d.px > 0).map((d) => {
    const cx = (d.x0 + d.x1) / 2;
    const z = (d.y1 - add.raw.anchorRow) / sinT;
    const pt = { x: r2(cx - add.raw.anchorX), y: GLOW_LIGHT_Y, z: r2(z), colour: 'warm' };
    const [rx, ry] = projectToRaw(add.raw, pt.x, pt.y, pt.z);
    return { ...pt, raw: [r2(rx), r2(ry)] };
  });
  add.viewAngleDeg = angle;
  add.living = { cloth: living.cloth ?? [], smoke, glowLights };
  if (smoke.length || glowLights.length) notes.push(`living: ${smoke.length} smoke, ${glowLights.length} doorway light(s)`);
  return { add, notes };
}

/** The back picture's file name for a front (`v5/lodge.png` -> `lodge_back.png`), if it exists. */
export function findBack(rawDir, rawFile) {
  const dir = join(rawDir, dirname(rawFile));
  const want = rawFile.split('/').pop().replace(/\.png$/i, '_back.png');
  if (!existsSync(dir)) return null;
  return readdirSync(dir).find((f) => f.toLowerCase() === want.toLowerCase()) ?? null;
}

/**
 * The back picture: keyed, scaled by the front's raw-px-per-px and
 * tribe-marked like the front, measured on its own (4c base line) and lined
 * up with the front through its raw block. Its width is the silhouette
 * (keyed content box) width, or `measure3d.widths` when measured by hand;
 * when it differs from the front's by more than BACK_WIDTH_TOLERANCE the
 * raw block gets `scale` (front raw px per back raw px).
 */
async function processBack(ctx) {
  const { item, id, rawDir, outDir, backName, m3, frontAnchor, glowOpts, notes, depthDir, artDepth, cell, lib } = ctx;
  const rawFile = join(dirname(ctx.rawFile), backName);
  const img = await lib.loadImage(join(rawDir, rawFile));
  lib.keyMagenta(img);
  const bb = lib.contentBounds(img);
  const sm = await lib.toSmoothArt(img, Math.max(1, Math.round(bb.w / cell)), { byWidth: true });
  const frame = sm.img;
  const size = [frame.w, frame.h];
  if (item.tribeColour) lib.markTribeColour(frame, false, lib.tribeOptions(item, 'finished'));
  const file = `sprites/${id}_back3d.png`;
  await lib.savePng(frame, join(outDir, file));

  const angle = m3.backAngleDeg ?? item.viewAngleDeg ?? DEFAULT_VIEW_ANGLE_DEG;
  const base = baseLine(img);
  // Silhouette widths (the keyed content boxes), unless measured by hand.
  const frontW = m3.widths?.front ?? ctx.b.w;
  const backW = m3.widths?.back ?? bb.w;
  const ratio = frontW / backW;
  const scale = Math.abs(ratio - 1) > BACK_WIDTH_TOLERANCE ? round2(ratio * 1000) / 1000 : 1;
  // The back's footprint has the front's depth (in back pixels: divided by the scale).
  const halfDepth = frontAnchor.halfDepth / scale;
  const anchorX = m3.backAnchor ? m3.backAnchor[0] : base.cx;
  const anchorRow = m3.backAnchor ? m3.backAnchor[1] : base.row - halfDepth * Math.sin(rad(angle));
  const kx = size[0] / bb.w, ky = size[1] / bb.h;
  const crop = [bb.x, bb.y, bb.x + size[0] / kx, bb.y + size[1] / ky].map(round2);
  const entry = {
    file, w: size[0], h: size[1],
    raw: {
      file: rawFile, w: img.w, h: img.h, crop, anchorX: round2(anchorX), anchorRow: round2(anchorRow), angleDeg: angle, scale,
      baseRow: base.row, baseWidth: base.x1 - base.x0, widthRatio: round2(ratio * 1000) / 1000, anchorMeasured: !m3.backAnchor,
    },
  };
  notes.push(`back ${size[0]}x${size[1]}, anchor ${entry.raw.anchorX},${entry.raw.anchorRow} at ${angle}°, width ${frontW}/${backW} = ${ratio.toFixed(3)}${scale !== 1 ? ` -> scale ${scale}` : ''}`);

  const rel = reliefMap(img, 1);
  const relGrey = maskToSprite(await placeLikeSprite({ w: img.w, h: img.h, grey: rel.grey }, 1, bb, size, [0, 0], size, 128), frame, 128);
  await saveGrey(relGrey, size[0], size[1], join(depthDir, `${id}_back_relief.png`));
  await saveGrey(relGrey, size[0], size[1], join(artDepth, `${id}_back_relief.png`));
  entry.raw.reliefScale = round2(rel.scale * 1000) / 1000;
  const g = glowMask(img, { doors: glowOpts.backDoors ?? [], spirit: glowOpts.backSpirit });
  const glowRgba = await placeLikeSprite(g.mask, 4, bb, size, [0, 0], size, 0);
  const glowRgb = new Uint8ClampedArray(size[0] * size[1] * 3);
  for (let i = 0; i < size[0] * size[1]; i++) {
    if (frame.data[i * 4 + 3] === 0) continue;
    for (let c = 0; c < 3; c++) glowRgb[i * 3 + c] = glowRgba[i * 4 + c];
  }
  await saveRgb(glowRgb, size[0], size[1], join(depthDir, `${id}_back_glow.png`));
  await saveRgb(glowRgb, size[0], size[1], join(artDepth, `${id}_back_glow.png`));
  notes.push(`back glow: ${g.doorPx} doorway px, ${g.patches} spirit patches`);
  return { entry, relief: `depth/${id}_back_relief.png`, glow: `depth/${id}_back_glow.png` };
}

/**
 * A tree, stump or wood pile: the depth map from its processed frame (the
 * frame's own pixels, so it lines up by construction), or a hand-made one
 * (art/raw/depth/<id>.png at the raw picture's size) cropped and scaled the
 * way the sprite was. `rawPerPx` sets the blur sizes.
 */
export async function propDepth({ id, rawDir, outDir, artDir, frame, raw, rawContent, smSize, frameOffset, rawPerPx }) {
  const hand = raw ? await handDepth(rawDir, id, raw.w, raw.h) : null;
  let grey;
  if (hand) {
    grey = await placeLikeSprite(hand, 1, rawContent, smSize, frameOffset, [frame.w, frame.h], 0);
  } else {
    grey = depthMap(frame, 1 / rawPerPx);
  }
  maskToSprite(grey, frame, 0);
  await saveGrey(grey, frame.w, frame.h, join(outDir, 'depth', `${id}.png`));
  await saveGrey(grey, frame.w, frame.h, join(artDir, 'depth', `${id}.png`));
  return { maps: { depth: `depth/${id}.png` }, hand: !!hand };
}

// ---------------------------------------------------------------------------
// Stage 11d: a depth strip for every unit animation sheet and unit still
// (see docs/notes/stage-11d-contract.md and docs/notes/stage-11d-art.md).

/** The largest stored depth: the strip holds depth / UNIT_DEPTH_MAX in 0..255. */
export const UNIT_DEPTH_MAX = 1.2;
/** The bulge's and the detail's weights. */
export const UNIT_DEPTH_BULGE = 0.9;
export const UNIT_DEPTH_DETAIL = 0.6;
/** The detail band-pass: brightness blurred by the fine minus the coarse sigma (frame px). */
export const UNIT_DETAIL_FINE_PX = 2;
export const UNIT_DETAIL_COARSE_PX = 10;
/** The bulge reaches full height at this percentile of the edge distance. */
export const UNIT_BULGE_PERCENTILE = 0.98;
/** The strip's cells are the frame's size divided by this (rounded). */
export const UNIT_DEPTH_CELL_DIV = 3;

/**
 * Enclosed holes in the kept shape up to this many pixels count as inside
 * for the edge distance only (they stay 0 in the strip): keying leaves a few
 * pin-holes in painted eyes and gems, and each would dent the bulge.
 */
export const UNIT_PINHOLE_PX = 16;

/** The mask with its enclosed holes of at most `maxPx` pixels (4-connected) filled. */
export function fillPinholes(mask, w, h, maxPx = UNIT_PINHOLE_PX) {
  const n = w * h;
  const seen = new Uint8Array(n);
  const out = Uint8Array.from(mask);
  const stack = [];
  for (let s = 0; s < n; s++) {
    if (mask[s] || seen[s]) continue;
    const comp = [];
    let open = false;
    seen[s] = 1; stack.push(s);
    while (stack.length) {
      const i = stack.pop();
      comp.push(i);
      const x = i % w, y = (i / w) | 0;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) open = true;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j >= 0 && !mask[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    if (!open && comp.length <= maxPx) for (const i of comp) out[i] = 1;
  }
  return out;
}

/** Cell size of a frame's depth: round(frame / 3), at least 1. */
export function unitDepthCell(fw, fh) {
  return [Math.max(1, Math.round(fw / UNIT_DEPTH_CELL_DIV)), Math.max(1, Math.round(fh / UNIT_DEPTH_CELL_DIV))];
}

/** Regions of a frame smaller than this share of its largest region are specks (depth 0). */
export const UNIT_SPECK_SHARE = 0.02;

/** The largest 8-connected region of alpha >= 128 in an RGBA picture (1 inside, 0 outside). Ties keep the first found. */
export function largestRegion(img) {
  return keptRegions(img, 1);
}

/**
 * The frame's shape: every 8-connected region of alpha >= 128 whose area is
 * at least `share` of the largest region's (1 inside, 0 outside), so a
 * dropped shield or a flying staff piece keeps its own depth and only specks
 * go. With share 1, only the largest region (ties: the first found).
 */
export function keptRegions(img, share = UNIT_SPECK_SHARE) {
  const { w, h, data } = img;
  const n = w * h;
  const label = new Int32Array(n);
  const stack = new Int32Array(n);
  let best = 0, bestSize = 0, next = 0;
  const sizes = [0];
  for (let s = 0; s < n; s++) {
    if (label[s] || data[s * 4 + 3] < 128) continue;
    const id = ++next;
    let top = 0, size = 0;
    stack[top++] = s;
    label[s] = id;
    while (top) {
      const i = stack[--top];
      size++;
      const x = i % w, y = (i / w) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const j = yy * w + xx;
          if (!label[j] && data[j * 4 + 3] >= 128) { label[j] = id; stack[top++] = j; }
        }
      }
    }
    sizes[id] = size;
    if (size > bestSize) { bestSize = size; best = id; }
  }
  const m = new Uint8Array(n);
  if (!best) return m;
  for (let i = 0; i < n; i++) {
    const id = label[i];
    if (!id) continue;
    if (share >= 1 ? id === best : sizes[id] >= share * bestSize) m[i] = 1;
  }
  return m;
}

/** 1D squared distance transform (Felzenszwalb and Huttenlocher) of f into d. */
function edt1d(f, n, d, v, z) {
  let k = 0;
  v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let p = v[k];
    let s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p);
    while (s <= z[k]) {
      k--;
      p = v[k];
      s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p);
    }
    k++;
    v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const p = v[k];
    d[q] = (q - p) * (q - p) + f[p];
  }
}

/**
 * Euclidean distance, in pixels, from every inside pixel (mask 1) to the
 * centre of the nearest outside pixel; the image's border counts as outside
 * (the picture is padded by one transparent pixel). Outside pixels are 0.
 */
export function euclideanDistance(mask, w, h) {
  const W = w + 2, H = h + 2, BIG = 1e10;
  const g = new Float64Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const inside = x > 0 && y > 0 && x <= w && y <= h && mask[(y - 1) * w + (x - 1)];
    g[y * W + x] = inside ? BIG : 0;
  }
  const len = Math.max(W, H);
  const f = new Float64Array(len), d = new Float64Array(len), v = new Int32Array(len), z = new Float64Array(len + 1);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) f[y] = g[y * W + x];
    edt1d(f, H, d, v, z);
    for (let y = 0; y < H; y++) g[y * W + x] = d[y];
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) f[x] = g[y * W + x];
    edt1d(f, W, d, v, z);
    for (let x = 0; x < W; x++) g[y * W + x] = d[x];
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = Math.sqrt(g[(y + 1) * W + x + 1]);
  return out;
}

/**
 * Area-weighted resampling of a float field from w x h to W x H (every
 * source pixel counts by how much of it falls in the target pixel), with an
 * optional weight field: then each target pixel is the weighted mean.
 */
export function areaResample(field, w, h, W, H, weight = null) {
  const axis = (n, N) => {
    // For each target index, the source indices and their overlaps.
    const s = n / N, out = [];
    for (let t = 0; t < N; t++) {
      const a = t * s, b = (t + 1) * s, list = [];
      for (let i = Math.floor(a); i < Math.min(n, Math.ceil(b)); i++) {
        const o = Math.min(b, i + 1) - Math.max(a, i);
        if (o > 1e-9) list.push([i, o]);
      }
      out.push(list);
    }
    return out;
  };
  const ax = axis(w, W), ay = axis(h, H);
  const num = new Float64Array(W * H), den = new Float64Array(W * H);
  for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) {
    let sn = 0, sd = 0;
    for (const [y, oy] of ay[Y]) for (const [x, ox] of ax[X]) {
      const i = y * w + x, k = ox * oy * (weight ? weight[i] : 1);
      sn += field[i] * k; sd += k;
    }
    num[Y * W + X] = sn; den[Y * W + X] = sd;
  }
  const out = new Float32Array(W * H);
  for (let i = 0; i < out.length; i++) out[i] = den[i] > 1e-12 ? num[i] / den[i] : 0;
  return out;
}

/** A frame's alpha (0..255) scaled to its depth cell, area-weighted. */
export function cellAlpha(img, cw, ch) {
  const a = new Float32Array(img.w * img.h);
  for (let i = 0; i < a.length; i++) a[i] = img.data[i * 4 + 3];
  return areaResample(a, img.w, img.h, cw, ch);
}

/**
 * The depth of one normalised unit frame, at full size (Float32, 0..1.2,
 * 0 outside the shape), and the shape's mask: every region of at least
 * UNIT_SPECK_SHARE of the largest, each bulging from its own edge distance,
 * all normalised by one p98 over the kept pixels. The prompt's
 * Part 1 formula; see docs/notes/stage-11d-contract.md.
 */
export function unitDepthFull(img) {
  const { w, h } = img;
  const n = w * h;
  const M = keptRegions(img);
  const d = euclideanDistance(fillPinholes(M, w, h), w, h);
  const inside = [];
  for (let i = 0; i < n; i++) if (M[i]) inside.push(d[i]);
  const p98 = Math.max(1, percentile(inside, UNIT_BULGE_PERCENTILE));
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    L[i] = (0.299 * img.data[p] + 0.587 * img.data[p + 1] + 0.114 * img.data[p + 2]) / 255;
  }
  // Blurred inside the kept shape only, so the transparent surround doesn't darken the edges.
  const fine = maskedBlur(L, M, w, h, UNIT_DETAIL_FINE_PX);
  const coarse = maskedBlur(L, M, w, h, UNIT_DETAIL_COARSE_PX);
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!M[i]) continue;
    const bulge = Math.sqrt(Math.min(1, d[i] / p98));
    const detail = fine[i] - coarse[i];
    v[i] = Math.max(0, Math.min(UNIT_DEPTH_MAX, UNIT_DEPTH_BULGE * bulge + UNIT_DEPTH_DETAIL * detail));
  }
  const sm = blur(v, w, h, Math.max(1, h / 120));
  for (let i = 0; i < n; i++) if (!M[i]) sm[i] = 0;
  return { depth: sm, mask: M };
}

/**
 * One frame's depth cell (Uint8, depth / 1.2 in 0..255): the full-size
 * depth averaged over the kept shape into the cell, then 0 wherever the
 * frame's alpha or the kept shape, each scaled to the cell, is under 128.
 * Inside pixels are at least 1, so 0 means "outside".
 */
export function unitDepthCellPixels(img, cw, ch) {
  const { depth, mask } = unitDepthFull(img);
  const mf = Float32Array.from(mask);
  const dc = areaResample(depth, img.w, img.h, cw, ch, mf);
  const mc = areaResample(mf, img.w, img.h, cw, ch);
  const ac = cellAlpha(img, cw, ch);
  const out = new Uint8Array(cw * ch);
  for (let i = 0; i < out.length; i++) {
    if (ac[i] < 128 || mc[i] * 255 < 128) continue;
    out[i] = Math.max(1, Math.min(255, Math.round((dc[i] / UNIT_DEPTH_MAX) * 255)));
  }
  return out;
}

/**
 * The depth strip of a unit sheet or still: `img` is the strip of `count`
 * frames of fw x fh, side by side (the colours before tribe marking; alpha
 * as shipped). A hand-made art/raw/depth/units/<id>.png (white near) is
 * scaled to the strip and used instead, still masked to the frames' alpha.
 * Writes depth/units/<id>.png under the assets and art folders and returns
 * the atlas `depth` entry.
 */
export async function unitDepthStrip({ id, img, fw, fh, count, rawDir, outDir, artDir }) {
  const [cw, ch] = unitDepthCell(fw, fh);
  const W = cw * count;
  const grey = new Uint8Array(W * ch);
  const handPath = join(rawDir, 'depth', 'units', `${id}.png`);
  let hand = null;
  if (existsSync(handPath)) {
    const { data } = await sharp(handPath).greyscale().resize(W, ch, { fit: 'fill' }).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
    hand = data;
  }
  for (let k = 0; k < count; k++) {
    const frame = { w: fw, h: fh, data: new Uint8ClampedArray(fw * fh * 4) };
    for (let y = 0; y < fh; y++) {
      const src = (y * img.w + k * fw) * 4;
      frame.data.set(img.data.subarray(src, src + fw * 4), y * fw * 4);
    }
    let cell;
    if (hand) {
      cell = new Uint8Array(cw * ch);
      const ac = cellAlpha(frame, cw, ch);
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const i = y * cw + x;
        if (ac[i] >= 128) cell[i] = Math.max(1, hand[y * W + k * cw + x]);
      }
    } else {
      cell = unitDepthCellPixels(frame, cw, ch);
    }
    for (let y = 0; y < ch; y++) grey.set(cell.subarray(y * cw, (y + 1) * cw), y * W + k * cw);
  }
  const file = `depth/units/${id}.png`;
  await saveGrey(grey, W, ch, join(outDir, file));
  await saveGrey(grey, W, ch, join(artDir, file));
  return { depth: { file, cellW: cw, cellH: ch, max: UNIT_DEPTH_MAX }, hand: !!hand };
}

export { deg };

// ---------------------------------------------------------------------------
// Stage 11e, part A: Elliott's v6 four-view building sheets (see
// docs/notes/stage-11e-contract.md section 2 and docs/notes/stage-11e-art.md).
//
// Each sheet (art/raw/v6/<id>_4v.png, 1312 x 1199 on magenta) holds four
// painted views in a 2 x 2 grid: front (top left), right (top right), back
// (bottom left) and left (bottom right). The views are found by outline, not
// by cutting the sheet into quarters: every connected piece of the keyed
// sheet goes to the quarter that holds most of it, and small loose bits
// (smoke, sparks, feather tips) go to the nearest main piece. Each view is
// cleaned and tribe-keyed like the v5 pictures, and packed at 1:1 into one
// power-of-two atlas per building; the relief, bump, glow, cloth and depth
// textures share that atlas's layout.

/** The views, in contract order: the sheet quarter of view k is k (0 top left, 1 top right, 2 bottom left, 3 bottom right). */
export const V6_VIEWS = ['front', 'right', 'back', 'left'];
/** A piece is a main piece when its area is at least this share of the biggest piece (and V6_MAIN_MIN_PX). */
export const V6_MAIN_SHARE = 0.02;
export const V6_MAIN_MIN_PX = 600;

/**
 * 8-connected pieces of an alpha mask (1 = opaque). Returns the label of
 * every pixel (0 = none, 1..n) and per piece its area, bounding box
 * [x0, y0, x1, y1) and how many of its pixels fall in each sheet quarter.
 */
export function labelPieces(A, w, h) {
  const n = w * h;
  const label = new Int32Array(n);
  const stack = new Int32Array(n);
  const pieces = [null];
  const hx = w / 2, hy = h / 2;
  for (let s = 0; s < n; s++) {
    if (!A[s] || label[s]) continue;
    const id = pieces.length;
    const p = { id, area: 0, box: [w, h, 0, 0], quarters: [0, 0, 0, 0] };
    pieces.push(p);
    let top = 0;
    stack[top++] = s;
    label[s] = id;
    while (top) {
      const i = stack[--top];
      const x = i % w, y = (i / w) | 0;
      p.area++;
      p.quarters[(y >= hy ? 2 : 0) + (x >= hx ? 1 : 0)]++;
      if (x < p.box[0]) p.box[0] = x;
      if (y < p.box[1]) p.box[1] = y;
      if (x + 1 > p.box[2]) p.box[2] = x + 1;
      if (y + 1 > p.box[3]) p.box[3] = y + 1;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const j = yy * w + xx;
          if (A[j] && !label[j]) { label[j] = id; stack[top++] = j; }
        }
      }
    }
  }
  return { label, pieces };
}

/**
 * Splits a keyed four-view sheet by outline. Main pieces (area at least
 * V6_MAIN_SHARE of the biggest, and V6_MAIN_MIN_PX) go to the quarter that
 * holds most of their pixels; every other piece goes to the view of the main
 * piece nearest to it (a breadth-first walk out from all main pieces, 8
 * neighbours). Returns the owning view of every pixel (-1 = background), the
 * crop of each view (its bounding box, [x0, y0, x1, y1) in sheet px) and a
 * list of the pieces with where they went, for the report and the tests.
 */
export function splitFourViews(img, { mainShare = V6_MAIN_SHARE, mainMinPx = V6_MAIN_MIN_PX } = {}) {
  const { w, h, data } = img;
  const n = w * h;
  const A = new Uint8Array(n);
  for (let i = 0; i < n; i++) A[i] = data[i * 4 + 3] >= 128 ? 1 : 0;
  const { label, pieces } = labelPieces(A, w, h);
  let biggest = 0;
  for (let k = 1; k < pieces.length; k++) biggest = Math.max(biggest, pieces[k].area);
  const limit = Math.max(mainMinPx, biggest * mainShare);
  const viewOf = new Int8Array(pieces.length).fill(-1);
  const owner = new Int8Array(n).fill(-1);
  // The walk: every pixel learns the view of its nearest main-piece pixel.
  const near = new Int8Array(n).fill(-1);
  const dist = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  let qh = 0, qt = 0;
  for (let k = 1; k < pieces.length; k++) {
    const p = pieces[k];
    if (p.area < limit) continue;
    let best = 0;
    for (let q = 1; q < 4; q++) if (p.quarters[q] > p.quarters[best]) best = q;
    viewOf[k] = best;
    p.main = true;
  }
  for (let i = 0; i < n; i++) {
    const k = label[i];
    if (k && pieces[k].main) { near[i] = viewOf[k]; dist[i] = 0; queue[qt++] = i; }
  }
  while (qh < qt) {
    const i = queue[qh++];
    const x = i % w, y = (i / w) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= w) continue;
        const j = yy * w + xx;
        if (dist[j] >= 0) continue;
        dist[j] = dist[i] + 1;
        near[j] = near[i];
        queue[qt++] = j;
      }
    }
  }
  // Loose pieces: the view nearest to their nearest pixel.
  const bestD = new Int32Array(pieces.length).fill(2 ** 30);
  for (let i = 0; i < n; i++) {
    const k = label[i];
    if (!k || pieces[k].main) continue;
    if (dist[i] < bestD[k]) { bestD[k] = dist[i]; viewOf[k] = near[i]; }
  }
  const crops = [0, 1, 2, 3].map(() => [w, h, 0, 0]);
  const area = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    const k = label[i];
    if (!k) continue;
    const v = viewOf[k];
    owner[i] = v;
    area[v]++;
    const x = i % w, y = (i / w) | 0;
    const c = crops[v];
    if (x < c[0]) c[0] = x;
    if (y < c[1]) c[1] = y;
    if (x + 1 > c[2]) c[2] = x + 1;
    if (y + 1 > c[3]) c[3] = y + 1;
  }
  for (let v = 0; v < 4; v++) if (!area[v]) throw new Error(`no piece found for the ${V6_VIEWS[v]} view`);
  const list = pieces.slice(1).map((p) => ({
    area: p.area, box: p.box, main: !!p.main, view: viewOf[p.id],
    // A piece that crosses into another quarter than the one it went to (the check the contact sheet shows).
    spills: p.quarters.some((c, q) => c > 0 && q !== viewOf[p.id]),
    ...(p.main ? {} : { gap: bestD[p.id] }),
  }));
  return { owner, crops, area, pieces: list, mainLimit: limit };
}

/** The pixels of view `v` (owner map from splitFourViews) inside `crop`, as an RGBA image the crop's size; other views' pixels are transparent. */
export function viewImage(img, owner, v, crop) {
  const [x0, y0, x1, y1] = crop;
  const cw = x1 - x0, chh = y1 - y0;
  const out = { w: cw, h: chh, data: new Uint8ClampedArray(cw * chh * 4) };
  for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
    const i = (y + y0) * img.w + (x + x0);
    if (owner[i] !== v) continue;
    const s = i * 4, d = (y * cw + x) * 4;
    out.data[d] = img.data[s]; out.data[d + 1] = img.data[s + 1]; out.data[d + 2] = img.data[s + 2]; out.data[d + 3] = img.data[s + 3];
  }
  return out;
}

/** Padding (atlas px) kept clear round every view in the atlas, on each side (so two views are at least twice this apart). */
export const V6_PAD = 12;
/** Relief: the depth map's band-pass, a fine blur minus a coarse blur (sigma, sheet px). */
export const V6_RELIEF_FINE_PX = 3;
export const V6_RELIEF_COARSE_PX = 24;
/** The relief's |band| percentile that maps to ±1 (one scale per building, over all four views). */
export const V6_RELIEF_PERCENTILE = 0.98;
/** Bump: the depth lightly blurred (sigma, sheet px), plus this share of the picture's brightness. */
export const V6_BUMP_BLUR_PX = 1.5;
export const V6_BUMP_LUMA = 0.15;
/** A depth-map pixel brighter than this is inside the drawn outline (the background is black). */
export const V6_DEPTH_FLOOR = 12;
/** How far (sheet px) a depth map may be shifted to line up with its sheet. */
export const V6_DEPTH_SHIFT_MAX = 8;
/**
 * Glow, inside hand-placed boxes (art/manifest.json `glow6.boxes`, sheet px,
 * one round each lit window band, lantern, brazier, torch or spirit flame):
 * warm light seeds at hot yellow (V6_WARM_SEED) or a near-white flame core
 * (V6_WARM_CORE) and grows V6_GLOW_GROW_PX through hot orange
 * (V6_WARM_GROW); cyan spirit flame seeds at bright cyan-white and grows
 * through bright turquoise. Sunlit thatch is a paler, less saturated gold
 * (hue under about 42 degrees) and doesn't seed.
 */
export const V6_WARM_SEED = { hue: [42, 64], sat: 0.5, val: 0.9 };
export const V6_WARM_CORE = { hue: [30, 66], sat: [0.06, 0.5], val: 0.96 };
export const V6_WARM_GROW = { hue: [4, 60], sat: 0.6, val: 0.5 };
export const V6_CYAN_SEED = { hue: [158, 205], sat: 0.12, val: 0.85 };
export const V6_CYAN_GROW = { hue: [155, 210], sat: 0.25, val: 0.55 };
export const V6_GLOW_GROW_PX = 4;
/** Lights: lit pixels of one box within this distance (px) make one light, which needs at least V6_LIGHT_MIN_PX pixels. */
export const V6_LIGHT_MERGE_PX = 8;
export const V6_LIGHT_MIN_PX = 12;
/** The kinds of light the client knows (contract section 2). */
export const V6_LIGHT_KINDS = ['window', 'lantern', 'brazier', 'fire', 'door'];

const inHue = (hh, [a, b]) => hh >= a && hh <= b;

/** Packs the four crops ([w, h]) at 1:1 into the smallest power-of-two atlas (1024 to 4096 a side) with `pad` clear on every side of each. */
export function packAtlas(sizes, pad = V6_PAD) {
  const cands = [[1024, 1024], [2048, 1024], [1024, 2048], [2048, 2048], [4096, 2048], [2048, 4096], [4096, 4096]];
  const orders = [[0, 1, 2, 3], [...sizes.keys()].sort((a, b) => sizes[b][1] - sizes[a][1] || a - b)];
  for (const [W, H] of cands) {
    for (const order of orders) {
      const rects = [];
      let x = 0, y = 0, rowH = 0, ok = true;
      for (const k of order) {
        const [w, h] = sizes[k];
        const bw = w + 2 * pad, bh = h + 2 * pad;
        if (x + bw > W) { x = 0; y += rowH; rowH = 0; }
        if (x + bw > W || y + bh > H) { ok = false; break; }
        rects[k] = [x + pad, y + pad, x + pad + w, y + pad + h];
        x += bw;
        rowH = Math.max(rowH, bh);
      }
      if (ok) return { w: W, h: H, rects };
    }
  }
  throw new Error('the four views do not fit a 4096 px atlas');
}

/**
 * For every pixel of a W x H field, the index of the nearest pixel where
 * `inside` is set (a breadth-first walk, 4 neighbours), so colour and maps
 * can be bled out of the content into the padding; -1 when there is none.
 */
export function nearestInside(inside, W, H) {
  const n = W * H;
  const src = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  let qh = 0, qt = 0;
  for (let i = 0; i < n; i++) if (inside[i]) { src[i] = i; queue[qt++] = i; }
  while (qh < qt) {
    const i = queue[qh++];
    const x = i % W;
    const s = src[i];
    if (x > 0 && src[i - 1] < 0) { src[i - 1] = s; queue[qt++] = i - 1; }
    if (x < W - 1 && src[i + 1] < 0) { src[i + 1] = s; queue[qt++] = i + 1; }
    if (i >= W && src[i - W] < 0) { src[i - W] = s; queue[qt++] = i - W; }
    if (i + W < n && src[i + W] < 0) { src[i + W] = s; queue[qt++] = i + W; }
  }
  return src;
}

/** Copies every outside pixel's channels from its nearest inside pixel (nearestInside), in place. */
export function bleed(buf, channels, src, keepAlpha = true) {
  for (let i = 0; i < src.length; i++) {
    const s = src[i];
    if (s < 0 || s === i) continue;
    const last = keepAlpha && channels === 4 ? 3 : channels;
    for (let c = 0; c < last; c++) buf[i * channels + c] = buf[s * channels + c];
  }
  return buf;
}

/**
 * Lines a depth map up with one view: compares the depth map's outline
 * (pixels above V6_DEPTH_FLOOR) with the view's opaque pixels through their
 * column and row counts, finds the shift (up to V6_DEPTH_SHIFT_MAX) that
 * matches them best, and scores the overlap (intersection over union) with
 * and without it. The shift is kept only when it beats no shift.
 */
export function alignDepth(depth, owner, v, crop, W, H) {
  const S = V6_DEPTH_SHIFT_MAX;
  const x0 = Math.max(0, crop[0] - S), y0 = Math.max(0, crop[1] - S), x1 = Math.min(W, crop[2] + S), y1 = Math.min(H, crop[3] + S);
  const cw = x1 - x0, chh = y1 - y0;
  const colV = new Float64Array(cw), rowV = new Float64Array(chh), colD = new Float64Array(cw), rowD = new Float64Array(chh);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = y * W + x;
    if (owner[i] === v) { colV[x - x0]++; rowV[y - y0]++; }
    if (depth[i] > V6_DEPTH_FLOOR) { colD[x - x0]++; rowD[y - y0]++; }
  }
  const bestShift = (a, b) => {
    let best = 0, bestErr = Infinity;
    for (let d = -S; d <= S; d++) {
      let err = 0;
      for (let k = 0; k < a.length; k++) { const j = k + d; const bv = j >= 0 && j < b.length ? b[j] : 0; err += Math.abs(a[k] - bv); }
      if (err < bestErr - 1e-9 || (Math.abs(err - bestErr) < 1e-9 && Math.abs(d) < Math.abs(best))) { bestErr = err; best = d; }
    }
    return best;
  };
  const iou = (dx, dy) => {
    let inter = 0, union = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const a = owner[y * W + x] === v;
      const xx = x + dx, yy = y + dy;
      const b = xx >= 0 && yy >= 0 && xx < W && yy < H && depth[yy * W + xx] > V6_DEPTH_FLOOR;
      if (a && b) inter++;
      if (a || b) union++;
    }
    return union ? inter / union : 0;
  };
  const dx = bestShift(colV, colD), dy = bestShift(rowV, rowD);
  const before = iou(0, 0);
  const after = dx || dy ? iou(dx, dy) : before;
  const keep = after > before + 0.002;
  return { shift: keep ? [dx, dy] : [0, 0], iou: Math.round((keep ? after : before) * 1000) / 1000, iouUnshifted: Math.round(before * 1000) / 1000, found: [dx, dy] };
}

/**
 * The glow of one view and its lights. `boxes` are [x0, y0, x1, y1, kind,
 * colour] in view px (colour 'warm' or 'cyan'; cyan by default for none,
 * as kind 'lantern' or 'fire' of a spirit flame says it in the manifest).
 * Inside each box, seeds of its colour grow up to V6_GLOW_GROW_PX steps
 * through the grow range, never leaving the box. Brighter pixels glow more.
 * Each box's lit pixels closer than V6_LIGHT_MERGE_PX make one light (at
 * least V6_LIGHT_MIN_PX pixels) of the box's kind, at their centre.
 * Returns the RGBA mask (black = none, alpha 255 where lit), the lit map
 * (1 warm, 2 cyan), pixel counts and the lights (view px).
 */
/** A doorway's lit inside is dimmer than a window's flame: a looser seed for kind 'door' boxes. */
/** Kinds whose box gives one light (the lit pixels' centre), not one per lit patch. */
export const V6_ONE_LIGHT_KINDS = ['door', 'fire', 'brazier'];
export const V6_DOOR_SEED = { hue: [18, 50], sat: 0.45, val: 0.62 };

export function glowMask6(img, boxes = []) {
  const { w, h, data } = img;
  const n = w * h;
  const lit = new Uint8Array(n);
  const V = new Float32Array(n);
  const lights = [];
  for (const [bx0, by0, bx1, by1, kind = 'window', colour = 'warm'] of boxes) {
    const x0 = Math.max(0, Math.floor(bx0)), y0 = Math.max(0, Math.floor(by0)), x1 = Math.min(w, Math.ceil(bx1)), y1 = Math.min(h, Math.ceil(by1));
    if (x1 <= x0 || y1 <= y0) continue;
    const k = colour === 'cyan' ? 2 : 1;
    const bw = x1 - x0, bh = y1 - y0;
    const grow = new Uint8Array(bw * bh), on = new Uint8Array(bw * bh);
    let front = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * w + x, p = i * 4, j = (y - y0) * bw + (x - x0);
      if (data[p + 3] < 128) continue;
      const [hh, s, v] = hsv(data[p], data[p + 1], data[p + 2]);
      V[i] = v;
      let seed;
      if (k === 1) {
        seed = (inHue(hh, V6_WARM_SEED.hue) && s >= V6_WARM_SEED.sat && v >= V6_WARM_SEED.val)
          || (kind === 'door' && inHue(hh, V6_DOOR_SEED.hue) && s >= V6_DOOR_SEED.sat && v >= V6_DOOR_SEED.val)
          || (inHue(hh, V6_WARM_CORE.hue) && s >= V6_WARM_CORE.sat[0] && s <= V6_WARM_CORE.sat[1] && v >= V6_WARM_CORE.val);
        grow[j] = seed || (inHue(hh, V6_WARM_GROW.hue) && s >= V6_WARM_GROW.sat && v >= V6_WARM_GROW.val) ? 1 : 0;
      } else {
        seed = inHue(hh, V6_CYAN_SEED.hue) && s >= V6_CYAN_SEED.sat && v >= V6_CYAN_SEED.val;
        grow[j] = seed || (inHue(hh, V6_CYAN_GROW.hue) && s >= V6_CYAN_GROW.sat && v >= V6_CYAN_GROW.val) ? 1 : 0;
      }
      if (seed) { on[j] = 1; front.push(j); }
    }
    for (let step = 0; step < V6_GLOW_GROW_PX && front.length; step++) {
      const next = [];
      for (const j of front) {
        const x = j % bw;
        for (const q of [x > 0 ? j - 1 : -1, x < bw - 1 ? j + 1 : -1, j - bw, j + bw]) {
          if (q < 0 || q >= on.length || on[q] || !grow[q]) continue;
          on[q] = 1; next.push(q);
        }
      }
      front = next;
    }
    for (let j = 0; j < on.length; j++) if (on[j]) lit[(y0 + ((j / bw) | 0)) * w + x0 + (j % bw)] = k;
    // The box's lights: lit pixels merged across small gaps (a window's lattice).
    const near = new Float32Array(bw * bh);
    for (let j = 0; j < near.length; j++) near[j] = on[j] ? 0 : 1;
    const d = edgeDistance(near, bw, bh);
    const seen = new Uint8Array(bw * bh);
    const first = lights.length;
    for (let s0 = 0; s0 < on.length; s0++) {
      if (!on[s0] || seen[s0]) continue;
      const st = [s0];
      seen[s0] = 1;
      let sx = 0, sy = 0, cnt = 0;
      while (st.length) {
        const j = st.pop();
        const x = j % bw, y = (j / bw) | 0;
        if (on[j]) { sx += x; sy += y; cnt++; }
        for (const q of [x > 0 ? j - 1 : -1, x < bw - 1 ? j + 1 : -1, j - bw, j + bw]) {
          if (q < 0 || q >= on.length || seen[q] || !(on[q] || d[q] <= V6_LIGHT_MERGE_PX / 2)) continue;
          seen[q] = 1; st.push(q);
        }
      }
      if (cnt >= V6_LIGHT_MIN_PX) lights.push({ x: x0 + sx / cnt + 0.5, row: y0 + sy / cnt + 0.5, colour: k === 1 ? 'warm' : 'cyan', kind, px: cnt });
    }
    // A lit doorway, a fire or a brazier is one light, however its glow is broken up.
    if (V6_ONE_LIGHT_KINDS.includes(kind) && lights.length - first > 1) {
      const parts = lights.splice(first);
      const px = parts.reduce((a, l) => a + l.px, 0);
      lights.push({ x: parts.reduce((a, l) => a + l.x * l.px, 0) / px, row: parts.reduce((a, l) => a + l.row * l.px, 0) / px, colour: parts[0].colour, kind, px });
    }
  }
  const out = { w, h, data: new Uint8ClampedArray(n * 4) };
  let warm = 0, cyan = 0;
  for (let i = 0; i < n; i++) {
    if (!lit[i]) continue;
    const c = lit[i] === 1 ? GLOW_WARM : GLOW_SPIRIT;
    const k = Math.min(1, 0.35 + 0.7 * V[i]);
    const p = i * 4;
    out.data[p] = c[0] * k; out.data[p + 1] = c[1] * k; out.data[p + 2] = c[2] * k; out.data[p + 3] = 255;
    if (lit[i] === 1) warm++; else cyan++;
  }
  return { mask: out, lit, warm, cyan, lights };
}

/** Sheet-px boxes [x0, y0, x1, y1] that touch a crop, moved into the crop's own pixels. */
function boxesInCrop(boxes, crop) {
  return (boxes ?? []).filter((b) => b[2] > crop[0] && b[0] < crop[2] && b[3] > crop[1] && b[1] < crop[3])
    .map((b) => [b[0] - crop[0], b[1] - crop[1], b[2] - crop[0], b[3] - crop[1], ...b.slice(4)]);
}

/**
 * Clears painted smoke inside boxes (view px, placed over the smoke that
 * rises clear of the building): smoke painted over the magenta keeps a pink
 * or lavender cast after keying (hue 250 to 18 degrees, saturation below
 * 0.4) or is plain grey; everything in a box marked 'all'. Smoke painted
 * over the roof, posts and fire pit takes their warm colour and stays (it
 * is baked into the painting). Returns pixels cleared.
 */
export function clearSmoke(img, boxes) {
  const { w, data } = img;
  let n = 0;
  for (const [x0, y0, x1, y1, all] of boxes) {
    for (let y = Math.max(0, y0); y < Math.min(img.h, y1); y++) for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
      const p = (y * w + x) * 4;
      if (!data[p + 3]) continue;
      const [hh, sat] = hsv(data[p], data[p + 1], data[p + 2]);
      if (all === 'all' || sat < 0.08 || (sat < 0.4 && (hh >= 250 || hh <= 18))) { data[p] = data[p + 1] = data[p + 2] = data[p + 3] = 0; n++; }
    }
  }
  return n;
}

/** A grey PNG (any channels) as one channel the given size, or null when the file is missing. */
async function loadGrey(path, w, h) {
  if (!path || !existsSync(path)) return null;
  const { data, info } = await sharp(path).greyscale().resize(w, h, { fit: 'fill' }).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  return { grey: new Uint8Array(data.buffer, data.byteOffset, data.length), w: info.width, h: info.height };
}

/** Writes a W x H texture of `channels` channels (1, 3 or 4) as PNG. */
async function saveTexture(buf, W, H, channels, path) {
  mkdirSync(dirname(path), { recursive: true });
  let pipe = sharp(Buffer.from(buf.buffer, buf.byteOffset, buf.length), { raw: { width: W, height: H, channels } });
  // One channel stays one channel (sharp would write it as RGB).
  if (channels === 1) pipe = pipe.toColourspace('b-w');
  await pipe.png({ compressionLevel: 9, adaptiveFiltering: false }).toFile(path);
}

/**
 * Everything stage 11e needs from one v6 sheet (contract section 2). `ctx`:
 *   item (the manifest entry, kind "fourViews"), rawDir, outDir, artDir,
 *   lib (process-art helpers: loadImage, keyMagenta, removeSpecks,
 *   contentBounds, toSmoothArt, markTribeColour, tribeOptions, savePng,
 *   autoBase, WIND_ALPHA_MIN, WIND_ALPHA_MAX, BUILDING_WIDTH, warn).
 * Writes public/assets/buildings6/<id>.json and its textures and the flat
 * front picture sprites/<id>_v6.png, and returns the JSON, the flat
 * picture's atlas fields and report lines.
 */
export async function buildings6(ctx) {
  const { item, rawDir, outDir, lib } = ctx;
  const id = item.replaces ?? item.id;
  const notes = [];
  const t0 = Date.now();
  const sheetFile = join(item.dir ?? '', item.file);
  const sheet = await lib.loadImage(join(rawDir, sheetFile));
  const SW = sheet.w, SH = sheet.h;
  lib.keyMagenta(sheet, { speckPx: 8 });
  const split = splitFourViews(sheet);
  const loose = split.pieces.filter((p) => !p.main);
  notes.push(`${split.pieces.length} pieces (${loose.length} loose${split.pieces.some((p) => p.spills) ? `, ${split.pieces.filter((p) => p.spills).length} over a middle line` : ''})`);

  // Each view's own picture, smoke cleared (the code smoke takes over), its crop tightened.
  const views = [];
  const smoke = [];
  for (let v = 0; v < 4; v++) {
    let crop = split.crops[v];
    let img = viewImage(sheet, split.owner, v, crop);
    const boxes = (item.smoke ?? []).filter((s) => {
      const [x0, y0, x1, y1] = s.box;
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      return cx >= crop[0] && cx < crop[2] && cy >= crop[1] && cy < crop[3];
    });
    if (boxes.length) {
      const cleared = clearSmoke(img, boxes.map((s) => [s.box[0] - crop[0], s.box[1] - crop[1], s.box[2] - crop[0], s.box[3] - crop[1], s.all ? 'all' : undefined]));
      lib.removeSpecks(img, 40);
      const b = lib.contentBounds(img);
      const tight = [crop[0] + b.x, crop[1] + b.y, crop[0] + b.x + b.w, crop[1] + b.y + b.h];
      img = viewImage({ w: img.w, h: img.h, data: img.data }, ownerAll(img), 0, [b.x, b.y, b.x + b.w, b.y + b.h]);
      crop = tight;
      for (const s of boxes) smoke.push({ view: v, from: s.from, what: s.what });
      notes.push(`${V6_VIEWS[v]}: ${cleared} smoke px cleared`);
    }
    const base = baseLine(img);
    const halfW = (base.x1 - base.x0) / 2;
    const sinT = Math.sin(rad(item.pitchGuessDeg ?? DEFAULT_VIEW_ANGLE_DEG));
    views.push({
      v, name: V6_VIEWS[v], crop, img,
      groundRow: crop[1] + base.row,
      anchorGuess: [round2(crop[0] + base.cx), round2(crop[1] + base.row - halfW * (item.planRatio ?? 1) * sinT)],
      baseWidth: base.x1 - base.x0,
    });
  }

  // Depth: Elliott's map lined up with the sheet, or (the Campfire) computed with the 11c method.
  const depthFile = item.depth ? join(rawDir, item.dir ?? '', item.depth) : null;
  const depthSheet = await loadGrey(depthFile, SW, SH);
  if (item.depth && !depthSheet) lib.warn(`${id}: depth map ${item.depth} not found; computing one`);
  const depthNote = [];
  for (const view of views) {
    const { img, crop } = view;
    const n = img.w * img.h;
    const d = new Float32Array(n);
    if (depthSheet) {
      const al = alignDepth(depthSheet.grey, split.owner, view.v, split.crops[view.v], SW, SH);
      view.depthAlign = al;
      const [dx, dy] = al.shift;
      for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
        const i = y * img.w + x;
        if (img.data[i * 4 + 3] < 128) continue;
        const sx = Math.min(SW - 1, Math.max(0, crop[0] + x + dx)), sy = Math.min(SH - 1, Math.max(0, crop[1] + y + dy));
        d[i] = depthSheet.grey[sy * SW + sx] / 255;
      }
      depthNote.push(`${view.name} IoU ${al.iou}${al.shift[0] || al.shift[1] ? ` shifted ${al.shift.join(',')}` : ''}`);
    } else {
      const g = depthMap(img, 1);
      for (let i = 0; i < n; i++) d[i] = g[i] / 255;
    }
    view.depth = d;
  }
  notes.push(depthSheet ? `depth ${depthNote.join(', ')}` : 'depth computed (11c method)');

  // Relief (band-pass of the depth, one scale per building) and bump (lightly blurred depth plus a little brightness).
  const mags = [];
  for (const view of views) {
    const { img } = view;
    const { L, A } = lumaAlpha(img);
    const fine = maskedBlur(view.depth, A, img.w, img.h, V6_RELIEF_FINE_PX);
    const coarse = maskedBlur(view.depth, A, img.w, img.h, V6_RELIEF_COARSE_PX);
    const band = new Float32Array(img.w * img.h);
    for (let i = 0; i < band.length; i++) if (A[i]) { band[i] = fine[i] - coarse[i]; if (i % 3 === 0) mags.push(Math.abs(band[i])); }
    view.band = band;
    const soft = maskedBlur(view.depth, A, img.w, img.h, V6_BUMP_BLUR_PX);
    const lum = maskedBlur(L, A, img.w, img.h, 1);
    const bump = new Uint8Array(img.w * img.h);
    for (let i = 0; i < bump.length; i++) if (A[i]) bump[i] = Math.max(0, Math.min(255, Math.round(255 * ((1 - V6_BUMP_LUMA) * soft[i] + V6_BUMP_LUMA * lum[i]))));
    view.bump = bump;
    view.A = A;
  }
  const reliefScale = Math.max(1e-3, percentile(mags, V6_RELIEF_PERCENTILE));
  for (const view of views) {
    const g = new Uint8Array(view.band.length).fill(128);
    for (let i = 0; i < g.length; i++) if (view.A[i]) g[i] = Math.round(128 + 127 * Math.max(-1, Math.min(1, view.band[i] / reliefScale)));
    view.relief = g;
  }

  // Glow and lights (on the colours before the tribe key), in hand-placed boxes.
  let warmPx = 0, cyanPx = 0;
  for (const view of views) {
    const boxes = boxesInCrop((item.glow6?.boxes ?? []).map((g) => [...g.box, g.kind ?? 'window', g.colour ?? 'warm']), view.crop);
    const g = glowMask6(view.img, boxes);
    view.glow = g.mask;
    warmPx += g.warm; cyanPx += g.cyan;
    view.lights = g.lights;
  }

  // Cloth: banners and door cloths in hand-placed rects (sheet px), weight 0 at the hanging edge, 1 at the hem.
  for (const view of views) {
    const { img, crop } = view;
    view.clothGrey = new Uint8Array(img.w * img.h);
    view.cloth = [];
    for (const c of item.cloth6 ?? []) {
      const [x0, y0, x1, y1] = c.rect;
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      if (!(cx >= crop[0] && cx < crop[2] && cy >= crop[1] && cy < crop[3])) continue;
      const r = [x0 - crop[0], y0 - crop[1], x1 - crop[0], y1 - crop[1]];
      const m = clothMask(img, r, c.colour ?? 'banner');
      let hem = -1, cnt = 0;
      for (let i = 0; i < m.length; i++) if (m[i]) { hem = Math.max(hem, (i / img.w) | 0); cnt++; }
      if (!cnt) { lib.warn(`${id}: cloth rect ${c.rect.join(',')} holds no cloth`); continue; }
      const top = Math.max(0, r[1]);
      for (let i = 0; i < m.length; i++) {
        if (!m[i]) continue;
        const y = (i / img.w) | 0;
        view.clothGrey[i] = Math.max(view.clothGrey[i], Math.round(255 * Math.max(0, Math.min(1, (y - top) / Math.max(1, hem - top)))));
      }
      view.cloth.push({ rect: r.map((q, k) => Math.max(0, Math.min(k % 2 ? img.h : img.w, q))), top, px: cnt, what: c.what });
    }
  }

  // The tribe key, view by view, as the v5 pictures (blue royal cloth; never turquoise or teal).
  let tribePixels = 0;
  for (const view of views) {
    view.unmarked = { w: view.img.w, h: view.img.h, data: new Uint8ClampedArray(view.img.data) };
    if (item.tribeColour) {
      const opts = lib.tribeOptions(item, view.name);
      const ex = boxesInCrop(item.tribeExclude6, view.crop).map((b) => [b[0] / view.img.w, b[1] / view.img.h, b[2] / view.img.w, b[3] / view.img.h]);
      opts.exclude = [...(opts.exclude ?? []), ...ex];
      view.tribePixels = lib.markTribeColour(view.img, false, opts).count;
      tribePixels += view.tribePixels;
    }
  }

  // The atlas: four crops at 1:1, every texture in the same layout, colour and maps bled into the padding.
  const pack = packAtlas(views.map((vw) => [vw.img.w, vw.img.h]));
  const W = pack.w, H = pack.h, N = W * H;
  const colour = new Uint8ClampedArray(N * 4);
  const relief = new Uint8Array(N).fill(128);
  const bump = new Uint8Array(N);
  const depth = new Uint8Array(N);
  const glow = new Uint8ClampedArray(N * 3);
  const cloth = new Uint8Array(N);
  const inside = new Uint8Array(N);
  for (const view of views) {
    const [ax, ay] = pack.rects[view.v];
    view.atlasRect = pack.rects[view.v];
    const { img } = view;
    for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
      const i = y * img.w + x, j = (ay + y) * W + (ax + x);
      if (img.data[i * 4 + 3] < 128) continue;
      inside[j] = 1;
      for (let c = 0; c < 3; c++) colour[j * 4 + c] = img.data[i * 4 + c];
      colour[j * 4 + 3] = 255;
      relief[j] = view.relief[i];
      bump[j] = view.bump[i];
      depth[j] = Math.max(1, Math.round(view.depth[i] * 255));
      for (let c = 0; c < 3; c++) glow[j * 3 + c] = view.glow.data[i * 4 + c];
      cloth[j] = view.clothGrey[i];
    }
  }
  const src = nearestInside(inside, W, H);
  bleed(colour, 4, src, true);
  bleed(relief, 1, src);
  bleed(bump, 1, src);
  bleed(depth, 1, src);
  const dir6 = join(outDir, 'buildings6');
  const tex = {
    colour: `buildings6/${id}.png`, relief: `buildings6/${id}_relief.png`, bump: `buildings6/${id}_bump.png`,
    glow: `buildings6/${id}_glow.png`, cloth: `buildings6/${id}_cloth.png`, depth: `buildings6/${id}_depth.png`,
  };
  await Promise.all([
    saveTexture(colour, W, H, 4, join(outDir, tex.colour)),
    saveTexture(relief, W, H, 1, join(outDir, tex.relief)),
    saveTexture(bump, W, H, 1, join(outDir, tex.bump)),
    saveTexture(glow, W, H, 3, join(outDir, tex.glow)),
    saveTexture(cloth, W, H, 1, join(outDir, tex.cloth)),
    saveTexture(depth, W, H, 1, join(outDir, tex.depth)),
  ]);

  // Sheet px -> atlas px for view k.
  const toAtlas = (view, x, row) => [round2(view.atlasRect[0] + (x - view.crop[0])), round2(view.atlasRect[1] + (row - view.crop[1]))];
  const json = {
    id,
    sheet: { file: sheetFile, w: SW, h: SH },
    depthSource: depthSheet ? { file: join(item.dir ?? '', item.depth), computed: false } : { computed: true, method: 'stage 11c depthMap (edge-distance bulge + brightness detail)' },
    atlas: { w: W, h: H, pad: V6_PAD },
    views: views.map((vw) => ({
      name: vw.name, crop: vw.crop, atlasRect: vw.atlasRect, groundRow: vw.groundRow, anchorGuess: vw.anchorGuess,
      baseWidth: vw.baseWidth, tribePixels: vw.tribePixels ?? 0,
      ...(vw.depthAlign ? { depthAlign: vw.depthAlign } : {}),
    })),
    textures: tex,
    reliefScale: round2(reliefScale * 1000) / 1000,
    cloth: views.flatMap((vw) => vw.cloth.map((c) => ({
      view: vw.v,
      rect: [vw.atlasRect[0] + c.rect[0], vw.atlasRect[1] + c.rect[1], vw.atlasRect[0] + c.rect[2], vw.atlasRect[1] + c.rect[3]],
      top: vw.atlasRect[1] + c.top, px: c.px, ...(c.what ? { what: c.what } : {}),
    }))),
    lights: views.flatMap((vw) => vw.lights.map((l) => {
      const [x, row] = [round2(vw.atlasRect[0] + l.x), round2(vw.atlasRect[1] + l.row)];
      return { view: vw.v, x, row, colour: l.colour, kind: l.kind, px: l.px, sheet: [round2(vw.crop[0] + l.x), round2(vw.crop[1] + l.row)] };
    })),
    smoke: smoke.map((s) => ({ view: s.view, sheet: s.from, atlas: toAtlas(views[s.view], s.from[0], s.from[1]), ...(s.what ? { what: s.what } : {}) })),
    flat: `sprites/${id}_v6.png`,
  };
  notes.push(`atlas ${W}x${H}`, `glow ${warmPx} warm + ${cyanPx} cyan px, ${json.lights.length} lights`, `${json.cloth.length} cloth`, `${tribePixels} tribe px`);

  // The flat look: the front view, scaled and keyed as the v5 finished picture was.
  const flat = await flatFront(views[0], item, lib, id, outDir);
  notes.push(flat.note);
  json.flatInfo = flat.info;
  mkdirSync(dir6, { recursive: true });
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(dir6, `${id}.json`), JSON.stringify(json, null, 1) + '\n');
  notes.push(`${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return { json, flat: flat.atlas, notes };
}

/** An owner map that gives every opaque pixel of `img` to view 0 (for re-cropping one view's picture). */
function ownerAll(img) {
  const o = new Int8Array(img.w * img.h).fill(-1);
  for (let i = 0; i < o.length; i++) if (img.data[i * 4 + 3] >= 128) o[i] = 0;
  return o;
}

/**
 * The flat front picture (sprites/<id>_v6.png): the front view, before its
 * tribe key, scaled smoothly to BUILDING_WIDTH like the v5 finished
 * pictures, its cloth marked to wave in the wind (alpha WIND_ALPHA_MIN..MAX,
 * as markWind does), then tribe-keyed. Returns the fields that replace the
 * v5 picture's in atlas.json `views.<id>`.
 */
async function flatFront(view, item, lib, id, outDir) {
  const img = view.unmarked;
  const b = lib.contentBounds(img);
  const cell = b.w / lib.BUILDING_WIDTH;
  const sm = await lib.toSmoothArt(img, lib.BUILDING_WIDTH, { byWidth: true });
  const frame = sm.img;
  const k = frame.w / b.w;
  const base = lib.autoBase(img);
  const bx = Math.round((base[0] - b.x) * k), by = Math.round((base[1] - b.y) * k);
  // Cloth weights onto the frame (the same crop and scale as the picture).
  const cw = await placeLikeSprite({ w: img.w, h: img.h, grey: view.clothGrey }, 1, b, [frame.w, frame.h], [0, 0], [frame.w, frame.h], 0);
  let windPx = 0;
  for (let i = 0; i < frame.w * frame.h; i++) {
    if (frame.data[i * 4 + 3] < 255 || cw[i] < 24) continue;
    const t = Math.max(0.15, cw[i] / 255) * (item.clothStrength ?? 0.55);
    frame.data[i * 4 + 3] = Math.round(lib.WIND_ALPHA_MIN + (lib.WIND_ALPHA_MAX - lib.WIND_ALPHA_MIN) * Math.min(1, t));
    windPx++;
  }
  // The tribe key, keeping the wind alphas.
  let tribePixels = 0;
  if (item.tribeColour) {
    const d = frame.data;
    const alphas = [];
    for (let p = 3; p < d.length; p += 4) if (d[p] > 0 && d[p] < 255) { alphas.push(p, d[p]); d[p] = 255; }
    const opts = lib.tribeOptions(item, 'front');
    const ex = boxesInCrop(item.tribeExclude6, view.crop).map((q) => [(q[0] - b.x) / b.w, (q[1] - b.y) / b.h, (q[2] - b.x) / b.w, (q[3] - b.y) / b.h]);
    opts.exclude = [...(opts.exclude ?? []), ...ex];
    tribePixels = lib.markTribeColour(frame, false, opts).count;
    for (let q = 0; q < alphas.length; q += 2) d[alphas[q]] = alphas[q + 1];
  }
  const file = `sprites/${id}_v6.png`;
  await lib.savePng(frame, join(outDir, file));
  // The footprint ellipse (the ground split, shares of the frame, cy from the bottom): centred on the anchor guess, as wide as the base line.
  const ax = (view.anchorGuess[0] - view.crop[0] - b.x) * k, ay = (view.anchorGuess[1] - view.crop[1] - b.y) * k;
  const halfW = (view.baseWidth / 2) * k;
  const sinT = Math.sin(rad(item.pitchGuessDeg ?? DEFAULT_VIEW_ANGLE_DEG));
  const ground = {
    cx: round2((ax / frame.w) * 1000) / 1000, cy: round2(((frame.h - ay) / frame.h) * 1000) / 1000,
    rx: round2((halfW / frame.w) * 1000) / 1000, ry: round2(((halfW * sinT * (item.planRatio ?? 1)) / frame.h) * 1000) / 1000,
    ...(item.round ? { round: true } : {}),
  };
  const atlas = {
    w: frame.w, h: frame.h, anchor: [bx, by], rawPerPx: round2(cell),
    base: [round2((base[0] - b.x) * k), round2((base[1] - b.y) * k)],
    structPx: frame.w, file, tribePixels, ground, windPx,
  };
  return {
    atlas,
    info: { w: frame.w, h: frame.h, rawPerPx: round2(cell), sheetCrop: [view.crop[0] + b.x, view.crop[1] + b.y, view.crop[0] + b.x + b.w, view.crop[1] + b.y + b.h], baseWidthPx: round2(view.baseWidth * k), groundFromBase: ground },
    note: `flat ${frame.w}x${frame.h} (${cell.toFixed(2)} sheet px per px, ${windPx} wind px, ${tribePixels} tribe px)`,
  };
}
