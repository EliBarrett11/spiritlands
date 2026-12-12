// Stage 5d: animation sheets and building stages.
//
// Each 8-frame sheet is treated as raw material, not played as drawn:
//   1. Clean: key out the background (magenta, or a painted checkerboard),
//      erase dark cell lines and painted frame numbers, and find each figure
//      by its connected shape (so a pose crossing a cell line stays whole).
//   2. Measure: bounding box, height, foot contacts, centre of mass, torso
//      line and tool tip of every frame.
//   3. Normalise: one scale per sheet matched to the character's idle image,
//      every frame anchored on its ground point, colours matched.
//   4. Judge: compare frames by pose; flag duplicates, wrong facing, size
//      jumps and big gaps; find the smoothest loop order.
//   5. Fill in: try an in-between where a gap is big, and keep it only if it
//      doesn't ghost; otherwise slow that step instead.
//   6. Time: per-frame durations, foot plants, the chop hit and cast release.
// The result per animation is a strip PNG in the atlas plus a data file
// (public/assets/anims/<id>.json) the client plays from; tune the manifest
// and re-run `npm run art` to change it.
//
// The four hut pictures (site, frame, finished, charred) share one scale
// and one base point, so the hut doesn't jump between stages.

import { join } from 'node:path';
import { writeFileSync, mkdirSync } from 'node:fs';
import sharp from 'sharp';
import {
  makeImage, crop, blit, contentBounds, keyMagenta, removeSpecks, hardenAlpha, savePng, toSharp, markTribeColour, tribeOptions, clearStrayKey,
} from './process-art.mjs';
import { unitDepthStrip } from './art3d.mjs';

const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;

// ---------------------------------------------------------------------------
// 1. Clean

/** Sets a pixel to pure magenta, so keyMagenta treats it as background. */
function toMagenta(d, p) { d[p] = 255; d[p + 1] = 0; d[p + 2] = 255; d[p + 3] = 255; }

/**
 * A painted white-and-grey checkerboard background (kin_walk): flood-fill it
 * from the edges of the sheet and of every cell, through light neutral
 * pixels, then take two more rings of paler anti-aliased pixels. Everything
 * reached becomes magenta. Returns the number of pixels cleared.
 */
export function clearChecker(img, cols, rows) {
  const { w, h, data } = img;
  const light = (p, loose) => {
    const r = data[p], g = data[p + 1], b = data[p + 2];
    const lo = Math.min(r, g, b), hi = Math.max(r, g, b);
    return loose ? lo >= 150 && hi - lo <= 34 : lo >= 178 && hi - lo <= 22;
  };
  const seen = new Uint8Array(w * h);
  const stack = [];
  const seed = (x, y) => {
    const i = y * w + x;
    if (!seen[i] && light(i * 4, false)) { seen[i] = 1; stack.push(i); }
  };
  for (let x = 0; x < w; x++) { seed(x, 0); seed(x, h - 1); }
  for (let y = 0; y < h; y++) { seed(0, y); seed(w - 1, y); }
  // Cell borders too, so a cell whose figure touches the sheet edge still floods.
  for (let c = 1; c < cols; c++) for (let y = 0; y < h; y++) seed(Math.round((c * w) / cols), y);
  for (let r = 1; r < rows; r++) for (let x = 0; x < w; x++) seed(x, Math.round((r * h) / rows));
  while (stack.length) {
    const i = stack.pop();
    const x = i % w, y = (i / w) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const j = yy * w + xx;
      if (seen[j] || !light(j * 4, false)) continue;
      seen[j] = 1;
      stack.push(j);
    }
  }
  for (let ring = 0; ring < 2; ring++) {
    const add = [];
    for (let i = 0; i < w * h; i++) {
      if (seen[i]) continue;
      const x = i % w;
      const nb = (x > 0 && seen[i - 1]) || (x < w - 1 && seen[i + 1]) || (i >= w && seen[i - w]) || (i < w * (h - 1) && seen[i + w]);
      if (nb && light(i * 4, true)) add.push(i);
    }
    for (const i of add) seen[i] = 1;
  }
  let n = 0;
  for (let i = 0; i < w * h; i++) if (seen[i]) { toMagenta(data, i * 4); n++; }
  return n;
}

/**
 * Dark lines drawn between the cells: rows and columns that are mostly
 * near-black. They (and a 2-pixel band either side, where dark) become
 * magenta. Returns the line positions found.
 */
export function eraseCellLines(img, light = false) {
  const { w, h, data } = img;
  // Dark lines (6-frame sheets) or thin white ones (the 5e 8-frame sheets).
  const dark = light
    ? (p) => Math.min(data[p], data[p + 1], data[p + 2]) > 200
    : (p) => Math.max(data[p], data[p + 1], data[p + 2]) < 70;
  const rowsHit = [], colsHit = [];
  for (let y = 0; y < h; y++) {
    let n = 0;
    for (let x = 0; x < w; x++) if (dark((y * w + x) * 4)) n++;
    if (n > w * (light ? 0.6 : 0.45)) rowsHit.push(y);
  }
  for (let x = 0; x < w; x++) {
    let n = 0;
    for (let y = 0; y < h; y++) if (dark((y * w + x) * 4)) n++;
    if (n > h * (light ? 0.6 : 0.45)) colsHit.push(x);
  }
  const band = (list) => {
    const out = [];
    for (const v of list) {
      const last = out[out.length - 1];
      if (last && v - last[1] <= 2) last[1] = v; else out.push([v, v]);
    }
    return out;
  };
  const rowBands = band(rowsHit), colBands = band(colsHit);
  const near = light
    ? (p) => {
      const r = data[p], g = data[p + 1], b = data[p + 2];
      return (Math.min(r, g, b) > 170 && Math.max(r, g, b) - Math.min(r, g, b) < 40) || (r > 150 && b > 150 && g < 140);
    }
    : (p) => {
      const r = data[p], g = data[p + 1], b = data[p + 2];
      return Math.max(r, g, b) < 110 || (r > 150 && b > 150 && g < 90);
    };
  for (const [a, b] of rowBands) {
    for (let y = Math.max(0, a - 2); y <= Math.min(h - 1, b + 2); y++) {
      for (let x = 0; x < w; x++) { const p = (y * w + x) * 4; if (y >= a && y <= b ? dark(p) || near(p) : near(p)) toMagenta(data, p); }
    }
  }
  for (const [a, b] of colBands) {
    for (let x = Math.max(0, a - 2); x <= Math.min(w - 1, b + 2); x++) {
      for (let y = 0; y < h; y++) { const p = (y * w + x) * 4; if (x >= a && x <= b ? dark(p) || near(p) : near(p)) toMagenta(data, p); }
    }
  }
  return { rows: rowBands.map(([a, b]) => (a + b) / 2), cols: colBands.map(([a, b]) => (a + b) / 2) };
}

/** 8-connected components of opaque pixels. */
export function components(img) {
  const { w, h, data } = img;
  const label = new Int32Array(w * h).fill(-1);
  const comps = [];
  const stack = new Int32Array(w * h);
  for (let s = 0; s < w * h; s++) {
    if (label[s] !== -1 || data[s * 4 + 3] === 0) continue;
    const id = comps.length;
    const c = { id, area: 0, x0: w, y0: h, x1: -1, y1: -1, sx: 0, sy: 0 };
    let sp = 0;
    stack[sp++] = s;
    label[s] = id;
    while (sp) {
      const i = stack[--sp];
      const x = i % w, y = (i / w) | 0;
      c.area++; c.sx += x; c.sy += y;
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx;
        if (label[j] !== -1 || data[j * 4 + 3] === 0) continue;
        label[j] = id;
        stack[sp++] = j;
      }
    }
    comps.push(c);
  }
  return { label, comps };
}

/** Whether any pixel of shape `c` lies within `r` pixels (a square) of a pixel of shape `main` (labels from components). */
function closeTo(label, w, main, c, r) {
  for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) {
    if (label[y * w + x] !== c.id) continue;
    for (let yy = Math.max(main.y0, y - r); yy <= Math.min(main.y1, y + r); yy++) {
      for (let xx = Math.max(main.x0, x - r); xx <= Math.min(main.x1, x + r); xx++) if (label[yy * w + xx] === main.id) return true;
    }
  }
  return false;
}

