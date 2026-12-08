// The tribe and its Kin: placement at the start of a match, the Kin state
// machine, walking along paths, and the MoveUnits / GatherTree orders.

import { type Fx, FX_ONE, idiv, isqrt } from './fixed';
import { type Rng, rngInt, rngRange } from './rng';
import { type Graph, MAX_NEIGHBOURS, aliasOnFace, bfs } from './graph';
import { chord2 } from './topology';
import {
  type Pathfinder, MAX_CLIMB, PATH_GOAL, PATH_TO_LAND, enqueuePath, nodeHeight, restartActive, runPathfinder,
} from './pathfind';
import {
  type Building, type EntityStore, type Kin, type Tree, KIND_CIRCLE, KIND_KIN, KIND_TREE, KIND_WOODPILE,
  addEntity, nearestNode, nodeCoords, nodeFace, placeAtNode,
} from './entities';
import { TREE_FULL, generateTrees, takeLog, goodTreeSpot, removeSunkTrees } from './trees';
import type { PlayerId } from './commands';

/** Kin in a new tribe. */
export const KIN_START = 10;
/** Walking speed on flat land, in grid steps per tick (16.16). About 1.4 steps a second. */
export const KIN_SPEED: Fx = 9175;
/** Ticks of chopping per log (3 seconds). */
export const CHOP_TICKS = 30;
/** Kin with nothing to do that never gather by themselves, so some are always seen wandering. */
export const MIN_IDLE_KIN = 2;
/** Idle Kin look for trees this many steps from home. */
export const AUTO_GATHER_RADIUS = 10;
/** After a tree is used up, gatherers look for another this many steps away. */
export const NEXT_TREE_RADIUS = 8;
/** Idle Kin wander this many steps around home. */
export const WANDER_RADIUS = 4;
/** Kin further than this from home count as away (they wander where they are). */
export const HOME_RADIUS = 12;
/** Ticks an idle Kin waits between decisions (random in this range). */
export const IDLE_MIN = 20;
export const IDLE_MAX = 60;
/** Most units one order can carry. */
export const MAX_ORDER_UNITS = 1000;

export const KIN_IDLE = 0;
export const KIN_MOVING = 1;
export const KIN_CHOPPING = 2;
export const KIN_CARRYING = 3;
export const KIN_WADING = 4;

export const JOB_NONE = 0;
export const JOB_MOVE = 1;
export const JOB_GATHER = 2;

export interface Tribe {
  id: number;
  player: PlayerId;
  homeNode: number;
  /** Entity ids of the Spirit Circle and the wood pile. */
  circle: number;
  pile: number;
  pileNode: number;
  wood: number;
}

/** Things that happened during a tick, for the renderer. Not part of the checksum. */
export type SimEvent =
  | { type: 'log'; unit: number; tree: number }
  | { type: 'wood'; unit: number; tribe: number }
  | { type: 'treeSunk'; tree: number };

export interface World {
  graph: Graph;
  heights: Int32Array;
  rng: Rng;
  entities: EntityStore;
  tribes: Tribe[];
  pathfinder: Pathfinder;
  events: SimEvent[];
}

// --- small helpers

function h(w: World, u: number): number {
  return nodeHeight(w.graph, w.heights, u);
}

/** Squared chord length of `tenths` / 10 typical grid steps (a typical step is 4/5 of the longest). */
function stepsChord2(graph: Graph, tenths: number): number {
  const c = idiv(graph.maxStepChord * 4 * tenths, 50);
  return c * c;
}

/** True if node `a` is within `tenths` / 10 typical grid steps of node `b`. */
function within(graph: Graph, a: number, b: number, tenths: number): boolean {
  return chord2(graph.topo, a, b) <= stepsChord2(graph, tenths);
}

function treeById(w: World, id: number): Tree | null {
  const e = w.entities.byId.get(id);
  return e && e.kind === KIND_TREE && !e.dead ? e : null;
}

function usable(t: Tree | null): t is Tree {
  return !!t && !t.dead && t.growth === TREE_FULL && t.logs > 0;
}

/** Face shared by two neighbouring nodes, or -1. */
function edgeFace(graph: Graph, a: number, b: number): number {
  const base = a * MAX_NEIGHBOURS;
  for (let s = 0; s < graph.count[a]!; s++) if (graph.nbr[base + s] === b) return graph.nbrFace[base + s]!;
  return -1;
}

