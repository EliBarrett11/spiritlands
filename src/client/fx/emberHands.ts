// Stage 11: where an Emberthrower's two hands are on each drawn frame, so
// both can burn all the time. The sheets carry no hand marks, so these were
// measured by eye on the v5 sheets (public/assets/anims/emberthrower_*.png),
// as fractions of the frame's width from the feet (+ toward the way it
// faces) and of its height from the feet, the same as SHEET_POINTS in
// entityView.ts. Sheets not listed (turn, hurt, pray, land) use the idle
// pose's hands, which is close enough for a fireball the size of a head.
//
// Hand 0 is the throwing hand (the front one in the throw).

export type HandPair = readonly [readonly [number, number], readonly [number, number]];

const IDLE: HandPair = [[0.4, 0.73], [0.03, 0.63]];

export const EMBER_HANDS: Record<string, readonly HandPair[]> = {
  emberthrower_idle_loop: [IDLE],
  emberthrower_walk: [
    [[0.38, 0.57], [-0.23, 0.57]],
    [[0.37, 0.59], [-0.21, 0.37]],
    [[0.37, 0.69], [-0.28, 0.48]],
    [[0.36, 0.73], [-0.31, 0.63]],
    [[0.32, 0.56], [-0.17, 0.57]],
    [[0.34, 0.57], [-0.22, 0.37]],
    [[0.37, 0.73], [-0.3, 0.61]],
    [[0.35, 0.74], [-0.31, 0.61]],
  ],
  // The throw: the fire gathers in the raised back hand (frames 1-2), which
  // swings forward and lets go on frame 4 (SHEET_POINTS.emberRelease).
  emberthrower_throw: [
    [[-0.09, 0.52], [0.22, 0.58]],
    [[-0.3, 0.67], [0.29, 0.52]],
    [[-0.37, 0.86], [0.27, 0.59]],
    [[0.33, 0.6], [-0.22, 0.69]],
    [[0.44, 0.78], [-0.15, 0.69]],
    [[0.41, 0.61], [-0.18, 0.69]],
    [[-0.09, 0.52], [0.25, 0.58]],
    [[-0.19, 0.52], [0.1, 0.58]],
  ],
  // Stage 11b: the dance (hands raised and swinging with the steps).
  emberthrower_dance: [
    [[0.25, 0.73], [-0.26, 0.46]],
    [[0.32, 0.79], [-0.3, 0.49]],
    [[0.36, 0.73], [-0.35, 0.7]],
    [[0.5, 0.79], [0.07, 0.58]],
    [[0.27, 0.89], [-0.29, 0.4]],
    [[-0.27, 0.94], [0.27, 0.7]],
    [[0.31, 0.7], [-0.33, 0.61]],
    [[0.4, 0.8], [-0.33, 0.47]],
  ],
  // Tumbling through the air: the body's middle is the anchor.
  emberthrower_ragdoll: [[[0.25, 0.1], [-0.25, -0.05]]],
};

/** The two hands on drawn frame `index` of `sheet` (null: the still picture). */
export function emberHandPoints(sheet: string | null, index: number): HandPair {
  const frames = sheet ? EMBER_HANDS[sheet] : undefined;
  if (!frames || frames.length === 0) return IDLE;
  return frames[Math.min(frames.length - 1, Math.max(0, index))] ?? IDLE;
}

/**
 * How big the throwing hand's fire is on a throw frame, 0..1 of a full
 * fireball: it swells over the wind-up (drawn frames 1-3), is gone just
 * after the release (frame 4) and reignites over the follow-through.
 */
export function throwHandFire(index: number): number {
  return [1, 1.15, 1.35, 1.6, 0, 0.25, 0.6, 0.9][index] ?? 1;
}
