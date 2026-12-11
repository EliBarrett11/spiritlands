// Stage 10 orders: guarding the Spiritcaller, patrols and standing ground.
// combat.ts calls in here from its per-unit update (currentTarget, noFight,
// approach); everything is integer and runs in entity id order.
//
// - GuardCaller (units): the warriors among `units` follow their own
//   Spiritcaller in a loose ring (each its own spot GUARD_RING_CELLS cells
//   round her, by its place among her guards in id order), walking back
//   whenever she is more than GUARD_CALLER_RING cells away. They take on any
//   enemy unit that comes within GUARD_CALLER_RANGE cells of her, drop the
//   fight once it is more than LEASH_EXTRA cells further from her, and come
//   back to the ring. While she is dead they stand where they are (fighting
//   what comes within GUARD_CALLER_RANGE of them) and go to her when she is
//   back. Any other order ends it (JOB_GUARDCALLER).
// - Patrol (units, 2 to PATROL_MAX points): the units (warriors and Kin) walk
//   the loop, point 1, 2, ..., the last, then 1 again, for ever (each unit
//   aims at its own spot round each point, as attack-move does). They fight
//   what they meet on the way like an attack-move (units within AUTO_RANGE,
//   then buildings) and then carry on to the point they were heading for.
//   Kin.patrol holds the loop and Kin.patrolIdx the point it is heading for.
// - StandGround (units, on): a per-unit stance (Kin.stand), kept through
//   every other order until turned off. A unit standing its ground only picks
//   fights with enemies already within its reach (melee reach; an
//   Emberthrower's throwing range) and never walks after one: one that moves
//   out of reach is dropped (a strike already past its blow finishes). Move,
//   attack-move, patrol and guard orders still move it; only an explicit
//   Attack sends it after a target. It doesn't step back from a foe at its
//   side (an Emberthrower), and a Kin fighting back doesn't chase.

import { bfs } from './graph';
import { type Kin, KIND_KIN, ROLE_EMBER, ROLE_KIN, kinOf } from './entities';
import { nodeHeight, PATH_GOAL } from './pathfind';
import {
  type World, JOB_ATTACK, JOB_GUARDCALLER, JOB_NONE, JOB_PATROL, KIN_CHANTING, KIN_FIGHTING, KIN_IDLE, KIN_MOVING,
  KIN_WADING, TASK_NONE, ownUnits, requestPath, stepsChord2, walkUnit, within,
} from './kin';
import { chord2 } from './topology';
import { LEASH_EXTRA, canFight, isWarrior } from './combat';
import { isActive } from './spirit';
import type { PlayerId } from './commands';
import { EMBER_RANGE } from './units';

/** Guards keep within this many cells of their Spiritcaller (they walk back once she is further). */
export const GUARD_CALLER_RING = 3;
/** Their spots round her are this many cells out (one of eight directions each, then further out for a ninth). */
export const GUARD_RING_CELLS = 2;
/** They fight any enemy unit within this many cells of her. */
export const GUARD_CALLER_RANGE = 6;
/** Most points in a patrol loop (and the fewest, 2). */
export const PATROL_MAX = 8;
export const PATROL_MIN = 2;
/** Cells within which a unit standing its ground looks for a melee target (then checked against its true reach). */
export const STAND_MELEE_CELLS = 2;

const DIRS: readonly (readonly [number, number])[] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

function isInt(v: unknown): v is number {
  return typeof v === 'number' && (v | 0) === v;
}

function nodeAt(w: World, face: unknown, i: unknown, j: unknown): number {
  const n = w.graph.n;
  if (!isInt(face) || !isInt(i) || !isInt(j) || face < 0 || face > 5 || i < 0 || j < 0 || i >= n || j >= n) return -1;
  return w.graph.topo.uniqueOf[(face * n + j) * n + i]!;
}

function land(w: World, u: number): boolean {
  return nodeHeight(w.graph, w.heights, u) > 0;
}

/** The nearest free land node to `u` (searching a few steps out), or `u`. */
function freeNear(w: World, u: number): number {
  let found = -1;
  bfs(w.graph, u, 4, (v) => {
    if (found >= 0) return false;
    if (land(w, v) && !w.blocked[v]) found = v;
    return found < 0;
  });
  return found >= 0 ? found : u;
}

