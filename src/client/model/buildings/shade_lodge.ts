// Stage 11h (B2): the Shade Lodge (4×3), a cloth tent on four poles, built
// from the kit. Reference: Elliott's v6 sheet art/raw/v6/shade_lodge_4v.png:
// four log poles on footing stones with turquoise ball caps and rope wraps,
// a royal-blue cloth tent box whose walls and pyramid roof sag between the
// poles, gold-patterned trim at the hem and eaves and down the hips, a front
// entrance with the flaps tied back and a warm glow inside, a rope crown with
// a feather burst at the peak, smoke from the roof, and a tusk-and-feather
// charm on the back wall.
//
// Sized from the door: the opening is DOOR_H (0.6) tall and 0.5 wide, at the
// sim's door node x = -0.5 (an even width: the footprint centre is half a
// step right of the anchor node). The tent is centred at x = TENT_X = -0.25
// so the door sits only a quarter step left of the tent's middle (see
// docs/notes/stage-11h-b2.md).

import {
  GeoBuilder, add, beam, box, card, featherFan, gem, lathe, mul, norm, patch, post, decalQuad, rng, range, ropeWrap, stone, strip, tube,
  type V3,
} from '../kit';
import { type BuildingModel, DOOR_H, doorNodeOf, footprintOf, partsOf, topOf } from '../building';

/** The tent's centre on x (the door node is at -0.5). */
export const TENT_X = -0.25;

/** Sizes in steps (tuned against the painting from the default camera). */
export const SHADE = {
  /** Half width (x) and half depth (z) between the pole centres. */
  hw: 1.0, hd: 0.78,
  /** The wall top at the poles, and how far it sags between them. */
  eave: 0.86, eaveSag: 0.06,
  /** Inward sag of the walls at mid height, outward flare at the hem. */
  sagIn: 0.05, flare: 0.035,
  pole: { r: 0.075, h: 1.08, capR: 0.085, stone: 0.17 },
  roof: { apex: 1.74, over: 0.05, sag: 0.11 },
  door: { w: 0.5, h: DOOR_H, lintelR: 0.034 },
  band: { w: 0.09 },
  crown: { ringR: 0.095, ringH: 0.09, feathers: 9, len: 0.36, w: 0.1, spread: 0.78 },
  vent: { r: 0.06, h: 0.1, u: 0.5, v: 0.62 },
};

type Wall = { name: string; a: [number, number]; b: [number, number]; n: V3 };

