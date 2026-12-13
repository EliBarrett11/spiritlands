// Stage 14a (vehicles): the modelled balloon, built from the kit like the
// buildings (11g–11h). One shared model: the balloon in the air, the one
// waiting in front of its Balloon Lodge, and the Lodge's own balloon on its
// deck (balloon_lodge.ts builds it in with balloonInto) are the same parts.
//
// Reference: Elliott's v5 balloon picture (art/raw/v5/balloon.png): a
// square woven basket with a wooden rim and banners on its sides, ropes up
// to a wooden frame carrying the burner, and a round envelope of gores in
// two cloths, banded, netted with rope, with the spirit eye on its sides.
//
// Units are grid steps; y = 0 is the basket's bottom, the origin its centre;
// +z the front (the heading). Sized from the Kin: the basket's rim is 0.55 of
// a Kin's height above its floor, so its passengers' heads and shoulders
// show; the envelope is 3 Kin heights tall. The envelope's gores are
// `patchwork` and `cloth_blue` (both take the tribe colour), with
// `band_blue` bands; the burner's flame is `flame_cyan` (it glows).

import { BALLOON_SEATS } from '../../../sim/entities';
import {
  GeoBuilder, MODE_DECAL, MODE_STRIP, SWAY_BREATH, add, beam, box, clothQuad, cross, dot, frame, lathe, len, lerp3, mul, norm, offsetBuild, patch, post, rng,
  ropeWrap, sub, torus, tube, type V3,
} from '../kit';
import { type BuildingModel, DOOR_H, partsOf, topOf } from '../building';

const KIN = DOOR_H;

/** The balloon's sizes (steps), all from the Kin. */
export const BALLOON = (() => {
  const rim = 0.55 * KIN;
  const frameY = rim + 0.3;
  const mouthY = frameY + 0.2;
  const height = 3 * KIN;
  return {
    /** The basket: half its outer width, its wall, its floor's thickness, its rim's height. */
    half: 0.25, wall: 0.03, floor: 0.03, rim,
    /** The burner frame (a square of poles) and its half width. */
    frameY, frameHalf: 0.17,
    /** The envelope: its mouth, its height and widest radius. */
    mouthY, mouthR: 0.19, height, maxR: 0.8,
    /** The envelope's top. */
    top: mouthY + height,
    gores: 12,
  } as const;
})();

/** The envelope's radius at s (0 the mouth .. 1 the crown), as a share of maxR. */
const PROFILE: [number, number][] = [[0, 0.24], [0.08, 0.36], [0.25, 0.72], [0.45, 0.96], [0.6, 1], [0.75, 0.93], [0.88, 0.72], [0.96, 0.42], [1, 0]];
export function envelopeRadius(s: number): number {
  const B = BALLOON;
  for (let i = 0; i + 1 < PROFILE.length; i++) {
    const [s0, r0] = PROFILE[i]!, [s1, r1] = PROFILE[i + 1]!;
    if (s <= s1) {
      const t = (s - s0) / (s1 - s0);
      // Round at the crown (the last span follows a circle), smooth elsewhere.
      if (i === PROFILE.length - 2) return B.maxR * r0 * Math.sqrt(Math.max(0, 1 - t * t));
      return B.maxR * (r0 + (r1 - r0) * (t * t * (3 - 2 * t)));
    }
  }
  return 0;
}

/** The parts the Balloon Lodge hides while a built balloon waits (every part balloonInto makes). */
export const BALLOON_PART_NAMES = [
  'basket', 'basketRim', 'basketBanner', 'balloonRope0', 'balloonRope1', 'balloonRope2', 'balloonRope3', 'burnerFrame', 'burner', 'burnerFlame',
  'pennant0', 'pennant1', 'balloon',
] as const;

export interface BalloonBuild {
  parts: string[];
  /** Where the passengers stand (on the floor), the burner's flame, the envelope's middle, the rim's height. */
  seats: V3[];
  burner: V3;
  envelope: V3;
  rim: number;
  top: number;
}

/**
 * Builds the balloon's parts into `b` (kind 'balloon'), moved by `offset`.
 * `order` is their assembly order; `on` what the basket stands on.
 */
