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
  type Kin, KIND_KIN, KIND_LODGE, ROLE_CALLER, ROLE_KIN, ROLE_SPEAR, ROLE_WANDERER, nearestNode, removeEntity, placeAtNode,
} from './entities';
import {
  type Tribe, type World, IDLE_MAX, IDLE_MIN, JOB_HOME, JOB_MOVE, JOB_NONE, JOB_PRAY, KIN_CASTING, KIN_DEAD, KIN_DYING,
  KIN_DANCING, KIN_IDLE, KIN_MOVING, KIN_PRAYING, KIN_THROWN, KIN_TOWER, KIN_WADING, TASK_NONE, ownUnits, requestPath, resume, spawnKinAt,
  stepsChord2, within, KIN_ABOARD, KIN_DRINKING, JOB_DRINK,
} from './kin';
import { intoWater, leaveVehicle } from './vehicles';
import { DRINK_CHANCE, DRINK_RANGE, DRINK_TICKS, FALL_DAMAGE } from './units';
import { MAX_NEIGHBOURS } from './graph';
import { capacityOf } from './lodges';
import { UNIT_HP } from './units';
import { onHurt } from './combat';
import { CAMPFIRE_MANA_PER_DANCER } from './buildings';
import * as SP from './spells';
import { SPELLS, SPELL_NAMES, SPELL_NONE, WARD_DAMAGE_PERCENT } from './spells';
import { queueEffect, spellUnlocked } from './spellbook';
import { explored, groundHeight, rangeBonus } from './fog';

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

/** Stage 12: the spare-mana reserve's cap (hundredths): see RESERVE_CAP in spells.ts. */
export const RESERVE_MAX = SP.RESERVE_CAP * 100;
/** Income per second: a base, plus some for every Kin, plus more for every Kin or warrior (stage 9c) praying (and, stage 9b, dancing: CAMPFIRE_MANA_PER_DANCER). */
export const MANA_BASE = 50;
export const MANA_PER_KIN = 10;
export const MANA_PER_PRAYER = 30;
/** Spare mana (the reserve) a new tribe starts with. */
export const MANA_START = 0;

// --- casting (stage 9: every spell number is in spells.ts)

export { SPELL_NONE, SPELL_BOLT, SPELL_BRIDGE, BOLT_FLIGHT_TICKS, BRIDGE_HEIGHT, BRIDGE_ROLL_TICKS, BRIDGE_RISE, BRIDGE_MAX_TICKS } from './spells';
/** Spell ids as commands name them, by SPELL_*. */
export const SPELL_IDS: readonly string[] = SPELL_NAMES;
/** Charge cost (hundredths of mana for one charge), range (cells) and most stored charges of each spell, by SPELL_*. */
export const SPELL_COST: readonly number[] = SPELLS.map((sp) => sp.cost * 100);
export const SPELL_RANGE: readonly number[] = SPELLS.map((sp) => sp.range);
export const SPELL_MAX_CHARGES: readonly number[] = SPELLS.map((sp) => sp.charges);
/** The cast animation: 8 frames of this many ticks; the spell is released on the 4th frame. */
export const CAST_FRAMES = 8;
export const CAST_FRAME_TICKS = 2;
export const CAST_RELEASE_FRAME = 3;
export const CAST_RELEASE_TICK = CAST_RELEASE_FRAME * CAST_FRAME_TICKS;
export const CAST_TICKS = CAST_FRAMES * CAST_FRAME_TICKS;

// --- Spirit Bolt (the numbers in spells.ts, in 16.16 grid steps here)

/** Blast radius (grid steps, 16.16) and the damage at its centre (half that at the edge). */
export const BOLT_RADIUS: Fx = SP.BOLT_RADIUS * FX_ONE;
export const BOLT_DAMAGE = SP.BOLT_DAMAGE;
/**
 * Spells hurt every unit, the caster's own tribe included (stage 7: Elliott's
 * choice, "part of the chaos"); stage 9: every spell, but never the
 * Spiritcaller who cast it.
 */
export const FRIENDLY_FIRE = true;
/** Units are thrown this far: the most at the centre, the least at the edge (16.16 steps). */
export const BOLT_THROW_MAX: Fx = SP.BOLT_THROW_MAX * FX_ONE;
export const BOLT_THROW_MIN: Fx = SP.BOLT_THROW_MIN * FX_ONE;
/** Ticks a thrown unit is in the air. */
export const THROW_TICKS = 6;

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

