// Fighting (stage 6, extended in stage 8): the four warriors, Kin fleeing,
// the Spiritcaller's staff, fireballs and spears in the air, the
// Truthsinger's chant, hidden Shades and sabotage, the Lookout Tower's
// garrison, and buildings wearing down, burning and collapsing.
//
// Everything here is integer and runs in entity id order. Times are plain
// tick counts (10 ticks a second); the unit numbers are in units.ts. Targets
// are picked deterministically: the nearest range band first (TARGET_BAND
// cells wide), then a unit the attacker's type is strong against, then the
// closest (squared chord length between nodes), ties to the lowest id.
//
// Fairness (stage 8): blows struck during the unit update are collected and
// dealt together after it, and conversions too, so a unit killed this tick
// still lands its own blow this tick, and neither tribe strikes first.
// Who is entranced, who chants and which Shades are hidden is worked out
// for everyone at the start of the tick, before anyone moves.

import { bfs } from './graph';
import { chord2 } from './topology';
import { PATH_GOAL, nodeHeight } from './pathfind';
import { FX_ONE, idiv, isqrt } from './fixed';
import {
  type Entity, type Kin, type Lodge, type Vehicle, KIND_BALLOON, KIND_KIN, KIND_LODGE, KIND_TREE, ROLE_CALLER, ROLE_EMBER, ROLE_KIN, ROLE_SHADE,
  ROLE_SPEAR, ROLE_TRUTH, ROLE_WANDERER, isRaptor, ORDER_AMOVE, ORDER_ATTACK, ORDER_MOVE, kinOf, placeAtNode,
} from './entities';
import {
  type World, JOB_AMOVE, JOB_ATTACK, JOB_BUILD, JOB_DANCE, JOB_FLEE, JOB_GATHER, JOB_MOVE, JOB_NONE, JOB_PRAY, JOB_TOWER, JOB_TRAIN,
  KIN_CHANTING, KIN_FIGHTING, KIN_HOME, KIN_IDLE, KIN_DANCING, KIN_MOVING, KIN_PRAYING, KIN_SABOTAGE, KIN_SPEED, KIN_TOWER, KIN_WADING, TASK_NONE,
  assignBuilder, goIdleUnit, ownUnits, requestPath, startAutoGather, startGatherAt, stepsChord2, walkUnit, within,
} from './kin';
import { applyDamage, isActive } from './spirit';
import { footprintOf, lodgeById, wreckLodge, removeSite } from './lodges';
import { BT_TOWER, BUILDING_TYPES } from './buildings';
import { igniteTree } from './trees';
import type { PlayerId } from './commands';
import {
  CHANT_HUSH_TICKS, CHANT_RANGE, EMBER_RANGE, EMBER_RELEASE_TICK, EMBER_RELOAD_TICKS, FIREBALL_BUILDING_TIMES,
  FIREBALL_BURN_DAMAGE, FIREBALL_BURN_TICKS, FIREBALL_DAMAGE, FIREBALL_DIRECT_TENTHS, FIREBALL_FLIGHT_TICKS,
  FIREBALL_SPLASH, FIREBALL_SPLASH_TENTHS, SABOTAGE_BURN_PERCENT, SABOTAGE_BURN_TICKS, SABOTAGE_TICKS, SHADE_REVEAL_TICKS,
  SHADE_SEEN_TENTHS, SHADE_SPOT_RANGE, SPEAR_DAMAGE as SPEAR_HIT, SPEAR_FLIGHT_TICKS, TARGET_BAND, TOWER_DROP_PERCENT,
  TOWER_EMBER_BONUS, TOWER_SIGHT, TOWER_SPEAR_DAMAGE, TOWER_SPEAR_RANGE, TOWER_SPEAR_RELEASE, TOWER_SPEAR_TICKS,
  TREE_BURN_TICKS, UNITS, convertTicks, RANGE_BONUS_MAX, FIREBALL_FLIGHT_MIN, FIREBALL_FLIGHT_MAX, SPEAR_FLIGHT_MIN, SPEAR_FLIGHT_MAX, KIN_CLUB_DAMAGE, KIN_CLUB_HIT_TICK, KIN_CLUB_TICKS, KIN_FIGHT_BACK_TICKS,
} from './units';
import { returnToDance } from './campfire';
import { GUARD_CALLER_RANGE, followCaller, guardFrom, guardLeashed, holding, patrolWalk, standCells } from './orders';
import { rejoinLine } from './trainline';
import { JOB_GUARDCALLER, JOB_PATROL, JOB_TRAINLINE } from './kin';
import { groundHeight, knowsLodge, rangeBonus, seesNode } from './fog';
import { VEHICLE_MELEE_TENTHS, boardSpot, canHitVehicle, damageVehicle, isVehicle, vehicleLead, wrecked } from './vehicles';
import { vehiclesOf } from './entities';

/** What a unit can fight: an enemy unit, building, or (stage 11b) canoe or balloon. */
export type Foe = Kin | Lodge | Vehicle;

/** Melee reach, in tenths of a typical grid step (a neighbouring node, diagonals included). */
export const MELEE_TENTHS = 16;
/** A Spearbearer's hit, and the ticks one strike takes (one hit a second). */
export const SPEAR_DAMAGE = SPEAR_HIT;
export const ATTACK_TICKS = 10;
/** Ticks into a strike when the hit lands (the attack sheet's thrust frame). */
export const HIT_TICK = 5;
/** The Spiritcaller's staff. */
export const STAFF_DAMAGE = 6;
/** Cells within which an idle or guarding warrior picks a fight (unless its guard order says otherwise). */
export const AUTO_RANGE = 6;
/** How far (tenths) a chase path's end may be from a building's centre point. */
export const CHASE_LODGE_SLACK = 50;
/** A fight picked up automatically is dropped once the enemy is this many cells past the warrior's range from its post. */
export const LEASH_EXTRA = 4;
/** An Emberthrower on guard only picks fights this many cells past its throwing range from its post, and drops them past its range. */
export const EMBER_GUARD_EXTRA = 2;
/** Kin flee from an enemy warrior within this many cells... */
export const FLEE_RANGE = 5;
/** ...and go back to work after this long. */
export const FLEE_TICKS = 100;
/** A building at 0 health burns this long, then collapses (the same as a sculpted wreck). */
export const BURN_TICKS = 40;
/** Largest guard radius a Guard command may give. */
export const GUARD_MAX = 20;
/** An Emberthrower that has stepped back may do so again once no enemy is within this many cells. */
export const BACK_CLEAR = 3;
/** A unit as near a building as its path gets strikes it from this many tenths of a cell (stage 8). */
export const LODGE_STUCK_REACH = 30;
/** A Truthsinger walks to within this many cells of an enemy before she chants. */
export const CHANT_APPROACH = CHANT_RANGE - 1;
/** Stage 9b: a Kin within this many cells of its Spirit Circle has nowhere left to run (it fights back when struck). */
export const KIN_HOME_STAND = 4;

export const MISSILE_FIREBALL = 1;
export const MISSILE_SPEAR = 2;

/** A fireball or a spear in the air. Part of the sim state. */
export interface Missile {
  kind: number;
  tribe: number;
  /** Who threw it. */
  by: number;
  /** What it was thrown at (a unit or building id). */
  target: number;
  /** Where it was thrown from, and where it lands (where the target stood when it was thrown). */
  from: number;
  node: number;
  /** Ticks until it lands. */
  timer: number;
  /** Stage 10: ticks its whole flight takes (it follows the distance; the client draws the arc by it). */
  flight: number;
}

/** A blow struck this tick, dealt once every unit has had its turn. */
export interface PendingHit {
  unit: Kin | null;
  lodge: Lodge | null;
  /** Stage 11b: a canoe or balloon struck (unit and lodge null). */
  vehicle?: Vehicle | null;
  amount: number;
  by: number;
  byTribe: number;
}

/** A conversion completed this tick, applied after the unit update. */
export interface PendingConvert {
  unit: Kin;
  tribe: number;
  /** The unit's tribe when the chant finished (it is skipped if that changed meanwhile). */
  from: number;
  by: number;
}

/** Roles that fight (and that Kin flee from). Stage 12: not a Night Raptor (it hunts on its own). */
export function isWarrior(e: Kin): boolean {
  return e.role >= ROLE_SPEAR && e.role <= ROLE_SHADE;
}

/**
 * Whether a unit of `tribe` can see `e`: everything but an enemy Shade that
 * is hidden (stage 12: or an enemy under a Mist Veil, by the same rules).
 */
export function canSee(tribe: number, e: Kin): boolean {
  return !(e.hidden && (e.role === ROLE_SHADE || e.veil > 0) && e.tribe !== tribe);
}

/** Stage 12: whether `kin` can strike `t` at all: a Night Raptor only from range (an Emberthrower, or anyone in a tower). */
export function canStrike(kin: Kin, t: { kind: number; role?: number }): boolean {
  if (t.kind !== KIND_KIN || !isRaptor(t as Kin)) return true;
  return kin.role === ROLE_EMBER || kin.state === KIN_TOWER;
}

/**
 * Stage 10: whether a unit of `tribe` can see unit `e`: not a hidden enemy
 * Shade (canSee), and (fog of war) standing on a node its tribe sees now.
 */
export function seen(w: World, tribe: number, e: Kin): boolean {
  return canSee(tribe, e) && (e.tribe === tribe || seesNode(w, tribe, e.node));
}

/**
 * Whether `e` can be attacked by a unit of `tribe`. The Spirit Circle can't
 * be damaged yet. Stage 10: an enemy unit only if `tribe` sees it now (fog
 * of war); a building only if `tribe` has seen it (it remembers it).
 */