export function buildShadeLodge(seed: number): BuildingModel {
  const r = rng(seed * 7919 + 401);
  const b = new GeoBuilder();
  const S = SHADE;
  const { hw, hd } = S;
  const X = (x: number) => x + TENT_X;
  const doorNode = doorNodeOf('shade_lodge');
  const doorX = doorNode[0];

  // Walls, from outside seen left to right; outward normals.
  const walls: Wall[] = [
    { name: 'Front', a: [-hw, hd], b: [hw, hd], n: [0, 0, 1] },
    { name: 'Right', a: [hw, hd], b: [hw, -hd], n: [1, 0, 0] },
    { name: 'Back', a: [hw, -hd], b: [-hw, -hd], n: [0, 0, -1] },
    { name: 'Left', a: [-hw, -hd], b: [-hw, hd], n: [-1, 0, 0] },
  ];
  /** The wall top's height at u (sags between the poles). */
  const topAt = (u: number) => S.eave - S.eaveSag * Math.sin(Math.PI * u);
  /** A point on a wall's cloth at u (0..1 along) and height y. The front sags less (the door frame holds it). */
  const wallAt = (w: Wall, u: number, y: number): V3 => {
    const s = Math.sin(Math.PI * u);
    const k = w.name === 'Front' ? 0.35 : 1;
    const t = Math.max(0, Math.min(1, y / topAt(u)));
    const off = (-S.sagIn * k * Math.sin(Math.PI * t) + S.flare * Math.pow(1 - t, 3)) * s;
    const x = w.a[0] + (w.b[0] - w.a[0]) * u, z = w.a[1] + (w.b[1] - w.a[1]) * u;
    return [X(x + w.n[0] * off), y, z + w.n[2] * off];
  };

  // --- Footing stones and the four poles
  const corners: [number, number][] = [[-hw, hd], [hw, hd], [hw, -hd], [-hw, -hd]];
  const cornerNames = ['FL', 'FR', 'BR', 'BL'];
  corners.forEach(([x, z], k) => {
    b.begin(`footing${cornerNames[k]}`, 'stone', 0.02 + k * 0.02, 1, ['ground']);
    stone(b, r, [X(x), 0, z], S.pole.stone * range(r, 0.95, 1.08));
  });
  const poleTop: V3[] = [];
  corners.forEach(([x, z], k) => {
    b.begin(`pole${cornerNames[k]}`, 'post', 0.12 + k * 0.025, 2, ['ground', `footing${cornerNames[k]}`]);
    const h = S.pole.h + range(r, -0.015, 0.015);
    const top: V3 = [X(x) + range(r, -0.01, 0.01), h, z + range(r, -0.01, 0.01)];
    post(b, [X(x), 0, z], top, S.pole.r, { ropes: [0.2, 0.27, 0.8] });
    poleTop.push(top);
  });

  // --- The floor and the dark inside (seen through the door)
  b.begin('floor', 'floor', 0.2, 3, ['ground']);
  box(b, [X(-hw + 0.12), 0, -hd + 0.12], [X(hw - 0.12), 0.015, hd - 0.12], 'planks');
  b.begin('inside', 'inside', 0.22, 3, ['ground', 'floor']);
  const inset = 0.1, iy = S.eave - S.eaveSag - 0.01;
  // Back, left and right liners and a ceiling just under the wall top.
  patch(b, 1, 1, (u, v) => [X(hw - inset - u * 2 * (hw - inset)), v * iy, -hd + inset], 'dark');
  patch(b, 1, 1, (u, v) => [X(-hw + inset), v * iy, -hd + inset + u * 2 * (hd - inset)], 'dark');
  patch(b, 1, 1, (u, v) => [X(hw - inset), v * iy, hd - inset - u * 2 * (hd - inset)], 'dark');
  patch(b, 1, 1, (u, v) => [X(-hw + inset + u * 2 * (hw - inset)), iy, -hd + inset + v * 2 * (hd - inset)], 'dark');

  // --- The cloth walls (the front one round the door opening)
  const dw = S.door.w;
  const front = walls[0]!;
  const uOf = (x: number) => (x - X(-hw)) / (2 * hw);
  const uL = uOf(doorX - dw / 2), uR = uOf(doorX + dw / 2);
  const wallSway = (_u: number, v: number) => 0.25 * (1 - v);
  walls.forEach((w, k) => {
    b.begin(`wall${w.name}`, 'wall', 0.26 + k * 0.035, 4, [`pole${cornerNames[k]}`, `pole${cornerNames[(k + 1) % 4]}`], 'cloth');
    const piece = (u0: number, u1: number, y0: (u: number) => number) =>
      patch(b, Math.max(2, Math.round((u1 - u0) * 12)), 5, (u, v) => {
        const uu = u0 + (u1 - u0) * u;
        const ya = y0(uu), yb = topAt(uu);
        return wallAt(w, uu, ya + (yb - ya) * v);
      }, 'cloth_blue', { sway: wallSway });
    if (w === front) {
      piece(0, uL, () => 0);
      piece(uR, 1, () => 0);
      piece(uL, uR, () => S.door.h);
    } else piece(0, 1, () => 0);
  });
  // The door's sides and top (the cloth's thickness, dark inside), so the opening reads as a hole.
  const zAt = (x: number, y: number) => wallAt(front, uOf(x), y)[2];
  b.begin('doorFrame', 'inside', 0.4, 3, ['wallFront', 'floor']);
  for (const side of [-1, 1]) {
    const x = doorX + (side * dw) / 2;
    patch(b, 1, 3, (u, v) => [x, v * S.door.h, zAt(x, v * S.door.h) - u * 0.08], 'dark', { flip: side > 0 });
  }
  patch(b, 1, 2, (u, v) => { const x = doorX - dw / 2 + u * dw; return [x, S.door.h, zAt(x, S.door.h) - v * 0.08]; }, 'dark');

  // --- Trim bands (band_blue, tribe coloured) at the hem and under the eaves of every wall
  b.begin('bandHem', 'band', 0.42, 5, walls.map((w) => `wall${w.name}`));
  for (const w of walls) {
    const segs: [number, number][] = w === front ? [[0, uL], [uR, 1]] : [[0, 1]];
    for (const [u0, u1] of segs) {
      const n = 10, pts: V3[] = [];
      for (let i = 0; i <= n; i++) {
        const u = u0 + ((u1 - u0) * i) / n;
        pts.push(add(wallAt(w, u, 0.075), mul(w.n, 0.008)));
      }
      strip(b, pts, () => [0, 1, 0], S.band.w);
    }
  }
  b.begin('bandEave', 'band', 0.44, 5, walls.map((w) => `wall${w.name}`));
  for (const w of walls) {
    const n = 12, pts: V3[] = [];
    for (let i = 0; i <= n; i++) {
      const u = 0.04 + (0.92 * i) / n;
      pts.push(add(wallAt(w, u, topAt(u) - S.band.w * 0.55), mul(w.n, 0.008)));
    }
    strip(b, pts, () => [0, 1, 0], S.band.w);
  }

  // --- The door: a lintel pole across the top, the flaps tied back to each side
  const zDoor = zAt(doorX, S.door.h);
  b.begin('lintel', 'beam', 0.46, 6, ['wallFront']);
  const lr = S.door.lintelR;
  const lintelHalf = dw / 2 + 0.1;
  beam(b, [doorX - lintelHalf, S.door.h + lr, zDoor + 0.012], [doorX + lintelHalf, S.door.h + lr, zDoor + 0.012], lr);
  b.begin('lintelRopes', 'rope', 0.47, 6, ['lintel']);
  for (const s of [-1, 1]) ropeWrap(b, [doorX + s * (lintelHalf - 0.05), S.door.h + lr, zDoor + 0.012], [1, 0, 0], lr * 1.3, 0.05);
  const tieY = 0.3;
  const ties: V3[] = [];
  for (const side of [-1, 1]) {
    // A flap: its top runs from the door's edge halfway in; gathered to a tie at the side, flaring below it.
    b.begin(side < 0 ? 'flapL' : 'flapR', 'flap', 0.5 + (side + 1) * 0.01, 7, ['lintel'], 'cloth');
    const xe = doorX + (side * dw) / 2;
    const inner = (y: number) => {
      if (y >= tieY) { const t = (y - tieY) / (S.door.h - tieY); return 0.03 + 0.2 * t * t; }
      const t = (tieY - y) / tieY; return 0.03 + 0.06 * Math.sqrt(t);
    };
    patch(b, 3, 8, (u, v) => {
      const y = S.door.h + lr * 0.8 - v * (S.door.h + lr * 0.8 - 0.015);
      const xo = xe + side * 0.06, xi = xe - side * inner(y);
      const x = xo + (xi - xo) * u;
      const bulge = 0.018 * Math.sin(Math.PI * u) + 0.01;
      return [x, y, zAt(x, Math.min(y, S.door.h)) + 0.012 + bulge];
    }, 'cloth_blue', { flip: side > 0, double: true, sway: (_u, v) => 0.6 * v });
    ties.push([xe - side * 0.03, tieY, zAt(xe, tieY) + 0.03]);
  }
  ties.forEach((t, k) => {
    b.begin(k === 0 ? 'tieL' : 'tieR', 'rope', 0.53 + k * 0.005, 6, [k === 0 ? 'flapL' : 'flapR']);
    ropeWrap(b, t, [0.15, 1, 0], 0.042, 0.05);
    b.begin(k === 0 ? 'tieFeatherL' : 'tieFeatherR', 'feather', 0.54 + k * 0.005, 11, [k === 0 ? 'tieL' : 'tieR'], 'feathers');
    card(b, add(t, [0, -0.02, 0.03]), [0, -1, 0.08], [0, 0, 1], 0.2, 0.07, k === 0 ? 'feather_cream' : 'feather_teal');
  });

  // --- The dim glow inside: a small lantern on the floor at the back, seen through the door
  b.begin('innerLantern', 'lantern', 0.55, 12, ['floor']);
  const ilh = 0.16, ilr = 0.05;
  const ilBase: V3 = [doorX + 0.17, 0.015 + ilh, -hd + 0.3];
  lathe(b, ilBase, [[0.012, 0], [ilr * 0.6, -ilh * 0.12], [ilr, -ilh * 0.42], [ilr * 0.85, -ilh * 0.75], [ilr * 0.6, -ilh], [0.01, -ilh]], 10, 'lantern', { planar: { w: ilr * 2.6, top: 0.01, h: ilh * 1.3 } });
  const innerLantern: V3 = [ilBase[0], ilBase[1] - ilh * 0.45, ilBase[2]];

  // --- The charm on the back wall: the tusk band (crown_band) with feathers hanging below
  const back = walls[2]!;
  const charmC = add(wallAt(back, 0.5, 0.58), mul(back.n, 0.012));
  b.begin('charm', 'charm', 0.57, 8, ['wallBack']);
  decalQuad(b, charmC, back.n, 0.5, 0.3, 'crown_band', { lift: 0.004, double: true });
  for (let k = 0; k < 3; k++) {
    b.begin(`charmFeather${k}`, 'feather', 0.58 + k * 0.005, 11, ['charm'], 'feathers');
    const x = (k - 1) * 0.13;
    const top = add(charmC, [-x, -0.07 - (k === 1 ? 0.03 : 0), 0]);
    card(b, add(top, mul(back.n, 0.006)), [0, -1, 0], back.n, 0.24 + (k === 1 ? 0.05 : 0), 0.08, k === 1 ? 'feather_teal' : 'feather_blue');
  }

  // --- The roof: four sagging cloth faces from the eaves to the apex
  const R = S.roof;
  const apex: V3 = [X(0), R.apex, 0];
  const eaveCorner = (k: number): V3 => {
    const [x, z] = corners[k]!;
    const d = norm([x, 0, z]);
    return [X(x + d[0] * R.over), S.eave + 0.015, z + d[2] * R.over];
  };
  const roofAt = (k: number, u: number, v: number): V3 => {
    const A = eaveCorner(k), B = eaveCorner((k + 1) % 4);
    const e: V3 = [A[0] + (B[0] - A[0]) * u, A[1] - S.eaveSag * Math.sin(Math.PI * u), A[2] + (B[2] - A[2]) * u];
    const p: V3 = [e[0] + (apex[0] - e[0]) * v, e[1] + (apex[1] - e[1]) * v, e[2] + (apex[2] - e[2]) * v];
    const s = Math.sin(Math.PI * u) * Math.sin(Math.PI * Math.min(1, v * 1.1));
    return [p[0], p[1] - R.sag * s, p[2]];
  };
  walls.forEach((w, k) => {
    b.begin(`roof${w.name}`, 'roof', 0.6 + k * 0.04, 9, [`pole${cornerNames[k]}`, `pole${cornerNames[(k + 1) % 4]}`, `wall${w.name}`], 'cloth');
    patch(b, 10, 8, (u, v) => roofAt(k, u, v), 'cloth_blue', { flip: true, sway: (u, v) => 0.35 * (1 - v) * Math.sin(Math.PI * u) });
  });
  // Gold rope cords down the four hips (the painting's gold trims; a blue band vanished on the blue cloth).
  b.begin('hipRopes', 'rope', 0.77, 9, walls.map((w) => `roof${w.name}`));
  for (let k = 0; k < 4; k++) {
    const A = eaveCorner(k);
    tube(b, add(A, [0, 0.006, 0]), [apex[0], R.apex - 0.04, apex[2]], 0.022, 0.018, { slot: 'rope', seg: 6, caps: true });
  }
  // And a cord along the eaves, where the roof meets the walls.
  b.begin('eaveRopes', 'rope', 0.78, 9, walls.map((w) => `roof${w.name}`));
  for (let k = 0; k < 4; k++) {
    const n = 8;
    for (let i = 0; i < n; i++) tube(b, roofAt(k, i / n, 0), roofAt(k, (i + 1) / n, 0), 0.02, 0.02, { slot: 'rope', seg: 6, caps: true });
  }
  // --- The smoke vent on the back slope (the smoke effect rises from it)
  const V = S.vent;
  const ventBase = roofAt(2, V.u, V.v);
  b.begin('vent', 'vent', 0.8, 10, ['roofBack']);
  const ventTop: V3 = [ventBase[0], ventBase[1] + V.h, ventBase[2]];
  tube(b, [ventBase[0], ventBase[1] - 0.05, ventBase[2]], ventTop, V.r, V.r * 0.9, { slot: 'bark', seg: 8 });
  tube(b, [ventTop[0], ventTop[1] - 0.004, ventTop[2]], [ventTop[0], ventTop[1] - 0.06, ventTop[2]], V.r * 0.8, V.r * 0.8, { slot: 'dark', seg: 8 });
  ropeWrap(b, [ventBase[0], ventBase[1] + V.h * 0.55, ventBase[2]], [0, 1, 0], V.r * 1.15, 0.035);

  // --- The crown: a rope ring at the apex, a gem at its front, a feather burst
  const C = S.crown;
  b.begin('crownRing', 'crown', 0.84, 10, walls.map((w) => `roof${w.name}`));
  tube(b, [apex[0], R.apex - 0.06, 0], [apex[0], R.apex + C.ringH - 0.04, 0], C.ringR, C.ringR * 0.92, { slot: 'rope', seg: 14, caps: true });
  b.begin('crownGem', 'crown', 0.86, 10, ['crownRing']);
  gem(b, [apex[0], R.apex + C.ringH * 0.4 - 0.04, C.ringR + 0.012], 0.04);
  // Turquoise caps on the poles.
  poleTop.forEach((t, k) => {
    b.begin(`cap${cornerNames[k]}`, 'cap', 0.88 + k * 0.01, 10, [`pole${cornerNames[k]}`]);
    gem(b, [t[0], t[1] + S.pole.capR * 0.6, t[2]], S.pole.capR, { squash: 0.9 });
  });
  const fan = featherFan(b, r, {
    centre: [apex[0], R.apex - 0.03, 0], rootRadius: C.ringR * 0.7, count: C.feathers, length: C.len, width: C.w, spread: C.spread,
    order0: 0.92, order1: 0.98, group: 11, on: ['crownRing'], frontAngle: 0.2,
  });
  const inner = featherFan(b, r, {
    centre: [apex[0], R.apex, 0], rootRadius: 0.03, count: 3, length: C.len * 0.95, width: C.w, spread: C.spread * 0.3,
    order0: 0.985, order1: 1, group: 11, on: ['crownRing'], frontAngle: 0.5, prefix: 'featherIn', slotOffset: 1,
  });

  const parts = partsOf(b.parts);
  const top = topOf(parts);
  void fan; void inner;
  return {
    solid: b.geometry('solid'),
    feathers: b.geometry('feathers'),
    cloth: b.geometry('cloth'),
    parts,
    anchors: {
      door: [doorX, 0, zAt(doorX, 0)],
      doorTop: S.door.h,
      doorNode,
      doorWidth: dw,
      lanterns: [innerLantern],
      windows: [],
      smoke: [[ventTop[0], ventTop[1], ventTop[2]]],
      fire: [],
      top,
      extra: { vent: ventTop, charm: charmC },
    },
    size: { eaves: 2 * (hw + R.over), height: top, footprint: footprintOf('shade_lodge') },
  };
}
