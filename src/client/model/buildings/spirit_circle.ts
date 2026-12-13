// Stage 11h (B3): the modelled Spirit Circle (round; sim KIND_CIRCLE, not a
// building type), built from the kit.
//
// Reference: Elliott's v6 sheet art/raw/v6/spirit_circle_4v.png: a raised
// round stone floor edged with rubble stones; a horseshoe of standing stones
// with rounded tops, each with a cyan diamond glyph and a blue cloth band
// tied with rope; a great stone totem at the back with a glowing face, a
// feather headdress, and a spiral and a long banner on its back; three
// front steps between two cyan lanterns on wooden posts; and a round altar
// in the middle with a cyan spirit flame.
//
// Sizes: no door, so it is sized against a Kin (0.6 tall). The stones stand
// at radius 1.6 (the sim's solid radius: praying units kneel on the ring from
// 2.6 to 3.6, outside them), and the whole model stays inside 2.6, the prayer
// ring's inner edge (SPIRIT_CIRCLE.footprint).
//
// The horseshoe is 7 standing_stone blocks: 6 stones and the totem (a taller
// standing_stone block) at the back, as painted.

import {
  GeoBuilder, MODE_DECAL, MODE_STRIP, add, band, decalQuad, featherFan, hexa, lathe, latheTiled, loopTube, mul, post, range,
  rng, stoneRing, torus, tube, type Rand, type V3,
} from '../kit';
import { type BuildingModel, SPIRIT_CIRCLE, partsOf, topOf } from '../building';

/** The Spirit Circle's sizes (steps), tuned against the painting from the default camera. */
export const SPIRIT = {
  floor: { r: 1.95, top: 0.2 },
  edge: { r: 2.03, count: 26, size: 0.15 },
  ring: { r: 1.6, anglesDeg: [48, 92, 136], w: 0.62, d: 0.36, h: 0.7 },
  band: { y0: 0.18, y1: 0.36 },
  glyph: { y: 0.5, size: 0.18 },
  totem: { w: 0.7, d: 0.46, h: 1.4 },
  steps: { halfW: 0.5, count: 3, tread: 0.15 },
  lanternPost: { angleDeg: 22, r: 1.8, top: 0.52, postR: 0.06 },
  lantern: { h: 0.27, r: 0.095 },
  altar: { r: 0.42, h: 0.24 },
  flame: { w: 0.3, h: 0.52 },
} as const;

/** A rounded standing stone's shape: superellipse cross-section, slight taper, a domed top, seeded bumps. */
interface StoneShape {
  /** A point on the surface at angle t round the section (0: +tangent, π/2: outward) and height y above its foot. */
  at(t: number, y: number, out?: number): V3;
  /** Outward unit vector (radial from the circle's centre) and the tangent. */
  radial: V3;
  tangent: V3;
  foot: V3;
  h: number;
}

function makeStone(r: Rand, foot: V3, ang: number, w: number, d: number, h: number, bumpAmp: number): StoneShape {
  const radial: V3 = [Math.sin(ang), 0, Math.cos(ang)];
  const tangent: V3 = [Math.cos(ang), 0, -Math.sin(ang)];
  const n = 3; // superellipse exponent: a rounded block
  const bumps: number[] = [];
  for (let i = 0; i < 12; i++) bumps.push(range(r, -1, 1));
  const leanT = range(r, -0.03, 0.03), leanR = range(r, -0.02, 0.02);
  const domeFrom = 0.72;
  const bump = (t: number) => {
    const f = ((t / (Math.PI * 2)) * 12 + 12) % 12, i = Math.floor(f), k = f - i;
    return bumps[i]! * (1 - k) + bumps[(i + 1) % 12]! * k;
  };
  const sizeAt = (y: number) => {
    const taper = 1 - 0.12 * (y / h);
    const yd = (y - domeFrom * h) / ((1 - domeFrom) * h);
    // (never quite 0: a pole of degenerate triangles breaks the touch checks)
    const dome = y > domeFrom * h ? Math.max(0.03, Math.sqrt(Math.max(0, 1 - yd * yd))) : 1;
    return taper * dome;
  };
  const at = (t: number, y: number, out = 0): V3 => {
    const c = Math.cos(t), s = Math.sin(t);
    const sx = Math.sign(c) * Math.abs(c) ** (2 / n), sz = Math.sign(s) * Math.abs(s) ** (2 / n);
    const k = sizeAt(y) * (1 + bumpAmp * bump(t));
    const x = (w / 2) * k * sx + out * c, z = (d / 2) * k * sz + out * s;
    const ly = y / h;
    return add(foot, add(add(mul(tangent, x + leanT * ly * h), mul(radial, z + leanR * ly * h)), [0, y, 0]));
  };
  return { at, radial, tangent, foot, h };
}

