// Buildings: placement rules, construction sites, living, breeding,
// training and being wrecked by sculpting.
//
// Every building (the hut, the four unit lodges, the Lookout Tower; see
// buildings.ts) is a Lodge entity of some type. Its footprint is a block of
// grid points on one cube face, turned to its facing, with one door point
// outside the front. Construction goes level -> haul -> build. A finished hut
// houses Kin and breeds new ones when at least 2 are inside; a finished unit
// lodge trains its unit from a Kin and wood (stage 5e; stage 10: from a line
// of Kin queuing at its door, trainline.ts).
//
// Stage 10, levelling by jumps: while a site is being levelled (LODGE_LEVEL)
// its footprint is a plot of open ground (not blocked), and up to
// MAX_BUILDERS builders walk onto it. Each goes to the footprint point
// furthest from the target height that no other builder has claimed (ties:
// the nearest to it, then the first in footprint order), jumps
// (KIN_LEVELLING, LEVEL_JUMP_TICKS), and on landing moves that point one
// height step toward the target ('levelJump' event). A flat spot needs no
// jumps: the site starts at hauling. Once every point is level the footprint
// becomes solid and hauling (or building) starts.
//
// Stage 10, walkways: a building's footprint keeps one clear grid point all
// round it from every other building's footprint (the Campfire and the Spirit
// Circle included), so units can walk between them (SPOT_WALKWAY).

import { idiv } from './fixed';
import {
  BT_BALLOON, BT_CAMPFIRE, BT_DOCK, BT_HUT, BT_TOWER, BUILDING_TYPES, CAMPFIRE_MAX, FACING_DIRS, buildingTypeOf, doorPoint,
  footprintGrid, footprintPoint, isComingSoon, sideLo,
} from './buildings';
import { landMask } from './territory';
import { explored } from './fog';
import { campfireCount, stopDancers } from './campfire';
import { cubePoint, FACES } from './planet';
import { bfs } from './graph';
import { chord2 } from './topology';
import { nodeHeight } from './pathfind';
import {
  type Kin, type Lodge, KIND_CIRCLE, KIND_KIN, ROLE_KIN, KIND_LODGE, KIND_TREE, KIND_WOODPILE,
  addEntity, kinOf, nodeCoords, removeEntity,
} from './entities';
import {
  type Tribe, type World, KIN_HOME, KIN_LEVELLING, KIN_TOWER, JOB_BUILD, JOB_GATHER, JOB_HOME, JOB_NONE, JOB_TOWER, JOB_TRAIN, KIN_DEAD,
  KIN_ABOARD, KIN_DYING, KIN_THROWN, KIN_WADING, TASK_LEVEL,
  assignBuilder, exitLodge, goHome, goIdleUnit, releaseBuilder, requestPath, spawnKinAt, startAutoGather, wantedGatherers,
} from './kin';
import { burnLodge, exitTower, fleeNow } from './combat';
import { hasWoodRoom } from './woodpiles';
import type { PlayerId } from './commands';
import { circleFootprint, evictUnits, free, inPrayerRing, landPart, pathCrosses, refreshBlocked, wouldSeal } from './solid';
import { disbandLine, updateTraining } from './trainline';
import { updateVehicleYard } from './vehicles';

export { LINE_MAX, lineSpots, orderQueueTrain, orderTrain, waitingForWood } from './trainline';
import { GROUND_PLAIN } from './spells';

/** The hut's footprint half-width in grid steps: 1 means 3 x 3 points. */
export const LODGE_HALF = 1;
/** Wood the hut costs to build (every type's cost is in BUILDING_TYPES). */
export const LODGE_COST = BUILDING_TYPES[BT_HUT]!.cost;
/** Most height difference across a footprint where a lodge can be placed. */
export const LODGE_MAX_SLOPE = 12;
/** Ground under a lodge moved further than this (height units) by sculpting wrecks it. */
export const WRECK_DELTA = 6;
/** Ticks a wrecked lodge burns before it collapses (sculpted away or burnt down in a raid; about 4 s). */
export const WRECK_TICKS = 40;
/** Most builders on one site. */
export const MAX_BUILDERS = 4;
/**
 * Stage 10: ticks one levelling jump takes, from leaving the ground to landing
 * (when the point under it moves LEVEL_STEP toward the target). About the
 * client's kin_jump sheet.
 */
export const LEVEL_JUMP_TICKS = 7;
/** Height units one landing moves a footprint point toward the target (the old per-step levelling amount). */
export const LEVEL_STEP = 1;
/** Builder-ticks of work to finish a lodge (4 builders: 6 seconds). */
export const BUILD_WORK = 240;
/** Kin a finished hut houses. */
export const LODGE_CAPACITY = BUILDING_TYPES[BT_HUT]!.housing;
/** Ticks between births in a lodge (40 seconds). */
export const BREED_TICKS = 400;
/** Kin that must be inside for a lodge to breed. */
export const BREED_MIN = 2;
/** Most Kin a tribe can have. */
export const POPULATION_CAP = 200;
/**
 * Kin the Spirit Circle shelters, counted as housing. This lets the starting
 * 10 Kin breed from the start; lodges add room beyond it.
 */
export const CIRCLE_HOUSING = 10;
/** Share of the tribe (per cent) that the tribe wants gathering wood. */
export const GATHER_PERCENT = 40;

export const LODGE_LEVEL = 0;
export const LODGE_HAUL = 1;
export const LODGE_BUILD = 2;

export const LODGE_TYPE = 'lodge';

export const SPOT_OK = 0;
export const SPOT_EDGE = 1;
export const SPOT_WATER = 2;
export const SPOT_STEEP = 3;
export const SPOT_BLOCKED = 4;
/** The footprint would cover a door or the prayer ring, or there is no free door for it. */
export const SPOT_DOOR = 5;
/** The building would wall off land (a pocket of ground, or someone's door). */
export const SPOT_SEALS = 6;
/** Stage 9: mire, lava, or cooled lava not yet levelled. */
export const SPOT_GROUND = 7;
/** Stage 9b: a Dock must touch the shore, with its pier (the door point, one past its front) over water. */
export const SPOT_SHORE = 8;
/**
 * Stage 10: no walkway: the footprint would come within one point of another
 * building's footprint (or the Spirit Circle's). One clear point must be left
 * all round (trees may stand on it).
 */
