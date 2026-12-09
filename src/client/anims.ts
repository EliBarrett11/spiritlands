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
}

export interface AnimSection {
  frames: number[];
  raw: number[];
  /** Seconds per frame. */
  durations: number[];
}

export interface AnimData {
  id: string;
  /** distance: driven by ground covered; strike: a repeating stroke; once: one go through; sections: in, loop, out. */
  mode: 'distance' | 'strike' | 'once' | 'sections';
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
