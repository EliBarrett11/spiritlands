// Stage 11h (B1): the War Lodge's geometry, on the CPU: the standard checks
// (door one Kin tall at the sim door node, no floating parts, inside the 4×2
// footprint, nothing above the top, deterministic, cloth tribe-masked), plus
// its own: the back door, the gate and the gable all on the door node's line
// (x = -0.5), the yard props inside the yard, torches as fire anchors.

import { describe, expect, it } from 'vitest';
import { checkBuilding, hashModel } from './modelChecks';
import { doorNodeOf } from '../../src/client/model/building';
import { buildSpearLodge, SPEAR } from '../../src/client/model/buildings/spear_lodge';

const node = doorNodeOf('spear_lodge');
checkBuilding('spear_lodge', buildSpearLodge, { doorNode: node });

describe('stage 11h: the War Lodge', () => {
  const m = buildSpearLodge(1);
  const part = (n: string) => m.parts.find((p) => p.name === n)!;
  it('puts the back door, the gate and the gable on the door node line (x = -0.5)', () => {
    expect(node[0]).toBe(-0.5);
    expect(m.anchors.door![0]).toBeCloseTo(node[0], 5);
    expect(m.anchors.extra!.gate![0]).toBeCloseTo(node[0], 5);
    const g = part('gableEnd');
    expect((g.min[0] + g.max[0]) / 2).toBeCloseTo(node[0], 2);
  });
  it('has the target, dummy and spear rack inside the yard, clear of the path to the door', () => {
    for (const n of ['target', 'dummy', 'spearRack']) {
      const p = part(n);
      expect(p.min[2]).toBeGreaterThan(SPEAR.backWing.zFront);
      expect(p.max[2]).toBeLessThan(SPEAR.fence.z);
      expect(p.max[0] < node[0] - 0.2 || p.min[0] > node[0] + 0.2).toBe(true);
    }
  });
  it('burns two torches by the gate (fire anchors, lanterns)', () => {
    expect(m.anchors.fire.length).toBe(2);
    expect(m.anchors.lanterns.length).toBe(2);
  });
  it('has its feather crest as the highest part', () => {
    const highest = m.parts.reduce((a, p) => (p.max[1] > a.max[1] ? p : a));
    expect(highest.kind).toBe('feather');
  });
  it('another seed builds different buffers', () => {
    expect(hashModel(buildSpearLodge(2))).not.toEqual(hashModel(m));
  });
});
