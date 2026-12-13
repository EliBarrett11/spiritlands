// Stage 11b: the canoe and balloon's look, as pure numbers (client only;
// tests/client/vehicles.test.ts). The drawing is in vehicleView.ts, the
// interface in vehicleUi.ts. Nothing here touches the sim's state: it only
// reads the vehicle contract in src/sim/entities.ts.

import { KIND_BALLOON, KIND_CANOE, VEH_UNLOADING, VEH_WRECKED, CANOE_SEATS, BALLOON_SEATS } from '../sim/entities';
import {
  BALLOON_ALT_FULL, BALLOON_BUILD_TICKS, BALLOON_FALL_TICKS, BALLOON_HP, BALLOON_LOWER_TICKS, BALLOON_MAX, BALLOON_WOOD,
  CANOE_BUILD_TICKS, CANOE_HP, CANOE_MAX, CANOE_SINK_TICKS, CANOE_WOOD,
} from '../sim/units';
import { BT_BALLOON, BT_DOCK } from '../sim/buildings';
import type { SpriteFrame } from './spriteAtlas';

// --- Numbers the sim owns (src/sim/units.ts), re-exported under the client's names.

/** Most health of each vehicle. */
export const CANOE_MAX_HP = CANOE_HP;
export const BALLOON_MAX_HP = BALLOON_HP;
/** Ticks a balloon takes to lower when unloading (2 s), a canoe to sink (3 s), a balloon to fall (2.5 s). */
export { BALLOON_LOWER_TICKS, CANOE_SINK_TICKS, BALLOON_FALL_TICKS, BALLOON_ALT_FULL };
/** Building a vehicle: wood, ticks and the most a tribe may have (the sim's rules; shown on the build card). */
export const VEHICLE_BUILD: Readonly<Record<number, { name: string; wood: number; ticks: number; max: number; seats: number }>> = {
  [KIND_CANOE]: { name: 'Canoe', wood: CANOE_WOOD, ticks: CANOE_BUILD_TICKS, max: CANOE_MAX, seats: CANOE_SEATS },
  [KIND_BALLOON]: { name: 'Balloon', wood: BALLOON_WOOD, ticks: BALLOON_BUILD_TICKS, max: BALLOON_MAX, seats: BALLOON_SEATS },
};

/** The vehicle kind a building makes (a Dock: canoes; a Balloon Lodge: balloons), or -1. */
export function vehicleKindOf(btype: number): number {
  return btype === BT_DOCK ? KIND_CANOE : btype === BT_BALLOON ? KIND_BALLOON : -1;
}

export function isVehicleKind(kind: number): boolean {
  return kind === KIND_CANOE || kind === KIND_BALLOON;
}

export function vehicleMaxHp(kind: number): number {
  return kind === KIND_BALLOON ? BALLOON_MAX_HP : CANOE_MAX_HP;
}

// --- The canoe (stage 14a: a 3D model, model/vehicles/canoe.ts; these are its motions)

/** Passengers show above the hull: this share of the unit's height (from the top; the cut is at the hips, inside the hull). */
export const CANOE_SITTER_SHARE = 0.56;
/** The waves: lift (share of a cell), pitch and roll (radians) and their rates (radians a second). */
export const CANOE_WAVES = { lift: 0.018, pitch: 0.03, roll: 0.035, rate: 1.7 };
/** How low it sits: the hull drawn this far (share of a cell) under its water line, loaded and empty. */
export const CANOE_DRAFT = { loaded: 0.03, empty: 0.0 };
/** An empty canoe at its pier rocks (radians) at this rate. */
export const CANOE_ROCK = { angle: 0.05, rate: 1.05 };
/** Paddling: strokes a second (radians) and the sweep of the shaft fore and aft (radians). */
export const PADDLE_STROKE = { rate: 2.6, sweep: 0.55, out: 0.42 };

