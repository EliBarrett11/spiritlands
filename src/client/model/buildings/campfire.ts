// Stage 11h (B3): the modelled Campfire (2×2), built from the kit.
//
// Reference: Elliott's v6 sheet art/raw/v6/campfire_4v.png: a ring of big
// grey stones round a patch of trodden earth; crossed fire logs in the
// middle; a roast on a spit between two forked sticks at the back; a log
// seat with a blue cloth wrap at the front; two blue cloth bundles tied with
// rope to the right.
//
// Sizes: no door, so sized against a Kin (0.6 tall): the seat is about a
// third of a Kin, the spit just under a Kin's shoulder. The model keeps
// inside about ±0.9 (the sim's dancers stand on the ring of points at ±1.5).
// The fire itself stays the existing effect (buildingFx.ts) at
// anchors.fire[0]; its smoke rises from anchors.smoke[0].

import {
  GeoBuilder, MODE_STRIP, add, bentArm, cross, latheTiled, loopTube, mul, norm, post, range, rng, stoneRing, tube, type V3,
} from '../kit';
import { type BuildingModel, footprintOf, partsOf, topOf } from '../building';

/** The Campfire's sizes (steps), tuned against the painting from the default camera. */
export const CAMPFIRE = {
  ring: { r: 0.68, count: 10, size: 0.16 },
  hearth: { r: 0.62 },
  embers: { r: 0.2, h: 0.035 },
  logs: { count: 6, r: 0.03, foot: 0.24, top: 0.17 },
  seat: { z: 0.4, half: 0.3, r: 0.095, wrap: 0.12 },
  bundles: [{ x: 0.35, z: 0.15, len: 0.24, r: 0.1, turn: 0.5 }, { x: 0.33, z: -0.1, len: 0.22, r: 0.088, turn: 1.25 }],
  spit: { z: -0.36, x: 0.36, h: 0.4, r: 0.026, rod: 0.014 },
  roast: { len: 0.16, r: 0.055 },
} as const;

/** An ellipsoid-ish body along `axis` (u round, v along), tiled UVs in steps: bundles, the roast. */
function capsule(b: GeoBuilder, c: V3, axis: V3, half: number, rad: number, slot: 'cloth_blue' | 'clay', squash = 1): void {
  const a = norm(axis);
  const e1 = norm(cross(a, [0, 1, 0]));
  const e2 = cross(e1, a); // up-ish
  b.surface(14, 10, (u, v) => {
    const t = u * Math.PI * 2, s = v * 2 - 1;
    const k = Math.sqrt(Math.max(0.0009, 1 - s ** 6)) * (1 + 0.04 * Math.cos(t * 3));
    return add(add(c, mul(a, s * half)), add(mul(e1, Math.cos(t) * rad * k), mul(e2, Math.sin(t) * rad * k * squash)));
  }, (u, v) => [u * Math.PI * 2 * rad, v * half * 2], { slot, closedU: true, flip: true });
}

/** A closed loop round a capsule at a share `s` (-1..1) along it. */
function capsuleRing(c: V3, axis: V3, half: number, rad: number, s: number, squash: number, out: number): V3[] {
  const a = norm(axis);
  const e1 = norm(cross(a, [0, 1, 0]));
  const e2 = cross(e1, a);
  const k = Math.sqrt(Math.max(0.0009, 1 - s ** 6));
  const pts: V3[] = [];
  for (let i = 0; i < 14; i++) {
    const t = (i / 14) * Math.PI * 2;
    pts.push(add(add(c, mul(a, s * half)), add(mul(e1, Math.cos(t) * (rad * k + out)), mul(e2, Math.sin(t) * (rad * k * squash + out)))));
  }
  return pts;
}

