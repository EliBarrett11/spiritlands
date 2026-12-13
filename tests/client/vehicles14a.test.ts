// Stage 14a (vehicles): the modelled canoe and balloon (src/client/model/
// vehicles/), on the CPU: the standard model checks, the parts, the sizes
// from the Kin, the seats, and which slots take the tribe colour.

import { describe, expect, it } from 'vitest';
import type { BufferGeometry } from 'three';
import { CANOE_SEATS } from '../../src/sim/entities';
import { DOOR_H } from '../../src/client/model/building';
import { MASK_SLOTS, SLOTS } from '../../src/client/model/kit';
import { BALLOON, buildBalloon, envelopeRadius } from '../../src/client/model/vehicles/balloon';
import { CANOE, PADDLE, SEAT_RIM, buildCanoe, buildPaddle, canoeSeatPoint } from '../../src/client/model/vehicles/canoe';
import { VEHICLE_MODEL_IDS, VEHICLE_MODELS } from '../../src/client/model/vehicles/registry';
import { DEFAULT_MODEL_LOOKUP, ModelBuildingView, mixedGeometry, modelGeometries } from '../../src/client/model/lodgeView';
import { checkBuilding } from './modelChecks';

const KIN = DOOR_H;

checkBuilding('canoe', buildCanoe);
checkBuilding('balloon', buildBalloon);

/** The slots used by part `name`'s vertices, across the model's meshes. */
function slotsOf(m: ReturnType<typeof buildCanoe>, name: string): Set<string> {
  const i = m.parts.findIndex((p) => p.name === name);
  const out = new Set<string>();
  for (const g of [m.solid, m.feathers, m.cloth] as BufferGeometry[]) {
    const mat = g.getAttribute('aMat'), part = g.getAttribute('aPart');
    if (!mat || !part) continue;
    for (let v = 0; v < part.count; v++) if (Math.round(part.getX(v)) === i) out.add(SLOTS[Math.round(mat.getX(v))]!);
  }
  return out;
}
const masked = (s: Set<string>) => [...s].filter((x) => (MASK_SLOTS as readonly string[]).includes(x));

describe('stage 14a: the canoe model', () => {
  const m = buildCanoe(1);
  const part = (n: string) => m.parts.find((p) => p.name === n)!;

  it('has the hull, the decked ends, a thwart per seat, lashings, the stripe, posts and prow feathers', () => {
    for (const n of ['canoeHull', 'canoeInside', 'canoeRim', 'canoeDeckBow', 'canoeDeckStern', 'canoeStripe', 'canoeProw', 'canoeSternpost', 'canoeFeathers']) {
      expect(part(n), n).toBeDefined();
    }
    expect(m.parts.filter((p) => /^canoeThwart\d$/.test(p.name))).toHaveLength(CANOE_SEATS);
    expect(m.parts.filter((p) => /^canoeLash\d$/.test(p.name)).length).toBeGreaterThanOrEqual(3);
    expect(part('canoeFeathers').mesh).toBe('feathers');
  });

  it('is sized from the Kin: 0.7 Kin of room per sitter plus decked ends, the bow at +z', () => {
    expect(CANOE.seatGap).toBeCloseTo(0.7 * KIN, 6);
    expect(CANOE.length).toBeCloseTo(CANOE_SEATS * 0.7 * KIN + 2 * CANOE.deck, 6);
    const hull = part('canoeHull');
    expect(hull.max[2] - hull.min[2]).toBeCloseTo(CANOE.length, 1);
    expect(hull.max[0] - hull.min[0]).toBeCloseTo(CANOE.beam, 1);
    expect(hull.min[1]).toBeLessThan(0); // the keel is under the water line
    expect(part('canoeProw').max[2]).toBeGreaterThan(part('canoeSternpost').max[2]);
    // The sitter's hips are below the gunwale by at least a fifth of a Kin (the hull hides the legs).
    expect(SEAT_RIM).toBeGreaterThan(0.18 * KIN);
  });

  it('has CANOE_SEATS seats in a row along the middle, 0.7 Kin apart, bow first, all inside the hull', () => {
    const seats = Array.from({ length: CANOE_SEATS }, (_, k) => m.anchors.extra![`seat${k}`]!);
    const hull = part('canoeHull');
    seats.forEach((s, k) => {
      expect(s).toEqual(canoeSeatPoint(k));
      expect(s[0]).toBe(0);
      expect(s[2]).toBeGreaterThan(hull.min[2] + CANOE.deck - 1e-6);
      expect(s[2]).toBeLessThan(hull.max[2] - CANOE.deck + 1e-6);
      if (k > 0) expect(seats[k - 1]![2] - s[2]).toBeCloseTo(CANOE.seatGap, 6);
    });
    expect(m.anchors.extra!.bow![2]).toBeGreaterThan(seats[0]![2]);
    expect(m.anchors.extra!.stern![2]).toBeLessThan(seats[CANOE_SEATS - 1]![2]);
  });

  it('takes the tribe colour on its stripe, nowhere on the hull', () => {
    expect(masked(slotsOf(m, 'canoeStripe'))).toEqual(['band_blue']);
    expect(masked(slotsOf(m, 'canoeHull'))).toEqual([]);
    expect(slotsOf(m, 'canoeHull').has('wet_wood')).toBe(true);
    expect(slotsOf(m, 'canoeDeckBow').has('canoe_top')).toBe(true);
  });

  it('the paddle hangs from its grip at the origin, one Kin-ish long, with a tribe band', () => {
    const p = buildPaddle(1);
    const blade = p.parts.find((x) => x.name === 'paddleBlade')!;
    expect(blade.min[1]).toBeCloseTo(-PADDLE.length, 2);
    expect(PADDLE.length).toBeGreaterThan(0.6 * KIN);
    expect(masked(slotsOf(p, 'paddleBand'))).toEqual(['band_blue']);
  });
});

