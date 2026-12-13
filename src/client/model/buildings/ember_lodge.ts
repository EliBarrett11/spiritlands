// Stage 11h (B1): the Ember Lodge (3×3), built from the kit (kit.ts).
//
// The reference is Elliott's v6 sheet art/raw/v6/ember_lodge_4v.png: a square
// clay house on a stone plinth, log corner posts with rope wraps and
// turquoise caps, plain clay at the front and cracked glowing clay on the
// sides and back, a blue zigzag band low on the walls. A square thatch hip
// roof with a fringe and blue bands, a tribe banner hanging from each corner
// post. On the flat top a round stone fire pit with glowing embers (the smoke
// rises from it) and four clay vent tubes out toward the corners, glowing at
// their mouths. A framed door with a banner and two clay fire pots beside it
// (the fire effect burns in them).
//
// Sized from the door (one Kin, 0.6); the draft parts list × about 0.8, then
// tuned against the painting from the default camera. Sizes and decisions:
// docs/notes/stage-11h-b1.md.

import { DOOR_H, doorNodeOf, footprintOf, partsOf, topOf, type BuildingModel } from '../building';
import {
  GeoBuilder, MODE_DECAL, MODE_STRIP, add, beam, box, clothQuad, decalQuad, gableEnd, gemKnob, hipRoof, lathe, mul, norm,
  orientedSurface, rng, stone, tube, type Rand, type V3,
} from '../kit';

/** The Ember Lodge's sizes (steps). */
export const EMBER = {
  plinth: { half: 0.8, h: 0.1 },
  wall: { half: 0.6, thick: 0.06, top: 0.8 },
  posts: { at: 0.68, r: 0.08, top: 1.04 },
  door: { height: DOOR_H, width: 0.36, postR: 0.05, postH: 0.84, lintelR: 0.04, porch: 0.12 },
  roof: { eave: 0.72, yEdge: 0.8, top: 0.22, yTop: 1.18, rag: 0.025, fringe: 0.04 },
  pit: { r: 0.17, stones: 9, size: 0.075 },
  vent: { r: 0.05, a0: 0.15, a1: 0.32 },
  brazier: { x: 0.5, r: 0.085, h: 0.17 },
  banner: { w: 0.2, h: 0.34 },
} as const;

/** The lantern decal's glowing core (texels of its 33 × 77 image): bright warm glow for embers and vent mouths. */
const CORE = { w: 33, h: 77, cx: 16.5, cy: 30, r: 4.5 };

