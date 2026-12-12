// Stage 11f (K): the baked buildings of tools/bake11f.mjs (public/assets/baked6/):
// charts that don't overlap, no seam through a keep-together area, no
// magenta or empty texel in any baked atlas, and meshes whose UVs land in
// their charts.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { BAKED_STRIDE, type Baked6Debug, type Baked6Info, parseBaked } from '../../src/client/proxy/v6';
import { IDS6 } from '../../src/client/proxy/library';

const ROOT = join(__dirname, '../..');
const PUB = join(ROOT, 'public/assets');
const PAD = 4;
const gameOf = (id: string) => JSON.parse(readFileSync(join(PUB, `baked6/${id}.json`), 'utf8')) as Baked6Info;
const infoOf = (id: string) => {
  const g = gameOf(id);
  return { ...g, ...(JSON.parse(readFileSync(join(PUB, g.debug!), 'utf8')) as Baked6Debug) };
};
/** Bytes a quality downloads for one building: its json, mesh and two atlases. */
const download = (id: string, lod: 'high' | 'low') => {
  const g = gameOf(id);
  const files = [`baked6/${id}.json`, g.meshes[lod], lod === 'high' ? g.textures.colour : g.textures.colourLow, lod === 'high' ? g.textures.maps : g.textures.mapsLow];
  return files.reduce((n, f) => n + statSync(join(PUB, f)).size, 0);
};
const raw = async (file: string) => {
  const { data, info } = await sharp(join(PUB, file)).raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, ch: info.channels, d: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
};
const binOf = (file: string) => {
  const b = readFileSync(join(PUB, file));
  return parseBaked(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};

describe('stage 11f bake: every building', () => {
  it('is baked', () => {
    for (const id of IDS6) expect(existsSync(join(PUB, `baked6/${id}.json`)), id).toBe(true);
  });

  it('downloads at most 3 MB on High and 1 MB on Low, and the game json holds no debug data', () => {
    for (const id of IDS6) {
      expect(download(id, 'high'), `${id} high`).toBeLessThanOrEqual(3e6);
      expect(download(id, 'low'), `${id} low`).toBeLessThanOrEqual(1e6);
      const g = gameOf(id) as unknown as Record<string, unknown>;
      for (const k of ['charts', 'seams', 'keep', 'match', 'samples', 'stats', 'label']) expect(k in g, `${id}.json has ${k}`).toBe(false);
      expect(JSON.stringify(g)).not.toContain('_label');
    }
    // The game's loader reads the json, the meshes and the four atlases only (never the debug json or labels).
    const lib = readFileSync(join(ROOT, 'src/client/proxy/library.ts'), 'utf8');
    expect(lib).not.toMatch(/_label|\.debug/);
  });

  for (const id of IDS6) {
    describe(id, () => {
      const info = infoOf(id);
      const S = info.atlas.size;

      it('charts lie in the atlas and do not overlap (with their padding)', () => {
        const rects = info.charts.map((c) => c.rect);
        for (const [x0, y0, x1, y1] of rects) {
          expect(x0 - PAD).toBeGreaterThanOrEqual(0);
          expect(y0 - PAD).toBeGreaterThanOrEqual(0);
          expect(x1 + PAD).toBeLessThanOrEqual(S);
          expect(y1 + PAD).toBeLessThanOrEqual(S);
        }
        for (let i = 0; i < rects.length; i++) {
          for (let j = i + 1; j < rects.length; j++) {
            const a = rects[i]!, b = rects[j]!;
            const apart = a[2] + PAD <= b[0] - PAD || b[2] + PAD <= a[0] - PAD || a[3] + PAD <= b[1] - PAD || b[3] + PAD <= a[1] - PAD;
            expect(apart, `${id}: charts ${i} and ${j}`).toBe(true);
          }
        }
      });

      it('no seam passes through a keep-together area', async () => {
        // The label map: R the view + 1 (0: no view), G the keep-together area (id % 255 + 1), B the chart.
        const lab = await raw(info.label);
        expect(lab.w).toBe(S);
        let through = 0, areaTexels = 0;
        for (let y = 0; y < S; y++) {
          for (let x = 0; x < S; x++) {
            const o = (y * S + x) * lab.ch;
            const g = lab.d[o + 1]!;
            if (!g) continue;
            areaTexels++;
            for (const q of [x + 1 < S ? o + lab.ch : -1, y + 1 < S ? o + S * lab.ch : -1]) {
              if (q < 0 || lab.d[q + 1] !== g || lab.d[q + 2] !== lab.d[o + 2]) continue;
              if (lab.d[q]! > 0 && lab.d[o]! > 0 && lab.d[q] !== lab.d[o]) through++;
            }
          }
        }
        expect(through, `${id}: seam texels inside keep-together areas`).toBe(0);
        if (info.keep.length) expect(areaTexels).toBeGreaterThan(0);
      });

      it('no baked texel is magenta or empty (High and Low)', async () => {
        for (const file of [info.textures.colour, info.textures.colourLow]) {
          const img = await raw(file);
          let magenta = 0, empty = 0;
          for (let i = 0; i < img.w * img.h; i++) {
            const o = i * img.ch, r = img.d[o]!, g = img.d[o + 1]!, b = img.d[o + 2]!;
            if (r > 180 && b > 180 && g < 90) magenta++;
            if (r + g + b === 0) empty++;
          }
          expect(magenta, `${file}: magenta texels`).toBe(0);
          expect(empty, `${file}: empty texels`).toBe(0);
        }
      });

      it('meshes: UVs in the atlas and inside a chart, indices in range, edge and sway in 0..1', () => {
        for (const lod of ['high', 'low'] as const) {
          const m = binOf(info.meshes[lod]);
          expect(m.vertexCount).toBeGreaterThan(0);
          for (const q of m.index) expect(q).toBeLessThan(m.vertexCount);
          let outside = 0;
          for (let i = 0; i < m.vertexCount; i++) {
            const o = i * BAKED_STRIDE;
            const u = m.data[o + 6]! * S, v = m.data[o + 7]! * S;
            expect(m.data[o + 8]!).toBeGreaterThanOrEqual(0);
            expect(m.data[o + 8]!).toBeLessThanOrEqual(1);
            expect(m.data[o + 11]!).toBeGreaterThanOrEqual(0);
            expect(m.data[o + 11]!).toBeLessThanOrEqual(1);
            expect(Math.abs(m.data[o + 10]!)).toBeLessThanOrEqual(1.0001);
            if (!info.charts.some((c) => u >= c.rect[0] - 1e-3 && u <= c.rect[2] + 1e-3 && v >= c.rect[1] - 1e-3 && v <= c.rect[3] + 1e-3)) outside++;
          }
          expect(outside, `${id} ${lod}: vertices outside every chart`).toBe(0);
        }
      });

      it('the bake describes its seams, keep-together areas, colour match and sample points', () => {
        expect(info.match).toHaveLength(4);
        for (const m of info.match) {
          expect(m.pixels).toBeGreaterThan(0);
          expect(m.off).toBeGreaterThanOrEqual(0);
          expect(m.off).toBeLessThanOrEqual(1);
        }
        for (const s of info.seams) expect(s.views.length).toBeGreaterThanOrEqual(2);
        for (const k of info.keep) expect([0, 1, 2, 3]).toContain(k.view);
        expect(info.samples.length).toBeGreaterThanOrEqual(100);
        for (const s of info.samples) {
          expect(s.uv[0]).toBeGreaterThan(0);
          expect(s.uv[0]).toBeLessThan(1);
        }
      });
    });
  }
});