/**
 * Cuts a keyed sheet into figures. Each connected shape goes to the cell
 * holding its centre; in each cell the largest shape is the figure, and other
 * shapes stay with it only if they are big or close to it (a detached feather
 * or axe blur). Far-off small shapes (painted frame numbers, stray marks) are
 * dropped and counted.
 */
export function extractFigures(img, cols, rows, count, opts = {}) {
  const { w, h, data } = img;
  const { label, comps } = components(img);
  const cw = w / cols, ch = h / rows;
  const byCell = Array.from({ length: cols * rows }, () => []);
  for (const c of comps) {
    const cx = c.sx / c.area, cy = c.sy / c.area;
    const cell = Math.min(rows - 1, Math.floor(cy / ch)) * cols + Math.min(cols - 1, Math.floor(cx / cw));
    byCell[cell].push(c);
  }
  const out = [];
  for (let k = 0; k < count; k++) {
    const list = byCell[k].sort((a, b) => b.area - a.area);
    const main = list[0];
    if (!main) throw new Error(`cell ${k + 1} is empty`);
    const mh = main.y1 - main.y0 + 1;
    const m = mh * 0.06;
    const keep = new Set([main.id]);
    let dropped = 0, droppedArea = 0;
    for (const c of list.slice(1)) {
      const near = c.x1 >= main.x0 - m && c.x0 <= main.x1 + m && c.y1 >= main.y0 - m && c.y0 <= main.y1 + m;
      // Stage 11b: `dropApart` keeps only shapes within a few pixels of the
      // figure itself (a book or pouch fallen away from the body would hop
      // about between frames and pull the anchor off the feet).
      if (opts.dropApart ? closeTo(label, w, main, c, Math.max(2, Math.round(mh * 0.02))) : c.area >= main.area * 0.04 || (near && c.area >= 3)) keep.add(c.id);
      else { dropped++; droppedArea += c.area; }
    }
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (const id of keep) {
      const c = comps[id];
      x0 = Math.min(x0, c.x0); y0 = Math.min(y0, c.y0); x1 = Math.max(x1, c.x1); y1 = Math.max(y1, c.y1);
    }
    const f = makeImage(x1 - x0 + 1, y1 - y0 + 1);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * w + x;
      if (label[i] < 0 || !keep.has(label[i])) continue;
      const s = i * 4, d = ((y - y0) * f.w + (x - x0)) * 4;
      f.data[d] = data[s]; f.data[d + 1] = data[s + 1]; f.data[d + 2] = data[s + 2]; f.data[d + 3] = data[s + 3];
    }
    out.push({ img: f, x0, y0, cell: { x: (k % cols) * cw, y: Math.floor(k / cols) * ch, w: cw, h: ch }, dropped, droppedArea });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 2. Measure

/** Measurements of one figure (in its own pixels; y down, 0 at its top). */
export function measure(img, toolSide = 0) {
  const { w, h, data } = img;
  let area = 0, sx = 0, sy = 0, lum = 0;
  const rowW = new Int32Array(h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    if (data[p + 3] < 128) continue;
    area++; sx += x; sy += y; rowW[y]++;
    lum += 0.3 * data[p] + 0.59 * data[p + 1] + 0.11 * data[p + 2];
  }
  const b = contentBounds(img);
  const bottom = b.y + b.h - 1;
  // Torso line: centre of mass of the band 25-55% down from the top.
  let tx = 0, tn = 0;
  for (let y = b.y + Math.round(b.h * 0.25); y <= b.y + Math.round(b.h * 0.55); y++) {
    for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] >= 128) { tx += x; tn++; }
  }
  // Feet: groups of columns with pixels in the lowest 3.5% of the height.
  const band = Math.max(2, Math.round(b.h * 0.035));
  const colLow = new Int32Array(w).fill(-1);
  for (let x = 0; x < w; x++) for (let y = bottom; y > bottom - band; y--) {
    if (data[(y * w + x) * 4 + 3] >= 128) { colLow[x] = y; break; }
  }
  const feet = [];
  const gap = Math.max(3, Math.round(b.h * 0.03));
  let cur = null;
  for (let x = 0; x < w; x++) {
    if (colLow[x] < 0) continue;
    if (cur && x - cur.x1 <= gap) { cur.x1 = x; cur.low = Math.max(cur.low, colLow[x]); }
    else { cur = { x0: x, x1: x, low: colLow[x] }; feet.push(cur); }
  }
  for (const f of feet) f.cx = (f.x0 + f.x1) / 2;
  // Leg span: the width of the lowest quarter (how far apart the feet are).
  let lx0 = w, lx1 = -1;
  for (let y = bottom - Math.round(b.h * 0.25); y <= bottom; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3] >= 128) { if (x < lx0) lx0 = x; if (x > lx1) lx1 = x; }
  }
  // Tool tip: the opaque pixel farthest from the centre of mass on the tool side.
  let tip = null;
  if (toolSide) {
    const cx = sx / area, cy = sy / area;
    let best = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] < 128 || (x - cx) * toolSide < 0) continue;
      const d = (x - cx) ** 2 + (y - cy) ** 2;
      if (d > best) { best = d; tip = [x, y]; }
    }
  }
  // Height ignoring thin raised arms, tools and feathers: from the first row
  // at least 22% as wide as the widest row.
  let maxW = 0;
  for (let y = 0; y < h; y++) maxW = Math.max(maxW, rowW[y]);
  let bodyTop = b.y;
  for (let y = b.y; y <= bottom; y++) if (rowW[y] >= maxW * 0.22) { bodyTop = y; break; }
  return {
    bbox: [b.x, b.y, b.w, b.h], height: b.h, bodyHeight: bottom - bodyTop + 1, area,
    com: [sx / area, sy / area], torsoX: tn ? tx / tn : sx / area, bottom,
    feet: feet.map((f) => ({ x0: f.x0, x1: f.x1, cx: f.cx, low: f.low })),
    legSpan: lx1 - lx0 + 1, tip, lum: lum / area,
  };
}

// ---------------------------------------------------------------------------
// 3. Normalise (and render each frame onto one shared canvas)

async function scaleCanvas(img, s) {
  const w = Math.max(1, Math.round(img.w * s)), h = Math.max(1, Math.round(img.h * s));
  const { data, info } = await toSharp(img)
    .resize(w, h, { kernel: 'lanczos3', fit: 'fill' })
    .sharpen({ sigma: 0.6, m1: 0.4, m2: 1.2 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const out = { w: info.width, h: info.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length) };
  hardenAlpha(out, 128);
  removeSpecks(out, 4);
  return out;
}

function scaleColours(img, k) {
  const d = img.data;
  for (let p = 0; p < d.length; p += 4) {
    if (!d[p + 3]) continue;
    d[p] = Math.min(255, d[p] * k); d[p + 1] = Math.min(255, d[p + 1] * k); d[p + 2] = Math.min(255, d[p + 2] * k);
  }
}

function mirror(img) {
  const out = makeImage(img.w, img.h);
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const s = (y * img.w + x) * 4, d = (y * img.w + (img.w - 1 - x)) * 4;
    out.data[d] = img.data[s]; out.data[d + 1] = img.data[s + 1]; out.data[d + 2] = img.data[s + 2]; out.data[d + 3] = img.data[s + 3];
  }
  return out;
}

// ---------------------------------------------------------------------------
// 4. Judge

const CELL = 5; // descriptor cell size in output pixels

/** A coarse picture of a frame: alpha coverage and mean colour per cell. */
function descriptor(img) {
  const gw = Math.ceil(img.w / CELL), gh = Math.ceil(img.h / CELL);
  const a = new Float32Array(gw * gh), c = new Float32Array(gw * gh * 3);
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const p = (y * img.w + x) * 4;
    if (!img.data[p + 3]) continue;
    const g = ((y / CELL) | 0) * gw + ((x / CELL) | 0);
    a[g]++;
    c[g * 3] += img.data[p]; c[g * 3 + 1] += img.data[p + 1]; c[g * 3 + 2] += img.data[p + 2];
  }
  for (let g = 0; g < gw * gh; g++) {
    if (a[g]) { c[g * 3] /= a[g]; c[g * 3 + 1] /= a[g]; c[g * 3 + 2] /= a[g]; }
    a[g] /= CELL * CELL;
  }
  return { gw, gh, a, c };
}

