// Stage 11h (F): the v7 batch 2 textures of tools/art7.mjs. All 34 raw
// files are processed; batch 2's tiles wrap with no visible seam, its decals
// are keyed and trimmed; the toned tiles (clay darker and browner than
// clay_hot, sand toward the planet's dry earth), the tribe masks on the
// royal-blue cloth and the glow maps (clay_hot's cracks, the cyan spirit
// light) are there. The palette and alpha checks of art11g.test.ts run over
// every texture in textures.json, batch 2 included.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { DECALS, TILES, seamRatio } from '../../tools/art7.mjs';

const ROOT = join(__dirname, '../..');
const OUT = join(ROOT, 'public/assets/buildings7');
const RAW = join(ROOT, 'art/raw/v7');

interface Entry { file: string; size: [number, number]; mask?: string; glow?: string; glowColour?: 'self'; wrap?: 'x' }
const json = JSON.parse(readFileSync(join(OUT, 'textures.json'), 'utf8')) as { tiles: Record<string, Entry>; decals: Record<string, Entry> };

const rgba = async (file: string) => {
  const { data, info } = await sharp(join(OUT, file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
};
const grey = async (file: string) => {
  const { data, info } = await sharp(join(OUT, file)).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
};
const mean = (img: { data: ArrayLike<number> }) => {
  const m = [0, 0, 0];
  let n = 0;
  for (let p = 0; p < img.data.length; p += 4) { if (!img.data[p + 3]) continue; for (let c = 0; c < 3; c++) m[c] += img.data[p + c]!; n++; }
  return m.map((v) => v / n);
};

const BATCH2_TILES = ['woven', 'stone_floor', 'standing_stone', 'clay', 'clay_hot', 'sand', 'cloth_blue', 'patchwork', 'wet_wood'];
const BATCH2_DECALS = ['banner_tall', 'canoe_top', 'crossed_spears', 'diamond_glyph', 'flame_cyan', 'pennant', 'spiral', 'spirit_eye', 'target', 'totem_face'];

describe('stage 11h textures: v7 batch 2', () => {
  it('processes every raw v7 file (34), each as a tile or a decal', () => {
    const raw = readdirSync(RAW).filter((f) => f.endsWith('.png')).map((f) => f.slice(0, -4)).sort();
    expect(raw.length).toBe(34);
    const done = [...Object.keys(json.tiles), ...Object.keys(json.decals)].sort();
    expect(done).toEqual(raw);
    expect(Object.keys(TILES)).toEqual(expect.arrayContaining(BATCH2_TILES));
    expect(Object.keys(DECALS)).toEqual(expect.arrayContaining(BATCH2_DECALS));
    for (const id of BATCH2_TILES) expect(existsSync(join(OUT, `tiles/${id}_preview.png`)), id).toBe(true);
  });

  it('batch 2 tiles are 128² and wrap with no visible seam', async () => {
    for (const id of BATCH2_TILES) {
      const t = await rgba(`tiles/${id}.png`);
      expect([t.w, t.h], id).toEqual([128, 128]);
      for (const axis of [0, 1]) {
        const s = seamRatio(t, axis);
        expect(s.p90, `${id} ${'xy'[axis]} step`).toBeLessThan(1.2);
        expect(s.band, `${id} ${'xy'[axis]} edge strip`).toBeLessThan(1.0);
      }
    }
  });

  it('batch 2 decals are keyed, hard-edged and trimmed', async () => {
    for (const id of BATCH2_DECALS) {
      const d = await rgba(`decals/${id}.png`);
      expect([d.w, d.h], id).toEqual(json.decals[id]!.size);
      let clear = 0;
      for (let p = 3; p < d.data.length; p += 4) { expect(d.data[p] === 0 || d.data[p] === 255, id).toBe(true); if (!d.data[p]) clear++; }
      expect(clear, `${id} has transparent texels`).toBeGreaterThan(0);
      const a = (x: number, y: number) => d.data[(y * d.w + x) * 4 + 3]!;
      const rowUsed = (y: number) => { for (let x = 0; x < d.w; x++) if (a(x, y)) return true; return false; };
      const colUsed = (x: number) => { for (let y = 0; y < d.h; y++) if (a(x, y)) return true; return false; };
      expect(rowUsed(0) && rowUsed(d.h - 1) && colUsed(0) && colUsed(d.w - 1), `${id} trimmed`).toBe(true);
    }
  });

  it('clay is darker and browner than clay_hot; sand is toned toward dry earth', async () => {
    const [cr, cg, cb] = mean(await rgba('tiles/clay.png'));
    const [hr, hg, hb] = mean(await rgba('tiles/clay_hot.png'));
    expect(cr! + cg! + cb!).toBeLessThan(hr! + hg! + hb! - 30);
    // Browner: less saturated (max - min smaller relative to brightness).
    const sat = (r: number, g: number, b: number) => (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(r, g, b);
    expect(sat(cr!, cg!, cb!)).toBeLessThan(sat(hr!, hg!, hb!) - 0.1);
    const s = mean(await rgba('tiles/sand.png'));
    // The raw sand averages (224, 136, 59); the planet's earth (135, 60, 22): it must be well on the way.
    expect(s[0]!).toBeLessThan(200);
    expect(s[1]!).toBeLessThan(115);
  });

  it('the royal-blue cloth has tribe masks', async () => {
    const want: Record<string, [string, number, number]> = {
      cloth_blue: ['tiles', 0.5, 0.98], patchwork: ['tiles', 0.25, 0.75], banner_tall: ['decals', 0.2, 0.85], pennant: ['decals', 0.2, 0.85],
    };
    for (const [id, [kind, lo, hi]] of Object.entries(want)) {
      const e = json[kind as 'tiles' | 'decals'][id]!;
      expect(e.mask, id).toBe(`mask/${id}.png`);
      const m = await grey(e.mask!);
      const d = await rgba(e.file);
      let on = 0, solid = 0;
      for (let i = 0; i < m.data.length; i++) { if (d.data[i * 4 + 3]) solid++; if (m.data[i]) on++; }
      expect(on / solid, id).toBeGreaterThan(lo);
      expect(on / solid, id).toBeLessThan(hi);
    }
  });

  it('glow maps: clay_hot cracks (warm), and the cyan spirit light in its own colour', async () => {
    const want: Record<string, ['tiles' | 'decals', number, number, boolean]> = {
      clay_hot: ['tiles', 0.01, 0.15, false], flame_cyan: ['decals', 0.3, 1, true], spiral: ['decals', 0.01, 0.4, true],
      totem_face: ['decals', 0.003, 0.2, true], diamond_glyph: ['decals', 0.01, 0.4, true],
    };
    for (const [id, [kind, lo, hi, self]] of Object.entries(want)) {
      const e = json[kind][id]!;
      expect(e.glow, id).toBe(`glow/${id}.png`);
      expect(e.glowColour === 'self', id).toBe(self);
      const g = await grey(e.glow!);
      const d = await rgba(e.file);
      expect([g.w, g.h], id).toEqual([d.w, d.h]);
      let lit = 0, solid = 0;
      for (let i = 0; i < g.data.length; i++) { if (d.data[i * 4 + 3]) solid++; if (g.data[i]! > 64) lit++; }
      expect(lit / solid, id).toBeGreaterThan(lo);
      expect(lit / solid, id).toBeLessThan(hi);
    }
  });
});
