// Stage 11b: the canoe (built at a Dock) and the balloon (built at a Balloon
// Lodge), and the water rule for units thrown into the water.
//
// Building. BuildVehicle queues one at a finished Dock or Balloon Lodge of the
// player's (Lodge.queue counts those queued, the one being built included;
// trainTimer counts the one being built down, as a unit lodge's training
// does). The wood is paid when it starts (it waits for the wood). A tribe has
// at most CANOE_MAX canoes and BALLOON_MAX balloons, those queued included.
// A new canoe waits on the water at the Dock's pier; a new balloon rests
// tethered on the ground beside its lodge.
//
// Moving. A canoe moves only on water nodes (height at or below sea level),
// along an A* path on the water graph (pathfind.ts PATH_WATER, in the same
// queue and per-tick node budget as the units' land paths), at CANOE_SPEED
// per cent of a Kin's pace. A balloon flies a straight line to its goal at
// BALLOON_SPEED per cent, over land, water and buildings, crossing face edges
// by folding its position onto the next face (spirit.ts foldPosition), and
// climbs to BALLOON_ALT_FULL as it goes. Neither moves without a passenger.
// Canoes keep apart on the water as units do on land (separateCanoes).
//
// Commands (all through the command queue, 2 ticks ahead):
// - Board: the player's units walk to the land point nearest the vehicle
//   (JOB_BOARD) and climb in (KIN_ABOARD) while seats remain: CANOE_SEATS or
//   BALLOON_SEATS. Only as many as there are seats left are sent.
// - MoveVehicle: a canoe sails to a water point (a land point: the water
//   nearest it), a balloon flies to any point. Needs a passenger aboard.
// - Unload: a canoe sails to the nearest shore (or toward the given point)
//   and the passengers (`units`, or everyone) step off onto the free land
//   points beside it; a balloon (flying to the given point first, if any)
//   lowers over BALLOON_LOWER_TICKS and they climb out onto the free land
//   under it. With no free land under it a balloon says 'nowhereToLand' and
//   stays up.
//
// Aboard. A unit aboard is in KIN_ABOARD with `vehicle` set and is moved
// with its vehicle every tick (its position is the vehicle's). It isn't
// active (spirit.ts isActive): it can't act, fight, cast, chant, convert,
// sabotage, be ordered, be targeted, heal or see; it still counts as alive.
//
// Damage. A canoe is hit like a building (fireballs, spells, tower spears,
// and melee from a land point beside it); a balloon only by ranged attacks
// (fireballs and tower spears aimed at it, targeted spells) and by splash
// spells whose area it is in, never by melee. At 0 health a canoe sinks
// (CANOE_SINK_TICKS) and its passengers go into the water at once; a balloon
// falls (BALLOON_FALL_TICKS) with its passengers, who then land under it
// with FALL_DAMAGE, or go into the water. Then the wreck is removed
// ('vehicleGone').
//
// The water rule. The existing wading rule (KIN_WADING) walks any unit the
// ground sinks under to the nearest land at three-quarter pace, however far:
// it never drowns. That doesn't cover deep water, so for units thrown in
// from a vehicle: one in water with land within one step climbs out (it
// wades to land, 'climbedOut'); one in deep water ('inWater') drowns after
// DROWN_TICKS ('drowned' and a 'splash'), unless land comes within a step
// meanwhile (a Land Bridge), when it climbs out.
//
// Everything is integer and runs in entity id order; nothing here uses the
// RNG.

import { type Fx, FX_ONE, idiv, isqrt } from './fixed';
import { MAX_NEIGHBOURS, aliasOnFace, bfs } from './graph';
import { chord2 } from './topology';
import { type PathRequest, PATH_GOAL, PATH_TO_LAND, PATH_WATER, enqueuePath, nodeHeight } from './pathfind';
import {
  type Kin, type Lodge, type Vehicle, BALLOON_SEATS, CANOE_SEATS, KIND_BALLOON, KIND_CANOE, KIND_KIN, ROLE_EMBER,
  VEH_IDLE, VEH_MOVING, VEH_UNLOADING, VEH_WRECKED, addEntity, nearestNode, nodeCoords, placeAtNode, removeEntity,
  vehiclesOf,
} from './entities';
import {
  type World, JOB_BOARD, JOB_NONE, KIN_ABOARD, KIN_IDLE, KIN_MOVING, KIN_SPEED, KIN_TOWER, KIN_WADING, TASK_NONE,
  ownUnits, requestPath, startWadeUnit, stepsChord2, within,
} from './kin';
import { BT_BALLOON, BT_DOCK, BUILDING_TYPES, FACING_DIRS, TRAIN_QUEUE_MAX, footprintGrid } from './buildings';
import { lodgeById, pierNode } from './lodges';
import { takeWoodNear } from './woodpiles';
import { applyDamage, foldPosition, unfoldNode } from './spirit';
import { unfoldPosition } from './spacing';
import type { PlayerId } from './commands';
import {
  BALLOON_ALT_FULL, BALLOON_BUILD_TICKS, BALLOON_CLIMB, BALLOON_FALL_TICKS, BALLOON_HP, BALLOON_LOWER_TICKS, BALLOON_MAX,
  BALLOON_SPEED, BALLOON_WOOD, BOARD_REACH_TENTHS, CANOE_BUILD_TICKS, CANOE_HP, CANOE_MAX, CANOE_RADIUS_MILLI,
  CANOE_SINK_TICKS, CANOE_SPEED, CANOE_WOOD, DROWN_TICKS, FALL_DAMAGE,
} from './units';