export const SPOT_WALKWAY = 9;
/** Stage 14a: some footprint point is outside the tribe's land ("Outside your land: build a Lookout Tower here first"). */
export const SPOT_TERRITORY = 10;
/** Stage 14a: some footprint point is in another tribe's land (enemyLandAt names it). */
export const SPOT_ENEMY_LAND = 11;
/** Stage 14a: a Lookout Tower or Campfire on ground the tribe hasn't explored. */
export const SPOT_UNEXPLORED = 12;
/** Stage 14a: a Dock where the shore is too steep. */
export const SPOT_CLIFF = 13;

/**
 * Stage 14a: how far under the sea (height units, one step each) the front
 * row of a Dock's footprint may stand, on posts. The pier point, one further
 * out, must still be water with room for a canoe (pierNode).
 */
export const DOCK_SHALLOW = 1;

function h(w: World, u: number): number {
  return nodeHeight(w.graph, w.heights, u);
}

/**
 * The footprint nodes of a building of type `btype` (default: the hut)
 * anchored at a grid point and facing `facing`, or null if it doesn't fit on the face.
 */
export function footprintAt(w: World, face: number, i: number, j: number, btype = BT_HUT, facing = 0): number[] | null {
  return footprintGrid(w.graph.topo, w.graph.n, face, i, j, btype, facing);
}

export function footprintOf(w: World, l: Lodge): number[] {
  return footprintAt(w, l.face, l.gi, l.gj, l.btype, l.facing)!;
}

/** Wood a building of this lodge's type costs. */
export function costOf(l: Lodge): number {
  return BUILDING_TYPES[l.btype]!.cost;
}

/** Nodes that buildings occupy (lodges, sites, the circle, wood piles). */
function blockedNodes(w: World): Set<number> {
  const out = new Set<number>();
  for (const e of w.entities.list) {
    if (e.dead) continue;
    if (e.kind === KIND_LODGE) for (const u of footprintOf(w, e)) out.add(u);
    else if (e.kind === KIND_WOODPILE) out.add(e.node);
  }
  for (let u = 0; u < w.blocked.length; u++) if (w.blocked[u]) out.add(u);
  return out;
}

/**
 * Stage 14a: what the placement rules look at, gathered once so a run of
 * checks (the ghost's snapping, the AI's search) doesn't gather it per spot.
 * Valid only until the state changes.
 */
export interface SpotContext {
  /** Nodes under buildings, sites, wood piles, the circles (w.blocked). */
  blocked: Set<number>;
  /** Nodes with a standing tree. */
  trees: Set<number>;
  /** Every building's door. */
  doors: Set<number>;
  /** Every building's and site's footprint, and the Spirit Circles' (the walkway rule). */
  walls: Set<number>;
  /** The tribes' land (territory.ts landMask). */
  land: Uint8Array;
}

export function spotContext(w: World): SpotContext {
  const trees = new Set<number>();
  const doors = new Set<number>();
  const walls = new Set<number>();
  for (const e of w.entities.list) {
    if (e.dead) continue;
    if (e.kind === KIND_TREE) trees.add(e.node);
    else if (e.kind === KIND_LODGE) {
      doors.add(e.door);
      for (const u of footprintOf(w, e)) walls.add(u);
    } else if (e.kind === KIND_CIRCLE) for (const u of circleFootprint(w, e.node)) walls.add(u);
  }
  return { blocked: blockedNodes(w), trees, doors, walls, land: landMask(w) };
}

/** One footprint or walkway point that breaks a placement rule, and which (SPOT_*). */
export interface SpotProblem { node: number; reason: number }

/**
 * Stage 14a: whether footprint index `k` (footprintAt order: deepest row
 * first) is in the front row of a Dock, the row that may stand on posts in
 * shallow water.
 */
export function dockFrontRow(btype: number, k: number): boolean {
  if (btype !== BT_DOCK) return false;
  const t = BUILDING_TYPES[btype]!;
  return k >= (t.depth - 1) * t.width;
}

/** Whether footprint point `k` at height `hu` stands on posts (a Dock's front row in the water). */
function onPosts(btype: number, k: number, hu: number): boolean {
  return hu <= 0 && dockFrontRow(btype, k);
}

/**
 * The placement rules (see checkLodgeSpot). With `out` null it returns the
 * first rule broken (SPOT_OK if none); with `out` it checks every rule and
 * adds each point that breaks one, returning the first reason all the same.
 * Every rule broken adds at least one point, so `out` stays empty exactly
 * when the spot is fine.
 */
