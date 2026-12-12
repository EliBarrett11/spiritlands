#!/usr/bin/env node
// Stage 11e, part B: the four-view proxies (docs/notes/stage-11e-contract.md, sections 3 and 4).
//
//   node tools/proxy6.mjs                 bake every version 6 proxy: copy art/proxies/<id>.json to
//                                         public/assets/proxies/ and write <id>.v6.high.bin and .low.bin
//                                         (subdivided, with view weights and edge fade). `npm run art` runs this.
//   node tools/proxy6.mjs --fit <id>      fit the proxy to its four outlines (slow; writes art/proxies/<id>.json)
//   node tools/proxy6.mjs --score [id]    the match scores, per view, at full resolution
//   node tools/proxy6.mjs --show <id>     a picture of the match (scratch PNG, for people)
//
// Baking only reads the saved JSON, so `npm run art` stays fast and deterministic.
// The outlines come from part A's split (public/assets/buildings6/<id>.json and its
// colour atlas) when it is there, else from a plain split of the sheet by outline
// (the throwaway fallback the contract allows).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import './ts-hook.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ART = join(ROOT, 'art/proxies');
const PUB = join(ROOT, 'public/assets/proxies');

const { bake, writeBin, matchTris, outlineMatch, cardSheetRect, projectTris, subdivide, rasterTris } = await import('../src/client/proxy/bake6.ts');
const { projectView, sheetToAtlas, VIEW_NAMES } = await import('../src/client/proxy/projection.ts');
const { validateProxy } = await import('../src/client/proxy/proxyFile.ts');

import { IDS, loadOutlines } from './outlines6.mjs';

export { IDS, loadOutlines };

// ---------------------------------------------------------------------------
// The derived fields (ground rows, cards, anchors, footprint)

const partByName = (p, name) => p.parts.find((q) => q.name === name);

/** Fills in what follows from the fitted shape and views: crops, ground rows, card rects and skylines, footprint. */
export function derive(p, outlines) {
  const views = p.views;
  const m = subdivide(p, 'low');
  views.forEach((v, k) => {
    const o = outlines[k];
    v.name = VIEW_NAMES[k];
    v.crop = [...o.crop];
    v.atlasRect = [...o.atlasRect];
    v.scale = p.extra?.scale ?? 1;
    // The lowest ground contact: the lowest projected proxy point standing on the ground.
    let row = -Infinity;
    for (let i = 0; i < m.pos.length; i += 3) if (m.pos[i + 1] <= 1) row = Math.max(row, projectView(m.pos[i], m.pos[i + 1], m.pos[i + 2], v)[1]);
    v.groundRow = Math.round(Number.isFinite(row) ? row : v.anchor[1]);
    v.azimuthDeg = round(v.azimuthDeg, 2); v.pitchDeg = round(v.pitchDeg, 2);
    v.anchor = [round(v.anchor[0], 1), round(v.anchor[1], 1)];
  });
  for (const card of p.cards ?? []) {
    delete card.seed;
    card.pos = card.pos.map((q) => round(q, 1));
    // The rect may run past the view's crop (a card's 3D place is shared by four
    // pictures that don't quite agree): sample only inside views[k].atlasRect.
    card.views = views.map((v, k) => {
      const sheet = cardSheetRect(card, v).map((q) => Math.round(q));
      const [ax0, ay0] = sheetToAtlas(sheet[0], sheet[1], outlines[k]);
      const [ax1, ay1] = sheetToAtlas(sheet[2], sheet[3], outlines[k]);
      // Skyline: where the proxy starts covering the rect, per column (share of its height from the top).
      const tris = projectTris(m.pos, m.idx, v);
      const w = Math.max(1, sheet[2] - sheet[0]), h = Math.max(1, sheet[3] - sheet[1]);
      const r = { x0: sheet[0], y0: sheet[1], w, h, step: 1, data: new Float32Array(w * h).fill(-Infinity) };
      rasterTris(r, tris, tris.length / 9);
      const skyline = [];
      for (let c = 0; c < 16; c++) {
        const x = Math.min(w - 1, Math.floor(((c + 0.5) / 16) * w));
        let y = 0;
        while (y < h && r.data[y * w + x] === -Infinity) y++;
        skyline.push(round(y / h, 3));
      }
      return { rect: [ax0, ay0, ax1, ay1], sheet, skyline };
    });
  }
  p.anchors = anchorsFor(p, outlines, m);
  // Footprint from the ground plan.
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, rmax = 0;
  for (let i = 0; i < m.pos.length; i += 3) {
    if (m.pos[i + 1] > 40) continue;
    x0 = Math.min(x0, m.pos[i]); x1 = Math.max(x1, m.pos[i]); z0 = Math.min(z0, m.pos[i + 2]); z1 = Math.max(z1, m.pos[i + 2]);
    rmax = Math.max(rmax, Math.hypot(m.pos[i], m.pos[i + 2]));
  }
  const shape = p.footprint?.shape ?? 'rect';
  p.footprint = shape === 'round' ? { shape, r: Math.round(rmax) } : { shape, w: Math.round(x1 - x0), d: Math.round(z1 - z0) };
  return p;
}

