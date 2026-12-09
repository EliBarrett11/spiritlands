// Procedural animation for people drawn from a single image (stage 5c).
//
// Every person (Kin, the Spiritcaller, Wanderers, the Spearbearer stand-in)
// has one picture. Walking, chopping, praying, casting, being thrown and
// dying are made by squashing, shearing, tilting and lifting that picture.
// These are pure functions of the unit's visible state, the ground it has
// covered and the client clock: nothing here touches the sim.

/** What a person is doing, as far as drawing is concerned. */
export type PoseState = 'idle' | 'walk' | 'carry' | 'chop' | 'pray' | 'cast' | 'thrown' | 'dying' | 'convert';

export interface PoseInput {
  state: PoseState;
  /** Ground covered so far, in body heights (drives walking, so feet don't slide). */
  walked: number;
  /** Client clock, seconds. */
  time: number;
  /** A random 0..1 per unit (client only), so crowds don't move in step. */
  phase: number;
  /** Seconds since this state began (kneeling down, falling over). */
  stateTime: number;
  /**
   * 0..1 through a timed state: the cast (sim cast timer), the fall (death
   * timer), the throw (throw timer) or the conversion (convert timer).
   */
  progress: number;
  /** Seconds since the unit was last hurt (large: not recently). */
  hitAge: number;
  /**
   * Which way the unit is thrown, or falls, in the pose's frame: +1 toward
   * the way it faces, -1 away.
   */
  side: number;
}

/**
 * A pose, applied to the picture about its feet. Shear and rotation are in
 * screen terms with +x = the way the unit faces (the caller mirrors them for
 * a flipped sprite).
 */
export interface Pose {
  /** Horizontal and vertical scale. */
  sx: number;
  sy: number;
  /** Lean: horizontal shift of the top per unit of height (forward is +). */
  shear: number;
  /** Tilt about the feet, radians (+ toward facing). */
  rot: number;
  /** Lift above the ground, in body heights (negative sinks). */
  lift: number;
  /** White hit flash, 0..1. */
  flash: number;
  /** Opacity 0..1 (dithered). */
  opacity: number;
  /** Staff crystal glow while casting, 0..1. */
  glow: number;
}

/** Body heights covered per stride (two steps) when walking, and when carrying a log. */
export const WALK_STRIDE = 0.8;
export const CARRY_STRIDE = 0.65;
/** Hop height per step, in body heights. */
export const WALK_BOB = 0.035;
export const CARRY_BOB = 0.025;
/** Side-to-side tilt in step. */
export const WALK_TILT = (4 * Math.PI) / 180;
/** Squash on each footfall. */
export const WALK_SQUASH = 0.045;
/** Idle breathing (share of height) and its period. */
export const BREATH = 0.015;
export const BREATH_PERIOD = 3.2;
/** Chop rhythm (seconds per swing), and where in the swing the axe bites (0..1). */
export const CHOP_PERIOD = 0.8;
export const CHOP_STRIKE = 0.62;
/** Kneeling height while praying, and how long kneeling down takes. */
export const PRAY_KNEEL = 0.75;
export const PRAY_DOWN_S = 0.5;
/** Share of the cast before the spell is released (CAST_RELEASE_TICK / CAST_TICKS in the sim). */
export const CAST_RELEASE = 6 / 16;
/** Death: how far the body tips over, and how much it sinks. */
export const DEATH_TILT = (80 * Math.PI) / 180;
export const DEATH_SINK = 0.08;
/** Hit flash length, seconds. */
export const FLASH_S = 0.16;

const TAU = Math.PI * 2;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (t: number) => { const c = clamp01(t); return c * c * (3 - 2 * c); };

/** Steps taken (two per stride) after covering `walked` body heights. */
export function stepsTaken(walked: number, carrying = false): number {
  return (walked / (carrying ? CARRY_STRIDE : WALK_STRIDE)) * 2;
}

/** The walking part of a pose: bob, tilt and squash, all from the ground covered. */
export function walkPose(walked: number, carrying: boolean, out: Pose): Pose {
  const p = stepsTaken(walked, carrying); // one unit per step
  const s = Math.sin(Math.PI * p); // + on one step, - on the next
  const hop = Math.abs(s);
  out.lift = (carrying ? CARRY_BOB : WALK_BOB) * hop;
  out.rot = WALK_TILT * s * (carrying ? 0.7 : 1);
  // Footfall (hop near 0): squash down and spread a little.
  const foot = Math.pow(1 - hop, 6);
  const sq = WALK_SQUASH * (carrying ? 1.3 : 1) * foot;
  out.sy = 1 - sq;
  out.sx = 1 + sq * 0.6;
  // Carrying leans a touch forward under the load.
  out.shear = carrying ? 0.05 : 0.02;
  return out;
}

/** Where in its swing a chopping unit is (0..1) at a time. */
export function chopPhase(time: number, phase: number): number {
  const t = time / CHOP_PERIOD + phase;
  return t - Math.floor(t);
}

