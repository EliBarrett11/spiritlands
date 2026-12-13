// Stage 11h (F): the modelled-building registry: one entry per building
// type in the sim (src/sim/buildings.ts BUILDING_TYPES, by name) plus the
// Spirit Circle (sim KIND_CIRCLE). Each entry builds the type's model from a
// seed, says whether it has a door (the door rule and its test apply), and
// names Elliott's v6 painting of it (art/raw/v6/<paintingId>_4v.png; in the
// game's assets public/assets/v6insets/<paintingId>.png, for ?debug=model).
//
// How to add a building (docs/notes/stage-11h-foundation.md): write
// buildings/<id>.ts exporting build<Name>(seed): BuildingModel, then change
// only your type's block below. The blocks are kept apart on purpose, so
// agents adding builders at once get small merge conflicts.

import { BUILDING_TYPES } from '../../sim/buildings';
import { type BuildingModel, footprintOf, SPIRIT_CIRCLE } from './building';
import { buildLodge } from './lodge';
import { buildPlaceholder } from './buildings/placeholder';
import { buildShadeLodge } from './buildings/shade_lodge';
import { buildTower } from './buildings/tower';
import { buildDock } from './buildings/dock';
import { buildTruthLodge } from './buildings/truth_lodge';
import { buildEmberLodge } from './buildings/ember_lodge';
import { buildSpearLodge } from './buildings/spear_lodge';
import { buildBalloonLodge } from './buildings/balloon_lodge';
import { buildSpiritCircle } from './buildings/spirit_circle';
import { buildCampfire } from './buildings/campfire';

export interface RegistryEntry {
  build(seed: number): BuildingModel;
  /** Whether it has a door one Kin tall (the door test applies). */
  door: boolean;
  /** Elliott's v6 painting id (art/raw/v6/<id>_4v.png, public/assets/v6insets/<id>.png). */
  paintingId: string;
  /** TODO 11h: still the placeholder box. */
  placeholder?: boolean;
}

export const BUILDING_MODELS: Record<string, RegistryEntry> = {};

// --- lodge (3×3): the 11g Lodge
BUILDING_MODELS.lodge = { build: buildLodge, door: true, paintingId: 'lodge' };

// --- truth_lodge (3×3): Truthsinger Lodge
BUILDING_MODELS.truth_lodge = { build: buildTruthLodge, door: true, paintingId: 'truth_lodge' };

// --- ember_lodge (3×3): Ember Lodge
BUILDING_MODELS.ember_lodge = { build: buildEmberLodge, door: true, paintingId: 'ember_lodge' };

// --- spear_lodge (4×2): War Lodge
BUILDING_MODELS.spear_lodge = { build: buildSpearLodge, door: true, paintingId: 'spear_lodge' };

// --- shade_lodge (4×3): Shade Lodge
BUILDING_MODELS.shade_lodge = { build: buildShadeLodge, door: true, paintingId: 'shade_lodge' };

// --- tower (2×2): Lookout Tower (a ladder, no door)
BUILDING_MODELS.tower = { build: buildTower, door: false, paintingId: 'tower' };

// --- dock (3×3): Dock (the shed's door faces inland, -z; the pier is the sim's door node, +z)
BUILDING_MODELS.dock = { build: buildDock, door: true, paintingId: 'dock' };

// --- balloon_lodge (4×2): Balloon Lodge (a ramp, no door; hide `hideable` while a built balloon waits at extra.balloonWait)
BUILDING_MODELS.balloon_lodge = { build: buildBalloonLodge, door: false, paintingId: 'balloon_lodge' };

// --- spirit_circle (round, not a BUILDING_TYPES entry): Spirit Circle
BUILDING_MODELS.spirit_circle = { build: buildSpiritCircle, door: false, paintingId: 'spirit_circle' };

// --- campfire (2×2): Campfire (the fire is the existing effect at anchors.fire[0])
BUILDING_MODELS.campfire = { build: buildCampfire, door: false, paintingId: 'campfire' };

// ---------------------------------------------------------------------------

/** The ids the registry covers: every sim building type's name, then the Spirit Circle. */
export const MODEL_IDS: readonly string[] = [...BUILDING_TYPES.map((t) => t.name), 'spirit_circle'];

/** The footprint [width, depth] a model must fit in: the sim's, or the Spirit Circle's inside its prayer ring. */
export function modelFootprint(id: string): [number, number] {
  return id === 'spirit_circle' ? SPIRIT_CIRCLE.footprint : footprintOf(id);
}

/** A type's registry entry (the placeholder box for an unknown id, so nothing is ever invisible). */
export function modelEntry(id: string): RegistryEntry {
  return BUILDING_MODELS[id] ?? { build: (seed) => buildPlaceholder([2, 2], seed), door: false, paintingId: id, placeholder: true };
}