const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
const r1 = (q) => q.map((v) => (typeof v === 'number' ? round(v, 1) : v));

/** Bounds of one part's subdivided points: [x0, y0, z0, x1, y1, z1]. */
function partBounds(p, name) {
  const i = p.parts.findIndex((q) => q.name === name);
  if (i < 0) return null;
  const m = subdivide(p, 'fit');
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let k = 0; k < m.pos.length; k += 3) {
    if (m.part[k / 3] !== i) continue;
    for (let a = 0; a < 3; a++) { b[a] = Math.min(b[a], m.pos[k + a]); b[a + 3] = Math.max(b[a + 3], m.pos[k + a]); }
  }
  return b;
}
const cardTop = (p, name) => { const c = (p.cards ?? []).find((q) => q.name === name); return c ? [c.pos[0], c.pos[1] + c.h * 0.5, c.pos[2]] : null; };
const cardMid = (p, name) => { const c = (p.cards ?? []).find((q) => q.name === name); return c ? [c.pos[0], c.pos[1] + c.h * 0.4, c.pos[2]] : null; };

/**
 * The anchors the client places things at (contract section 3), from the
 * fitted parts by name. Proxy space.
 */
export function anchorsFor(p, outlines, m) {
  const a = {};
  const B = (n) => partBounds(p, n);
  const front = (n) => { const b = B(n); return b ? [(b[0] + b[3]) / 2, 0, b[5]] : null; };
  const top = (n) => { const b = B(n); return b ? [(b[0] + b[3]) / 2, b[4], (b[2] + b[5]) / 2] : null; };
  const pools = [];
  const pool = (q, c = 'warm') => { if (q) pools.push([...r1(q), c]); };
  switch (p.id) {
    case 'lodge': case 'truth_lodge': {
      a.door = front('door');
      a.smoke = p.id === 'lodge' ? [top('roof')] : [];
      pool(a.door && [a.door[0], 40, a.door[2] + 15]);
      if (p.id === 'lodge') pool(cardMid(p, 'lantern'));
      break;
    }
    case 'ember_lodge': {
      a.door = front('door');
      const pit = top('pit');
      a.fires = [pit];
      a.smoke = [pit];
      const w = B('walls');
      pool([w[0] + 40, 40, w[5] + 20]); pool([w[3] - 40, 40, w[5] + 20]); pool(pit);
      break;
    }
    case 'spear_lodge': {
      a.door = front('fence');
      a.fires = ['torch l', 'torch r'].map((n) => cardMid(p, n)).filter(Boolean);
      for (const f of a.fires) pool(f);
      break;
    }
    case 'shade_lodge': {
      a.door = front('walls');
      a.smoke = [top('roof')];
      pool(a.door && [a.door[0], 30, a.door[2] + 10]);
      break;
    }
    case 'tower': {
      a.stand = top('platform');
      a.door = front('ladder');
      pool(cardMid(p, 'lantern'));
      break;
    }
    case 'dock': {
      a.door = front('walls');
      const b = B('slipway');
      a.slipEnd = [(b[0] + b[3]) / 2, b[1], b[2]];
      pool(cardMid(p, 'lantern'));
      break;
    }
    case 'balloon_lodge': {
      a.door = front('ramp');
      const parts = ['balloon', 'basket'].map((n) => p.parts.findIndex((q) => q.name === n)).filter((i) => i >= 0);
      a.balloon = {
        parts,
        rect: p.views.map((v, k) => {
          // The painted balloon and basket seen from view k: their projected bounds, padded, in atlas px.
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          for (let i = 0; i < m.pos.length; i += 3) {
            if (!parts.includes(m.part[i / 3])) continue;
            const [sx, sr] = projectView(m.pos[i], m.pos[i + 1], m.pos[i + 2], v);
            x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sr); y1 = Math.max(y1, sr);
          }
          const [ax0, ay0] = sheetToAtlas(Math.floor(x0) - 4, Math.floor(y0) - 4, outlines[k]);
          const [ax1, ay1] = sheetToAtlas(Math.ceil(x1) + 4, Math.ceil(y1) + 4, outlines[k]);
          return [ax0, ay0, ax1, ay1];
        }),
      };
      pool(cardMid(p, 'lantern l')); pool(cardMid(p, 'lantern r'));
      break;
    }
    case 'spirit_circle': {
      a.door = front('step low');
      const altar = top('altar');
      a.fires = [altar];
      pool(altar, 'cyan'); pool(cardMid(p, 'lantern l'), 'cyan'); pool(cardMid(p, 'lantern r'), 'cyan');
      // The sim's prayer ring (src/sim/solid.ts, PRAYER_INNER_TENTHS 26 to PRAYER_OUTER_TENTHS 36 tenths of a
      // typical step from the centre) must fall just outside the stones: so the stones' outer radius must be
      // at most 2.6 typical steps. stepsPerUnit puts it at 2.5 (a tenth of a step clear).
      let outer = 0, inner = Infinity;
      p.parts.forEach((q, i) => {
        if (!/^stone|^totem/.test(q.name)) return;
        for (let k = 0; k < m.pos.length; k += 3) {
          if (m.part[k / 3] !== i) continue;
          const r = Math.hypot(m.pos[k], m.pos[k + 2]);
          outer = Math.max(outer, r); inner = Math.min(inner, r);
        }
      });
      p.extra = { ...(p.extra ?? {}), prayerRing: {
        innerSteps: 2.6, outerSteps: 3.6, stoneInnerR: Math.round(inner), stoneOuterR: Math.round(outer),
        stepsPerUnit: round(2.5 / outer, 6),
        rule: 'world size: one proxy unit = stepsPerUnit typical steps (at most 2.6 / stoneOuterR), so the prayer ring lies just outside the stones',
      } };
      break;
    }
    case 'campfire': {
      a.fires = [[0, 5, 0]];
      pool([0, 30, 0]);
      break;
    }
    default:
  }
  for (const k of Object.keys(a)) {
    if (a[k] === null || a[k] === undefined) delete a[k];
    else if (Array.isArray(a[k]) && typeof a[k][0] === 'number') a[k] = r1(a[k]);
    else if (Array.isArray(a[k])) a[k] = a[k].filter(Boolean).map(r1);
  }
  if (pools.length) a.pools = pools;
  return a;
}

