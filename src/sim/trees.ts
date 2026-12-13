// Trees: generated from the match seed in clusters, chopped for logs, and
// regrown from stumps.

import { type Rng, rngInt, rngRange } from './rng';
import { type Graph, MAX_NEIGHBOURS, bfs } from './graph';
import { nodeHeight } from './pathfind';
import {
  type EntityStore, type Tree, KIND_TREE, TREE_ORANGE, TREE_PINE, TREE_SPIRIT,
  addEntity, compactEntities, placeAtNode, removeEntity,
} from './entities';
import { FX_ONE } from './fixed';
import { type Topology, chord2 } from './topology';

/** Logs in a fully grown tree. */
export const LOGS_PER_TREE = 3;
/** Fully grown stage. */
export const TREE_FULL = 3;
/** Ticks a stump waits before a young tree sprouts (2 minutes). */
export const STUMP_TICKS = 1200;
/** Ticks between growth steps of a young tree. */
export const GROW_STEP_TICKS = 300;
/** Trees on a default planet (64 x 64 per face); scaled with the planet's size. */
export const TREE_TARGET = 300;
/** Trees grow between these heights (no beaches or snow) ... */
export const TREE_MIN_HEIGHT = 6;
export const TREE_MAX_HEIGHT = 60;
/** ... and where no straight step to a neighbour rises more than this (no steep rock). */
export const TREE_MAX_SLOPE = 11;

/** Steepest straight step from a node to its neighbours. */
export function maxSlope(graph: Graph, heights: Int32Array, u: number): number {
  const h = nodeHeight(graph, heights, u);
  let m = 0;
  const base = u * MAX_NEIGHBOURS;
  for (let s = 0; s < graph.count[u]!; s++) {
    if (graph.nbrDiag[base + s]) continue;
    const d = nodeHeight(graph, heights, graph.nbr[base + s]!) - h;
    if (d > m) m = d; else if (-d > m) m = -d;
  }
  return m;
}

export function goodTreeSpot(graph: Graph, heights: Int32Array, u: number): boolean {
  const h = nodeHeight(graph, heights, u);
  return h >= TREE_MIN_HEIGHT && h <= TREE_MAX_HEIGHT && maxSlope(graph, heights, u) <= TREE_MAX_SLOPE;
}

function pickSpecies(rng: Rng, h: number, main: number): number {
  const pineChance = h >= 35 ? 80 : h >= 18 ? 40 : 10;
  if (rngInt(rng, 100) < pineChance) return TREE_PINE;
  if (rngInt(rng, 100) < 75) return main;
  return main === TREE_ORANGE ? TREE_SPIRIT : TREE_ORANGE;
}

export function plantTree(store: EntityStore, graph: Graph, rng: Rng, u: number, species: number, growth: number): Tree {
  const t = addEntity<Tree>(store, {
    kind: KIND_TREE, face: 0, x: 0, y: 0, node: u, dead: 0,
    species, logs: growth === TREE_FULL ? LOGS_PER_TREE : 0, growth,
    timer: growth === TREE_FULL ? 0 : GROW_STEP_TICKS, burn: 0,
  });
  // A little jitter so the forest doesn't look like a grid (stays nearest to its node).
  const j = (FX_ONE * 3) / 10;
  placeAtNode(graph, t, u, rngRange(rng, -j, j), rngRange(rng, -j, j));
  return t;
}

/**
 * Grows forests in clusters. `blocked` marks nodes to keep clear (the
 * village). `nearHome` nodes, if given, seed two clusters close to home so
 * the tribe has wood to gather.
 */
export function generateTrees(
  store: EntityStore, graph: Graph, heights: Int32Array, rng: Rng,
  blocked: Uint8Array, nearHome: number[],
): void {
  const N = graph.topo.uniqueCount;
  // Scale with the face area (63 x 63 cells on the default planet).
  const cells = (graph.n - 1) * (graph.n - 1);
  const target = Math.floor((TREE_TARGET * cells) / (63 * 63));
  const occupied = new Uint8Array(N);
  let planted = 0;

  const cluster = (centre: number) => {
    const main = rngInt(rng, 2) === 0 ? TREE_ORANGE : TREE_SPIRIT;
    const size = rngRange(rng, 4, 14);
    const radius = rngRange(rng, 2, 4);
    // Candidate spots: every good node near the centre, in a fixed order.
    const spots: number[] = [];
    bfs(graph, centre, radius, (u) => {
      if (!blocked[u] && !occupied[u] && goodTreeSpot(graph, heights, u)) spots.push(u);
      return true;
    });
    for (let k = 0; k < size && spots.length > 0 && planted < target; k++) {
      const pick = rngInt(rng, spots.length);
      const u = spots[pick]!;
      spots[pick] = spots[spots.length - 1]!;
      spots.pop();
      occupied[u] = 1;
      plantTree(store, graph, rng, u, pickSpecies(rng, nodeHeight(graph, heights, u), main), TREE_FULL);
      planted++;
    }
  };

  for (const c of nearHome) cluster(c);
  for (let attempt = 0; attempt < 6000 && planted < target; attempt++) {
    const c = rngInt(rng, N);
    if (blocked[c] || !goodTreeSpot(graph, heights, c)) continue;
    cluster(c);
  }
}

/** Stage 8: how far out (in graph steps) each home's forests are counted and evened. */
export const FOREST_FAIR_STEPS = 12;
/** ... and the nearest a planted top-up tree stands to home. */
const FOREST_FAIR_MIN_STEPS = 5;

