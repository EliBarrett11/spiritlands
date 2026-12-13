// The tribe and its Kin: placement at the start of a match, the Kin state
// machine (gathering, building, going home), walking along paths, and the
// MoveUnits / GatherTree orders.

import type { LodgeMemory } from './fog';
import { type Fx, FX_ONE, idiv, isqrt } from './fixed';
import { type Rng, rngInt, rngRange } from './rng';
import { type Graph, MAX_NEIGHBOURS, aliasOnFace, bfs } from './graph';
import { chord2 } from './topology';
import {
  type Pathfinder, MAX_CLIMB, PATH_GOAL, PATH_TO_LAND, enqueuePath, nodeHeight, restartActive, runPathfinder,
} from './pathfind';
import {
  type Building, type EntityStore, type Kin, type Lodge, type Tree, KIND_CANOE, KIND_CIRCLE, KIND_KIN, KIND_LODGE, KIND_TREE,
  ROLE_CALLER, ROLE_EMBER, ROLE_KIN, ROLE_TRUTH, ROLE_WANDERER, ORDER_MOVE,
  addEntity, isRaptor, nearestNode, nodeCoords, nodeFace, placeAtNode,
} from './entities';
import {
  PILE_MAX, START_PILES, addWood, dropLog, dropTarget, hasWoodRoom, nearestPileWithLogs, pileAt, pilesOf, removeSunkPiles,
  takeFromPile,
} from './woodpiles';
import {
  CIRCLE_FACING, LEVEL_JUMP_TICKS, LODGE_BUILD, LODGE_HAUL, LODGE_LEVEL, capacityOf, checkLodgeGround, costOf, createLodge,
  levelLanded, levelPoint, lodgeById, startingLodgeSpot,
} from './lodges';
import { lineArrived } from './trainline';
import { footprintGrid } from './buildings';
import { FOREST_FAIR_STEPS, TREE_FULL, evenForests, generateTrees, takeLog, goodTreeSpot, removeSunkTrees } from './trees';
import {
  MANA_START, MAX_HP, casterArrived, foldPosition, isActive, isWorker, spawnCaller, startPraying, unfoldNode,
  updateBody, updateCaster, updateConversion, updateWandererIdle, drinkArrived, updateDrinking,
} from './spirit';
import type { PlayerId } from './commands';
import { evictUnits, nearestFree, refreshBlocked } from './solid';
import { busy, exitTower, isWarrior, nextQueued, prepareCombat, resolveCombat, towerArrived, updateCombat } from './combat';
import { UNITS } from './units';
import { type TribeStats, newStats } from './outcome';
import type { Missile, PendingConvert, PendingHit } from './combat';
import { type SpellEffect, addQueuedEffects, updatePanic, updateRaptor, updateSink } from './spellbook';
import { SPELL_COUNT, START_CHARGING } from './spells';
import { danceArrived, updateDancing } from './campfire';
import { boardArrived, canoePathFound, canoePathRequest, updateDrowning } from './vehicles';

/** Kin in a new tribe. */
export const KIN_START = 10;
/** Walking speed on flat land, in grid steps per tick (16.16). About 1.4 steps a second. */
export const KIN_SPEED: Fx = 9175;
/** Ticks of chopping per log (3 seconds). */
export const CHOP_TICKS = 30;
/**
 * Ticks per axe stroke (stage 5d): a log takes CHOP_TICKS / CHOP_STRIKE_TICKS
 * strokes, and a stroke lands each time CHOP_TICKS - timer reaches a multiple
 * of it. The sim doesn't use it; the client times the chop animation by it.
 */
export const CHOP_STRIKE_TICKS = 10;
/** Most Kin chopping (or heading to chop) one tree. */
export const MAX_CHOPPERS = 2;
/** Builders fetching logs look for trees this many steps from the site. */
export const BUILDER_TREE_RADIUS = 14;
/** Idle Kin look for trees this many steps from home. */
export const AUTO_GATHER_RADIUS = 10;
/** After a tree is used up, gatherers look for another this many steps away. */
export const NEXT_TREE_RADIUS = 8;
/** Idle Kin wander this many steps around home. */
export const WANDER_RADIUS = 4;
/** Kin further than this from home count as away (they wander where they are). */
export const HOME_RADIUS = 12;
/** Ticks an idle Kin waits between decisions (random in this range). */
export const IDLE_MIN = 20;
export const IDLE_MAX = 60;
/** Most units one order can carry. */
export const MAX_ORDER_UNITS = 1000;

export const KIN_IDLE = 0;
export const KIN_MOVING = 1;
export const KIN_CHOPPING = 2;
export const KIN_CARRYING = 3;
export const KIN_WADING = 4;
/** Inside a lodge (hidden). */
export const KIN_HOME = 5;
/** Working at a building site: levelling, waiting for wood, or building. */
export const KIN_BUILDING = 6;
/** Kneeling in prayer at the Spirit Circle. */
export const KIN_PRAYING = 7;
/** The Spiritcaller casting a spell. */
export const KIN_CASTING = 8;
/** Flying through the air (thrown by a Spirit Bolt). */
export const KIN_THROWN = 9;
/** Playing the death animation; then removed (or, for the Spiritcaller, dead until she respawns). */
export const KIN_DYING = 10;
/** The Spiritcaller, dead and hidden, waiting to respawn. */
export const KIN_DEAD = 11;
/** In melee, striking (stage 6); an Emberthrower throwing (stage 8). */
export const KIN_FIGHTING = 12;
/** Stage 8: inside a Lookout Tower (drawn on its platform, can't be hit). */
export const KIN_TOWER = 13;
/** Stage 8: a Truthsinger chanting. */
export const KIN_CHANTING = 14;
/** Stage 8: a Shade kneeling at an enemy wall. */
export const KIN_SABOTAGE = 15;
/** Stage 9b: a Kin dancing round its tribe's Campfire (campfire.ts). */
export const KIN_DANCING = 16;
/**
 * Stage 10: a builder jumping on a footprint point to level it (`timer` counts
 * the jump down from LEVEL_JUMP_TICKS, `jobNode` is the point).
 */
export const KIN_LEVELLING = 17;
/** Stage 10: standing in a unit lodge's training line on its spot (`jobNode`; `site` is the lodge). */
export const KIN_QUEUING = 18;
/** Stage 11b: aboard a canoe or balloon (`vehicle` is its id); positioned with it, can't act or be targeted. */
export const KIN_ABOARD = 19;
/** Stage 11b: a Wanderer drinking at the water's edge (`timer` counts down; `jobNode` is the water node it faces). */
export const KIN_DRINKING = 20;

export const JOB_NONE = 0;
export const JOB_MOVE = 1;
export const JOB_GATHER = 2;
export const JOB_BUILD = 3;
export const JOB_HOME = 4;
/** Sent to pray at the Spirit Circle (stays until given another order). */
export const JOB_PRAY = 5;
/** Before stage 10: called to a unit lodge's door to be trained. No unit gets it now (see JOB_TRAINLINE). */
export const JOB_TRAIN = 6;
/** Stage 6: attacking a given target (Attack). */
export const JOB_ATTACK = 7;
/** Stage 6: walking somewhere, fighting what is met on the way (AttackMove). */
export const JOB_AMOVE = 8;
/** Stage 6: running from an enemy warrior to the Spirit Circle. */
export const JOB_FLEE = 9;
/** Stage 8: walking to a Lookout Tower's door to go up. */
export const JOB_TOWER = 10;
/** Stage 9b: sent to dance at the Campfire (walks to its spot, dances until given another order). */
export const JOB_DANCE = 11;
/** Stage 10: in a unit lodge's training line (walking to its spot, or KIN_QUEUING on it; trainline.ts). */
export const JOB_TRAINLINE = 12;
/** Stage 10: guarding the tribe's Spiritcaller (orders.ts). */
export const JOB_GUARDCALLER = 13;
/** Stage 10: walking a patrol loop for ever, fighting what it meets (orders.ts). */
export const JOB_PATROL = 14;
/** Stage 11b: walking to a canoe or balloon (`site` is its id, `jobNode` the shore point) to climb in (vehicles.ts). */
export const JOB_BOARD = 15;
/** Stage 11b: a Wanderer walking to the water's edge to drink (`site` is the water node; `post` keeps its group home). */
export const JOB_DRINK = 16;

/** Builder steps. */
export const TASK_NONE = 0;
export const TASK_TO_SITE = 1;
export const TASK_FETCH_PILE = 2;
export const TASK_FETCH_TREE = 3;
export const TASK_DELIVER = 4;
/** Taking a log the site didn't need back to a pile. */
export const TASK_RETURN = 5;
/** Stage 10: walking to a footprint point to jump on it (levelling). */
export const TASK_LEVEL = 6;

/** What a Kin is carrying: nothing, a log fresh from a tree, or a log taken from a pile. */
export const CARRY_NONE = 0;
export const CARRY_TREE = 1;
export const CARRY_PILE = 2;

export interface Tribe {
  id: number;
  player: PlayerId;
  homeNode: number;
  /** Entity id of the Spirit Circle. */
  circle: number;
  /** Logs in all the tribe's piles (always the sum of the piles). */
  wood: number;
  /** Wood taken from piles for building and growing, in total. */
  woodUsed: number;
  /** Logs lost when their pile sank under water, in total. */
  woodLost: number;
  /**
   * Stage 12: spare mana in hundredths (income with no charging spell to go
   * to; at most RESERVE_CAP), and the income carried over between ticks
   * (hundredths x ticks per second).
   */
  reserve: number;
  manaAcc: number;
  /** Stage 12, per spell (by SPELL_*): 1 while charging, mana toward the next charge (hundredths), and charges stored. */
  charging: number[];
  progress: number[];
  charges: number[];
  /** Stage 12: hundredths left over from sharing the income equally between the charging spells, carried to the next tick. */
  shareRem: number;
  /** Entity id of the tribe's Spiritcaller (-1 for none). */
  caller: number;
  /** Tick the tribe was defeated on (-1 while it stands; stage 7). */
  defeated: number;
  /** Training time in per cent of normal (the Hard rival trains faster). */
  trainPercent: number;
  /** Stage 13: the tribe's colour (COLOUR_* in tribes.ts; the client names it). */
  colour: number;
  /** Stage 13: the AI difficulty playing this tribe (DIFF_*), or -1 for a human (AI_HUMAN). */
  ai: number;
  /** End-of-match stats (outcome.ts). */
  stats: TribeStats;
  /** Stage 9: per spell (by SPELL_*): casts released, units it killed, buildings it wrecked. */
  spellCasts: number[];
  spellKills: number[];
  spellWrecks: number[];
}

