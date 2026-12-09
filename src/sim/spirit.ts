// The Spiritcaller, mana, prayer, spells and Wanderers (stage 5).
//
// The Spiritcaller and Wanderers are units like Kin (KIND_KIN) with another
// role, so they walk, wade and path exactly as Kin do. This file holds what
// is special about them: health and death, the respawn, casting, the two
// spells, conversion, and the tribe's mana.
//
// All maths is integer (16.16 where fractional), as everywhere in src/sim/.

import { type Fx, FX_ONE, idiv, isqrt } from './fixed';
import { rngInt, rngRange } from './rng';
import { prayerRing } from './solid';
import { bfs } from './graph';
import { chord2 } from './topology';
import { FACES, cubePoint } from './planet';
import { PATH_GOAL, nodeHeight } from './pathfind';
import {
  type Kin, KIND_KIN, KIND_LODGE, ROLE_CALLER, ROLE_KIN, ROLE_WANDERER, nearestNode, removeEntity, placeAtNode,
} from './entities';
import {
  type Tribe, type World, IDLE_MAX, IDLE_MIN, JOB_HOME, KIN_HOME, JOB_MOVE, JOB_NONE, JOB_PRAY, KIN_CASTING, KIN_DEAD, KIN_DYING,
  KIN_IDLE, KIN_MOVING, KIN_PRAYING, KIN_THROWN, KIN_TOWER, KIN_WADING, TASK_NONE, ownUnits, requestPath, resume, spawnKinAt,
  stepsChord2, within,
} from './kin';
import { capacityOf, footprintOf } from './lodges';
import { UNIT_HP } from './units';
import { onHurt } from './combat';

/** Sim ticks per second. Must equal state.TICK_RATE (a test checks); kept here to avoid an import cycle. */
export const SECOND = 10;

// --- health

/**
 * Health of each role, by ROLE_*: Kin, Spiritcaller, Wanderer, then the
 * trained units (stage 5e): Spearbearer, Emberthrower, Truthsinger, Shade.
 */
export const MAX_HP: readonly number[] = UNIT_HP;
/** Ticks a unit takes to die (the death animation) before it is removed. */
export const DEATH_TICKS = 16;
/** Ticks from the Spiritcaller's death to her respawn at the Spirit Circle. */
export const RESPAWN_TICKS = 30 * SECOND;

// --- mana (all in hundredths of mana, so there are no fractions)

export const MANA_CAP = 1000 * 100;
/** Income per second: a base, plus some for every Kin, plus more for every Kin praying. */
export const MANA_BASE = 50;
export const MANA_PER_KIN = 10;
export const MANA_PER_PRAYER = 30;
/** Mana a new tribe starts with. */
export const MANA_START = 0;

// --- casting

export const SPELL_NONE = 0;
export const SPELL_BOLT = 1;
export const SPELL_BRIDGE = 2;
/** Spell ids as commands name them, by SPELL_*. */
export const SPELL_IDS = ['', 'spirit_bolt', 'land_bridge'] as const;
/** Mana cost (hundredths), range (grid steps) and most stored charges of each spell, by SPELL_*. */
export const SPELL_COST = [0, 50 * 100, 120 * 100] as const;
export const SPELL_RANGE = [0, 12, 15] as const;
export const SPELL_MAX_CHARGES = [0, 4, 2] as const;
/** The cast animation: 8 frames of this many ticks; the spell is released on the 4th frame. */
export const CAST_FRAMES = 8;
export const CAST_FRAME_TICKS = 2;
export const CAST_RELEASE_FRAME = 3;
export const CAST_RELEASE_TICK = CAST_RELEASE_FRAME * CAST_FRAME_TICKS;
export const CAST_TICKS = CAST_FRAMES * CAST_FRAME_TICKS;

// --- Spirit Bolt

/** Ticks the orb flies from the staff to the target. */
export const BOLT_FLIGHT_TICKS = 5;
/** Blast radius (grid steps, 16.16) and the damage at its centre (half that at the edge). */
export const BOLT_RADIUS: Fx = 2 * FX_ONE;
export const BOLT_DAMAGE = 60;
/**
 * Spells hurt every unit, the caster's own tribe included (stage 7: Elliott's
 * choice, "part of the chaos"). A Spirit Bolt damages and throws everyone in
 * its blast; a Land Bridge wrecks any building whose ground it raises.
 */
export const FRIENDLY_FIRE = true;
/** Units are thrown this far: the most at the centre, the least at the edge (16.16 steps). */
export const BOLT_THROW_MAX: Fx = 3 * FX_ONE;
export const BOLT_THROW_MIN: Fx = 2 * FX_ONE;
/** Ticks a thrown unit is in the air. */
export const THROW_TICKS = 6;

