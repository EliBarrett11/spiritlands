#!/usr/bin/env node
// Stage 11f (K): bake the four paintings onto each building once.
//
//   node tools/bake11f.mjs [id ...]      bake every v6 building (or the ones named)
//
// `npm run art` runs this after tools/proxy6.mjs. It reads part B/P's proxy
// (public/assets/proxies/<id>.json: the parts and the four fitted cameras)
// and part A's four-view maps (public/assets/buildings6/<id>.json and its
// colour, relief, bump, glow and cloth textures), and writes, per building,
// into public/assets/baked6/:
//
//   <id>.webp, <id>.low.webp           colour atlas (2048², 1024²; WebP: RGB lossy at COLOUR_QUALITY,
//                                      alpha lossless). RGB the painting (tribe-keyed texels as grey
//                                      v,v,v); A the tribe mask: 0 no tribe colour, 255 all tribe colour.
//                                      Alpha 0 is NOT "unseen": the RGB under it is the picture
//                                      (`exact` keeps it).
//   <id>_maps.webp, <id>_maps.low.webp R bump, G cloth, B warm glow, A cyan glow (lossless WebP)
//   <id>.high.bin, <id>.low.bin        the mesh with its atlas UVs (layout below)
//   <id>.json                          what the game loads: atlas size, file names, band
//   <id>.debug.json                    tests and ?debug=shapes6 only: charts, seams, keep-together areas,
//                                      the colour match per painted view, the stability sample points, stats
//   <id>_label.webp                    debug only (2048², lossless): R the chosen view + 1
//                                      (0: filled, no view), G keep-together area (id % 255 + 1), B chart id % 256
//
// How (docs/prompts/stage-11f-solid-buildings.md, Part 1):
// 1. UV unwrap: every surface patch of the proxy (proxyFile.ts proxyPatches:
//    a box face, a lathe band, a roof facet, a quad, a triangle) is one chart
//    (both sides of a double patch are two). A grid patch's chart is its
//    (u, v) grid laid out by arc length, so the high and low meshes share it;
//    a long lathe band is cut into pieces at its segment lines. Charts are
//    skyline-packed into a 2048² atlas with PAD px round each, at the largest
//    texel density that fits (at most MAX_DENSITY texels per proxy unit).
// 2. Per texel (rasterised from the high mesh): its 3D point and normal. A
//    view counts if the point faces its camera, passes a depth test against
//    the proxy drawn from that camera (CPU z-buffer, 1 sheet px), lies in the
//    view's crop and the painting is opaque there. Score n·v, × CORNER for the
//    corner views. Colour from the view's exact orthographic UV (projection.ts
//    viewUv: projectView then sheetToAtlas).
// 3. Keep-together areas: connected texels where a view that sees them paints
//    glow or cloth (doors, windows, banners, lanterns); each takes the one view
//    that sees it best over the whole area.
// 4. Seams: where the best view changes inside a chart, the boundary moves (up
//    to SEAM_SEARCH of the building's width) to where the two paintings agree
//    best, then the two views blend across a band BAND of the building's width,
//    fixed in object space. A chart's own border (a box corner, a roof ridge, a
//    part's outline) is a seam on an edge with no blend.
// 5. Gap fill: texels no view paints grow from their chart's painted texels
//    (breadth first), then a light blur over the grown texels; the rest of the
//    atlas grows from everything. Never magenta, black or empty.
// 6. Bump, glow, cloth, relief and the tribe mask come from the same views and weights.
//
// The bin (little-endian): u32 vertexCount, u32 indexCount, u32 stride (12),
// u32 version (1); then per vertex 12 × f32:
//   px py pz   the unmoved proxy position
//   nx ny nz   normal
//   u v        atlas UV (0..1, v from the top: textures are uploaded with flipY off)
//   edge       0 on a patch's outline, 1 inside (relief fades with it)
//   part       part index
//   relief     the baked relief (−1..1) at the vertex (the client pushes it along the normal × edge × amount)
//   sway       0..1, how far this vertex swings (pennant quads with `swayEdge`; 0 elsewhere)
// then u32 × indexCount.
//
// Deterministic: no randomness, fixed orders, fixed PNG options.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import './ts-hook.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PROX = join(ROOT, 'public/assets/proxies');
const B6DIR = join(ROOT, 'public/assets/buildings6');
const OUT = join(ROOT, 'public/assets/baked6');

const { proxyPatches } = await import('../src/client/proxy/proxyFile.ts');
const { SUBDIV, EDGE_FADE_PX, FACING_MIN, projectTris, rasterTris, subdivide } = await import('../src/client/proxy/bake6.ts');
const { camDirection, projectView, viewDepth, viewUv } = await import('../src/client/proxy/projection.ts');

export const IDS = ['lodge', 'truth_lodge', 'ember_lodge', 'spear_lodge', 'shade_lodge', 'tower', 'dock', 'balloon_lodge', 'spirit_circle', 'campfire'];

/** Atlas size (High) and the Low copy. */
export const ATLAS = 2048;
export const ATLAS_LOW = 1024;
/** Padding round each chart (atlas px, each side). */
export const PAD = 4;
/** Most texels per proxy unit (the paintings are about 1 sheet px per unit). */
export const MAX_DENSITY = 2;
/** A chart piece is at most this many texels wide (long lathe bands are cut). */
export const PIECE_MAX = 900;
/** Corner views (right, left) score this much less, so front and back win ties. */
export const CORNER = 0.85;
/** The blend band across a seam, as a share of the building's width (whole band). */
export const BAND = 0.03;
/** How far a seam may move to where the paintings agree, as a share of the building's width. */
export const SEAM_SEARCH = 0.04;
/** Rows (texels, each side) whose colour difference decides where a seam goes. */
export const SEAM_ROWS = 6;
/** Keep-together: glow brighter than this (any channel, 0..255) or cloth above this marks a feature. */
export const GLOW_T = 40;
export const CLOTH_T = 24;
/** Keep-together areas smaller than this (texels) are ignored. */
export const KEEP_MIN = 12;
/** The colour match: a painting pixel is off if the bake there differs by more than this (sum of |ΔRGB|), as 11e. */
export const DIFF_RGB = 60;
/** Texel density of a chart no painted camera sees (share of the building's density). */
export const HIDDEN_DENSITY = 0.1;
/** Stability sample points per building. */
export const SAMPLES = 200;

const VIEWS = 4;
const smoothstep = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const len3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const r3 = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

// ---------------------------------------------------------------------------
// Images