/** Things that happened during a tick, for the renderer. Not part of the checksum. */
export type SimEvent =
  | { type: 'log'; unit: number; tree: number }
  | { type: 'wood'; unit: number; tribe: number; pile: number }
  | { type: 'pileSunk'; pile: number; node: number }
  | { type: 'treeSunk'; tree: number }
  | { type: 'placeFailed'; player: PlayerId }
  | { type: 'sitePlaced' | 'siteCancelled' | 'siteWood' | 'lodgeDone' | 'lodgeWrecked' | 'lodgeGone';
    lodge: number; node: number }
  | { type: 'birth'; lodge: number; unit: number; node: number }
  | { type: 'trainQueued' | 'trainFailed' | 'trainStart'; lodge: number; node: number }
  | { type: 'trained'; lodge: number; unit: number; node: number }
  /** Stage 14a: a unit lodge was wrecked while training: the Kin inside (`unit`, a new entity) comes out of the door, still a Kin. */
  | { type: 'trainCancelled'; lodge: number; unit: number; node: number }
  | { type: 'castStart'; unit: number; spell: number; node: number }
  | { type: 'spellRelease'; unit: number; spell: number; node: number; from: number; tribe: number }
  | { type: 'fizzle'; unit: number; node: number }
  | { type: 'boltHit' | 'splash' | 'bridgeDone'; node: number }
  | { type: 'hit'; unit: number; damage: number; by: number }
  | { type: 'buildingHit'; lodge: number; damage: number; by: number; node: number }
  | { type: 'staff'; unit: number; target: number; node: number }
  | { type: 'flee'; unit: number; node: number }
  | { type: 'landed' | 'respawn'; unit: number; node: number }
  | { type: 'death'; unit: number; role: number; node: number; tribe: number; killer: number }
  | { type: 'defeated'; tribe: number }
  | { type: 'matchOver'; winner: number }
  /**
   * A unit joins a tribe: a Wanderer won by a Spiritcaller (`from` -1, `by`
   * the caller), or any unit won by a Truthsinger's chant (stage 8; `by` the singer).
   */
  | { type: 'converted'; unit: number; tribe: number; node: number; from: number; role: number; by: number; chant: boolean }
  // --- stage 8
  /** A fireball or spear leaves the hand (`kind` MISSILE_*), to land on `node` after `flight` ticks. */
  | { type: 'throw'; unit: number; kind: number; from: number; node: number; target: number; flight: number; tribe: number }
  /** A fireball lands (`hit`: on a unit or building squarely) or a spear strikes. */
  | { type: 'missileHit'; kind: number; node: number; hit: boolean; tribe: number }
  | { type: 'treeBurn'; tree: number; node: number }
  /** A Shade kneels at a wall, and (6 s later) sets it alight. */
  | { type: 'sabotageStart' | 'sabotage'; unit: number; lodge: number; node: number; tribe: number }
  /** A Shade the enemy couldn't see is seen. */
  | { type: 'revealed'; unit: number; node: number }
  /** A Truthsinger's chant stopped by a blow. */
  | { type: 'hushed'; unit: number; node: number }
  | { type: 'towerIn' | 'towerOut'; unit: number; lodge: number; node: number }
  /** An Emberthrower steps back from an enemy at its side. */
  | { type: 'stepBack'; unit: number; node: number }
  // --- stage 11b: vehicles and drinking
  /** A canoe or balloon is finished (`kind` KIND_CANOE or KIND_BALLOON), or its build was queued, started or refused (no wood, at the limit). */
  | { type: 'vehicleQueued' | 'vehicleStart' | 'vehicleBuilt' | 'vehicleFailed'; vehicle: number; lodge: number; kind: number; tribe: number; node: number }
  /** A unit climbs into or steps off a vehicle. */
  | { type: 'boarded' | 'unloaded'; unit: number; vehicle: number; node: number }
  /** A vehicle is hit (as buildingHit). */
  | { type: 'vehicleHit'; vehicle: number; damage: number; by: number; node: number }
  /** A canoe starts sinking or a balloon starts falling (at 0 hp), and later is gone. */
  | { type: 'vehicleWrecked' | 'vehicleGone'; vehicle: number; kind: number; tribe: number; node: number }
  /** A balloon can't unload: no free land under it. */
  | { type: 'nowhereToLand'; vehicle: number; tribe: number; node: number }
  /** A unit falls into deep water, climbs out of it, or drowns. */
  | { type: 'inWater' | 'climbedOut' | 'drowned'; unit: number; node: number }
  /** A Wanderer starts drinking at `node` (facing the water node `water`). */
  | { type: 'drinkStart'; unit: number; node: number; water: number }
  // --- stage 9: spells
  /**
   * Stage 12: on the match's first tick, once per tribe: the client shows
   * "Right-click a spell to charge it" (it replaces stage 9's tierUp alerts).
   */
  | { type: 'chargeHint'; tribe: number }
  /** Stage 12: a spell stored a charge (`charges` now). */
  | { type: 'charged'; tribe: number; spell: number; charges: number }
  /** Stage 12: Call of Kin landed (`count` Wanderers joined; each also has its 'converted' event). */
  | { type: 'callOfKin'; node: number; tribe: number; count: number }
  /** Stage 12: a unit is veiled by Mist Veil, or its veil ends (wore off or it struck). */
  | { type: 'veiled' | 'veilEnd'; unit: number; node: number }
  /** Stage 12: Trance Song: a unit now fights for `tribe` (from `from`); the song ends and it is back with `tribe`. */
  | { type: 'entranced'; unit: number; node: number; tribe: number; from: number }
  | { type: 'tranceEnd'; unit: number; node: number; tribe: number }
  /** Stage 12: Sea's Hunger has sunk its ground (the water rule takes those in it now). */
  | { type: 'hungerDone'; node: number; tribe: number }
  /** Stage 12: an Ember Rain stone lands. */
  | { type: 'emberStone'; node: number; tribe: number }
  /** Stage 12: an Earthshake fissure at sea level lets the water in (`spread`: the land beside it sank too). */
  | { type: 'fissureFlood'; node: number; tribe: number; spread: boolean }
  /** Stage 12: a spell set a building alight (Earthshake's fissures, Ember Rain) without wrecking it. */
  | { type: 'spellBurn'; spell: number; tribe: number; lodge: number; node: number }
  /** Stage 12: a Night Raptor appears, dives on `target`, or leaves when its time is up (killed: a 'death'). */
  | { type: 'raptorSpawn' | 'raptorGone'; unit: number; node: number; tribe: number }
  | { type: 'raptorDive'; unit: number; target: number; node: number }
  /** Stage 12: a thrown unit landed far below where it was thrown from (`damage` taken). */
  | { type: 'fell'; unit: number; node: number; damage: number }
  /** A unit (or building) a spell killed (or wrecked), for the per-spell counts. */
  | { type: 'spellKill'; spell: number; tribe: number; unit: number; node: number }
  | { type: 'spellWreck'; spell: number; tribe: number; lodge: number; node: number }
  | { type: 'skyStrike' | 'lavaFlow'; node: number; tribe: number }
  | { type: 'panic' | 'warded' | 'sinking' | 'knockdown' | 'whirlThrow'; unit: number; node: number }
  | { type: 'uproot'; tree: number; node: number }
  // --- stage 9b
  /** A Kin that couldn't flee turns on the enemy that struck it (combat.ts). */
  | { type: 'fightBack'; unit: number; target: number; node: number }
  // --- stage 10
  /** A builder landed a levelling jump on footprint point `node` of site `lodge`, moving it one step toward level. */
  | { type: 'levelJump'; lodge: number; node: number; unit: number };

export interface World {
  /** The tick being played (used to take turns between tribes where one must go first). */
  tick: number;
  graph: Graph;
  heights: Int32Array;
  rng: Rng;
  entities: EntityStore;
  tribes: Tribe[];
  pathfinder: Pathfinder;
  events: SimEvent[];
  /** Grid indices whose height changed this tick (sculpting and levelling). */
  lastChanged: number[];
  /** Unique points sculpting may not change (under the Spirit Circle and wood pile). */
  locked: Uint8Array;
  /**
   * Unique points inside a building (stage 5d): walls for the pathfinder.
   * Derived from the entities by refreshBlocked, so not part of the checksum.
   */
  blocked: Uint8Array;
  /** Spells under way (bolts in flight, bridges rising). */
  effects: SpellEffect[];
  /** Stage 8: fireballs and spears in the air (part of the state). */
  missiles: Missile[];
  /**
   * Stage 8: during the unit update, blows are collected here and dealt all
   * at once after it (so neither tribe strikes first), as are conversions.
   * Null outside the unit update. Not part of the state.
   */
  hits: PendingHit[] | null;
  converts: PendingConvert[];
  /**
   * Stage 9: the ground spells leave on each graph node (GROUND_* in
   * spells.ts: mire, lava, cooled rock). Part of the state.
   */
  terrain: Uint8Array;
  /** Spells released this tick, added to `effects` in cast order after the unit update (empty between ticks). */
  newEffects: SpellEffect[];
  /** Points a spell changed the height of this tick, and which (not state: for crediting wrecks). */
  spellTouch: Map<number, { spell: number; tribe: number }>;
  /** Stage 9b: the Dock and Balloon Lodge may be placed (MatchOptions.comingSoon; off when missing). */
  comingSoon?: boolean;
  /**
   * Stage 10, fog of war (fog.ts): per tribe, per graph node, FOG_*; whether
   * fog is on; and each tribe's last-seen enemy buildings. Missing: no fog
   * (everything is visible to everyone).
   */
  fog?: Uint8Array[];
  fogOn?: boolean;
  memory?: LodgeMemory[][];
}

// --- small helpers

function h(w: World, u: number): number {
  return nodeHeight(w.graph, w.heights, u);
}

/** Squared chord length of `tenths` / 10 typical grid steps (a typical step is 4/5 of the longest). */
export function stepsChord2(graph: Graph, tenths: number): number {
  const c = idiv(graph.maxStepChord * 4 * tenths, 50);
  return c * c;
}

/** True if node `a` is within `tenths` / 10 typical grid steps of node `b`. */
export function within(graph: Graph, a: number, b: number, tenths: number): boolean {
  return chord2(graph.topo, a, b) <= stepsChord2(graph, tenths);
}

function treeById(w: World, id: number): Tree | null {
  const e = w.entities.byId.get(id);
  return e && e.kind === KIND_TREE && !e.dead ? e : null;
}

function usable(t: Tree | null): t is Tree {
  return !!t && !t.dead && t.growth === TREE_FULL && t.logs > 0;
}

/** Face shared by two neighbouring nodes, or -1. */
function edgeFace(graph: Graph, a: number, b: number): number {
  const base = a * MAX_NEIGHBOURS;
  for (let s = 0; s < graph.count[a]!; s++) if (graph.nbr[base + s] === b) return graph.nbrFace[base + s]!;
  return -1;
}

// --- placing a tribe

/** Sets the ground around a node to one height (all aliases), easing the ring just outside. */
function flattenAround(w: World, centre: number, steps: number, target: number): void {
  const { graph, heights } = w;
  const topo = graph.topo;
  const inner = stepsChord2(graph, steps * 10 + 5);
  const outer = stepsChord2(graph, steps * 10 + 15);
  bfs(graph, centre, steps + 2, (u) => {
    const d2 = chord2(topo, centre, u);
    if (d2 > outer) return true;
    const cur = h(w, u);
    const next = d2 <= inner ? target : (cur + target) >> 1;
    for (let k = topo.aliasStart[u]!; k < topo.aliasStart[u + 1]!; k++) heights[topo.aliasList[k]!] = next;
    return true;
  });
}