export function buildCampfire(seed: number): BuildingModel {
  const r = rng(seed * 7919 + 1601);
  const b = new GeoBuilder();
  const C = CAMPFIRE;

  // --- The ring of 10 stones
  stoneRing(b, r, { radius: C.ring.r, count: C.ring.count, size: C.ring.size, order0: 0, order1: 0.15, group: 1 });

  // --- The trodden earth inside it, and the bed of embers
  b.begin('hearth', 'ground', 0.18, 2, ['ground']);
  b.surface(32, 3, (u, v) => {
    const a = u * Math.PI * 2;
    return [Math.sin(a) * C.hearth.r * v, 0.006, Math.cos(a) * C.hearth.r * v];
  }, (u, v) => {
    const a = u * Math.PI * 2;
    return [Math.sin(a) * C.hearth.r * v, Math.cos(a) * C.hearth.r * v];
  }, { slot: 'sand', closedU: true, flip: true });
  b.begin('embers', 'embers', 0.2, 3, ['hearth', 'ground']);
  const E = C.embers;
  latheTiled(b, [0, 0, 0], [[0.001, E.h], [E.r * 0.5, E.h * 0.9], [E.r * 0.85, E.h * 0.5], [E.r, 0.004]], 16, 'clay_hot');

  // --- The log seat at the front, with its blue wrap
  const S = C.seat;
  const seatY = S.r * 0.92;
  b.begin('seat', 'log', 0.25, 4, ['ground']);
  tube(b, [-S.half, seatY, S.z], [S.half, seatY, S.z], S.r, S.r * 0.94, { slot: 'bark', seg: 12, caps: true, twist: r() });
  b.begin('seatWrap', 'band', 0.3, 4, ['seat']);
  {
    const rr = S.r * 0.97 + 0.008, w = S.wrap;
    b.surface(16, 1, (u, v) => {
      const t = u * Math.PI * 2;
      return [-w + v * 2 * w, seatY + Math.cos(t) * rr, S.z + Math.sin(t) * rr];
    }, (u, v) => [(u * Math.PI * 2 * rr) / (2 * w), v], { slot: 'band_blue', mode: MODE_STRIP, closedU: true });
  }

  // --- Two cloth bundles tied with rope, to the right
  C.bundles.forEach((d, k) => {
    const axis: V3 = [Math.sin(d.turn), 0, Math.cos(d.turn)];
    const squash = 0.82;
    const c: V3 = [d.x, d.r * squash * 0.9, d.z];
    b.begin(`bundle${k}`, 'bundle', 0.33 + k * 0.03, 5, ['ground', 'hearth']);
    capsule(b, c, axis, d.len / 2, d.r, 'cloth_blue', squash);
    b.begin(`bundleRope${k}`, 'rope', 0.345 + k * 0.03, 5, [`bundle${k}`]);
    for (const s of [-0.45, 0.45]) loopTube(b, capsuleRing(c, axis, d.len / 2, d.r, s, squash, 0.004), 0.011);
  });

  // --- The fire logs: crossed, leaning in to the middle
  const L = C.logs;
  const turn = r() * Math.PI;
  for (let k = 0; k < L.count; k++) {
    const a = turn + (k / L.count) * Math.PI * 2;
    const foot: V3 = [Math.sin(a) * L.foot, L.r * 0.8, Math.cos(a) * L.foot];
    const tip: V3 = [Math.sin(a + 0.5) * 0.035, L.top + range(r, -0.02, 0.02), Math.cos(a + 0.5) * 0.035];
    b.begin(`fireLog${k}`, 'log', 0.4 + k * 0.02, 6, ['embers', 'hearth', 'ground']);
    tube(b, foot, tip, L.r, L.r * 0.75, { slot: 'bark', seg: 7, caps: true, twist: r() });
  }

  // --- The spit: two forked sticks at the back, a rod across, a roast on it
  const P = C.spit;
  const forkTops: V3[] = [];
  [-1, 1].forEach((side, i) => {
    const x = side * P.x;
    const name = i ? 'forkR' : 'forkL';
    b.begin(name, 'post', 0.55 + i * 0.03, 7, ['ground']);
    post(b, [x, 0, P.z], [x, P.h, P.z], P.r, { ropes: [0.88] });
    // The fork: two short prongs splaying along x.
    bentArm(b, [[x, P.h - 0.01, P.z], [x - 0.05, P.h + 0.08, P.z]], P.r * 0.8, { taper: 0.7 });
    bentArm(b, [[x, P.h - 0.01, P.z], [x + 0.05, P.h + 0.08, P.z]], P.r * 0.8, { taper: 0.7 });
    forkTops.push([x, P.h + 0.01, P.z]);
  });
  b.begin('spitRod', 'beam', 0.62, 8, ['forkL', 'forkR']);
  const rodY = P.h + P.rod + 0.004;
  tube(b, [-P.x - 0.07, rodY, P.z], [P.x + 0.07, rodY, P.z], P.rod, P.rod, { slot: 'bark', seg: 6, caps: true });
  b.begin('roast', 'roast', 0.65, 8, ['spitRod']);
  const R = C.roast;
  capsule(b, [0, rodY - 0.01, P.z], [1, 0, 0], R.len / 2, R.r, 'clay', 1.05);
  // Bone ends sticking out each side.
  for (const s of [-1, 1]) tube(b, [s * R.len * 0.4, rodY - 0.01, P.z], [s * (R.len / 2 + 0.035), rodY - 0.005, P.z], 0.012, 0.016, { slot: 'stones', seg: 6, caps: true });

  // --- Geometries, parts, anchors
  const parts = partsOf(b.parts);
  const top = topOf(parts);
  void forkTops;
  return {
    solid: b.geometry('solid'),
    feathers: b.geometry('feathers'),
    cloth: b.geometry('cloth'),
    parts,
    anchors: {
      lanterns: [],
      windows: [],
      // The existing fire effect burns over the logs' crossing; its smoke rises above the flame tops.
      fire: [[0, L.top * 0.6, 0]],
      smoke: [[0, 0.55, 0]],
      top,
      extra: { seat: [0, seatY + S.r, S.z], spit: [0, rodY, P.z] },
    },
    size: { height: top, footprint: footprintOf('campfire') },
  };
}
