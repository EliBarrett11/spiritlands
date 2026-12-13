// Stage 10: fog of war, sight and high ground.
//
// Each tribe has its own map of every graph node (unique grid point):
// unexplored, explored (seen before) or visible now. It is part of the match
// state and the checksum, so the AI sees only what its own tribe can see.
//
// Sight: every unit and building of a tribe sees a disc round its node
// (SIGHT and friends in units.ts), plus a high-ground bonus. Distances are
// the sim's usual measure: the squared chord between nodes against
// stepsChord2(cells * 10), the same as AUTO_RANGE, within() and every range.
//
// Visibility is kept as a count per node of the sight discs covering it
// (fogCount; derived, rebuilt only where it changes). Every FOG_UPDATE_TICKS
// the sources are walked in id order: one whose node, sight or tribe has
// changed takes its old disc off and puts its new one on; one gone takes its
// disc off. Nothing else is touched, so a still village costs nothing.
// A node whose count rises from 0 becomes visible (and explored for good);
// one whose count falls to 0 drops back to explored.
//
// Heights: a "height step" is HEIGHT_STEP (4) height units, as in spells.ts
// (one tick of the raise brush; the client jumps a path step of 2 or more).
// Heights below sea level count as sea level (0). A unit's or building's
// height is its node's.
//   - Range: +1 cell per 2 whole steps the attacker stands above the target, up
//     to RANGE_BONUS_MAX (rangeBonus).
//   - Sight: +1 cell per 2 whole steps above the ground round it, up to
//     SIGHT_BONUS_MAX (sightBonus). "The ground round it" is the mean height
//     (rounded down) of the nodes exactly two grid steps away (the ring of up
//     to 16 points round the 3 x 3 block it stands in the middle of).
//
// Last-seen buildings (memory): each tribe keeps, sorted by lodge id, the
// last state it saw of every enemy building. An entry is refreshed whenever
// any footprint node or the door of the building is visible to that tribe.
// A building that no longer exists stays remembered (gone = 1) until the
// tribe sees its node again; then the entry is dropped.

import { chord2 } from './topology';
import { type Graph, MAX_NEIGHBOURS } from './graph';
import { nodeHeight } from './pathfind';
import {
  KIND_BALLOON, KIND_CANOE, KIND_CIRCLE, KIND_KIN, KIND_LODGE, KIND_TREE, KIND_WOODPILE, ROLE_EMBER, ROLE_SHADE, ROLE_SPEAR, ROLE_TRUTH, type Entity, type Lodge, VEH_WRECKED,
} from './entities';
import { KIN_ABOARD, KIN_DEAD, KIN_DYING, KIN_HOME, KIN_TOWER, type World, stepsChord2 } from './kin';
import { footprintAt, footprintOf } from './lodges';
import { BT_TOWER } from './buildings';
import { HEIGHT_STEP } from './spells';
import {
  CHANT_RANGE, EMBER_RANGE, RANGE_BONUS_MAX, SIGHT, SIGHT_BALLOON, SIGHT_BONUS_MAX, SIGHT_CANOE, SIGHT_BUILDING, SIGHT_CIRCLE, SIGHT_TOWER,
  TOWER_EMBER_BONUS, TOWER_SPEAR_RANGE,
} from './units';
import type { MatchState } from './state';
import { Fnv1a } from './checksum';

export const FOG_UNEXPLORED = 0;
export const FOG_EXPLORED = 1;
export const FOG_VISIBLE = 2;
/** Visibility is brought up to date this often (ticks). */
export const FOG_UPDATE_TICKS = 5;
/** Each tribe starts having explored this many cells round its home. */
export const FOG_START_RADIUS = 14;
export { RANGE_BONUS_MAX, SIGHT_BONUS_MAX, SIGHT, SIGHT_BUILDING, SIGHT_CIRCLE, SIGHT_TOWER } from './units';