/**
 * A good flat, inland spot for a village: deterministic for a given planet.
 * With `awayFrom` (another village's node), the spot is the farthest from it
 * among the good ones (scoring at least 3/4 of the best), ties to the better
 * score, then the lowest node.
 */
export function findHomeSpot(graph: Graph, heights: Int32Array, awayFrom = -1): number {
  const N = graph.topo.uniqueCount;
  const H = (u: number) => nodeHeight(graph, heights, u);
  const cands: number[] = [];
  const scores: number[] = [];
  let best = -1;
  let bestScore = -0x7fffffff;
  for (let u = 0; u < N; u += 3) {
    const hc = H(u);
    if (hc < 6 || hc > 40) continue;
    let ok = true;
    let rough = 0;
    bfs(graph, u, 4, (v) => {
      const hv = H(v);
      if (hv < 4) ok = false;
      rough += hv > hc ? hv - hc : hc - hv;
      return ok;
    });
    if (!ok) continue;
    let land = 0;
    bfs(graph, u, 9, (v) => {
      if (H(v) <= 0) return false;
      land++;
      return true;
    });
    const score = land * 4 - rough;
    cands.push(u);
    scores.push(score);
    if (score > bestScore) {
      bestScore = score;
      best = u;
    }
  }
  if (best >= 0 && awayFrom >= 0) {
    const floor = bestScore > 0 ? idiv(bestScore * 3, 4) : bestScore;
    let far = -1, farD = -1, farScore = 0;
    for (let k = 0; k < cands.length; k++) {
      if (scores[k]! < floor) continue;
      const d = chord2(graph.topo, awayFrom, cands[k]!);
      if (d > farD || (d === farD && scores[k]! > farScore)) {
        far = cands[k]!;
        farD = d;
        farScore = scores[k]!;
      }
    }
    if (far >= 0) return far;
  }
  if (best >= 0) return best;
  // Tiny or odd planets: the highest point will do.
  let top = 0;
  for (let u = 1; u < N; u++) if (H(u) > H(top)) top = u;
  return top;
}

/**
 * Stage 8: two homes as far apart as the planet allows (at least
 * HOME_PAIR_FAR_PERCENT of its widest squared chord), chosen together: the
 * pair whose worse spot scores best, so neither tribe starts on poorer
 * ground. A spot's score is its flat land, less its roughness, plus the
 * ground near it where trees grow (forests and a Wanderer group are then
 * placed the same way round each home). Ties: the farther pair, then the
 * lower nodes. The tribes get the two spots in an order the match RNG picks.
 */
export const HOME_PAIR_FAR_PERCENT = 60;
/** Only the best-scoring spots (this many) are tried as the first of a pair. */
export const HOME_PAIR_TOP = 160;

/** Candidate home spots (every third node that is flat, inland land) and their scores, in node order. */
export function homeCandidates(graph: Graph, heights: Int32Array): { cands: number[]; scores: number[] } {
  const N = graph.topo.uniqueCount;
  const H = (u: number) => nodeHeight(graph, heights, u);
  const cands: number[] = [];
  const scores: number[] = [];
  for (let u = 0; u < N; u += 3) {
    const hc = H(u);
    if (hc < 6 || hc > 40) continue;
    let ok = true;
    let rough = 0;
    bfs(graph, u, 4, (v) => {
      const hv = H(v);
      if (hv < 4) ok = false;
      rough += hv > hc ? hv - hc : hc - hv;
      return ok;
    });
    if (!ok) continue;
    let land = 0, trees = 0;
    bfs(graph, u, 9, (v) => {
      if (H(v) <= 0) return false;
      land++;
      if (goodTreeSpot(graph, heights, v)) trees++;
      return true;
    });
    cands.push(u);
    scores.push(land * 4 - rough + trees * 2);
  }
  return { cands, scores };
}

/** The widest squared chord on this planet (a node to its far side). */
function planetDiameter2(graph: Graph): number {
  let diam = 0;
  for (let u = 0; u < graph.topo.uniqueCount; u += 7) diam = Math.max(diam, chord2(graph.topo, 0, u));
  return diam;
}

export function findHomePair(graph: Graph, heights: Int32Array): [number, number] {
  const { cands, scores } = homeCandidates(graph, heights);
  if (cands.length < 2) {
    const a = findHomeSpot(graph, heights);
    return [a, findHomeSpot(graph, heights, a)];
  }
  const far = idiv(planetDiameter2(graph), 100) * HOME_PAIR_FAR_PERCENT;
  const order = cands.map((_, k) => k).sort((a, b) => scores[b]! - scores[a]! || cands[a]! - cands[b]!);
  let ba = -1, bb = -1, bestMin = -0x7fffffff, bestD = -1;
  for (const ka of order.slice(0, HOME_PAIR_TOP)) {
    const a = cands[ka]!, sa = scores[ka]!;
    if (sa < bestMin) break; // sorted: no later first spot can do better
    for (let kb = 0; kb < cands.length; kb++) {
      const b = cands[kb]!;
      const m = Math.min(sa, scores[kb]!);
      if (m < bestMin) continue;
      const d = chord2(graph.topo, a, b);
      if (d < far) continue;
      const lo = Math.min(a, b), hi = Math.max(a, b);
      if (m > bestMin || d > bestD || (d === bestD && (lo < Math.min(ba, bb) || (lo === Math.min(ba, bb) && hi < Math.max(ba, bb))))) {
        ba = lo; bb = hi; bestMin = m; bestD = d;
      }
    }
  }
  if (ba < 0) {
    const a = findHomeSpot(graph, heights);
    return [a, findHomeSpot(graph, heights, a)];
  }
  return [ba, bb];
}

/**
 * Stage 13: homes for `n` tribes (1 to 4). One tribe: findHomeSpot, as
 * always; two: findHomePair. Three or four: findHomeSet. In a fixed order
 * (the match RNG deals them out to the tribes).
 */
export function findHomes(graph: Graph, heights: Int32Array, n: number): number[] {
  if (n <= 1) return [findHomeSpot(graph, heights)];
  if (n === 2) return findHomePair(graph, heights);
  return findHomeSet(graph, heights, n);
}

/**
 * Stage 13: the score floors tried for 3 or 4 homes, in per cent of the best
 * spot's score (findHomeSpot calls 3/4 of it good), and the spread (the
 * nearest two homes' squared chord, in per cent of the planet's widest) a
 * floor must allow to be taken. The best possible spread on a sphere is 75
 * for three and about 67 for four; land and flat ground allow 50 to 60 on
 * most worlds.
 */
export const HOME_SET_SCORE_PERCENT = [75, 67, 50, 0] as const;
export const HOME_SET_SPREAD_PERCENT: Record<number, number> = { 3: 45, 4: 38 };
/** The spread given up (per cent) for better ground: see findHomeSet. */
export const HOME_SET_SLACK_PERCENT = 10;
/** Greedy spreads tried from this many of the best spots (see spreadSet). */
const HOME_SET_STARTS = 8;
/** Work limit (sets tried) for improving the most spread set, so an odd planet can't make a match slow to build. */
const HOME_SET_BUDGET = 200_000;

/**
 * Stage 13: `n` (3 or 4) homes chosen together. Like findHomePair, the set
 * should be far apart and its worst spot should score as well as it can:
 *
 *   1. Among the good spots (scoring at least the first HOME_SET_SCORE_PERCENT
 *      of the best that lets the homes spread HOME_SET_SPREAD_PERCENT; else the
 *      floor that spreads them most), find how far apart `n` can be: D.
 *   2. The far floor is D less HOME_SET_SLACK_PERCENT. The fewest best spots
 *      (by score) that hold a set that far apart: their worst score is the
 *      best any such set can have.
 *   3. Among every spot scoring at least that, the most spread set.
 *
 * Distance is the straight chord through the planet (as in findHomePair),
 * which for homes a third of the world apart follows the walking distance
 * closely where the land is joined: walking distance would count a sea
 * between two homes as a wall (bridges, canoes and balloons cross it) and
 * cost a search per spot. Returned in node order.
 */
export function findHomeSet(graph: Graph, heights: Int32Array, n: number): number[] {
  const { cands, scores } = homeCandidates(graph, heights);
  const order = cands.map((_, k) => k).sort((a, b) => scores[b]! - scores[a]! || cands[a]! - cands[b]!);
  const pool = order.map((k) => cands[k]!);
  const poolScore = order.map((k) => scores[k]!);
  const P = pool.length;
  if (P < n) return spreadFallback(graph, heights, n, pool);
  const diam = planetDiameter2(graph);
  const top = poolScore[0]!;
  const want = idiv(diam, 100) * (HOME_SET_SPREAD_PERCENT[n] ?? 0);
  // 1. The score floor, and how far apart the spots above it let the homes be.
  let spread = -1, within = P;
  for (const pct of HOME_SET_SCORE_PERCENT) {
    const floor = top > 0 ? idiv(top * pct, 100) : top;
    let k = 0;
    while (k < P && poolScore[k]! >= floor) k++;
    if (k < n) continue;
    const d = spreadSet(graph, pool, k, n, false).min;
    if (d > spread) { spread = d; within = k; }
    if (d >= want) break;
  }
  if (spread <= 0) return spreadFallback(graph, heights, n, pool);
  // 2. The fewest best spots that hold a set at least `far` apart.
  const far = spread - idiv(spread, 100) * HOME_SET_SLACK_PERCENT;
  // (The search is greedy, so `within` spots, where step 1 found it, is the most it looks at.)
  let lo = n, hi = within;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (spreadSet(graph, pool, mid, n, false).min >= far) hi = mid;
    else lo = mid + 1;
  }
  // 3. Every spot scoring as well as the worst of those, then the most spread set of them.
  let k = lo;
  while (k < P && poolScore[k] === poolScore[lo - 1]) k++;
  return spreadSet(graph, pool, k, n, true).set.map((c) => pool[c]!).sort((x, y) => x - y);
}

/**
 * The most spread `n` of the first `k` spots in `pool` (indices into it), by
 * their nearest pair (squared chord): a greedy spread (each next spot the
 * farthest from those chosen; ties to the earlier spot) from each of the
 * first HOME_SET_STARTS spots, then, with `improve`, a bounded depth-first
 * search for a set whose nearest pair is farther still.
 */
