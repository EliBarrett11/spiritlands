// Building types (stage 5e): every building the Build tool can place, with
// its footprint, cost, health and what it trains, in one table.
//
// A footprint is `width` grid points across the front by `depth` points deep
// (each point stands for one cell of ground round it). The door is one point
// outside the front, in the middle (the point at offset 0 across). A
// footprint's offsets run from -floor((size - 1) / 2) to ceil((size - 1) / 2),
// so the hut's 3 x 3 is centred on its grid point and even sizes reach one
// further on the positive side. The front faces along the building's facing
// (FACING_DIRS), so a 4 x 2 lodge turned a quarter turn is 2 x 4 on the grid.

import {
  ROLE_EMBER, ROLE_SHADE, ROLE_SPEAR, ROLE_TRUTH,
} from './entities';

export const BT_HUT = 0;
export const BT_SPEAR = 1;
export const BT_EMBER = 2;
export const BT_TRUTH = 3;
export const BT_SHADE = 4;
export const BT_TOWER = 5;
/** Stage 9b: the Campfire (dancing for mana, resting to heal), the Dock and the Balloon Lodge (coming soon). */
export const BT_CAMPFIRE = 6;
export const BT_DOCK = 7;
export const BT_BALLOON = 8;

export interface BuildingType {
  /** The name PlaceBuilding uses ('lodge' for the hut, as before). */
  name: string;
  /** Points across the front and deep. */
  width: number;
  depth: number;
  /** Wood to build it. */
  cost: number;
  /** Health (stored now; nothing damages buildings yet). */
  hp: number;
  /** Role it trains (ROLE_*), or -1. */
  trains: number;
  /**
   * Training one unit: wood and ticks (and one Kin). Stage 14a: training
   * costs no wood (0 for every type; the field is kept), only the time and the Kin.
   */
  trainWood: number;
  trainTicks: number;
  /** Kin it houses when finished. */
  housing: number;
}

/** Ticks per second (TICK_RATE in state.ts, which imports this file; a test checks they match). */
export const TICKS_PER_SECOND = 10;
const S = TICKS_PER_SECOND;

export const BUILDING_TYPES: readonly BuildingType[] = [
  { name: 'lodge', width: 3, depth: 3, cost: 5, hp: 300, trains: -1, trainWood: 0, trainTicks: 0, housing: 5 },
  { name: 'spear_lodge', width: 4, depth: 2, cost: 8, hp: 400, trains: ROLE_SPEAR, trainWood: 0, trainTicks: 12 * S, housing: 0 },
  { name: 'ember_lodge', width: 3, depth: 3, cost: 10, hp: 400, trains: ROLE_EMBER, trainWood: 0, trainTicks: 16 * S, housing: 0 },
  { name: 'truth_lodge', width: 3, depth: 3, cost: 10, hp: 400, trains: ROLE_TRUTH, trainWood: 0, trainTicks: 16 * S, housing: 0 },
  { name: 'shade_lodge', width: 4, depth: 3, cost: 8, hp: 400, trains: ROLE_SHADE, trainWood: 0, trainTicks: 12 * S, housing: 0 },
  { name: 'tower', width: 2, depth: 2, cost: 4, hp: 250, trains: -1, trainWood: 0, trainTicks: 0, housing: 0 },
  { name: 'campfire', width: 2, depth: 2, cost: 3, hp: 150, trains: -1, trainWood: 0, trainTicks: 0, housing: 0 },
  { name: 'dock', width: 3, depth: 3, cost: 8, hp: 300, trains: -1, trainWood: 0, trainTicks: 0, housing: 0 },
  { name: 'balloon_lodge', width: 4, depth: 2, cost: 10, hp: 350, trains: -1, trainWood: 0, trainTicks: 0, housing: 0 },
];

/**
 * Stage 9b: buildings that are drawn and placeable only in a match made with
 * `comingSoon` (none since stage 11b, which made the Dock and Balloon Lodge
 * work; the list and the option stay for later stages). Was:
 * `comingSoon` (the client's ?debug=stages). They do nothing yet.
 */