// --- placing a tribe

/** Sets the ground around a node to one height (all aliases), easing the ring just outside. */
function flattenAround(w: World, centre: number, steps: number, target: number): void {
  const { graph, heights } = w;
  const topo = graph.topo;
  const inner = stepsChord2(graph, steps * 10 + 5);
  const outer = stepsChord2(graph, steps * 10 + 15);
  bfs(graph, centre, steps + 2, (u) => {
    const d2 = chord2(topo, centre, u);
    if (d2 > outer) return true;
    const cur = h(w, u);
    const next = d2 <= inner ? target : (cur + target) >> 1;
    for (let k = topo.aliasStart[u]!; k < topo.aliasStart[u + 1]!; k++) heights[topo.aliasList[k]!] = next;
    return true;
  });
}

/** A good flat, inland spot for a village: deterministic for a given planet. */
export function findHomeSpot(graph: Graph, heights: Int32Array): number {
  const N = graph.topo.uniqueCount;
  const H = (u: number) => nodeHeight(graph, heights, u);
  let best = -1;
  let bestScore = -Infinity;
  for (let u = 0; u < N; u += 3) {
    const hc = H(u);
    if (hc < 6 || hc > 40) continue;
    let ok = true;
    let rough = 0;
    bfs(graph, u, 4, (v) => {
      const hv = H(v);
      if (hv < 4) ok = false;
      rough += hv > hc ? hv - hc : hc - hv;
      return ok;
    });
    if (!ok) continue;
    let land = 0;
    bfs(graph, u, 9, (v) => {
      if (H(v) <= 0) return false;
      land++;
      return true;
    });
    const score = land * 4 - rough;
    if (score > bestScore) {
      bestScore = score;
      best = u;
    }
  }
  if (best >= 0) return best;
  // Tiny or odd planets: the highest point will do.
  let top = 0;
  for (let u = 1; u < N; u++) if (H(u) > H(top)) top = u;
  return top;
}

function spawnKin(w: World, tribe: number, u: number): Kin {
  const kin = addEntity<Kin>(w.entities, {
    kind: KIND_KIN, face: 0, x: 0, y: 0, node: u, dead: 0,
    tribe, state: KIN_IDLE, job: JOB_NONE, jobTree: -1, jobNode: -1, carrying: 0,
    timer: rngRange(w.rng, 5, IDLE_MAX), path: [], pathIdx: 0, atNode: -1, pathPending: 0,
    goalNode: -1, goalMode: PATH_GOAL, stopShort: 0,
  });
  const j = (FX_ONE * 3) / 10;
  placeAtNode(w.graph, kin, u, rngRange(w.rng, -j, j), rngRange(w.rng, -j, j));
  return kin;
}

/**
 * Places a tribe for `player`: the Spirit Circle on a flat spot, a wood pile
 * beside it (both on flattened ground), forests nearby and `kinCount` Kin.
 * Trees for the whole planet are generated here too, around the village.
 */
