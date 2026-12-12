// Stage 11e (B): subdividing a four-view proxy and baking its view weights.
//
// tools/proxy6.mjs runs this offline for every proxy and writes the result
// to public/assets/proxies/<id>.v6.<lod>.bin (contract section 4). The tests
// and ?debug=proxies use the same code, so what they check is what ships.
//
// Per vertex, after subdivision:
// - which of the four painted views see it: the face points towards the
//   view's camera and the proxy, drawn from that camera, doesn't hide it
//   (a depth test against the proxy itself);
// - how squarely each view sees it: the angle between the normal and the
//   view's direction;
// - the best two views (A, B) and B's weight: a smoothstep of the angle
//   difference, 0.5 when they tie and 0 once A is VIEW_BLEND_DEG better
//   (or as much better as the two views are apart, if that is less), when
//   both slots take A (no blending across two views, no seams); the front
//   view has a head start of FRONT_BIAS_DEG (see there), which shrinks to
//   nothing as another view comes square on, so a face looking straight at
//   a view takes that view alone;
// - flat tops take the front view where it sees them (the default camera
//   looks from the front, and floors seen by several views would ghost);
// - a vertex no view sees (hidden from all four) takes the view it faces
//   most (the nearer of the back and the corner views; never a hole);
// - `edge`: 0 on a patch's outline, 1 from EDGE_FADE_PX inside it.
//
// Nothing here needs the DOM or three.js.

import { camDirection, projectView, viewDepth, type P3, type ViewCam } from './projection';
import { proxyPatches, type Patch, type ProxyCard, type ProxyFile } from './proxyFile';

export type Lod = 'high' | 'low';

/** Subdivision: proxy units per cell, the most cells along one side (u round a lathe has its own cap). */
export const SUBDIV: Record<Lod | 'fit', { cell: number; maxSide: number; maxRound: number }> = {
  high: { cell: 14, maxSide: 32, maxRound: 96 },
  low: { cell: 28, maxSide: 16, maxRound: 48 },
  /** The fit's quick shape: curves follow the circle, flat faces stay whole. */
  fit: { cell: 1e9, maxSide: 1, maxRound: 48 },
};
/** Relief fades from 0 at a patch's outline to 1 this far inside (proxy units, about sheet px). */
export const EDGE_FADE_PX = 6;
/** Two views closer than this (degrees between the normal and each view's direction) blend; further apart, the better one alone. */
export const VIEW_BLEND_DEG = 14;
/** A normal this close to straight up is a flat top (front view first). */
export const TOP_Y = 0.96;
/**
 * The front view's head start (degrees): a face the front view sees takes it
 * unless another view sees it this much more squarely. From the default
 * camera (near the front view) a building then shows its front picture
 * nearly everywhere, as painted; the corner and back views take over only
 * on the sides and back. The four views are not perfectly consistent with
 * one shape, so this keeps the look Elliott painted where it is seen most.
 */
export const FRONT_BIAS_DEG = 10;
/** The front view's head start on faces looking up (n.y ≥ 0.9), blending from FRONT_BIAS_DEG at n.y = 0.5. */
export const FRONT_BIAS_TOP_DEG = 30;
/** A face turned towards a camera by less than this (n · direction) doesn't count as seen. */
export const FACING_MIN = 0.02;
/** Floats per vertex in the bin (contract section 4). */
export const BIN_FLOATS = 12;

export interface BakedMesh {
  /** BIN_FLOATS per vertex: px py pz nx ny nz viewA viewB weightB edge part isCard. */
  vertices: Float32Array;
  index: Uint32Array;
  /** Per vertex: bit k set when view k sees it (faces it and isn't hidden): `<id>.v6.<lod>.vis.bin`, an optional extra. */
  seen: Uint8Array;
  /** Statistics: vertices no view saw (fallback), and per view how many vertices take it (A or B). */
  stats: { vertices: number; triangles: number; fallback: number; single: number; perView: number[] };
}

/** The views' cameras of a version 6 proxy. */
export function cams(p: ProxyFile): ViewCam[] {
  if (!p.views || p.views.length !== 4) throw new Error(`${p.id}: not a four-view proxy`);
  return p.views;
}

// ---------------------------------------------------------------------------
// Subdivision

interface Mesh {
  pos: number[];
  nrm: number[];
  edge: number[];
  part: number[];
  idx: number[];
}

