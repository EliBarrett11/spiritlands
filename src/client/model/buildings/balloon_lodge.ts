// Stage 11h (B3): the modelled Balloon Lodge (4×2), built from the kit.
//
// Reference: Elliott's v6 sheet art/raw/v6/balloon_lodge_4v.png: a round
// plank deck on short posts with grey footing stones, a log railing hung
// with blue diamond banners, a front ramp between two lantern posts, a
// small thatched storage hut at the back left with bales and a rope coil,
// a tall mast with a feather crown, a wicker basket, and a half-filled
// blue-and-cream patchwork balloon leaning off to the right.
//
// Sizes: there is no door, so everything is sized against a Kin (0.6
// steps tall). The deck is an ellipse (the 4 × 2 footprint has no room for
// a round deck: a circle would be under 1 step wide), the railing comes to
// a Kin's waist, the hut is the Lodge kit at 0.4×.
//
// Hideable: the basket, its banner, the burner, the balloon's ropes and the
// balloon itself are `BALLOON_PARTS` (also `hideable` on the model). While a
// built balloon waits at `anchors.extra.balloonWait` (in front of the ramp),
// the game draws `withoutParts(model, model.hideable)` instead of the full
// model (docs/notes/stage-11h-b3.md).

import * as THREE from 'three';
import {
  GeoBuilder, SWAY_BREATH, add, band, beam, clothQuad, cross, decalQuad, featherFan, frame, hexa, lathe, len, mul, norm,
  offsetBuild, post, ringOfLogs, rng, stone, sub, thatchSkirt, torus, tube, type V3,
} from '../kit';
import { type BuildingModel, doorNodeOf, footprintOf, partsOf, topOf } from '../building';
import { roofProfile } from '../lodge';

/** The Balloon Lodge's sizes (steps), tuned against the painting from the default camera. */
export const BALLOON_LODGE = {
  deck: { cx: 0, cz: -0.06, rx: 1.32, rz: 0.72, top: 0.16, thick: 0.05 },
  railing: { posts: 20, postR: 0.04, top: 0.44, railY: 0.4, railR: 0.024, out: 0.025, stone: 0.085 },
  banner: { w: 0.2, h: 0.28 },
  ramp: { x: -0.5, halfW: 0.16, foot: 0.97, thick: 0.04 },
  lanternPost: { x: 0.23, top: 0.5, r: 0.045 },
  lantern: { h: 0.2, r: 0.06 },
  hut: { x: -0.7, z: -0.2, scale: 0.4 },
  mast: { x: -0.18, z: -0.42, top: 1.24, r: 0.055 },
  crown: { feathers: 9, length: 0.34, width: 0.1, spread: 0.6 },
  basket: { x: 0.34, z: 0.08, r: 0.2, h: 0.24 },
  balloon: { mouthY: 0.7, length: 1.08, lean: [0.78, 0.6, -0.16] as V3 },
} as const;

/** The parts the game hides while a built balloon waits outside (basket, burner, ropes, balloon). */
export const BALLOON_PARTS = ['basket', 'basketRim', 'basketBanner', 'burner', 'balloonRope0', 'balloonRope1', 'balloonRope2', 'balloonRope3', 'balloon', 'mastRope'] as const;

export interface BalloonLodgeModel extends BuildingModel {
  /** Part names to hide while a built balloon waits at anchors.extra.balloonWait (withoutParts). */
  hideable: string[];
}

/** The balloon envelope's radius along its axis (s 0 at the mouth .. 1 at the crown). */
const ENVELOPE: [number, number][] = [[0, 0.07], [0.08, 0.13], [0.25, 0.29], [0.45, 0.39], [0.65, 0.43], [0.8, 0.4], [0.91, 0.3], [0.97, 0.15], [1, 0]];
function envelopeR(s: number): number {
  for (let i = 0; i + 1 < ENVELOPE.length; i++) {
    const [s0, r0] = ENVELOPE[i]!, [s1, r1] = ENVELOPE[i + 1]!;
    if (s <= s1) {
      const t = (s - s0) / (s1 - s0);
      return r0 + (r1 - r0) * (t * t * (3 - 2 * t));
    }
  }
  return 0;
}