function spreadSet(graph: Graph, pool: number[], k: number, n: number, improve: boolean): { set: number[]; min: number } {
  const topo = graph.topo;
  let best: number[] = [];
  let bestMin = -1;
  const near = new Array<number>(k);
  for (let s = 0; s < Math.min(k, HOME_SET_STARTS); s++) {
    const set = [s];
    for (let c = 0; c < k; c++) near[c] = chord2(topo, pool[s]!, pool[c]!);
    let min = 0x7fffffffffff;
    while (set.length < n) {
      let pick = -1, pickD = -1;
      for (let c = 0; c < k; c++) if (near[c]! > pickD) { pick = c; pickD = near[c]!; }
      if (pickD <= 0) break;
      set.push(pick);
      if (pickD < min) min = pickD;
      for (let c = 0; c < k; c++) {
        const d = chord2(topo, pool[pick]!, pool[c]!);
        if (d < near[c]!) near[c] = d;
      }
    }
    if (set.length === n && min > bestMin) {
      best = set;
      bestMin = min;
    }
  }
  if (improve && best.length === n) {
    let budget = HOME_SET_BUDGET;
    const chosen: number[] = [];
    const go = (from: number, curMin: number): boolean => {
      if (chosen.length === n) {
        best = chosen.slice();
        bestMin = curMin;
        return false;
      }
      for (let c = from; c <= k - (n - chosen.length); c++) {
        if (--budget < 0) return true;
        let m = curMin;
        for (const o of chosen) {
          const d = chord2(topo, pool[o]!, pool[c]!);
          if (d < m) m = d;
          if (m <= bestMin) break;
        }
        if (m <= bestMin) continue;
        chosen.push(c);
        const stop = go(c + 1, m);
        chosen.pop();
        if (stop) return true;
      }
      return false;
    };
    go(0, 0x7fffffffffff);
  }
  return { set: best, min: bestMin };
}

/** Odd planets with too few good spots: the best spot, then each next the farthest from those chosen. */
function spreadFallback(graph: Graph, heights: Int32Array, n: number, pool: number[]): number[] {
  const out = [pool[0] ?? findHomeSpot(graph, heights)];
  const N = graph.topo.uniqueCount;
  while (out.length < n) {
    let best = -1, bestD = -1;
    for (let u = 0; u < N; u++) {
      if (nodeHeight(graph, heights, u) <= 0 || out.includes(u)) continue;
      let d = 0x7fffffffffff;
      for (const o of out) d = Math.min(d, chord2(graph.topo, o, u));
      if (d > bestD) { best = u; bestD = d; }
    }
    out.push(best >= 0 ? best : (out[out.length - 1]! + 1) % N);
  }
  return out.sort((a, b) => a - b);
}

/** A new idle unit (a Kin unless `role` says otherwise) standing near node `u`. */
export function spawnKinAt(w: World, tribe: number, u: number, role = ROLE_KIN): Kin {
  const kin = addEntity<Kin>(w.entities, {
    kind: KIND_KIN, face: 0, x: 0, y: 0, node: u, dead: 0,
    tribe, role, hp: MAX_HP[role]!, convert: 0, spell: 0, spellNode: -1, castTimer: -1,
    throwX0: 0, throwY0: 0, throwX1: 0, throwY1: 0, throwFace: 0,
    state: KIN_IDLE, job: JOB_NONE, jobTree: -1, jobNode: -1, carrying: 0,
    timer: rngRange(w.rng, 5, IDLE_MAX), path: [], pathIdx: 0, atNode: -1, pathPending: 0,
    goalNode: -1, goalMode: PATH_GOAL, stopShort: 0,
    lodge: -1, site: -1, task: TASK_NONE, prevJob: JOB_NONE, prevTree: -1,
    target: -1, atkTimer: 0, post: -1, amove: -1, guard: 0, flee: 0, fleeJob: JOB_NONE, fleeRef: -1, hitBy: -1,
    hidden: 0, reveal: 0, trance: 0, chant: 0, hush: 0, backed: 0, speedCap: 0, orders: [],
    panic: 0, ward: 0, sink: 0, stun: 0, fightBack: 0,
    patrol: [], patrolIdx: 0, stand: 0, hurtTick: 0, vehicle: -1, drown: 0,
    veil: 0, song: 0, songTribe: -1,
  });
  const j = (FX_ONE * 3) / 10;
  placeAtNode(w.graph, kin, u, rngRange(w.rng, -j, j), rngRange(w.rng, -j, j));
  return kin;
}

/** Sets up one tribe's village at `home`: the circle, its locked ground, a starting lodge and wood. */
function placeVillage(w: World, player: PlayerId, home: number, blocked: Uint8Array): Tribe {
  const { graph } = w;
  const homeHeight = Math.max(6, h(w, home));
  flattenAround(w, home, 2, homeHeight);

  const circle = addEntity<Building>(w.entities, {
    kind: KIND_CIRCLE, face: 0, x: 0, y: 0, node: home, dead: 0, tribe: w.tribes.length, facing: CIRCLE_FACING,
  });
  placeAtNode(graph, circle, home);
  const tribe: Tribe = {
    id: w.tribes.length, player, homeNode: home, circle: circle.id, wood: 0, woodUsed: 0, woodLost: 0,
    reserve: MANA_START, manaAcc: 0, caller: -1, defeated: -1, trainPercent: 100, colour: 0, ai: -1, stats: newStats(0),
    charging: new Array<number>(SPELL_COUNT).fill(0), progress: new Array<number>(SPELL_COUNT).fill(0),
    charges: new Array<number>(SPELL_COUNT).fill(0), shareRem: 0,
    spellCasts: new Array<number>(SPELL_COUNT).fill(0), spellKills: new Array<number>(SPELL_COUNT).fill(0),
    spellWrecks: new Array<number>(SPELL_COUNT).fill(0),
  };
  for (const sp of START_CHARGING) tribe.charging[sp] = 1;
  w.tribes.push(tribe);

  // Sculpting can't touch the ground under the circle.
  const circleR2 = stepsChord2(graph, 25);
  bfs(graph, home, 3, (u) => {
    if (chord2(graph.topo, home, u) <= circleR2) w.locked[u] = 1;
    return true;
  });

  refreshBlocked(w);
  // A finished lodge to start with, so breeding is visible from the start.
  const spot = startingLodgeSpot(w, home);
  if (spot) {
    const lodge = createLodge(w, tribe, spot[0], spot[1], spot[2], true);
    bfs(graph, lodge.node, 2, (u) => { blocked[u] = 1; return true; });
  }

  // Starting wood: a few small piles near the circle.
  addWood(w, tribe, START_PILES * PILE_MAX);
  for (const p of pilesOf(w, tribe.id)) bfs(graph, p.node, 1, (v) => { blocked[v] = 1; return true; });
  return tribe;
}

/**
 * Places the tribes: one (`count` 1 or false) on the best flat spot; two
 * (`count` 2 or true: player 0 and a rival, player 1) as far apart as good
 * spots allow (findHomePair); stage 13: three or four on findHomeSet's spots.
 * Players are `player`, `player` + 1 and so on. Each gets the Spirit Circle,
 * a starting lodge, wood piles, `kinCount` Kin and a Spiritcaller. Trees for
 * the whole planet are generated here too, with two forests a short walk
 * from each village, and with two or more tribes evened out (evenForests).
 * Returns the first tribe.
 */
export function placeTribeAndTrees(w: World, player: PlayerId, kinCount: number, count: number | boolean = 1): Tribe {
  const { graph } = w;
  const n = count === true ? 2 : count === false ? 1 : Math.max(1, Math.min(4, count | 0));
  const blocked = new Uint8Array(graph.topo.uniqueCount);
  const homes = findHomes(graph, w.heights, n);
  if (n === 2) {
    // Stage 8: both homes chosen together, then dealt out by the RNG.
    if (rngInt(w.rng, 2) === 1) homes.reverse();
  } else {
    // Stage 13: dealt out by the RNG (a shuffle), so no slot always gets the same kind of spot.
    for (let k = n - 1; k > 0; k--) {
      const r = rngInt(w.rng, k + 1);
      const t = homes[k]!;
      homes[k] = homes[r]!;
      homes[r] = t;
    }
  }
  const tribes = homes.map((home, k) => placeVillage(w, player + k, home, blocked));

  // Keep the villages clear of trees, and seed two forests a short walk from each.
  const nearHome: number[] = [];
  for (const t of tribes) {
    bfs(graph, t.homeNode, 4, (u) => { blocked[u] = 1; return true; });
    const ring: number[] = [];
    bfs(graph, t.homeNode, 9, (u, depth) => {
      if (depth >= 6 && goodTreeSpot(graph, w.heights, u)) ring.push(u);
      return h(w, u) > 0;
    });
    for (let k = 0; k < 2 && ring.length > 0; k++) nearHome.push(ring[rngInt(w.rng, ring.length)]!);
  }
  generateTrees(w.entities, graph, w.heights, w.rng, blocked, nearHome);
  // Stage 8: as many trees near each home (the side with fewer gets groves planted).
  if (n >= 2) evenForests(w.entities, graph, w.heights, w.rng, blocked, tribes.map((t) => t.homeNode), stepsChord2(graph, FOREST_FAIR_STEPS * 10), n >= 3);

  for (const t of tribes) {
    // Kin stand around the circle, on land, outside its footprint.
    const piles = pilesOf(w, t.id).map((p) => p.node);
    const spots: number[] = [];
    bfs(graph, t.homeNode, 14, (u, depth) => {
      if (h(w, u) <= 0) return false;
      if (depth >= 2 && !piles.includes(u) && !w.blocked[u]) spots.push(u);
      return true;
    });
    if (spots.length === 0) spots.push(t.homeNode);
    for (let k = 0; k < kinCount; k++) spawnKinAt(w, t.id, spots[k % spots.length]!);
    t.stats.startKin = kinCount;
    spawnCaller(w, t);
  }
  return tribes[0]!;
}

// --- paths

/**
 * Queues a path search. The unit stops until it gets the path, unless
 * `keepWalking` (a re-plan of the same trip), when it carries on along the old one.
 */
export function requestPath(w: World, kin: Kin, goal: number, mode: number, stopShort: number, keepWalking = false): void {
  // A goal inside a building (a lodge's centre, the circle) can't be reached:
  // aim for the nearest free node instead, so the search doesn't hunt for it.
  if (mode === PATH_GOAL && w.blocked[goal]) {
    const near = nearestFree(w, goal);
    if (near >= 0) goal = near;
  }
  kin.goalNode = goal;
  kin.goalMode = mode;
  kin.stopShort = stopShort;
  enqueuePath(w.pathfinder, kin.id, kin.pathPending === 1);
  kin.pathPending = 1;
  if (!keepWalking) {
    kin.path = [];
    kin.pathIdx = 0;
  }
}

/** Asks for the same path again (the terrain along it changed). */
export function repath(w: World, kin: Kin): void {
  if (kin.goalNode >= 0) requestPath(w, kin, kin.goalNode, kin.goalMode, kin.stopShort, true);
}