const len3 = (a: P3, b: P3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Sample positions along one grid direction: `counts[i]` cells in interval i, capped to `cap` in all. */
function samples(lengths: number[], cell: number, cap: number): number[] {
  let counts = lengths.map((l) => Math.max(1, Math.round(l / cell)));
  const total = counts.reduce((a, b) => a + b, 0);
  if (total > cap) counts = lengths.map((l, i) => Math.max(1, Math.floor((counts[i]! * cap) / total + (l > 0 ? 0.5 : 0))));
  const out: number[] = [];
  counts.forEach((c, i) => { for (let t = 0; t < c; t++) out.push(i + t / c); });
  out.push(lengths.length);
  return out;
}

function addGrid(m: Mesh, pa: Patch, lod: Lod | 'fit'): void {
  const { cell, maxSide, maxRound } = SUBDIV[lod];
  const rows = pa.rows, cols = pa.cols;
  const lu: number[] = [], lv: number[] = [];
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
  const P: P3[] = [], N: P3[] = [];
  for (let b = 0; b < NV; b++) for (let a = 0; a < NU; a++) { const r = pa.at(us[a]!, vs[b]!); P.push(r.p); N.push(r.n); }
  // Distance to the outline along the grid lines.
  const dist = new Float64Array(NU * NV).fill(Infinity);
  for (let b = 0; b < NV; b++) {
    let acc = 0;
    for (let a = 0; a < NU; a++) {
      if (a > 0) acc += len3(P[b * NU + a]!, P[b * NU + a - 1]!);
      if (!pa.wrapU) dist[b * NU + a] = Math.min(dist[b * NU + a]!, acc);
    }
    acc = 0;
    for (let a = NU - 1; a >= 0; a--) {
      if (a < NU - 1) acc += len3(P[b * NU + a]!, P[b * NU + a + 1]!);
      if (!pa.wrapU) dist[b * NU + a] = Math.min(dist[b * NU + a]!, acc);
    }
  }
  for (let a = 0; a < NU; a++) {
    let acc = 0;
    for (let b = 0; b < NV; b++) {
      if (b > 0) acc += len3(P[b * NU + a]!, P[(b - 1) * NU + a]!);
      dist[b * NU + a] = Math.min(dist[b * NU + a]!, acc);
    }
    acc = 0;
    for (let b = NV - 1; b >= 0; b--) {
      if (b < NV - 1) acc += len3(P[b * NU + a]!, P[(b + 1) * NU + a]!);
      dist[b * NU + a] = Math.min(dist[b * NU + a]!, acc);
    }
  }
  const sides = pa.double ? [1, -1] : [1];
  for (const sgn of sides) {
    const first = m.pos.length / 3;
    for (let k = 0; k < P.length; k++) {
      m.pos.push(P[k]!.x, P[k]!.y, P[k]!.z);
      m.nrm.push(N[k]!.x * sgn, N[k]!.y * sgn, N[k]!.z * sgn);
      m.edge.push(smoothstep(0, EDGE_FADE_PX, dist[k]!));
      m.part.push(pa.part);
    }
    for (let b = 0; b + 1 < NV; b++) {
      for (let a = 0; a + 1 < NU; a++) {
        const k = first + b * NU + a;
        const tris = [[k, k + 1, k + NU + 1], [k, k + NU + 1, k + NU]];
        for (const t of tris) {
          const A = P[t[0]! - first]!, B = P[t[1]! - first]!, C = P[t[2]! - first]!;
          const cx = (B.y - A.y) * (C.z - A.z) - (B.z - A.z) * (C.y - A.y);
          const cy = (B.z - A.z) * (C.x - A.x) - (B.x - A.x) * (C.z - A.z);
          const cz = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
          if (Math.hypot(cx, cy, cz) < 1e-6) continue;
          if (sgn > 0) m.idx.push(t[0]!, t[1]!, t[2]!);
          else m.idx.push(t[0]!, t[2]!, t[1]!);
        }
      }
    }
  }
}

function addTri(m: Mesh, pa: Patch, lod: Lod | 'fit'): void {
  const { cell, maxSide } = SUBDIV[lod];
  const [a, b, c] = pa.tri!;
  const [na, nb, nc] = pa.triN!;
  const lm = Math.max(len3(a, b), len3(b, c), len3(c, a));
  const n = Math.min(maxSide, Math.max(1, Math.round(lm / cell)));
  const area2 = (() => {
    const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
    return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  })();
  if (area2 < 1e-6) return;
  const ha = area2 / Math.max(1e-6, len3(b, c)), hb = area2 / Math.max(1e-6, len3(c, a)), hc = area2 / Math.max(1e-6, len3(a, b));
  const sides = pa.double ? [1, -1] : [1];
  for (const sgn of sides) {
    const rowStart: number[] = [];
    for (let j = 0; j <= n; j++) {
      rowStart.push(m.pos.length / 3);
      for (let i = 0; i <= n - j; i++) {
        const wb = i / n, wc = j / n, wa = 1 - wb - wc;
        m.pos.push(a.x * wa + b.x * wb + c.x * wc, a.y * wa + b.y * wb + c.y * wc, a.z * wa + b.z * wb + c.z * wc);
        const nx = na.x * wa + nb.x * wb + nc.x * wc, ny = na.y * wa + nb.y * wb + nc.y * wc, nz = na.z * wa + nb.z * wb + nc.z * wc;
        const l = Math.max(1e-9, Math.hypot(nx, ny, nz));
        m.nrm.push((nx / l) * sgn, (ny / l) * sgn, (nz / l) * sgn);
        m.edge.push(smoothstep(0, EDGE_FADE_PX, Math.min(wa * ha, wb * hb, wc * hc)));
        m.part.push(pa.part);
      }
    }
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n - j; i++) {
        const k = rowStart[j]! + i, up = rowStart[j + 1]! + i;
        const tris = [[k, k + 1, up]];
        if (i < n - j - 1) tris.push([k + 1, up + 1, up]);
        for (const t of tris) {
          if (sgn > 0) m.idx.push(t[0]!, t[1]!, t[2]!);
          else m.idx.push(t[0]!, t[2]!, t[1]!);
        }
      }
    }
  }
}