async function readRGBA(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, d: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

/**
 * The colour atlas's WebP quality. RGB is lossy (mean error about 2 per
 * channel at 90); alpha (the tribe mask) is lossless. `exact` keeps the RGB
 * under alpha 0: there alpha is "no tribe colour", not "unseen", so that RGB
 * is the picture.
 */
export const COLOUR_QUALITY = 90;
/** The darkest a colour texel may be (each channel), so that lossy WebP never makes it pure black. */
export const DARK_FLOOR = 8;

/**
 * A WebP file: `lossless` for data (the maps, the debug labels), else lossy
 * RGB at `quality` with lossless alpha. A lossy file is decoded again: any
 * texel that came out pure black (it would read as empty) is lifted in the
 * source and the file encoded again (a few rounds; deterministic).
 */
async function writeWebP(file, rgba, w, h, { channels = 4, lossless = false, quality = COLOUR_QUALITY } = {}) {
  const o = lossless ? { lossless: true, exact: true, effort: 4 } : { quality, alphaQuality: 100, exact: true, effort: 4, smartSubsample: true };
  const src = Buffer.from(rgba);
  let buf = null;
  for (let round = 0; round < 6; round++) {
    buf = await sharp(src, { raw: { width: w, height: h, channels } }).webp(o).toBuffer();
    if (lossless) break;
    const back = await sharp(buf).ensureAlpha().raw().toBuffer();
    let black = 0;
    for (let i = 0; i < w * h; i++) {
      if (back[i * 4] + back[i * 4 + 1] + back[i * 4 + 2] !== 0) continue;
      black++;
      for (let c = 0; c < 3; c++) src[i * channels + c] = Math.max(src[i * channels + c], DARK_FLOOR * (round + 2));
    }
    if (!black) break;
  }
  writeFileSync(file, buf);
}

// ---------------------------------------------------------------------------
// Charts: the subdivision of tools/proxy6.mjs (bake6.ts), with UVs

/** bake6's sample positions along one grid direction (copied exactly, so the meshes match). */
function samples(lengths, cell, cap) {
  let counts = lengths.map((l) => Math.max(1, Math.round(l / cell)));
  const total = counts.reduce((a, b) => a + b, 0);
  if (total > cap) counts = lengths.map((l, i) => Math.max(1, Math.floor((counts[i] * cap) / total + (l > 0 ? 0.5 : 0))));
  const out = [];
  counts.forEach((c, i) => { for (let t = 0; t < c; t++) out.push(i + t / c); });
  out.push(lengths.length);
  return out;
}

/** Arc length of a patch along u from i to i+1 at v (or along v), by 8 chords. */
function arcU(pa, i, v) {
  let l = 0, prev = pa.at(i, v).p;
  for (let s = 1; s <= 8; s++) { const q = pa.at(i + s / 8, v).p; l += len3(prev, q); prev = q; }
  return l;
}
function arcV(pa, u, i) {
  let l = 0, prev = pa.at(u, i).p;
  for (let s = 1; s <= 8; s++) { const q = pa.at(u, i + s / 8).p; l += len3(prev, q); prev = q; }
  return l;
}

/**
 * The chart layout of every patch side, independent of the LOD: a grid
 * patch's u and v run by arc length (the longest row/column), cut into
 * pieces of at most PIECE_MAX texels along u at its segment lines; a
 * triangle lies flat at its true shape.
 */
function chartPlan(patches) {
  const plans = [];
  patches.forEach((pa, pi) => {
    const sides = pa.double ? [1, -1] : [1];
    if (pa.tri) {
      const [a, b, c] = pa.tri;
      const ab = len3(a, b);
      const ux = (b.x - a.x) / ab, uy = (b.y - a.y) / ab, uz = (b.z - a.z) / ab;
      const acx = c.x - a.x, acy = c.y - a.y, acz = c.z - a.z;
      const cx = acx * ux + acy * uy + acz * uz;
      const cy = Math.hypot(acx - cx * ux, acy - cx * uy, acz - cx * uz);
      const minX = Math.min(0, cx), maxX = Math.max(ab, cx);
      for (const sgn of sides) {
        plans.push({ patch: pi, part: pa.part, side: sgn, kind: 'tri', w: maxX - minX, h: cy, tri2: [[-minX, 0], [ab - minX, 0], [cx - minX, cy]] });
      }
      return;
    }
    const rows = pa.rows, cols = pa.cols;
    const Lu = [], Lv = [];
    for (let j = 0; j + 1 < cols; j++) {
      let l = 0;
      for (let i = 0; i < rows; i++) {
        l = Math.max(l, arcU(pa, j, i));
        if (i + 1 < rows) l = Math.max(l, arcU(pa, j, i + 0.5));
      }
      Lu.push(Math.max(l, 1e-3));
    }
    const colStep = Math.max(1, Math.floor((cols - 1) / 64));
    for (let i = 0; i + 1 < rows; i++) {
      let l = 0;
      for (let j = 0; j < cols; j += colStep) l = Math.max(l, arcV(pa, j, i));
      l = Math.max(l, arcV(pa, cols - 1, i));
      Lv.push(Math.max(l, 1e-3));
    }
    for (const sgn of sides) plans.push({ patch: pi, part: pa.part, side: sgn, kind: 'grid', Lu, Lv, wrapU: !!pa.wrapU, cols, rows });
  });
  return plans;
}

/** The charts at density D (texels per unit): grid plans cut into pieces; sizes in texels. */
function chartsAt(plans, D) {
  const charts = [];
  for (const pl of plans) {
    const Dc = D * (pl.f ?? 1);
    if (pl.kind === 'tri') {
      charts.push({ ...pl, D: Dc, u0: 0, u1: 0, W: Math.ceil(pl.w * Dc) + 2, H: Math.ceil(pl.h * Dc) + 2 });
      continue;
    }
    const Hh = Math.ceil(pl.Lv.reduce((a, b) => a + b, 0) * Dc) + 2;
    let start = 0, acc = 0;
    for (let j = 0; j < pl.Lu.length; j++) {
      const l = pl.Lu[j] * Dc;
      if (acc > 0 && acc + l > PIECE_MAX) {
        charts.push({ ...pl, D: Dc, u0: start, u1: j, W: Math.ceil(acc) + 2, H: Hh });
        start = j; acc = 0;
      }
      acc += l;
    }
    charts.push({ ...pl, D: Dc, u0: start, u1: pl.Lu.length, W: Math.ceil(acc) + 2, H: Hh });
  }
  return charts;
}

/**
 * Skyline packing (tallest first, each chart where its top ends lowest, then
 * leftmost); returns false if it doesn't fit in S × S. Sets chart.x, chart.y
 * (the chart's rect, inside its padding).
 */
function pack(charts, S) {
  const order = charts.map((c, i) => i).sort((a, b) => charts[b].H - charts[a].H || charts[b].W - charts[a].W || a - b);
  /** The skyline: segments [x, w, y] left to right, covering 0..S. */
  let sky = [[0, S, 0]];
  for (const i of order) {
    const c = charts[i];
    const w = c.W + 2 * PAD, h = c.H + 2 * PAD;
    if (w > S) return false;
    let best = null;
    for (let k = 0; k < sky.length; k++) {
      const x = sky[k][0];
      if (x + w > S) break;
      let y = 0;
      for (let q = k; q < sky.length && sky[q][0] < x + w; q++) y = Math.max(y, sky[q][2]);
      if (y + h > S) continue;
      if (!best || y + h < best.y + best.h || (y + h === best.y + best.h && x < best.x)) best = { x, y, h };
    }
    if (!best) return false;
    c.x = best.x + PAD; c.y = best.y + PAD;
    // Raise the skyline over [x, x + w) to y + h.
    const x0 = best.x, x1 = best.x + w, top = best.y + h;
    const next = [];
    for (const [sx, sw, sy] of sky) {
      const e = sx + sw;
      if (e <= x0 || sx >= x1) { next.push([sx, sw, sy]); continue; }
      if (sx < x0) next.push([sx, x0 - sx, sy]);
      if (e > x1) next.push([x1, e - x1, sy]);
    }
    next.push([x0, w, top]);
    next.sort((m, n) => m[0] - n[0]);
    sky = [];
    for (const g of next) {
      const l = sky[sky.length - 1];
      if (l && l[2] === g[2] && l[0] + l[1] === g[0]) l[1] += g[1];
      else sky.push(g);
    }
  }
  return true;
}

/** The largest density (to 1%) at which every chart packs. */
function layout(plans, S) {
  let lo = 0.05, hi = MAX_DENSITY;
  let best = null;
  if (pack(chartsAt(plans, hi), S)) { const c = chartsAt(plans, hi); pack(c, S); return { D: hi, charts: c }; }
  for (let it = 0; it < 22; it++) {
    const mid = (lo + hi) / 2;
    const c = chartsAt(plans, mid);
    if (pack(c, S)) { lo = mid; best = { D: mid, charts: c }; } else hi = mid;
  }
  if (!best) throw new Error('charts do not fit even at the lowest density');
  // Packing isn't monotone in the density: round down to 1%, then step down until it packs.
  for (let D = Math.floor(best.D * 100) / 100; D > 0.04; D = Math.round((D - 0.01) * 100) / 100) {
    const charts = chartsAt(plans, D);
    if (pack(charts, S)) return { D, charts };
  }
  throw new Error('packing failed');
}

/**
 * The mesh of one LOD with atlas UVs (texel px). Vertices of a grid chart
 * piece are bake6's grid samples inside its u range (the piece borders are
 * segment lines, sampled in every LOD).
 */
function buildMesh(patches, charts, lod) {
  const { cell, maxSide, maxRound } = SUBDIV[lod];
  const pos = [], nrm = [], uv = [], edge = [], part = [], chart = [], idx = [];
  // Per patch: its charts, by side.
  const byPatch = new Map();
  charts.forEach((c, ci) => { const k = `${c.patch}:${c.side}`; if (!byPatch.has(k)) byPatch.set(k, []); byPatch.get(k).push(ci); });
  patches.forEach((pa, pi) => {
    const sides = pa.double ? [1, -1] : [1];
    if (pa.tri) {
      const [a, b, c] = pa.tri;
      const [na, nb, nc] = pa.triN;
      const lm = Math.max(len3(a, b), len3(b, c), len3(c, a));
      const n = Math.min(maxSide, Math.max(1, Math.round(lm / cell)));
      const ux = (b.x - a.x), uy = (b.y - a.y), uz = (b.z - a.z), vx = (c.x - a.x), vy = (c.y - a.y), vz = (c.z - a.z);
      const area2 = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      if (area2 < 1e-6) return;
      const ha = area2 / Math.max(1e-6, len3(b, c)), hb = area2 / Math.max(1e-6, len3(c, a)), hc = area2 / Math.max(1e-6, len3(a, b));
      for (const sgn of sides) {
        const ci = byPatch.get(`${pi}:${sgn}`)[0];
        const ch = charts[ci];
        const [A2, B2, C2] = ch.tri2;
        const rowStart = [];
        for (let j = 0; j <= n; j++) {
          rowStart.push(pos.length / 3);
          for (let i = 0; i <= n - j; i++) {
            const wb = i / n, wc = j / n, wa = 1 - wb - wc;
            pos.push(a.x * wa + b.x * wb + c.x * wc, a.y * wa + b.y * wb + c.y * wc, a.z * wa + b.z * wb + c.z * wc);
            const nx = na.x * wa + nb.x * wb + nc.x * wc, ny = na.y * wa + nb.y * wb + nc.y * wc, nz = na.z * wa + nb.z * wb + nc.z * wc;
            const l = Math.max(1e-9, Math.hypot(nx, ny, nz));
            nrm.push((nx / l) * sgn, (ny / l) * sgn, (nz / l) * sgn);
            edge.push(smoothstep(0, EDGE_FADE_PX, Math.min(wa * ha, wb * hb, wc * hc)));
            part.push(pa.part);
            chart.push(ci);
            const tx = A2[0] * wa + B2[0] * wb + C2[0] * wc, ty = A2[1] * wa + B2[1] * wb + C2[1] * wc;
            uv.push(ch.x + 1 + tx * ch.D, ch.y + ch.H - 1 - ty * ch.D);
          }
        }
        for (let j = 0; j < n; j++) {
          for (let i = 0; i < n - j; i++) {
            const k = rowStart[j] + i, up = rowStart[j + 1] + i;
            const tris = [[k, k + 1, up]];
            if (i < n - j - 1) tris.push([k + 1, up + 1, up]);
            for (const t of tris) { if (sgn > 0) idx.push(t[0], t[1], t[2]); else idx.push(t[0], t[2], t[1]); }
          }
        }
      }
      return;
    }
    // A grid patch (bake6 addGrid).
    const rows = pa.rows, cols = pa.cols;
    const lu = [], lv = [];
    for (let j = 0; j + 1 < cols; j++) {
      let l = 0;
      for (let i = 0; i < rows; i++) l = Math.max(l, len3(pa.at(j, i).p, pa.at(j + 1, i).p));
      lu.push(l);
    }
    for (let i = 0; i + 1 < rows; i++) {
      let l = 0;
      for (let j = 0; j < cols; j += Math.max(1, Math.floor((cols - 1) / 4))) l = Math.max(l, len3(pa.at(j, i).p, pa.at(j, i + 1).p));
      lv.push(l);
    }
    const us = samples(lu, cell, cols > 2 ? maxRound : maxSide);
    const vs = samples(lv, cell, maxSide);
    const NU = us.length, NV = vs.length;
    const P = [], N = [];
    for (let b = 0; b < NV; b++) for (let a = 0; a < NU; a++) { const r = pa.at(us[a], vs[b]); P.push(r.p); N.push(r.n); }
    const dist = new Float64Array(NU * NV).fill(Infinity);
    for (let b = 0; b < NV; b++) {
      let acc = 0;
      for (let a = 0; a < NU; a++) {
        if (a > 0) acc += len3(P[b * NU + a], P[b * NU + a - 1]);
        if (!pa.wrapU) dist[b * NU + a] = Math.min(dist[b * NU + a], acc);
      }
      acc = 0;
      for (let a = NU - 1; a >= 0; a--) {
        if (a < NU - 1) acc += len3(P[b * NU + a], P[b * NU + a + 1]);
        if (!pa.wrapU) dist[b * NU + a] = Math.min(dist[b * NU + a], acc);
      }
    }
    for (let a = 0; a < NU; a++) {
      let acc = 0;
      for (let b = 0; b < NV; b++) {
        if (b > 0) acc += len3(P[b * NU + a], P[(b - 1) * NU + a]);
        dist[b * NU + a] = Math.min(dist[b * NU + a], acc);
      }
      acc = 0;
      for (let b = NV - 1; b >= 0; b--) {
        if (b < NV - 1) acc += len3(P[b * NU + a], P[(b + 1) * NU + a]);
        dist[b * NU + a] = Math.min(dist[b * NU + a], acc);
      }
    }
    for (const sgn of sides) {
      for (const ci of byPatch.get(`${pi}:${sgn}`)) {
        const ch = charts[ci];
        // Texel x of u (inside this piece), texel y of v (v up the profile, drawn bottom up).
        const X = [0];
        const Dc = ch.D;
        for (let j = ch.u0; j < ch.u1; j++) X.push(X[X.length - 1] + ch.Lu[j] * Dc);
        const Y = [0];
        for (let i = 0; i < ch.Lv.length; i++) Y.push(Y[Y.length - 1] + ch.Lv[i] * Dc);
        const tx = (u) => { const j = Math.min(ch.u1 - 1, Math.max(ch.u0, Math.floor(u))); return X[j - ch.u0] + (u - j) * ch.Lu[j] * Dc; };
        const ty = (v) => { const i = Math.min(ch.Lv.length - 1, Math.max(0, Math.floor(v))); return Y[i] + (v - i) * ch.Lv[i] * Dc; };
        const colIdx = [];
        for (let a = 0; a < NU; a++) if (us[a] >= ch.u0 - 1e-9 && us[a] <= ch.u1 + 1e-9) colIdx.push(a);
        const first = pos.length / 3, nu = colIdx.length;
        for (let b = 0; b < NV; b++) {
          for (const a of colIdx) {
            const k = b * NU + a;
            pos.push(P[k].x, P[k].y, P[k].z);
            nrm.push(N[k].x * sgn, N[k].y * sgn, N[k].z * sgn);
            edge.push(smoothstep(0, EDGE_FADE_PX, dist[k]));
            part.push(pa.part);
            chart.push(ci);
            uv.push(ch.x + 1 + tx(us[a]), ch.y + ch.H - 1 - ty(vs[b]));
          }
        }
        for (let b = 0; b + 1 < NV; b++) {
          for (let q = 0; q + 1 < nu; q++) {
            const k = first + b * nu + q;
            const tris = [[k, k + 1, k + nu + 1], [k, k + nu + 1, k + nu]];
            for (const t of tris) {
              const A = P[b * NU + colIdx[q]], Bp = P[b * NU + colIdx[q + 1]], C = P[(b + 1) * NU + colIdx[q + 1]], Dp = P[(b + 1) * NU + colIdx[q]];
              const tri = t[1] === k + 1 ? [A, Bp, C] : [A, C, Dp];
              const [p0, p1, p2] = tri;
              const cx = (p1.y - p0.y) * (p2.z - p0.z) - (p1.z - p0.z) * (p2.y - p0.y);
              const cy = (p1.z - p0.z) * (p2.x - p0.x) - (p1.x - p0.x) * (p2.z - p0.z);
              const cz = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
              if (Math.hypot(cx, cy, cz) < 1e-6) continue;
              if (sgn > 0) idx.push(t[0], t[1], t[2]); else idx.push(t[0], t[2], t[1]);
            }
          }
        }
      }
    }
  });
  return {
    pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv), edge: new Float32Array(edge),
    part: new Float32Array(part), chart: new Int32Array(chart), idx: new Uint32Array(idx),
  };
}

