// Stage 11b: Wanderers whose group lives near water go and drink.
import { describe, expect, it } from 'vitest';
import { planetIndex } from '../../src/sim/planet';
import { ROLE_CALLER, ROLE_KIN, ROLE_WANDERER, placeAtNode, type Kin } from '../../src/sim/entities';
import { JOB_DRINK, KIN_DRINKING, spawnKinAt, type SimEvent } from '../../src/sim/kin';
import { nodeHeight } from '../../src/sim/pathfind';
import { checksumState, step } from '../../src/sim/state';
import { DRINK_TICKS } from '../../src/sim/units';
import { lab, N, nodeOf, run, type Lab } from './unitlab';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const events = (L: Lab, type: SimEvent['type']): any[] => L.events.filter((e) => e.type === type);

/** The lab with a lake (i 40 to 60, j 5 to 58), and Wanderer groups of `size` round (36, 30) (by the lake) and (10, 30) (30 cells off). */
function drinkLab(seed = 11, size = 5): { L: Lab; near: Kin[]; far: Kin[] } {
  const L = lab(seed);
  for (let j = 5; j <= 58; j++) for (let i = 40; i <= 60; i++) L.s.heights[planetIndex(N, L.face, i, j)] = -4;
  const group = (i: number, j: number) => {
    const home = nodeOf(L.s, L.face, i, j);
    const out: Kin[] = [];
    for (let k = 0; k < size; k++) {
      const u = nodeOf(L.s, L.face, i - 1 + (k % 3), j - 1 + Math.floor(k / 3));
      const w = spawnKinAt(L.s, -1, u, ROLE_WANDERER);
      placeAtNode(L.s.graph, w, u);
      w.jobNode = home;
      out.push(w);
    }
    return out;
  };
  return { L, near: group(36, 30), far: group(10, 30) };
}

describe('Wanderers drinking', () => {
  it('a group by the lake goes to drink within a minute, one far from water never does', () => {
    const { L, near, far } = drinkLab();
    const seen = new Set<number>();
    let longest = 0;
    const timers = new Map<number, number>();
    run(L, 600, () => {
      for (const k of near) {
        if (k.state === KIN_DRINKING) {
          seen.add(k.id);
          // Facing the water: jobNode is the water point it drinks from, beside it.
          expect(nodeHeight(L.s.graph, L.s.heights, k.jobNode)).toBeLessThanOrEqual(0);
          expect(k.job).toBe(JOB_DRINK);
          timers.set(k.id, (timers.get(k.id) ?? 0) + 1);
          longest = Math.max(longest, timers.get(k.id)!);
        } else timers.set(k.id, 0);
      }
      return false;
    });
    const drinks = events(L, 'drinkStart');
    expect(drinks.length).toBeGreaterThan(0);
    expect(seen.size).toBeGreaterThan(0);
    for (const d of drinks) {
      expect(near.map((k) => k.id)).toContain(d.unit);
      expect(nodeHeight(L.s.graph, L.s.heights, d.water)).toBeLessThanOrEqual(0);
      expect(nodeHeight(L.s.graph, L.s.heights, d.node)).toBeGreaterThan(0);
    }
    // 4 seconds a drink.
    expect(longest).toBeLessThanOrEqual(DRINK_TICKS);
    expect(longest).toBeGreaterThanOrEqual(DRINK_TICKS - 1);
    expect(far.some((k) => k.job === JOB_DRINK)).toBe(false);
    // Back to wandering round their home afterwards.
    run(L, 600);
    const home = nodeOf(L.s, L.face, 36, 30);
    for (const k of near) if (k.state !== KIN_DRINKING && k.job !== JOB_DRINK) expect(k.jobNode).toBe(home);
  });

  it('is the same on two sims in step', () => {
    const A = drinkLab(5), B = drinkLab(5);
    let drinks = 0;
    for (let t = 0; t < 900; t++) {
      const a = step(A.L.s, []), b = step(B.L.s, []);
      expect(a).toBe(b);
      drinks += A.L.s.events.filter((e) => e.type === 'drinkStart').length;
    }
    expect(drinks).toBeGreaterThan(0);
    expect(checksumState(A.L.s)).toBe(checksumState(B.L.s));
  });

  it('a drinking Wanderer can be won over', () => {
    const { L, near } = drinkLab();
    run(L, 900, () => near.some((k) => k.state === KIN_DRINKING));
    const k = near.find((x) => x.state === KIN_DRINKING)!;
    expect(k).toBeDefined();
    const caller = L.s.entities.byId.get(L.s.tribes[0]!.caller) as Kin;
    expect(caller.role).toBe(ROLE_CALLER);
    placeAtNode(L.s.graph, caller, k.node);
    caller.path = [];
    caller.pathIdx = 0;
    run(L, 60, () => k.role !== ROLE_WANDERER);
    expect(k.role).toBe(ROLE_KIN);
    expect(k.tribe).toBe(0);
    expect(k.state).not.toBe(KIN_DRINKING);
    expect(k.job).not.toBe(JOB_DRINK);
    expect(events(L, 'converted').some((e) => e.unit === k.id)).toBe(true);
    run(L, 100);
    expect(k.dead).toBe(0);
  });
});