function spotRules(
  w: World, ctx: SpotContext | null, face: number, i: number, j: number, facing: number, btype: number, tribe: number,
  out: SpotProblem[] | null,
): number {
  const isInt = (v: unknown) => typeof v === 'number' && (v | 0) === v;
  if (!isInt(face) || !isInt(i) || !isInt(j) || !BUILDING_TYPES[btype]) return SPOT_EDGE;
  const f = validFacing(facing) ? facing : 0;
  const nodes = footprintAt(w, face, i, j, btype, f);
  if (!nodes) {
    if (out) for (const u of onFaceFootprint(w, face, i, j, btype, f)) out.push({ node: u, reason: SPOT_EDGE });
    return SPOT_EDGE;
  }
  let first = SPOT_OK;
  const fail = (reason: number, us: Iterable<number>): boolean => {
    if (first === SPOT_OK) first = reason;
    if (!out) return true;
    for (const u of us) out.push({ node: u, reason });
    return false;
  };
  const c = ctx ?? spotContext(w);
  // Stage 14a: land. No building on another tribe's land; a tower or a
  // Campfire anywhere explored, anything else only on the tribe's own land.
  if (isInt(tribe) && tribe >= 0 && tribe < 8) {
    const own = 1 << tribe;
    const enemy = nodes.filter((u) => (c.land[u]! & ~own) !== 0);
    if (enemy.length > 0 && fail(SPOT_ENEMY_LAND, enemy)) return first;
    if (btype === BT_TOWER || btype === BT_CAMPFIRE) {
      const dark = nodes.filter((u) => !explored(w, tribe, u));
      if (dark.length > 0 && fail(SPOT_UNEXPLORED, dark)) return first;
    } else {
      const outside = nodes.filter((u) => (c.land[u]! & own) === 0 && (c.land[u]! & ~own) === 0);
      if (outside.length > 0 && fail(SPOT_TERRITORY, outside)) return first;
    }
  }
  // Water: none, but a Dock's front row may stand on posts in shallow water.
  const wet: number[] = [];
  let lo = Infinity, hi = -Infinity;
  for (let k = 0; k < nodes.length; k++) {
    const hu = h(w, nodes[k]!);
    if (hu <= 0 && !(onPosts(btype, k, hu) && hu >= -DOCK_SHALLOW)) wet.push(nodes[k]!);
    // (The slope is of the ground the builders level: not a Dock's posts.)
    if (onPosts(btype, k, hu)) continue;
    if (hu < lo) lo = hu;
    if (hu > hi) hi = hu;
  }
  if (wet.length > 0 && fail(SPOT_WATER, wet)) return first;
  if (hi - lo > LODGE_MAX_SLOPE) {
    const ends = nodes.filter((u, k) => (h(w, u) === hi || h(w, u) === lo) && !onPosts(btype, k, h(w, u)));
    if (fail(btype === BT_DOCK ? SPOT_CLIFF : SPOT_STEEP, ends)) return first;
  }
  // Stage 9b: the Dock's pier reaches out over water from the middle of its front.
  if (btype === BT_DOCK && pierNode(w, face, i, j, f) < 0) {
    const n = w.graph.n;
    const [pi, pj] = doorPoint(i, j, BT_DOCK, f);
    const at = pi >= 0 && pj >= 0 && pi < n && pj < n ? [w.graph.topo.uniqueOf[(face * n + pj) * n + pi]!] : nodes.slice(-BUILDING_TYPES[btype]!.width);
    if (fail(SPOT_SHORE, at)) return first;
  }
  const ground = nodes.filter((u) => w.terrain[u] !== GROUND_PLAIN);
  if (ground.length > 0 && fail(SPOT_GROUND, ground)) return first;
  // (Stage 14a: trees don't stop a Dock: its builders fell them, see createLodge.)
  const inWay = nodes.filter((u) => w.locked[u] || c.blocked.has(u) || (c.trees.has(u) && btype !== BT_DOCK));
  if (inWay.length > 0 && fail(SPOT_BLOCKED, inWay)) return first;
  const onDoor = nodes.filter((u) => c.doors.has(u) || w.tribes.some((t) => inPrayerRing(w, t.homeNode, u)));
  if (onDoor.length > 0 && fail(SPOT_DOOR, onDoor)) return first;
  // Stage 10: a clear walkway all round.
  const ring = footprintGrid(w.graph.topo, w.graph.n, face, i, j, btype, f, 1) ?? [];
  const inside = new Set(nodes);
  const lane = ring.filter((u) => !inside.has(u) && c.walls.has(u));
  if (lane.length > 0 && fail(SPOT_WALKWAY, lane)) return first;
  if (findDoor(w, nodes, face, i, j, f, btype) < 0 && fail(SPOT_DOOR, ring.filter((u) => !inside.has(u)))) return first;
  if (wouldSeal(w, nodes, c.walls) && fail(SPOT_SEALS, nodes)) return first;
  return first;
}

/** The footprint points that are on the face (for a footprint running off it). */
function onFaceFootprint(w: World, face: number, i: number, j: number, btype: number, facing: number): number[] {
  const t = BUILDING_TYPES[btype]!;
  const n = w.graph.n;
  const out: number[] = [];
  if (face < 0 || face > 5) return out;
  for (let b = sideLo(t.depth); b < sideLo(t.depth) + t.depth; b++) {
    for (let a = sideLo(t.width); a < sideLo(t.width) + t.width; a++) {
      const [gi, gj] = footprintPoint(i, j, facing, a, b);
      if (gi >= 0 && gj >= 0 && gi < n && gj < n) out.push(w.graph.topo.uniqueOf[(face * n + gj) * n + gi]!);
    }
  }
  return out;
}

/**
 * Whether a building of type `btype` (default: the hut) can go here (SPOT_OK)
 * or why not (the first rule it breaks). Used by the client's ghost, the sim
 * (PlaceBuilding) and the relay alike. Stage 14a: `tribe` is the placing
 * tribe, for the land rules; below 0 they are skipped (debug scenes, tests).
 * `ctx` (spotContext) may be passed to save gathering it again.
 */
export function checkLodgeSpot(
  w: World, face: number, i: number, j: number, facing: number = 0, btype: number = BT_HUT, tribe: number = -1,
  ctx: SpotContext | null = null,
): number {
  return spotRules(w, ctx, face, i, j, facing, btype, tribe, null);
}

/**
 * Stage 14a: every footprint and walkway-ring point that breaks a placement
 * rule, with the rule (SPOT_*), for the ghost's red cells. Empty exactly
 * when checkLodgeSpot gives SPOT_OK. (A point breaking several rules is listed once per rule.)
 */
