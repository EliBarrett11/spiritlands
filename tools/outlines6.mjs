// Stage 11e, part B: each building's four painted views as outlines (sheet crop + mask).
//
// Part A's split (public/assets/buildings6/<id>.json and its colour atlas) when it is
// there; else a plain split of the sheet by outline, the throwaway fallback the
// contract allows. Used by tools/proxy6.mjs and the match test. No TypeScript here.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const B6 = join(ROOT, 'public/assets/buildings6');
const RAW = join(ROOT, 'art/raw/v6');

export const IDS = ['lodge', 'truth_lodge', 'ember_lodge', 'spear_lodge', 'shade_lodge', 'tower', 'dock', 'balloon_lodge', 'spirit_circle', 'campfire'];

/** Sheet magenta (the background), with its darker anti-aliased fringe. */
export function isKey(r, g, b) {
  return g < 70 && r > 110 && b > 110 && Math.abs(r - b) < 80 && r - g > 90;
}

/**
 * The fallback split (until A's lands): connected non-magenta pieces; each
 * big piece goes to the quarter holding most of it, small ones to the
 * nearest big piece. Returns four views: crop and outline.
 */
export async function fallbackSplit(id) {
  const { data, info } = await sharp(join(RAW, `${id}_4v.png`)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const fg = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) fg[i] = isKey(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]) ? 0 : 1;
  const label = new Int32Array(W * H).fill(-1);
  const comps = [];
  const stack = new Int32Array(W * H);
  for (let s = 0; s < W * H; s++) {
    if (!fg[s] || label[s] >= 0) continue;
    const c = { n: 0, q: [0, 0, 0, 0], sx: 0, sy: 0, x0: W, y0: H, x1: 0, y1: 0, id: comps.length };
    let sp = 0;
    stack[sp++] = s;
    label[s] = c.id;
    while (sp) {
      const p = stack[--sp];
      const x = p % W, y = (p / W) | 0;
      c.n++; c.sx += x; c.sy += y;
      c.q[(y >= H / 2 ? 2 : 0) + (x >= W / 2 ? 1 : 0)]++;
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const qx = x + dx, qy = y + dy;
        if (qx < 0 || qy < 0 || qx >= W || qy >= H) continue;
        const q = qy * W + qx;
        if (fg[q] && label[q] < 0) { label[q] = c.id; stack[sp++] = q; }
      }
    }
    comps.push(c);
  }
  // Sheet quarter index → view index: top left front, top right right, bottom left back, bottom right left.
  const QV = [0, 1, 2, 3];
  const MAIN = 1500, DUST = 6;
  const owner = new Int32Array(comps.length).fill(-1);
  const mains = comps.filter((c) => c.n >= MAIN);
  for (const c of mains) owner[c.id] = QV[c.q.indexOf(Math.max(...c.q))];
  for (const c of comps) {
    if (owner[c.id] >= 0 || c.n < DUST) continue;
    const cx = c.sx / c.n, cy = c.sy / c.n;
    let best = Infinity;
    for (const m of mains) {
      const dx = Math.max(m.x0 - cx, 0, cx - m.x1), dy = Math.max(m.y0 - cy, 0, cy - m.y1);
      const d = Math.hypot(dx, dy);
      if (d < best) { best = d; owner[c.id] = owner[m.id]; }
    }
  }
  const views = [0, 1, 2, 3].map(() => ({ x0: W, y0: H, x1: 0, y1: 0 }));
  for (let p = 0; p < W * H; p++) {
    const l = label[p];
    if (l < 0 || owner[l] < 0) continue;
    const v = views[owner[l]], x = p % W, y = (p / W) | 0;
    if (x < v.x0) v.x0 = x; if (x > v.x1) v.x1 = x; if (y < v.y0) v.y0 = y; if (y > v.y1) v.y1 = y;
  }
  return views.map((v, k) => {
    const crop = [v.x0, v.y0, v.x1 + 1, v.y1 + 1];
    const w = crop[2] - crop[0], h = crop[3] - crop[1];
    const a = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = (y + crop[1]) * W + x + crop[0];
      if (label[p] >= 0 && owner[label[p]] === k) a[y * w + x] = 1;
    }
    return { crop, atlasRect: crop, w, h, a, source: 'fallback' };
  });
}

/** The four views' outlines: A's split if it is there, else the fallback. */
export async function loadOutlines(id) {
  const meta = join(B6, `${id}.json`);
  if (existsSync(meta)) {
    const j = JSON.parse(readFileSync(meta, 'utf8'));
    const file = join(ROOT, 'public/assets', j.textures.colour);
    const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return j.views.map((v) => {
      const [x0, y0, x1, y1] = v.atlasRect;
      const w = x1 - x0, h = y1 - y0;
      const a = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[y * w + x] = data[((y + y0) * info.width + x + x0) * 4 + 3] > 127 ? 1 : 0;
      return { crop: v.crop, atlasRect: v.atlasRect, w, h, a, source: 'A', groundRowA: v.groundRow, anchorGuess: v.anchorGuess };
    });
  }
  return fallbackSplit(id);
}