export function isEnemyOf(tribe: number, e: Entity | undefined, w: World): e is Foe {
  if (!e || e.dead) return false;
  if (e.kind === KIND_KIN) {
    return e.tribe >= 0 && e.tribe !== tribe && e.role !== ROLE_WANDERER && isActive(e) && e.state !== KIN_HOME
      && e.state !== KIN_TOWER && seen(w, tribe, e);
  }
  if (e.kind === KIND_LODGE) return e.tribe !== tribe && !e.wreck && knowsLodge(w, tribe, e);
  // Stage 11b: an enemy canoe or balloon, not wrecked, where the tribe sees it now.
  if (isVehicle(e)) return e.tribe !== tribe && !wrecked(e) && seesNode(w, tribe, e.node);
  return false;
}

/** isEnemyOf for a unit (a plain boolean, so the unit keeps its type). */
function enemyUnit(tribe: number, e: Kin, w: World): boolean {
  return isEnemyOf(tribe, e, w);
}

/** Squared chord from a node to an entity (a building: its nearest footprint node). */
function distTo(w: World, from: number, e: Foe): number {
  if (e.kind !== KIND_LODGE) return chord2(w.graph.topo, from, e.node);
  return chord2(w.graph.topo, from, nearestFootprint(w, from, e));
}

/** A building's footprint node nearest `from`. */
function nearestFootprint(w: World, from: number, l: Lodge): number {
  let best = l.node, bestD = 0x7fffffff;
  for (const u of footprintOf(w, l)) {
    const d = chord2(w.graph.topo, from, u);
    if (d < bestD) { best = u; bestD = d; }
  }
  return best;
}

function inReach(w: World, kin: Kin, t: Foe): boolean {
  // Stage 12: no melee reaches a Night Raptor.
  if (t.kind === KIND_KIN && isRaptor(t)) return false;
  // Stage 11b: a canoe from the land beside it (its hull is long); a balloon never.
  if (isVehicle(t)) return t.kind !== KIND_BALLOON && distTo(w, kin.node, t) <= stepsChord2(w.graph, VEHICLE_MELEE_TENTHS);
  return distTo(w, kin.node, t) <= stepsChord2(w.graph, MELEE_TENTHS);
}

/**
 * Stage 8: a unit whose path to a building has ended as near as it can get
 * (other buildings or water round it) strikes it from up to LODGE_STUCK_REACH
 * tenths away, rather than walking the same path again for ever.
 */
function atLodge(w: World, k: Kin, t: Foe): boolean {
  if (t.kind !== KIND_LODGE) return false;
  // (Once striking it from there, it keeps on.)
  const there = k.state === KIN_FIGHTING ? k.target === t.id
    // (A walk toward this building that has ended: not a fresh order with no path yet.)
    : k.state === KIN_MOVING && !k.pathPending && k.path.length > 0 && k.pathIdx >= k.path.length
      && k.goalNode >= 0 && within(w.graph, k.goalNode, t.node, CHASE_LODGE_SLACK);
  return there && distTo(w, k.node, t) <= stepsChord2(w.graph, LODGE_STUCK_REACH);
}

/** Squared chords of `cells` plus each possible high-ground bonus (0 to RANGE_BONUS_MAX). */
function bonusRanges(w: World, cells: number): number[] {
  const out: number[] = [];
  for (let b = 0; b <= RANGE_BONUS_MAX; b++) out.push(stepsChord2(w.graph, (cells + b) * 10));
  return out;
}

/** Stage 10: a ranged attack's reach (cells) from node `from` at `t`: `cells` plus the high-ground bonus. */
export function reachAt(w: World, from: number, cells: number, t: Foe): number {
  return cells + rangeBonus(groundHeight(w, from), groundHeight(w, t.node));
}

/** Squared chords of the range bands (TARGET_BAND cells each), per graph. */
const bandCache = new WeakMap<object, number[]>();
function bandOf(w: World, d: number): number {
  let bands = bandCache.get(w.graph);
  if (!bands) {
    bands = [];
    for (let b = 1; b <= 20; b++) bands.push(stepsChord2(w.graph, TARGET_BAND * 10 * b));
    bandCache.set(w.graph, bands);
  }
  for (let b = 0; b < bands.length; b++) if (d <= bands[b]!) return b;
  return bands.length;
}

/** Whether a unit of `tribe` other than `self` stands within a fireball's splash of node `u`. */
function ownNear(w: World, tribe: number, self: Kin, u: number): boolean {
  const r2 = stepsChord2(w.graph, FIREBALL_SPLASH_TENTHS);
  for (const e of kinOf(w.entities)) {
    if (e === self || e.tribe !== tribe || !isActive(e) || e.state === KIN_HOME || e.state === KIN_TOWER) continue;
    if (chord2(w.graph.topo, u, e.node) <= r2) return true;
  }
  return false;
}

/**
 * The enemy `kin` would pick within `cells` of node `from`: units first (the
 * nearest band, then one its type is strong against, then the closest, then
 * the lowest id); buildings too when `buildings` (and no unit is in range).
 * An Emberthrower (`safe`) passes over units with one of its own beside them.
 */