/** Spots for `count` units round `target` (each its own, on land outside buildings), as attack-move gives them. */
function spotsAround(w: World, target: number, count: number): number[] {
  const spots: number[] = [];
  bfs(w.graph, target, 30, (u) => {
    if (!land(w, u)) return false;
    if (!w.blocked[u]) spots.push(u);
    return true;
  }, count * 4);
  return spots;
}

/** A unit's order is over: it drops its fight and its old order's bits. */
function clearFor(k: Kin, job: number): void {
  k.orders = [];
  k.job = job;
  k.jobTree = -1;
  k.site = -1;
  k.task = TASK_NONE;
  k.spell = 0;
  k.castTimer = -1;
  k.target = -1;
  k.amove = -1;
  k.post = -1;
  k.guard = 0;
  k.speedCap = 0;
  if (k.role === ROLE_KIN) {
    k.flee = 0;
    k.fightBack = 0;
    k.fleeJob = JOB_NONE;
    k.fleeRef = -1;
  }
}

// ---------------------------------------------------------------------------
// Guarding the Spiritcaller

/**
 * GuardCaller: the player's warriors among `units` guard their Spiritcaller
 * (see the head of this file). Returns how many took the order.
 */
export function orderGuardCaller(w: World, player: PlayerId, units: unknown): number {
  const guards = ownUnits(w, player, units).filter(isWarrior);
  for (const k of guards) {
    clearFor(k, JOB_GUARDCALLER);
    k.jobNode = -1;
    if (k.state !== KIN_WADING) {
      k.state = KIN_IDLE;
      k.path = [];
      k.pathIdx = 0;
    }
  }
  return guards.length;
}

/** The Spiritcaller a guard guards, if she is up and about. */
export function guardedCaller(w: World, k: Kin): Kin | null {
  const t = w.tribes[k.tribe];
  if (!t) return null;
  const c = w.entities.byId.get(t.caller);
  return c && c.kind === KIND_KIN && isActive(c) ? c : null;
}

/** Where a guard looks for enemies from: its Spiritcaller, or itself while she is down. */
export function guardFrom(w: World, k: Kin): number {
  const c = guardedCaller(w, k);
  return c ? c.node : k.node;
}

/** Whether a guard's fight has been led too far from its Spiritcaller. */
export function guardLeashed(w: World, k: Kin, targetNode: number): boolean {
  return chord2(w.graph.topo, guardFrom(w, k), targetNode) > stepsChord2(w.graph, (GUARD_CALLER_RANGE + LEASH_EXTRA) * 10);
}

/** A guard's spot round its Spiritcaller: its place among her guards (id order) picks a direction. */
export function guardSpot(w: World, k: Kin, c: Kin): number {
  let idx = 0;
  for (const e of kinOf(w.entities)) {
    if (e === k) break;
    if (!e.dead && e.tribe === k.tribe && e.job === JOB_GUARDCALLER) idx++;
  }
  const [di, dj] = DIRS[idx % 8]!;
  const r = GUARD_RING_CELLS + (idx >> 3);
  const n = w.graph.n;
  const ci = (c.x + 32768) >> 16, cj = (c.y + 32768) >> 16;
  const i = Math.max(0, Math.min(n - 1, ci + di * r)), j = Math.max(0, Math.min(n - 1, cj + dj * r));
  return freeNear(w, w.graph.topo.uniqueOf[(c.face * n + j) * n + i]!);
}

/** A guard with nothing to fight: back to its ring round her when she is too far. */
export function followCaller(w: World, k: Kin): void {
  if (k.state === KIN_FIGHTING || k.state === KIN_CHANTING) k.state = KIN_IDLE;
  const c = guardedCaller(w, k);
  if (c && !within(w.graph, k.node, c.node, GUARD_CALLER_RING * 10)) {
    const spot = guardSpot(w, k, c);
    const stale = k.state !== KIN_MOVING || (!k.pathPending && (k.pathIdx >= k.path.length || !within(w.graph, k.goalNode, spot, 15)));
    if (stale) {
      k.state = KIN_MOVING;
      requestPath(w, k, spot, PATH_GOAL, 0);
    }
  }
  if (k.state === KIN_MOVING && walkUnit(w, k)) k.state = KIN_IDLE;
}