/** The proxy subdivided for `lod` (positions, normals, edge fade, part), before view weights. */
export function subdivide(p: ProxyFile, lod: Lod | 'fit'): Mesh {
  const m: Mesh = { pos: [], nrm: [], edge: [], part: [], idx: [] };
  for (const pa of proxyPatches(p)) {
    if (pa.tri) addTri(m, pa, lod);
    else addGrid(m, pa, lod);
  }
  return m;
}

// ---------------------------------------------------------------------------
// Rasterising (depth buffers and outline masks)

/** A raster in sheet pixels: x0, y0 its top-left sheet pixel, `step` sheet pixels per raster pixel. */
export interface Raster { x0: number; y0: number; w: number; h: number; step: number; data: Float32Array }

/**
 * Draws triangles (already projected: sheet x, sheet row, depth) into `r`,
 * keeping the nearest (largest) depth. Pixel centres inside a triangle count.
 */
export function rasterTris(r: Raster, tris: ArrayLike<number>, count: number): void {
  const { w, h, step, x0: ox, y0: oy, data } = r;
  for (let t = 0; t < count; t++) {
    const o = t * 9;
    const ax = (tris[o]! - ox) / step, ay = (tris[o + 1]! - oy) / step, ad = tris[o + 2]!;
    const bx = (tris[o + 3]! - ox) / step, by = (tris[o + 4]! - oy) / step, bd = tris[o + 5]!;
    const cx = (tris[o + 6]! - ox) / step, cy = (tris[o + 7]! - oy) / step, cd = tris[o + 8]!;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-9) continue;
    const xa = Math.max(0, Math.floor(Math.min(ax, bx, cx))), xb = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)));
    const ya = Math.max(0, Math.floor(Math.min(ay, by, cy))), yb = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)));
    const inv = 1 / area;
    for (let y = ya; y <= yb; y++) {
      const py = y + 0.5;
      for (let x = xa; x <= xb; x++) {
        const px = x + 0.5;
        const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) * inv;
        const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) * inv;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const d = w0 * ad + w1 * bd + w2 * cd;
        const k = y * w + x;
        if (d > data[k]!) data[k] = d;
      }
    }
  }
}

