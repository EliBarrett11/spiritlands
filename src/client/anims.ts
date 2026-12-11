// Animation sheets (stage 5d): loads each sheet's data file (written by
// `npm run art`, tools/anim-sheets.mjs) and picks the frame to show.
//
// Every choice here is a pure function of what the client can see: the
// ground a unit has covered, the sim's timers (read, never written) and the
// client clock. Nothing flows back into the sim, so animation can never
// affect determinism.

import { ASSET_BASE, type Atlas } from './assets';

export interface AnimFrame {
  /** Frame in the atlas strip. */
  index: number;
  /** Drawn frame number on the original sheet (1-based). */
  raw: number;
  /** Start and length, as shares of one cycle. */
  start: number;
  dur: number;
  /** A foot planted (walks), the axe biting (chop), the spell leaving (cast). */
  plant?: boolean;
  hit?: boolean;
  release?: boolean;
  /** A beat of a chant (stage 5e): a ring of light goes out. */
  beat?: boolean;
}

export interface AnimSection {
  frames: number[];
  raw: number[];
  /** Seconds per frame. */
  durations: number[];
}

export interface AnimData {
  id: string;
  /**
   * distance: driven by ground covered; strike: a repeating stroke; once: one
   * go through; sections: in, loop, out. Stage 5e: idle (a slow loop, each
   * unit starting at its own point and speed), loop (an action on the clock)
   * and death (played once, then the last frame held).
   */
  mode: 'distance' | 'strike' | 'once' | 'sections' | 'idle' | 'loop' | 'death';
  /** Seconds one cycle takes at normal speed (stage 5e sheets). */
  period?: number;
  frameW: number;
  frameH: number;
  anchor: [number, number];
  frames: AnimFrame[];
  /** Walks: body heights covered in one full cycle (two steps). */
  cycleBodyHeights?: number;
  sections?: Record<string, AnimSection>;
  report: { steps: string[]; frames?: unknown[]; summary?: string[] };
}

/** Animations by id (only those whose data loaded). */
export type AnimLibrary = Map<string, AnimData>;

export async function loadAnimData(atlas: Atlas | null): Promise<AnimLibrary> {
  const out: AnimLibrary = new Map();
  const entries = Object.entries(atlas?.animations ?? {});
  await Promise.all(entries.map(async ([id, a]) => {
    if (!a.data) return;
    try {
      const res = await fetch(`${ASSET_BASE}${a.data}`, { cache: 'no-cache' });
      if (res.ok) out.set(id, (await res.json()) as AnimData);
    } catch {
      console.warn(`animation data for ${id} missing; using the still picture`);
    }
  }));
  return out;
}

const wrap = (t: number) => t - Math.floor(t);

/** The frame showing at time t (0..1 of the cycle). */
export function frameAt(d: AnimData, t: number): AnimFrame {
  const c = Math.min(0.999999, Math.max(0, t));
  for (const f of d.frames) if (c < f.start + f.dur) return f;
  return d.frames[d.frames.length - 1]!;
}

/** Walks: the cycle position after covering `walkedBodyHeights` of ground (feet don't slide). */
export function walkTime(d: AnimData, walkedBodyHeights: number): number {
  return wrap(walkedBodyHeights / (d.cycleBodyHeights ?? 1.5));
}

/** Where the strike frame starts (share of the cycle). */
export function strikeStart(d: AnimData): number {
  return d.frames.find((f) => f.hit)?.start ?? 0;
}

/**
 * Chop: one cycle per axe stroke, aligned so the hit frame begins exactly
 * when a stroke lands. `stroke` is how far through the current stroke the
 * sim's chop timer is (0 at a landing, up to 1).
 */
export function strikeTime(d: AnimData, stroke: number): number {
  return wrap(strikeStart(d) + stroke);
}

/** The cast's release point (share of the cycle). */
export function releaseStart(d: AnimData): number {
  return d.frames.find((f) => f.release)?.start ?? 0.5;
}

/**
 * Once (the cast): the sim's progress 0..1 mapped onto the sheet so the
 * release frame begins on the sim's release tick (`releaseAt`, 0..1).
 */
export function onceTime(d: AnimData, progress: number, releaseAt: number): number {
  const p = Math.min(1, Math.max(0, progress));
  const r = releaseStart(d);
  return p < releaseAt ? (p / releaseAt) * r : r + ((p - releaseAt) / (1 - releaseAt)) * (1 - r);
}