export function spotProblems(
  w: World, face: number, i: number, j: number, facing: number, btype: number, tribe: number,
): SpotProblem[] {
  const out: SpotProblem[] = [];
  const first = spotRules(w, null, face, i, j, facing, btype, tribe, out);
  // (Bad arguments: no points to show, but never an empty list for a bad spot.)
  if (first !== SPOT_OK && out.length === 0) {
    const n = w.graph.n;
    const ok = (v: number) => typeof v === 'number' && (v | 0) === v;
    if (ok(face) && ok(i) && ok(j) && face >= 0 && face <= 5 && i >= 0 && j >= 0 && i < n && j < n) {
      out.push({ node: w.graph.topo.uniqueOf[(face * n + j) * n + i]!, reason: first });
    } else out.push({ node: -1, reason: first });
  }
  return out;
}

/**
 * Stage 14a: the tribe (other than `tribe`) whose land a building here would
 * stand on (the lowest such tribe id), or -1, so the client can name it.
 */
export function enemyLandAt(w: World, face: number, i: number, j: number, facing: number, btype: number, tribe: number): number {
  const nodes = footprintAt(w, face, i, j, btype, validFacing(facing) ? facing : 0);
  if (!nodes) return -1;
  const land = landMask(w);
  const own = tribe >= 0 && tribe < 8 ? 1 << tribe : 0;
  let m = 0;
  for (const u of nodes) m |= land[u]! & ~own;
  return m === 0 ? -1 : 31 - Math.clz32(m & -m);
}

/**
 * Stage 14a: per footprint point (footprintAt order), the height steps the
 * builders will move it to level the site (0 where it is level already, and
 * on a Dock's posts); empty if the footprint doesn't fit.
 */
export function levelWork(w: World, face: number, i: number, j: number, facing: number, btype: number): number[] {
  const nodes = footprintAt(w, face, i, j, btype, validFacing(facing) ? facing : 0);
  if (!nodes) return [];
  const hs = nodes.map((u) => h(w, u));
  const target = levelTargetOf(btype, hs);
  return hs.map((hu, k) => (onPosts(btype, k, hu) ? 0 : Math.abs(hu - target)));
}

/** The height a site with these footprint heights is levelled to: the mean of its ground (not a Dock's posts), at least 1. */
function levelTargetOf(btype: number, hs: readonly number[]): number {
  let sum = 0, count = 0;
  hs.forEach((hu, k) => {
    if (onPosts(btype, k, hu)) return;
    sum += hu;
    count++;
  });
  return Math.max(1, count > 0 ? idiv(sum, count) : 1);
}

/** Whether footprint point `k` of a building stands on posts (a Dock's front row placed in the water: never levelled). */
export function isPost(l: Lodge, k: number): boolean {
  return onPosts(l.btype, k, l.ground[k] ?? 1);
}

/**
 * Stage 9b: the Dock's pier point (its door point, one past the middle of the
 * front) if it is water (height 0 or less), else -1 (dry land, or off the face).
 */
export function pierNode(w: World, face: number, i: number, j: number, facing: number): number {
  const n = w.graph.n;
  const [pi, pj] = doorPoint(i, j, BT_DOCK, facing);
  if (pi < 0 || pj < 0 || pi >= n || pj >= n) return -1;
  const u = w.graph.topo.uniqueOf[(face * n + pj) * n + pi]!;
  if (h(w, u) > 0) return -1;
  // Stage 11b: the pier must open onto real water, not a one-cell pit, or a
  // launched canoe has nowhere to go. Count connected water near the pier.
  let water = 0;
  bfs(w.graph, u, PIER_WATER_DEPTH, (v) => {
    if (h(w, v) > 0) return false;
    water++;
    return true;
  });
  return water >= PIER_WATER_MIN ? u : -1;
}

/** Stage 11b: connected water nodes the Dock's pier needs within PIER_WATER_DEPTH steps. */
export const PIER_WATER_MIN = 8;
const PIER_WATER_DEPTH = 4;

/** Whether locked ground, a building or a tree is on any of the footprint nodes. */
function spotBlocked(w: World, nodes: number[], blocked: Set<number>): boolean {
  for (const u of nodes) if (w.locked[u] || blocked.has(u)) return true;
  const set = new Set(nodes);
  for (const e of w.entities.list) {
    if (e.kind === KIND_TREE && !e.dead && set.has(e.node)) return true;
  }
  return false;
}

/** Whether a footprint covers a lodge's door or a circle's prayer ring. */
function coversDoor(w: World, nodes: readonly number[]): boolean {
  const set = new Set(nodes);
  for (const e of w.entities.list) if (e.kind === KIND_LODGE && !e.dead && set.has(e.door)) return true;
  for (const t of w.tribes) for (const u of nodes) if (inPrayerRing(w, t.homeNode, u)) return true;
  return false;
}

/** Sets a node's height on every face it is on, reporting the change like sculpting does. */
function setNodeHeight(w: World, u: number, value: number): void {
  const topo = w.graph.topo;
  for (let k = topo.aliasStart[u]!; k < topo.aliasStart[u + 1]!; k++) {
    const g = topo.aliasList[k]!;
    if (w.heights[g] === value) continue;
    w.heights[g] = value;
    w.lastChanged.push(g);
  }
}

/** The Spirit Circle's fixed facing (its art has only a front view). */
export const CIRCLE_FACING = 0;

export { FACING_DIRS };

/** Whether a command's facing is valid (an integer 0 to 3). */
export function validFacing(f: unknown): f is number {
  return typeof f === 'number' && Number.isInteger(f) && f >= 0 && f <= 3;
}

/**
 * The facing whose door points most toward a target node (the tribe's
 * Spirit Circle): the grid direction with the largest dot product with the
 * way to the target, in integer cube coordinates. Ties go to the lowest facing.
 */
export function facingToward(w: World, face: number, i: number, j: number, target: number): number {
  const n = w.graph.n;
  const p = cubePoint(n, face, i, j);
  const g = w.graph.g0[target]!;
  const tf = Math.floor(g / (n * n));
  const rem = g - tf * n * n;
  const t = cubePoint(n, tf, rem % n, Math.floor(rem / n));
  const d = [t[0] - p[0], t[1] - p[1], t[2] - p[2]];
  const f = FACES[face]!;
  let best = 0, bestDot = -Infinity;
  for (let k = 0; k < 4; k++) {
    const [di, dj] = FACING_DIRS[k]!;
    const dot = (f.u[0] * di + f.v[0] * dj) * d[0]! + (f.u[1] * di + f.v[1] * dj) * d[1]! + (f.u[2] * di + f.v[2] * dj) * d[2]!;
    if (dot > bestDot) { bestDot = dot; best = k; }
  }
  return best;
}