// --- Land Bridge

/** Height the strip is raised to (2 steps of the raise brush above sea level). It never lowers land. */
export const BRIDGE_HEIGHT = 8;
/** Ticks the rising front takes to roll from the near end to the far end. */
export const BRIDGE_ROLL_TICKS = 20;
/** Height a point under the front rises per tick. */
export const BRIDGE_RISE = 8;
/** Longest a bridge effect runs (ticks), whatever happens. */
export const BRIDGE_MAX_TICKS = 40;

// --- Wanderers

export const WANDERER_COUNT = 24;
export const WANDERER_GROUP_MIN = 3;
export const WANDERER_GROUP_MAX = 6;
/** Wanderers start at least this many grid steps from any tribe. */
export const WANDERER_MIN_DIST = 16;
/** One group starts within this many steps of each village (inside the rival AI's convert range). */
export const WANDERER_NEAR_DIST = 18;
/** Group centres at least this many steps apart. */
export const WANDERER_GROUP_SPACING = 8;
/** Wanderers stay within this many steps of where they started. */
export const WANDERER_RADIUS = 3;
/** Stage 8: the groups of a fair set are this many cells or less apart in distance from their homes. */
export const WANDERER_FAIR_SLACK = 2;
/** Converting: the Spiritcaller within this many steps, for this many ticks. */
export const CONVERT_RANGE = 4;
export const CONVERT_TICKS = 3 * SECOND;

/** A spell under way: a Spirit Bolt in flight or a Land Bridge rising. Part of the sim state. */
export interface SpellEffect {
  spell: number;
  tribe: number;
  /** Target node (the bolt's impact point, the bridge's far end). */
  node: number;
  /** Bolt: ticks until impact. Bridge: ticks since it started. */
  timer: number;
  /** Bridge: the strip's nodes and each one's place along it (0 at the near end). */
  nodes: number[];
  order: number[];
}

// ---------------------------------------------------------------------------
// Positions across face edges

function dot3(p: readonly number[], q: readonly number[]): number {
  return p[0]! * q[0]! + p[1]! * q[1]! + p[2]! * q[2]!;
}

function faceWithNormal(nx: number, ny: number, nz: number): number {
  for (let f = 0; f < 6; f++) {
    const fn = FACES[f]!.n;
    if (fn[0] === nx && fn[1] === ny && fn[2] === nz) return f;
  }
  return 0;
}

/**
 * Maps a position given in a face's grid coordinates, possibly past its
 * edges, onto the planet: the part past an edge continues down the
 * neighbouring face. Used for throws and for the bridge's line.
 */
export function foldPosition(n: number, face: number, x: Fx, y: Fx): [number, Fx, Fx] {
  const H = (n - 1) * FX_ONE;
  for (let pass = 0; pass < 2; pass++) {
    const a = 2 * x - H, b = 2 * y - H;
    const oa = Math.abs(a) - H, ob = Math.abs(b) - H;
    if (oa <= 0 && ob <= 0) break;
    const f = FACES[face]!;
    const alongU = oa >= ob;
    const s = (alongU ? a : b) < 0 ? -1 : 1;
    const e = Math.min(2 * H, alongU ? oa : ob);
    const axis = alongU ? f.u : f.v;
    const p = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      p[k] = f.n[k]! * (H - e) + (alongU ? f.u[k]! * s * H + f.v[k]! * b : f.u[k]! * a + f.v[k]! * s * H);
    }
    face = faceWithNormal(axis[0] * s, axis[1] * s, axis[2] * s);
    const nf = FACES[face]!;
    x = (dot3(p, nf.u) + H) >> 1;
    y = (dot3(p, nf.v) + H) >> 1;
  }
  return [face, Math.max(0, Math.min(H, x)), Math.max(0, Math.min(H, y))];
}

/**
 * Where node `u` lies in face `face`'s grid coordinates (16.16), unfolding
 * a neighbouring face flat onto it: the inverse of foldPosition near an edge.
 */
export function unfoldNode(n: number, face: number, u: number, g0: Int32Array): [Fx, Fx] {
  const H = (n - 1) * FX_ONE;
  const g = g0[u]!;
  const uf = Math.floor(g / (n * n));
  const rem = g - uf * n * n;
  const j = Math.floor(rem / n);
  const p = cubePoint(n, uf, rem - j * n, j).map((c) => c * FX_ONE);
  const f = FACES[face]!;
  let a = dot3(p, f.u), b = dot3(p, f.v);
  const e = H - dot3(p, f.n);
  if (e > 0) {
    if (Math.abs(a) >= Math.abs(b)) a += a < 0 ? -e : e;
    else b += b < 0 ? -e : e;
  }
  return [(a + H) >> 1, (b + H) >> 1];
}