export {
  BALLOON_ALT_FULL, BALLOON_BUILD_TICKS, BALLOON_CLIMB, BALLOON_FALL_TICKS, BALLOON_HP, BALLOON_LOWER_TICKS, BALLOON_MAX,
  BALLOON_SPEED, BALLOON_WOOD, BOARD_REACH_TENTHS, CANOE_BUILD_TICKS, CANOE_HP, CANOE_MAX, CANOE_RADIUS_MILLI,
  CANOE_SINK_TICKS, CANOE_SPEED, CANOE_WOOD, DROWN_TICKS, FALL_DAMAGE,
} from './units';

/**
 * A canoe's and a balloon's pace, 16.16 cells a tick. (Functions, not
 * constants: kin.ts and this module import each other, so KIN_SPEED isn't
 * there yet while this module loads.)
 */
export function canoePace(): Fx {
  return idiv(KIN_SPEED * CANOE_SPEED, 100);
}
export function balloonPace(): Fx {
  return idiv(KIN_SPEED * BALLOON_SPEED, 100);
}
/** Melee reaches a canoe from a land point beside it within this many tenths of a cell (its hull is long). */
export const VEHICLE_MELEE_TENTHS = 22;
/** The most a canoe is pushed by another at a time (1/5 cell). */
const CANOE_PUSH: Fx = idiv(FX_ONE, 5);
/** Two canoes keep this far apart (16.16 cells). */
const CANOE_GAP: Fx = idiv(CANOE_RADIUS_MILLI * 2 * FX_ONE, 1000);
/** Enough damage to kill anything, warded or not. */
const DEADLY = 1 << 20;

function h(w: World, u: number): number {
  return nodeHeight(w.graph, w.heights, u);
}

function isWater(w: World, u: number): boolean {
  return h(w, u) <= 0;
}

/** Whether an entity is a canoe or a balloon. */
export function isVehicle(e: { kind: number } | null | undefined): e is Vehicle {
  return !!e && (e.kind === KIND_CANOE || e.kind === KIND_BALLOON);
}

/** The living (not removed) vehicle with this id, wrecked or not, or null. */
export function vehicleById(w: World, id: number): Vehicle | null {
  const e = w.entities.byId.get(id);
  return isVehicle(e) && !e.dead ? e : null;
}

/** Seats in a vehicle. */
export function seatsOf(v: Vehicle): number {
  return v.kind === KIND_CANOE ? CANOE_SEATS : BALLOON_SEATS;
}

function maxHpOf(v: Vehicle): number {
  return v.kind === KIND_CANOE ? CANOE_HP : BALLOON_HP;
}

/** The vehicle kind a lodge type builds (KIND_CANOE or KIND_BALLOON), or 0. */
export function vehicleKindOf(btype: number): number {
  return btype === BT_DOCK ? KIND_CANOE : btype === BT_BALLOON ? KIND_BALLOON : 0;
}

/** Whether a vehicle is wrecked (sinking or falling) or removed. */
export function wrecked(v: Vehicle): boolean {
  return v.dead !== 0 || v.state === VEH_WRECKED;
}

/** Vehicles of a kind a tribe has, standing or on order (counted toward CANOE_MAX / BALLOON_MAX). */
export function vehicleCount(w: World, tribe: number, kind: number): number {
  let n = 0;
  for (const v of vehiclesOf(w.entities)) if (!wrecked(v) && v.tribe === tribe && v.kind === kind) n++;
  const bt = kind === KIND_CANOE ? BT_DOCK : BT_BALLOON;
  for (const e of w.entities.list) {
    if (e.kind === 5 && !e.dead && e.tribe === tribe && e.btype === bt && !e.wreck) n += e.queue;
  }
  return n;
}

/** The most of a kind one tribe may have. */
export function vehicleMax(kind: number): number {
  return kind === KIND_CANOE ? CANOE_MAX : BALLOON_MAX;
}

// ---------------------------------------------------------------------------
// Building (Dock and Balloon Lodge)

/** BuildVehicle: queues a canoe (Dock) or balloon (Balloon Lodge) at the player's finished building. Returns whether it did. */
export function orderBuildVehicle(w: World, player: PlayerId, building: unknown): boolean {
  if (typeof building !== 'number' || (building | 0) !== building) return false;
  const l = lodgeById(w, building);
  if (!l || !l.built || l.wreck) return false;
  const kind = vehicleKindOf(l.btype);
  const tribe = w.tribes[l.tribe];
  if (!kind || !tribe || tribe.player !== player) return false;
  if (l.queue >= TRAIN_QUEUE_MAX || vehicleCount(w, tribe.id, kind) >= vehicleMax(kind)) {
    w.events.push({ type: 'vehicleFailed', vehicle: -1, lodge: l.id, kind, tribe: tribe.id, node: l.node });
    return false;
  }
  l.queue++;
  w.events.push({ type: 'vehicleQueued', vehicle: -1, lodge: l.id, kind, tribe: tribe.id, node: l.node });
  return true;
}

/** Wood and ticks to build one at this lodge type. */
function buildCost(btype: number): { wood: number; ticks: number } {
  return btype === BT_DOCK ? { wood: CANOE_WOOD, ticks: CANOE_BUILD_TICKS } : { wood: BALLOON_WOOD, ticks: BALLOON_BUILD_TICKS };
}

/**
 * One tick of a finished Dock or Balloon Lodge (from updateLodges): the one
 * being built counts down and is launched; the next in the queue starts once
 * the tribe has the wood.
 */
