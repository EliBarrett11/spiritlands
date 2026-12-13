// Stage 9: what the spells do. The numbers are in spells.ts; casting (walking
// into range, the cast, paying at the release) is in spirit.ts.
//
// A released spell becomes a SpellEffect (part of the sim state). The effects
// released during a tick are added after the unit update in cast order (by
// tick, then tribe, taking turns tick by tick as stage 8 does), and each tick
// updateEffects plays them in that order, so two spells changing the same
// ground in one tick always apply the same way round.
//
// Every spell hurts anyone in its area, own tribe included (FRIENDLY_FIRE),
// except the Spiritcaller who cast it. Terrain changes go through setHeight,
// which writes every alias of a point and reports it in lastChanged exactly
// as sculpting does, so the usual terrain rules wreck buildings on moved
// ground and move or drown units. Every cast, every unit a spell kills and
// every building it wrecks is an event (spellRelease, spellKill, spellWreck).
//
// All maths is integer, and every random choice comes from the match RNG.

import { FX_ONE, idiv, isqrt } from './fixed';
import { rngInt, rngRange } from './rng';
import { bfs } from './graph';
import { chord2 } from './topology';
import { HEIGHT_MAX, HEIGHT_MIN } from './planet';
import { PATH_GOAL, nodeHeight } from './pathfind';
import {
  type Kin, type Lodge, KIND_KIN, KIND_LODGE, KIND_TREE, ROLE_CALLER, ROLE_KIN, ROLE_RAPTOR, ROLE_SHADE, ROLE_SPEAR, ROLE_WANDERER,
  isRaptor, kinOf, nearestNode, removeEntity,
} from './entities';
import {
  type Tribe, type World, JOB_MOVE, JOB_NONE, KIN_CASTING, KIN_CHANTING, KIN_DEAD, KIN_DYING, KIN_FIGHTING, KIN_HOME, KIN_IDLE,
  KIN_MOVING, KIN_SABOTAGE, KIN_SPEED, KIN_THROWN, KIN_TOWER, KIN_WADING, TASK_NONE, exitLodge, repathAcross, requestPath, resume, spawnKinAt,
  stepsChord2, walkUnit,
} from './kin';
import { footprintOf, removeSite, wreckLodge, WRECK_TICKS } from './lodges';
import { igniteTree } from './trees';
import { damageBuilding, igniteLodge, seen } from './combat';
import { BUILDING_TYPES } from './buildings';
import {
  BOLT_DAMAGE, BOLT_FLIGHT_TICKS, BOLT_RADIUS, BOLT_THROW_MAX, BOLT_THROW_MIN, BRIDGE_HEIGHT, BRIDGE_MAX_TICKS, BRIDGE_RISE,
  BRIDGE_ROLL_TICKS, GROUND_LAVA, GROUND_MIRE, GROUND_PLAIN, GROUND_ROCK, LAVA_BURN_PERCENT, LAVA_BURN_TICKS, LAVA_CHANNELS,
  LAVA_MAX_STEPS, LAVA_STEP_TICKS, LAVA_TICKS, LEVEL_RADIUS, LEVEL_TICKS, MIRE_RADIUS, MIRE_SINK_TICKS, MIRE_TICKS,
  MOUNTAIN_PEAK, MOUNTAIN_RADIUS, MOUNTAIN_RISE_TICKS, PANIC_TICKS, SHAKE_CRACK_PERCENT, SHAKE_DROP_MAX, SHAKE_DROP_MIN,
  SHAKE_KNOCK_TICKS, SHAKE_PLATES, SHAKE_RADIUS, SHAKE_TICKS, SKY_BURN_DAMAGE, SKY_BURN_TICKS, SKY_DAMAGE, SKY_DELAY_TICKS,
  SKY_DIRECT_TENTHS, SKY_SPLASH, SKY_SPLASH_TENTHS, SPELLS, SPELL_BOLT, SPELL_BRIDGE, SPELL_LEVEL, SPELL_MIRE, SPELL_MOUNTAIN,
  SPELL_SHAKE, SPELL_SKY, SPELL_SWARM, SPELL_WARD, SPELL_WHIRL, SWARM_DAMAGE, SWARM_ESCAPE, SWARM_RADIUS, SWARM_TICKS,
  WARD_RADIUS, WARD_TICKS, WHIRL_DAMAGE, WHIRL_REACH_TENTHS, WHIRL_STEP_TICKS, WHIRL_THROW_MAX, WHIRL_THROW_MIN,
  WHIRL_TICKS, WHIRL_WANDER, BOLT_BUILDING_DAMAGE, BOLT_BURN_DAMAGE, BOLT_BURN_TICKS, CALL_RADIUS, EMBER_BURN_DAMAGE,
  EMBER_BURN_TICKS, EMBER_DAMAGE, EMBER_HIT_CELLS, EMBER_RADIUS, EMBER_STONES, EMBER_TICKS, FISSURE_BURN_CELLS, FISSURE_BURN_DAMAGE,
  FISSURE_BURN_TICKS, FISSURE_DAMAGE, FISSURE_DROP, FISSURE_LENGTH, FISSURE_MAX, FISSURE_MIN, FISSURE_TICKS, HEIGHT_STEP, HUNGER_DEPTH,
  HUNGER_RADIUS, HUNGER_TICKS, RAPTOR_DAMAGE, RAPTOR_DIVE_TENTHS, RAPTOR_DIVE_TICKS, RAPTOR_HUNT_CELLS, RAPTOR_SPEED, RAPTOR_TICKS,
  SPELL_CALL, SPELL_EMBER, SPELL_HUNGER, SPELL_RAPTOR, SPELL_TRANCE, SPELL_VEIL, TRANCE_RADIUS, TRANCE_TICKS, VEIL_RADIUS, VEIL_TICKS,
} from './spells';
// (A cycle with spirit.ts, as with combat.ts: only functions are shared, used at run time.)
import { FRIENDLY_FIRE, applyDamage, convertWanderer, isActive, offsetTo, throwUnit } from './spirit';
import { foldPosition } from './spirit';
import { type Vehicle, KIND_CANOE, vehiclesOf } from './entities';
import { damageVehicle, wreckVehicle, wrecked } from './vehicles';
import { KIN_ABOARD } from './kin';
import { intoWater } from './vehicles';

/** A spell under way. Part of the sim state (the checksum covers every field). */
export interface SpellEffect {
  spell: number;
  tribe: number;
  /** The Spiritcaller who cast it (she is immune to it). */
  caster: number;
  /** Target node. */
  node: number;
  /** Bolt and Sky Spear: ticks until impact. Every other spell: ticks since it started. */
  timer: number;
  /** The points it works on (the bridge's strip, the area, the whirlwind's path...). */
  nodes: number[];
  /** A number per point (the bridge's place along it, how far each point rises or drops). */
  order: number[];
  /** Anything else (Level Ground's height; Fire Mountain's lava channels). */
  data: number[];
}

// ---------------------------------------------------------------------------
// Which spells a tribe may use

/** Kin and warriors (not the Spiritcaller, Wanderers or a Night Raptor) alive in a tribe. */
export function followersOf(w: World, tribe: number): number {
  let n = 0;
  for (const e of kinOf(w.entities)) {
    if (e.dead || e.tribe !== tribe || e.hp <= 0) continue;
    if (e.role === ROLE_KIN || (e.role >= ROLE_SPEAR && e.role <= ROLE_SHADE)) n++;
  }
  return n;
}

/**
 * Whether a tribe may charge and cast a spell. The one place that decides.
 * Stage 12: every spell, from the first tick (no tiers); later, Ancestor
 * Totems may lock spells here.
 */
export function spellUnlocked(_tribe: Tribe, spell: number): boolean {
  return spell > 0 && spell < SPELLS.length;
}

