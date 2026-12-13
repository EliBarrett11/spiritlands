// Territory (stage 14a): the land each tribe may build on.
//
// A tribe's land is the union of
//   - LAND_CIRCLE cells round its Spirit Circle (none once the tribe is beaten),
//   - LAND_TOWER cells round the footprint of each of its finished Lookout Towers,
//   - LAND_BUILDING cells round the footprint of each of its other finished
//     buildings (not Campfires) that stands in its land, so a settlement grows
//     outward step by step while it stays joined up (worked out to a fixed
//     point, so the order buildings are looked at never matters).
// Distances are walking-graph steps (diagonals counting one, as bfs counts
// them) over every node, land or water, so the land doesn't depend on the
// ground: only on the buildings, which are in the checksum. Sites, burning
// wrecks and Campfires give none.
//
// Placement (lodges.ts checkLodgeSpot) needs every footprint point in the
// tribe's own land, except a Lookout Tower or Campfire, which may go on any
// ground the tribe has explored. No building goes where another tribe's land
// reaches (points in more than one tribe's land are nobody's).
//
// The land is cached per match and rebuilt only when the buildings that give
// it change: the cache keeps the exact list of what it was built from and
// compares it on every use, so it is always what the current state gives
// (never what an earlier one gave), whenever and however often it is asked.
// That keeps it identical after a rejoin replay and on every client.

import { BT_CAMPFIRE, BT_TOWER, footprintGrid } from './buildings';
import { KIND_CIRCLE, KIND_LODGE } from './entities';
import { MAX_NEIGHBOURS } from './graph';
import type { World } from './kin';

/** Cells of land round the Spirit Circle (from its centre). */
export const LAND_CIRCLE = 12;
/** Cells of land round each finished Lookout Tower (from its footprint), wherever it stands. */
export const LAND_TOWER = 10;
/** Cells of land round each other finished building (not Campfires) standing in the tribe's land. */
export const LAND_BUILDING = 5;
/** landOwner: nobody's. */
export const LAND_NONE = -1;
/** landOwner: in more than one tribe's land (nobody's for placement). */
export const LAND_SHARED = -2;

/** The whole table, for DESIGN.md and the client. */
export const LAND_TABLE = { circle: LAND_CIRCLE, tower: LAND_TOWER, building: LAND_BUILDING } as const;

interface LandCache {
  /** What the land was built from (see sourcesKey). */
  key: Int32Array;
  /** Per node: bit t set if the node is in tribe t's land. */
  mask: Uint8Array;
  /** Per node: the owner (tribe id, LAND_NONE or LAND_SHARED). */
  owner: Int8Array;
  version: number;
}

const caches = new WeakMap<object, LandCache>();
let globalVersion = 0;

/**
 * The exact list of what gives land now, in entity order: per Spirit Circle
 * (tribe, node), per finished standing building (id, tribe, type, face, i,
 * j, facing). Equal lists give equal land.
 */
function sourcesKey(w: World): Int32Array {
  const out: number[] = [];
  for (const e of w.entities.list) {
    if (e.dead) continue;
    // (A beaten tribe's circle gives none: its ground is free for the others.)
    if (e.kind === KIND_CIRCLE && e.tribe >= 0 && !((w.tribes[e.tribe]?.defeated ?? -1) >= 0)) out.push(-1, e.tribe, e.node);
    else if (e.kind === KIND_LODGE && e.built && !e.wreck && e.tribe >= 0 && e.btype !== BT_CAMPFIRE) {
      out.push(e.id, e.tribe, e.btype, e.face, e.gi, e.gj, e.facing);
    }
  }
  return Int32Array.from(out);
}

function sameKey(a: Int32Array, b: Int32Array): boolean {
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return false;
  return true;
}