export function updateVehicleYard(w: World, l: Lodge): void {
  const kind = vehicleKindOf(l.btype);
  const tribe = w.tribes[l.tribe];
  if (!kind || !tribe) return;
  if (l.trainTimer > 0 && --l.trainTimer <= 0) {
    l.trainTimer = 0;
    if (l.queue > 0) l.queue--;
    const v = launchVehicle(w, l, kind);
    if (!v) w.events.push({ type: 'vehicleFailed', vehicle: -1, lodge: l.id, kind, tribe: tribe.id, node: l.node });
  }
  if (l.trainTimer === 0 && l.queue > 0) {
    const cost = buildCost(l.btype);
    // (A Dock whose pier has no water left near it can't launch: the queue waits.)
    if (tribe.wood >= cost.wood && launchNode(w, l, kind) >= 0) {
      tribe.woodUsed += takeWoodNear(w, tribe.id, l.node, cost.wood);
      l.trainTimer = Math.max(1, idiv(cost.ticks * tribe.trainPercent, 100));
      w.events.push({ type: 'vehicleStart', vehicle: -1, lodge: l.id, kind, tribe: tribe.id, node: l.node });
    }
  }
}

/**
 * Where a new vehicle appears: a canoe on the Dock's pier (or the water
 * nearest it within 3 steps), a balloon on a free land point of the ring
 * round the lodge (not its door), the first with no other balloon on it.
 */
function launchNode(w: World, l: Lodge, kind: number): number {
  if (kind === KIND_CANOE) {
    const pier = pierNode(w, l.face, l.gi, l.gj, l.facing);
    if (pier >= 0) return pier;
    let best = -1, bestD = 0;
    bfs(w.graph, l.door, 3, (u) => {
      if (isWater(w, u)) {
        const d = chord2(w.graph.topo, l.node, u);
        if (best < 0 || d < bestD || (d === bestD && u < best)) { best = u; bestD = d; }
      }
      return true;
    });
    return best;
  }
  const inside = new Set(footprintGrid(w.graph.topo, w.graph.n, l.face, l.gi, l.gj, l.btype, l.facing));
  const ring = footprintGrid(w.graph.topo, w.graph.n, l.face, l.gi, l.gj, l.btype, l.facing, 1) ?? [];
  let first = -1;
  for (const u of ring) {
    if (inside.has(u) || u === l.door || w.blocked[u] || isWater(w, u)) continue;
    if (first < 0) first = u;
    let taken = false;
    for (const v of vehiclesOf(w.entities)) if (!v.dead && v.kind === KIND_BALLOON && v.node === u) taken = true;
    if (!taken) return u;
  }
  return first >= 0 ? first : l.door;
}

/** A finished vehicle appears at its lodge. Returns it, or null if there is nowhere for it. */
function launchVehicle(w: World, l: Lodge, kind: number): Vehicle | null {
  const at = launchNode(w, l, kind);
  if (at < 0) return null;
  const v = addEntity<Vehicle>(w.entities, {
    kind: kind as typeof KIND_CANOE, face: 0, x: 0, y: 0, node: at, dead: 0, tribe: l.tribe, hp: kind === KIND_CANOE ? CANOE_HP : BALLOON_HP,
    passengers: [], state: VEH_IDLE, timer: 0, home: l.id, path: [], pathIdx: 0, dirX: 0, dirY: 0,
    goal: -1, pathPending: 0, atNode: -1, drop: [], alt: 0, hitBy: -1,
  });
  placeAtNode(w.graph, v, at);
  v.atNode = at;
  w.events.push({ type: 'vehicleBuilt', vehicle: v.id, lodge: l.id, kind, tribe: l.tribe, node: at });
  return v;
}

/** Test and debug helper: a vehicle of `kind` for `tribe` placed at node `u` (home -1). */
export function spawnVehicleAt(w: World, tribe: number, u: number, kind: number): Vehicle {
  const v = addEntity<Vehicle>(w.entities, {
    kind: kind as typeof KIND_CANOE, face: 0, x: 0, y: 0, node: u, dead: 0, tribe, hp: kind === KIND_CANOE ? CANOE_HP : BALLOON_HP,
    passengers: [], state: VEH_IDLE, timer: 0, home: -1, path: [], pathIdx: 0, dirX: 0, dirY: 0,
    goal: -1, pathPending: 0, atNode: -1, drop: [], alt: 0, hitBy: -1,
  });
  placeAtNode(w.graph, v, u);
  v.atNode = u;
  return v;
}

// ---------------------------------------------------------------------------
// Commands

function nodeAt(w: World, face: unknown, i: unknown, j: unknown): number {
  const n = w.graph.n;
  const ok = (v: unknown): v is number => typeof v === 'number' && (v | 0) === v;
  if (!ok(face) || !ok(i) || !ok(j) || face < 0 || face > 5 || i < 0 || j < 0 || i >= n || j >= n) return -1;
  return w.graph.topo.uniqueOf[(face * n + j) * n + i]!;
}

/** The player's own vehicle with this id, not wrecked, or null. */
function ownVehicle(w: World, player: PlayerId, id: unknown): Vehicle | null {
  if (typeof id !== 'number' || (id | 0) !== id) return null;
  const v = vehicleById(w, id);
  if (!v || wrecked(v)) return null;
  const t = w.tribes[v.tribe];
  return t && t.player === player ? v : null;
}

/** Units of the tribe walking to board `v` (not counting `self`). */
function boarding(w: World, v: Vehicle, self: Kin | null = null): number {
  let n = 0;
  for (const e of w.entities.list) {
    if (e.kind === KIND_KIN && e !== self && !e.dead && e.job === JOB_BOARD && e.site === v.id) n++;
  }
  return n;
}

/**
 * Where units stand to board: for a canoe, the free land point nearest it
 * within 3 steps; for a balloon, the free land point under it or nearest it
 * within 3 steps. -1 if there is none.
 */
