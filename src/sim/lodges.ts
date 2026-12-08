// Lodges: placement rules, construction sites, living, breeding, growing and
// being wrecked by sculpting.
//
// A lodge stands on a 2 x 2 cell footprint: the 3 x 3 grid points around its
// centre, all on one cube face. Construction goes level -> haul -> build. A
// finished lodge houses Kin, breeds new ones when at least 2 are inside, and
// grows a size after it has been full for a while.

import { idiv } from './fixed';
import { cubePoint, FACES } from './planet';
import { bfs } from './graph';
import { chord2 } from './topology';
import { nodeHeight } from './pathfind';
import {
  type Kin, type Lodge, KIND_KIN, ROLE_KIN, KIND_LODGE, KIND_TREE, KIND_WOODPILE,
  addEntity, nodeCoords, removeEntity,
} from './entities';
import {
  type Tribe, type World, KIN_HOME, JOB_BUILD, JOB_GATHER, JOB_HOME, JOB_NONE, KIN_DYING, KIN_THROWN, KIN_WADING,
  assignBuilder, exitLodge, releaseBuilder, spawnKinAt, startAutoGather,
} from './kin';
import type { PlayerId } from './commands';
import { takeWoodNear } from './woodpiles';

/** Footprint half-width in grid steps: 1 means 3 x 3 points, a 2 x 2 cell square. */
export const LODGE_HALF = 1;
/** Wood a lodge costs to build. */
export const LODGE_COST = 5;
/** Most height difference across a footprint where a lodge can be placed. */
export const LODGE_MAX_SLOPE = 12;
/** Ground under a lodge moved further than this (height units) by sculpting wrecks it. */
export const WRECK_DELTA = 6;
/** Ticks a wrecked lodge burns before it collapses. */
export const WRECK_TICKS = 30;
/** Most builders on one site. */
export const MAX_BUILDERS = 4;
/** Ticks between levelling steps (each moves every footprint point 1 toward the target). */
export const LEVEL_STEP_TICKS = 4;
/** Builder-ticks of work to finish a lodge (4 builders: 6 seconds). */
export const BUILD_WORK = 240;
/** Kin housed by lodge sizes 1, 2 and 3. */
export const LODGE_CAPACITY = [0, 5, 8, 12] as const;
/** Ticks between births for lodge sizes 1, 2 and 3 (40, 30 and 20 seconds). */
export const BREED_TICKS = [0, 400, 300, 200] as const;
/** Kin that must be inside for a lodge to breed. */
export const BREED_MIN = 2;
/** Ticks a lodge must stay full before it grows a size (60 seconds). */
export const GROW_TICKS = 600;
/** Wood used to grow a lodge a size. */
export const GROW_COST = 3;
/** Most Kin a tribe can have. */
export const POPULATION_CAP = 200;
/**
 * Kin the Spirit Circle shelters, counted as housing. This lets the starting
 * 10 Kin breed from the start; lodges add room beyond it.
 */
export const CIRCLE_HOUSING = 10;
/** Share of the tribe (per cent) that the tribe wants gathering wood. */
export const GATHER_PERCENT = 40;

export const LODGE_LEVEL = 0;
export const LODGE_HAUL = 1;
export const LODGE_BUILD = 2;

export const LODGE_TYPE = 'lodge';

export const SPOT_OK = 0;
export const SPOT_EDGE = 1;
export const SPOT_WATER = 2;
export const SPOT_STEEP = 3;
export const SPOT_BLOCKED = 4;

function h(w: World, u: number): number {
  return nodeHeight(w.graph, w.heights, u);
}

/** The 9 footprint nodes around a centre grid point (row by row), or null if it doesn't fit on the face. */
export function footprintAt(w: World, face: number, i: number, j: number): number[] | null {
  const n = w.graph.n;
  if (face < 0 || face > 5 || i < LODGE_HALF || j < LODGE_HALF || i > n - 1 - LODGE_HALF || j > n - 1 - LODGE_HALF) {
    return null;
  }
  const out: number[] = [];
  for (let dj = -LODGE_HALF; dj <= LODGE_HALF; dj++) {
    for (let di = -LODGE_HALF; di <= LODGE_HALF; di++) {
      out.push(w.graph.topo.uniqueOf[(face * n + j + dj) * n + i + di]!);
    }
  }
  return out;
}

export function footprintOf(w: World, l: Lodge): number[] {
  return footprintAt(w, l.face, l.gi, l.gj)!;
}