export function nearestEnemy(w: World, kin: Kin, from: number, cells: number, buildings: boolean, safe = false): Foe | null {
  // Stage 10: a ranged unit (an Emberthrower, or anyone throwing from a
  // tower) reaches further at targets below it (rangeBonus).
  const ranged = kin.role === ROLE_EMBER || kin.state === KIN_TOWER;
  const hFrom = ranged ? groundHeight(w, from) : 0;
  const reach2 = ranged ? bonusRanges(w, cells) : null;
  const r2 = stepsChord2(w.graph, (ranged ? cells + RANGE_BONUS_MAX : cells) * 10);
  const fits = (d: number, node: number) => !reach2 || d <= reach2[rangeBonus(hFrom, groundHeight(w, node))]!;
  const strong = UNITS[kin.role]?.strong ?? [];
  let best: Foe | null = null;
  let bestD = 0, bestBand = 0, bestWeak = 0;
  const tribe = kin.tribe;
  const dir = w.graph.topo.dir;
  const fx = dir[from * 3]!, fy = dir[from * 3 + 1]!, fz = dir[from * 3 + 2]!;
  for (const e of kinOf(w.entities)) {
    // Cheap tests first (own side, then range), the full enemy test last: the
    // same answer as testing in any order, since none of them changes anything.
    if (e.tribe === tribe || e.tribe < 0) continue;
    const n3 = e.node * 3;
    const dx = fx - dir[n3]!, dy = fy - dir[n3 + 1]!, dz = fz - dir[n3 + 2]!;
    const d = dx * dx + dy * dy + dz * dz; // chord2(from, e.node)
    if (d > r2 || !fits(d, e.node)) continue;
    if (!enemyUnit(tribe, e, w)) continue;
    if (!ranged && isRaptor(e)) continue; // stage 12: only from range
    const band = bandOf(w, d);
    const weak = strong.includes(e.role) ? 0 : 1;
    if (best && (band > bestBand || (band === bestBand && (weak > bestWeak || (weak === bestWeak && d >= bestD))))) continue;
    if (safe && ownNear(w, kin.tribe, kin, e.node)) continue;
    best = e; bestD = d; bestBand = band; bestWeak = weak;
  }
  if (best) return best;
  // Stage 11b: then an enemy canoe or balloon it can hit (a balloon only from range).
  const vehicles = vehiclesOf(w.entities);
  if (vehicles.length > 0) {
    for (const e of vehicles) {
      if (e.tribe === tribe) continue;
      const d = chord2(w.graph.topo, from, e.node);
      if (d > r2 || !fits(d, e.node) || !isEnemyOf(tribe, e, w) || !canHitVehicle(w, kin, e)) continue;
      if (!best || d < bestD) { best = e; bestD = d; }
    }
    if (best) return best;
  }
  if (!buildings) return best;
  for (const e of w.entities.list) {
    if (e.kind !== KIND_LODGE || !isEnemyOf(kin.tribe, e, w)) continue;
    // A Shade leaves alone a building already burning from sabotage.
    if (kin.role === ROLE_SHADE && e.fire > 0) continue;
    const d = distTo(w, from, e);
    if (d <= r2 && fits(d, e.node) && (!best || d < bestD)) { best = e; bestD = d; }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Orders

function nodeAt(w: World, face: unknown, i: unknown, j: unknown): number {
  const n = w.graph.n;
  const ok = (v: unknown): v is number => typeof v === 'number' && (v | 0) === v;
  if (!ok(face) || !ok(i) || !ok(j) || face < 0 || face > 5 || i < 0 || j < 0 || i >= n || j >= n) return -1;
  return w.graph.topo.uniqueOf[(face * n + j) * n + i]!;
}

function fighters(w: World, player: PlayerId, units: unknown): Kin[] {
  return ownUnits(w, player, units).filter(isWarrior);
}

/** Stage 9b: Attack and AttackMove take Kin too (they fight with their clubs). */
function fightersAndKin(w: World, player: PlayerId, units: unknown): Kin[] {
  return ownUnits(w, player, units).filter(canFight);
}

/** Whether a unit can be ordered to attack: a warrior, or (stage 9b) a Kin. */
export function canFight(k: Kin): boolean {
  return isWarrior(k) || k.role === ROLE_KIN;
}

function clearOrders(k: Kin): void {
  k.jobTree = -1;
  k.site = -1;
  k.task = TASK_NONE;
  k.spell = 0;
  k.castTimer = -1;
  k.target = -1;
  k.amove = -1;
  k.speedCap = 0;
}

/**
 * Attack: the player's warriors (and, stage 9b, Kin) among `units` go for an
 * enemy unit or building (a Shade sabotages a building; a Kin clubs it).
 */
export function orderAttack(w: World, player: PlayerId, units: unknown, target: unknown, queued = false): void {
  if (typeof target !== 'number' || (target | 0) !== target) return;
  const units2 = fightersAndKin(w, player, units);
  if (units2.length === 0) return;
  const foe = w.entities.byId.get(target);
  if (!isEnemyOf(units2[0]!.tribe, foe, w)) return;
  for (const k of units2) {
    // (Stage 11b: only those that can reach a balloon go for it.)
    if (foe.kind === KIND_BALLOON && !canHitVehicle(w, k, foe)) continue;
    if (!canStrike(k, foe)) continue; // stage 12: a Night Raptor only from range
    if (queued && busy(k)) {
      k.orders.push(ORDER_ATTACK, target);
      continue;
    }
    k.orders = [];
    startAttack(k, target);
  }
}

function startAttack(k: Kin, target: number): void {
  if (k.role === ROLE_KIN) kinTakesUp(k);
  clearOrders(k);
  k.job = JOB_ATTACK;
  k.target = target;
  k.post = -1;
  k.jobNode = -1;
  if (k.state !== KIN_WADING) k.state = KIN_IDLE;
}

/** Whether a unit still has an order under way (so a queued one waits its turn). */
export function busy(k: Kin): boolean {
  return k.job === JOB_MOVE || k.job === JOB_AMOVE || k.job === JOB_ATTACK || k.orders.length > 0;
}

/** Spots for `count` units around `target` (each its own, on land outside buildings). */
function spotsAround(w: World, target: number, count: number): number[] {
  const spots: number[] = [];
  if (w.heights.length > 0) {
    bfs(w.graph, target, 30, (u) => {
      if (nodeHeightOf(w, u) <= 0) return false;
      if (!w.blocked[u]) spots.push(u);
      return true;
    }, count * 4);
  }
  return spots;
}

function nodeHeightOf(w: World, u: number): number {
  return w.heights[w.graph.g0[u]!]!;
}

/** AttackMove: walk to a point, fighting any enemy (units, then buildings) met on the way. */
export function orderAttackMove(w: World, player: PlayerId, units: unknown, face: unknown, i: unknown, j: unknown, queued = false): void {
  const target = nodeAt(w, face, i, j);
  if (target < 0) return;
  const units2 = fightersAndKin(w, player, units);
  if (units2.length === 0) return;
  const spots = spotsAround(w, target, units2.length);
  units2.forEach((k, n) => {
    const spot = spots.length > 0 ? spots[n % spots.length]! : target;
    if (queued && busy(k)) {
      k.orders.push(ORDER_AMOVE, spot);
      return;
    }
    k.orders = [];
    startAttackMove(w, k, spot);
  });
}

function startAttackMove(w: World, k: Kin, spot: number): void {
  if (k.role === ROLE_KIN) kinTakesUp(k);
  clearOrders(k);
  k.job = JOB_AMOVE;
  k.amove = spot;
  k.jobNode = spot;
  k.post = -1;
  k.state = KIN_MOVING;
  requestPath(w, k, spot, PATH_GOAL, 0);
}

/**
 * The next queued order (Shift), once the one before is done. Returns
 * whether one was started.
 */
export function nextQueued(w: World, k: Kin): boolean {
  while (k.orders.length >= 2) {
    const kind = k.orders.shift()!;
    const arg = k.orders.shift()!;
    if (kind === ORDER_MOVE) {
      clearOrders(k);
      k.job = JOB_MOVE;
      k.jobNode = arg;
      k.post = -1;
      k.guard = 0;
      k.state = KIN_MOVING;
      requestPath(w, k, arg, PATH_GOAL, 0);
      return true;
    }
    if (kind === ORDER_AMOVE && canFight(k)) {
      startAttackMove(w, k, arg);
      return true;
    }
    if (kind === ORDER_ATTACK && canFight(k) && isEnemyOf(k.tribe, w.entities.byId.get(arg), w)) {
      startAttack(k, arg);
      return true;
    }
  }
  k.orders = [];
  return false;
}

/** Guard: stand at a point and fight enemies within `radius` cells, then come back. */
export function orderGuard(w: World, player: PlayerId, units: unknown, face: unknown, i: unknown, j: unknown, radius: unknown): void {
  const target = nodeAt(w, face, i, j);
  if (target < 0 || typeof radius !== 'number' || (radius | 0) !== radius || radius < 1 || radius > GUARD_MAX) return;
  const units2 = fighters(w, player, units);
  if (units2.length === 0) return;
  const spots = spotsAround(w, target, units2.length);
  units2.forEach((k, n) => {
    clearOrders(k);
    k.orders = [];
    k.job = JOB_NONE;
    k.guard = radius;
    k.post = spots.length > 0 ? spots[n % spots.length]! : target;
    k.jobNode = k.post;
    k.state = KIN_MOVING;
    requestPath(w, k, k.post, PATH_GOAL, 0);
  });
}

// ---------------------------------------------------------------------------
// The start of each tick: who is hidden, who chants, who is entranced

/**
 * Works out, for every unit at once and before anyone acts: which Shades the
 * enemy can't see, which Truthsingers chant, and who their chants entrance.
 * Counters (revealed, hushed) run down here too.
 */
export function prepareCombat(w: World): void {
  const units: Kin[] = [];
  const singers: Kin[] = [];
  const shades: Kin[] = [];
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead) continue;
    if (e.reveal > 0) e.reveal--;
    if (e.hush > 0) e.hush--;
    if (e.ward > 0) e.ward--;
    // Stage 12: a Mist Veil wears off, or breaks as its unit fights.
    if (e.veil > 0) {
      if (--e.veil === 0 || e.state === KIN_FIGHTING || e.state === KIN_SABOTAGE || e.state === KIN_CHANTING) breakVeil(w, e);
    }
    if (e.role !== ROLE_SHADE && e.veil === 0) e.hidden = 0;
    e.trance = 0;
    e.chant = 0;
    if (!isActive(e) || e.state === KIN_HOME) continue;
    units.push(e);
    // (A Truthsinger panicking, knocked down or sinking can't chant.)
    if (e.role === ROLE_TRUTH && e.tribe >= 0 && e.panic === 0 && e.stun === 0 && e.sink === 0) singers.push(e);
    else if (e.role === ROLE_SHADE && e.tribe >= 0) shades.push(e);
    // Stage 12: veiled units hide by the Shades' rules.
    if (e.veil > 0 && e.role !== ROLE_SHADE && e.tribe >= 0) shades.push(e);
  }
  const topo = w.graph.topo;
  // Shades: hidden unless close to an enemy, striking, or watched.
  if (shades.length > 0) {
    const seen2 = stepsChord2(w.graph, SHADE_SEEN_TENTHS);
    const spot2 = stepsChord2(w.graph, SHADE_SPOT_RANGE * 10);
    const sight2 = stepsChord2(w.graph, TOWER_SIGHT * 10);
    const towers: { tribe: number; node: number; r2: number }[] = [];
    for (const e of w.entities.list) {
      if (e.kind !== KIND_LODGE || e.dead || e.wreck || !e.built || e.btype !== BT_TOWER) continue;
      towers.push({ tribe: e.tribe, node: e.node, r2: e.garrison >= 0 ? sight2 : spot2 });
    }
    for (const s of shades) {
      let seen = s.reveal > 0 || s.state === KIN_FIGHTING || s.state === KIN_SABOTAGE;
      for (let k = 0; !seen && k < units.length; k++) {
        const e = units[k]!;
        if (e.tribe < 0 || e.tribe === s.tribe) continue;
        const d = chord2(topo, s.node, e.node);
        if (d <= seen2 || (e.role === ROLE_TRUTH && d <= spot2)) seen = true;
      }
      for (let k = 0; !seen && k < towers.length; k++) {
        const t = towers[k]!;
        if (t.tribe !== s.tribe && chord2(topo, s.node, t.node) <= t.r2) seen = true;
      }
      if (s.hidden && seen) w.events.push({ type: 'revealed', unit: s.id, node: s.node });
      s.hidden = seen ? 0 : 1;
    }
  }
  if (singers.length === 0) return;
  // Truthsingers: chant when something to chant at is in range, unless
  // hushed, walking under a plain move, or an enemy Truthsinger is in range
  // too (they cancel each other).
  const range2 = stepsChord2(w.graph, CHANT_RANGE * 10);
  for (const s of singers) {
    if (s.hush > 0 || s.trance || s.job === JOB_MOVE || s.job === JOB_TOWER || s.state === KIN_WADING) continue;
    let subject = false, rival = false;
    for (const e of units) {
      if (e === s || e.tribe === s.tribe) continue;
      if (e.state === KIN_TOWER && e.role !== ROLE_TRUTH) continue;
      if (chord2(topo, s.node, e.node) > range2) continue;
      if (e.role === ROLE_TRUTH && e.tribe >= 0 && e.hush === 0) { rival = true; break; }
      // Only someone she could win over sets her chanting (not an Emberthrower alone, say).
      if (convertTicks(e.role) > 0 && e.ward === 0 && seen(w, s.tribe, e)) subject = true;
    }
    if (subject && !rival) s.chant = 1;
  }
  // The entranced: enemy Spearbearers and Emberthrowers within a chanting singer's range.
  for (const s of singers) {
    if (!s.chant) continue;
    for (const e of units) {
      if (e.tribe < 0 || e.tribe === s.tribe || (e.role !== ROLE_SPEAR && e.role !== ROLE_EMBER) || e.ward > 0) continue;
      if (chord2(topo, s.node, e.node) <= range2) e.trance = 1;
    }
  }
}

/** Stage 12: a Mist Veil ends (it wore off, or its unit struck): seen at once. */
export function breakVeil(w: World, k: Kin): void {
  if (k.veil === 0 && !(k.hidden && k.role !== ROLE_SHADE)) return;
  k.veil = 0;
  if (k.role !== ROLE_SHADE) {
    if (k.hidden) w.events.push({ type: 'veilEnd', unit: k.id, node: k.node });
    k.hidden = 0;
  }
}

// ---------------------------------------------------------------------------
// Blows: collected during the unit update, dealt after it

/** Deals (or, during the unit update, collects) a blow to a unit. */
export function hitUnit(w: World, k: Kin, amount: number, by: number): void {
  if (w.hits) {
    w.hits.push({ unit: k, lodge: null, amount, by, byTribe: -1 });
    return;
  }
  applyDamage(w, k, amount, by, -1);
}

/** Deals (or collects) a blow to a building. */
export function hitBuilding(w: World, l: Lodge, amount: number, by: number): void {
  if (w.hits) {
    w.hits.push({ unit: null, lodge: l, amount, by, byTribe: -1 });
    return;
  }
  damageBuilding(w, l, amount, by);
}

