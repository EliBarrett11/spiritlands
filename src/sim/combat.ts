// Fighting (stage 6): Spearbearers attack, Kin flee, the Spiritcaller hits
// back with her staff, and buildings wear down, burn and collapse.
//
// Everything here is integer and runs in entity id order. Times are plain
// tick counts (10 ticks a second): this module sits in an import cycle with
// kin.ts, so it can't build constants from other modules' (a test checks
// they agree with SECOND and WRECK_TICKS). Targets are picked
// deterministically: the closest enemy (by squared chord length between
// nodes), ties broken by the lowest entity id.

import { bfs } from './graph';
import { chord2 } from './topology';
import { PATH_GOAL } from './pathfind';
import {
  type Entity, type Kin, type Lodge, KIND_KIN, KIND_LODGE, ROLE_CALLER, ROLE_KIN, ROLE_SPEAR, ROLE_WANDERER,
} from './entities';
import {
  type World, JOB_AMOVE, JOB_ATTACK, JOB_BUILD, JOB_FLEE, JOB_GATHER, JOB_NONE, JOB_PRAY, JOB_TRAIN,
  KIN_FIGHTING, KIN_HOME, KIN_IDLE, KIN_MOVING, KIN_WADING, TASK_NONE, assignBuilder, goIdleUnit, ownUnits,
  requestPath, startAutoGather, startGatherAt, stepsChord2, walkUnit, within,
} from './kin';
import { damage, isActive } from './spirit';
import { footprintOf, lodgeById, wreckLodge, removeSite } from './lodges';
import { BUILDING_TYPES } from './buildings';
import type { PlayerId } from './commands';

/** Melee reach, in tenths of a typical grid step (a neighbouring node, diagonals included). */
export const MELEE_TENTHS = 16;
/** A Spearbearer's hit, and the ticks one strike takes (one hit a second). */
export const SPEAR_DAMAGE = 12;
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
/** Kin flee from an enemy warrior within this many cells... */
export const FLEE_RANGE = 5;
/** ...and go back to work after this long. */
export const FLEE_TICKS = 100;
/** A building at 0 health burns this long, then collapses (the same as a sculpted wreck). */
export const BURN_TICKS = 40;
/** Largest guard radius a Guard command may give. */
export const GUARD_MAX = 20;

/** Roles that fight (and that Kin flee from). Stage 6: every trained unit counts as a warrior for fleeing. */
export function isWarrior(e: Kin): boolean {
  return e.role >= ROLE_SPEAR;
}

/** Whether `e` can be attacked by a unit of `tribe`. The Spirit Circle can't be damaged yet. */
export function isEnemyOf(tribe: number, e: Entity | undefined): e is Kin | Lodge {
  if (!e || e.dead) return false;
  if (e.kind === KIND_KIN) {
    return e.tribe >= 0 && e.tribe !== tribe && e.role !== ROLE_WANDERER && isActive(e) && e.state !== KIN_HOME;
  }
  if (e.kind === KIND_LODGE) return e.tribe !== tribe && !e.wreck;
  return false;
}

/** Squared chord from a unit to an entity (a building: its nearest footprint node). */
function distTo(w: World, from: number, e: Kin | Lodge): number {
  if (e.kind === KIND_KIN) return chord2(w.graph.topo, from, e.node);
  let best = 0x7fffffff;
  for (const u of footprintOf(w, e)) {
    const d = chord2(w.graph.topo, from, u);
    if (d < best) best = d;
  }
  return best;
}

function inReach(w: World, kin: Kin, t: Kin | Lodge): boolean {
  return distTo(w, kin.node, t) <= stepsChord2(w.graph, MELEE_TENTHS);
}

/**
 * The closest enemy of `kin` within `cells` of node `from`: units first;
 * buildings too when `buildings` (and no unit is in range). Ties: lowest id.
 */
export function nearestEnemy(w: World, kin: Kin, from: number, cells: number, buildings: boolean): Kin | Lodge | null {
  const r2 = stepsChord2(w.graph, cells * 10);
  let best: Kin | Lodge | null = null;
  let bestD = 0;
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || !isEnemyOf(kin.tribe, e)) continue;
    const d = chord2(w.graph.topo, from, e.node);
    if (d <= r2 && (!best || d < bestD)) { best = e; bestD = d; }
  }
  if (best || !buildings) return best;
  for (const e of w.entities.list) {
    if (e.kind !== KIND_LODGE || !isEnemyOf(kin.tribe, e)) continue;
    const d = distTo(w, from, e);
    if (d <= r2 && (!best || d < bestD)) { best = e; bestD = d; }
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
  return ownUnits(w, player, units).filter((k) => k.role === ROLE_SPEAR);
}

