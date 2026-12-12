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

const { bake, writeBin, matchTris, outlineMatch, cardSheetRect, projectTris, subdivide, rasterTris, topOvershoot } = await import('../src/client/proxy/bake6.ts');
const { projectView, sheetToAtlas, VIEW_NAMES } = await import('../src/client/proxy/projection.ts');
const { validateProxy, PART_KINDS } = await import('../src/client/proxy/proxyFile.ts');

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
  // Stage 11f: a round shape with a lathe 'floor' (the Spirit Circle) takes the floor's radius, so its
  // contact shadow ends at the floor's edge (steps and lantern posts may reach past it).
  const floor = p.parts.find((q) => q.name === 'floor' && q.lathe);
  if (shape === 'round' && floor) rmax = Math.max(...floor.lathe.map((v) => v[0])) * Math.max(floor.sx ?? 1, floor.sz ?? 1);
  p.footprint = shape === 'round' ? { shape, r: Math.round(rmax) } : { shape, w: Math.round(x1 - x0), d: Math.round(z1 - z0) };
  // Stage 11f: no camera-facing cards (their pieces are parts now); the field stays, empty, for old readers.
  p.cards = [];
  p.extra = { ...(p.extra ?? {}), partTypes: partTypes(p) };
  return p;
}

/**
 * Stage 11f: each part's kind (its geometry key), its role (an 11e card's
 * replacement: star, lantern, arm, pennant, crest, torch, spear, post; or an
 * overhang the touch rule lets hang: roof, rail, lantern), and whether it
 * is double-sided (`double`: baked as two faces with opposite normals), for
 * the bake's charts.
 */
export function partTypes(p) {
  return p.parts.map((q) => {
    const kind = PART_KINDS.find((k) => k in q);
    return { name: q.name, kind, ...(q.role ? { role: q.role } : {}), ...(q.double ? { double: true } : {}), ...(q.swayEdge ? { swayEdge: q.swayEdge } : {}) };
  });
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
/** Stage 11f: the middle of a part's bounds (the cards are gone: lanterns and torches are parts now). */
const partMid = (p, name) => { const b = partBounds(p, name); return b ? [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2] : null; };
const cardMid = partMid;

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
      // The torch flames: the top of each torch (a post with its flame), a little down.
      a.fires = ['torch l', 'torch r'].map((n) => { const b = B(n); return b ? [(b[0] + b[3]) / 2, b[4] - 15, (b[2] + b[5]) / 2] : null; }).filter(Boolean);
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
      }, ...spiritCircleSizes(p, m, outer) };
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

/**
 * Stage 11f (Part 3): the Spirit Circle's size and heights against the Lodge.
 * - stoneRadius: the stones' outermost edge from the centre (proxy units).
 * - heights: the standing stones' (their mean top) and the great totem's (its
 *   headdress top).
 * - lodgeRef: the Lodge proxy's wall-and-roof height (its roof's top, the
 *   crown left out) and width (the widest ring of walls and roof).
 * - heights and lodgeRef are in Lodge proxy units, sized as seen in game:
 *   the circle's own proxy units times unitScale, the circle's world size per
 *   proxy unit over the Lodge's (heightsProxy keeps the circle's own units).
 *   So heights / lodgeRef.wallRoof is the in-game ratio (targets 0.9, 1.6).
 * - unitScale: the circle is drawn with its stones' outer edge at
 *   SPIRIT_STONE_STEPS typical steps (rules6.spiritCircleScale, part R), a
 *   typical step being STEP_CELLS cells; the Lodge is drawn LODGE_CELLS cells
 *   across its LODGE_STRUCT_PX picture, rawPerPx proxy units per picture px
 *   (its sheet's flatInfo). unitScale = (SPIRIT_STONE_STEPS · STEP_CELLS /
 *   stoneRadius) / (LODGE_CELLS / LODGE_STRUCT_PX / rawPerPx). The two sheets
 *   are not painted at one pixel scale (see the 11f notes), so proxy units
 *   alone don't compare. tests/tools/proxy6.test.ts checks these constants
 *   against rules6 and entityView.
 */