/** Triangles of a mesh projected by view camera `c` (sheet x, row, depth per corner). */
export function projectTris(pos: ArrayLike<number>, idx: ArrayLike<number>, c: ViewCam, stride = 3): Float32Array {
  const out = new Float32Array((idx.length / 3) * 9);
  const nv = pos.length / stride;
  const px = new Float32Array(nv), py = new Float32Array(nv), pd = new Float32Array(nv);
  for (let k = 0; k < nv; k++) {
    const x = pos[k * stride]!, y = pos[k * stride + 1]!, z = pos[k * stride + 2]!;
    const [sx, sr] = projectView(x, y, z, c);
    px[k] = sx; py[k] = sr; pd[k] = viewDepth(x, y, z, c);
  }
  for (let t = 0; t < idx.length; t++) {
    const k = idx[t]!;
    out[t * 3] = px[k]!; out[t * 3 + 1] = py[k]!; out[t * 3 + 2] = pd[k]!;
  }
  return out;
}

function newRaster(tris: Float32Array, step: number, pad = 4): Raster {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let k = 0; k < tris.length; k += 3) {
    x0 = Math.min(x0, tris[k]!); x1 = Math.max(x1, tris[k]!);
    y0 = Math.min(y0, tris[k + 1]!); y1 = Math.max(y1, tris[k + 1]!);
  }
  if (!Number.isFinite(x0)) { x0 = y0 = 0; x1 = y1 = 1; }
  x0 = Math.floor(x0) - pad; y0 = Math.floor(y0) - pad;
  const w = Math.ceil((x1 - x0 + pad) / step) + 1, h = Math.ceil((y1 - y0 + pad) / step) + 1;
  return { x0, y0, w, h, step, data: new Float32Array(w * h).fill(-Infinity) };
}

// ---------------------------------------------------------------------------
// View weights

const ang = (cosv: number) => (Math.acos(Math.min(1, Math.max(-1, cosv))) * 180) / Math.PI;

/** For one vertex: (view A, view B, weight B) from its normal, the views' directions and which views see it. */
export function chooseViews(n: P3, dirs: readonly P3[], seen: readonly boolean[]): { a: number; b: number; w: number; fallback: boolean } {
  const score = dirs.map((d) => n.x * d.x + n.y * d.y + n.z * d.z);
  const vis = [0, 1, 2, 3].filter((k) => seen[k] && score[k]! > FACING_MIN);
  if (vis.length === 0) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (score[k]! > score[best]!) best = k;
    return { a: best, b: best, w: 0, fallback: true };
  }
  if (n.y > TOP_Y && vis.includes(0)) return { a: 0, b: 0, w: 0, fallback: false };
  // How far off square each view sees it (degrees), the front with its head start.
  // Upward faces (roof tops) are seen by every view almost alike, and painted most
  // carefully from the front: the head start grows to FRONT_BIAS_TOP_DEG there.
  // The head start shrinks to nothing as another view comes square on: a face looking
  // straight at a view takes that view alone.
  const raw = score.map((sc) => ang(sc));
  const square = Math.min(...vis.filter((k) => k !== 0).map((k) => raw[k]!), Infinity);
  const bias = (FRONT_BIAS_DEG + (FRONT_BIAS_TOP_DEG - FRONT_BIAS_DEG) * smoothstep(0.5, 0.9, n.y)) * Math.min(1, square / VIEW_BLEND_DEG);
  const off = raw.map((r, k) => r - (k === 0 ? bias : 0));
  vis.sort((p, q) => off[p]! - off[q]! || p - q);
  const a = vis[0]!;
  if (vis.length === 1) return { a, b: a, w: 0, fallback: false };
  const b = vis[1]!;
  const diff = off[b]! - off[a]!;
  // The blend is never wider than the two views are apart, so each view's own square takes it alone.
  const da = dirs[a]!, db = dirs[b]!;
  const width = Math.min(VIEW_BLEND_DEG, ang(da.x * db.x + da.y * db.y + da.z * db.z));
  if (diff >= width) return { a, b: a, w: 0, fallback: false };
  return { a, b, w: 0.5 * (1 - smoothstep(0, width, diff)), fallback: false };
}