/** Pose distance: differing coverage plus colour change where both are solid. */
function poseDistance(p, q) {
  let da = 0, dc = 0, nc = 0;
  for (let g = 0; g < p.a.length; g++) {
    da += Math.abs(p.a[g] - q.a[g]);
    if (p.a[g] > 0.5 && q.a[g] > 0.5) {
      dc += (Math.abs(p.c[g * 3] - q.c[g * 3]) + Math.abs(p.c[g * 3 + 1] - q.c[g * 3 + 1]) + Math.abs(p.c[g * 3 + 2] - q.c[g * 3 + 2])) / 765;
      nc++;
    }
  }
  let cover = 0;
  for (let g = 0; g < p.a.length; g++) cover += Math.max(p.a[g], q.a[g]);
  return da / Math.max(1, cover) + 0.6 * (nc ? dc / nc : 0);
}

function permutations(list) {
  if (list.length <= 1) return [list];
  const out = [];
  list.forEach((v, i) => {
    for (const rest of permutations([...list.slice(0, i), ...list.slice(i + 1)])) out.push([v, ...rest]);
  });
  return out;
}

/** The cyclic order (starting at the first kept frame) with the least total pose change. */
function bestLoop(order, dist) {
  const [first, ...rest] = order;
  const cost = (o) => o.reduce((s, v, i) => s + dist[v][o[(i + 1) % o.length]], 0);
  let best = order, bestCost = cost(order);
  if (rest.length <= 8) {
    for (const p of permutations(rest)) {
      const o = [first, ...p];
      const c = cost(o);
      if (c < bestCost - 1e-9) { best = o; bestCost = c; }
    }
  }
  return { order: best, cost: bestCost, rawCost: cost(order) };
}

// ---------------------------------------------------------------------------
// 5. Fill in

/**
 * A warped in-between of two aligned frames (stage 5e; 5d tried a plain
 * cross-fade). Motion from a to b is found by block matching: every 6 px
 * block of a looks for its best match in b within WARP_RANGE px (colour and
 * coverage), and the field is smoothed. Each pixel of the middle frame then
 * samples a half a step back along the motion and b half a step forward.
 * Where both land on the figure the colours (which should be the same part
 * of the body) are averaged; where only one does, the pixel would ghost.
 * Returns the frame and the share of its shape that would ghost.
 */
const WARP_BLOCK = 6;
const WARP_RANGE = 10;
export function warpBetween(a, b) {
  const { w, h } = a;
  const op = (img, x, y) => (x >= 0 && y >= 0 && x < w && y < h ? img.data[(y * w + x) * 4 + 3] > 0 : false);
  const gw = Math.ceil(w / WARP_BLOCK), gh = Math.ceil(h / WARP_BLOCK);
  const fx = new Float32Array(gw * gh), fy = new Float32Array(gw * gh), solid = new Uint8Array(gw * gh);
  for (let by = 0; by < gh; by++) for (let bx = 0; bx < gw; bx++) {
    const x0 = bx * WARP_BLOCK, y0 = by * WARP_BLOCK;
    let cover = 0;
    for (let y = y0; y < Math.min(h, y0 + WARP_BLOCK); y++) for (let x = x0; x < Math.min(w, x0 + WARP_BLOCK); x++) if (op(a, x, y)) cover++;
    if (cover < 6) continue;
    solid[by * gw + bx] = 1;
    let best = Infinity, bdx = 0, bdy = 0;
    for (let dy = -WARP_RANGE; dy <= WARP_RANGE; dy += 1) for (let dx = -WARP_RANGE; dx <= WARP_RANGE; dx += 1) {
      let cost = (dx * dx + dy * dy) * 0.4; // prefer small moves when equal
      for (let y = y0; y < Math.min(h, y0 + WARP_BLOCK) && cost < best; y++) for (let x = x0; x < Math.min(w, x0 + WARP_BLOCK); x++) {
        const oa = op(a, x, y), ob = op(b, x + dx, y + dy);
        if (oa !== ob) { cost += 140; continue; }
        if (!oa) continue;
        const p = (y * w + x) * 4, q = ((y + dy) * w + x + dx) * 4;
        cost += Math.abs(a.data[p] - b.data[q]) + Math.abs(a.data[p + 1] - b.data[q + 1]) + Math.abs(a.data[p + 2] - b.data[q + 2]);
      }
      if (cost < best) { best = cost; bdx = dx; bdy = dy; }
    }
    fx[by * gw + bx] = bdx; fy[by * gw + bx] = bdy;
  }
  // Smooth the field over solid neighbours (3x3, twice), so blocks move together.
  for (let pass = 0; pass < 2; pass++) {
    const sx = new Float32Array(fx), sy = new Float32Array(fy);
    for (let by = 0; by < gh; by++) for (let bx = 0; bx < gw; bx++) {
      if (!solid[by * gw + bx]) continue;
      let tx = 0, ty = 0, n = 0;
      for (let yy = by - 1; yy <= by + 1; yy++) for (let xx = bx - 1; xx <= bx + 1; xx++) {
        if (xx < 0 || yy < 0 || xx >= gw || yy >= gh || !solid[yy * gw + xx]) continue;
        const wgt = xx === bx && yy === by ? 2 : 1;
        tx += fx[yy * gw + xx] * wgt; ty += fy[yy * gw + xx] * wgt; n += wgt;
      }
      sx[by * gw + bx] = tx / n; sy[by * gw + bx] = ty / n;
    }
    fx.set(sx); fy.set(sy);
  }
  // Fill empty blocks from the nearest solid one (so pixels just outside a's shape still move).
  const flowAt = (x, y) => {
    const bx = Math.min(gw - 1, Math.max(0, Math.floor(x / WARP_BLOCK))), by = Math.min(gh - 1, Math.max(0, Math.floor(y / WARP_BLOCK)));
    let best = -1, bd = Infinity;
    for (let r = 0; r <= 3 && best < 0; r++) {
      for (let yy = by - r; yy <= by + r; yy++) for (let xx = bx - r; xx <= bx + r; xx++) {
        if (xx < 0 || yy < 0 || xx >= gw || yy >= gh || !solid[yy * gw + xx]) continue;
        const d = (xx - bx) ** 2 + (yy - by) ** 2;
        if (d < bd) { bd = d; best = yy * gw + xx; }
      }
    }
    return best < 0 ? [0, 0] : [fx[best], fy[best]];
  };
  const out = makeImage(w, h);
  let both = 0, either = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [dx, dy] = flowAt(x, y);
    const ax = Math.round(x - dx / 2), ay = Math.round(y - dy / 2);
    const bx2 = Math.round(x + dx / 2), by2 = Math.round(y + dy / 2);
    const oa = op(a, ax, ay), ob = op(b, bx2, by2);
    if (!oa && !ob) continue;
    either++;
    const d = (y * w + x) * 4;
    if (oa && ob) {
      both++;
      const p = (ay * w + ax) * 4, q = (by2 * w + bx2) * 4;
      for (let c = 0; c < 3; c++) out.data[d + c] = (a.data[p + c] + b.data[q + c]) / 2;
      out.data[d + 3] = 255;
    } else {
      // Only one side reaches here: keep the pixel from a's half so the shape stays whole.
      const src = oa ? a : b, p = oa ? (ay * w + ax) * 4 : (by2 * w + bx2) * 4;
      if (!oa) continue;
      for (let c = 0; c < 3; c++) out.data[d + c] = src.data[p + c];
      out.data[d + 3] = 255;
    }
  }
  removeSpecks(out, 6);
  return { img: out, ghost: either ? 1 - both / either : 0 };
}

// ---------------------------------------------------------------------------
// The whole pipeline for one sheet.

/**
 * item: the manifest entry. raw: the loaded sheet. ref: the character's idle
 * sprite as processed ({ img, contentHeight, area }) to match the size of.
 * Returns the strip, its frame size and anchor, the data file and the report.
 */
/** Each processed sheet's scale (out px per raw px), for sheets sized "like" another (stage 9b). */
const sheetScales = new Map();