export type { SpellEffect } from './spellbook';
export { boltImpact, updateEffects } from './spellbook';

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

/**
 * Whether a unit is up and about (not dying, dead or flying through the air).
 * Stage 11b: nor aboard a canoe or balloon (it can't act, be ordered or be
 * targeted on its own; outcome.ts still counts it as alive).
 */
export function isActive(e: Kin): boolean {
  return !e.dead && e.state !== KIN_DYING && e.state !== KIN_DEAD && e.state !== KIN_THROWN && e.state !== KIN_ABOARD;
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
  kin.panic = 0;
  kin.stun = 0;
  kin.sink = 0;
  kin.ward = 0;
  if (kin.role === ROLE_CALLER) kin.convert = RESPAWN_TICKS;
  // (Stage 12: one entranced by a Trance Song dies as one of its own tribe.)
  const tribe = kin.song > 0 ? kin.songTribe : kin.tribe;
  w.events.push({ type: 'death', unit: kin.id, role: kin.role, node: kin.node, tribe, killer: kin.hitBy });
}

/**
 * Damages a unit at once; at 0 health it dies (once it lands, if it is in
 * the air). Units inside a Lookout Tower can't be hurt. A Truthsinger hit
 * directly (`direct`; stage 9: not by splash) stops chanting, a Shade stops
 * sabotaging (combat.onHurt).
 */
