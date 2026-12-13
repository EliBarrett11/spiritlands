// Stage 11h (B1): the Truthsinger Lodge's geometry, on the CPU: the standard
// checks (door one Kin tall at the sim door node, no floating parts, inside
// the footprint, nothing above the top, deterministic, cloth tribe-masked),
// plus its own: the eaves at about the Lodge's 1.15×, and solid normals out.

import { describe, expect, it } from 'vitest';
import { checkBuilding, hashModel } from './modelChecks';
import { doorNodeOf } from '../../src/client/model/building';
import { buildTruthLodge } from '../../src/client/model/buildings/truth_lodge';

checkBuilding('truth_lodge', buildTruthLodge, { doorNode: doorNodeOf('truth_lodge') });

describe('stage 11h: the Truthsinger Lodge', () => {
  const m = buildTruthLodge(1);
  it('is wider and lower than the Lodge: eaves about 2.0, top under 1.6', () => {
    expect(m.size.eaves).toBeGreaterThan(1.9);
    expect(m.size.eaves).toBeLessThan(2.4);
    expect(m.size.height).toBeLessThan(1.6);
  });
  it('has 4 windows, the spirit eye, a double door', () => {
    expect(m.anchors.windows.length).toBe(4);
    expect(m.parts.some((p) => p.name === 'spiritEye')).toBe(true);
    expect(m.parts.filter((p) => p.name.startsWith('door') && p.mesh === 'cloth').length).toBe(2);
  });
  it('another seed builds different buffers', () => {
    expect(hashModel(buildTruthLodge(2))).not.toEqual(hashModel(m));
  });
});
