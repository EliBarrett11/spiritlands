// Buildings: placement rules, construction sites, living, breeding,
// training and being wrecked by sculpting.
//
// Every building (the hut, the four unit lodges, the Lookout Tower; see
// buildings.ts) is a Lodge entity of some type. Its footprint is a block of
// grid points on one cube face, turned to its facing, with one door point
// outside the front. Construction goes level -> haul -> build. A finished hut
// houses Kin and breeds new ones when at least 2 are inside; a finished unit
// lodge trains its unit from a Kin and wood (stage 5e).

import { idiv } from './fixed';
import {
  BT_CAMPFIRE, BT_DOCK, BT_HUT, BUILDING_TYPES, CAMPFIRE_MAX, FACING_DIRS, TRAIN_QUEUE_MAX, buildingTypeOf, doorPoint,
  footprintGrid, isComingSoon,
} from './buildings';
import { campfireCount, stopDancers } from './campfire';
import { cubePoint, FACES } from './planet';
import { bfs } from './graph';
import { chord2 } from './topology';
import { nodeHeight } from './pathfind';
import {
  type Kin, type Lodge, KIND_KIN, ROLE_KIN, KIND_LODGE, KIND_TREE, KIND_WOODPILE,
  addEntity, nodeCoords, removeEntity,
} from './entities';
import {
  type Tribe, type World, KIN_HOME, KIN_TOWER, JOB_BUILD, JOB_GATHER, JOB_HOME, JOB_MOVE, JOB_NONE, JOB_TOWER, JOB_TRAIN, KIN_DEAD, KIN_DYING, KIN_MOVING,
  KIN_THROWN, KIN_WADING, TASK_NONE,
  assignBuilder, assignTrainee, exitLodge, goIdleUnit, releaseBuilder, requestPath, spawnKinAt, startAutoGather,
} from './kin';
import { PATH_GOAL } from './pathfind';
import { isActive } from './spirit';
import { burnLodge, exitTower, fleeNow } from './combat';
import { hasWoodRoom, takeWoodNear } from './woodpiles';
import type { PlayerId } from './commands';
import { evictUnits, free, inPrayerRing, pathCrosses, refreshBlocked, wouldSeal } from './solid';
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
/** Ticks between levelling steps (each moves every footprint point 1 toward the target). */
export const LEVEL_STEP_TICKS = 4;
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

/** Whether a footprint covers a lodge's door or a circle's prayer ring. */
function coversDoor(w: World, nodes: readonly number[]): boolean {
  const set = new Set(nodes);
  for (const e of w.entities.list) if (e.kind === KIND_LODGE && !e.dead && set.has(e.door)) return true;
  for (const t of w.tribes) for (const u of nodes) if (inPrayerRing(w, t.homeNode, u)) return true;
  return false;
}

/**
 * Whether a building of type `btype` (default: the hut) can go here (SPOT_OK)
 * or why not. Used by both the client's ghost and the sim.
 */
export function checkLodgeSpot(w: World, face: number, i: number, j: number, facing: number = 0, btype: number = BT_HUT): number {
  const isInt = (v: unknown) => typeof v === 'number' && (v | 0) === v;
  if (!isInt(face) || !isInt(i) || !isInt(j) || !BUILDING_TYPES[btype]) return SPOT_EDGE;
  const f = validFacing(facing) ? facing : 0;
  const nodes = footprintAt(w, face, i, j, btype, f);
  if (!nodes) return SPOT_EDGE;
  let lo = Infinity, hi = -Infinity;
  for (const u of nodes) {
    const hu = h(w, u);
    if (hu <= 0) return SPOT_WATER;
    if (hu < lo) lo = hu;
    if (hu > hi) hi = hu;
  }
  if (hi - lo > LODGE_MAX_SLOPE) return SPOT_STEEP;
  // Stage 9b: the Dock's pier reaches out over water from the middle of its front.
  if (btype === BT_DOCK && pierNode(w, face, i, j, f) < 0) return SPOT_SHORE;
  for (const u of nodes) if (w.terrain[u] !== GROUND_PLAIN) return SPOT_GROUND;
  if (spotBlocked(w, nodes, blockedNodes(w))) return SPOT_BLOCKED;
  if (coversDoor(w, nodes)) return SPOT_DOOR;
  if (findDoor(w, nodes, face, i, j, f, btype) < 0) return SPOT_DOOR;
  if (wouldSeal(w, nodes)) return SPOT_SEALS;
  return SPOT_OK;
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
  return h(w, u) <= 0 ? u : -1;
}