/**
 * A sinking canoe `t` (0..1) of the way under (the sim's CANOE_SINK_TICKS):
 * it tips bow down (pitch, radians) and over a little (roll), slides forward
 * and down under the water (cells), and fades at the very end.
 */
export function canoeSink(t: number): { pitch: number; roll: number; under: number; slide: number; opacity: number } {
  const u = Math.max(0, Math.min(1, t));
  const e = u * u * (3 - 2 * u);
  return {
    pitch: 0.5 * Math.sin(Math.min(1, u * 1.4) * Math.PI / 2),
    roll: 0.28 * e,
    under: 0.75 * e,
    slide: 0.6 * e,
    opacity: u < 0.85 ? 1 : Math.max(0, (1 - u) / 0.15),
  };
}

/** How far a wrecking state has gone (0..1) from its timer (counts down from `total`), interpolated by `alpha`. */
export function wreckProgress(timer: number, total: number, alpha = 0): number {
  if (total <= 0) return 1;
  return Math.max(0, Math.min(1, (total - timer + alpha) / total));
}

// --- The balloon

/** Floating height (in Kin heights, basket bottom above the ground) while flying or carrying. */
export const BALLOON_CRUISE_KIN = 6;
/** A lowered balloon's basket just touches the ground. */
export const BALLOON_LANDED_KIN = 0.05;
/** Most rise and sink rates when following the sim's height (Kin heights a second; the sim climbs to full in 2 s). */
export const BALLOON_CLIMB_RATE = 3.2;
export const BALLOON_SINK_RATE = 3.2;
/** Heads and shoulders above the rim: this share of the unit's height (from the top). */
export const BALLOON_HEAD_SHARE = 0.5;
/** The slow sway (radians) and its rate, and the most it tilts into its movement (radians). */
export const BALLOON_SWAY = { angle: 0.035, rate: 0.55, tilt: 0.09 };
/** A falling balloon turns this many times about itself on the way down. */
export const BALLOON_FALL_TURNS = 2.2;

/**
 * Where an idle or flying balloon floats (Kin heights), from the sim's `Vehicle.alt` (0 on the ground,
 * BALLOON_ALT_FULL flying): the basket on the ground at 0, BALLOON_CRUISE_KIN at full height.
 */
export function balloonCruise(alt: number): number {
  const a = Math.max(0, Math.min(1, alt / BALLOON_ALT_FULL));
  return BALLOON_LANDED_KIN + (BALLOON_CRUISE_KIN - BALLOON_LANDED_KIN) * a;
}

function smooth(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}

/** A lowering balloon's height (Kin heights): from `from` down to the ground, eased, over BALLOON_LOWER_TICKS. */
export function lowerAltitude(from: number, timer: number, alpha = 0): number {
  const t = wreckProgress(timer, BALLOON_LOWER_TICKS, alpha);
  return from + (BALLOON_LANDED_KIN - from) * smooth(t);
}

/** A falling balloon's height (Kin heights): from `from` to the ground, faster and faster, over BALLOON_FALL_TICKS. */
export function fallAltitude(from: number, timer: number, alpha = 0): number {
  const t = wreckProgress(timer, BALLOON_FALL_TICKS, alpha);
  return Math.max(0, from * (1 - t * t));
}

/**
 * A falling balloon's motion at `t` (0..1, the sim's BALLOON_FALL_TICKS): it
 * spins about itself (radians, faster and faster), sags (its height scaled
 * by `sag`) and tips over toward `side` (radians), fading as it hits.
 */
export function balloonFall(t: number, side = 1): { spin: number; sag: number; tip: number; opacity: number } {
  const u = Math.max(0, Math.min(1, t));
  return {
    spin: BALLOON_FALL_TURNS * Math.PI * 2 * u * u,
    sag: 1 - 0.28 * smooth(u * 1.3),
    tip: side * 1.15 * smooth(u),
    opacity: u < 0.9 ? 1 : Math.max(0, (1 - u) / 0.1),
  };
}