/** Offset (16.16 grid steps, on the unit's face) from a unit to node `u`. */
export function offsetTo(w: World, kin: Kin, u: number): [Fx, Fx] {
  const [x, y] = unfoldNode(w.graph.n, kin.face, u, w.graph.g0);
  return [x - kin.x, y - kin.y];
}

// ---------------------------------------------------------------------------
// Units: the Spiritcaller and Wanderers

export function isWorker(e: Kin): boolean {
  return e.role === ROLE_KIN;
}

/** Whether a unit is up and about (not dying, dead or flying through the air). */
export function isActive(e: Kin): boolean {
  return !e.dead && e.state !== KIN_DYING && e.state !== KIN_DEAD && e.state !== KIN_THROWN;
}

export function callerOf(w: World, tribe: Tribe): Kin | null {
  const e = w.entities.byId.get(tribe.caller);
  return e && e.kind === KIND_KIN && !e.dead ? e : null;
}

/** Creates a tribe's Spiritcaller beside its Spirit Circle. */
export function spawnCaller(w: World, tribe: Tribe): Kin {
  const spot = circleSpot(w, tribe);
  const kin = spawnKinAt(w, tribe.id, spot, ROLE_CALLER);
  placeAtNode(w.graph, kin, spot);
  tribe.caller = kin.id;
  return kin;
}

/** A land node just outside the Spirit Circle (its south-west side), for the Spiritcaller. */
function circleSpot(w: World, tribe: Tribe): number {
  let best = tribe.homeNode;
  const want = stepsChord2(w.graph, 30);
  bfs(w.graph, tribe.homeNode, 4, (u) => {
    if (best === tribe.homeNode && nodeHeight(w.graph, w.heights, u) > 0 && chord2(w.graph.topo, tribe.homeNode, u) >= want) {
      best = u;
    }
    return best === tribe.homeNode;
  });
  return best;
}

/**
 * Places WANDERER_COUNT Wanderers (or `count`) in groups, on land far from
 * every tribe, from the match RNG.
 *
 * Stage 8 (fair starts): with two or more tribes the groups go out in sets,
 * one group per tribe, all of a set the same size and each on its own tribe's
 * side of the world (nearer its home than any other), at as near the same
 * distance from its home as the land allows (WANDERER_FAIR_SLACK cells). The
 * first set is within WANDERER_NEAR_DIST of each village.
 */
export function placeWanderers(w: World, count: number): void {
  const { graph } = w;
  const far = stepsChord2(graph, WANDERER_MIN_DIST * 10);
  const spacing = stepsChord2(graph, WANDERER_GROUP_SPACING * 10);
  const spots: number[] = [];
  for (let u = 0; u < graph.topo.uniqueCount; u += 7) {
    const hu = nodeHeight(graph, w.heights, u);
    if (hu <= 2 || hu > 60) continue;
    if (w.tribes.some((t) => chord2(graph.topo, t.homeNode, u) < far)) continue;
    spots.push(u);
  }
  const centres: number[] = [];
  let placed = 0;
  const group = (c: number, size: number) => {
    centres.push(c);
    const ring: number[] = [];
    bfs(graph, c, 2, (u) => {
      if (nodeHeight(graph, w.heights, u) > 0) ring.push(u);
      return true;
    });
    for (let k = 0; k < size && placed < count; k++) {
      const kin = spawnKinAt(w, -1, ring[rngInt(w.rng, ring.length)]!, ROLE_WANDERER);
      kin.jobNode = c;
      placed++;
    }
  };
  const free = (c: number) => !centres.some((o) => chord2(graph.topo, o, c) < spacing);
  const n = w.tribes.length;
  if (n < 2) {
    for (let tries = 0; placed < count && tries < 200 && spots.length > 0; tries++) {
      const c = spots[rngInt(w.rng, spots.length)]!;
      if (!free(c)) continue;
      group(c, Math.min(count - placed, rngRange(w.rng, WANDERER_GROUP_MIN, WANDERER_GROUP_MAX)));
    }
    return;
  }
  // Each spot's side: the tribe whose home is nearest (ties: none), and the distance to it.
  const side = new Map<number, number>();
  const dist = new Map<number, number>();
  for (const u of spots) {
    let best = -1, bestD = 0, tie = false;
    for (const t of w.tribes) {
      const d = chord2(graph.topo, t.homeNode, u);
      if (best < 0 || d < bestD) { best = t.id; bestD = d; tie = false; }
      else if (d === bestD) tie = true;
    }
    if (!tie) { side.set(u, best); dist.set(u, isqrt(bestD)); }
  }
  const cell = Math.max(1, isqrt(stepsChord2(graph, 10)));
  const near = stepsChord2(graph, WANDERER_NEAR_DIST * 10);
  for (let set = 0, tries = 0; placed + n <= count && tries < 200; tries++) {
    const size = Math.min(rngRange(w.rng, WANDERER_GROUP_MIN, WANDERER_GROUP_MAX), Math.floor((count - placed) / n));
    if (size <= 0) break;
    // The first tribe's group, then the others' as near that distance from their homes.
    const first = w.tribes[set % n]!;
    const mine = spots.filter((u) => side.get(u) === first.id && free(u)
      && (set > 0 || chord2(graph.topo, first.homeNode, u) <= near));
    if (mine.length === 0) { set++; continue; }
    const c0 = mine[rngInt(w.rng, mine.length)]!;
    const d0 = dist.get(c0)!;
    const picks = [c0];
    for (let k = 1; k < n; k++) {
      const t = w.tribes[(set + k) % n]!;
      let best = -1, bestGap = 0;
      for (const u of spots) {
        if (side.get(u) !== t.id || !free(u) || picks.some((o) => chord2(graph.topo, o, u) < spacing)) continue;
        const gap = Math.abs(dist.get(u)! - d0);
        if (best < 0 || gap < bestGap || (gap === bestGap && u < best)) { best = u; bestGap = gap; }
      }
      if (best < 0 || bestGap > WANDERER_FAIR_SLACK * cell) break;
      picks.push(best);
    }
    set++;
    if (picks.length < n) continue;
    for (const c of picks) group(c, size);
  }
}

