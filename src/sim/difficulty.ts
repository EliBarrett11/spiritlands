// Stage 7: the three difficulty levels, in one table. The rival AI reads the
// wave rules; the sim reads only the training discount (it changes how long
// the rival's lodges take, so it has to be part of the deterministic state).

import {
  SPELL_BOLT, SPELL_BRIDGE, SPELL_CALL, SPELL_LEVEL, SPELL_MIRE, SPELL_MOUNTAIN, SPELL_SHAKE, SPELL_SKY, SPELL_SWARM, SPELL_WARD,
  SPELL_WHIRL,
} from './spells';

export const DIFF_EASY = 0;
export const DIFF_NORMAL = 1;
export const DIFF_HARD = 2;
export const DIFFICULTY_NAMES = ['easy', 'normal', 'hard'] as const;

export interface Difficulty {
  name: string;
  /** Ticks from the start of the match to the first wave. */
  firstWave: number;
  /** Ticks between waves after that. */
  waveEvery: number;
  /** Spearbearers in the first wave. */
  firstSize: number;
  /** Stage 9: the spells the rival's Spiritcaller may cast (once her tribe has unlocked them). */
  spells: readonly number[];
  /** Stage 12: how many of `spells` (the first not full, in order) the rival keeps charging at once. */
  charging: number;
  /** Stage 9: tier 3 spells she may cast per wave (-1: no limit). */
  tier3PerWave: number;
  /** The rival's training time, in per cent of normal. */
  trainPercent: number;
  /**
   * Stage 8: the rival's army mix, per cent of each kind it trains:
   * Spearbearers, Emberthrowers, Truthsingers, Shades (adding to 100). It
   * builds the lodges for the kinds it uses.
   */
  mix: readonly [number, number, number, number];
  /**
   * Stage 11b: what the rival builds to cross water: 0 nothing, 1 a Dock and
   * canoes (waves by canoe), 2 those and a Balloon Lodge and balloons (raids).
   */
  boats: number;
}

/** A minute in ticks (10 a second). */
const MIN = 600;

const TIER_1_2 = [SPELL_BOLT, SPELL_CALL, SPELL_SWARM, SPELL_BRIDGE, SPELL_LEVEL, SPELL_SKY, SPELL_WARD] as const;
const TIER_3 = [SPELL_WHIRL, SPELL_MIRE, SPELL_SHAKE] as const;

export const DIFFICULTIES: readonly Difficulty[] = [
  {
    name: 'Easy', firstWave: 12 * MIN, waveEvery: 6 * MIN, firstSize: 4, spells: [SPELL_BOLT, SPELL_CALL], charging: 2, tier3PerWave: 0,
    trainPercent: 100, mix: [70, 30, 0, 0], boats: 0,
  },
  {
    name: 'Normal', firstWave: 8 * MIN, waveEvery: 5 * MIN, firstSize: 6, spells: [...TIER_1_2, ...TIER_3], charging: 4, tier3PerWave: 1,
    trainPercent: 100, mix: [55, 25, 20, 0], boats: 1,
  },
  {
    name: 'Hard', firstWave: 5 * MIN, waveEvery: 4 * MIN, firstSize: 8, spells: [...TIER_1_2, ...TIER_3, SPELL_MOUNTAIN],
    charging: 5, tier3PerWave: -1, trainPercent: 80, mix: [45, 25, 15, 15], boats: 2,
  },
];

/**
 * Stage 8: after this long the match is dragging on: waves come every
 * LATE_WAVE_EVERY and the rival sends its whole army, home guard included.
 */
export const LATE_GAME = 40 * MIN;
export const LATE_WAVE_EVERY = 2 * MIN;

/** Each wave is this many units bigger than the one before... */
export const WAVE_GROWTH = 2;
/** ...up to this many. */
export const WAVE_MAX = 20;

/** The wave size for the n-th wave (0 = the first). */
export function waveSize(d: Difficulty, n: number): number {
  return Math.min(WAVE_MAX, d.firstSize + WAVE_GROWTH * n);
}

export function difficultyIndex(name: unknown): number {
  const k = DIFFICULTY_NAMES.indexOf(String(name).toLowerCase() as (typeof DIFFICULTY_NAMES)[number]);
  return k < 0 ? DIFF_NORMAL : k;
}