/** Whether locked ground, a building or a tree is on any of the footprint nodes. */
function spotBlocked(w: World, nodes: number[], blocked: Set<number>): boolean {
  for (const u of nodes) if (w.locked[u] || blocked.has(u)) return true;
  const set = new Set(nodes);
  for (const e of w.entities.list) {
    if (e.kind === KIND_TREE && !e.dead && set.has(e.node)) return true;
  }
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
  let sum = 0;
  for (const u of nodes) sum += h(w, u);
  const target = Math.max(1, idiv(sum, nodes.length));
  const anchor = w.graph.topo.uniqueOf[(face * w.graph.n + j) * w.graph.n + i]!;
  const [x, y] = nodeCoords(w.graph, anchor, face);
  const type = BUILDING_TYPES[btype]!;
  const door = findDoor(w, nodes, face, i, j, facing, btype);
  const lodge = addEntity<Lodge>(w.entities, {
    kind: KIND_LODGE, face, x, y, node: anchor, dead: 0, tribe: tribe.id, gi: i, gj: j, btype, hp: type.hp,
    queue: 0, trainTimer: 0, trainee: -1,
    built: built ? 1 : 0, phase: LODGE_LEVEL, levelTarget: target, levelTimer: 0,
    delivered: built ? type.cost : 0, progress: built ? BUILD_WORK : 0,
    ground: nodes.map((u) => h(w, u)), occupants: 0, breedTimer: 0,
    wreck: 0, door: door >= 0 ? door : anchor, workers: 0, facing, fire: 0, fireDmg: 0, garrison: -1,
  });
  if (built) {
    for (const u of nodes) setNodeHeight(w, u, target);
    lodge.ground = nodes.map(() => target);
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
  if (checkLodgeSpot(w, fi, ii, jj, f, btype) !== SPOT_OK) {
    w.events.push({ type: 'placeFailed', player });
    return false;
  }
  const site = createLodge(w, tribe, fi, ii, jj, false, f, btype);
  makeRoom(w, site);
  w.events.push({ type: 'sitePlaced', lodge: site.id, node: site.node });
  return true;
}

/**
 * Train: queue `count` units at a finished unit lodge of the player's
 * (stage 5e). Each is paid for in wood when queued, as long as the tribe has
 * it and the queue has room; the Kin it needs is called when its turn comes.
 * Returns how many were queued.
 */
export function orderTrain(w: World, player: PlayerId, building: unknown, count: unknown): number {
  if (typeof building !== 'number' || (building | 0) !== building) return 0;
  if (typeof count !== 'number' || (count | 0) !== count || count < 1) return 0;
  const l = lodgeById(w, building);
  if (!l || !l.built || l.wreck) return 0;
  const tribe = w.tribes[l.tribe];
  if (!tribe || tribe.player !== player) return 0;
  const type = BUILDING_TYPES[l.btype]!;
  if (type.trains < 0) return 0;
  let queued = 0;
  while (queued < count && l.queue < TRAIN_QUEUE_MAX && tribe.wood >= type.trainWood) {
    const got = takeWoodNear(w, tribe.id, l.node, type.trainWood);
    tribe.woodUsed += got;
    l.queue++;
    queued++;
  }
  w.events.push(queued > 0 ? { type: 'trainQueued', lodge: l.id, node: l.node } : { type: 'trainFailed', lodge: l.id, node: l.node });
  return queued;
}

/** A Kin reached the door of the lodge it was called to: in it goes, and training starts. */
export function traineeArrived(w: World, kin: Kin): boolean {
  const l = lodgeById(w, kin.site);
  if (!l || !l.built || l.wreck || l.trainee !== kin.id || l.queue <= 0) return false;
  l.trainee = -1;
  // Kin update before lodges, so the lodge counts this tick down too: one
  // extra makes it exactly trainTicks from going in to coming out.
  // The Hard rival trains faster (stage 7): trainPercent of the normal time.
  const tribe = w.tribes[l.tribe];
  l.trainTimer = idiv(BUILDING_TYPES[l.btype]!.trainTicks * (tribe ? tribe.trainPercent : 100), 100) + 1;
  w.events.push({ type: 'trainStart', lodge: l.id, node: l.door });
  removeEntity(w.entities, kin);
  return true;
}

/** Training done: the new unit steps out of the door and walks a couple of steps clear. */
function finishTraining(w: World, l: Lodge): void {
  const type = BUILDING_TYPES[l.btype]!;
  l.queue--;
  l.trainTimer = 0;
  const unit = spawnKinAt(w, l.tribe, l.door, type.trains);
  const n = w.graph.n;
  const [di, dj] = FACING_DIRS[l.facing]!;
  const [doorI, doorJ] = doorPoint(l.gi, l.gj, l.btype, l.facing);
  const oi = doorI + di * 2, oj = doorJ + dj * 2;
  let out = -1;
  if (oi >= 0 && oj >= 0 && oi < n && oj < n) out = w.graph.topo.uniqueOf[(l.face * n + oj) * n + oi]!;
  if (out < 0 || !free(w, out)) out = l.door;
  unit.job = JOB_MOVE;
  unit.jobNode = out;
  unit.task = TASK_NONE;
  unit.state = KIN_MOVING;
  requestPath(w, unit, out, PATH_GOAL, 0);
  w.events.push({ type: 'trained', lodge: l.id, unit: unit.id, node: l.door });
}

/** A unit lodge's training: call a Kin for the next unit, run the timer, send the unit out. */
function updateTraining(w: World, l: Lodge): void {
  if (l.queue <= 0) return;
  if (l.trainTimer > 0) {
    if (--l.trainTimer <= 0) finishTraining(w, l);
    return;
  }
  const t = l.trainee >= 0 ? w.entities.byId.get(l.trainee) : undefined;
  if (t && t.kind === KIND_KIN && !t.dead && isActive(t) && t.job === JOB_TRAIN && t.site === l.id) return;
  l.trainee = -1;
  const kin = nearestFreeKin(w, l);
  if (!kin) return;
  l.trainee = kin.id;
  assignTrainee(w, kin, l);
}

/**
 * A building has just appeared on `l`'s footprint: anyone standing on it
 * steps out (in id order) and anyone whose path crosses it finds a new one.
 */
function makeRoom(w: World, l: Lodge): void {
  const nodes = new Set(footprintOf(w, l));
  evictUnits(w, (k) => k.state !== KIN_HOME && k.state !== KIN_TOWER && k.state !== KIN_THROWN && k.state !== KIN_DYING);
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
  // Training stops (the wood paid for the queue is lost in the fire).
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
      if (hu <= 0 || Math.abs(hu - e.ground[k]!) > WRECK_DELTA) hit = true;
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

/** One levelling step: every footprint point moves 1 toward the target. Returns true when level. */
function levelStep(w: World, l: Lodge): boolean {
  const nodes = footprintOf(w, l);
  let done = true;
  for (let k = 0; k < nodes.length; k++) {
    const u = nodes[k]!;
    const hu = h(w, u);
    if (hu === l.levelTarget) continue;
    const next = hu < l.levelTarget ? hu + 1 : hu - 1;
    setNodeHeight(w, u, next);
    l.ground[k] = next;
    if (next !== l.levelTarget) done = false;
  }
  return done;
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
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead || e.tribe !== site.tribe || e.state === KIN_WADING || e.role !== ROLE_KIN) continue;
    if (e.state === KIN_THROWN || e.state === KIN_DYING) continue;
    let free = false;
    if (e.state === KIN_HOME) {
      const home = lodgeById(w, e.lodge);
      free = !!home && home.occupants > 1;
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

/** Brings a resting Kin out to gather if the tribe is short of gatherers. One per tribe per tick. */
function callGatherers(w: World): void {
  for (const tribe of w.tribes) {
    let pop = 0, gatherers = 0;
    for (const e of w.entities.list) {
      if (e.kind !== KIND_KIN || e.tribe !== tribe.id || e.role !== ROLE_KIN) continue;
      pop++;
      if (e.job === JOB_GATHER) gatherers++;
    }
    const wanted = Math.max(2, idiv(pop * GATHER_PERCENT, 100));
    if (gatherers >= wanted) continue;
    // The store is full: nobody is called out to gather (stage 6).
    if (!hasWoodRoom(w, tribe)) continue;
    // The fullest lodge (lowest id on ties) sends one out, keeping 1 inside.
    let from: Lodge | null = null;
    for (const e of w.entities.list) {
      if (e.kind === KIND_LODGE && e.tribe === tribe.id && e.occupants > 1 && (!from || e.occupants > from.occupants)) from = e;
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
        if (workers > 0 && ++e.levelTimer >= LEVEL_STEP_TICKS) {
          e.levelTimer = 0;
          if (levelStep(w, e)) e.phase = e.delivered >= costOf(e) ? LODGE_BUILD : LODGE_HAUL;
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
