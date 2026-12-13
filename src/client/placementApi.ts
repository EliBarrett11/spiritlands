// Stage 14a: the one door the client uses to ask the sim about placing
// buildings and about land (territory). Everything the build tool, the land
// borders and the ghost show comes through here, so the ghost, the sim's
// PlaceBuilding and the relay's validCommand all agree (online too).
//
// The shapes are fixed by docs/notes/stage-14a-contract.md. While the sim's
// 14a work (src/sim/territory.ts, the tribe argument of checkLodgeSpot,
// spotProblems, levelWork, enemyLandAt, src/sim/placement.ts) is not in this
// branch yet, the functions below are stand-ins marked TEMP, close enough to
// build and test the UI. They only ever read the match.

import type { World } from '../sim/kin';
import type { Tribe } from '../sim/kin';
import { KIND_CIRCLE, KIND_LODGE, type Lodge } from '../sim/entities';
import { BT_CAMPFIRE, BT_DOCK, BT_TOWER, BUILDING_TYPES, footprintGrid } from '../sim/buildings';
import { bfs } from '../sim/graph';
import { nodeHeight } from '../sim/pathfind';
import { circleFootprint } from '../sim/solid';
import { explored } from '../sim/fog';
import {
  SPOT_BLOCKED, SPOT_OK, SPOT_WALKWAY, SPOT_WATER,
  checkLodgeSpot as simCheckLodgeSpot, facingToward, footprintAt, levelJumpsAt,
} from '../sim/lodges';

export {
  SPOT_OK, SPOT_EDGE, SPOT_WATER, SPOT_STEEP, SPOT_BLOCKED, SPOT_DOOR, SPOT_SEALS, SPOT_GROUND, SPOT_SHORE, SPOT_WALKWAY,
} from '../sim/lodges';

// --- Territory (contract: src/sim/territory.ts)

// TEMP until the sim's 14a API lands: the numbers and codes, as the contract fixes them.
export const LAND_CIRCLE = 12;
export const LAND_TOWER = 10;
export const LAND_BUILDING = 5;
export const LAND_NONE = -1;
export const LAND_SHARED = -2;

// --- New reason codes (contract: src/sim/lodges.ts)

// TEMP until the sim's 14a API lands.
export const SPOT_TERRITORY = 10;
export const SPOT_ENEMY_LAND = 11;
export const SPOT_UNEXPLORED = 12;
export const SPOT_CLIFF = 13;

interface TempLand { key: string; version: number; map: Int16Array }
const tempLand = new WeakMap<object, TempLand>();

/** TEMP until the sim's 14a API lands: the land map, worked out from the finished buildings (graph steps). */
function tempLandOf(w: World): TempLand {
  const parts: string[] = [];
  for (const e of w.entities.list) {
    if (e.kind === KIND_LODGE && !e.dead && e.built && !e.wreck) parts.push(`${e.id}.${e.tribe}`);
  }
  const key = parts.join(',');
  let c = tempLand.get(w);
  if (c && c.key === key) return c;
  const N = w.graph.topo.uniqueCount;
  const map = new Int16Array(N).fill(LAND_NONE);
  w.tribes.forEach((t, ti) => {
    const mine = new Uint8Array(N);
    const claim = (from: number, cells: number) => bfs(w.graph, from, cells, (u) => { mine[u] = 1; return true; });
    const circle = w.entities.byId.get(t.circle);
    if (circle && circle.kind === KIND_CIRCLE && !circle.dead) claim(t.homeNode, LAND_CIRCLE);
    const lodges = w.entities.list.filter((e): e is Lodge => e.kind === KIND_LODGE && !e.dead && e.built === 1 && !e.wreck && e.tribe === ti);
    for (const l of lodges) if (l.btype === BT_TOWER) claim(l.door >= 0 ? l.door : l.node, LAND_TOWER);
    const done = new Set<number>();
    for (let pass = 0; pass < 8; pass++) {
      let grew = false;
      for (const l of lodges) {
        if (l.btype === BT_TOWER || l.btype === BT_CAMPFIRE || done.has(l.id) || !mine[l.node]) continue;
        done.add(l.id);
        claim(l.node, LAND_BUILDING);
        grew = true;
      }
      if (!grew) break;
    }
    for (let u = 0; u < N; u++) if (mine[u]) map[u] = map[u] === LAND_NONE ? ti : LAND_SHARED;
  });
  c = { key, version: (c?.version ?? 0) + 1, map };
  tempLand.set(w, c);
  return c;
}

