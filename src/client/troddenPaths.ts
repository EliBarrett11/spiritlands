// Stage 14a: trodden earth paths between the doors of a settlement (client
// only, cosmetic). Each tribe's network starts at its Spirit Circle (the
// prayer ring round it); every finished building's door, nearest first, is
// joined to the nearest point of the network by the sim's own pathfinder,
// run on a pathfinder of our own over the match as it stands. Nothing here
// writes to the match: the paths never touch the sim, the checksum or other
// clients.
//
// The result is a weight per graph node (255 on a path), drawn by the
// terrain shader through groundMarks.ts as a soft-edged trodden-earth band.

import type { MatchState } from '../sim/state';
import { KIND_CIRCLE, KIND_LODGE, type Lodge } from '../sim/entities';
import { MAX_NEIGHBOURS, bfs } from '../sim/graph';
import { PATH_GOAL, createPathfinder, nodeHeight, runPathfinder, type Pathfinder } from '../sim/pathfind';
import { chord2 } from '../sim/topology';
import { knowsLodge } from '../sim/fog';
import { inPrayerRing } from '../sim/solid';

/** At most this many buildings per tribe get a path (the nearest ones). */
const MAX_PATHED = 60;
/** Nodes one search may expand (a path that long is not worth drawing). */
const PATH_BUDGET = 6000;

const pathfinders = new Map<number, Pathfinder>();

/** Our own pathfinder (never the match's), one per planet size. */
function ownPathfinder(nodeCount: number): Pathfinder {
  let pf = pathfinders.get(nodeCount);
  if (!pf) {
    pf = createPathfinder(nodeCount);
    pathfinders.set(nodeCount, pf);
  }
  return pf;
}

/** The buildings a viewer knows of that get a path: finished, standing, theirs or seen. */
export function pathedLodges(m: MatchState, viewer: number): Lodge[] {
  const out: Lodge[] = [];
  for (const e of m.entities.list) {
    if (e.kind !== KIND_LODGE || e.dead || !e.built || e.wreck || e.door < 0) continue;
    if (viewer >= 0 && e.tribe !== viewer && !knowsLodge(m, viewer, e)) continue;
    out.push(e);
  }
  return out;
}

/** One path search from `start` to `goal` on our own pathfinder: the node list (the closest it got if it can't arrive). */
function findPath(m: MatchState, start: number, goal: number): number[] {
  const pf = ownPathfinder(m.graph.topo.uniqueCount);
  pf.queue.length = 0;
  pf.active = -1;
  pf.queue.push(0);
  let out: number[] = [start];
  runPathfinder(
    pf, m.graph, m.heights, () => ({ start, goal, mode: PATH_GOAL }), (_u, path) => { out = path; },
    PATH_BUDGET, m.blocked, m.terrain,
  );
  pf.queue.length = 0;
  pf.active = -1;
  return out;
}

/** Whether nodes a and b are straight (not diagonal) neighbours. */
function straightNbr(m: MatchState, a: number, b: number): boolean {
  const g = m.graph;
  const base = a * MAX_NEIGHBOURS;
  for (let s = 0; s < g.count[a]!; s++) if (g.nbr[base + s] === b) return g.nbrDiag[base + s] === 0;
  return false;
}

/**
 * The trodden paths of every settlement the viewer knows (viewer < 0: all):
 * 255 on each path node, 0 elsewhere, one entry per graph node. Read only.
 */
export function troddenPathNodes(m: MatchState, viewer: number): Uint8Array {
  const N = m.graph.topo.uniqueCount;
  const out = new Uint8Array(N);
  const lodges = pathedLodges(m, viewer);
  const h = (u: number) => nodeHeight(m.graph, m.heights, u);
  const walk = (u: number) => !m.blocked[u] && h(u) > 0;
  m.tribes.forEach((t, ti) => {
    const mine = lodges.filter((l) => l.tribe === ti);
    if (mine.length === 0) return;
    const circle = m.entities.byId.get(t.circle);
    const network: number[] = [];
    const inNet = new Uint8Array(N);
    if (circle && circle.kind === KIND_CIRCLE && !circle.dead) {
      // The worn ring round the Spirit Circle, where the Kin pray.
      bfs(m.graph, t.homeNode, 5, (u) => {
        if (inPrayerRing(m, t.homeNode, u) && walk(u)) { network.push(u); inNet[u] = 1; out[u] = 255; }
        return true;
      });
    }
    const home = t.homeNode;
    mine.sort((a, b) => chord2(m.graph.topo, home, a.door) - chord2(m.graph.topo, home, b.door) || a.id - b.id);
    for (const l of mine.slice(0, MAX_PATHED)) {
      const door = l.door;
      if (inNet[door]) continue;
      if (network.length === 0) { network.push(door); inNet[door] = 1; out[door] = 255; continue; }
      let goal = network[0]!, best = Infinity;
      for (const u of network) {
        const d = chord2(m.graph.topo, door, u);
        if (d < best || (d === best && u < goal)) { best = d; goal = u; }
      }
      const path = findPath(m, door, goal);
      let prev = -1;
      for (const u of path) {
        if (prev >= 0 && !straightNbr(m, prev, u)) {
          // A diagonal step: also wear one corner between, so the band stays joined.
          let corner = -1;
          const base = prev * MAX_NEIGHBOURS;
          for (let s = 0; s < m.graph.count[prev]!; s++) {
            const c = m.graph.nbr[base + s]!;
            if (m.graph.nbrDiag[base + s] === 0 && straightNbr(m, c, u) && walk(c) && (corner < 0 || c < corner)) corner = c;
          }
          if (corner >= 0) out[corner] = 255;
        }
        out[u] = 255;
        prev = u;
        if (inNet[u]) break;
      }
      for (const u of path) {
        if (inNet[u]) break;
        inNet[u] = 1;
        network.push(u);
      }
    }
  });
  return out;
}

/**
 * Keeps the path weights up to date for a viewer: rebuilt only when a
 * building finishes or is wrecked (or a known one appears or goes), or the
 * ground under a path changes (its height, or something built on it).
 */
export class TroddenPaths {
  weights: Uint8Array | null = null;
  /** Times the network was worked out (tests). */
  builds = 0;
  private key = '';
  private nodes: number[] = [];
  private heights: number[] = [];
  private of: MatchState | null = null;

  /** Returns true when the weights changed. */
  update(m: MatchState, viewer: number): boolean {
    const key = pathedLodges(m, viewer).map((l) => l.id).join(',');
    let stale = key !== this.key || m !== this.of;
    if (!stale) {
      for (let k = 0; k < this.nodes.length; k++) {
        const u = this.nodes[k]!;
        if (m.blocked[u] || nodeHeight(m.graph, m.heights, u) !== this.heights[k]) { stale = true; break; }
      }
    }
    if (!stale) return false;
    this.key = key;
    this.of = m;
    this.weights = troddenPathNodes(m, viewer);
    this.builds++;
    this.nodes = [];
    this.heights = [];
    for (let u = 0; u < this.weights.length; u++) {
      if (!this.weights[u]) continue;
      this.nodes.push(u);
      this.heights.push(nodeHeight(m.graph, m.heights, u));
    }
    return true;
  }
}
