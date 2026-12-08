import { describe, expect, it } from 'vitest';
import { createRng, rngNextU32, rngInt, rngRange } from '../../src/sim/rng';
import { CommandQueue } from '../../src/sim/commands';

describe('rng', () => {
  it('is reproducible from a seed', () => {
    const a = createRng(42);
    const b = createRng(42);
    for (let i = 0; i < 100; i++) expect(rngNextU32(a)).toBe(rngNextU32(b));
  });

  it('differs between seeds', () => {
    const a = createRng(1);
    const b = createRng(2);
    expect(rngNextU32(a)).not.toBe(rngNextU32(b));
  });

  it('produces values in range', () => {
    const r = createRng(7);
    const counts = new Array(6).fill(0);
    for (let i = 0; i < 6000; i++) {
      const v = rngInt(r, 6);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(6);
      counts[v]++;
    }
    for (const c of counts) expect(c).toBeGreaterThan(800);
    for (let i = 0; i < 100; i++) {
      const v = rngRange(r, -3, 3);
      expect(v).toBeGreaterThanOrEqual(-3);
      expect(v).toBeLessThanOrEqual(3);
    }
  });
});

describe('command queue', () => {
  it('returns commands for a tick in deterministic order', () => {
    const q = new CommandQueue();
    q.push({ type: 'noop', tick: 5, player: 2 });
    q.push({ type: 'noop', tick: 5, player: 1 });
    q.push({ type: 'noop', tick: 6, player: 0 });
    expect(q.pendingCount).toBe(3);
    expect(q.take(4)).toEqual([]);
    expect(q.take(5).map((c) => c.player)).toEqual([1, 2]);
    expect(q.take(5)).toEqual([]);
    expect(q.pendingCount).toBe(1);
  });
});