// ---------------------------------------------------------------------------
// The bake

/** Bilinear read of an RGBA image at (x, y) px (pixel centres at +0.5) into out[0..3] (0..255). */
function bilinear(img, x, y, out) {
  const { w, h, d } = img;
  const fx = Math.min(w - 1, Math.max(0, x - 0.5)), fy = Math.min(h - 1, Math.max(0, y - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
  const ax = fx - x0, ay = fy - y0;
  const o00 = (y0 * w + x0) * 4, o10 = (y0 * w + x1) * 4, o01 = (y1 * w + x0) * 4, o11 = (y1 * w + x1) * 4;
  const w00 = (1 - ax) * (1 - ay), w10 = ax * (1 - ay), w01 = (1 - ax) * ay, w11 = ax * ay;
  for (let c = 0; c < 4; c++) out[c] = d[o00 + c] * w00 + d[o10 + c] * w10 + d[o01 + c] * w01 + d[o11 + c] * w11;
  return out;
}

/** Bilinear colour with the tribe key kept apart: out = r, g, b (keyed taps as grey v), alpha, key share. */
function colourAt(img, x, y, out) {
  const { w, h, d } = img;
  const fx = Math.min(w - 1, Math.max(0, x - 0.5)), fy = Math.min(h - 1, Math.max(0, y - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
  const ax = fx - x0, ay = fy - y0;
  const offs = [(y0 * w + x0) * 4, (y0 * w + x1) * 4, (y1 * w + x0) * 4, (y1 * w + x1) * 4];
  const ws = [(1 - ax) * (1 - ay), ax * (1 - ay), (1 - ax) * ay, ax * ay];
  let r = 0, g = 0, b = 0, a = 0, key = 0, wa = 0;
  for (let k = 0; k < 4; k++) {
    const o = offs[k], wk = ws[k], al = d[o + 3];
    a += al * wk;
    if (al < 128) continue;
    wa += wk;
    const R = d[o], G = d[o + 1], B = d[o + 2];
    if (G === 0 && B === 0 && R > 0) { r += R * wk; g += R * wk; b += R * wk; key += wk; } else { r += R * wk; g += G * wk; b += B * wk; }
  }
  if (wa > 0) { r /= wa; g /= wa; b /= wa; key /= wa; }
  out[0] = r; out[1] = g; out[2] = b; out[3] = a; out[4] = key;
  return out;
}

/** Everything one building's bake needs from part A's files. */
async function loadArt(b6) {
  const f = (k) => join(ROOT, 'public/assets', b6.textures[k]);
  const [colour, relief, bump, glow, cloth] = await Promise.all(['colour', 'relief', 'bump', 'glow', 'cloth'].map((k) => readRGBA(f(k))));
  return { colour, relief, bump, glow, cloth };
}

/** Rasterises a mesh's triangles in atlas texel space, interpolating position and normal; covered[t] = chart + 1. */
function rasterCharts(mesh, S) {
  const N = S * S;
  const P = new Float32Array(N * 3), Nn = new Float32Array(N * 3), covered = new Int32Array(N);
  const { pos, nrm, uv, idx, chart } = mesh;
  for (let t = 0; t < idx.length; t += 3) {
    const ia = idx[t], ib = idx[t + 1], ic = idx[t + 2];
    const ax = uv[ia * 2], ay = uv[ia * 2 + 1], bx = uv[ib * 2], by = uv[ib * 2 + 1], cx = uv[ic * 2], cy = uv[ic * 2 + 1];
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-12) continue;
    const inv = 1 / area;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) - 0.5)), x1 = Math.min(S - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy) - 0.5)), y1 = Math.min(S - 1, Math.ceil(Math.max(ay, by, cy)));
    const ch = chart[ia] + 1;
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) * inv;
        const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) * inv;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-5 || w1 < -1e-5 || w2 < -1e-5) continue;
        const k = y * S + x;
        covered[k] = ch;
        for (let c = 0; c < 3; c++) {
          P[k * 3 + c] = pos[ia * 3 + c] * w0 + pos[ib * 3 + c] * w1 + pos[ic * 3 + c] * w2;
          Nn[k * 3 + c] = nrm[ia * 3 + c] * w0 + nrm[ib * 3 + c] * w1 + nrm[ic * 3 + c] * w2;
        }
        const l = Math.hypot(Nn[k * 3], Nn[k * 3 + 1], Nn[k * 3 + 2]) || 1;
        Nn[k * 3] /= l; Nn[k * 3 + 1] /= l; Nn[k * 3 + 2] /= l;
      }
    }
  }
  return { P, N: Nn, covered };
}