export function boardSpot(w: World, v: Vehicle): number {
  let best = -1, bestD = 0;
  bfs(w.graph, v.node, 3, (u) => {
    if (!isWater(w, u) && !w.blocked[u]) {
      const d = chord2(w.graph.topo, v.node, u);
      if (best < 0 || d < bestD || (d === bestD && u < best)) { best = u; bestD = d; }
    }
    return true;
  });
  return best;
}

/** Board: the player's units walk to their vehicle and climb in, as many as there are seats left. */
export function orderBoard(w: World, player: PlayerId, units: unknown, vehicle: unknown): number {
  const v = ownVehicle(w, player, vehicle);
  if (!v) return 0;
  const spot = boardSpot(w, v);
  if (spot < 0) return 0;
  // (Units already walking to it count; ownUnits brings units out of lodges and towers.)
  const kin = ownUnits(w, player, units).filter((k) => k.tribe === v.tribe && !(k.job === JOB_BOARD && k.site === v.id));
  let room = seatsOf(v) - v.passengers.length - boarding(w, v);
  let sent = 0;
  for (const k of kin) {
    if (room <= 0) break;
    sendToBoard(w, k, v, spot);
    room--;
    sent++;
  }
  return sent;
}

function sendToBoard(w: World, k: Kin, v: Vehicle, spot: number): void {
  k.orders = [];
  k.job = JOB_BOARD;
  k.site = v.id;
  k.jobNode = spot;
  k.jobTree = -1;
  k.task = TASK_NONE;
  k.target = -1;
  k.amove = -1;
  k.post = -1;
  k.guard = 0;
  k.spell = 0;
  k.castTimer = -1;
  k.speedCap = 0;
  k.fightBack = 0;
  k.patrol = [];
  k.patrolIdx = 0;
  if (k.state !== KIN_WADING) {
    k.state = KIN_MOVING;
    requestPath(w, k, spot, PATH_GOAL, 0);
  }
}

/**
 * A unit walking to board reached the end of its walk: it climbs in if it is
 * in reach and there's a seat; if the vehicle has moved off, it walks after
 * it. Returns false if it gave up (it goes idle).
 */
export function boardArrived(w: World, k: Kin): boolean {
  const v = vehicleById(w, k.site);
  if (!v || wrecked(v) || v.tribe !== k.tribe || v.passengers.length >= seatsOf(v)) return false;
  if (chord2(w.graph.topo, k.node, v.node) <= stepsChord2(w.graph, BOARD_REACH_TENTHS)) {
    climbIn(w, v, k);
    return true;
  }
  const spot = boardSpot(w, v);
  // (Already at the nearest spot and still out of reach: it can't get closer.)
  if (spot < 0 || within(w.graph, k.node, spot, 15)) return false;
  k.jobNode = spot;
  k.state = KIN_MOVING;
  requestPath(w, k, spot, PATH_GOAL, 0);
  return true;
}

/** A unit climbs into a vehicle. */
function climbIn(w: World, v: Vehicle, k: Kin): void {
  k.state = KIN_ABOARD;
  k.vehicle = v.id;
  k.job = JOB_NONE;
  k.site = -1;
  k.jobNode = -1;
  k.target = -1;
  k.atkTimer = 0;
  k.amove = -1;
  k.post = -1;
  k.guard = 0;
  k.orders = [];
  k.path = [];
  k.pathIdx = 0;
  k.pathPending = 0;
  k.atNode = -1;
  k.speedCap = 0;
  k.spell = 0;
  k.castTimer = -1;
  k.flee = 0;
  k.fightBack = 0;
  k.hidden = 0;
  k.chant = 0;
  k.convert = k.convert > 0 && k.role === 1 ? k.convert : 0;
  k.backed = 0;
  k.face = v.face;
  k.x = v.x;
  k.y = v.y;
  k.node = v.node;
  v.passengers.push(k.id);
  w.events.push({ type: 'boarded', unit: k.id, vehicle: v.id, node: v.node });
}

/** MoveVehicle: a canoe sails, a balloon flies (needs a passenger aboard). Returns whether it set off. */
export function orderMoveVehicle(w: World, player: PlayerId, vehicle: unknown, face: unknown, i: unknown, j: unknown): boolean {
  const v = ownVehicle(w, player, vehicle);
  const to = nodeAt(w, face, i, j);
  if (!v || to < 0 || v.passengers.length === 0) return false;
  v.drop = [];
  v.timer = 0;
  v.state = VEH_MOVING;
  setGoal(w, v, to);
  return true;
}

/** Sets a vehicle heading for `to`: a balloon straight there, a canoe by a water path. */
function setGoal(w: World, v: Vehicle, to: number): void {
  v.goal = to;
  if (v.kind === KIND_BALLOON) {
    v.path = [to];
    v.pathIdx = 0;
    return;
  }
  requestCanoePath(w, v, to);
}

/**
 * Unload: the passengers among `units` (everyone when none are given) get
 * off: a canoe sails to the nearest shore (toward the point, if given), a
 * balloon (flying to the point first, if given) lowers where it is.
 */
