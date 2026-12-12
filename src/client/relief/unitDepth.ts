// Stage 11d: the depth maps units are pushed out by.
//
// One single-channel texture laid out like the packed sprite atlas (at half
// its resolution; it shares the atlas's UVs) holds a depth for every unit
// frame: every animation sheet and every still a unit is drawn from. The
// stored value is depth / UNIT_DEPTH_MAX (white near, black far), as in the
// art pipeline's strips (docs/notes/stage-11d-contract.md).
//
// Where the pipeline made a strip (atlas.json animations[id].depth or
// sprites[id].depth: public/assets/depth/units/<id>.png, the frames in a
// row at about a third of the frame size) it is loaded over the frames.
// Until then, and for any frame without one, a fallback is worked out here
// from the frame itself with the contract's formula, at the strip's size:
// a rounded bulge from the main shape's distance to its edge, plus a little
// detail from the picture's brightness, blurred.

import * as THREE from 'three';
import { ASSET_BASE, type Atlas } from '../assets';
import type { PackedAtlas, SpriteFrame } from '../spriteAtlas';

/** The largest depth a strip stores (white). */
export const UNIT_DEPTH_MAX = 1.2;
/** The depth texture's size against the packed atlas (half: about a strip cell and a half per frame pixel pair). */
export const UNIT_DEPTH_SCALE = 0.5;

/** The contract's formula (Part 1), in frame pixels. */
export const UNIT_DEPTH_FORMULA = {
  bulge: 0.9,
  detail: 0.6,
  /** Brightness blurs (frame pixels): fine minus coarse. */
  fineBlur: 2,
  coarseBlur: 10,
  /** The final blur: this share of the frame's height (at least a pixel). */
  blur: 1 / 120,
} as const;

/** A unit picture's strip entry in the manifest (if the pipeline made one). */
export interface DepthStrip {
  file: string;
  cellW: number;
  cellH: number;
  max?: number;
}

/** The size of a frame's strip cell (the contract: a third of the frame, rounded). */
export function cellSize(w: number, h: number): [number, number] {
  return [Math.max(1, Math.round(w / 3)), Math.max(1, Math.round(h / 3))];
}

/**
 * Every unit picture in the atlas: its id and its strip (null: none yet).
 * Animation sheets and stills whose category is 'unit'.
 */
export function unitPictures(atlas: Atlas | null): Map<string, DepthStrip | null> {
  const out = new Map<string, DepthStrip | null>();
  const strip = (e: unknown): DepthStrip | null => {
    const d = (e as { depth?: unknown } | undefined)?.depth as Partial<DepthStrip> | undefined;
    return d && typeof d.file === 'string' && d.file.length > 0 && (d.cellW ?? 0) > 0 && (d.cellH ?? 0) > 0 ? (d as DepthStrip) : null;
  };
  for (const [id, a] of Object.entries(atlas?.animations ?? {})) if (a.category === 'unit') out.set(id, strip(a));
  for (const [id, s] of Object.entries(atlas?.sprites ?? {})) if (s.category === 'unit') out.set(id, strip(s));
  return out;
}

/** Keeps only the largest 8-connected region of `inside` (in place). */
export function keepMainShape(inside: Uint8Array, w: number, h: number): void {
  const label = new Int32Array(w * h).fill(-1);
  const stack: number[] = [];
  let best = -1, bestSize = 0, next = 0;
  for (let s = 0; s < w * h; s++) {
    if (!inside[s] || label[s]! >= 0) continue;
    const id = next++;
    let size = 0;
    label[s] = id;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!;
      size++;
      const x = i % w, y = (i - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const j = yy * w + xx;
          if (inside[j] && label[j]! < 0) { label[j] = id; stack.push(j); }
        }
      }
    }
    if (size > bestSize) { bestSize = size; best = id; }
  }
  for (let i = 0; i < w * h; i++) inside[i] = inside[i] && label[i] === best ? 1 : 0;
}

