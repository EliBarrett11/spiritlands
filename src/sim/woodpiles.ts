// Wood piles: a tribe's wood lives in many small piles around its base.
//
// Each pile holds up to PILE_MAX logs. The tribe's wood count (tribe.wood) is
// always the sum of its piles: every change goes through addToPile and
// takeFromPile. Kin carrying a log drop it on the nearest pile with room, or
// start a new pile on the nearest free, flat, dry spot around the base.
// Builders and growing lodges take logs from the piles nearest to them. An
// empty pile disappears, and a pile sunk under water loses its logs.

import { MAX_NEIGHBOURS, bfs } from './graph';
import { chord2 } from './topology';
import { nodeHeight } from './pathfind';
import {
  type WoodPile, KIND_LODGE, KIND_TREE, KIND_WOODPILE, addEntity, placeAtNode, removeEntity,
} from './entities';
import type { Tribe, World } from './kin';
import { footprintOf } from './lodges';

/** Most logs in one pile. */
export const PILE_MAX = 5;
/** Piles start at least this many steps from the circle's centre (outside its footprint)... */
export const PILE_RING_MIN = 3;
/** ...and at most this many steps from it, or within PILE_LODGE_RADIUS steps of a lodge. */
export const PILE_RING_MAX = 8;
export const PILE_LODGE_RADIUS = 4;
/** Most height difference between a pile's spot and its neighbours (a flat spot). */
export const PILE_MAX_SLOPE = 4;
/** Starting wood: this many piles of PILE_MAX logs near the circle. */
export const START_PILES = 2;

function h(w: World, u: number): number {
  return nodeHeight(w.graph, w.heights, u);
}

function forNeighbours(w: World, u: number, fn: (v: number) => void): void {
  const g = w.graph;
  for (let s = 0; s < g.count[u]!; s++) fn(g.nbr[u * MAX_NEIGHBOURS + s]!);
}

export function pilesOf(w: World, tribe: number): WoodPile[] {
  const out: WoodPile[] = [];
  for (const e of w.entities.list) if (e.kind === KIND_WOODPILE && !e.dead && e.tribe === tribe) out.push(e);
  return out;
}

export function pileById(w: World, id: number): WoodPile | null {
  const e = w.entities.byId.get(id);
  return e && e.kind === KIND_WOODPILE && !e.dead ? e : null;
}

/** The standing pile on a node, if any. */
export function pileAt(w: World, u: number): WoodPile | null {
  for (const e of w.entities.list) if (e.kind === KIND_WOODPILE && !e.dead && e.node === u) return e;
  return null;
}

/** Sum of a tribe's piles (what tribe.wood must always equal). */
export function woodInPiles(w: World, tribe: number): number {
  let n = 0;
  for (const p of pilesOf(w, tribe)) n += p.logs;
  return n;
}

/** Adds logs to a pile (up to PILE_MAX). Returns how many went on. */
export function addToPile(w: World, pile: WoodPile, n: number): number {
  const add = Math.min(n, PILE_MAX - pile.logs);
  if (add <= 0) return 0;
  pile.logs += add;
  w.tribes[pile.tribe]!.wood += add;
  return add;
}

/** Takes up to `n` logs off a pile; an emptied pile disappears. Returns how many came off. */
export function takeFromPile(w: World, pile: WoodPile, n: number): number {
  const take = Math.min(n, pile.logs);
  pile.logs -= take;
  w.tribes[pile.tribe]!.wood -= take;
  if (pile.logs === 0) removeEntity(w.entities, pile);
  return take;
}

/** Starts an empty pile on a node. */
export function createPile(w: World, tribe: Tribe, u: number): WoodPile {
  const pile = addEntity<WoodPile>(w.entities, {
    kind: KIND_WOODPILE, face: 0, x: 0, y: 0, node: u, dead: 0, tribe: tribe.id, logs: 0,
  });
  placeAtNode(w.graph, pile, u);
  return pile;
}

/** The nearest pile to `from` with room for another log (lowest id on ties), or null. */
export function nearestPileWithRoom(w: World, tribe: number, from: number): WoodPile | null {
  let best: WoodPile | null = null;
  let bestD = 0;
  for (const p of pilesOf(w, tribe)) {
    if (p.logs >= PILE_MAX) continue;
    const d = chord2(w.graph.topo, from, p.node);
    if (!best || d < bestD) {
      best = p;
      bestD = d;
    }
  }
  return best;
}

/** The nearest pile to `from` that has logs, or null. */
export function nearestPileWithLogs(w: World, tribe: number, from: number): WoodPile | null {
  let best: WoodPile | null = null;
  let bestD = 0;
  for (const p of pilesOf(w, tribe)) {
    if (p.logs <= 0) continue;
    const d = chord2(w.graph.topo, from, p.node);
    if (!best || d < bestD) {
      best = p;
      bestD = d;
    }
  }
  return best;
}

/** Takes `n` logs from the tribe's piles nearest to `from`. Returns how many were taken. */
export function takeWoodNear(w: World, tribe: number, from: number, n: number): number {
  let taken = 0;
  while (taken < n) {
    const p = nearestPileWithLogs(w, tribe, from);
    if (!p) break;
    taken += takeFromPile(w, p, n - taken);
  }
  return taken;
}

/**
 * Nodes where nothing may stand next to a new pile: lodge and site footprints
 * with a ring around them (which covers doorways), other piles and their
 * neighbours (the gap between piles), and trees.
 */