/** Kills a unit: it plays its death animation, then is removed (the Spiritcaller waits to respawn). */
function die(w: World, kin: Kin): void {
  kin.hp = 0;
  kin.state = KIN_DYING;
  kin.timer = DEATH_TICKS;
  kin.spell = SPELL_NONE;
  kin.castTimer = -1;
  kin.path = [];
  kin.pathIdx = 0;
  kin.pathPending = 0;
  kin.carrying = 0;
  kin.jobTree = -1;
  kin.target = -1;
  kin.atkTimer = 0;
  if (kin.role === ROLE_CALLER) kin.convert = RESPAWN_TICKS;
  w.events.push({ type: 'death', unit: kin.id, role: kin.role, node: kin.node, tribe: kin.tribe, killer: kin.hitBy });
}

/**
 * Damages a unit at once; at 0 health it dies (once it lands, if it is in
 * the air). Units inside a Lookout Tower can't be hurt. A Truthsinger hurt
 * stops chanting, a Shade stops sabotaging (combat.onHurt).
 */
export function applyDamage(w: World, kin: Kin, amount: number, by = -1, byTribe = -1): void {
  if (!isActive(kin) && kin.state !== KIN_THROWN) return;
  if (kin.state === KIN_TOWER) return;
  if (byTribe < 0 && by >= 0) {
    const src = w.entities.byId.get(by);
    if (src && src.kind === KIND_KIN) byTribe = src.tribe;
  }
  kin.hitBy = byTribe;
  kin.hp = Math.max(0, kin.hp - amount);
  w.events.push({ type: 'hit', unit: kin.id, damage: amount, by });
  if (kin.hp <= 0 && kin.state !== KIN_THROWN) die(w, kin);
  else if (kin.hp > 0) onHurt(w, kin);
}

/** Damages a unit at once (spells, tests): see applyDamage. */
export const damage = applyDamage;

/** Throws a unit by (dx, dy) grid steps (16.16) on its face, in an arc lasting THROW_TICKS. */
export function throwUnit(kin: Kin, dx: Fx, dy: Fx): void {
  kin.state = KIN_THROWN;
  kin.timer = THROW_TICKS;
  kin.throwFace = kin.face;
  kin.throwX0 = kin.x;
  kin.throwY0 = kin.y;
  kin.throwX1 = (kin.x + dx) | 0;
  kin.throwY1 = (kin.y + dy) | 0;
  kin.path = [];
  kin.pathIdx = 0;
  kin.pathPending = 0;
  kin.atNode = -1;
  kin.castTimer = -1;
  kin.spell = SPELL_NONE;
}

