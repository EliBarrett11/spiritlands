// AI against AI on Normal (stage 8; stage 9 split into a quick set and the
// full sweep). Each seed is played on two sims in step (identical checksums
// every tick) and must give the recorded result. The recorded results live in
// rivalry-recorded.json, which `npm run balance` rewrites.
//
//   - `npm test` plays the three quick seeds (tests/sim/rivalry-quick-*.test.ts),
//     one of them a seed whose homes are split by water (bridges needed).
//   - `npm run test:full` also plays seeds 1-20 (tests/full/), two seeds a
//     file so they spread over every worker, and checks the table meets the
//     fairness target.
import { describe, expect, it } from 'vitest';
import { checksumState, type MatchState } from '../../src/sim/state';
import { KIND_KIN, KIND_LODGE, ROLE_CALLER } from '../../src/sim/entities';
import { aiMatch } from './aimatch';
import recorded from './rivalry-recorded.json';

export const MIN = 600;
export const LIMIT = 60 * MIN;

export interface Recorded { winner: number; end: number }

/** Winner and end tick per seed of the 20-seed sweep (from tools/balance; see BUILD_LOG). */
export const RECORDED: Record<number, Recorded> = Object.fromEntries(
  Object.entries(recorded.sweep).map(([k, v]) => [Number(k), v as Recorded]),
);
/** The quick seeds in `npm test`, and their results. */
export const QUICK: Record<number, Recorded> = Object.fromEntries(
  Object.entries(recorded.quick).map(([k, v]) => [Number(k), v as Recorded]),
);

/** Each tribe wins 8-12 of the 20, and all 20 end within 60 minutes (the target; stage 11 and before allowed 18). */
export function meetsTarget(table: Record<number, Recorded>): { wins: number[]; ended: number } {
  const rows = Object.values(table);
  const wins = [0, 1].map((t) => rows.filter((r) => r.winner === t).length);
  const ended = rows.filter((r) => r.winner >= 0 && r.end <= LIMIT).length;
  return { wins, ended };
}

function liveUnits(m: MatchState, tribe: number): number {
  return m.entities.list.filter((e) => e.kind === KIND_KIN && e.tribe === tribe && !e.dead && e.hp > 0 && e.role !== ROLE_CALLER).length;
}

/**
 * One `it` per seed: the recorded result on two sims in step, with the stats adding up.
 * `twinTicks` limits the second sim to the match's start (stage 13: keeps `npm test` under 90 s).
 */
export function rivalrySeeds(seeds: number[], table: Record<number, Recorded> = RECORDED, twinTicks = Infinity): void {
  const whole = twinTicks === Infinity;
  describe('AI against AI on Normal', () => {
    for (const seed of seeds) {
      it(`seed ${seed}: the recorded result, the same on two sims${whole ? '' : twinTicks > 0 ? ` for ${twinTicks} ticks` : ' (one sim)'}`, () => {
        const r = aiMatch(seed, LIMIT, undefined, undefined, twinTicks);
        expect(r.diverged).toBe(-1);
        if (whole) {
          expect(checksumState(r.b)).toBe(checksumState(r.a));
          expect(r.b.result).toEqual(r.a.result);
        } else {
          expect(r.b.tick).toBe(Math.min(twinTicks, r.a.tick));
        }
        const want = table[seed]!;
        expect({ winner: r.a.result.winner, end: r.a.result.winner >= 0 ? r.a.result.endTick : -1 }).toEqual(want);
        expect(r.badIdentity).toEqual([]);
        expect(r.spellErrors).toEqual([]);
        if (r.a.result.winner >= 0) {
          // The loser is defeated by the rule, the winner isn't.
          const loser = r.a.tribes[1 - r.a.result.winner]!;
          expect(loser.defeated).toBe(r.a.result.endTick);
          expect(liveUnits(r.a, loser.id)).toBe(0);
          expect(r.a.entities.list.some((e) => e.kind === KIND_LODGE && e.tribe === loser.id && !e.wreck)).toBe(false);
        }
        for (const t of r.a.tribes) {
          expect(t.stats.trained).toBeLessThanOrEqual(t.stats.enlisted);
          expect(t.stats.peakPop).toBeGreaterThanOrEqual(t.stats.startKin);
        }
        // Every kill is someone's loss (Spiritcallers count as kills but not as Kin or units lost).
        const kills = r.a.tribes.reduce((n, t) => n + t.stats.kills, 0);
        const lost = r.a.tribes.reduce((n, t) => n + t.stats.kinLost + t.stats.unitsLost, 0) + r.callerDeaths;
        expect(kills).toBeLessThanOrEqual(lost);
        // Speed: both AIs thinking and the sim stepping, on average.
        expect(r.ms / r.ticks).toBeLessThan(6);
      }, 1_200_000);
    }
  });
}
