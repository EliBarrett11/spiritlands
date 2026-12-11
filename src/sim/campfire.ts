// The Campfire (stage 9b): Kin dance round it for mana, and own units
// resting near it heal.
//
// - One per tribe (a site counts; CAMPFIRE_MAX). It is built like any other
//   building (buildings.ts has its size and cost).
// - Dance (command): the player's Kin walk to the spots in the ring round
//   the finished Campfire and dance there until given another order. Up to
//   CAMPFIRE_SPOTS dance at once, each on its own spot: the ring's points in
//   the middle of each side first (eight round a 2 x 2 footprint), then its
//   corners, in footprint order, skipping points that aren't free land.
//   Spots are handed out in that order to the Kin in the order the command
//   lists them, after those already dancing there; Kin beyond the free spots
//   are refused (they carry on with what they were doing).
// - Every dancing Kin adds CAMPFIRE_MANA_PER_DANCER hundredths of mana a
//   second to its tribe, through the same per-tick accumulator as prayer
//   (spirit.manaIncome).
// - Every CAMPFIRE_HEAL_TICKS ticks (on ticks that are a multiple of it), each
//   of the tribe's units that is resting (idle or dancing, and not panicking,
//   knocked down or sinking) within CAMPFIRE_HEAL_RANGE cells of a finished
//   Campfire's footprint heals CAMPFIRE_HEAL_PER_SECOND, up to its full health.
// - If the Campfire is wrecked or torn down, its dancers stop and go idle.
// - Stage 10, dancing in a ring: every DANCE_STEP_TICKS ticks (on ticks that
//   are a multiple of it), if every dancer of a Campfire is dancing on its
//   spot (none walking in or still stepping), they all step on to the next
//   spot round the ring (the ring's points in order round the fire, counting
//   only the dancing spots), walking at DANCE_STEP_SPEED per cent of their
//   pace. They stay KIN_DANCING while they step (with a path to walk: `pathIdx`
//   short of `path.length`), so the mana and healing rules are unchanged.

import {
  BT_CAMPFIRE, CAMPFIRE_HEAL_PER_SECOND, CAMPFIRE_HEAL_RANGE, CAMPFIRE_HEAL_TICKS, CAMPFIRE_SPOTS, footprintGrid,
  footprintPoint, sideLo, BUILDING_TYPES,
} from './buildings';
import { type Kin, type Lodge, KIND_KIN, KIND_LODGE, ROLE_EMBER, ROLE_KIN, ROLE_SPEAR, kinOf } from './entities';
import { chord2 } from './topology';
import type { PlayerId } from './commands';
import {
  type World, JOB_DANCE, JOB_NONE, KIN_DANCING, KIN_DEAD, KIN_DYING, KIN_IDLE, KIN_THROWN, KIN_MOVING, TASK_NONE, goIdleUnit, ownUnits, requestPath, stepsChord2,
  walkUnit, within,
} from './kin';
import { PATH_GOAL } from './pathfind';
import { free } from './solid';
import { MAX_HP } from './spirit';
import { lodgeById } from './lodges';

/** The tribe's Campfire (built, or a site; not a burning wreck), or null. */
export function campfireOf(w: World, tribe: number): Lodge | null {
  for (const e of w.entities.list) {
    if (e.kind === KIND_LODGE && !e.dead && !e.wreck && e.tribe === tribe && e.btype === BT_CAMPFIRE) return e;
  }
  return null;
}

/** The tribe's Campfires (built or sites; not burning wrecks), for the CAMPFIRE_MAX rule. */
export function campfireCount(w: World, tribe: number): number {
  let n = 0;
  for (const e of w.entities.list) {
    if (e.kind === KIND_LODGE && !e.dead && !e.wreck && e.tribe === tribe && e.btype === BT_CAMPFIRE) n++;
  }
  return n;
}

/** A finished, standing Campfire with this id, or null. */
function litCampfire(w: World, id: number): Lodge | null {
  const l = lodgeById(w, id);
  return l && l.btype === BT_CAMPFIRE && l.built && !l.wreck ? l : null;
}

/**
 * The dancing spots round a Campfire, in the order they are handed out: the
 * free land points of the ring just outside its footprint, those beside the
 * middle of a side first, then the corners (each in footprint order), at most
 * CAMPFIRE_SPOTS.
 */
export function campfireSpots(w: World, l: Lodge): number[] {
  const t = BUILDING_TYPES[l.btype]!;
  const a0 = sideLo(t.width) - 1, a1 = sideLo(t.width) + t.width;
  const b0 = sideLo(t.depth) - 1, b1 = sideLo(t.depth) + t.depth;
  const sides: number[] = [];
  const corners: number[] = [];
  // The ring: the footprint widened by one point on every side, less the footprint.
  for (let b = b0; b <= b1; b++) {
    for (let a = a0; a <= a1; a++) {
      const edgeA = a === a0 || a === a1, edgeB = b === b0 || b === b1;
      if (!edgeA && !edgeB) continue;
      const u = gridNode(w, l, a, b);
      if (u < 0 || !free(w, u)) continue;
      ((edgeA && edgeB) ? corners : sides).push(u);
    }
  }
  const out: number[] = [];
  for (const u of [...sides, ...corners]) if (!out.includes(u) && out.length < CAMPFIRE_SPOTS) out.push(u);
  return out;
}