/** One view's z-buffer of the mesh, over its crop (1 sheet px). */
function zbuffer(mesh, cam, crop) {
  const m = 8;
  const x0 = crop[0] - m, y0 = crop[1] - m, w = crop[2] - crop[0] + 2 * m, h = crop[3] - crop[1] + 2 * m;
  const r = { x0, y0, w, h, step: 1, data: new Float32Array(w * h).fill(-Infinity) };
  const tris = projectTris(mesh.pos, mesh.idx, cam);
  rasterTris(r, tris, tris.length / 9);
  return r;
}

/** Whether any painted camera sees any of a chart's sample points (faces it, in its crop, passes the depth test). */
function planSeen(pl, pa, cams, zbs, b6) {
  const pts = [];
  if (pl.kind === 'tri') {
    const [a, b, c] = pa.tri, [na, nb, nc] = pa.triN;
    for (let j = 0; j <= 8; j++) for (let i = 0; i <= 8 - j; i++) {
      const wb = i / 8, wc = j / 8, wa = 1 - wb - wc;
      pts.push([a.x * wa + b.x * wb + c.x * wc, a.y * wa + b.y * wb + c.y * wc, a.z * wa + b.z * wb + c.z * wc,
        na.x * wa + nb.x * wb + nc.x * wc, na.y * wa + nb.y * wb + nc.y * wc, na.z * wa + nb.z * wb + nc.z * wc]);
    }
  } else {
    for (let j = 0; j <= 16; j++) for (let i = 0; i <= 8; i++) {
      const r = pa.at(((pl.cols - 1) * j) / 16, ((pl.rows - 1) * i) / 8);
      pts.push([r.p.x, r.p.y, r.p.z, r.n.x, r.n.y, r.n.z]);
    }
  }
  for (const [x, y, z, nx0, ny0, nz0] of pts) {
    const nx = nx0 * pl.side, ny = ny0 * pl.side, nz = nz0 * pl.side;
    for (let k = 0; k < cams.length; k++) {
      const c = cams[k], d = camDirection(c);
      const nd = nx * d.x + ny * d.y + nz * d.z;
      if (nd <= FACING_MIN) continue;
      const [sx, sr] = projectView(x, y, z, c);
      const cr = b6.views[k].crop;
      if (sx < cr[0] || sx >= cr[2] || sr < cr[1] || sr >= cr[3]) continue;
      const r = zbs[k], dv = viewDepth(x, y, z, c);
      const tol = 3 + 1.5 * Math.min(10, Math.sqrt(Math.max(0, 1 - nd * nd)) / nd) * c.scale;
      const px = Math.floor(sx - r.x0), py = Math.floor(sr - r.y0);
      let near = -Infinity;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const qx = px + dx, qy = py + dy;
        if (qx < 0 || qy < 0 || qx >= r.w || qy >= r.h) continue;
        near = Math.max(near, r.data[qy * r.w + qx]);
      }
      if (near === -Infinity || dv >= near - tol) return true;
    }
  }
  return false;
}

/** Per view, the affine rows from proxy space to A's atlas px (projectView then sheetToAtlas). */
function viewRows(cam, vw) {
  const p = (cam.azimuthDeg * Math.PI) / 180, t = (cam.pitchDeg * Math.PI) / 180;
  const s = cam.scale, cp = Math.cos(p), sp = Math.sin(p), ct = Math.cos(t), st = Math.sin(t);
  const ox = vw.atlasRect[0] - vw.crop[0], oy = vw.atlasRect[1] - vw.crop[1];
  return {
    U: [s * cp, 0, -s * sp, cam.anchor[0] + ox],
    V: [s * sp * st, -s * ct, s * cp * st, cam.anchor[1] + oy],
  };
}