export function placeTribeAndTrees(w: World, player: PlayerId, kinCount: number): Tribe {
  const { graph } = w;
  const home = findHomeSpot(graph, w.heights);
  const homeHeight = Math.max(6, h(w, home));
  flattenAround(w, home, 2, homeHeight);

  // The wood pile: the first good node 3 steps out.
  let pileNode = -1;
  bfs(graph, home, 3, (u, depth) => {
    if (pileNode < 0 && depth === 3 && h(w, u) > 2) pileNode = u;
    return pileNode < 0;
  });
  if (pileNode < 0) pileNode = home;
  flattenAround(w, pileNode, 1, homeHeight);

  const circle = addEntity<Building>(w.entities, {
    kind: KIND_CIRCLE, face: 0, x: 0, y: 0, node: home, dead: 0, tribe: w.tribes.length,
  });
  placeAtNode(graph, circle, home);
  const pile = addEntity<Building>(w.entities, {
    kind: KIND_WOODPILE, face: 0, x: 0, y: 0, node: pileNode, dead: 0, tribe: w.tribes.length,
  });
  placeAtNode(graph, pile, pileNode);
  const tribe: Tribe = {
    id: w.tribes.length, player, homeNode: home, circle: circle.id, pile: pile.id, pileNode, wood: 0,
  };
  w.tribes.push(tribe);

  // Keep the village clear of trees, and seed two forests a short walk away.
  const blocked = new Uint8Array(graph.topo.uniqueCount);
  bfs(graph, home, 4, (u) => { blocked[u] = 1; return true; });
  bfs(graph, pileNode, 2, (u) => { blocked[u] = 1; return true; });
  const ring: number[] = [];
  bfs(graph, home, 9, (u, depth) => {
    if (depth >= 6 && goodTreeSpot(graph, w.heights, u)) ring.push(u);
    return h(w, u) > 0;
  });
  const nearHome: number[] = [];
  for (let k = 0; k < 2 && ring.length > 0; k++) nearHome.push(ring[rngInt(w.rng, ring.length)]!);
  generateTrees(w.entities, graph, w.heights, w.rng, blocked, nearHome);

  // Kin stand around the circle, on land, outside its footprint.
  const spots: number[] = [];
  bfs(graph, home, 14, (u, depth) => {
    if (h(w, u) <= 0) return false;
    if (depth >= 2 && u !== pileNode) spots.push(u);
    return true;
  });
  if (spots.length === 0) spots.push(home);
  for (let k = 0; k < kinCount; k++) spawnKin(w, tribe.id, spots[k % spots.length]!);
  return tribe;
}

// --- paths

/**
 * Queues a path search. The unit stops until it gets the path, unless
 * `keepWalking` (a re-plan of the same trip), when it carries on along the old one.
 */
function requestPath(w: World, kin: Kin, goal: number, mode: number, stopShort: number, keepWalking = false): void {
  kin.goalNode = goal;
  kin.goalMode = mode;
  kin.stopShort = stopShort;
  enqueuePath(w.pathfinder, kin.id, kin.pathPending === 1);
  kin.pathPending = 1;
  if (!keepWalking) {
    kin.path = [];
    kin.pathIdx = 0;
  }
}

/** Asks for the same path again (the terrain along it changed). */
export function repath(w: World, kin: Kin): void {
  if (kin.goalNode >= 0) requestPath(w, kin, kin.goalNode, kin.goalMode, kin.stopShort, true);
}

/** Runs queued path searches within this tick's budget. */
export function runPaths(w: World): void {
  runPathfinder(
    w.pathfinder, w.graph, w.heights,
    (unit) => {
      const k = w.entities.byId.get(unit);
      if (!k || k.kind !== KIND_KIN || k.dead || !k.pathPending) return null;
      return { start: k.node, goal: k.goalNode, mode: k.goalMode };
    },
    (unit, path) => {
      const k = w.entities.byId.get(unit);
      if (!k || k.kind !== KIND_KIN) return;
      if (k.stopShort && path.length >= 2 && path[path.length - 1] === k.goalNode) path.pop();
      k.pathPending = 0;
      k.path = path;
      k.pathIdx = 0;
      k.atNode = -1;
      // The path starts at the nearest node. If the unit is already past it,
      // head straight for the next one instead of stepping back.
      if (path.length >= 2 && aliasOnFace(w.graph, path[1]!, k.face) >= 0) k.pathIdx = 1;
    },
  );
}

/** Speed for the next stretch: slower uphill and in water. */
function speedOf(w: World, kin: Kin): number {
  const here = h(w, kin.node);
  // Wading: a steady three-quarter pace, whatever the sea floor does.
  if (here <= 0) return (KIN_SPEED * 3) >> 2;
  let speed = KIN_SPEED;
  if (kin.pathIdx < kin.path.length) {
    const rise = Math.min(MAX_CLIMB, h(w, kin.path[kin.pathIdx]!) - here);
    if (rise > 0) speed = idiv(speed * 16, 16 + rise);
  }
  return speed;
}

/**
 * Moves a unit along its path for one tick. Returns true when it has reached
 * the end of its path (false while waiting for one).
 */