export function orderUnload(w: World, player: PlayerId, vehicle: unknown, units?: unknown, face?: unknown, i?: unknown, j?: unknown): boolean {
  const v = ownVehicle(w, player, vehicle);
  if (!v || v.passengers.length === 0) return false;
  let drop: number[] = [];
  if (Array.isArray(units) && units.length > 0) {
    drop = v.passengers.filter((id) => units.includes(id));
    if (drop.length === 0) return false;
  }
  const to = face === undefined ? -1 : nodeAt(w, face, i, j);
  if (v.kind === KIND_BALLOON) {
    // No free land under it (and nowhere else to go): it says so and stays up.
    if (to < 0 && v.timer === 0 && landUnder(w, v.node).length === 0) {
      w.events.push({ type: 'nowhereToLand', vehicle: v.id, tribe: v.tribe, node: v.node });
      return false;
    }
    v.drop = drop;
    v.state = VEH_UNLOADING;
    v.timer = 0;
    v.goal = to >= 0 ? to : v.node;
    v.path = [v.goal];
    v.pathIdx = 0;
    return true;
  }
  v.drop = drop;
  v.state = VEH_UNLOADING;
  v.timer = 0;
  const shore = to >= 0 ? to : nearestShore(w, v.node);
  if (shore < 0) {
    v.state = VEH_IDLE;
    v.drop = [];
    w.events.push({ type: 'nowhereToLand', vehicle: v.id, tribe: v.tribe, node: v.node });
    return false;
  }
  if (shore === v.node && landBeside(w, v.node).length > 0) {
    // Already at the shore: they step off on its next update.
    v.goal = v.node;
    v.path = [];
    v.pathIdx = 0;
    v.pathPending = 0;
    return true;
  }
  requestCanoePath(w, v, shore);
  return true;
}

/** Free land points (not inside a building) among a node's neighbours, in neighbour order. */
export function landBeside(w: World, u: number): number[] {
  const out: number[] = [];
  const base = u * MAX_NEIGHBOURS;
  for (let k = 0; k < w.graph.count[u]!; k++) {
    const v = w.graph.nbr[base + k]!;
    if (!isWater(w, v) && !w.blocked[v]) out.push(v);
  }
  return out;
}

/** The free land under a balloon at node `u`: the node itself (if it is free land) and its free land neighbours. */
export function landUnder(w: World, u: number): number[] {
  const out = landBeside(w, u);
  if (!isWater(w, u) && !w.blocked[u]) out.unshift(u);
  return out;
}

/**
 * The water point nearest `from` (over the water) with free land beside it,
 * within 40 steps, or -1. `from` itself counts.
 */
export function nearestShore(w: World, from: number): number {
  let found = -1;
  bfs(w.graph, from, 40, (u) => {
    if (found >= 0) return false;
    if (!isWater(w, u)) return false;
    if (landBeside(w, u).length > 0) { found = u; return false; }
    return true;
  });
  return found;
}

// ---------------------------------------------------------------------------
// Getting off

/** Takes a unit off its vehicle where the vehicle is (a wreck, a defeated tribe's Spiritcaller). */
export function leaveVehicle(w: World, k: Kin): void {
  const v = vehicleById(w, k.vehicle);
  if (v) {
    const i = v.passengers.indexOf(k.id);
    if (i >= 0) v.passengers.splice(i, 1);
    k.face = v.face;
    k.x = v.x;
    k.y = v.y;
    k.node = v.node;
  }
  k.vehicle = -1;
  k.atNode = -1;
  k.state = KIN_IDLE;
  k.job = JOB_NONE;
  k.timer = 5;
}

/** A passenger steps off onto land node `u` (it stands guard or waits there). */
function stepOff(w: World, v: Vehicle, k: Kin, u: number): void {
  const i = v.passengers.indexOf(k.id);
  if (i >= 0) v.passengers.splice(i, 1);
  k.vehicle = -1;
  k.state = KIN_IDLE;
  k.job = JOB_NONE;
  k.timer = 5;
  k.path = [];
  k.pathIdx = 0;
  // (It waits where it landed: a warrior guards it, a Kin stays round it.)
  k.jobNode = u;
  placeAtNode(w.graph, k, u);
  k.atNode = u;
  w.events.push({ type: 'unloaded', unit: k.id, vehicle: v.id, node: u });
}

/** Puts the passengers to drop off onto `spots` (round the list). Returns how many got off. */
function unloadOnto(w: World, v: Vehicle, spots: readonly number[]): number {
  if (spots.length === 0) return 0;
  const who = v.drop.length > 0 ? v.drop.filter((id) => v.passengers.includes(id)) : v.passengers.slice();
  let n = 0;
  for (const id of who) {
    const k = w.entities.byId.get(id);
    if (!k || k.kind !== KIND_KIN) continue;
    stepOff(w, v, k, spots[n % spots.length]!);
    n++;
  }
  v.drop = [];
  return n;
}

// ---------------------------------------------------------------------------
// Paths (canoes)

function requestCanoePath(w: World, v: Vehicle, goal: number): void {
  v.goal = goal;
  enqueuePath(w.pathfinder, v.id, v.pathPending === 1);
  v.pathPending = 1;
  v.path = [];
  v.pathIdx = 0;
}

/** The search a canoe is waiting for (pathfind.ts PATH_WATER), or null. */
export function canoePathRequest(v: Vehicle): PathRequest | null {
  if (v.dead || !v.pathPending || v.state === VEH_WRECKED) return null;
  return { start: v.node, goal: v.goal, mode: PATH_WATER };
}

/** A canoe's path search is done. */
export function canoePathFound(w: World, v: Vehicle, path: number[]): void {
  if (v.dead || v.state === VEH_WRECKED) return;
  v.pathPending = 0;
  v.path = path;
  v.pathIdx = 0;
  v.atNode = -1;
  if (path.length >= 2 && aliasOnFace(w.graph, path[1]!, v.face) >= 0) v.pathIdx = 1;
}

/** Face shared by two neighbouring nodes, or -1. */
function edgeFace(w: World, a: number, b: number): number {
  const base = a * MAX_NEIGHBOURS;
  for (let s = 0; s < w.graph.count[a]!; s++) if (w.graph.nbr[base + s] === b) return w.graph.nbrFace[base + s]!;
  return -1;
}