export async function bakeOne(id, opts = {}) {
  const t0 = Date.now();
  const proxy = JSON.parse(readFileSync(join(PROX, `${id}.json`), 'utf8'));
  const b6 = JSON.parse(readFileSync(join(B6DIR, `${id}.json`), 'utf8'));
  const art = await loadArt(b6);
  const cams = proxy.views;
  const S = ATLAS;
  const patches = proxyPatches(proxy);
  const plans = chartPlan(patches);
  // Charts no painted camera sees anywhere (the walls' top inside the roof) get few texels.
  const ref = subdivide(proxy, 'high');
  const zbRef = cams.map((c, k) => zbuffer(ref, c, b6.views[k].crop));
  for (const pl of plans) pl.f = planSeen(pl, patches[pl.patch], cams, zbRef, b6) ? 1 : HIDDEN_DENSITY;
  const { D, charts } = layout(plans, S);
  const high = buildMesh(patches, charts, 'high');
  const low = buildMesh(patches, charts, 'low');
  // The mesh must be bake6's (tools/proxy6.mjs): the same triangles (the vertices are cut at chart pieces).
  const sameTris = ref.idx.length === high.idx.length;
  // Building size (for the band and seam search): the wider of x and z.
  let bx0 = Infinity, bx1 = -Infinity, bz0 = Infinity, bz1 = -Infinity, by1 = 0;
  for (let i = 0; i < high.pos.length; i += 3) {
    bx0 = Math.min(bx0, high.pos[i]); bx1 = Math.max(bx1, high.pos[i]);
    bz0 = Math.min(bz0, high.pos[i + 2]); bz1 = Math.max(bz1, high.pos[i + 2]);
    by1 = Math.max(by1, high.pos[i + 1]);
  }
  const width = Math.max(bx1 - bx0, bz1 - bz0);
  const bandHalf = Math.max(1.5, (BAND * width * D) / 2);
  const search = Math.max(2, Math.round(SEAM_SEARCH * width * D));

  const N = S * S;
  const { P, N: NR, covered } = rasterCharts(high, S);
  const dirs = cams.map((c) => camDirection(c));
  const rows = cams.map((c, k) => viewRows(c, b6.views[k]));
  // Check the rows against projection.ts viewUv (the exact 11e orthographic UV).
  cams.forEach((c, k) => {
    for (const [x, y, z] of [[0, 0, 0], [100, 200, -50]]) {
      const [u, v] = viewUv(x, y, z, c, b6.views[k], b6.atlas.w, b6.atlas.h);
      const ax = rows[k].U[0] * x + rows[k].U[1] * y + rows[k].U[2] * z + rows[k].U[3];
      const ay = rows[k].V[0] * x + rows[k].V[1] * y + rows[k].V[2] * z + rows[k].V[3];
      if (Math.abs(u * b6.atlas.w - ax) > 1e-6 || Math.abs((1 - v) * b6.atlas.h - ay) > 1e-6) throw new Error(`${id}: view rows disagree with viewUv`);
    }
  });
  const zb = cams.map((c, k) => zbuffer(high, c, b6.views[k].crop));

  // --- Per texel: which views see it, and how squarely.
  const score = new Float32Array(N * VIEWS).fill(-1);
  const feat = new Uint8Array(N); // bit k: view k paints glow or cloth here
  const tmp = new Float64Array(5), tmp4 = new Float64Array(4);
  const texels = [];
  for (let t = 0; t < N; t++) if (covered[t]) texels.push(t);
  for (const t of texels) {
    const x = P[t * 3], y = P[t * 3 + 1], z = P[t * 3 + 2];
    const nx = NR[t * 3], ny = NR[t * 3 + 1], nz = NR[t * 3 + 2];
    for (let k = 0; k < VIEWS; k++) {
      const d = dirs[k];
      const nd = nx * d.x + ny * d.y + nz * d.z;
      if (nd <= FACING_MIN) continue;
      const c = cams[k];
      const [sx, sr] = projectView(x, y, z, c);
      const cr = b6.views[k].crop;
      if (sx < cr[0] || sx >= cr[2] || sr < cr[1] || sr >= cr[3]) continue;
      // Depth test (as bake6, but the nearest of the 3 × 3 px: an occluder's edge hides).
      const r = zb[k];
      const dv = viewDepth(x, y, z, c);
      const tol = 3 + 1.5 * Math.min(10, Math.sqrt(Math.max(0, 1 - nd * nd)) / nd) * c.scale;
      const px = Math.floor(sx - r.x0), py = Math.floor(sr - r.y0);
      let near = -Infinity;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const qx = px + dx, qy = py + dy;
          if (qx < 0 || qy < 0 || qx >= r.w || qy >= r.h) continue;
          const b = r.data[qy * r.w + qx];
          if (b > near) near = b;
        }
      }
      if (near > -Infinity && dv < near - tol) continue;
      const R = rows[k];
      const ax = R.U[0] * x + R.U[1] * y + R.U[2] * z + R.U[3], ay = R.V[0] * x + R.V[1] * y + R.V[2] * z + R.V[3];
      colourAt(art.colour, ax, ay, tmp);
      if (tmp[3] < 128) continue; // the painting has nothing here (the shape spills past the outline)
      score[t * VIEWS + k] = nd * (k === 1 || k === 3 ? CORNER : 1);
      bilinear(art.glow, ax, ay, tmp4);
      const g = Math.max(tmp4[0], tmp4[1], tmp4[2]);
      bilinear(art.cloth, ax, ay, tmp4);
      if (g > GLOW_T || tmp4[0] > CLOTH_T) feat[t] |= 1 << k;
    }
  }
  const valid = (t, k) => score[t * VIEWS + k] > 0;

  // --- The best view per texel.
  const label = new Int8Array(N).fill(-1);
  for (const t of texels) {
    let best = -1, bs = 0;
    for (let k = 0; k < VIEWS; k++) { const s = score[t * VIEWS + k]; if (s > bs) { bs = s; best = k; } }
    label[t] = best;
  }

  // --- Keep-together areas: connected feature texels (4-neighbours, one chart), one view each.
  const area = new Int32Array(N).fill(-1);
  const areas = [];
  const queue = new Int32Array(N);
  for (const t0 of texels) {
    if (!feat[t0] || area[t0] >= 0 || label[t0] < 0) continue;
    const ch = covered[t0];
    let qh = 0, qt = 0;
    queue[qt++] = t0;
    area[t0] = areas.length;
    const members = [];
    while (qh < qt) {
      const t = queue[qh++];
      members.push(t);
      const x = t % S, y = (t / S) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const qx = x + dx, qy = y + dy;
        if (qx < 0 || qy < 0 || qx >= S || qy >= S) continue;
        const q = qy * S + qx;
        if (covered[q] !== ch || area[q] >= 0 || !feat[q] || label[q] < 0) continue;
        area[q] = areas.length;
        queue[qt++] = q;
      }
    }
    // Its view: the one that sees the area best, summed over it (and paints the feature).
    const sum = [0, 0, 0, 0];
    for (const t of members) for (let k = 0; k < VIEWS; k++) if (valid(t, k)) sum[k] += score[t * VIEWS + k] * ((feat[t] >> k) & 1 ? 1 : 0.5);
    let v = 0;
    for (let k = 1; k < VIEWS; k++) if (sum[k] > sum[v]) v = k;
    let n = 0, cx = 0, cy = 0, cz = 0, x0 = S, y0 = S, x1 = 0, y1 = 0, dropped = 0;
    for (const t of members) {
      if (!valid(t, v)) { area[t] = -2; dropped++; continue; } // this view can't paint it: left to its own view (outside the area)
      label[t] = v;
      n++; cx += P[t * 3]; cy += P[t * 3 + 1]; cz += P[t * 3 + 2];
      const x = t % S, y = (t / S) | 0;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    areas.push({ view: v, texels: n, dropped, chart: ch - 1, rect: [x0, y0, x1 + 1, y1 + 1], pos: n ? [r3(cx / n, 1), r3(cy / n, 1), r3(cz / n, 1)] : null });
  }
  // Small areas don't count (specks of glow-coloured paint).
  const keepOf = new Int32Array(areas.length).fill(-1);
  const keep = [];
  areas.forEach((a, i) => { if (a.texels >= KEEP_MIN) { keepOf[i] = keep.length; keep.push(a); } });
  for (const t of texels) area[t] = area[t] >= 0 ? keepOf[area[t]] : -1;
  const locked = (t) => area[t] >= 0;

  // --- Seams move to where the two paintings agree (row by row, a few rows' difference together).
  const colCache = new Int32Array(N * VIEWS).fill(-1);
  const colOf = (t, k) => {
    let c = colCache[t * VIEWS + k];
    if (c >= 0) return c;
    const x = P[t * 3], y = P[t * 3 + 1], z = P[t * 3 + 2], R = rows[k];
    colourAt(art.colour, R.U[0] * x + R.U[1] * y + R.U[2] * z + R.U[3], R.V[0] * x + R.V[1] * y + R.V[2] * z + R.V[3], tmp);
    c = (Math.round(tmp[0]) << 16) | (Math.round(tmp[1]) << 8) | Math.round(tmp[2]);
    colCache[t * VIEWS + k] = c;
    return c;
  };
  const diff = (t, a, b) => {
    const p = colOf(t, a), q = colOf(t, b);
    return Math.abs((p >> 16) - (q >> 16)) + Math.abs(((p >> 8) & 255) - ((q >> 8) & 255)) + Math.abs((p & 255) - (q & 255));
  };
  let moved = 0;
  for (const ch of charts) {
    const ci = charts.indexOf(ch) + 1;
    for (let y = ch.y; y < ch.y + ch.H; y++) {
      for (let x = ch.x + 1; x < ch.x + ch.W; x++) {
        const tl = y * S + x - 1, tr = y * S + x;
        if (covered[tl] !== ci || covered[tr] !== ci) continue;
        const a = label[tl], b = label[tr];
        if (a < 0 || b < 0 || a === b || locked(tl) || locked(tr)) continue;
        // Candidate boundaries c (texels < c take a, >= c take b).
        let bestC = x, bestCost = Infinity;
        for (let c = x - search; c <= x + search; c++) {
          if (c <= ch.x || c >= ch.x + ch.W) continue;
          let ok = true;
          for (let q = Math.min(c, x); q < Math.max(c, x) && ok; q++) {
            const tq = y * S + q;
            if (covered[tq] !== ci || locked(tq)) ok = false;
            else if (c < x ? !valid(tq, b) : !valid(tq, a)) ok = false;
          }
          if (!ok) continue;
          let cost = 0, n = 0;
          for (let yy = Math.max(ch.y, y - SEAM_ROWS); yy <= Math.min(ch.y + ch.H - 1, y + SEAM_ROWS); yy++) {
            for (const xx of [c - 1, c]) {
              const tq = yy * S + xx;
              if (covered[tq] !== ci || !valid(tq, a) || !valid(tq, b)) continue;
              cost += diff(tq, a, b); n++;
            }
          }
          if (!n) continue;
          cost = cost / n + Math.abs(c - x) * 0.5; // a little pull towards the tie line
          if (cost < bestCost - 1e-9) { bestCost = cost; bestC = c; }
        }
        if (bestC !== x) {
          moved++;
          if (bestC < x) for (let q = bestC; q < x; q++) label[y * S + q] = b;
          else for (let q = x; q < bestC; q++) label[y * S + q] = a;
        }
        x = Math.max(x, bestC);
      }
    }
  }

  // --- The blend band across each seam (rows, then columns; the wider blend wins). Not inside keep-together areas.
  const viewB = new Int8Array(N).fill(-1), wB = new Float32Array(N);
  const hb = Math.ceil(bandHalf);
  for (const t of texels) {
    const a = label[t];
    if (a < 0 || locked(t)) continue;
    const x = t % S, y = (t / S) | 0, ci = covered[t];
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      for (const sg of [1, -1]) {
        for (let s = 1; s <= hb; s++) {
          const qx = x + dx * s * sg, qy = y + dy * s * sg;
          if (qx < 0 || qy < 0 || qx >= S || qy >= S) break;
          const q = qy * S + qx;
          if (covered[q] !== ci) break;
          const b = label[q];
          if (b < 0) break;
          if (b === a) continue;
          if (!valid(t, b)) break;
          const w = 0.5 * (1 - smoothstep(0, bandHalf, s - 0.5));
          if (w > wB[t]) { wB[t] = w; viewB[t] = b; }
          break;
        }
      }
    }
  }

  // --- Sample every map from the chosen views.
  const colour = new Float32Array(N * 4); // r g b (0..255), tribe key share
  const maps = new Float32Array(N * 4); // bump, cloth, warm, cyan
  const relief = new Float32Array(N).fill(0);
  const painted = new Uint8Array(N);
  const sampleView = (t, k, oc, om) => {
    const x = P[t * 3], y = P[t * 3 + 1], z = P[t * 3 + 2], R = rows[k];
    const ax = R.U[0] * x + R.U[1] * y + R.U[2] * z + R.U[3], ay = R.V[0] * x + R.V[1] * y + R.V[2] * z + R.V[3];
    colourAt(art.colour, ax, ay, tmp);
    oc[0] = tmp[0]; oc[1] = tmp[1]; oc[2] = tmp[2]; oc[3] = tmp[4];
    bilinear(art.bump, ax, ay, tmp4); om[0] = tmp4[0];
    bilinear(art.cloth, ax, ay, tmp4); om[1] = tmp4[0];
    bilinear(art.glow, ax, ay, tmp4);
    // A's glow is either warm (255, 138, 48) or spirit cyan (56, 236, 214), scaled (as 11e's loader).
    if (tmp4[1] > tmp4[0]) { om[2] = 0; om[3] = Math.min(255, (tmp4[1] * 255) / 236); } else { om[2] = tmp4[0]; om[3] = 0; }
    bilinear(art.relief, ax, ay, tmp4); om[4] = (tmp4[0] - 128) / 127;
  };
  const ca = new Float64Array(4), ma = new Float64Array(5), cb = new Float64Array(4), mb = new Float64Array(5);
  for (const t of texels) {
    const a = label[t];
    if (a < 0) continue;
    sampleView(t, a, ca, ma);
    let w = 0;
    if (viewB[t] >= 0 && wB[t] > 0) { w = wB[t]; sampleView(t, viewB[t], cb, mb); }
    for (let c = 0; c < 4; c++) {
      colour[t * 4 + c] = ca[c] * (1 - w) + (w ? cb[c] * w : 0);
      maps[t * 4 + c] = ma[c] * (1 - w) + (w ? mb[c] * w : 0);
    }
    relief[t] = ma[4] * (1 - w) + (w ? mb[4] * w : 0);
    painted[t] = 1;
  }

  // --- Charts no view paints at all (undersides): the view each texel faces most, through the shape.
  const chartPainted = new Uint8Array(charts.length + 1);
  for (const t of texels) if (painted[t]) chartPainted[covered[t]] = 1;
  let fallbackTexels = 0;
  for (const t of texels) {
    if (painted[t] || chartPainted[covered[t]]) continue;
    const nx = NR[t * 3], ny = NR[t * 3 + 1], nz = NR[t * 3 + 2];
    let best = 0, bs = -Infinity;
    for (let k = 0; k < VIEWS; k++) { const s = nx * dirs[k].x + ny * dirs[k].y + nz * dirs[k].z; if (s > bs) { bs = s; best = k; } }
    sampleView(t, best, ca, ma);
    const x = P[t * 3], y = P[t * 3 + 1], z = P[t * 3 + 2], R = rows[best];
    colourAt(art.colour, R.U[0] * x + R.U[1] * y + R.U[2] * z + R.U[3], R.V[0] * x + R.V[1] * y + R.V[2] * z + R.V[3], tmp);
    if (tmp[3] < 128) continue;
    // Undersides are in shade: a little darker, no glow.
    for (let c = 0; c < 3; c++) colour[t * 4 + c] = ca[c] * 0.7;
    colour[t * 4 + 3] = ca[3];
    maps[t * 4] = ma[0]; maps[t * 4 + 1] = 0; maps[t * 4 + 2] = 0; maps[t * 4 + 3] = 0;
    relief[t] = 0;
    painted[t] = 2;
    fallbackTexels++;
  }

  // --- Gap fill: grow from painted texels inside each chart's padded rect, then blur what grew.
  const owner = new Int32Array(N);
  charts.forEach((ch, i) => {
    for (let y = Math.max(0, ch.y - PAD); y < Math.min(S, ch.y + ch.H + PAD); y++) {
      for (let x = Math.max(0, ch.x - PAD); x < Math.min(S, ch.x + ch.W + PAD); x++) owner[y * S + x] = i + 1;
    }
  });
  const from = new Int32Array(N).fill(-1);
  let qh = 0, qt = 0;
  for (let t = 0; t < N; t++) if (painted[t]) { from[t] = t; queue[qt++] = t; }
  const grow = (sameOwner) => {
    while (qh < qt) {
      const t = queue[qh++];
      const x = t % S, y = (t / S) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const qx = x + dx, qy = y + dy;
        if (qx < 0 || qy < 0 || qx >= S || qy >= S) continue;
        const q = qy * S + qx;
        if (from[q] >= 0) continue;
        if (sameOwner && owner[q] !== owner[t]) continue;
        from[q] = from[t];
        queue[qt++] = q;
      }
    }
  };
  grow(true);
  let unpaintedInCharts = 0;
  for (const t of texels) if (!painted[t]) unpaintedInCharts++;
  // Charts with nothing at all (no view, no fallback): from the neighbours in the atlas.
  qh = 0; qt = 0;
  for (let t = 0; t < N; t++) if (from[t] >= 0) queue[qt++] = t;
  grow(false);
  const grown = new Uint8Array(N);
  for (let t = 0; t < N; t++) {
    if (painted[t]) continue;
    const s = from[t];
    if (s < 0) continue;
    grown[t] = 1;
    for (let c = 0; c < 4; c++) { colour[t * 4 + c] = colour[s * 4 + c]; maps[t * 4 + c] = maps[s * 4 + c]; }
    maps[t * 4 + 2] = 0; maps[t * 4 + 3] = 0; // no glow grown into gaps
    maps[t * 4 + 1] = 0; // nor cloth
    relief[t] = 0;
  }
  // A light blur over the grown texels (two 3 × 3 passes, inside the chart).
  for (let pass = 0; pass < 2; pass++) {
    const src = colour.slice();
    for (let t = 0; t < N; t++) {
      if (!grown[t]) continue;
      const x = t % S, y = (t / S) | 0;
      let n = 0;
      const acc = [0, 0, 0, 0];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const qx = x + dx, qy = y + dy;
          if (qx < 0 || qy < 0 || qx >= S || qy >= S) continue;
          const q = qy * S + qx;
          if (owner[q] !== owner[t]) continue;
          for (let c = 0; c < 4; c++) acc[c] += src[q * 4 + c];
          n++;
        }
      }
      for (let c = 0; c < 4; c++) colour[t * 4 + c] = acc[c] / n;
    }
  }

  // --- The textures.
  const colRGBA = new Uint8Array(N * 4), mapRGBA = new Uint8Array(N * 4), lab = new Uint8Array(N * 3);
  for (let t = 0; t < N; t++) {
    for (let c = 0; c < 3; c++) colRGBA[t * 4 + c] = Math.max(0, Math.min(255, Math.round(colour[t * 4 + c])));
    colRGBA[t * 4 + 3] = Math.max(0, Math.min(255, Math.round(colour[t * 4 + 3] * 255)));
    for (let c = 0; c < 4; c++) mapRGBA[t * 4 + c] = Math.max(0, Math.min(255, Math.round(maps[t * 4 + c])));
    // Never pure black (it would read as empty), even after lossy WebP: a texel with every channel under DARK_FLOOR is lifted to it.
    if (Math.max(colRGBA[t * 4], colRGBA[t * 4 + 1], colRGBA[t * 4 + 2]) < DARK_FLOOR) { for (let c = 0; c < 3; c++) colRGBA[t * 4 + c] = Math.max(colRGBA[t * 4 + c], DARK_FLOOR); }
    lab[t * 3] = covered[t] && painted[t] === 1 ? label[t] + 1 : 0;
    lab[t * 3 + 1] = area[t] >= 0 ? (area[t] % 255) + 1 : 0;
    lab[t * 3 + 2] = owner[t] ? owner[t] % 256 : 0;
  }
  // The Low copy: 2 × 2 boxes (the key share and colour averaged apart; no premultiplied alpha).
  const half = (src) => {
    const L = S / 2, out = new Uint8Array(L * L * 4);
    for (let y = 0; y < L; y++) {
      for (let x = 0; x < L; x++) {
        for (let c = 0; c < 4; c++) {
          const s = src[((2 * y) * S + 2 * x) * 4 + c] + src[((2 * y) * S + 2 * x + 1) * 4 + c] + src[((2 * y + 1) * S + 2 * x) * 4 + c] + src[((2 * y + 1) * S + 2 * x + 1) * 4 + c];
          out[(y * L + x) * 4 + c] = (s + 2) >> 2;
        }
      }
    }
    return out;
  };

  // --- Seams: in-chart boundaries between views (texel pairs), grouped into connected runs.
  const seamT = new Uint8Array(N);
  let seamTexels = 0;
  for (const t of texels) {
    if (painted[t] !== 1) continue;
    const x = t % S, y = (t / S) | 0;
    for (const q of [x + 1 < S ? t + 1 : -1, y + 1 < S ? t + S : -1]) {
      if (q < 0 || covered[q] !== covered[t] || painted[q] !== 1) continue;
      if (label[q] !== label[t]) { seamT[t] = 1; seamT[q] = 1; }
    }
  }
  const seams = [];
  const seen = new Uint8Array(N);
  for (const t0 of texels) {
    if (!seamT[t0] || seen[t0]) continue;
    let h = 0, tl = 0;
    queue[tl++] = t0; seen[t0] = 1;
    const mem = [];
    const vs = new Set();
    while (h < tl) {
      const t = queue[h++];
      mem.push(t);
      vs.add(label[t]);
      const x = t % S, y = (t / S) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const qx = x + dx, qy = y + dy;
          if (qx < 0 || qy < 0 || qx >= S || qy >= S) continue;
          const q = qy * S + qx;
          if (!seamT[q] || seen[q] || covered[q] !== covered[t0]) continue;
          seen[q] = 1; queue[tl++] = q;
        }
      }
    }
    seamTexels += mem.length;
    if (mem.length < 6) continue;
    let cx = 0, cy = 0, cz = 0, x0 = S, y0 = S, x1 = 0, y1 = 0;
    for (const t of mem) {
      cx += P[t * 3]; cy += P[t * 3 + 1]; cz += P[t * 3 + 2];
      const x = t % S, y = (t / S) | 0;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    const n = mem.length;
    const ch = charts[covered[t0] - 1];
    seams.push({
      chart: covered[t0] - 1, part: proxy.parts[ch.part]?.name ?? String(ch.part), views: [...vs].sort(),
      rect: [x0, y0, x1 + 1, y1 + 1], texels: n, pos: [r3(cx / n, 1), r3(cy / n, 1), r3(cz / n, 1)],
    });
  }

  // --- Per vertex: the relief there; sway for pennant quads.
  const reliefAt = (u, v) => {
    const fx = Math.min(S - 1, Math.max(0, u - 0.5)), fy = Math.min(S - 1, Math.max(0, v - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(S - 1, x0 + 1), y1 = Math.min(S - 1, y0 + 1);
    const ax = fx - x0, ay = fy - y0;
    return (relief[y0 * S + x0] * (1 - ax) + relief[y0 * S + x1] * ax) * (1 - ay) + (relief[y1 * S + x0] * (1 - ax) + relief[y1 * S + x1] * ax) * ay;
  };
  const binOf = (m) => {
    const nv = m.pos.length / 3;
    const buf = new ArrayBuffer(16 + nv * 12 * 4 + m.idx.length * 4);
    const dv = new DataView(buf);
    dv.setUint32(0, nv, true); dv.setUint32(4, m.idx.length, true); dv.setUint32(8, 12, true); dv.setUint32(12, 1, true);
    let o = 16;
    for (let i = 0; i < nv; i++) {
      const u = m.uv[i * 2], v = m.uv[i * 2 + 1];
      const vals = [
        m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2], m.nrm[i * 3], m.nrm[i * 3 + 1], m.nrm[i * 3 + 2],
        u / S, v / S, m.edge[i], m.part[i], m.edge[i] > 0 ? reliefAt(u, v) : 0, swayOf(proxy, m, i),
      ];
      for (const q of vals) { dv.setFloat32(o, q, true); o += 4; }
    }
    for (let i = 0; i < m.idx.length; i++) { dv.setUint32(o, m.idx[i], true); o += 4; }
    return new Uint8Array(buf);
  };

  // --- The colour match from each painted camera (unlit, the bake against the painting).
  const near = new Uint8Array(N); // within 3 texels of a seam or a chart's border
  for (let t = 0; t < N; t++) {
    if (!covered[t]) continue;
    const x = t % S, y = (t / S) | 0;
    let hit = false;
    for (let dy = -3; dy <= 3 && !hit; dy++) {
      for (let dx = -3; dx <= 3 && !hit; dx++) {
        const qx = x + dx, qy = y + dy;
        if (qx < 0 || qy < 0 || qx >= S || qy >= S) { hit = true; continue; }
        const q = qy * S + qx;
        if (seamT[q] || covered[q] !== covered[t]) hit = true;
      }
    }
    near[t] = hit ? 1 : 0;
  }
  const dbgs = cams.map(() => (opts.debugMatch ? [] : null));
  const match = cams.map((c, k) => ({ view: ['front', 'right', 'back', 'left'][k], ...colourMatch(high, c, b6.views[k], art.colour, colRGBA, S, near, label, k, dbgs[k]) }));
  if (opts.debugMatch) await opts.debugMatch(dbgs, art, b6);

  // --- Stability sample points: smooth, painted, well inside their charts, spread over the atlas.
  const samplesOut = pickSamples({ texels, painted, covered, colRGBA, near, P, NR, S, label, area });

  if (!opts.dry) {
    mkdirSync(OUT, { recursive: true });
    await writeWebP(join(OUT, `${id}.webp`), colRGBA, S, S);
    await writeWebP(join(OUT, `${id}_maps.webp`), mapRGBA, S, S, { lossless: true });
    await writeWebP(join(OUT, `${id}.low.webp`), half(colRGBA), S / 2, S / 2);
    await writeWebP(join(OUT, `${id}_maps.low.webp`), half(mapRGBA), S / 2, S / 2, { lossless: true });
    await writeWebP(join(OUT, `${id}_label.webp`), lab, S, S, { channels: 3, lossless: true });
    writeFileSync(join(OUT, `${id}.high.bin`), binOf(high));
    writeFileSync(join(OUT, `${id}.low.bin`), binOf(low));
  }
  const perView = [0, 0, 0, 0];
  let paintedN = 0;
  for (const t of texels) if (painted[t] === 1) { perView[label[t]]++; paintedN++; }
  const info = {
    id, version: 1,
    atlas: { size: S, low: ATLAS_LOW, pad: PAD, texelsPerUnit: D },
    textures: {
      colour: `baked6/${id}.webp`, maps: `baked6/${id}_maps.webp`, colourLow: `baked6/${id}.low.webp`, mapsLow: `baked6/${id}_maps.low.webp`,
    },
    debug: `baked6/${id}.debug.json`,
    meshes: { high: `baked6/${id}.high.bin`, low: `baked6/${id}.low.bin` },
    bin: { header: ['u32 vertexCount', 'u32 indexCount', 'u32 stride=12', 'u32 version=1'], vertex: ['px', 'py', 'pz', 'nx', 'ny', 'nz', 'u', 'v', 'edge', 'part', 'relief', 'sway'], index: 'u32' },
    width: r3(width, 1), height: r3(by1, 1), band: r3(bandHalf * 2 / D, 1), seamSearch: r3(search / D, 1),
    stats: {
      texels: texels.length, painted: paintedN, fallback: fallbackTexels, filled: unpaintedInCharts,
      perView: perView.map((n) => r3(n / Math.max(1, paintedN), 4)), seamsMoved: moved, seamTexels, meshMatchesBake6: sameTris,
      vertices: { high: high.pos.length / 3, low: low.pos.length / 3 }, triangles: { high: high.idx.length / 3, low: low.idx.length / 3 },
    },
    match,
    charts: charts.map((c) => ({
      part: c.part, name: proxy.parts[c.part]?.name ?? null, patch: c.patch, side: c.side, kind: c.kind,
      rect: [c.x, c.y, c.x + c.W, c.y + c.H], ...(c.kind === 'grid' ? { u: [c.u0, c.u1] } : {}),
    })),
    seams,
    keep,
    samples: samplesOut,
    ms: Date.now() - t0,
  };
  if (!opts.dry) {
    // The game reads <id>.json only; the rest (and the label image) is for tests and ?debug=shapes6.
    const GAME = ['id', 'version', 'atlas', 'textures', 'meshes', 'bin', 'width', 'height', 'band', 'seamSearch', 'debug'];
    const game = Object.fromEntries(GAME.map((k) => [k, info[k]]));
    const debug = { id, label: `baked6/${id}_label.webp`, ...Object.fromEntries(Object.entries(info).filter(([k]) => !GAME.includes(k) && k !== 'ms')) };
    writeFileSync(join(OUT, `${id}.json`), JSON.stringify(game, null, 1) + '\n');
    writeFileSync(join(OUT, `${id}.debug.json`), JSON.stringify(debug) + '\n');
  }
  return info;
}