/** Subdivides a version 6 proxy and bakes its view weights (contract section 4). */
export function bake(p: ProxyFile, lod: Lod): BakedMesh {
  const m = subdivide(p, lod);
  const views = cams(p);
  const nv = m.pos.length / 3;
  const dirs = views.map((c) => camDirection(c));
  // One depth buffer per view, from the subdivided proxy itself, at 1 sheet px.
  const seen: boolean[][] = Array.from({ length: nv }, () => [false, false, false, false]);
  views.forEach((c, k) => {
    const tris = projectTris(m.pos, m.idx, c);
    const r = newRaster(tris, 1);
    rasterTris(r, tris, tris.length / 9);
    const d = dirs[k]!;
    for (let v = 0; v < nv; v++) {
      const nx = m.nrm[v * 3]!, ny = m.nrm[v * 3 + 1]!, nz = m.nrm[v * 3 + 2]!;
      const nd = nx * d.x + ny * d.y + nz * d.z;
      if (nd <= FACING_MIN) continue;
      const x = m.pos[v * 3]!, y = m.pos[v * 3 + 1]!, z = m.pos[v * 3 + 2]!;
      const [sx, sr] = projectView(x, y, z, c);
      const dv = viewDepth(x, y, z, c);
      // Lenient near steep faces: the depth moves fast across a pixel there.
      const tol = 3 + 1.5 * Math.min(10, Math.sqrt(Math.max(0, 1 - nd * nd)) / nd) * c.scale;
      const px = Math.floor((sx - r.x0) / r.step), py = Math.floor((sr - r.y0) / r.step);
      let near = Infinity;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const qx = px + dx, qy = py + dy;
          if (qx < 0 || qy < 0 || qx >= r.w || qy >= r.h) continue;
          const b = r.data[qy * r.w + qx]!;
          if (b > -Infinity) near = Math.min(near, b);
        }
      }
      seen[v]![k] = near === Infinity || dv >= near - tol;
    }
  });
  const seenBits = new Uint8Array(nv);
  for (let v = 0; v < nv; v++) {
    const nx = m.nrm[v * 3]!, ny = m.nrm[v * 3 + 1]!, nz = m.nrm[v * 3 + 2]!;
    for (let k = 0; k < 4; k++) if (seen[v]![k] && nx * dirs[k]!.x + ny * dirs[k]!.y + nz * dirs[k]!.z > FACING_MIN) seenBits[v]! |= 1 << k;
  }
  const out = new Float32Array(nv * BIN_FLOATS);
  const stats = { vertices: nv, triangles: m.idx.length / 3, fallback: 0, single: 0, perView: [0, 0, 0, 0] };
  for (let v = 0; v < nv; v++) {
    const n = { x: m.nrm[v * 3]!, y: m.nrm[v * 3 + 1]!, z: m.nrm[v * 3 + 2]! };
    const ch = chooseViews(n, dirs, seen[v]!);
    if (ch.fallback) stats.fallback++;
    if (ch.a === ch.b) stats.single++;
    stats.perView[ch.a]!++;
    if (ch.b !== ch.a) stats.perView[ch.b]!++;
    const o = v * BIN_FLOATS;
    out[o] = m.pos[v * 3]!; out[o + 1] = m.pos[v * 3 + 1]!; out[o + 2] = m.pos[v * 3 + 2]!;
    out[o + 3] = n.x; out[o + 4] = n.y; out[o + 5] = n.z;
    out[o + 6] = ch.a; out[o + 7] = ch.b; out[o + 8] = ch.w;
    out[o + 9] = m.edge[v]!; out[o + 10] = m.part[v]!; out[o + 11] = 0;
  }
  return { vertices: out, index: new Uint32Array(m.idx), seen: seenBits, stats };
}

// ---------------------------------------------------------------------------
// The bin (contract section 4: little-endian u32 vertexCount, u32 indexCount, f32 × 12 per vertex, u32 × indexCount)

export function writeBin(b: Pick<BakedMesh, 'vertices' | 'index'>): Uint8Array {
  const nv = b.vertices.length / BIN_FLOATS;
  const buf = new ArrayBuffer(8 + b.vertices.length * 4 + b.index.length * 4);
  const dv = new DataView(buf);
  dv.setUint32(0, nv, true);
  dv.setUint32(4, b.index.length, true);
  let o = 8;
  for (let k = 0; k < b.vertices.length; k++, o += 4) dv.setFloat32(o, b.vertices[k]!, true);
  for (let k = 0; k < b.index.length; k++, o += 4) dv.setUint32(o, b.index[k]!, true);
  return new Uint8Array(buf);
}

export function readBin(bytes: ArrayBuffer | Uint8Array): { vertices: Float32Array; index: Uint32Array } {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const nv = dv.getUint32(0, true), ni = dv.getUint32(4, true);
  const vertices = new Float32Array(nv * BIN_FLOATS), index = new Uint32Array(ni);
  let o = 8;
  for (let k = 0; k < vertices.length; k++, o += 4) vertices[k] = dv.getFloat32(o, true);
  for (let k = 0; k < ni; k++, o += 4) index[k] = dv.getUint32(o, true);
  return { vertices, index };
}