/** Moves a canoe along its path for a tick. Returns true once it is at the end of it (not while waiting for one). */
function sail(w: World, v: Vehicle): boolean {
  const { graph } = w;
  const n = graph.n;
  let remaining = canoePace();
  while (v.pathIdx < v.path.length && remaining > 0) {
    const target = v.path[v.pathIdx]!;
    // The ground ahead has risen out of the water: look for another way.
    if (!isWater(w, target) && target !== v.node) {
      requestCanoePath(w, v, v.goal);
      break;
    }
    if (v.atNode >= 0 && v.atNode !== target) {
      const f = edgeFace(w, v.atNode, target);
      if (f >= 0 && f !== v.face) {
        const [x, y] = nodeCoords(graph, v.atNode, f);
        v.face = f;
        v.x = x;
        v.y = y;
      }
    }
    const g = aliasOnFace(graph, target, v.face);
    if (g < 0) {
      placeAtNode(graph, v, target);
      v.atNode = target;
      v.pathIdx++;
      continue;
    }
    const rem = g - v.face * n * n;
    const tj = Math.floor(rem / n);
    const tx = (rem - tj * n) * FX_ONE;
    const ty = tj * FX_ONE;
    const dx = tx - v.x;
    const dy = ty - v.y;
    const dist = isqrt(dx * dx + dy * dy);
    if (dist > 0) {
      v.dirX = idiv(dx * FX_ONE, dist);
      v.dirY = idiv(dy * FX_ONE, dist);
    }
    if (dist <= remaining) {
      v.x = tx;
      v.y = ty;
      remaining -= dist;
      v.atNode = target;
      v.pathIdx++;
    } else {
      v.x = (v.x + idiv(dx * remaining, dist)) | 0;
      v.y = (v.y + idiv(dy * remaining, dist)) | 0;
      v.atNode = -1;
      remaining = 0;
    }
  }
  v.node = nearestNode(graph, v.face, v.x, v.y);
  return !v.pathPending && v.pathIdx >= v.path.length;
}

/**
 * Flies a balloon a tick straight toward its goal (path[0]), folding across
 * face edges. Returns true once it is there.
 */
function fly(w: World, v: Vehicle): boolean {
  const goal = v.path[0];
  if (goal === undefined || goal < 0) return true;
  if (v.alt < BALLOON_ALT_FULL) v.alt = Math.min(BALLOON_ALT_FULL, v.alt + BALLOON_CLIMB);
  const n = w.graph.n;
  const [tx, ty] = unfoldNode(n, v.face, goal, w.graph.g0);
  const dx = tx - v.x, dy = ty - v.y;
  const dist = isqrt(dx * dx + dy * dy);
  const pace = balloonPace();
  if (dist <= pace) {
    placeAtNode(w.graph, v, goal);
    v.atNode = goal;
    return true;
  }
  v.dirX = idiv(dx * FX_ONE, dist);
  v.dirY = idiv(dy * FX_ONE, dist);
  const x = (v.x + idiv(dx * pace, dist)) | 0;
  const y = (v.y + idiv(dy * pace, dist)) | 0;
  const [f, fx, fy] = foldPosition(n, v.face, x, y);
  v.face = f;
  v.x = fx;
  v.y = fy;
  v.atNode = -1;
  v.node = nearestNode(w.graph, f, fx, fy);
  return false;
}

/** Stops a vehicle where it is (idle). */
function halt(v: Vehicle): void {
  v.state = VEH_IDLE;
  v.timer = 0;
  v.dirX = 0;
  v.dirY = 0;
  v.drop = [];
}

// ---------------------------------------------------------------------------
// The tick

/** Moves every vehicle a tick, sinks and drops the wrecks, keeps canoes apart and passengers with their vehicles. */
export function updateVehicles(w: World): void {
  const list = vehiclesOf(w.entities);
  if (list.length === 0) return;
  let canoes = 0;
  for (const v of list) {
    if (v.dead) continue;
    if (v.home >= 0 && !lodgeById(w, v.home)) v.home = -1;
    if (v.state === VEH_WRECKED) {
      updateWreck(w, v);
      continue;
    }
    if (v.kind === KIND_CANOE) {
      updateCanoe(w, v);
      if (!v.dead && v.state !== VEH_WRECKED) canoes++;
    } else updateBalloon(w, v);
    carry(w, v);
  }
  if (canoes > 1) separateCanoes(w, list);
  for (const v of list) if (!v.dead && v.kind === KIND_CANOE && v.passengers.length > 0) carry(w, v);
}

/** Keeps every passenger where its vehicle is. */
function carry(w: World, v: Vehicle): void {
  for (const id of v.passengers) {
    const k = w.entities.byId.get(id);
    if (!k || k.kind !== KIND_KIN) continue;
    k.face = v.face;
    k.x = v.x;
    k.y = v.y;
    k.node = v.node;
  }
}

function updateCanoe(w: World, v: Vehicle): void {
  // Run aground (the ground rose under it): the passengers step off onto it, and it breaks up.
  if (!isWater(w, v.node)) {
    v.drop = [];
    unloadOnto(w, v, [v.node]);
    wreckVehicle(w, v);
    return;
  }
  // (Everyone got off some other way: an empty canoe can't move.)
  if (v.passengers.length === 0 && v.state !== VEH_IDLE) {
    halt(v);
    v.path = [];
    v.pathIdx = 0;
    v.pathPending = 0;
    return;
  }
  if (v.state === VEH_MOVING) {
    if (sail(w, v)) halt(v);
    return;
  }
  if (v.state !== VEH_UNLOADING) return;
  if (!sail(w, v)) return;
  // At the end of its trip: everyone (to drop) steps off onto the free land beside it.
  const spots = landBeside(w, v.node);
  if (spots.length > 0) {
    unloadOnto(w, v, spots);
    halt(v);
    return;
  }
  // No land here (it was sent toward a point it couldn't reach): on to the nearest shore, if any.
  const shore = nearestShore(w, v.node);
  if (shore < 0 || shore === v.node || shore === v.goal) {
    w.events.push({ type: 'nowhereToLand', vehicle: v.id, tribe: v.tribe, node: v.node });
    halt(v);
    return;
  }
  requestCanoePath(w, v, shore);
}