/** Runs queued path searches within this tick's budget. */
export function runPaths(w: World): void {
  runPathfinder(
    w.pathfinder, w.graph, w.heights,
    (unit) => {
      const k = w.entities.byId.get(unit);
      // Stage 11b: canoes search the water the same way, in the same queue and budget.
      if (k && k.kind === KIND_CANOE) return canoePathRequest(k);
      if (!k || k.kind !== KIND_KIN || k.dead || !k.pathPending || k.state === KIN_ABOARD) return null;
      return { start: k.node, goal: k.goalNode, mode: k.goalMode };
    },
    (unit, path) => {
      const k = w.entities.byId.get(unit);
      if (k && k.kind === KIND_CANOE) {
        canoePathFound(w, k, path);
        return;
      }
      if (!k || k.kind !== KIND_KIN || k.state === KIN_ABOARD) return;
      if (k.stopShort && path.length >= 2 && path[path.length - 1] === k.goalNode) path.pop();
      k.pathPending = 0;
      k.path = path;
      k.pathIdx = 0;
      k.atNode = -1;
      // The path starts at the nearest node. If the unit is already past it,
      // head straight for the next one instead of stepping back.
      if (path.length >= 2 && aliasOnFace(w.graph, path[1]!, k.face) >= 0) k.pathIdx = 1;
    },
    undefined,
    w.blocked,
    w.terrain,
  );
}

/** Speed for the next stretch: slower uphill and in water. */
function speedOf(w: World, kin: Kin): number {
  const here = h(w, kin.node);
  // Wading: a steady three-quarter pace, whatever the sea floor does.
  // Stage 8: each role's speed (units.ts), held to the slowest of a group moving together.
  let pct = UNITS[kin.role]?.speed ?? 100;
  if (kin.speedCap > 0 && kin.speedCap < pct) pct = kin.speedCap;
  const base = pct === 100 ? KIN_SPEED : idiv(KIN_SPEED * pct, 100);
  if (here <= 0) return (base * 3) >> 2;
  let speed = base;
  if (kin.pathIdx < kin.path.length) {
    const rise = Math.min(MAX_CLIMB, h(w, kin.path[kin.pathIdx]!) - here);
    if (rise > 0) speed = idiv(speed * 16, 16 + rise);
  }
  return speed;
}

/**
 * Moves a unit along its path for one tick. Returns true when it has reached
 * the end of its path (false while waiting for one).
 */
export function walkUnit(w: World, kin: Kin): boolean {
  return walk(w, kin);
}

function walk(w: World, kin: Kin): boolean {
  const { graph } = w;
  const n = graph.n;
  let remaining = speedOf(w, kin);
  while (kin.pathIdx < kin.path.length && remaining > 0) {
    const target = kin.path[kin.pathIdx]!;
    // Standing on a node: move onto the face shared with the next node.
    if (kin.atNode >= 0 && kin.atNode !== target) {
      const f = edgeFace(graph, kin.atNode, target);
      if (f >= 0 && f !== kin.face) {
        const [x, y] = nodeCoords(graph, kin.atNode, f);
        kin.face = f;
        kin.x = x;
        kin.y = y;
      }
    }
    const g = aliasOnFace(graph, target, kin.face);
    if (g < 0) {
      // Not reachable on this face (should not happen): step onto the node.
      placeAtNode(graph, kin, target);
      kin.atNode = target;
      kin.pathIdx++;
      continue;
    }
    const rem = g - kin.face * n * n;
    const tj = Math.floor(rem / n);
    const tx = (rem - tj * n) * FX_ONE;
    const ty = tj * FX_ONE;
    const dx = tx - kin.x;
    const dy = ty - kin.y;
    const dist = isqrt(dx * dx + dy * dy);
    if (dist <= remaining) {
      kin.x = tx;
      kin.y = ty;
      remaining -= dist;
      kin.atNode = target;
      kin.pathIdx++;
    } else {
      kin.x = (kin.x + idiv(dx * remaining, dist)) | 0;
      kin.y = (kin.y + idiv(dy * remaining, dist)) | 0;
      kin.atNode = -1;
      remaining = 0;
    }
  }
  const v = nearestNode(graph, kin.face, kin.x, kin.y);
  // Stage 11b fix: a walker pushed aside (spacing.ts) and then cutting the
  // corner of a building keeps its grid point rather than taking one inside
  // the building, where it would be put out and sent back the way it came,
  // over and over (a carrier could never reach a site's door that way).
  if (v === kin.node || !w.blocked[v] || w.blocked[kin.node]) kin.node = v;
  // Waiting for a (new) path is never an arrival.
  return !kin.pathPending && kin.pathIdx >= kin.path.length;
}

// --- jobs

/** Kin (other than `self`) working a tree: chopping it, heading to it or bringing its logs. */
function choppersOf(w: World, tree: number, self: Kin | null): number {
  let n = 0;
  for (const e of w.entities.list) if (e.kind === KIND_KIN && e !== self && e.jobTree === tree) n++;
  return n;
}

/** The nearest tree with logs to `from` within `steps` that has room for another chopper. */
function findTree(w: World, from: number, steps: number, self: Kin | null): Tree | null {
  const claims = new Map<number, number>();
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e === self || e.jobTree < 0) continue;
    claims.set(e.jobTree, (claims.get(e.jobTree) ?? 0) + 1);
  }
  const max = stepsChord2(w.graph, steps * 10);
  let best: Tree | null = null;
  let bestD = 0;
  for (const e of w.entities.list) {
    if (e.kind !== KIND_TREE || !usable(e) || (claims.get(e.id) ?? 0) >= MAX_CHOPPERS) continue;
    const d = chord2(w.graph.topo, from, e.node);
    if (d > max) continue;
    if (!best || d < bestD) {
      best = e;
      bestD = d;
    }
  }
  return best;
}

/** Stops whatever a unit was doing (exported for the lodges). */
export function goIdleUnit(w: World, kin: Kin): void {
  goIdle(w, kin);
}

function goIdle(w: World, kin: Kin): void {
  kin.state = KIN_IDLE;
  kin.job = JOB_NONE;
  kin.jobTree = -1;
  kin.jobNode = -1;
  kin.site = -1;
  kin.task = TASK_NONE;
  kin.timer = rngRange(w.rng, IDLE_MIN, IDLE_MAX);
  kin.path = [];
  kin.pathIdx = 0;
}

/** Heads for the nearest pile with room, or a spot for a new pile. */
function goDeliver(w: World, kin: Kin): void {
  kin.state = KIN_CARRYING;
  const target = dropTarget(w, w.tribes[kin.tribe]!, kin.node);
  if (target < 0) {
    // Nowhere to put it (the tribe's piles are full and there is no room
    // for another): the log is left where it is and the Kin goes idle (stage 6).
    kin.carrying = CARRY_NONE;
    goIdle(w, kin);
    return;
  }
  requestPath(w, kin, target, PATH_GOAL, 1);
}

/**
 * Drops the carried log at the end of a delivery path (the path's goal node).
 * Returns false if it couldn't (the pile filled up or the spot was taken).
 */
function dropCarried(w: World, kin: Kin): boolean {
  const tribe = w.tribes[kin.tribe]!;
  const target = kin.goalNode;
  if (target < 0 || !nearNode(w, kin, target)) return false;
  const pile = dropLog(w, tribe, target);
  if (!pile) return false;
  if (kin.carrying === CARRY_PILE) tribe.woodUsed--; // a log taken for building, put back
  else w.events.push({ type: 'wood', unit: kin.id, tribe: tribe.id, pile: pile.id });
  kin.carrying = CARRY_NONE;
  return true;
}

function startGather(w: World, kin: Kin, t: Tree): void {
  kin.job = JOB_GATHER;
  kin.jobTree = t.id;
  kin.jobNode = -1;
  kin.site = -1;
  kin.task = TASK_NONE;
  if (kin.carrying) {
    goDeliver(w, kin);
    return;
  }
  kin.state = KIN_MOVING;
  requestPath(w, kin, t.node, PATH_GOAL, 1);
}

/** Starts gathering from tree `id` if it still has logs. Returns whether it did. */
export function startGatherAt(w: World, kin: Kin, id: number): boolean {
  const t = treeById(w, id);
  if (!usable(t)) return false;
  startGather(w, kin, t);
  return true;
}

/** Finds another tree near the last one (or near the unit), or goes idle. */
function nextTreeOrIdle(w: World, kin: Kin): void {
  const old = treeById(w, kin.jobTree);
  const t = findTree(w, old ? old.node : kin.node, NEXT_TREE_RADIUS, kin);
  if (t) startGather(w, kin, t);
  else goIdle(w, kin);
}

function nearNode(w: World, kin: Kin, u: number): boolean {
  return within(w.graph, kin.node, u, 22);
}

/** Stage 11b: starts a unit wading to the nearest land (vehicles.ts's water rule, climbing out). */
export function startWadeUnit(w: World, kin: Kin): void {
  startWade(w, kin);
}

function startWade(w: World, kin: Kin): void {
  kin.state = KIN_WADING;
  kin.timer = 30;
  requestPath(w, kin, kin.node, PATH_TO_LAND, 0);
}

/** Back on land after wading (or landing): carry on with whatever the unit was doing. */
export function resume(w: World, kin: Kin): void {
  if ((kin.job === JOB_PRAY || kin.job === JOB_DANCE) && kin.jobNode >= 0) {
    kin.state = KIN_MOVING;
    requestPath(w, kin, kin.jobNode, PATH_GOAL, 0);
    return;
  }
  if (kin.role === ROLE_CALLER && kin.spell) {
    kin.state = KIN_IDLE; // updateCaster walks her on
    return;
  }
  if (kin.job === JOB_BUILD) {
    builderNext(w, kin);
    return;
  }
  // Stage 9b: a Kin in a fight (ordered, or fighting back) carries on with it.
  if (kin.role === ROLE_KIN && (kin.job === JOB_ATTACK || kin.job === JOB_AMOVE)) {
    kin.state = KIN_IDLE;
    return;
  }
  if (kin.job === JOB_HOME) {
    goHome(w, kin, lodgeById(w, kin.site));
    return;
  }
  if (kin.job === JOB_TRAINLINE) {
    // Stage 10: back to its spot in the line (the lodge's update moves it on if the line changed).
    if (lodgeById(w, kin.site) && kin.jobNode >= 0) {
      kin.state = KIN_MOVING;
      requestPath(w, kin, kin.jobNode, PATH_GOAL, 0);
    } else goIdle(w, kin);
    return;
  }
  if (kin.carrying && kin.job !== JOB_MOVE) {
    goDeliver(w, kin);
    return;
  }
  if (kin.job === JOB_GATHER) {
    const t = treeById(w, kin.jobTree);
    if (usable(t)) startGather(w, kin, t);
    else nextTreeOrIdle(w, kin);
  } else if (kin.job === JOB_MOVE && kin.jobNode >= 0) {
    kin.state = KIN_MOVING;
    requestPath(w, kin, kin.jobNode, PATH_GOAL, 0);
  } else {
    const spot = kin.jobNode;
    goIdle(w, kin);
    kin.jobNode = spot;
  }
}