function updateThrown(w: World, kin: Kin): void {
  kin.timer--;
  const t = THROW_TICKS - kin.timer;
  const x = kin.throwX0 + idiv((kin.throwX1 - kin.throwX0) * t, THROW_TICKS);
  const y = kin.throwY0 + idiv((kin.throwY1 - kin.throwY0) * t, THROW_TICKS);
  const [f, fx, fy] = foldPosition(w.graph.n, kin.throwFace, x, y);
  kin.face = f;
  kin.x = fx;
  kin.y = fy;
  kin.node = nearestNode(w.graph, f, fx, fy);
  if (kin.timer > 0) return;
  w.events.push({ type: 'landed', unit: kin.id, node: kin.node });
  if (kin.hp <= 0) {
    die(w, kin);
    return;
  }
  kin.state = KIN_IDLE;
  kin.timer = 5;
  if (kin.role === ROLE_KIN && kin.job !== JOB_NONE) resume(w, kin);
}

function updateDying(w: World, kin: Kin): void {
  if (kin.role === ROLE_CALLER && kin.convert > 0) kin.convert--;
  if (--kin.timer > 0) return;
  if (kin.role === ROLE_CALLER) {
    kin.state = KIN_DEAD;
    return;
  }
  removeEntity(w.entities, kin);
}

function updateDead(w: World, kin: Kin): void {
  const tribe = w.tribes[kin.tribe]!;
  // A defeated tribe's Spiritcaller has faded away for good (stage 7).
  if (tribe.defeated >= 0) {
    kin.convert = 0;
    return;
  }
  if (--kin.convert > 0) return;
  const spot = circleSpot(w, tribe);
  placeAtNode(w.graph, kin, spot);
  kin.hp = MAX_HP[ROLE_CALLER];
  kin.state = KIN_IDLE;
  kin.job = JOB_NONE;
  kin.jobNode = -1;
  kin.timer = IDLE_MAX;
  kin.convert = 0;
  w.events.push({ type: 'respawn', unit: kin.id, node: kin.node });
}

/**
 * Handles the states every role shares that aren't walking: in the air,
 * dying and dead. Returns true if it did (the unit does nothing else).
 */
export function updateBody(w: World, kin: Kin): boolean {
  switch (kin.state) {
    case KIN_THROWN: updateThrown(w, kin); return true;
    case KIN_DYING: updateDying(w, kin); return true;
    case KIN_DEAD: updateDead(w, kin); return true;
  }
  return false;
}

// --- Wanderers

/** Idle Wanderers amble about near where they started, slowly. */
export function updateWandererIdle(w: World, kin: Kin): void {
  if (--kin.timer > 0) return;
  kin.timer = rngRange(w.rng, IDLE_MIN * 2, IDLE_MAX * 2);
  if (rngInt(w.rng, 2) !== 0) return;
  const centre = kin.jobNode >= 0 ? kin.jobNode : kin.node;
  const spots: number[] = [];
  bfs(w.graph, centre, WANDERER_RADIUS, (u) => {
    if (nodeHeight(w.graph, w.heights, u) > 0) spots.push(u);
    return true;
  });
  if (spots.length === 0) return;
  const target = spots[rngInt(w.rng, spots.length)]!;
  if (target === kin.node) return;
  kin.state = KIN_MOVING;
  requestPath(w, kin, target, PATH_GOAL, 0);
}

/** Conversion: a Spiritcaller standing close for CONVERT_TICKS brings the Wanderer into her tribe. */
export function updateConversion(w: World, kin: Kin, tick = 0): void {
  let by: Tribe | null = null;
  // Stage 8: which tribe's Spiritcaller is asked first takes turns, tick by tick.
  const n = w.tribes.length;
  for (let k = 0; k < n; k++) {
    const t = w.tribes[(k + tick) % n]!;
    const c = callerOf(w, t);
    if (c && isActive(c) && within(w.graph, c.node, kin.node, CONVERT_RANGE * 10)) {
      by = t;
      break;
    }
  }
  if (!by) {
    kin.convert = 0;
    return;
  }
  if (++kin.convert < CONVERT_TICKS) return;
  convert(w, kin, by);
}

function convert(w: World, kin: Kin, tribe: Tribe): void {
  kin.role = ROLE_KIN;
  kin.tribe = tribe.id;
  kin.convert = 0;
  kin.jobNode = -1;
  kin.jobTree = -1;
  kin.site = -1;
  kin.task = TASK_NONE;
  w.events.push({ type: 'converted', unit: kin.id, tribe: tribe.id, node: kin.node, from: -1, role: ROLE_WANDERER, by: tribe.caller, chant: false });
  // Walk home: to a lodge with room, or else to the village.
  let lodge = null;
  let bestD = 0;
  for (const e of w.entities.list) {
    if (e.kind !== KIND_LODGE || e.dead || e.tribe !== tribe.id || e.occupants >= capacityOf(e)) continue;
    const d = chord2(w.graph.topo, kin.node, e.node);
    if (!lodge || d < bestD) {
      lodge = e;
      bestD = d;
    }
  }
  kin.state = KIN_MOVING;
  if (lodge) {
    kin.job = JOB_HOME;
    kin.site = lodge.id;
    requestPath(w, kin, lodge.door, PATH_GOAL, 0);
  } else {
    kin.job = JOB_NONE;
    requestPath(w, kin, tribe.homeNode, PATH_GOAL, 0);
  }
}

