// Stage 14a (vehicles): the modelled canoe, built from the kit like the
// buildings (11g–11h). One shared model: the canoe on the move, the one
// waiting at its Dock's pier, and the Dock's own canoe (dock.ts builds it in
// with canoeInto at the same spot) are the same parts.
//
// Reference: Elliott's v5 boat picture (art/raw/v5/boat.png) and the v7
// canoe_top decal (a dugout seen from above, blue-patterned gunwales, rope
// lashings and turquoise beads at the tips).
//
// Units are grid steps. +z is the bow (the heading), x across (up × front),
// y up; y = 0 is the water line, the origin the middle of the hull.
//
// Sized from the Kin, as the door rule sizes the buildings: CANOE_SEATS Kin
// sit in a row, each with 0.7 of a Kin's height of room along the hull; the
// gunwale is SEAT_RIM above each seat so a sitter's hips and legs are inside
// the hull (the view draws the sitters with their depth at the seat, so the
// hull's near side really hides them), with short decked ends (canoe_top)
// and carved prow and stern posts.

import { CANOE_SEATS } from '../../../sim/entities';
import {
  GeoBuilder, MODE_DECAL, add, box, card, gemKnob, lerp3, mul, norm, offsetBuild, patch, rng, ropeWrap, strip, sub, tube, type V3,
} from '../kit';
import { type BuildingModel, DOOR_H, partsOf, topOf } from '../building';

/** A Kin's height in steps (the door rule's unit). */
const KIN = DOOR_H;

/** The canoe's sizes (steps), all from the Kin. */
export const CANOE = (() => {
  const seatGap = 0.7 * KIN; // room along the hull per sitter
  const deck = 0.36; // each decked end (bow and stern), past the last seat
  const length = CANOE_SEATS * seatGap + 2 * deck;
  return {
    seats: CANOE_SEATS,
    seatGap,
    deck,
    length,
    /** Outer width at the gunwale, amidships (a sitter's shoulders with a hand's room either side). */
    beam: 0.44 * KIN + 0.18,
    /** The gunwale's top above the water amidships; the keel's depth below it. */
    rim: 0.13,
    keel: -0.1,
    /** The hull's wall thickness. */
    wall: 0.035,
    /** The thwarts' (seats') top above the water; the sitter's hips are here. */
    seatY: 0.015,
    /** The ends sweep up this far at the tips. */
    rise: 0.09,
    /** The prow and stern posts' tops above the water. */
    postTop: 0.38,
  } as const;
})();

/** How far below the gunwale a sitter's hips are (steps). */
export const SEAT_RIM = CANOE.rim - CANOE.seatY;

/** The paddle's sizes (steps): a grip at the origin, the shaft down -y to the blade. */
export const PADDLE = { length: 0.62 * KIN + 0.12, shaftR: 0.014, bladeW: 0.1, bladeL: 0.2 } as const;

/** Seat k's centre on the thwart (seat 0 at the bow, as boarding order fills them). */
export function canoeSeatPoint(k: number): V3 {
  const C = CANOE;
  const z = C.length / 2 - C.deck - C.seatGap * (k + 0.5);
  return [0, C.seatY, z];
}

/** The hull: half-width, gunwale height and depth at u (0 the stern tip .. 1 the bow tip). */
function hullAt(u: number): { half: number; top: number; depth: number; z: number } {
  const C = CANOE;
  const s = Math.sin(Math.PI * Math.min(1, Math.max(0, u)));
  // Full width over most of the length, drawn in quickly at the ends (a dugout's lines).
  const half = (C.beam / 2) * Math.pow(s, 0.42);
  const top = C.rim + C.rise * Math.pow(Math.abs(2 * u - 1), 4);
  const depth = (top - C.keel) * Math.pow(s, 0.3);
  return { half, top, depth, z: -C.length / 2 + C.length * u };
}

/** A point on the hull's outside: u along (0 stern .. 1 bow), th round the bottom (0 starboard gunwale .. π port), inset `t`. */
function hullPoint(u: number, th: number, t = 0): V3 {
  const h = hullAt(u);
  const half = Math.max(0, h.half - t), dep = Math.max(0, h.depth - t);
  return [Math.cos(th) * half, h.top - Math.sin(th) * dep, h.z];
}