/** Nodes that buildings occupy (lodges, sites, the wood pile and its neighbours, locked ground). */
function blockedNodes(w: World): Set<number> {
  const out = new Set<number>();
  for (const e of w.entities.list) {
    if (e.dead) continue;
    if (e.kind === KIND_LODGE) for (const u of footprintOf(w, e)) out.add(u);
    else if (e.kind === KIND_WOODPILE) out.add(e.node);
  }
  return out;
}

/** Whether a lodge can go here (SPOT_OK) or why not. Used by both the client's ghost and the sim. */
export function checkLodgeSpot(w: World, face: number, i: number, j: number): number {
  const isInt = (v: unknown) => typeof v === 'number' && (v | 0) === v;
  if (!isInt(face) || !isInt(i) || !isInt(j)) return SPOT_EDGE;
  const nodes = footprintAt(w, face, i, j);
  if (!nodes) return SPOT_EDGE;
  let lo = Infinity, hi = -Infinity;
  for (const u of nodes) {
    const hu = h(w, u);
    if (hu <= 0) return SPOT_WATER;
    if (hu < lo) lo = hu;
    if (hu > hi) hi = hu;
  }
  if (hi - lo > LODGE_MAX_SLOPE) return SPOT_STEEP;
  return spotBlocked(w, nodes, blockedNodes(w)) ? SPOT_BLOCKED : SPOT_OK;
}

/** Whether locked ground, a building or a tree is on any of the footprint nodes. */
function spotBlocked(w: World, nodes: number[], blocked: Set<number>): boolean {
  for (const u of nodes) if (w.locked[u] || blocked.has(u)) return true;
  const set = new Set(nodes);
  for (const e of w.entities.list) {
    if (e.kind === KIND_TREE && !e.dead && set.has(e.node)) return true;
  }
  return false;
}

/** Sets a node's height on every face it is on, reporting the change like sculpting does. */
function setNodeHeight(w: World, u: number, value: number): void {
  const topo = w.graph.topo;
  for (let k = topo.aliasStart[u]!; k < topo.aliasStart[u + 1]!; k++) {
    const g = topo.aliasList[k]!;
    if (w.heights[g] === value) continue;
    w.heights[g] = value;
    w.lastChanged.push(g);
  }
}

/** The Spirit Circle's fixed facing (its art has only a front view). */
export const CIRCLE_FACING = 0;

/** Grid step (di, dj) of each facing: 0 = +i, 1 = +j, 2 = -i, 3 = -j. */
export const FACING_DIRS: readonly (readonly [number, number])[] = [[1, 0], [0, 1], [-1, 0], [0, -1]];

/** Whether a command's facing is valid (an integer 0 to 3). */
export function validFacing(f: unknown): f is number {
  return typeof f === 'number' && Number.isInteger(f) && f >= 0 && f <= 3;
}

/**
 * The facing whose door points most toward a target node (the tribe's
 * Spirit Circle): the grid direction with the largest dot product with the
 * way to the target, in integer cube coordinates. Ties go to the lowest facing.
 */
export function facingToward(w: World, face: number, i: number, j: number, target: number): number {
  const n = w.graph.n;
  const p = cubePoint(n, face, i, j);
  const g = w.graph.g0[target]!;
  const tf = Math.floor(g / (n * n));
  const rem = g - tf * n * n;
  const t = cubePoint(n, tf, rem % n, Math.floor(rem / n));
  const d = [t[0] - p[0], t[1] - p[1], t[2] - p[2]];
  const f = FACES[face]!;
  let best = 0, bestDot = -Infinity;
  for (let k = 0; k < 4; k++) {
    const [di, dj] = FACING_DIRS[k]!;
    const dot = (f.u[0] * di + f.v[0] * dj) * d[0]! + (f.u[1] * di + f.v[1] * dj) * d[1]! + (f.u[2] * di + f.v[2] * dj) * d[2]!;
    if (dot > bestDot) { bestDot = dot; best = k; }
  }
  return best;
}

/** The default facing for a lodge at (face, i, j) of a tribe: door toward its circle. */
export function defaultFacing(w: World, tribe: Tribe, face: number, i: number, j: number): number {
  return facingToward(w, face, i, j, tribe.homeNode);
}

/**
 * The door: the land node just outside the footprint in the facing
 * direction, else the first land node just outside the footprint, or the centre.
 */