/** Stage 11b: deals (or collects) a blow to a canoe or balloon. */
export function hitVehicle(w: World, v: Vehicle, amount: number, by: number): void {
  if (w.hits) {
    w.hits.push({ unit: null, lodge: null, vehicle: v, amount, by, byTribe: -1 });
    return;
  }
  damageVehicle(w, v, amount, by);
}

/** Deals this tick's collected blows, then its conversions, in the order they came. */
export function resolveCombat(w: World): void {
  const hits = w.hits ?? [];
  w.hits = null;
  for (const h of hits) {
    if (h.unit) applyDamage(w, h.unit, h.amount, h.by, h.byTribe);
    else if (h.lodge && !h.lodge.dead) damageBuilding(w, h.lodge, h.amount, h.by);
    else if (h.vehicle && !h.vehicle.dead) damageVehicle(w, h.vehicle, h.amount, h.by, h.byTribe);
  }
  const converts = w.converts;
  w.converts = [];
  for (const c of converts) {
    if (c.unit.dead || !isActive(c.unit) || c.unit.tribe !== c.from) continue;
    convertUnit(w, c.unit, c.tribe, c.by, true);
  }
}

/**
 * What being hurt does to a unit besides its health: it stops chanting (a
 * direct hit) or sabotaging; stage 9b: a Kin struck by an enemy at its side
 * (`by`) fights back if it can't flee, else runs (kinStruck).
 */
export function onHurt(w: World, k: Kin, direct = true, by = -1): void {
  if (isRaptor(k)) return; // stage 12: it keeps hunting
  if (k.role === ROLE_KIN) kinStruck(w, k, by);
  else if (isWarrior(k) && (k.job === JOB_PRAY || k.job === JOB_DANCE)) warriorStopsPraying(k);
  // Stage 9: only a direct hit hushes a Truthsinger (not splash), and never one under a Spirit Ward.
  if (k.role === ROLE_TRUTH && isActive(k) && direct && k.ward === 0) {
    // (Shown only when it breaks off a chant, not for every blow in a fight.)
    if (k.state === KIN_CHANTING) w.events.push({ type: 'hushed', unit: k.id, node: k.node });
    k.hush = CHANT_HUSH_TICKS;
    k.convert = 0;
    if (k.state === KIN_CHANTING) k.state = KIN_IDLE;
  }
  if (k.state === KIN_SABOTAGE) {
    // Interrupted: it turns to fight.
    k.state = KIN_IDLE;
    k.target = -1;
    if (k.job === JOB_ATTACK) {
      k.job = JOB_NONE;
      k.post = k.node;
    }
  }
}

/**
 * Stage 9c: a warrior hurt while praying or dancing (or on its way) gets up and
 * is an idle warrior again, guarding its prayer or dance spot: it picks up the nearest
 * enemy within AUTO_RANGE as any idle warrior does, and comes back to stand
 * there after the fight (it doesn't kneel again on its own).
 */
function warriorStopsPraying(k: Kin): void {
  k.job = JOB_NONE;
  k.site = -1;
  k.post = -1; // currentTarget sets the post to jobNode, the prayer or dance spot
  k.guard = 0;
  if (k.state === KIN_PRAYING || k.state === KIN_DANCING || k.state === KIN_MOVING) {
    k.state = KIN_IDLE;
    stand(k);
  }
}

/**
 * Brings a unit into `tribe`: a Wanderer becomes a Kin; anything else keeps
 * its role and health. Its orders are dropped.
 */
export function convertUnit(w: World, k: Kin, tribe: number, by: number, chant: boolean): void {
  // (Stage 12: one entranced by a Trance Song is won from its own tribe, for good.)
  const from = k.song > 0 ? k.songTribe : k.tribe;
  const role = k.role;
  if (k.role === ROLE_WANDERER) k.role = ROLE_KIN;
  k.tribe = tribe;
  k.song = 0;
  k.songTribe = -1;
  k.veil = 0;
  k.convert = 0;
  k.jobNode = -1;
  k.jobTree = -1;
  k.site = -1;
  k.task = TASK_NONE;
  k.target = -1;
  k.amove = -1;
  k.post = -1;
  k.guard = 0;
  k.orders = [];
  k.speedCap = 0;
  k.hitBy = -1;
  k.flee = 0;
  k.fleeJob = JOB_NONE;
  k.fleeRef = -1;
  k.fightBack = 0;
  k.backed = 0;
  k.hidden = 0;
  // Stage 10: its stance and patrol are its old tribe's.
  k.stand = 0;
  k.patrol = [];
  k.patrolIdx = 0;
  w.events.push({ type: 'converted', unit: k.id, tribe, node: k.node, from, role, by, chant });
  if (from >= 0 || chant) {
    // Won in a fight: it stands where it is for now.
    k.job = JOB_NONE;
    if (k.state !== KIN_WADING) {
      k.state = KIN_IDLE;
      k.path = [];
      k.pathIdx = 0;
    }
    k.timer = 5;
  }
}

// ---------------------------------------------------------------------------
// Missiles

function launch(w: World, k: Kin, kind: number, t: Foe): void {
  const aim = t.kind === KIND_LODGE ? nearestFootprint(w, k.node, t) : t.node;
  // Stage 10: the flight follows the distance (a longer throw from high ground flies longer).
  const flight = flightTicks(w, kind, k.node, aim);
  const node = t.kind === KIND_LODGE ? aim : kind !== MISSILE_FIREBALL ? t.node
    : t.kind === KIND_KIN ? leadNode(t, flight) : vehicleLead(w, t, flight);
  w.missiles.push({ kind, tribe: k.tribe, by: k.id, target: t.id, from: k.node, node, timer: flight, flight });
  w.events.push({ type: 'throw', unit: k.id, kind, from: k.node, node, target: t.id, flight, tribe: k.tribe });
}

/**
 * Stage 10: ticks a missile flies from `from` to `to`: in proportion to the
 * distance, FIREBALL_FLIGHT_TICKS at the Emberthrower's flat range (a spear:
 * SPEAR_FLIGHT_TICKS at the tower's), between the MIN and MAX flight times.
 */
export function flightTicks(w: World, kind: number, from: number, to: number): number {
  const cell = isqrt(stepsChord2(w.graph, 10));
  const tenths = cell > 0 ? idiv(isqrt(chord2(w.graph.topo, from, to)) * 10, cell) : 0;
  if (kind === MISSILE_FIREBALL) {
    const t = idiv(tenths * FIREBALL_FLIGHT_TICKS + EMBER_RANGE * 10 - 1, EMBER_RANGE * 10);
    return Math.max(FIREBALL_FLIGHT_MIN, Math.min(FIREBALL_FLIGHT_MAX, t));
  }
  const t = idiv(tenths * SPEAR_FLIGHT_TICKS + TOWER_SPEAR_RANGE * 10 - 1, TOWER_SPEAR_RANGE * 10);
  return Math.max(SPEAR_FLIGHT_MIN, Math.min(SPEAR_FLIGHT_MAX, t));
}

/**
 * Where a walking target will be when a fireball lands, if it keeps to its
 * path: the thrower aims ahead along it, a node per grid step covered in the
 * flight. A target that stops or turns is missed.
 */
function leadNode(t: Kin, flight: number): number {
  if (t.state !== KIN_MOVING || t.pathIdx >= t.path.length) return t.node;
  const pct = UNITS[t.role]?.speed ?? 100;
  let lead = idiv(KIN_SPEED * pct * flight, 100) - (FX_ONE >> 1);
  let k = t.pathIdx;
  let node = t.node;
  while (lead > 0 && k < t.path.length) {
    node = t.path[k++]!;
    lead -= FX_ONE;
  }
  return node;
}

/** Moves missiles on; those landing hit what is there. */
export function updateMissiles(w: World): void {
  if (w.missiles.length === 0) return;
  let n = 0;
  const landed: Missile[] = [];
  for (const m of w.missiles) {
    if (--m.timer > 0) w.missiles[n++] = m;
    else landed.push(m);
  }
  w.missiles.length = n;
  for (const m of landed) {
    if (m.kind === MISSILE_FIREBALL) fireballLands(w, m);
    else spearLands(w, m);
  }
}

/** Whether a unit can be caught by a fireball's burst (not inside a building, not already down). */
function inTheOpen(e: Kin): boolean {
  return isActive(e) && e.state !== KIN_HOME && e.state !== KIN_TOWER;
}

function fireballLands(w: World, m: Missile): void {
  const topo = w.graph.topo;
  const direct2 = stepsChord2(w.graph, FIREBALL_DIRECT_TENTHS);
  const splash2 = stepsChord2(w.graph, FIREBALL_SPLASH_TENTHS);
  let hit = false;
  // A building thrown at: triple damage if the fireball lands on it (it can't move), and it catches fire.
  const t = w.entities.byId.get(m.target);
  if (t && t.kind === KIND_LODGE && !t.dead && !t.wreck && footprintOf(w, t).includes(m.node)) {
    damageBuilding(w, t, FIREBALL_DAMAGE * FIREBALL_BUILDING_TIMES, m.by);
    igniteLodge(t, FIREBALL_BURN_DAMAGE, FIREBALL_BURN_TICKS);
    hit = true;
  }
  // Stage 11b: a canoe or balloon thrown at takes the building blow if it is
  // still where it lands; any other canoe in the burst (own ones too) the splash.
  const vehicles = vehiclesOf(w.entities);
  for (const v of vehicles) {
    if (wrecked(v)) continue;
    const d = chord2(topo, m.node, v.node);
    if (v.id === m.target && d <= direct2) {
      damageVehicle(w, v, FIREBALL_DAMAGE * FIREBALL_BUILDING_TIMES, m.by, m.tribe);
      hit = true;
    } else if (v.kind !== KIND_BALLOON && d <= splash2) damageVehicle(w, v, FIREBALL_SPLASH, m.by, m.tribe);
  }
  // Everyone in the burst, own tribe and Wanderers included: the full blow
  // to the unit it was thrown at if it is still there, splash to the rest.
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead || !inTheOpen(e)) continue;
    const d = chord2(topo, m.node, e.node);
    if (d > splash2) continue;
    const square = e.id === m.target && d <= direct2;
    if (square) hit = true;
    applyDamage(w, e, square ? FIREBALL_DAMAGE : FIREBALL_SPLASH, m.by, m.tribe, square);
  }
  // A grown tree right where it lands burns down to a stump (the fire doesn't spread).
  for (const e of w.entities.list) {
    if (e.kind !== KIND_TREE || e.dead || chord2(topo, m.node, e.node) > direct2) continue;
    if (igniteTree(e, TREE_BURN_TICKS)) w.events.push({ type: 'treeBurn', tree: e.id, node: e.node });
  }
  w.events.push({ type: 'missileHit', kind: m.kind, node: m.node, hit, tribe: m.tribe });
}

