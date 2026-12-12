// Stage 11c (Shapes): the headless match test. Each proxy, seen from the
// painted camera (front, and back where there is a back picture), must cover
// the flat picture: at most MAX_MISS of the picture's pixels may fall off the
// shape. Seen that way every face the camera sees takes its own pixel of the
// picture, so what can differ is the outline; this is the score the
// ?debug=proxies page shows, worked out on the CPU (no WebGL here).
//
// The Dock's back is left out: its back painting is drawn askew against the
// front (a different hull length and angle), so its back quads pin their own
// picture corners (`backRaw`) instead of matching through the back camera.

import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { block } from '../../src/client/proxy/library';
import { DEFAULT_VIEW_ANGLE_DEG, projectRaw, toBackSpace, type RawBlock } from '../../src/client/proxy/projection';
import { proxyFaces, type ProxyFile } from '../../src/client/proxy/proxyFile';

const MAX_MISS = 0.02;
const BACK_LEFT_OUT = new Set(['dock']);

interface ViewEntry {
  w: number;
  h: number;
  views: { front?: { file: string } };
  /** 11e(A): the v5 picture the 11c proxies were fitted to, once the v6 front replaces it. */
  v5?: { file: string };
  raw?: RawBlock;
  back?: { file: string; w: number; h: number; raw?: RawBlock };
}
const atlas = JSON.parse(readFileSync('public/assets/atlas.json', 'utf8')) as { views: Record<string, ViewEntry> };
const ids = ['lodge', 'spear_lodge', 'ember_lodge', 'truth_lodge', 'shade_lodge', 'tower', 'campfire', 'dock', 'balloon_lodge', 'spirit_circle'];

async function alpha(file: string): Promise<{ a: Uint8Array; w: number; h: number }> {
  const { data, info } = await sharp(`public/assets/${file}`).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const a = new Uint8Array(info.width * info.height);
  for (let i = 0; i < a.length; i++) a[i] = data[i * info.channels + 3]! > 127 ? 1 : 0;
  return { a, w: info.width, h: info.height };
}

/** The share of the picture's pixels the shape leaves uncovered, seen from the painted camera. */
function miss(file: ProxyFile, raw: RawBlock, pic: { a: Uint8Array; w: number; h: number }, back: boolean): number {
  const cover = new Uint8Array(pic.w * pic.h);
  const sx = pic.w / (raw.crop[2] - raw.crop[0]), sy = pic.h / (raw.crop[3] - raw.crop[1]);
  for (const f of proxyFaces(file)) {
    if (back && f.frontOnly) continue;
    const q = f.pts.map((p) => {
      const [x, y, z] = back ? toBackSpace(p.x, p.y, p.z, raw) : [p.x, p.y, p.z];
      const [rx, ry] = projectRaw(x, y, z, raw);
      return [(rx - raw.crop[0]) * sx, (ry - raw.crop[1]) * sy] as const;
    });
    // Faces are convex: fill a fan of triangles at pixel middles.
    for (let k = 1; k + 1 < q.length; k++) {
      const [a, b, c] = [q[0]!, q[k]!, q[k + 1]!];
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(pic.w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(pic.h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(area) < 1e-9) continue;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5, py = y + 0.5;
          const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
          const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
          if (w0 >= -1e-6 && w1 >= -1e-6 && 1 - w0 - w1 >= -1e-6) cover[y * pic.w + x] = 1;
        }
      }
    }
  }
  let n = 0, bad = 0;
  for (let i = 0; i < cover.length; i++) {
    if (!pic.a[i]) continue;
    n++;
    if (!cover[i]) bad++;
  }
  return n ? bad / n : 1;
}

describe('proxy match (headless)', () => {
  for (const id of ids) {
    it(`${id} covers its picture from the painted camera`, async () => {
      const file = JSON.parse(readFileSync(`public/assets/proxies/${id}.json`, 'utf8')) as ProxyFile;
      const vs = atlas.views[id]!;
      const angle = file.angleDeg ?? DEFAULT_VIEW_ANGLE_DEG;
      const front = block(vs.raw, file.raw?.front, angle)!;
      const fm = miss(file, front, await alpha(vs.v5?.file ?? vs.views.front!.file), false); // 11e(A)
      let line = `${id}: front ${(fm * 100).toFixed(2)}%`;
      expect(fm, `${id} front`).toBeLessThanOrEqual(MAX_MISS);
      if (vs.back && !BACK_LEFT_OUT.has(id)) {
        const back = block(vs.back.raw, file.raw?.back, angle)!;
        const bm = miss(file, back, await alpha(vs.back.file), true);
        line += `, back ${(bm * 100).toFixed(2)}%`;
        expect(bm, `${id} back`).toBeLessThanOrEqual(MAX_MISS);
      }
      if (process.env.SHOW_MATCH) console.log(line);
    });
  }
});
