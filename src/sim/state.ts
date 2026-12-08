// Match state and the fixed-tick step function.

import { type Command } from './commands';
import { Fnv1a } from './checksum';
import { type Rng, createRng, rngNextU32 } from './rng';
import { type Planet, generatePlanet, PLANET_N } from './planet';
import { applySculpt } from './sculpt';
import { type Graph, getGraph } from './graph';
import { type EntityStore, createEntityStore, compactEntities, KIND_KIN, KIND_TREE } from './entities';
import { type Pathfinder, createPathfinder } from './pathfind';
import {
  type SimEvent, type Tribe, KIN_START, onTerrainChanged, orderGather, orderMove, placeTribeAndTrees, updateKin,
} from './kin';
import { updateTrees } from './trees';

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
}

export interface MatchOptions {
  planetN?: number;
  /** Kin in the starting tribe (default KIN_START). */
  kinCount?: number;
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
  };
  placeTribeAndTrees(state, 0, Math.max(0, Math.min(5000, (opts.kinCount ?? KIN_START) | 0)));
  return state;
}

function applyCommand(state: MatchState, cmd: Command): void {
  switch (cmd.type) {
    case 'noop':
      break;
    case 'RaiseLand':
      applySculpt(state.planet, 'raise', cmd, state.lastChanged);
      break;
    case 'LowerLand':
      applySculpt(state.planet, 'lower', cmd, state.lastChanged);
      break;
    case 'FlattenLand':
      applySculpt(state.planet, 'flatten', cmd, state.lastChanged);
      break;
    case 'MoveUnits':
      orderMove(state, cmd.player, cmd.units, cmd.face, cmd.i, cmd.j);
      break;
    case 'GatherTree':
      orderGather(state, cmd.player, cmd.units, cmd.tree);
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
  if (state.lastChanged.length > 0) {
    const changed = new Uint8Array(state.graph.topo.uniqueCount);
    for (const g of state.lastChanged) changed[state.graph.topo.uniqueOf[g]!] = 1;
    onTerrainChanged(state, changed);
  }
  updateTrees(state.entities);
  updateKin(state);
  compactEntities(state.entities);
  state.tick++;
  return checksumState(state);
}

/** 32-bit FNV-1a over all sim state. */
export function checksumState(state: MatchState): number {
  const h = new Fnv1a();
  h.u32(state.seed).u32(state.tick).u32(state.rng.state).u32(state.commandsApplied);
  h.u32(state.planet.n).u32(state.planet.terrainSeed).array(state.planet.heights);
  h.u32(state.entities.nextId).u32(state.entities.list.length);
  for (const e of state.entities.list) {
    h.u32(e.id).u32(e.kind).u32(e.face).u32(e.x).u32(e.y).u32(e.node);
    if (e.kind === KIND_TREE) {
      h.u32(e.species).u32(e.logs).u32(e.growth).u32(e.timer);
    } else if (e.kind === KIND_KIN) {
      h.u32(e.tribe).u32(e.state).u32(e.job).u32(e.jobTree).u32(e.jobNode).u32(e.carrying).u32(e.timer);
      h.u32(e.pathIdx).u32(e.atNode).u32(e.pathPending).u32(e.goalNode).u32(e.goalMode).u32(e.stopShort);
      h.array(e.path);
    } else {
      h.u32(e.tribe);
    }
  }
  for (const t of state.tribes) {
    h.u32(t.id).u32(t.player).u32(t.homeNode).u32(t.circle).u32(t.pile).u32(t.pileNode).u32(t.wood);
  }
  const pf = state.pathfinder;
  h.array(pf.queue).u32(pf.active).u32(pf.searches).u32(pf.expanded).u32(pf.start).u32(pf.goal).u32(pf.mode);
  h.u32(pf.best).u32(pf.heapN.length);
  return h.digest();
}