export function balloonInto(b: GeoBuilder, seed: number, offset: V3 = [0, 0, 0], o: { order?: number; on?: string[] } = {}): BalloonBuild {
  const r = rng(seed * 7919 + 1601);
  const B = BALLOON;
  const ord = o.order ?? 0.5;
  const H = B.half, T = B.wall;
  const breath = (s: number) => SWAY_BREATH + 0.3 * s;
  const envAt = (a: number, s: number, out = 0): V3 => {
    const rr = envelopeRadius(s) + out;
    return [Math.sin(a) * rr, B.mouthY + s * B.height, Math.cos(a) * rr];
  };
  // The envelope's outward normal at (a, s): the net's ropes breathe along it with the cloth (as a whole,
  // not each round its own tube, which pulsed their thickness and could close them to nothing).
  const envN = (a: number, s: number): V3 => {
    const e = 1e-3, sc = Math.min(1 - e, Math.max(e, s));
    const n = norm(cross(sub(envAt(a, sc + e), envAt(a, sc - e)), sub(envAt(a + e, sc), envAt(a - e, sc))));
    return dot(n, [Math.sin(a), 0, Math.cos(a)]) < 0 ? mul(n, -1) : n;
  };
  offsetBuild(b, offset, () => {
    // --- The basket: four woven walls on a plank floor, open at the top (its inside shows)
    b.begin('basket', 'balloon', ord, 14, o.on ?? ['ground']);
    box(b, [-H, 0, -H], [H, B.floor, H], 'planks', { open: [] });
    box(b, [-H, 0, H - T], [H, B.rim, H], 'woven', { open: [] });
    box(b, [-H, 0, -H], [H, B.rim, -H + T], 'woven', { open: [] });
    box(b, [-H, 0, -H + T], [-H + T, B.rim, H - T], 'woven', { open: [] });
    box(b, [H - T, 0, -H + T], [H, B.rim, H - T], 'woven', { open: [] });
    // --- The rim: four poles round the top, rope at the corners, and corner posts
    b.begin('basketRim', 'balloon', ord + 0.01, 14, ['basket']);
    const c = H - T / 2;
    const corners: V3[] = [[-c, B.rim, -c], [c, B.rim, -c], [c, B.rim, c], [-c, B.rim, c]];
    for (let k = 0; k < 4; k++) beam(b, add(corners[k]!, mul(norm(sub(corners[k]!, corners[(k + 1) % 4]!)), 0.03)), add(corners[(k + 1) % 4]!, mul(norm(sub(corners[(k + 1) % 4]!, corners[k]!)), 0.03)), 0.022);
    for (const p of corners) {
      post(b, [p[0] * 1.01, 0, p[2] * 1.01], [p[0] * 1.01, B.rim + 0.01, p[2] * 1.01], 0.024, { caps: true });
      ropeWrap(b, p, [0, 1, 0], 0.032, 0.04);
    }
    // --- Banners on the four sides, hung from the rim (they take the tribe colour and sway)
    b.begin('basketBanner', 'balloon', ord + 0.02, 15, ['basketRim'], 'cloth');
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      const n: V3 = [Math.sin(a), 0, Math.cos(a)];
      clothQuad(b, add(mul(n, H + 0.012), [0, B.rim - 0.01, 0]), n, 0.14, 0.19, 'banner_tall', { belly: 0.006 });
    }
    // --- Ropes from the basket's corners up to the burner frame (they bow a little in the wind)
    const F = B.frameHalf;
    const fc: V3[] = [[-F, B.frameY, -F], [F, B.frameY, -F], [F, B.frameY, F], [-F, B.frameY, F]];
    corners.forEach((p, k) => {
      b.begin(`balloonRope${k}`, 'balloon', ord + 0.03, 16, ['basketRim'], 'feathers');
      ropeLine(b, add(p, [0, 0.02, 0]), fc[k]!, 0.009);
      // ... and on up to the envelope's mouth ring.
      const a = Math.atan2(fc[k]![0], fc[k]![2]);
      ropeLine(b, fc[k]!, envAt(a, 0.02, 0.01), 0.008);
    });
    // --- The burner frame and the burner hanging in it, with its cyan flame
    b.begin('burnerFrame', 'balloon', ord + 0.04, 17, ['balloonRope0', 'balloonRope1', 'balloonRope2', 'balloonRope3']);
    for (let k = 0; k < 4; k++) beam(b, fc[k]!, fc[(k + 1) % 4]!, 0.018, { ropeEnds: 0.03 });
    beam(b, [-F, B.frameY, 0], [F, B.frameY, 0], 0.014);
    b.begin('burner', 'balloon', ord + 0.05, 17, ['burnerFrame']);
    const bc: V3 = [0, B.frameY + 0.01, 0];
    lathe(b, bc, [[0.001, 0.0], [0.05, 0.0], [0.065, -0.025], [0.055, -0.06], [0.03, -0.075], [0.001, -0.078]], 12, 'clay_hot');
    torus(b, [0, B.frameY + 0.004, 0], 0.052, 0.01, 'rope', { seg: 12 });
    b.begin('burnerFlame', 'balloon', ord + 0.06, 18, ['burner']);
    const fl = { w: 0.11, h: 0.2 };
    for (const a of [0, Math.PI / 2]) {
      const n: V3 = [Math.sin(a), 0, Math.cos(a)];
      const right: V3 = [Math.cos(a), 0, -Math.sin(a)];
      b.surface(1, 2, (u, v) => add(add(bc, mul(right, (u - 0.5) * fl.w)), [0, (1 - v) * fl.h + 0.003, 0]), (u, v) => [u, v], { slot: 'flame_cyan', mode: MODE_DECAL, double: true });
      void n;
    }
    // --- Pennants on short poles at two corners, streaming out (they sway from the pole)
    [0, 2].forEach((k, i) => {
      b.begin(`pennant${i}`, 'balloon', ord + 0.07, 19, ['basketRim'], 'cloth');
      const p = corners[k]!;
      const top: V3 = [p[0] * 1.04, B.rim + 0.3, p[2] * 1.04];
      tube(b, [p[0] * 1.04, B.rim - 0.06, p[2] * 1.04], top, 0.011, 0.009, { slot: 'bark', seg: 5, caps: true });
      const out = norm([p[0], 0, p[2]]);
      const side = norm([out[0] + (i ? 0.6 : -0.6) * out[2], 0, out[2] - (i ? 0.6 : -0.6) * out[0]]);
      const w = 0.3, h = 0.21;
      // The picture's own pole is at its left (u ≈ 0.1): put it on ours.
      patchDecal(b, (u, v) => add(add(top, mul(side, (u - 0.1) * w)), [0, -v * h - 0.01 * Math.sin(Math.PI * u) * u, 0]), 'pennant', (u) => Math.max(0, u - 0.1) * 1.1);
    });
    // --- The envelope: gores of two cloths, breathing; bands, the rope net and the spirit eye are part of it
    b.begin('balloon', 'balloon', ord + 0.08, 20, ['balloonRope0', 'balloonRope1', 'balloonRope2', 'balloonRope3'], 'cloth');
    const G = B.gores;
    for (let g = 0; g < G; g++) {
      const a0 = (g / G) * Math.PI * 2, a1 = ((g + 1) / G) * Math.PI * 2;
      // A gore bulges a little between its seams.
      patch(b, 3, 16, (u, v) => envAt(a0 + (a1 - a0) * u, v, 0.012 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v)), g % 2 ? 'cloth_blue' : 'patchwork', {
        sway: (_u, v) => breath(v),
      });
    }
    // Bands: round the mouth, under the widest part and near the crown.
    for (const [s, wdt] of [[0.035, 0.07], [0.45, 0.09], [0.88, 0.07]] as [number, number][]) {
      const ds = wdt / B.height;
      const circ = Math.PI * 2 * envelopeRadius(s);
      b.surface(48, 1, (u, v) => envAt(u * Math.PI * 2, s + ds / 2 - v * ds, 0.018), (u, v) => [(u * circ) / wdt, v], {
        slot: 'band_blue', mode: MODE_STRIP, closedU: true, sway: (_u, v) => breath(s + ds / 2 - v * ds),
      });
    }
    // The rope net: eight ropes from the mouth over the crown, and the mouth ring.
    for (let k = 0; k < 8; k++) {
      const a = ((k + 0.5) / 8) * Math.PI * 2;
      const pts: V3[] = [];
      for (let i = 0; i <= 14; i++) pts.push(envAt(a, Math.min(0.985, i / 14), 0.02));
      ropePath(b, pts, 0.008, (i) => breath(Math.min(0.985, i / 14)), (v) => envN(a, Math.min(0.985, v)));
    }
    const ring: V3[] = [];
    for (let i = 0; i <= 20; i++) ring.push(envAt((i / 20) * Math.PI * 2, 0.012, 0.014));
    ropePath(b, ring, 0.014, () => breath(0.012), (v) => envN(v * Math.PI * 2, 0.012));
    // The spirit eye on four sides, between the bands.
    for (let k = 0; k < 4; k++) {
      const ac = (k * Math.PI) / 2 + Math.PI / 4;
      const s0 = 0.5, s1 = 0.75;
      const da = 0.46 / envelopeRadius(0.62) / 2;
      b.surface(4, 3, (u, v) => envAt(ac - da + 2 * da * u, s1 - (s1 - s0) * v, 0.022), (u, v) => [u, v], {
        slot: 'spirit_eye', mode: MODE_DECAL, sway: (_u, v) => breath(s1 - (s1 - s0) * v),
      });
    }
    void r;
  });
  const seats: V3[] = [];
  const q = H * 0.42;
  const spots: [number, number][] = [[-q, q], [q, q], [q, -q], [-q, -q]];
  for (let k = 0; k < BALLOON_SEATS; k++) {
    const [x, z] = spots[k % 4]!;
    seats.push(add([x, B.floor, z], offset));
  }
  return {
    parts: [...BALLOON_PART_NAMES],
    seats,
    burner: add([0, B.frameY + 0.08, 0], offset),
    envelope: add([0, B.mouthY + 0.55 * B.height, 0], offset),
    rim: B.rim + offset[1],
    top: B.top + offset[1],
  };
}

