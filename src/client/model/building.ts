// Stage 11h (F): the generic modelled-building contract. Every building type
// is built from the kit (kit.ts) into a BuildingModel: three merged
// geometries (one material each), its parts (for assembly, burning and the
// tests) and its anchors (where the game puts doors, lights, smoke, fire and
// the special spots). The Lodge's LodgeModel (lodge.ts) is one of these.
// The guide is docs/notes/stage-11h-foundation.md.
//
// Units are grid steps. x is right, y up, +z the front (the facing: the sim's
// door side); the origin is the footprint's centre on the ground. For even
// footprint sizes the centre is half a step off the sim's anchor node, so
// the sim's door node is not always at x = 0: use doorNodeOf().

import type * as THREE from 'three';
import { BUILDING_TYPES, buildingTypeOf, sideLo } from '../../sim/buildings';
import { KIN_HEIGHT_MILLI } from '../../sim/entities';
import { CIRCLE_SOLID_TENTHS, PRAYER_INNER_TENTHS, PRAYER_OUTER_TENTHS } from '../../sim/solid';
import type { MeshKind, V3 } from './kit';

/** One Kin's height in steps: every door's height. */
export const DOOR_H = KIN_HEIGHT_MILLI / 1000;
/** Draft parts-list numbers (docs/notes/buildings-modelled-plan.md, all but the Lodge) × this ≈ the door rule. */
export const DRAFT_SCALE = 0.8;

export interface BuildingPart {
  name: string;
  /** Assembly order 0..1 (also per vertex as aOrder): footing, posts and walls, doors and windows, roof, crown and lanterns. */
  order: number;
  kind: string;
  min: V3;
  max: V3;
  /** The parts (names, or 'ground') it rests on: touching any one of them is enough (tests). */
  on: string[];
  /** Which geometry it is in. */
  mesh: MeshKind;
}

export interface BuildingAnchors {
  /** The door opening's centre on the ground (in its front face). Buildings without a door leave it out. */
  door?: V3;
  /** The opening's top (the lintel's underside): DOOR_H. */
  doorTop?: number;
  /** The sim's door node (doorNodeOf), or for the Dock its land-side door node (see the notes). */
  doorNode?: V3;
  /** The opening's width (between the posts). */
  doorWidth?: number;
  /** Lantern bodies (light pools and glow at night). */
  lanterns: V3[];
  /** Window centres (glow from dusk). */
  windows: V3[];
  /** Where the existing smoke effect rises from. */
  smoke: V3[];
  /** Where the existing fire effect burns (braziers, torches, the campfire, the altar's flame). */
  fire: V3[];
  /** The highest point of the model: nothing is above it (tested). */
  top: number;
  /** The Lodge's single lantern (also lanterns[0]). */
  lantern?: V3;
  /** The highest feather tip (the Lodge). */
  featherTop?: number;
  /**
   * Special spots, by name, for the game and the rules tests: e.g. the
   * Tower's `stand` (deck top centre, where the manning unit is drawn), the
   * Dock's `slipEnd` and `canoe` (the waiting canoe, at the sim's pier node),
   * the Balloon Lodge's `balloonWait` (in front of the ramp) and `balloon`
   * (the painted balloon's centre, hidden while a built one waits).
   */
  extra?: Record<string, V3>;
}

export interface BuildingModel {
  /** Solid parts: logs, stones, posts, thatch, bands, decals. */
  solid: THREE.BufferGeometry;
  /** Swaying feather strips. */
  feathers: THREE.BufferGeometry;
  /** Swaying cloth (sway weight 0 at the fixed edge, 1 at the free edge). */
  cloth: THREE.BufferGeometry;
  parts: BuildingPart[];
  anchors: BuildingAnchors;
  /** eaves: widest roof; height: the top; footprint: the sim's [width (x), depth (z)] in steps. */
  size: { eaves?: number; height: number; footprint: [number, number] };
}

/**
 * The sim's door node of a building type relative to its footprint centre,
 * in model coordinates (steps). Read only from src/sim (buildings.ts
 * doorPoint: one point past the front row, at across offset 0).
 *
 * The facing maps to +z; across offset +a (FACING_DIRS[facing + 1]) maps to
 * +x (the sim's grid has u × v = the face normal, so up × front = across).
 * For an even width the centre is at a = +0.5, so the door node is at
 * x = -0.5; for an even depth it is 1.5 in front of the centre, for 3 deep 2.
 */
export function doorNodeOf(name: string): V3 {
  const t = BUILDING_TYPES[buildingTypeOf(name)];
  if (!t) return [0, 0, 0];
  const ac = sideLo(t.width) + (t.width - 1) / 2, bc = sideLo(t.depth) + (t.depth - 1) / 2;
  const bDoor = sideLo(t.depth) + t.depth;
  return [0 - ac, 0, bDoor - bc];
}

/** The sim's anchor node (the building's grid point: l.node, where the Tower's unit is in the sim) relative to the footprint centre. */
export function anchorNodeOf(name: string): V3 {
  const t = BUILDING_TYPES[buildingTypeOf(name)];
  if (!t) return [0, 0, 0];
  return [-(sideLo(t.width) + (t.width - 1) / 2), 0, -(sideLo(t.depth) + (t.depth - 1) / 2)];
}

/** A sim building type's footprint [width, depth] in steps. */
export function footprintOf(name: string): [number, number] {
  const t = BUILDING_TYPES[buildingTypeOf(name)];
  return t ? [t.width, t.depth] : [0, 0];
}

/**
 * The Spirit Circle (not a BUILDING_TYPES entry: sim KIND_CIRCLE, facing
 * CIRCLE_FACING 0). Its sizes in steps from src/sim/solid.ts: solid within
 * 1.6, the prayer ring from 2.6 to 3.6. Its model must stay inside the
 * prayer ring's inner edge (`footprint`), the stones at about `solid`.
 */
export const SPIRIT_CIRCLE = {
  solid: CIRCLE_SOLID_TENTHS / 10,
  prayerInner: PRAYER_INNER_TENTHS / 10,
  prayerOuter: PRAYER_OUTER_TENTHS / 10,
  footprint: [(2 * PRAYER_INNER_TENTHS) / 10, (2 * PRAYER_INNER_TENTHS) / 10] as [number, number],
};

/** Copies a builder's parts into BuildingParts (plain arrays). */
export function partsOf(parts: readonly { name: string; order: number; kind: string; min: V3; max: V3; on: string[]; mesh: MeshKind }[]): BuildingPart[] {
  return parts.map((p) => ({ name: p.name, order: p.order, kind: p.kind, min: [...p.min] as V3, max: [...p.max] as V3, on: p.on, mesh: p.mesh }));
}

/** The highest point over all parts. */
export function topOf(parts: readonly BuildingPart[]): number {
  return Math.max(0, ...parts.map((p) => p.max[1]));
}
