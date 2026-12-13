// Match state and the fixed-tick step function.

import { type Command } from './commands';
import { Fnv1a } from './checksum';
import { type Rng, createRng, rngNextU32 } from './rng';
import { type Planet, generatePlanet, PLANET_N } from './planet';
import { applySculpt } from './sculpt';
import { type Graph, getGraph } from './graph';
import { type EntityStore, createEntityStore, compactEntities, KIND_KIN, KIND_LODGE, KIND_TREE, KIND_WOODPILE, KIND_CANOE, KIND_BALLOON, type Vehicle, type Building } from './entities';
import { orderPlace, orderQueueTrain, orderTrain, updateLodges } from './lodges';
import { type Pathfinder, createPathfinder } from './pathfind';
import {
  type SimEvent, type Tribe, KIN_START, onTerrainChanged, orderGather, orderMove, placeTribeAndTrees, updateKin,
} from './kin';
import { updateTrees } from './trees';
import {
  type Missile, type PendingConvert, type PendingHit, orderAttack, orderAttackMove, orderEnterTower, orderExitTower, orderGuard,
  updateMissiles,
} from './combat';
import {
  type SpellEffect, WANDERER_COUNT, fadeCaller, orderCast, orderPray, orderSetCharging, placeWanderers, updateEffects, updateMana,
} from './spirit';
import { GROUND_ROCK, GROUND_PLAIN } from './spells';
import { updateSongs } from './spellbook';
import { footprintOf } from './lodges';
import { type MatchResult, RESULT_NONE, STAT_KEYS, updateOutcome } from './outcome';
import { DIFFICULTIES, DIFF_NORMAL } from './difficulty';
import { orderDance, updateCampfires } from './campfire';
import { orderGuardCaller, orderPatrol, orderStandGround } from './orders';
import { type FogSource, type LodgeMemory, checksumFog, initFog, updateFog } from './fog';
import { updateHealing } from './healing';
import { separateUnits } from './spacing';
import { orderBoard, orderBuildVehicle, orderMoveVehicle, orderUnload, updateVehicles } from './vehicles';

/** Simulation ticks per second. The renderer interpolates between ticks. */
export const TICK_RATE = 10;
export const TICK_MS = 1000 / TICK_RATE;
/** Length of a full day-night cycle, in ticks (4 minutes). */
export const DAY_TICKS = 4 * 60 * TICK_RATE;

export interface MatchState {
  seed: number;
  tick: number;
  rng: Rng;
  planet: Planet;
  /** Total commands applied so far. */
  commandsApplied: number;
  /**
   * Grid indices whose height changed during the last step (every alias of a
   * shared point is listed). Output for the renderer, not part of the state.
   */
  lastChanged: number[];
  /** Walking graph for the planet (derived from its size; not part of the state). */
  graph: Graph;
  /** The planet's heights (the same array as planet.heights). */
  heights: Int32Array;
  entities: EntityStore;
  tribes: Tribe[];
  pathfinder: Pathfinder;
  /** What happened during the last step, for the renderer. Not part of the state. */
  events: SimEvent[];
  /** Unique points sculpting may not change (the Spirit Circle and the wood pile). */
  locked: Uint8Array;
  /** Nodes inside buildings (walls for the pathfinder); derived, not part of the checksum. */
  blocked: Uint8Array;
  /** Spells under way. */
  effects: SpellEffect[];
  /** Stage 8: fireballs and spears in the air. */
  missiles: Missile[];
  /** Stage 8: blows and conversions collected during the unit update (empty between ticks; not state). */
  hits: PendingHit[] | null;
  converts: PendingConvert[];
  /** Who won and when (stage 7; winner -1 while the match goes on). */
  result: MatchResult;
  /** Difficulty index (difficulty.ts), for the rival. */
  difficulty: number;
  /** Stage 9: ground left by spells, per graph node (GROUND_*; mire, lava, cooled rock). */
  terrain: Uint8Array;
  /**
   * Stage 10: the planet's heights hashed on their own (not state: a cache for
   * checksumState, which rehashed all 24 576 of them every tick). Worked out
   * again on any tick heights change (every sim write reports to
   * lastChanged), every HEIGHTS_REHASH_TICKS ticks regardless, and whenever
   * `heightsSumOf` isn't this match's heights array.
   */
  heightsSum: number;
  heightsSumOf: Int32Array | null;
  /** Spells released this tick, joining `effects` after the unit update (empty between ticks). */
  newEffects: SpellEffect[];
  /** Points spells changed this tick (not state: for crediting the buildings they wreck). */
  spellTouch: Map<number, { spell: number; tribe: number }>;
  /** Stage 9b: whether the coming-soon buildings (Dock, Balloon Lodge) may be placed (MatchOptions.comingSoon). */
  comingSoon: boolean;
  /**
   * Stage 10, fog of war (fog.ts): per tribe (state.tribes order), per graph
   * node, FOG_UNEXPLORED / FOG_EXPLORED / FOG_VISIBLE.
   */
  fog: Uint8Array[];
  /** Whether fog of war is on (MatchOptions.fog). Off: everything is visible to everyone. */
  fogOn: boolean;
  /** Per viewing tribe, the last-seen state of every enemy building it has seen, sorted by lodge id. */
  memory: LodgeMemory[][];
  /** Per tribe, per node, how many sight discs cover it (derived from fogSrc; not hashed itself). */
  fogCount: Uint16Array[];
  /** Per tribe, an order-free hash of its fog map, kept up to date as it changes (for the checksum). */
  fogSum: number[];
  /** The sight discs on the map, sorted by entity id. */
  fogSrc: FogSource[];
  /** A hash of fogSrc and memory, worked out at each fog update (they change only then), for the checksum. */
  fogHash: number;
}

