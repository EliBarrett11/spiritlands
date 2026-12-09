// Stage 8: control groups. Saving and recalling a group gives the same units, the
// dead drop out, and a double press is spotted; the orders a group gives replay
// to the same match (see tests/sim/units.test.ts for queued orders).
import { describe, expect, it } from 'vitest';
import { ControlGroups, DOUBLE_PRESS_MS } from '../../src/client/armyControl';

describe('control groups', () => {
  it('save and recall the same units, sorted, without the dead', () => {
    const g = new ControlGroups();
    g.save(3, [12, 4, 9]);
    expect(g.recall(3, 0, () => true).ids).toEqual([4, 9, 12]);
    expect(g.recall(3, 10_000, (id) => id !== 9).ids).toEqual([4, 12]);
    expect(g.groups[2]).toEqual([4, 12]); // the dead stay out
    expect(g.recall(5, 20_000, () => true).ids).toEqual([]);
  });

  it('spot a double press of the same number only', () => {
    const g = new ControlGroups();
    g.save(1, [1]);
    g.save(2, [2]);
    expect(g.recall(1, 1000, () => true).double).toBe(false);
    expect(g.recall(1, 1000 + DOUBLE_PRESS_MS - 1, () => true).double).toBe(true);
    expect(g.recall(2, 1000 + DOUBLE_PRESS_MS, () => true).double).toBe(false);
    expect(g.recall(2, 1000 + 3 * DOUBLE_PRESS_MS, () => true).double).toBe(false);
  });

  it('ignore numbers outside 1-9 and clear for a new match', () => {
    const g = new ControlGroups();
    g.save(0, [1]);
    g.save(10, [1]);
    expect(g.groups.every((x) => x.length === 0)).toBe(true);
    g.save(9, [7]);
    g.clear();
    expect(g.recall(9, 0, () => true).ids).toEqual([]);
  });
});