/** A remembered enemy building, as the viewing tribe last saw it. */
export interface LodgeMemory {
  id: number;
  tribe: number;
  btype: number;
  face: number;
  gi: number;
  gj: number;
  node: number;
  facing: number;
  built: number;
  phase: number;
  progress: number;
  delivered: number;
  wreck: number;
  hp: number;
  fire: number;
  /** 1 if it no longer exists but the viewer hasn't seen that yet. */
  gone: number;
  /** Its door node (for walking to it). */
  door: number;
}

/** A sight disc on the map: whose, where and how far (cells). Part of the state (sorted by id). */
export interface FogSource {
  id: number;
  tribe: number;
  node: number;
  r: number;
}

// ---------------------------------------------------------------------------
// Reading the fog

/** What `tribe` knows of `node`: FOG_*. Everything is visible with fog off, or to tribe -1 (a spectator). */
export function fogAt(w: World, tribe: number, node: number): number {
  if (w.fogOn === false || tribe < 0 || !w.fog) return FOG_VISIBLE;
  const f = w.fog[tribe];
  if (!f) return FOG_VISIBLE;
  return f[node] ?? FOG_UNEXPLORED;
}

/** Whether `node` is visible to `tribe` right now. */
export function seesNode(w: World, tribe: number, node: number): boolean {
  return fogAt(w, tribe, node) === FOG_VISIBLE;
}

/** Whether `node` has ever been seen by `tribe`. */
export function explored(w: World, tribe: number, node: number): boolean {
  return fogAt(w, tribe, node) !== FOG_UNEXPLORED;
}

/** Whether any footprint node (or the door) of a building is visible to `tribe`. */
function lodgeInSight(w: World, tribe: number, l: Lodge): boolean {
  const f = w.fog?.[tribe];
  if (w.fogOn === false || !f) return true;
  if (f[l.door] === FOG_VISIBLE || f[l.node] === FOG_VISIBLE) return true;
  for (const u of footprintOf(w, l)) if (f[u] === FOG_VISIBLE) return true;
  return false;
}

/**
 * Whether `tribe` can see entity `e` right now. Its own tribe's always;
 * units (Wanderers too) only on a visible node, and a hidden enemy Shade
 * never; buildings when any of their ground is visible; the Spirit Circle,
 * trees and wood piles once explored.
 */
export function visibleTo(w: World, tribe: number, e: Entity): boolean {
  if (e.kind === KIND_KIN) {
    if (e.tribe === tribe && tribe >= 0) return true;
    if ((e.role === ROLE_SHADE || e.veil > 0) && e.hidden && tribe >= 0) return false;
    return seesNode(w, tribe, e.node);
  }
  if (e.kind === KIND_LODGE) return (e.tribe === tribe && tribe >= 0) || lodgeInSight(w, tribe, e);
  if (e.kind === KIND_CIRCLE || e.kind === KIND_WOODPILE) {
    return (e.tribe === tribe && tribe >= 0) || explored(w, tribe, e.node);
  }
  if (e.kind === KIND_TREE) return explored(w, tribe, e.node);
  // Stage 11b: a canoe or balloon like a unit (wrecks too, while they last).
  if (e.kind === KIND_CANOE || e.kind === KIND_BALLOON) return (e.tribe === tribe && tribe >= 0) || seesNode(w, tribe, e.node);
  return true;
}

/** Index of `id` in a memory list sorted by id, or -(insertion point) - 1. */
function memIndex(list: readonly LodgeMemory[], id: number): number {
  let lo = 0, hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = list[mid]!.id;
    if (v === id) return mid;
    if (v < id) lo = mid + 1;
    else hi = mid - 1;
  }
  return -lo - 1;
}

/** What `tribe` remembers of enemy building `lodgeId`, or null if it has never seen it. */
export function memoryOf(w: World, tribe: number, lodgeId: number): LodgeMemory | null {
  const list = w.memory?.[tribe];
  if (!list) return null;
  const k = memIndex(list, lodgeId);
  return k >= 0 ? list[k]! : null;
}

/**
 * Whether `tribe` knows building `l` is there (to attack it): its own, any
 * with fog off, else one it has seen (and so remembers).
 */
