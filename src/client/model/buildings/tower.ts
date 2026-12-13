// Stage 11h (B2): the Lookout Tower (2×2), built from the kit. Reference:
// Elliott's v6 sheet art/raw/v6/tower_4v.png: four log legs on footing
// stones, rope-bound X braces on the sides and back, a ladder up the front,
// a plank deck whose corner posts carry a top rail, a blue banner under the
// deck's front edge and one on the back rail, a tall back-right pole with a
// turquoise bead, a feather crown and a pennant, and a lantern hanging from
// the front-left post.
//
// No door: the ladder is on the door node's line (x = -0.5, the sim's door
// node (-0.5, 0, 1.5)). The manning unit is drawn on `anchors.extra.stand`,
// the deck's top centre (11e's rule): only a top rail, so the unit shows
// from the knees up, and no banner hangs in front of it.

import {
  GeoBuilder, add, beam, bentArm, box, card, clothQuad, featherFan, gem, lathe, lerp3, mul, post, range, rng, ropeWrap, stone, sub, tube,
  type V3,
} from '../kit';
import { type BuildingModel, DOOR_H, doorNodeOf, footprintOf, partsOf, topOf } from '../building';

/** The tower's centre on x (the ladder is on the door node's line, x = -0.5). */
export const TOWER_X = -0.25;

/** Sizes in steps, from a Kin (DOOR_H = 0.6) standing on the deck. */
export const TOWER = {
  /** Half the leg spread at the deck (centre to leg axis) and at the feet. */
  top: 0.4, foot: 0.47,
  legR: 0.068,
  deckY: 1.3,
  deckHalf: 0.5,
  deckT: 0.06,
  rail: { h: 0.36, postR: 0.058, r: 0.033 },
  ladder: { halfW: 0.13, footZ: 0.86, rungStep: 0.16, railR: 0.024, rungR: 0.018 },
  pole: { h: 0.82, r: 0.042 },
  pennant: { w: 0.4, h: 0.29 },
  crown: { feathers: 7, len: 0.3, w: 0.09, spread: 0.55 },
  lantern: { h: 0.2, r: 0.058 },
};

/** The knee: share of a unit's height the railing must leave visible (buildingRules.ts KNEE_SHARE). */
export const TOWER_KNEE = 0.28 * DOOR_H;