/** Stage 10: dancers step on round the ring this often (ticks)... */
export const DANCE_STEP_TICKS = 40;
/** ...walking at this share (per cent) of their pace. */
export const DANCE_STEP_SPEED = 50;

/**
 * Stage 10: the Campfire's dancing spots in order round the ring (the ring's
 * points walked round from the back corner at the lowest offset: along the
 * back, up one side, along the front and down the other side).
 */
export function danceCycle(w: World, l: Lodge): number[] {
  const spots = new Set(campfireSpots(w, l));
  const t = BUILDING_TYPES[l.btype]!;
  const a0 = sideLo(t.width) - 1, a1 = sideLo(t.width) + t.width;
  const b0 = sideLo(t.depth) - 1, b1 = sideLo(t.depth) + t.depth;
  const order: [number, number][] = [];
  for (let a = a0; a < a1; a++) order.push([a, b0]);
  for (let b = b0; b < b1; b++) order.push([a1, b]);
  for (let a = a1; a > a0; a--) order.push([a, b1]);
  for (let b = b1; b > b0; b--) order.push([a0, b]);
  const out: number[] = [];
  for (const [a, b] of order) {
    const u = gridNode(w, l, a, b);
    if (u >= 0 && spots.has(u) && !out.includes(u)) out.push(u);
  }
  return out;
}

/** Whether a dancer is stepping to its next spot (it has a path left to walk). */
export function danceStepping(k: Kin): boolean {
  return k.state === KIN_DANCING && k.pathIdx < k.path.length;
}

/** Stage 10: every DANCE_STEP_TICKS, each Campfire's dancers all step on one spot round the ring. */
function stepDancers(w: World): void {
  if (w.tick % DANCE_STEP_TICKS !== 0) return;
  for (const e of w.entities.list) {
    if (e.kind !== KIND_LODGE || e.dead || e.wreck || !e.built || e.btype !== BT_CAMPFIRE) continue;
    const dancers = dancersOf(w, e);
    if (dancers.length === 0 || dancers.some((k) => k.state !== KIN_DANCING || danceStepping(k))) continue;
    const cycle = danceCycle(w, e);
    if (cycle.length < 2 || dancers.some((k) => !cycle.includes(k.jobNode))) continue;
    for (const k of dancers) {
      const next = cycle[(cycle.indexOf(k.jobNode) + 1) % cycle.length]!;
      k.jobNode = next;
      k.path = [next];
      k.pathIdx = 0;
      k.pathPending = 0;
      k.atNode = -1;
      k.goalNode = next;
      k.goalMode = PATH_GOAL;
      k.stopShort = 0;
      k.speedCap = DANCE_STEP_SPEED;
    }
  }
}

/** The unique node at footprint offset (a across, b deep) of a building, or -1 off its face. */
function gridNode(w: World, l: Lodge, a: number, b: number): number {
  const n = w.graph.n;
  const [gi, gj] = footprintPoint(l.gi, l.gj, l.facing, a, b);
  if (gi < 0 || gj < 0 || gi > n - 1 || gj > n - 1) return -1;
  return w.graph.topo.uniqueOf[(l.face * n + gj) * n + gi]!;
}

/** The tribe's Kin dancing (or on their way to dance) at a Campfire, in id order. */
export function dancersOf(w: World, l: Lodge): Kin[] {
  const out: Kin[] = [];
  for (const e of kinOf(w.entities)) if (!e.dead && e.job === JOB_DANCE && e.site === l.id) out.push(e);
  return out;
}

/**
 * Whether a unit can be sent to dance: a Kin, or (stage 9c) a Spearbearer or
 * an Emberthrower, on the same spots, for the same mana and by the same rules.
 */
export function canDance(k: Kin): boolean {
  return k.role === ROLE_KIN || k.role === ROLE_SPEAR || k.role === ROLE_EMBER;
}

/**
 * Dance: the player's Kin (stage 9c: and Spearbearers and Emberthrowers) among `units` go and dance at their tribe's
 * finished Campfire `campfire`, each on a free spot (see the head of this
 * file). Returns how many were sent.
 */
export function orderDance(w: World, player: PlayerId, units: unknown, campfire: unknown): number {
  if (typeof campfire !== 'number' || (campfire | 0) !== campfire) return 0;
  const l = litCampfire(w, campfire);
  if (!l) return 0;
  const tribe = w.tribes[l.tribe];
  if (!tribe || tribe.player !== player) return 0;
  // (Checked before ownUnits, which brings Kin out of their lodges.)
  const kin = ownUnits(w, player, units).filter((k) => canDance(k) && k.tribe === l.tribe);
  if (kin.length === 0) return 0;
  const spots = campfireSpots(w, l);
  // Those already dancing here (ordered again or not) keep their spots.
  const taken = new Set<number>();
  const staying = new Set<Kin>();
  for (const d of dancersOf(w, l)) {
    if (taken.has(d.jobNode)) continue;
    taken.add(d.jobNode);
    staying.add(d);
  }
  let sent = 0;
  for (const k of kin) {
    if (staying.has(k)) {
      sent++;
      continue;
    }
    const spot = spots.find((u) => !taken.has(u));
    if (spot === undefined) break; // the ring is full: the rest are refused
    taken.add(spot);
    startDance(w, k, l, spot);
    sent++;
  }
  return sent;
}