/** Seconds a section takes. */
export function sectionLength(d: AnimData, name: string): number {
  return (d.sections?.[name]?.durations ?? []).reduce((s, v) => s + v, 0);
}

/** The frame of a section `seconds` in; loops wrap, the others hold their last frame. */
export function sectionFrame(d: AnimData, name: string, seconds: number, loop: boolean): number {
  const s = d.sections?.[name];
  if (!s || s.frames.length === 0) return d.frames[0]!.index;
  const total = s.durations.reduce((a, v) => a + v, 0);
  let t = loop && total > 0 ? seconds - Math.floor(seconds / total) * total : Math.max(0, seconds);
  for (let k = 0; k < s.frames.length; k++) {
    if (t < s.durations[k]!) return s.frames[k]!;
    t -= s.durations[k]!;
  }
  return s.frames[s.frames.length - 1]!;
}

/**
 * Prayer: ease in (kneeling down), loop, and ease out when the unit stops
 * praying. `inFor` is seconds since it began; `outFor` seconds since it
 * stopped (negative while still praying).
 */
export function prayFrame(d: AnimData, inFor: number, outFor: number): number | null {
  if (outFor >= 0) return outFor < sectionLength(d, 'out') ? sectionFrame(d, 'out', outFor, false) : null;
  const inLen = sectionLength(d, 'in');
  if (inFor < inLen) return sectionFrame(d, 'in', inFor, false);
  return sectionFrame(d, 'loop', inFor - inLen, true);
}

/** Cross-fade between one animation (or still) and the next, seconds. */
export const ANIM_BLEND_S = 0.14;

/** Seconds one cycle of a clock-driven sheet takes (1 s if the data has no period). */
export function periodOf(d: AnimData): number {
  return d.period && d.period > 0 ? d.period : 1;
}

/**
 * Idle loops (stage 5e): each unit starts at its own point of the loop
 * (`phase`, 0..1) and runs a little faster or slower (`speed`, near 1), so
 * a crowd never breathes in step. Client only.
 */
export function idleTime(d: AnimData, seconds: number, phase: number, speed: number): number {
  return wrap((seconds * speed) / periodOf(d) + phase);
}

/** A looped action on the clock (the chant, the debug showcase). */
export function loopTime(d: AnimData, seconds: number): number {
  return wrap(seconds / periodOf(d));
}

/** Deaths: played once over the sheet's period, then the last frame is held. */
export function deathTime(d: AnimData, seconds: number): number {
  return Math.min(0.999999, Math.max(0, seconds / periodOf(d)));
}

/** Index of the frame (in d.frames) showing at time t, to spot a new frame starting. */
export function frameSlot(d: AnimData, t: number): number {
  const c = Math.min(0.999999, Math.max(0, t));
  for (let k = 0; k < d.frames.length; k++) if (c < d.frames[k]!.start + d.frames[k]!.dur) return k;
  return d.frames.length - 1;
}

// ---------------------------------------------------------------------------
// Stage 9b: the v5 sheets (turn, hurt, ragdoll and land, jump, dance, the
// big cast). Pure choices, tested in tests/client/anims9b.test.ts.

/** Seconds a turn takes (the turn sheet played through the front or the back). */
export const TURN_S = 0.34;
/** Seconds the hurt sheet plays on a hit (blended in and out). */
export const HURT_S = 0.5;
/** Seconds the landing (a roll and getting up) plays after a throw ends, whatever the unit does next. */
export const LAND_S = 0.8;
/** Ragdoll frames per second while thrown. */
export const RAGDOLL_FPS = 11;
/** Seconds idle at home with no orders before the Spiritcaller kneels to pray at the circle (visual only). */
export const CALLER_PRAY_AFTER_S = 10;
/** Height difference (sim height units) between two nodes of a path step that makes a unit jump: 2 steps of 4. */
export const JUMP_MIN_RISE = 8;

/** Drawn frames (1-based) of the turn sheets, facing the way the walk faces (right) unless flipped. */
export const TURN_FRONT = 1;
export const TURN_SIDE = 3;
export const TURN_BACK = 6;