// ---------------------------------------------------------------------------
// The outline match (the CPU half of the Part 8 match test, and the fit's score)

/** A view's picture outline: 1 where the picture has a pixel, over its crop (sheet px). */
export interface Outline { crop: readonly [number, number, number, number]; w: number; h: number; a: Uint8Array }

/** The sheet rect a card covers in view `c` (its upright quad's projection: s·w wide, s·h·cos θ tall). */
export function cardSheetRect(card: Pick<ProxyCard, 'pos' | 'w' | 'h'>, c: ViewCam): [number, number, number, number] {
  const [sx, sr] = projectView(card.pos[0], card.pos[1], card.pos[2], c);
  const t = (c.pitchDeg * Math.PI) / 180;
  const hw = (card.w * c.scale) / 2, hh = card.h * Math.cos(t) * c.scale;
  return [sx - hw, sr - hh, sx + hw, sr];
}

/**
 * What the proxy (and its cards) covers of view k's outline, drawn from
 * view k's camera: `miss`, the share of the picture's pixels the shape
 * leaves uncovered (the match score, as 11c), and `spill`, shape pixels
 * where the picture is clear, as a share of the picture's pixels (a card's
 * clear pixels are never drawn, so they cost nothing);
 * `overlap`, picture pixels both the shape and a card cover (the fit keeps
 * parts out from behind the cards, so the cards keep their thin bits).
 * `step` > 1 samples every step-th sheet pixel (the fit's fast score).
 */
export function outlineMatch(
  tris: Float32Array, cards: readonly Pick<ProxyCard, 'pos' | 'w' | 'h'>[], c: ViewCam, o: Outline, step = 1,
): { miss: number; spill: number; overlap: number; cover: Uint8Array; w: number; h: number } {
  const w = Math.ceil(o.w / step), h = Math.ceil(o.h / step);
  const r: Raster = { x0: o.crop[0], y0: o.crop[1], w, h, step, data: new Float32Array(w * h).fill(-Infinity) };
  rasterTris(r, tris, tris.length / 9);
  const cover = new Uint8Array(w * h);
  for (let k = 0; k < cover.length; k++) if (r.data[k]! > -Infinity) cover[k] = 1;
  const cardCover = new Uint8Array(w * h);
  for (const card of cards) {
    const [x0, y0, x1, y1] = cardSheetRect(card, c);
    const xa = Math.max(0, Math.ceil((x0 - o.crop[0]) / step - 0.5)), xb = Math.min(w - 1, Math.floor((x1 - o.crop[0]) / step - 0.5));
    const ya = Math.max(0, Math.ceil((y0 - o.crop[1]) / step - 0.5)), yb = Math.min(h - 1, Math.floor((y1 - o.crop[1]) / step - 0.5));
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) cardCover[y * w + x] = 1;
  }
  let n = 0, miss = 0, spill = 0, overlap = 0;
  for (let y = 0; y < h; y++) {
    const sy = Math.min(o.h - 1, Math.floor((y + 0.5) * step));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(o.w - 1, Math.floor((x + 0.5) * step));
      const pic = o.a[sy * o.w + sx]!;
      const k = y * w + x;
      if (pic) {
        n++;
        if (!cover[k] && !cardCover[k]) miss++;
      } else if (cover[k]) spill++;
      if (cardCover[k] && pic) {
        if (cover[k]) overlap++;
        cover[k] = 2;
      }
    }
  }
  return { miss: n ? miss / n : 1, spill: n ? spill / n : 0, overlap: n ? overlap / n : 0, cover, w, h };
}

/** A proxy's coarse triangles (one cell per patch cell, the low grid for curves), for fitting and scoring. */
export function matchTris(p: ProxyFile, c: ViewCam, lod: Lod | 'fit' = 'low'): Float32Array {
  const m = subdivide(p, lod);
  return projectTris(m.pos, m.idx, c);
}

// ---------------------------------------------------------------------------
// Stage 11f (P): nothing floats (the touch test, tests/tools/touch11f.test.ts)