export async function processSheet(item, raw, ref, out, depthCtx = null) {
  const cols = item.cols ?? 4, rows = item.rows ?? 2, count = item.frames ?? cols * rows;
  const report = { id: item.id, sheet: `${raw.w}x${raw.h}`, steps: [], frames: [] };
  const say = (s) => report.steps.push(s);

  // 1. Clean.
  const sheet = { w: raw.w, h: raw.h, data: new Uint8ClampedArray(raw.data) };
  if (item.background === 'checker') say(`checkerboard background flood-filled from the cell edges: ${clearChecker(sheet, cols, rows)} px`);
  const lines = eraseCellLines(sheet, item.lines === 'white');
  if (lines.rows.length || lines.cols.length) say(`cell lines erased: ${lines.rows.length} rows, ${lines.cols.length} columns`);
  keyMagenta(sheet);
  const figs = extractFigures(sheet, cols, rows, count, { dropApart: item.dropApart });
  const dropped = figs.reduce((s, f) => s + f.dropped, 0);
  if (dropped) say(`dropped ${dropped} ${item.dropApart ? 'shapes apart from the figures' : 'small shapes away from the figures (frame numbers, stray marks)'}: ${figs.map((f) => f.dropped).join('/')} per frame${item.dropApartNote ? ` (${item.dropApartNote})` : ''}`);

  // 2. Measure.
  const toolSide = item.tool ? 1 : 0;
  const ms = figs.map((f) => measure(f.img, toolSide));
  // The ground line of each sheet row: the lowest foot in that row.
  const rowGround = new Map();
  figs.forEach((f, k) => {
    const r = Math.floor(k / cols);
    rowGround.set(r, Math.max(rowGround.get(r) ?? 0, f.y0 + ms[k].bottom));
  });

  // 3. Normalise. Scale: match the idle image, by the height of a standing
  // reference frame, or by area (sqrt) for sheets with no standing frame.
  let s;
  const size = item.size ?? { by: 'area' };
  if (size.by === 'like') {
    // Stage 9b: a sheet with no standing frame (kneeling prayer, a tumble)
    // takes the scale of a sibling sheet drawn at the same size.
    const like = sheetScales.get(size.sheet);
    if (!like) throw new Error(`${item.id}: size "like" ${size.sheet}, which isn't processed yet (put it earlier in the manifest)`);
    s = like * (size.k ?? 1);
    say(`scale ${round3(s)} out px per raw px: the same as ${size.sheet} (drawn at the same size, and this sheet has no standing frame to measure)`);
  } else if (size.by === 'height') {
    const fr = (size.frame ?? 1) - 1;
    s = (ref.contentHeight * (size.k ?? 1)) / ms[fr].height;
    say(`scale ${round3(s)} out px per raw px: frame ${fr + 1} (standing, ${ms[fr].height} px tall) matches the idle image's ${ref.contentHeight} px${size.k ? ` x ${size.k}` : ''}`);
  } else {
    const areas = ms.map((m) => m.area).sort((a, b) => a - b);
    const med = areas[areas.length >> 1];
    s = Math.sqrt((ref.area * (size.k ?? 1)) / med);
    say(`scale ${round3(s)} out px per raw px: median figure area matches the idle image's ${ref.area} px${size.k ? ` x ${size.k}` : ''}`);
  }
  // Frames drawn noticeably bigger or smaller than the rest (by area; poses
  // change height but hardly area) are brought into line.
  const medArea = [...ms.map((m) => m.area)].sort((a, b) => a - b)[ms.length >> 1];
  const frameScale = ms.map((m, k) => {
    const r = Math.sqrt(m.area / medArea);
    if (Math.abs(r - 1) > (item.sizeTolerance ?? 0.15)) {
      say(`frame ${k + 1} is drawn ${Math.round((r - 1) * 100)}% ${r > 1 ? 'bigger' : 'smaller'} than the others: rescaled`);
      return 1 / r;
    }
    return 1;
  });
  // Anchors (frame pixels): 'torso' keeps the body's line steady and puts the
  // ground at the row's ground line, so jumps keep their lift; 'feet' pins the
  // midpoint of the planted feet (standing work: chopping, casting).
  const anchorMode = item.anchor ?? 'torso';
  const anchors = figs.map((f, k) => {
    const m = ms[k];
    const r = Math.floor(k / cols);
    if (anchorMode === 'base') {
      // Deaths (stage 5e): the middle of whatever touches the ground (feet,
      // knees, then the whole body lying down), so the fall stays in place
      // instead of sliding toward one planted foot.
      const band = Math.max(3, Math.round(m.height * 0.12));
      let x0 = Infinity, x1 = -Infinity;
      for (let y = m.bottom - band; y <= m.bottom; y++) for (let x = 0; x < f.img.w; x++) {
        if (f.img.data[(y * f.img.w + x) * 4 + 3] >= 128) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
      }
      return { x: Number.isFinite(x0) ? (x0 + x1) / 2 : m.torsoX, y: m.bottom + 1 };
    }
    if (anchorMode === 'centre') {
      // Tumbling in the air (stage 9b ragdoll): the body's centre of mass, so
      // it turns about its middle; the client lifts it to the thrown height.
      return { x: m.com[0], y: m.com[1] };
    }
    if (anchorMode === 'feet') {
      const planted = m.feet.filter((ft) => ft.low >= m.bottom - Math.max(2, m.height * 0.02));
      const xs = (planted.length ? planted : m.feet).map((ft) => ft.cx);
      const x = xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : m.torsoX;
      return { x, y: m.bottom + 1 };
    }
    return { x: m.torsoX, y: anchorMode === 'torso' ? rowGround.get(r) - f.y0 + 1 : m.bottom + 1 };
  });
  // Colour: a frame noticeably lighter or darker than the median is matched to it.
  const lums = ms.map((m) => m.lum);
  const medLum = [...lums].sort((a, b) => a - b)[lums.length >> 1];
  // Shared canvas in raw pixels around the anchor.
  let L = 0, R = 0, U = 0, D = 0;
  figs.forEach((f, k) => {
    const a = anchors[k], fs = frameScale[k];
    L = Math.max(L, a.x * fs); R = Math.max(R, (f.img.w - a.x) * fs);
    U = Math.max(U, a.y * fs); D = Math.max(D, (f.img.h - a.y) * fs);
  });
  const pad = Math.ceil(2 / s);
  L = Math.ceil(L) + pad; R = Math.ceil(R) + pad; U = Math.ceil(U) + pad; D = Math.ceil(D) + pad;
  const cw = L + R, chh = U + D;
  const frames = [];
  for (let k = 0; k < figs.length; k++) {
    let fimg = figs[k].img, a = anchors[k];
    if (frameScale[k] !== 1) {
      const fs = frameScale[k];
      const r = await scaleCanvas(fimg, fs);
      fimg = r; a = { x: a.x * fs, y: a.y * fs };
    }
    const k2 = medLum / lums[k];
    const canvas = makeImage(cw, chh);
    blit(canvas, fimg, Math.round(L - a.x), Math.round(U - a.y));
    if (Math.abs(k2 - 1) > 0.04) {
      scaleColours(canvas, k2);
      say(`frame ${k + 1} is ${Math.abs(Math.round((1 / k2 - 1) * 100))}% ${k2 < 1 ? 'lighter' : 'darker'} than the rest: colours matched`);
    }
    frames.push(await scaleCanvas(canvas, s));
  }
  const fw = frames[0].w, fh = frames[0].h;
  const anchorOut = [round2(L * s), round2(U * s)];
  sheetScales.set(item.id, s);

  // 4. Judge.
  const desc = frames.map(descriptor);
  const n = frames.length;
  const dist = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 0 : poseDistance(desc[i], desc[j]))));
  const rawOrder = item.order ? item.order.map((v) => v - 1) : [...Array(n).keys()];
  const adj = rawOrder.map((v, i) => dist[v][rawOrder[(i + 1) % rawOrder.length]]);
  const medAdj = [...adj].sort((a, b) => a - b)[adj.length >> 1];
  const kept = [];
  const notes = Array.from({ length: n }, () => []);
  for (const v of rawOrder) {
    // Facing: does the mirror image fit its neighbours far better?
    const i = rawOrder.indexOf(v);
    const nb = [rawOrder[(i + n - 1) % n], rawOrder[(i + 1) % n]].filter((u) => u !== v);
    const md = descriptor(mirror(frames[v]));
    const dFwd = nb.reduce((s2, u) => s2 + dist[v][u], 0), dMir = nb.reduce((s2, u) => s2 + poseDistance(md, desc[u]), 0);
    if (dMir < dFwd * 0.6 && !item.keepFacing) {
      frames[v] = mirror(frames[v]);
      desc[v] = descriptor(frames[v]);
      notes[v].push('faced the wrong way: mirrored');
    }
    // Duplicates of a frame already kept.
    const dup = kept.find((u) => dist[u][v] < medAdj * 0.12);
    if (dup !== undefined && !item.keepAll) {
      notes[v].push(`duplicate of frame ${dup + 1}: dropped (its time goes to frame ${dup + 1})`);
      continue;
    }
    kept.push(v);
  }
  for (const v of item.drop ?? []) {
    const k = kept.indexOf(v - 1);
    if (k >= 0) { kept.splice(k, 1); notes[v - 1].push(`dropped by hand: ${item.dropReason ?? 'breaks the motion'}`); }
  }
  if (!frameScale.some((v) => v !== 1)) say(`sizes: every frame within ${Math.round((item.sizeTolerance ?? 0.15) * 100)}% of the median figure size`);
  if (item.keepFacing) say(`facing: kept as drawn (${item.keepFacingNote ?? 'the frames turn on purpose'})`);
  else if (!notes.some((list) => list.some((t) => t.startsWith('faced')))) say('facing: every frame faces the same way');
  if (!notes.some((list) => list.some((t) => t.startsWith('duplicate')))) say(item.keepAll ? 'duplicates: not checked (every drawn frame is a distinct beat of this action)' : 'duplicates: none');
  let order = kept;
  const mode = item.play?.mode ?? 'loop';
  if (mode === 'distance' || mode === 'strike' || mode === 'idle') {
    const loop = bestLoop(kept, dist);
    const gain = 1 - loop.cost / loop.rawCost;
    // A run cycle is two strides (frames 1-4 and 5-8, legs swapped). Outlines
    // can't tell the near leg from the far one, so an order that hops between
    // the halves would swap the legs every frame: never take one.
    const half = (v) => (v < n / 2 ? 0 : 1);
    const hops = loop.order.reduce((c, v, i) => c + (half(v) !== half(loop.order[(i + 1) % loop.order.length]) ? 1 : 0), 0);
    const interleaves = item.play?.mode === 'distance' && hops > 2;
    if (interleaves && gain > 0) {
      say(`kept the drawn order: the closest-outline order (${loop.order.map((v) => v + 1).join(' ')}) hops between the two strides ${hops} times, which would swap the legs every frame`);
    } else if (item.order) {
      say(`order set by hand: ${item.order.join(' ')}${item.orderNote ? ` (${item.orderNote})` : ''}; the closest-outline order would be ${loop.order.map((v) => v + 1).join(' ')}`);
    } else if (gain > (item.reorderGain ?? 0.12)) {
      order = loop.order;
      say(`reordered to ${order.map((v) => v + 1).join(' ')}: total pose change ${round2(loop.cost)} against ${round2(loop.rawCost)} in the drawn order`);
    } else {
      say(`kept the drawn order: the best reordering (${loop.order.map((v) => v + 1).join(' ')}) would only cut the total pose change by ${Math.round(gain * 100)}%`);
    }
  }
  // Idle loops whose last frame doesn't flow back into the first play there
  // and back (ping-pong): 1 2 .. 8 7 .. 2.
  let pingpong = false;
  if (mode === 'idle' && order.length > 2 && item.play?.pingpong !== false) {
    const steps = order.map((v, i) => (i + 1 < order.length ? dist[v][order[i + 1]] : 0)).filter((d) => d > 0).sort((a, b) => a - b);
    const med = steps[steps.length >> 1] ?? 0;
    const close = dist[order[order.length - 1]][order[0]];
    if (item.play?.pingpong === true || (med && close > med * 1.6)) {
      pingpong = true;
      say(`ping-pong: the last frame doesn't flow back into the first (${round2(med ? close / med : 0)}x the median step), so the loop plays ${order.map((v) => v + 1).join(' ')} and back`);
      order = [...order, ...order.slice(1, -1).reverse()];
    } else if (med) {
      say(`loops round: the step from the last frame back to the first is ${round2(close / med)}x the median step`);
    }
  }

  // 5. Fill in: try an in-between over each big gap.
  const seq = []; // { frame: image index or 'mid', from, to, weight }
  const strip = [];
  const indexOf = new Map();
  const addFrame = (img) => { strip.push(img); return strip.length - 1; };
  for (const v of order) if (!indexOf.has(v)) indexOf.set(v, addFrame(frames[v]));
  const cyclic = mode === 'distance' || mode === 'strike' || mode === 'idle' || mode === 'loop';
  const mids = new Map(); // in-betweens already made, by frame pair (ping-pong passes each pair twice)
  const seqDist = order.map((v, i) => (i + 1 < order.length || cyclic ? dist[v][order[(i + 1) % order.length]] : 0));
  const big = item.gapFactor ?? 1.7;
  const medSeq = [...seqDist.filter((d) => d > 0)].sort((a, b) => a - b)[seqDist.filter((d) => d > 0).length >> 1] ?? 0;
  if (medSeq) {
    const worst = seqDist.reduce((bi, d, i) => (d > seqDist[bi] ? i : bi), 0);
    say(`steps: the largest pose change (frame ${order[worst] + 1} to ${order[(worst + 1) % order.length] + 1}) is ${round2(seqDist[worst] / medSeq)}x the median step${seqDist[worst] > medSeq * big ? '' : `, under the ${big}x that calls for an in-between`}`);
  }
  for (let i = 0; i < order.length; i++) {
    const v = order[i];
    const entry = { idx: indexOf.get(v), raw: v + 1, weight: 1 };
    seq.push(entry);
    if (!(i + 1 < order.length || cyclic) || !medSeq) continue;
    const u = order[(i + 1) % order.length];
    if (seqDist[i] > medSeq * big && !item.noInBetweens) {
      const key = v < u ? `${v},${u}` : `${u},${v}`;
      let mid = mids.get(key);
      if (!mid) {
        const m = v < u ? warpBetween(frames[v], frames[u]) : warpBetween(frames[u], frames[v]);
        mid = { ...m, idx: m.ghost < (item.ghostLimit ?? 0.16) ? addFrame(m.img) : -1 };
        mids.set(key, mid);
      }
      if (mid.idx >= 0) {
        entry.split = true;
        seq.push({ idx: mid.idx, raw: null, between: [v + 1, u + 1], weight: 1 });
        notes[v].push(`big step to frame ${u + 1} (${round2(seqDist[i] / medSeq)}x the usual): added a warped in-between (${Math.round(mid.ghost * 100)}% of its shape in only one frame)`);
      } else {
        entry.weight = 1.4;
        entry.slowed = true;
        notes[v].push(`big step to frame ${u + 1} (${round2(seqDist[i] / medSeq)}x the usual): a warped in-between would smear (${Math.round(mid.ghost * 100)}% of its shape in only one frame), so this step is slowed instead`);
      }
    }
  }

  // 6. Time.
  const play = item.play ?? { mode: 'loop' };
  const durOf = (raw) => (play.durations ? play.durations[raw - 1] ?? 1 : 1);
  // A frame followed by an in-between gives it part of its time, so the
  // cycle keeps its length.
  for (const e of seq) {
    if (e.raw) e.weight *= durOf(e.raw) * (e.split ? 0.6 : 1);
    else e.weight = durOf(e.between[0]) * 0.4;
  }
  // Duplicates and dropped frames give their time to the frame before them.
  for (const v of rawOrder) {
    if (order.includes(v)) continue;
    const prev = rawOrder.slice(0, rawOrder.indexOf(v)).reverse().find((u) => order.includes(u));
    const e = seq.find((q) => q.raw === (prev ?? order[0]) + 1);
    if (e) e.weight += durOf(v + 1);
  }
  const total = seq.reduce((s2, e) => s2 + e.weight, 0);
  const bodyH = ms.map((m) => m.bodyHeight).sort((a, b) => a - b)[ms.length >> 1];
  const data = { id: item.id, version: 2, mode: play.mode, frameW: fw, frameH: fh, anchor: anchorOut, frames: [] };
  // Seconds per pass for clock-driven sheets (idle loops, chants, deaths, the build hammer).
  if (play.seconds) data.period = round3(total * play.seconds);
  if (pingpong) data.pingpong = true;
  let t = 0;
  for (const e of seq) {
    const fr = { index: e.idx, raw: e.raw, start: round3(t / total), dur: round3(e.weight / total) };
    if (e.between) fr.between = e.between;
    if (e.raw) {
      const m = ms[e.raw - 1];
      const r = Math.floor((e.raw - 1) / cols);
      const lift = rowGround.get(r) - (figs[e.raw - 1].y0 + m.bottom);
      if (play.mode === 'distance') fr.plant = lift <= Math.max(2, bodyH * 0.02);
      if (play.hit === e.raw) fr.hit = true;
      if (play.release === e.raw) fr.release = true;
      if (play.beats?.includes(e.raw)) fr.beat = true;
    }
    data.frames.push(fr);
    t += e.weight;
  }
  if (play.mode === 'distance') {
    // One loop covers two steps; a step is about as long as the widest leg span.
    const span = Math.max(...ms.map((m) => m.legSpan)) / bodyH;
    data.cycleBodyHeights = round2(Math.min(2.6, Math.max(0.9, 2 * span * (play.strideK ?? 1))));
    say(`distance driven: one loop = ${data.cycleBodyHeights} body heights of ground (2 steps of the widest leg span); foot plants on drawn frames ${data.frames.filter((f) => f.plant).map((f) => f.raw).join(', ') || 'none'}`);
  }
  if (play.mode === 'strike') say(`${item.strikeNote ?? `chop: the hit lands on drawn frame ${play.hit}, timed to the sim's chop tick`}`);
  if (play.mode === 'once' && play.release) say(`once: drawn frame ${play.release} is the release${item.releaseNote ? ` (${item.releaseNote})` : ''}`);
  if (play.mode === 'death') say(`death: plays once in ${data.period} s (fast fall, slower settle) and holds the last frame; the body fades a few seconds later`);
  if (play.mode === 'idle') say(`idle: ${data.period} s a pass, holding on the calm frames; each unit starts on a random frame and plays a little faster or slower`);
  if (play.beats) say(`beats on drawn frames ${play.beats.join(', ')}: a soft ring of light on each`);
  if (play.sections) {
    data.sections = {};
    for (const [name, sec] of Object.entries(play.sections)) {
      const fr = sec.frames.map((rv) => {
        let target = rv - 1;
        // A dropped frame plays as the nearest kept one before it.
        while (!order.includes(target) && target > 0) target--;
        return indexOf.get(order.includes(target) ? target : order[0]);
      });
      data.sections[name] = { frames: fr, raw: sec.frames, durations: sec.durations };
    }
    say(`sections: ${Object.entries(play.sections).map(([k, v]) => `${k} ${v.frames.join(' ')} (${v.durations.reduce((a, b) => a + b, 0).toFixed(1)} s)`).join('; ')}`);
  }
  if (item.mirrorNote) say(`mirrored: ${item.mirrorNote}`);

  // Report table rows.
  for (let k = 0; k < n; k++) {
    const m = ms[k], f = figs[k];
    report.frames.push({
      frame: k + 1, bbox: m.bbox.map(Math.round), height: m.height, bodyHeight: m.bodyHeight, area: m.area,
      com: m.com.map(Math.round), feet: m.feet.map((ft) => Math.round(ft.cx)), contacts: m.feet.filter((ft) => ft.low >= m.bottom - Math.max(2, m.height * 0.02)).length,
      tip: m.tip ? m.tip.map(Math.round) : null, lum: Math.round(m.lum), at: [f.x0, f.y0],
      kept: order.includes(k), position: order.indexOf(k) + 1 || null, notes: notes[k],
    });
  }
  report.order = order.map((v) => v + 1);
  report.inBetweens = seq.filter((e) => e.between).length;
  data.report = report;

  // The strip, tribe colour, the data file.
  const stripImg = makeImage(fw * strip.length, fh);
  strip.forEach((f, k) => blit(stripImg, f, k * fw, 0));
  // Stage 11d: the depth strip, from the colours before tribe marking (which only changes colours, not alpha).
  let depth = null;
  if (depthCtx) {
    const d = await unitDepthStrip({ id: item.id, img: stripImg, fw, fh, count: strip.length, ...depthCtx });
    depth = d.depth;
  }
  if (item.tribeColour) report.tribePixels = markTribeColour(stripImg, true, { ...tribeOptions(item), cellW: fw }).count;
  else report.strayKeyCleared = clearStrayKey(stripImg);
  await savePng(stripImg, join(out, `anims/${item.id}.png`));
  // Debug pictures for ?debug=sprites: the raw sheet and the cleaned frames in drawn order.
  const dbg = join(out, 'anims/debug');
  mkdirSync(dbg, { recursive: true });
  await sharp(Buffer.from(raw.data.buffer, raw.data.byteOffset, raw.data.length), { raw: { width: raw.w, height: raw.h, channels: 4 } })
    .resize({ width: 900 }).removeAlpha().jpeg({ quality: 80 }).toFile(join(dbg, `${item.id}_raw.jpg`));
  const clean = makeImage(fw * n, fh);
  frames.forEach((f, k) => blit(clean, f, k * fw, 0));
  await savePng(clean, join(dbg, `${item.id}_clean.png`));
  writeFileSync(join(out, `anims/${item.id}.json`), JSON.stringify(data, null, 1) + '\n');
  return {
    atlasEntry: {
      file: `anims/${item.id}.png`, data: `anims/${item.id}.json`, category: 'unit', fps: 0,
      frameW: fw, frameH: fh, anchor: anchorOut, smooth: true,
      frames: strip.map((_, k) => ({ x: k * fw, y: 0, w: fw, h: fh })),
      ...(depth ? { depth } : {}),
      debug: { raw: `anims/debug/${item.id}_raw.jpg`, clean: `anims/debug/${item.id}_clean.png`, frames: n },
    },
    report,
  };
}