/**
 * Stage 8 fairness: counts the trees within `reach2` (squared chord) of each
 * home and nearer it than any other home, then plants groves on the poorer
 * sides until every home has as many as the richest. Each grove grows around
 * a random good spot on that side, nearest spots first. Returns the counts
 * before.
 *
 * Stage 13: with `trim` (three or four tribes), a side that runs out of good
 * ground before it catches up sets the count instead: the other sides lose
 * their trees farthest from home until every home has as many. (Two tribes
 * keep the stage 8 rule unchanged, so their matches are as before.)
 */
export function evenForests(
  store: EntityStore, graph: Graph, heights: Int32Array, rng: Rng, blocked: Uint8Array, homes: number[], reach2: number,
  trim = false,
): number[] {
  const topo = graph.topo;
  const sideOf = (u: number): number => {
    let best = -1, bestD = 0, tie = false;
    for (let k = 0; k < homes.length; k++) {
      const d = chord2(topo, homes[k]!, u);
      if (best < 0 || d < bestD) { best = k; bestD = d; tie = false; } else if (d === bestD) tie = true;
    }
    return tie || bestD > reach2 ? -1 : best;
  };
  const occupied = new Uint8Array(topo.uniqueCount);
  const counts = homes.map(() => 0);
  for (const e of store.list) {
    if (e.kind !== KIND_TREE || e.dead) continue;
    occupied[e.node] = 1;
    const side = sideOf(e.node);
    if (side >= 0) counts[side]!++;
  }
  const before = [...counts];
  const want = Math.max(...counts);
  for (let k = 0; k < homes.length; k++) {
    let need = want - counts[k]!;
    if (need <= 0) continue;
    const spots: number[] = [];
    bfs(graph, homes[k]!, FOREST_FAIR_STEPS, (u, depth) => {
      if (depth >= FOREST_FAIR_MIN_STEPS && !blocked[u] && !occupied[u] && sideOf(u) === k && goodTreeSpot(graph, heights, u)) spots.push(u);
      return nodeHeight(graph, heights, u) > 0;
    });
    while (need > 0 && spots.length > 0) {
      const centre = spots[rngInt(rng, spots.length)]!;
      const main = rngInt(rng, 2) === 0 ? TREE_ORANGE : TREE_SPIRIT;
      const size = Math.min(need, rngRange(rng, 4, 14));
      const near = groveOrder(topo, spots, centre).slice(0, size);
      for (const u of near) {
        occupied[u] = 1;
        plantTree(store, graph, rng, u, pickSpecies(rng, nodeHeight(graph, heights, u), main), TREE_FULL);
        need--;
      }
      const used = new Set(near);
      for (let i = spots.length - 1; i >= 0; i--) if (used.has(spots[i]!)) spots.splice(i, 1);
    }
    counts[k] = want - need;
  }
  const least = Math.min(...counts);
  if (trim && least < want) {
    const bySide: { t: Tree; d: number }[][] = homes.map(() => []);
    for (const e of store.list) {
      if (e.kind !== KIND_TREE || e.dead) continue;
      const side = sideOf(e.node);
      if (side >= 0) bySide[side]!.push({ t: e, d: chord2(topo, homes[side]!, e.node) });
    }
    for (const list of bySide) {
      list.sort((a, b) => b.d - a.d || b.t.id - a.t.id);
      for (let x = 0; x < list.length - least; x++) removeEntity(store, list[x]!.t);
    }
    compactEntities(store);
  }
  return before;
}

/** Spots nearest the centre first (ties by node number). */
function groveOrder(topo: Topology, spots: number[], centre: number): number[] {
  return spots.map((u) => ({ u, d: chord2(topo, centre, u) })).sort((a, b) => a.d - b.d || a.u - b.u).map((e) => e.u);
}

/** Grows stumps back into trees. Called once per tick. */
export function updateTrees(store: EntityStore): void {
  for (const e of store.list) {
    if (e.kind !== KIND_TREE || e.dead) continue;
    if (e.burn > 0) {
      // Burning (stage 8): a stump when the fire is out.
      if (--e.burn === 0) {
        e.growth = 0;
        e.logs = 0;
        e.timer = STUMP_TICKS;
      }
      continue;
    }
    if (e.growth === TREE_FULL) continue;
    if (--e.timer > 0) continue;
    e.growth++;
    if (e.growth === TREE_FULL) {
      e.logs = LOGS_PER_TREE;
      e.timer = 0;
    } else {
      e.timer = GROW_STEP_TICKS;
    }
  }
}

/** A fireball sets a grown tree alight (stage 8): no more logs; it burns, then is a stump. Returns whether it caught. */
export function igniteTree(t: Tree, ticks: number): boolean {
  if (t.dead || t.growth !== TREE_FULL || t.burn > 0) return false;
  t.burn = ticks;
  t.logs = 0;
  return true;
}

/** Takes one log. An emptied tree becomes a stump. Returns false if there was nothing to take. */
export function takeLog(t: Tree): boolean {
  if (t.dead || t.growth !== TREE_FULL || t.logs <= 0) return false;
  t.logs--;
  if (t.logs === 0) {
    t.growth = 0;
    t.timer = STUMP_TICKS;
  }
  return true;
}

/** Removes trees and stumps whose ground is now under water. Returns the removed ids. */
export function removeSunkTrees(store: EntityStore, graph: Graph, heights: Int32Array, changed: Uint8Array): number[] {
  const out: number[] = [];
  for (const e of store.list) {
    if (e.kind !== KIND_TREE || e.dead || !changed[e.node]) continue;
    if (nodeHeight(graph, heights, e.node) <= 0) {
      removeEntity(store, e);
      out.push(e.id);
    }
  }
  return out;
}