/** Euclidean-ish (chamfer 3-4, in pixels) distance from each inside pixel to the nearest outside pixel or the border. */
function chamfer(inside: Uint8Array, w: number, h: number): Float32Array {
  const d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = inside[i] ? 1e9 : 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!inside[i]) continue;
      let v = d[i]!;
      v = Math.min(v, x > 0 ? d[i - 1]! + 3 : 3, y > 0 ? d[i - w]! + 3 : 3);
      v = Math.min(v, x > 0 && y > 0 ? d[i - w - 1]! + 4 : 4, x < w - 1 && y > 0 ? d[i - w + 1]! + 4 : 4);
      d[i] = v;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!inside[i]) continue;
      let v = d[i]!;
      v = Math.min(v, x < w - 1 ? d[i + 1]! + 3 : 3, y < h - 1 ? d[i + w]! + 3 : 3);
      v = Math.min(v, x < w - 1 && y < h - 1 ? d[i + w + 1]! + 4 : 4, x > 0 && y < h - 1 ? d[i + w - 1]! + 4 : 4);
      d[i] = v;
    }
  }
  for (let i = 0; i < w * h; i++) d[i] = d[i]! / 3;
  return d;
}

/** A separable gaussian blur of `sigma` pixels, averaging only pixels inside `mask` (null: all). */
function blurMasked(src: Float32Array, mask: Uint8Array | null, w: number, h: number, sigma: number): Float32Array {
  if (sigma <= 0.05) return src.slice();
  const r = Math.max(1, Math.ceil(sigma * 2.5));
  const k = new Float32Array(2 * r + 1);
  for (let i = -r; i <= r; i++) k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  const pass = (a: Float32Array, dx: number, dy: number): Float32Array => {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0, c = 0;
        for (let i = -r; i <= r; i++) {
          const xx = x + i * dx, yy = y + i * dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (mask && !mask[j]) continue;
          s += a[j]! * k[i + r]!;
          c += k[i + r]!;
        }
        out[y * w + x] = c > 0 ? s / c : 0;
      }
    }
    return out;
  };
  return pass(pass(src, 1, 0), 0, 1);
}

/**
 * The fallback depth of one frame (the contract's formula), worked at the
 * strip cell's size: `rgba` is the frame (w x h RGBA, rows top-down).
 * Returns cellW x cellH values in 0..1 (depth / UNIT_DEPTH_MAX, rows
 * top-down), 0 outside the frame's main shape. Pure, for tests.
 */