function clearOrders(k: Kin): void {
  k.jobTree = -1;
  k.site = -1;
  k.task = TASK_NONE;
  k.spell = 0;
  k.castTimer = -1;
  k.target = -1;
  k.amove = -1;
}

/** Attack: the player's Spearbearers among `units` go for an enemy unit or building. */
export function orderAttack(w: World, player: PlayerId, units: unknown, target: unknown): void {
  if (typeof target !== 'number' || (target | 0) !== target) return;
  const units2 = fighters(w, player, units);
  if (units2.length === 0) return;
  if (!isEnemyOf(units2[0]!.tribe, w.entities.byId.get(target))) return;
  for (const k of units2) {
    clearOrders(k);
    k.job = JOB_ATTACK;
    k.target = target;
    k.post = -1;
    k.jobNode = -1;
    if (k.state !== KIN_WADING) k.state = KIN_IDLE;
  }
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
export function orderAttackMove(w: World, player: PlayerId, units: unknown, face: unknown, i: unknown, j: unknown): void {
  const target = nodeAt(w, face, i, j);
  if (target < 0) return;
  const units2 = fighters(w, player, units);
  if (units2.length === 0) return;
  const spots = spotsAround(w, target, units2.length);
  units2.forEach((k, n) => {
    clearOrders(k);
    k.job = JOB_AMOVE;
    k.amove = spots.length > 0 ? spots[n % spots.length]! : target;
    k.jobNode = k.amove;
    k.post = -1;
    k.state = KIN_MOVING;
    requestPath(w, k, k.amove, PATH_GOAL, 0);
  });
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
    k.job = JOB_NONE;
    k.guard = radius;
    k.post = spots.length > 0 ? spots[n % spots.length]! : target;
    k.jobNode = k.post;
    k.state = KIN_MOVING;
    requestPath(w, k, k.post, PATH_GOAL, 0);
  });
}

// ---------------------------------------------------------------------------
// Warriors

/** Range (cells) within which this warrior picks fights right now: 0 while on a plain move or an Attack order. */
function acquireRange(k: Kin): number {
  if (k.job === JOB_AMOVE) return AUTO_RANGE;
  if (k.job !== JOB_NONE) return 0;
  return k.guard > 0 ? k.guard : AUTO_RANGE;
}

/** One tick of a strike: the hit lands HIT_TICK ticks in. */
function strike(w: World, k: Kin, t: Kin | Lodge): void {
  if (--k.atkTimer === ATTACK_TICKS - HIT_TICK) {
    if (t.kind === KIND_KIN) damage(w, t, SPEAR_DAMAGE, k.id);
    else damageBuilding(w, t, SPEAR_DAMAGE, k.id);
  }
  if (k.atkTimer <= 0) k.atkTimer = ATTACK_TICKS;
}

/** Closes in on the target, or strikes it once in reach. */
function engage(w: World, k: Kin, t: Kin | Lodge): void {
  if (inReach(w, k, t)) {
    if (k.state !== KIN_FIGHTING) {
      k.state = KIN_FIGHTING;
      k.atkTimer = ATTACK_TICKS;
      k.path = [];
      k.pathIdx = 0;
    }
    strike(w, k, t);
    return;
  }
  if (k.state === KIN_FIGHTING) {
    // Out of reach: a strike already past its hit finishes, then the chase starts.
    if (k.atkTimer < ATTACK_TICKS - HIT_TICK && --k.atkTimer > 0) return;
    k.state = KIN_IDLE;
  }
  const goal = t.node;
  // A building's centre is inside it, so the path ends at the nearest free
  // point outside, up to CHASE_LODGE_SLACK tenths away: only a moving unit
  // needs the path re-planned when it drifts (stage 7 fix: re-planning every
  // tick froze units chasing big buildings).
  const slack = t.kind === KIND_LODGE ? CHASE_LODGE_SLACK : 20;
  const far = k.goalNode < 0 || !within(w.graph, k.goalNode, goal, slack);
  if (!k.pathPending && (k.state !== KIN_MOVING || far || k.pathIdx >= k.path.length)) {
    k.state = KIN_MOVING;
    requestPath(w, k, goal, PATH_GOAL, 1);
  }
  if (k.state === KIN_MOVING) walkUnit(w, k);
}