function spearLands(w: World, m: Missile): void {
  // A spear follows its target (it is thrown at a unit in range): it hits if the target is still there to hit.
  const t = w.entities.byId.get(m.target);
  let hit = false;
  if (t && t.kind === KIND_KIN && !t.dead && inTheOpen(t)) {
    applyDamage(w, t, TOWER_SPEAR_DAMAGE, m.by, m.tribe);
    hit = true;
  } else if (isVehicle(t) && !wrecked(t)) {
    // Stage 11b: canoes and balloons too.
    damageVehicle(w, t, TOWER_SPEAR_DAMAGE, m.by, m.tribe);
    hit = true;
  }
  w.events.push({ type: 'missileHit', kind: m.kind, node: t && !t.dead ? t.node : m.node, hit, tribe: m.tribe });
}

// ---------------------------------------------------------------------------
// Warriors

/** Range (cells) within which this warrior picks fights right now: 0 while on a plain move or an Attack order. */
function acquireRange(k: Kin): number {
  if (k.job === JOB_AMOVE || k.job === JOB_PATROL) return AUTO_RANGE;
  // Stage 10: guarding the Spiritcaller (counted from her; orders.ts).
  if (k.job === JOB_GUARDCALLER) return GUARD_CALLER_RANGE;
  if (k.job !== JOB_NONE) return 0;
  const r = k.guard > 0 ? k.guard : AUTO_RANGE;
  // Emberthrowers on guard hold back: they pick fights only a little past their reach.
  return k.role === ROLE_EMBER && k.post >= 0 ? Math.min(r, EMBER_RANGE + EMBER_GUARD_EXTRA) : r;
}

/** How far past its post a fight picked up on guard may go before it is dropped. */
function leashRange(k: Kin): number {
  const r = k.guard > 0 ? k.guard : AUTO_RANGE;
  return k.role === ROLE_EMBER ? Math.min(r, EMBER_RANGE + EMBER_GUARD_EXTRA) : r + LEASH_EXTRA;
}

/** leashRange, plus (stage 10) an Emberthrower's high-ground bonus from its post at `t`. */
function leashOf(w: World, k: Kin, t: Foe): number {
  return k.role === ROLE_EMBER ? reachAt(w, k.post, leashRange(k), t) : leashRange(k);
}

/** Ticks one melee strike of this unit takes (stage 9b: a Kin's club is slower; every warrior's is ATTACK_TICKS). */
export function strikeTicks(k: Kin): number {
  return k.role === ROLE_KIN ? KIN_CLUB_TICKS : ATTACK_TICKS;
}

/** Ticks into a strike when its blow lands. */
export function strikeHitTick(k: Kin): number {
  return k.role === ROLE_KIN ? KIN_CLUB_HIT_TICK : HIT_TICK;
}

/** One tick of a melee strike: the blow lands strikeHitTick ticks in (HIT_TICK for warriors). */
function strike(w: World, k: Kin, t: Foe, dmg: number): void {
  const period = strikeTicks(k);
  if (--k.atkTimer === period - strikeHitTick(k)) {
    if (t.kind === KIND_KIN) hitUnit(w, t, dmg, k.id);
    else if (t.kind === KIND_LODGE) hitBuilding(w, t, dmg, k.id);
    else hitVehicle(w, t, dmg, k.id);
    if (k.role === ROLE_SHADE) k.reveal = SHADE_REVEAL_TICKS;
    if (k.veil > 0) breakVeil(w, k); // stage 12: striking ends a Mist Veil
  }
  if (k.atkTimer <= 0) k.atkTimer = period;
}

function stand(k: Kin): void {
  k.path = [];
  k.pathIdx = 0;
}

/** Walks toward a target (re-planning only when it has moved well away from the path's end). */
function approach(w: World, k: Kin, t: Foe): void {
  if (k.state === KIN_FIGHTING || k.state === KIN_CHANTING) k.state = KIN_IDLE;
  // Stage 10: standing its ground, a unit never walks after a target: it lets it go.
  if (holding(k)) {
    if (k.target === t.id) k.target = -1;
    if (k.state === KIN_MOVING && k.job !== JOB_AMOVE && k.job !== JOB_PATROL && k.job !== JOB_GUARDCALLER) {
      k.state = KIN_IDLE;
      stand(k);
    }
    return;
  }
  // (Stage 11b: a canoe is struck from the land nearest it.)
  const spot = isVehicle(t) ? boardSpot(w, t) : t.node;
  const goal = spot >= 0 ? spot : t.node;
  // A building's centre is inside it, so the path ends at the nearest free
  // point outside, up to CHASE_LODGE_SLACK tenths away: only a moving unit
  // needs the path re-planned when it drifts (stage 7 fix: re-planning every
  // tick froze units chasing big buildings).
  const slack = t.kind === KIND_LODGE ? CHASE_LODGE_SLACK : 20;
  const far = k.goalNode < 0 || !within(w.graph, k.goalNode, goal, slack);
  if (!k.pathPending && (k.state !== KIN_MOVING || far || k.pathIdx >= k.path.length)) {
    k.state = KIN_MOVING;
    // A unit is chased right up to its own point (stage 8: stopping one short
    // could leave the chaser on a diagonal, just out of reach); the walk stops
    // as soon as it is in reach, as that is checked first each tick.
    requestPath(w, k, goal, PATH_GOAL, t.kind === KIND_LODGE ? 1 : 0);
  }
  if (k.state === KIN_MOVING) walkUnit(w, k);
}

/** Closes in on the target, or strikes it once in reach (Spearbearers, Shades, and the staffs' swats). */
function engage(w: World, k: Kin, t: Foe, dmg: number): void {
  if (inReach(w, k, t) || atLodge(w, k, t)) {
    if (k.role === ROLE_SHADE && t.kind === KIND_LODGE) {
      startSabotage(w, k, t);
      return;
    }
    if (k.state !== KIN_FIGHTING) {
      k.state = KIN_FIGHTING;
      k.atkTimer = strikeTicks(k);
      stand(k);
    }
    strike(w, k, t, dmg);
    return;
  }
  if (k.state === KIN_FIGHTING) {
    // Out of reach: a strike already past its hit finishes, then the chase starts.
    if (k.atkTimer < strikeTicks(k) - strikeHitTick(k) && --k.atkTimer > 0) return;
    k.state = KIN_IDLE;
  }
  approach(w, k, t);
}

/** The target the warrior has, still valid, or a new one it picks up; null if none. */
function currentTarget(w: World, k: Kin): Foe | null {
  let t: Foe | null = null;
  if (k.target >= 0) {
    const e = w.entities.byId.get(k.target);
    if (isEnemyOf(k.tribe, e, w) && (!isVehicle(e) || canHitVehicle(w, k, e))) t = e;
    else k.target = -1;
  }
  // A fight picked up on guard is dropped once the enemy is led too far from the post.
  if (t && k.job === JOB_NONE && k.post >= 0 && distTo(w, k.post, t) > stepsChord2(w.graph, leashOf(w, k, t) * 10)) {
    t = null;
    k.target = -1;
  }
  // Stage 10: a Spiritcaller's guard drops a fight led too far from her.
  if (t && k.job === JOB_GUARDCALLER && guardLeashed(w, k, t.node)) {
    t = null;
    k.target = -1;
  }
  if (!t) {
    if (k.job === JOB_ATTACK) {
      // The target is gone: the next queued order, or stand where we are.
      if (k.state === KIN_FIGHTING) k.state = KIN_IDLE;
      if (!nextQueued(w, k)) {
        k.job = JOB_NONE;
        k.post = k.node;
        k.jobNode = k.node;
      }
    }
    // (Stage 10: standing its ground, it looks only as far as its reach, from where it stands.)
    const hold = holding(k);
    const range = hold ? Math.min(acquireRange(k), standCells(k)) : acquireRange(k);
    if (range > 0) {
      if (k.job === JOB_NONE && k.post < 0) k.post = k.jobNode >= 0 ? k.jobNode : k.node;
      const from = k.job === JOB_GUARDCALLER && !hold ? guardFrom(w, k) : k.node;
      t = nearestEnemy(w, k, from, range, k.job === JOB_AMOVE || k.job === JOB_PATROL, k.role === ROLE_EMBER);
      // On guard, nothing past the leash from the post (else a fight just dropped is picked straight up again).
      if (t && k.job === JOB_NONE && k.post >= 0 && distTo(w, k.post, t) > stepsChord2(w.graph, leashOf(w, k, t) * 10)) t = null;
      if (t) k.target = t.id;
    }
  }
  return t;
}