export const COMING_SOON: readonly number[] = [];

export function isComingSoon(btype: number): boolean {
  return COMING_SOON.includes(btype);
}

// --- The Campfire (stage 9b)
/** Each tribe may have one Campfire (a site counts). */
export const CAMPFIRE_MAX = 1;
/** Kin dancing round one Campfire at most, each on its own spot in the ring round it. */
export const CAMPFIRE_SPOTS = 8;
/** Mana each dancing Kin brings, in hundredths of mana a second (0.2 a second; a praying Kin brings 30). */
export const CAMPFIRE_MANA_PER_DANCER = 20;
/** Own units resting (idle or dancing) within this many cells of a finished Campfire heal... */
export const CAMPFIRE_HEAL_RANGE = 3;
/** ...this much health a second, never above their full health... */
export const CAMPFIRE_HEAL_PER_SECOND = 2;
/** ...given all at once every this many ticks (on ticks that are a multiple of it). */
export const CAMPFIRE_HEAL_TICKS = S;

/** Most units one lodge can have queued (the one in training included). */
export const TRAIN_QUEUE_MAX = 5;

/** The type index for a PlaceBuilding name, or -1. */
export function buildingTypeOf(name: unknown): number {
  if (typeof name !== 'string') return -1;
  for (let k = 0; k < BUILDING_TYPES.length; k++) if (BUILDING_TYPES[k]!.name === name) return k;
  return -1;
}

/** The lowest offset of a footprint side of `size` points (the highest is lo + size - 1). */
export function sideLo(size: number): number {
  return -((size - 1) >> 1);
}

/** Grid step (di, dj) of each facing: 0 = +i, 1 = +j, 2 = -i, 3 = -j. */
export const FACING_DIRS: readonly (readonly [number, number])[] = [[1, 0], [0, 1], [-1, 0], [0, -1]];

/** Grid point (i, j) of footprint offset (a across, b deep toward the door) for a facing. */
export function footprintPoint(i: number, j: number, facing: number, a: number, b: number): [number, number] {
  const [di, dj] = FACING_DIRS[facing]!;
  const [pi, pj] = FACING_DIRS[(facing + 1) & 3]!;
  return [i + a * pi + b * di, j + a * pj + b * dj];
}

/**
 * The footprint of a building of type `btype` anchored at (face, i, j) and
 * facing `facing`, as unique nodes (deepest row first, then across), or null
 * if it doesn't fit on the face. `ring` > 0 widens it by that many points on
 * every side (the ring round it is the widened set minus the footprint).
 */
export function footprintGrid(
  topo: { uniqueOf: Int32Array | number[] }, n: number, face: number, i: number, j: number, btype: number, facing: number,
  ring = 0,
): number[] | null {
  const t = BUILDING_TYPES[btype];
  if (!t || face < 0 || face > 5 || facing < 0 || facing > 3) return null;
  const a0 = sideLo(t.width) - ring, a1 = sideLo(t.width) + t.width - 1 + ring;
  const b0 = sideLo(t.depth) - ring, b1 = sideLo(t.depth) + t.depth - 1 + ring;
  const out: number[] = [];
  for (let b = b0; b <= b1; b++) {
    for (let a = a0; a <= a1; a++) {
      const [gi, gj] = footprintPoint(i, j, facing, a, b);
      if (gi < 0 || gj < 0 || gi > n - 1 || gj > n - 1) {
        if (ring) continue; // the ring may run off the face; the footprint may not
        return null;
      }
      out.push(topo.uniqueOf[(face * n + gj) * n + gi]!);
    }
  }
  return out;
}

/** The door's grid point: one past the front, at offset 0 across. */
export function doorPoint(i: number, j: number, btype: number, facing: number): [number, number] {
  const t = BUILDING_TYPES[btype]!;
  return footprintPoint(i, j, facing, 0, sideLo(t.depth) + t.depth);
}