/** A glowing disc (the lantern's core mapped flat), centre `c`, facing `n`. */
function glowDisc(b: GeoBuilder, c: V3, n: V3, radius: number, bulge = 0): void {
  const nn = norm(n);
  const ref: V3 = Math.abs(nn[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const e1 = norm([ref[1] * nn[2] - ref[2] * nn[1], ref[2] * nn[0] - ref[0] * nn[2], ref[0] * nn[1] - ref[1] * nn[0]]);
  const e2: V3 = [nn[1] * e1[2] - nn[2] * e1[1], nn[2] * e1[0] - nn[0] * e1[2], nn[0] * e1[1] - nn[1] * e1[0]];
  const at = (u: number, v: number): V3 => {
    const a = u * Math.PI * 2, rr = radius * (1 - v);
    return add(add(c, add(mul(e1, Math.cos(a) * rr), mul(e2, Math.sin(a) * rr))), mul(nn, bulge * (1 - (1 - v) ** 2)));
  };
  orientedSurface(b, 12, 2, at, (u, v) => {
    const a = u * Math.PI * 2;
    return [(CORE.cx + Math.cos(a) * CORE.r * (1 - v)) / CORE.w, (CORE.cy + Math.sin(a) * CORE.r * (1 - v)) / CORE.h];
  }, nn, { slot: 'lantern', mode: MODE_DECAL, closedU: true });
}

export function buildEmberLodge(seed: number): BuildingModel {
  const r: Rand = rng(seed * 7919 + 223);
  const b = new GeoBuilder();
  const E = EMBER;
  const D = E.door;
  const ph = E.plinth.h, W = E.wall.half, th = E.wall.thick;
  const dx = D.width / 2 + D.postR; // door posts' centres

  // --- Footing: the stone plinth (a notch at the door, so the doorway is at ground level), a stone kerb round it
  b.begin('plinth', 'plinth', 0, 1, ['ground']);
  const P = E.plinth.half;
  box(b, [-P, 0, -P], [P, ph, W - th], 'stones');
  box(b, [-P, 0, W - th], [-dx, ph, P], 'stones');
  box(b, [dx, 0, W - th], [P, ph, P], 'stones');
  // Kerb stones along the front and sides (the lumpy blocks of the painting), one part.
  b.begin('kerb', 'stone', 0.04, 1, ['ground', 'plinth']);
  const kerb = (x: number, z: number) => stone(b, r, [x, 0, z], 0.085);
  for (let k = 0; k < 7; k++) {
    const t = -P + 0.06 + (k * (2 * P - 0.12)) / 6;
    if (Math.abs(t) > dx + 0.06) kerb(t, P + 0.005);
    kerb(t, -P - 0.005);
    kerb(P + 0.005, t);
    kerb(-P - 0.005, t);
  }

  // --- Corner posts: logs on the plinth, rope wraps, turquoise caps
  const C = E.posts;
  const corners: [number, number][] = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
  corners.forEach(([sx, sz], k) => {
    b.begin(`cornerPost${k}`, 'post', 0.1 + k * 0.03, 2, ['plinth']);
    const x = sx * C.at, z = sz * C.at;
    tube(b, [x, ph - 0.01, z], [x, C.top, z], C.r, C.r * 0.94, { slot: 'bark', seg: 10, caps: true });
    for (const y of [ph + 0.06, C.top - 0.08]) tube(b, [x, y - 0.04, z], [x, y + 0.04, z], C.r * 1.15, C.r * 1.15, { slot: 'rope', seg: 10, caps: true });
  });

  // --- Walls: plain clay at the front, cracked hot clay on the sides and back; a dark room inside
  const wy0 = ph - 0.005, wy1 = E.wall.top;
  b.begin('wallBack', 'wall', 0.22, 3, ['plinth']);
  box(b, [-C.at, wy0, -W], [C.at, wy1, -W + th], 'clay_hot');
  b.begin('wallLeft', 'wall', 0.24, 3, ['plinth']);
  box(b, [-W, wy0, -C.at], [-W + th, wy1, C.at], 'clay_hot');
  b.begin('wallRight', 'wall', 0.26, 3, ['plinth']);
  box(b, [W - th, wy0, -C.at], [W, wy1, C.at], 'clay_hot');
  b.begin('wallFront', 'wall', 0.28, 3, ['plinth']);
  box(b, [-C.at, wy0, W - th], [-dx + D.postR, wy1, W], 'clay');
  box(b, [dx - D.postR, wy0, W - th], [C.at, wy1, W], 'clay');
  box(b, [-dx + D.postR, D.height, W - th], [dx - D.postR, wy1, W], 'clay');
  b.begin('inside', 'inside', 0.3, 3, ['ground', 'plinth']);
  box(b, [-W + th, 0, -W + th], [W - th, wy1 - 0.01, W - th - 0.01], 'dark');
  // Blue zigzag bands low on the walls (outside faces).
  const wallBand = (name: string, a: V3, c: V3, out: V3, order: number, on: string) => {
    b.begin(name, 'band', order, 4, [on]);
    const y0 = 0.17, y1 = 0.24, L = Math.hypot(c[0] - a[0], c[2] - a[2]);
    orientedSurface(b, 6, 1, (u, v) => {
      const p: V3 = [a[0] + (c[0] - a[0]) * u, y1 + (y0 - y1) * v, a[2] + (c[2] - a[2]) * u];
      return add(p, mul(out, 0.004));
    }, (u, v) => [(u * L) / (y1 - y0), v], out, { slot: 'band_blue', mode: MODE_STRIP });
  };
  wallBand('bandBack', [C.at - C.r, 0, -W], [-C.at + C.r, 0, -W], [0, 0, -1], 0.34, 'wallBack');
  wallBand('bandLeft', [-W, 0, -C.at + C.r], [-W, 0, C.at - C.r], [-1, 0, 0], 0.35, 'wallLeft');
  wallBand('bandRight', [W, 0, C.at - C.r], [W, 0, -C.at + C.r], [1, 0, 0], 0.36, 'wallRight');

  // --- Door: a porch frame of two posts, a lintel and a small carved gable, a banner, a threshold
  const postZ = W + D.porch;
  for (const [k, sx] of [[0, -1], [1, 1]] as const) {
    b.begin(k === 0 ? 'doorPostL' : 'doorPostR', 'post', 0.4 + k * 0.01, 5, ['ground', 'plinth']);
    const x = sx * dx;
    tube(b, [x, 0, postZ], [x, D.postH, postZ], D.postR, D.postR * 0.94, { slot: 'bark', seg: 8, caps: true });
    tube(b, [x, 0.06, postZ], [x, 0.13, postZ], D.postR * 1.2, D.postR * 1.2, { slot: 'rope', seg: 8, caps: true });
    tube(b, [x, D.height - 0.1, postZ], [x, D.height - 0.03, postZ], D.postR * 1.2, D.postR * 1.2, { slot: 'rope', seg: 8, caps: true });
    // A side board from the post back to the wall (the porch's cheek).
    box(b, [x - 0.012, 0.0, W - 0.005], [x + 0.012, D.height - 0.01, postZ], 'planks');
  }
  const lintelZ = postZ + D.postR * 0.3;
  const lh = dx + D.postR + 0.05;
  b.begin('lintel', 'beam', 0.43, 5, ['doorPostL', 'doorPostR']);
  beam(b, [-lh, D.height + D.lintelR, lintelZ], [lh, D.height + D.lintelR, lintelZ], D.lintelR, { ropeEnds: 0.05 });
  b.begin('pediment', 'carving', 0.45, 5, ['lintel']);
  const gy = D.height + D.lintelR * 1.7;
  gableEnd(b, [-lh + 0.02, gy, lintelZ + 0.01], [lh - 0.02, gy, lintelZ + 0.01], [0, gy + 0.13, lintelZ + 0.01], [0, 0, 1], 'planks');
  gableEnd(b, [-lh + 0.02, gy, lintelZ - 0.03], [lh - 0.02, gy, lintelZ - 0.03], [0, gy + 0.13, lintelZ - 0.03], [0, 0, -1], 'planks');
  box(b, [-lh + 0.02, gy - 0.012, lintelZ - 0.03], [lh - 0.02, gy, lintelZ + 0.01], 'planks', { open: [] });
  decalQuad(b, [0, gy + 0.045, lintelZ + 0.01], [0, 0, 1], 0.08, 0.08, 'diamond_glyph', { lift: 0.005 });
  b.begin('doorBanner', 'cloth', 0.47, 14, ['lintel'], 'cloth');
  clothQuad(b, [0, D.height + D.lintelR * 0.3, lintelZ + D.lintelR * 0.65], [0, 0, 1], D.width * 0.86, 0.5, 'banner_door');

  // --- Two clay fire pots by the door (the fire effect burns in them)
  const fire: V3[] = [];
  const BZ = E.brazier;
  for (const [k, sx] of [[0, -1], [1, 1]] as const) {
    b.begin(`brazier${k}`, 'brazier', 0.5 + k * 0.01, 6, ['plinth']);
    const c: V3 = [sx * BZ.x, ph, postZ - 0.02];
    const R = BZ.r, H = BZ.h;
    const prof: [number, number][] = [[R * 0.78, H], [R * 0.86, H * 0.92], [R, H * 0.66], [R * 0.96, H * 0.36], [R * 0.7, H * 0.08], [R * 0.55, 0]];
    lathe(b, c, prof, 12, 'clay_hot');
    // A blue band round the belly (tribe coloured).
    tube(b, [c[0], c[1] + H * 0.42, c[2]], [c[0], c[1] + H * 0.6, c[2]], R * 1.0, R * 0.99, { slot: 'band_blue', seg: 12 });
    // The pot's mouth: dark inside, the coals glowing in the middle.
    glowDisc(b, [c[0], c[1] + H * 0.8, c[2]], [0, 1, 0], R * 0.45, 0.015);
    lathe(b, [c[0], c[1] + H * 0.8, c[2]], [[0.001, 0], [R * 0.78, H * 0.2]], 12, 'dark');
    fire.push([c[0], c[1] + H + 0.02, c[2]]);
  }

  // --- Roof: a square thatch hip roof with a flat top, one face at a time
  const RF = E.roof;
  const faces = ['front', 'right', 'back', 'left'] as const;
  const roofOpts = {
    x0: -RF.eave, x1: RF.eave, z0: -RF.eave, z1: RF.eave, yEdge: RF.yEdge, tx0: -RF.top, tx1: RF.top, tz0: -RF.top, tz1: RF.top, yTop: RF.yTop,
    inner: [-W + th, W - th, -W + th, W - th] as [number, number, number, number], innerY: wy1 - 0.02, rag: RF.rag, fringe: RF.fringe,
  };
  const roofNames: string[] = [];
  faces.forEach((f, k) => {
    const nm = `roof${f[0]!.toUpperCase()}${f.slice(1)}`;
    roofNames.push(nm);
    b.begin(nm, 'roof', 0.6 + k * 0.04, 7 + k, ['wallFront', 'wallBack', 'wallLeft', 'wallRight', 'lintel', 'pediment']);
    hipRoof(b, r, { ...roofOpts, skip: faces.filter((g) => g !== f) });
  });
  b.begin('roofTop', 'roof', 0.76, 11, roofNames);
  hipRoof(b, r, { ...roofOpts, skip: [...faces], topClose: true });

  // Roof height at (x, z): the truncated pyramid.
  const roofY = (x: number, z: number) => {
    const m = Math.max(Math.abs(x), Math.abs(z));
    return RF.yEdge + (RF.yTop - RF.yEdge) * Math.min(1, Math.max(0, (RF.eave - m) / (RF.eave - RF.top)));
  };
  const onRoof = (x: number, z: number, lift: number): V3 => [x, roofY(x, z) + lift, z];
  // Blue bands: a ring round the roof a little above the eave, and one down each hip.
  b.begin('roofBand', 'band', 0.78, 12, roofNames);
  const m0 = RF.eave - 0.1, m1 = RF.eave - 0.16;
  for (let s = 0; s < 4; s++) {
    // Side s: rotate (x, z) by s quarter turns.
    const rot = (x: number, z: number): [number, number] => {
      const c = [1, 0, -1, 0][s]!, sn = [0, 1, 0, -1][s]!;
      return [x * c + z * sn, -x * sn + z * c];
    };
    orientedSurface(b, 8, 1, (u, v) => {
      const m = m0 + (m1 - m0) * (1 - v);
      const [x, z] = rot(-m + 2 * m * u, m);
      return onRoof(x, z, 0.008);
    }, (u, v) => [(u * 2 * m0) / 0.07, v], [rot(0, 1)[0], 0.9, rot(0, 1)[1]], { slot: 'band_blue', mode: MODE_STRIP });
  }
  corners.forEach(([sx, sz], k) => {
    b.begin(`hipBand${k}`, 'band', 0.8 + k * 0.005, 12, roofNames);
    const across = norm([sx, 0, -sz]);
    orientedSurface(b, 2, 6, (u, v) => {
      const a = RF.top + (m1 - 0.02 - RF.top) * v;
      const off = (u - 0.5) * 0.08;
      const x = sx * a + across[0] * off, z = sz * a + across[2] * off;
      return onRoof(x, z, 0.008 + 0.006 * Math.abs(u - 0.5));
    }, (u, v) => [(v * (m1 - RF.top) * 1.414) / 0.08, u], [sx, 1.2, sz], { slot: 'band_blue', mode: MODE_STRIP });
  });

  // --- Banners from the corner posts (sway), turquoise caps
  corners.forEach(([sx, sz], k) => {
    b.begin(`cornerCap${k}`, 'crown', 0.88 + k * 0.01, 13, [`cornerPost${k}`]);
    gemKnob(b, [sx * C.at, C.top + 0.035, sz * C.at], C.r * 0.75, { squash: 0.85 });
    b.begin(`cornerBanner${k}`, 'cloth', 0.92 + k * 0.01, 14, [`cornerPost${k}`], 'cloth');
    // Front posts: the banner on the post's front; back posts: on its outer side (clear of the roof).
    const n: V3 = sz > 0 ? [0, 0, 1] : [sx, 0, 0];
    const topP: V3 = [sx * C.at + n[0] * (C.r - 0.004), C.top - 0.06, sz * C.at + n[2] * (C.r - 0.004)];
    clothQuad(b, topP, n, E.banner.w, E.banner.h, 'banner_tall', { belly: 0.008 });
  });

  // --- The fire pit on the flat top: a ring of stones round glowing embers; vent tubes to the corners
  const PT = E.pit;
  b.begin('pitStones', 'stone', 0.96, 15, ['roofTop']);
  for (let k = 0; k < PT.stones; k++) {
    const a = ((k + 0.5) / PT.stones) * Math.PI * 2;
    stone(b, r, [Math.sin(a) * PT.r, RF.yTop + 0.006, Math.cos(a) * PT.r], PT.size);
  }
  b.begin('embers', 'embers', 0.97, 15, ['roofTop', 'pitStones']);
  lathe(b, [0, RF.yTop + 0.002, 0], [[0.001, 0.035], [PT.r * 0.5, 0.025], [PT.r * 0.95, 0.008], [PT.r, 0]], 14, 'clay_hot');
  glowDisc(b, [0, RF.yTop + 0.03, 0], [0, 1, 0], PT.r * 0.3, 0.015);
  const V = E.vent;
  corners.forEach(([sx, sz], k) => {
    b.begin(`vent${k}`, 'vent', 0.98 + k * 0.005, 15, ['roofTop', 'pitStones', ...roofNames]);
    const y = RF.yTop + V.r * 0.85;
    const p0: V3 = [sx * V.a0, y, sz * V.a0], p1: V3 = [sx * V.a1, y, sz * V.a1];
    tube(b, p0, p1, V.r, V.r * 1.08, { slot: 'clay_hot', seg: 10 });
    // The mouth: a clay lip and the glowing inside.
    tube(b, add(p1, [-sx * 0.012, 0, -sz * 0.012]), add(p1, [sx * 0.008, 0, sz * 0.008]), V.r * 1.25, V.r * 1.25, { slot: 'clay_hot', seg: 10 });
    glowDisc(b, add(p1, [sx * 0.009, 0, sz * 0.009]), [sx, 0, sz], V.r * 0.95);
  });

  // --- Parts, anchors
  const parts = partsOf(b.parts);
  const top = topOf(parts);
  let eaves = 0;
  for (const p of parts) if (p.kind === 'roof') eaves = Math.max(eaves, p.max[0] - p.min[0], p.max[2] - p.min[2]);
  return {
    solid: b.geometry('solid'),
    feathers: b.geometry('feathers'),
    cloth: b.geometry('cloth'),
    parts,
    anchors: {
      door: [0, 0, postZ + D.postR],
      doorTop: D.height,
      doorNode: doorNodeOf('ember_lodge'),
      doorWidth: (dx - D.postR) * 2,
      lanterns: [],
      windows: [],
      smoke: [[0, RF.yTop + 0.1, 0]],
      fire,
      top,
      extra: { pit: [0, RF.yTop + 0.06, 0] },
    },
    size: { eaves, height: top, footprint: footprintOf('ember_lodge') },
  };
}