/** The default facing for a lodge at (face, i, j) of a tribe: door toward its circle. */
export function defaultFacing(w: World, tribe: Tribe, face: number, i: number, j: number): number {
  return facingToward(w, face, i, j, tribe.homeNode);
}

/**
 * The door: the free land node just outside the middle of the front, else
 * the first free land node in the ring round the footprint, or -1 if there
 * is none.
 */
function findDoor(w: World, nodes: number[], face: number, i: number, j: number, facing: number, btype: number): number {
  const n = w.graph.n;
  const inside = new Set(nodes);
  const [fi, fj] = doorPoint(i, j, btype, facing);
  // (The Dock's door point is its pier, over water: builders and anyone else
  // use the first free land point of the ring round it instead.)
  if (btype !== BT_DOCK && fi >= 0 && fj >= 0 && fi < n && fj < n) {
    const u = w.graph.topo.uniqueOf[(face * n + fj) * n + fi]!;
    if (!inside.has(u) && free(w, u)) return u;
  }
  for (const u of footprintGrid(w.graph.topo, n, face, i, j, btype, facing, 1) ?? []) {
    if (!inside.has(u) && free(w, u)) return u;
  }
  return -1;
}

/** Creates a building of type `btype` (a construction site, or finished). */
export function createLodge(
  w: World, tribe: Tribe, face: number, i: number, j: number, built: boolean,
  facing: number = defaultFacing(w, tribe, face, i, j), btype: number = BT_HUT,
): Lodge {
  const nodes = footprintAt(w, face, i, j, btype, facing)!;
  const hs = nodes.map((u) => h(w, u));
  // (Stage 14a: a Dock's posts in the water aren't levelled.)
  const target = levelTargetOf(btype, hs);
  // Stage 10: a flat spot needs no levelling: it starts at hauling.
  const flat = hs.every((hu, k) => hu === target || onPosts(btype, k, hu));
  const anchor = w.graph.topo.uniqueOf[(face * w.graph.n + j) * w.graph.n + i]!;
  const [x, y] = nodeCoords(w.graph, anchor, face);
  const type = BUILDING_TYPES[btype]!;
  const door = findDoor(w, nodes, face, i, j, facing, btype);
  const lodge = addEntity<Lodge>(w.entities, {
    kind: KIND_LODGE, face, x, y, node: anchor, dead: 0, tribe: tribe.id, gi: i, gj: j, btype, hp: type.hp,
    queue: 0, trainTimer: 0, trainee: -1,
    built: built ? 1 : 0, phase: flat ? LODGE_HAUL : LODGE_LEVEL, levelTarget: target,
    delivered: built ? type.cost : 0, progress: built ? BUILD_WORK : 0,
    ground: hs, occupants: 0, breedTimer: 0,
    wreck: 0, door: door >= 0 ? door : anchor, workers: 0, facing, fire: 0, fireDmg: 0, garrison: -1,
    line: [],
  });
  // Stage 14a: trees on a Dock's ground are felled; their logs go to the site.
  if (btype === BT_DOCK) {
    const set = new Set(nodes);
    for (const e of w.entities.list) {
      if (e.kind !== KIND_TREE || e.dead || !set.has(e.node)) continue;
      if (!built) lodge.delivered = Math.min(type.cost, lodge.delivered + e.logs);
      removeEntity(w.entities, e);
    }
  }
  if (built) {
    nodes.forEach((u, k) => { if (!onPosts(btype, k, hs[k]!)) setNodeHeight(w, u, target); });
    lodge.ground = hs.map((hu, k) => (onPosts(btype, k, hu) ? hu : target));
  }
  refreshBlocked(w);
  return lodge;
}

export function lodgeById(w: World, id: number): Lodge | null {
  const e = w.entities.byId.get(id);
  return e && e.kind === KIND_LODGE && !e.dead ? e : null;
}

/** Kin a building houses now (finished huts only). */
export function capacityOf(l: Lodge): number {
  return l.built && !l.wreck ? BUILDING_TYPES[l.btype]!.housing : 0;
}

/** Housing for a tribe: the circle's shelter plus every standing finished lodge. */
export function housingOf(w: World, tribe: number): number {
  let total = CIRCLE_HOUSING;
  for (const e of w.entities.list) if (e.kind === KIND_LODGE && e.tribe === tribe) total += capacityOf(e);
  return total;
}

export function populationOf(w: World, tribe: number): number {
  let n = 0;
  for (const e of w.entities.list) if (e.kind === KIND_KIN && e.tribe === tribe && !e.dead && e.role === ROLE_KIN) n++;
  return n;
}

/**
 * Stage 9b: whether a tribe may place a building of this type at all (spot
 * aside): not a Dock or Balloon Lodge unless the match allows the coming-soon
 * buildings, and not a second Campfire (a site counts).
 */
export function buildingAllowed(w: World, tribe: number, btype: number): boolean {
  if (!BUILDING_TYPES[btype]) return false;
  if (isComingSoon(btype) && !w.comingSoon) return false;
  if (btype === BT_CAMPFIRE && campfireCount(w, tribe) >= CAMPFIRE_MAX) return false;
  return true;
}