// ---------------------------------------------------------------------------
// Scoring and fitting

/** Per view: miss and spill at `step`. */
export function score(p, outlines, step = 1, lod = 'low') {
  return p.views.map((v, k) => {
    const tris = matchTris(p, v, lod);
    const r = outlineMatch(tris, p.cards ?? [], v, outlines[k], step);
    return { miss: r.miss, spill: r.spill, overlap: r.overlap };
  });
}

function objective(p, outlines, step) {
  let e = 0;
  for (const s of score(p, outlines, step, 'fit')) e += s.miss + (p.extra?.fit?.spill ?? 0.5) * s.spill + (p.extra?.fit?.overlap ?? 0.6) * s.overlap + 8 * Math.max(0, s.miss - 0.018);
  return e;
}

/** The numbers the fit may move: view angles and anchors, part numbers, card positions. */
function params(p) {
  const fit = p.extra?.fit ?? {};
  const fix = new Set(fit.fix ?? []);
  const out = [];
  const az = fit.az ?? [0, 45, 180, -45];
  const azRange = fit.azRange ?? 12;
  p.views.forEach((v, k) => {
    if (k > 0 && !fix.has(`views.${k}.azimuthDeg`)) out.push({ get: () => v.azimuthDeg, set: (x) => { v.azimuthDeg = x; }, lo: az[k] - azRange, hi: az[k] + azRange, step: 2 });
    if (!fix.has(`views.${k}.pitchDeg`)) out.push({ get: () => v.pitchDeg, set: (x) => { v.pitchDeg = x; }, lo: 45, hi: 62, step: 2 });
    out.push({ get: () => v.anchor[0], set: (x) => { v.anchor[0] = x; }, step: 6 });
    out.push({ get: () => v.anchor[1], set: (x) => { v.anchor[1] = x; }, step: 6 });
  });
  // Linked heights (fit.lift: paths of y values that move together, e.g. a tower's platform, railing and leg tops).
  const at = (path) => {
    const keys = path.split('.');
    let o = p;
    for (const k of keys.slice(0, -1)) o = o[k];
    return [o, keys[keys.length - 1]];
  };
  for (const group of fit.lift ?? []) {
    const refs = group.map(at);
    let cur = 0;
    out.push({ get: () => cur, set: (x) => { for (const [o, k] of refs) o[k] += x - cur; cur = x; }, lo: -(fit.liftRange ?? 120), hi: fit.liftRange ?? 120, step: 8 });
  }
  const walk = (obj, path, key) => {
    if (typeof obj[key] === 'number') {
      const full = `${path}.${key}`;
      if (['segments', 'seg', 'rot'].includes(key) || fix.has(full) || [...fix].some((f) => full.startsWith(`${f}.`))) return;
      const v0 = obj[key];
      const isRadius = /\.(lathe|outer|inner)\.\d+\.0$/.test(full) || /\.(w|d|r)$/.test(full);
      // Heights stay above the ground (minY: the Dock's stilts reach down into the water).
      const isY = /\.(lathe|outer|inner|quad)\.\d+\.1$/.test(full) || /\.box\.[23]$/.test(full) || /\.beam\.[ab]\.1$/.test(full) || /\.(y0|y1|y)$/.test(full);
      // And every number stays within `range` of where the fit found it (no runaway parts).
      const range = fit.range ?? 70;
      const lo = Math.max(v0 - range, isRadius ? 1 : isY ? Math.min(v0, fit.minY ?? 0) : -Infinity), hi = v0 + range;
      out.push({ get: () => obj[key], set: (x) => { obj[key] = Math.min(hi, Math.max(lo, x)); }, step: Math.max(4, Math.abs(v0) * 0.06), name: full });
    } else if (obj[key] && typeof obj[key] === 'object') {
      for (const k of Object.keys(obj[key])) walk(obj[key], `${path}.${key}`, k);
    }
  };
  p.parts.forEach((part, i) => {
    for (const k of Object.keys(part)) if (!['name', 'skip', 'tex', 'double', 'bottom', 'frontOnly', 'arc', 'sz'].includes(k) && !fix.has(`parts.${i}`)) walk(part, `parts.${i}`, k);
  });
  (p.cards ?? []).forEach((c, i) => {
    if (fix.has(`cards.${i}`)) return;
    // Cards stay near where they were put (the fit only slides them onto their picture).
    const seed = c.seed ?? (c.seed = [...c.pos]);
    for (let a = 0; a < 3; a++) out.push({ get: () => c.pos[a], set: (x) => { c.pos[a] = x; }, lo: a === 1 ? Math.max(fit.minY ?? 0, seed[a] - (fit.cardRange ?? 50)) : seed[a] - (fit.cardRange ?? 50), hi: seed[a] + (fit.cardRange ?? 50), step: 8 });
    // Card sizes are measured by hand on the pictures (the outline can't tell a crown from the roof under it).
    if (fit.cardSize) {
      out.push({ get: () => c.w, set: (x) => { c.w = x; }, lo: 16, hi: c.w * 1.6, step: 8 });
      out.push({ get: () => c.h, set: (x) => { c.h = x; }, lo: 16, hi: c.h * 1.6, step: 8 });
    }
  });
  return out;
}