function updateBalloon(w: World, v: Vehicle): void {
  if (v.passengers.length === 0 && v.state === VEH_MOVING) {
    halt(v);
    return;
  }
  if (v.state === VEH_MOVING) {
    if (fly(w, v)) halt(v);
    return;
  }
  if (v.state !== VEH_UNLOADING) return;
  if (v.timer > 0) {
    // Lowering.
    v.timer--;
    v.alt = Math.min(v.alt, idiv(v.timer * BALLOON_ALT_FULL, BALLOON_LOWER_TICKS));
    if (v.timer > 0) return;
    const spots = landUnder(w, v.node);
    if (spots.length === 0 || unloadOnto(w, v, spots) === 0) {
      w.events.push({ type: 'nowhereToLand', vehicle: v.id, tribe: v.tribe, node: v.node });
    }
    halt(v);
    return;
  }
  // Flying to where it will come down, then lowering (if there's land under it).
  if (v.goal >= 0 && v.goal !== v.node && !fly(w, v)) return;
  if (v.goal >= 0 && v.goal !== v.node) return;
  if (landUnder(w, v.node).length === 0) {
    w.events.push({ type: 'nowhereToLand', vehicle: v.id, tribe: v.tribe, node: v.node });
    halt(v);
    return;
  }
  v.timer = BALLOON_LOWER_TICKS;
  v.dirX = 0;
  v.dirY = 0;
}

// ---------------------------------------------------------------------------
// Canoes keep apart

/**
 * Pushes overlapping canoes apart on the water (each half the overlap, at
 * most CANOE_PUSH a tick, never onto land), in id order. A canoe on the last
 * leg of its trip that meets another stops there (as a unit arriving at a
 * taken spot does), so it never circles a canoe in its place.
 */
function separateCanoes(w: World, list: readonly Vehicle[]): void {
  const n = w.graph.n;
  const near2 = stepsChord2(w.graph, 30);
  for (let i = 0; i < list.length; i++) {
    const a = list[i]!;
    if (a.dead || a.kind !== KIND_CANOE || a.state === VEH_WRECKED) continue;
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j]!;
      if (b.dead || b.kind !== KIND_CANOE || b.state === VEH_WRECKED) continue;
      if (chord2(w.graph.topo, a.node, b.node) > near2) continue;
      const [bx, by] = a.face === b.face ? [b.x, b.y] : unfoldPosition(n, a.face, b.face, b.x, b.y);
      let dx = bx - a.x, dy = by - a.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= CANOE_GAP * CANOE_GAP) continue;
      const d = isqrt(d2);
      if (d === 0) { dx = FX_ONE; dy = 0; }
      const len = d === 0 ? FX_ONE : d;
      const ux = idiv(dx * FX_ONE, len), uy = idiv(dy * FX_ONE, len);
      const share = Math.min(CANOE_PUSH, ((CANOE_GAP - d) >> 1) + 1);
      for (const c of [a, b]) {
        if (c.state !== VEH_IDLE && c.pathIdx + 1 >= c.path.length && !c.pathPending) {
          // Its last leg: it has arrived, beside the other.
          c.pathIdx = c.path.length;
        }
      }
      shoveCanoe(w, a, -idiv(ux * share, FX_ONE), -idiv(uy * share, FX_ONE));
      // b's push, in b's face coordinates.
      let vx = ux, vy = uy;
      if (a.face !== b.face) {
        const [ax, ay] = unfoldPosition(n, b.face, a.face, a.x, a.y);
        const ex = b.x - ax, ey = b.y - ay;
        const e = isqrt(ex * ex + ey * ey);
        if (e > 0) { vx = idiv(ex * FX_ONE, e); vy = idiv(ey * FX_ONE, e); }
      }
      shoveCanoe(w, b, idiv(vx * share, FX_ONE), idiv(vy * share, FX_ONE));
    }
  }
}

/** Moves a canoe by (dx, dy) on its face, if it stays on water. */
function shoveCanoe(w: World, v: Vehicle, dx: Fx, dy: Fx): void {
  if (dx === 0 && dy === 0) return;
  const H = (w.graph.n - 1) * FX_ONE;
  let x = (v.x + dx) | 0, y = (v.y + dy) | 0;
  x = x < 0 ? 0 : x > H ? H : x;
  y = y < 0 ? 0 : y > H ? H : y;
  const u = nearestNode(w.graph, v.face, x, y);
  if (!isWater(w, u)) return;
  v.x = x;
  v.y = y;
  if (u !== v.node) v.atNode = -1;
  else if (v.atNode >= 0) v.atNode = -1;
  v.node = u;
}

// ---------------------------------------------------------------------------
// Damage and wrecks

/** Whether a unit can hit `v`: a balloon only from range; a canoe from range, or in melee from free land beside it. */
export function canHitVehicle(w: World, k: Kin, v: Vehicle): boolean {
  if (wrecked(v)) return false;
  const ranged = k.role === ROLE_EMBER || k.state === KIN_TOWER;
  if (v.kind === KIND_BALLOON) return ranged;
  return ranged || landBeside(w, v.node).length > 0;
}