// ---------------------------------------------------------------------------
// Helpers

function r2Of(w: World, cells: number): number {
  return stepsChord2(w.graph, cells * 10);
}

/** Graph nodes within `cells` of `centre` (in BFS order: nearest rings first, then node order within a ring). */
export function nodesWithin(w: World, centre: number, cells: number): number[] {
  const r2 = r2Of(w, cells);
  const out: number[] = [];
  bfs(w.graph, centre, cells + (cells >> 1) + 2, (u) => {
    if (chord2(w.graph.topo, centre, u) > r2) return false;
    out.push(u);
    return true;
  });
  return out;
}

/**
 * Stage 11b: the canoes and balloons (not wrecked) within `r2` of `node`, own
 * tribe's included while FRIENDLY_FIRE is on; `canoesOnly` leaves out balloons.
 */
function vehiclesNear(w: World, tribe: number, node: number, r2: number, canoesOnly = false): Vehicle[] {
  const out: Vehicle[] = [];
  for (const v of vehiclesOf(w.entities)) {
    if (wrecked(v) || (canoesOnly && v.kind !== KIND_CANOE)) continue;
    if (!FRIENDLY_FIRE && tribe >= 0 && v.tribe === tribe) continue;
    if (chord2(w.graph.topo, node, v.node) <= r2) out.push(v);
  }
  return out;
}

/** Stage 11b: a spell wrecks a canoe or balloon outright (credited to the caster's tribe). */
function wreckBy(w: World, v: Vehicle, fx: SpellEffect): void {
  if (fx.tribe >= 0 && fx.tribe !== v.tribe) v.hitBy = fx.tribe;
  w.events.push({ type: 'vehicleHit', vehicle: v.id, damage: v.hp, by: fx.caster, node: v.node });
  wreckVehicle(w, v);
}

/** Whether a unit can be caught by a spell: up and about in the open, and not the caster. */
function caught(e: Kin, fx: SpellEffect): boolean {
  if (e.dead || !isActive(e) || e.state === KIN_HOME || e.state === KIN_TOWER) return false;
  if (e.id === fx.caster) return false; // a Spiritcaller is immune to her own spells
  return FRIENDLY_FIRE || e.tribe !== fx.tribe;
}

/** Units a spell catches within `r2` (squared chord) of `node`, in id order. */
function unitsNear(w: World, fx: SpellEffect, node: number, r2: number): Kin[] {
  const out: Kin[] = [];
  const topo = w.graph.topo;
  for (const e of kinOf(w.entities)) {
    if (caught(e, fx) && chord2(topo, node, e.node) <= r2) out.push(e);
  }
  return out;
}

/** Damage from a spell; a kill is a spellKill event. `direct`: a squarely aimed blow (it hushes a Truthsinger). */
export function spellHurt(w: World, fx: SpellEffect, e: Kin, amount: number, direct = false): void {
  const alive = e.hp > 0;
  applyDamage(w, e, amount, -1, fx.tribe, direct);
  if (alive && e.hp <= 0) w.events.push({ type: 'spellKill', spell: fx.spell, tribe: fx.tribe, unit: e.id, node: e.node });
}

/** Enough damage to kill anything, warded or not. */
const DEADLY = 1 << 20;

/** A spell wrecks a building outright (a site is torn down). */
function spellWreck(w: World, fx: SpellEffect, l: Lodge, raid: boolean): void {
  if (l.dead || l.wreck) return;
  w.events.push({ type: 'spellWreck', spell: fx.spell, tribe: fx.tribe, lodge: l.id, node: l.node });
  if (!l.built) removeSite(w, l);
  else wreckLodge(w, l, WRECK_TICKS, raid);
}

/** Living buildings with any footprint point in `area`. */
function lodgesOn(w: World, area: Uint8Array | Set<number>): Lodge[] {
  const has = area instanceof Set ? (u: number) => area.has(u) : (u: number) => area[u] === 1;
  const out: Lodge[] = [];
  for (const e of w.entities.list) {
    if (e.kind !== KIND_LODGE || e.dead || e.wreck) continue;
    if (footprintOf(w, e).some(has)) out.push(e);
  }
  return out;
}

function maskOf(w: World, nodes: readonly number[]): Uint8Array {
  const m = new Uint8Array(w.graph.topo.uniqueCount);
  for (const u of nodes) m[u] = 1;
  return m;
}

/**
 * Sets a point's height for a spell, as sculpting does: every alias, reported
 * in lastChanged (so the terrain rules wreck buildings and move units), and
 * noted in spellTouch so a building it wrecks counts for the spell. Ground
 * sculpting may not change (under the Spirit Circle) is left alone.
 */
export function setHeight(w: World, fx: SpellEffect, u: number, value: number): void {
  if (w.locked[u]) return;
  const v = value < HEIGHT_MIN ? HEIGHT_MIN : value > HEIGHT_MAX ? HEIGHT_MAX : value;
  const topo = w.graph.topo;
  let changed = false;
  for (let k = topo.aliasStart[u]!; k < topo.aliasStart[u + 1]!; k++) {
    const g = topo.aliasList[k]!;
    if (w.heights[g] === v) continue;
    w.heights[g] = v;
    w.lastChanged.push(g);
    changed = true;
  }
  if (changed && !w.spellTouch.has(u)) w.spellTouch.set(u, { spell: fx.spell, tribe: fx.tribe });
}

function heightOf(w: World, u: number): number {
  return nodeHeight(w.graph, w.heights, u);
}

// ---------------------------------------------------------------------------
// Starting and running effects

/**
 * A spell is released (spirit.ts, during the unit update): its effect is
 * queued, and joins the effects after the unit update, in cast order.
 * What the spell needs from the moment of the cast is taken here (the bridge's
 * line from where she stands; Level Ground's target height).
 */
export function queueEffect(w: World, kin: Kin, spell: number): void {
  const fx: SpellEffect = { spell, tribe: kin.tribe, caster: kin.id, node: kin.spellNode, timer: 0, nodes: [], order: [], data: [] };
  if (spell === SPELL_BOLT) fx.timer = BOLT_FLIGHT_TICKS;
  else if (spell === SPELL_SKY) fx.timer = SKY_DELAY_TICKS;
  else if (spell === SPELL_BRIDGE) bridgeStrip(w, kin, fx);
  else if (spell === SPELL_LEVEL) fx.data.push(heightOf(w, kin.spellNode));
  w.newEffects.push(fx);
}

/** After the unit update: this tick's new effects join in cast order (tribes take turns going first, tick by tick). */
export function addQueuedEffects(w: World): void {
  if (w.newEffects.length === 0) return;
  const n = w.tribes.length;
  for (let k = 0; k < n; k++) {
    const t = (k + w.tick) % n;
    for (const fx of w.newEffects) if (fx.tribe === t) w.effects.push(fx);
  }
  w.newEffects = [];
}

/** Plays every spell under way one tick, in cast order. */
export function updateEffects(w: World): void {
  w.spellTouch.clear();
  let k = 0;
  // (Effects added during this loop, none today, would wait for the next tick.)
  const list = w.effects.slice();
  w.effects.length = 0;
  for (const fx of list) {
    if (!tickEffect(w, fx)) list[k++] = fx;
  }
  list.length = k;
  w.effects.push(...list);
}