export function buildTower(seed: number): BuildingModel {
  const r = rng(seed * 7919 + 503);
  const b = new GeoBuilder();
  const T = TOWER;
  const X = (x: number) => x + TOWER_X;
  const doorNode = doorNodeOf('tower');
  const deckTop = T.deckY;
  const deckBot = T.deckY - T.deckT;

  // Legs: FL, FR, BR, BL (front is +z). Splayed a little: feet wider than the tops.
  const sgn: [number, number][] = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
  const names = ['FL', 'FR', 'BR', 'BL'];
  const feet: V3[] = sgn.map(([sx, sz]) => [X(sx * T.foot), 0, sz * T.foot]);
  const tops: V3[] = sgn.map(([sx, sz]) => [X(sx * T.top), deckBot, sz * T.top]);
  /** A point on leg k at height y. */
  const legAt = (k: number, y: number): V3 => lerp3(feet[k]!, tops[k]!, y / deckBot);

  // --- Footing stones and legs
  feet.forEach((f, k) => {
    b.begin(`footing${names[k]}`, 'stone', 0.02 + k * 0.015, 1, ['ground']);
    stone(b, r, f, 0.17 * range(r, 0.95, 1.08));
  });
  feet.forEach((f, k) => {
    b.begin(`leg${names[k]}`, 'post', 0.1 + k * 0.025, 2, ['ground', `footing${names[k]}`]);
    post(b, f, tops[k]!, T.legR, { ropes: [0.18, 0.62] });
  });

  // --- Braces: X braces on the sides and back (the front has the ladder), with rope at the crossing
  const sides: [number, number, string][] = [[1, 2, 'Right'], [2, 3, 'Back'], [3, 0, 'Left']];
  sides.forEach(([a, c, nm], k) => {
    b.begin(`brace${nm}`, 'brace', 0.22 + k * 0.03, 3, [`leg${names[a]}`, `leg${names[c]}`]);
    const y0 = 0.22, y1 = deckBot - 0.16;
    const p0 = legAt(a, y0), p1 = legAt(c, y1), q0 = legAt(c, y0), q1 = legAt(a, y1);
    // Pushed out a little so they lie on the legs' outer faces.
    const out: V3 = nm === 'Back' ? [0, 0, -T.legR * 0.7] : [nm === 'Right' ? T.legR * 0.7 : -T.legR * 0.7, 0, 0];
    beam(b, add(p0, out), add(p1, out), 0.034);
    beam(b, add(q0, mul(out, 1.6)), add(q1, mul(out, 1.6)), 0.034);
    ropeWrap(b, add(lerp3(p0, p1, 0.5), mul(out, 1.3)), sub(p1, p0), 0.045, 0.06);
  });
  // A low tie beam across the front, above the ladder's reach of the ground.
  b.begin('braceFront', 'brace', 0.31, 3, ['legFL', 'legFR']);
  beam(b, add(legAt(0, 0.35), [0, 0, T.legR * 0.6]), add(legAt(1, 0.35), [0, 0, T.legR * 0.6]), 0.032, { ropeEnds: 0.05 });

  // --- The deck: a frame of beams under it, then the planks
  b.begin('deckFrame', 'beam', 0.4, 4, names.map((n) => `leg${n}`));
  const fy = deckBot - 0.035;
  for (let k = 0; k < 4; k++) {
    const a = tops[k]!, c = tops[(k + 1) % 4]!;
    const ext = sub(c, a);
    beam(b, add([a[0], fy, a[2]], mul(ext, -0.18)), add([c[0], fy, c[2]], mul(ext, 0.18)), 0.045);
  }
  b.begin('deck', 'deck', 0.46, 4, ['deckFrame']);
  const dh = T.deckHalf;
  box(b, [X(-dh), deckBot, -dh], [X(dh), deckTop, dh], 'planks', { open: [] });
  // Rope at the leg tops.
  b.begin('deckRopes', 'rope', 0.48, 4, ['deckFrame']);
  for (let k = 0; k < 4; k++) ropeWrap(b, [tops[k]![0], fy, tops[k]![2]], [0, 1, 0], T.legR * 1.25, 0.08);

  // --- The ladder up the front, on the door node's line
  const L = T.ladder;
  const lx = doorNode[0];
  const lTop: V3 = [lx, deckTop - 0.02, dh + 0.02];
  const lFoot: V3 = [lx, 0, L.footZ];
  b.begin('ladder', 'ladder', 0.36, 5, ['ground', 'deck']);
  for (const s of [-1, 1]) tube(b, [lFoot[0] + s * L.halfW, 0, lFoot[2]], [lTop[0] + s * L.halfW, lTop[1] + 0.08, lTop[2] - 0.03], L.railR, L.railR, { slot: 'bark', seg: 6, caps: true });
  const rungs = Math.floor((lTop[1] - 0.12) / L.rungStep);
  for (let i = 1; i <= rungs; i++) {
    const t = (i * L.rungStep) / (lTop[1] + 0.08);
    const c = lerp3(lFoot, [lTop[0], lTop[1] + 0.08, lTop[2] - 0.03], t);
    tube(b, [c[0] - L.halfW - 0.02, c[1], c[2]], [c[0] + L.halfW + 0.02, c[1], c[2]], L.rungR, L.rungR, { slot: 'bark', seg: 5, caps: true });
  }

  // --- The front banner under the deck's edge, right of the ladder (cloth, tribe colour)
  b.begin('bannerFront', 'banner', 0.5, 14, ['deck'], 'cloth');
  clothQuad(b, [X(0.22), deckTop - 0.01, dh + 0.006], [0, 0, 1], 0.24, 0.36, 'banner_tall');

  // --- Rail posts on the corners, and the top rail
  const RL = T.rail;
  const railTop = deckTop + RL.h;
  const rp: V3[] = sgn.map(([sx, sz]) => [X(sx * (dh - 0.05)), deckTop, sz * (dh - 0.05)]);
  rp.forEach((p, k) => {
    b.begin(`railPost${names[k]}`, 'post', 0.6 + k * 0.02, 6, ['deck']);
    post(b, [p[0], deckTop - 0.03, p[2]], [p[0], railTop + 0.05, p[2]], RL.postR, { ropes: [0.75] });
  });
  const railY = railTop - 0.03;
  for (let k = 0; k < 4; k++) {
    const a = rp[k]!, c = rp[(k + 1) % 4]!;
    b.begin(`rail${names[k]}`, 'beam', 0.68 + k * 0.02, 6, [`railPost${names[k]}`, `railPost${names[(k + 1) % 4]}`]);
    beam(b, [a[0], railY, a[2]], [c[0], railY, c[2]], RL.r, { ropeEnds: 0.07 });
  }
  // The back banner hangs from the back rail (behind the unit: it doesn't hide it from the front).
  b.begin('bannerBack', 'banner', 0.77, 14, ['railBR'], 'cloth');
  clothQuad(b, [X(0), railY - RL.r * 0.3, -(dh - 0.05) - RL.r - 0.004], [0, 0, -1], 0.24, 0.26, 'banner_tall');

  // --- The tall back-right pole: a bead, a pennant and a feather crown
  const P = T.pole;
  const pBase = rp[2]!;
  const poleTop: V3 = [pBase[0], railTop + P.h, pBase[2]];
  b.begin('pole', 'post', 0.8, 7, ['railPostBR']);
  post(b, [pBase[0], railTop, pBase[2]], poleTop, P.r, { ropes: [0.4] });
  b.begin('poleGem', 'gem', 0.84, 7, ['pole']);
  gem(b, [poleTop[0], poleTop[1] - 0.06, poleTop[2]], P.r * 1.35);
  // The pennant decal has its own staff at about u 0.12: put that on the pole.
  const PN = T.pennant;
  b.begin('pennant', 'pennant', 0.86, 14, ['pole'], 'cloth');
  const pnTop = poleTop[1] - 0.12;
  // u along +x (the flag flies to the right, seen from the front), v down; sway grows to the fly end.
  b.surface(6, 3, (u, v) => {
    const x = pBase[0] + (u - 0.12) * PN.w;
    const wave = Math.sin(u * Math.PI * 1.5) * 0.03 * Math.max(0, u - 0.12);
    return [x, pnTop - v * PN.h, pBase[2] + 0.01 + wave];
  }, (u, v) => [u, v], { slot: 'pennant', mode: 2, double: true, flip: true, sway: (u) => Math.max(0, (u - 0.12) / 0.88) });
  const C = T.crown;
  featherFan(b, r, {
    centre: [poleTop[0], poleTop[1] - 0.02, poleTop[2]], rootRadius: 0.02, count: C.feathers, length: C.len, width: C.w, spread: C.spread,
    order0: 0.92, order1: 1, group: 11, on: ['pole', 'poleGem'], frontAngle: 0.3,
  });

  // --- The lantern on a bent arm from the front-left post
  const fl = rp[0]!;
  const a0: V3 = [fl[0], railTop - 0.02, fl[2]];
  const a1: V3 = [fl[0] - 0.12, railTop + 0.06, fl[2] + 0.03];
  const a2: V3 = [fl[0] - 0.22, railTop + 0.04, fl[2] + 0.05];
  b.begin('lanternArm', 'arm', 0.88, 13, ['railPostFL']);
  bentArm(b, [a0, a1, a2], 0.026, { taper: 0.75 });
  b.begin('lantern', 'lantern', 0.9, 12, ['lanternArm']);
  const lh = T.lantern.h, lr = T.lantern.r;
  const cordTop: V3 = [a2[0], a2[1] - 0.01, a2[2]];
  const bodyTop: V3 = [a2[0], a2[1] - 0.05, a2[2]];
  tube(b, cordTop, bodyTop, 0.007, 0.007, { slot: 'rope', seg: 5 });
  lathe(b, bodyTop, [[0.012, 0], [lr * 0.45, -lh * 0.08], [lr * 0.85, -lh * 0.2], [lr, -lh * 0.42], [lr * 0.9, -lh * 0.62], [lr * 0.5, -lh * 0.78], [lr * 0.22, -lh * 0.9], [0.01, -lh]],
    12, 'lantern', { planar: { w: lr * 2.6, top: 0.012, h: lh * 1.45 } });
  const lantern: V3 = [bodyTop[0], bodyTop[1] - lh * 0.45, bodyTop[2]];
  b.begin('lanternTassel', 'feather', 0.91, 11, ['lantern'], 'feathers');
  card(b, [bodyTop[0], bodyTop[1] - lh + 0.005, bodyTop[2]], [0, -1, 0], [0, 0, 1], 0.12, 0.05, 'feather_teal');

  const parts = partsOf(b.parts);
  const top = topOf(parts);
  const stand: V3 = [X(0), deckTop, 0];
  return {
    solid: b.geometry('solid'),
    feathers: b.geometry('feathers'),
    cloth: b.geometry('cloth'),
    parts,
    anchors: {
      lanterns: [lantern],
      windows: [],
      smoke: [],
      fire: [],
      top,
      extra: { stand, ladderFoot: lFoot, ladderTop: lTop },
    },
    size: { height: top, footprint: footprintOf('tower') },
  };
}