/** Per node: the tribe whose land it is, LAND_NONE or LAND_SHARED. */
export function landOwner(w: World, node: number): number {
  return tempLandOf(w).map[node] ?? LAND_NONE; // TEMP until the sim's 14a API lands
}

/** The whole land array (length graph node count). Read only. */
export function landMap(w: World): ArrayLike<number> {
  return tempLandOf(w).map; // TEMP until the sim's 14a API lands
}

/** Bumps whenever the land is rebuilt. */
export function landVersion(w: World): number {
  return tempLandOf(w).version; // TEMP until the sim's 14a API lands
}

// --- Placement (contract: src/sim/lodges.ts)

/** TEMP until the sim's 14a API lands: the land rule on top of today's check. */
function landReason(w: World, nodes: readonly number[], btype: number, tribe: number): number {
  if (tribe < 0) return SPOT_OK;
  const map = tempLandOf(w).map;
  for (const u of nodes) {
    const o = map[u]!;
    if (o >= 0 && o !== tribe) return SPOT_ENEMY_LAND;
  }
  if (btype === BT_TOWER || btype === BT_CAMPFIRE) {
    for (const u of nodes) if (!explored(w, tribe, u)) return SPOT_UNEXPLORED;
    return SPOT_OK;
  }
  for (const u of nodes) if (map[u] !== tribe) return SPOT_TERRITORY;
  return SPOT_OK;
}

/** Whether a building can go here (SPOT_OK) or the first reason it can't. `tribe < 0` skips the land rule. */
export function checkLodgeSpot(w: World, face: number, i: number, j: number, facing = 0, btype = 0, tribe = -1): number {
  // TEMP until the sim's 14a API lands.
  const r = simCheckLodgeSpot(w, face, i, j, facing, btype);
  if (r !== SPOT_OK) return r;
  const nodes = footprintAt(w, face, i, j, btype, facing);
  return nodes ? landReason(w, nodes, btype, tribe) : r;
}

/** The tribe whose land the footprint is on (other than `tribe`), or -1. */
export function enemyLandAt(w: World, face: number, i: number, j: number, facing: number, btype: number, tribe: number): number {
  // TEMP until the sim's 14a API lands.
  const nodes = footprintAt(w, face, i, j, btype, facing) ?? [];
  const map = tempLandOf(w).map;
  for (const u of nodes) {
    const o = map[u]!;
    if (o >= 0 && o !== tribe) return o;
  }
  return -1;
}

/** Every footprint and walkway-ring node that breaks a rule, with its reason. */
export function spotProblems(
  w: World, face: number, i: number, j: number, facing: number, btype: number, tribe: number,
): { node: number; reason: number }[] {
  // TEMP until the sim's 14a API lands: the cell-by-cell rules the client can tell
  // apart, and the first reason on the whole footprint for the rest.
  const first = checkLodgeSpot(w, face, i, j, facing, btype, tribe);
  if (first === SPOT_OK) return [];
  const n = w.graph.n;
  const nodes = footprintAt(w, face, i, j, btype, facing);
  if (!nodes) return [];
  const inside = new Set(nodes);
  const ring = (footprintGrid(w.graph.topo, n, face, i, j, btype, facing, 1) ?? []).filter((u) => !inside.has(u));
  const out: { node: number; reason: number }[] = [];
  const h = (u: number) => nodeHeight(w.graph, w.heights, u);
  const others = new Set<number>();
  for (const e of w.entities.list) {
    if (e.dead) continue;
    if (e.kind === KIND_LODGE) for (const u of footprintAt(w, e.face, e.gi, e.gj, e.btype, e.facing) ?? []) others.add(u);
    else if (e.kind === KIND_CIRCLE) for (const u of circleFootprint(w, e.node)) others.add(u);
  }
  const map = tempLandOf(w).map;
  for (const u of nodes) {
    if (h(u) <= 0) out.push({ node: u, reason: SPOT_WATER });
    else if (others.has(u) || w.blocked[u]) out.push({ node: u, reason: SPOT_BLOCKED });
    else if (tribe >= 0 && map[u]! >= 0 && map[u] !== tribe) out.push({ node: u, reason: SPOT_ENEMY_LAND });
    else if (tribe >= 0 && btype !== BT_TOWER && btype !== BT_CAMPFIRE && map[u] !== tribe && first === SPOT_TERRITORY) out.push({ node: u, reason: SPOT_TERRITORY });
  }
  for (const u of ring) if (others.has(u) && first === SPOT_WALKWAY) out.push({ node: u, reason: SPOT_WALKWAY });
  if (out.length === 0) {
    for (const u of nodes) out.push({ node: u, reason: first });
  }
  return out;
}