export function knowsLodge(w: World, tribe: number, l: Lodge): boolean {
  if (w.fogOn === false || !w.memory || tribe < 0 || l.tribe === tribe) return true;
  return memoryOf(w, tribe, l.id) !== null;
}

// ---------------------------------------------------------------------------
// Heights and bonuses

/** A node's height for high ground: its terrain height, sea level (0) if below. */
export function groundHeight(w: World, u: number): number {
  const h = nodeHeight(w.graph, w.heights, u);
  return h > 0 ? h : 0;
}

/** Extra range (cells) for a ranged attack from `attackerHeight` at a target at `targetHeight` (height units). */
export function rangeBonus(attackerHeight: number, targetHeight: number): number {
  const d = attackerHeight - targetHeight;
  if (d <= 0) return 0;
  return Math.min(RANGE_BONUS_MAX, Math.floor(Math.floor(d / HEIGHT_STEP) / 2));
}

/** Extra sight (cells) for standing `heightAboveSurroundings` height units above the ground round about. */
export function sightBonus(heightAboveSurroundings: number): number {
  if (heightAboveSurroundings <= 0) return 0;
  return Math.min(SIGHT_BONUS_MAX, Math.floor(Math.floor(heightAboveSurroundings / HEIGHT_STEP) / 2));
}

/** The mean height (rounded down) of the nodes exactly two grid steps from `u`: "the ground round it". */
export function groundAround(w: World, u: number): number {
  const ring = ringOf(w.graph, u);
  const base = u * RING_STRIDE;
  const nr = ring[base]!;
  if (nr === 0) return groundHeight(w, u);
  let sum = 0;
  for (let a = 1; a <= nr; a++) sum += groundHeight(w, ring[base + a]!);
  return Math.floor(sum / nr);
}

/** Per graph, each node's ring of nodes exactly two grid steps away: [count, nodes...], -1 until worked out (topology only). */
const RING_STRIDE = MAX_NEIGHBOURS * MAX_NEIGHBOURS + 1;
const ringCache = new WeakMap<Graph, Int32Array>();
function ringOf(g: Graph, u: number): Int32Array {
  let ring = ringCache.get(g);
  if (!ring) {
    ring = new Int32Array(g.topo.uniqueCount * RING_STRIDE);
    for (let v = 0; v < g.topo.uniqueCount; v++) ring[v * RING_STRIDE] = -1;
    ringCache.set(g, ring);
  }
  const base = u * RING_STRIDE;
  if (ring[base]! >= 0) return ring;
  const near: number[] = [u];
  const c = g.count[u]!;
  for (let s = 0; s < c; s++) near.push(g.nbr[u * MAX_NEIGHBOURS + s]!);
  let nr = 0;
  for (let k = 1; k < near.length; k++) {
    const v = near[k]!;
    const cv = g.count[v]!;
    for (let s = 0; s < cv; s++) {
      const x = g.nbr[v * MAX_NEIGHBOURS + s]!;
      let dup = near.includes(x);
      for (let a = 1; a <= nr && !dup; a++) dup = ring[base + a] === x;
      if (!dup) ring[base + 1 + nr++] = x;
    }
  }
  ring[base] = nr;
  return ring;
}

/** How far above the ground round it node `u` stands (height units; 0 if not above). */
export function heightAbove(w: World, u: number): number {
  return Math.max(0, groundHeight(w, u) - groundAround(w, u));
}

/**
 * How far (cells) entity `e` sees now, high-ground bonus included: 0 for
 * anything that doesn't see (trees, Wanderers, the dead, units inside a
 * lodge or tower, burning wrecks).
 */
