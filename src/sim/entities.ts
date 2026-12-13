// Entity store and positions on the cube-sphere.
//
// Every entity has an integer id that is never reused, and the store keeps
// entities in id order, so every client updates them in the same order.
//
// A position is a face plus 16.16 grid coordinates on that face: x and y run
// from 0 to n - 1 in grid steps. Positions on a face edge describe the same
// point as the matching edge position on the neighbouring face, which is how
// units cross from face to face. Entities never store a height: it always
// comes from the terrain under them.

import { type Fx, FX_ONE } from './fixed';
import { planetIndex } from './planet';
import { aliasOnFace, type Graph } from './graph';

// Sizes, in thousandths of a grid step (about 2.5 world units). Guesses, tuned by eye.
/** Height of a standing Kin. */
export const KIN_HEIGHT_MILLI = 600;
/** Height of a fully grown orange tree. Other trees keep the same pixel scale. */
export const TREE_HEIGHT_MILLI = 1500;
/** Width of the Spirit Circle. */
export const CIRCLE_WIDTH_MILLI = 3000;
/** Width of one wood pile (the ground it takes up). */
export const WOODPILE_WIDTH_MILLI = 1300;
/**
 * Wood piles (stage 5e): every pile is the v4 woodpile picture, scaled by how
 * many logs are left. A full pile of 5 is about 0.6 of a Kin tall (base to the
 * top of the drawn logs) and never taller than a Kin; one log is about 0.35.
 * The ground a pile takes up stays the 5d rule (WOODPILE_WIDTH_MILLI spacing).
 */
export const LOG_LENGTH_MILLI = KIN_HEIGHT_MILLI;
export const LOG_THICK_MILLI = 50;
/** Drawn height of a pile by logs in it (0..5), base to the top of the logs. */
export const PILE_HEIGHT_MILLI: readonly number[] = [0, 210, 246, 282, 321, 360];
/** Width of a size 1 lodge (its footprint is 2 x 2 cells). Bigger sizes scale up a step each. */
export const LODGE_WIDTH_MILLI = 2300;

export const KIND_TREE = 1;
export const KIND_KIN = 2;
export const KIND_CIRCLE = 3;
export const KIND_WOODPILE = 4;
export const KIND_LODGE = 5;
/** Stage 11b: a canoe, built at a Dock; moves only on water (vehicles.ts). */
export const KIND_CANOE = 6;
/** Stage 11b: a balloon, built at a Balloon Lodge; flies straight over anything (vehicles.ts). */
export const KIND_BALLOON = 7;

export interface EntityBase {
  id: number;
  face: number;
  x: Fx;
  y: Fx;
  /** Nearest graph node (unique point) to the position. */
  node: number;
  /** Set when the entity is removed; it is dropped at the end of the tick. */
  dead: number;
}

export const TREE_ORANGE = 0;
export const TREE_SPIRIT = 1;
export const TREE_PINE = 2;

export interface Tree extends EntityBase {
  kind: typeof KIND_TREE;
  species: number;
  /** Logs left to chop (a full tree has LOGS_PER_TREE). */
  logs: number;
  /** 0 is a stump, 1 and 2 are young trees, 3 is fully grown. */
  growth: number;
  /** Ticks until the next growth step. */
  timer: number;
  /** Stage 8: ticks left burning after a fireball (then it is a stump). */
  burn: number;
}

/** What a unit is: a working Kin, the tribe's Spiritcaller, or a wild Wanderer (tribe -1). */
export const ROLE_KIN = 0;
export const ROLE_CALLER = 1;
export const ROLE_WANDERER = 2;
/** Trained at the unit lodges (stage 5e). Spearbearers fight (stage 6); the others only stand guard so far. */
export const ROLE_SPEAR = 3;
export const ROLE_EMBER = 4;
export const ROLE_TRUTH = 5;
export const ROLE_SHADE = 6;
/**
 * Stage 12: a Night Raptor (the spell, spellbook.ts): a flying spirit bird of
 * the caster's tribe. Not a follower or a warrior: it can't be ordered,
 * flies over anything, hunts on its own and leaves after RAPTOR_TICKS.
 */