function walk(w: World, kin: Kin): boolean {
  const { graph } = w;
  const n = graph.n;
  let remaining = speedOf(w, kin);
  while (kin.pathIdx < kin.path.length && remaining > 0) {
    const target = kin.path[kin.pathIdx]!;
    // Standing on a node: move onto the face shared with the next node.
    if (kin.atNode >= 0 && kin.atNode !== target) {
      const f = edgeFace(graph, kin.atNode, target);
      if (f >= 0 && f !== kin.face) {
        const [x, y] = nodeCoords(graph, kin.atNode, f);
        kin.face = f;
        kin.x = x;
        kin.y = y;
      }
    }
    const g = aliasOnFace(graph, target, kin.face);
    if (g < 0) {
      // Not reachable on this face (should not happen): step onto the node.
      placeAtNode(graph, kin, target);
      kin.atNode = target;
      kin.pathIdx++;
      continue;
    }
    const rem = g - kin.face * n * n;
    const tj = Math.floor(rem / n);
    const tx = (rem - tj * n) * FX_ONE;
    const ty = tj * FX_ONE;
    const dx = tx - kin.x;
    const dy = ty - kin.y;
    const dist = isqrt(dx * dx + dy * dy);
    if (dist <= remaining) {
      kin.x = tx;
      kin.y = ty;
      remaining -= dist;
      kin.atNode = target;
      kin.pathIdx++;
    } else {
      kin.x = (kin.x + idiv(dx * remaining, dist)) | 0;
      kin.y = (kin.y + idiv(dy * remaining, dist)) | 0;
      kin.atNode = -1;
      remaining = 0;
    }
  }
  kin.node = nearestNode(graph, kin.face, kin.x, kin.y);
  // Waiting for a (new) path is never an arrival.
  return !kin.pathPending && kin.pathIdx >= kin.path.length;
}

// --- jobs

/** The nearest tree with logs to `from` within `steps`, preferring trees not already claimed. */
function findTree(w: World, from: number, steps: number, self: Kin | null): Tree | null {
  const claims = new Map<number, number>();
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e === self || e.job !== JOB_GATHER || e.carrying) continue;
    claims.set(e.jobTree, (claims.get(e.jobTree) ?? 0) + 1);
  }
  const max = stepsChord2(w.graph, steps * 10);
  let best: Tree | null = null;
  let bestFree = false;
  let bestD = 0;
  for (const e of w.entities.list) {
    if (e.kind !== KIND_TREE || !usable(e)) continue;
    const d = chord2(w.graph.topo, from, e.node);
    if (d > max) continue;
    const free = e.logs > (claims.get(e.id) ?? 0);
    if (!best || (free && !bestFree) || (free === bestFree && d < bestD)) {
      best = e;
      bestFree = free;
      bestD = d;
    }
  }
  return best;
}

function goIdle(w: World, kin: Kin): void {
  kin.state = KIN_IDLE;
  kin.job = JOB_NONE;
  kin.jobTree = -1;
  kin.jobNode = -1;
  kin.timer = rngRange(w.rng, IDLE_MIN, IDLE_MAX);
  kin.path = [];
  kin.pathIdx = 0;
}

function goDeliver(w: World, kin: Kin): void {
  kin.state = KIN_CARRYING;
  requestPath(w, kin, w.tribes[kin.tribe]!.pileNode, PATH_GOAL, 1);
}

function startGather(w: World, kin: Kin, t: Tree): void {
  kin.job = JOB_GATHER;
  kin.jobTree = t.id;
  kin.jobNode = -1;
  if (kin.carrying) {
    goDeliver(w, kin);
    return;
  }
  kin.state = KIN_MOVING;
  requestPath(w, kin, t.node, PATH_GOAL, 1);
}

/** Finds another tree near the last one (or near the unit), or goes idle. */
function nextTreeOrIdle(w: World, kin: Kin): void {
  const old = treeById(w, kin.jobTree);
  const t = findTree(w, old ? old.node : kin.node, NEXT_TREE_RADIUS, kin);
  if (t) startGather(w, kin, t);
  else goIdle(w, kin);
}

function nearNode(w: World, kin: Kin, u: number): boolean {
  return within(w.graph, kin.node, u, 22);
}

function startWade(w: World, kin: Kin): void {
  kin.state = KIN_WADING;
  kin.timer = 30;
  requestPath(w, kin, kin.node, PATH_TO_LAND, 0);
}