export interface MatchOptions {
  planetN?: number;
  /** Kin in the starting tribe (default KIN_START). */
  kinCount?: number;
  /** Wanderers placed around the world (default WANDERER_COUNT). */
  wanderers?: number;
  /** Stage 6: a rival tribe (player 1) on the far side of the world. Off unless asked for. */
  rival?: boolean;
  /** Stage 7: the rival's difficulty (DIFF_EASY, DIFF_NORMAL or DIFF_HARD; default Normal). */
  difficulty?: number;
  /** Stage 9b: allow placing the coming-soon buildings (the Dock and Balloon Lodge; the client's ?debug=stages). Default false. */
  comingSoon?: boolean;
  /** Stage 10: fog of war (default true; the client's ?fog=off turns it off). */
  fog?: boolean;
}

export function createMatch(seed: number, options: number | MatchOptions = {}): MatchState {
  const opts: MatchOptions = typeof options === 'number' ? { planetN: options } : options;
  const planetN = opts.planetN ?? PLANET_N;
  const rng = createRng(seed);
  // The terrain seed comes from the match RNG, so the RNG stays the only source of randomness.
  const terrainSeed = rngNextU32(rng) | 0;
  const planet = generatePlanet(terrainSeed, planetN);
  const graph = getGraph(planetN);
  const state: MatchState = {
    seed: seed | 0,
    tick: 0,
    rng,
    planet,
    commandsApplied: 0,
    lastChanged: [],
    graph,
    heights: planet.heights,
    entities: createEntityStore(),
    tribes: [],
    pathfinder: createPathfinder(graph.topo.uniqueCount),
    events: [],
    locked: new Uint8Array(graph.topo.uniqueCount),
    blocked: new Uint8Array(graph.topo.uniqueCount),
    effects: [],
    missiles: [],
    hits: null,
    converts: [],
    result: { winner: RESULT_NONE, endTick: -1 },
    difficulty: DIFF_NORMAL,
    terrain: new Uint8Array(graph.topo.uniqueCount),
    heightsSum: 0,
    heightsSumOf: null,
    newEffects: [],
    spellTouch: new Map(),
    comingSoon: opts.comingSoon === true,
    fog: [],
    fogOn: opts.fog !== false,
    memory: [],
    fogCount: [],
    fogSum: [],
    fogSrc: [],
    fogHash: 0,
  };
  placeTribeAndTrees(state, 0, Math.max(0, Math.min(5000, (opts.kinCount ?? KIN_START) | 0)), opts.rival === true);
  placeWanderers(state, Math.max(0, Math.min(1000, (opts.wanderers ?? WANDERER_COUNT) | 0)));
  const d = opts.difficulty;
  state.difficulty = typeof d === 'number' && DIFFICULTIES[d] ? d : DIFF_NORMAL;
  // Only the rival gets the difficulty's training discount.
  if (state.tribes[1]) state.tribes[1].trainPercent = DIFFICULTIES[state.difficulty]!.trainPercent;
  initFog(state, opts.fog !== false);
  return state;
}

