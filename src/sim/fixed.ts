// 16.16 fixed-point maths in 32-bit signed integers.
//
// Every value in simulation state is an integer. This module is the only place
// that knows the fixed-point format. All operations are exact integer arithmetic:
// intermediate products are split so they never exceed 2^53, and results are
// wrapped to int32 with `| 0`, so every JS engine gives bit-identical answers.

import { SIN_QUARTER, SIN_QUARTER_SIZE } from './sintable';

export type Fx = number; // an int32 holding a 16.16 fixed-point value

export const FX_SHIFT = 16;
export const FX_ONE: Fx = 1 << FX_SHIFT; // 65536
export const FX_HALF: Fx = FX_ONE >> 1;
export const FX_MAX: Fx = 0x7fffffff;
export const FX_MIN: Fx = -0x80000000;

/** Binary angle units: a full turn is 65536. */
export const ANGLE_FULL = 1 << 16;
export const ANGLE_HALF = ANGLE_FULL >> 1;
export const ANGLE_QUARTER = ANGLE_FULL >> 2;

export function fxFromInt(n: number): Fx {
  return (n << FX_SHIFT) | 0;
}

/** Integer part, rounded toward negative infinity. */
export function fxToInt(a: Fx): number {
  return a >> FX_SHIFT;
}

/** Builds a fixed value from a ratio of two integers (exact, truncated). */
export function fxFromRatio(num: number, den: number): Fx {
  return fxDiv(fxFromInt(num), fxFromInt(den));
}

export function fxAdd(a: Fx, b: Fx): Fx {
  return (a + b) | 0;
}

export function fxSub(a: Fx, b: Fx): Fx {
  return (a - b) | 0;
}

/**
 * a * b in 16.16, truncated toward negative infinity. Wraps on overflow.
 * Split into 16-bit halves so every partial product is an exact integer.
 */
export function fxMul(a: Fx, b: Fx): Fx {
  const ah = a >> 16;
  const al = a & 0xffff;
  const bh = b >> 16;
  const bl = b & 0xffff;
  // (ah*2^16 + al)(bh*2^16 + bl) / 2^16
  //   = ah*bh*2^16 + ah*bl + al*bh + (al*bl)/2^16
  const hi = Math.imul(Math.imul(ah, bh), 65536);
  const mid = (ah * bl + al * bh) | 0; // each term < 2^47, sum exact, then wrap
  const lo = (al * bl) >>> 16; // al*bl < 2^32, exact
  return (hi + mid + lo) | 0;
}

/** Exact integer division of two safe integers, truncated toward zero. */
export function idiv(n: number, d: number): number {
  const an = Math.abs(n);
  const ad = Math.abs(d);
  let q = Math.floor(an / ad);
  // Correct any floating-point rounding so q is the true integer quotient.
  let r = an - q * ad;
  while (r < 0) { q -= 1; r += ad; }
  while (r >= ad) { q += 1; r -= ad; }
  return (n < 0) !== (d < 0) ? -q : q;
}

/** a / b in 16.16, truncated toward zero. Division by zero saturates. */
export function fxDiv(a: Fx, b: Fx): Fx {
  if (b === 0) return a >= 0 ? FX_MAX : FX_MIN;
  const q = idiv(a * 65536, b); // |a*65536| < 2^47: exact
  if (q > FX_MAX) return FX_MAX;
  if (q < FX_MIN) return FX_MIN;
  return q | 0;
}

/** Integer square root of a non-negative safe integer (floor). */
export function isqrt(n: number): number {
  if (n <= 0) return 0;
  let x = Math.floor(Math.sqrt(n));
  // Correct so that x*x <= n < (x+1)*(x+1) exactly.
  while (x * x > n) x -= 1;
  while ((x + 1) * (x + 1) <= n) x += 1;
  return x;
}

/** Square root in 16.16. Negative input returns 0. */
export function fxSqrt(a: Fx): Fx {
  if (a <= 0) return 0;
  return isqrt(a * 65536) | 0; // sqrt(a/2^16) * 2^16 = sqrt(a * 2^16)
}

/** Sine of a binary angle (65536 = full turn), result in 16.16. */
export function fxSin(angle: number): Fx {
  const a = angle & 0xffff;
  const quadrant = a >> 14;
  const pos = a & 0x3fff; // 0..16383 within the quadrant
  const p = quadrant & 1 ? 0x4000 - pos : pos; // mirror for quadrants 1 and 3
  const scaled = p * SIN_QUARTER_SIZE; // index * 16384
  const idx = scaled >> 14;
  const frac = scaled & 0x3fff;
  const v0 = SIN_QUARTER[idx]!;
  const v1 = idx < SIN_QUARTER_SIZE ? SIN_QUARTER[idx + 1]! : v0;
  const v = v0 + (((v1 - v0) * frac) >> 14);
  return quadrant >= 2 ? -v | 0 : v;
}

/** Cosine of a binary angle (65536 = full turn), result in 16.16. */
export function fxCos(angle: number): Fx {
  return fxSin((angle + ANGLE_QUARTER) | 0);
}

export function fxClamp(a: Fx, lo: Fx, hi: Fx): Fx {
  return a < lo ? lo : a > hi ? hi : a;
}

export function fxAbs(a: Fx): Fx {
  return a < 0 ? -a | 0 : a;
}

/** Linear interpolation a + (b - a) * t, t in 16.16 (0..1). */
export function fxLerp(a: Fx, b: Fx, t: Fx): Fx {
  return (a + fxMul((b - a) | 0, t)) | 0;
}

/** Converts to a JS float. For the renderer and tests only: never store the result in sim state. */
export function fxToFloat(a: Fx): number {
  return a / FX_ONE;
}
