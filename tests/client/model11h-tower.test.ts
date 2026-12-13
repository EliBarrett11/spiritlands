// Stage 11h (B2): the Lookout Tower's model, on the CPU: the standard checks
// (no door: the ladder), plus the stand rule: the manning unit is drawn on
// anchors.extra.stand, which must be on the deck's top, inside the rail, with
// nothing of the railing below a standing unit's knee, and the ladder on the
// sim's door node line.

import { describe, expect, it } from 'vitest';
import { checkBuilding } from './modelChecks';
import { DOOR_H, doorNodeOf } from '../../src/client/model/building';
import { buildTower, TOWER_KNEE } from '../../src/client/model/buildings/tower';

checkBuilding('tower', buildTower);

describe('stage 11h: the Tower stand', () => {
  const m = buildTower(1);
  const part = (n: string) => m.parts.find((p) => p.name === n)!;
  const stand = m.anchors.extra!.stand!;
  it('the stand is on the deck top', () => {
    const deck = part('deck');
    expect(Math.abs(stand[1] - deck.max[1])).toBeLessThan(1e-6);
    expect(stand[0]).toBeGreaterThan(deck.min[0]); expect(stand[0]).toBeLessThan(deck.max[0]);
    expect(stand[2]).toBeGreaterThan(deck.min[2]); expect(stand[2]).toBeLessThan(deck.max[2]);
    expect(stand[1]).toBeGreaterThan(1.1); expect(stand[1]).toBeLessThan(1.5);
  });
  it('the stand is inside the rail, with room for a unit (a Kin is 0.6 tall, about 0.3 wide)', () => {
    const posts = ['FL', 'FR', 'BR', 'BL'].map((n) => part(`railPost${n}`));
    const xIn = [Math.max(...posts.filter((p) => p.min[0] < stand[0]).map((p) => p.max[0])), Math.min(...posts.filter((p) => p.min[0] > stand[0]).map((p) => p.min[0]))];
    const zIn = [Math.max(...posts.filter((p) => p.min[2] < stand[2]).map((p) => p.max[2])), Math.min(...posts.filter((p) => p.min[2] > stand[2]).map((p) => p.min[2]))];
    expect(stand[0] - xIn[0]!).toBeGreaterThan(0.15); expect(xIn[1]! - stand[0]).toBeGreaterThan(0.15);
    expect(stand[2] - zIn[0]!).toBeGreaterThan(0.15); expect(zIn[1]! - stand[2]).toBeGreaterThan(0.15);
  });
  it('the railing is open below the knee and below the waist of a standing unit', () => {
    for (const n of ['FL', 'FR', 'BR', 'BL']) {
      const rail = part(`rail${n}`);
      expect(rail.min[1] - stand[1]).toBeGreaterThan(TOWER_KNEE);
      expect(rail.max[1] - stand[1]).toBeLessThan(DOOR_H * 0.75);
    }
    // Nothing hangs in front of the unit: the front banner is under the deck.
    expect(part('bannerFront').max[1]).toBeLessThanOrEqual(stand[1]);
  });
  it('the ladder is at the front, on the door node line', () => {
    const foot = m.anchors.extra!.ladderFoot!;
    expect(foot[0]).toBeCloseTo(doorNodeOf('tower')[0], 6);
    expect(foot[2]).toBeGreaterThan(0.5);
    expect(part('ladder').max[1]).toBeGreaterThan(stand[1] - 0.05);
  });
  it('has a lantern and the pole is the highest part (the feather crown on top)', () => {
    expect(m.anchors.lanterns).toHaveLength(1);
    expect(m.anchors.top).toBeGreaterThan(part('pole').max[1]);
  });
});