export function fit(p, outlines, { rounds = 30, log = true } = {}) {
  const ps = params(p);
  for (const [step, nRounds] of [[4, Math.ceil(rounds * 0.6)], [2, Math.ceil(rounds * 0.4)]]) {
    let best = objective(p, outlines, step);
    for (const q of ps) q.cur = q.step;
    for (let r = 0; r < nRounds; r++) {
      let moved = 0;
      for (const q of ps) {
        if (q.cur < 0.25) continue;
        const v0 = q.get();
        let done = false;
        for (const dir of [1, -1]) {
          let v = v0 + dir * q.cur;
          if (q.lo !== undefined) v = Math.min(q.hi, Math.max(q.lo, v));
          if (v === v0) continue;
          q.set(v);
          const e = objective(p, outlines, step);
          if (e < best - 1e-7) { best = e; done = true; moved++; q.cur *= 1.4; break; }
          q.set(v0);
        }
        if (!done) q.cur *= 0.5;
      }
      if (log) console.log(`  step ${step} round ${r + 1}: ${best.toFixed(5)} (${moved} moved)`);
      if (!moved && ps.every((q) => q.cur < 0.25)) break;
    }
  }
  return p;
}

// ---------------------------------------------------------------------------
// Pictures for people (--show)

export async function show(p, outlines, out) {
  const tiles = [];
  for (let k = 0; k < 4; k++) {
    const o = outlines[k], v = p.views[k];
    const r = outlineMatch(matchTris(p, v, 'low'), p.cards ?? [], v, o, 1);
    const rgba = Buffer.alloc(o.w * o.h * 4);
    for (let i = 0; i < o.w * o.h; i++) {
      const pic = o.a[i], cov = r.cover[i];
      const c = pic && cov === 2 ? [90, 200, 90] : pic && cov ? [200, 200, 200] : pic ? [230, 40, 40] : cov ? [40, 90, 230] : [20, 22, 28];
      rgba.set([...c, 255], i * 4);
    }
    tiles.push({ input: await sharp(rgba, { raw: { width: o.w, height: o.h, channels: 4 } }).png().toBuffer(), w: o.w, h: o.h });
  }
  const W = Math.max(tiles[0].w, tiles[2].w) + Math.max(tiles[1].w, tiles[3].w) + 10;
  const H = Math.max(tiles[0].h, tiles[1].h) + Math.max(tiles[2].h, tiles[3].h) + 10;
  const pos = [[0, 0], [Math.max(tiles[0].w, tiles[2].w) + 10, 0], [0, Math.max(tiles[0].h, tiles[1].h) + 10], [Math.max(tiles[0].w, tiles[2].w) + 10, Math.max(tiles[0].h, tiles[1].h) + 10]];
  await sharp({ create: { width: W, height: H, channels: 4, background: '#000' } })
    .composite(tiles.map((t, k) => ({ input: t.input, left: pos[k][0], top: pos[k][1] })))
    .png().toFile(out);
}

