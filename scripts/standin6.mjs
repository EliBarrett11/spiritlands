// Stage 11e (C), DEV ONLY: a throwaway stand-in for part B's v6 proxies, so
// the renderer can be built and checked before B's fitted shapes land.
//
//   node scripts/standin6.mjs            -> public/assets/proxies-standin/<id>.json, <id>.v6.high.bin, <id>.v6.low.bin
//
// Not the real data (that is B's tools/proxy6.mjs into public/assets/proxies/),
// and the output folder is not committed. The client reads it only with
// ?proxydir=proxies-standin (library6.ts).
//
// The shape is a carved height field: for each column of a grid over the
// footprint, the highest point that all four painted views (contract
// section 1 cameras: azimuth 0, 45, 180, -45, pitch 55, scale 1, anchors from
// A's anchorGuess) see inside their outline. Each vertex takes the two views
// that see it most squarely (no occlusion test), in the section 4 layout.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const ROOT = new URL('..', import.meta.url).pathname;
const OUT = join(ROOT, 'public/assets/proxies-standin');
const IDS = ['lodge', 'truth_lodge', 'ember_lodge', 'spear_lodge', 'shade_lodge', 'tower', 'dock', 'balloon_lodge', 'spirit_circle', 'campfire'];
const AZ = [0, 45, 180, -45];
const PITCH = 55;
const FOOT = { lodge: 'round', truth_lodge: 'round', balloon_lodge: 'round', spirit_circle: 'round', campfire: 'round', spear_lodge: 'u', dock: 'long' };

const proj = (v, x, y, z) => {
  const p = (v.azimuthDeg * Math.PI) / 180, t = (v.pitchDeg * Math.PI) / 180;
  const xr = x * Math.cos(p) - z * Math.sin(p), zr = x * Math.sin(p) + z * Math.cos(p);
  const up = y * Math.cos(t) - zr * Math.sin(t);
  return [v.anchor[0] + v.scale * xr, v.anchor[1] - v.scale * up];
};
const faces = (v, n) => {
  const p = (v.azimuthDeg * Math.PI) / 180, t = (v.pitchDeg * Math.PI) / 180;
  return (n[0] * Math.sin(p) + n[2] * Math.cos(p)) * Math.cos(t) + n[1] * Math.sin(t);
};
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

