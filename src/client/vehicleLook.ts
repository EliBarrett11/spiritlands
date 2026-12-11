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

// --- The canoe

/** The canoe's length on the water (cells): the picture's width. */
export const CANOE_CELLS = 1.9;
/**
 * The canoe picture's long axis rises to the right at about this angle on
 * screen (measured on boat.png: bow at lower left, stern at upper right; the
 * two ends look alike).
 */
export const CANOE_AXIS_RAD = (17 * Math.PI) / 180;
/** The most the picture is turned in its plane to follow a heading (beyond this it is foreshortened instead). */
export const CANOE_MAX_TURN = (58 * Math.PI) / 180;
/** Hysteresis: a heading must pass this far through screen-horizontal before the picture mirrors (radians). */
export const CANOE_FLIP_HOLD = (9 * Math.PI) / 180;
/** Where the canoe sits on the water in its picture (fractions: x from the left, y from the bottom): the middle of the deck. */
export const CANOE_ANCHOR: readonly [number, number] = [0.51, 0.53];
/** The deck's centre line in the picture, left end and right end (fractions as CANOE_ANCHOR): the seats lie along it. */
export const CANOE_DECK: readonly [readonly [number, number], readonly [number, number]] = [[0.25, 0.43], [0.77, 0.66]];
/** Passengers show above the hull: this share of the unit's height (from the top). */
export const CANOE_SITTER_SHARE = 0.56;
/** The bob on the water (share of a cell) and its rate (radians a second). */
export const CANOE_BOB = { lift: 0.03, rate: 1.7, roll: 0.025 };
/** An empty canoe at its pier rocks (radians) at this rate. */
export const CANOE_ROCK = { angle: 0.05, rate: 1.05 };

/**
 * How the canoe picture is laid on the water for a heading seen on screen
 * (`dx` right, `dy` up; any length). The picture's axis rises to the right,
 * so it is mirrored for headings falling to the right and turned in its
 * plane by what is left, up to CANOE_MAX_TURN. `foreshorten` (the heading's
 * screen length over a sideways step's) squeezes it when it points into the
 * screen. `prevFlip` keeps the last mirror near horizontal. `frontU` is the
 * picture's end (0 left, 1 right) that leads.
 */
export function canoeScreenPose(
  dx: number, dy: number, foreshorten = 1, prevFlip?: boolean,
): { flip: boolean; rot: number; sx: number; frontU: number; axis: number } {
  if (Math.hypot(dx, dy) < 1e-9) return { flip: prevFlip ?? false, rot: 0, sx: 1, frontU: prevFlip ? 0 : 1, axis: 0 };
  // The heading's axis, folded into (-90°, 90°]; whether it points along +axis (screen right-ish).
  let axis = Math.atan2(dy, dx);
  let forward = true;
  if (axis > Math.PI / 2) { axis -= Math.PI; forward = false; } else if (axis <= -Math.PI / 2) { axis += Math.PI; forward = false; }
  let flip = axis < 0;
  if (prevFlip !== undefined && Math.abs(axis) < CANOE_FLIP_HOLD) flip = prevFlip;
  const native = flip ? -CANOE_AXIS_RAD : CANOE_AXIS_RAD;
  const rot = Math.max(-CANOE_MAX_TURN, Math.min(CANOE_MAX_TURN, axis - native));
  // The screen-right end is the picture's right end, unless mirrored.
  const rightU = flip ? 0 : 1;
  return { flip, rot, sx: Math.max(0.62, Math.min(1, foreshorten)), frontU: forward ? rightU : 1 - rightU, axis };
}

/**
 * Seat `k` (boarding order: the first sits at the front) on the deck line,
 * as a picture fraction [x, y]: CANOE_SEATS seats spread evenly from the
 * leading end `frontU` to the other.
 */
export function canoeSeat(k: number, frontU: number, seats = CANOE_SEATS): [number, number] {
  const [a, b] = CANOE_DECK;
  const front = frontU >= 0.5 ? b : a, back = frontU >= 0.5 ? a : b;
  const t = (k + 0.5) / seats;
  return [front[0] + (back[0] - front[0]) * t, front[1] + (back[1] - front[1]) * t];
}

/**
 * A sinking canoe `t` (0..1) of the way under: it tilts (radians, bow
 * down), slides under the water (share of its picture's height gone below)
 * and fades at the very end.
 */
export function canoeSink(t: number): { tilt: number; under: number; opacity: number } {
  const u = Math.max(0, Math.min(1, t));
  return {
    tilt: 0.42 * Math.sin(Math.min(1, u * 1.3) * Math.PI / 2),
    under: 0.92 * u * u * (3 - 2 * u),
    opacity: u < 0.85 ? 1 : Math.max(0, 1 - (u - 0.85) / 0.15),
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
/** The balloon picture's height in Kin heights (the basket holds four Kin's heads). */
export const BALLOON_HEIGHT_KIN = 4.4;
/** Most rise and sink rates when following the sim's height (Kin heights a second; the sim climbs to full in 2 s). */
export const BALLOON_CLIMB_RATE = 3.2;
export const BALLOON_SINK_RATE = 3.2;
/** Points on the balloon picture (fractions: x from the left, y from the bottom). */
export const BALLOON_POINTS = {
  burner: [0.5, 0.4] as [number, number],
  envelope: [0.5, 0.74] as [number, number],
  top: [0.5, 0.97] as [number, number],
  /** Heads stand on this line (just above the basket's front rim), spread across it. */
  rim: 0.215,
  rimSpread: 0.13,
};
/** Heads above the rim: this share of the unit's height (from the top). */
export const BALLOON_HEAD_SHARE = 0.3;
/** The slow sway (radians), the tilt into its heading, and the burner's flicker rate. */
export const BALLOON_SWAY = { angle: 0.035, rate: 0.55, tilt: 0.07 };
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
 * A falling balloon's look at `t` (0..1): it sags (squashed), spins about
 * itself (the picture narrows and mirrors as it turns) and tips over.
 */
export function balloonFall(t: number, side = 1): { sy: number; sx: number; flip: boolean; rot: number } {
  const u = Math.max(0, Math.min(1, t));
  const spin = BALLOON_FALL_TURNS * Math.PI * 2 * u * u;
  const c = Math.cos(spin);
  return { sy: 1 - 0.2 * smooth(u * 1.4), sx: Math.max(0.38, Math.abs(c)) * (1 + 0.1 * u), flip: c < 0, rot: side * 0.55 * smooth(u) };
}

/** Moves a floating height toward its target at the climb and sink rates. */
export function approachAltitude(cur: number, target: number, dt: number): number {
  if (cur < target) return Math.min(target, cur + BALLOON_CLIMB_RATE * dt);
  return Math.max(target, cur - BALLOON_SINK_RATE * dt);
}

/** Head `k`'s place across the basket (x fraction of the picture), for `count` passengers. */
export function balloonSeat(k: number, count: number): number {
  const n = Math.max(1, Math.min(BALLOON_SEATS, count));
  return BALLOON_POINTS.burner[0] + (k - (n - 1) / 2) * BALLOON_POINTS.rimSpread * (n > 2 ? 1 : 1.2);
}

// --- Frames

/** A frame with its anchor moved (fractions: x from the left, y from the bottom). */
export function anchored(f: SpriteFrame, ax: number, ay: number): SpriteFrame {
  return { ...f, anchorX: ax, anchorY: ay };
}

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