/** Works out every tribe's land from the buildings (see the head of the file). */
function buildLand(w: World, key: Int32Array): LandCache {
  const graph = w.graph;
  const N = graph.topo.uniqueCount;
  const mask = new Uint8Array(N);
  const reach = new Int8Array(N);
  const buckets: number[][] = Array.from({ length: LAND_CIRCLE + 1 }, () => []);
  const seed = (u: number, r: number) => {
    if (r > reach[u]!) {
      reach[u] = r;
      buckets[r]!.push(u);
    }
  };
  // Spreads every seeded reach outward, one step costing one (highest reach first).
  const spread = () => {
    for (let r = LAND_CIRCLE; r >= 1; r--) {
      const list = buckets[r]!;
      for (let q = 0; q < list.length; q++) {
        const u = list[q]!;
        if (reach[u] !== r) continue;
        const base = u * MAX_NEIGHBOURS;
        for (let s = 0; s < graph.count[u]!; s++) seed(graph.nbr[base + s]!, r - 1);
      }
      list.length = 0;
    }
    buckets[0]!.length = 0;
  };
  const tribes = new Set<number>();
  for (let k = 0; k < key.length; k += key[k] === -1 ? 3 : 7) tribes.add(key[k + 1]!);
  for (const t of [...tribes].sort((a, b) => a - b)) {
    if (t > 7) continue;
    reach.fill(-1);
    const others: number[][] = [];
    for (let k = 0; k < key.length;) {
      if (key[k] === -1) {
        if (key[k + 1] === t) seed(key[k + 2]!, LAND_CIRCLE);
        k += 3;
        continue;
      }
      const [, tribe, btype, face, i, j, facing] = key.subarray(k, k + 7);
      k += 7;
      if (tribe !== t) continue;
      const nodes = footprintGrid(graph.topo, graph.n, face!, i!, j!, btype!, facing!) ?? [];
      if (btype === BT_TOWER) for (const u of nodes) seed(u, LAND_TOWER);
      else others.push(nodes);
    }
    spread();
    // Buildings standing in the land give land, until no more join.
    let joined = true;
    while (joined) {
      joined = false;
      for (let b = 0; b < others.length; b++) {
        const nodes = others[b]!;
        if (nodes.length === 0 || !nodes.some((u) => reach[u]! >= 0)) continue;
        for (const u of nodes) seed(u, LAND_BUILDING);
        others[b] = [];
        joined = true;
      }
      spread();
    }
    const bit = 1 << t;
    for (let u = 0; u < N; u++) if (reach[u]! >= 0) mask[u] = mask[u]! | bit;
  }
  const owner = new Int8Array(N);
  for (let u = 0; u < N; u++) {
    const m = mask[u]!;
    owner[u] = m === 0 ? LAND_NONE : (m & (m - 1)) !== 0 ? LAND_SHARED : 31 - Math.clz32(m);
  }
  return { key, mask, owner, version: ++globalVersion };
}

/** The current land (rebuilt first if the buildings that give it changed). */
function landCache(w: World): LandCache {
  const key = sourcesKey(w);
  const hit = caches.get(w);
  if (hit && hit.mask.length === w.graph.topo.uniqueCount && sameKey(hit.key, key)) return hit;
  const c = buildLand(w, key);
  caches.set(w, c);
  return c;
}

/** Per node: the tribe whose land it is, LAND_NONE or LAND_SHARED. */
export function landOwner(w: World, node: number): number {
  return landCache(w).owner[node] ?? LAND_NONE;
}

/** The whole per-node owner array (length graph's node count), for the client's border decal. Read only. */
export function landMap(w: World): ArrayLike<number> {
  return landCache(w).owner;
}

/** Per node: bit t set where the node is in tribe t's land (several bits where lands overlap). Read only. */
export function landMask(w: World): Uint8Array {
  return landCache(w).mask;
}

/** Changes whenever the land is rebuilt, so the client knows when to redraw its borders. */
export function landVersion(w: World): number {
  return landCache(w).version;
}

/** Whether `node` is in `tribe`'s own land (overlaps with other tribes count). */
export function inLandOf(w: World, tribe: number, node: number): boolean {
  return tribe >= 0 && tribe < 8 && ((landCache(w).mask[node] ?? 0) & (1 << tribe)) !== 0;
}

/** The lowest tribe other than `tribe` whose land reaches `node`, or -1. */
export function enemyLandOf(w: World, tribe: number, node: number): number {
  const m = (landCache(w).mask[node] ?? 0) & ~(tribe >= 0 && tribe < 8 ? 1 << tribe : 0);
  return m === 0 ? -1 : 31 - Math.clz32(m & -m);
}
