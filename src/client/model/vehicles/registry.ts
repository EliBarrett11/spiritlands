// Stage 14a (vehicles): the modelled vehicles, drawn by the same instanced
// model view as the buildings (lodgeView.ts looks them up here after the
// building registry). `paddle` is the canoe's paddle, drawn once per paddler.

import type { BuildingModel } from '../building';
import type { BuildingPortraits } from '../portraits';
import { buildCanoe, buildPaddle } from './canoe';
import { buildBalloon } from './balloon';

export interface VehicleEntry {
  build(seed: number): BuildingModel;
  /** Elliott's picture of it (public/assets/v6insets/<id>.png), for ?debug=model. */
  paintingId: string;
}

export const VEHICLE_MODELS: Record<string, VehicleEntry> = {
  canoe: { build: buildCanoe, paintingId: 'canoe' },
  balloon: { build: buildBalloon, paintingId: 'balloon' },
  paddle: { build: buildPaddle, paintingId: 'canoe' },
};

/** The ids ?debug=model offers besides the buildings. */
export const VEHICLE_MODEL_IDS: readonly string[] = ['canoe', 'balloon'];

let portraits: BuildingPortraits | null = null;

/** The vehicles' portraits (game.ts renders them at load with renderBuildingPortraits(..., VEHICLE_MODEL_IDS)). */
export function setVehiclePortraits(p: BuildingPortraits | null): void {
  portraits = p;
}

/** A vehicle's portrait ('canoe' or 'balloon') as a data URL, or null before they are drawn. */
export function vehiclePortrait(id: string): string | null {
  return portraits?.url(id) ?? null;
}
