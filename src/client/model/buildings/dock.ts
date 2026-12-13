// Stage 11h (B2): the Dock (3×3), half on land and half over water, built
// from the kit. Reference: Elliott's v6 sheet art/raw/v6/dock_4v.png: a
// boat shed of woven walls on a stone plinth with log corner posts, a
// gabled thatch roof with a blue band over the ridge and a feather crown
// above the door, the door hung with a cream cloth between two small
// banners; out over the water a plank slipway running down out of the
// shed's open end on wet stilts, a canoe, a side walkway with a rope rail,
// and a lantern on a post at the end.
//
// Orientation (docs/notes/stage-11h-foundation.md): the sim's door node
// (0, 0, 2) is the PIER, over water, so +z is the water side and the
// slipway runs down toward it; the waiting canoe lies past the slipway's
// end (anchors.extra.canoe; the sim's pier node is anchors.extra.pier). The
// shed's door faces INLAND (-z) and is one Kin tall at anchors.doorNode =
// (0, 0, -2).

import {
  GeoBuilder, beam, bentArm, box, card, clothQuad, decalQuad, featherFan, gem, lathe, MODE_DECAL, MODE_STRIP, patch, post, range, rng, ropeWrap,
  stone, strip, tube, type V3,
} from '../kit';
import { type BuildingModel, DOOR_H, footprintOf, partsOf, topOf } from '../building';

/** The shed's door node (land side), and the sim's pier node (water side). */
export const DOCK_LAND_DOOR: V3 = [0, 0, -2];
export const DOCK_PIER: V3 = [0, 0, 2];

/** Sizes in steps, from the door (DOOR_H). */
export const DOCK = {
  plinth: { x: 0.62, z0: -1.3, z1: -0.25, h: 0.12 },
  shed: { hw: 0.55, z0: -1.2, z1: -0.25, wallT: 0.05, eave: 0.74, postR: 0.05 },
  door: { w: 0.4, h: DOOR_H, postR: 0.04, lintelR: 0.035 },
  roof: { hw: 0.72, eave: 0.73, ridge: 1.12, z0: -1.36, z1: -0.1, t: 0.05, fringe: 0.08 },
  slip: { hw: 0.22, z0: -0.95, zEnd: 0.62, yTop: 0.15, yEnd: 0.03, t: 0.04 },
  walk: { x0: 0.31, x1: 0.6, z0: -0.32, z1: 1.36, yTop: 0.17, t: 0.04 },
  stiltFoot: -0.09,
  canoe: { len: 0.8, w: 0.2, z: 1.05, top: 0.06, depth: 0.11 },
  rail: { h: 0.27 },
  lanternPost: { h: 0.92 },
  lantern: { h: 0.2, r: 0.058 },
};

