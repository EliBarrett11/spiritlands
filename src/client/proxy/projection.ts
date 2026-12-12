// Stage 11c (Shapes): the painted camera's projection.
//
// Elliott's building pictures are painted as if by an orthographic camera
// looking down at about 55 degrees. A proxy (a handful of boxes, roofs and
// cylinders, see proxyFile.ts) lives in the building's local space, measured
// in pixels of the raw picture: x to the right, y up, z toward the painted
// viewer, origin at the middle of the footprint on the ground (the raw
// picture's anchor). Each proxy vertex gets its texture position by
// projecting it with that camera:
//
//   screenUp = y·cos(θ) − z·sin(θ)
//   rawX     = x + anchorX
//   rawRow   = anchorRow − screenUp
//   u = (rawX − crop.x0) / (crop.x1 − crop.x0)
//   v = 1 − (rawRow − crop.y0) / (crop.y1 − crop.y0)   (v up, like the atlas and three.js textures)
//
// The projection is orthographic, so it is linear: per-vertex UVs are exact
// and the painted view of any proxy shows the picture pixel for pixel.
//
// A back picture is painted the same way from the opposite side: its camera
// is the front camera turned 180 degrees about the up axis. A vertex is
// turned (x → −x, z → −z), divided by the back picture's `scale` (front raw
// pixels per back raw pixel, 1 unless its width differed from the front's),
// then projected with the back picture's own raw block.
//
// This is the contract's section 4 (docs/notes/stage-11c-contract.md). C may
// import it; nothing here touches the DOM or three.js.

/** Where a processed frame was cut from its raw picture, and the painted camera (atlas `raw`, contract section 1). */
export interface RawBlock {
  /** The raw picture (under art/raw/), for the record. */
  file?: string;
  /** Raw canvas size. */
  w: number;
  h: number;
  /** The raw-pixel rectangle that maps exactly onto the processed frame: [x0, y0, x1, y1]. */
  crop: readonly [number, number, number, number];
  /** The footprint centre on the ground, in raw pixels (rows counted down from the top). */
  anchorX: number;
  anchorRow: number;
  /** The painted camera's look-down angle, degrees. */
  angleDeg: number;
  /** Back pictures only: front raw pixels per back raw pixel (1 unless the widths differed by more than 2%). */
  scale?: number;
}

/** The painted look-down angle when nothing says otherwise. */
export const DEFAULT_VIEW_ANGLE_DEG = 55;

/** A point in proxy space (raw pixels: x right, y up, z toward the painted viewer). */
export interface P3 {
  x: number;
  y: number;
  z: number;
}

/** Raw-picture pixel position (rawX, rawRow) of a proxy point seen by the front camera of `raw`. */
export function projectRaw(x: number, y: number, z: number, raw: RawBlock): [number, number] {
  const t = (raw.angleDeg * Math.PI) / 180;
  const up = y * Math.cos(t) - z * Math.sin(t);
  return [x + raw.anchorX, raw.anchorRow - up];
}

/** Processed-frame UV of a raw pixel position (contract section 1; v up). */
export function rawToUv(rawX: number, rawRow: number, raw: RawBlock): [number, number] {
  const [x0, y0, x1, y1] = raw.crop;
  return [(rawX - x0) / (x1 - x0), 1 - (rawRow - y0) / (y1 - y0)];
}

/** Raw pixel position of a processed-frame UV (the inverse of rawToUv). */
export function uvToRaw(u: number, v: number, raw: RawBlock): [number, number] {
  const [x0, y0, x1, y1] = raw.crop;
  return [x0 + u * (x1 - x0), y0 + (1 - v) * (y1 - y0)];
}

/** A proxy point as the back camera sees it: turned 180 degrees about y, and scaled into back raw pixels. */
export function toBackSpace(x: number, y: number, z: number, back: RawBlock): [number, number, number] {
  const s = back.scale ?? 1;
  return [-x / s, y / s, -z / s];
}

/**
 * Texture position of a proxy point: through the front camera, or (`back`)
 * through the back picture's camera (turned 180 degrees).
 */
export function projectUv(x: number, y: number, z: number, raw: RawBlock, back = false): [number, number] {
  if (back) {
    const [bx, by, bz] = toBackSpace(x, y, z, raw);
    const [rx, rr] = projectRaw(bx, by, bz, raw);
    return rawToUv(rx, rr, raw);
  }
  const [rx, rr] = projectRaw(x, y, z, raw);
  return rawToUv(rx, rr, raw);
}

/**
 * The direction toward the painted viewer in proxy space (a unit vector):
 * moving a point along it leaves its texture position unchanged. The back
 * camera looks from the other side.
 */
export function viewDirection(angleDeg: number, back = false): P3 {
  const t = (angleDeg * Math.PI) / 180;
  return { x: 0, y: Math.sin(t), z: back ? -Math.cos(t) : Math.cos(t) };
}

/** The screen's up direction of the painted camera in proxy space (unit). */
export function screenUpDirection(angleDeg: number, back = false): P3 {
  const t = (angleDeg * Math.PI) / 180;
  return { x: 0, y: Math.cos(t), z: back ? Math.sin(t) : -Math.sin(t) };
}

/**
 * The painted camera's view rectangle in its own screen space (proxy raw
 * pixels: right, up), covering the processed frame exactly: for an
 * orthographic camera at the painted angle that renders the frame pixel for
 * pixel. For a back picture the rectangle is in back raw pixels times
 * `scale` (so in front raw pixels).
 */
export function paintedRect(raw: RawBlock): { left: number; right: number; top: number; bottom: number } {
  const [x0, y0, x1, y1] = raw.crop;
  const s = raw.scale ?? 1;
  return {
    left: (x0 - raw.anchorX) * s,
    right: (x1 - raw.anchorX) * s,
    top: (raw.anchorRow - y0) * s,
    bottom: (raw.anchorRow - y1) * s,
  };
}