/** Moves a floating height toward its target at the climb and sink rates. */
export function approachAltitude(cur: number, target: number, dt: number): number {
  if (cur < target) return Math.min(target, cur + BALLOON_CLIMB_RATE * dt);
  return Math.max(target, cur - BALLOON_SINK_RATE * dt);
}

// --- Frames

/**
 * A frame cut down to the rows between `bottom` and `top` (shares of its
 * height cut off below and above). The picture stays where it was: the
 * anchor is re-measured on the cut frame (it may lie outside it), so draw it
 * `1 - bottom - top` as tall as the whole.
 */
export function cropFrame(f: SpriteFrame, bottom: number, top = 0): SpriteFrame {
  const keep = Math.max(1e-4, 1 - bottom - top);
  const dv = f.v1 - f.v0;
  return { ...f, v0: f.v0 + dv * bottom, v1: f.v1 - dv * top, h: f.h * keep, anchorY: (f.anchorY - bottom) / keep };
}

/** The top `share` of a frame (head and shoulders), with its anchor on the cut line. */
export function topOf(f: SpriteFrame, share: number): SpriteFrame {
  const c = cropFrame(f, 1 - share, 0);
  return { ...c, anchorY: 0 };
}

// --- Input (right-click and cursor)

/** What lies under the cursor on the ground: water, a shore (land or water beside the other) or land. */
export type GroundKind = 'water' | 'shore' | 'land';

export interface RightClickInput {
  /** Our units selected (not vehicles). */
  units: number;
  /** Our selected vehicle, if one is. */
  vehicle: { kind: number; passengers: number; state: number } | null;
  /** Our own vehicle under the cursor (its free seats), if any; `selected` if it is the selected one. */
  over: { id: number; kind: number; free: number; state: number; selected: boolean } | null;
  /** The ground under the cursor. */
  ground: GroundKind | null;
  /** The cursor is on the selected balloon's own spot (its picture or its shadow). */
  onSelf?: boolean;
}

export type VehicleAction =
  | { kind: 'board'; vehicle: number }
  | { kind: 'sail' }
  | { kind: 'fly' }
  | { kind: 'unload' }
  | { kind: 'none' };

/**
 * Stage 11b's right-click rules (the cursor shows the same choice):
 * - units selected, over our own vehicle with a free seat: Board it;
 * - a canoe selected: water or a shore sails there, land further in unloads
 *   (it sails to the nearest shore and everyone steps off);
 * - a balloon selected: anywhere flies there, except its own spot (the
 *   balloon or its shadow), which lowers it to unload;
 * - otherwise nothing here (the usual unit orders apply).
 * A wrecked vehicle takes no orders and can't be boarded.
 */
export function rightClickAction(inp: RightClickInput): VehicleAction {
  const v = inp.vehicle;
  if (v) {
    if (v.state === VEH_WRECKED) return { kind: 'none' };
    if (inp.onSelf || inp.over?.selected) return { kind: 'unload' };
    if (v.kind === KIND_CANOE) {
      if (inp.ground === 'water' || inp.ground === 'shore') return { kind: 'sail' };
      if (inp.ground === 'land') return { kind: 'unload' };
      return { kind: 'none' };
    }
    return inp.ground ? { kind: 'fly' } : { kind: 'none' };
  }
  if (inp.units > 0 && inp.over && inp.over.state !== VEH_WRECKED && inp.over.free > 0) {
    return { kind: 'board', vehicle: inp.over.id };
  }
  return { kind: 'none' };
}

/** The cursor glyph for an action (null: the usual cursor). */
export function cursorOf(a: VehicleAction): 'board' | 'sail' | 'fly' | 'unload' | null {
  return a.kind === 'none' ? null : a.kind;
}

/** Whether a vehicle is still in play (not sinking or falling). */
export function vehicleLive(state: number): boolean {
  return state !== VEH_WRECKED;
}

/** A vehicle is putting its passengers off. */
export function vehicleUnloading(state: number): boolean {
  return state === VEH_UNLOADING;
}
