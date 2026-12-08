import { describe, expect, it } from 'vitest';
import {
  FX_ONE, fxFromInt, fxToInt, fxAdd, fxSub, fxMul, fxDiv, fxSqrt, fxSin, fxCos, fxToFloat,
  fxFromRatio, isqrt, idiv, ANGLE_FULL, ANGLE_QUARTER, FX_MAX, FX_MIN,
} from '../../src/sim/fixed';

const f = (x: number) => Math.round(x * FX_ONE);

describe('fixed point', () => {
  it('converts integers', () => {
    expect(fxFromInt(3)).toBe(3 * 65536);
    expect(fxToInt(fxFromInt(-7))).toBe(-7);
    expect(fxToInt(f(2.75))).toBe(2);
    expect(fxToInt(f(-2.25))).toBe(-3); // floor
  });

  it('adds and subtracts', () => {
    expect(fxAdd(f(1.5), f(2.25))).toBe(f(3.75));
    expect(fxSub(f(1.5), f(2.25))).toBe(f(-0.75));
  });

  it('multiplies exactly', () => {
    expect(fxMul(f(1.5), f(2))).toBe(f(3));
    expect(fxMul(f(-1.5), f(2))).toBe(f(-3));
    expect(fxMul(f(-1.5), f(-2.5))).toBe(f(3.75));
    expect(fxMul(f(0.5), f(0.5))).toBe(f(0.25));
    expect(fxMul(fxFromInt(181), fxFromInt(181))).toBe(fxFromInt(32761));
    // Matches exact BigInt arithmetic over many pseudo-random pairs.
    let s = 12345;
    for (let k = 0; k < 5000; k++) {
      s = (Math.imul(s, 1103515245) + 12345) | 0;
      const a = s >> 8;
      s = (Math.imul(s, 1103515245) + 12345) | 0;
      const b = s >> 12;
      const exact = Number(BigInt.asIntN(32, (BigInt(a) * BigInt(b)) >> 16n));
      expect(fxMul(a, b)).toBe(exact);
    }
  });

  it('divides', () => {
    expect(fxDiv(f(3), f(2))).toBe(f(1.5));
    expect(fxDiv(f(-3), f(2))).toBe(f(-1.5));
    expect(fxDiv(f(1), f(3))).toBe(21845);
    expect(fxDiv(f(-1), f(3))).toBe(-21845); // truncates toward zero
    expect(fxDiv(f(1), 0)).toBe(FX_MAX);
    expect(fxDiv(f(-1), 0)).toBe(FX_MIN);
    expect(fxFromRatio(2, 5)).toBe(26214);
    expect(idiv(7, 2)).toBe(3);
    expect(idiv(-7, 2)).toBe(-3);
    expect(idiv(7, -2)).toBe(-3);
    expect(idiv(2 ** 50 + 1, 3)).toBe(Number((2n ** 50n + 1n) / 3n));
  });

  it('takes square roots', () => {
    expect(isqrt(0)).toBe(0);
    expect(isqrt(15)).toBe(3);
    expect(isqrt(16)).toBe(4);
    expect(isqrt(2 ** 52 - 1)).toBe(2 ** 26 - 1);
    expect(fxSqrt(f(4))).toBe(f(2));
    expect(fxSqrt(f(2))).toBe(92681); // floor(sqrt(2) * 65536)
    expect(fxSqrt(f(-1))).toBe(0);
    for (const x of [0.01, 0.5, 3, 100, 12345]) {
      expect(Math.abs(fxToFloat(fxSqrt(f(x))) - Math.sqrt(x))).toBeLessThan(1e-4);
    }
  });

  it('computes sine and cosine from the lookup table', () => {
    expect(fxSin(0)).toBe(0);
    expect(fxSin(ANGLE_QUARTER)).toBe(FX_ONE);
    expect(fxSin(ANGLE_QUARTER * 2)).toBe(0);
    expect(fxSin(ANGLE_QUARTER * 3)).toBe(-FX_ONE);
    expect(fxCos(0)).toBe(FX_ONE);
    let maxErr = 0;
    for (let a = -ANGLE_FULL; a < 2 * ANGLE_FULL; a += 37) {
      const rad = (a / ANGLE_FULL) * Math.PI * 2;
      maxErr = Math.max(maxErr, Math.abs(fxToFloat(fxSin(a)) - Math.sin(rad)));
      maxErr = Math.max(maxErr, Math.abs(fxToFloat(fxCos(a)) - Math.cos(rad)));
    }
    expect(maxErr).toBeLessThan(5e-5);
  });
});