/**
 * One tick of a Spearbearer: keep fighting, pick a fight, or walk on.
 * Returns true if it handled the unit (it does nothing else this tick).
 */
function updateWarrior(w: World, k: Kin): boolean {
  if (k.state === KIN_WADING) return false;
  let t: Kin | Lodge | null = null;
  if (k.target >= 0) {
    const e = w.entities.byId.get(k.target);
    if (isEnemyOf(k.tribe, e)) t = e;
    else k.target = -1;
  }
  // A fight picked up on guard is dropped once the enemy is led too far from the post.
  if (t && k.job === JOB_NONE && k.post >= 0) {
    const range = (k.guard > 0 ? k.guard : AUTO_RANGE) + LEASH_EXTRA;
    if (distTo(w, k.post, t) > stepsChord2(w.graph, range * 10)) {
      t = null;
      k.target = -1;
    }
  }
  if (!t) {
    if (k.job === JOB_ATTACK) {
      // The target is gone: stand where we are.
      k.job = JOB_NONE;
      k.post = k.node;
      k.jobNode = k.node;
      if (k.state === KIN_FIGHTING) k.state = KIN_IDLE;
    }
    const range = acquireRange(k);
    if (range > 0) {
      if (k.job === JOB_NONE && k.post < 0) k.post = k.jobNode >= 0 ? k.jobNode : k.node;
      t = nearestEnemy(w, k, k.node, range, k.job === JOB_AMOVE);
      if (t) k.target = t.id;
    }
  }
  if (t) {
    engage(w, k, t);
    return true;
  }
  // Nothing to fight.
  if (k.state === KIN_FIGHTING) k.state = KIN_IDLE;
  if (k.job === JOB_AMOVE) {
    if (k.state !== KIN_MOVING) {
      k.state = KIN_MOVING;
      requestPath(w, k, k.amove, PATH_GOAL, 0);
    }
    if (walkUnit(w, k)) {
      // Arrived: stand guard there.
      k.job = JOB_NONE;
      k.post = k.amove;
      k.jobNode = k.amove;
      k.amove = -1;
      k.state = KIN_IDLE;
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
    if (e.kind !== KIND_KIN || e.target !== k.id || !isEnemyOf(k.tribe, e)) continue;
    const d = chord2(w.graph.topo, k.node, e.node);
    if (d <= reach && (!foe || d < bestD)) { foe = e; bestD = d; }
  }
  if (!foe) return;
  if (k.atkTimer === 0) {
    k.atkTimer = ATTACK_TICKS;
    w.events.push({ type: 'staff', unit: k.id, target: foe.id, node: foe.node });
    damage(w, foe, STAFF_DAMAGE, k.id);
  }
}

// ---------------------------------------------------------------------------
// Fleeing

function startFlee(w: World, k: Kin): void {
  if (k.job !== JOB_FLEE) {
    k.fleeJob = k.job;
    k.fleeRef = k.job === JOB_GATHER ? k.jobTree : k.job === JOB_BUILD ? k.site : k.job === JOB_PRAY ? k.jobNode : -1;
    w.events.push({ type: 'flee', unit: k.id, node: k.node });
  }
  k.job = JOB_FLEE;
  k.jobTree = -1;
  k.jobNode = -1;
  k.site = -1;
  k.task = TASK_NONE;
  k.flee = FLEE_TICKS;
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
  } else {
    k.timer = 5;
  }
}

/** Whether an enemy warrior is within FLEE_RANGE of the Kin. */
function threatened(w: World, k: Kin, warriors: readonly Kin[]): boolean {
  const r2 = stepsChord2(w.graph, FLEE_RANGE * 10);
  for (const e of warriors) {
    if (e.tribe !== k.tribe && isActive(e) && chord2(w.graph.topo, k.node, e.node) <= r2) return true;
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
  if (k.role === ROLE_SPEAR) return updateWarrior(w, k);
  if (k.role === ROLE_CALLER) {
    updateStaff(w, k);
    return false;
  }
  if (k.role !== ROLE_KIN || k.tribe < 0) return false;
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
  if (near && k.state !== KIN_WADING && k.job !== JOB_TRAIN) {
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