// ---------------------------------------------------------------------------
// Building stages: clearing painted pads, trimming scorch, one scale and base.

function hsv(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let hh = 0;
  if (d) {
    if (mx === r) hh = ((g - b) / d) % 6;
    else if (mx === g) hh = (b - r) / d + 2;
    else hh = (r - g) / d + 4;
    hh *= 60;
    if (hh < 0) hh += 360;
  }
  return [hh, mx ? d / mx : 0, mx / 255];
}

/**
 * Colours of a painted pad: grey stones (and the dark gaps between them),
 * bare earth (with its dark brown shading and outlines), grass at the rim.
 * Colours that are never ground (cloth reds, turquoise beads, pale hides and
 * feathers, bright peeled wood) are never pad.
 */
function padColour(r, g, b) {
  const [hh, sat, val] = hsv(r, g, b);
  if ((hh < 12 || hh > 340) && sat > 0.55 && val > 0.35) return null; // red cloth
  if (hh > 150 && hh < 210 && sat > 0.25) return null; // turquoise
  if (val > 0.8 && sat < 0.35) return null; // hides, feathers, chalk stays by default
  if (hh >= 18 && hh <= 45 && sat > 0.5 && val > 0.66) return null; // bright wood
  if (sat < 0.22 && val < 0.8) return 'stone';
  if (hh >= 8 && hh <= 52 && sat >= 0.12 && val >= 0.1 && val <= 0.7) return 'earth';
  if (hh > 52 && hh < 150 && sat > 0.18) return 'grass';
  return null;
}