export function applyDamage(w: World, kin: Kin, amount: number, by = -1, byTribe = -1, direct = true): void {
  if (!isActive(kin) && kin.state !== KIN_THROWN) return;
  if (kin.state === KIN_TOWER) return;
  // Already at 0 HP: it has died once and must not be counted twice.
  if (kin.hp <= 0 && kin.state !== KIN_THROWN) return;
  if (byTribe < 0 && by >= 0) {
    const src = w.entities.byId.get(by);
    if (src && src.kind === KIND_KIN) byTribe = src.tribe;
  }
  // Stage 9: a Spirit Ward cuts it (stage 12: to WARD_DAMAGE_PERCENT; rounding up, so a blow never does nothing).
  if (kin.ward > 0) amount = idiv(amount * WARD_DAMAGE_PERCENT + 99, 100);
  kin.hitBy = byTribe;
  kin.hp = Math.max(0, kin.hp - amount);
  kin.hurtTick = w.tick;
  w.events.push({ type: 'hit', unit: kin.id, damage: amount, by });
  if (kin.hp <= 0 && kin.state !== KIN_THROWN) die(w, kin);
  else if (kin.hp > 0) onHurt(w, kin, direct, by);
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
  // Stage 12: a long fall hurts; deep water drowns (the water rule, vehicles.ts).
  const [f0, x0, y0] = foldPosition(w.graph.n, kin.throwFace, kin.throwX0, kin.throwY0);
  const from = nodeHeight(w.graph, w.heights, nearestNode(w.graph, f0, x0, y0));
  const to = nodeHeight(w.graph, w.heights, kin.node);
  if (from - Math.max(0, to) >= SP.THROW_FALL_HEIGHT) {
    w.events.push({ type: 'fell', unit: kin.id, node: kin.node, damage: FALL_DAMAGE });
    applyDamage(w, kin, FALL_DAMAGE, -1, kin.hitBy, false);
    if (kin.hp <= 0) return;
  }
  if (to <= 0) {
    intoWater(w, kin, kin.hitBy);
    if (kin.drown > 0) return;
  }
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

/**
 * Idle Wanderers amble about near where they started, slowly. Stage 11b: a
 * group whose home is within DRINK_RANGE cells of water sometimes goes to drink.
 */
export function updateWandererIdle(w: World, kin: Kin): void {
  // (A drink cut short, by a throw, a panic or wading: back to its group home.)
  if (kin.post >= 0) {
    kin.jobNode = kin.post;
    kin.post = -1;
    if (kin.job === JOB_DRINK) kin.job = JOB_NONE;
  }
  if (--kin.timer > 0) return;
  kin.timer = rngRange(w.rng, IDLE_MIN * 2, IDLE_MAX * 2);
  if (rngInt(w.rng, 2) !== 0) return;
  const centre = kin.jobNode >= 0 ? kin.jobNode : kin.node;
  // Stage 11b: 1 in DRINK_CHANCE wander steps (only for a group living near water) go to drink.
  if (kin.jobNode >= 0 && nearWater(w, centre) && rngInt(w.rng, DRINK_CHANCE) === 0) {
    const spot = drinkSpot(w, centre, kin.node);
    if (spot >= 0) {
      kin.job = JOB_DRINK;
      kin.post = centre;
      kin.site = spot;
      kin.state = KIN_MOVING;
      requestPath(w, kin, spot, PATH_GOAL, 0);
      return;
    }
  }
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

// --- Stage 11b: Wanderers drink

function isWater(w: World, u: number): boolean {
  return nodeHeight(w.graph, w.heights, u) <= 0;
}

/** Whether any water lies within DRINK_RANGE cells of `centre`. */
export function nearWater(w: World, centre: number): boolean {
  const r2 = stepsChord2(w.graph, DRINK_RANGE * 10);
  let found = false;
  bfs(w.graph, centre, DRINK_RANGE + 3, (u) => {
    if (found || chord2(w.graph.topo, centre, u) > r2) return false;
    if (isWater(w, u)) found = true;
    return !found;
  });
  return found;
}

/** The first water neighbour of land node `u` (lowest neighbour slot), or -1. */
export function waterBeside(w: World, u: number): number {
  const base = u * MAX_NEIGHBOURS;
  for (let k = 0; k < w.graph.count[u]!; k++) {
    const v = w.graph.nbr[base + k]!;
    if (isWater(w, v)) return v;
  }
  return -1;
}

/**
 * The land node beside water within DRINK_RANGE cells of a group's home
 * nearest `from` (ties: the lowest id), outside buildings, or -1.
 */
export function drinkSpot(w: World, centre: number, from: number): number {
  const topo = w.graph.topo;
  const r2 = stepsChord2(w.graph, DRINK_RANGE * 10);
  let best = -1, bestD = 0;
  bfs(w.graph, centre, DRINK_RANGE + 3, (u) => {
    if (chord2(topo, centre, u) > r2) return false;
    if (isWater(w, u) || w.blocked[u] || waterBeside(w, u) < 0) return true;
    const d = chord2(topo, from, u);
    if (best < 0 || d < bestD || (d === bestD && u < best)) { best = u; bestD = d; }
    return true;
  });
  return best;
}

/** A Wanderer at the end of its walk to the water: it drinks if it got there. Returns true (it handled the arrival). */
export function drinkArrived(w: World, kin: Kin): boolean {
  const spot = kin.site;
  const home = kin.post >= 0 ? kin.post : kin.jobNode;
  kin.site = -1;
  kin.path = [];
  kin.pathIdx = 0;
  const there = spot >= 0 && within(w.graph, kin.node, spot, 15);
  const here = there ? waterBeside(w, kin.node) : -1;
  const wet = here >= 0 ? here : there ? waterBeside(w, spot) : -1;
  if (wet < 0) {
    // Couldn't get there: back to ambling round home.
    kin.job = JOB_NONE;
    kin.state = KIN_IDLE;
    kin.jobNode = home;
    kin.post = -1;
    kin.timer = IDLE_MIN;
    return true;
  }
  kin.state = KIN_DRINKING;
  kin.timer = DRINK_TICKS;
  kin.post = home;
  kin.jobNode = wet;
  w.events.push({ type: 'drinkStart', unit: kin.id, node: kin.node, water: wet });
  return true;
}

/** A drinking Wanderer's tick: once the drink is over, back to wandering round its group home. */
export function updateDrinking(_w: World, kin: Kin): void {
  if (--kin.timer > 0) return;
  kin.state = KIN_IDLE;
  kin.job = JOB_NONE;
  kin.jobNode = kin.post;
  kin.post = -1;
  kin.timer = IDLE_MIN * 2;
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

/** A Wanderer joins `tribe` (a Spiritcaller's conversion, or stage 12's Call of Kin) and walks home. */
export function convertWanderer(w: World, kin: Kin, tribe: Tribe): void {
  convert(w, kin, tribe);
}

function convert(w: World, kin: Kin, tribe: Tribe): void {
  kin.role = ROLE_KIN;
  kin.tribe = tribe.id;
  kin.convert = 0;
  // (Stage 11b: a drink is over; `post` kept its group home.)
  kin.post = -1;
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

/**
 * Whether a unit can be sent to pray: a Kin, or (stage 9c) a warrior
 * (Spearbearer, Emberthrower, Truthsinger or Shade). Not the Spiritcaller.
 */
export function canPray(e: Kin): boolean {
  return e.role === ROLE_KIN || e.role >= ROLE_SPEAR;
}

/**
 * Pray: the units walk to the Spirit Circle and kneel in a ring around it,
 * until given another order. Stage 9c: warriors too; they drop their fight,
 * guard post and queued orders, and kneel in the same KIN_PRAYING state.
 */
export function orderPray(w: World, player: number, units: unknown): void {
  const kin = ownUnits(w, player, units).filter(canPray);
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
    if (unit.role !== ROLE_KIN) {
      // A warrior leaves its fight, guard post and queued orders.
      unit.orders = [];
      unit.target = -1;
      unit.amove = -1;
      unit.post = -1;
      unit.guard = 0;
      unit.speedCap = 0;
      unit.atkTimer = 0;
      unit.backed = 0;
    }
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

export function manaIncome(w: World, tribe: Tribe): { kin: number; praying: number; dancing: number; perSecond: number } {
  let kin = 0, praying = 0, dancing = 0;
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead || e.tribe !== tribe.id) continue;
    // Stage 9c: a praying or dancing warrior counts as a praying or dancing follower (but not as a Kin).
    if (e.role !== ROLE_KIN) {
      if (e.role >= ROLE_SPEAR && e.state === KIN_PRAYING) praying++;
      else if (e.role >= ROLE_SPEAR && e.state === KIN_DANCING) dancing++;
      continue;
    }
    if (e.state === KIN_DYING) continue;
    kin++;
    if (e.state === KIN_PRAYING) praying++;
    else if (e.state === KIN_DANCING) dancing++;
  }
  return {
    kin, praying, dancing,
    perSecond: MANA_BASE + MANA_PER_KIN * kin + MANA_PER_PRAYER * praying + CAMPFIRE_MANA_PER_DANCER * dancing,
  };
}

/**
 * Stage 12: a tick of mana income for every tribe, shared between its
 * charging spells (chargeTick).
 */
export function updateMana(w: World): void {
  for (const tribe of w.tribes) {
    const { perSecond } = manaIncome(w, tribe);
    tribe.manaAcc += perSecond;
    const gain = idiv(tribe.manaAcc, SECOND);
    tribe.manaAcc -= gain * SECOND;
    chargeTick(w, tribe, gain);
  }
}

/** The spells a tribe is charging that aren't full (in SPELL_* order). */
export function drawingSpells(tribe: Tribe): number[] {
  const out: number[] = [];
  for (let sp = 1; sp < SPELLS.length; sp++) {
    if (tribe.charging[sp] && tribe.charges[sp]! < SPELL_MAX_CHARGES[sp]! && spellUnlocked(tribe, sp)) out.push(sp);
  }
  return out;
}

/**
 * Stage 12: shares `gain` (hundredths) between the spells charging and not
 * yet full, in equal integer shares; what doesn't divide is carried to the
 * next tick (shareRem), so nothing is lost and every machine splits alike.
 * While anything charges, the reserve flows in too, RESERVE_DRAIN times the
 * income on top of it (so it drains at double rate). With nothing to charge,
 * the income (and the carry) goes to the reserve, up to its cap. A spell
 * that fills stops drawing; what it got past its last charge goes to the
 * reserve, and so on to the others.
 */
export function chargeTick(w: World | null, tribe: Tribe, gain: number): void {
  const open = drawingSpells(tribe);
  if (open.length === 0) {
    tribe.reserve = Math.min(RESERVE_MAX, tribe.reserve + gain + tribe.shareRem);
    tribe.shareRem = 0;
    return;
  }
  const draw = Math.min(tribe.reserve, gain * SP.RESERVE_DRAIN);
  tribe.reserve -= draw;
  const pot = gain + draw + tribe.shareRem;
  const each = idiv(pot, open.length);
  tribe.shareRem = pot - each * open.length;
  for (const sp of open) {
    const cost = SPELL_COST[sp]!;
    tribe.progress[sp]! += each;
    while (tribe.progress[sp]! >= cost && tribe.charges[sp]! < SPELL_MAX_CHARGES[sp]!) {
      tribe.progress[sp]! -= cost;
      tribe.charges[sp]!++;
      w?.events.push({ type: 'charged', tribe: tribe.id, spell: sp, charges: tribe.charges[sp]! });
    }
    if (tribe.charges[sp]! >= SPELL_MAX_CHARGES[sp]!) {
      // Full: the rest goes to the reserve.
      tribe.reserve = Math.min(RESERVE_MAX, tribe.reserve + tribe.progress[sp]!);
      tribe.progress[sp] = 0;
    }
  }
}

/** Stored charges of a spell (stage 12: casting spends one). */
export function chargesOf(tribe: Tribe, spell: number): number {
  return tribe.charges[spell] ?? 0;
}

/** Stage 12: SetCharging: the player's tribe starts (`on`) or stops charging a spell. */
export function orderSetCharging(w: World, player: number, spell: unknown, on: unknown): void {
  const s = typeof spell === 'string' ? SPELL_IDS.indexOf(spell) : -1;
  if (s <= 0 || typeof on !== 'boolean') return;
  const tribe = w.tribes.find((t) => t.player === player);
  if (!tribe || !spellUnlocked(tribe, s)) return;
  tribe.charging[s] = on ? 1 : 0;
}

/** Fills every spell's charges (or those listed): for tests and the debug pages, never the game. */
export function fillCharges(tribe: Tribe, spells: readonly number[] = SPELLS.map((_, k) => k).slice(1)): void {
  for (const sp of spells) {
    tribe.charges[sp] = SPELL_MAX_CHARGES[sp]!;
    tribe.progress[sp] = 0;
  }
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
  const s = typeof spell === 'string' ? SPELL_IDS.indexOf(spell) : -1;
  if (s <= 0) return;
  const target = nodeAt(w, face, i, j);
  if (target < 0) return;
  const tribe = w.tribes.find((t) => t.player === player);
  if (!tribe || !spellUnlocked(tribe, s)) return;
  // Stage 12: only with a charge stored.
  if (chargesOf(tribe, s) < 1) return;
  // Stage 10: only on ground the tribe has explored.
  if (!explored(w, tribe.id, target)) return;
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

/**
 * Stage 10: a spell's range (cells) cast from node `from` at node `to`: its
 * range plus the high-ground bonus of the spot she casts from (rangeBonus).
 */
export function castRange(w: World, spell: number, from: number, to: number): number {
  return (SPELL_RANGE[spell] ?? 0) + rangeBonus(groundHeight(w, from), groundHeight(w, to));
}

function inRange(w: World, kin: Kin): boolean {
  return within(w.graph, kin.node, kin.spellNode, castRange(w, kin.spell, kin.node, kin.spellNode) * 10);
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
  // Stage 12: casting spends a stored charge (none left: it fizzles).
  if (chargesOf(tribe, kin.spell) < 1 || !spellUnlocked(tribe, kin.spell)) {
    w.events.push({ type: 'fizzle', unit: kin.id, node: kin.node });
    return;
  }
  tribe.charges[kin.spell]!--;
  queueEffect(w, kin, kin.spell);
  w.events.push({ type: 'spellRelease', unit: kin.id, spell: kin.spell, node: kin.spellNode, from: kin.node, tribe: tribe.id });
}

/**
 * A defeated tribe's Spiritcaller fades away: she dies (if she isn't already
 * dead) and never respawns.
 */
export function fadeCaller(w: World, tribe: Tribe): void {
  const c = callerOf(w, tribe);
  if (!c) return;
  // (Stage 11b: one aboard a vehicle steps off it first.)
  if (c.state === KIN_ABOARD) leaveVehicle(w, c);
  if (isActive(c) || c.state === KIN_THROWN) die(w, c);
}

/** Remaining Wanderers (for the debug HUD and tests). */
export function wandererCount(w: World): number {
  let n = 0;
  for (const e of w.entities.list) if (e.kind === KIND_KIN && !e.dead && e.role === ROLE_WANDERER) n++;
  return n;
}