/** A pennant quad's sway (P's `swayEdge` on the part: the fixed edge, quad corners [i, i+1] or a number i): 0 at that edge, 1 at the far side. */
function swayOf(proxy, m, i) {
  const pt = proxy.parts[m.part[i]];
  const se = pt?.swayEdge;
  if (se === undefined || !pt.quad) return 0;
  const q = pt.quad;
  const i0 = Array.isArray(se) ? se[0] : se, i1 = Array.isArray(se) ? se[1] : (se + 1) % q.length;
  const a = q[i0], b = q[i1];
  if (!a || !b) return 0;
  const px = m.pos[i * 3], py = m.pos[i * 3 + 1], pz = m.pos[i * 3 + 2];
  const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2], el = Math.hypot(ex, ey, ez) || 1;
  const dist = (x, y, z) => {
    const wx = x - a[0], wy = y - a[1], wz = z - a[2];
    const along = (wx * ex + wy * ey + wz * ez) / el;
    return Math.hypot(wx - (along * ex) / el, wy - (along * ey) / el, wz - (along * ez) / el);
  };
  let far = 1e-6;
  for (const c of q) far = Math.max(far, dist(c[0], c[1], c[2]));
  return Math.min(1, dist(px, py, pz) / far);
}

/**
 * The bake seen from painted view `cam` against the painting: rasterises the
 * mesh at 1 sheet px over the view's crop (nearest surface), reads the baked
 * colour at the interpolated UV (nearest texel, tribe key as grey) and
 * compares it with the painting (keyed pixels as grey too). A painting pixel
 * is off if nothing is drawn there or the sum of |ΔRGB| is over DIFF_RGB.
 */