// ---------------------------------------------------------------------------
// Baking

export function bakeAll(ids = IDS, { quiet = false } = {}) {
  mkdirSync(PUB, { recursive: true });
  const report = {};
  for (const id of ids) {
    const src = join(ART, `${id}.json`);
    if (!existsSync(src)) continue;
    const text = readFileSync(src, 'utf8');
    const p = JSON.parse(text);
    if (p.version !== 6) continue;
    const errs = validateProxy(p);
    if (errs.length) throw new Error(`${id}: ${errs.join('; ')}`);
    writeFileSync(join(PUB, `${id}.json`), text);
    report[id] = {};
    for (const lod of ['high', 'low']) {
      const b = bake(p, lod);
      writeFileSync(join(PUB, `${id}.v6.${lod}.bin`), writeBin(b));
      // An extra beside the contract's bin: which views see each vertex (bit k: view k), for camera-dependent blending.
      writeFileSync(join(PUB, `${id}.v6.${lod}.vis.bin`), b.seen);
      report[id][lod] = b.stats;
    }
    if (!quiet) {
      const h = report[id].high, l = report[id].low;
      console.log(`proxy6: ${id}: high ${h.vertices} v / ${h.triangles} t (fallback ${h.fallback}), low ${l.vertices} v / ${l.triangles} t`);
    }
  }
  return report;
}