export function sightOf(w: World, e: Entity): number {
  let base = 0;
  if (e.kind === KIND_KIN) {
    if (e.tribe < 0 || e.dead || e.state === KIN_DYING || e.state === KIN_DEAD || e.state === KIN_HOME || e.state === KIN_TOWER
      || e.state === KIN_ABOARD) return 0;
    base = SIGHT[e.role] ?? 0;
  } else if (e.kind === KIND_LODGE) {
    if (e.dead || e.wreck) return 0;
    base = e.btype === BT_TOWER && e.built && e.garrison >= 0 ? SIGHT_TOWER : SIGHT_BUILDING;
  } else if (e.kind === KIND_CIRCLE) {
    if (e.dead) return 0;
    base = SIGHT_CIRCLE;
  } else if (e.kind === KIND_CANOE || e.kind === KIND_BALLOON) {
    // Stage 11b: a canoe sees from the water, a balloon from the air (no high-ground bonus up there).
    if (e.dead || e.state === VEH_WRECKED) return 0;
    if (e.kind === KIND_BALLOON) return SIGHT_BALLOON;
    base = SIGHT_CANOE;
  } else {
    return 0;
  }
  if (base <= 0) return 0;
  return base + sightBonus(heightAbove(w, e.node));
}

/**
 * A unit's attack reach now (cells), for the client's reach ring: a ranged
 * attack's range plus its high-ground bonus over the ground round it (as if
 * the target stood on that ground); melee units 1; a Truthsinger her chant
 * range; a manned tower its unit's throw. 0 for anything that doesn't attack.
 */
export function reachOf(w: World, e: Entity): number {
  if (e.kind === KIND_LODGE) {
    if (e.btype !== BT_TOWER || e.garrison < 0) return 0;
    const g = w.entities.byId.get(e.garrison);
    return g && g.kind === KIND_KIN ? reachOf(w, g) : 0;
  }
  if (e.kind !== KIND_KIN || e.tribe < 0) return 0;
  const bonus = () => rangeBonus(groundHeight(w, e.node), groundAround(w, e.node));
  if (e.state === KIN_TOWER) {
    if (e.role === ROLE_EMBER) return EMBER_RANGE + TOWER_EMBER_BONUS + bonus();
    if (e.role === ROLE_SPEAR) return TOWER_SPEAR_RANGE + bonus();
    if (e.role === ROLE_TRUTH) return CHANT_RANGE;
    return 0;
  }
  if (e.role === ROLE_EMBER) return EMBER_RANGE + bonus();
  if (e.role === ROLE_TRUTH) return CHANT_RANGE;
  return 1;
}

// ---------------------------------------------------------------------------
// Discs

interface Scratch { stamp: Int32Array; gen: number; queue: Int32Array }
const scratchOf = new WeakMap<Graph, Scratch>();

/** Calls `fn` for every node within `cells` cells of `centre` (squared chord), each once. */
export function forDisc(graph: Graph, centre: number, cells: number, fn: (u: number) => void): void {
  let s = scratchOf.get(graph);
  if (!s) {
    s = { stamp: new Int32Array(graph.topo.uniqueCount), gen: 0, queue: new Int32Array(graph.topo.uniqueCount) };
    scratchOf.set(graph, s);
  }
  s.gen = (s.gen + 1) | 0;
  if (s.gen === 0) {
    s.stamp.fill(0);
    s.gen = 1;
  }
  const gen = s.gen, stamp = s.stamp, queue = s.queue;
  const r2 = stepsChord2(graph, cells * 10);
  const dir = graph.topo.dir;
  const cx = dir[centre * 3]!, cy = dir[centre * 3 + 1]!, cz = dir[centre * 3 + 2]!;
  const nbr = graph.nbr, count = graph.count;
  let head = 0, tail = 0;
  queue[tail++] = centre;
  stamp[centre] = gen;
  while (head < tail) {
    const u = queue[head++]!;
    fn(u);
    const base = u * MAX_NEIGHBOURS;
    const c = count[u]!;
    for (let k = 0; k < c; k++) {
      const v = nbr[base + k]!;
      if (stamp[v] === gen) continue;
      stamp[v] = gen;
      const dx = cx - dir[v * 3]!, dy = cy - dir[v * 3 + 1]!, dz = cz - dir[v * 3 + 2]!;
      if (dx * dx + dy * dy + dz * dz > r2) continue;
      queue[tail++] = v;
    }
  }
}

