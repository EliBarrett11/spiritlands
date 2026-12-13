// Stage 11h (B1): the Truthsinger Lodge (3×3), built from the kit (kit.ts).
//
// The reference is Elliott's v6 sheet art/raw/v6/truth_lodge_4v.png: a wide
// round hut, its low walls woven between log posts with a blue band low down
// and glowing windows, under a low thatch dome in four layers. Two blue rings
// run round the dome and four blue straps cross it up to a raised turquoise
// medallion in a ring of lying feathers. The front has a double cloth door
// between two carved totem posts (faces with turquoise eyes, pointed tops),
// a carved pediment over the lintel; the back wall has the spirit eye.
//
// Sizes are from the door (one Kin tall, 0.6), then the Lodge's kit at 1.15×
// its radius; tuned against the painting from the default camera. The
// measured sizes and decisions are in docs/notes/stage-11h-b1.md.

import { DOOR_H, doorNodeOf, footprintOf, partsOf, topOf, type BuildingModel } from '../building';
import {
  GeoBuilder, band, beam, box, clothQuad, decalQuad, featherFan, gableEnd, gemKnob, medallion, meridianStrap, ringOfLogs, rng,
  stoneRing, thatchSkirt, tube, wallArc, type V3,
} from '../kit';

const S = 1.15; // the Lodge kit's radius scale

/** The Truthsinger Lodge's sizes (steps). */
export const TRUTH = {
  stones: { radius: 0.75 * S + 0.03, count: 22, size: 0.11 },
  wall: { radius: 0.75 * S, height: 0.72 },
  posts: { radius: 0.765 * S, count: 14, logRadius: 0.058, height: 0.76 },
  wallBand: { y: 0.13, width: 0.08 },
  door: { height: DOOR_H, width: 0.46, postR: 0.078, postH: 0.98, lintelR: 0.042 },
  windows: { y: 0.4, size: 0.22 },
  eye: { y: 0.4, w: 0.5, h: 0.35 },
  roof: { eaveR: 0.75 * S + 0.11, eaveY: 0.74, peakY: 1.32, peakR: 0.25, layerOut: 0.05, rag: 0.03, ragFront: 0.012, fringe: 0.04 },
  rings: { width: 0.085 },
  strap: { width: 0.085 },
  medallion: { r: 0.19, h: 0.05 },
  feathers: { count: 16, len: 0.4, w: 0.13, spread: 1.32 },
} as const;

/** The dome's base profile: radius at height y. */
export function truthRoofProfile(y: number): number {
  const R = TRUTH.roof;
  const t = Math.min(1, Math.max(0, (y - R.eaveY) / (R.peakY - R.eaveY)));
  return R.peakR + (R.eaveR - R.peakR) * Math.pow(1 - Math.pow(t, 1.6), 0.6);
}

/** Four skirts: lower edge and top, as a share of eave .. peak. */
const SKIRTS = [
  { t0: 0, t1: 0.3 },
  { t0: 0.22, t1: 0.52 },
  { t0: 0.44, t1: 0.76 },
  { t0: 0.68, t1: 1 },
];