export function unitFallbackDepth(rgba: ArrayLike<number>, w: number, h: number): { cellW: number; cellH: number; data: Float32Array } {
  const [cw, ch] = cellSize(w, h);
  const n = cw * ch;
  const alpha = new Float32Array(n), lum = new Float32Array(n);
  // Area-average the frame down to the cell (alpha, and brightness of the opaque pixels).
  const sx = w / cw, sy = h / ch;
  for (let cy = 0; cy < ch; cy++) {
    const y0 = Math.floor(cy * sy), y1 = Math.max(y0 + 1, Math.floor((cy + 1) * sy));
    for (let cx = 0; cx < cw; cx++) {
      const x0 = Math.floor(cx * sx), x1 = Math.max(x0 + 1, Math.floor((cx + 1) * sx));
      let a = 0, l = 0, la = 0, c = 0;
      for (let y = y0; y < y1 && y < h; y++) {
        for (let x = x0; x < x1 && x < w; x++) {
          const i = (y * w + x) * 4;
          const al = rgba[i + 3]! / 255;
          a += al;
          l += ((rgba[i]! * 0.3 + rgba[i + 1]! * 0.55 + rgba[i + 2]! * 0.15) / 255) * al;
          la += al;
          c++;
        }
      }
      alpha[cy * cw + cx] = c ? a / c : 0;
      lum[cy * cw + cx] = la > 0 ? l / la : 0;
    }
  }
  const inside = new Uint8Array(n);
  for (let i = 0; i < n; i++) inside[i] = alpha[i]! >= 0.5 ? 1 : 0;
  keepMainShape(inside, cw, ch);
  const out = new Float32Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) count += inside[i]!;
  if (count === 0) return { cellW: cw, cellH: ch, data: out };
  // The bulge: square root of the distance to the edge over its 98th percentile.
  const d = chamfer(inside, cw, ch);
  const ds: number[] = [];
  for (let i = 0; i < n; i++) if (inside[i]) ds.push(d[i]!);
  ds.sort((a, b) => a - b);
  const p98 = Math.max(1e-3, ds[Math.min(ds.length - 1, Math.floor(ds.length * 0.98))]!);
  // Detail: brightness blurred finely minus blurred coarsely (frame pixels, scaled to the cell).
  const scale = ch / h;
  const fine = blurMasked(lum, inside, cw, ch, UNIT_DEPTH_FORMULA.fineBlur * scale);
  const coarse = blurMasked(lum, inside, cw, ch, UNIT_DEPTH_FORMULA.coarseBlur * scale);
  const F = UNIT_DEPTH_FORMULA;
  for (let i = 0; i < n; i++) {
    if (!inside[i]) continue;
    const bulge = Math.sqrt(Math.min(1, d[i]! / p98));
    out[i] = Math.max(0, Math.min(UNIT_DEPTH_MAX, F.bulge * bulge + F.detail * (fine[i]! - coarse[i]!)));
  }
  const blurred = blurMasked(out, null, cw, ch, Math.max(1, h * F.blur) * scale);
  for (let i = 0; i < n; i++) out[i] = inside[i] ? Math.min(1, blurred[i]! / UNIT_DEPTH_MAX) : 0;
  return { cellW: cw, cellH: ch, data: out };
}

