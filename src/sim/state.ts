// Match state and the fixed-tick step function.

import { type Command } from './commands';
import { Fnv1a } from './checksum';
import { type Rng, createRng, rngNextU32 } from './rng';
import { type Planet, generatePlanet, PLANET_N } from './planet';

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
  /** Total commands applied so far; a stand-in until real commands exist. */
  commandsApplied: number;
}

export function createMatch(seed: number, planetN: number = PLANET_N): MatchState {
  const rng = createRng(seed);
  // The terrain seed comes from the match RNG, so the RNG stays the only source of randomness.
  const terrainSeed = rngNextU32(rng) | 0;
  return {
    seed: seed | 0,
    tick: 0,
    rng,
    planet: generatePlanet(terrainSeed, planetN),
    commandsApplied: 0,
  };
}

function applyCommand(state: MatchState, cmd: Command): void {
  switch (cmd.type) {
    case 'noop':
      state.commandsApplied++;
      break;
  }
}

/**
 * Advances the match by one tick, applying the commands stamped for this tick.
 * Returns the checksum of the state after the tick.
 */
export function step(state: MatchState, commandsForThisTick: readonly Command[]): number {
  for (const cmd of commandsForThisTick) {
    if (cmd.tick !== state.tick) {
      throw new Error(`command for tick ${cmd.tick} applied on tick ${state.tick}`);
    }
    applyCommand(state, cmd);
  }
  state.tick++;
  return checksumState(state);
}

/** 32-bit FNV-1a over all sim state. */
export function checksumState(state: MatchState): number {
  const h = new Fnv1a();
  h.u32(state.seed).u32(state.tick).u32(state.rng.state).u32(state.commandsApplied);
  h.u32(state.planet.n).u32(state.planet.terrainSeed).array(state.planet.heights);
  return h.digest();
}
