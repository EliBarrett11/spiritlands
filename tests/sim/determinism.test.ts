import { describe, expect, it } from 'vitest';
import { createMatch, step, checksumState } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';

function run(seed: number, ticks: number): number[] {
  const state = createMatch(seed);
  const queue = new CommandQueue();
  // Sprinkle some commands in so the command plumbing is part of the run.
  for (let t = 0; t < ticks; t += 37) queue.push({ type: 'noop', tick: t, player: t % 4 });
  const sums: number[] = [];
  for (let t = 0; t < ticks; t++) sums.push(step(state, queue.take(state.tick)));
  return sums;
}

describe('determinism', () => {
  it('produces identical checksums for 1000 ticks from the same seed', () => {
    const a = run(1234, 1000);
    const b = run(1234, 1000);
    expect(a.length).toBe(1000);
    for (let t = 0; t < 1000; t++) expect(b[t], `tick ${t}`).toBe(a[t]);
  });

  it('produces different checksums from a different seed', () => {
    const a = run(1234, 1000);
    const c = run(98765, 1000);
    let same = 0;
    for (let t = 0; t < 1000; t++) if (a[t] === c[t]) same++;
    expect(same).toBe(0);
  });

  it('checksum changes every tick', () => {
    const s = createMatch(5);
    const c0 = checksumState(s);
    const c1 = step(s, []);
    expect(c1).not.toBe(c0);
  });

  it('rejects commands stamped for another tick', () => {
    const s = createMatch(5);
    const bad: Command = { type: 'noop', tick: 3, player: 0 };
    expect(() => step(s, [bad])).toThrow();
  });
});