export const SPIRIT_STONE_STEPS = 1.7;
export const STEP_CELLS = 1.0174;
export const LODGE_CELLS = 2.75;
export const LODGE_STRUCT_PX = 320;
function lodgeCellsPerUnit() {
  const b = JSON.parse(readFileSync(join(ROOT, 'public/assets/buildings6/lodge.json'), 'utf8'));
  return LODGE_CELLS / LODGE_STRUCT_PX / b.flatInfo.rawPerPx;
}
function lodgeRef() {
  const lodge = JSON.parse(readFileSync(join(ART, 'lodge.json'), 'utf8'));
  const m = subdivide(lodge, 'low');
  let top = 0, r = 0;
  lodge.parts.forEach((q, i) => {
    if (!['walls', 'roof'].includes(q.name)) return;
    for (let k = 0; k < m.pos.length; k += 3) {
      if (m.part[k / 3] !== i) continue;
      top = Math.max(top, m.pos[k + 1]); r = Math.max(r, Math.hypot(m.pos[k], m.pos[k + 2]));
    }
  });
  return { wallRoof: round(top, 1), width: round(2 * r, 1) };
}
function spiritCircleSizes(p, m, outer) {
  const ref = lodgeRef();
  const tops = [];
  let totem = 0;
  p.parts.forEach((q, i) => {
    const stone = /^stone/.test(q.name), tot = /^totem|^headdress/.test(q.name);
    if (!stone && !tot) return;
    let t = 0;
    for (let k = 0; k < m.pos.length; k += 3) if (m.part[k / 3] === i) t = Math.max(t, m.pos[k + 1]);
    if (stone) tops.push(t); else totem = Math.max(totem, t);
  });
  const stones = tops.reduce((a, b) => a + b, 0) / Math.max(1, tops.length);
  const k = (SPIRIT_STONE_STEPS * STEP_CELLS) / outer / lodgeCellsPerUnit();
  return {
    stoneRadius: round(outer, 1),
    heights: { stones: round(stones * k, 1), totem: round(totem * k, 1) },
    heightsProxy: { stones: round(stones, 1), totem: round(totem, 1) },
    lodgeRef: ref,
    ratios: {
      stones: round((stones * k) / ref.wallRoof, 3), totem: round((totem * k) / ref.wallRoof, 3), unitScale: round(k, 4),
      circleToLodge: round((2 * outer * k) / ref.width, 3),
    },
  };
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

/** Stage 11f (Part 5): one shared pitch per building, within these bounds (degrees). */
export const PITCH_RANGE = [50, 60];
/** Stage 11f: each view's azimuth stays within this of its nominal one (fit.az: 0, ±45, 180; ±90 for the round Lodge, Truth Lodge and Campfire). */
export const AZ_WINDOW = 20;
/** Stage 11f: the outline match limit per view, and where the fit starts pushing (a margin under it). */
export const MAX_MISS = 0.03;

function objective(p, outlines, step) {
  let e = 0;
  const fit = p.extra?.fit ?? {};
  for (const s of score(p, outlines, step, 'fit')) e += s.miss + (fit.spill ?? 0.5) * s.spill + (fit.overlap ?? 0.6) * s.overlap + 8 * Math.max(0, s.miss - (fit.missAt ?? 0.022));
  // Nothing higher than the highest painted pixel (+3% allowed; the fit keeps a margin).
  for (const t of topOvershoot(p, outlines, 'fit')) e += (fit.topW ?? 4) * Math.max(0, t.share - (fit.topAt ?? 0.02));
  return e;
}

/** Stage 11f: moves a part by (dx, dy, dz), whatever its kind (the fit's groups). */
export function translatePart(part, d) {
  const add3 = (q) => [q[0] + d[0], q[1] + d[1], q[2] + d[2]];
  if (part.box) part.box = [part.box[0] + d[0], part.box[1] + d[0], part.box[2] + d[1], part.box[3] + d[1], part.box[4] + d[2], part.box[5] + d[2]];
  else if (part.quad) part.quad = part.quad.map(add3);
  else if (part.beam) part.beam = { ...part.beam, a: add3(part.beam.a), b: add3(part.beam.b) };
  else if (part.cylinder) part.cylinder = { ...part.cylinder, x: (part.cylinder.x ?? 0) + d[0], z: (part.cylinder.z ?? 0) + d[2], y0: part.cylinder.y0 + d[1], y1: part.cylinder.y1 + d[1] };
  else if (part.roof) part.roof = { ...part.roof, x: (part.roof.x ?? 0) + d[0], z: (part.roof.z ?? 0) + d[2], y0: part.roof.y0 + d[1], y1: part.roof.y1 + d[1] };
  else if (part.lathe || part.ring) {
    part.x = (part.x ?? 0) + d[0]; part.z = (part.z ?? 0) + d[2];
    const up = (prof) => prof.map(([r, y]) => [r, y + d[1]]);
    if (part.lathe) part.lathe = up(part.lathe);
    else part.ring = { outer: up(part.ring.outer), inner: up(part.ring.inner) };
  } else throw new Error(`translatePart: ${part.name}: unknown kind`);
}

/**
 * Stage 11f: a feather star (crowns, the totem's headdress, flames, smoke):
 * three upright quads crossed at 60° (`n` quads crossed at 180°/n: the War
 * Lodge's crest is two at 90°), double-sided, standing on the vertical
 * axis at (c[0], c[1]) from y0 (inside the roof peak, mast top or altar) to
 * y1. Each is a trapezoid `wb` wide at the bottom and `wt` at the top
 * (`side` × `wt` for all but the first), turned `rot` degrees (0: the first
 * faces the front); or, `shape: kite`, a kite from a point at the foot to a
 * point at the top, `wt` wide at `ym` of the height. fit.stars lists them
 * (the quads are rebuilt from these numbers whenever the fit moves them).
 */
export function starQuads(st) {
  const out = [];
  const n = st.n ?? 3, stepDeg = 180 / n;
  for (let k = 0; k < n; k++) {
    const a = ((st.rot ?? 0) + stepDeg * k) * Math.PI / 180;
    const ux = Math.cos(a), uz = -Math.sin(a);
    const c = (w, y, sgn) => [round(st.c[0] + sgn * ux * w / 2, 1), round(y, 1), round(st.c[1] + sgn * uz * w / 2, 1)];
    // The first quad (facing the front) is `wt` wide at the top; the others `side` × that (a fan, shallow front to back).
    const wt = st.wt * (k ? st.side ?? 1 : 1), wb = Math.min(st.wb, wt);
    if (st.shape === 'kite') {
      // A kite: a point at the foot and the top, widest at ym (a share of the height up): its wide ends sit lower,
      // so from the corner views the far end doesn't rise over the top.
      const ym = st.y0 + (st.y1 - st.y0) * (st.ym ?? 0.6);
      out.push([c(0, st.y0, 1), c(wt, ym, 1), c(0, st.y1, 1), c(wt, ym, -1)]);
    } else out.push([c(wb, st.y0, -1), c(wb, st.y0, 1), c(wt, st.y1, 1), c(wt, st.y1, -1)]);
  }
  return out;
}
export function applyStars(p) {
  for (const st of p.extra?.fit?.stars ?? []) {
    // The foot follows its support (foot: { part, path, below }): `below` under that number (a roof's top, a mast's top).
    if (st.foot) {
      let o = p.parts.find((q) => q.name === st.foot.part);
      const keys = st.foot.path.split('.');
      for (const k of keys) o = o[k];
      st.y0 = round(o - st.foot.below, 1);
    }
    const qs = starQuads(st);
    st.parts.forEach((n, k) => {
      const part = p.parts.find((q) => q.name === n);
      if (!part) throw new Error(`${p.id}: star part ${n} missing`);
      part.quad = qs[k];
    });
  }
}

/** The numbers the fit may move: the shared pitch, view azimuths and anchors, part numbers, groups of parts. */
function params(p) {
  const fit = p.extra?.fit ?? {};
  const fix = new Set(fit.fix ?? []);
  const out = [];
  const az = fit.az ?? [0, 45, 180, -45];
  const azRange = Math.min(AZ_WINDOW, fit.azRange ?? AZ_WINDOW);
  const [pLo, pHi] = fit.pitch !== undefined ? [fit.pitch, fit.pitch] : PITCH_RANGE;
  // One shared pitch: all four views move together.
  for (const v of p.views) v.pitchDeg = Math.min(pHi, Math.max(pLo, p.views[0].pitchDeg));
  if (pHi > pLo) out.push({ get: () => p.views[0].pitchDeg, set: (x) => { for (const v of p.views) v.pitchDeg = x; }, lo: pLo, hi: pHi, step: 1.5 });
  p.views.forEach((v, k) => {
    if (k > 0) v.azimuthDeg = Math.min(az[k] + azRange, Math.max(az[k] - azRange, v.azimuthDeg));
    if (k > 0 && !fix.has(`views.${k}.azimuthDeg`)) out.push({ get: () => v.azimuthDeg, set: (x) => { v.azimuthDeg = x; }, lo: az[k] - azRange, hi: az[k] + azRange, step: 2 });
    out.push({ get: () => v.anchor[0], set: (x) => { v.anchor[0] = x; }, step: 6 });
    out.push({ get: () => v.anchor[1], set: (x) => { v.anchor[1] = x; }, step: 6 });
  });
  // Feather stars: place, top and top width (the foot stays where it was set, in its peak).
  for (const st of fit.stars ?? []) {
    if (st.fixed) continue;
    const c0 = [...st.c], y1 = st.y1, wt = st.wt;
    const num = (get, set, lo, hi, step) => out.push({ get, set: (x) => { set(Math.min(hi, Math.max(lo, x))); applyStars(p); }, lo, hi, step });
    const cr = st.cRange ?? 20;
    num(() => st.c[0], (x) => { st.c[0] = x; }, c0[0] - cr, c0[0] + cr, 4);
    num(() => st.c[1], (x) => { st.c[1] = x; }, c0[1] - cr, c0[1] + cr, 4);
    num(() => st.y1, (x) => { st.y1 = x; }, Math.max(st.y0 + 40, y1 - 120), y1 + 60, 8);
    num(() => st.wt, (x) => { st.wt = x; }, Math.max(st.wb, wt * (st.wtLo ?? 0.5)), wt * 1.3, 8);
    if (st.side !== undefined) num(() => st.side, (x) => { st.side = x; }, 0.35, 1, 0.08);
  }
  // Groups of parts that move together (fit.groups: [{ parts: [names], range, axes }]): a lantern and its arm, a feather star.
  for (const g of fit.groups ?? []) {
    const parts = g.parts.map((n) => p.parts.find((q) => q.name === n)).filter(Boolean);
    const range = g.range ?? 30;
    for (const a of g.axes ?? [0, 1, 2]) {
      let cur = 0;
      out.push({ get: () => cur, set: (x) => { const d = [0, 0, 0]; d[a] = x - cur; for (const q of parts) translatePart(q, d); cur = x; }, lo: -range, hi: range, step: 6 });
    }
  }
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
  // Parts in a star or a group only move with it; parts named in fit.fix by name stay put too.
  const held = new Set([...(fit.stars ?? []).flatMap((st) => st.parts), ...(fit.groups ?? []).flatMap((g) => g.parts), ...(fit.fixNames ?? [])]);
  p.parts.forEach((part, i) => {
    if (held.has(part.name)) return;
    for (const k of Object.keys(part)) if (!['name', 'skip', 'tex', 'double', 'bottom', 'frontOnly', 'arc', 'sz', 'role', 'swayEdge'].includes(k) && !fix.has(`parts.${i}`)) walk(part, `parts.${i}`, k);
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
  // A star's foot follows its support, whatever moved.
  if ((fit.stars ?? []).some((st) => st.foot)) for (const q of out) { const set = q.set; q.set = (x) => { set(x); applyStars(p); }; }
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
  // Stage 11f: the stars' numbers too (and their quads again, from the rounded numbers).
  for (const st of p.extra?.fit?.stars ?? []) {
    st.c = st.c.map((v) => round(v, 1));
    for (const k of ['y0', 'y1', 'wt', 'wb']) st[k] = round(st[k], 1);
    if (st.side !== undefined) st.side = round(st.side, 3);
  }
  applyStars(p);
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