async function one(id) {
  const b6 = JSON.parse(readFileSync(join(ROOT, `public/assets/buildings6/${id}.json`), 'utf8'));
  const { data, info } = await sharp(join(ROOT, 'public/assets', b6.textures.colour)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const views = b6.views.map((vw, k) => ({ name: vw.name, azimuthDeg: AZ[k], pitchDeg: PITCH, scale: 1, anchor: vw.anchorGuess, groundRow: vw.groundRow, crop: vw.crop }));
  const inside = (k, x, y, z) => {
    const [sx, sr] = proj(views[k], x, y, z);
    const vw = b6.views[k];
    if (sx < vw.crop[0] || sx >= vw.crop[2] || sr < vw.crop[1] || sr >= vw.crop[3]) return false;
    const ax = Math.round(vw.atlasRect[0] + sx - vw.crop[0]), ay = Math.round(vw.atlasRect[1] + sr - vw.crop[1]);
    return data[(ay * info.width + ax) * 4 + 3] > 128;
  };
  const f = b6.views[0];
  const R = Math.max(f.anchorGuess[0] - f.crop[0], f.crop[2] - f.anchorGuess[0]) * 1.05;
  const heightAt = (x, z) => {
    let h = -1;
    for (let y = 0; y < 900; y += 3) {
      let ok = true;
      for (let k = 0; k < 4 && ok; k++) ok = inside(k, x, y, z);
      if (!ok) break;
      h = y;
    }
    return h;
  };
  const proxy = { id, version: 6, standin: true, views, parts: [{ name: 'hull' }], cards: [], anchors: {}, footprint: { shape: FOOT[id] ?? 'rect', r: R * 0.8, w: R * 1.6, d: R * 1.6 }, flipFacing: false };
  for (const [lod, N] of [['high', 64], ['low', 32]]) {
    const H = new Float32Array((N + 1) * (N + 1));
    const P = (i) => -R + (2 * R * i) / N;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) H[j * (N + 1) + i] = heightAt(P(i), P(j));
    const h = (i, j) => (i < 0 || j < 0 || i > N || j > N ? -1 : H[j * (N + 1) + i]);
    const verts = [], idx = [];
    const push = (x, y, z, n, edge) => {
      const sc = views.map((v) => faces(v, n));
      const order = [0, 1, 2, 3].sort((a, b) => sc[b] - sc[a]);
      const a = order[0], bb = order[1];
      const wB = 0.5 * (1 - ss(0, 0.3, sc[a] - sc[bb]));
      verts.push(x, y, z, n[0], n[1], n[2], a, wB > 1e-3 ? bb : a, wB > 1e-3 ? wB : 0, edge, 0, 0);
      return verts.length / 12 - 1;
    };
    const top = new Int32Array((N + 1) * (N + 1)).fill(-1);
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const y = h(i, j);
      if (y < 0) continue;
      const step = (2 * R) / N;
      const hx0 = h(i - 1, j) < 0 ? y : h(i - 1, j), hx1 = h(i + 1, j) < 0 ? y : h(i + 1, j);
      const hz0 = h(i, j - 1) < 0 ? y : h(i, j - 1), hz1 = h(i, j + 1) < 0 ? y : h(i, j + 1);
      const n = [-(hx1 - hx0) / (2 * step), 1, -(hz1 - hz0) / (2 * step)];
      const l = Math.hypot(...n);
      const edge = [h(i - 1, j), h(i + 1, j), h(i, j - 1), h(i, j + 1)].some((q) => q < 0) ? 0 : 1;
      top[j * (N + 1) + i] = push(P(i), y, P(j), n.map((q) => q / l), edge);
    }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = top[j * (N + 1) + i], b = top[j * (N + 1) + i + 1], c = top[(j + 1) * (N + 1) + i + 1], d = top[(j + 1) * (N + 1) + i];
      // y up, z towards the front: counter-clockwise from above is (a, d, c), (a, c, b).
      if (a >= 0 && b >= 0 && c >= 0 && d >= 0) idx.push(a, d, c, a, c, b);
    }
    // Skirts down to the ground along the outline (edges with a cell on one side only).
    const cell = (i, j) => i >= 0 && j >= 0 && i < N && j < N && [top[j * (N + 1) + i], top[j * (N + 1) + i + 1], top[(j + 1) * (N + 1) + i + 1], top[(j + 1) * (N + 1) + i]].every((q) => q >= 0);
    const skirt = (i0, j0, i1, j1, nx, nz) => {
      const ya = h(i0, j0), yb = h(i1, j1);
      const n = [nx, 0, nz];
      const S = 4;
      const col = (i, j, y) => Array.from({ length: S + 1 }, (_, s) => push(P(i), (y * (S - s)) / S, P(j), n, s === 0 || s === S ? 0 : 1));
      const ca = col(i0, j0, ya), cb = col(i1, j1, yb);
      for (let s = 0; s < S; s++) {
        const tri = [ca[s], ca[s + 1], cb[s + 1], ca[s], cb[s + 1], cb[s]];
        // Check orientation with the normal: (b − a) × (c − a) · n > 0.
        const pa = [P(i0), ya * (S - s) / S, P(j0)], pb = [P(i0), ya * (S - s - 1) / S, P(j0)], pc = [P(i1), yb * (S - s - 1) / S, P(j1)];
        const u = pb.map((q, k) => q - pa[k]), v = pc.map((q, k) => q - pa[k]);
        const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        if (cr[0] * nx + cr[2] * nz < 0) idx.push(tri[0], tri[2], tri[1], tri[3], tri[5], tri[4]);
        else idx.push(...tri);
      }
    };
    for (let j = 0; j <= N; j++) for (let i = 0; i < N; i++) {
      const above = cell(i, j - 1), below = cell(i, j);
      if (above !== below) skirt(i, j, i + 1, j, 0, below ? -1 : 1);
    }
    for (let i = 0; i <= N; i++) for (let j = 0; j < N; j++) {
      const left = cell(i - 1, j), right = cell(i, j);
      if (left !== right) skirt(i, j, i, j + 1, right ? -1 : 1, 0);
    }
    const buf = Buffer.alloc(8 + verts.length * 4 + idx.length * 4);
    buf.writeUInt32LE(verts.length / 12, 0);
    buf.writeUInt32LE(idx.length, 4);
    verts.forEach((q, k) => buf.writeFloatLE(q, 8 + k * 4));
    idx.forEach((q, k) => buf.writeUInt32LE(q, 8 + verts.length * 4 + k * 4));
    writeFileSync(join(OUT, `${id}.v6.${lod}.bin`), buf);
    if (lod === 'high') {
      let topY = 0;
      for (let k = 1; k < verts.length; k += 12) topY = Math.max(topY, verts[k]);
      proxy.anchors.door = [0, 40, R * 0.7];
      proxy.anchors.pools = [[0, 60, R * 0.75, id === 'spirit_circle' ? 'cyan' : 'warm']];
      if (id === 'ember_lodge') { proxy.anchors.smoke = [[0, topY, 0]]; proxy.anchors.fires = [[0, topY * 0.9, 0]]; }
      if (id === 'lodge' || id === 'shade_lodge') proxy.anchors.smoke = [[0, topY, 0]];
      if (id === 'tower') proxy.anchors.stand = [0, topY * 0.8, 0];
      if (id === 'dock') proxy.anchors.slipEnd = [0, 0, -R];
      // A test card: the top fifth of each view, as a crest.
      if (id === 'lodge' || id === 'spirit_circle') {
        const rects = b6.views.map((vw) => {
          const [x0, y0, x1, y1] = vw.atlasRect, cx = (x0 + x1) / 2, w = (x1 - x0) * 0.16;
          return { rect: [Math.round(cx - w), y0, Math.round(cx + w), Math.round(y0 + (y1 - y0) * 0.16)] };
        });
        const w = (f.crop[2] - f.crop[0]) * 0.32, hh = (f.crop[3] - f.crop[1]) * 0.16;
        proxy.cards.push({ name: 'crest', pos: [0, topY + hh * 0.3, 0], w, h: hh, views: rects, sway: 1 });
      }
      if (id === 'balloon_lodge') proxy.anchors.balloon = { rect: b6.views.map((vw) => [vw.atlasRect[0], vw.atlasRect[1], vw.atlasRect[2], Math.round(vw.atlasRect[1] + (vw.atlasRect[3] - vw.atlasRect[1]) * 0.5)]) };
    }
    console.log(id, lod, verts.length / 12, 'verts', idx.length / 3, 'tris');
  }
  writeFileSync(join(OUT, `${id}.json`), JSON.stringify(proxy, null, 1));
}

mkdirSync(OUT, { recursive: true });
for (const id of process.argv.slice(2).length ? process.argv.slice(2) : IDS) await one(id);
