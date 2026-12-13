// Stage 13: the 4-AI sweep's per-seed tests (tests/full/ffa-*.test.ts); the
// match itself is played by ffa.ts (kept free of vitest so scripts can use it).
import { describe, expect, it } from 'vitest';
import { KIND_LODGE } from '../../src/sim/entities';
import { FFA_LIMIT, ffaMatch, type FfaRecorded } from './ffa';

/**
 * One `it` per seed (tests/full/): the recorded result (winner slot, colour,
 * end tick), the match over within 90 minutes, the winner the only tribe
 * standing, every other one beaten with nothing left, and the AIs' own
 * time a tick (think and step together) under 6 ms on average.
 */
export function ffaSeeds(seeds: number[], table: Record<number, FfaRecorded>): void {
  describe('four AIs on Normal, free for all', () => {
    for (const seed of seeds) {
      it(`seed ${seed}: the recorded result, over within 90 minutes`, () => {
        const r = ffaMatch(seed);
        expect({ winner: r.winner, colour: r.colour, end: r.end }).toEqual(table[seed]);
        expect(r.winner).toBeGreaterThanOrEqual(0);
        expect(r.end).toBeLessThanOrEqual(FFA_LIMIT);
        for (const t of r.m.tribes) {
          if (t.id === r.winner) { expect(t.defeated).toBe(-1); continue; }
          expect(t.defeated).toBeGreaterThanOrEqual(0);
          expect(t.defeated).toBeLessThanOrEqual(r.end);
          expect(r.m.entities.list.some((e) => e.kind === KIND_LODGE && e.tribe === t.id && !e.wreck)).toBe(false);
        }
        expect((r.thinkMs + r.stepMs) / r.ticks).toBeLessThan(6);
      }, 3_600_000);
    }
  });
}