function startDance(w: World, k: Kin, l: Lodge, spot: number): void {
  k.orders = [];
  k.job = JOB_DANCE;
  k.site = l.id;
  k.jobNode = spot;
  k.jobTree = -1;
  k.task = TASK_NONE;
  k.target = -1;
  k.amove = -1;
  k.fightBack = 0;
  k.speedCap = 0;
  if (k.role !== ROLE_KIN) {
    // Stage 9c: a warrior leaves its guard post and any strike under way.
    k.post = -1;
    k.guard = 0;
    k.atkTimer = 0;
    k.backed = 0;
  }
  k.state = KIN_MOVING;
  requestPath(w, k, spot, PATH_GOAL, 0);
}

/**
 * Sends a Kin back to dance at Campfire `id` (after fleeing or fighting back),
 * on its old spot if still free, else the first free one. Returns whether it went.
 */
export function returnToDance(w: World, k: Kin, id: number, spot: number): boolean {
  const l = litCampfire(w, id);
  if (!l || l.tribe !== k.tribe) return false;
  const spots = campfireSpots(w, l);
  const taken = new Set<number>();
  for (const d of dancersOf(w, l)) if (d !== k) taken.add(d.jobNode);
  const to = spots.includes(spot) && !taken.has(spot) ? spot : spots.find((u) => !taken.has(u));
  if (to === undefined) return false;
  startDance(w, k, l, to);
  return true;
}

/** A dancer reached its spot: it dances, if the Campfire still stands. Returns whether it did. */
export function danceArrived(w: World, k: Kin): boolean {
  const l = litCampfire(w, k.site);
  if (!l || k.jobNode < 0 || !within(w.graph, k.node, k.jobNode, 15)) return false;
  k.state = KIN_DANCING;
  k.path = [];
  k.pathIdx = 0;
  return true;
}

/** One tick of a dancing Kin: it stops if its Campfire is gone, and steps round the ring (stage 10). */
export function updateDancing(w: World, k: Kin): void {
  if (!litCampfire(w, k.site)) {
    goIdleUnit(w, k);
    return;
  }
  if (k.pathIdx < k.path.length && walkUnit(w, k)) {
    k.speedCap = 0;
    k.path = [];
    k.pathIdx = 0;
  }
}

/** Dancers of a Campfire that is wrecked or torn down stop and go idle. */
export function stopDancers(w: World, l: Lodge): void {
  for (const e of kinOf(w.entities)) {
    if (e.dead || e.job !== JOB_DANCE || e.site !== l.id) continue;
    // (Stage 11b fix: a dancer dying or thrown keeps that; it isn't stood up again.)
    if (e.state === KIN_DYING || e.state === KIN_DEAD || e.state === KIN_THROWN || e.hp <= 0) {
      e.job = JOB_NONE;
      continue;
    }
    goIdleUnit(w, e);
  }
}

/** Whether a unit counts as resting for the Campfire's healing. */
function resting(k: Kin): boolean {
  return (k.state === KIN_IDLE || k.state === KIN_DANCING) && k.panic === 0 && k.stun === 0 && k.sink === 0 && k.hp > 0;
}

/** Healing round every finished Campfire, every CAMPFIRE_HEAL_TICKS ticks. */
export function updateCampfires(w: World): void {
  stepDancers(w);
  if (w.tick % CAMPFIRE_HEAL_TICKS !== 0) return;
  const fires: { tribe: number; feet: number[] }[] = [];
  for (const e of w.entities.list) {
    if (e.kind !== KIND_LODGE || e.dead || e.wreck || !e.built || e.btype !== BT_CAMPFIRE) continue;
    fires.push({ tribe: e.tribe, feet: footprintGrid(w.graph.topo, w.graph.n, e.face, e.gi, e.gj, e.btype, e.facing)! });
  }
  if (fires.length === 0) return;
  const r2 = stepsChord2(w.graph, CAMPFIRE_HEAL_RANGE * 10);
  const topo = w.graph.topo;
  for (const k of kinOf(w.entities)) {
    if (k.dead || k.kind !== KIND_KIN || k.tribe < 0 || !resting(k)) continue;
    const max = MAX_HP[k.role]!;
    if (k.hp >= max) continue;
    let near = false;
    for (const f of fires) {
      if (f.tribe !== k.tribe) continue;
      for (const u of f.feet) if (chord2(topo, k.node, u) <= r2) { near = true; break; }
      if (near) break;
    }
    if (near) k.hp = Math.min(max, k.hp + CAMPFIRE_HEAL_PER_SECOND);
  }
}