/** Damages a vehicle; at 0 it is wrecked. `byTribe` (or `by`'s tribe) is credited for its passengers. */
export function damageVehicle(w: World, v: Vehicle, amount: number, by = -1, byTribe = -1): void {
  if (wrecked(v) || amount <= 0) return;
  if (byTribe < 0 && by >= 0) {
    const src = w.entities.byId.get(by);
    if (src && src.kind === KIND_KIN) byTribe = src.tribe;
  }
  if (byTribe >= 0) v.hitBy = byTribe;
  v.hp = Math.max(0, v.hp - amount);
  w.events.push({ type: 'vehicleHit', vehicle: v.id, damage: amount, by, node: v.node });
  if (v.hp <= 0) wreckVehicle(w, v);
}

/**
 * A vehicle is wrecked: a canoe sinks, its passengers thrown into the water;
 * a balloon falls with its passengers (they land when it does).
 */
export function wreckVehicle(w: World, v: Vehicle): void {
  if (wrecked(v)) return;
  v.state = VEH_WRECKED;
  v.hp = 0;
  v.timer = v.kind === KIND_CANOE ? CANOE_SINK_TICKS : BALLOON_FALL_TICKS;
  v.path = [];
  v.pathIdx = 0;
  v.pathPending = 0;
  v.goal = -1;
  v.dirX = 0;
  v.dirY = 0;
  v.drop = [];
  w.events.push({ type: 'vehicleWrecked', vehicle: v.id, kind: v.kind, tribe: v.tribe, node: v.node });
  if (v.kind === KIND_CANOE) {
    for (const id of v.passengers.slice()) {
      const k = w.entities.byId.get(id);
      if (!k || k.kind !== KIND_KIN) continue;
      leaveVehicle(w, k);
      intoWater(w, k, v.hitBy);
    }
    v.passengers = [];
  }
}

/** A wreck sinks or falls; at the end a balloon's passengers land (hurt), and the wreck is gone. */
function updateWreck(w: World, v: Vehicle): void {
  if (v.kind === KIND_BALLOON) {
    v.alt = v.timer > 0 ? idiv(v.alt * (v.timer - 1), v.timer) : 0;
    carry(w, v);
  }
  if (--v.timer > 0) return;
  for (const id of v.passengers.slice()) {
    const k = w.entities.byId.get(id);
    if (!k || k.kind !== KIND_KIN) continue;
    leaveVehicle(w, k);
    w.events.push({ type: 'landed', unit: k.id, node: k.node });
    applyDamage(w, k, FALL_DAMAGE, -1, v.hitBy, false);
    if (k.hp > 0 && isWater(w, k.node)) intoWater(w, k, v.hitBy);
  }
  v.passengers = [];
  w.events.push({ type: 'vehicleGone', vehicle: v.id, kind: v.kind, tribe: v.tribe, node: v.node });
  removeEntity(w.entities, v);
}

/**
 * Where a vehicle will be in `ticks` if it keeps on (for a fireball's aim): a
 * canoe along its path, a balloon along its heading.
 */
export function vehicleLead(w: World, v: Vehicle, ticks: number): number {
  if (v.state !== VEH_MOVING && !(v.state === VEH_UNLOADING && v.timer === 0)) return v.node;
  if (v.kind === KIND_CANOE) {
    let lead = canoePace() * ticks - (FX_ONE >> 1);
    let k = v.pathIdx;
    let node = v.node;
    while (lead > 0 && k < v.path.length) {
      node = v.path[k++]!;
      lead -= FX_ONE;
    }
    return node;
  }
  const far = balloonPace() * ticks;
  const x = (v.x + idiv(v.dirX * far, FX_ONE)) | 0, y = (v.y + idiv(v.dirY * far, FX_ONE)) | 0;
  const [f, fx, fy] = foldPosition(w.graph.n, v.face, x, y);
  return nearestNode(w.graph, f, fx, fy);
}

/** Share (per cent) of a vehicle's health left, for the HUD. */
export function vehicleHealthPercent(v: Vehicle): number {
  return Math.floor((v.hp * 100) / maxHpOf(v));
}

// ---------------------------------------------------------------------------
// The water rule

/** Free land within one step of node `u` (it, or a neighbour). */
function landNear(w: World, u: number): boolean {
  if (!isWater(w, u)) return true;
  const base = u * MAX_NEIGHBOURS;
  for (let k = 0; k < w.graph.count[u]!; k++) if (!isWater(w, w.graph.nbr[base + k]!)) return true;
  return false;
}

/**
 * A unit is thrown into the water where it is (from a wreck): with land within
 * one step it climbs out (wades to it); in deep water it has DROWN_TICKS to live.
 */
export function intoWater(w: World, k: Kin, byTribe = -1): void {
  if (!isWater(w, k.node)) return;
  if (byTribe >= 0) k.hitBy = byTribe;
  k.path = [];
  k.pathIdx = 0;
  k.pathPending = 0;
  if (landNear(w, k.node)) {
    w.events.push({ type: 'climbedOut', unit: k.id, node: k.node });
    startWadeUnit(w, k);
    return;
  }
  k.state = KIN_IDLE;
  k.drown = DROWN_TICKS;
  w.events.push({ type: 'inWater', unit: k.id, node: k.node });
}

/** A tick in deep water: it climbs out if land has come within a step, else drowns when its time is up. */
export function updateDrowning(w: World, k: Kin): void {
  if (landNear(w, k.node)) {
    k.drown = 0;
    w.events.push({ type: 'climbedOut', unit: k.id, node: k.node });
    if (isWater(w, k.node)) startWadeUnit(w, k);
    else k.state = KIN_IDLE;
    return;
  }
  if (--k.drown > 0) return;
  k.drown = 0;
  w.events.push({ type: 'drowned', unit: k.id, node: k.node });
  w.events.push({ type: 'splash', node: k.node });
  applyDamage(w, k, DEADLY, -1, k.hitBy, false);
}

void PATH_TO_LAND;
void FACING_DIRS;
void BUILDING_TYPES;