/** Per-node contribution to a tribe's fog sum (0 for unexplored, so a fresh map sums to 0). */
function fogMix(u: number, v: number): number {
  if (v === 0) return 0;
  let h = Math.imul(u * 4 + v + 1, 0x9e3779b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return h | 0;
}

function setFog(m: MatchState, t: number, u: number, v: number): void {
  const f = m.fog[t]!;
  const old = f[u]!;
  if (old === v) return;
  f[u] = v;
  m.fogSum[t] = (m.fogSum[t]! - fogMix(u, old) + fogMix(u, v)) | 0;
}

function stamp(m: MatchState, src: FogSource): void {
  const cnt = m.fogCount[src.tribe];
  if (!cnt || src.r <= 0) return;
  forDisc(m.graph, src.node, src.r, (u) => {
    if (cnt[u]!++ === 0) setFog(m, src.tribe, u, FOG_VISIBLE);
  });
}

function unstamp(m: MatchState, src: FogSource): void {
  const cnt = m.fogCount[src.tribe];
  if (!cnt || src.r <= 0) return;
  forDisc(m.graph, src.node, src.r, (u) => {
    if (--cnt[u]! === 0) setFog(m, src.tribe, u, FOG_EXPLORED);
  });
}

/** Marks a disc explored for `tribe` (visible ground stays visible). */
export function exploreDisc(m: MatchState, tribe: number, node: number, cells: number): void {
  const f = m.fog[tribe];
  if (!f) return;
  forDisc(m.graph, node, cells, (u) => {
    if (f[u] === FOG_UNEXPLORED) setFog(m, tribe, u, FOG_EXPLORED);
  });
}

// ---------------------------------------------------------------------------
// Updating

/**
 * Sets up the fog once the tribes are placed: each tribe has explored
 * FOG_START_RADIUS cells round its home and sees what its units and
 * buildings see. With fog off, everything is visible to everyone for good.
 */
export function initFog(m: MatchState, on: boolean): void {
  const n = m.graph.topo.uniqueCount;
  m.fogOn = on;
  m.fog = m.tribes.map(() => new Uint8Array(n).fill(on ? FOG_UNEXPLORED : FOG_VISIBLE));
  m.fogCount = m.tribes.map(() => new Uint16Array(n));
  m.fogSum = m.tribes.map(() => 0);
  m.fogSrc = [];
  m.memory = m.tribes.map(() => []);
  if (!on) return;
  for (const t of m.tribes) exploreDisc(m, t.id, t.homeNode, FOG_START_RADIUS);
  updateFog(m, true);
}

/** The tribe an entity's sight belongs to, or -1. */
function ownerOf(e: Entity): number {
  if (e.kind === KIND_KIN || e.kind === KIND_LODGE || e.kind === KIND_CIRCLE || e.kind === KIND_CANOE || e.kind === KIND_BALLOON) return e.tribe;
  return -1;
}

/**
 * Brings visibility and the last-seen buildings up to date, every
 * FOG_UPDATE_TICKS (or now, if `force`). Called at the end of step().
 */
export function updateFog(m: MatchState, force = false): void {
  if (!m.fogOn) return;
  if (!force && m.tick % FOG_UPDATE_TICKS !== 0) return;
  const old = m.fogSrc;
  const next: FogSource[] = [];
  const nt = m.tribes.length;
  let p = 0;
  for (const e of m.entities.list) {
    if (e.dead || e.kind === KIND_TREE || e.kind === KIND_WOODPILE) continue;
    // Sources that have gone since the last update (ids below this one).
    while (p < old.length && old[p]!.id < e.id) unstamp(m, old[p++]!);
    const tribe = ownerOf(e);
    const r = tribe >= 0 && tribe < nt ? sightOf(m, e) : 0;
    let src: FogSource | null = null;
    if (p < old.length && old[p]!.id === e.id) {
      src = old[p++]!;
      if (src.tribe !== tribe || src.node !== e.node || src.r !== r) {
        unstamp(m, src);
        src.tribe = tribe;
        src.node = e.node;
        src.r = r;
        if (r > 0) stamp(m, src);
      }
    } else if (r > 0) {
      src = { id: e.id, tribe, node: e.node, r };
      stamp(m, src);
    }
    if (src && src.r > 0) next.push(src);
  }
  while (p < old.length) unstamp(m, old[p++]!);
  m.fogSrc = next;
  updateMemory(m);
  m.fogHash = hashSightAndMemory(m);
}

function remember(m: MatchState, l: Lodge, into: LodgeMemory | null): LodgeMemory {
  const e = into ?? {
    id: l.id, tribe: 0, btype: 0, face: 0, gi: 0, gj: 0, node: 0, facing: 0, built: 0, phase: 0, progress: 0,
    delivered: 0, wreck: 0, hp: 0, fire: 0, gone: 0, door: 0,
  };
  e.tribe = l.tribe; e.btype = l.btype; e.face = l.face; e.gi = l.gi; e.gj = l.gj; e.node = l.node; e.facing = l.facing;
  e.built = l.built; e.phase = l.phase; e.progress = l.progress; e.delivered = l.delivered; e.wreck = l.wreck;
  e.hp = l.hp; e.fire = l.fire; e.gone = 0; e.door = l.door;
  void m;
  return e;
}

/** Whether `tribe` now sees where a remembered building stood (its footprint, door or node). */
function seesMemory(m: MatchState, tribe: number, e: LodgeMemory): boolean {
  const f = m.fog[tribe]!;
  if (f[e.node] === FOG_VISIBLE || f[e.door] === FOG_VISIBLE) return true;
  const feet = footprintAt(m, e.face, e.gi, e.gj, e.btype, e.facing);
  if (feet) for (const u of feet) if (f[u] === FOG_VISIBLE) return true;
  return false;
}

/** Refreshes every tribe's last-seen enemy buildings (see the top of the file). */
function updateMemory(m: MatchState): void {
  const lodges: Lodge[] = [];
  for (const e of m.entities.list) if (e.kind === KIND_LODGE && !e.dead) lodges.push(e);
  for (let t = 0; t < m.tribes.length; t++) {
    const old = m.memory[t]!;
    const next: LodgeMemory[] = [];
    let p = 0;
    const keepGone = (e: LodgeMemory) => {
      // A building no longer there: remembered until its ground is seen again.
      e.gone = 1;
      if (!seesMemory(m, t, e)) next.push(e);
    };
    for (const l of lodges) {
      if (l.tribe === t || l.tribe < 0) continue;
      while (p < old.length && old[p]!.id < l.id) keepGone(old[p++]!);
      const had = p < old.length && old[p]!.id === l.id ? old[p++]! : null;
      if (lodgeInSight(m, t, l)) next.push(remember(m, l, had));
      else if (had) next.push(had);
    }
    while (p < old.length) keepGone(old[p++]!);
    m.memory[t] = next;
  }
}

/** A hash of the sight discs and every tribe's memory (kept in m.fogHash: they only change at a fog update). */
function hashSightAndMemory(m: MatchState): number {
  const h = new Fnv1a();
  h.u32(m.fogSrc.length);
  for (const s of m.fogSrc) h.u32(s.id).u32(s.tribe).u32(s.node).u32(s.r);
  for (const list of m.memory) {
    h.u32(list.length);
    for (const e of list) {
      h.u32(e.id).u32(e.tribe).u32(e.btype).u32(e.face).u32(e.gi).u32(e.gj).u32(e.node).u32(e.facing).u32(e.built)
        .u32(e.phase).u32(e.progress).u32(e.delivered).u32(e.wreck).u32(e.hp).u32(e.fire).u32(e.gone).u32(e.door);
    }
  }
  return h.digest();
}

/** Mixes the fog state into a checksum (state.ts): fog on or off, each tribe's fog map (fogSum), the discs and memory (fogHash). */
export function checksumFog(m: MatchState, h: Fnv1a): void {
  h.u32(m.fogOn ? 1 : 0).u32(m.fog.length);
  for (const s of m.fogSum) h.u32(s);
  h.u32(m.fogHash);
}

export { chord2 };