/**
 * Clears a painted pad (a ring of grey stones and a disc of bare earth)
 * around a building: flood from the transparent outside through pad
 * colours, stepping only between similar neighbours, so the flood stops at
 * the dark outlines of poles, hides and logs. Then chalk marks and crumbs
 * left floating on their own are removed, and the new edge is feathered.
 * Returns how many pixels were cleared.
 */
export function clearPad(img, opts = {}) {
  const { w, h, data } = img;
  const step = opts.step ?? 70;
  const cleared = new Uint8Array(w * h);
  const stack = [];
  const kind = new Array(w * h);
  const isPad = (i) => {
    if (kind[i] === undefined) { const p = i * 4; kind[i] = data[p + 3] ? padColour(data[p], data[p + 1], data[p + 2]) : null; }
    return kind[i];
  };
  const diff = (i, j) => {
    const p = i * 4, q = j * 4;
    return Math.abs(data[p] - data[q]) + Math.abs(data[p + 1] - data[q + 1]) + Math.abs(data[p + 2] - data[q + 2]);
  };
  // Start from opaque pad-coloured pixels touching the transparent outside.
  for (let i = 0; i < w * h; i++) {
    if (!data[i * 4 + 3] || !isPad(i)) continue;
    const x = i % w;
    const out = (x > 0 && !data[(i - 1) * 4 + 3]) || (x < w - 1 && !data[(i + 1) * 4 + 3]) ||
      (i >= w && !data[(i - w) * 4 + 3]) || (i < w * (h - 1) && !data[(i + w) * 4 + 3]);
    if (out) { cleared[i] = 1; stack.push(i); }
  }
  const lowest = opts.minY ?? 0; // never climb above this row (keeps tall structures safe)
  while (stack.length) {
    const i = stack.pop();
    const x = i % w, y = (i / w) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < lowest || xx >= w || yy >= h) continue;
      const j = yy * w + xx;
      if (cleared[j] || !data[j * 4 + 3]) continue;
      const kj = isPad(j);
      if (!kj) continue;
      // Stones step freely between stones (their dark gaps are grey too);
      // earth and grass only into similar colours, so outlines stop the flood.
      if (!(kj === 'stone' && isPad(i) === 'stone') && diff(i, j) > step) continue;
      cleared[j] = 1;
      stack.push(j);
    }
  }
  let n = 0;
  for (let i = 0; i < w * h; i++) if (cleared[i]) { data[i * 4 + 3] = 0; n++; }
  // Bits left floating on their own: chalk marks, single stones, crumbs.
  const { label, comps } = components(img);
  const biggest = Math.max(...comps.map((c) => c.area));
  const minArea = biggest * (opts.islandFraction ?? 0.004);
  for (const c of comps) {
    if (c.area >= minArea) continue;
    for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) {
      const i = y * w + x;
      if (label[i] === c.id) { data[i * 4 + 3] = 0; n++; }
    }
  }
  featherEdge(img, cleared);
  return n;
}