/** Back on land after wading: carry on with whatever the unit was doing. */
function resume(w: World, kin: Kin): void {
  if (kin.carrying && kin.job !== JOB_MOVE) {
    goDeliver(w, kin);
    return;
  }
  if (kin.job === JOB_GATHER) {
    const t = treeById(w, kin.jobTree);
    if (usable(t)) startGather(w, kin, t);
    else nextTreeOrIdle(w, kin);
  } else if (kin.job === JOB_MOVE && kin.jobNode >= 0) {
    kin.state = KIN_MOVING;
    requestPath(w, kin, kin.jobNode, PATH_GOAL, 0);
  } else {
    const spot = kin.jobNode;
    goIdle(w, kin);
    kin.jobNode = spot;
  }
}

function wander(w: World, kin: Kin, tribe: Tribe): void {
  const { graph } = w;
  // Kin sent somewhere stay around that spot; others stay around home (or where they are, if away).
  const centre = kin.jobNode >= 0 ? kin.jobNode
    : within(graph, kin.node, tribe.homeNode, HOME_RADIUS * 10) ? tribe.homeNode : kin.node;
  const face = nodeFace(graph, centre);
  const [cx, cy] = nodeCoords(graph, centre, face);
  const dx = rngRange(w.rng, -WANDER_RADIUS, WANDER_RADIUS);
  const dy = rngRange(w.rng, -WANDER_RADIUS, WANDER_RADIUS);
  const target = nearestNode(graph, face, (cx + dx * FX_ONE) | 0, (cy + dy * FX_ONE) | 0);
  if (target === kin.node || h(w, target) <= 0) return;
  kin.state = KIN_MOVING;
  requestPath(w, kin, target, PATH_GOAL, 0);
}

function updateIdle(w: World, kin: Kin, free: number[]): void {
  if (--kin.timer > 0) return;
  kin.timer = rngRange(w.rng, IDLE_MIN, IDLE_MAX);
  if (kin.carrying) {
    goDeliver(w, kin);
    return;
  }
  const tribe = w.tribes[kin.tribe]!;
  const atHome = within(w.graph, kin.node, tribe.homeNode, HOME_RADIUS * 10);
  // Kin the player sent somewhere (jobNode set) wait there instead of gathering.
  if (atHome && kin.jobNode < 0 && free[kin.tribe]! > MIN_IDLE_KIN) {
    const t = findTree(w, tribe.homeNode, AUTO_GATHER_RADIUS, kin);
    if (t) {
      free[kin.tribe]!--;
      startGather(w, kin, t);
      return;
    }
  }
  if (rngInt(w.rng, 3) !== 0) wander(w, kin, tribe);
}

function arriveMoving(w: World, kin: Kin): void {
  if (kin.job === JOB_GATHER) {
    const t = treeById(w, kin.jobTree);
    if (usable(t) && nearNode(w, kin, t.node)) {
      kin.state = KIN_CHOPPING;
      kin.timer = CHOP_TICKS;
    } else if (usable(t)) {
      goIdle(w, kin); // could not reach it
      kin.timer = IDLE_MAX;
    } else {
      nextTreeOrIdle(w, kin);
    }
    return;
  }
  // Arrived where we were sent (or finished a wander there): idle, remembering the spot.
  const spot = kin.jobNode;
  goIdle(w, kin);
  kin.jobNode = spot;
}

function updateChopping(w: World, kin: Kin): void {
  const t = treeById(w, kin.jobTree);
  if (!usable(t)) {
    nextTreeOrIdle(w, kin);
    return;
  }
  if (--kin.timer > 0) return;
  if (takeLog(t)) {
    kin.carrying = 1;
    w.events.push({ type: 'log', unit: kin.id, tree: t.id });
    goDeliver(w, kin);
  } else {
    nextTreeOrIdle(w, kin);
  }
}

function arriveCarrying(w: World, kin: Kin): void {
  const tribe = w.tribes[kin.tribe]!;
  if (!nearNode(w, kin, tribe.pileNode)) {
    // Could not reach the pile: wait, then try again.
    kin.state = KIN_IDLE;
    kin.timer = IDLE_MAX;
    return;
  }
  tribe.wood++;
  kin.carrying = 0;
  w.events.push({ type: 'wood', unit: kin.id, tribe: tribe.id });
  if (kin.job === JOB_GATHER) {
    const t = treeById(w, kin.jobTree);
    if (usable(t)) startGather(w, kin, t);
    else nextTreeOrIdle(w, kin);
  } else {
    goIdle(w, kin);
  }
}

