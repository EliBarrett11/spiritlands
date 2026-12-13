// Stage 11h (B3): the Balloon Lodge's model (src/client/model/buildings/balloon_lodge.ts).
import { describe, expect, it } from 'vitest';
import { checkBuilding } from './modelChecks';
import { doorNodeOf } from '../../src/client/model/building';
import { BALLOON_PARTS, buildBalloonLodge, withoutParts } from '../../src/client/model/buildings/balloon_lodge';
import { SWAY_BREATH } from '../../src/client/model/kit';

checkBuilding('balloon_lodge', buildBalloonLodge);

describe('stage 11h: the Balloon Lodge rules', () => {
  const m = buildBalloonLodge(1);
  const part = (n: string) => m.parts.find((p) => p.name === n)!;

  it('has every hideable part, and hiding them drops only their triangles', () => {
    for (const n of BALLOON_PARTS) expect(m.parts.some((p) => p.name === n), n).toBe(true);
    expect(m.hideable).toEqual([...BALLOON_PARTS]);
    const cut = withoutParts(m, m.hideable);
    expect(cut.cloth.getIndex()!.count).toBeLessThan(m.cloth.getIndex()!.count);
    expect(cut.solid.getIndex()!.count).toBeLessThan(m.solid.getIndex()!.count);
    expect(cut.solid.getIndex()!.count).toBeGreaterThan(0);
    // 14a: the shared balloon's ropes bow in the wind (feathers mesh); the mast's feather crown stays.
    expect(cut.feathers.getIndex()!.count).toBeGreaterThan(0);
  });

  it('waits a built balloon in front of the ramp, outside the footprint, on the door node line', () => {
    const w = m.anchors.extra!.balloonWait!, ramp = m.anchors.extra!.ramp!;
    expect(w[0]).toBeCloseTo(doorNodeOf('balloon_lodge')[0], 5);
    expect(ramp[0]).toBeCloseTo(doorNodeOf('balloon_lodge')[0], 5);
    expect(w[2]).toBeGreaterThan(1);
    expect(w[1]).toBe(0);
    expect(part('ramp').max[2]).toBeLessThan(1);
    // The painted balloon's centre is inside the balloon part.
    const c = m.anchors.extra!.balloon!, bl = part('balloon');
    for (let k = 0; k < 3; k++) { expect(c[k]).toBeGreaterThan(bl.min[k]!); expect(c[k]).toBeLessThan(bl.max[k]!); }
  });

  it('the balloon breathes (cloth with the breathing sway weight); the banners sway', () => {
    const w = m.cloth.getAttribute('aMat');
    const pi = m.parts.findIndex((p) => p.name === 'balloon');
    const part = m.cloth.getAttribute('aPart');
    let breath = 0, sway = 0;
    for (let i = 0; i < w.count; i++) {
      if (part.getX(i) === pi) { expect(w.getZ(i)).toBeGreaterThanOrEqual(SWAY_BREATH); breath++; } else if (w.getZ(i) > 0 && w.getZ(i) <= 1) sway++;
    }
    expect(breath).toBeGreaterThan(0);
    expect(sway).toBeGreaterThan(0);
  });

  it('has two lanterns, a glowing hut window, and sizes against a Kin', () => {
    expect(m.anchors.lanterns.length).toBe(2);
    expect(m.anchors.windows.length).toBe(1);
    // The railing comes to about a Kin's waist; the hut is lower than the mast; the crown is the top.
    expect(part('rail0').max[1]).toBeGreaterThan(0.3);
    expect(part('rail0').max[1]).toBeLessThan(0.5);
    // 14a: the shared balloon (envelope 3 Kin tall) stands full on the deck: the top.
    expect(m.anchors.top).toBeLessThan(3.0);
    expect(m.anchors.top).toBeGreaterThan(1.2);
  });
});