/** PlaceBuilding: starts a building site if the spot is still valid. Returns whether it was placed. */
export function orderPlace(
  w: World, player: PlayerId, building: unknown, face: unknown, i: unknown, j: unknown, facing?: unknown,
): boolean {
  const btype = buildingTypeOf(building);
  if (btype < 0) return false;
  const tribe = w.tribes.find((t) => t.player === player);
  if (!tribe) return false;
  // Stage 9b: the Dock and Balloon Lodge only with ?debug=stages; one Campfire a tribe.
  if (!buildingAllowed(w, tribe.id, btype)) {
    w.events.push({ type: 'placeFailed', player });
    return false;
  }
  const fi = face as number, ii = i as number, jj = j as number;
  const isInt = (v: unknown) => typeof v === 'number' && (v | 0) === v;
  const f = validFacing(facing) ? facing
    : isInt(fi) && isInt(ii) && isInt(jj) && fi >= 0 && fi <= 5 ? defaultFacing(w, tribe, fi, ii, jj) : 0;
  // (Stage 14a: with the tribe's land rules.)
  if (checkLodgeSpot(w, fi, ii, jj, f, btype, tribe.id) !== SPOT_OK) {
    w.events.push({ type: 'placeFailed', player });
    return false;
  }
  const site = createLodge(w, tribe, fi, ii, jj, false, f, btype);
  makeRoom(w, site);
  w.events.push({ type: 'sitePlaced', lodge: site.id, node: site.node });
  return true;
}

/**
 * A building has just appeared on `l`'s footprint: anyone standing on it
 * steps out (in id order) and anyone whose path crosses it finds a new one.
 */
export function makeRoom(w: World, l: Lodge): void {
  const nodes = new Set(footprintOf(w, l));
  evictUnits(w, (k) => k.state !== KIN_HOME && k.state !== KIN_TOWER && k.state !== KIN_THROWN && k.state !== KIN_DYING && k.state !== KIN_ABOARD);
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead || e.goalNode < 0) continue;
    if (e.pathPending || pathCrosses(e.path, e.pathIdx, nodes)) requestPath(w, e, e.goalNode, e.goalMode, e.stopShort);
  }
}

/** Removes a lodge or site at once: its builders stop, anyone inside comes out. */
function removeLodge(w: World, l: Lodge): void {
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead) continue;
    // A unit already dying keeps dying: it only forgets the site (stage 9 fix).
    if (e.state === KIN_DYING || e.state === KIN_DEAD) {
      if (e.site === l.id) e.site = -1;
      continue;
    }
    if (e.lodge === l.id && e.state === KIN_TOWER) exitTower(w, e, true);
    else if (e.lodge === l.id) exitLodge(w, e, l, true);
    if (e.site === l.id && e.job === JOB_BUILD) releaseBuilder(w, e);
    else if (e.site === l.id && e.job === JOB_HOME) e.site = -1;
    else if (e.site === l.id && e.job === JOB_TRAIN) goIdleUnit(w, e);
  }
  // Stage 10: its training line breaks up.
  disbandLine(w, l);
  if (l.btype === BT_CAMPFIRE) stopDancers(w, l);
  removeEntity(w.entities, l);
  refreshBlocked(w);
}

/**
 * A finished building is wrecked (sculpted away, or burnt down in a raid):
 * everyone inside spills out (and, in a raid, flees); it burns for `ticks`,
 * then collapses.
 */
export function wreckLodge(w: World, e: Lodge, ticks: number, raid: boolean): void {
  e.wreck = ticks;
  e.hp = 0;
  e.fire = 0;
  e.fireDmg = 0;
  for (const k of w.entities.list) {
    if (k.kind !== KIND_KIN || k.dead) continue;
    if (k.lodge === e.id && k.state === KIN_TOWER) {
      // The tower falls: whoever was up it drops out, hurt.
      exitTower(w, k, true);
      continue;
    }
    if (k.lodge === e.id) {
      exitLodge(w, k, e, true);
      if (raid) fleeNow(w, k);
    }
    if (k.site === e.id && k.job === JOB_HOME) k.site = -1;
    if (k.site === e.id && k.job === JOB_TRAIN) goIdleUnit(w, k);
    if (k.site === e.id && k.job === JOB_TOWER) goIdleUnit(w, k);
  }
  // Stage 9b: a Campfire's dancers stop.
  if (e.btype === BT_CAMPFIRE) stopDancers(w, e);
  // Training stops, and the line breaks up (stage 10). Stage 14a: the Kin in
  // training comes out of the door unhurt, still a Kin.
  if (e.trainTimer > 0 && e.trainee >= 0 && BUILDING_TYPES[e.btype]!.trains >= 0) {
    const k = spawnKinAt(w, e.tribe, e.door);
    w.events.push({ type: 'trainCancelled', lodge: e.id, unit: k.id, node: e.door });
    if (raid) fleeNow(w, k);
  }
  disbandLine(w, e);
  e.queue = 0;
  e.trainTimer = 0;
  e.trainee = -1;
  e.occupants = 0;
  w.events.push({ type: 'lodgeWrecked', lodge: e.id, node: e.node });
}

/** A building site is torn down (raided to 0 health). */
export function removeSite(w: World, l: Lodge): void {
  w.events.push({ type: 'siteCancelled', lodge: l.id, node: l.node });
  removeLodge(w, l);
}

/** Sculpting moved ground under lodges: wreck finished ones, cancel sites. */
export function checkLodgeGround(w: World, changed: Uint8Array): void {
  for (const e of w.entities.list) {
    if (e.kind !== KIND_LODGE || e.dead || e.wreck) continue;
    const nodes = footprintOf(w, e);
    let hit = false;
    for (let k = 0; k < nodes.length; k++) {
      const u = nodes[k]!;
      if (!changed[u]) continue;
      const hu = h(w, u);
      // (Stage 14a: a Dock's posts stand in the water; only a big change moves them.)
      if ((hu <= 0 && !isPost(e, k)) || Math.abs(hu - e.ground[k]!) > WRECK_DELTA) hit = true;
    }
    if (!hit) continue;
    if (!e.built) {
      w.events.push({ type: 'siteCancelled', lodge: e.id, node: e.node });
      removeLodge(w, e);
      continue;
    }
    wreckLodge(w, e, WRECK_TICKS, false);
  }
}

/**
 * Stage 10: the jumps a site at this spot would need to level (the sum over
 * its footprint of the height steps to the target), or -1 off the map.
 */