/** A thin rope tube between two points whose middle bows (feathers-mesh sway weight sin(πv)). */
function ropeLine(b: GeoBuilder, a: V3, c: V3, radius: number): void {
  const [e1, e2] = frame(sub(c, a));
  const L = len(sub(c, a));
  b.surface(5, 4, (u, v) => {
    const t = u * Math.PI * 2;
    return add(lerp3(a, c, v), add(mul(e1, Math.cos(t) * radius), mul(e2, Math.sin(t) * radius)));
  }, (u, v) => [u * Math.PI * 2 * radius, v * L], { slot: 'rope', closedU: true, sway: (_u, v) => Math.sin(Math.PI * v) * 0.8 });
}

/** A rope tube along a polyline (the net), with a sway weight per point. */
function ropePath(b: GeoBuilder, pts: V3[], radius: number, sway: (i: number) => number, shell?: (v: number) => V3): void {
  const n = pts.length - 1;
  const at = (v: number) => { const f = Math.min(n - 1e-6, v * n), i = Math.floor(f); return { p: lerp3(pts[i]!, pts[i + 1]!, f - i), d: norm(sub(pts[i + 1]!, pts[i]!)), i, t: f - i }; };
  let L = 0;
  for (let i = 0; i < n; i++) L += len(sub(pts[i + 1]!, pts[i]!));
  b.surface(5, n, (u, v) => {
    const q = at(v);
    const [e1, e2] = frame(q.d);
    const t = u * Math.PI * 2;
    return add(q.p, add(mul(e1, Math.cos(t) * radius), mul(e2, Math.sin(t) * radius)));
  }, (u, v) => [u * Math.PI * 2 * radius, v * L], {
    slot: 'rope', closedU: true, sway: (_u, v) => { const q = at(v); return sway(q.i) + (sway(q.i + 1) - sway(q.i)) * q.t; },
    // (Breathing cloth moves along the shell normal: here the envelope's.)
    shell: shell ? (_u, v) => shell(v) : undefined,
  });
}