/** Builds a stone's body (into the current part): rows from the top (a pole) down to its foot. */
function stoneBody(b: GeoBuilder, s: StoneShape, w: number, d: number, sunk: number): void {
  const perim = 2 * (w + d) * 0.92;
  b.surface(20, 12, (u, v) => {
    const y = s.h * (1 - v * v * 0.25 - v * 0.75);
    return s.at(u * Math.PI * 2, Math.max(-sunk, y - (v === 1 ? sunk : 0)));
  }, (u, v) => [u * perim, s.h * v], { slot: 'standing_stone', closedU: true });
}

export function buildSpiritCircle(seed: number): BuildingModel {
  const r = rng(seed * 7919 + 1211);
  const b = new GeoBuilder();
  const S = SPIRIT;
  const F = S.floor;
  const lanterns: V3[] = [];

  // --- Footing: rubble stones round the floor's edge (a gap at the front for the steps)
  const gap = Math.asin((S.steps.halfW + 0.08) / S.edge.r);
  stoneRing(b, r, { radius: S.edge.r, count: S.edge.count, size: S.edge.size, order0: 0, order1: 0.1, group: 1, a0: gap, a1: Math.PI * 2 - gap });

  // --- The raised floor: a stone side wall and a stone_floor top
  b.begin('floor', 'floor', 0.12, 2, ['ground']);
  b.surface(64, 1, (u, v) => {
    const a = u * Math.PI * 2;
    return [Math.sin(a) * F.r, F.top - v * F.top, Math.cos(a) * F.r];
  }, (u, v) => [u * Math.PI * 2 * F.r, v * F.top], { slot: 'stones', closedU: true, flip: true });
  b.surface(64, 6, (u, v) => {
    const a = u * Math.PI * 2;
    return [Math.sin(a) * F.r * v, F.top, Math.cos(a) * F.r * v];
  }, (u, v) => {
    const a = u * Math.PI * 2;
    return [Math.sin(a) * F.r * v, Math.cos(a) * F.r * v];
  }, { slot: 'stone_floor', closedU: true, flip: true });

  // --- Three front steps down from the floor (each a block from the ground)
  const ST = S.steps;
  const z0 = Math.sqrt(F.r * F.r - ST.halfW * ST.halfW) - 0.1;
  for (let k = 0; k < ST.count; k++) {
    const top = F.top * (1 - (k + 1) / (ST.count + 1));
    const z1 = F.r - 0.04 + (k + 1) * ST.tread;
    const hw = ST.halfW - 0.015 * k;
    b.begin(`step${k}`, 'step', 0.14 + k * 0.01, 3, ['ground', 'floor']);
    hexa(b, [[-hw, 0, z0], [hw, 0, z0], [hw, 0, z1], [-hw, 0, z1], [-hw, top, z0], [hw, top, z0], [hw, top, z1], [-hw, top, z1]], 'stones');
  }

  // --- The standing stones (bands, ropes and glyphs after each)
  const R = S.ring;
  const angles = R.anglesDeg.flatMap((a) => [a, -a]).sort((p, q) => q - p).map((a) => (a * Math.PI) / 180);
  const stoneNames: string[] = [];
  angles.forEach((a, k) => {
    const h = R.h * range(r, 0.93, 1.07), w = R.w * range(r, 0.94, 1.06), d = R.d * range(r, 0.94, 1.06);
    const foot: V3 = [Math.sin(a) * R.r, F.top, Math.cos(a) * R.r];
    const s = makeStone(r, foot, a + range(r, -0.08, 0.08), w, d, h, 0.05);
    const name = `standing${k}`;
    stoneNames.push(name);
    b.begin(name, 'standing', 0.2 + k * 0.03, 4 + k, ['floor']);
    stoneBody(b, s, w, d, 0.02);
    dressStone(b, s, name, w, d, 0.42 + k * 0.03, 4 + k);
  });

  // --- The great totem at the back: a tall standing_stone block, the face to the centre
  const T = S.totem;
  const ta = Math.PI;
  const tfoot: V3 = [Math.sin(ta) * R.r, F.top, Math.cos(ta) * R.r];
  const tot = makeStone(r, tfoot, ta, T.w, T.d, T.h, 0.03);
  b.begin('totem', 'totem', 0.4, 12, ['floor']);
  stoneBody(b, tot, T.w, T.d, 0.02);
  // The face on the front (towards the centre: t = -π/2 is inward), the spiral on the back.
  const faceY = T.h * 0.6;
  b.begin('totemFace', 'decal', 0.62, 12, ['totem']);
  decalQuad(b, tot.at(-Math.PI / 2, faceY), mul(tot.radial, -1), 0.42, 0.62, 'totem_face', { lift: 0.008 });
  b.begin('totemSpiral', 'decal', 0.63, 12, ['totem']);
  decalQuad(b, tot.at(Math.PI / 2, T.h * 0.66), tot.radial, 0.3, 0.31, 'spiral', { lift: 0.008 });
  // A rope round its middle, with the long banner hung from it on the back.
  const beltY = T.h * 0.5;
  b.begin('totemBelt', 'rope', 0.64, 12, ['totem']);
  loopTube(b, ring(tot, beltY, 0.012, 20), 0.02);
  b.begin('totemBanner', 'cloth', 0.66, 13, ['totemBelt'], 'cloth');
  {
    const top = tot.at(Math.PI / 2, beltY, 0.028);
    const s = 0.32, hh = beltY - 0.06;
    // clothQuad's free edge sways; built by hand so it hangs down the back face.
    b.surface(4, 6, (u, v) => {
      const x = (u - 0.5) * s;
      return add(add(top, mul(tot.tangent, -x)), [0, -v * hh, 0]);
    }, (u, v) => [u, v], { slot: 'banner_tall', mode: MODE_DECAL, double: true, flip: true, sway: (_u, v) => v });
  }
  // The headdress: a rope headband with the crown band to the front, and a fan of feathers.
  const bandY = T.h * 0.8;
  b.begin('headband', 'crown', 0.8, 14, ['totem']);
  loopTube(b, ring(tot, bandY, 0.01, 20), 0.028);
  b.begin('headGem', 'crown', 0.82, 14, ['headband']);
  decalQuad(b, tot.at(-Math.PI / 2, bandY, 0.04), mul(tot.radial, -1), 0.24, 0.14, 'crown_band', { lift: 0.004 });

  // --- Lantern posts either side of the steps, with cyan spirit lanterns
  const LP = S.lanternPost, LA = S.lantern;
  [-1, 1].forEach((side, i) => {
    const a = (side * LP.angleDeg * Math.PI) / 180;
    const p: V3 = [Math.sin(a) * LP.r, F.top, Math.cos(a) * LP.r];
    b.begin(i ? 'lanternPostR' : 'lanternPostL', 'post', 0.5 + i * 0.01, 15, ['floor']);
    post(b, [p[0], F.top - 0.02, p[2]], [p[0], LP.top, p[2]], LP.postR, { ropes: [0.25, 0.7] });
    b.begin(i ? 'lanternR' : 'lanternL', 'lantern', 0.9 + i * 0.01, 16, [i ? 'lanternPostR' : 'lanternPostL']);
    tube(b, [p[0], LP.top - 0.005, p[2]], [p[0], LP.top + 0.02, p[2]], LA.r * 0.85, LA.r * 0.85, { slot: 'bark', seg: 10, caps: true });
    const bodyTop: V3 = [p[0], LP.top + 0.02 + LA.h, p[2]];
    // The lantern's glass is the cyan flame decal wrapped round it (it glows in its own colour);
    // its clear texels show as the dark bronze frame.
    lathe(b, bodyTop, [
      [0.012, 0.035], [LA.r * 0.5, 0.02], [LA.r * 0.6, 0], [LA.r * 0.9, -LA.h * 0.18], [LA.r, -LA.h * 0.45], [LA.r * 0.9, -LA.h * 0.75],
      [LA.r * 0.7, -LA.h * 0.92], [LA.r * 0.7, -LA.h],
    ], 12, 'flame_cyan', { planar: { w: LA.r * 2.2, top: 0.0, h: LA.h * 1.05 } });
    lanterns.push([bodyTop[0], bodyTop[1] - LA.h * 0.5, bodyTop[2]]);
  });

  // --- The altar: a round stone drum with a blue band, a stone rim, the cyan flame
  const A = S.altar;
  b.begin('altar', 'altar', 0.55, 17, ['floor']);
  latheTiled(b, [0, F.top, 0], [[0.001, A.h], [A.r - 0.06, A.h], [A.r - 0.02, A.h - 0.01], [A.r, A.h - 0.05], [A.r, 0.05], [A.r + 0.04, 0.0], [A.r + 0.04, -0.02]], 28, 'standing_stone');
  b.begin('altarBand', 'band', 0.57, 17, ['altar']);
  band(b, { rBottom: A.r + 0.006, rTop: A.r + 0.006, yBottom: F.top + 0.07, yTop: F.top + 0.15, seg: 56, mode: MODE_STRIP });
  b.begin('altarRim', 'altar', 0.58, 17, ['altar']);
  torus(b, [0, F.top + A.h + 0.012, 0], 0.17, 0.03, 'stones', { seg: 16, tubeSeg: 5 });
  // The spirit flame: two crossed flame_cyan cards (self-glowing), swaying from their foot.
  const flameBase: V3 = [0, F.top + A.h, 0];
  const FL = S.flame;
  b.begin('flame', 'flame', 0.95, 18, ['altar', 'altarRim'], 'feathers');
  for (const rot of [Math.PI / 4, -Math.PI / 4]) {
    const ax: V3 = [Math.cos(rot), 0, Math.sin(rot)];
    b.surface(2, 6, (u, v) => {
      const x = (u - 0.5) * FL.w;
      return add(add(flameBase, mul(ax, x)), [0, (1 - v) * FL.h - 0.01, 0]);
    }, (u, v) => [u, v], { slot: 'flame_cyan', mode: MODE_DECAL, double: true, flip: true, sway: (_u, v) => (1 - v) ** 1.4 });
  }

  // --- The headdress feathers last (the highest part)
  featherFan(b, r, {
    centre: add(tot.foot, [0, bandY - 0.02, 0]), rootRadius: 0.14, count: 14, length: 0.62, width: 0.15, spread: 0.62,
    order0: 0.96, order1: 1, group: 19, on: ['headband', 'totem'], frontAngle: 0,
  });

  const parts = partsOf(b.parts);
  const top = topOf(parts);
  return {
    solid: b.geometry('solid'),
    feathers: b.geometry('feathers'),
    cloth: b.geometry('cloth'),
    parts,
    anchors: {
      lanterns,
      windows: [],
      smoke: [],
      fire: [],
      top,
      extra: {
        // Where the cyan spirit flame burns (the modelled flame stands here; an effect can too).
        flameCyan: flameBase,
        // The great totem's face (the spirit light), and the front of the steps.
        totemFace: tot.at(-Math.PI / 2, faceY),
        steps: [0, 0, F.r - 0.04 + ST.count * ST.tread],
      },
    },
    size: { height: top, footprint: SPIRIT_CIRCLE.footprint },
  };
}

