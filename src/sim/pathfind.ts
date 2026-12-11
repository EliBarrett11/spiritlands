// A* pathfinding on the planet's walking graph, with a work budget per tick.
//
// Units ask for paths by joining a FIFO queue. Each tick the pathfinder
// expands at most PATH_NODE_BUDGET nodes in total, across as many requests as
// that allows. A search that runs out of budget is resumed on the next tick,
// so a crowd of units asking at once costs a few ticks of waiting, not one
// slow tick. Every choice (heap order, neighbour order, ties) is decided by
// integers alone, so all clients find the same paths.

import { isqrt } from './fixed';
import { chord2 } from './topology';
import { COST_DIAGONAL, COST_STRAIGHT, MAX_NEIGHBOURS, type Graph } from './graph';
import { GROUND_LAVA, GROUND_MIRE } from './spells';

/** Nodes expanded per tick, shared by every unit. */
export const PATH_NODE_BUDGET = 2500;
/** A single search gives up after this many nodes and uses its best point so far. */
export const SEARCH_NODE_CAP = 8000;
/** Steepest straight step (in height units) a unit can climb or descend. Diagonals allow 1.4x. */
export const MAX_CLIMB = 24;
/** Extra path cost per height unit of slope on a step. */
export const SLOPE_COST = 1;

/** Walk on land to a goal node (or the closest reachable point to it). */
export const PATH_GOAL = 0;
/** Find the nearest land, wading through water (used when the ground sinks). */
export const PATH_TO_LAND = 1;
/** Stage 11b: a canoe's path: water nodes only (height at or below sea level), no slope cost. */
export const PATH_WATER = 2;

export interface PathRequest {
  start: number;
  goal: number;
  mode: number;
}

export interface Pathfinder {
  /** Unit ids waiting for a search, first come first served. */
  queue: number[];
  /** Unit whose search is in progress, or -1. */
  active: number;
  /** Nodes expanded during the last tick. */
  nodesLastTick: number;
  /** Searches finished so far. */
  searches: number;
  // Search in progress.
  start: number;
  goal: number;
  mode: number;
  expanded: number;
  best: number;
  bestH: number;
  bestG: number;
  // Scratch space, reused between searches (stamped by generation).
  gen: number;
  stamp: Int32Array;
  closed: Int32Array;
  g: Int32Array;
  parent: Int32Array;
  heapF: number[];
  heapH: number[];
  heapN: number[];
}

export function createPathfinder(nodeCount: number): Pathfinder {
  return {
    queue: [], active: -1, nodesLastTick: 0, searches: 0,
    start: 0, goal: 0, mode: 0, expanded: 0, best: -1, bestH: 0, bestG: 0,
    gen: 0,
    stamp: new Int32Array(nodeCount),
    closed: new Int32Array(nodeCount),
    g: new Int32Array(nodeCount),
    parent: new Int32Array(nodeCount),
    heapF: [], heapH: [], heapN: [],
  };
}

/** Height of a node. */
export function nodeHeight(graph: Graph, heights: Int32Array, u: number): number {
  return heights[graph.g0[u]!]!;
}

/** A* heuristic: straight-line distance in units of the longest grid step, times 10. */
function heuristic(graph: Graph, u: number, goal: number): number {
  return Math.floor((isqrt(chord2(graph.topo, u, goal)) * COST_STRAIGHT) / graph.maxStepChord);
}

// --- binary heap ordered by (f, h, node id): a total order, so ties are deterministic

function less(pf: Pathfinder, a: number, b: number): boolean {
  const fa = pf.heapF[a]!, fb = pf.heapF[b]!;
  if (fa !== fb) return fa < fb;
  const ha = pf.heapH[a]!, hb = pf.heapH[b]!;
  if (ha !== hb) return ha < hb;
  return pf.heapN[a]! < pf.heapN[b]!;
}

function swap(pf: Pathfinder, a: number, b: number): void {
  let t = pf.heapF[a]!; pf.heapF[a] = pf.heapF[b]!; pf.heapF[b] = t;
  t = pf.heapH[a]!; pf.heapH[a] = pf.heapH[b]!; pf.heapH[b] = t;
  t = pf.heapN[a]!; pf.heapN[a] = pf.heapN[b]!; pf.heapN[b] = t;
}

function heapPush(pf: Pathfinder, f: number, h: number, node: number): void {
  let i = pf.heapN.length;
  pf.heapF.push(f);
  pf.heapH.push(h);
  pf.heapN.push(node);
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (!less(pf, i, p)) break;
    swap(pf, i, p);
    i = p;
  }
}

function heapPop(pf: Pathfinder): number {
  const top = pf.heapN[0]!;
  const last = pf.heapN.length - 1;
  if (last > 0) swap(pf, 0, last);
  pf.heapF.pop();
  pf.heapH.pop();
  pf.heapN.pop();
  let i = 0;
  const n = pf.heapN.length;
  for (;;) {
    const l = i * 2 + 1, r = l + 1;
    let m = i;
    if (l < n && less(pf, l, m)) m = l;
    if (r < n && less(pf, r, m)) m = r;
    if (m === i) break;
    swap(pf, i, m);
    i = m;
  }
  return top;
}