/** Nothing to fight: walk on (attack-move), or back to the post. Returns whether it handled the unit. */
function noFight(w: World, k: Kin): boolean {
  if (k.state === KIN_FIGHTING || k.state === KIN_CHANTING) k.state = KIN_IDLE;
  // Stage 10: on round the patrol loop, or back to the ring round the Spiritcaller.
  if (k.job === JOB_PATROL) {
    patrolWalk(w, k);
    return true;
  }
  if (k.job === JOB_GUARDCALLER) {
    followCaller(w, k);
    return true;
  }
  if (k.job === JOB_AMOVE) {
    if (k.state !== KIN_MOVING) {
      k.state = KIN_MOVING;
      requestPath(w, k, k.amove, PATH_GOAL, 0);
    }
    if (walkUnit(w, k)) {
      // Arrived: the next queued order, or stand guard there.
      k.speedCap = 0;
      if (!nextQueued(w, k)) {
        k.job = JOB_NONE;
        k.post = k.amove;
        k.jobNode = k.amove;
        k.amove = -1;
        k.state = KIN_IDLE;
      }
    }
    return true;
  }
  if (k.job === JOB_NONE && k.post >= 0 && k.state === KIN_IDLE && !within(w.graph, k.node, k.post, 15)) {
    // Back to the post after a fight.
    k.jobNode = k.post;
    k.state = KIN_MOVING;
    requestPath(w, k, k.post, PATH_GOAL, 0);
  }
  return false;
}

/** The nearest enemy unit in melee reach that can be seen, or null. */
function meleeFoe(w: World, k: Kin, tenths: number): Kin | null {
  const r2 = stepsChord2(w.graph, tenths);
  let best: Kin | null = null, bestD = 0;
  for (const e of kinOf(w.entities)) {
    // Cheap tests first, as in nearestEnemy.
    if (e.tribe === k.tribe || e.tribe < 0 || !isWarrior(e)) continue;
    const d = chord2(w.graph.topo, k.node, e.node);
    if (d > r2 || !enemyUnit(k.tribe, e, w)) continue;
    if (!best || d < bestD) { best = e; bestD = d; }
  }
  return best;
}

/** One tick of a Spearbearer or Shade. Returns true if it handled the unit. */
function updateMelee(w: World, k: Kin): boolean {
  if (k.state === KIN_SABOTAGE) {
    updateSabotage(w, k);
    return true;
  }
  const t = currentTarget(w, k);
  if (t) {
    engage(w, k, t, UNITS[k.role]!.melee);
    return true;
  }
  return noFight(w, k);
}

/** One tick of an Emberthrower: throw from range, step back once from a close enemy, then swat. */
function updateEmber(w: World, k: Kin, range: number): boolean {
  const foe = meleeFoe(w, k, MELEE_TENTHS);
  // The reload runs down, except while swatting (a swat keeps its own count in the same timer).
  if (k.atkTimer > 0 && !(foe && k.state === KIN_FIGHTING && k.target === foe.id)) k.atkTimer--;
  if (!foe && k.backed && !meleeFoe(w, k, BACK_CLEAR * 10)) k.backed = 0;
  if (foe) {
    // (Stage 10: standing its ground, it doesn't step back.)
    if (!k.backed && !holding(k)) {
      // Steps back once, away from it, before it swats.
      const away = stepAway(w, k, foe);
      k.backed = 1;
      if (away >= 0) {
        k.state = KIN_MOVING;
        requestPath(w, k, away, PATH_GOAL, 0);
        w.events.push({ type: 'stepBack', unit: k.id, node: k.node });
        return true;
      }
    }
    if (k.state === KIN_MOVING && k.backed && (k.pathPending || k.pathIdx < k.path.length)) {
      walkUnit(w, k);
      return true;
    }
    // The swat.
    if (k.state !== KIN_FIGHTING || k.target !== foe.id) {
      k.state = KIN_FIGHTING;
      k.target = foe.id;
      k.atkTimer = ATTACK_TICKS;
      stand(k);
    }
    strike(w, k, foe, UNITS[ROLE_EMBER]!.melee);
    return true;
  }
  if (k.state === KIN_MOVING && k.backed && (k.pathPending || k.pathIdx < k.path.length)) {
    walkUnit(w, k);
    return true;
  }
  const t = currentTarget(w, k);
  if (!t) {
    if (k.state === KIN_FIGHTING && k.atkTimer > EMBER_RELOAD_TICKS - EMBER_RELEASE_TICK) k.atkTimer = 0;
    return noFight(w, k);
  }
  if (distTo(w, k.node, t) <= stepsChord2(w.graph, reachAt(w, k.node, range, t) * 10)) {
    throwAt(w, k, t);
    return true;
  }
  // Out of range: a throw not yet released is dropped, and it closes in.
  if (k.state === KIN_FIGHTING && k.atkTimer > EMBER_RELOAD_TICKS - EMBER_RELEASE_TICK) k.atkTimer = 0;
  approach(w, k, t);
  return true;
}

/** The throw cycle: start a throw when reloaded, let the fireball go on the release tick. */
function throwAt(w: World, k: Kin, t: Foe): void {
  if (k.state !== KIN_FIGHTING) {
    k.state = KIN_FIGHTING;
    stand(k);
  }
  if (k.atkTimer === 0) {
    // A new throw. Picked up fights (not ordered ones) move off a target
    // with one of our own beside it, rather than burn them too.
    if (k.job !== JOB_ATTACK && t.kind === KIND_KIN && ownNear(w, k.tribe, k, t.node)) {
      k.target = -1;
      return;
    }
    k.atkTimer = EMBER_RELOAD_TICKS;
  }
  if (EMBER_RELOAD_TICKS - k.atkTimer === EMBER_RELEASE_TICK) launch(w, k, MISSILE_FIREBALL, t);
}

/** A free land node about two steps from `k`, as far from `foe` as can be (lowest node on ties), or -1. */
function stepAway(w: World, k: Kin, foe: Kin): number {
  let best = -1, bestD = chord2(w.graph.topo, k.node, foe.node);
  bfs(w.graph, k.node, 2, (u) => {
    if (nodeHeight(w.graph, w.heights, u) <= 0) return false;
    if (w.blocked[u]) return true;
    const d = chord2(w.graph.topo, u, foe.node);
    if (d > bestD || (d === bestD && best >= 0 && u < best)) { best = u; bestD = d; }
    return true;
  });
  return best;
}

/**
 * One tick of a Truthsinger. Whether she chants was settled at the start of
 * the tick (prepareCombat); while she does, she converts one enemy at a time.
 * Otherwise she walks into range of an enemy, or swats one at her side.
 */
function updateSinger(w: World, k: Kin): boolean {
  if (k.atkTimer > 0 && k.state !== KIN_FIGHTING) k.atkTimer--;
  if (k.chant) {
    if (k.state !== KIN_CHANTING) {
      k.state = KIN_CHANTING;
      k.convert = 0;
      stand(k);
    }
    chantTick(w, k);
    return true;
  }
  if (k.state === KIN_CHANTING) {
    k.state = KIN_IDLE;
    k.convert = 0;
  }
  if (k.state === KIN_TOWER) return true;
  // A foe at her side (one she can't chant at: hushed, or another singer near): the staff.
  const foe = meleeFoe(w, k, MELEE_TENTHS);
  if (foe && k.job !== JOB_MOVE) {
    if (k.state !== KIN_FIGHTING || k.target !== foe.id) {
      k.state = KIN_FIGHTING;
      k.target = foe.id;
      k.atkTimer = ATTACK_TICKS;
      stand(k);
    }
    strike(w, k, foe, UNITS[ROLE_TRUTH]!.melee);
    return true;
  }
  const t = currentTarget(w, k);
  if (!t) return noFight(w, k);
  if (t.kind !== KIND_KIN || convertTicks(t.role) === 0) {
    // Nothing to win over there (a building, an Emberthrower, another singer): the staff.
    engage(w, k, t, UNITS[ROLE_TRUTH]!.melee);
    return true;
  }
  if (k.state === KIN_FIGHTING) k.state = KIN_IDLE;
  // Close enough to chant next tick (if she may): stand.
  if (k.hush === 0 && distTo(w, k.node, t) <= stepsChord2(w.graph, CHANT_APPROACH * 10)) {
    if (k.state === KIN_MOVING) {
      k.state = KIN_IDLE;
      stand(k);
    }
    return true;
  }
  approach(w, k, t);
  return true;
}

/** A chanting tick: pick (or keep) the one being converted, and win it over in time. */
function chantTick(w: World, k: Kin): void {
  const range2 = stepsChord2(w.graph, CHANT_RANGE * 10);
  const ok = (e: Entity | undefined): e is Kin =>
    !!e && e.kind === KIND_KIN && !e.dead && isActive(e) && e.state !== KIN_HOME && e.state !== KIN_TOWER
    && e.tribe !== k.tribe && convertTicks(e.role) > 0 && e.role !== ROLE_CALLER && e.ward === 0
    && seen(w, k.tribe, e) && chord2(w.graph.topo, k.node, e.node) <= range2;
  let subject = ok(w.entities.byId.get(k.target)) ? (w.entities.byId.get(k.target) as Kin) : null;
  if (!subject) {
    // The nearest band first, then one she is strong against (Spearbearers, Kin), then the closest, the lowest id.
    const strong = UNITS[ROLE_TRUTH]!.strong;
    let bestD = 0, bestBand = 0, bestWeak = 0;
    for (const e of w.entities.list) {
      if (!ok(e)) continue;
      const d = chord2(w.graph.topo, k.node, e.node);
      const band = bandOf(w, d);
      const weak = strong.includes(e.role) ? 0 : 1;
      if (subject && (band > bestBand || (band === bestBand && (weak > bestWeak || (weak === bestWeak && d >= bestD))))) continue;
      subject = e; bestD = d; bestBand = band; bestWeak = weak;
    }
    k.target = subject ? subject.id : -1;
    k.convert = 0;
  }
  if (!subject) return;
  if (++k.convert >= convertTicks(subject.role)) {
    w.converts.push({ unit: subject, tribe: k.tribe, from: subject.tribe, by: k.id });
    k.convert = 0;
    k.target = -1;
  }
}

// ---------------------------------------------------------------------------
// Sabotage

function startSabotage(w: World, k: Kin, l: Lodge): void {
  k.state = KIN_SABOTAGE;
  k.timer = SABOTAGE_TICKS;
  k.target = l.id;
  k.reveal = SHADE_REVEAL_TICKS;
  stand(k);
  w.events.push({ type: 'sabotageStart', unit: k.id, lodge: l.id, node: k.node, tribe: k.tribe });
}

