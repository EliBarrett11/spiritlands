// Stage 11h (B3): the Campfire's model (src/client/model/buildings/campfire.ts).
import { describe, expect, it } from 'vitest';
import { checkBuilding } from './modelChecks';
import { buildCampfire } from '../../src/client/model/buildings/campfire';

checkBuilding('campfire', buildCampfire);

describe('stage 11h: the Campfire rules', () => {
  const m = buildCampfire(1);

  it('stays inside about ±0.9, clear of the dancers on the ring at ±1.5', () => {
    for (const p of m.parts) {
      for (const k of [0, 2]) {
        expect(p.min[k]!, p.name).toBeGreaterThan(-0.95);
        expect(p.max[k]!, p.name).toBeLessThan(0.95);
      }
    }
  });

  it('has its parts: 10 ring stones, crossed fire logs, a wrapped seat, 2 bundles, a spit on 2 forks', () => {
    expect(m.parts.filter((p) => p.kind === 'stone').length).toBe(10);
    expect(m.parts.filter((p) => p.name.startsWith('fireLog')).length).toBeGreaterThanOrEqual(4);
    for (const n of ['seat', 'seatWrap', 'bundle0', 'bundle1', 'forkL', 'forkR', 'spitRod', 'roast']) expect(m.parts.some((p) => p.name === n), n).toBe(true);
  });

  it('puts the existing fire effect on the logs, low and in the middle, and its smoke above', () => {
    const f = m.anchors.fire[0]!;
    expect(Math.hypot(f[0], f[2])).toBeLessThan(0.05);
    expect(f[1]).toBeGreaterThan(0);
    expect(f[1]).toBeLessThan(0.2);
    expect(m.anchors.smoke[0]![1]).toBeGreaterThan(f[1]);
    // Low: a Kin (0.6) stands well over it.
    expect(m.anchors.top).toBeLessThan(0.6);
  });
});