export interface CanoeBuild {
  /** Part names (for the Dock's hideable list). */
  parts: string[];
  seats: V3[];
  bow: V3;
  stern: V3;
}

/**
 * Builds the canoe's parts into `b` (its own parts, kind 'canoe'), moved by
 * `offset`. `order` is the assembly order its parts get (a Dock's canoe comes
 * late). `on` is what the hull rests on ('ground': the water).
 */
export function canoeInto(b: GeoBuilder, seed: number, offset: V3 = [0, 0, 0], o: { order?: number; prefix?: string } = {}): CanoeBuild {
  const r = rng(seed * 7919 + 1409);
  const C = CANOE;
  const P = o.prefix ?? 'canoe';
  const ord = o.order ?? 0.5;
  const names: string[] = [];
  const begin = (name: string, on: string[], mesh: 'solid' | 'feathers' | 'cloth' = 'solid', d = 0) => {
    const n = `${P}${name}`;
    names.push(n);
    b.begin(n, 'canoe', Math.min(1, ord + d), 10, on.map((x) => (x === 'ground' ? x : `${P}${x}`)), mesh);
  };
  const ue = C.deck / C.length; // where the decks end (u)
  offsetBuild(b, offset, () => {
    // --- The hull's outside: bark above, wet wood from just over the water line down
    begin('Hull', ['ground']);
    const thWet = 0.42; // below this angle from each gunwale... (th in [thWet, π - thWet] is wet)
    patch(b, 16, 3, (u, v) => hullPoint(u, v * thWet), 'bark');
    patch(b, 16, 3, (u, v) => hullPoint(u, Math.PI - thWet + v * thWet), 'bark');
    patch(b, 16, 5, (u, v) => hullPoint(u, thWet + v * (Math.PI - 2 * thWet)), 'wet_wood');
    // --- The inside between the decks (the hollowed log), and the gunwale lip joining in and out
    begin('Inside', ['Hull', 'Rim'], 'solid', 0.01);
    const ui = (v: number) => ue - 0.01 + v * (1 - 2 * ue + 0.02);
    patch(b, 4, 14, (u, v) => hullPoint(ui(v), u * Math.PI, C.wall), 'wet_wood', { swapUV: true });
    begin('Rim', ['Hull', 'Inside'], 'solid', 0.02);
    for (const side of [0, Math.PI]) {
      patch(b, 14, 1, (u, v) => {
        const uu = ui(u);
        const out = hullPoint(uu, side), inn = hullPoint(uu, side, C.wall);
        return lerp3(out, inn, side === 0 ? v : 1 - v);
      }, 'bark', { double: true });
    }
    // --- The decked ends: canoe_top's tips (its diamond and first planks), laid over the gunwales
    for (const end of [1, 0]) {
      begin(end ? 'DeckBow' : 'DeckStern', ['Hull', 'Rim'], 'solid', 0.03);
      // The decal's tip (v 0 at the bow's image top; the stern takes the bottom tip, turned round).
      // The decal's canoe fills about 0.7 of its width; the tip region is 0.2 of its length.
      const vSpan = 0.2;
      const deckPt = (u: number, v: number, lift: number): V3 => {
        const uu = end ? 1 - v * (ue + 0.012) : v * (ue + 0.012);
        const h = hullAt(uu);
        return [(u - 0.5) * 2 * h.half * 1.02, h.top + lift, h.z];
      };
      // An opaque plank deck under it (the decal's clear texels round the tip show this).
      patch(b, 2, 6, (u, v) => deckPt(u, v, 0.001), 'planks', { flip: !end });
      b.surface(4, 6, (u, v) => deckPt(u, v, 0.005), (u, v) => {
        const h = hullAt(end ? 1 - v * (ue + 0.012) : v * (ue + 0.012));
        const iu = 0.5 + ((u - 0.5) * 2 * h.half * 1.02 / C.beam) * 0.7;
        return end ? [iu, v * vSpan] : [1 - iu, 1 - v * vSpan];
      }, { slot: 'canoe_top', mode: MODE_DECAL, flip: !end });
    }
    // --- Thwarts (seats) across the hull, lashed to the gunwale with rope
    for (let k = 0; k < C.seats; k++) {
      const sp = canoeSeatPoint(k);
      const u = (sp[2] + C.length / 2) / C.length;
      const h = hullAt(u);
      // The inside's half width at the seat's height.
      const yIn = (y: number) => {
        // th where the inner surface reaches height y: top - sin(th) * (depth - wall) = y.
        const s = Math.min(1, Math.max(0, (h.top - y) / Math.max(1e-6, h.depth - C.wall)));
        return Math.cos(Math.asin(s)) * (h.half - C.wall);
      };
      const hw = yIn(C.seatY - 0.02);
      begin(`Thwart${k}`, ['Inside'], 'solid', 0.04 + k * 0.002);
      box(b, [-hw - 0.004, C.seatY - 0.03, sp[2] - 0.055], [hw + 0.004, C.seatY, sp[2] + 0.055], 'planks', { open: [] });
      // Rope lashings round the gunwale beside every other seat (as on canoe_top).
      if (k % 2 === 0) {
        begin(`Lash${k}`, ['Rim', 'Hull'], 'solid', 0.06);
        for (const s of [-1, 1]) ropeWrap(b, [s * (h.half - C.wall / 2), h.top - 0.005, sp[2]], [0, 0, 1], C.wall * 0.95, 0.07);
      }
    }
    // --- The tribe stripe along both sides, just under the gunwale (band_blue takes the tribe colour)
    begin('Stripe', ['Hull'], 'solid', 0.07);
    for (const side of [0, Math.PI]) {
      const pts: V3[] = [];
      const acr: V3[] = [];
      const N = 18;
      for (let i = 0; i <= N; i++) {
        const u = 0.06 + (0.88 * i) / N;
        const th = side === 0 ? 0.2 : Math.PI - 0.2;
        const p = hullPoint(u, th);
        const n = norm([Math.cos(th), -Math.sin(th) * 0.3, 0]);
        pts.push(add(p, mul(n, 0.006)));
        acr.push(norm(sub(hullPoint(u, side === 0 ? 0.08 : Math.PI - 0.08), hullPoint(u, side === 0 ? 0.32 : Math.PI - 0.32))));
      }
      strip(b, pts, (i) => acr[i]!, 0.05);
    }
    // --- Carved posts at the bow and stern: a stem rising out of the tip, a rope collar and a turquoise bead
    const posts: { name: string; z: number; dir: number }[] = [{ name: 'Prow', z: C.length / 2, dir: 1 }, { name: 'Sternpost', z: -C.length / 2, dir: -1 }];
    const tips: V3[] = [];
    for (const p of posts) {
      begin(p.name, ['Hull', p.dir > 0 ? 'DeckBow' : 'DeckStern'], 'solid', 0.08);
      const base: V3 = [0, C.rim + C.rise - 0.05, p.z - p.dir * 0.1];
      const mid: V3 = [0, C.rim + C.rise + 0.08, p.z - p.dir * 0.01];
      const tip: V3 = [0, C.postTop, p.z + p.dir * 0.03];
      tube(b, base, mid, 0.04, 0.032, { slot: 'bark', seg: 8, caps: true });
      tube(b, mid, tip, 0.032, 0.022, { slot: 'bark', seg: 8, caps: true });
      ropeWrap(b, lerp3(base, mid, 0.55), sub(mid, base), 0.046, 0.05);
      gemKnob(b, add(tip, [0, 0.012, 0]), 0.03);
      tips.push(tip);
    }
    // --- Feathers at the prow, hanging from the bead (they sway)
    begin('Feathers', ['Prow'], 'feathers', 0.09);
    const slots = ['feather_blue', 'feather_teal', 'feather_cream'] as const;
    const t = tips[0]!;
    for (let k = 0; k < 3; k++) {
      const a = (k - 1) * 0.55;
      const down = norm([Math.sin(a) * 0.55, -1, 0.35]);
      card(b, [t[0] + Math.sin(a) * 0.012, t[1] - 0.01, t[2] + 0.005], down, [Math.cos(a), 0, 0.2], 0.17 + 0.02 * (k % 2) + 0.01 * r(), 0.055, slots[k]!);
    }
    // One feather at the stern too.
    begin('SternFeather', ['Sternpost'], 'feathers', 0.095);
    const s = tips[1]!;
    card(b, [s[0], s[1] - 0.01, s[2] - 0.005], norm([0.2, -1, -0.35]), [1, 0, 0], 0.15, 0.05, 'feather_teal');
  });
  const seats: V3[] = [];
  for (let k = 0; k < C.seats; k++) seats.push(add(canoeSeatPoint(k), offset));
  return { parts: names, seats, bow: add([0, C.rim, C.length / 2], offset), stern: add([0, C.rim, -C.length / 2], offset) };
}