/** A two-sided decal patch (a pennant) whose sway weight is `sway(u)`. */
function patchDecal(b: GeoBuilder, pos: (u: number, v: number) => V3, slot: 'pennant', sway: (u: number) => number): void {
  b.surface(4, 2, pos, (u, v) => [u, v], { slot, mode: MODE_DECAL, double: true, sway: (u) => Math.min(1, sway(u)) });
}

/** The balloon on its own (the vehicle's model). anchors.extra: seat0..3, burner, envelope, rim. */
export function buildBalloon(seed: number): BuildingModel {
  const b = new GeoBuilder();
  const c = balloonInto(b, seed, [0, 0, 0], { order: 0.5 });
  const parts = partsOf(b.parts);
  const top = topOf(parts);
  const extra: Record<string, V3> = { burner: c.burner, envelope: c.envelope, rim: [0, c.rim, 0] };
  c.seats.forEach((s, k) => { extra[`seat${k}`] = s; });
  return {
    solid: b.geometry('solid'), feathers: b.geometry('feathers'), cloth: b.geometry('cloth'), parts,
    anchors: { lanterns: [], windows: [], smoke: [], fire: [], top, extra },
    size: { eaves: 2 * BALLOON.maxR, height: top, footprint: [2 * BALLOON.maxR, 2 * BALLOON.maxR] },
  };
}
