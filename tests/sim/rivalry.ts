// Stage 8: AI against AI on Normal, seeds 1-20. Each seed is played on two sims
// in step (identical checksums every tick) and must give the recorded result;
// the recorded table must meet the fairness target. The seeds are split over
// four test files so they run in parallel.
import { describe, expect, it } from 'vitest';
import { checksumState } from '../../src/sim/state';
import { aiMatch } from './aimatch';

export const MIN = 600;
export const LIMIT = 60 * MIN;

/** Winner and end tick per seed, from tools/balance (see BUILD_LOG stage 8). */
export const RECORDED: Record<number, { winner: number; end: number }> = {
  1: { winner: 0, end: 26585 },
  2: { winner: 1, end: 21638 },
  3: { winner: 1, end: 19724 },
  4: { winner: 1, end: 15447 },
  5: { winner: 0, end: 14367 },
  6: { winner: 1, end: 26003 },
  7: { winner: 1, end: 24696 },
  8: { winner: 0, end: 17256 },
  9: { winner: 0, end: 13051 },
  10: { winner: 1, end: 27036 },
  11: { winner: 0, end: 33044 },
  12: { winner: 0, end: 19691 },
  13: { winner: 1, end: 21016 },
  14: { winner: 1, end: 18936 },
  15: { winner: 0, end: 23884 },
  16: { winner: 0, end: 25371 },
  17: { winner: 1, end: 25044 },
  18: { winner: 0, end: 19174 },
  19: { winner: 1, end: 15724 },
  20: { winner: 0, end: 29543 },
};

/** Each tribe wins 8-12 of the 20, and at least 18 end within 60 minutes. */
export function meetsTarget(table: typeof RECORDED): { wins: number[]; ended: number } {
  const rows = Object.values(table);
  const wins = [0, 1].map((t) => rows.filter((r) => r.winner === t).length);
  const ended = rows.filter((r) => r.winner >= 0 && r.end <= LIMIT).length;
  return { wins, ended };
}

export function rivalrySeeds(seeds: number[]): void {
  describe('AI against AI on Normal', () => {
    for (const seed of seeds) {
      it(`seed ${seed}: the recorded result, the same on two sims`, () => {
        const r = aiMatch(seed, LIMIT);
        expect(r.diverged).toBe(-1);
        expect(checksumState(r.b)).toBe(checksumState(r.a));
        expect(r.b.result).toEqual(r.a.result);
        const want = RECORDED[seed]!;
        expect({ winner: r.a.result.winner, end: r.a.result.winner >= 0 ? r.a.result.endTick : -1 }).toEqual(want);
        expect(r.ms / r.ticks).toBeLessThan(6);
      }, 1_200_000);
    }
  });
}