function wander(w: World, kin: Kin, tribe: Tribe): void {
  const { graph } = w;
  // Kin sent somewhere stay around that spot; others stay around home (or where they are, if away).
  const centre = kin.jobNode >= 0 ? kin.jobNode
    : within(graph, kin.node, tribe.homeNode, HOME_RADIUS * 10) ? tribe.homeNode : kin.node;
  const face = nodeFace(graph, centre);
  const [cx, cy] = nodeCoords(graph, centre, face);
  const dx = rngRange(w.rng, -WANDER_RADIUS, WANDER_RADIUS);
  const dy = rngRange(w.rng, -WANDER_RADIUS, WANDER_RADIUS);
  const target = nearestNode(graph, face, (cx + dx * FX_ONE) | 0, (cy + dy * FX_ONE) | 0);
  if (target === kin.node || h(w, target) <= 0) return;
  kin.state = KIN_MOVING;
  requestPath(w, kin, target, PATH_GOAL, 0);
}

/** Per-tribe counts for idle decisions, kept up to date during the Kin update. */
interface TribeNeeds {
  pop: number;
  gatherers: number;
  /** Kin walking home to each lodge (by lodge id). */
  incoming: Map<number, number>;
}

/**
 * Stage 10: a tribe down to fewer Kin than this sends none out to gather: they
 * all rest in its lodges (pairing up) and breed back first.
 */
export const REST_POP = 4;

export function wantedGatherers(pop: number): number {
  return pop < REST_POP ? 0 : Math.max(2, idiv(pop * GATHER_SHARE, 100));
}

/** Share of the tribe (per cent) wanted gathering wood. Mirrors lodges.GATHER_PERCENT. */
const GATHER_SHARE = 40;

/**
 * A standing lodge of the tribe with room for one more: the fullest (so
 * Kin pair up and breed; stage 6), then the nearest.
 */
function lodgeWithRoom(w: World, kin: Kin, needs: TribeNeeds): Lodge | null {
  let best: Lodge | null = null;
  let bestD = 0;
  let bestFill = 0;
  for (const e of w.entities.list) {
    if (e.kind !== KIND_LODGE || e.dead || e.tribe !== kin.tribe) continue;
    const fill = e.occupants + (needs.incoming.get(e.id) ?? 0);
    if (fill >= capacityOf(e)) continue;
    const d = chord2(w.graph.topo, kin.node, e.node);
    if (!best || fill > bestFill || (fill === bestFill && d < bestD)) {
      best = e;
      bestD = d;
      bestFill = fill;
    }
  }
  return best;
}

export function goHome(w: World, kin: Kin, lodge: Lodge | null): void {
  if (!lodge || capacityOf(lodge) === 0) {
    goIdle(w, kin);
    return;
  }
  kin.job = JOB_HOME;
  kin.site = lodge.id;
  kin.jobTree = -1;
  kin.jobNode = -1;
  kin.state = KIN_MOVING;
  requestPath(w, kin, lodge.door, PATH_GOAL, 0);
}

/** An idle Kin starts gathering near home, if there is a tree. Returns whether it did. */
export function startAutoGather(w: World, kin: Kin): boolean {
  const tribe = w.tribes[kin.tribe]!;
  // No chopping for a store with no room left.
  if (!hasWoodRoom(w, tribe)) return false;
  const t = findTree(w, tribe.homeNode, AUTO_GATHER_RADIUS, kin);
  if (!t) return false;
  startGather(w, kin, t);
  return true;
}

function updateIdle(w: World, kin: Kin, needs: TribeNeeds): void {
  if (--kin.timer > 0) return;
  kin.timer = rngRange(w.rng, IDLE_MIN, IDLE_MAX);
  if (kin.carrying) {
    goDeliver(w, kin);
    return;
  }
  const tribe = w.tribes[kin.tribe]!;
  // Kin the player sent somewhere (jobNode set) wait there.
  if (kin.jobNode < 0 && within(w.graph, kin.node, tribe.homeNode, HOME_RADIUS * 10)) {
    // The tribe needs gatherers first; then Kin rest at home; the homeless gather anyway.
    if (needs.gatherers < wantedGatherers(needs.pop) && startAutoGather(w, kin)) {
      needs.gatherers++;
      return;
    }
    const lodge = lodgeWithRoom(w, kin, needs);
    if (lodge) {
      needs.incoming.set(lodge.id, (needs.incoming.get(lodge.id) ?? 0) + 1);
      goHome(w, kin, lodge);
      return;
    }
    if (startAutoGather(w, kin)) {
      needs.gatherers++;
      return;
    }
  } else if (kin.jobNode < 0) {
    // Away from home: walk back if there's a lodge with room.
    const lodge = lodgeWithRoom(w, kin, needs);
    if (lodge) {
      needs.incoming.set(lodge.id, (needs.incoming.get(lodge.id) ?? 0) + 1);
      goHome(w, kin, lodge);
      return;
    }
  }
  if (rngInt(w.rng, 3) !== 0) wander(w, kin, tribe);
}

function arriveMoving(w: World, kin: Kin): void {
  if (kin.role === ROLE_CALLER && casterArrived(w, kin)) return;
  kin.speedCap = 0;
  // Stage 11b: at the shore by a canoe (or under a balloon): climb in; at the water's edge: drink.
  if (kin.job === JOB_BOARD) {
    if (!boardArrived(w, kin)) goIdle(w, kin);
    return;
  }
  if (kin.job === JOB_DRINK && drinkArrived(w, kin)) return;
  if (kin.job === JOB_TOWER) {
    if (!towerArrived(w, kin)) goIdle(w, kin);
    return;
  }
  if (kin.job === JOB_MOVE && kin.orders.length > 0 && nextQueued(w, kin)) return;
  if (kin.job === JOB_PRAY) {
    startPraying(kin);
    return;
  }
  if (kin.job === JOB_DANCE) {
    if (!danceArrived(w, kin)) goIdle(w, kin);
    return;
  }
  if (kin.job === JOB_BUILD) {
    builderArrive(w, kin);
    return;
  }
  if (kin.job === JOB_TRAINLINE) {
    if (!lineArrived(w, kin)) goIdle(w, kin);
    return;
  }
  if (kin.job === JOB_HOME) {
    const lodge = lodgeById(w, kin.site);
    if (lodge && lodge.occupants < capacityOf(lodge) && nearNode(w, kin, lodge.door)) enterLodge(w, kin, lodge);
    else goIdle(w, kin);
    return;
  }
  if (kin.job === JOB_GATHER) {
    const t = treeById(w, kin.jobTree);
    if (usable(t) && nearNode(w, kin, t.node)) {
      kin.state = KIN_CHOPPING;
      kin.timer = CHOP_TICKS;
    } else if (usable(t)) {
      goIdle(w, kin); // could not reach it
      kin.timer = IDLE_MAX;
    } else {
      nextTreeOrIdle(w, kin);
    }
    return;
  }
  // Arrived where we were sent (or finished a wander there): idle, remembering the spot.
  const spot = kin.jobNode;
  goIdle(w, kin);
  kin.jobNode = spot;
}

function updateChopping(w: World, kin: Kin): void {
  const t = treeById(w, kin.jobTree);
  if (!usable(t)) {
    nextTreeOrIdle(w, kin);
    return;
  }
  if (--kin.timer > 0) return;
  if (takeLog(t)) {
    kin.carrying = CARRY_TREE;
    w.events.push({ type: 'log', unit: kin.id, tree: t.id });
    if (kin.job === JOB_BUILD) {
      kin.jobTree = -1;
      builderNext(w, kin);
    } else {
      goDeliver(w, kin);
    }
  } else if (kin.job === JOB_BUILD) {
    kin.jobTree = -1;
    builderNext(w, kin);
  } else {
    nextTreeOrIdle(w, kin);
  }
}

function arriveCarrying(w: World, kin: Kin): void {
  if (kin.job === JOB_BUILD) {
    builderArrive(w, kin);
    return;
  }
  if (!dropCarried(w, kin)) {
    if (kin.goalNode >= 0 && !nearNode(w, kin, kin.goalNode)) {
      // Could not reach it: wait, then try again.
      kin.state = KIN_IDLE;
      kin.timer = IDLE_MAX;
    } else {
      goDeliver(w, kin); // the pile filled up meanwhile: find another
    }
    return;
  }
  if (kin.job === JOB_GATHER) {
    const t = treeById(w, kin.jobTree);
    if (usable(t) && choppersOf(w, t.id, kin) < MAX_CHOPPERS) startGather(w, kin, t);
    else nextTreeOrIdle(w, kin);
  } else {
    goIdle(w, kin);
  }
}

function arriveWading(w: World, kin: Kin): void {
  if (h(w, kin.node) > 0) {
    resume(w, kin);
    return;
  }
  // No land found yet: wait a little and look again.
  if (--kin.timer <= 0) startWade(w, kin);
}

/** Updates every unit in id order, then runs the pathfinder. */
export function updateKin(w: World): void {
  // Nobody stands inside a building: anyone found on a blocked node (placed
  // there, landing from a throw) steps out to the nearest free node.
  for (const e of evictUnits(w, (k) => k.state !== KIN_HOME && k.state !== KIN_TOWER && k.state !== KIN_THROWN && k.state !== KIN_DYING
    && k.state !== KIN_ABOARD && !isRaptor(k))) {
    if (e.goalNode >= 0 && (e.pathPending || e.pathIdx < e.path.length)) requestPath(w, e, e.goalNode, e.goalMode, e.stopShort);
  }
  const needs: TribeNeeds[] = w.tribes.map(() => ({ pop: 0, gatherers: 0, incoming: new Map() }));
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.role !== ROLE_KIN) continue;
    const n = needs[e.tribe]!;
    n.pop++;
    if (e.job === JOB_GATHER) n.gatherers++;
    if (e.job === JOB_HOME) n.incoming.set(e.site, (n.incoming.get(e.site) ?? 0) + 1);
  }
  const warriors: Kin[] = [];
  for (const e of w.entities.list) if (e.kind === KIND_KIN && !e.dead && e.tribe >= 0 && isWarrior(e) && isActive(e)) warriors.push(e);
  // Stage 8: hidden Shades, chants and trances for everyone first; blows are
  // collected during the update and dealt together after it.
  prepareCombat(w);
  w.hits = [];
  const tick = w.tick;
  for (const e of w.entities.list) {
    // (Stage 11b: units aboard a canoe or balloon do nothing; vehicles.ts moves them with it.)
    if (e.kind !== KIND_KIN || e.dead || e.state === KIN_HOME || e.state === KIN_ABOARD) continue;
    if (updateBody(w, e)) continue;
    // Stage 12: a Night Raptor flies and hunts on its own (spellbook.ts).
    if (isRaptor(e)) { updateRaptor(w, e); continue; }
    // Stage 11b: in deep water, a unit drowns (or climbs out if land comes within a step).
    if (e.drown > 0) { updateDrowning(w, e); continue; }
    // Stage 9: knocked down, sinking or panicking, a unit does nothing else.
    if (e.stun > 0) { e.stun--; continue; }
    if (e.sink > 0) { updateSink(w, e); continue; }
    if (e.panic > 0) { updatePanic(w, e); continue; }
    if (e.tribe >= 0 && updateCombat(w, e, warriors)) continue;
    if (e.role === ROLE_WANDERER) {
      updateConversion(w, e, tick);
      if (e.role !== ROLE_WANDERER) continue; // just converted
    }
    if (e.state !== KIN_WADING && h(w, e.node) <= 0) startWade(w, e);
    if (e.role === ROLE_CALLER && updateCaster(w, e)) continue;
    switch (e.state) {
      case KIN_IDLE:
        if (e.role === ROLE_KIN && e.job !== JOB_FLEE) updateIdle(w, e, needs[e.tribe]!);
        else if (e.role === ROLE_WANDERER) updateWandererIdle(w, e);
        // Stage 9c: a warrior sent to pray or dance that stopped (a swat, a
        // chant, a panic) walks back to its spot and kneels or dances again.
        else if ((e.job === JOB_PRAY || e.job === JOB_DANCE) && e.jobNode >= 0 && e.role !== ROLE_CALLER) resume(w, e);
        break;
      case KIN_BUILDING: updateBuilding(w, e); break;
      case KIN_MOVING: if (walk(w, e)) arriveMoving(w, e); break;
      case KIN_CHOPPING: updateChopping(w, e); break;
      case KIN_CARRYING: if (walk(w, e)) arriveCarrying(w, e); break;
      case KIN_WADING: if (walk(w, e)) arriveWading(w, e); break;
      case KIN_DANCING: updateDancing(w, e); break;
      case KIN_LEVELLING: updateLevelling(w, e); break;
      case KIN_QUEUING: if (e.job !== JOB_TRAINLINE || !lodgeById(w, e.site)) goIdle(w, e); break;
      case KIN_DRINKING: updateDrinking(w, e); break;
    }
  }
  resolveCombat(w);
  addQueuedEffects(w);
  runPaths(w);
}