function applyCommand(state: MatchState, cmd: Command): void {
  switch (cmd.type) {
    case 'noop':
      break;
    case 'RaiseLand':
      applySculpt(state.planet, 'raise', cmd, state.lastChanged, state.locked);
      break;
    case 'LowerLand':
      applySculpt(state.planet, 'lower', cmd, state.lastChanged, state.locked);
      break;
    case 'FlattenLand':
      applySculpt(state.planet, 'flatten', cmd, state.lastChanged, state.locked);
      break;
    case 'MoveUnits':
      orderMove(state, cmd.player, cmd.units, cmd.face, cmd.i, cmd.j, cmd.queued === true);
      break;
    case 'GatherTree':
      orderGather(state, cmd.player, cmd.units, cmd.tree);
      break;
    case 'PlaceBuilding':
      orderPlace(state, cmd.player, cmd.building, cmd.face, cmd.i, cmd.j, cmd.facing);
      break;
    case 'Pray':
      orderPray(state, cmd.player, cmd.units);
      break;
    case 'CastSpell':
      orderCast(state, cmd.player, cmd.spell, cmd.face, cmd.i, cmd.j);
      break;
    case 'SetCharging':
      orderSetCharging(state, cmd.player, cmd.spell, cmd.on);
      break;
    case 'Train':
      orderTrain(state, cmd.player, cmd.building, cmd.count);
      break;
    case 'Attack':
      orderAttack(state, cmd.player, cmd.units, cmd.target, cmd.queued === true);
      break;
    case 'AttackMove':
      orderAttackMove(state, cmd.player, cmd.units, cmd.face, cmd.i, cmd.j, cmd.queued === true);
      break;
    case 'Guard':
      orderGuard(state, cmd.player, cmd.units, cmd.face, cmd.i, cmd.j, cmd.radius);
      break;
    case 'EnterTower':
      orderEnterTower(state, cmd.player, cmd.units, cmd.tower);
      break;
    case 'ExitTower':
      orderExitTower(state, cmd.player, cmd.units);
      break;
    case 'Dance':
      orderDance(state, cmd.player, cmd.units, cmd.campfire);
      break;
    case 'QueueTrain':
      orderQueueTrain(state, cmd.player, cmd.units, cmd.building);
      break;
    case 'GuardCaller':
      orderGuardCaller(state, cmd.player, cmd.units);
      break;
    case 'Patrol':
      orderPatrol(state, cmd.player, cmd.units, cmd.points);
      break;
    case 'StandGround':
      orderStandGround(state, cmd.player, cmd.units, cmd.on);
      break;
    // Stage 11b: canoes and balloons (vehicles.ts).
    case 'Board':
      orderBoard(state, cmd.player, cmd.units, cmd.vehicle);
      break;
    case 'MoveVehicle':
      orderMoveVehicle(state, cmd.player, cmd.vehicle, cmd.face, cmd.i, cmd.j);
      break;
    case 'Unload':
      orderUnload(state, cmd.player, cmd.vehicle, cmd.units, cmd.face, cmd.i, cmd.j);
      break;
    case 'BuildVehicle':
      orderBuildVehicle(state, cmd.player, cmd.building);
      break;
  }
  state.commandsApplied++;
}

/**
 * Advances the match by one tick, applying the commands stamped for this tick.
 * Returns the checksum of the state after the tick.
 */