/** Starts a fresh search (any search in progress is dropped). */
function beginSearch(pf: Pathfinder, graph: Graph, req: PathRequest): void {
  pf.gen = (pf.gen + 1) | 0;
  if (pf.gen === 0) {
    pf.stamp.fill(0);
    pf.closed.fill(0);
    pf.gen = 1;
  }
  pf.start = req.start;
  pf.goal = req.goal;
  pf.mode = req.mode;
  pf.expanded = 0;
  pf.heapF.length = 0;
  pf.heapH.length = 0;
  pf.heapN.length = 0;
  const h = req.mode !== PATH_TO_LAND ? heuristic(graph, req.start, req.goal) : 0;
  pf.stamp[req.start] = pf.gen;
  pf.g[req.start] = 0;
  pf.parent[req.start] = -1;
  pf.best = req.start;
  pf.bestH = h;
  pf.bestG = 0;
  heapPush(pf, h, h, req.start);
}

function buildPath(pf: Pathfinder, end: number): number[] {
  const path: number[] = [];
  for (let u = end; u >= 0; u = pf.parent[u]!) path.push(u);
  path.reverse();
  return path;
}

/**
 * Expands up to `budget` nodes of the current search. Returns the finished
 * path, or null if the search needs more budget.
 */
function continueSearch(
  pf: Pathfinder, graph: Graph, heights: Int32Array, budget: { left: number }, blocked: Uint8Array | null,
  ground: Uint8Array | null,
): number[] | null {
  const toLand = pf.mode === PATH_TO_LAND;
  const water = pf.mode === PATH_WATER;
  // Stage 9: paths go round mire and lava, unless the walk starts in it (then any way out).
  const avoid = ground && ground[pf.start] !== GROUND_MIRE && ground[pf.start] !== GROUND_LAVA ? ground : null;
  while (budget.left > 0) {
    if (pf.heapN.length === 0 || pf.expanded >= SEARCH_NODE_CAP) {
      // Unreachable (or too far): walk to the closest point found.
      return toLand ? [pf.start] : buildPath(pf, pf.best);
    }
    const u = heapPop(pf);
    if (pf.closed[u] === pf.gen) continue;
    pf.closed[u] = pf.gen;
    pf.expanded++;
    budget.left--;
    const hu = nodeHeight(graph, heights, u);
    if (toLand) {
      if (hu > 0) return buildPath(pf, u);
    } else {
      if (u === pf.goal) return buildPath(pf, u);
      const h = heuristic(graph, u, pf.goal);
      const g = pf.g[u]!;
      if (h < pf.bestH || (h === pf.bestH && (g < pf.bestG || (g === pf.bestG && u < pf.best)))) {
        pf.best = u;
        pf.bestH = h;
        pf.bestG = g;
      }
    }
    const base = u * MAX_NEIGHBOURS;
    const gu = pf.g[u]!;
    for (let s = 0; s < graph.count[u]!; s++) {
      const v = graph.nbr[base + s]!;
      if (pf.closed[v] === pf.gen) continue;
      // Buildings are walls (stage 5d).
      if (blocked && blocked[v]) continue;
      if (avoid && (avoid[v] === GROUND_MIRE || avoid[v] === GROUND_LAVA)) continue;
      const diag = graph.nbrDiag[base + s] === 1;
      let cost = diag ? COST_DIAGONAL : COST_STRAIGHT;
      const hv = nodeHeight(graph, heights, v);
      if (water) {
        if (hv > 0) continue; // water only
      } else if (!toLand) {
        if (hv <= 0) continue; // land only
        const dh = hv > hu ? hv - hu : hu - hv;
        if (dh > (diag ? (MAX_CLIMB * 14) / 10 : MAX_CLIMB)) continue;
        cost += dh * SLOPE_COST;
      }
      const gv = gu + cost;
      if (pf.stamp[v] === pf.gen && pf.g[v]! <= gv) continue;
      pf.stamp[v] = pf.gen;
      pf.g[v] = gv;
      pf.parent[v] = u;
      const h = toLand ? 0 : heuristic(graph, v, pf.goal);
      // Slightly greedy (h weighted 1.25): far fewer nodes, near-shortest paths.
      heapPush(pf, gv + h + (h >> 2), h, v);
    }
  }
  return null;
}

/** Puts a unit in the queue (or restarts its search if it is the one in progress). */
export function enqueuePath(pf: Pathfinder, unit: number, alreadyPending: boolean): void {
  if (pf.active === unit) {
    pf.active = -1;
    pf.queue.unshift(unit);
    return;
  }
  if (!alreadyPending) pf.queue.push(unit);
}

/** Drops the search in progress so it starts again (used when the terrain changes). */
export function restartActive(pf: Pathfinder): void {
  if (pf.active >= 0) {
    pf.queue.unshift(pf.active);
    pf.active = -1;
  }
}

/**
 * Runs queued searches within this tick's node budget.
 * `request` returns the search for a unit (or null if it no longer wants one);
 * `deliver` hands over a finished path.
 */
export function runPathfinder(
  pf: Pathfinder,
  graph: Graph,
  heights: Int32Array,
  request: (unit: number) => PathRequest | null,
  deliver: (unit: number, path: number[]) => void,
  nodeBudget: number = PATH_NODE_BUDGET,
  blocked: Uint8Array | null = null,
  ground: Uint8Array | null = null,
): void {
  const budget = { left: nodeBudget };
  while (budget.left > 0) {
    if (pf.active < 0) {
      let next = -1;
      let req: PathRequest | null = null;
      while (pf.queue.length > 0 && !req) {
        next = pf.queue.shift()!;
        req = request(next);
      }
      if (!req) break;
      pf.active = next;
      beginSearch(pf, graph, req);
    }
    const path = continueSearch(pf, graph, heights, budget, blocked, ground);
    if (path) {
      const unit = pf.active;
      pf.active = -1;
      pf.searches++;
      deliver(unit, path);
    }
  }
  pf.nodesLastTick = nodeBudget - budget.left;
}
