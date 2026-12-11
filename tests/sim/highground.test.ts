// Stage 10: high ground. Standing higher gives ranged attacks, tower throws
// and spells more range, and lets everything see farther.
import { describe, expect, it } from 'vitest';
import { planetIndex } from '../../src/sim/planet';
import { ROLE_EMBER, ROLE_KIN, ROLE_SPEAR } from '../../src/sim/entities';
import { HEIGHT_STEP, SPELL_BOLT } from '../../src/sim/spells';
import { castRange } from '../../src/sim/spirit';
import { SPELL_RANGE } from '../../src/sim/spirit';
import { EMBER_RANGE, RANGE_BONUS_MAX, SIGHT, SIGHT_BONUS_MAX } from '../../src/sim/units';
import { MISSILE_FIREBALL, flightTicks } from '../../src/sim/combat';
import { FIREBALL_FLIGHT_MAX, FIREBALL_FLIGHT_MIN } from '../../src/sim/units';
import { rangeBonus, reachOf, sightBonus, sightOf } from '../../src/sim/fog';
import { N, lab, nodeOf, order, put, run, type Lab } from './unitlab';

/** Raises a square hill `steps` height steps above the lab's flat ground, centred on (ci, cj). */
function hill(L: Lab, ci: number, cj: number, half: number, steps: number): void {
  const base = L.s.heights[planetIndex(N, L.face, 2, 2)]!;
  for (let j = cj - half; j <= cj + half; j++) {
    for (let i = ci - half; i <= ci + half; i++) L.s.heights[planetIndex(N, L.face, i, j)] = base + steps * HEIGHT_STEP;
  }
}

describe('high ground', () => {
  it('range: +1 cell per 2 height steps above the target, capped', () => {
    const at = (steps: number) => rangeBonus(10 + steps * HEIGHT_STEP, 10);
    expect([0, 2, 4, 8].map(at)).toEqual([0, 1, 2, 4]);
    expect(at(1)).toBe(0);
    expect(at(20)).toBe(RANGE_BONUS_MAX);
    expect(RANGE_BONUS_MAX).toBe(4);
    // Nothing for shooting uphill.
    expect(rangeBonus(10, 10 + 8 * HEIGHT_STEP)).toBe(0);
  });

  it('sight: +1 cell per 2 height steps above the ground round about, capped', () => {
    const at = (steps: number) => sightBonus(steps * HEIGHT_STEP);
    expect([0, 2, 4, 8].map(at)).toEqual([0, 1, 2, SIGHT_BONUS_MAX]);
    expect(SIGHT_BONUS_MAX).toBe(3);
    expect(sightBonus(-20)).toBe(0);
  });

  it('a unit on a hill sees farther and an Emberthrower reaches farther', () => {
    const L = lab();
    hill(L, 20, 20, 1, 4);
    const up = put(L, 0, ROLE_KIN, 20, 20);
    const down = put(L, 0, ROLE_KIN, 40, 40);
    expect(sightOf(L.s, down)).toBe(SIGHT[ROLE_KIN]);
    expect(sightOf(L.s, up)).toBe(SIGHT[ROLE_KIN]! + 2);
    const ember = put(L, 0, ROLE_EMBER, 20, 20);
    expect(reachOf(L.s, ember)).toBe(EMBER_RANGE + 2);
    expect(reachOf(L.s, put(L, 0, ROLE_EMBER, 40, 41))).toBe(EMBER_RANGE);
  });

  it('an Emberthrower on a hill hits a Spearbearer below from beyond its normal range', () => {
    const shoot = (steps: number) => {
      const L = lab();
      hill(L, 20, 30, 1, steps);
      const ember = put(L, 0, ROLE_EMBER, 20, 30);
      const foe = put(L, 1, ROLE_SPEAR, 20 + EMBER_RANGE, 30); // just out of range on flat ground (grid steps here are a little over a cell)
      order(L, 0, { type: 'Attack', units: [ember.id], target: foe.id });
      // Until its first fireball is in the air: did it have to walk first?
      run(L, 200, () => L.s.missiles.length > 0);
      return { moved: ember.node !== nodeOf(L.s, L.face, 20, 30), threw: L.s.missiles.length > 0 };
    };
    // Flat: it has to walk to get in range. Four steps up: it throws from the hilltop.
    expect(shoot(0).moved).toBe(true);
    const high = shoot(4);
    expect(high.moved).toBe(false);
    expect(high.threw).toBe(true);
  });

  it('spells reach farther from high ground', () => {
    const L = lab();
    hill(L, 20, 20, 1, 8);
    const top = nodeOf(L.s, L.face, 20, 20);
    const below = nodeOf(L.s, L.face, 30, 20);
    expect(castRange(L.s, SPELL_BOLT, below, below)).toBe(SPELL_RANGE[SPELL_BOLT]);
    expect(castRange(L.s, SPELL_BOLT, top, below)).toBe(SPELL_RANGE[SPELL_BOLT]! + 4);
    expect(castRange(L.s, SPELL_BOLT, below, top)).toBe(SPELL_RANGE[SPELL_BOLT]);
  });

  it('a fireball flies longer the farther it is thrown', () => {
    const L = lab();
    const from = nodeOf(L.s, L.face, 20, 30);
    const t = [2, 5, 8, 30].map((d) => flightTicks(L.s, MISSILE_FIREBALL, from, nodeOf(L.s, L.face, 20 + d, 30)));
    for (let k = 1; k < t.length; k++) expect(t[k]).toBeGreaterThanOrEqual(t[k - 1]!);
    expect(t[0]).toBe(FIREBALL_FLIGHT_MIN);
    expect(t[2]).toBeGreaterThan(t[1]!);
    expect(t[3]).toBe(FIREBALL_FLIGHT_MAX);
  });
});
