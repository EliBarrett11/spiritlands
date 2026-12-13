// Solid buildings (stage 5d).
//
// Every lodge (finished, wrecked or still a site, except a site still being
// levelled, stage 10), the Spirit Circle and later buildings mark their
// footprint nodes as blocked. The pathfinder
// treats blocked nodes as walls. Each lodge has one door node just outside
// its footprint; the circle has a ring of prayer spots instead. Units found
// standing on a blocked node are moved to the nearest free one, in id order.
//
// `blocked` is derived from the entities (it is rebuilt whenever a building
// appears or goes), so it is not part of the checksum; everything here is
// integer-only and visits nodes in a fixed order.

import { bfs, MAX_NEIGHBOURS } from './graph';
import { chord2 } from './topology';
import { nodeHeight } from './pathfind';
import { type Kin, KIND_CIRCLE, KIND_KIN, KIND_LODGE, placeAtNode } from './entities';
import type { World } from './kin';
import { footprintGrid } from './buildings';

/** The Spirit Circle's solid footprint: nodes within this many tenths of a typical step of its centre. */
export const CIRCLE_SOLID_TENTHS = 16;
/** The prayer ring round the circle: from this many tenths of a typical step from its centre... */
export const PRAYER_INNER_TENTHS = 26;
/** ...out to this many. Nothing may be built on it. */
export const PRAYER_OUTER_TENTHS = 36;
/** A site's levelling phase (lodges.LODGE_LEVEL; repeated here, as lodges.ts imports this file). */
const PHASE_LEVEL = 0;
/** How far (BFS steps) to look for a free node when pushing a unit out of a building. */
export const EVICT_STEPS = 6;

/** Squared chord of `tenths` / 10 typical grid steps (a typical step is 4/5 of the longest). */
function stepsChord2(w: World, tenths: number): number {
  const c = Math.floor((w.graph.maxStepChord * 4 * tenths) / 50);
  return c * c;
}

/** Nodes under a Spirit Circle centred on `home`. */
export function circleFootprint(w: World, home: number): number[] {
  const out: number[] = [];
  const r2 = stepsChord2(w, CIRCLE_SOLID_TENTHS);
  bfs(w.graph, home, 2, (u) => {
    if (chord2(w.graph.topo, home, u) <= r2) out.push(u);
    return true;
  });
  return out.sort((a, b) => a - b);
}

/** Whether node u is in the prayer ring round a circle centred on `home` (land or not). */
export function inPrayerRing(w: World, home: number, u: number): boolean {
  const d = chord2(w.graph.topo, home, u);
  return d >= stepsChord2(w, PRAYER_INNER_TENTHS) && d <= stepsChord2(w, PRAYER_OUTER_TENTHS);
}

/** The free land nodes of the prayer ring round a circle centred on `home`. */
export function prayerRing(w: World, home: number): number[] {
  const out: number[] = [];
  const inner = stepsChord2(w, PRAYER_INNER_TENTHS);
  const outer = stepsChord2(w, PRAYER_OUTER_TENTHS);
  bfs(w.graph, home, 5, (u) => {
    const d = chord2(w.graph.topo, home, u);
    if (d >= inner && d <= outer && free(w, u)) out.push(u);
    return d <= outer;
  });
  return out;
}

/** Rebuilds the blocked map from every standing building. */
export function refreshBlocked(w: World): void {
  w.blocked.fill(0);
  for (const e of w.entities.list) {
    if (e.dead) continue;
    // (Stage 10: a site still being levelled is an open plot its builders walk and jump on.)
    if (e.kind === KIND_LODGE && !e.built && e.phase === PHASE_LEVEL) continue;
    if (e.kind === KIND_LODGE) for (const u of footprintGrid(w.graph.topo, w.graph.n, e.face, e.gi, e.gj, e.btype, e.facing)!) w.blocked[u] = 1;
    else if (e.kind === KIND_CIRCLE) for (const u of circleFootprint(w, e.node)) w.blocked[u] = 1;
  }
}

/** Whether a unit may stand on node u: land and not inside a building. */
export function free(w: World, u: number): boolean {
  return !w.blocked[u] && nodeHeight(w.graph, w.heights, u) > 0;
}

/** The nearest free node to u (u itself if free), searching EVICT_STEPS out; -1 if none. */
export function nearestFree(w: World, u: number): number {
  if (free(w, u)) return u;
  let found = -1;
  // Stage 14a: over land first (through buildings, not across water), so a
  // unit put out of a new building never lands on an island it can't walk off.
  bfs(w.graph, u, EVICT_STEPS, (v) => {
    if (found >= 0) return false;
    if (free(w, v)) { found = v; return false; }
    return v === u || nodeHeight(w.graph, w.heights, v) > 0;
  });
  if (found >= 0) return found;
  bfs(w.graph, u, EVICT_STEPS, (v) => {
    if (found >= 0) return false;
    if (free(w, v)) { found = v; return false; }
    return true;
  });
  return found;
}

/**
 * Moves every unit standing on a blocked node (other than Kin resting
 * inside a lodge, and the thrown, dying and dead) to the nearest free node,
 * in id order. Returns the units moved.
 */
export function evictUnits(w: World, isAway: (k: Kin) => boolean): Kin[] {
  const moved: Kin[] = [];
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead || !w.blocked[e.node] || !isAway(e)) continue;
    const to = nearestFree(w, e.node);
    if (to < 0) continue;
    placeAtNode(w.graph, e, to);
    moved.push(e);
  }
  return moved;
}