// --- orders

function isInt(v: unknown): v is number {
  return typeof v === 'number' && (v | 0) === v;
}

/** The player's own living units among `units` (Kin and the Spiritcaller), without repeats, in the order given. */
export function ownUnits(w: World, player: PlayerId, units: unknown): Kin[] {
  if (!Array.isArray(units) || units.length > MAX_ORDER_UNITS) return [];
  const out: Kin[] = [];
  const seen = new Set<number>();
  for (const id of units) {
    if (!isInt(id) || seen.has(id)) continue;
    seen.add(id);
    const e = w.entities.byId.get(id);
    if (!e || e.kind !== KIND_KIN || e.dead || !isActive(e) || isRaptor(e)) continue;
    if (e.tribe < 0 || w.tribes[e.tribe]?.player !== player) continue;
    if (e.state === KIN_HOME) {
      const lodge = lodgeById(w, e.lodge);
      if (lodge) exitLodge(w, e, lodge, false);
    }
    if (e.state === KIN_TOWER) exitTower(w, e, false);
    out.push(e);
  }
  return out;
}

/** Most cells between the units of a group for them to move together (at the slowest's pace, in formation). */
export const GROUP_SPREAD = 12;
/** Cells between places in a formation. */
export const FORMATION_GAP = 1;

/**
 * MoveUnits: each unit walks to its own spot around the target, so they
 * don't all pile up. Stage 8: a group walks at the pace of its slowest
 * member and spreads into a loose formation at the far end, warriors in
 * front and the ranged (Emberthrowers and Truthsingers) behind, across the
 * way they walked. With `queued` (Shift), units already under orders take it
 * after those.
 */
export function orderMove(w: World, player: PlayerId, units: unknown, face: unknown, i: unknown, j: unknown, queued = false): void {
  const n = w.graph.n;
  if (!isInt(face) || !isInt(i) || !isInt(j) || face < 0 || face > 5 || i < 0 || j < 0 || i >= n || j >= n) return;
  const kin = ownUnits(w, player, units);
  if (kin.length === 0) return;
  const target = w.graph.topo.uniqueOf[(face * n + j) * n + i]!;
  const spots = kin.length > 1 && h(w, target) > 0 ? formation(w, kin, face, i, j) : null;
  const around: number[] = [];
  if (!spots && h(w, target) > 0) {
    bfs(w.graph, target, 30, (u) => {
      if (h(w, u) <= 0) return false;
      if (!w.blocked[u]) around.push(u); // not inside a building
      return true;
    }, kin.length * 4);
  }
  // The slowest member sets the pace for a group that moves together.
  let cap = 0;
  if (kin.length > 1) {
    cap = 1000;
    for (const k of kin) cap = Math.min(cap, UNITS[k.role]?.speed ?? 100);
    const slowest = cap;
    if (kin.every((k) => (UNITS[k.role]?.speed ?? 100) === slowest)) cap = 0;
  }
  for (let k = 0; k < kin.length; k++) {
    const unit = kin[k]!;
    const spot = spots ? spots.get(unit.id)! : around.length > 0 ? around[k % around.length]! : target;
    if (queued && busy(unit)) {
      unit.orders.push(ORDER_MOVE, spot);
      continue;
    }
    unit.orders = [];
    unit.job = JOB_MOVE;
    unit.jobTree = -1;
    unit.site = -1;
    unit.task = TASK_NONE;
    unit.jobNode = spot;
    unit.spell = 0;
    unit.castTimer = -1;
    unit.target = -1;
    unit.amove = -1;
    unit.guard = 0;
    unit.post = -1;
    unit.speedCap = cap;
    unit.state = KIN_MOVING;
    requestPath(w, unit, unit.jobNode, PATH_GOAL, 0);
  }
}

/** Whether a role stands at the back of a formation. */
function ranged(role: number): boolean {
  return role === ROLE_EMBER || role === ROLE_TRUTH;
}

/**
 * Spots for a group at a destination grid point: rows across the way the
 * group is heading, the front rows for warriors and Kin, the rows behind for
 * Emberthrowers and Truthsingers, each place moved to the nearest free land
 * point not already taken. Returns each unit's spot by id.
 */
export function formation(w: World, kin: readonly Kin[], face: number, i: number, j: number): Map<number, number> {
  const n = w.graph.n;
  const tx = i * FX_ONE, ty = j * FX_ONE;
  // Where the group is now, on the destination's face.
  let sx = 0, sy = 0;
  for (const k of kin) {
    const [x, y] = unfoldNode(n, face, k.node, w.graph.g0);
    sx += x;
    sy += y;
  }
  const cx = idiv(sx, kin.length), cy = idiv(sy, kin.length);
  let dx = tx - cx, dy = ty - cy;
  let len = isqrt(dx * dx + dy * dy);
  if (len === 0) { dx = FX_ONE; dy = 0; len = FX_ONE; }
  // Unit vectors (16.16): ahead, and across (a quarter turn).
  const ax = idiv(dx * FX_ONE, len), ay = idiv(dy * FX_ONE, len);
  const px = -ay, py = ax;
  const order = kin.slice().sort((a, b) => (ranged(a.role) ? 1 : 0) - (ranged(b.role) ? 1 : 0) || a.id - b.id);
  const front = order.filter((k) => !ranged(k.role)).length;
  const cols = Math.max(3, isqrt(order.length * 2));
  const taken = new Set<number>();
  const out = new Map<number, number>();
  const gap = FORMATION_GAP * FX_ONE;
  let row = 0, col = 0, inRow = 0;
  const rowSize = (start: number, end: number) => Math.min(cols, end - start);
  for (let k = 0; k < order.length; k++) {
    // A new row when this one is full, and always where the ranged rows begin.
    if (k === front && col > 0) { row++; col = 0; }
    if (col === 0) inRow = k < front ? rowSize(k, front) : rowSize(k, order.length);
    const across = (col * 2 - (inRow - 1)) * (gap >> 1);
    const back = row * gap;
    const x = (tx + idiv(px * across, FX_ONE) - idiv(ax * back, FX_ONE)) | 0;
    const y = (ty + idiv(py * across, FX_ONE) - idiv(ay * back, FX_ONE)) | 0;
    const [f, fx, fy] = foldPosition(n, face, x, y);
    out.set(order[k]!.id, freeSpot(w, nearestNode(w.graph, f, fx, fy), taken));
    if (++col >= inRow) { row++; col = 0; }
  }
  return out;
}

/** The nearest land point to `u` outside buildings and not in `taken` (which it joins). */
function freeSpot(w: World, u: number, taken: Set<number>): number {
  let found = -1;
  bfs(w.graph, u, 6, (v) => {
    if (found >= 0) return false;
    if (h(w, v) > 0 && !w.blocked[v] && !taken.has(v)) found = v;
    return found < 0;
  });
  if (found < 0) found = u;
  taken.add(found);
  return found;
}

/** GatherTree: the units chop that tree (or the nearest one with logs, if it has none left). */
export function orderGather(w: World, player: PlayerId, units: unknown, tree: unknown): void {
  if (!isInt(tree)) return;
  const kin = ownUnits(w, player, units).filter(isWorker);
  const clicked = treeById(w, tree);
  if (!clicked || kin.length === 0) return;
  const t = clicked.growth === TREE_FULL && clicked.logs > 0
    ? clicked
    : findTree(w, clicked.node, NEXT_TREE_RADIUS, null);
  if (!t) return;
  // At most MAX_CHOPPERS per tree: the rest go to the nearest free trees.
  for (const unit of kin) {
    const target = choppersOf(w, t.id, unit) < MAX_CHOPPERS ? t : findTree(w, t.node, NEXT_TREE_RADIUS, unit);
    if (target) startGather(w, unit, target);
  }
}

/**
 * Reacts to sculpting: trees on sunk ground are removed, and units whose path
 * crosses changed ground look for a new one. `changed` flags changed nodes.
 */
export function onTerrainChanged(w: World, changed: Uint8Array): void {
  for (const id of removeSunkTrees(w.entities, w.graph, w.heights, changed)) {
    w.events.push({ type: 'treeSunk', tree: id });
  }
  checkLodgeGround(w, changed);
  for (const p of removeSunkPiles(w, changed)) w.events.push({ type: 'pileSunk', pile: p.id, node: p.node });
  repathAcross(w, changed);
}

/** Units whose path (still ahead) crosses a point in `changed` look for a new one. */
export function repathAcross(w: World, changed: Uint8Array): void {
  restartActive(w.pathfinder);
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e.dead || e.pathPending) continue;
    for (let k = Math.max(0, e.pathIdx - 1); k < e.path.length; k++) {
      if (changed[e.path[k]!]) {
        repath(w, e);
        break;
      }
    }
  }
}

// --- lodges: living in them and building them

function enterLodge(w: World, kin: Kin, lodge: Lodge): void {
  kin.state = KIN_HOME;
  kin.job = JOB_NONE;
  kin.lodge = lodge.id;
  kin.site = -1;
  kin.path = [];
  kin.pathIdx = 0;
  placeAtNode(w.graph, kin, lodge.node);
  lodge.occupants++;
}