export const ROLE_RAPTOR = 7;

/** Stage 12: whether a unit is a Night Raptor (it flies: no ground rules, no melee can reach it). */
export function isRaptor(k: { role: number }): boolean {
  return k.role === ROLE_RAPTOR;
}

/** Queued order kinds (Kin.orders, stage 8). */
export const ORDER_MOVE = 1;
export const ORDER_AMOVE = 2;
export const ORDER_ATTACK = 3;

export interface Kin extends EntityBase {
  kind: typeof KIND_KIN;
  /** Tribe index, or -1 for a Wanderer. */
  tribe: number;
  role: number;
  /** Health left (see MAX_HP). */
  hp: number;
  /**
   * Wanderers: ticks a Spiritcaller has stood close (conversion progress).
   * Spiritcaller: ticks until she respawns while dead.
   */
  convert: number;
  /** Spell being cast (SPELL_*, 0 for none), its target node and ticks into the cast (-1 while walking into range). */
  spell: number;
  spellNode: number;
  castTimer: number;
  /** While thrown: where the flight started and ends, in this face's 16.16 grid coordinates (may lie past its edges). */
  throwX0: Fx;
  throwY0: Fx;
  throwX1: Fx;
  throwY1: Fx;
  /** Face the throw coordinates are measured on. */
  throwFace: number;
  state: number;
  job: number;
  /** Tree being gathered from (GatherTree or automatic), or -1. */
  jobTree: number;
  /** Node ordered to walk to (MoveUnits), or -1. */
  jobNode: number;
  /** 1 while carrying a log. */
  carrying: number;
  /** Ticks left in the current wait or chop. */
  timer: number;
  /** Nodes to walk through; the unit is heading for path[pathIdx]. */
  path: number[];
  pathIdx: number;
  /** Node the unit is standing exactly on, or -1 between nodes. */
  atNode: number;
  /** 1 while a path search is queued or running. */
  pathPending: number;
  goalNode: number;
  goalMode: number;
  /** 1 to stop one node short of the goal (next to a tree or the wood pile). */
  stopShort: number;
  /** Lodge the Kin is inside (state KIN_HOME), or -1. */
  lodge: number;
  /** Lodge being built (JOB_BUILD) or walked home to (JOB_HOME), or -1. */
  site: number;
  /** Builder's current step (TASK_*). */
  task: number;
  /** What a builder was doing before it was called to a site, to go back to after. */
  prevJob: number;
  prevTree: number;
  // --- combat (stage 6)
  /** Entity being attacked (a unit or a building), or -1. */
  target: number;
  /** Ticks left in the current strike (counts down from ATTACK_TICKS; the hit lands part way). */
  atkTimer: number;
  /** Where a warrior stands guard and goes back to after a fight, or -1. */
  post: number;
  /** Attack-move destination, or -1. */
  amove: number;
  /** Cells within which an idle warrior picks a fight (0: the default, AUTO_RANGE). */
  guard: number;
  /** Ticks a fleeing Kin keeps away before going back to work. */
  flee: number;
  /** What a fleeing Kin was doing (JOB_*) and its tree, site or prayer spot, to go back to. */
  fleeJob: number;
  fleeRef: number;
  /** Tribe whose blow or spell last hurt this unit (-1: none), for kill counts (stage 7). */
  hitBy: number;
  // --- unit powers (stage 8)
  /** A Shade unseen by the enemy this tick (worked out at the start of each tick). */
  hidden: number;
  /** Ticks a Shade stays revealed after striking or sabotaging. */
  reveal: number;
  /** 1 while entranced by an enemy Truthsinger's chant this tick. */
  trance: number;
  /** A Truthsinger: 1 while chanting this tick; ticks her chant is stopped after being hurt (hush). */
  chant: number;
  hush: number;
  /** An Emberthrower has stepped back from the enemy at its side (once per close fight). */
  backed: number;
  /** Speed cap (per cent of a Kin's) while walking with a slower group; 0 for none. */
  speedCap: number;
  /** Queued orders (Shift): pairs of [ORDER_*, node or target id], run in turn. */
  orders: number[];
  // --- spells (stage 9)
  /** Ticks left panicking (Stinging Swarm): it runs from the cloud and does nothing else. */
  panic: number;
  /** Ticks left under a Spirit Ward: half damage, and no conversion, trance or hush. */
  ward: number;
  /** Ticks left sinking in a Sinking Mire (it dies at 0). */
  sink: number;
  /** Ticks left knocked down (Earthshake). */
  stun: number;
  // --- stage 9b
  /**
   * A Kin fighting back (it couldn't flee; combat.ts): ticks it will still
   * chase its attacker out of reach before giving up. 0 when not fighting back
   * (an ordered Kin's fight has 0 too).
   */
  fightBack: number;
  // --- stage 10 (orders.ts)
  /** Patrol (JOB_PATROL): the loop's nodes, walked in turn for ever, and the index of the one it is heading for. */
  patrol: number[];
  patrolIdx: number;
  /**
   * Stand ground (1) or not (0): a stance that lasts across orders until
   * turned off. The unit fights only what comes into its reach (melee reach,
   * or its throwing range) and never chases; an explicit Attack is still obeyed.
   */
  stand: number;
  /** Tick this unit was last hurt (healing waits HEAL_DELAY_TICKS after it; healing.ts). */
  hurtTick: number;
  /** Stage 11b: the canoe or balloon this unit is aboard (KIN_ABOARD), or -1. */
  vehicle: number;
  /**
   * Stage 11b: ticks left before a unit thrown into deep water (no land within
   * one step) drowns; 0 when not in deep water (vehicles.ts, the water rule).
   */
  drown: number;
  // --- stage 12 (spells)
  /** Ticks left under a Mist Veil: hidden from the enemy as a Shade is (combat.prepareCombat); striking ends it. */
  veil: number;
  /**
   * Trance Song: ticks left fighting for another tribe, and the tribe it goes
   * back to then (-1 when not entranced). `tribe` is the tribe it fights for meanwhile.
   */
  song: number;
  songTribe: number;
}