export function step(state: MatchState, commandsForThisTick: readonly Command[]): number {
  state.lastChanged = [];
  state.events = [];
  for (const cmd of commandsForThisTick) {
    if (cmd.tick !== state.tick) {
      throw new Error(`command for tick ${cmd.tick} applied on tick ${state.tick}`);
    }
    applyCommand(state, cmd);
  }
  // Stage 12: the charging hint, once, on the first tick.
  if (state.tick === 0) for (const t of state.tribes) state.events.push({ type: 'chargeHint', tribe: t.id });
  updateEffects(state);
  // Stage 12: Trance Song's entranced count down and go home.
  updateSongs(state);
  updateMissiles(state);
  const levelStart = terrainHooks(state);
  updateTrees(state.entities);
  updateKin(state);
  // Stage 11b: canoes sail, balloons fly, wrecks sink and fall; passengers move with them.
  updateVehicles(state);
  // Stage 11: units on the ground never stand inside each other (spacing.ts).
  separateUnits(state);
  updateLodges(state);
  updateCampfires(state);
  updateHealing(state);
  updateMana(state);
  // Levelling building sites changes the ground too.
  terrainHooks(state, levelStart);
  updateOutcome(state, (t) => fadeCaller(state, t));
  compactEntities(state.entities);
  updateFog(state);
  state.tick++;
  return checksumState(state);
}

/** Runs the terrain-change hooks for heights changed since `from` in lastChanged. */
function terrainHooks(state: MatchState, from = 0): number {
  if (state.lastChanged.length > from) {
    const changed = new Uint8Array(state.graph.topo.uniqueCount);
    for (let k = from; k < state.lastChanged.length; k++) {
      const u = state.graph.topo.uniqueOf[state.lastChanged[k]!]!;
      changed[u] = 1;
      // Stage 9: cooled lava whose height changes counts as levelled.
      if (state.terrain[u] === GROUND_ROCK) state.terrain[u] = GROUND_PLAIN;
    }
    // Buildings standing before, to credit the ones a spell's ground change wrecks to that spell.
    const touch = state.spellTouch;
    const standing = touch.size > 0
      ? state.entities.list.filter((e) => e.kind === KIND_LODGE && !e.dead && !e.wreck) : [];
    const feet = standing.map((l) => (l.kind === KIND_LODGE ? footprintOf(state, l) : []));
    onTerrainChanged(state, changed);
    standing.forEach((l, k) => {
      if (l.kind !== KIND_LODGE || (!l.dead && !l.wreck)) return;
      for (const u of feet[k]!) {
        const by = touch.get(u);
        if (by) {
          state.events.push({ type: 'spellWreck', spell: by.spell, tribe: by.tribe, lodge: l.id, node: l.node });
          break;
        }
      }
    });
  }
  return state.lastChanged.length;
}

/** checksumState hashes every height afresh at least this often, whatever lastChanged says. */
export const HEIGHTS_REHASH_TICKS = 64;

