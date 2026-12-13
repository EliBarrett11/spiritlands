// Stage 11g (M): the Modelled Lodge, built from the kit (kit.ts) at exact
// sizes in grid steps. Everything is sized from the door: the opening is
// one Kin tall (KIN_HEIGHT_MILLI) and 0.36 wide, and sits on the line from
// the footprint centre to the sim's door node (buildings.ts doorPoint: one
// step past the footprint's front row, offset 0 across; here (0, 0, 2)).
//
// The reference is Elliott's v6 sheet art/raw/v6/lodge_4v.png: a round log
// hut on footing stones, a blue patterned band, a cream banner in the door,
// glowing windows, a layered thatch dome with a blue band, a feather crown
// with a turquoise gem and bone tusks to the front, and a lantern on a bent
// arm at the front right.
//
// API (docs/notes/stage-11g-contract.md, "M's model API"): buildLodge(seed).

import * as THREE from 'three';
import { KIN_HEIGHT_MILLI } from '../../sim/entities';
import { BUILDING_TYPES, buildingTypeOf, doorPoint } from '../../sim/buildings';
import {
  GeoBuilder, band, bentArm, beam, clothQuad, decalQuad, featherFan, lathe, post, range, ringOfLogs, rng, stoneRing,
  thatchSkirt, tube, type PartInfo, type V3,
} from './kit';
import type { BuildingAnchors, BuildingModel } from './building';

/** One Kin's height in steps: the door's height. */
export const KIN_H = KIN_HEIGHT_MILLI / 1000;

/** The Lodge's sizes (steps). The door rule is fixed; the rest was tuned against the painting. */
export const LODGE = {
  stones: { radius: 0.8, count: 14, size: 0.15 },
  walls: { radius: 0.75, height: 0.68, count: 24, logRadius: 0.095 },
  wallBand: { y: 0.2, width: 0.085 },
  door: { height: KIN_H, width: 0.36, postR: 0.05, lintelR: 0.042 },
  /**
   * 11g(G): the door stands forward in a small porch (posts `z` from the
   * centre, under the eave) and the lowest skirt lifts over it in a notch,
   * so the lintel and banner show from the game's steep default camera.
   */
  porch: { z: 0.96, notchHalf: 0.3, notchEase: 0.3, notchLift: 0.22 },
  windows: { y: 0.4, size: 0.24 },
  roof: { eaveR: 1.0, eaveY: 0.66, peakY: 1.4, peakR: 0.15, layerOut: 0.055, rag: 0.03, ragFront: 0.012, fringe: 0.04 },
  roofBand: { width: 0.2 },
  crown: { ringR: 0.2, y0: 1.33, y1: 1.45, feathers: 10, innerFeathers: 4, featherLen: 0.44, featherW: 0.11, spread: 0.72 },
  lantern: { angleDeg: 40, h: 0.27, r: 0.075 },
} as const;

/** The footprint, from the sim (read only). */
const LODGE_TYPE = BUILDING_TYPES[buildingTypeOf('lodge')]!;
/** The door node relative to the footprint centre (steps; +z is the front). */
export const DOOR_NODE: V3 = (() => {
  // doorPoint for facing 0 (+i): the front is +i, so depth runs along i; our +z is that direction.
  const [di, dj] = doorPoint(0, 0, buildingTypeOf('lodge'), 0);
  return [-dj, 0, di];
})();

export interface LodgePart {
  name: string;
  order: number;
  kind: string;
  min: [number, number, number];
  max: [number, number, number];
  /** Parts it rests on (names, or 'ground'): touching one of them is enough (tests). */
  on: string[];
  /** Which geometry it is in. */
  mesh: 'solid' | 'feathers' | 'cloth';
}

/** 11h(F): a BuildingModel (building.ts) whose anchors always have the Lodge's fields. */
export interface LodgeModel extends BuildingModel {
  solid: THREE.BufferGeometry;
  feathers: THREE.BufferGeometry;
  cloth: THREE.BufferGeometry;
  parts: LodgePart[];
  anchors: BuildingAnchors & {
    /** The door opening's centre on the ground (front face of the posts). */
    door: [number, number, number];
    /** The opening's top (the lintel's underside). */
    doorTop: number;
    /** The lantern body's centre (the light pool's source). */
    lantern: [number, number, number];
    /** The sim's door node (steps from the footprint centre). */
    doorNode: [number, number, number];
    /** The opening's width (between the posts). */
    doorWidth: number;
    /** The highest feather tip. */
    featherTop: number;
    /** Window centres (they glow from dusk). */
    windows: [number, number, number][];
  };
  size: { eaves: number; height: number; footprint: [number, number] };
}

