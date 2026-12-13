// Stage 11g (T): the v7 building textures of tools/art7.mjs
// (public/assets/buildings7/): every batch 1 texture processed, tiles that
// wrap with no visible seam, decals with alpha and trimmed, a 48-colour
// palette every texel is in (tribe-masked texels are the grey key), masks
// and glow maps present.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { DECALS, PALETTE_SIZE, TILES, seamRatio } from '../../tools/art7.mjs';

const ROOT = join(__dirname, '../..');
const OUT = join(ROOT, 'public/assets/buildings7');
const RAW = join(ROOT, 'art/raw/v7');

interface Entry { file: string; size: [number, number]; mask?: string; glow?: string; wrap?: 'x' }
const json = JSON.parse(readFileSync(join(OUT, 'textures.json'), 'utf8')) as {
  palette: string[]; tiles: Record<string, Entry>; decals: Record<string, Entry>;
};

/** RGBA pixels of an output PNG. */
const rgba = async (file: string) => {
  const { data, info } = await sharp(join(OUT, file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
};
const grey = async (file: string) => {
  const { data, info } = await sharp(join(OUT, file)).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
};

const BATCH1_TILES = ['thatch', 'logs', 'bark', 'planks', 'rope', 'stones', 'band_blue'];
const BATCH1_DECALS = ['thatch_fringe', 'banner_door', 'window', 'feather_blue', 'feather_teal', 'feather_cream', 'crown_band', 'lantern'];
/** Seam limits: the wrap's line step against the tile's 90th percentile step, and an edge strip's brightness (see seamRatio). */
const SEAM_P90_MAX = 1.2;
const SEAM_BAND_MAX = 1.0;

describe('stage 11g textures: every batch 1 texture', () => {
  it('has its raw art and is processed', () => {
    // 11h(F): batch 2 is added on top (tests/tools/art11h.test.ts).
    expect(Object.keys(TILES)).toEqual(expect.arrayContaining(BATCH1_TILES));
    expect(Object.keys(DECALS)).toEqual(expect.arrayContaining(BATCH1_DECALS));
    for (const id of [...BATCH1_TILES, ...BATCH1_DECALS]) expect(existsSync(join(RAW, `${id}.png`)), id).toBe(true);
    for (const id of BATCH1_TILES) {
      expect(json.tiles[id]?.file, id).toBe(`tiles/${id}.png`);
      expect(existsSync(join(OUT, `tiles/${id}.png`)), id).toBe(true);
      expect(existsSync(join(OUT, `tiles/${id}_preview.png`)), id).toBe(true);
    }
    for (const id of BATCH1_DECALS) {
      expect(json.decals[id]?.file, id).toBe(`decals/${id}.png`);
      expect(existsSync(join(OUT, `decals/${id}.png`)), id).toBe(true);
    }
  });

  it('tiles have the contract sizes and previews are 2×2', async () => {
    for (const id of BATCH1_TILES) {
      const want = id === 'rope' ? [64, 64] : id === 'band_blue' ? [128, 64] : [128, 128];
      const t = await rgba(`tiles/${id}.png`);
      expect([t.w, t.h], id).toEqual(want);
      expect(json.tiles[id]!.size, id).toEqual(want);
      const p = await rgba(`tiles/${id}_preview.png`);
      expect([p.w, p.h], id).toEqual([want[0]! * 2, want[1]! * 2]);
    }
  });

  it('tiles wrap with no visible seam', async () => {
    for (const id of BATCH1_TILES) {
      const t = await rgba(`tiles/${id}.png`);
      const axes = json.tiles[id]!.wrap === 'x' ? [0] : [0, 1];
      for (const axis of axes) {
        const s = seamRatio(t, axis);
        expect(s.p90, `${id} ${'xy'[axis]} step`).toBeLessThan(SEAM_P90_MAX);
        expect(s.band, `${id} ${'xy'[axis]} edge strip`).toBeLessThan(SEAM_BAND_MAX);
      }
    }
  });

  it('the seam blend removed the edges some tiles arrived with', () => {
    // As delivered (cropped and shrunk), bark has a dark strip down its sides
    // and planks a column of nail holes at both ends: both edge strips stand
    // out (band over 1). The output's are under the limit (checked above).
    const seam = (id: string) => (json.tiles[id] as unknown as { seam: { before: { band: number[] }; after: { band: number[] } } }).seam;
    expect(seam('bark').before.band[0]).toBeGreaterThan(SEAM_BAND_MAX);
    expect(seam('planks').before.band[0]).toBeGreaterThan(SEAM_BAND_MAX);
    expect(seam('bark').after.band[0]).toBeLessThan(SEAM_BAND_MAX);
    expect(seam('planks').after.band[0]).toBeLessThan(SEAM_BAND_MAX);
  });

  it('decals have alpha and are trimmed', async () => {
    for (const id of BATCH1_DECALS) {
      const d = await rgba(`decals/${id}.png`);
      expect([d.w, d.h], id).toEqual(json.decals[id]!.size);
      let clear = 0, solid = 0;
      for (let p = 3; p < d.data.length; p += 4) {
        expect(d.data[p] === 0 || d.data[p] === 255, `${id} alpha is hard`).toBe(true);
        if (d.data[p] === 0) clear++; else solid++;
      }
      expect(clear, `${id} has transparent texels`).toBeGreaterThan(0);
      expect(solid, `${id} has opaque texels`).toBeGreaterThan(d.w * d.h * 0.2);
      const a = (x: number, y: number) => d.data[(y * d.w + x) * 4 + 3]!;
      const rowUsed = (y: number) => { for (let x = 0; x < d.w; x++) if (a(x, y)) return true; return false; };
      const colUsed = (x: number) => { for (let y = 0; y < d.h; y++) if (a(x, y)) return true; return false; };
      expect(rowUsed(0) && rowUsed(d.h - 1) && colUsed(0) && colUsed(d.w - 1), `${id} trimmed`).toBe(true);
    }
  });

  it('the palette has 48 colours and every texel is in it (masked texels are grey)', async () => {
    expect(PALETTE_SIZE).toBe(48);
    expect(json.palette.length).toBe(48);
    expect(new Set(json.palette).size).toBe(48);
    const pal = new Set(json.palette.map((h) => Number.parseInt(h.slice(1), 16)));
    const check = async (file: string, maskFile?: string) => {
      const img = await rgba(file);
      const mask = maskFile ? await grey(maskFile) : null;
      if (mask) expect([mask.w, mask.h], file).toEqual([img.w, img.h]);
      let off = 0, masked = 0;
      for (let i = 0; i < img.w * img.h; i++) {
        const p = i * 4;
        if (img.data[p + 3] === 0) continue;
        const r = img.data[p]!, g = img.data[p + 1]!, b = img.data[p + 2]!;
        if (mask && mask.data[i]! > 127) {
          masked++;
          if (!(r === g && g === b && r > 0)) off++;
        } else if (!pal.has((r << 16) | (g << 8) | b)) off++;
      }
      expect(off, `${file}: texels off the palette`).toBe(0);
      if (mask) expect(masked, `${file}: masked texels`).toBeGreaterThan(0);
    };
    for (const [, e] of Object.entries(json.tiles)) await check(e.file, e.mask);
    for (const [, e] of Object.entries(json.decals)) await check(e.file, e.mask);
  });

  it('band_blue and banner_door have tribe masks; window and lantern glow maps', async () => {
    for (const [kind, id] of [['tiles', 'band_blue'], ['decals', 'banner_door']] as const) {
      const e = json[kind][id]!;
      expect(e.mask, id).toBe(`mask/${id}.png`);
      const m = await grey(e.mask!);
      let on = 0;
      for (const v of m.data) { expect(v === 0 || v === 255, `${id} mask is 0 or 255`).toBe(true); if (v) on++; }
      // The royal-blue cloth: about half the band, a good part of the banner's diamond.
      expect(on / m.data.length, id).toBeGreaterThan(id === 'band_blue' ? 0.3 : 0.03);
      expect(on / m.data.length, id).toBeLessThan(0.8);
    }
    for (const id of ['window', 'lantern']) {
      const e = json.decals[id]!;
      expect(e.glow, id).toBe(`glow/${id}.png`);
      const g = await grey(e.glow!);
      const d = await rgba(e.file);
      expect([g.w, g.h], id).toEqual([d.w, d.h]);
      let lit = 0, outside = 0;
      for (let i = 0; i < g.data.length; i++) {
        if (g.data[i]! > 64) lit++;
        if (g.data[i]! > 0 && d.data[i * 4 + 3] === 0) outside++;
      }
      expect(lit, `${id} glowing texels`).toBeGreaterThan(10);
      expect(lit / g.data.length, `${id} glow is the light, not the whole decal`).toBeLessThan(0.4);
      expect(outside, `${id} glow outside the decal`).toBe(0);
    }
    // No other batch 1 decal is masked or glows.
    for (const [id, e] of Object.entries(json.decals).filter(([k]) => BATCH1_DECALS.includes(k))) {
      if (id !== 'banner_door') expect(e.mask, id).toBeUndefined();
      if (id !== 'window' && id !== 'lantern') expect(e.glow, id).toBeUndefined();
    }
  });
});