/** One shown frame of a turn: the drawn frame and whether it is mirrored (on top of the old facing). */
export interface TurnStep { raw: number; flip: boolean }
/** Right to left through the front: side, three-quarter, front, then the mirrored three-quarter and side. */
const TURN_VIA_FRONT: readonly TurnStep[] = [
  { raw: 3, flip: false }, { raw: 2, flip: false }, { raw: 1, flip: false }, { raw: 2, flip: true }, { raw: 3, flip: true },
];
/** Right to left through the back: side, away, back, away on the other side, side (drawn that way, frames 3 to 8). */
const TURN_VIA_BACK: readonly TurnStep[] = [3, 4, 5, 6, 7, 8].map((raw) => ({ raw, flip: false }));

/**
 * The turn frame `seconds` into a turn (null once done). A unit turning to
 * face away from the camera (walking up the screen) turns through its back,
 * otherwise through its front. Turning left to right plays the same steps
 * mirrored. `flip` in the result is the sprite's mirror (true: looking left).
 */
export function turnStep(seconds: number, viaBack: boolean, toLeft: boolean): TurnStep | null {
  if (seconds < 0 || seconds >= TURN_S) return null;
  const seq = viaBack ? TURN_VIA_BACK : TURN_VIA_FRONT;
  const s = seq[Math.min(seq.length - 1, Math.floor((seconds / TURN_S) * seq.length))]!;
  // The steps go right to left; a turn to the right is the mirror.
  return { raw: s.raw, flip: toLeft ? s.flip : !s.flip };
}

/**
 * A standing unit whose last walk went up the screen (away from the camera)
 * shows its back: straight back, or three-quarter back toward the side it
 * last moved. `dx`, `dy` are its last screen motion (y up). Null: face front
 * as usual. Returns the drawn turn frame and its mirror.
 */
export function backFrame(dx: number, dy: number): TurnStep | null {
  const len = Math.hypot(dx, dy);
  if (len < 1e-9 || dy < 0.55 * len) return null;
  if (Math.abs(dx) < 0.3 * len) return { raw: TURN_BACK, flip: false };
  // Frame 5 looks away to the right, 7 away to the left.
  return dx > 0 ? { raw: 5, flip: false } : { raw: 7, flip: false };
}

/**
 * Jumping a path step (stage 9b): when the two nodes of the step the unit
 * is walking differ by JUMP_MIN_RISE or more, the jump sheet plays across
 * the step, `progress` 0..1 of the way. Null: no jump (walk as usual).
 */
export function jumpTime(heightFrom: number, heightTo: number, progress: number): number | null {
  if (Math.abs(heightTo - heightFrom) < JUMP_MIN_RISE) return null;
  if (progress < 0 || progress >= 1) return null;
  return progress;
}

/** Thrown: the ragdoll loop while in the air, `seconds` into the throw. */
export function ragdollTime(d: AnimData, seconds: number): number {
  return wrap((seconds * RAGDOLL_FPS) / Math.max(1, d.frames.length));
}

/** The landing roll `seconds` after touching down; null once it is over. */
export function landTime(seconds: number): number | null {
  if (seconds < 0 || seconds >= LAND_S) return null;
  return seconds / LAND_S;
}

/** The hurt sheet `seconds` after a hit; null once it is over. */
export function hurtTime(seconds: number): number | null {
  if (seconds < 0 || seconds >= HURT_S) return null;
  return seconds / HURT_S;
}

/** The Spiritcaller's cast sheet for a spell tier: the quick cast for tiers 1 and 2, the big one for 3 and 4. */
export function castSheet(tier: number): 'spiritcaller_cast' | 'spiritcaller_cast_big' {
  return tier >= 3 ? 'spiritcaller_cast_big' : 'spiritcaller_cast';
}

/** The frame (in d.frames) holding drawn frame `raw`, if the sheet kept it. */
export function rawSlot(d: AnimData, raw: number): number {
  const k = d.frames.findIndex((f) => f.raw === raw);
  return k >= 0 ? k : 0;
}

// ---------------------------------------------------------------------------
// Stage 11b: the Shade's sabotage, the Wanderer's drink, and the turn and
// hit for units with no turn or hurt sheet (the Wanderer). Pure choices,
// tested in tests/client/anims11b.test.ts.

/** A section frame: its strip index and the drawn frame it shows. */
export interface SectionPick { index: number; raw: number }