/** Bilinear sample of a cell (rows top-down) at cell pixel coordinates (centres at +0.5). */
function sampleCell(c: { cellW: number; cellH: number; data: ArrayLike<number> }, x: number, y: number): number {
  const fx = Math.max(0, Math.min(c.cellW - 1, x - 0.5)), fy = Math.max(0, Math.min(c.cellH - 1, y - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const x1 = Math.min(c.cellW - 1, x0 + 1), y1 = Math.min(c.cellH - 1, y0 + 1);
  const tx = fx - x0, ty = fy - y0;
  const at = (xx: number, yy: number) => c.data[yy * c.cellW + xx]!;
  return (at(x0, y0) * (1 - tx) + at(x1, y0) * tx) * (1 - ty) + (at(x0, y1) * (1 - tx) + at(x1, y1) * tx) * ty;
}

/**
 * Writes a cell (rows top-down, 0..1) into the depth texture's data over a
 * frame's rect (texture rows go up, v0 is the frame's bottom edge).
 */
export function blitCell(
  data: Uint8Array, TW: number, TH: number, f: Pick<SpriteFrame, 'u0' | 'v0' | 'u1' | 'v1'>,
  cell: { cellW: number; cellH: number; data: ArrayLike<number> },
): void {
  const tx0 = Math.ceil(f.u0 * TW - 0.5), tx1 = Math.floor(f.u1 * TW - 0.5);
  const ty0 = Math.ceil(f.v0 * TH - 0.5), ty1 = Math.floor(f.v1 * TH - 0.5);
  for (let ty = ty0; ty <= ty1; ty++) {
    if (ty < 0 || ty >= TH) continue;
    // Share of the frame from its top edge.
    const fy = (f.v1 - (ty + 0.5) / TH) / (f.v1 - f.v0);
    for (let tx = tx0; tx <= tx1; tx++) {
      if (tx < 0 || tx >= TW) continue;
      const fx = ((tx + 0.5) / TW - f.u0) / (f.u1 - f.u0);
      data[ty * TW + tx] = Math.round(Math.max(0, Math.min(1, sampleCell(cell, fx * cell.cellW, fy * cell.cellH))) * 255);
    }
  }
}

/** The unit depth texture, and which atlas frames it covers. */
export interface UnitDepth {
  texture: THREE.DataTexture;
  /** Every unit frame (the router draws these as relief). */
  frames: Set<SpriteFrame>;
  /** Picture id -> 'fallback' or the strip it came from, filled in as strips load. */
  sources: Map<string, string>;
  /** Picture id -> its cells, for ?debug=anims (rows top-down, 0..1). */
  cells: Map<string, { cellW: number; cellH: number; data: Float32Array }[]>;
  /** Resolves once every strip has loaded (or failed and kept its fallback). */
  ready: Promise<void>;
}

/**
 * Builds the unit depth texture. Must run while the packed atlas still has
 * its pixels (before EntityView builds the stage 11 depth map, which drops
 * them).
 */
export function buildUnitDepth(packed: PackedAtlas, atlas: Atlas | null): UnitDepth {
  const TW = Math.max(1, Math.round(packed.width * UNIT_DEPTH_SCALE)), TH = Math.max(1, Math.round(packed.height * UNIT_DEPTH_SCALE));
  const data = new Uint8Array(TW * TH);
  const frames = new Set<SpriteFrame>();
  const sources = new Map<string, string>();
  const cells = new Map<string, { cellW: number; cellH: number; data: Float32Array }[]>();
  const W = packed.width, H = packed.height;
  const px = packed.pixels;
  const pics = unitPictures(atlas);
  for (const id of pics.keys()) {
    const set = packed.sets.get(id);
    if (!set) continue;
    sources.set(id, 'fallback');
    const list: { cellW: number; cellH: number; data: Float32Array }[] = [];
    for (const f of set.frames) {
      if (!f) continue;
      frames.add(f);
      if (!px) { list.push({ ...cellDims(f), data: new Float32Array(cellDims(f).cellW * cellDims(f).cellH) }); continue; }
      const x0 = Math.round(f.u0 * W), y0 = Math.round(f.v0 * H);
      // The packed pixels run bottom row first: copy the frame top-down.
      const rgba = new Uint8Array(f.w * f.h * 4);
      for (let y = 0; y < f.h; y++) {
        const row = (y0 + f.h - 1 - y) * W + x0;
        rgba.set(px.subarray(row * 4, (row + f.w) * 4), y * f.w * 4);
      }
      const cell = unitFallbackDepth(rgba, f.w, f.h);
      list.push(cell);
      blitCell(data, TW, TH, f, cell);
    }
    cells.set(id, list);
  }
  const texture = new THREE.DataTexture(data, TW, TH, THREE.RedFormat, THREE.UnsignedByteType);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  // The pipeline's strips (or hand-made ones it passes on) replace the fallback where they exist.
  const loads = [...pics].filter(([id, s]) => s && packed.sets.has(id)).map(async ([id, s]) => {
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      if (typeof Image === 'undefined') { resolve(null); return; }
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = `${ASSET_BASE}${s!.file}`;
    });
    if (!img) return;
    const set = packed.sets.get(id)!;
    const n = set.frames.length;
    const cw = s!.cellW, ch = s!.cellH;
    const c = document.createElement('canvas');
    c.width = cw * n;
    c.height = ch;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0, cw * n, ch);
    const d = g.getImageData(0, 0, cw * n, ch).data;
    const list: { cellW: number; cellH: number; data: Float32Array }[] = [];
    set.frames.forEach((f, k) => {
      const cell = { cellW: cw, cellH: ch, data: new Float32Array(cw * ch) };
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) cell.data[y * cw + x] = d[(y * cw * n + k * cw + x) * 4]! / 255;
      list.push(cell);
      blitCell(data, TW, TH, f, cell);
    });
    cells.set(id, list);
    sources.set(id, s!.file);
    texture.needsUpdate = true;
  });
  return { texture, frames, sources, cells, ready: Promise.all(loads).then(() => undefined) };
}

function cellDims(f: SpriteFrame): { cellW: number; cellH: number } {
  const [cellW, cellH] = cellSize(f.w, f.h);
  return { cellW, cellH };
}