function colourMatch(mesh, cam, vw, img, baked, S, near, lab, viewIndex, dbg = null) {
  const [x0, y0, x1, y1] = vw.crop;
  const w = x1 - x0, h = y1 - y0;
  const depth = new Float32Array(w * h).fill(-Infinity), U = new Float32Array(w * h), V = new Float32Array(w * h);
  const { pos, uv, idx } = mesh;
  const nv = pos.length / 3;
  const sx = new Float32Array(nv), sy = new Float32Array(nv), sd = new Float32Array(nv);
  for (let i = 0; i < nv; i++) {
    const [a, b] = projectView(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], cam);
    sx[i] = a - x0; sy[i] = b - y0; sd[i] = viewDepth(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], cam);
  }
  const d = camDirection(cam);
  for (let t = 0; t < idx.length; t += 3) {
    const ia = idx[t], ib = idx[t + 1], ic = idx[t + 2];
    const ax = sx[ia], ay = sy[ia], bx = sx[ib], by = sy[ib], cx = sx[ic], cy = sy[ic];
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-9) continue;
    // Back faces don't draw (the game draws front faces).
    const nx = mesh.nrm[ia * 3] + mesh.nrm[ib * 3] + mesh.nrm[ic * 3], ny = mesh.nrm[ia * 3 + 1] + mesh.nrm[ib * 3 + 1] + mesh.nrm[ic * 3 + 1], nz = mesh.nrm[ia * 3 + 2] + mesh.nrm[ib * 3 + 2] + mesh.nrm[ic * 3 + 2];
    if (nx * d.x + ny * d.y + nz * d.z <= 0) continue;
    const inv = 1 / area;
    const xa = Math.max(0, Math.floor(Math.min(ax, bx, cx))), xb = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)));
    const ya = Math.max(0, Math.floor(Math.min(ay, by, cy))), yb = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = ya; y <= yb; y++) {
      const py = y + 0.5;
      for (let x = xa; x <= xb; x++) {
        const px = x + 0.5;
        const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) * inv;
        const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) * inv;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const dd = w0 * sd[ia] + w1 * sd[ib] + w2 * sd[ic];
        const k = y * w + x;
        if (dd <= depth[k]) continue;
        depth[k] = dd;
        U[k] = w0 * uv[ia * 2] + w1 * uv[ib * 2] + w2 * uv[ic * 2];
        V[k] = w0 * uv[ia * 2 + 1] + w1 * uv[ib * 2 + 1] + w2 * uv[ic * 2 + 1];
      }
    }
  }
  // The painting and the render, side by side (keyed pixels as grey in both).
  const pic = new Float32Array(w * h * 3), pm = new Uint8Array(w * h), ren = new Float32Array(w * h * 3), rm = new Uint8Array(w * h), tex = new Int32Array(w * h).fill(-1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      const o = ((vw.atlasRect[1] + y) * img.w + vw.atlasRect[0] + x) * 4;
      if (img.d[o + 3] >= 128) {
        let R = img.d[o], G = img.d[o + 1], B = img.d[o + 2];
        if (G === 0 && B === 0 && R > 0) { G = R; B = R; }
        pic[k * 3] = R; pic[k * 3 + 1] = G; pic[k * 3 + 2] = B; pm[k] = 1;
      }
      if (depth[k] > -Infinity) {
        const tx = Math.min(S - 1, Math.max(0, Math.floor(U[k]))), ty = Math.min(S - 1, Math.max(0, Math.floor(V[k])));
        const t = ty * S + tx;
        ren[k * 3] = baked[t * 4]; ren[k * 3 + 1] = baked[t * 4 + 1]; ren[k * 3 + 2] = baked[t * 4 + 2]; rm[k] = 1; tex[k] = t;
      }
    }
  }
  // The look: both blurred over 5 × 5 px (fine painted detail such as thatch, which the four
  // paintings place differently, averages out; a wrong colour, a missing banner or emblem doesn't).
  const box = (src, m) => {
    const out = new Float32Array(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0, n = 0;
        for (let dy = -2; dy <= 2; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -2; dx <= 2; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            const q = yy * w + xx;
            if (!m[q]) continue;
            r += src[q * 3]; g += src[q * 3 + 1]; b += src[q * 3 + 2]; n++;
          }
        }
        const k = y * w + x;
        if (n) { out[k * 3] = r / n; out[k * 3 + 1] = g / n; out[k * 3 + 2] = b / n; }
      }
    }
    return out;
  };
  const picB = box(pic, pm), renB = box(ren, rm);
  let n = 0, bad = 0, look = 0, missing = 0, atSeam = 0, other = 0, own = 0, ownOff = 0, ownOffFree = 0;
  for (let k = 0; k < w * h; k++) {
    if (!pm[k]) continue;
    n++;
    if (!rm[k]) { bad++; look++; missing++; continue; }
    const t = tex[k];
    const mine = lab[t] === viewIndex;
    if (mine) own++; else other++;
    const e = Math.abs(ren[k * 3] - pic[k * 3]) + Math.abs(ren[k * 3 + 1] - pic[k * 3 + 1]) + Math.abs(ren[k * 3 + 2] - pic[k * 3 + 2]);
    if (e > DIFF_RGB) bad++;
    const eb = Math.abs(renB[k * 3] - picB[k * 3]) + Math.abs(renB[k * 3 + 1] - picB[k * 3 + 1]) + Math.abs(renB[k * 3 + 2] - picB[k * 3 + 2]);
    if (eb > DIFF_RGB) { look++; if (near[t]) atSeam++; if (mine) { ownOff++; if (!near[t]) ownOffFree++; } }
    if (dbg) dbg.push([k % w, (k / w) | 0, ren[k * 3], ren[k * 3 + 1], ren[k * 3 + 2], eb > DIFF_RGB, lab[t]]);
  }
  if (dbg) dbg.size = [w, h];
  const f = (q) => r3(q / Math.max(1, n), 4);
  return { pixels: n, off: f(look), offStrict: f(bad), missing: f(missing), offAtSeams: f(atSeam), otherView: f(other),
    // Of the pixels whose texels took this view: off at all, and off away from any seam's band.
    ownOff: r3(ownOff / Math.max(1, own), 4), ownOffAwayFromSeams: r3(ownOffFree / Math.max(1, own), 4) };
}