/** The canoe on its own (the vehicle's model). Footprint [beam, length]; anchors.extra: seat0..seatN, bow, stern. */
export function buildCanoe(seed: number): BuildingModel {
  const b = new GeoBuilder();
  const c = canoeInto(b, seed, [0, 0, 0], { order: 0.5 });
  const parts = partsOf(b.parts);
  const top = topOf(parts);
  const extra: Record<string, V3> = { bow: c.bow, stern: c.stern };
  c.seats.forEach((s, k) => { extra[`seat${k}`] = s; });
  return {
    solid: b.geometry('solid'), feathers: b.geometry('feathers'), cloth: b.geometry('cloth'), parts,
    anchors: { lanterns: [], windows: [], smoke: [], fire: [], top, extra },
    // The footprint is the hull's bounds plus the lashings', posts' and feathers' overhang.
    size: { eaves: CANOE.beam, height: top, footprint: [CANOE.beam + 0.04, CANOE.length + 0.26] },
  };
}

/** A paddle: the grip at the origin, the shaft down -y, the blade at the end (facing ±x). */
export function buildPaddle(_seed: number): BuildingModel {
  const b = new GeoBuilder();
  const P = PADDLE;
  b.begin('paddleShaft', 'paddle', 0.5, 10, ['ground']);
  tube(b, [0, 0, 0], [0, -P.length + P.bladeL * 0.6, 0], P.shaftR, P.shaftR, { slot: 'bark', seg: 6, caps: true });
  // The T-grip.
  tube(b, [-0.035, 0, 0], [0.035, 0, 0], P.shaftR * 1.1, P.shaftR * 1.1, { slot: 'bark', seg: 6, caps: true });
  b.begin('paddleBlade', 'paddle', 0.5, 10, ['paddleShaft']);
  const y0 = -P.length + P.bladeL, y1 = -P.length;
  // A leaf-shaped blade, a little thick (both faces and the edge).
  const halfW = (v: number) => (P.bladeW / 2) * Math.sin(Math.PI * Math.min(1, 0.15 + v * 0.95)) ** 0.6;
  const at = (u: number, v: number, s: number): V3 => [0.007 * s * (1 - Math.abs(2 * u - 1)), y0 + (y1 - y0) * v, (u - 0.5) * 2 * halfW(v)];
  patch(b, 4, 6, (u, v) => at(u, v, 1), 'wet_wood');
  patch(b, 4, 6, (u, v) => at(u, v, -1), 'wet_wood', { flip: true });
  // A blue tip band on the blade (the tribe's colour).
  b.begin('paddleBand', 'paddle', 0.5, 10, ['paddleBlade']);
  strip(b, [[0.009, y0 - 0.01, -halfW(0.05)], [0.009, y0 - 0.01, halfW(0.05)]], () => [0, 1, 0], 0.025);
  strip(b, [[-0.009, y0 - 0.01, -halfW(0.05)], [-0.009, y0 - 0.01, halfW(0.05)]], () => [0, 1, 0], 0.025);
  const parts = partsOf(b.parts);
  return {
    solid: b.geometry('solid'), feathers: b.geometry('feathers'), cloth: b.geometry('cloth'), parts,
    anchors: { lanterns: [], windows: [], smoke: [], fire: [], top: 0.02 },
    size: { eaves: 0.1, height: P.length, footprint: [0.1, 0.1] },
  };
}