function findDoor(w: World, centre: number, nodes: number[], face: number, i: number, j: number, facing: number): number {
  const n = w.graph.n;
  const [di, dj] = FACING_DIRS[facing]!;
  const fi = i + di * (LODGE_HALF + 1), fj = j + dj * (LODGE_HALF + 1);
  if (fi >= 0 && fj >= 0 && fi < n && fj < n) {
    const u = w.graph.topo.uniqueOf[(face * n + fj) * n + fi]!;
    if (h(w, u) > 0) return u;
  }
  return findAnyDoor(w, centre, nodes);
}

function findAnyDoor(w: World, centre: number, nodes: number[]): number {
  const inside = new Set(nodes);
  let door = -1;
  bfs(w.graph, centre, LODGE_HALF + 1, (u, depth) => {
    if (door < 0 && depth === LODGE_HALF + 1 && !inside.has(u) && h(w, u) > 0) door = u;
    return door < 0;
  });
  return door >= 0 ? door : centre;
}

/** Creates a lodge (a construction site, or a finished size 1 lodge). */
export function createLodge(
  w: World, tribe: Tribe, face: number, i: number, j: number, built: boolean,
  facing: number = defaultFacing(w, tribe, face, i, j),
): Lodge {
  const nodes = footprintAt(w, face, i, j)!;
  let sum = 0;
  for (const u of nodes) sum += h(w, u);
  const target = Math.max(1, idiv(sum, nodes.length));
  const centre = nodes[4]!;
  const [x, y] = nodeCoords(w.graph, centre, face);
  const lodge = addEntity<Lodge>(w.entities, {
    kind: KIND_LODGE, face, x, y, node: centre, dead: 0, tribe: tribe.id, gi: i, gj: j,
    built: built ? 1 : 0, phase: LODGE_LEVEL, levelTarget: target, levelTimer: 0,
    delivered: built ? LODGE_COST : 0, progress: built ? BUILD_WORK : 0,
    ground: nodes.map((u) => h(w, u)), size: built ? 1 : 0, occupants: 0, breedTimer: 0, fullTimer: 0,
    wreck: 0, door: findDoor(w, centre, nodes, face, i, j, facing), workers: 0, facing,
  });
  if (built) {
    for (const u of nodes) setNodeHeight(w, u, target);
    lodge.ground = nodes.map(() => target);
  }
  return lodge;
}

export function lodgeById(w: World, id: number): Lodge | null {
  const e = w.entities.byId.get(id);
  return e && e.kind === KIND_LODGE && !e.dead ? e : null;
}

export function capacityOf(l: Lodge): number {
  return l.built && !l.wreck ? LODGE_CAPACITY[l.size]! : 0;
}

/** Housing for a tribe: the circle's shelter plus every standing finished lodge. */
export function housingOf(w: World, tribe: number): number {
  let total = CIRCLE_HOUSING;
  for (const e of w.entities.list) if (e.kind === KIND_LODGE && e.tribe === tribe) total += capacityOf(e);
  return total;
}

export function populationOf(w: World, tribe: number): number {
  let n = 0;
  for (const e of w.entities.list) if (e.kind === KIND_KIN && e.tribe === tribe && !e.dead && e.role === ROLE_KIN) n++;
  return n;
}

/** PlaceBuilding: starts a lodge site if the spot is still valid. Returns whether it was placed. */
export function orderPlace(
  w: World, player: PlayerId, building: unknown, face: unknown, i: unknown, j: unknown, facing?: unknown,
): boolean {
  if (building !== LODGE_TYPE) return false;
  const tribe = w.tribes.find((t) => t.player === player);
  if (!tribe) return false;
  if (checkLodgeSpot(w, face as number, i as number, j as number) !== SPOT_OK) {
    w.events.push({ type: 'placeFailed', player });
    return false;
  }
  const f = validFacing(facing) ? facing : defaultFacing(w, tribe, face as number, i as number, j as number);
  const site = createLodge(w, tribe, face as number, i as number, j as number, false, f);
  w.events.push({ type: 'sitePlaced', lodge: site.id, node: site.node });
  return true;
}

/** Removes a lodge or site at once: its builders stop, anyone inside comes out. */
function removeLodge(w: World, l: Lodge): void {
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead) continue;
    if (e.lodge === l.id) exitLodge(w, e, l, true);
    if (e.site === l.id && e.job === JOB_BUILD) releaseBuilder(w, e);
    else if (e.site === l.id && e.job === JOB_HOME) e.site = -1;
  }
  removeEntity(w.entities, l);
}