function updateSabotage(w: World, k: Kin): void {
  const l = lodgeById(w, k.target);
  k.reveal = SHADE_REVEAL_TICKS;
  if (!l || l.wreck || l.tribe === k.tribe) {
    k.state = KIN_IDLE;
    k.target = -1;
    return;
  }
  if (--k.timer > 0) return;
  // Alight: it burns for half its health over the next 10 seconds.
  const max = BUILDING_TYPES[l.btype]!.hp;
  igniteLodge(l, idiv(max * SABOTAGE_BURN_PERCENT, 100), SABOTAGE_BURN_TICKS);
  w.events.push({ type: 'sabotage', unit: k.id, lodge: l.id, node: l.node, tribe: k.tribe });
  k.state = KIN_IDLE;
  k.target = -1;
  if (k.job === JOB_ATTACK && !nextQueued(w, k)) {
    k.job = JOB_NONE;
    k.post = k.node;
    k.jobNode = k.node;
  }
}

/** Sets a building alight: `dmg` more damage over (at least) `ticks`. */
export function igniteLodge(l: Lodge, dmg: number, ticks: number): void {
  if (l.wreck || l.dead) return;
  l.fireDmg += dmg;
  if (l.fire < ticks) l.fire = ticks;
}

/** One tick of a building's fire (called from the lodge update). */
export function burnLodge(w: World, l: Lodge): void {
  if (l.fire <= 0) return;
  const d = idiv(l.fireDmg, l.fire);
  l.fireDmg -= d;
  l.fire--;
  if (l.fire === 0) l.fireDmg = 0;
  if (d > 0) damageBuilding(w, l, d, -1);
}

// ---------------------------------------------------------------------------
// The Lookout Tower (stage 8)

/** EnterTower: the first of the player's units given goes up the tower (one at a time). */
export function orderEnterTower(w: World, player: PlayerId, units: unknown, tower: unknown): void {
  if (typeof tower !== 'number' || (tower | 0) !== tower) return;
  const l = lodgeById(w, tower);
  if (!l || l.btype !== BT_TOWER || !l.built || l.wreck || l.garrison >= 0) return;
  const tribe = w.tribes[l.tribe];
  if (!tribe || tribe.player !== player) return;
  const k = ownUnits(w, player, units).find((u) => u.role !== ROLE_CALLER);
  if (!k) return;
  clearOrders(k);
  k.orders = [];
  k.job = JOB_TOWER;
  k.site = l.id;
  k.jobNode = -1;
  k.post = -1;
  k.guard = 0;
  k.state = KIN_MOVING;
  requestPath(w, k, l.door, PATH_GOAL, 0);
}

/** ExitTower: the units come down and stand by the door. */
export function orderExitTower(w: World, player: PlayerId, units: unknown): void {
  for (const k of ownUnits(w, player, units)) {
    // ownUnits brought any tower unit down; it stands guard there.
    if (k.job === JOB_NONE && k.post < 0 && isWarrior(k)) k.post = k.node;
  }
}

/** A unit at the tower's door: up it goes, if there's room. Returns whether it did. */
export function towerArrived(w: World, k: Kin): boolean {
  const l = lodgeById(w, k.site);
  if (!l || l.btype !== BT_TOWER || !l.built || l.wreck || l.garrison >= 0 || l.tribe !== k.tribe) return false;
  if (!within(w.graph, k.node, l.door, 22)) return false;
  l.garrison = k.id;
  k.state = KIN_TOWER;
  k.lodge = l.id;
  k.site = -1;
  k.job = JOB_NONE;
  k.target = -1;
  k.atkTimer = 0;
  stand(k);
  k.pathPending = 0;
  placeAtNode(w.graph, k, l.node);
  w.events.push({ type: 'towerIn', unit: k.id, lodge: l.id, node: l.node });
  return true;
}

/**
 * Brings the unit inside a tower down by the door. When the tower falls
 * (`fall`), it drops out with TOWER_DROP_PERCENT of its health.
 */
export function exitTower(w: World, k: Kin, fall: boolean): void {
  const l = lodgeById(w, k.lodge);
  k.lodge = -1;
  k.state = KIN_IDLE;
  k.job = JOB_NONE;
  k.target = -1;
  k.post = -1;
  k.timer = 5;
  if (l) {
    if (l.garrison === k.id) l.garrison = -1;
    placeAtNode(w.graph, k, l.door);
    w.events.push({ type: 'towerOut', unit: k.id, lodge: l.id, node: l.door });
  }
  if (fall) {
    k.hp = Math.max(1, idiv(k.hp * TOWER_DROP_PERCENT, 100));
    k.hurtTick = w.tick;
  }
}

/** One tick of the unit inside a tower: Emberthrowers throw further, Spearbearers throw spears. */
function updateGarrison(w: World, k: Kin): void {
  const l = lodgeById(w, k.lodge);
  if (!l || l.wreck) {
    exitTower(w, k, true);
    return;
  }
  if (k.role === ROLE_EMBER) {
    if (k.atkTimer > 0) k.atkTimer--;
    const t = towerTarget(w, k, EMBER_RANGE + TOWER_EMBER_BONUS);
    if (!t) {
      if (k.atkTimer > EMBER_RELOAD_TICKS - EMBER_RELEASE_TICK) k.atkTimer = 0;
      return;
    }
    if (k.atkTimer === 0) k.atkTimer = EMBER_RELOAD_TICKS;
    if (EMBER_RELOAD_TICKS - k.atkTimer === EMBER_RELEASE_TICK) launch(w, k, MISSILE_FIREBALL, t);
    return;
  }
  if (k.role === ROLE_SPEAR) {
    if (k.atkTimer > 0) k.atkTimer--;
    const t = towerTarget(w, k, TOWER_SPEAR_RANGE);
    if (!t) {
      if (k.atkTimer > TOWER_SPEAR_TICKS - TOWER_SPEAR_RELEASE) k.atkTimer = 0;
      return;
    }
    if (k.atkTimer === 0) k.atkTimer = TOWER_SPEAR_TICKS;
    if (TOWER_SPEAR_TICKS - k.atkTimer === TOWER_SPEAR_RELEASE) launch(w, k, MISSILE_SPEAR, t);
  }
  // A Truthsinger chants from up there (prepareCombat); Kin and Shades only watch.
}

/** The tower unit's target: kept while in range, else the nearest enemy unit in range. */
function towerTarget(w: World, k: Kin, range: number): Kin | Vehicle | null {
  const cur = w.entities.byId.get(k.target);
  if (cur && (cur.kind === KIND_KIN || isVehicle(cur)) && isEnemyOf(k.tribe, cur, w)
    && chord2(w.graph.topo, k.node, cur.node) <= stepsChord2(w.graph, reachAt(w, k.node, range, cur) * 10)) return cur;
  // (Stage 11b: canoes and balloons too, when no unit is in range.)
  const t = nearestEnemy(w, k, k.node, range, false);
  const ok = t && t.kind !== KIND_LODGE ? t : null;
  k.target = ok ? ok.id : -1;
  return ok;
}

// ---------------------------------------------------------------------------
// The Spiritcaller's staff

function updateStaff(w: World, k: Kin): void {
  if (k.atkTimer > 0) k.atkTimer--;
  if (k.spell || !isActive(k)) return;
  // The closest enemy warrior at close range that is attacking her.
  let foe: Kin | null = null;
  let bestD = 0;
  const reach = stepsChord2(w.graph, MELEE_TENTHS);
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.target !== k.id || !isEnemyOf(k.tribe, e, w)) continue;
    const d = chord2(w.graph.topo, k.node, e.node);
    if (d <= reach && (!foe || d < bestD)) { foe = e; bestD = d; }
  }
  if (!foe) return;
  if (k.atkTimer === 0) {
    k.atkTimer = ATTACK_TICKS;
    w.events.push({ type: 'staff', unit: k.id, target: foe.id, node: foe.node });
    hitUnit(w, foe, STAFF_DAMAGE, k.id);
  }
}

// ---------------------------------------------------------------------------
// Fleeing

/**
 * Remembers what a Kin was doing (its job, and its tree, site, prayer spot
 * or Campfire) in fleeJob and fleeRef, to go back to after running away or
 * fighting (endFlee). Kept as it is while it is already running or fighting.
 */
function rememberJob(k: Kin): void {
  if (k.job === JOB_FLEE || k.job === JOB_ATTACK || k.job === JOB_AMOVE || k.job === JOB_PATROL) return;
  k.fleeJob = k.job;
  k.fleeRef = k.job === JOB_GATHER ? k.jobTree : k.job === JOB_BUILD || k.job === JOB_DANCE || k.job === JOB_TRAINLINE ? k.site
    : k.job === JOB_PRAY ? k.jobNode : -1;
}

/** An ordered fight for a Kin (stage 9b): it remembers its work, stops running and isn't fighting back any more. */
function kinTakesUp(k: Kin): void {
  rememberJob(k);
  k.flee = 0;
  k.fightBack = 0;
}

function startFlee(w: World, k: Kin): void {
  if (k.job !== JOB_FLEE) {
    rememberJob(k);
    w.events.push({ type: 'flee', unit: k.id, node: k.node });
  }
  k.job = JOB_FLEE;
  k.jobTree = -1;
  k.jobNode = -1;
  k.site = -1;
  k.task = TASK_NONE;
  k.flee = FLEE_TICKS;
  k.orders = [];
  k.state = KIN_MOVING;
  requestPath(w, k, w.tribes[k.tribe]!.homeNode, PATH_GOAL, 0);
}

