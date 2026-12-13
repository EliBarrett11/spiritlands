// Stage 11h (B1): the Ember Lodge's geometry, on the CPU: the standard checks
// (door one Kin tall at the sim door node, no floating parts, inside the
// footprint, nothing above the top, deterministic, cloth tribe-masked), plus
// its own: smoke from the roof's fire pit, fire in the two braziers by the door.

import { describe, expect, it } from 'vitest';
import { checkBuilding, hashModel } from './modelChecks';
import { doorNodeOf } from '../../src/client/model/building';
import { buildEmberLodge } from '../../src/client/model/buildings/ember_lodge';

checkBuilding('ember_lodge', buildEmberLodge, { doorNode: doorNodeOf('ember_lodge') });

describe('stage 11h: the Ember Lodge', () => {
  const m = buildEmberLodge(1);
  it('smokes from the fire pit on the roof top', () => {
    expect(m.anchors.smoke.length).toBe(1);
    const pit = m.parts.find((p) => p.name === 'pitStones')!;
    expect(m.anchors.smoke[0]![1]).toBeGreaterThan(pit.min[1]);
  });
  it('has fire in two braziers beside the door, in front of the wall', () => {
    expect(m.anchors.fire.length).toBe(2);
    for (const f of m.anchors.fire) expect(f[2]).toBeGreaterThan(0.5);
    expect(m.anchors.fire[0]![0]).toBeLessThan(0);
    expect(m.anchors.fire[1]![0]).toBeGreaterThan(0);
  });
  it('has 4 vents, 4 corner banners, about 1.5 wide at the eaves', () => {
    expect(m.parts.filter((p) => p.kind === 'vent').length).toBe(4);
    expect(m.parts.filter((p) => p.name.startsWith('cornerBanner')).length).toBe(4);
    expect(m.size.eaves!).toBeGreaterThan(1.4);
    expect(m.size.eaves!).toBeLessThan(1.8);
  });
  it('another seed builds different buffers', () => {
    expect(hashModel(buildEmberLodge(2))).not.toEqual(hashModel(m));
  });
});
