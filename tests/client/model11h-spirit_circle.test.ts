// Stage 11h (B3): the Spirit Circle's model (src/client/model/buildings/spirit_circle.ts).
import { describe, expect, it } from 'vitest';
import { checkBuilding, partMesh } from './modelChecks';
import { SPIRIT_CIRCLE } from '../../src/client/model/building';
import { SPIRIT, buildSpiritCircle } from '../../src/client/model/buildings/spirit_circle';

checkBuilding('spirit_circle', buildSpiritCircle, { footprint: SPIRIT_CIRCLE.footprint });

describe('stage 11h: the Spirit Circle rules', () => {
  const m = buildSpiritCircle(1);
  const centreR = (p: { min: number[]; max: number[] }) => Math.hypot((p.min[0]! + p.max[0]!) / 2, (p.min[2]! + p.max[2]!) / 2);

  it('has 7 standing_stone blocks in a horseshoe at radius about 1.6 (6 stones and the totem), open at the front', () => {
    const blocks = m.parts.filter((p) => p.kind === 'standing' || p.kind === 'totem');
    expect(blocks.length).toBe(7);
    for (const p of blocks) {
      expect(centreR(p), p.name).toBeGreaterThan(1.45);
      expect(centreR(p), p.name).toBeLessThan(1.75);
      // None in the front gap (the steps): z/r < cos 40°.
      const cz = (p.min[2]! + p.max[2]!) / 2;
      expect(cz / centreR(p), p.name).toBeLessThan(Math.cos((40 * Math.PI) / 180));
    }
    expect(SPIRIT.ring.r).toBeCloseTo(SPIRIT_CIRCLE.solid, 5);
  });

  it('keeps every part inside the prayer ring (radius 2.6), the stones on a band round 1.6', () => {
    const pos = [m.solid, m.feathers, m.cloth].map((g) => g.getAttribute('position'));
    for (const a of pos) for (let i = 0; i < a.count; i++) expect(Math.hypot(a.getX(i), a.getZ(i))).toBeLessThan(SPIRIT_CIRCLE.prayerInner);
    // The stones stand on a band round radius 1.6 (the sim's solid ring), well clear of the prayer ring.
    m.parts.forEach((p, i) => {
      if (p.kind !== 'standing') return;
      for (const v of partMesh(m, i).verts) {
        expect(Math.hypot(v[0]!, v[2]!), p.name).toBeGreaterThan(1.3);
        expect(Math.hypot(v[0]!, v[2]!), p.name).toBeLessThan(1.9);
      }
    });
  });

  it('the totem is about twice the stones, with face, spiral and banner, and is near the top', () => {
    const stoneH = Math.max(...m.parts.filter((p) => p.kind === 'standing').map((p) => p.max[1]! - p.min[1]!));
    const totem = m.parts.find((p) => p.name === 'totem')!;
    expect((totem.max[1]! - totem.min[1]!) / stoneH).toBeGreaterThan(1.7);
    expect((totem.max[1]! - totem.min[1]!) / stoneH).toBeLessThan(2.4);
    for (const n of ['totemFace', 'totemSpiral', 'totemBanner', 'headband']) expect(m.parts.some((p) => p.name === n), n).toBe(true);
    // The face looks to the centre (+z at the back), the spiral and banner face out.
    expect(m.parts.find((p) => p.name === 'totemFace')!.max[2]).toBeGreaterThan(m.parts.find((p) => p.name === 'totemSpiral')!.max[2]!);
  });

  it('has 3 steps, 2 cyan lanterns, and the cyan flame anchor on the altar', () => {
    expect(m.parts.filter((p) => p.kind === 'step').length).toBe(3);
    expect(m.anchors.lanterns.length).toBe(2);
    const f = m.anchors.extra!.flameCyan!;
    const altar = m.parts.find((p) => p.name === 'altar')!;
    expect(f[1]).toBeCloseTo(altar.max[1]!, 2);
    expect(Math.hypot(f[0], f[2])).toBeLessThan(0.05);
  });
});