// --- prayer

/** Spots in a ring around the Spirit Circle where praying Kin kneel. */
export function prayerSpots(w: World, tribe: Tribe): number[] {
  return prayerRing(w, tribe.homeNode);
}

/** Pray: the units walk to the Spirit Circle and kneel in a ring around it, until given another order. */
export function orderPray(w: World, player: number, units: unknown): void {
  const kin = ownUnits(w, player, units).filter(isWorker);
  if (kin.length === 0) return;
  const tribe = w.tribes[kin[0]!.tribe]!;
  const spots = prayerSpots(w, tribe);
  if (spots.length === 0) spots.push(tribe.homeNode);
  const taken = new Set<number>();
  for (const e of w.entities.list) {
    if (e.kind === KIND_KIN && e.job === JOB_PRAY && e.tribe === tribe.id && !kin.includes(e)) taken.add(e.jobNode);
  }
  let next = 0;
  for (const unit of kin) {
    let spot = -1;
    while (next < spots.length && spot < 0) {
      const s = spots[next++]!;
      if (!taken.has(s)) spot = s;
    }
    if (spot < 0) spot = spots[(unit.id >>> 0) % spots.length]!;
    taken.add(spot);
    unit.job = JOB_PRAY;
    unit.jobNode = spot;
    unit.jobTree = -1;
    unit.site = -1;
    unit.task = TASK_NONE;
    unit.state = KIN_MOVING;
    requestPath(w, unit, spot, PATH_GOAL, 0);
  }
}

/** A praying Kin reached its spot: kneel. */
export function startPraying(kin: Kin): void {
  kin.state = KIN_PRAYING;
  kin.path = [];
  kin.pathIdx = 0;
}

// --- mana

export function manaIncome(w: World, tribe: Tribe): { kin: number; praying: number; perSecond: number } {
  let kin = 0, praying = 0;
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead || e.tribe !== tribe.id || e.role !== ROLE_KIN) continue;
    if (e.state === KIN_DYING) continue;
    kin++;
    if (e.state === KIN_PRAYING) praying++;
  }
  return { kin, praying, perSecond: MANA_BASE + MANA_PER_KIN * kin + MANA_PER_PRAYER * praying };
}

/** Adds a tick of mana income to every tribe, up to the cap. */
export function updateMana(w: World): void {
  for (const tribe of w.tribes) {
    const { perSecond } = manaIncome(w, tribe);
    tribe.manaAcc += perSecond;
    const gain = idiv(tribe.manaAcc, SECOND);
    tribe.manaAcc -= gain * SECOND;
    tribe.mana = Math.min(MANA_CAP, tribe.mana + gain);
    if (tribe.mana >= MANA_CAP) tribe.manaAcc = 0;
  }
}

/** How many casts of a spell the tribe's mana covers right now, up to its stored-charge limit. */
export function chargesOf(tribe: Tribe, spell: number): number {
  const cost = SPELL_COST[spell] ?? 0;
  if (cost <= 0) return 0;
  return Math.min(SPELL_MAX_CHARGES[spell]!, idiv(tribe.mana, cost));
}

// --- casting

function nodeAt(w: World, face: unknown, i: unknown, j: unknown): number {
  const n = w.graph.n;
  const ok = (v: unknown): v is number => typeof v === 'number' && (v | 0) === v;
  if (!ok(face) || !ok(i) || !ok(j) || face < 0 || face > 5 || i < 0 || j < 0 || i >= n || j >= n) return -1;
  return w.graph.topo.uniqueOf[(face * n + j) * n + i]!;
}

/** CastSpell: the player's Spiritcaller walks into range of the target, then casts. */
export function orderCast(w: World, player: number, spell: unknown, face: unknown, i: unknown, j: unknown): void {
  const s = SPELL_IDS.indexOf(spell as (typeof SPELL_IDS)[number]);
  if (s <= 0) return;
  const target = nodeAt(w, face, i, j);
  if (target < 0) return;
  const tribe = w.tribes.find((t) => t.player === player);
  if (!tribe) return;
  const caller = callerOf(w, tribe);
  if (!caller || !isActive(caller)) return;
  caller.spell = s;
  caller.spellNode = target;
  caller.castTimer = -1;
  caller.job = JOB_MOVE;
  caller.jobNode = -1;
  caller.state = KIN_IDLE;
  caller.timer = 0;
  caller.path = [];
  caller.pathIdx = 0;
}

