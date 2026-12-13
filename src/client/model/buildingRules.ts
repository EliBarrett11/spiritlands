// Stage 11h (H): the building-specific rules of the modelled buildings,
// client only (they replace 11e's rules6.ts, which read the painted
// shapes). Pure helpers: entityView.ts and vehicleView.ts call them with the
// placements ModelBuildingView recorded, and the tests run them in Node.
//
// - Tower: the manning unit stands on the model's deck (`extra.stand`).
// - Dock: the slipway runs down to the sim's pier (the model's +z, the
//   facing); a new canoe waits on the pier node (`extra.pier`), lying along
//   the slipway with its bow out; meanwhile the model's own canoe is hidden.
// - Balloon Lodge: a new balloon waits in front of the ramp
//   (`extra.balloonWait`); meanwhile the model's balloon (its `hideable`
//   parts) is hidden.
// - Spirit Circle: praying units stand outside the stones (the sim's ring
//   is outside them already; this only guards).
// - Burning: darkens with health, charred at CHARRED_AT.

import * as THREE from 'three';
import type { BuildingModel } from './building';
import { placeToWorld, type LodgePlacement, type ModelBuildingView } from './lodgeView';
import { getGraph } from '../../sim/graph';
import { PLANET_RADIUS } from '../planetMesh';

// --- Burning

/**
 * The burn state for the model: how far it has burnt (0..1) and whether it
 * is charred. `char` is lodgeLook's char (past 1 the ruin breaks up),
 * `charredAt` the share at which it becomes charred.
 */
export function burnState(char: number, charredAt: number, ruin = false): { level: number; charred: boolean } {
  if (ruin) return { level: 1, charred: true };
  return { level: Math.max(0, Math.min(1, char)), charred: char >= charredAt };
}

// --- Tower

/** The knee: share of a unit's height below it. The railing must leave the legs visible up to here. */
export const KNEE_SHARE = 0.28;

/** The Tower model's stand (deck top centre) and the gap from it to the lowest rail (steps; Infinity with no rail). */
export function towerDeck(m: BuildingModel): { stand: readonly [number, number, number] | null; railGap: number } {
  const stand = m.anchors.extra?.stand ?? null;
  if (!stand) return { stand: null, railGap: Infinity };
  const rails = m.parts.filter((p) => /rail/i.test(p.name) && p.min[1] > stand[1] - 0.01);
  const railGap = rails.length ? Math.min(...rails.map((p) => p.min[1])) - stand[1] : Infinity;
  return { stand, railGap };
}

/** Where a manning unit's feet go on Tower `id` as drawn this frame (world), or null if it was not drawn. */
export function towerStandPoint(ml: ModelBuildingView | null, id: number, out = new THREE.Vector3()): THREE.Vector3 | null {
  const p = ml?.placed.get(id);
  const stand = p ? ml!.modelOf(p.type)?.anchors.extra?.stand : undefined;
  return p && stand ? placeToWorld(p, stand[0], stand[1], stand[2], out) : null;
}

// --- Dock and Balloon Lodge: where a new vehicle waits

/** A vehicle within this many cells of where it was launched counts as waiting there (drawn at its waiting spot). */
export const WAIT_NEAR_CELLS = 0.9;
/** ... and is drawn fully at its own place from this many cells on (in between, it slides). */
export const WAIT_FAR_CELLS = 2.2;
/**
 * How far (cells) from its lodge's centre a vehicle may first be seen and
 * still count as launched there: the sim puts a balloon on the ring round
 * the footprint (any free side) and a canoe at the pier.
 */
export const YARD_CELLS = 4.5;

/**
 * Where a new canoe waits: on the water where the Dock model's own canoe lies (`extra.canoe`; stage 14a: the
 * shared canoe model, just past the pier node `extra.pier`), on the ground plane. Null without either.
 */
export function canoeWaitPoint(m: BuildingModel, p: LodgePlacement, out = new THREE.Vector3()): THREE.Vector3 | null {
  const a = m.anchors.extra?.canoe ?? m.anchors.extra?.pier;
  return a ? placeToWorld(p, a[0], 0, a[2], out) : null;
}

/** Where a new balloon waits: on the ground in front of the Balloon Lodge's ramp (`extra.balloonWait`). Null without it. */
export function balloonWaitPoint(m: BuildingModel, p: LodgePlacement, out = new THREE.Vector3()): THREE.Vector3 | null {
  const a = m.anchors.extra?.balloonWait;
  return a ? placeToWorld(p, a[0], 0, a[2], out) : null;
}

/**
 * How much of the way to its waiting spot a vehicle is drawn (1: there, 0:
 * at its own place), from how far (cells) it is from where it was launched.
 */
export function waitWeight(distCells: number): number {
  if (distCells <= WAIT_NEAR_CELLS) return 1;
  if (distCells >= WAIT_FAR_CELLS) return 0;
  const t = (distCells - WAIT_NEAR_CELLS) / (WAIT_FAR_CELLS - WAIT_NEAR_CELLS);
  return 1 - t * t * (3 - 2 * t);
}

/** A vehicle waiting at its lodge: idle (a balloon on the ground) near where it was launched. */
export function vehicleWaiting(o: { idle: boolean; alt: number; distCells: number }): boolean {
  return o.idle && o.alt <= 0 && o.distCells <= WAIT_NEAR_CELLS;
}

// --- Spirit Circle

/** A praying unit stands at least this far (cells) outside the stones' outer edge. */
export const PRAYER_CLEAR_CELLS = 0.12;

/** The standing stones' (and the totem's) outer radius from the centre (steps): the farthest corner of their boxes. */
export function circleStoneRadius(m: BuildingModel): number {
  let r = 0;
  for (const p of m.parts) {
    if (p.kind !== 'standing' && p.kind !== 'totem') continue;
    for (const x of [p.min[0], p.max[0]]) for (const z of [p.min[2], p.max[2]]) r = Math.max(r, Math.hypot(x, z));
  }
  return r;
}

/** The worn prayer path: its middle, in typical steps from the centre (the middle of the sim's 2.6 to 3.6 ring). */
export const PRAYER_PATH_STEPS = 3.1;
/** Where the path's band lies in its decal (share of the decal's radius; spriteBatch's DECAL_PRAYER_PATH). */
export const PRAYER_PATH_BAND = 0.9;
/** The path decal's radius in typical steps (its band at PRAYER_PATH_STEPS). */
export const PRAYER_PATH_DECAL_STEPS = PRAYER_PATH_STEPS / PRAYER_PATH_BAND;

/**
 * Pushes a praying unit's point `pos` outward from the circle's `centre`
 * (both world points on the ground; `up` the planet's up) so it stands at
 * least `minR` from the centre. Returns `pos`.
 */
export function clearOfStones(pos: THREE.Vector3, centre: THREE.Vector3, up: THREE.Vector3, minR: number): THREE.Vector3 {
  _d.subVectors(pos, centre);
  _d.addScaledVector(up, -_d.dot(up));
  const r = _d.length();
  if (r >= minR || r < 1e-9) return pos;
  return pos.addScaledVector(_d, (minR - r) / r);
}
const _d = new THREE.Vector3();

/** A typical grid step in world units (the sim's distances in steps are of this: 4/5 of the longest step). */
export function typicalStep(n: number): number {
  let s = steps.get(n);
  if (s === undefined) steps.set(n, (s = ((getGraph(n).maxStepChord * 0.8) / 65536) * PLANET_RADIUS));
  return s;
}
const steps = new Map<number, number>();
