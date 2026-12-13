// Stage 11i (items 2-4): grounding sizes and the base occlusion.
import { describe, expect, it } from 'vitest';
import { CONTACT, modelContactSize } from '../../src/client/model/contactShadow';
import { modelEntry } from '../../src/client/model/registry';
import { BASE_AO_DARK, BASE_AO_HEIGHT, baseAO } from '../../src/client/model/polish11i';

describe('stage 11i grounding', () => {
  it("sizes each contact shadow from the model's own footing, not a generic size", () => {
    for (const id of ['lodge', 'spear_lodge', 'tower', 'dock']) {
      const m = modelEntry(id).build(1);
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const p of m.parts) {
        if (p.min[1]! > 0.15) continue;
        x0 = Math.min(x0, p.min[0]!); x1 = Math.max(x1, p.max[0]!); z0 = Math.min(z0, p.min[2]!); z1 = Math.max(z1, p.max[2]!);
      }
      const { size } = modelContactSize(m, 2, false);
      expect(size.hx, id).toBeCloseTo(((x1 - x0) / 2) * CONTACT.fit * 2, 5);
      expect(size.hy, id).toBeCloseTo(((z1 - z0) / 2) * CONTACT.fit * 2, 5);
    }
  });

  it('darkens only upright faces near the ground', () => {
    expect(baseAO(0, 1)).toBeCloseTo(1 - BASE_AO_DARK);
    expect(baseAO(0, 0)).toBe(1);
    expect(baseAO(BASE_AO_HEIGHT * 1.01, 1)).toBe(1);
    expect(baseAO(BASE_AO_HEIGHT * 0.5, 1)).toBeGreaterThan(1 - BASE_AO_DARK);
  });
});