export interface Building extends EntityBase {
  kind: typeof KIND_CIRCLE;
  tribe: number;
  /** Which way the front faces (see Lodge.facing); fixed for the Spirit Circle. */
  facing: number;
}

/** A small pile of logs (1 to PILE_MAX) near a tribe's base. */
export interface WoodPile extends EntityBase {
  kind: typeof KIND_WOODPILE;
  tribe: number;
  logs: number;
}

/**
 * Any building the Build tool places (the hut, the unit lodges, the tower):
 * `btype` indexes BUILDING_TYPES (buildings.ts).
 */
export interface Lodge extends EntityBase {
  kind: typeof KIND_LODGE;
  tribe: number;
  btype: number;
  /** Health: Spearbearers wear it down (stage 6); at 0 it burns and collapses. */
  hp: number;
  /**
   * Stage 10: derived from the line (kept for readers): Kin in the line plus
   * the one in training, if any. Updated every tick.
   */
  queue: number;
  /** Ticks left on the unit in training (0: none inside). */
  trainTimer: number;
  /** Stage 10: the id the Kin inside had (it is gone from the entities while in training), or -1. */
  trainee: number;
  /** The footprint's anchor grid point (offset 0, 0; on `face`). */
  gi: number;
  gj: number;
  /** 0 while under construction, 1 when finished. */
  built: number;
  /** Construction step: LODGE_LEVEL, LODGE_HAUL or LODGE_BUILD. */
  phase: number;
  /** Height the footprint is levelled to (builders jump on its points, stage 10). */
  levelTarget: number;
  /** Wood brought to the site so far. */
  delivered: number;
  /** Building work done (see BUILD_WORK). */
  progress: number;
  /** Expected ground height of each footprint node; sculpting too far from it wrecks the lodge. */
  ground: number[];
  /** Kin living inside. */
  occupants: number;
  breedTimer: number;
  /** Ticks left burning after being wrecked (0 if not wrecked). */
  wreck: number;
  /** Node Kin go in and out by. */
  door: number;
  /**
   * Which way the door points along the face's grid: 0 = +i, 1 = +j, 2 = -i,
   * 3 = -j (FACING_DIRS). Each step is a quarter turn.
   */
  facing: number;
  /** Builders working at the site this tick (counted during the Kin update). */
  workers: number;
  /** Stage 8: ticks left burning (fireballs, sabotage), and the damage still to come from it. */
  fire: number;
  fireDmg: number;
  /** Stage 8: the unit inside a Lookout Tower, or -1. */
  garrison: number;
  /**
   * Stage 10: the training line at a unit lodge: Kin ids, front first (walking
   * to their spot or standing on it; trainline.ts). The front one goes in.
   */
  line: number[];
}