/**
 * Brings a Kin out of its lodge by the door. When the lodge was wrecked
 * (`scatter`), it lands somewhere on the footprint instead.
 */
export function exitLodge(w: World, kin: Kin, lodge: Lodge, scatter: boolean): void {
  if (kin.lodge !== lodge.id) return;
  kin.lodge = -1;
  if (lodge.occupants > 0) lodge.occupants--;
  const j = (FX_ONE * 4) / 10;
  // Out by the door (the lodge is solid): a wrecked one's occupants tumble out further.
  const k = scatter ? (FX_ONE * 8) / 10 : j;
  placeAtNode(w.graph, kin, lodge.door, rngRange(w.rng, -k, k), rngRange(w.rng, -k, k));
  goIdle(w, kin);
  kin.timer = rngRange(w.rng, 5, IDLE_MIN);
}

/** Calls a Kin to a building site, remembering what it was doing. */
export function assignBuilder(w: World, kin: Kin, site: Lodge): void {
  if (kin.state === KIN_HOME) {
    const home = lodgeById(w, kin.lodge);
    if (home) exitLodge(w, kin, home, false);
  }
  kin.prevJob = kin.job === JOB_GATHER ? JOB_GATHER : JOB_NONE;
  kin.prevTree = kin.job === JOB_GATHER ? kin.jobTree : -1;
  kin.job = JOB_BUILD;
  kin.site = site.id;
  kin.jobTree = -1;
  kin.jobNode = -1;
  kin.task = TASK_NONE;
  builderNext(w, kin);
}

/** A builder's site is finished or gone: back to what it was doing before. */
export function releaseBuilder(w: World, kin: Kin): void {
  const prevTree = treeById(w, kin.prevTree);
  const wasGathering = kin.prevJob === JOB_GATHER;
  kin.prevJob = JOB_NONE;
  kin.prevTree = -1;
  goIdle(w, kin);
  if (kin.carrying) {
    goDeliver(w, kin); // a log meant for the site goes to the pile
    return;
  }
  if (wasGathering) {
    if (usable(prevTree) && choppersOf(w, prevTree.id, kin) < MAX_CHOPPERS) startGather(w, kin, prevTree);
    else if (!startAutoGather(w, kin)) goIdle(w, kin);
  }
}

/** Logs on their way to a site: builders fetching or carrying for it (other than `self`). */
function woodInTransit(w: World, site: Lodge, self: Kin): number {
  let n = 0;
  for (const e of w.entities.list) {
    if (e.kind !== KIND_KIN || e === self || e.job !== JOB_BUILD || e.site !== site.id) continue;
    if (e.carrying || e.task === TASK_FETCH_PILE || e.task === TASK_FETCH_TREE) n++;
  }
  return n;
}

/** Decides a builder's next step from the state of its site. */
export function builderNext(w: World, kin: Kin): void {
  const site = lodgeById(w, kin.site);
  if (!site || site.built || site.wreck) {
    releaseBuilder(w, kin);
    return;
  }
  const tribe = w.tribes[kin.tribe]!;
  if (kin.carrying && kin.task === TASK_RETURN) {
    returnLog(w, kin);
    return;
  }
  if (kin.carrying) {
    // Wood is delivered at the door.
    kin.task = TASK_DELIVER;
    kin.state = KIN_CARRYING;
    requestPath(w, kin, site.door, PATH_GOAL, 0);
    return;
  }
  if (site.phase === LODGE_HAUL && site.delivered + woodInTransit(w, site, kin) < costOf(site)) {
    const pile = nearestPileWithLogs(w, tribe.id, site.node);
    if (pile) {
      kin.task = TASK_FETCH_PILE;
      kin.state = KIN_MOVING;
      requestPath(w, kin, pile.node, PATH_GOAL, 1);
      return;
    }
    // The pile is empty: chop a tree and bring the log straight here.
    const t = findTree(w, site.node, BUILDER_TREE_RADIUS, kin);
    if (t) {
      kin.task = TASK_FETCH_TREE;
      kin.jobTree = t.id;
      kin.state = KIN_MOVING;
      requestPath(w, kin, t.node, PATH_GOAL, 1);
      return;
    }
  }
  // Stage 10: levelling: walk onto the footprint point that most needs it, and jump on it.
  if (site.phase === LODGE_LEVEL) {
    const p = levelPoint(w, site, kin);
    if (p >= 0) {
      kin.task = TASK_LEVEL;
      kin.jobNode = p;
      if (kin.node === p) startJump(w, kin, p);
      else {
        kin.state = KIN_MOVING;
        requestPath(w, kin, p, PATH_GOAL, 0);
      }
      return;
    }
  }
  kin.jobNode = -1;
  // Build, or wait for wood (or for a point to level) at the site.
  kin.task = TASK_TO_SITE;
  if (nearSite(w, kin, site)) {
    kin.state = KIN_BUILDING;
    kin.timer = 10;
    kin.path = [];
    kin.pathIdx = 0;
  } else {
    kin.state = KIN_MOVING;
    requestPath(w, kin, workSpot(w, site, kin), PATH_GOAL, 0);
  }
}

/**
 * Where a builder works: one of the free nodes in the ring just outside the
 * footprint (not the door, which is kept for deliveries), picked by unit id
 * so builders spread round the site.
 */
function workSpot(w: World, site: Lodge, kin: Kin): number {
  const ring = siteRing(w, site).filter((u) => u !== site.door);
  if (ring.length === 0) return site.door;
  return ring[(kin.id >>> 0) % ring.length]!;
}

/** Free nodes in the ring just round a site's footprint, deepest row first. */
function siteRing(w: World, site: Lodge): number[] {
  const inside = new Set(footprintGrid(w.graph.topo, w.graph.n, site.face, site.gi, site.gj, site.btype, site.facing));
  const out: number[] = [];
  for (const u of footprintGrid(w.graph.topo, w.graph.n, site.face, site.gi, site.gj, site.btype, site.facing, 1) ?? []) {
    if (!inside.has(u) && !w.blocked[u] && h(w, u) > 0) out.push(u);
  }
  return out;
}

/** A builder takes a log the site didn't need to a pile. */
function returnLog(w: World, kin: Kin): void {
  const target = dropTarget(w, w.tribes[kin.tribe]!, kin.node);
  kin.state = KIN_CARRYING;
  if (target < 0) {
    kin.state = KIN_BUILDING; // nowhere to put it: hold on to it at the site
    kin.timer = 10;
    return;
  }
  requestPath(w, kin, target, PATH_GOAL, 1);
}

/** Whether a builder is at the site: in the ring round its footprint (or right by it). */
function nearSite(w: World, kin: Kin, site: Lodge): boolean {
  return siteRing(w, site).includes(kin.node) || kin.node === site.door || within(w.graph, kin.node, site.node, 25);
}

/** A builder reached the end of its path. */
function builderArrive(w: World, kin: Kin): void {
  const site = lodgeById(w, kin.site);
  if (!site || site.built || site.wreck) {
    releaseBuilder(w, kin);
    return;
  }
  const tribe = w.tribes[kin.tribe]!;
  switch (kin.task) {
    case TASK_FETCH_PILE: {
      const pile = kin.goalNode >= 0 && nearNode(w, kin, kin.goalNode) ? pileAt(w, kin.goalNode) : null;
      if (pile && pile.tribe === tribe.id && pile.logs > 0) {
        takeFromPile(w, pile, 1);
        tribe.woodUsed++;
        kin.carrying = CARRY_PILE;
      }
      builderNext(w, kin);
      return;
    }
    case TASK_RETURN:
      if (dropCarried(w, kin)) kin.task = TASK_NONE;
      builderNext(w, kin);
      return;
    case TASK_LEVEL:
      // Stage 10: on (or right by) the point: jump. Short of it (the way was
      // blocked): wait a moment at the site and look again.
      if (site.phase === LODGE_LEVEL && kin.jobNode >= 0 && within(w.graph, kin.node, kin.jobNode, 15)) {
        startJump(w, kin, kin.jobNode);
      } else {
        kin.task = TASK_TO_SITE;
        kin.jobNode = -1;
        kin.state = KIN_BUILDING;
        kin.timer = 10;
        kin.path = [];
        kin.pathIdx = 0;
      }
      return;
    case TASK_FETCH_TREE: {
      const t = treeById(w, kin.jobTree);
      if (usable(t) && nearNode(w, kin, t.node)) {
        kin.state = KIN_CHOPPING;
        kin.timer = CHOP_TICKS;
      } else {
        kin.jobTree = -1;
        builderNext(w, kin);
      }
      return;
    }
    case TASK_DELIVER:
      if (kin.carrying && nearNode(w, kin, site.door)) {
        if (site.delivered < costOf(site)) {
          kin.carrying = CARRY_NONE;
          site.delivered++;
          w.events.push({ type: 'siteWood', lodge: site.id, node: site.node });
        } else {
          kin.task = TASK_RETURN; // more than the site needs: back to a pile
        }
      }
      builderNext(w, kin);
      return;
    default:
      builderNext(w, kin);
  }
}

/** At the site: level, build, or (while wood is short) go and fetch some. */
function updateBuilding(w: World, kin: Kin): void {
  const site = lodgeById(w, kin.site);
  if (!site || site.built || site.wreck || kin.job !== JOB_BUILD) {
    releaseBuilder(w, kin);
    return;
  }
  if (site.phase === LODGE_BUILD) {
    site.workers++;
    return;
  }
  if (site.phase === LODGE_LEVEL) {
    // Stage 10: waiting for a point to jump on (all claimed); look again now and then.
    if (--kin.timer <= 0) builderNext(w, kin);
    return;
  }
  // Hauling: check now and then whether more wood needs fetching.
  if (--kin.timer <= 0) {
    kin.timer = 10;
    if (site.delivered + woodInTransit(w, site, kin) < costOf(site)) builderNext(w, kin);
  }
}

/** Stage 10: a builder jumps on footprint point `u` (it hops onto it if beside it). */
function startJump(w: World, kin: Kin, u: number): void {
  kin.state = KIN_LEVELLING;
  kin.task = TASK_LEVEL;
  kin.jobNode = u;
  kin.timer = LEVEL_JUMP_TICKS;
  kin.path = [];
  kin.pathIdx = 0;
  placeAtNode(w.graph, kin, u);
  kin.atNode = u;
}

/** Stage 10: one tick of a levelling jump; on landing the point moves a step toward level, then the next. */
function updateLevelling(w: World, kin: Kin): void {
  const site = lodgeById(w, kin.site);
  if (!site || site.built || site.wreck || kin.job !== JOB_BUILD) {
    releaseBuilder(w, kin);
    return;
  }
  if (--kin.timer > 0) return;
  if (site.phase === LODGE_LEVEL && kin.jobNode >= 0) levelLanded(w, site, kin, kin.jobNode);
  kin.jobNode = -1;
  kin.task = TASK_NONE;
  builderNext(w, kin);
}
