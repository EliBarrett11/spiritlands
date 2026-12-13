// Stage 11h (F): the modelled-building registry: one entry per building
// type in the sim (src/sim/buildings.ts BUILDING_TYPES, by name) plus the
// Spirit Circle (sim KIND_CIRCLE). Each entry builds the type's model from a
// seed, says whether it has a door (the door rule and its test apply), and
// names Elliott's v6 painting of it (art/raw/v6/<paintingId>_4v.png; in the
// game's assets public/assets/sprites/<paintingId>_v6.png).
//
// How to add a building (docs/notes/stage-11h-foundation.md): write
// buildings/<id>.ts exporting build<Name>(seed): BuildingModel, then change
// only your type's block below. The blocks are kept apart on purpose, so
// agents adding builders at once get small merge conflicts.

import { BUILDING_TYPES } from '../../sim/buildings';
import { type BuildingModel, footprintOf, SPIRIT_CIRCLE } from './building';
import { buildLodge } from './lodge';
import { buildPlaceholder } from './buildings/placeholder';

export interface RegistryEntry {
  build(seed: number): BuildingModel;
  /** Whether it has a door one Kin tall (the door test applies). */
  door: boolean;
  /** Elliott's v6 painting id (art/raw/v6/<id>_4v.png, public/assets/sprites/<id>_v6.png). */
  paintingId: string;
  /** TODO 11h: still the placeholder box. */
  placeholder?: boolean;
}

export const BUILDING_MODELS: Record<string, RegistryEntry> = {};

// --- lodge (3×3): the 11g Lodge
BUILDING_MODELS.lodge = { build: buildLodge, door: true, paintingId: 'lodge' };

// --- truth_lodge (3×3): Truthsinger Lodge
// TODO 11h: replace with buildTruthLodge from './buildings/truth_lodge'.
BUILDING_MODELS.truth_lodge = { build: (seed) => buildPlaceholder(footprintOf('truth_lodge'), seed), door: true, paintingId: 'truth_lodge', placeholder: true };

// --- ember_lodge (3×3): Ember Lodge
// TODO 11h: replace with buildEmberLodge from './buildings/ember_lodge'.
BUILDING_MODELS.ember_lodge = { build: (seed) => buildPlaceholder(footprintOf('ember_lodge'), seed), door: true, paintingId: 'ember_lodge', placeholder: true };

// --- spear_lodge (4×2): War Lodge
// TODO 11h: replace with buildSpearLodge from './buildings/spear_lodge'.
BUILDING_MODELS.spear_lodge = { build: (seed) => buildPlaceholder(footprintOf('spear_lodge'), seed), door: true, paintingId: 'spear_lodge', placeholder: true };

// --- shade_lodge (4×3): Shade Lodge
// TODO 11h: replace with buildShadeLodge from './buildings/shade_lodge'.
BUILDING_MODELS.shade_lodge = { build: (seed) => buildPlaceholder(footprintOf('shade_lodge'), seed), door: true, paintingId: 'shade_lodge', placeholder: true };

// --- tower (2×2): Lookout Tower (a ladder, no door)
// TODO 11h: replace with buildTower from './buildings/tower'.
BUILDING_MODELS.tower = { build: (seed) => buildPlaceholder(footprintOf('tower'), seed), door: false, paintingId: 'tower', placeholder: true };

// --- dock (3×3): Dock (the shed's door faces inland, -z; the pier is the sim's door node, +z)
// TODO 11h: replace with buildDock from './buildings/dock'.
BUILDING_MODELS.dock = { build: (seed) => buildPlaceholder(footprintOf('dock'), seed), door: true, paintingId: 'dock', placeholder: true };

// --- balloon_lodge (4×2): Balloon Lodge (a ramp, no door)
// TODO 11h: replace with buildBalloonLodge from './buildings/balloon_lodge'.
BUILDING_MODELS.balloon_lodge = { build: (seed) => buildPlaceholder(footprintOf('balloon_lodge'), seed), door: false, paintingId: 'balloon_lodge', placeholder: true };

// --- spirit_circle (round, not a BUILDING_TYPES entry): Spirit Circle
// TODO 11h: replace with buildSpiritCircle from './buildings/spirit_circle'.
BUILDING_MODELS.spirit_circle = { build: (seed) => buildPlaceholder(SPIRIT_CIRCLE.footprint, seed), door: false, paintingId: 'spirit_circle', placeholder: true };

// --- campfire (2×2): Campfire
// TODO 11h: replace with buildCampfire from './buildings/campfire'.
BUILDING_MODELS.campfire = { build: (seed) => buildPlaceholder(footprintOf('campfire'), seed), door: false, paintingId: 'campfire', placeholder: true };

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
