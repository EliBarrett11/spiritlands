// Stage 11h (F): every building type in the sim has a modelled building in
// the registry (src/client/model/registry.ts), plus the Spirit Circle, and
// each builds non-empty geometry that fits its footprint. Types still on the
// placeholder box are listed (TODO 11h) but never invisible.

import { describe, expect, it } from 'vitest';
import { BUILDING_TYPES } from '../../src/sim/buildings';
import { BUILDING_MODELS, MODEL_IDS, modelEntry, modelFootprint } from '../../src/client/model/registry';
import { doorNodeOf } from '../../src/client/model/building';
import { fitsFootprint } from './modelChecks';

describe('stage 11h: the modelled-building registry', () => {
  it('has an entry for every sim building type and the Spirit Circle', () => {
    for (const t of BUILDING_TYPES) expect(BUILDING_MODELS[t.name], t.name).toBeDefined();
    expect(BUILDING_MODELS.spirit_circle).toBeDefined();
    expect([...MODEL_IDS].sort()).toEqual(Object.keys(BUILDING_MODELS).sort());
  });

  it('every entry builds non-empty geometry inside its footprint', () => {
    for (const id of MODEL_IDS) {
      const m = modelEntry(id).build(1);
      expect(m.solid.getAttribute('position').count, id).toBeGreaterThan(0);
      expect(m.solid.getIndex()!.count, id).toBeGreaterThan(0);
      expect(m.parts.length, id).toBeGreaterThan(0);
      expect(m.size.footprint, id).toEqual(modelFootprint(id));
      // 14a: the Dock's canoe floats out on the water past the jetty's footprint.
      expect(fitsFootprint(m, modelFootprint(id), (p) => p.kind === 'canoe'), id).toEqual([]);
      expect(m.anchors.top, id).toBeGreaterThan(0);
    }
  });

  it('names a v6 painting for every entry, and door nodes come from the sim', () => {
    for (const id of MODEL_IDS) expect(modelEntry(id).paintingId, id).toMatch(/^[a-z_]+$/);
    expect(doorNodeOf('lodge')).toEqual([0, 0, 2]);
    expect(doorNodeOf('spear_lodge')).toEqual([-0.5, 0, 1.5]);
    expect(doorNodeOf('tower')).toEqual([-0.5, 0, 1.5]);
    expect(doorNodeOf('shade_lodge')).toEqual([-0.5, 0, 2]);
  });

  it('an unknown id still gets a visible placeholder', () => {
    expect(modelEntry('no_such_building').build(1).solid.getAttribute('position').count).toBeGreaterThan(0);
  });
});
