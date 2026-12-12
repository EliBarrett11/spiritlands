// Stage 11d (art pipeline): the unit depth strips. Every unit animation
// sheet and every unit still in the atlas has a strip of one cell per frame
// (round(frame / 3)), zero wherever the frame's alpha scaled to the cell is
// under 128, and non-zero inside every kept region (all but specks under 2%
// of the largest region).
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
// @ts-expect-error: plain ES module without types
import { areaResample, cellAlpha, unitDepthCell, unitDepthFull, unitDepthCellPixels, euclideanDistance, largestRegion, keptRegions, fillPinholes } from '../../tools/art3d.mjs';

const root = join(__dirname, '..', '..');
const assets = join(root, 'public/assets');
const atlas = JSON.parse(readFileSync(join(assets, 'atlas.json'), 'utf8'));

interface Img { w: number; h: number; data: Uint8ClampedArray }
interface Entry { file: string; w: number; h: number; frames: { x: number; y: number; w: number; h: number }[]; depth?: { file: string; cellW: number; cellH: number; max: number } }

const ROLES = ['kin', 'spiritcaller', 'spearbearer', 'emberthrower', 'truthsinger', 'shade', 'wanderer'];
const sheets: [string, Entry][] = Object.entries(atlas.animations as Record<string, { category: string; file: string; frameW: number; frameH: number; frames: Entry['frames']; depth?: Entry['depth'] }>)
  .filter(([, a]) => a.category === 'unit')
  .map(([id, a]) => [id, { file: a.file, w: a.frameW, h: a.frameH, frames: a.frames, depth: a.depth }]);
const stills: [string, Entry][] = Object.entries(atlas.sprites as Record<string, { category: string; file: string; w: number; h: number; depth?: Entry['depth'] }>)
  .filter(([, s]) => s.category === 'unit')
  .map(([id, s]) => [id, { file: s.file, w: s.w, h: s.h, frames: [{ x: 0, y: 0, w: s.w, h: s.h }], depth: s.depth }]);
const all = [...sheets, ...stills];

async function rgba(file: string): Promise<Img> {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, data: new Uint8ClampedArray(data) };
}
async function grey(file: string): Promise<{ w: number; h: number; data: Uint8Array }> {
  const { data, info } = await sharp(file).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, data: new Uint8Array(data) };
}
function cut(img: Img, x0: number, y0: number, w: number, h: number): Img {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) out.set(img.data.subarray(((y0 + y) * img.w + x0) * 4, ((y0 + y) * img.w + x0 + w) * 4), y * w * 4);
  return { w, h, data: out };
}