/** A closed path round a stone at height y, `out` beyond its surface. */
function ring(s: StoneShape, y: number, out: number, n: number): V3[] {
  const pts: V3[] = [];
  for (let i = 0; i < n; i++) pts.push(s.at((i / n) * Math.PI * 2, y, out));
  return pts;
}

/** A standing stone's blue band with rope ties top and bottom, and a diamond glyph on each face. */
function dressStone(b: GeoBuilder, s: StoneShape, name: string, w: number, d: number, order: number, group: number): void {
  const B = SPIRIT.band, G = SPIRIT.glyph;
  b.begin(`${name}Band`, 'band', order, group, [name]);
  const perim = 2 * (w + d) * 0.92;
  const bw = B.y1 - B.y0;
  b.surface(20, 2, (u, v) => s.at(u * Math.PI * 2, B.y1 - v * bw, 0.01), (u, v) => [(u * perim) / bw / 2.2, v], { slot: 'band_blue', mode: MODE_STRIP, closedU: true });
  b.begin(`${name}Rope`, 'rope', order + 0.005, group, [`${name}Band`, name]);
  loopTube(b, ring(s, B.y1, 0.014, 18), 0.016);
  loopTube(b, ring(s, B.y0, 0.014, 18), 0.016);
  b.begin(`${name}Glyph`, 'decal', order + 0.01, group, [name]);
  decalQuad(b, s.at(Math.PI / 2, G.y), s.radial, G.size, G.size, 'diamond_glyph', { lift: 0.007 });
  decalQuad(b, s.at(-Math.PI / 2, G.y), mul(s.radial, -1), G.size, G.size, 'diamond_glyph', { lift: 0.007 });
}