/** Stage 11b vehicle states (Vehicle.state). */
/** Waiting: at its Dock's pier or tethered by its Balloon Lodge, or stopped somewhere. */
export const VEH_IDLE = 0;
/** Sailing or flying toward `path`/its target. */
export const VEH_MOVING = 1;
/** Unloading: a canoe sailing to the shore to put passengers off, a balloon lowering (`timer` counts down). */
export const VEH_UNLOADING = 2;
/** Destroyed: a canoe sinking or a balloon falling (`timer` counts down, then it is removed). */
export const VEH_WRECKED = 3;

/** Most passengers a canoe holds. */
export const CANOE_SEATS = 6;
/** Most passengers a balloon holds. */
export const BALLOON_SEATS = 4;

/**
 * Stage 11b: a canoe (KIND_CANOE) or a balloon (KIND_BALLOON). The contract
 * the client draws from; the rules are in vehicles.ts.
 */
export interface Vehicle extends EntityBase {
  kind: typeof KIND_CANOE | typeof KIND_BALLOON;
  tribe: number;
  hp: number;
  /** Kin ids aboard, in boarding order (seat order). Aboard Kin are in KIN_ABOARD with `vehicle` set. */
  passengers: number[];
  /** VEH_IDLE, VEH_MOVING, VEH_UNLOADING or VEH_WRECKED. */
  state: number;
  /** Ticks left in the current state where it counts down (lowering, sinking, falling), else 0. */
  timer: number;
  /** The Dock or Balloon Lodge that built it (it waits there when new), or -1 if gone. */
  home: number;
  /** A canoe's water path (node ids), heading for path[pathIdx]; a balloon's single goal node in path[0]. */
  path: number[];
  pathIdx: number;
  /** Where it is heading as a unit step on the face grid, x and y in 16.16 (0, 0 when still); the client turns the picture to it. */
  dirX: Fx;
  dirY: Fx;
  // --- added by the sim (stage 11b), all in the checksum
  /** The node it is going to (a canoe's path goal, a balloon's path[0]), or -1. */
  goal: number;
  /** A canoe: 1 while its water path search is queued or running (shares the land paths' per-tick budget). */
  pathPending: number;
  /** A canoe: the node it sits exactly on, or -1 between nodes (as Kin.atNode, for crossing face edges). */
  atNode: number;
  /** While unloading: the passengers to put off (Unload's `units`); empty means everyone. */
  drop: number[];
  /**
   * A balloon's height above the ground, 0 (resting on the ground) to
   * BALLOON_ALT_FULL (100, flying: about 6 Kin heights up). Rises 5 a tick
   * while it flies off, falls with `timer` while lowering or falling. Canoes: 0.
   */
  alt: number;
  /** Tribe that last damaged it (-1: none), for the kill credit of its passengers. */
  hitBy: number;
}

export type Entity = Tree | Kin | Building | Lodge | WoodPile | Vehicle;

export interface EntityStore {
  nextId: number;
  /** Live entities in id order. */
  list: Entity[];
  byId: Map<number, Entity>;
  /** Times the list has been compacted (keeps kinOf's cache honest). */
  compactions: number;
}

export function createEntityStore(): EntityStore {
  return { nextId: 1, list: [], byId: new Map(), compactions: 0 };
}