/** Up to SAMPLES texels for the stability test: painted, not keyed, smooth round about, away from seams and chart borders. */
function pickSamples({ texels, painted, covered, colRGBA, near, P, NR, S, area }) {
  const cand = [];
  for (const t of texels) {
    if (painted[t] !== 1 || near[t] || area[t] >= 0 || colRGBA[t * 4 + 3] > 0) continue;
    const x = t % S, y = (t / S) | 0;
    if (x < 6 || y < 6 || x >= S - 6 || y >= S - 6) continue;
    // Smooth: every texel in the 9 × 9 round it is in the chart, painted, and within 18 (sum of |ΔRGB|) of it.
    let ok = true;
    for (let dy = -4; dy <= 4 && ok; dy += 2) {
      for (let dx = -4; dx <= 4 && ok; dx += 2) {
        const q = (y + dy) * S + x + dx;
        if (covered[q] !== covered[t] || painted[q] !== 1) { ok = false; break; }
        const e = Math.abs(colRGBA[q * 4] - colRGBA[t * 4]) + Math.abs(colRGBA[q * 4 + 1] - colRGBA[t * 4 + 1]) + Math.abs(colRGBA[q * 4 + 2] - colRGBA[t * 4 + 2]);
        if (e > 18) ok = false;
      }
    }
    // Facing out or up (a point the game camera can see).
    if (ok && NR[t * 3 + 1] > -0.2) cand.push(t);
  }
  // Spread: a fixed stride through the candidates in atlas order, interleaved.
  const out = [];
  if (!cand.length) return out;
  const step = cand.length / Math.min(SAMPLES, cand.length);
  for (let i = 0; i < Math.min(SAMPLES, cand.length); i++) {
    const t = cand[Math.floor(i * step + step / 2)];
    const x = t % S, y = (t / S) | 0;
    out.push({
      uv: [r3((x + 0.5) / S, 6), r3((y + 0.5) / S, 6)],
      pos: [r3(P[t * 3], 1), r3(P[t * 3 + 1], 1), r3(P[t * 3 + 2], 1)],
      n: [r3(NR[t * 3], 3), r3(NR[t * 3 + 1], 3), r3(NR[t * 3 + 2], 3)],
      rgb: [colRGBA[t * 4], colRGBA[t * 4 + 1], colRGBA[t * 4 + 2]],
    });
  }
  return out;
}

async function main() {
  const ids = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const todo = ids.length ? ids : IDS;
  const t0 = Date.now();
  for (const id of todo) {
    if (!existsSync(join(PROX, `${id}.json`)) || !existsSync(join(B6DIR, `${id}.json`))) { console.warn(`bake11f: ${id} skipped (no proxy or maps)`); continue; }
    const info = await bakeOne(id);
    const m = info.match.map((q) => `${(q.off * 100).toFixed(1)}%`).join(' ');
    console.log(`bake11f: ${id} ${info.atlas.texelsPerUnit} texel/unit, ${info.charts.length} charts, ${info.seams.length} seams, ${info.keep.length} keep areas, match ${m}, ${(info.ms / 1000).toFixed(1)} s`);
  }
  console.log(`bake11f: done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