/** One tick of an effect. Returns true when it has finished. */
function tickEffect(w: World, fx: SpellEffect): boolean {
  switch (fx.spell) {
    case SPELL_BOLT:
      if (--fx.timer > 0) return false;
      boltImpact(w, fx.node, fx.tribe, fx);
      return true;
    case SPELL_BRIDGE: {
      const done = bridgeTick(w, fx);
      if (done) w.events.push({ type: 'bridgeDone', node: fx.node });
      return done;
    }
    case SPELL_SWARM: return swarmTick(w, fx);
    case SPELL_LEVEL: return levelTick(w, fx);
    case SPELL_SKY:
      if (--fx.timer > 0) return false;
      skyStrike(w, fx);
      return true;
    case SPELL_WARD: wardNow(w, fx); return true;
    case SPELL_WHIRL: return whirlTick(w, fx);
    case SPELL_MIRE: return mireTick(w, fx);
    case SPELL_SHAKE: return shakeTick(w, fx);
    case SPELL_MOUNTAIN: return mountainTick(w, fx);
    // Stage 12
    case SPELL_CALL: callNow(w, fx); return true;
    case SPELL_VEIL: veilNow(w, fx); return true;
    case SPELL_TRANCE: tranceNow(w, fx); return true;
    case SPELL_HUNGER: return hungerTick(w, fx);
    case SPELL_EMBER: return emberTick(w, fx);
    case SPELL_RAPTOR: raptorNow(w, fx); return true;
  }
  return true;
}

/**
 * Stage 12: whether a spell's blow may throw a unit: not one under a Spirit
 * Ward, and never a Night Raptor (it flies).
 */
function throwable(e: Kin): boolean {
  return e.ward === 0 && !isRaptor(e);
}

// ---------------------------------------------------------------------------
// Spirit Bolt

/**
 * The bolt lands on `node`: damage and throw every unit within BOLT_RADIUS,
 * the caster's own tribe included while FRIENDLY_FIRE is on (but not her).
 */
export function boltImpact(w: World, node: number, tribe = -1, fx: SpellEffect | null = null): void {
  w.events.push({ type: 'boltHit', node });
  const R = BOLT_RADIUS * FX_ONE;
  const TMAX = BOLT_THROW_MAX * FX_ONE, TMIN = BOLT_THROW_MIN * FX_ONE;
  const src: SpellEffect = fx ?? { spell: SPELL_BOLT, tribe, caster: -1, node, timer: 0, nodes: [], order: [], data: [] };
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead || e.state === KIN_HOME || e.state === KIN_TOWER || e.state === KIN_DYING || e.state === KIN_DEAD
      || e.state === KIN_ABOARD) continue;
    if (!FRIENDLY_FIRE && tribe >= 0 && e.tribe === tribe) continue;
    if (e.id === src.caster) continue;
    if (chord2(w.graph.topo, e.node, node) > stepsChord2(w.graph, 35)) continue; // quick reject
    const [ox, oy] = offsetTo(w, e, node);
    const dx = -ox, dy = -oy; // from the impact to the unit
    const d = isqrt(dx * dx + dy * dy);
    if (d > R) continue;
    const dmg = BOLT_DAMAGE - idiv((BOLT_DAMAGE >> 1) * d, R);
    const dist = TMAX - idiv((TMAX - TMIN) * d, R);
    // Straight under the blast: thrown along the face's +x.
    const tx = d > 0 ? idiv(dx * dist, d) : dist;
    const ty = d > 0 ? idiv(dy * dist, d) : 0;
    spellHurt(w, src, e, dmg);
    // (Stage 12: a warded unit stands its ground; a thrown one can land in deep water and drown, or fall: spirit.ts.)
    if (e.state !== KIN_DYING && throwable(e)) throwUnit(e, tx, ty);
  }
  // Stage 12: buildings in the blast take BOLT_BUILDING_DAMAGE and burn a little.
  const area = new Set(nodesWithin(w, node, BOLT_RADIUS));
  for (const l of lodgesOn(w, area)) {
    damageBuilding(w, l, BOLT_BUILDING_DAMAGE, src.caster);
    if (l.wreck || l.dead) w.events.push({ type: 'spellWreck', spell: SPELL_BOLT, tribe: src.tribe, lodge: l.id, node: l.node });
    else igniteLodge(l, BOLT_BURN_DAMAGE, BOLT_BURN_TICKS);
  }
  // Stage 11b: canoes and balloons in the blast take the blow (they aren't thrown).
  for (const v of vehiclesNear(w, tribe, node, stepsChord2(w.graph, BOLT_RADIUS * 10))) {
    const d = isqrt(chord2(w.graph.topo, node, v.node));
    const r = isqrt(stepsChord2(w.graph, BOLT_RADIUS * 10));
    damageVehicle(w, v, BOLT_DAMAGE - idiv((BOLT_DAMAGE >> 1) * Math.min(d, r), Math.max(1, r)), src.caster, src.tribe);
  }
}

