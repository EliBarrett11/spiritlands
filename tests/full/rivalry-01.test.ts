// The full AI-against-AI sweep (npm run test:full), seeds 1 and 2: see tests/sim/rivalry.ts.
import { describe, expect, it } from 'vitest';
import { RECORDED, meetsTarget, rivalrySeeds } from '../sim/rivalry';

describe('the recorded seeds 1-20', () => {
  it('meet the target: each tribe wins 8-12, all 20 end within 60 minutes', () => {
    expect(Object.keys(RECORDED).map(Number)).toEqual(Array.from({ length: 20 }, (_, k) => k + 1));
    const { wins, ended } = meetsTarget(RECORDED);
    for (const w of wins) {
      expect(w).toBeGreaterThanOrEqual(8);
      expect(w).toBeLessThanOrEqual(12);
    }
    expect(ended).toBe(20); // (stage 12: all 20, the target)
  });
});

rivalrySeeds([1, 2]);
