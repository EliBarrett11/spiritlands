// Walking graph over the cube-sphere grid.
//
// Nodes are unique points (see topology.ts), so a point on a face edge or cube
// corner is one node however many faces it sits on. Each node lists up to 8
// neighbours. Every neighbour pair shares at least one face, and the graph
// records which, so a unit walking between them can move in that face's grid
// coordinates. The neighbour order is fixed, which keeps pathfinding
// deterministic.

import { isqrt } from './fixed';
import { planetIndex } from './planet';
import { chord2, getTopology, type Topology } from './topology';

export const MAX_NEIGHBOURS = 8;
/** Path cost of one straight grid step, and of one diagonal step. */
export const COST_STRAIGHT = 10;
export const COST_DIAGONAL = 14;

const OFFSETS: readonly (readonly [number, number])[] = [
  [1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1],
];

export interface Graph {
  topo: Topology;
  n: number;
  /** Neighbour count per node. */
  count: Uint8Array;
  /** Neighbour node ids, MAX_NEIGHBOURS slots per node. */
  nbr: Int32Array;
  /** Face shared with each neighbour (the lowest such face). */
  nbrFace: Uint8Array;
  /** 1 if the step to that neighbour is diagonal. */
  nbrDiag: Uint8Array;
  /** First alias (grid index) of each node: its height lives there. */
  g0: Int32Array;
  /** Longest straight step, as a chord in 16.16 units (for the A* heuristic). */
  maxStepChord: number;
}

const cache = new Map<number, Graph>();

export function getGraph(n: number): Graph {
  const hit = cache.get(n);
  if (hit) return hit;
  const topo = getTopology(n);
  const N = topo.uniqueCount;
  const count = new Uint8Array(N);
  const nbr = new Int32Array(N * MAX_NEIGHBOURS).fill(-1);
  const nbrFace = new Uint8Array(N * MAX_NEIGHBOURS);
  const nbrDiag = new Uint8Array(N * MAX_NEIGHBOURS);
  const g0 = new Int32Array(N);
  let maxStep2 = 0;
  for (let u = 0; u < N; u++) {
    g0[u] = topo.aliasList[topo.aliasStart[u]!]!;
    for (let k = topo.aliasStart[u]!; k < topo.aliasStart[u + 1]!; k++) {
      const g = topo.aliasList[k]!;
      const face = Math.floor(g / (n * n));
      const rem = g - face * n * n;
      const j = Math.floor(rem / n);
      const i = rem - j * n;
      for (const [di, dj] of OFFSETS) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
        const v = topo.uniqueOf[planetIndex(n, face, ii, jj)]!;
        const base = u * MAX_NEIGHBOURS;
        let dup = false;
        for (let s = 0; s < count[u]!; s++) if (nbr[base + s] === v) dup = true;
        if (dup) continue;
        const slot = base + count[u]!;
        nbr[slot] = v;
        nbrFace[slot] = face;
        nbrDiag[slot] = di !== 0 && dj !== 0 ? 1 : 0;
        count[u]!++;
        if (di === 0 || dj === 0) maxStep2 = Math.max(maxStep2, chord2(topo, u, v));
      }
    }
  }
  const graph: Graph = { topo, n, count, nbr, nbrFace, nbrDiag, g0, maxStepChord: isqrt(maxStep2) };
  cache.set(n, graph);
  return graph;
}

/** Grid index of node `u` on `face`, or -1 if the point is not on that face. */
export function aliasOnFace(graph: Graph, u: number, face: number): number {
  const { topo, n } = graph;
  for (let k = topo.aliasStart[u]!; k < topo.aliasStart[u + 1]!; k++) {
    const g = topo.aliasList[k]!;
    if (Math.floor(g / (n * n)) === face) return g;
  }
  return -1;
}

/** Face of a grid index. */
export function faceOf(n: number, g: number): number {
  return Math.floor(g / (n * n));
}

const bfsStamp = new Map<number, Int32Array>();
let bfsGen = 0;

/**
 * Visits nodes in breadth-first order (by grid steps, diagonals counting as
 * one) up to `maxDepth` steps from `start`. `visit` returns false to stop
 * expanding through that node. The order is deterministic.
 */
export function bfs(
  graph: Graph, start: number, maxDepth: number,
  visit: (u: number, depth: number) => boolean,
  maxNodes = 0x7fffffff,
): void {
  let stamp = bfsStamp.get(graph.n);
  if (!stamp) {
    stamp = new Int32Array(graph.topo.uniqueCount);
    bfsStamp.set(graph.n, stamp);
  }
  bfsGen = (bfsGen + 1) | 0;
  if (bfsGen === 0) {
    stamp.fill(0);
    bfsGen = 1;
  }
  const gen = bfsGen;
  stamp[start] = gen;
  let frontier = [start];
  let visited = 0;
  for (let depth = 0; depth <= maxDepth && frontier.length > 0; depth++) {
    const next: number[] = [];
    for (const u of frontier) {
      if (visited++ >= maxNodes) return;
      if (!visit(u, depth)) continue;
      if (depth === maxDepth) continue;
      const base = u * MAX_NEIGHBOURS;
      for (let s = 0; s < graph.count[u]!; s++) {
        const v = graph.nbr[base + s]!;
        if (stamp[v] === gen) continue;
        stamp[v] = gen;
        next.push(v);
      }
    }
    frontier = next;
  }
}