/** A 32-bit checksum over all sim state (checksum.ts). */
export function checksumState(state: MatchState): number {
  const h = new Fnv1a();
  h.u32(state.seed).u32(state.tick).u32(state.rng.state).u32(state.commandsApplied);
  const heights = state.planet.heights;
  if (state.heightsSumOf !== heights || state.lastChanged.length > 0 || state.tick % HEIGHTS_REHASH_TICKS === 0) {
    state.heightsSum = new Fnv1a().array(heights).digest();
    state.heightsSumOf = heights;
  }
  h.u32(state.planet.n).u32(state.planet.terrainSeed).u32(state.heightsSum);
  h.u32(state.entities.nextId).u32(state.entities.list.length);
  for (const e of state.entities.list) {
    h.u32(e.id).u32(e.kind).u32(e.face).u32(e.x).u32(e.y).u32(e.node);
    if (e.kind === KIND_TREE) {
      h.u32(e.species).u32(e.logs).u32(e.growth).u32(e.timer).u32(e.burn);
    } else if (e.kind === KIND_KIN) {
      h.u32(e.tribe).u32(e.state).u32(e.job).u32(e.jobTree).u32(e.jobNode).u32(e.carrying).u32(e.timer);
      h.u32(e.role).u32(e.hp).u32(e.convert).u32(e.spell).u32(e.spellNode).u32(e.castTimer);
      h.u32(e.throwFace).u32(e.throwX0).u32(e.throwY0).u32(e.throwX1).u32(e.throwY1);
      h.u32(e.pathIdx).u32(e.atNode).u32(e.pathPending).u32(e.goalNode).u32(e.goalMode).u32(e.stopShort);
      h.array(e.path);
      h.u32(e.lodge).u32(e.site).u32(e.task).u32(e.prevJob).u32(e.prevTree);
      h.u32(e.target).u32(e.atkTimer).u32(e.post).u32(e.amove).u32(e.guard).u32(e.flee).u32(e.fleeJob).u32(e.fleeRef).u32(e.hitBy);
      h.u32(e.hidden).u32(e.reveal).u32(e.trance).u32(e.chant).u32(e.hush).u32(e.backed).u32(e.speedCap).array(e.orders);
      h.u32(e.panic).u32(e.ward).u32(e.sink).u32(e.stun).u32(e.fightBack);
      h.array(e.patrol).u32(e.patrolIdx).u32(e.stand).u32(e.hurtTick);
      h.u32(e.vehicle).u32(e.drown).u32(e.veil).u32(e.song).u32(e.songTribe);
    } else if (e.kind === KIND_LODGE) {
      h.u32(e.tribe).u32(e.gi).u32(e.gj).u32(e.built).u32(e.phase).u32(e.levelTarget);
      h.u32(e.delivered).u32(e.progress).u32(e.occupants).u32(e.breedTimer);
      h.u32(e.wreck).u32(e.door).u32(e.workers).u32(e.facing).array(e.ground);
      h.u32(e.btype).u32(e.hp).u32(e.queue).u32(e.trainTimer).u32(e.trainee);
      h.u32(e.fire).u32(e.fireDmg).u32(e.garrison);
      h.array(e.line);
    } else if (e.kind === KIND_WOODPILE) {
      h.u32(e.tribe).u32(e.logs);
    } else if (e.kind === KIND_CANOE || e.kind === KIND_BALLOON) {
      // Stage 11b vehicles.
      const v = e as Vehicle;
      h.u32(v.tribe).u32(v.hp).array(v.passengers).u32(v.state).u32(v.timer).u32(v.home);
      h.array(v.path).u32(v.pathIdx).u32(v.dirX).u32(v.dirY);
      h.u32(v.goal).u32(v.pathPending).u32(v.atNode).array(v.drop).u32(v.alt).u32(v.hitBy);
    } else {
      const c = e as Building;
      h.u32(c.tribe).u32(c.facing);
    }
  }
  for (const t of state.tribes) {
    h.u32(t.id).u32(t.player).u32(t.homeNode).u32(t.circle).u32(t.wood).u32(t.woodUsed).u32(t.woodLost);
    h.u32(t.reserve).u32(t.manaAcc).u32(t.shareRem).array(t.charging).array(t.progress).array(t.charges).u32(t.caller).u32(t.defeated).u32(t.trainPercent);
    for (const k of STAT_KEYS) h.u32(t.stats[k]);
    h.array(t.spellCasts).array(t.spellKills).array(t.spellWrecks);
  }
  h.u32(state.result.winner).u32(state.result.endTick).u32(state.difficulty).u32(state.comingSoon ? 1 : 0);
  h.u32(state.effects.length);
  for (const fx of state.effects) {
    h.u32(fx.spell).u32(fx.tribe).u32(fx.caster).u32(fx.node).u32(fx.timer).array(fx.nodes).array(fx.order).array(fx.data);
  }
  // Ground spells left: only the points that aren't plain (most are).
  const ground = state.terrain;
  // (Read four points at a time, skipping the plain ones; the same values in the same order.)
  const words = ground.byteOffset % 4 === 0 ? new Uint32Array(ground.buffer, ground.byteOffset, ground.length >> 2) : null;
  const from = words ? words.length << 2 : 0;
  if (words) {
    for (let k = 0; k < words.length; k++) {
      if (words[k] === 0) continue;
      for (let u = k << 2; u < (k << 2) + 4; u++) if (ground[u] !== 0) h.u32(u).u32(ground[u]!);
    }
  }
  for (let u = from; u < ground.length; u++) if (ground[u] !== 0) h.u32(u).u32(ground[u]!);
  h.u32(state.missiles.length);
  for (const m of state.missiles) h.u32(m.kind).u32(m.tribe).u32(m.by).u32(m.target).u32(m.from).u32(m.node).u32(m.timer).u32(m.flight);
  const pf = state.pathfinder;
  h.array(pf.queue).u32(pf.active).u32(pf.searches).u32(pf.expanded).u32(pf.start).u32(pf.goal).u32(pf.mode);
  h.u32(pf.best).u32(pf.heapN.length);
  checksumFog(state, h);
  return h.digest();
}