export function buildBalloonLodge(seed: number): BalloonLodgeModel {
  const r = rng(seed * 7919 + 811);
  const b = new GeoBuilder();
  const B = BALLOON_LODGE;
  const D = B.deck;

  // --- The deck's ellipse, by arc length (so the railing posts are evenly spaced)
  const N = 720;
  const raw: { a: number; s: number }[] = [];
  let acc = 0;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    if (i > 0) {
      const a0 = ((i - 1) / N) * Math.PI * 2;
      acc += Math.hypot((Math.sin(a) - Math.sin(a0)) * D.rx, (Math.cos(a) - Math.cos(a0)) * D.rz);
    }
    raw.push({ a, s: acc });
  }
  const perim = acc;
  /** The angle (from +z, x = sin) at a share t of the perimeter. */
  const angleAt = (t: number): number => {
    const s = (((t % 1) + 1) % 1) * perim;
    let k = 1;
    while (k < raw.length - 1 && raw[k]!.s < s) k++;
    const p0 = raw[k - 1]!, p1 = raw[k]!;
    return p0.a + ((p1.a - p0.a) * (s - p0.s)) / Math.max(1e-9, p1.s - p0.s);
  };
  const rim = (a: number, out = 0, y = 0): V3 => {
    const n = norm([Math.sin(a) / D.rx, 0, Math.cos(a) / D.rz]);
    return [D.cx + Math.sin(a) * D.rx + n[0] * out, y, D.cz + Math.cos(a) * D.rz + n[2] * out];
  };
  /** The deck's front edge z at x. */
  const frontZ = (x: number) => D.cz + D.rz * Math.sqrt(Math.max(0, 1 - ((x - D.cx) / D.rx) ** 2));

  // --- Railing posts round the rim; the two by the ramp are the lantern posts.
  const R = B.railing;
  const rampX = B.ramp.x;
  const lpX = [rampX - B.lanternPost.x, rampX + B.lanternPost.x];
  const lpA = lpX.map((x) => Math.asin((x - D.cx) / D.rx)); // front half: cos > 0
  type Post = { name: string; a: number; p: V3; top: number; r: number; lantern: boolean };
  const posts: Post[] = [];
  for (let k = 0; k < R.posts; k++) {
    const a = angleAt((k + 0.5) / R.posts + 0.013);
    const p = rim(a, R.out);
    // Leave the ramp's gap (and room round the lantern posts) clear.
    if (Math.cos(a) > 0 && p[0] > lpX[0]! - 0.16 && p[0] < lpX[1]! + 0.16) continue;
    posts.push({ name: '', a, p, top: R.top, r: R.postR, lantern: false });
  }
  for (let i = 0; i < 2; i++) {
    posts.push({ name: '', a: lpA[i]!, p: rim(lpA[i]!, R.out), top: B.lanternPost.top, r: B.lanternPost.r, lantern: true });
  }
  // Round the ring in angle order, starting just right of the ramp (the gap is then between the last and the first).
  const norm2 = (a: number) => ((a - lpA[1]!) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
  posts.sort((p, q) => norm2(p.a) - norm2(q.a));
  posts.forEach((p, k) => (p.name = p.lantern ? (k === 0 ? 'lanternPostR' : 'lanternPostL') : `post${k}`));

  // --- Footing: a stone under every post
  posts.forEach((p, k) => {
    b.begin(`footStone${k}`, 'stone', (0.08 * k) / posts.length, 1, ['ground']);
    stone(b, r, [p.p[0], 0, p.p[2]], R.stone * (p.lantern ? 1.15 : 1) * (0.9 + 0.2 * r()));
  });
  // --- Posts (from the ground, through the deck's edge, up to the rail)
  posts.forEach((p, k) => {
    b.begin(p.name, 'post', 0.1 + (0.14 * k) / posts.length, 2, ['ground', `footStone${k}`]);
    post(b, [p.p[0], 0, p.p[2]], [p.p[0], p.top, p.p[2]], p.r * (0.95 + 0.1 * r()), { ropes: p.lantern ? [0.3, 0.62] : [0.78] });
  });
  const postNames = posts.map((p) => p.name);

  // --- The deck: a plank ellipse with a plank skirt round its edge
  b.begin('deck', 'deck', 0.28, 3, postNames);
  b.surface(56, 5, (u, v) => {
    const a = u * Math.PI * 2;
    return [D.cx + Math.sin(a) * D.rx * v, D.top, D.cz + Math.cos(a) * D.rz * v];
  }, (u, v) => {
    const a = u * Math.PI * 2;
    return [D.cx + Math.sin(a) * D.rx * v, D.cz + Math.cos(a) * D.rz * v];
  }, { slot: 'planks', closedU: true, flip: true });
  b.surface(72, 1, (u, v) => {
    const p = rim(u * Math.PI * 2);
    return [p[0], D.top - v * D.thick, p[2]];
  }, (u, v) => [u * perim, v * D.thick], { slot: 'logs', closedU: true, flip: true });

  // --- The ramp: a sloping plank slab from the deck's front edge down to the ground
  const RA = B.ramp;
  const z0 = frontZ(rampX) - 0.06;
  const xL = rampX - RA.halfW, xR = rampX + RA.halfW;
  b.begin('ramp', 'ramp', 0.3, 4, ['deck', 'ground']);
  hexa(b, [
    [xL, D.top - RA.thick, z0], [xR, D.top - RA.thick, z0], [xR, 0, RA.foot - 0.05], [xL, 0, RA.foot - 0.05],
    [xL, D.top + 0.004, z0], [xR, D.top + 0.004, z0], [xR, 0.025, RA.foot], [xL, 0.025, RA.foot],
  ], 'planks');
  // Hand rails from the lantern posts down to short foot posts.
  const footZ = RA.foot - 0.06;
  [0, 1].forEach((i) => {
    const x = i ? xR + 0.03 : xL - 0.03;
    b.begin(i ? 'rampPostR' : 'rampPostL', 'post', 0.31 + i * 0.005, 4, ['ground', 'ramp']);
    post(b, [x, 0, footZ], [x, 0.19, footZ], 0.032);
    const lp = posts.find((p) => p.name === (i ? 'lanternPostR' : 'lanternPostL'))!;
    b.begin(i ? 'rampRailR' : 'rampRailL', 'rail', 0.33 + i * 0.005, 4, [i ? 'rampPostR' : 'rampPostL', lp.name]);
    beam(b, [lp.p[0] + (x - lp.p[0]) * 0.15, 0.37, lp.p[2]], [x, 0.17, footZ], 0.022, { ropeEnds: 0.04 });
  });

  // --- The storage hut: the Lodge kit at 0.4× (log ring, band, window, two thatch skirts, a blue roof band)
  const H = B.hut, S = H.scale;
  const windows: V3[] = [];
  const hutProfile = (y: number) => S * roofProfile(y / S);
  offsetBuild(b, [H.x, D.top, H.z], () => {
    const wallR = 0.75 * S, logR = 0.095 * S * 1.1;
    const logs = ringOfLogs(b, r, {
      radius: wallR, height: 0.68 * S, count: 16, logRadius: logR,
      order0: 0.35, order1: 0.44, group: 5, on: ['deck'], jitter: 0.006, lean: 0.005, y0: 0,
    });
    const logNames = b.parts.filter((p) => p.kind === 'log').map((p) => p.name);
    const wallTop = Math.min(...logs.map((l) => l.top));
    b.begin('hutBand', 'band', 0.45, 6, logNames);
    band(b, { rBottom: wallR + logR * 0.97, rTop: wallR + logR * 0.97, yBottom: 0.07, yTop: 0.11, seg: 40 });
    // The window, to the front (it glows from dusk).
    b.begin('hutWindow', 'window', 0.46, 6, logNames);
    const wa = 0.25;
    const n: V3 = [Math.sin(wa), 0, Math.cos(wa)];
    const rr = wallR + logR * 0.92;
    decalQuad(b, [n[0] * rr, 0.17, n[2] * rr], n, 0.13, 0.13, 'window', { lift: 0.006, bend: rr });
    windows.push([H.x + n[0] * (rr + 0.01), D.top + 0.17, H.z + n[2] * (rr + 0.01)]);
    const eaveY = 0.66 * S, peakY = 1.4 * S;
    const ty = (t: number) => eaveY + (peakY - eaveY) * t;
    const skirts = [{ t0: 0, t1: 0.6 }, { t0: 0.45, t1: 1 }];
    skirts.forEach((s, k) => {
      const out = k * 0.022;
      const yEdge = ty(s.t0);
      b.begin(`hutSkirt${k}`, 'skirt', 0.5 + k * 0.05, 7 + k, k === 0 ? logNames : ['hutSkirt0']);
      thatchSkirt(b, r, {
        profile: hutProfile, yEdge, yTop: ty(s.t1), out, segments: 36, rows: 4, rag: 0.014, fringe: 0.02,
        innerR: () => (k === 0 ? wallR - logR * 1.6 : hutProfile(yEdge) - 0.008),
        innerY: () => (k === 0 ? wallTop - 0.012 : yEdge + 0.004),
        topClose: k === 1,
      });
      if (k === 0) {
        b.begin('hutRoofBand', 'band', 0.53, 9, ['hutSkirt0']);
        const yb = ty(0.3), yt = ty(0.48);
        band(b, {
          rBottom: hutProfile(yb) + 0.006, yBottom: yb, rTop: hutProfile(yt) + 0.006, yTop: yt, seg: 40, rows: 2,
          radiusAt: (y) => hutProfile(y) + 0.006,
        });
      }
    });
    // A thatch knob with a rope tie closes the peak.
    b.begin('hutKnob', 'crown', 0.57, 9, ['hutSkirt1']);
    lathe(b, [0, peakY - 0.03, 0], [[0.001, 0.1], [0.035, 0.085], [0.06, 0.05], [0.075, 0.01], [0.07, 0]], 14, 'thatch');
    tube(b, [0, peakY + 0.035, 0], [0, peakY + 0.055, 0], 0.052, 0.045, { slot: 'rope', seg: 12, caps: true });
  });

  // --- Top rails between neighbouring posts (not across the ramp) and the banners hung on them
  const rails: { name: string; from: V3; to: V3 }[] = [];
  for (let k = 0; k + 1 < posts.length; k++) {
    const p = posts[k]!, q = posts[k + 1]!;
    const name = `rail${k}`;
    const y = R.railY;
    b.begin(name, 'rail', 0.58 + (0.08 * k) / posts.length, 10, [p.name, q.name]);
    beam(b, [p.p[0], y, p.p[2]], [q.p[0], y, q.p[2]], R.railR);
    rails.push({ name, from: [p.p[0], y, p.p[2]], to: [q.p[0], y, q.p[2]] });
  }
  const BN = B.banner;
  let nb = 0;
  rails.forEach((rl, k) => {
    const mid = mul(add(rl.from, rl.to), 0.5);
    // Only where the rim is nearly straight (front and back), every other segment.
    if (Math.abs(mid[0] - D.cx) > 1.15 || k % 2 === 1) return;
    const along = norm(sub(rl.to, rl.from));
    let n = norm(cross([0, 1, 0], along));
    if (n[0] * (mid[0] - D.cx) / D.rx + n[2] * (mid[2] - D.cz) / D.rz < 0) n = mul(n, -1) as V3;
    if (len(sub(rl.to, rl.from)) < BN.w + 0.06) return;
    b.begin(`banner${nb++}`, 'cloth', 0.67 + 0.005 * k, 11, [rl.name], 'cloth');
    clothQuad(b, add(mid, add(mul(n, R.railR * 0.85), [0, -0.004, 0])), n, BN.w, BN.h, 'banner_tall', { belly: 0.01 });
  });

  // --- Bales and a rope coil in front of the hut
  const bale = (name: string, c: V3, w: number, h: number, d: number, slot: 'cloth_blue' | 'thatch', on: string[], order: number) => {
    b.begin(name, 'bale', order, 12, on);
    hexa(b, [
      [c[0] - w / 2, c[1], c[2] - d / 2], [c[0] + w / 2, c[1], c[2] - d / 2], [c[0] + w / 2, c[1], c[2] + d / 2], [c[0] - w / 2, c[1], c[2] + d / 2],
      [c[0] - w / 2, c[1] + h, c[2] - d / 2], [c[0] + w / 2, c[1] + h, c[2] - d / 2], [c[0] + w / 2, c[1] + h, c[2] + d / 2], [c[0] - w / 2, c[1] + h, c[2] + d / 2],
    ], slot);
    // Two rope ties round it.
    for (const f of [-0.28, 0.28]) {
      const x = c[0] + f * w;
      hexa(b, [
        [x - 0.008, c[1], c[2] - d / 2 - 0.004], [x + 0.008, c[1], c[2] - d / 2 - 0.004], [x + 0.008, c[1], c[2] + d / 2 + 0.004], [x - 0.008, c[1], c[2] + d / 2 + 0.004],
        [x - 0.008, c[1] + h + 0.004, c[2] - d / 2 - 0.004], [x + 0.008, c[1] + h + 0.004, c[2] - d / 2 - 0.004], [x + 0.008, c[1] + h + 0.004, c[2] + d / 2 + 0.004], [x - 0.008, c[1] + h + 0.004, c[2] + d / 2 + 0.004],
      ], 'rope');
    }
  };
  bale('bale0', [-1.0, D.top, 0.22], 0.22, 0.11, 0.15, 'cloth_blue', ['deck'], 0.73);
  bale('bale1', [-0.79, D.top, 0.3], 0.2, 0.1, 0.14, 'thatch', ['deck'], 0.735);
  bale('bale2', [-0.96, D.top + 0.11, 0.23], 0.2, 0.1, 0.14, 'thatch', ['bale0'], 0.74);
  b.begin('ropeCoil', 'coil', 0.745, 12, ['deck']);
  torus(b, [-0.2, D.top + 0.022, 0.0], 0.075, 0.022, 'rope', { seg: 18, tubeSeg: 6 });
  torus(b, [-0.2, D.top + 0.058, 0.0], 0.068, 0.02, 'rope', { seg: 18, tubeSeg: 6 });

  // --- The mast and its feather crown
  const M = B.mast;
  b.begin('mast', 'mast', 0.78, 13, ['deck']);
  post(b, [M.x, D.top - 0.01, M.z], [M.x, M.top, M.z], M.r, { ropes: [0.06, 0.82] });
  b.begin('mastRing', 'crown', 0.8, 13, ['mast']);
  tube(b, [M.x, M.top - 0.07, M.z], [M.x, M.top + 0.01, M.z], M.r * 1.35, M.r * 1.3, { slot: 'rope', seg: 12, caps: true });
  b.begin('mastGem', 'crown', 0.805, 13, ['mastRing']);
  decalQuad(b, [M.x, M.top - 0.03, M.z + M.r * 1.33], [0, 0, 1], 0.1, 0.06, 'crown_band', { lift: 0.004 });

  // --- The basket, its banner and the burner
  const K = B.basket;
  const kc: V3 = [K.x, D.top, K.z];
  b.begin('basket', 'basket', 0.82, 14, ['deck']);
  lathe(b, kc, [[0.001, 0.04], [K.r - 0.03, 0.04], [K.r - 0.03, K.h], [K.r - 0.005, K.h + 0.01], [K.r + 0.01, K.h - 0.04], [K.r, 0.08], [K.r - 0.04, 0], [0.001, 0]], 20, 'woven');
  b.begin('basketRim', 'basket', 0.825, 14, ['basket']);
  torus(b, [K.x, D.top + K.h - 0.004, K.z], K.r - 0.008, 0.016, 'rope', { seg: 22 });
  b.begin('basketBanner', 'cloth', 0.83, 14, ['basketRim'], 'cloth');
  clothQuad(b, [K.x, D.top + K.h - 0.006, K.z + K.r + 0.002], [0, 0, 1], 0.13, 0.16, 'banner_tall', { belly: 0.006 });
  b.begin('burner', 'burner', 0.84, 14, ['basket']);
  post(b, [K.x, D.top + 0.035, K.z], [K.x, D.top + K.h + 0.08, K.z], 0.016, { caps: true });
  const burnerC: V3 = [K.x, D.top + K.h + 0.13, K.z];
  lathe(b, burnerC, [[0.001, 0.0], [0.055, 0.0], [0.06, -0.02], [0.045, -0.045], [0.014, -0.05], [0.001, -0.05]], 12, 'clay_hot');

  // --- The balloon: a half-filled patchwork envelope leaning off to the right, tied to the basket
  const BL = B.balloon;
  const axis = norm(BL.lean);
  const mouth: V3 = [K.x, BL.mouthY, K.z];
  const [e1, e2] = frame(axis);
  const sag = (th: number, s: number) => {
    // Half filled: the cloth on its lower side sinks in, with soft folds between the gores.
    const radial = add(mul(e1, Math.cos(th)), mul(e2, Math.sin(th)));
    const down = Math.max(0, -radial[1]);
    return (1 - 0.34 * down * Math.sin(Math.PI * Math.min(1, s * 1.1))) * (1 + 0.05 * Math.cos(th * 8) * Math.sin(Math.PI * s));
  };
  const envAt = (th: number, s: number): V3 => {
    const radial = add(mul(e1, Math.cos(th)), mul(e2, Math.sin(th)));
    return add(add(mouth, mul(axis, s * BL.length)), mul(radial, envelopeR(s) * sag(th, s)));
  };
  // Ropes from the basket rim up to the envelope's mouth band.
  const ropeTh = [0.6, 2.2, 3.8, 5.4];
  const ropeNames: string[] = [];
  ropeTh.forEach((th, k) => {
    const name = `balloonRope${k}`;
    ropeNames.push(name);
    b.begin(name, 'rope', 0.86 + k * 0.004, 15, ['basketRim', 'basket']);
    const top = envAt(th, 0.09);
    const dir = norm([top[0] - K.x, 0, top[2] - K.z]);
    const foot: V3 = [K.x + dir[0] * (K.r - 0.01), D.top + K.h + 0.004, K.z + dir[2] * (K.r - 0.01)];
    tube(b, foot, top, 0.009, 0.009, { slot: 'rope', seg: 5 });
  });
  b.begin('balloon', 'balloon', 0.9, 16, ropeNames, 'cloth');
  const envMaxR = 0.43;
  b.surface(28, 18, (u, v) => envAt(u * Math.PI * 2, v), (u, v) => [u * Math.PI * 2 * envMaxR, -v * BL.length * 1.05], {
    slot: 'patchwork', closedU: true, sway: (_u, v) => SWAY_BREATH + v,
  });
  // A rope from the mast's upper rope wrap to the envelope's mast side (it holds the lean).
  let best = 0, bestD = -Infinity;
  for (let i = 0; i < 64; i++) {
    const th = (i / 64) * Math.PI * 2;
    const p = envAt(th, 0.55);
    const d = -(p[0] - M.x) * 1 - Math.abs(p[1] - 1.0) * 0.5;
    if (d > bestD) { bestD = d; best = th; }
  }
  const tie = envAt(best, 0.55);
  b.begin('mastRope', 'rope', 0.92, 15, ['mast', 'balloon']);
  const mastTie: V3 = [M.x + M.r * 0.7, M.top - 0.22, M.z + M.r * 0.7];
  tube(b, mastTie, tie, 0.008, 0.008, { slot: 'rope', seg: 5 });

  // --- Lanterns on the two ramp posts
  const lanterns: V3[] = [];
  const LA = B.lantern;
  posts.filter((p) => p.lantern).forEach((p, i) => {
    b.begin(p.name === 'lanternPostL' ? 'lanternL' : 'lanternR', 'lantern', 0.94 + i * 0.01, 17, [p.name]);
    const bodyTop: V3 = [p.p[0], p.top + LA.h + 0.012, p.p[2]];
    tube(b, [p.p[0], p.top - 0.004, p.p[2]], [p.p[0], p.top + 0.014, p.p[2]], LA.r * 0.7, LA.r * 0.7, { slot: 'bark', seg: 8, caps: true });
    const lh = LA.h, lr = LA.r;
    lathe(b, bodyTop, [
      [0.012, 0], [lr * 0.45, -lh * 0.08], [lr * 0.85, -lh * 0.2], [lr, -lh * 0.42], [lr * 0.9, -lh * 0.62],
      [lr * 0.5, -lh * 0.78], [lr * 0.3, -lh * 0.9], [lr * 0.3, -lh],
    ], 12, 'lantern', { planar: { w: lr * 2.6, top: 0.012, h: lh * 1.45 } });
    lanterns.push([bodyTop[0], bodyTop[1] - lh * 0.45, bodyTop[2]]);
  });

  // --- The feather crown last: the highest part
  featherFan(b, r, {
    centre: [M.x, M.top - 0.02, M.z], rootRadius: M.r * 0.9, count: B.crown.feathers, length: B.crown.length, width: B.crown.width,
    spread: B.crown.spread, order0: 0.96, order1: 1, group: 18, on: ['mastRing', 'mast'], frontAngle: 0,
  });

  // --- Geometries, parts, anchors
  const parts = partsOf(b.parts);
  const top = topOf(parts);
  const rampFoot: V3 = [rampX, 0, RA.foot];
  const centreOnAxis = add(mouth, mul(axis, 0.55 * BL.length));
  return {
    solid: b.geometry('solid'),
    feathers: b.geometry('feathers'),
    cloth: b.geometry('cloth'),
    parts,
    hideable: [...BALLOON_PARTS],
    anchors: {
      doorNode: doorNodeOf('balloon_lodge'),
      lanterns,
      windows,
      smoke: [],
      fire: [],
      top,
      extra: {
        // The ramp's foot, on the ground at the front edge (the sim's door node is one step further out).
        ramp: rampFoot,
        // A built balloon waits here, on the ground in front of the ramp (11e: the ramp plus 0.75 step).
        balloonWait: [rampX, 0, RA.foot + 0.75],
        // The painted balloon's centre (hidden with BALLOON_PARTS while one waits).
        balloon: centreOnAxis,
        // The burner's glow (a warm light at night; hidden with the balloon).
        burner: burnerC,
      },
    },
    size: { height: top, footprint: footprintOf('balloon_lodge') },
  };
}

/**
 * A copy of a model's geometries without the named parts (the triangles of
 * those parts dropped). The game builds this once per Balloon Lodge seed and
 * draws it while a built balloon waits, instead of the full model.
 */
export function withoutParts(m: BuildingModel, names: readonly string[]): { solid: THREE.BufferGeometry; feathers: THREE.BufferGeometry; cloth: THREE.BufferGeometry } {
  const drop = new Set<number>();
  m.parts.forEach((p, i) => { if (names.includes(p.name)) drop.add(i); });
  const cut = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
    const out = g.clone();
    const part = g.getAttribute('aPart').array;
    const idx = g.getIndex()!.array;
    const keep: number[] = [];
    for (let t = 0; t < idx.length; t += 3) if (!drop.has(part[idx[t]!]!)) keep.push(idx[t]!, idx[t + 1]!, idx[t + 2]!);
    out.setIndex(g.getAttribute('position').count > 65535 ? new THREE.Uint32BufferAttribute(keep, 1) : new THREE.Uint16BufferAttribute(keep, 1));
    return out;
  };
  return { solid: cut(m.solid), feathers: cut(m.feathers), cloth: cut(m.cloth) };
}