function pileBlocked(w: World): Uint8Array {
  const out = new Uint8Array(w.graph.topo.uniqueCount);
  const around: number[] = [];
  for (const e of w.entities.list) {
    if (e.dead) continue;
    if (e.kind === KIND_LODGE) {
      for (const u of footprintOf(w, e)) around.push(u);
      out[e.door] = 1;
    } else if (e.kind === KIND_WOODPILE) {
      around.push(e.node);
    } else if (e.kind === KIND_TREE) {
      out[e.node] = 1;
    }
  }
  for (const u of around) {
    out[u] = 1;
    forNeighbours(w, u, (v) => { out[v] = 1; });
  }
  return out;
}

function flatDry(w: World, u: number): boolean {
  const hu = h(w, u);
  if (hu <= 1) return false;
  let ok = true;
  forNeighbours(w, u, (v) => {
    const hv = h(w, v);
    if (hv <= 0 || Math.abs(hv - hu) > PILE_MAX_SLOPE) ok = false;
  });
  return ok;
}

/** Nodes counted as the tribe's base: the ring around the circle and the ground near its lodges. */
function baseNodes(w: World, tribe: Tribe): Uint8Array {
  const out = new Uint8Array(w.graph.topo.uniqueCount);
  bfs(w.graph, tribe.homeNode, PILE_RING_MAX, (u, depth) => {
    if (depth >= PILE_RING_MIN) out[u] = 1;
    return true;
  });
  const lodges: number[] = [];
  for (const e of w.entities.list) if (e.kind === KIND_LODGE && !e.dead && e.tribe === tribe.id) lodges.push(e.node);
  for (const c of lodges) bfs(w.graph, c, PILE_LODGE_RADIUS, (u) => { out[u] = 1; return true; });
  // Never on the circle's ground.
  bfs(w.graph, tribe.homeNode, PILE_RING_MIN - 1, (u) => { out[u] = 0; return true; });
  return out;
}

/**
 * The nearest spot to `from` for a new pile: in the base, flat, dry, unlocked
 * and clear (see pileBlocked). Ties go to the lower node id. -1 if there's none.
 */
export function newPileSpot(w: World, tribe: Tribe, from: number): number {
  const base = baseNodes(w, tribe);
  const blocked = pileBlocked(w);
  let best = -1;
  let bestD = 0;
  for (let u = 0; u < base.length; u++) {
    if (!base[u] || blocked[u] || w.locked[u] || w.blocked[u] || !flatDry(w, u)) continue;
    const d = chord2(w.graph.topo, from, u);
    if (best < 0 || d < bestD) {
      best = u;
      bestD = d;
    }
  }
  return best;
}

/** Whether a new pile could start on node `u` right now. */
export function pileSpotFree(w: World, tribe: Tribe, u: number): boolean {
  return newPileSpot(w, tribe, u) === u;
}

/**
 * Whether a tribe has anywhere to put another log: a pile with room, or a spot
 * for a new pile. The same answer as dropTarget(...) >= 0, but stops at the first.
 */
export function hasWoodRoom(w: World, tribe: Tribe): boolean {
  for (const p of pilesOf(w, tribe.id)) if (p.logs < PILE_MAX) return true;
  const base = baseNodes(w, tribe);
  const blocked = pileBlocked(w);
  for (let u = 0; u < base.length; u++) {
    if (base[u] && !blocked[u] && !w.locked[u] && !w.blocked[u] && flatDry(w, u)) return true;
  }
  return false;
}

/**
 * Where a Kin at `from` should take a log: the nearest pile with room, or a
 * spot for a new pile, whichever is nearer. -1 if neither exists.
 */
export function dropTarget(w: World, tribe: Tribe, from: number): number {
  const pile = nearestPileWithRoom(w, tribe.id, from);
  const spot = newPileSpot(w, tribe, from);
  if (!pile) return spot;
  if (spot < 0) return pile.node;
  return chord2(w.graph.topo, from, spot) < chord2(w.graph.topo, from, pile.node) ? spot : pile.node;
}

/**
 * Drops a carried log at node `u`: on the pile there if it has room, or on a
 * new pile if the spot is still free. Returns the pile, or null if neither.
 */
export function dropLog(w: World, tribe: Tribe, u: number): WoodPile | null {
  const there = pileAt(w, u);
  if (there) return addToPile(w, there, 1) ? there : null;
  if (!pileSpotFree(w, tribe, u)) return null;
  const pile = createPile(w, tribe, u);
  addToPile(w, pile, 1);
  return pile;
}

/** Adds `n` logs to a tribe's piles near home, starting new piles as needed (start of match, tests). */
export function addWood(w: World, tribe: Tribe, n: number): number {
  let added = 0;
  while (added < n) {
    const target = dropTarget(w, tribe, tribe.homeNode);
    if (target < 0) break;
    const pile = pileAt(w, target) ?? createPile(w, tribe, target);
    added += addToPile(w, pile, n - added);
  }
  return added;
}

/** Piles sunk by sculpting lose their logs. Returns the piles removed. */
export function removeSunkPiles(w: World, changed: Uint8Array): WoodPile[] {
  const gone: WoodPile[] = [];
  for (const e of w.entities.list) {
    if (e.kind !== KIND_WOODPILE || e.dead || !changed[e.node] || h(w, e.node) > 0) continue;
    const tribe = w.tribes[e.tribe]!;
    tribe.wood -= e.logs;
    tribe.woodLost += e.logs;
    e.logs = 0;
    removeEntity(w.entities, e);
    gone.push(e);
  }
  return gone;
}
