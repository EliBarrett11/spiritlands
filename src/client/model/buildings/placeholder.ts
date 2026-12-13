// Stage 11h (F): TODO 11h. The placeholder for a building type whose model
// isn't built yet: a plain box of about the footprint's size (stones), so no
// type is ever invisible. Each building agent replaces its type's entry in
// registry.ts with its own builder (buildings/<id>.ts) and the placeholder
// goes once every type has one.

import { GeoBuilder, box, rng } from '../kit';
import { type BuildingModel, DOOR_H, partsOf, topOf } from '../building';

/** TODO 11h: a placeholder box, `footprint` [width, depth] in steps, about door-and-a-half tall. */
export function buildPlaceholder(footprint: [number, number], seed = 1): BuildingModel {
  const b = new GeoBuilder();
  const r = rng(seed);
  const hw = footprint[0] * 0.3, hd = footprint[1] * 0.3;
  const h = DOOR_H * 1.5 + r() * 0.001;
  b.begin('placeholder', 'placeholder', 0, 1, ['ground']);
  box(b, [-hw, 0, -hd], [hw, h, hd], 'stones');
  const parts = partsOf(b.parts);
  const top = topOf(parts);
  return {
    solid: b.geometry('solid'), feathers: b.geometry('feathers'), cloth: b.geometry('cloth'), parts,
    anchors: { lanterns: [], windows: [], smoke: [], fire: [], top },
    size: { height: top, footprint },
  };
}