// ---------------------------------------------------------------------------
// Patrols

/**
 * Patrol: the player's warriors and Kin among `units` walk the loop of
 * `points` (2 to PATROL_MAX grid points) for ever. Returns how many took it.
 */
export function orderPatrol(w: World, player: PlayerId, units: unknown, points: unknown): number {
  if (!Array.isArray(points) || points.length < PATROL_MIN || points.length > PATROL_MAX) return 0;
  const nodes: number[] = [];
  for (const p of points) {
    if (!p || typeof p !== 'object') return 0;
    const q = p as { face?: unknown; i?: unknown; j?: unknown };
    const u = nodeAt(w, q.face, q.i, q.j);
    if (u < 0) return 0;
    nodes.push(u);
  }
  const list = ownUnits(w, player, units).filter(canFight);
  if (list.length === 0) return 0;
  const spots = nodes.map((u) => spotsAround(w, u, list.length));
  list.forEach((k, n) => {
    clearFor(k, JOB_PATROL);
    k.patrol = nodes.map((u, p) => (spots[p]!.length > 0 ? spots[p]![n % spots[p]!.length]! : u));
    k.patrolIdx = 0;
    k.jobNode = k.patrol[0]!;
    if (k.state !== KIN_WADING) {
      k.state = KIN_MOVING;
      requestPath(w, k, k.jobNode, PATH_GOAL, 0);
    }
  });
  return list.length;
}

/** A patrolling unit with nothing to fight: on to the point it is heading for, then the next. */
export function patrolWalk(w: World, k: Kin): void {
  if (k.state === KIN_FIGHTING || k.state === KIN_CHANTING) k.state = KIN_IDLE;
  const len = k.patrol.length;
  if (len < PATROL_MIN) {
    // (No loop: it stands where it is.)
    k.job = JOB_NONE;
    k.jobNode = k.node;
    if (k.role !== ROLE_KIN) k.post = k.node;
    k.state = KIN_IDLE;
    return;
  }
  if (k.patrolIdx < 0 || k.patrolIdx >= len) k.patrolIdx = 0;
  const dest = k.patrol[k.patrolIdx]!;
  // (After a chase, the walk is planned afresh.)
  if (k.state !== KIN_MOVING || (!k.pathPending && !within(w.graph, k.goalNode, dest, 20))) {
    k.jobNode = dest;
    k.state = KIN_MOVING;
    requestPath(w, k, dest, PATH_GOAL, 0);
  }
  if (walkUnit(w, k)) {
    k.patrolIdx = (k.patrolIdx + 1) % len;
    k.jobNode = k.patrol[k.patrolIdx]!;
    requestPath(w, k, k.jobNode, PATH_GOAL, 0);
  }
}

// ---------------------------------------------------------------------------
// Standing ground

/**
 * StandGround: the player's units among `units` that can fight take (`on`
 * true) or leave the stance. It doesn't bring anyone out of a lodge or tower.
 * Returns how many changed.
 */
export function orderStandGround(w: World, player: PlayerId, units: unknown, on: unknown): number {
  if (typeof on !== 'boolean' || !Array.isArray(units) || units.length > 1000) return 0;
  let n = 0;
  const seen = new Set<number>();
  for (const id of units) {
    if (!isInt(id) || seen.has(id)) continue;
    seen.add(id);
    const e = w.entities.byId.get(id);
    if (!e || e.kind !== KIND_KIN || e.dead || e.tribe < 0 || w.tribes[e.tribe]?.player !== player || !canFight(e)) continue;
    e.stand = on ? 1 : 0;
    n++;
  }
  return n;
}

/** Whether a unit holds its ground right now (the stance, and not under an explicit Attack order). */
export function holding(k: Kin): boolean {
  return k.stand !== 0 && !(k.job === JOB_ATTACK && k.fightBack === 0);
}

/** Cells within which a unit standing its ground looks for a fight. */
export function standCells(k: Kin): number {
  return k.role === ROLE_EMBER ? EMBER_RANGE : STAND_MELEE_CELLS;
}