// ---------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  const flag = (f) => args.indexOf(f);
  if (flag('--fit') >= 0) {
    const id = args[flag('--fit') + 1];
    const rounds = flag('--rounds') >= 0 ? Number(args[flag('--rounds') + 1]) : 30;
    const p = JSON.parse(readFileSync(join(ART, `${id}.json`), 'utf8'));
    const outlines = await loadOutlines(id);
    console.log(`fitting ${id} (outlines: ${outlines[0].source})`);
    const t0 = Date.now();
    if (flag('--init') >= 0) initAnchors(p, outlines);
    if (flag('--derive-only') < 0) fit(p, outlines, { rounds });
    derive(p, outlines);
    roundParts(p);
    const s = score(p, outlines, 1);
    p.extra = { ...(p.extra ?? {}), match: s.map((q) => ({ miss: round(q.miss, 4), spill: round(q.spill, 4) })) };
    writeFileSync(join(ART, `${id}.json`), formatProxy(p));
    console.log(`${id}: ${s.map((q, k) => `${VIEW_NAMES[k]} ${(q.miss * 100).toFixed(2)}% (spill ${(q.spill * 100).toFixed(1)}%)`).join(', ')} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    if (flag('--show') >= 0) {
      const dir = args[flag('--show') + 1] ?? '/tmp';
      await show(p, outlines, join(dir, `${id}-match.png`));
    }
    return;
  }
  if (flag('--score') >= 0) {
    const one = args[flag('--score') + 1];
    for (const id of one && !one.startsWith('-') ? [one] : IDS) {
      const src = join(ART, `${id}.json`);
      const p = JSON.parse(readFileSync(src, 'utf8'));
      if (p.version !== 6) { console.log(`${id}: not version 6`); continue; }
      const s = score(p, await loadOutlines(id), 1);
      console.log(`${id}: ${s.map((q, k) => `${VIEW_NAMES[k]} ${(q.miss * 100).toFixed(2)}% (spill ${(q.spill * 100).toFixed(1)}%)`).join(', ')}`);
    }
    return;
  }
  if (flag('--show') >= 0) {
    const id = args[flag('--show') + 1];
    const dir = args[flag('--show') + 2] ?? '/tmp';
    const p = JSON.parse(readFileSync(join(ART, `${id}.json`), 'utf8'));
    await show(p, await loadOutlines(id), join(dir, `${id}-match.png`));
    return;
  }
  bakeAll();
}

/** A first guess at each view's anchor from its crop: the shape's projection centred across it, its lowest ground point on the crop's bottom. */
export function initAnchors(p, outlines) {
  const m = subdivide(p, 'fit');
  p.views.forEach((v, k) => {
    const o = outlines[k];
    const c = { ...v, anchor: [0, 0] };
    let x0 = Infinity, x1 = -Infinity, g = -Infinity;
    for (let i = 0; i < m.pos.length; i += 3) {
      const [sx, sr] = projectView(m.pos[i], m.pos[i + 1], m.pos[i + 2], c);
      x0 = Math.min(x0, sx); x1 = Math.max(x1, sx);
      if (m.pos[i + 1] <= 1) g = Math.max(g, sr);
    }
    v.anchor = [(o.crop[0] + o.crop[2]) / 2 - (x0 + x1) / 2, o.crop[3] - 2 - g];
  });
}

/** Rounds part numbers to 0.1 (stable diffs). */
function roundParts(p) {
  const walk = (o) => {
    for (const k of Object.keys(o)) {
      if (typeof o[k] === 'number') o[k] = round(o[k], 1);
      else if (o[k] && typeof o[k] === 'object') walk(o[k]);
    }
  };
  walk(p.parts);
}

/** JSON with one part, card or view per line (readable diffs). */
export function formatProxy(p) {
  const lines = ['{'];
  const keys = Object.keys(p);
  keys.forEach((k, i) => {
    const comma = i < keys.length - 1 ? ',' : '';
    const v = p[k];
    if (Array.isArray(v) && ['views', 'parts', 'cards'].includes(k)) {
      lines.push(`  ${JSON.stringify(k)}: [`);
      v.forEach((e, j) => lines.push(`    ${JSON.stringify(e)}${j < v.length - 1 ? ',' : ''}`));
      lines.push(`  ]${comma}`);
    } else if (k === 'extra' || k === 'anchors') {
      lines.push(`  ${JSON.stringify(k)}: {`);
      const ek = Object.keys(v);
      ek.forEach((e, j) => lines.push(`    ${JSON.stringify(e)}: ${JSON.stringify(v[e])}${j < ek.length - 1 ? ',' : ''}`));
      lines.push(`  }${comma}`);
    } else lines.push(`  ${JSON.stringify(k)}: ${JSON.stringify(v)}${comma}`);
  });
  lines.push('}');
  return lines.join('\n') + '\n';
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