export function levelJumpsAt(w: World, face: number, i: number, j: number, btype: number, facing: number): number {
  const work = levelWork(w, face, i, j, facing, btype);
  if (work.length === 0) return -1;
  let jumps = 0;
  for (const d of work) jumps += d;
  return idiv(jumps + LEVEL_STEP - 1, LEVEL_STEP);
}

/** Stage 10: whether every footprint point of a site is at its target height. */
export function siteLevel(w: World, l: Lodge): boolean {
  const nodes = footprintOf(w, l);
  for (let k = 0; k < nodes.length; k++) if (h(w, nodes[k]!) !== l.levelTarget && !isPost(l, k)) return false;
  return true;
}

/**
 * Stage 10: the footprint point a builder should jump on next, or -1 if none
 * needs it that no other builder of the site has claimed (walking to it or
 * jumping on it). The point furthest from the target height (highest or
 * lowest), then the nearest to the builder, then the first in footprint order.
 */
export function levelPoint(w: World, l: Lodge, kin: Kin): number {
  const claimed = new Set<number>();
  for (const e of kinOf(w.entities)) {
    if (e === kin || e.dead || e.job !== JOB_BUILD || e.site !== l.id || e.jobNode < 0) continue;
    if (e.task === TASK_LEVEL || e.state === KIN_LEVELLING) claimed.add(e.jobNode);
  }
  let best = -1, bestOff = 0, bestD = 0;
  const nodes = footprintOf(w, l);
  for (let k = 0; k < nodes.length; k++) {
    const u = nodes[k]!;
    const off = Math.abs(h(w, u) - l.levelTarget);
    if (off === 0 || claimed.has(u) || isPost(l, k)) continue;
    const d = chord2(w.graph.topo, kin.node, u);
    if (best < 0 || off > bestOff || (off === bestOff && d < bestD)) { best = u; bestOff = off; bestD = d; }
  }
  return best;
}

/**
 * Stage 10: a builder lands a levelling jump on footprint point `u`: it moves
 * LEVEL_STEP toward the target (if it isn't there already).
 */
export function levelLanded(w: World, l: Lodge, kin: Kin, u: number): void {
  const k = footprintOf(w, l).indexOf(u);
  if (k < 0 || isPost(l, k)) return;
  const hu = h(w, u);
  if (hu === l.levelTarget) return;
  const next = hu < l.levelTarget ? Math.min(l.levelTarget, hu + LEVEL_STEP) : Math.max(l.levelTarget, hu - LEVEL_STEP);
  setNodeHeight(w, u, next);
  l.ground[k] = next;
  w.events.push({ type: 'levelJump', lodge: l.id, node: u, unit: kin.id });
}

function finishLodge(w: World, l: Lodge): void {
  l.built = 1;
  l.breedTimer = 0;
  w.events.push({ type: 'lodgeDone', lodge: l.id, node: l.node });
  makeRoom(w, l);
  for (const e of w.entities.list) {
    if (e.kind === KIND_KIN && e.job === JOB_BUILD && e.site === l.id) releaseBuilder(w, e);
  }
}

/** Builders per site, in id order (oldest first), for the fair share of new builders. */
function staffSites(w: World): void {
  const sites: Lodge[] = [];
  for (const e of w.entities.list) if (e.kind === KIND_LODGE && !e.dead && !e.built && !e.wreck) sites.push(e);
  if (sites.length === 0) return;
  const count = new Map<number, number>();
  for (const e of w.entities.list) {
    if (e.kind === KIND_KIN && e.job === JOB_BUILD) count.set(e.site, (count.get(e.site) ?? 0) + 1);
  }
  // Round robin: every site gets its 1st builder before any gets a 2nd, and so on.
  for (let round = 1; round <= MAX_BUILDERS; round++) {
    for (const site of sites) {
      if ((count.get(site.id) ?? 0) >= round) continue;
      const kin = nearestFreeKin(w, site);
      if (!kin) return;
      assignBuilder(w, kin, site);
      count.set(site.id, (count.get(site.id) ?? 0) + 1);
    }
  }
}

/**
 * The nearest Kin of the site's tribe free to build: idle, gathering (without
 * a log in hand), walking home, or resting in a lodge that keeps 1 inside.
 */
export function nearestFreeKin(w: World, site: Lodge): Kin | null {
  let best: Kin | null = null;
  let bestD = 0;
  // (Stage 14a: only Kin on the same land as the building, who can walk to it:
  // not one on an island, say a Wanderer won over across the water.)
  const part = landPart(w, site.door);
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead || e.tribe !== site.tribe || e.state === KIN_WADING || e.role !== ROLE_KIN) continue;
    if (e.state === KIN_THROWN || e.state === KIN_DYING || e.state === KIN_ABOARD) continue;
    if (part >= 0 && landPart(w, e.node) !== part) continue;
    let free = false;
    if (e.state === KIN_HOME) {
      const home = lodgeById(w, e.lodge);
      // (Stage 10: a lone Kin comes out too when all the tribe's Kin are inside,
      // or a dwindled tribe resting one to a lodge would never work or breed again.)
      free = !!home && (home.occupants > 1 || allInside(w, site.tribe));
    } else if (e.job === JOB_GATHER) free = !e.carrying;
    else if (e.job === JOB_HOME) free = true;
    else if (e.job === JOB_NONE) free = e.jobNode < 0 && !e.carrying;
    if (!free) continue;
    const d = chord2(w.graph.topo, e.node, site.node);
    if (!best || d < bestD) {
      best = e;
      bestD = d;
    }
  }
  return best;
}

/** Whether every Kin (role Kin) of the tribe is resting inside a lodge. */
function allInside(w: World, tribe: number): boolean {
  for (const e of w.entities.list) {
    if (e.kind === KIND_KIN && !e.dead && e.tribe === tribe && e.role === ROLE_KIN && e.state !== KIN_HOME) return false;
  }
  return true;
}

