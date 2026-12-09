// Stage 8 AI-against-AI seeds 1-5 (see rivalry.ts), and the target on the whole table.
import { describe, expect, it } from 'vitest';
import { RECORDED, meetsTarget, rivalrySeeds } from './rivalry';

describe('the recorded seeds 1-20', () => {
  it('meet the target: each tribe wins 8-12, at least 18 end within 60 minutes', () => {
    expect(Object.keys(RECORDED).map(Number)).toEqual(Array.from({ length: 20 }, (_, k) => k + 1));
    const { wins, ended } = meetsTarget(RECORDED);
    for (const w of wins) {
      expect(w).toBeGreaterThanOrEqual(8);
      expect(w).toBeLessThanOrEqual(12);
    }
    expect(ended).toBeGreaterThanOrEqual(18);
  });
});

rivalrySeeds([1, 2, 3, 4, 5]);
