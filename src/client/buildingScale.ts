// Stage 11f (Z): buildings drawn smaller than their sim footprints.
//
// Elliott: "all the buildings are too large, they are not to scale with the
// units, and look much too large on the planet when zoomed out." The sim
// footprints (and so the paths round them, the prayer ring and the vehicle
// spots) stay as they are; only the drawn size shrinks. EntityView's
// drawBuilding multiplies its world-per-picture-px (`perPx`) by
// drawScaleOf(art), which sizes the Flat picture, the Relief picture and the
// Shapes proxy alike (ShapesView.scaleOf works from perPx; the Spirit Circle,
// sized from rules6.spiritCircleScale, is multiplied there). Everything placed
// from the drawn building follows: shadows, picking boxes, health bars, smoke
// and fire anchors, worldAnchor points (the Tower's stand, the Dock's slip end,
// the Balloon Lodge's door), the scaffold and the site plot.
// See docs/notes/stage-11f-scale.md for how the factor was chosen.

/**
 * Drawn size against the 11e size. 0.75: the Lodge's walls and roof stand
 * 2.46 times a Kin (its door 0.93 times), against 3.27 (1.24) before.
 */
export const BUILDING_DRAW_SCALE = 0.75;

/** Per-building factors (finished picture id), where one should differ from BUILDING_DRAW_SCALE. */
export const BUILDING_SCALE_BY_ART: Readonly<Record<string, number>> = {};

/** A debug override (`?bscale=0.7`, `?bscale=1` for the 11e size), for comparison shots. */
let override: number | null = null;
if (typeof location !== 'undefined') {
  const q = Number(new URLSearchParams(location.search).get('bscale'));
  if (q > 0 && q <= 2) override = q;
}

/** The drawn-size factor for a building picture id (its finished id; stage pictures fall back to the default). */
export function drawScaleOf(art: string): number {
  if (override !== null) return override;
  return BUILDING_SCALE_BY_ART[art] ?? BUILDING_DRAW_SCALE;
}