function arriveWading(w: World, kin: Kin): void {
  if (h(w, kin.node) > 0) {
    resume(w, kin);
    return;
  }
  // No land found yet: wait a little and look again.
  if (--kin.timer <= 0) startWade(w, kin);
}

/** Updates every Kin in id order, then runs the pathfinder. */
export function updateKin(w: World): void {
  const free = w.tribes.map(() => 0);
  for (const e of w.entities.list) {
    if (e.kind === KIND_KIN && e.job === JOB_NONE && !e.carrying) free[e.tribe]!++;
  }
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead) continue;
    if (e.state !== KIN_WADING && h(w, e.node) <= 0) startWade(w, e);
    switch (e.state) {
      case KIN_IDLE: updateIdle(w, e, free); break;
      case KIN_MOVING: if (walk(w, e)) arriveMoving(w, e); break;
      case KIN_CHOPPING: updateChopping(w, e); break;
      case KIN_CARRYING: if (walk(w, e)) arriveCarrying(w, e); break;
      case KIN_WADING: if (walk(w, e)) arriveWading(w, e); break;
    }
  }
  runPaths(w);
}

// --- orders

function isInt(v: unknown): v is number {
  return typeof v === 'number' && (v | 0) === v;
}

/** The player's own living Kin among `units`, without repeats, in the order given. */
function ownUnits(w: World, player: PlayerId, units: unknown): Kin[] {
  if (!Array.isArray(units) || units.length > MAX_ORDER_UNITS) return [];
  const out: Kin[] = [];
  const seen = new Set<number>();
  for (const id of units) {
    if (!isInt(id) || seen.has(id)) continue;
    seen.add(id);
    const e = w.entities.byId.get(id);
    if (!e || e.kind !== KIND_KIN || e.dead) continue;
    if (w.tribes[e.tribe]?.player !== player) continue;
    out.push(e);
  }
  return out;
}

/** MoveUnits: each unit walks to its own spot around the target, so they don't all pile up. */
export function orderMove(w: World, player: PlayerId, units: unknown, face: unknown, i: unknown, j: unknown): void {
  const n = w.graph.n;
  if (!isInt(face) || !isInt(i) || !isInt(j) || face < 0 || face > 5 || i < 0 || j < 0 || i >= n || j >= n) return;
  const kin = ownUnits(w, player, units);
  if (kin.length === 0) return;
  const target = w.graph.topo.uniqueOf[(face * n + j) * n + i]!;
  const spots: number[] = [];
  if (h(w, target) > 0) {
    bfs(w.graph, target, 30, (u) => {
      if (h(w, u) <= 0) return false;
      spots.push(u);
      return true;
    }, kin.length * 4);
  }
  for (let k = 0; k < kin.length; k++) {
    const unit = kin[k]!;
    unit.job = JOB_MOVE;
    unit.jobTree = -1;
    unit.jobNode = spots.length > 0 ? spots[k % spots.length]! : target;
    unit.state = KIN_MOVING;
    requestPath(w, unit, unit.jobNode, PATH_GOAL, 0);
  }
}

/** GatherTree: the units chop that tree (or the nearest one with logs, if it has none left). */
export function orderGather(w: World, player: PlayerId, units: unknown, tree: unknown): void {
  if (!isInt(tree)) return;
  const kin = ownUnits(w, player, units);
  const clicked = treeById(w, tree);
  if (!clicked || kin.length === 0) return;
  const t = clicked.growth === TREE_FULL && clicked.logs > 0
    ? clicked
    : findTree(w, clicked.node, NEXT_TREE_RADIUS, null);
  if (!t) return;
  for (const unit of kin) startGather(w, unit, t);
}

/**
 * Reacts to sculpting: trees on sunk ground are removed, and units whose path
 * crosses changed ground look for a new one. `changed` flags changed nodes.
 */
export function onTerrainChanged(w: World, changed: Uint8Array): void {
  for (const id of removeSunkTrees(w.entities, w.graph, w.heights, changed)) {
    w.events.push({ type: 'treeSunk', tree: id });
  }
  restartActive(w.pathfinder);
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead || e.pathPending) continue;
    for (let k = Math.max(0, e.pathIdx - 1); k < e.path.length; k++) {
      if (changed[e.path[k]!]) {
        repath(w, e);
        break;
      }
    }
  }
}