/**
 * Stage 8: the Kin in the list (every unit, dead or not), in the same order,
 * so combat's target searches needn't step over every tree. The list only
 * ever grows at the end between compactions, so the cache just catches up.
 */
const kinCache = new WeakMap<EntityStore, { compactions: number; upTo: number; kin: Kin[] }>();
export function kinOf(store: EntityStore): readonly Kin[] {
  let c = kinCache.get(store);
  if (!c || c.compactions !== store.compactions || c.upTo > store.list.length) {
    c = { compactions: store.compactions, upTo: 0, kin: [] };
    kinCache.set(store, c);
  }
  const list = store.list;
  for (let i = c.upTo; i < list.length; i++) {
    const e = list[i]!;
    if (e.kind === KIND_KIN) c.kin.push(e);
  }
  c.upTo = list.length;
  return c.kin;
}

/**
 * Stage 11b: the canoes and balloons in the list (wrecked ones too), in the
 * same order, cached like kinOf (vehicles are few: searches over them are cheap).
 */
const vehicleCache = new WeakMap<EntityStore, { compactions: number; upTo: number; list: Vehicle[] }>();
export function vehiclesOf(store: EntityStore): readonly Vehicle[] {
  let c = vehicleCache.get(store);
  if (!c || c.compactions !== store.compactions || c.upTo > store.list.length) {
    c = { compactions: store.compactions, upTo: 0, list: [] };
    vehicleCache.set(store, c);
  }
  const list = store.list;
  for (let i = c.upTo; i < list.length; i++) {
    const e = list[i]!;
    if (e.kind === KIND_CANOE || e.kind === KIND_BALLOON) c.list.push(e);
  }
  c.upTo = list.length;
  return c.list;
}

/** Adds an entity (its id is assigned here) and returns it. */
export function addEntity<T extends Entity>(store: EntityStore, e: Omit<T, 'id'>): T {
  const full = { ...e, id: store.nextId++ } as T;
  store.list.push(full);
  store.byId.set(full.id, full);
  return full;
}

export function removeEntity(store: EntityStore, e: Entity): void {
  e.dead = 1;
  store.byId.delete(e.id);
}

/** Drops removed entities from the list, keeping id order. */
export function compactEntities(store: EntityStore): void {
  let k = 0;
  for (const e of store.list) if (!e.dead) store.list[k++] = e;
  store.list.length = k;
  store.compactions++;
}

// --- positions

/** Grid coordinates (16.16) of a node on a face. The node must lie on that face. */
export function nodeCoords(graph: Graph, u: number, face: number): [Fx, Fx] {
  const g = aliasOnFace(graph, u, face);
  const n = graph.n;
  const rem = g - face * n * n;
  const j = Math.floor(rem / n);
  return [(rem - j * n) * FX_ONE, j * FX_ONE];
}

/** First face a node lies on. */
export function nodeFace(graph: Graph, u: number): number {
  return Math.floor(graph.g0[u]! / (graph.n * graph.n));
}

/** Nearest node to a position. */
export function nearestNode(graph: Graph, face: number, x: Fx, y: Fx): number {
  const H = graph.n - 1;
  let i = (x + (FX_ONE >> 1)) >> 16;
  let j = (y + (FX_ONE >> 1)) >> 16;
  if (i < 0) i = 0; else if (i > H) i = H;
  if (j < 0) j = 0; else if (j > H) j = H;
  return graph.topo.uniqueOf[planetIndex(graph.n, face, i, j)]!;
}

/** Places an entity exactly on a node, offset by (jx, jy) grid steps in 16.16, kept on the face. */
export function placeAtNode(graph: Graph, e: EntityBase, u: number, jx: Fx = 0, jy: Fx = 0): void {
  const face = nodeFace(graph, u);
  const [x, y] = nodeCoords(graph, u, face);
  const max = (graph.n - 1) * FX_ONE;
  e.face = face;
  e.x = Math.min(max, Math.max(0, (x + jx) | 0));
  e.y = Math.min(max, Math.max(0, (y + jy) | 0));
  e.node = nearestNode(graph, e.face, e.x, e.y);
}