export function buildDock(seed: number): BuildingModel {
  const r = rng(seed * 7919 + 607);
  const b = new GeoBuilder();
  const D = DOCK;
  const P = D.plinth, S = D.shed, DR = D.door, R = D.roof, SL = D.slip, W = D.walk;
  const dw = DR.w / 2;

  // --- The stone plinth (a notch for the door at the back, so the opening reaches the ground)
  b.begin('plinthL', 'plinth', 0.02, 1, ['ground']);
  box(b, [-P.x, 0, P.z0], [-dw, P.h, P.z1], 'stones');
  b.begin('plinthR', 'plinth', 0.04, 1, ['ground']);
  box(b, [dw, 0, P.z0], [P.x, P.h, P.z1], 'stones');
  b.begin('plinthM', 'plinth', 0.06, 1, ['ground', 'plinthL', 'plinthR']);
  box(b, [-dw, 0, S.z0 + S.wallT / 2], [dw, P.h, P.z1], 'stones');
  // A few loose stones round its foot.
  for (let k = 0; k < 6; k++) {
    b.begin(`footStone${k}`, 'stone', 0.07 + k * 0.004, 1, ['ground']);
    const side = k % 2 ? 1 : -1;
    stone(b, r, [side * (P.x + 0.02), 0, P.z0 + 0.15 + (Math.floor(k / 2) * (P.z1 - P.z0 - 0.3)) / 2 + range(r, -0.05, 0.05)], 0.09 * range(r, 0.85, 1.15));
  }

  // --- Stilts in the water (wet_wood; the weed line just above the foot)
  const slipY = (z: number) => (z <= P.z1 ? SL.yTop : SL.yTop + ((SL.yEnd - SL.yTop) * (z - P.z1)) / (SL.zEnd - P.z1));
  const stilts: { name: string; x: number; z: number; topY: number; on: string }[] = [];
  for (const z of [0.12, 0.5]) for (const x of [-SL.hw + 0.05, SL.hw - 0.05]) stilts.push({ name: `stiltS${stilts.length}`, x, z, topY: slipY(z) - SL.t, on: 'slipway' });
  for (const z of [0.15, 0.75, 1.3]) for (const x of [W.x0 + 0.04, W.x1 - 0.04]) stilts.push({ name: `stiltW${stilts.length}`, x, z, topY: W.yTop - W.t, on: 'walkway' });
  stilts.forEach((s, k) => {
    b.begin(s.name, 'stilt', 0.08 + k * 0.008, 2, ['ground']);
    tube(b, [s.x, D.stiltFoot, s.z], [s.x + range(r, -0.008, 0.008), s.topY + 0.005, s.z], 0.04, 0.036, { slot: 'wet_wood', seg: 7, caps: true });
  });

  // --- The shed: log corner posts, woven walls (the back one round the door), open toward the water
  const corners: [number, number, string][] = [[-S.hw, S.z0, 'BL'], [S.hw, S.z0, 'BR'], [-S.hw, S.z1, 'FL'], [S.hw, S.z1, 'FR']];
  corners.forEach(([x, z, n], k) => {
    b.begin(`post${n}`, 'post', 0.18 + k * 0.012, 3, [x < 0 ? 'plinthL' : 'plinthR']);
    post(b, [x, 0, z], [x, S.eave + 0.06, z], S.postR, { ropes: [0.3, 0.85] });
  });
  const t = S.wallT / 2;
  b.begin('wallL', 'wall', 0.25, 4, ['plinthL', 'postBL', 'postFL']);
  box(b, [-S.hw - t, P.h, S.z0], [-S.hw + t, S.eave, S.z1], 'woven');
  b.begin('wallR', 'wall', 0.27, 4, ['plinthR', 'postBR', 'postFR']);
  box(b, [S.hw - t, P.h, S.z0], [S.hw + t, S.eave, S.z1], 'woven');
  b.begin('wallBackL', 'wall', 0.29, 4, ['plinthL', 'postBL']);
  box(b, [-S.hw, P.h, S.z0 - t], [-dw - DR.postR, S.eave, S.z0 + t], 'woven');
  b.begin('wallBackR', 'wall', 0.31, 4, ['plinthR', 'postBR']);
  box(b, [dw + DR.postR, P.h, S.z0 - t], [S.hw, S.eave, S.z0 + t], 'woven');

  // --- The door at the back (inland): posts, a lintel, the cloth
  const doorZ = S.z0 - t - 0.012;
  b.begin('doorPostL', 'post', 0.47, 5, ['plinthL', 'wallBackL']);
  post(b, [-dw - DR.postR, 0, doorZ + 0.01], [-dw - DR.postR, DR.h + DR.lintelR * 2 + 0.04, doorZ + 0.01], DR.postR, { ropes: [0.35] });
  b.begin('doorPostR', 'post', 0.48, 5, ['plinthR', 'wallBackR']);
  post(b, [dw + DR.postR, 0, doorZ + 0.01], [dw + DR.postR, DR.h + DR.lintelR * 2 + 0.04, doorZ + 0.01], DR.postR, { ropes: [0.35] });
  b.begin('lintel', 'beam', 0.5, 5, ['doorPostL', 'doorPostR']);
  const lintelHalf = dw + DR.postR * 2 + 0.06;
  beam(b, [-lintelHalf, DR.h + DR.lintelR, doorZ], [lintelHalf, DR.h + DR.lintelR, doorZ], DR.lintelR);
  b.begin('wallBackTop', 'wall', 0.51, 4, ['lintel', 'wallBackL', 'wallBackR']);
  box(b, [-dw - DR.postR, DR.h + DR.lintelR * 2 - 0.005, S.z0 - t], [dw + DR.postR, S.eave, S.z0 + t], 'woven');
  b.begin('doorCloth', 'cloth', 0.52, 14, ['lintel'], 'cloth');
  clothQuad(b, [0, DR.h + DR.lintelR * 0.3, doorZ - DR.lintelR * 0.6], [0, 0, -1], 0.34, 0.5, 'banner_door');
  // A small banner each side of the door, as painted.
  for (const s of [-1, 1]) {
    b.begin(s < 0 ? 'wallBannerL' : 'wallBannerR', 'cloth', 0.53, 14, [s < 0 ? 'wallBackL' : 'wallBackR'], 'cloth');
    clothQuad(b, [s * 0.39, S.eave - 0.08, S.z0 - t - 0.006], [0, 0, -1], 0.15, 0.3, 'banner_tall');
  }
  // The dark inside behind the door cloth.
  b.begin('inside', 'inside', 0.33, 4, ['plinthM']);
  box(b, [-dw, P.h, S.z0 + t], [dw, DR.h, S.z0 + t + 0.06], 'dark', { open: ['bottom', 'front'] });

  // --- Gables (woven) under the roof at both ends
  const ridgeUnder = R.ridge - R.t - 0.02;
  const eaveUnderAt = (x: number) => R.eave - R.t + ((R.ridge - R.eave) * (R.hw - Math.abs(x))) / R.hw;
  b.begin('gableBack', 'wall', 0.56, 4, ['wallBackL', 'wallBackR', 'wallBackTop']);
  for (const zz of [S.z0]) {
    const a: V3 = [S.hw, S.eave - 0.01, zz], c: V3 = [-S.hw, S.eave - 0.01, zz], d: V3 = [0, ridgeUnder, zz];
    b.faceted([[a, c, d], [c, a, d]], 'woven');
  }
  b.begin('gableFront', 'wall', 0.57, 4, ['postFL', 'postFR']);
  {
    const zz = S.z1, a: V3 = [-S.hw, S.eave - 0.01, zz], c: V3 = [S.hw, S.eave - 0.01, zz], d: V3 = [0, ridgeUnder, zz];
    b.faceted([[a, c, d], [c, a, d]], 'woven');
    // A tie beam across the open end, at the eaves.
  }
  b.begin('tieBeam', 'beam', 0.58, 3, ['postFL', 'postFR']);
  beam(b, [-S.hw - 0.04, S.eave - 0.02, S.z1 + 0.02], [S.hw + 0.04, S.eave - 0.02, S.z1 + 0.02], 0.035, { ropeEnds: 0.06 });
  void eaveUnderAt;

  // --- The gabled thatch roof: two slopes (with thickness), fringe at the eaves, a band over the ridge
  const roofY = (x: number) => R.eave + ((R.ridge - R.eave) * (R.hw - Math.abs(x))) / R.hw;
  for (const s of [-1, 1]) {
    const nm = s < 0 ? 'roofL' : 'roofR';
    b.begin(nm, 'roof', s < 0 ? 0.62 : 0.68, 6, [s < 0 ? 'wallL' : 'wallR', 'gableBack', 'gableFront', s < 0 ? 'postBL' : 'postBR']);
    // Top: u from the eave to the ridge, v along z (the order keeps the normal outward).
    const top = (u: number, v: number): V3 => {
      const x = s * R.hw * (1 - u);
      const z = s < 0 ? R.z1 + (R.z0 - R.z1) * v : R.z0 + (R.z1 - R.z0) * v;
      const sag = 0.012 * Math.sin(Math.PI * v) * Math.sin(Math.PI * u);
      return [x, roofY(x) - sag, z];
    };
    patch(b, 4, 6, top, 'thatch');
    patch(b, 4, 6, (u, v) => { const p = top(u, v); return [p[0], p[1] - R.t, p[2]]; }, 'thatch', { flip: true });
    // The thick edges: eave, both gable ends.
    patch(b, 1, 6, (u, v) => { const p = top(0, v); return [p[0], p[1] - R.t * u, p[2]]; }, 'thatch', { double: true });
    for (const v of [0, 1]) patch(b, 4, 1, (u, w) => { const p = top(u, v); return [p[0], p[1] - R.t * w, p[2]]; }, 'thatch', { double: true });
  }
  b.begin('fringe', 'fringe', 0.72, 6, ['roofL', 'roofR']);
  for (const s of [-1, 1]) {
    const pts: V3[] = [];
    for (let i = 0; i <= 8; i++) pts.push([s * (R.hw + 0.006), R.eave - R.t + 0.02 - D.roof.fringe / 2, R.z0 + ((R.z1 - R.z0) * i) / 8]);
    strip(b, pts, () => [0, 1, 0], R.fringe, 'thatch_fringe');
  }
  // The blue band over the ridge, from end to end (tribe coloured).
  b.begin('ridgeBand', 'band', 0.76, 7, ['roofL', 'roofR']);
  const bw = 0.17;
  b.surface(12, 4, (u, v) => {
    const x = (v - 0.5) * bw;
    return [x, roofY(x) + 0.01, R.z0 + 0.02 + (R.z1 - R.z0 - 0.04) * u];
  }, (u, v) => [(u * (R.z1 - R.z0)) / bw, v], { slot: 'band_blue', mode: MODE_STRIP, double: true });

  // --- The slipway: planks running out of the shed and down toward the water, with side rails
  b.begin('slipway', 'deck', 0.34, 8, ['plinthM', 'plinthL', 'plinthR', ...stilts.filter((s) => s.on === 'slipway').map((s) => s.name)]);
  const slipTop = (u: number, v: number): V3 => { const z = SL.z0 + (SL.zEnd - SL.z0) * v; return [-SL.hw + 2 * SL.hw * u, slipY(z), z]; };
  // u across (the boards run across the slip), v along z.
  patch(b, 2, 10, (u, v) => slipTop(1 - u, v), 'planks');
  patch(b, 1, 10, (u, v) => { const p = slipTop(0, v); return [p[0], p[1] - SL.t * u, p[2]]; }, 'planks', { double: true });
  patch(b, 1, 10, (u, v) => { const p = slipTop(1, v); return [p[0], p[1] - SL.t * u, p[2]]; }, 'planks', { double: true });
  patch(b, 2, 1, (u, v) => { const p = slipTop(u, 1); return [p[0], p[1] - SL.t * v, p[2]]; }, 'planks', { double: true });
  patch(b, 2, 10, (u, v) => { const p = slipTop(u, v); return [p[0], p[1] - SL.t, p[2]]; }, 'planks', { double: true });
  b.begin('slipRails', 'beam', 0.36, 8, ['slipway']);
  for (const s of [-1, 1]) {
    const pts: V3[] = [];
    for (const z of [SL.z0 + 0.05, P.z1, SL.zEnd - 0.02]) pts.push([s * (SL.hw + 0.005), slipY(z) + 0.01, z]);
    tube(b, pts[0]!, pts[1]!, 0.028, 0.028, { slot: 'bark', seg: 6, caps: true });
    tube(b, pts[1]!, pts[2]!, 0.028, 0.028, { slot: 'bark', seg: 6, caps: true });
  }

  // --- The side walkway with a rope rail on posts
  b.begin('walkway', 'deck', 0.38, 8, ['plinthR', ...stilts.filter((s) => s.on === 'walkway').map((s) => s.name)]);
  box(b, [W.x0, W.yTop - W.t, W.z0], [W.x1, W.yTop, W.z1], 'planks', { open: [] });
  const railZ = [-0.05, 0.42, 0.89];
  const railTops: V3[] = [];
  railZ.forEach((z, k) => {
    b.begin(`railPost${k}`, 'post', 0.4 + k * 0.01, 9, ['walkway']);
    const x = W.x1 - 0.035;
    post(b, [x, W.yTop - 0.02, z], [x, W.yTop + D.rail.h, z], 0.026, { caps: true });
    railTops.push([x, W.yTop + D.rail.h - 0.03, z]);
  });

  // --- The lantern post at the walkway's end (the rope rail's last post)
  const lp: V3 = [W.x1 - 0.04, W.yTop - 0.02, W.z1 - 0.05];
  const lpTop: V3 = [lp[0], D.lanternPost.h, lp[2]];
  b.begin('lanternPost', 'post', 0.44, 9, ['walkway']);
  post(b, lp, lpTop, 0.04, { ropes: [0.25, 0.8] });
  railTops.push([lp[0], W.yTop + D.rail.h - 0.03, lp[2]]);
  b.begin('ropeRail', 'rope', 0.46, 9, ['railPost0', 'railPost1', 'railPost2', 'lanternPost']);
  for (let k = 0; k + 1 < railTops.length; k++) {
    const a = railTops[k]!, c = railTops[k + 1]!;
    const n = 4;
    for (let i = 0; i < n; i++) {
      const sagAt = (t: number): V3 => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t - 0.05 * Math.sin(Math.PI * t), a[2] + (c[2] - a[2]) * t];
      tube(b, sagAt(i / n), sagAt((i + 1) / n), 0.013, 0.013, { slot: 'rope', seg: 5, caps: true });
    }
    ropeWrap(b, a, [0, 1, 0], 0.034, 0.035);
  }

  // --- The canoe waiting past the slipway's end: a dugout hull with canoe_top over it
  const CN = D.canoe;
  const half = CN.len / 2;
  const hullAt = (u: number, th: number): V3 => {
    // u along (0 at the stern, by the slipway; 1 the bow, out on the water), th round the bottom (0..π).
    const s = Math.sin(Math.PI * u);
    const wHalf = (CN.w / 2) * Math.pow(s, 0.55);
    const dep = CN.depth * Math.pow(s, 0.4);
    const rise = 0.035 * Math.pow(Math.abs(2 * u - 1), 3); // the ends rise a little
    return [Math.cos(th) * wHalf, CN.top + rise - Math.sin(th) * dep, CN.z - half + CN.len * u];
  };
  b.begin('canoeHull', 'canoe', 0.8, 10, ['ground']);
  patch(b, 10, 5, (u, v) => hullAt(u, v * Math.PI), 'bark', { flip: true });
  b.begin('canoeTop', 'canoe', 0.82, 10, ['canoeHull']);
  // The decal laid over the gunwales (bow at the image's top: at +z).
  b.surface(2, 10, (u, v) => {
    const uu = 1 - v; // along: v = 0 (the image's top) at the bow
    const p0 = hullAt(uu, 0), p1 = hullAt(uu, Math.PI);
    const x = p1[0] + (p0[0] - p1[0]) * u;
    return [x * 1.18, Math.max(p0[1], p1[1]) - 0.004, p0[2]];
  }, (u, v) => [u, v], { slot: 'canoe_top', mode: MODE_DECAL });
  const canoe: V3 = [0, CN.top, CN.z];

  // --- The lantern on a bent arm from the end post
  const a0: V3 = [lpTop[0], lpTop[1] - 0.04, lpTop[2]];
  const a1: V3 = [lpTop[0] - 0.1, lpTop[1] + 0.04, lpTop[2] + 0.02];
  const a2: V3 = [lpTop[0] - 0.2, lpTop[1] + 0.02, lpTop[2] + 0.03];
  b.begin('lanternArm', 'arm', 0.86, 13, ['lanternPost']);
  bentArm(b, [a0, a1, a2], 0.024, { taper: 0.75 });
  b.begin('lantern', 'lantern', 0.9, 12, ['lanternArm']);
  const lh = D.lantern.h, lr = D.lantern.r;
  const bodyTop: V3 = [a2[0], a2[1] - 0.05, a2[2]];
  tube(b, [a2[0], a2[1] - 0.01, a2[2]], bodyTop, 0.007, 0.007, { slot: 'rope', seg: 5 });
  lathe(b, bodyTop, [[0.012, 0], [lr * 0.45, -lh * 0.08], [lr * 0.85, -lh * 0.2], [lr, -lh * 0.42], [lr * 0.9, -lh * 0.62], [lr * 0.5, -lh * 0.78], [lr * 0.22, -lh * 0.9], [0.01, -lh]],
    12, 'lantern', { planar: { w: lr * 2.6, top: 0.012, h: lh * 1.45 } });
  const lantern: V3 = [bodyTop[0], bodyTop[1] - lh * 0.45, bodyTop[2]];
  b.begin('lanternTassel', 'feather', 0.91, 11, ['lantern'], 'feathers');
  card(b, [bodyTop[0], bodyTop[1] - lh + 0.005, bodyTop[2]], [0, -1, 0], [0, 0, 1], 0.12, 0.05, 'feather_teal');

  // --- The feather crown over the door end of the ridge, a gem facing inland
  const crownZ = R.z0 + 0.12;
  b.begin('crownGem', 'gem', 0.92, 10, ['ridgeBand', 'roofL', 'roofR']);
  gem(b, [0, R.ridge + 0.02, crownZ - 0.04], 0.05);
  b.begin('crownBand', 'crown', 0.93, 10, ['crownGem', 'roofL', 'roofR']);
  decalQuad(b, [0, R.ridge - 0.07, R.z0 - 0.002], [0, 0.3, -1], 0.36, 0.22, 'crown_band', { lift: 0.004, double: true });
  featherFan(b, r, {
    centre: [0, R.ridge - 0.01, crownZ], rootRadius: 0.05, count: 9, length: 0.34, width: 0.1, spread: 0.7,
    order0: 0.94, order1: 1, group: 11, on: ['crownGem', 'ridgeBand'], frontAngle: Math.PI + 0.2,
  });

  const parts = partsOf(b.parts);
  const top = topOf(parts);
  return {
    solid: b.geometry('solid'),
    feathers: b.geometry('feathers'),
    cloth: b.geometry('cloth'),
    parts,
    anchors: {
      door: [0, 0, S.z0 - t],
      doorTop: DR.h,
      doorNode: DOCK_LAND_DOOR,
      doorWidth: DR.w,
      lanterns: [lantern],
      windows: [],
      smoke: [],
      fire: [],
      top,
      extra: { canoe, pier: DOCK_PIER, slipEnd: [0, SL.yEnd, SL.zEnd] },
    },
    size: { eaves: 2 * R.hw, height: top, footprint: footprintOf('dock') },
  };
}