/**
 * Stage 10: Kin resting one to a lodge never breed. When none of the tribe's
 * lodges has 2 inside but two have 1, the one in the later lodge (id order)
 * walks over to the first.
 */
function pairUp(w: World, tribe: number): void {
  let first: Lodge | null = null;
  for (const e of w.entities.list) {
    if (e.kind !== KIND_LODGE || e.tribe !== tribe || e.dead || e.wreck || e.occupants === 0) continue;
    if (e.occupants > 1) return;
    if (!first) { first = e; continue; }
    for (const k of w.entities.list) {
      if (k.kind === KIND_KIN && !k.dead && k.lodge === e.id) {
        exitLodge(w, k, e, false);
        goHome(w, k, first);
        return;
      }
    }
  }
}

/** Brings a resting Kin out to gather if the tribe is short of gatherers. One per tribe per tick. */
function callGatherers(w: World): void {
  for (const tribe of w.tribes) {
    let pop = 0, gatherers = 0;
    for (const e of w.entities.list) {
      if (e.kind !== KIND_KIN || e.tribe !== tribe.id || e.role !== ROLE_KIN) continue;
      pop++;
      if (e.job === JOB_GATHER) gatherers++;
    }
    pairUp(w, tribe.id);
    const wanted = wantedGatherers(pop);
    if (gatherers >= wanted) continue;
    // The store is full: nobody is called out to gather (stage 6).
    if (!hasWoodRoom(w, tribe)) continue;
    // The fullest lodge (lowest id on ties) sends one out, keeping 1 inside.
    let from: Lodge | null = null;
    for (const e of w.entities.list) {
      if (e.kind === KIND_LODGE && e.tribe === tribe.id && e.occupants > 1 && (!from || e.occupants > from.occupants)) from = e;
    }
    // (Stage 10: with every Kin inside, one to a lodge, the first lodge sends its one out.)
    if (!from && pop > 0 && allInside(w, tribe.id)) {
      for (const e of w.entities.list) if (e.kind === KIND_LODGE && e.tribe === tribe.id && e.occupants > 0) { from = e; break; }
    }
    if (!from) continue;
    for (const e of w.entities.list) {
      if (e.kind === KIND_KIN && e.lodge === from.id) {
        exitLodge(w, e, from, false);
        startAutoGather(w, e);
        break;
      }
    }
  }
}

/** Per-tick lodge update: construction, breeding, burning, and staffing. */
export function updateLodges(w: World): void {
  const pops = w.tribes.map((t) => populationOf(w, t.id));
  const housing = w.tribes.map((t) => housingOf(w, t.id));
  for (const e of w.entities.list) {
    if (e.kind !== KIND_LODGE || e.dead) continue;
    const workers = e.workers;
    e.workers = 0;
    // Stage 8: fire from fireballs and sabotage eats away at it.
    if (!e.wreck && e.fire > 0) {
      burnLodge(w, e);
      if (e.dead) continue;
    }
    if (e.wreck) {
      if (--e.wreck <= 0) {
        w.events.push({ type: 'lodgeGone', lodge: e.id, node: e.node });
        removeLodge(w, e);
      }
      continue;
    }
    if (!e.built) {
      if (e.phase === LODGE_LEVEL) {
        // Stage 10: the builders' jumps level it (kin.ts); once level its ground turns solid.
        if (siteLevel(w, e)) {
          e.phase = e.delivered >= costOf(e) ? LODGE_BUILD : LODGE_HAUL;
          refreshBlocked(w);
          makeRoom(w, e);
        }
      } else if (e.phase === LODGE_HAUL) {
        if (e.delivered >= costOf(e)) e.phase = LODGE_BUILD;
      } else if (workers > 0) {
        e.progress += workers;
        if (e.progress >= BUILD_WORK) {
          e.progress = BUILD_WORK;
          finishLodge(w, e);
        }
      }
      continue;
    }
    // Stage 11b: a Dock builds canoes, a Balloon Lodge balloons (vehicles.ts).
    if (e.btype === BT_DOCK || e.btype === BT_BALLOON) {
      updateVehicleYard(w, e);
      continue;
    }
    if (BUILDING_TYPES[e.btype]!.trains >= 0) {
      updateTraining(w, e);
      continue;
    }
    // Breeding: needs 2 inside, room in the tribe's housing, and the population cap.
    const pop = pops[e.tribe]!;
    if (e.occupants >= BREED_MIN && pop < housing[e.tribe]! && pop < POPULATION_CAP) {
      if (++e.breedTimer >= BREED_TICKS) {
        e.breedTimer = 0;
        const baby = spawnKinAt(w, e.tribe, e.door);
        pops[e.tribe]!++;
        w.events.push({ type: 'birth', lodge: e.id, unit: baby.id, node: e.door });
      }
    }
  }
  staffSites(w);
  callGatherers(w);
}

/** Finds a spot for the starting lodge a few steps from home. */
export function startingLodgeSpot(w: World, home: number): [number, number, number] | null {
  const n = w.graph.n;
  let found: [number, number, number] | null = null;
  const blocked = blockedNodes(w); // computed first: bfs can't be nested
  bfs(w.graph, home, 9, (u, depth) => {
    if (found || h(w, u) <= 0) return false;
    if (depth < 4) return true;
    const g = w.graph.g0[u]!;
    const face = Math.floor(g / (n * n));
    const rem = g - face * n * n;
    const j = Math.floor(rem / n);
    const i = rem - j * n;
    const nodes = footprintAt(w, face, i, j);
    if (!nodes) return true;
    let lo = Infinity, hi = -Infinity;
    for (const v of nodes) {
      const hv = h(w, v);
      lo = Math.min(lo, hv);
      hi = Math.max(hi, hv);
    }
    if (lo > 2 && hi - lo <= 20 && !spotBlocked(w, nodes, blocked) && !coversDoor(w, nodes) && !wouldSeal(w, nodes)) found = [face, i, j];
    return !found;
  });
  return found;
}
