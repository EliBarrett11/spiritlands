// Seeded random number generator (mulberry32). Pure integer maths.
// The match state owns exactly one of these; nothing else in the sim makes random numbers.

export interface Rng {
  /** Internal 32-bit state. Part of the match state and its checksum. */
  state: number;
}

export function createRng(seed: number): Rng {
  return { state: seed | 0 };
}

/** Next unsigned 32-bit value. */
export function rngNextU32(rng: Rng): number {
  rng.state = (rng.state + 0x6d2b79f5) | 0;
  let t = rng.state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}

/** Integer in [0, n). n must be in 1..2^31. Uses rejection sampling for an unbiased result. */
export function rngInt(rng: Rng, n: number): number {
  if (n <= 1) return 0;
  const limit = 0x100000000 - (0x100000000 % n);
  let v = rngNextU32(rng);
  while (v >= limit) v = rngNextU32(rng);
  return v % n;
}

/** Integer in [lo, hi] inclusive. */
export function rngRange(rng: Rng, lo: number, hi: number): number {
  return lo + rngInt(rng, hi - lo + 1);
}