/** The roof's base profile: radius at height y (a dome from the eaves to the peak). */
export function roofProfile(y: number): number {
  const R = LODGE.roof;
  const t = Math.min(1, Math.max(0, (y - R.eaveY) / (R.peakY - R.eaveY)));
  return R.peakR + (R.eaveR - R.peakR) * Math.pow(1 - Math.pow(t, 1.7), 0.72);
}

/** Roof skirts: lower edge and top heights (as a share of eave .. peak) and their outward offset. */
const SKIRTS = [
  { t0: 0, t1: 0.46 },
  { t0: 0.36, t1: 0.78 },
  { t0: 0.68, t1: 1 },
];

export function buildLodge(seed: number): LodgeModel {
  const r = rng(seed * 7919 + 17);
  const b = new GeoBuilder();
  const L = LODGE;
  const ty = (t: number) => L.roof.eaveY + (L.roof.peakY - L.roof.eaveY) * t;

  // --- Footing
  // --- Door frame geometry (the gap in the wall)
  const D = L.door;
  const postX = D.width / 2 + D.postR;
  const wallR = L.walls.radius;
  // The stones leave the doorway free: they run round from the left post to the right one.
  const stoneGap = Math.asin((D.width / 2 + L.stones.size * 0.55) / L.stones.radius);
  stoneRing(b, r, { radius: L.stones.radius, count: L.stones.count, size: L.stones.size, order0: 0, order1: 0.1, group: 1, a0: stoneGap, a1: Math.PI * 2 - stoneGap });
  const stoneNames = b.parts.filter((p) => p.kind === 'stone').map((p) => p.name);

  const wallZ = Math.sqrt(wallR * wallR - postX * postX);
  const postZ = Math.max(wallZ, L.porch.z); // 11g(G): forward, in the porch
  const inGap = (x: number, z: number) => z > 0 && Math.abs(x) < postX + L.walls.logRadius * 1.1;

  // --- Walls
  const logs = ringOfLogs(b, r, {
    radius: wallR, height: L.walls.height, count: L.walls.count, logRadius: L.walls.logRadius, gap: inGap,
    order0: 0.12, order1: 0.42, group: 2, on: ['ground', ...stoneNames], jitter: 0.015, lean: 0.012, y0: 0.0,
  });
  const logNames = b.parts.filter((p) => p.kind === 'log').map((p) => p.name);
  const wallTop = Math.min(...logs.map((l) => l.top));
  // Inside: a dark liner (seen through the door).
  b.begin('inside', 'inside', 0.43, 2, logNames);
  tube(b, [0, 0, 0], [0, L.walls.height, 0], wallR - L.walls.logRadius * 0.6, wallR - L.walls.logRadius * 0.6, { slot: 'dark', seg: 24 });

  // --- The wall band (blue, tribe coloured), round the logs, open at the door
  const gapA = Math.asin((postX + D.postR) / (wallR + L.walls.logRadius));
  b.begin('wallBand', 'band', 0.45, 3, logNames);
  const bandR = wallR + L.walls.logRadius * 0.97;
  band(b, {
    rBottom: bandR, rTop: bandR, yBottom: L.wallBand.y - L.wallBand.width / 2, yTop: L.wallBand.y + L.wallBand.width / 2,
    a0: gapA, a1: Math.PI * 2 - gapA, seg: 64,
  });

  // --- Door: two posts, a lintel with rope ties, a threshold
  b.begin('doorPostL', 'post', 0.47, 4, ['ground', ...stoneNames]);
  const postTop = D.height + D.lintelR * 2 + 0.03;
  post(b, [-postX, 0, postZ], [-postX, postTop, postZ], D.postR, { ropes: [0.32] });
  b.begin('doorPostR', 'post', 0.48, 4, ['ground', ...stoneNames]);
  post(b, [postX, 0, postZ], [postX, postTop, postZ], D.postR, { ropes: [0.32] });
  b.begin('lintel', 'beam', 0.5, 4, ['doorPostL', 'doorPostR']);
  const lintelZ = postZ + D.postR * 0.3;
  const lintelHalf = postX + D.postR + 0.07;
  beam(b, [-lintelHalf, D.height + D.lintelR, lintelZ], [lintelHalf, D.height + D.lintelR, lintelZ], D.lintelR, { ropeEnds: 0.07 });
  // 11g(G): the porch's side rails, from the post tops back to the wall.
  if (postZ > wallZ + 0.02) {
    const yr = D.height + D.lintelR * 2.2;
    for (const sx of [-1, 1]) {
      b.begin(sx < 0 ? 'porchRailL' : 'porchRailR', 'beam', 0.5, 4, [sx < 0 ? 'doorPostL' : 'doorPostR', 'inside']);
      beam(b, [sx * postX, yr, postZ], [sx * postX, yr, wallZ - L.walls.logRadius * 0.9], D.lintelR * 0.8, {});
    }
  }

  // --- The banner in the door (cloth, sways from its top edge)
  b.begin('banner', 'cloth', 0.52, 14, ['lintel'], 'cloth');
  // Hung on the lintel's front, a little below its middle.
  const bannerTop: V3 = [0, D.height + D.lintelR * 0.25, lintelZ + D.lintelR * 0.62];
  clothQuad(b, bannerTop, [0, 0, 1], 0.3, 0.42, 'banner_door');

  // --- Windows: one each side and one at the back
  const windows: [number, number, number][] = [];
  const winAngles = [Math.PI / 2, Math.PI, -Math.PI / 2];
  winAngles.forEach((a, k) => {
    b.begin(`window${k}`, 'window', 0.53 + k * 0.01, 5, logNames);
    const n: V3 = [Math.sin(a), 0, Math.cos(a)];
    const rr = wallR + L.walls.logRadius * 0.92;
    const c: V3 = [n[0] * rr, L.windows.y, n[2] * rr];
    decalQuad(b, c, n, L.windows.size, L.windows.size, 'window', { lift: 0.008, bend: rr });
    windows.push([n[0] * (rr + 0.01), L.windows.y, n[2] * (rr + 0.01)]);
  });

  // --- Roof: three overlapping thatch skirts
  let minEdgeFront = Infinity;
  SKIRTS.forEach((s, k) => {
    const out = k * L.roof.layerOut;
    const yEdge = ty(s.t0), yTop = ty(s.t1);
    b.begin(`skirt${k}`, 'skirt', 0.6 + k * 0.1, 6 + k, k === 0 ? [...logNames, 'lintel'] : [`skirt${k - 1}`]);
    const prevOut = (k - 1) * L.roof.layerOut;
    const res = thatchSkirt(b, r, {
      profile: roofProfile, yEdge, yTop, out, segments: 56 - k * 8, rows: 6,
      rag: L.roof.rag, ragFront: k === 0 ? L.roof.ragFront : L.roof.rag, fringe: L.roof.fringe * (k === 0 ? 1 : 0.85),
      // The underside meets the wall top (skirt 0) or the skirt below, just inside its surface.
      innerR: () => (k === 0 ? wallR - L.walls.logRadius * 1.6 : roofProfile(yEdge) + prevOut - 0.012),
      innerY: () => (k === 0 ? wallTop - 0.025 : yEdge + 0.008),
      topClose: k === SKIRTS.length - 1,
      notch: k === 0 ? { half: L.porch.notchHalf, lift: L.porch.notchLift, ease: L.porch.notchEase } : undefined, // 11g(G)
    });
    if (k === 0) minEdgeFront = res.minEdgeFront;
    // The blue band round the middle skirt (on its visible part).
    if (k === 1) {
      b.begin('roofBand', 'band', 0.75, 9, ['skirt1']);
      const yb = yEdge + 0.03, yt = yb + L.roofBand.width * 0.72;
      band(b, {
        rBottom: roofProfile(yb) + out + 0.012, yBottom: yb, rTop: roofProfile(yt) + out + 0.012, yTop: yt, seg: 64, rows: 3,
        radiusAt: (y) => roofProfile(y) + out + 0.012,
      });
    }
  });

  // --- Crown: a rope ring round the peak, the crown band (gem, tusks) to the front, feathers from inside
  const C = L.crown;
  b.begin('crownRing', 'crown', 0.86, 10, ['skirt2']);
  const ringR = C.ringR;
  tube(b, [0, C.y0, 0], [0, C.y1, 0], ringR, ringR * 0.96, { slot: 'rope', seg: 20, caps: true });
  b.begin('crownBand', 'crown', 0.88, 10, ['crownRing', 'skirt2']);
  const topOut = 2 * L.roof.layerOut;
  band(b, {
    rTop: ringR + 0.012, yTop: C.y1 + 0.02, rBottom: ringR + 0.012, yBottom: C.y1 - 0.26,
    a0: -1.15, a1: 1.15, seg: 20, rows: 6, slot: 'crown_band', mode: 2,
    radiusAt: (y) => Math.max(ringR + 0.012, roofProfile(Math.max(y, L.roof.eaveY)) + topOut + 0.014),
  });
  const feathers = featherFan(b, r, {
    centre: [0, C.y0 - 0.03, 0], rootRadius: ringR * 0.8, count: C.feathers, length: C.featherLen, width: C.featherW,
    spread: C.spread, order0: 0.9, order1: 0.96, group: 11, on: ['crownRing', 'skirt2'], frontAngle: 0,
  });
  // A few more standing up from the middle, so the crown is a full burst (as painted), not a ring.
  const inner = featherFan(b, r, {
    centre: [0, C.y0, 0], rootRadius: 0.04, count: C.innerFeathers, length: C.featherLen * 0.92, width: C.featherW,
    spread: C.spread * 0.4, order0: 0.955, order1: 0.965, group: 11, on: ['crownRing'], frontAngle: Math.PI / 4, prefix: 'featherIn', slotOffset: 1,
  });
  const featherTop = Math.max(...feathers.tips.map((t) => t[1]), ...inner.tips.map((t) => t[1]));

  // --- Lantern: a 3-segment bent arm from the front right of the roof, the lantern hanging from its end
  const la = (L.lantern.angleDeg * Math.PI) / 180;
  const radial: V3 = [Math.sin(la), 0, Math.cos(la)];
  const y0 = ty(0.42);
  const r0 = roofProfile(y0) + 0.0; // rooted just inside the first skirt's surface
  const p0: V3 = [radial[0] * (r0 - 0.04), y0, radial[2] * (r0 - 0.04)];
  const p1: V3 = [radial[0] * (r0 + 0.12), y0 + 0.1, radial[2] * (r0 + 0.12)];
  const p2: V3 = [radial[0] * (r0 + 0.3), y0 + 0.1, radial[2] * (r0 + 0.3)];
  const p3: V3 = [radial[0] * (r0 + 0.4), y0 + 0.0, radial[2] * (r0 + 0.4)];
  b.begin('lanternArm', 'arm', 0.97, 13, ['skirt0', 'skirt1']);
  bentArm(b, [p0, p1, p2, p3], 0.03, { taper: 0.7 });
  b.begin('lantern', 'lantern', 1, 12, ['lanternArm']);
  const lh = L.lantern.h, lr = L.lantern.r;
  // Hangs from the arm tip: a short cord, then the body (lathe with the lantern decal wrapped from the front).
  const cordTop: V3 = [p3[0], p3[1] - 0.015, p3[2]];
  const bodyTop: V3 = [p3[0], p3[1] - 0.06, p3[2]];
  tube(b, cordTop, bodyTop, 0.008, 0.008, { slot: 'rope', seg: 5 });
  const lantern: V3 = [bodyTop[0], bodyTop[1] - lh * 0.45, bodyTop[2]];
  const prof: [number, number][] = [
    [0.012, 0], [lr * 0.45, -lh * 0.08], [lr * 0.85, -lh * 0.2], [lr, -lh * 0.42], [lr * 0.9, -lh * 0.62],
    [lr * 0.5, -lh * 0.78], [lr * 0.22, -lh * 0.9], [0.01, -lh],
  ];
  lathe(b, bodyTop, prof, 12, 'lantern', { planar: { w: lr * 2.6, top: 0.012, h: lh * 1.45 } });

  // --- Geometries, parts, anchors
  const parts: LodgePart[] = b.parts.map((p: PartInfo) => ({
    name: p.name, order: p.order, kind: p.kind, min: [...p.min] as V3, max: [...p.max] as V3, on: p.on, mesh: p.mesh,
  }));
  let eaves = 0, height = 0;
  for (const p of parts) {
    if (p.kind === 'skirt') eaves = Math.max(eaves, p.max[0] - p.min[0], p.max[2] - p.min[2]);
    height = Math.max(height, p.max[1]);
  }
  void minEdgeFront;
  void range;
  return {
    solid: b.geometry('solid'),
    feathers: b.geometry('feathers'),
    cloth: b.geometry('cloth'),
    parts,
    anchors: {
      door: [0, 0, postZ + D.postR],
      doorTop: D.height,
      lantern,
      doorNode: DOOR_NODE,
      doorWidth: (postX - D.postR) * 2,
      featherTop,
      windows,
      // 11h(F): the generic BuildingModel anchors.
      lanterns: [lantern],
      smoke: [[0, LODGE.roof.peakY + 0.04, 0]], // 11g(G): the smoke hole under the crown (the game's smoke)
      fire: [],
      top: featherTop,
    },
    size: { eaves, height, footprint: [LODGE_TYPE.width, LODGE_TYPE.depth] },
  };
}