describe('stage 11d art: unit depth strips', () => {
  it('covers every role, every unit sheet and every unit still the client draws', () => {
    for (const r of ROLES) expect(sheets.some(([id]) => id.startsWith(r + '_')), r).toBe(true);
    for (const id of ['kin_idle', 'spiritcaller_idle', 'spearbearer_idle', 'emberthrower_idle', 'truthsinger_idle', 'shade_idle', 'wanderer_idle']) {
      expect(atlas.sprites[id]?.depth, id).toBeTruthy();
    }
    expect(sheets.length).toBeGreaterThan(60);
    for (const [id, e] of all) {
      expect(e.depth, id).toBeTruthy();
      expect(e.depth!.file).toBe(`depth/units/${id}.png`);
      expect(e.depth!.max).toBe(1.2);
      expect([e.depth!.cellW, e.depth!.cellH]).toEqual([Math.round(e.w / 3), Math.round(e.h / 3)]);
      expect(existsSync(join(assets, e.depth!.file)), id).toBe(true);
      expect(existsSync(join(root, 'art', e.depth!.file)), `art copy of ${id}`).toBe(true);
    }
  });

  it('every strip is frames x cell, zero outside the figure and non-zero inside the body', async () => {
    await Promise.all(all.map(async ([id, e]) => {
      const d = e.depth!;
      const strip = await grey(join(assets, d.file));
      expect([strip.w, strip.h], id).toEqual([d.cellW * e.frames.length, d.cellH]);
      const sheet = await rgba(join(assets, e.file));
      e.frames.forEach((f, k) => {
        const frame = cut(sheet, f.x, f.y, f.w, f.h);
        const ac: Float32Array = cellAlpha(frame, d.cellW, d.cellH);
        // The frame's kept shape (every 8-connected alpha >= 128 region of at least 2% of the largest) scaled to the cell.
        const main: Float32Array = areaResample(Float32Array.from(keptRegions(frame) as Uint8Array), f.w, f.h, d.cellW, d.cellH);
        let body = 0, bodyLit = 0, outsideLit = 0, peak = 0, inside = 0;
        for (let y = 0; y < d.cellH; y++) for (let x = 0; x < d.cellW; x++) {
          const i = y * d.cellW + x;
          const v = strip.data[y * strip.w + k * d.cellW + x]!;
          if (ac[i]! < 128) { if (v) outsideLit++; continue; }
          inside++;
          peak = Math.max(peak, v);
          if (main[i]! * 255 < 128) continue;
          body++;
          if (v) bodyLit++;
        }
        expect(outsideLit, `${id} frame ${k}: depth outside the figure`).toBe(0);
        expect(body, `${id} frame ${k}`).toBeGreaterThan(20);
        expect(bodyLit, `${id} frame ${k}: figure pixels without depth`).toBe(body);
        // Only specks may be left without depth.
        expect(inside - bodyLit, `${id} frame ${k}: figure pixels without depth`).toBeLessThanOrEqual(Math.max(3, inside * 0.03));
        // The body's middle is pushed well forward (bulge 1 is 0.9, stored 0.75 x 255).
        expect(peak, `${id} frame ${k}: deepest point`).toBeGreaterThan(130);
      });
    }));
  });

  it("gives the Shieldbearer's flung shield and blade their own depth (ragdoll)", async () => {
    const e = atlas.animations.spearbearer_ragdoll;
    const d = e.depth;
    const sheet = await rgba(join(assets, e.file));
    const strip = await grey(join(assets, d.file));
    let frames = 0;
    e.frames.forEach((f: { x: number; y: number; w: number; h: number }, k: number) => {
      const frame = cut(sheet, f.x, f.y, f.w, f.h);
      const kept: Uint8Array = keptRegions(frame), main: Uint8Array = largestRegion(frame);
      // The pieces apart from the body: the shield and the blade.
      const piece = new Float32Array(kept.length);
      let area = 0;
      for (let i = 0; i < kept.length; i++) if (kept[i] && !main[i]) { piece[i] = 1; area++; }
      if (area < 0.1 * f.w * f.h * 0.05) return;
      frames++;
      const pc: Float32Array = areaResample(piece, f.w, f.h, d.cellW, d.cellH);
      const ac: Float32Array = cellAlpha(frame, d.cellW, d.cellH);
      let n = 0, lit = 0, peak = 0;
      for (let y = 0; y < d.cellH; y++) for (let x = 0; x < d.cellW; x++) {
        const i = y * d.cellW + x;
        if (pc[i]! < 0.5 || ac[i]! < 128) continue;
        const v = strip.data[y * strip.w + k * d.cellW + x]!;
        n++;
        if (v) lit++;
        peak = Math.max(peak, v);
      }
      expect(n, `frame ${k}`).toBeGreaterThan(10);
      expect(lit, `frame ${k}: shield and blade pixels with depth`).toBe(n);
      expect(peak, `frame ${k}: the shield bulges`).toBeGreaterThan(100);
    });
    // The shield is flung clear of the body in every frame.
    expect(frames).toBe(e.frames.length);
  });

  it('uses the exact Euclidean distance and drops only specks', () => {
    const w = 13, h = 11;
    const img: Img = { w, h, data: new Uint8ClampedArray(w * h * 4) };
    for (let y = 1; y < 10; y++) for (let x = 1; x < 10; x++) img.data[(y * w + x) * 4 + 3] = 255;
    img.data[(4 * w + 11) * 4 + 3] = 255; // a speck
    const m: Uint8Array = largestRegion(img);
    expect(m[4 * w + 11]).toBe(0);
    // A one-pixel speck is under 2% of the 81 px square: dropped by keptRegions too; a 2 px piece is kept.
    expect((keptRegions(img) as Uint8Array)[4 * w + 11]).toBe(0);
    img.data[(5 * w + 11) * 4 + 3] = 255;
    expect((keptRegions(img) as Uint8Array)[4 * w + 11]).toBe(1);
    img.data[(5 * w + 11) * 4 + 3] = 0;
    expect(m[4 * w + 4]).toBe(1);
    const d: Float32Array = euclideanDistance(m, w, h);
    expect(d[4 * w + 4]).toBeCloseTo(4);
    expect(d[1 * w + 1]).toBeCloseTo(1);
    expect(d[0]).toBe(0);
    // A pin-hole is filled for the distance only.
    const holed = Uint8Array.from(m);
    holed[4 * w + 4] = 0;
    const filled: Uint8Array = fillPinholes(holed, w, h);
    expect(filled[4 * w + 4]).toBe(1);
    expect(filled[4 * w + 11]).toBe(0);
  });

  it('follows the formula: a disc is a rounded bulge, 0 outside, peak 0.9 before detail', () => {
    const w = 60, h = 60;
    const img: Img = { w, h, data: new Uint8ClampedArray(w * h * 4) };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (Math.hypot(x - 29.5, y - 29.5) > 22) continue;
      const p = (y * w + x) * 4;
      img.data[p] = img.data[p + 1] = img.data[p + 2] = 128;
      img.data[p + 3] = 255;
    }
    const { depth, mask } = unitDepthFull(img);
    expect(depth[30 * w + 30]).toBeCloseTo(0.9, 1);
    expect(depth[0]).toBe(0);
    // Rises from the rim toward the middle.
    expect(depth[30 * w + 10]!).toBeLessThan(depth[30 * w + 20]!);
    expect(mask[30 * w + 30]).toBe(1);
    const [cw, ch] = unitDepthCell(w, h);
    const cell: Uint8Array = unitDepthCellPixels(img, cw, ch);
    expect(cell[10 * cw + 10]).toBeGreaterThan(170);
    expect(cell[0]).toBe(0);
  });
});
