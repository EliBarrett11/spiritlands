// Stage 7: the three difficulty levels, in one table. The rival AI reads the
// wave rules; the sim reads only the training discount (it changes how long
// the rival's lodges take, so it has to be part of the deterministic state).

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
  /** Whether the rival Spiritcaller casts spells. */
  spells: boolean;
  /** The rival's training time, in per cent of normal. */
  trainPercent: number;
}

/** A minute in ticks (10 a second; a plain number, so this module imports nothing). */
const MIN = 600;

export const DIFFICULTIES: readonly Difficulty[] = [
  { name: 'Easy', firstWave: 12 * MIN, waveEvery: 6 * MIN, firstSize: 4, spells: false, trainPercent: 100 },
  { name: 'Normal', firstWave: 8 * MIN, waveEvery: 5 * MIN, firstSize: 6, spells: true, trainPercent: 100 },
  { name: 'Hard', firstWave: 5 * MIN, waveEvery: 4 * MIN, firstSize: 8, spells: true, trainPercent: 80 },
];

/** Each wave is this many Spearbearers bigger than the one before... */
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