/** Whether a path (from index `from` on) crosses any of `nodes`. */
export function pathCrosses(path: readonly number[], from: number, nodes: ReadonlySet<number>): boolean {
  for (let k = Math.max(0, from); k < path.length; k++) if (nodes.has(path[k]!)) return true;
  return false;
}

/**
 * Whether blocking `nodes` would wall off land: every free node touching the
 * footprint must still reach every other one without crossing it. (Before,
 * they were all joined through the footprint; if blocking it splits them,
 * a region would be sealed off, or a door walled in.) A breadth-first search
 * over free land from the first of them stops as soon as all are found, so
 * the usual case looks at a few dozen nodes.
 */
export function wouldSeal(w: World, nodes: readonly number[], walls: ReadonlySet<number> | null = null): boolean {
  const { graph } = w;
  const inside = new Set(nodes);
  const ring: number[] = [];
  // (Stage 14a: `walls`, if given, are walls too: the footprints of sites still
  // being levelled, which are open ground now but won't be once level.)
  const isFree = (u: number) => !inside.has(u) && free(w, u) && !(walls && walls.has(u));
  const seenRing = new Set<number>();
  for (const u of nodes) {
    const base = u * MAX_NEIGHBOURS;
    for (let s = 0; s < graph.count[u]!; s++) {
      const v = graph.nbr[base + s]!;
      if (!seenRing.has(v) && isFree(v)) { seenRing.add(v); ring.push(v); }
    }
  }
  if (ring.length <= 1) return false;
  ring.sort((a, b) => a - b);
  let left = ring.length - 1;
  const seen = new Uint8Array(graph.topo.uniqueCount);
  const queue = [ring[0]!];
  seen[ring[0]!] = 1;
  for (let q = 0; q < queue.length; q++) {
    const u = queue[q]!;
    const base = u * MAX_NEIGHBOURS;
    for (let s = 0; s < graph.count[u]!; s++) {
      const v = graph.nbr[base + s]!;
      if (seen[v] || !isFree(v)) continue;
      seen[v] = 1;
      if (seenRing.has(v) && --left === 0) return false;
      queue.push(v);
    }
  }
  return true;
}

// Stage 14a: which stretch of land each point is on (walking over land, through
// buildings: a builder or trainee must be able to walk to its building).

interface LandParts {
  land: Uint8Array;
  label: Int32Array;
  /** When the land mask was last checked: the tick, and lastChanged (the array and its length) then. */
  tick: number;
  changed: number[];
  changedLen: number;
}
const parts = new WeakMap<object, LandParts>();

/**
 * The land mass node `u` is on (a label shared by every land point joined to
 * it over land), or -1 for water. Worked out again whenever a point has
 * turned from land to water or back since the last time; always what the
 * current heights give. Every height change the sim makes is listed in
 * lastChanged (the renderer relies on it too), so only the points listed
 * since the last call are looked at, from the same step or the one before;
 * otherwise (a gap of a step or more, or a new world) every point is.
 */
export function landPart(w: World, u: number): number {
  const N = w.graph.topo.uniqueCount;
  let p = parts.get(w);
  let stale = !p || p.land.length !== N;
  if (p && !stale) {
    const isLand = (g: number) => {
      const v = w.graph.topo.uniqueOf[g]!;
      return (nodeHeight(w.graph, w.heights, v) > 0 ? 1 : 0) === p!.land[v];
    };
    const now = w.lastChanged;
    if (p.changed === now && p.tick === w.tick) {
      for (let k = p.changedLen; k < now.length && !stale; k++) if (!isLand(now[k]!)) stale = true;
    } else if (p.changed !== now && w.tick === p.tick + 1) {
      for (let k = p.changedLen; k < p.changed.length && !stale; k++) if (!isLand(p.changed[k]!)) stale = true;
      for (let k = 0; k < now.length && !stale; k++) if (!isLand(now[k]!)) stale = true;
    } else {
      for (let v = 0; v < N; v++) {
        if ((nodeHeight(w.graph, w.heights, v) > 0 ? 1 : 0) !== p.land[v]) { stale = true; break; }
      }
    }
  }
  if (stale) {
    const land = new Uint8Array(N);
    for (let v = 0; v < N; v++) land[v] = nodeHeight(w.graph, w.heights, v) > 0 ? 1 : 0;
    const label = new Int32Array(N).fill(-1);
    const queue: number[] = [];
    for (let v = 0; v < N; v++) {
      if (!land[v] || label[v]! >= 0) continue;
      label[v] = v;
      queue.length = 0;
      queue.push(v);
      for (let q = 0; q < queue.length; q++) {
        const x = queue[q]!;
        const base = x * MAX_NEIGHBOURS;
        for (let s = 0; s < w.graph.count[x]!; s++) {
          const y = w.graph.nbr[base + s]!;
          if (land[y] && label[y]! < 0) { label[y] = v; queue.push(y); }
        }
      }
    }
    p = { land, label, tick: 0, changed: w.lastChanged, changedLen: 0 };
    parts.set(w, p);
  }
  p!.tick = w.tick;
  p!.changed = w.lastChanged;
  p!.changedLen = w.lastChanged.length;
  return p!.label[u] ?? -1;
}