function inRange(w: World, kin: Kin): boolean {
  return within(w.graph, kin.node, kin.spellNode, SPELL_RANGE[kin.spell]! * 10);
}

/**
 * The Spiritcaller's casting: walk into range, cast, release on the release
 * tick. Returns true if it handled her this tick.
 */
export function updateCaster(w: World, kin: Kin): boolean {
  if (kin.spell === SPELL_NONE) return false;
  if (kin.state === KIN_CASTING) {
    kin.castTimer++;
    if (kin.castTimer === CAST_RELEASE_TICK) release(w, kin);
    if (kin.castTimer >= CAST_TICKS) {
      kin.spell = SPELL_NONE;
      kin.castTimer = -1;
      kin.state = KIN_IDLE;
      kin.job = JOB_NONE;
      kin.timer = IDLE_MAX;
    }
    return true;
  }
  if (kin.state === KIN_WADING) return false;
  if (inRange(w, kin)) {
    kin.state = KIN_CASTING;
    kin.castTimer = 0;
    kin.path = [];
    kin.pathIdx = 0;
    kin.pathPending = 0;
    w.events.push({ type: 'castStart', unit: kin.id, spell: kin.spell, node: kin.spellNode });
    return true;
  }
  if (kin.state !== KIN_MOVING) {
    kin.state = KIN_MOVING;
    requestPath(w, kin, kin.spellNode, PATH_GOAL, 0);
  }
  return false;
}

/** Her walk ended without getting in range (the target can't be reached): give up. */
export function casterArrived(w: World, kin: Kin): boolean {
  if (kin.spell === SPELL_NONE) return false;
  if (inRange(w, kin)) return true; // casts next tick
  w.events.push({ type: 'fizzle', unit: kin.id, node: kin.node });
  kin.spell = SPELL_NONE;
  kin.state = KIN_IDLE;
  kin.job = JOB_NONE;
  kin.timer = IDLE_MAX;
  return true;
}

function release(w: World, kin: Kin): void {
  const tribe = w.tribes[kin.tribe]!;
  const cost = SPELL_COST[kin.spell]!;
  if (tribe.mana < cost) {
    w.events.push({ type: 'fizzle', unit: kin.id, node: kin.node });
    return;
  }
  tribe.mana -= cost;
  const fx: SpellEffect = { spell: kin.spell, tribe: tribe.id, node: kin.spellNode, timer: 0, nodes: [], order: [] };
  if (kin.spell === SPELL_BOLT) fx.timer = BOLT_FLIGHT_TICKS;
  else bridgeStrip(w, kin, fx);
  w.effects.push(fx);
  w.events.push({ type: 'spellRelease', unit: kin.id, spell: kin.spell, node: kin.spellNode, from: kin.node });
}

// --- Spirit Bolt

/**
 * The bolt lands on `node`: damage and throw every unit within BOLT_RADIUS,
 * the caster's own tribe included while FRIENDLY_FIRE is on.
 */
export function boltImpact(w: World, node: number, tribe = -1): void {
  w.events.push({ type: 'boltHit', node });
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead || e.state === KIN_HOME || e.state === KIN_TOWER || e.state === KIN_DYING || e.state === KIN_DEAD) continue;
    if (!FRIENDLY_FIRE && tribe >= 0 && e.tribe === tribe) continue;
    if (!within(w.graph, e.node, node, 35)) continue; // quick reject
    const [ox, oy] = offsetTo(w, e, node);
    const dx = -ox, dy = -oy; // from the impact to the unit
    const d = isqrt(dx * dx + dy * dy);
    if (d > BOLT_RADIUS) continue;
    const dmg = BOLT_DAMAGE - idiv((BOLT_DAMAGE >> 1) * d, BOLT_RADIUS);
    const dist = BOLT_THROW_MAX - idiv((BOLT_THROW_MAX - BOLT_THROW_MIN) * d, BOLT_RADIUS);
    // Straight under the blast: thrown along the face's +x.
    const tx = d > 0 ? idiv(dx * dist, d) : dist;
    const ty = d > 0 ? idiv(dy * dist, d) : 0;
    damage(w, e, dmg, -1, tribe);
    if (e.state !== KIN_DYING) throwUnit(e, tx, ty);
  }
}

// --- Land Bridge

/**
 * The strip a Land Bridge raises: two cells wide, from the shore nearest the
 * Spiritcaller toward the target, up to the target.
 */