export function buildTruthLodge(seed: number): BuildingModel {
  const r = rng(seed * 7919 + 211);
  const b = new GeoBuilder();
  const T = TRUTH;
  const ty = (t: number) => T.roof.eaveY + (T.roof.peakY - T.roof.eaveY) * t;
  const prof = truthRoofProfile;
  const D = T.door;
  const wallR = T.wall.radius;
  const postX = D.width / 2 + D.postR; // door posts' centres
  // The door frame stands forward of the wall, at the roof's edge (as painted: a porch).
  const postZ = Math.sqrt(wallR * wallR - postX * postX) + 0.09;

  // --- Footing: stones round, the doorway left free
  const stoneGap = Math.asin((postX + 0.02) / T.stones.radius);
  stoneRing(b, r, { radius: T.stones.radius, count: T.stones.count, size: T.stones.size, order0: 0, order1: 0.1, group: 1, a0: stoneGap, a1: Math.PI * 2 - stoneGap });

  // --- Walls: the woven wall (open at the door), then the log posts round it
  const wallGap = Math.asin(postX / wallR);
  b.begin('wovenWall', 'wall', 0.12, 2, ['ground']);
  wallArc(b, { radius: wallR, y0: 0, y1: T.wall.height, a0: wallGap, a1: Math.PI * 2 - wallGap, slot: 'woven', seg: 48 });
  // A low sill of logs under the weave (as painted: the weave stands on a log course).
  wallArc(b, { radius: wallR + 0.012, y0: 0, y1: 0.07, a0: wallGap, a1: Math.PI * 2 - wallGap, slot: 'logs', seg: 48 });
  const P = T.posts;
  // Posts: none in the doorway, none behind the spirit eye (its panel is wider).
  const skipPost = (x: number, z: number) => (z > 0 && Math.abs(x) < postX + 0.1) || (z < 0 && Math.abs(x) < 0.22);
  const logs = ringOfLogs(b, r, {
    radius: P.radius, height: P.height, count: P.count, logRadius: P.logRadius, gap: skipPost,
    order0: 0.14, order1: 0.36, group: 2, on: ['ground', 'wovenWall'], jitter: 0.012, lean: 0.006,
  });
  const postNames = b.parts.filter((p) => p.kind === 'log').map((p) => p.name);
  const wallTop = Math.min(T.wall.height, ...logs.map((l) => l.top));
  b.begin('inside', 'inside', 0.38, 2, ['ground']);
  tube(b, [0, 0, 0], [0, T.wall.height, 0], wallR - 0.02, wallR - 0.02, { slot: 'dark', seg: 28 });

  b.begin('wallBand', 'band', 0.4, 3, ['wovenWall']);
  band(b, {
    rBottom: wallR + 0.006, rTop: wallR + 0.006, yBottom: T.wallBand.y - T.wallBand.width / 2, yTop: T.wallBand.y + T.wallBand.width / 2,
    a0: wallGap, a1: Math.PI * 2 - wallGap, seg: 64,
  });

  // --- Door: two carved totem posts, a lintel, a carved pediment, two cloths
  for (const [k, sx] of [[0, -1], [1, 1]] as const) {
    const nm = k === 0 ? 'doorPostL' : 'doorPostR';
    b.begin(nm, 'post', 0.44 + k * 0.01, 4, ['ground', 'wovenWall']);
    const x = sx * postX;
    tube(b, [x, 0, postZ], [x, D.postH, postZ], D.postR, D.postR * 0.95, { slot: 'bark', seg: 10, caps: true });
    // Rope rings at the foot and under the face; a pointed cap with a turquoise bead.
    tube(b, [x, 0.06, postZ], [x, 0.12, postZ], D.postR * 1.16, D.postR * 1.16, { slot: 'rope', seg: 10, caps: true });
    tube(b, [x, 0.27, postZ], [x, 0.31, postZ], D.postR * 1.14, D.postR * 1.14, { slot: 'rope', seg: 10, caps: true });
    tube(b, [x, D.postH, postZ], [x, D.postH + 0.1, postZ], D.postR * 0.95, 0.012, { slot: 'bark', seg: 10 });
    gemKnob(b, [x, D.postH + 0.005, postZ], D.postR * 0.62, { squash: 0.7 });
    // The carved face (its eyes glow faintly cyan at night).
    b.begin(`${nm}Face`, 'carving', 0.46 + k * 0.01, 4, [nm]);
    decalQuad(b, [x, 0.5, postZ + D.postR * 0.75], [0, 0, 1], 0.15, 0.24, 'totem_face', { lift: 0.006, bend: D.postR * 1.1 });
  }
  const lintelZ = postZ + D.postR * 0.35;
  const lintelHalf = postX + D.postR + 0.05;
  b.begin('lintel', 'beam', 0.48, 4, ['doorPostL', 'doorPostR']);
  beam(b, [-lintelHalf, D.height + D.lintelR, lintelZ], [lintelHalf, D.height + D.lintelR, lintelZ], D.lintelR, { ropeEnds: 0.06 });
  // The pediment: a carved board on the lintel and a low gable over it, a diamond glyph in the middle.
  b.begin('pediment', 'carving', 0.49, 4, ['lintel']);
  const pz0 = lintelZ - 0.03, pz1 = lintelZ + 0.03, py0 = D.height + D.lintelR * 1.6, py1 = py0 + 0.08;
  box(b, [-lintelHalf + 0.03, py0, pz0], [lintelHalf - 0.03, py1, pz1], 'planks', { open: [] });
  gableEnd(b, [-lintelHalf + 0.03, py1, pz1], [lintelHalf - 0.03, py1, pz1], [0, py1 + 0.1, pz1], [0, 0, 1], 'planks');
  gableEnd(b, [-lintelHalf + 0.03, py1, pz0], [lintelHalf - 0.03, py1, pz0], [0, py1 + 0.1, pz0], [0, 0, -1], 'planks');
  decalQuad(b, [0, py1 - 0.005, pz1], [0, 0, 1], 0.11, 0.11, 'diamond_glyph', { lift: 0.006 });
  // The double door: two cloths from the lintel.
  for (const [k, sx] of [[0, -1], [1, 1]] as const) {
    b.begin(`door${k}`, 'cloth', 0.5 + k * 0.01, 14, ['lintel'], 'cloth');
    clothQuad(b, [sx * D.width * 0.25, D.height + D.lintelR * 0.3, lintelZ + D.lintelR * 0.65], [0, 0, 1], D.width * 0.47, 0.46, 'banner_door');
  }

  // --- Windows (4, between the posts) and the spirit eye at the back
  const windows: V3[] = [];
  const step = (Math.PI * 2) / P.count;
  const winAngles = [2 * step, -2 * step, 5 * step, -5 * step]; // midway between posts (posts are at (k + 0.5) steps)
  winAngles.forEach((a, k) => {
    b.begin(`window${k}`, 'window', 0.52 + k * 0.01, 5, ['wovenWall']);
    const n: V3 = [Math.sin(a), 0, Math.cos(a)];
    const rr = wallR + 0.004;
    decalQuad(b, [n[0] * rr, T.windows.y, n[2] * rr], n, T.windows.size, T.windows.size, 'window', { lift: 0.006, bend: rr });
    windows.push([n[0] * (rr + 0.01), T.windows.y, n[2] * (rr + 0.01)]);
  });
  b.begin('spiritEye', 'decal', 0.56, 5, ['wovenWall']);
  decalQuad(b, [0, T.eye.y, -(wallR + 0.004)], [0, 0, -1], T.eye.w, T.eye.h, 'spirit_eye', { lift: 0.006, bend: wallR });
  // Two small tribe banners on the side posts (they sway).
  const sidePosts = logs.map((l, i) => ({ l, i })).filter(({ l }) => Math.abs(Math.abs(Math.sin(l.angle)) - 1) < 0.05);
  sidePosts.forEach(({ l, i }, k) => {
    b.begin(`sideBanner${k}`, 'cloth', 0.57 + k * 0.01, 14, [postNames[i]!, 'wovenWall'], 'cloth');
    const n: V3 = [Math.sin(l.angle), 0, Math.cos(l.angle)];
    const rr = P.radius + P.logRadius - 0.004;
    clothQuad(b, [n[0] * rr, 0.64, n[2] * rr], n, 0.13, 0.26, 'banner_tall', { belly: 0.006 });
  });

  // --- Roof: four overlapping thatch skirts in a low dome
  const outOf = (k: number) => k * T.roof.layerOut;
  SKIRTS.forEach((s, k) => {
    const yEdge = ty(s.t0), yTop = ty(s.t1);
    b.begin(`skirt${k}`, 'skirt', 0.6 + k * 0.06, 6 + k, k === 0 ? [...postNames, 'wovenWall', 'lintel', 'pediment'] : [`skirt${k - 1}`]);
    thatchSkirt(b, r, {
      profile: prof, yEdge, yTop, out: outOf(k), segments: 64 - k * 8, rows: 6,
      rag: T.roof.rag, ragFront: k === 0 ? T.roof.ragFront : T.roof.rag, fringe: T.roof.fringe * (k === 0 ? 1 : 0.85),
      innerR: () => (k === 0 ? wallR - 0.05 : prof(yEdge) + outOf(k - 1) - 0.012),
      innerY: () => (k === 0 ? wallTop - 0.02 : yEdge + 0.008),
      topClose: k === SKIRTS.length - 1,
    });
  });
  // The visible thatch surface at height y (the outermost skirt there, eased over each fringe).
  const outAt = (y: number) => {
    let o = 0;
    SKIRTS.forEach((s, k) => {
      if (k === 0) return;
      const y0 = ty(s.t0) - 0.05, y1 = ty(s.t0) + 0.02;
      o = Math.max(o, outOf(k - 1) + T.roof.layerOut * Math.min(1, Math.max(0, (y - y0) / (y1 - y0))));
    });
    return o;
  };
  const surfAt = (y: number) => prof(y) + outAt(y) + 0.009;

  // Two blue rings round the dome (on skirts 1 and 2)
  const rings: [string, number][] = [['ringLow', ty(SKIRTS[1]!.t0) + 0.035], ['ringHigh', ty(SKIRTS[2]!.t0) + 0.03]];
  rings.forEach(([nm, yb], k) => {
    b.begin(nm, 'band', 0.82 + k * 0.02, 9, [`skirt${k}`, `skirt${k + 1}`]);
    const yt = yb + T.rings.width * 0.75;
    // On its own skirt (tucked under the next one's fringe where they overlap).
    const ringAt = (y: number) => prof(y) + outOf(k + 1) + 0.013;
    band(b, { rBottom: ringAt(yb), yBottom: yb, rTop: ringAt(yt), yTop: yt, seg: 72, rows: 3, radiusAt: ringAt });
  });

  // --- The medallion on the flat top, the cross straps up to it, the feathers round it
  const M = T.medallion;
  const capY = ty(1) + 0.03; // skirt3's top cap
  const medBase = capY - 0.012;
  const strapTopY = (() => {
    // Where the dome's surface meets the medallion's rim.
    let y = ty(1);
    while (y > ty(0.6) && surfAt(y) < M.r + 0.01) y -= 0.002;
    return y;
  })();
  const strapY0 = rings[0]![1];
  [0, Math.PI / 2, Math.PI, -Math.PI / 2].forEach((az, k) => {
    b.begin(`strap${k}`, 'band', 0.86 + k * 0.01, 9, ['skirt1', 'skirt2', 'skirt3']);
    meridianStrap(b, { az, y0: strapY0, y1: strapTopY, width: T.strap.width, radiusAt: (y) => surfAt(y) + 0.004 });
  });
  b.begin('medallion', 'crown', 0.9, 10, ['skirt3']);
  medallion(b, [0, medBase, 0], M.r, M.h, { rimSlot: 'bark', dome: 0.018 });
  // A rope ring round its foot.
  tube(b, [0, medBase, 0], [0, medBase + 0.025, 0], M.r + 0.014, M.r + 0.014, { slot: 'rope', seg: 24, caps: true });
  const F = T.feathers;
  const fan = featherFan(b, r, {
    centre: [0, medBase + 0.01, 0], rootRadius: M.r * 0.9, count: F.count, length: F.len, width: F.w,
    spread: F.spread, order0: 0.92, order1: 1, group: 11, on: ['medallion'], frontAngle: Math.PI / F.count,
  });
  void fan;

  // --- Parts, anchors
  const parts = partsOf(b.parts);
  const top = topOf(parts);
  let eaves = 0;
  for (const p of parts) if (p.kind === 'skirt') eaves = Math.max(eaves, p.max[0] - p.min[0], p.max[2] - p.min[2]);
  return {
    solid: b.geometry('solid'),
    feathers: b.geometry('feathers'),
    cloth: b.geometry('cloth'),
    parts,
    anchors: {
      door: [0, 0, postZ + D.postR],
      doorTop: D.height,
      doorNode: doorNodeOf('truth_lodge'),
      doorWidth: (postX - D.postR) * 2,
      lanterns: [],
      windows,
      smoke: [],
      fire: [],
      top,
    },
    size: { eaves, height: top, footprint: footprintOf('truth_lodge') },
  };
}