/** Sculpting moved ground under lodges: wreck finished ones, cancel sites. */
export function checkLodgeGround(w: World, changed: Uint8Array): void {
  for (const e of w.entities.list) {
    if (e.kind !== KIND_LODGE || e.dead || e.wreck) continue;
    const nodes = footprintOf(w, e);
    let hit = false;
    for (let k = 0; k < nodes.length; k++) {
      const u = nodes[k]!;
      if (!changed[u]) continue;
      const hu = h(w, u);
      if (hu <= 0 || Math.abs(hu - e.ground[k]!) > WRECK_DELTA) hit = true;
    }
    if (!hit) continue;
    if (!e.built) {
      w.events.push({ type: 'siteCancelled', lodge: e.id, node: e.node });
      removeLodge(w, e);
      continue;
    }
    // Wrecked: everyone inside spills out; it burns for a while, then collapses.
    e.wreck = WRECK_TICKS;
    for (const k of w.entities.list) {
      if (k.kind === KIND_KIN && k.lodge === e.id) exitLodge(w, k, e, true);
      if (k.kind === KIND_KIN && k.site === e.id && k.job === JOB_HOME) k.site = -1;
    }
    e.occupants = 0;
    w.events.push({ type: 'lodgeWrecked', lodge: e.id, node: e.node });
  }
}

/** One levelling step: every footprint point moves 1 toward the target. Returns true when level. */
function levelStep(w: World, l: Lodge): boolean {
  const nodes = footprintOf(w, l);
  let done = true;
  for (let k = 0; k < nodes.length; k++) {
    const u = nodes[k]!;
    const hu = h(w, u);
    if (hu === l.levelTarget) continue;
    const next = hu < l.levelTarget ? hu + 1 : hu - 1;
    setNodeHeight(w, u, next);
    l.ground[k] = next;
    if (next !== l.levelTarget) done = false;
  }
  return done;
}

function finishLodge(w: World, l: Lodge): void {
  l.built = 1;
  l.size = 1;
  l.breedTimer = 0;
  l.fullTimer = 0;
  w.events.push({ type: 'lodgeDone', lodge: l.id, node: l.node });
  for (const e of w.entities.list) {
    if (e.kind === KIND_KIN && e.job === JOB_BUILD && e.site === l.id) releaseBuilder(w, e);
  }
}

/** Builders per site, in id order (oldest first), for the fair share of new builders. */
function staffSites(w: World): void {
  const sites: Lodge[] = [];
  for (const e of w.entities.list) if (e.kind === KIND_LODGE && !e.dead && !e.built && !e.wreck) sites.push(e);
  if (sites.length === 0) return;
  const count = new Map<number, number>();
  for (const e of w.entities.list) {
    if (e.kind === KIND_KIN && e.job === JOB_BUILD) count.set(e.site, (count.get(e.site) ?? 0) + 1);
  }
  // Round robin: every site gets its 1st builder before any gets a 2nd, and so on.
  for (let round = 1; round <= MAX_BUILDERS; round++) {
    for (const site of sites) {
      if ((count.get(site.id) ?? 0) >= round) continue;
      const kin = nearestFreeKin(w, site);
      if (!kin) return;
      assignBuilder(w, kin, site);
      count.set(site.id, (count.get(site.id) ?? 0) + 1);
    }
  }
}

/**
 * The nearest Kin of the site's tribe free to build: idle, gathering (without
 * a log in hand), walking home, or resting in a lodge that keeps 1 inside.
 */
function nearestFreeKin(w: World, site: Lodge): Kin | null {
  let best: Kin | null = null;
  let bestD = 0;
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead || e.tribe !== site.tribe || e.state === KIN_WADING || e.role !== ROLE_KIN) continue;
    if (e.state === KIN_THROWN || e.state === KIN_DYING) continue;
    let free = false;
    if (e.state === KIN_HOME) {
      const home = lodgeById(w, e.lodge);
      free = !!home && home.occupants > 1;
    } else if (e.job === JOB_GATHER) free = !e.carrying;
    else if (e.job === JOB_HOME) free = true;
    else if (e.job === JOB_NONE) free = e.jobNode < 0 && !e.carrying;
    if (!free) continue;
    const d = chord2(w.graph.topo, e.node, site.node);
    if (!best || d < bestD) {
      best = e;
      bestD = d;
    }
  }
  return best;
}