/** Softens the edge left by a cut: opaque pixels next to cleared ones get half alpha. */
function featherEdge(img, cleared) {
  const { w, h, data } = img;
  for (let i = 0; i < w * h; i++) {
    if (!data[i * 4 + 3]) continue;
    const x = i % w;
    const nb = (x > 0 && cleared[i - 1]) || (x < w - 1 && cleared[i + 1]) || (i >= w && cleared[i - w]) || (i < w * (h - 1) && cleared[i + w]);
    if (nb) data[i * 4 + 3] = 160;
  }
}

/**
 * Trims anything below the hut's base that spreads outside its footprint
 * (scorched ground around a burnt hut): pixels below the base ellipse's
 * centre line and outside the ellipse go. Returns pixels cleared.
 */
export function trimOutside(img, cx, cy, a, b) {
  const { w, h, data } = img;
  const cleared = new Uint8Array(w * h);
  let n = 0;
  for (let y = Math.max(0, Math.floor(cy)); y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!data[i * 4 + 3]) continue;
    const e = ((x - cx) / a) ** 2 + ((y - cy) / b) ** 2;
    if (e > 1) { data[i * 4 + 3] = 0; cleared[i] = 1; n++; }
  }
  removeSpecks(img, 40);
  featherEdge(img, cleared);
  return n;
}

/**
 * The base of a building picture (raw pixels), when none is measured by
 * hand: the lowest row that is solid across at least 15% of the picture's
 * width (hanging fringes and stray pebbles are thinner), and the middle of
 * the solid span of the bottom eighth.
 */
export function autoBase(img) {
  const { w, data } = img;
  const b = contentBounds(img);
  const count = (y) => { let n = 0; for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3]) n++; return n; };
  let bottom = b.y + b.h - 1;
  for (let y = b.y + b.h - 1; y > b.y; y--) if (count(y) >= b.w * 0.15) { bottom = y; break; }
  let x0 = w, x1 = -1;
  for (let y = bottom - Math.round(b.h / 8); y <= bottom; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
  }
  return [Math.round((x0 + x1) / 2), bottom + 1];
}

/**
 * Painted smoke (and the sparks in it) inside the given boxes, in raw
 * pixels: grey, low-saturation pixels, the dark reds the key leaves in it
 * and anything left translucent are cleared (a box marked 'all' holds only
 * smoke and is cleared whole); then crumbs left floating are removed.
 * Returns pixels cleared.
 */
export function trimSmoke(img, boxes) {
  const { w, data } = img;
  let n = 0;
  for (const [x0, y0, x1, y1, all] of boxes) {
    for (let y = Math.max(0, y0); y < Math.min(img.h, y1); y++) for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
      const p = (y * w + x) * 4;
      if (!data[p + 3]) continue;
      const [hh, sat, val] = hsv(data[p], data[p + 1], data[p + 2]);
      // 'all': the box holds nothing but smoke. Otherwise smoke by colour:
      // grey, translucent, purple-tinged, or the dark red the key leaves.
      const smoke = all === 'all' || sat < 0.3 || data[p + 3] < 250 || (hh > 250 && hh < 345) ||
        ((hh > 330 || hh < 22) && val < 0.42);
      // Sparks and glowing bits floating in the smoke.
      const spark = sat > 0.5 && val > 0.6 && hh < 50;
      if (smoke || spark) { data[p] = data[p + 1] = data[p + 2] = data[p + 3] = 0; n++; }
    }
  }
  removeSpecks(img, 120);
  return n;
}

/**
 * A site made from the frame picture (the Ember Lodge has no site picture):
 * the frame sunk into the ground, so only its top `keep` share shows. The
 * cut follows the base ellipse (so the ground line stays curved) and is
 * feathered; the base point moves up with it.
 */
export function sinkPicture(img, base, keep) {
  const b = contentBounds(img);
  const cut = Math.round(b.y + (base[1] - b.y) * keep);
  const cx = base[0], a = b.w / 2, bb = Math.max(8, (base[1] - cut) * 0.5);
  const { w, data } = img;
  for (let y = b.y; y < img.h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    if (!data[p + 3]) continue;
    // The ground line: an ellipse centred `bb` above the cut, its front at the cut.
    const dx = (x - cx) / a;
    const edge = cut - bb + bb * Math.sqrt(Math.max(0, 1 - dx * dx));
    if (y > edge) data[p + 3] = 0;
    else if (y > edge - 3) { const k = 0.55 + (edge - y) * 0.15; data[p] *= k; data[p + 1] *= k; data[p + 2] *= k; }
  }
  return [cx, cut + 1];
}

/**
 * Marks the parts of a picture that wave in the wind (flags, pennants,
 * feathers): their alpha becomes WIND_ALPHA_MIN..WIND_ALPHA_MAX (still
 * opaque to the alpha test), the higher the further from where they're tied
 * on, so the shader moves the loose end most. Each mask is a box (output
 * pixels), a colour rule and the side the cloth is tied on.
 * Returns how many pixels were marked.
 */
export const WIND_ALPHA_MIN = 196;
export const WIND_ALPHA_MAX = 250;
export function markWind(img, masks) {
  const { w, data } = img;
  let n = 0;
  for (const m of masks) {
    const [x0, y0, x1, y1] = m.box;
    const span = m.from === 'top' || m.from === 'bottom' ? y1 - y0 : x1 - x0;
    for (let y = Math.max(0, y0); y < Math.min(img.h, y1); y++) for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
      const p = (y * w + x) * 4;
      if (data[p + 3] < 255) continue;
      const r = data[p], g = data[p + 1], bl = data[p + 2];
      const [hh, sat, val] = hsv(r, g, bl);
      const red = (g === 0 && bl === 0) || ((hh < 20 || hh > 335) && sat > 0.45 && val > 0.3);
      const pale = sat < 0.35 && val > 0.55; // feathers, hide
      // Stage 9b: v5 cloth is royal blue (and turquoise trim).
      const blue = (g === 0 && bl === 0) || (hh >= 165 && hh <= 248 && sat > 0.35 && val > 0.2);
      const ok = m.colour === 'red' ? red : m.colour === 'pale' ? pale : m.colour === 'red+pale' ? red || pale
        : m.colour === 'blue' ? blue : m.colour === 'blue+pale' ? blue || pale : true;
      if (!ok) continue;
      const d = m.from === 'left' ? x - x0 : m.from === 'right' ? x1 - x : m.from === 'top' ? y - y0 : y1 - y;
      const k = Math.min(1, Math.max(0.15, d / Math.max(1, span))) * (m.strength ?? 1);
      data[p + 3] = Math.round(WIND_ALPHA_MIN + (WIND_ALPHA_MAX - WIND_ALPHA_MIN) * Math.min(1, k));
      n++;
    }
  }
  return n;
}