/** A part touches the shape below it (or the ground) when its gap is at most this (proxy units, about sheet px). */
export const TOUCH_MAX_GAP = 2;
/** A drop at least this deep under a part's bottom is an overhang (eaves, a platform past its legs), not a gap that shows. */
export const TOUCH_OVERHANG = 40;
/** A part's bottom is lifted (a sliver of air shows) when more than this share of its lowest points have one under them; a few are a lip over an edge. */
export const TOUCH_SLIVER_SHARE = 1 / 3;
/** Roles (a part's `role`) whose bottom hangs over air by design: they must touch, but may show air under them. */
export const OVERHANG_ROLES: readonly string[] = ['lantern', 'rail', 'roof'];
/** Nothing may stand higher than a view's highest painted pixel by more than this share of the view's height. */
export const TOP_MAX_OVER = 0.03;

/**
 * Per part: does it touch the building, and how far does it float if not
 * (proxy units, about sheet px; 0: it touches). On the `low` mesh, looking
 * along each of the part's points' vertical lines through every other part,
 * a point touches when:
 * - it is at or below the ground (y ≤ TOUCH_MAX_GAP);
 * - another part's surface is within TOUCH_MAX_GAP of it, above or below;
 * - it is inside another part that has a surface above it (odd crossings
 *   along +x and +z: a beam's end in a post, a star's foot in a roof peak,
 *   a roof's inner lip in its walls);
 * - it lies under the surface of a part the rest of this part rises over
 *   (it stands in it).
 * A part touches when any of its points does (a roof by its lip on the
 * walls, a lantern by its top on its arm, a pennant by its edge in the pole);
 * else its gap is the drop from its lowest point to the shape below it (or
 * the ground). And its bottom must not be lifted: no more than
 * TOUCH_SLIVER_SHARE of its lowest points may have a sliver of air under
 * them (a drop between TOUCH_MAX_GAP and TOUCH_OVERHANG, which shows: walls
 * lifted off the ground; a few are a lip over an edge); deeper drops are
 * overhangs (eaves, a platform past its legs). Parts whose bottom hangs over air by design (OVERHANG_ROLES:
 * a lantern under its arm, a top rail on its posts, a roof's eaves) skip
 * the sliver check, but must still touch.
 */
