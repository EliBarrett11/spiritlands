// Stage 11h (B2): the Shade Lodge's model, on the CPU: the standard checks
// (door one Kin tall at the sim's door node, nothing floats, nothing above
// the top, tribe-coloured cloth, deterministic), plus its own rules.

import { describe, expect, it } from 'vitest';
import { checkBuilding } from './modelChecks';
import { doorNodeOf } from '../../src/client/model/building';
import { buildShadeLodge } from '../../src/client/model/buildings/shade_lodge';

checkBuilding('shade_lodge', buildShadeLodge, { doorNode: doorNodeOf('shade_lodge') });

describe('stage 11h: the Shade Lodge', () => {
  const m = buildShadeLodge(1);
  const part = (n: string) => m.parts.find((p) => p.name === n)!;
  it('has four poles with caps, cloth walls and roof, a vent with the smoke anchor and a glow inside', () => {
    for (const c of ['FL', 'FR', 'BR', 'BL']) { expect(part(`pole${c}`)).toBeDefined(); expect(part(`cap${c}`)).toBeDefined(); }
    for (const w of ['Front', 'Right', 'Back', 'Left']) { expect(part(`wall${w}`).mesh).toBe('cloth'); expect(part(`roof${w}`).mesh).toBe('cloth'); }
    const vent = part('vent');
    expect(m.anchors.smoke).toHaveLength(1);
    const s = m.anchors.smoke[0]!;
    expect(s[2]).toBeLessThan(0); // at the back
    expect(Math.abs(s[1] - vent.max[1])).toBeLessThan(0.01);
    expect(m.anchors.lanterns).toHaveLength(1);
    expect(m.anchors.lanterns[0]![2]).toBeLessThan(0);
  });
  it('the door is 0.5 wide and the poles are the tallest solid frame (the crown above them)', () => {
    expect(m.anchors.doorWidth).toBeCloseTo(0.5, 5);
    expect(m.anchors.top).toBeGreaterThan(part('poleFL').max[1]);
  });
  it('another seed builds a slightly different tent', () => {
    const a = buildShadeLodge(2);
    expect(a.solid.getAttribute('position').array).not.toEqual(m.solid.getAttribute('position').array);
  });
});
