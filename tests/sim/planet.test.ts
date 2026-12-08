import { describe, expect, it } from 'vitest';
import { createMatch } from '../../src/sim/state';
import {
  PLANET_N, cubePoint, planetIndex, landPerMille, HEIGHT_MIN, HEIGHT_MAX, generatePlanet,
} from '../../src/sim/planet';

describe('planet', () => {
  it('generates the same heights from the same seed', () => {
    const a = createMatch(777).planet;
    const b = createMatch(777).planet;
    expect(a.n).toBe(PLANET_N);
    expect(a.heights.length).toBe(6 * PLANET_N * PLANET_N);
    expect(Array.from(b.heights)).toEqual(Array.from(a.heights));
  });

  it('generates different heights from a different seed', () => {
    const a = createMatch(777).planet;
    const b = createMatch(778).planet;
    let diff = 0;
    for (let k = 0; k < a.heights.length; k++) if (a.heights[k] !== b.heights[k]) diff++;
    expect(diff).toBeGreaterThan(a.heights.length / 2);
  });

  it('is about 40% land with heights in range', () => {
    for (const seed of [1, 2, 3, 99, 123456]) {
      const p = createMatch(seed).planet;
      const land = landPerMille(p);
      expect(land).toBeGreaterThan(370);
      expect(land).toBeLessThan(430);
      let max = -Infinity;
      let min = Infinity;
      for (const h of p.heights) { max = Math.max(max, h); min = Math.min(min, h); }
      expect(min).toBeGreaterThanOrEqual(HEIGHT_MIN);
      expect(max).toBeLessThanOrEqual(HEIGHT_MAX);
      expect(max).toBeGreaterThan(40); // has some peaks
      expect(min).toBeLessThan(-10); // has some depth
    }
  });

  it('gives shared edge points the same height on both faces', () => {
    const n = PLANET_N;
    const p = generatePlanet(4242, n);
    const seen = new Map<string, number>();
    let shared = 0;
    for (let face = 0; face < 6; face++) {
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          if (i !== 0 && j !== 0 && i !== n - 1 && j !== n - 1) continue;
          const key = cubePoint(n, face, i, j).join(',');
          const h = p.heights[planetIndex(n, face, i, j)]!;
          const prev = seen.get(key);
          if (prev === undefined) seen.set(key, h);
          else { shared++; expect(h).toBe(prev); }
        }
      }
    }
    // Every edge point is shared: 12 edges * n points, minus corner bookkeeping.
    expect(shared).toBeGreaterThan(12 * (n - 2));
  });
});