/** markTribeColour for a frame whose wind pixels have alpha below 255 (they're marked too). */
function markTribeColourKeepWind(img, opts) {
  const d = img.data;
  const alphas = [];
  for (let p = 3; p < d.length; p += 4) if (d[p] > 0 && d[p] < 255) { alphas.push(p, d[p]); d[p] = 255; }
  const n = markTribeColour(img, false, opts).count;
  for (let k = 0; k < alphas.length; k += 2) d[alphas[k]] = alphas[k + 1];
  return n;
}

/**
 * A building's stage pictures (site, frame, finished, charred) as view sets
 * sharing one scale (the finished picture's content width -> BUILDING_WIDTH)
 * and one base point (measured by hand per picture in raw pixels, `base`), so
 * the hut stays put between stages. Pads painted around a site or frame are
 * cleared (`clearPad`), and scorch spreading outside the hut is trimmed
 * (`trim`). Before/after pictures of the cleared pads go to sprites/debug/.
 */
export async function processStages(item, raw, out, atlas, report, lib) {
  const { loadImage, toSmoothArt, findRawFile, BUILDING_WIDTH, readdirSync, existsSync } = lib;
  const dir = join(raw, item.dir ?? '');
  const files = existsSync(dir) ? readdirSync(dir) : [];
  const loaded = {};
  for (const [stage, st] of Object.entries(item.stages)) {
    const name = findRawFile(st.file, files, st.id);
    if (!name) { atlas.missing.push({ id: st.id, file: st.file, kind: 'stages' }); continue; }
    const img = await loadImage(join(dir, name));
    keyMagenta(img);
    loaded[stage] = { st, img, name };
  }
  // A missing stage drawn from another one (the Ember Lodge's site is its frame, sunk into the ground).
  for (const [stage, st] of Object.entries(item.derived ?? {})) {
    const src = loaded[st.from];
    if (!src) continue;
    const img = { w: src.img.w, h: src.img.h, data: new Uint8ClampedArray(src.img.data) };
    const base0 = src.st.base ?? autoBase(img);
    const base = sinkPicture(img, base0, st.keep);
    loaded[stage] = { st: { ...st, base, derivedNote: `drawn from the ${st.from} picture sunk into the ground (top ${Math.round(st.keep * 100)}% shown)` }, img };
  }
  const fin = loaded[item.scaleFrom ?? 'finished'];
  if (!fin) throw new Error(`${item.id}: no finished picture to take the scale from`);
  const cell = contentBounds(fin.img).w / BUILDING_WIDTH;
  const smalls = {};
  let left = 0, right = 0, up = 0, down = 0;
  for (const [stage, { st, img }] of Object.entries(loaded)) {
    const notes = [];
    let before = null;
    let attempt = null;
    if (st.clearPad) {
      before = { w: img.w, h: img.h, data: new Uint8ClampedArray(img.data) };
      const n = clearPad(img, st.clearPad);
      if (st.clearPad.keepPad) {
        // The cut looked chewed: ship the picture with its pad, keep the attempt for the debug page.
        attempt = { w: img.w, h: img.h, data: new Uint8ClampedArray(img.data) };
        img.data.set(before.data);
        notes.push(`pad kept: clearing it (${n} px) chewed the picture (${st.clearPad.keepPad})`);
      } else {
        notes.push(`pad cleared (${n} px)`);
      }
    }
    if (st.derivedNote) notes.push(st.derivedNote);
    if (st.smoke) {
      const n = trimSmoke(img, st.smoke);
      notes.push(`painted smoke trimmed (${n} px; the code smoke takes over)`);
    }
    if (!st.base) st.base = autoBase(img);
    if (st.trim) {
      const [bx, by] = st.base;
      const n = trimOutside(img, bx, by - st.trim.b, st.trim.a, st.trim.b);
      notes.push(`scorch outside the footprint trimmed (${n} px)`);
    }
    const b = contentBounds(img);
    const sm = await toSmoothArt(img, Math.max(1, Math.round(b.w / cell)), { byWidth: true });
    const k = sm.img.w / b.w;
    const base = st.base ?? [b.x + b.w / 2, b.y + b.h];
    const bx = Math.round((base[0] - b.x) * k), by = Math.round((base[1] - b.y) * k);
    left = Math.max(left, bx); right = Math.max(right, sm.img.w - bx);
    up = Math.max(up, by); down = Math.max(down, sm.img.h - by);
    smalls[stage] = { st, img: sm.img, bx, by, notes, before, attempt, k, b };
  }
  const fw = left + right, fh = up + down;
  for (const [stage, s] of Object.entries(smalls)) {
    const frame = makeImage(fw, fh);
    blit(frame, s.img, left - s.bx, up - s.by);
    let tribePixels = 0;
    // Wind masks are measured on the finished picture's frame; the other stages share it.
    let windPixels = 0;
    if (s.st.wind) {
      // Boxes are given in raw pixels of the picture: move them onto the frame.
      const ox = left - s.bx, oy = up - s.by;
      const tx = (x) => Math.round((x - s.b.x) * s.k + ox), ty = (y) => Math.round((y - s.b.y) * s.k + oy);
      windPixels = markWind(frame, s.st.wind.map((m) => ({ ...m, box: [tx(m.box[0]), ty(m.box[1]), tx(m.box[2]), ty(m.box[3])] })));
    }
    if (item.tribeColour) tribePixels = markTribeColourKeepWind(frame, tribeOptions(item, stage));
    if (windPixels) s.notes.push(`${windPixels} px wave in the wind`);
    const file = `sprites/${s.st.id}_front.png`;
    await savePng(frame, join(out, file));
    // Stage 11c: the raw block, back picture, maps and living layers of a finished v5 picture (tools/art3d.mjs).
    let extra3d;
    if (stage === 'finished' && lib.buildings3d && item.viewAngleDeg !== undefined) {
      const r3 = await lib.buildings3d({
        item, id: s.st.id, rawFile: join(item.dir ?? '', loaded[stage].name), raw: loaded[stage].img, b: s.b,
        size: [s.img.w, s.img.h], offset: [left - s.bx, up - s.by], frameSize: [fw, fh], frame, cell,
      });
      extra3d = r3.add;
      s.notes.push(...r3.notes);
    }
    if (s.before) {
      // The same picture with its pad, at the same scale, for the before/after check.
      const bb = contentBounds(s.before);
      const pb = await toSmoothArt(s.before, Math.max(1, Math.round(bb.w * s.k)), { byWidth: true });
      await savePng(pb.img, join(out, `sprites/debug/${s.st.id}_pad.png`));
      if (s.attempt) {
        const ab = contentBounds(s.attempt);
        const at = await toSmoothArt(s.attempt, Math.max(1, Math.round(ab.w * s.k)), { byWidth: true });
        await savePng(at.img, join(out, `sprites/debug/${s.st.id}_nopad.png`));
      } else {
        await savePng(s.img, join(out, `sprites/debug/${s.st.id}_nopad.png`));
      }
    }
    atlas.views[s.st.id] = {
      category: item.category ?? 'building', w: fw, h: fh, anchor: [left, up],
      rawPerPx: round2(cell), worldScale: 1, leanDeg: item.leanDeg ?? null, smooth: true, stage, stageOf: item.id,
      base: [round2((s.st.base[0] - s.b.x) * s.k), round2((s.st.base[1] - s.b.y) * s.k)], structPx: s.img.w,
      views: { front: { file, baseRun: 0 } }, mirrored: {}, tribePixels,
      // Stage 11: the picture's ground split (its footprint outline; see entityView groundSplits).
      ground: s.st.ground ?? undefined,
      padDebug: s.before ? { pad: `sprites/debug/${s.st.id}_pad.png`, nopad: `sprites/debug/${s.st.id}_nopad.png`, kept: !!s.attempt } : undefined,
      ...(extra3d ?? {}),
    };
    report.push(`${s.st.id}: ${stage} stage of ${item.id}, ${s.img.w}x${s.img.h} on a shared ${fw}x${fh} frame, base at ${left},${up}${s.notes.length ? `, ${s.notes.join(', ')}` : ''}${item.tribeColour ? `, ${tribePixels} tribe px` : ''}`);
  }
}