/** Per footprint node: how many height steps the builders will move there (0 = none). */
export function levelWork(w: World, face: number, i: number, j: number, facing: number, btype: number): number[] {
  // TEMP until the sim's 14a API lands: today's levelling target (the mean, at least 1).
  const nodes = footprintAt(w, face, i, j, btype, facing);
  if (!nodes) return [];
  const h = (u: number) => nodeHeight(w.graph, w.heights, u);
  let sum = 0;
  for (const u of nodes) sum += h(u);
  const target = Math.max(1, Math.floor(sum / nodes.length));
  return nodes.map((u) => Math.abs(h(u) - target));
}

// --- Snapping (contract: src/sim/placement.ts)

export interface Snap { face: number; i: number; j: number; facing: number; reason: number; moved: boolean }

/** The spot the ghost shows for a hover: the hovered one if valid, else the best valid one within 2 grid points. */
export function snapSpot(w: World, tribe: number, btype: number, face: number, i: number, j: number, facing: number): Snap {
  // TEMP until the sim's 14a API lands: nearest valid spot (then least levelling), every facing for a Dock.
  const here = checkLodgeSpot(w, face, i, j, facing, btype, tribe);
  if (here === SPOT_OK) return { face, i, j, facing, reason: SPOT_OK, moved: false };
  const facings = btype === BT_DOCK ? [facing, (facing + 1) & 3, (facing + 3) & 3, (facing + 2) & 3] : [facing];
  let best: Snap | null = null;
  let bestScore = Infinity;
  for (let di = -2; di <= 2; di++) {
    for (let dj = -2; dj <= 2; dj++) {
      for (let k = 0; k < facings.length; k++) {
        const f = facings[k]!;
        if (checkLodgeSpot(w, face, i + di, j + dj, f, btype, tribe) !== SPOT_OK) continue;
        const work = Math.max(0, levelJumpsAt(w, face, i + di, j + dj, btype, f));
        const score = (di * di + dj * dj) * 100 + k * 10 + work;
        if (score < bestScore) { bestScore = score; best = { face, i: i + di, j: j + dj, facing: f, reason: SPOT_OK, moved: true }; }
      }
    }
  }
  return best ?? { face, i, j, facing, reason: here, moved: false };
}

/** The default facing for a new ghost here: door toward the Spirit Circle. */
export function defaultFacing(w: World, tribe: number, btype: number, face: number, i: number, j: number): number {
  // TEMP until the sim's 14a API lands: toward the circle, or for a Dock toward the most water.
  const t: Tribe | undefined = w.tribes[tribe];
  if (!t) return 0;
  if (btype === BT_DOCK) {
    // TEMP: the side with the lowest ground, so the pier looks out over the sea.
    const n = w.graph.n;
    let best = 0, bestH = Infinity;
    for (let f = 0; f < 4; f++) {
      const ii = i + [3, 0, -3, 0][f]!, jj = j + [0, 3, 0, -3][f]!;
      if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
      const hh = nodeHeight(w.graph, w.heights, w.graph.topo.uniqueOf[(face * n + jj) * n + ii]!);
      if (hh < bestH) { bestH = hh; best = f; }
    }
    return best;
  }
  return facingToward(w, face, i, j, t.homeNode);
}

/** Whether a building type is a Dock (snaps to shore, turns among working facings). */
export function isDock(btype: number): boolean {
  return btype === BT_DOCK && !!BUILDING_TYPES[btype];
}