function bridgeStrip(w: World, kin: Kin, fx: SpellEffect): void {
  const n = w.graph.n;
  const [tx, ty] = offsetTo(w, kin, kin.spellNode);
  const len = isqrt(tx * tx + ty * ty);
  if (len === 0) return;
  // Samples every half step along the line, each with two points half a step to either side.
  const half = FX_ONE >> 1;
  const count = idiv(len, half) + 1;
  const px = idiv(-ty * half, len), py = idiv(tx * half, len);
  const centre: number[] = [];
  const pairs: number[][] = [];
  for (let k = 0; k < count; k++) {
    const s = Math.min(len, k * half);
    const x = kin.x + idiv(tx * s, len), y = kin.y + idiv(ty * s, len);
    const at = (ox: number, oy: number) => {
      const [f, fx2, fy2] = foldPosition(n, kin.face, x + ox, y + oy);
      return nearestNode(w.graph, f, fx2, fy2);
    };
    centre.push(at(0, 0));
    pairs.push([at(px, py), at(-px, -py)]);
  }
  // Start at the shore: a step before the first sample in the water.
  let start = 0;
  for (let k = 0; k < count; k++) {
    if (nodeHeight(w.graph, w.heights, centre[k]!) <= 0) {
      start = Math.max(0, k - 2);
      break;
    }
  }
  const seen = new Map<number, number>();
  for (let k = start; k < count; k++) {
    for (const u of pairs[k]!) if (!seen.has(u)) seen.set(u, k - start);
  }
  for (const [u, o] of seen) {
    fx.nodes.push(u);
    fx.order.push(o);
  }
}

/** Nodes under a tribe's buildings. */
function ownFootprints(w: World, tribe: number): Set<number> {
  const out = new Set<number>();
  for (const e of w.entities.list) {
    if (e.kind === KIND_LODGE && !e.dead && e.tribe === tribe) for (const u of footprintOf(w, e)) out.add(u);
  }
  return out;
}

/** One tick of a rising bridge. Returns true when it has finished. */
function bridgeTick(w: World, fx: SpellEffect): boolean {
  fx.timer++;
  let last = 0;
  for (const o of fx.order) if (o > last) last = o;
  const front = idiv(fx.timer * (last + 1), BRIDGE_ROLL_TICKS);
  const topo = w.graph.topo;
  // Friendly fire off: the bridge would leave the caster's own buildings alone.
  const spare = FRIENDLY_FIRE ? null : ownFootprints(w, fx.tribe);
  let rising = false;
  for (let k = 0; k < fx.nodes.length; k++) {
    if (fx.order[k]! > front) {
      rising = true;
      continue;
    }
    const u = fx.nodes[k]!;
    if (w.locked[u] || spare?.has(u)) continue;
    const hu = nodeHeight(w.graph, w.heights, u);
    if (hu >= BRIDGE_HEIGHT) continue;
    const next = Math.min(BRIDGE_HEIGHT, hu + BRIDGE_RISE);
    if (hu <= 0 && next > 0) w.events.push({ type: 'splash', node: u });
    for (let a = topo.aliasStart[u]!; a < topo.aliasStart[u + 1]!; a++) {
      const g = topo.aliasList[a]!;
      w.heights[g] = next;
      w.lastChanged.push(g);
    }
    if (next < BRIDGE_HEIGHT) rising = true;
  }
  return !rising || fx.timer >= BRIDGE_MAX_TICKS;
}

/** Advances spells under way: bolts in flight, bridges rising. */
export function updateEffects(w: World): void {
  let k = 0;
  for (const fx of w.effects) {
    let done: boolean;
    if (fx.spell === SPELL_BOLT) {
      done = --fx.timer <= 0;
      if (done) boltImpact(w, fx.node, fx.tribe);
    } else {
      done = bridgeTick(w, fx);
      if (done) w.events.push({ type: 'bridgeDone', node: fx.node });
    }
    if (!done) w.effects[k++] = fx;
  }
  w.effects.length = k;
}

/**
 * A defeated tribe's Spiritcaller fades away: she dies (if she isn't already
 * dead) and never respawns.
 */
export function fadeCaller(w: World, tribe: Tribe): void {
  const c = callerOf(w, tribe);
  if (!c) return;
  if (isActive(c) || c.state === KIN_THROWN) die(w, c);
}

/** Remaining Wanderers (for the debug HUD and tests). */
export function wandererCount(w: World): number {
  let n = 0;
  for (const e of w.entities.list) if (e.kind === KIND_KIN && !e.dead && e.role === ROLE_WANDERER) n++;
  return n;
}

