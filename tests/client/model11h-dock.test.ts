// Stage 11h (B2): the Dock's model, on the CPU: the standard checks, with
// the door tested at the shed's LAND-side door node (0, 0, -2) (the sim's
// door node (0, 0, 2) is the pier, over water), plus the orientation: the
// shed's door at -z, the slipway running down toward +z (the sim's
// SPOT_SHORE / pier side), the canoe past its end, stilts below the water.

import { describe, expect, it } from 'vitest';
import { checkBuilding } from './modelChecks';
import { doorNodeOf } from '../../src/client/model/building';
import { buildDock, DOCK, DOCK_LAND_DOOR } from '../../src/client/model/buildings/dock';

// Stage 14a: the canoe is the shared vehicle model, lying out on the water where a built one waits (past the footprint).
checkBuilding('dock', buildDock, { doorNode: DOCK_LAND_DOOR, outside: (p) => p.kind === 'canoe' });

describe('stage 11h: the Dock orientation', () => {
  const m = buildDock(1);
  const part = (n: string) => m.parts.find((p) => p.name === n)!;
  it('the pier is the sim door node, on the +z side', () => {
    expect(doorNodeOf('dock')).toEqual([0, 0, 2]);
    expect(m.anchors.extra!.pier).toEqual(doorNodeOf('dock'));
  });
  it('the shed door faces inland (-z), the slipway and canoe are at +z', () => {
    expect(m.anchors.door![2]).toBeLessThan(-1);
    expect(part('lintel').max[2]).toBeLessThan(-1);
    const slip = part('slipway');
    expect(slip.max[2]).toBeGreaterThan(0.4);
    const canoe = m.anchors.extra!.canoe!;
    expect(canoe[2]).toBeGreaterThan(m.anchors.extra!.slipEnd![2]);
    expect(part('canoeHull').min[2]).toBeGreaterThan(m.anchors.extra!.slipEnd![2]);
    expect(Math.abs(canoe[0] - doorNodeOf('dock')[0])).toBeLessThan(0.3);
  });
  it('the slipway slopes down toward the water', () => {
    const end = m.anchors.extra!.slipEnd!;
    expect(end[1]).toBeLessThan(DOCK.slip.yTop - 0.08);
  });
  it('every stilt reaches below the water line (the ground plane) and is wet wood', () => {
    const stilts = m.parts.filter((p) => p.kind === 'stilt');
    expect(stilts.length).toBeGreaterThanOrEqual(8);
    for (const s of stilts) { expect(s.min[1]).toBeLessThan(-0.05); expect(s.min[2]).toBeGreaterThan(-0.3); }
  });
  it('has the end lantern and the walkway with a rope rail', () => {
    expect(m.anchors.lanterns).toHaveLength(1);
    expect(m.anchors.lanterns[0]![2]).toBeGreaterThan(1);
    expect(part('ropeRail')).toBeDefined();
  });
});