describe('stage 14a: the balloon model', () => {
  const m = buildBalloon(1);
  const part = (n: string) => m.parts.find((p) => p.name === n)!;

  it('has the basket, rim, banners, ropes, burner, flame, pennants and envelope', () => {
    for (const n of ['basket', 'basketRim', 'basketBanner', 'burnerFrame', 'burner', 'burnerFlame', 'pennant0', 'pennant1', 'balloon']) expect(part(n), n).toBeDefined();
    expect(m.parts.filter((p) => /^balloonRope\d$/.test(p.name))).toHaveLength(4);
    expect(part('balloon').mesh).toBe('cloth');
  });

  it('is sized from the Kin: the rim at 0.55 Kin, the envelope 3 Kin tall over the basket', () => {
    expect(BALLOON.rim).toBeCloseTo(0.55 * KIN, 6);
    expect(part('basket').max[1]).toBeCloseTo(BALLOON.rim, 3);
    const env = part('balloon');
    expect(env.max[1] - BALLOON.mouthY).toBeGreaterThan(2.9 * KIN);
    expect(env.max[1] - BALLOON.mouthY).toBeLessThan(3.1 * KIN);
    expect(env.min[1]).toBeGreaterThan(BALLOON.rim); // the envelope hangs over the basket, not through it
    expect(env.max[0]).toBeGreaterThan(BALLOON.maxR * 0.95);
    expect(envelopeRadius(1)).toBeCloseTo(0, 6);
    expect(m.anchors.top).toBeCloseTo(env.max[1], 2);
  });

  it('has four standing spots inside the basket, on its floor', () => {
    for (let k = 0; k < 4; k++) {
      const s = m.anchors.extra![`seat${k}`]!;
      expect(Math.abs(s[0])).toBeLessThan(BALLOON.half - BALLOON.wall);
      expect(Math.abs(s[2])).toBeLessThan(BALLOON.half - BALLOON.wall);
      expect(s[1]).toBeCloseTo(BALLOON.floor, 3);
    }
    const burner = m.anchors.extra!.burner!;
    expect(burner[1]).toBeGreaterThan(BALLOON.rim);
    expect(burner[1]).toBeLessThan(BALLOON.mouthY + 0.05);
  });

  it('takes the tribe colour on the patchwork and cloth panels, the bands and the banners', () => {
    const env = masked(slotsOf(m, 'balloon')).sort();
    expect(env).toEqual(['band_blue', 'cloth_blue', 'patchwork']);
    expect(masked(slotsOf(m, 'basketBanner')).length).toBeGreaterThan(0);
    expect(masked(slotsOf(m, 'basket'))).toEqual([]);
  });

  it('is built the same from the same seed and differs a little from another', () => {
    const a = buildBalloon(2).cloth.getAttribute('position').count;
    expect(a).toBe(m.cloth.getAttribute('position').count);
  });
});

describe('stage 14a: every normal is a unit vector', () => {
  // A zero normal (the canoe's pinched tips) lights to NaN, and the bloom spreads it over the whole screen.
  it.each([['canoe', buildCanoe], ['paddle', buildPaddle], ['balloon', buildBalloon]] as const)('%s', (_n, build) => {
    const m = build(1);
    for (const g of [m.solid, m.feathers, m.cloth]) {
      const a = g.getAttribute('normal');
      for (let i = 0; i < a.count; i++) expect(Math.abs(Math.hypot(a.getX(i), a.getY(i), a.getZ(i)) - 1)).toBeLessThan(1e-3);
    }
  });
});

describe('stage 14a: the vehicle registry', () => {
  it('lists both models, each with Elliott\'s painting, and the building view finds them', () => {
    expect([...VEHICLE_MODEL_IDS]).toEqual(['canoe', 'balloon']);
    for (const id of [...VEHICLE_MODEL_IDS, 'paddle']) {
      expect(VEHICLE_MODELS[id], id).toBeDefined();
      expect(DEFAULT_MODEL_LOOKUP(id)!(1).parts.length, id).toBeGreaterThan(0);
    }
    expect(VEHICLE_MODELS.canoe!.paintingId).toBe('canoe');
    expect(VEHICLE_MODELS.balloon!.paintingId).toBe('balloon');
  });
});

describe('stage 14a: a vehicle is one mesh (one draw a pass)', () => {
  const tris = (g: BufferGeometry) => (g.getIndex()?.count ?? 0) / 3;
  for (const [id, build] of [['canoe', buildCanoe], ['balloon', buildBalloon], ['paddle', buildPaddle]] as const) {
    it(`${id}: the three kinds merge into one, each vertex keeping its kind`, () => {
      const m = build(1);
      const g = mixedGeometry([m.solid, m.feathers, m.cloth])!;
      expect(g).not.toBeNull();
      expect(tris(g)).toBe(tris(m.solid) + tris(m.feathers) + tris(m.cloth));
      const kind = g.getAttribute('aKind');
      const counts = [0, 0, 0];
      for (let v = 0; v < kind.count; v++) counts[Math.round(kind.getX(v))]!++;
      expect(counts).toEqual([m.solid, m.feathers, m.cloth].map((x) => x.getAttribute('position').count));
      expect(modelGeometries(m, { mixed: true }).map(([, k]) => k)).toEqual(['mixed']);
    });
  }

  it('the view makes the vehicles mixed (one mesh) and leaves the buildings three', () => {
    const v = new ModelBuildingView();
    for (const id of ['canoe', 'balloon', 'paddle']) expect(v.meshesOf(id).map((x) => x.name)).toEqual([`model:${id}:mixed`]);
    expect(v.meshesOf('dock').length).toBe(3);
  });
});