// ---------------------------------------------------------------------------
// Land Bridge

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
    if (heightOf(w, centre[k]!) <= 0) {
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

/** One tick of a rising bridge. Returns true when it has finished. */
function bridgeTick(w: World, fx: SpellEffect): boolean {
  fx.timer++;
  let last = 0;
  for (const o of fx.order) if (o > last) last = o;
  const front = idiv(fx.timer * (last + 1), BRIDGE_ROLL_TICKS);
  let rising = false;
  for (let k = 0; k < fx.nodes.length; k++) {
    if (fx.order[k]! > front) {
      rising = true;
      continue;
    }
    const u = fx.nodes[k]!;
    if (w.locked[u]) continue;
    const hu = heightOf(w, u);
    if (hu >= BRIDGE_HEIGHT) continue;
    const next = Math.min(BRIDGE_HEIGHT, hu + BRIDGE_RISE);
    if (hu <= 0 && next > 0) w.events.push({ type: 'splash', node: u });
    setHeight(w, fx, u, next);
    if (next < BRIDGE_HEIGHT) rising = true;
  }
  return !rising || fx.timer >= BRIDGE_MAX_TICKS;
}

// ---------------------------------------------------------------------------
// Stinging Swarm

/** Whether node `u` is under any swarm cloud right now. */
function inSwarm(w: World, u: number): boolean {
  const r2 = r2Of(w, SWARM_RADIUS);
  for (const fx of w.effects) if (fx.spell === SPELL_SWARM && chord2(w.graph.topo, fx.node, u) <= r2) return true;
  return false;
}

function swarmTick(w: World, fx: SpellEffect): boolean {
  const t = fx.timer++;
  const r2 = r2Of(w, SWARM_RADIUS);
  if (t === 0) {
    // Kin in lodges under the cloud spill out (and panic with the rest).
    const area = new Set(nodesWithin(w, fx.node, SWARM_RADIUS));
    for (const l of lodgesOn(w, area)) {
      if (!l.built || l.occupants === 0) continue;
      for (const e of kinOf(w.entities)) {
        if (!e.dead && e.state === KIN_HOME && e.lodge === l.id) exitLodge(w, e, l, false);
      }
    }
  }
  for (const e of unitsNear(w, fx, fx.node, r2)) {
    if (e.state === KIN_THROWN) continue;
    if (isRaptor(e)) {
      if (t % 10 === 0) spellHurt(w, fx, e, SWARM_DAMAGE);
      continue;
    }
    if (e.panic === 0) startPanic(w, e, fx.node);
    e.panic = PANIC_TICKS;
    // Stung once a second.
    if (t % 10 === 0) spellHurt(w, fx, e, SWARM_DAMAGE);
  }
  return t + 1 >= SWARM_TICKS;
}

/** A unit panics: it drops what it is doing and runs out of the cloud centred on `centre`. */
function startPanic(w: World, k: Kin, centre: number): void {
  if (k.panic === 0) w.events.push({ type: 'panic', unit: k.id, node: k.node });
  if (k.role === ROLE_CALLER) {
    k.spell = 0;
    k.castTimer = -1;
  }
  if (k.state === KIN_FIGHTING || k.state === KIN_SABOTAGE || k.state === KIN_CHANTING || k.state === KIN_CASTING) k.target = -1;
  k.atkTimer = 0;
  k.convert = k.role === ROLE_CALLER ? k.convert : 0;
  runFrom(w, k, centre);
}

/** Heads for a point SWARM_ESCAPE cells past the cloud's edge, straight away from its centre. */
function runFrom(w: World, k: Kin, centre: number): void {
  const [ox, oy] = offsetTo(w, k, centre);
  let dx = -ox, dy = -oy;
  let len = isqrt(dx * dx + dy * dy);
  if (len === 0) { dx = FX_ONE; dy = 0; len = FX_ONE; }
  const far = (SWARM_RADIUS + SWARM_ESCAPE) * FX_ONE;
  const x = k.x + ox + idiv(dx * far, len), y = k.y + oy + idiv(dy * far, len);
  const [f, fx, fy] = foldPosition(w.graph.n, k.face, x, y);
  const to = nearestNode(w.graph, f, fx, fy);
  k.state = KIN_MOVING;
  requestPath(w, k, to, PATH_GOAL, 0);
}

/**
 * A panicking unit's tick (kin.ts calls it in place of its usual work): it
 * runs; once out of every cloud for PANIC_TICKS it goes back to what it was
 * doing (Kin), or stands where it is (warriors pick up their orders again).
 */
export function updatePanic(w: World, k: Kin): void {
  const inside = inSwarm(w, k.node);
  if (k.state === KIN_MOVING) {
    if (walkUnit(w, k) && inside) {
      // Still in a cloud at the end of the run (another cloud?): run on.
      let centre = k.node;
      const r2 = r2Of(w, SWARM_RADIUS);
      for (const fx of w.effects) if (fx.spell === SPELL_SWARM && chord2(w.graph.topo, fx.node, k.node) <= r2) { centre = fx.node; break; }
      runFrom(w, k, centre);
    }
  } else if (inside) {
    k.state = KIN_MOVING;
    requestPath(w, k, k.goalNode >= 0 ? k.goalNode : k.node, PATH_GOAL, 0);
  }
  if (inside || --k.panic > 0) return;
  k.panic = 0;
  k.path = [];
  k.pathIdx = 0;
  if (k.role === ROLE_KIN && k.tribe >= 0) {
    resume(w, k);
    return;
  }
  if (k.job === JOB_MOVE && k.jobNode >= 0 && k.role !== ROLE_CALLER) {
    k.state = KIN_MOVING;
    requestPath(w, k, k.jobNode, PATH_GOAL, 0);
    return;
  }
  k.state = KIN_IDLE;
  k.timer = 5;
  if (k.role === ROLE_CALLER) k.job = JOB_NONE;
}

// ---------------------------------------------------------------------------
// Level Ground

function levelTick(w: World, fx: SpellEffect): boolean {
  if (fx.timer === 0) fx.nodes = nodesWithin(w, fx.node, LEVEL_RADIUS).filter((u) => !w.locked[u]);
  const t = ++fx.timer;
  const target = fx.data[0]!;
  const left = LEVEL_TICKS - t + 1;
  for (const u of fx.nodes) {
    const h = heightOf(w, u);
    if (h !== target) setHeight(w, fx, u, h + idiv(target - h, left));
  }
  if (t < LEVEL_TICKS) return false;
  // Levelled: cooled lava here can be built on again.
  for (const u of fx.nodes) if (w.terrain[u] === GROUND_ROCK) w.terrain[u] = GROUND_PLAIN;
  return true;
}

// ---------------------------------------------------------------------------
// Sky Spear

function skyStrike(w: World, fx: SpellEffect): void {
  const topo = w.graph.topo;
  const direct2 = stepsChord2(w.graph, SKY_DIRECT_TENTHS);
  const splash2 = stepsChord2(w.graph, SKY_SPLASH_TENTHS);
  w.events.push({ type: 'skyStrike', node: fx.node, tribe: fx.tribe });
  const near = unitsNear(w, fx, fx.node, splash2);
  // The one standing there: the nearest within reach of the spot (ties: the lowest id).
  let struck: Kin | null = null;
  let bestD = 0;
  for (const e of near) {
    const d = chord2(topo, fx.node, e.node);
    if (d <= direct2 && (!struck || d < bestD)) { struck = e; bestD = d; }
  }
  for (const e of near) spellHurt(w, fx, e, e === struck ? SKY_DAMAGE : SKY_SPLASH, e === struck);
  // Stage 11b: a canoe or balloon right there takes the full blow (when no unit was struck), the rest in the splash the splash.
  let hitV: Vehicle | null = null;
  const vs = vehiclesNear(w, fx.tribe, fx.node, splash2);
  if (!struck) {
    for (const v of vs) {
      const d = chord2(topo, fx.node, v.node);
      if (d <= direct2 && (!hitV || d < bestD)) { hitV = v; bestD = d; }
    }
  }
  for (const v of vs) damageVehicle(w, v, v === hitV ? SKY_DAMAGE : SKY_SPLASH, fx.caster, fx.tribe);
  // A building there catches fire; trees there burn to stumps.
  const area = new Set<number>();
  for (const u of nodesWithin(w, fx.node, 1)) if (chord2(topo, fx.node, u) <= splash2) area.add(u);
  for (const l of lodgesOn(w, area)) igniteLodge(l, SKY_BURN_DAMAGE, SKY_BURN_TICKS);
  for (const e of w.entities.list) {
    if (e.kind === KIND_TREE && !e.dead && area.has(e.node) && igniteTree(e, 40)) w.events.push({ type: 'treeBurn', tree: e.id, node: e.node });
  }
}

// ---------------------------------------------------------------------------
// Spirit Ward

function wardNow(w: World, fx: SpellEffect): void {
  const r2 = r2Of(w, WARD_RADIUS);
  for (const e of kinOf(w.entities)) {
    if (e.dead || e.tribe !== fx.tribe || e.state === KIN_DYING || e.state === KIN_DEAD || e.state === KIN_HOME || e.state === KIN_ABOARD) continue;
    if (isRaptor(e) || chord2(w.graph.topo, fx.node, e.node) > r2) continue;
    e.ward = WARD_TICKS;
    w.events.push({ type: 'warded', unit: e.id, node: e.node });
  }
}

// ---------------------------------------------------------------------------
// Whirlwind

/** The whirlwind's path, a node per step, wandering toward points the match RNG picks (at the start). */
function whirlPath(w: World, from: number): number[] {
  const steps = idiv(WHIRL_TICKS, WHIRL_STEP_TICKS);
  const topo = w.graph.topo;
  const pickGoal = (c: number) => {
    const land = nodesWithin(w, c, WHIRL_WANDER).filter((u) => heightOf(w, u) > 0);
    return land.length > 0 ? land[rngInt(w.rng, land.length)]! : c;
  };
  const path = [from];
  let cur = from;
  let goal = pickGoal(cur);
  for (let s = 1; s < steps; s++) {
    if (cur === goal) goal = pickGoal(cur);
    let next = cur, bestD = chord2(topo, cur, goal);
    const base = cur * 8;
    for (let k = 0; k < w.graph.count[cur]!; k++) {
      const v = w.graph.nbr[base + k]!;
      const d = chord2(topo, v, goal);
      if (d < bestD || (d === bestD && v < next)) { next = v; bestD = d; }
    }
    if (next === cur) goal = pickGoal(cur);
    cur = next;
    path.push(cur);
  }
  return path;
}

function whirlTick(w: World, fx: SpellEffect): boolean {
  if (fx.timer === 0) fx.nodes = whirlPath(w, fx.node);
  const t = fx.timer++;
  const pos = fx.nodes[Math.min(fx.nodes.length - 1, idiv(t, WHIRL_STEP_TICKS))]!;
  const topo = w.graph.topo;
  const reach2 = stepsChord2(w.graph, WHIRL_REACH_TENTHS);
  for (const e of unitsNear(w, fx, pos, reach2)) {
    if (e.state === KIN_THROWN) continue;
    spellHurt(w, fx, e, WHIRL_DAMAGE, true);
    if (e.state === KIN_DYING || !throwable(e)) continue;
    const [ox, oy] = offsetTo(w, e, pos);
    let dx = -ox, dy = -oy;
    let len = isqrt(dx * dx + dy * dy);
    if (len === 0) {
      // Right in the eye: flung any way (one of 8, from the match RNG).
      const dir = rngInt(w.rng, 8);
      dx = [1, 1, 0, -1, -1, -1, 0, 1][dir]! * FX_ONE;
      dy = [0, 1, 1, 1, 0, -1, -1, -1][dir]! * FX_ONE;
      len = isqrt(dx * dx + dy * dy);
    }
    const dist = rngRange(w.rng, WHIRL_THROW_MIN * FX_ONE, WHIRL_THROW_MAX * FX_ONE);
    throwUnit(e, idiv(dx * dist, len), idiv(dy * dist, len));
    w.events.push({ type: 'whirlThrow', unit: e.id, node: pos });
  }
  // Trees it touches are uprooted; buildings it crosses are wrecked.
  const touched = new Set<number>();
  for (const u of nodesWithin(w, pos, 2)) if (chord2(topo, pos, u) <= reach2) touched.add(u);
  for (const e of w.entities.list) {
    if (e.kind === KIND_TREE && !e.dead && touched.has(e.node)) {
      removeEntity(w.entities, e);
      w.events.push({ type: 'uproot', tree: e.id, node: e.node });
    }
  }
  for (const l of lodgesOn(w, touched)) spellWreck(w, fx, l, true);
  // Stage 11b: and so are canoes and balloons it touches.
  for (const v of vehiclesNear(w, -1, pos, reach2)) wreckBy(w, v, fx);
  return t + 1 >= WHIRL_TICKS;
}

// ---------------------------------------------------------------------------
// Sinking Mire

/** Marks the ground of every live mire (after one has dried up, its overlap with another stays). */
function markMires(w: World): void {
  for (const fx of w.effects) {
    if (fx.spell !== SPELL_MIRE) continue;
    for (const u of fx.nodes) if (w.terrain[u] === GROUND_PLAIN) w.terrain[u] = GROUND_MIRE;
  }
}

function mireTick(w: World, fx: SpellEffect): boolean {
  if (fx.timer === 0) {
    fx.nodes = nodesWithin(w, fx.node, MIRE_RADIUS).filter((u) => !w.locked[u]);
    const changed: number[] = [];
    for (const u of fx.nodes) {
      if (w.terrain[u] === GROUND_PLAIN || w.terrain[u] === GROUND_ROCK) {
        w.terrain[u] = GROUND_MIRE;
        changed.push(u);
      }
    }
    // Buildings on it sink.
    for (const l of lodgesOn(w, maskOf(w, fx.nodes))) spellWreck(w, fx, l, false);
    repathAcross(w, maskOf(w, changed));
  }
  const t = fx.timer++;
  // Anyone (but a Spiritcaller) standing in it sinks.
  for (const e of kinOf(w.entities)) {
    if (e.sink > 0 || e.role === ROLE_CALLER || !caughtBy(e) || w.terrain[e.node] !== GROUND_MIRE) continue;
    if (!fx.nodes.includes(e.node)) continue;
    startSink(w, e, fx.tribe);
  }
  if (t + 1 < MIRE_TICKS) return false;
  for (const u of fx.nodes) if (w.terrain[u] === GROUND_MIRE) w.terrain[u] = GROUND_PLAIN;
  // (This effect is no longer listed when markMires runs: the others keep their ground.)
  const others = w.effects.filter((o) => o !== fx);
  const saved = w.effects;
  w.effects = others;
  markMires(w);
  w.effects = saved;
  return true;
}

/** Whether a unit is up and in the open (the mire and lava take anyone there, the caster's own side too). */
function caughtBy(e: Kin): boolean {
  return !e.dead && isActive(e) && e.state !== KIN_HOME && e.state !== KIN_TOWER && !isRaptor(e);
}

function startSink(w: World, k: Kin, tribe: number): void {
  k.sink = MIRE_SINK_TICKS;
  k.hitBy = tribe;
  k.path = [];
  k.pathIdx = 0;
  k.pathPending = 0;
  k.state = KIN_IDLE;
  k.panic = 0;
  w.events.push({ type: 'sinking', unit: k.id, node: k.node });
}

/** A sinking unit's tick (kin.ts calls it in place of its usual work): it goes under at the end. */
export function updateSink(w: World, k: Kin): void {
  if (--k.sink > 0) return;
  const fx: SpellEffect = { spell: SPELL_MIRE, tribe: k.hitBy, caster: -1, node: k.node, timer: 0, nodes: [], order: [], data: [] };
  spellHurt(w, fx, k, DEADLY);
}

// ---------------------------------------------------------------------------
// Earthshake

function shakeTick(w: World, fx: SpellEffect): boolean {
  const topo = w.graph.topo;
  if (fx.timer === 0) {
    const area = nodesWithin(w, fx.node, SHAKE_RADIUS).filter((u) => !w.locked[u]);
    // Plates round centres from the match RNG; each drops 1 or 2 steps, and the cracks between them 2.
    const seeds: number[] = [];
    const drops: number[] = [];
    for (let k = 0; k < SHAKE_PLATES && area.length > 0; k++) {
      seeds.push(area[rngInt(w.rng, area.length)]!);
      drops.push(rngInt(w.rng, 3) === 0 ? SHAKE_DROP_MAX : SHAKE_DROP_MIN);
    }
    for (const u of area) {
      let d1 = 0x7fffffff, d2 = 0x7fffffff, near = 0;
      for (let k = 0; k < seeds.length; k++) {
        const d = chord2(topo, seeds[k]!, u);
        if (d < d1) { d2 = d1; d1 = d; near = k; } else if (d < d2) d2 = d;
      }
      const crack = seeds.length > 1 && d2 * 100 <= d1 * SHAKE_CRACK_PERCENT;
      fx.nodes.push(u);
      fx.order.push(crack ? SHAKE_DROP_MAX : drops[near] ?? SHAKE_DROP_MIN);
    }
    // Buildings in the area fall; everyone in it is knocked down.
    for (const l of lodgesOn(w, maskOf(w, area))) spellWreck(w, fx, l, true);
    // Stage 11b: canoes in it are swamped (a balloon rides it out).
    for (const v of vehiclesNear(w, -1, fx.node, r2Of(w, SHAKE_RADIUS), true)) wreckBy(w, v, fx);
    for (const e of unitsNear(w, fx, fx.node, r2Of(w, SHAKE_RADIUS))) {
      if (e.state === KIN_THROWN || isRaptor(e)) continue;
      e.stun = SHAKE_KNOCK_TICKS;
      w.events.push({ type: 'knockdown', unit: e.id, node: e.node });
    }
    // Stage 12: the fire fissures, and their extra drop.
    fx.data = fissures(w, area);
    const at = new Map<number, number>();
    fx.nodes.forEach((u, k) => at.set(u, k));
    for (const u of fissureNodes(fx)) {
      const k = at.get(u);
      if (k !== undefined) fx.order[k]! += FISSURE_DROP;
    }
  }
  const t = ++fx.timer;
  if (t <= SHAKE_TICKS) {
    for (let k = 0; k < fx.nodes.length; k++) {
      const drop = fx.order[k]!;
      const delta = idiv(drop * t, SHAKE_TICKS) - idiv(drop * (t - 1), SHAKE_TICKS);
      if (delta !== 0) setHeight(w, fx, fx.nodes[k]!, heightOf(w, fx.nodes[k]!) - delta);
    }
  }
  if (t === SHAKE_TICKS) fissureFlood(w, fx);
  fissureFire(w, fx, t);
  return t >= Math.max(SHAKE_TICKS, FISSURE_TICKS);
}

/**
 * Stage 12: Earthshake's fire fissures, from the match RNG: FISSURE_MIN to
 * FISSURE_MAX of them, each a walk of up to FISSURE_LENGTH points from a
 * point of the area toward another (the nearest neighbour to it each step,
 * ties to the lowest id), within the area. As [count, len, nodes..., len, nodes...].
 */
function fissures(w: World, area: readonly number[]): number[] {
  const out = [0];
  if (area.length === 0) return out;
  const inArea = new Set(area);
  const topo = w.graph.topo;
  const n = rngRange(w.rng, FISSURE_MIN, FISSURE_MAX);
  for (let f = 0; f < n; f++) {
    const start = area[rngInt(w.rng, area.length)]!;
    const goal = area[rngInt(w.rng, area.length)]!;
    const line = [start];
    let cur = start;
    while (line.length < FISSURE_LENGTH && cur !== goal) {
      let next = cur, bestD = chord2(topo, cur, goal);
      for (let k = 0; k < w.graph.count[cur]!; k++) {
        const v = w.graph.nbr[cur * 8 + k]!;
        const d = chord2(topo, v, goal);
        if (inArea.has(v) && (d < bestD || (d === bestD && v < next))) { next = v; bestD = d; }
      }
      if (next === cur) break;
      cur = next;
      line.push(cur);
    }
    out[0]!++;
    out.push(line.length, ...line);
  }
  return out;
}

/** Every point of an Earthshake's fissures (in order, repeats left in). */
export function fissureNodes(fx: SpellEffect): number[] {
  const out: number[] = [];
  const d = fx.data;
  let p = 1;
  for (let c = 0; c < (d[0] ?? 0); c++) {
    const len = d[p]!;
    for (let k = 0; k < len; k++) out.push(d[p + 1 + k]!);
    p += 1 + len;
  }
  return out;
}

/**
 * Stage 12: where a fissure has sunk to sea level or below, the sea floods in:
 * the shaken land beside it no higher than a step drops to sea level too.
 */
function fissureFlood(w: World, fx: SpellEffect): void {
  const area = new Set(fx.nodes);
  const done = new Set<number>();
  for (const u of fissureNodes(fx)) {
    if (done.has(u) || heightOf(w, u) > 0) continue;
    done.add(u);
    let flooded = false;
    for (let k = 0; k < w.graph.count[u]!; k++) {
      const v = w.graph.nbr[u * 8 + k]!;
      const hv = heightOf(w, v);
      if (!area.has(v) || hv <= 0 || hv > HEIGHT_STEP || w.locked[v]) continue;
      setHeight(w, fx, v, 0);
      flooded = true;
    }
    w.events.push({ type: 'fissureFlood', node: u, tribe: fx.tribe, spread: flooded });
  }
}

/** Stage 12: the fissures burn for FISSURE_TICKS: units on them hurt once a second; buildings and trees near them catch fire. */
function fissureFire(w: World, fx: SpellEffect, t: number): void {
  if (t > FISSURE_TICKS) return;
  const line = new Set(fissureNodes(fx));
  if (line.size === 0) return;
  if (t === 1) {
    const near = new Set<number>();
    for (const u of line) for (const v of nodesWithin(w, u, FISSURE_BURN_CELLS)) near.add(v);
    for (const l of lodgesOn(w, near)) {
      igniteLodge(l, FISSURE_BURN_DAMAGE, FISSURE_BURN_TICKS);
      w.events.push({ type: 'spellBurn', spell: fx.spell, tribe: fx.tribe, lodge: l.id, node: l.node });
    }
    for (const e of w.entities.list) {
      if (e.kind === KIND_TREE && !e.dead && line.has(e.node) && igniteTree(e, 40)) w.events.push({ type: 'treeBurn', tree: e.id, node: e.node });
    }
  }
  if (t % 10 !== 1) return;
  for (const e of kinOf(w.entities)) {
    if (!caught(e, fx) || isRaptor(e) || !line.has(e.node)) continue;
    spellHurt(w, fx, e, FISSURE_DAMAGE);
  }
}

// ---------------------------------------------------------------------------
// Fire Mountain

/** The lava channels from the crater: the steepest ways down, as [count, len, nodes..., len, nodes...]. */
function lavaChannels(w: World, crater: number): number[] {
  const g = w.graph;
  const lowerNbrs = (u: number) => {
    const out: number[] = [];
    for (let k = 0; k < g.count[u]!; k++) out.push(g.nbr[u * 8 + k]!);
    // Lowest first (ties: lowest id).
    out.sort((a, b) => heightOf(w, a) - heightOf(w, b) || a - b);
    return out.filter((v) => heightOf(w, v) < heightOf(w, u));
  };
  const starts = lowerNbrs(crater).slice(0, LAVA_CHANNELS);
  const out = [starts.length];
  for (const s of starts) {
    const ch = [s];
    let cur = s;
    while (ch.length < LAVA_MAX_STEPS && heightOf(w, cur) > 0) {
      const next = lowerNbrs(cur)[0];
      if (next === undefined) break;
      cur = next;
      ch.push(cur);
    }
    out.push(ch.length, ...ch);
  }
  return out;
}

/** Lava's points so far: the crater, then each channel up to its front. */
function lavaSoFar(fx: SpellEffect, steps: number): number[] {
  const out = [fx.node];
  const d = fx.data;
  let p = 1;
  for (let c = 0; c < d[0]!; c++) {
    const len = d[p]!;
    for (let k = 0; k < len && k < steps; k++) out.push(d[p + 1 + k]!);
    p += 1 + len;
  }
  return out;
}

function mountainTick(w: World, fx: SpellEffect): boolean {
  const topo = w.graph.topo;
  if (fx.timer === 0) {
    const r2 = r2Of(w, MOUNTAIN_RADIUS);
    for (const u of nodesWithin(w, fx.node, MOUNTAIN_RADIUS)) {
      if (w.locked[u]) continue;
      // A cone: the peak at the centre, nothing at the edge.
      const x = isqrt(idiv(chord2(topo, fx.node, u) * 1024, r2) * 1024);
      const rise = idiv(MOUNTAIN_PEAK * Math.max(0, 1024 - x), 1024);
      if (rise <= 0) continue;
      fx.nodes.push(u);
      fx.order.push(rise);
    }
  }
  const t = ++fx.timer;
  if (t <= MOUNTAIN_RISE_TICKS) {
    for (let k = 0; k < fx.nodes.length; k++) {
      const rise = fx.order[k]!;
      const delta = idiv(rise * t, MOUNTAIN_RISE_TICKS) - idiv(rise * (t - 1), MOUNTAIN_RISE_TICKS);
      if (delta !== 0) setHeight(w, fx, fx.nodes[k]!, heightOf(w, fx.nodes[k]!) + delta);
    }
    if (t === MOUNTAIN_RISE_TICKS) fx.data = lavaChannels(w, fx.node);
    return false;
  }
  const lt = t - MOUNTAIN_RISE_TICKS;
  if (lt > LAVA_TICKS) {
    // Cooled: the lava turns to rock.
    for (const u of lavaSoFar(fx, LAVA_MAX_STEPS)) if (w.terrain[u] === GROUND_LAVA) w.terrain[u] = GROUND_ROCK;
    return true;
  }
  // The fronts move on a point every LAVA_STEP_TICKS.
  const steps = idiv(lt - 1, LAVA_STEP_TICKS);
  const lava = lavaSoFar(fx, steps);
  const fresh: number[] = [];
  for (const u of lava) {
    if (w.terrain[u] === GROUND_LAVA) continue;
    if (heightOf(w, u) <= 0) continue; // it hisses out in the sea
    w.terrain[u] = GROUND_LAVA;
    fresh.push(u);
  }
  if (fresh.length > 0) {
    const set = new Set(fresh);
    for (const l of lodgesOn(w, set)) {
      // It burns right down (and counts as the spell's).
      igniteLodge(l, idiv(BUILDING_TYPES[l.btype]!.hp * LAVA_BURN_PERCENT, 100), LAVA_BURN_TICKS);
      w.events.push({ type: 'spellWreck', spell: fx.spell, tribe: fx.tribe, lodge: l.id, node: l.node });
    }
    for (const e of w.entities.list) {
      if (e.kind === KIND_TREE && !e.dead && set.has(e.node) && igniteTree(e, 40)) w.events.push({ type: 'treeBurn', tree: e.id, node: e.node });
    }
    repathAcross(w, maskOf(w, fresh));
    w.events.push({ type: 'lavaFlow', node: fresh[fresh.length - 1]!, tribe: fx.tribe });
  }
  // Anyone on the lava dies (but the Spiritcaller who called it up).
  const on = new Set(lava);
  for (const e of kinOf(w.entities)) {
    if (e.id === fx.caster || !caughtBy(e) || w.terrain[e.node] !== GROUND_LAVA || !on.has(e.node)) continue;
    spellHurt(w, fx, e, DEADLY);
  }
  return false;
}

// ---------------------------------------------------------------------------
// Stage 12: Call of Kin, Mist Veil, Trance Song

/** Every Wanderer within CALL_RADIUS of the target joins the caster's tribe at once and walks home. */
function callNow(w: World, fx: SpellEffect): void {
  const tribe = w.tribes[fx.tribe];
  if (!tribe) return;
  const r2 = r2Of(w, CALL_RADIUS);
  let n = 0;
  for (const e of kinOf(w.entities)) {
    if (e.dead || e.role !== ROLE_WANDERER || !isActive(e) || chord2(w.graph.topo, fx.node, e.node) > r2) continue;
    convertWanderer(w, e, tribe);
    n++;
  }
  w.events.push({ type: 'callOfKin', node: fx.node, tribe: fx.tribe, count: n });
}

/** Own units within VEIL_RADIUS (never a Spiritcaller or a Night Raptor) are veiled for VEIL_TICKS. */
function veilNow(w: World, fx: SpellEffect): void {
  const r2 = r2Of(w, VEIL_RADIUS);
  for (const e of kinOf(w.entities)) {
    if (e.dead || e.tribe !== fx.tribe || !isActive(e) || e.state === KIN_HOME || e.role === ROLE_CALLER || isRaptor(e)) continue;
    if (chord2(w.graph.topo, fx.node, e.node) > r2) continue;
    e.veil = VEIL_TICKS;
    w.events.push({ type: 'veiled', unit: e.id, node: e.node });
  }
}

/** Whether a unit is a follower Trance Song can take: a Kin or a warrior, up and in the open, not warded. */
function entranceable(e: Kin): boolean {
  if (e.dead || !isActive(e) || e.state === KIN_HOME || e.state === KIN_TOWER || e.ward > 0) return false;
  return e.role === ROLE_KIN || (e.role >= ROLE_SPEAR && e.role <= ROLE_SHADE);
}

/** A unit changes sides (Trance Song, and its end): it drops every order and stands, for its new tribe to use. */
function changeSides(e: Kin, tribe: number): void {
  e.tribe = tribe;
  e.orders = [];
  e.target = -1;
  e.amove = -1;
  e.post = -1;
  e.guard = 0;
  e.speedCap = 0;
  e.atkTimer = 0;
  e.backed = 0;
  e.fightBack = 0;
  e.flee = 0;
  e.convert = 0;
  e.job = JOB_NONE;
  e.jobTree = -1;
  e.jobNode = -1;
  e.site = -1;
  e.task = TASK_NONE;
  e.patrol = [];
  e.patrolIdx = 0;
  e.path = [];
  e.pathIdx = 0;
  e.pathPending = 0;
  e.state = KIN_IDLE;
  e.timer = 5;
}

/**
 * Enemy followers within TRANCE_RADIUS (never a Spiritcaller; a Spirit Ward
 * stops it) fight for the caster's tribe for TRANCE_TICKS, then go back
 * (updateSongs). One already entranced by the caster's enemy is taken over
 * (it still goes back to its own tribe at the end).
 */
function tranceNow(w: World, fx: SpellEffect): void {
  const r2 = r2Of(w, TRANCE_RADIUS);
  for (const e of kinOf(w.entities)) {
    if (e.tribe < 0 || e.tribe === fx.tribe || !entranceable(e) || chord2(w.graph.topo, fx.node, e.node) > r2) continue;
    const home = e.song > 0 ? e.songTribe : e.tribe;
    if (home === fx.tribe) {
      // One of the caster's own, entranced away: it comes home at once.
      e.song = 0;
      e.songTribe = -1;
      changeSides(e, home);
      w.events.push({ type: 'tranceEnd', unit: e.id, node: e.node, tribe: home });
      continue;
    }
    e.songTribe = home;
    e.song = TRANCE_TICKS;
    changeSides(e, fx.tribe);
    w.events.push({ type: 'entranced', unit: e.id, node: e.node, tribe: fx.tribe, from: home });
  }
}

/** Each tick (state.step): entranced units count down, and go back to their own tribe at the end. */
export function updateSongs(w: World): void {
  for (const e of kinOf(w.entities)) {
    if (e.dead || e.song <= 0 || --e.song > 0) continue;
    const home = e.songTribe;
    e.songTribe = -1;
    if (e.state === KIN_DYING || e.state === KIN_DEAD) continue;
    if (e.state === KIN_HOME || e.state === KIN_TOWER || e.state === KIN_THROWN || e.state === KIN_ABOARD) {
      e.tribe = home; // (it walks out to its own side later)
    } else changeSides(e, home);
    w.events.push({ type: 'tranceEnd', unit: e.id, node: e.node, tribe: home });
  }
}

// ---------------------------------------------------------------------------
// Stage 12: Sea's Hunger

/**
 * The land within HUNGER_RADIUS sinks to HUNGER_DEPTH over HUNGER_TICKS (land
 * already lower stays). Buildings there are wrecked at once. As each unit's
 * ground goes under, the water rule takes it there and then, before it can
 * wade off (vehicles.intoWater: with land within a step it climbs out; in
 * deep water it drowns after DROWN_TICKS unless land comes back within a
 * step). The effect stays until the last of them has drowned, to credit them
 * to the spell; `data` holds the units it put in deep water.
 */
function hungerTick(w: World, fx: SpellEffect): boolean {
  if (fx.timer === 0) {
    fx.nodes = nodesWithin(w, fx.node, HUNGER_RADIUS).filter((u) => !w.locked[u]);
    fx.order = fx.nodes.map((u) => heightOf(w, u));
    for (const l of lodgesOn(w, maskOf(w, fx.nodes))) spellWreck(w, fx, l, false);
  }
  const t = ++fx.timer;
  // Credit the drowned (the water rule killed them during the last unit update).
  let k = 0;
  for (const id of fx.data) {
    const e = w.entities.byId.get(id);
    if (!e || e.kind !== KIND_KIN || e.dead) continue;
    if (e.hp <= 0) w.events.push({ type: 'spellKill', spell: fx.spell, tribe: fx.tribe, unit: e.id, node: e.node });
    else if (e.drown > 0) fx.data[k++] = id;
  }
  fx.data.length = k;
  if (t <= HUNGER_TICKS) {
    for (let n = 0; n < fx.nodes.length; n++) {
      const h0 = fx.order[n]!;
      if (h0 <= HUNGER_DEPTH) continue;
      setHeight(w, fx, fx.nodes[n]!, h0 + idiv((HUNGER_DEPTH - h0) * t, HUNGER_TICKS));
    }
    const area = new Set(fx.nodes);
    for (const e of kinOf(w.entities)) {
      if (!caughtBy(e) || e.id === fx.caster || e.drown > 0 || e.state === KIN_WADING || !area.has(e.node) || heightOf(w, e.node) > 0) continue;
      intoWater(w, e, fx.tribe);
      if (e.drown > 0) fx.data.push(e.id);
    }
    if (t === HUNGER_TICKS) w.events.push({ type: 'hungerDone', node: fx.node, tribe: fx.tribe });
  }
  return t >= HUNGER_TICKS && fx.data.length === 0;
}

// ---------------------------------------------------------------------------
// Stage 12: Ember Rain

/**
 * EMBER_STONES stones at points the match RNG picks (at the start) within
 * EMBER_RADIUS, landing one after another over EMBER_TICKS (`order`: the
 * tick each lands). Each: EMBER_DAMAGE to everyone within EMBER_HIT_CELLS;
 * buildings and trees there catch fire.
 */
function emberTick(w: World, fx: SpellEffect): boolean {
  if (fx.timer === 0) {
    const area = nodesWithin(w, fx.node, EMBER_RADIUS);
    for (let k = 0; k < EMBER_STONES && area.length > 0; k++) {
      fx.nodes.push(area[rngInt(w.rng, area.length)]!);
      fx.order.push(1 + idiv(k * EMBER_TICKS, EMBER_STONES));
    }
  }
  const t = ++fx.timer;
  const r2 = r2Of(w, EMBER_HIT_CELLS);
  for (let k = 0; k < fx.nodes.length; k++) {
    if (fx.order[k] !== t) continue;
    const at = fx.nodes[k]!;
    w.events.push({ type: 'emberStone', node: at, tribe: fx.tribe });
    for (const e of unitsNear(w, fx, at, r2)) spellHurt(w, fx, e, EMBER_DAMAGE);
    for (const v of vehiclesNear(w, fx.tribe, at, r2)) damageVehicle(w, v, EMBER_DAMAGE, fx.caster, fx.tribe);
    const spot = new Set<number>();
    for (const u of nodesWithin(w, at, EMBER_HIT_CELLS)) if (chord2(w.graph.topo, at, u) <= r2) spot.add(u);
    for (const l of lodgesOn(w, spot)) {
      igniteLodge(l, EMBER_BURN_DAMAGE, EMBER_BURN_TICKS);
      w.events.push({ type: 'spellBurn', spell: fx.spell, tribe: fx.tribe, lodge: l.id, node: l.node });
    }
    for (const e of w.entities.list) {
      if (e.kind === KIND_TREE && !e.dead && spot.has(e.node) && igniteTree(e, 40)) w.events.push({ type: 'treeBurn', tree: e.id, node: e.node });
    }
  }
  let last = 0;
  for (const o of fx.order) if (o > last) last = o;
  return t >= last;
}

// ---------------------------------------------------------------------------
// Stage 12: Night Raptor (a unit, ROLE_RAPTOR; kin.ts calls updateRaptor in its place)

/** The bird appears at the target, owned by the caster's tribe, for RAPTOR_TICKS. */
function raptorNow(w: World, fx: SpellEffect): void {
  const k = spawnKinAt(w, fx.tribe, fx.node, ROLE_RAPTOR);
  k.timer = RAPTOR_TICKS;
  k.atkTimer = 0;
  k.target = -1;
  k.state = KIN_IDLE;
  w.events.push({ type: 'raptorSpawn', unit: k.id, node: k.node, tribe: fx.tribe });
}

/** Whether a Night Raptor of `tribe` hunts `e`: an enemy follower (Kin or warrior) up in the open that its tribe sees now. */
function preyOf(w: World, tribe: number, e: Kin): boolean {
  if (e.dead || e.tribe < 0 || e.tribe === tribe || !isActive(e) || e.state === KIN_HOME || e.state === KIN_TOWER) return false;
  if (!(e.role === ROLE_KIN || (e.role >= ROLE_SPEAR && e.role <= ROLE_SHADE))) return false;
  return seen(w, tribe, e);
}

/**
 * A Night Raptor's tick: it leaves when its time is up; otherwise it keeps on
 * its prey (or picks the nearest it sees within RAPTOR_HUNT_CELLS, ties to the
 * lowest id), flies straight at it over anything, and within
 * RAPTOR_DIVE_TENTHS dives for RAPTOR_DAMAGE every RAPTOR_DIVE_TICKS.
 */
export function updateRaptor(w: World, k: Kin): void {
  if (--k.timer <= 0) {
    w.events.push({ type: 'raptorGone', unit: k.id, node: k.node, tribe: k.tribe });
    removeEntity(w.entities, k);
    return;
  }
  if (k.atkTimer > 0) k.atkTimer--;
  let prey: Kin | null = null;
  const cur = w.entities.byId.get(k.target);
  if (cur && cur.kind === KIND_KIN && preyOf(w, k.tribe, cur)) prey = cur;
  else {
    const topo = w.graph.topo;
    const r2 = r2Of(w, RAPTOR_HUNT_CELLS);
    let bestD = 0;
    for (const e of kinOf(w.entities)) {
      const d = chord2(topo, k.node, e.node);
      if (d > r2 || (prey && d >= bestD) || !preyOf(w, k.tribe, e)) continue;
      prey = e;
      bestD = d;
    }
    k.target = prey ? prey.id : -1;
  }
  if (!prey) {
    k.state = KIN_IDLE;
    return;
  }
  const [ox, oy] = offsetTo(w, k, prey.node);
  const dist = isqrt(ox * ox + oy * oy);
  const reach = idiv(RAPTOR_DIVE_TENTHS * FX_ONE, 10);
  if (dist > reach) {
    k.state = KIN_MOVING;
    const step = Math.min(dist, idiv(KIN_SPEED * RAPTOR_SPEED, 100));
    const [f, fx2, fy2] = foldPosition(w.graph.n, k.face, k.x + idiv(ox * step, dist), k.y + idiv(oy * step, dist));
    k.face = f;
    k.x = fx2;
    k.y = fy2;
    k.node = nearestNode(w.graph, f, fx2, fy2);
    return;
  }
  k.state = KIN_IDLE;
  if (k.atkTimer > 0) return;
  k.atkTimer = RAPTOR_DIVE_TICKS;
  const fx: SpellEffect = { spell: SPELL_RAPTOR, tribe: k.tribe, caster: k.id, node: prey.node, timer: 0, nodes: [], order: [], data: [] };
  w.events.push({ type: 'raptorDive', unit: k.id, target: prey.id, node: prey.node });
  spellHurt(w, fx, prey, RAPTOR_DAMAGE, true);
}

// ---------------------------------------------------------------------------
// Ground left by spells

/** Ground a building can't stand on: mire, lava, or cooled lava not yet levelled. */
export function badGround(w: World, u: number): boolean {
  return w.terrain[u] !== GROUND_PLAIN;
}

/** Spell effects of one kind under way (for the client and the AI). */
export function effectsOf(w: World, spell: number): SpellEffect[] {
  return w.effects.filter((fx) => fx.spell === spell);
}

void GROUND_LAVA;