/** The frame of a section `seconds` in, with its drawn frame; loops wrap, the others hold their last frame. */
export function sectionPick(d: AnimData, name: string, seconds: number, loop: boolean): SectionPick {
  const s = d.sections?.[name];
  if (!s || s.frames.length === 0) return { index: d.frames[0]?.index ?? 0, raw: d.frames[0]?.raw ?? 1 };
  const total = s.durations.reduce((a, v) => a + v, 0);
  let t = loop && total > 0 ? seconds - Math.floor(seconds / total) * total : Math.max(0, seconds);
  for (let k = 0; k < s.frames.length; k++) {
    if (t < s.durations[k]!) return { index: s.frames[k]!, raw: s.raw[k]! };
    t -= s.durations[k]!;
  }
  return { index: s.frames[s.frames.length - 1]!, raw: s.raw[s.raw.length - 1]! };
}

/**
 * The Shade's sabotage, `seconds` into it: it kneels down (the in section)
 * and works at the wall (the loop) for the whole sabotage. It stays
 * crouched afterwards (its idle loop is crouched), so there is no getting up.
 */
export function sabotageFrame(d: AnimData, seconds: number): SectionPick {
  const inLen = sectionLength(d, 'in');
  return seconds < inLen ? sectionPick(d, 'in', seconds, false) : sectionPick(d, 'loop', seconds - inLen, true);
}

/** Drawn frames of shade_sabotage on which a spark flickers at the hands (the last frames of its work loop). */
export const SABOTAGE_SPARK_FRAMES: readonly number[] = [7, 8];
/** The last seconds of a sabotage, when the spark at the hands grows before the building takes light. */
export const SABOTAGE_FLARE_S = 1;

/** Seconds a Wanderer drinks (KIN_DRINKING's `timer` counts down this many ticks: 4 s). */
export const DRINK_S = 4;
/** Drawn frames of wanderer_drink: the scoop at the water (a ripple) and the lift to the mouth (drips). */
export const DRINK_SCOOP_FRAME = 4;
export const DRINK_DRIP_FRAMES: readonly number[] = [5, 6];

/**
 * The Wanderer's drink, `seconds` into it, `total` seconds long: crouching
 * to the water (in), scooping and drinking (loop), and standing up (out)
 * in the last moments, so it is upright when it wanders off.
 */
export function drinkFrame(d: AnimData, seconds: number, total = DRINK_S): SectionPick {
  const inLen = sectionLength(d, 'in');
  const outLen = sectionLength(d, 'out');
  const left = total - seconds;
  if (left < outLen) return sectionPick(d, 'out', outLen - Math.max(0, left), false);
  if (seconds < inLen) return sectionPick(d, 'in', seconds, false);
  return sectionPick(d, 'loop', seconds - inLen, true);
}

/** Seconds of the squash a unit with no turn sheet makes as it flips round (a turn of over 90 degrees). */
export const TURN_SQUASH_S = 0.22;
/** How thin it gets at the middle of the flip (share of its width). */
export const TURN_SQUASH = 0.45;

/** The width and height scale `seconds` into a flip with no turn sheet (null once done). */
export function turnSquash(seconds: number): { sx: number; sy: number } | null {
  if (seconds < 0 || seconds >= TURN_SQUASH_S) return null;
  const k = Math.sin((Math.PI * seconds) / TURN_SQUASH_S);
  return { sx: 1 - TURN_SQUASH * k, sy: 1 + 0.06 * k };
}

/** Seconds of the knock-back tilt a unit with no hurt sheet plays on a hit. */
export const KNOCK_S = 0.38;
/** How far it tips back (radians) at the most. */
export const KNOCK_TILT = 0.32;

/**
 * The knock-back `seconds` after a hit, for a unit with no hurt sheet: it
 * tips back fast, then rights itself (null once done). `rot` is in facing
 * terms (negative: away from the way it faces); `lift` a share of its height.
 */
export function knockBack(seconds: number): { rot: number; lift: number } | null {
  if (seconds < 0 || seconds >= KNOCK_S) return null;
  const t = seconds / KNOCK_S;
  // A sharp tip (the first fifth), then an eased return.
  const k = t < 0.2 ? t / 0.2 : 1 - (t - 0.2) / 0.8;
  const e = k * k * (3 - 2 * k);
  return { rot: -KNOCK_TILT * e, lift: 0.03 * Math.sin(Math.PI * Math.min(1, t * 2.5)) };
}
