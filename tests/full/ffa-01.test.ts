// Stage 13: the 4-AI free-for-all sweep (npm run test:full), seeds 1-3, and
// the target on the recorded table: see tests/sim/ffa.ts. The recorded
// results (tests/sim/ffa-recorded.json) are written by `npm run balance -- --ffa`.
import { describe, expect, it } from 'vitest';
import { ffaTarget, type FfaRecorded } from '../sim/ffa';
import { ffaSeeds } from '../sim/ffaseeds';
import recorded from '../sim/ffa-recorded.json';

const TABLE = recorded.sweep as Record<string, FfaRecorded> as Record<number, FfaRecorded>;

describe('the recorded 4-AI seeds 1-12', () => {
  it('meet the target: no slot or colour wins more than 5, all 12 end within 90 minutes', () => {
    expect(Object.keys(TABLE).map(Number)).toEqual(Array.from({ length: 12 }, (_, k) => k + 1));
    const { slotWins, colourWins, ended } = ffaTarget(TABLE);
    for (const w of [...slotWins, ...colourWins]) expect(w).toBeLessThanOrEqual(5);
    expect(ended).toBe(12);
  });
});

ffaSeeds([1, 2, 3], TABLE);