export function touchGaps(p: ProxyFile): { name: string; gap: number; low: number; touches: boolean; sliver: number }[] {
  const m = subdivide(p, 'low');
  const nv = m.pos.length / 3;
  const tris: { part: number; x0: number; x1: number; z0: number; z1: number; a: number; b: number; c: number }[] = [];
  for (let t = 0; t < m.idx.length; t += 3) {
    const a = m.idx[t]!, b = m.idx[t + 1]!, c = m.idx[t + 2]!;
    const xs = [m.pos[a * 3]!, m.pos[b * 3]!, m.pos[c * 3]!], zs = [m.pos[a * 3 + 2]!, m.pos[b * 3 + 2]!, m.pos[c * 3 + 2]!];
    tris.push({ part: m.part[a]!, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs), a, b, c });
  }
  /** Where the vertical line at (x, z) meets the surfaces of every part but `skip`: [height, part]. */
  const hits = (x: number, z: number, skip: number): [number, number][] => {
    const out: [number, number][] = [];
    for (const t of tris) {
      if (t.part === skip || x < t.x0 - 1e-6 || x > t.x1 + 1e-6 || z < t.z0 - 1e-6 || z > t.z1 + 1e-6) continue;
      const ax = m.pos[t.a * 3]!, ay = m.pos[t.a * 3 + 1]!, az = m.pos[t.a * 3 + 2]!;
      const bx = m.pos[t.b * 3]!, by = m.pos[t.b * 3 + 1]!, bz = m.pos[t.b * 3 + 2]!;
      const cx = m.pos[t.c * 3]!, cy = m.pos[t.c * 3 + 1]!, cz = m.pos[t.c * 3 + 2]!;
      const det = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
      if (Math.abs(det) < 1e-9) continue;
      const u = ((x - ax) * (cz - az) - (z - az) * (cx - ax)) / det;
      const v = ((bx - ax) * (z - az) - (bz - az) * (x - ax)) / det;
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      out.push([ay + u * (by - ay) + v * (cy - ay), t.part]);
    }
    return out;
  };
  const P = (k: number, a: number) => m.pos[k * 3 + a]!;
  /** Hits of the ray from (x, y, z) along +x (axis 0) or +z (axis 2) with part j's triangles: odd for both, inside it. */
  const rayCount = (x: number, y: number, z: number, j: number, axis: 0 | 2): number => {
    const o = axis === 0 ? 2 : 0; // the other horizontal axis
    const q0 = axis === 0 ? z : x, along = axis === 0 ? x : z;
    let n = 0;
    for (const t of tris) {
      if (t.part !== j) continue;
      const lo = o === 2 ? t.z0 : t.x0, hi = o === 2 ? t.z1 : t.x1;
      if (q0 < lo - 1e-6 || q0 > hi + 1e-6) continue;
      // Solve in the (other, y) plane for the barycentrics, then the hit along the axis.
      const ax = P(t.a, o), ay = P(t.a, 1), bx = P(t.b, o), by = P(t.b, 1), cx = P(t.c, o), cy = P(t.c, 1);
      const det = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(det) < 1e-9) continue;
      const u = ((q0 - ax) * (cy - ay) - (y - ay) * (cx - ax)) / det;
      const v = ((bx - ax) * (y - ay) - (by - ay) * (q0 - ax)) / det;
      if (u < 0 || v < 0 || u + v >= 1) continue;
      const h = P(t.a, axis) + u * (P(t.b, axis) - P(t.a, axis)) + v * (P(t.c, axis) - P(t.a, axis));
      if (h > along) n++;
    }
    return n;
  };
  const inside = (x: number, y: number, z: number, j: number) => rayCount(x, y, z, j, 0) % 2 === 1 && rayCount(x, y, z, j, 2) % 2 === 1;
  return p.parts.map((part, i) => {
    const name = part.name ?? `part ${i}`;
    let low = Infinity;
    for (let v = 0; v < nv; v++) if (m.part[v] === i) low = Math.min(low, m.pos[v * 3 + 1]!);
    const under = new Set<number>(), over = new Set<number>();
    const pts: { y: number; d: number; above: Set<number> }[] = [];
    const seen = new Set<string>();
    for (let v = 0; v < nv; v++) {
      if (m.part[v] !== i) continue;
      const x = m.pos[v * 3]!, y = m.pos[v * 3 + 1]!, z = m.pos[v * 3 + 2]!;
      const key = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const hs = hits(x, z, i);
      const above = new Set(hs.filter(([h]) => h > y).map(([, q]) => q));
      for (const [, q] of hs) (above.has(q) ? under : over).add(q);
      let d: number;
      if (y <= TOUCH_MAX_GAP || hs.some(([h]) => Math.abs(h - y) <= TOUCH_MAX_GAP) || [...above].some((q) => inside(x, y, z, q))) d = 0;
      else d = y - Math.max(0, ...hs.filter(([h]) => h < y).map(([h]) => h));
      pts.push({ y, d, above });
    }
    for (const q of pts) if ([...q.above].some((o) => over.has(o) && under.has(o))) q.d = 0;
    const touches = pts.some((q) => q.d === 0);
    const lowest = pts.filter((q) => q.y <= low + TOUCH_MAX_GAP);
    const slivers = lowest.map((q) => q.d).filter((d) => d > TOUCH_MAX_GAP && d < TOUCH_OVERHANG);
    const sliver = OVERHANG_ROLES.includes(part.role ?? '') || slivers.length <= lowest.length * TOUCH_SLIVER_SHARE ? 0 : Math.max(...slivers);
    const gap = Math.max(touches ? 0 : Math.min(...lowest.map((q) => q.d)), sliver);
    return { name, gap, low, touches, sliver };
  });
}

/**
 * Per view: how far the proxy's highest projected point stands above the
 * view's highest painted pixel (sheet rows, positive: above it), and that
 * as a share of the view's painted height (crop top to ground row).
 */
export function topOvershoot(p: ProxyFile, outlines: readonly Outline[], lod: Lod | 'fit' = 'low'): { rows: number; share: number }[] {
  const m = subdivide(p, lod);
  return cams(p).map((c, k) => {
    const o = outlines[k]!;
    let paintedTop = Infinity;
    for (let y = 0; y < o.h && paintedTop === Infinity; y++) for (let x = 0; x < o.w; x++) if (o.a[y * o.w + x]) { paintedTop = o.crop[1] + y; break; }
    let shapeTop = Infinity;
    for (let v = 0; v < m.pos.length; v += 3) shapeTop = Math.min(shapeTop, projectView(m.pos[v]!, m.pos[v + 1]!, m.pos[v + 2]!, c)[1]);
    const rows = paintedTop - shapeTop;
    const height = Math.max(1, (p.views![k]!.groundRow ?? o.crop[3]) - paintedTop);
    return { rows, share: rows / height };
  });
}