/** Brings a resting Kin out to gather if the tribe is short of gatherers. One per tribe per tick. */
function callGatherers(w: World): void {
  for (const tribe of w.tribes) {
    let pop = 0, gatherers = 0;
    for (const e of w.entities.list) {
      if (e.kind !== KIND_KIN || e.tribe !== tribe.id || e.role !== ROLE_KIN) continue;
      pop++;
      if (e.job === JOB_GATHER) gatherers++;
    }
    const wanted = Math.max(2, idiv(pop * GATHER_PERCENT, 100));
    if (gatherers >= wanted) continue;
    // The fullest lodge (lowest id on ties) sends one out, keeping 1 inside.
    let from: Lodge | null = null;
    for (const e of w.entities.list) {
      if (e.kind === KIND_LODGE && e.tribe === tribe.id && e.occupants > 1 && (!from || e.occupants > from.occupants)) from = e;
    }
    if (!from) continue;
    for (const e of w.entities.list) {
      if (e.kind === KIND_KIN && e.lodge === from.id) {
        exitLodge(w, e, from, false);
        startAutoGather(w, e);
        break;
      }
    }
  }
}

/** Per-tick lodge update: construction, breeding, growing, burning, and staffing. */
export function updateLodges(w: World): void {
  const pops = w.tribes.map((t) => populationOf(w, t.id));
  const housing = w.tribes.map((t) => housingOf(w, t.id));
  for (const e of w.entities.list) {
    if (e.kind !== KIND_LODGE || e.dead) continue;
    const workers = e.workers;
    e.workers = 0;
    if (e.wreck) {
      if (--e.wreck <= 0) {
        w.events.push({ type: 'lodgeGone', lodge: e.id, node: e.node });
        removeLodge(w, e);
      }
      continue;
    }
    const tribe = w.tribes[e.tribe]!;
    if (!e.built) {
      if (e.phase === LODGE_LEVEL) {
        if (workers > 0 && ++e.levelTimer >= LEVEL_STEP_TICKS) {
          e.levelTimer = 0;
          if (levelStep(w, e)) e.phase = e.delivered >= LODGE_COST ? LODGE_BUILD : LODGE_HAUL;
        }
      } else if (e.phase === LODGE_HAUL) {
        if (e.delivered >= LODGE_COST) e.phase = LODGE_BUILD;
      } else if (workers > 0) {
        e.progress += workers;
        if (e.progress >= BUILD_WORK) {
          e.progress = BUILD_WORK;
          finishLodge(w, e);
        }
      }
      continue;
    }
    // Breeding: needs 2 inside, room in the tribe's housing, and the population cap.
    const pop = pops[e.tribe]!;
    if (e.occupants >= BREED_MIN && pop < housing[e.tribe]! && pop < POPULATION_CAP) {
      if (++e.breedTimer >= BREED_TICKS[e.size]!) {
        e.breedTimer = 0;
        const baby = spawnKinAt(w, e.tribe, e.door);
        pops[e.tribe]!++;
        w.events.push({ type: 'birth', lodge: e.id, unit: baby.id, node: e.door });
      }
    }
    // Growing: full for long enough, and the tribe can spare the wood.
    if (e.occupants >= capacityOf(e) && e.size < 3) {
      if (e.fullTimer < GROW_TICKS) e.fullTimer++;
      if (e.fullTimer >= GROW_TICKS && tribe.wood >= GROW_COST) {
        tribe.woodUsed += takeWoodNear(w, tribe.id, e.node, GROW_COST);
        e.size++;
        e.fullTimer = 0;
        housing[e.tribe] = housingOf(w, e.tribe);
        w.events.push({ type: 'lodgeGrow', lodge: e.id, node: e.node });
      }
    } else {
      e.fullTimer = 0;
    }
  }
  staffSites(w);
  callGatherers(w);
}

/** Finds a spot for the starting lodge a few steps from home. */
export function startingLodgeSpot(w: World, home: number): [number, number, number] | null {
  const n = w.graph.n;
  let found: [number, number, number] | null = null;
  const blocked = blockedNodes(w); // computed first: bfs can't be nested
  bfs(w.graph, home, 9, (u, depth) => {
    if (found || h(w, u) <= 0) return false;
    if (depth < 4) return true;
    const g = w.graph.g0[u]!;
    const face = Math.floor(g / (n * n));
    const rem = g - face * n * n;
    const j = Math.floor(rem / n);
    const i = rem - j * n;
    const nodes = footprintAt(w, face, i, j);
    if (!nodes) return true;
    let lo = Infinity, hi = -Infinity;
    for (const v of nodes) {
      const hv = h(w, v);
      lo = Math.min(lo, hv);
      hi = Math.max(hi, hv);
    }
    if (lo > 2 && hi - lo <= 20 && !spotBlocked(w, nodes, blocked)) found = [face, i, j];
    return !found;
  });
  return found;
}