/** Axe strikes between two times (for wood chips): how many times the swing passed the strike point. */
export function chopStrikes(t0: number, t1: number, phase: number): number {
  const a = t0 / CHOP_PERIOD + phase - CHOP_STRIKE;
  const b = t1 / CHOP_PERIOD + phase - CHOP_STRIKE;
  return Math.max(0, Math.floor(b) - Math.floor(a));
}

export function emptyPose(): Pose {
  return { sx: 1, sy: 1, shear: 0, rot: 0, lift: 0, flash: 0, opacity: 1, glow: 0 };
}

/** The pose of a person right now. */
export function unitPose(i: PoseInput, out: Pose = emptyPose()): Pose {
  out.sx = 1; out.sy = 1; out.shear = 0; out.rot = 0; out.lift = 0; out.flash = 0; out.opacity = 1; out.glow = 0;
  const t = i.time + i.phase * 17;
  switch (i.state) {
    case 'walk':
    case 'carry':
      walkPose(i.walked, i.state === 'carry', out);
      break;
    case 'chop': {
      // Wind up (lean back), swing through (lean forward), a sharp dip as the axe bites.
      const c = chopPhase(i.time, i.phase);
      const wind = c < CHOP_STRIKE ? smooth(c / CHOP_STRIKE) : 1 - smooth((c - CHOP_STRIKE) / (1 - CHOP_STRIKE));
      out.shear = -0.1 * Math.sin(Math.PI * Math.min(1, c / CHOP_STRIKE)) + 0.14 * (c >= CHOP_STRIKE ? 1 - wind : 0);
      const d = (c - CHOP_STRIKE) / 0.12;
      const dip = d >= 0 && d < 1 ? Math.sin(Math.PI * d) : 0;
      out.sy = 1 - 0.07 * dip + 0.02 * (c < CHOP_STRIKE ? wind : 0);
      out.sx = 1 + 0.04 * dip;
      out.rot = 0.05 * dip;
      break;
    }
    case 'pray': {
      // Kneel down, then a slow bow.
      const k = smooth(i.stateTime / PRAY_DOWN_S);
      const bow = 0.5 + 0.5 * Math.sin(t * 1.1);
      out.sy = 1 - (1 - PRAY_KNEEL) * k;
      out.sx = 1 + 0.06 * k;
      out.shear = (0.04 + 0.08 * bow) * k;
      break;
    }
    case 'cast': {
      // Lean back while the crystal brightens, snap forward on release, recover.
      const p = clamp01(i.progress);
      if (p < CAST_RELEASE) {
        const a = smooth(p / CAST_RELEASE);
        out.shear = -0.13 * a;
        out.sy = 1 + 0.03 * a;
        out.glow = a;
      } else {
        const a = (p - CAST_RELEASE) / (1 - CAST_RELEASE);
        const snap = Math.exp(-a * 5);
        out.shear = 0.16 * snap * Math.min(1, a * 12) - 0.13 * Math.max(0, 1 - a * 12);
        out.sy = 1 - 0.05 * snap;
        out.glow = Math.max(0, 1 - a * 4);
      }
      break;
    }
    case 'thrown': {
      // The feet lead and the body trails: tilt back against the flight, righting on landing.
      const p = clamp01(i.progress);
      out.rot = -i.side * 0.6 * Math.sin(Math.PI * Math.min(1, p * 1.15));
      out.sy = 1 - 0.06 * Math.sin(Math.PI * p);
      break;
    }
    case 'dying': {
      // Tip over sideways, sink a little, then fade out.
      const p = clamp01(i.progress);
      const fall = smooth(p / 0.55);
      out.rot = i.side * DEATH_TILT * fall;
      out.lift = -DEATH_SINK * smooth((p - 0.3) / 0.7);
      out.sy = 1 - 0.05 * fall;
      out.opacity = 1 - smooth((p - 0.6) / 0.4);
      break;
    }
    case 'convert': {
      // A gentle sway, growing as the ring fills.
      const p = clamp01(i.progress);
      out.rot = (0.05 + 0.05 * p) * Math.sin(t * 2.4);
      out.sy = 1 + BREATH * Math.sin((t * TAU) / BREATH_PERIOD);
      break;
    }
    default: {
      // Breathing, and now and then a small shift of weight from foot to foot.
      out.sy = 1 + BREATH * Math.sin((t * TAU) / BREATH_PERIOD);
      out.sx = 1 - BREATH * 0.4 * Math.sin((t * TAU) / BREATH_PERIOD);
      const w = Math.sin((t * TAU) / 7.3);
      out.shear = 0.03 * w * w * w * w * w;
      out.rot = 0.015 * w * w * w;
    }
  }
  if (i.hitAge >= 0 && i.hitAge < FLASH_S) out.flash = 1 - i.hitAge / FLASH_S;
  return out;
}