/** Ten seconds without a threat: back to what it was doing. */
function endFlee(w: World, k: Kin): void {
  const job = k.fleeJob;
  const ref = k.fleeRef;
  k.fleeJob = JOB_NONE;
  k.fleeRef = -1;
  goIdleUnit(w, k);
  if (job === JOB_GATHER) {
    if (!startGatherAt(w, k, ref)) startAutoGather(w, k);
  } else if (job === JOB_BUILD) {
    const site = lodgeById(w, ref);
    if (site && !site.built) assignBuilder(w, k, site);
  } else if (job === JOB_PRAY && ref >= 0) {
    k.job = JOB_PRAY;
    k.jobNode = ref;
    k.state = KIN_MOVING;
    requestPath(w, k, ref, PATH_GOAL, 0);
  } else if (job === JOB_DANCE && returnToDance(w, k, ref, -1)) {
    // (Back to dance at its Campfire, if it still stands and has a free spot.)
  } else if (job === JOB_TRAINLINE && rejoinLine(w, k, ref)) {
    // (Stage 10: back into the training line it left, at the back.)
  } else {
    k.timer = 5;
  }
}

// ---------------------------------------------------------------------------
// Kin fighting (stage 9b)
//
// Kin run from enemy warriors (above). A Kin struck by an enemy unit standing
// at its side (in melee reach) fights back if it can't flee, which is when:
//   - it was already running (it has been caught), or
//   - the attacker is nearer the Kin's Spirit Circle than the Kin is (it is
//     cornered: the way home is through the attacker), or
//   - it is within KIN_HOME_STAND cells of its Circle (nowhere left to run).
// Otherwise it runs for the Circle. Blows from further off (fireballs, tower
// spears, spells) never make it fight. Fighting back, it clubs that attacker
// (KIN_CLUB_DAMAGE every KIN_CLUB_TICKS) and chases it while it is out of
// reach, for up to KIN_FIGHT_BACK_TICKS; when the attacker dies, is gone or
// has been out of reach that long, the Kin goes back to what it was doing
// (endFlee: its work; it runs again next tick if warriors are still near).
// Ordered Kin (Attack, AttackMove) walk to the target and club it; after an
// Attack they go back to their work too.

/** Whether a Kin struck by `a` (at its side) can't get away. */
export function kinCantFlee(w: World, k: Kin, a: Kin): boolean {
  if (k.job === JOB_FLEE) return true; // caught running
  const home = w.tribes[k.tribe]!.homeNode;
  const topo = w.graph.topo;
  const dk = chord2(topo, k.node, home);
  if (chord2(topo, a.node, home) < dk) return true; // cornered
  return dk <= stepsChord2(w.graph, KIN_HOME_STAND * 10); // nowhere left to run
}

/** A Kin struck by unit `by`: it fights back (it can't flee) or runs. */
function kinStruck(w: World, k: Kin, by: number): void {
  if (k.tribe < 0 || by < 0 || !isActive(k) || k.hp <= 0) return;
  if (k.job === JOB_ATTACK || k.job === JOB_AMOVE || k.job === JOB_PATROL || k.job === JOB_TRAIN || k.job === JOB_TOWER) return;
  if (k.state === KIN_HOME || k.state === KIN_TOWER || k.state === KIN_WADING) return;
  if (k.panic > 0 || k.stun > 0 || k.sink > 0) return;
  const a = w.entities.byId.get(by);
  if (!a || a.kind !== KIND_KIN || a.tribe < 0 || a.tribe === k.tribe || !isActive(a)) return;
  if (!inReach(w, k, a)) return;
  if (!kinCantFlee(w, k, a)) {
    if (k.job !== JOB_FLEE) startFlee(w, k);
    return;
  }
  rememberJob(k);
  k.job = JOB_ATTACK;
  k.target = a.id;
  k.fightBack = KIN_FIGHT_BACK_TICKS;
  k.flee = 0;
  k.jobTree = -1;
  k.jobNode = -1;
  k.site = -1;
  k.task = TASK_NONE;
  k.amove = -1;
  k.orders = [];
  k.state = KIN_IDLE;
  stand(k);
  w.events.push({ type: 'fightBack', unit: k.id, target: a.id, node: k.node });
}

/** A Kin's fight is over: back to what it was doing. */
function endKinFight(w: World, k: Kin): void {
  k.fightBack = 0;
  k.target = -1;
  k.amove = -1;
  endFlee(w, k);
}

/** One tick of a Kin under an Attack or AttackMove order, or fighting back. Returns true if it handled the unit. */
function updateKinFight(w: World, k: Kin): boolean {
  if (k.state === KIN_WADING) return false;
  let t: Foe | null = null;
  if (k.target >= 0) {
    const e = w.entities.byId.get(k.target);
    if (isEnemyOf(k.tribe, e, w) && (!isVehicle(e) || canHitVehicle(w, k, e))) t = e;
    else k.target = -1;
  }
  if (!t && (k.job === JOB_AMOVE || k.job === JOB_PATROL)) {
    // (Stage 10: standing its ground, only what is already within reach.)
    t = nearestEnemy(w, k, k.node, holding(k) ? standCells(k) : AUTO_RANGE, true);
    if (t) k.target = t.id;
  }
  if (!t) {
    if (k.state === KIN_FIGHTING) k.state = KIN_IDLE;
    if (k.job === JOB_ATTACK) {
      if (k.fightBack > 0 || !nextQueued(w, k)) endKinFight(w, k);
      return true;
    }
    if (k.job === JOB_PATROL) {
      patrolWalk(w, k);
      return true;
    }
    // Attack-move: on to the spot (re-planned if a chase took it elsewhere).
    if (k.state !== KIN_MOVING || (!k.pathPending && k.goalNode !== k.amove)) {
      k.state = KIN_MOVING;
      requestPath(w, k, k.amove, PATH_GOAL, 0);
    }
    if (walkUnit(w, k) && !nextQueued(w, k)) {
      const spot = k.amove;
      k.fleeJob = JOB_NONE;
      k.fleeRef = -1;
      k.amove = -1;
      goIdleUnit(w, k);
      k.jobNode = spot;
    }
    return true;
  }
  if (k.fightBack > 0) {
    if (inReach(w, k, t)) k.fightBack = KIN_FIGHT_BACK_TICKS;
    else if (--k.fightBack <= 0) {
      if (k.state === KIN_FIGHTING) k.state = KIN_IDLE;
      endKinFight(w, k);
      return true;
    }
  }
  engage(w, k, t, KIN_CLUB_DAMAGE);
  return true;
}


/** Whether an enemy warrior the Kin can see is within FLEE_RANGE of it. */
function threatened(w: World, k: Kin, warriors: readonly Kin[]): boolean {
  const r2 = stepsChord2(w.graph, FLEE_RANGE * 10);
  for (const e of warriors) {
    // (Stage 8: Kin don't run from a Truthsinger: she carries only a drum, and that is how she wins them over.)
    if (e.tribe !== k.tribe && isActive(e) && e.state !== KIN_TOWER && e.role !== ROLE_TRUTH && canSee(k.tribe, e)
      && chord2(w.graph.topo, k.node, e.node) <= r2) return true;
  }
  return false;
}

/** Makes a Kin run for its Spirit Circle (used when its lodge burns down). */
export function fleeNow(w: World, k: Kin): void {
  if (k.role === ROLE_KIN && isActive(k) && k.tribe >= 0) startFlee(w, k);
}

/**
 * Per-tick combat for one unit, called from the unit update before its usual
 * work. `warriors` lists every living warrior. Returns true if the unit is
 * handled for this tick.
 */
export function updateCombat(w: World, k: Kin, warriors: readonly Kin[]): boolean {
  if (k.state === KIN_TOWER) {
    updateGarrison(w, k);
    if (k.role === ROLE_TRUTH && k.chant) chantTick(w, k);
    return true;
  }
  if (isWarrior(k)) {
    if (k.state === KIN_WADING) return false;
    // Entranced: it stands spellbound (its walk, strike and orders wait;
    // only an Emberthrower's reload runs on, and a throw already begun is dropped).
    if (k.trance) {
      if (k.role === ROLE_EMBER && k.atkTimer > 0) {
        if (k.state === KIN_FIGHTING && k.atkTimer > EMBER_RELOAD_TICKS - EMBER_RELEASE_TICK) k.atkTimer = 0;
        else k.atkTimer--;
      }
      return true;
    }
    if (k.role === ROLE_SPEAR || k.role === ROLE_SHADE) return updateMelee(w, k);
    if (k.role === ROLE_EMBER) return updateEmber(w, k, EMBER_RANGE);
    return updateSinger(w, k);
  }
  if (k.role === ROLE_CALLER) {
    updateStaff(w, k);
    return false;
  }
  if (k.role !== ROLE_KIN || k.tribe < 0) return false;
  // Stage 9b: ordered to fight, or fighting back (stage 10: or on patrol).
  if (k.job === JOB_ATTACK || k.job === JOB_AMOVE || k.job === JOB_PATROL) return updateKinFight(w, k);
  const near = warriors.length > 0 && threatened(w, k, warriors);
  if (k.job === JOB_FLEE) {
    if (near) k.flee = FLEE_TICKS;
    else if (--k.flee <= 0) {
      endFlee(w, k);
      return true;
    }
    if (k.state === KIN_MOVING) {
      if (walkUnit(w, k)) k.state = KIN_IDLE;
    }
    return true;
  }
  if (near && k.state !== KIN_WADING && k.job !== JOB_TRAIN && k.job !== JOB_TOWER) {
    startFlee(w, k);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Buildings

/** Damages a building; a site at 0 is torn down, a finished building at 0 burns and collapses. */
export function damageBuilding(w: World, l: Lodge, amount: number, by = -1): void {
  if (l.wreck) return;
  l.hp = Math.max(0, l.hp - amount);
  w.events.push({ type: 'buildingHit', lodge: l.id, damage: amount, by, node: l.node });
  if (l.hp > 0) return;
  if (!l.built) {
    removeSite(w, l);
    return;
  }
  wreckLodge(w, l, BURN_TICKS, true);
}

/** Share (per cent) of a building's health left, for the HUD and the fire. */
export function healthPercent(l: Lodge): number {
  const max = BUILDING_TYPES[l.btype]!.hp;
  return max > 0 ? Math.floor((l.hp * 100) / max) : 100;
}

void ORDER_MOVE;
