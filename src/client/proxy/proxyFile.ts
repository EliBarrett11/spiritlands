// Stage 11c (Shapes): proxy files and the faces they make.
//
// A proxy is a short list of simple parts in the building's local space,
// measured in raw picture pixels (x right, y up, z toward the painted viewer,
// origin at the footprint centre on the ground). art/proxies/<id>.json:
//
//   { "id": "lodge", "parts": [
//       { "name": "walls", "box": [-395, 395, 0, 470, -395, 395] },          // x0 x1 y0 y1 z0 z1
//       { "name": "roof",  "roof": { "base": 452, "top": 140, "y0": 562, "y1": 652 } },
//       { "name": "drum",  "cylinder": { "r": 300, "r1": 0, "y0": 0, "y1": 400, "seg": 16 } },
//       { "name": "yard",  "quad": [[x, y, z], [x, y, z], [x, y, z], [x, y, z]] },
//       { "name": "floor", "disc": { "r": 200, "y": 0 } },
//       { "name": "lantern", "box": [...], "frontOnly": true } ] }
//
// `roof` is a hip roof (a frustum: the base rectangle at y0, the top at y1;
// `base` and `top` are half sizes, one number or [x, z]; a top of [hx, 0]
// is a gable along x, 0 a pyramid; `x`/`z` move it, `topX`/`topZ` move its
// top for a lean-to). `cylinder` takes `x`, `z`, `r`, `r1` (top radius: 0 is
// a cone), `y0`, `y1`, `seg` and `cap`. Any part may say `frontOnly` (always
// painted from the front picture, turned to face it: the Lodge's roof
// lantern, which the back picture doesn't show), `double` (both sides:
// ring walls), `bottom` (keep the underside), `skip` (faces to leave out:
// front, back, left, right, top) and `tex` ("front" or "back": every face of
// this part from that picture whatever way it faces).
//
// Each face picks its picture (pickProjection): faces toward the front and
// flat tops take the front picture; faces toward the back take the back
// picture through the back camera; side faces borrow the back picture,
// turned 90 degrees about their part's middle (and stretched to the part's
// width) so they face the back camera. A part the back picture doesn't show,
// or a building without a back picture, takes the front picture turned the
// same way. Nothing here needs the DOM or three.js (tests run it in Node).

import {
  type P3, type RawBlock, DEFAULT_VIEW_ANGLE_DEG, projectUv, rawToUv, viewDirection,
} from './projection';

export type Half = number | readonly [number, number];

export interface PartCommon {
  name?: string;
  frontOnly?: boolean;
  double?: boolean;
  bottom?: boolean;
  skip?: readonly ('front' | 'back' | 'left' | 'right' | 'top')[];
  tex?: 'front' | 'back';
  /** Cells per side when relief is on, instead of the size rule. */
  subdiv?: number;
  /** Turn the part about its own middle (degrees, +z toward +x): a building painted a little askew. */
  rot?: number;
  /**
   * A quad only: where each corner sits in the back picture (back raw pixels,
   * [x, row]), for a back painted too far off the front's shape to project
   * (the Dock). Its back UVs are then pinned to these points.
   */
  backRaw?: readonly (readonly [number, number])[];
  // 11f(P): what an old camera-facing card became, and a cloth quad's fixed edge.
  /**
   * What the part stands for. For an 11e card's replacement: star (feather crowns, headdress, flames, smoke), lantern, arm, pennant, crest, torch, spear, post.
   * For the touch rule's overhangs: roof (an eave or lip), rail (a railing round a platform); lantern hangs too.
   */
  role?: string;
  /**
   * A quad that sways like cloth (pennants, banners): the two corner indices
   * (into `quad`) of its fixed edge, the one on the pole. The sway grows
   * from 0 there to the full amount at the opposite edge.
   */
  swayEdge?: readonly [number, number];
}
export interface BoxPart extends PartCommon { box: readonly [number, number, number, number, number, number] }
export interface RoofPart extends PartCommon {
  roof: { base: Half; top: Half; y0: number; y1: number; x?: number; z?: number; topX?: number; topZ?: number };
}
export interface CylinderPart extends PartCommon {
  cylinder: { x?: number; z?: number; r: number; r1?: number; rz?: number; y0: number; y1: number; seg?: number; cap?: boolean };
}
export interface QuadPart extends PartCommon { quad: readonly (readonly [number, number, number])[] }
export interface DiscPart extends PartCommon { disc: { x?: number; z?: number; r: number; rz?: number; y: number; seg?: number } }
/** A wall round any footprint (x, z corners), y0 to y1, with a flat top unless `cap` is false. */
export interface PrismPart extends PartCommon { prism: { pts: readonly (readonly [number, number])[]; y0: number; y1: number; cap?: boolean } }
/** Stage 11e: the common fields of the round parts (lathe, ring). */
export interface RoundCommon {
  /** Steps round the up axis (default 24). */
  segments?: number;
  /** The axis's place on the ground (default 0, 0). */
  x?: number;
  z?: number;
  /** Squash along z (an oval: z radius = r · sz; default 1). */
  sz?: number;
  /** Only part of the way round: [from, to] in degrees from +z towards +x (a horseshoe); default the whole way. */
  arc?: readonly [number, number];
}
/**
 * Stage 11e: (radius, height) points turned round the up axis, listed from the
 * outside bottom upwards and inwards, so the surface faces outwards and up
 * (round walls, cone and dome roofs, decks). A corner sharper than
 * LATHE_CREASE_DEG in the profile is a crease (two surfaces); the rest is smooth.
 */
export interface LathePart extends PartCommon, RoundCommon { lathe: readonly (readonly [number, number])[] }
/** Stage 11e: a lathe with a hole: the outer profile faces out, the inner one in, a flat top joins them (railings, pits, stone rings). */
export interface RingPart extends PartCommon, RoundCommon {
  ring: { outer: readonly (readonly [number, number])[]; inner: readonly (readonly [number, number])[] };
}
/** Stage 11e: a thin box from a to b, w across (horizontal) and d deep (legs, braces, masts, poles). */
export interface BeamPart extends PartCommon {
  beam: { a: readonly [number, number, number]; b: readonly [number, number, number]; w: number; d?: number };
}
export type Part = BoxPart | RoofPart | CylinderPart | QuadPart | DiscPart | PrismPart | LathePart | RingPart | BeamPart;

/** The part kinds, one key each. */
export const PART_KINDS = ['box', 'roof', 'cylinder', 'quad', 'disc', 'prism', 'lathe', 'ring', 'beam'] as const;

/** Stage 11e: one painted view of a version 6 proxy (contract section 3). */
export interface ProxyView {
  name: 'front' | 'right' | 'back' | 'left';
  azimuthDeg: number;
  pitchDeg: number;
  scale: number;
  anchor: [number, number];
  /** Sheet row of the lowest ground contact (the proxy's lowest ground point in this view). */
  groundRow: number;
  /** Sheet px: this view's crop (A's, or the fallback split's). */
  crop: [number, number, number, number];
  /** Atlas px: where the crop sits in the building's atlas (A's), for reference. */
  atlasRect?: [number, number, number, number];
}

/** Stage 11e: a thin sticking-out bit drawn as an upright card facing the camera (contract section 3). */
export interface ProxyCard {
  name: string;
  /** The card's bottom middle, proxy space. It stands up from here. */
  pos: [number, number, number];
  /** Width and height, proxy units. */
  w: number;
  h: number;
  /**
   * Per view (4): `rect`, atlas px [x0, y0, x1, y1] of the card seen from
   * that camera (the quad's projection: s·w wide, s·h·cos θ tall);
   * `sheet`, the same on the sheet; `skyline`, for 16 columns across the
   * rect, the share of the rect's height (from the top) below which the
   * proxy itself covers the picture (1: it never does). Pixels below the
   * skyline are the proxy's own; the card may drop them.
   */
  views: { rect: [number, number, number, number]; sheet: [number, number, number, number]; skyline: number[] }[];
}

/** Stage 11e: places the client puts things at (proxy space; contract section 3). */
export interface ProxyAnchors {
  stand?: [number, number, number];
  slipEnd?: [number, number, number];
  door?: [number, number, number];
  balloon?: { rect: [number, number, number, number][]; parts?: number[] };
  smoke?: [number, number, number][];
  fires?: [number, number, number][];
  pools?: [number, number, number, 'warm' | 'cyan'][];
}

/** A cloth piece hung in front of a wall (living layers); filled in from the atlas. */
export interface ProxyFile {
  id: string;
  /** 6 for the four-view proxies of stage 11e (absent: an 11c proxy). */
  version?: number;
  views?: ProxyView[];
  cards?: ProxyCard[];
  anchors?: ProxyAnchors;
  footprint?: { shape: 'round' | 'rect' | 'u' | 'long'; r?: number; w?: number; d?: number };
  flipFacing?: boolean;
  /** Anything else the fit tool or the client wants to keep (constraints, scale hints). */
  extra?: Record<string, unknown>;
  /** The painted look-down angle, if the atlas has none (default 55). */
  angleDeg?: number;
  /**
   * Measured fallbacks for the atlas `raw` blocks (B's own measurement),
   * used until the art pipeline writes them: the front, and the back.
   */
  raw?: { front?: RawBlock; back?: RawBlock };
  parts: Part[];
  /** Notes on how it was fitted (for people; ignored). */
  notes?: string;
}

/** One planar face of a proxy (3 or 4 corners, counter-clockwise seen from outside). */
export interface Face {
  pts: P3[];
  /** Outward unit normal. */
  n: P3;
  /** Per-corner normals for smooth parts (cylinder sides), else undefined (flat). */
  vn?: P3[];
  part: number;
  frontOnly: boolean;
  tex?: 'front' | 'back';
  /** The part's middle and half size on the ground (for turning a face about it). */
  cx: number;
  cz: number;
  hx: number;
  hz: number;
  /** The part's turn about its middle (radians). */
  rot: number;
  subdiv?: number;
  /** Back raw pixel per corner (a quad part's `backRaw`). */
  backRaw?: [number, number][];
}

const v3 = (x: number, y: number, z: number): P3 => ({ x, y, z });
const half2 = (h: Half): [number, number] => (typeof h === 'number' ? [h, h] : [h[0], h[1]]);

/** Newell's normal of a polygon (unit; zero for a degenerate one). */
export function polygonNormal(pts: readonly P3[]): P3 {
  let x = 0, y = 0, z = 0;
  for (let k = 0; k < pts.length; k++) {
    const a = pts[k]!, b = pts[(k + 1) % pts.length]!;
    x += (a.y - b.y) * (a.z + b.z);
    y += (a.z - b.z) * (a.x + b.x);
    z += (a.x - b.x) * (a.y + b.y);
  }
  const l = Math.hypot(x, y, z);
  return l > 1e-9 ? v3(x / l, y / l, z / l) : v3(0, 0, 0);
}

/** 11f(P): the most parts a proxy may have. */
export const MAX_PARTS = 24;

/** Checks a parsed proxy file; returns the problems (empty: fine). */
export function validateProxy(p: unknown): string[] {
  const errs: string[] = [];
  const f = p as ProxyFile;
  if (!f || typeof f !== 'object') return ['not an object'];
  if (typeof f.id !== 'string') errs.push('no id');
  if (!Array.isArray(f.parts)) return [...errs, 'no parts'];
  // 11f(P): up to 24 parts (the 11e cards are parts now: feather stars, lanterns and arms, pennants).
  if (f.parts.length < 1 || f.parts.length > MAX_PARTS) errs.push(`${f.parts.length} parts (1 to ${MAX_PARTS} wanted)`);
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  const profile = (v: unknown) => Array.isArray(v) && v.length >= 2 && v.every((q) => Array.isArray(q) && q.length === 2 && q.every(num));
  f.parts.forEach((part, k) => {
    const kinds = PART_KINDS.filter((key) => key in (part as object));
    if (kinds.length !== 1) errs.push(`part ${k}: needs exactly one of ${PART_KINDS.join(', ')}`);
    if ('lathe' in part && !profile(part.lathe)) errs.push(`part ${k}: lathe needs 2 or more [r, y] points`);
    if ('ring' in part && !(profile(part.ring?.outer) && profile(part.ring?.inner))) errs.push(`part ${k}: ring needs outer and inner profiles`);
    if ('beam' in part && !(Array.isArray(part.beam?.a) && Array.isArray(part.beam?.b) && num(part.beam.w))) errs.push(`part ${k}: beam needs a, b, w`);
    if ('box' in part && !(Array.isArray(part.box) && part.box.length === 6 && part.box.every(num))) errs.push(`part ${k}: box needs 6 numbers`);
    if ('quad' in part && !(Array.isArray(part.quad) && part.quad.length >= 3 && part.quad.length <= 4)) errs.push(`part ${k}: quad needs 3 or 4 points`);
    if ('cylinder' in part && !(num(part.cylinder.r) && num(part.cylinder.y0) && num(part.cylinder.y1))) errs.push(`part ${k}: cylinder needs r, y0, y1`);
    if ('roof' in part && !(num(part.roof.y0) && num(part.roof.y1))) errs.push(`part ${k}: roof needs y0, y1`);
    if ('disc' in part && !(num(part.disc.r) && num(part.disc.y))) errs.push(`part ${k}: disc needs r, y`);
    // 11f(P): a sway edge is two different corners of the quad, next to each other.
    if (part.swayEdge !== undefined) {
      const n = 'quad' in part ? part.quad.length : 0;
      const [i, j] = part.swayEdge;
      if (!n || !Number.isInteger(i) || !Number.isInteger(j) || i < 0 || j < 0 || i >= n || j >= n || (Math.abs(i - j) !== 1 && Math.abs(i - j) !== n - 1)) errs.push(`part ${k}: swayEdge needs two neighbouring corners of a quad`);
    }
  });
  if (f.version === 6) {
    if (!Array.isArray(f.views) || f.views.length !== 4) errs.push('a version 6 proxy needs four views');
    else f.views.forEach((v, k) => {
      if (![v.azimuthDeg, v.pitchDeg, v.scale, v.anchor?.[0], v.anchor?.[1], v.groundRow].every(num)) errs.push(`view ${k}: needs azimuthDeg, pitchDeg, scale, anchor, groundRow`);
      if (!Array.isArray(v.crop) || v.crop.length !== 4) errs.push(`view ${k}: needs a crop`);
    });
    for (const c of f.cards ?? []) {
      if (!(Array.isArray(c.pos) && c.pos.length === 3 && num(c.w) && num(c.h) && c.views?.length === 4)) errs.push(`card ${c.name}: needs pos, w, h and four views`);
    }
    if (!f.footprint) errs.push('a version 6 proxy needs a footprint');
  }
  return errs;
}

/** Which way a face looks, seen from above (front, right, back, left), or a flat top. */
export type FaceClass = 'front' | 'right' | 'back' | 'left' | 'top' | 'under';
/** A face whose normal is this close to straight up counts as a flat top (front picture, as painted). */
export const FLAT_TOP_Y = 0.98;

export function classify(n: P3): FaceClass {
  if (n.y > FLAT_TOP_Y) return 'top';
  if (n.y < -FLAT_TOP_Y) return 'under';
  const phi = (Math.atan2(n.x, n.z) * 180) / Math.PI;
  if (Math.abs(phi) <= 45) return 'front';
  if (Math.abs(phi) >= 135) return 'back';
  return phi > 0 ? 'right' : 'left';
}

/** Heading of each class, degrees from +z toward +x. */
const CLASS_DEG: Record<string, number> = { front: 0, right: 90, back: 180, left: -90 };

/** The faces of one part. */
export function partFaces(part: Part, index: number): Face[] {
  const out: Face[] = [];
  const rot = ((part.rot ?? 0) * Math.PI) / 180;
  const common = {
    part: index, frontOnly: !!part.frontOnly, tex: part.tex, subdiv: part.subdiv, rot,
  };
  // A turned part: its corners and normals turned about its middle.
  const turn = (q: P3, cx: number, cz: number, dir = false): P3 => {
    if (!rot) return q;
    const c = Math.cos(rot), sn = Math.sin(rot);
    const dx = dir ? q.x : q.x - cx, dz = dir ? q.z : q.z - cz;
    const x = dx * c + dz * sn, z = -dx * sn + dz * c;
    return dir ? v3(x, q.y, z) : v3(cx + x, q.y, cz + z);
  };
  const skip = new Set(part.skip ?? []);
  const add = (pts0: P3[], cx: number, cz: number, hx: number, hz: number, vn0?: P3[]) => {
    const pts = pts0.map((q) => turn(q, cx, cz));
    const vn = vn0?.map((q) => turn(q, cx, cz, true));
    const n = polygonNormal(pts);
    if (n.x === 0 && n.y === 0 && n.z === 0) return;
    const cls = classify(n);
    if (cls === 'under' && !part.bottom) return;
    if (cls !== 'under' && skip.has(cls as 'front')) return;
    const br = 'quad' in part && part.backRaw?.length === pts.length ? part.backRaw.map(([a, b]) => [a, b] as [number, number]) : undefined;
    out.push({ pts, n, vn, cx, cz, hx, hz, ...common, ...(br ? { backRaw: br } : {}) });
    if (part.double) {
      const rp = [...pts].reverse();
      const rn = polygonNormal(rp);
      out.push({
        pts: rp, n: rn, vn: vn ? [...vn].reverse().map((q) => v3(-q.x, -q.y, -q.z)) : undefined, cx, cz, hx, hz, ...common,
        ...(br ? { backRaw: [...br].reverse() } : {}),
      });
    }
  };
  if ('box' in part) {
    const [x0, x1, y0, y1, z0, z1] = part.box;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, hx = (x1 - x0) / 2, hz = (z1 - z0) / 2;
    add([v3(x0, y0, z1), v3(x1, y0, z1), v3(x1, y1, z1), v3(x0, y1, z1)], cx, cz, hx, hz);
    add([v3(x1, y0, z0), v3(x0, y0, z0), v3(x0, y1, z0), v3(x1, y1, z0)], cx, cz, hx, hz);
    add([v3(x1, y0, z1), v3(x1, y0, z0), v3(x1, y1, z0), v3(x1, y1, z1)], cx, cz, hx, hz);
    add([v3(x0, y0, z0), v3(x0, y0, z1), v3(x0, y1, z1), v3(x0, y1, z0)], cx, cz, hx, hz);
    add([v3(x0, y1, z1), v3(x1, y1, z1), v3(x1, y1, z0), v3(x0, y1, z0)], cx, cz, hx, hz);
    add([v3(x0, y0, z0), v3(x1, y0, z0), v3(x1, y0, z1), v3(x0, y0, z1)], cx, cz, hx, hz);
  } else if ('roof' in part) {
    const r = part.roof;
    const cx = r.x ?? 0, cz = r.z ?? 0;
    const [bx, bz] = half2(r.base);
    const [tx, tz] = half2(r.top);
    const tcx = cx + (r.topX ?? 0), tcz = cz + (r.topZ ?? 0);
    const b = [v3(cx - bx, r.y0, cz + bz), v3(cx + bx, r.y0, cz + bz), v3(cx + bx, r.y0, cz - bz), v3(cx - bx, r.y0, cz - bz)];
    const t = [v3(tcx - tx, r.y1, tcz + tz), v3(tcx + tx, r.y1, tcz + tz), v3(tcx + tx, r.y1, tcz - tz), v3(tcx - tx, r.y1, tcz - tz)];
    const quadOrTri = (a: P3, bb: P3, c: P3, d: P3): P3[] => {
      const same = (p: P3, q: P3) => Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6 && Math.abs(p.z - q.z) < 1e-6;
      return same(c, d) ? [a, bb, c] : [a, bb, c, d];
    };
    add(quadOrTri(b[0]!, b[1]!, t[1]!, t[0]!), cx, cz, bx, bz); // front slope
    add(quadOrTri(b[1]!, b[2]!, t[2]!, t[1]!), cx, cz, bx, bz); // right
    add(quadOrTri(b[2]!, b[3]!, t[3]!, t[2]!), cx, cz, bx, bz); // back
    add(quadOrTri(b[3]!, b[0]!, t[0]!, t[3]!), cx, cz, bx, bz); // left
    if (tx > 0 && tz > 0) add([t[0]!, t[1]!, t[2]!, t[3]!], cx, cz, bx, bz);
    if (part.bottom) add([b[3]!, b[2]!, b[1]!, b[0]!], cx, cz, bx, bz);
  } else if ('cylinder' in part) {
    const c = part.cylinder;
    const cx = c.x ?? 0, cz = c.z ?? 0, r0 = c.r, r1 = c.r1 ?? c.r, seg = Math.max(3, c.seg ?? 16);
    // An oval: rz is the radius along z at the base (the top keeps the same shape).
    const ez = (c.rz ?? c.r) / c.r;
    const rm = Math.max(r0, r1);
    // Start half a segment off the front, so a segment faces straight front and back.
    const at = (k: number, r: number, y: number) => {
      const a = ((k + 0.5) / seg) * Math.PI * 2;
      return v3(cx + Math.sin(a) * r, y, cz + Math.cos(a) * r * ez);
    };
    // Smooth side normals: radial, tilted by the cone's slope.
    const slope = (r0 - r1) / Math.max(1e-6, c.y1 - c.y0);
    const nrm = (k: number) => {
      const a = ((k + 0.5) / seg) * Math.PI * 2;
      const nx = Math.sin(a) * ez, nz = Math.cos(a);
      const h = Math.hypot(nx, nz);
      const l = Math.hypot(1, slope);
      return v3(nx / h / l, slope / l, nz / h / l);
    };
    for (let k = 0; k < seg; k++) {
      const a0 = at(k, r0, c.y0), a1 = at(k + 1, r0, c.y0), b1 = at(k + 1, r1, c.y1), b0 = at(k, r1, c.y1);
      if (r1 > 1e-6) add([a0, a1, b1, b0], cx, cz, rm, rm * ez, [nrm(k), nrm(k + 1), nrm(k + 1), nrm(k)]);
      else add([a0, a1, b0], cx, cz, rm, rm * ez, [nrm(k), nrm(k + 1), nrm(k + 0.5)]);
    }
    if (r1 > 1e-6 && c.cap !== false) {
      const top: P3[] = [];
      for (let k = 0; k < seg; k++) top.push(at(k, r1, c.y1));
      addFan(top, v3(cx, c.y1, cz), true, add, cx, cz, rm, rm * ez);
    }
    if (part.bottom) {
      const bot: P3[] = [];
      for (let k = seg - 1; k >= 0; k--) bot.push(at(k, r0, c.y0));
      addFan(bot, v3(cx, c.y0, cz), false, add, cx, cz, rm, rm * ez);
    }
  } else if ('disc' in part) {
    const d = part.disc;
    const cx = d.x ?? 0, cz = d.z ?? 0, seg = Math.max(3, d.seg ?? 20), rz = d.rz ?? d.r;
    const ring: P3[] = [];
    for (let k = 0; k < seg; k++) {
      const a = ((k + 0.5) / seg) * Math.PI * 2;
      ring.push(v3(cx + Math.sin(a) * d.r, d.y, cz + Math.cos(a) * rz));
    }
    addFan(ring, v3(cx, d.y, cz), true, add, cx, cz, d.r, rz);
  } else if ('prism' in part) {
    const pr = part.prism;
    let pts = pr.pts.map(([x, z]) => v3(x, 0, z));
    // Counter-clockwise seen from above (+y): walls then face out.
    let area = 0;
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k]!, b = pts[(k + 1) % pts.length]!;
      area += a.z * b.x - a.x * b.z;
    }
    if (area < 0) pts = pts.reverse();
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, sx = 0, sz = 0;
    for (const q of pts) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z); sx += q.x; sz += q.z; }
    const cx = sx / pts.length, cz = sz / pts.length, hx = (x1 - x0) / 2, hz = (z1 - z0) / 2;
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k]!, b = pts[(k + 1) % pts.length]!;
      add([v3(a.x, pr.y0, a.z), v3(b.x, pr.y0, b.z), v3(b.x, pr.y1, b.z), v3(a.x, pr.y1, a.z)], cx, cz, hx, hz);
    }
    if (pr.cap !== false) addFan(pts.map((q) => v3(q.x, pr.y1, q.z)), v3(cx, pr.y1, cz), true, add, cx, cz, hx, hz);
  } else if ('lathe' in part || 'ring' in part || 'beam' in part) {
    // Stage 11e: the cells of the part's patches, as flat faces with smooth normals.
    const b = roundBounds(part);
    for (const pa of rawPatches(part)) {
      if (pa.tri) { add([...pa.tri], b.cx, b.cz, b.hx, b.hz, pa.triN ? [...pa.triN] : undefined); continue; }
      for (let j = 0; j + 1 < pa.rows; j++) {
        for (let i = 0; i + 1 < pa.cols; i++) {
          const c = [pa.at(i, j), pa.at(i + 1, j), pa.at(i + 1, j + 1), pa.at(i, j + 1)];
          const keep: number[] = [];
          for (let k = 0; k < 4; k++) if (!keep.some((m) => dist3(c[m]!.p, c[k]!.p) < 1e-6)) keep.push(k);
          if (keep.length < 3) continue;
          add(keep.map((k) => c[k]!.p), b.cx, b.cz, b.hx, b.hz, keep.map((k) => c[k]!.n));
        }
      }
    }
  } else if ('quad' in part) {
    const pts = part.quad.map(([x, y, z]) => v3(x, y, z));
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
    const hm = Math.max(1, (x1 - x0) / 2, (z1 - z0) / 2);
    add(pts, (x0 + x1) / 2, (z0 + z1) / 2, hm, hm);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Stage 11e: patches (smooth surfaces for subdividing and baking, tools/proxy6.mjs)

/**
 * A surface piece to subdivide: a grid of `rows` × `cols` control points
 * (u across, v up the profile) read through `at` at any (u, v) in between
 * (a lathe gives points on the true circle), or a triangle. Its borders
 * are outlines (relief fades to 0 there) except u's when `wrapU` (a whole
 * revolution, where the two ends meet).
 */
export interface Patch {
  part: number;
  rows: number;
  cols: number;
  at(u: number, v: number): { p: P3; n: P3 };
  wrapU?: boolean;
  /** A triangular patch: its corners and corner normals (rows, cols and at unused). */
  tri?: [P3, P3, P3];
  triN?: [P3, P3, P3];
  /** Draw both sides. */
  double?: boolean;
}

/** A lathe of this many sides or fewer is a polygon (flat facets), not a smoothed circle. */
export const LATHE_FACETED_MAX = 8;
/** A lathe profile corner sharper than this (degrees) is a crease: two surfaces with their own normals. */
export const LATHE_CREASE_DEG = 40;

function roundBounds(part: Part): { cx: number; cz: number; hx: number; hz: number } {
  if ('beam' in part) {
    const { a, b } = part.beam;
    return { cx: (a[0] + b[0]) / 2, cz: (a[2] + b[2]) / 2, hx: Math.max(1, Math.abs(b[0] - a[0]) / 2), hz: Math.max(1, Math.abs(b[2] - a[2]) / 2) };
  }
  const r = part as LathePart | RingPart;
  const prof = 'lathe' in r ? r.lathe : r.ring.outer;
  const rm = Math.max(1, ...prof.map((q) => Math.abs(q[0])));
  return { cx: r.x ?? 0, cz: r.z ?? 0, hx: rm, hz: rm * (r.sz ?? 1) };
}

/** Splits a profile into smooth runs at its creases (and drops repeated points). */
function profileRuns(prof: readonly (readonly [number, number])[]): [number, number][][] {
  const pts: [number, number][] = [];
  for (const q of prof) {
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) > 1e-6) pts.push([q[0], q[1]]);
  }
  const runs: [number, number][][] = [];
  let run: [number, number][] = [pts[0]!];
  const cosCrease = Math.cos((LATHE_CREASE_DEG * Math.PI) / 180);
  for (let i = 1; i < pts.length; i++) {
    run.push(pts[i]!);
    if (i + 1 < pts.length) {
      const a = pts[i - 1]!, b = pts[i]!, c = pts[i + 1]!;
      const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
      const cs = (ux * vx + uy * vy) / Math.max(1e-9, Math.hypot(ux, uy) * Math.hypot(vx, vy));
      if (cs < cosCrease) { runs.push(run); run = [pts[i]!]; }
    }
  }
  if (run.length >= 2) runs.push(run);
  return runs;
}

/** Profile normals (nr, ny) at each point of a smooth run: (dy, −dr) of the segments, averaged inside. */
function runNormals(run: readonly [number, number][]): [number, number][] {
  const seg = (i: number): [number, number] => {
    const a = run[i]!, b = run[i + 1]!;
    const dr = b[0] - a[0], dy = b[1] - a[1], l = Math.max(1e-9, Math.hypot(dr, dy));
    return [dy / l, -dr / l];
  };
  return run.map((_, i) => {
    const s0 = i > 0 ? seg(i - 1) : seg(0), s1 = i + 1 < run.length ? seg(i) : seg(run.length - 2);
    const x = s0[0] + s1[0], y = s0[1] + s1[1], l = Math.max(1e-9, Math.hypot(x, y));
    return [x / l, y / l];
  });
}

/** The patches of a lathe, ring or beam, before the part's own turn (`rot`). */
function rawPatches(part: Part): Omit<Patch, 'part'>[] {
  const out: Omit<Patch, 'part'>[] = [];
  if ('beam' in part) {
    const { a, b, w } = part.beam;
    const d = part.beam.d ?? w;
    const A = v3(a[0], a[1], a[2]), B = v3(b[0], b[1], b[2]);
    const ax = norm3(v3(B.x - A.x, B.y - A.y, B.z - A.z));
    // Across: horizontal and square to the beam (x for an upright one); deep: square to both.
    let s1 = v3(ax.z, 0, -ax.x);
    if (Math.hypot(s1.x, s1.z) < 1e-6) s1 = v3(1, 0, 0);
    s1 = norm3(s1);
    const s2 = norm3(v3(ax.y * s1.z - ax.z * s1.y, ax.z * s1.x - ax.x * s1.z, ax.x * s1.y - ax.y * s1.x));
    const c = (P: P3, i: number, j: number) => v3(P.x + s1.x * i * w / 2 + s2.x * j * d / 2, P.y + s1.y * i * w / 2 + s2.y * j * d / 2, P.z + s1.z * i * w / 2 + s2.z * j * d / 2);
    const corners: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const quad = (q: P3[]) => {
      const n = polygonNormal(q);
      out.push({ rows: 2, cols: 2, at: (u, v) => ({ p: lerp3(lerp3(q[0]!, q[1]!, u), lerp3(q[3]!, q[2]!, u), v), n }) });
    };
    for (let k = 0; k < 4; k++) {
      const [i0, j0] = corners[k]!, [i1, j1] = corners[(k + 1) % 4]!;
      let q = [c(A, i0, j0), c(A, i1, j1), c(B, i1, j1), c(B, i0, j0)];
      const n = polygonNormal(q);
      const mid = v3((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
      const fc = v3((q[0]!.x + q[2]!.x) / 2, (q[0]!.y + q[2]!.y) / 2, (q[0]!.z + q[2]!.z) / 2);
      if ((fc.x - mid.x) * n.x + (fc.y - mid.y) * n.y + (fc.z - mid.z) * n.z < 0) q = q.reverse();
      quad(q);
    }
    const ends = (P: P3, sign: number) => {
      let q = corners.map(([i, j]) => c(P, i, j));
      const n = polygonNormal(q);
      if ((n.x * ax.x + n.y * ax.y + n.z * ax.z) * sign < 0) q = q.reverse();
      if (polygonNormal(q).y < -FLAT_TOP_Y && !part.bottom) return;
      quad(q);
    };
    ends(B, 1);
    ends(A, -1);
    return out;
  }
  const r = part as LathePart | RingPart;
  const prof = 'lathe' in r ? r.lathe : [...r.ring.outer, ...[...r.ring.inner].reverse()];
  const seg = Math.max(3, r.segments ?? 24);
  const cx = r.x ?? 0, cz = r.z ?? 0, sz = r.sz ?? 1;
  const full = !r.arc;
  const a0 = full ? (0.5 / seg) * 360 : r.arc![0], a1 = full ? a0 + 360 : r.arc![1];
  const ang = (u: number) => ((a0 + ((a1 - a0) * u) / seg) * Math.PI) / 180;
  const point = (a: number, rr: number, y: number) => v3(cx + Math.sin(a) * rr, y, cz + Math.cos(a) * rr * sz);
  const normal = (a: number, nr: number, ny: number) => {
    const hx = Math.sin(a) * sz, hz = Math.cos(a), hl = Math.max(1e-9, Math.hypot(hx, hz));
    return norm3(v3((hx / hl) * nr, ny, (hz / hl) * nr));
  };
  const faceted = seg <= LATHE_FACETED_MAX;
  for (const run of profileRuns(prof)) {
    const nrm = runNormals(run);
    const along = (v: number) => {
      const i = Math.min(run.length - 2, Math.max(0, Math.floor(v))), t = v - i;
      return {
        rr: run[i]![0] + (run[i + 1]![0] - run[i]![0]) * t, y: run[i]![1] + (run[i + 1]![1] - run[i]![1]) * t,
        nr: nrm[i]![0] + (nrm[i + 1]![0] - nrm[i]![0]) * t, ny: nrm[i]![1] + (nrm[i + 1]![1] - nrm[i]![1]) * t,
      };
    };
    if (faceted) {
      // A few sides (a square railing): flat facets, each its own patch, corners on the polygon.
      for (let j = 0; j < seg; j++) {
        out.push({
          rows: run.length, cols: 2, double: !!part.double,
          at: (u, v) => {
            const q = along(v);
            const p0 = point(ang(j), q.rr, q.y), p1 = point(ang(j + 1), q.rr, q.y);
            return { p: lerp3(p0, p1, u), n: normal(ang(j + 0.5), q.nr, q.ny) };
          },
        });
      }
      continue;
    }
    out.push({
      rows: run.length, cols: seg + 1, wrapU: full, double: !!part.double,
      at: (u, v) => {
        const a = ang(u);
        const i = Math.min(run.length - 2, Math.max(0, Math.floor(v))), t = v - i;
        const rr = run[i]![0] + (run[i + 1]![0] - run[i]![0]) * t, y = run[i]![1] + (run[i + 1]![1] - run[i]![1]) * t;
        const nr = nrm[i]![0] + (nrm[i + 1]![0] - nrm[i]![0]) * t, ny = nrm[i]![1] + (nrm[i + 1]![1] - nrm[i]![1]) * t;
        return { p: point(a, rr, y), n: normal(a, nr, ny) };
      },
    });
  }
  // A ring cut short (a horseshoe): close its two ends.
  if (!full && 'ring' in r) {
    let mr = 0, my = 0;
    for (const q of prof) { mr += q[0]; my += q[1]; }
    mr /= prof.length; my /= prof.length;
    for (const [u, sign] of [[0, -1], [seg, 1]] as const) {
      const a = ang(u);
      const n = norm3(v3(Math.cos(a) * sign, 0, -Math.sin(a) * sz * sign));
      const c = point(a, mr, my);
      for (let k = 0; k < prof.length; k++) {
        const p = point(a, prof[k]![0], prof[k]![1]), q = point(a, prof[(k + 1) % prof.length]![0], prof[(k + 1) % prof.length]![1]);
        let tri: [P3, P3, P3] = [c, p, q];
        const tn = polygonNormal(tri);
        if (tn.x * n.x + tn.y * n.y + tn.z * n.z < 0) tri = [c, q, p];
        if (triArea2(tri[0], tri[1], tri[2]) > 1e-6) out.push({ rows: 0, cols: 0, at: () => ({ p: c, n }), tri, triN: [n, n, n] });
      }
    }
  }
  return out;
}

/** A face (from partFaces) as a patch. */
function facePatch(f: Face, dbl: boolean): Patch {
  const n = f.n;
  if (f.pts.length === 3) {
    const vn = f.vn ?? [n, n, n];
    return { part: f.part, rows: 0, cols: 0, at: () => ({ p: f.pts[0]!, n }), tri: [f.pts[0]!, f.pts[1]!, f.pts[2]!], triN: [vn[0]!, vn[1]!, vn[2]!], double: dbl };
  }
  const [a, b, c, d] = f.pts as [P3, P3, P3, P3];
  const vn = f.vn;
  return {
    part: f.part, rows: 2, cols: 2, double: dbl,
    at: (u, v) => ({
      p: lerp3(lerp3(a, b, u), lerp3(d, c, u), v),
      n: vn ? norm3(lerp3(lerp3(vn[0]!, vn[1]!, u), lerp3(vn[3]!, vn[2]!, u), v)) : n,
    }),
  };
}

/**
 * Stage 11e: the surface patches of one part. Lathes and rings give one
 * smooth patch per run of their profile (on the true circle); beams and the
 * 11c parts give one patch per face (both sides of a `double` part are
 * already faces there).
 */
export function partPatches(part: Part, index: number): Patch[] {
  if (!('lathe' in part || 'ring' in part)) return partFaces(part, index).map((f) => facePatch(f, false));
  const rot = ((part.rot ?? 0) * Math.PI) / 180;
  const b = roundBounds(part);
  const c = Math.cos(rot), sn = Math.sin(rot);
  const turnP = (q: P3) => (rot ? v3(b.cx + (q.x - b.cx) * c + (q.z - b.cz) * sn, q.y, b.cz - (q.x - b.cx) * sn + (q.z - b.cz) * c) : q);
  const turnN = (q: P3) => (rot ? v3(q.x * c + q.z * sn, q.y, -q.x * sn + q.z * c) : q);
  return rawPatches(part).map((pa) => ({
    ...pa, part: index,
    at: (u: number, v: number) => { const r = pa.at(u, v); return { p: turnP(r.p), n: turnN(r.n) }; },
    tri: pa.tri ? (pa.tri.map(turnP) as [P3, P3, P3]) : undefined,
    triN: pa.triN ? (pa.triN.map(turnN) as [P3, P3, P3]) : undefined,
  }));
}

export function proxyPatches(p: ProxyFile): Patch[] {
  return p.parts.flatMap((part, k) => partPatches(part, k));
}

/** A flat ring as a fan of triangles about `c`, facing up (or down). */
function addFan(
  ring: P3[], c: P3, up: boolean, add: (pts: P3[], cx: number, cz: number, hx: number, hz: number) => void,
  cx: number, cz: number, r: number, rz: number,
): void {
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k]!, b = ring[(k + 1) % ring.length]!;
    const tri = [c, a, b];
    add((polygonNormal(tri).y >= 0) === up ? tri : [c, b, a], cx, cz, r, rz);
  }
}

export function proxyFaces(p: ProxyFile): Face[] {
  return p.parts.flatMap((part, k) => partFaces(part, k));
}

// ---------------------------------------------------------------------------
// Which picture each face takes

/** How a face is textured: which picture, and the horizontal map about its part's middle applied before projecting. */
export interface FaceProjection {
  /** 0: the front picture, 1: the back picture (through the back camera). */
  pic: 0 | 1;
  /** Row-major 2 x 2 map of (x, z) about (cx, cz): x' = a·dx + b·dz, z' = c·dx + d·dz. */
  m: readonly [number, number, number, number];
  cx: number;
  cz: number;
  cls: FaceClass;
  /**
   * A flat top on a building with a back picture: it carries both pictures'
   * UVs (front in uv, back in uv2) and the shader takes whichever side the
   * camera is on, so a roof reads right from the front and from the back.
   */
  dual?: boolean;
}

const IDENT = [1, 0, 0, 1] as const;

/**
 * `painted`: every face straight from the front picture (exact from the
 * painted view; sides and back streak). `turned`: each face picks its
 * picture by the way it faces (Fixed mode, and Follow with a back picture).
 */
export type UvMode = 'painted' | 'turned' | 'back';

/** The turn by `beta` degrees, as a map about the face's part's middle. */
function turnMap(f: Face, beta: number): [number, number, number, number] {
  const b = (beta * Math.PI) / 180, cb = Math.round(Math.cos(b) * 1e9) / 1e9, sb = Math.round(Math.sin(b) * 1e9) / 1e9;
  const hx = Math.max(1e-6, f.hx), hz = Math.max(1e-6, f.hz);
  // D·R·D⁻¹ with D = diag(hx, hz): the part's footprint rectangle turned onto itself.
  const m: [number, number, number, number] = [cb, (sb * hx) / hz, (-sb * hz) / hx, cb];
  if (!f.rot) return m;
  // A turned part: in its own frame (R(rot)·M·R(−rot)).
  const c = Math.cos(f.rot), s = Math.sin(f.rot);
  const R = [c, s, -s, c], Ri = [c, -s, s, c];
  return mul2(mul2(R, m), Ri);
}

function mul2(a: readonly number[], b: readonly number[]): [number, number, number, number] {
  return [a[0]! * b[0]! + a[1]! * b[2]!, a[0]! * b[1]! + a[1]! * b[3]!, a[2]! * b[0]! + a[3]! * b[2]!, a[2]! * b[1]! + a[3]! * b[3]!];
}

/**
 * How much a face must look toward a painted camera (n · view) to take that
 * picture straight; flatter to both (upright side walls) it borrows a turned one.
 */
export const FACE_SEEN = 0.005;

export function pickProjection(f: Face, mode: UvMode, hasBack: boolean, angleDeg = DEFAULT_VIEW_ANGLE_DEG): FaceProjection {
  const cls = classify(f.n);
  const base = { cx: f.cx, cz: f.cz, cls };
  const useBack = hasBack && !f.frontOnly;
  // Straight from the back picture (the back camera's exact view); parts it doesn't show, turned from the front.
  if (mode === 'back') return useBack ? { pic: 1, m: IDENT, ...base } : { pic: 0, m: turnMap(f, 180), ...base };
  if (mode === 'painted' || cls === 'under') return { pic: 0, m: IDENT, ...base };
  if (f.tex === 'front') return { pic: 0, m: IDENT, ...base };
  if (f.tex === 'back' && hasBack) return { pic: 1, m: IDENT, ...base };
  if (cls === 'top') return { pic: 0, m: IDENT, ...base, dual: useBack };
  // What each painted camera saw of the face: the front picture where only
  // the front camera saw it, the back picture where only the back camera
  // did, both (by the side the camera is on, like a flat top) where both
  // saw it (roof slopes), so each painted view is exact; upright sides
  // neither saw borrow a picture turned to face them.
  const t = (angleDeg * Math.PI) / 180;
  const vf = f.n.y * Math.sin(t) + f.n.z * Math.cos(t);
  const vb = f.n.y * Math.sin(t) - f.n.z * Math.cos(t);
  if (vf > FACE_SEEN && vb > FACE_SEEN) return { pic: 0, m: IDENT, ...base, dual: useBack };
  if (vf > FACE_SEEN) return { pic: 0, m: IDENT, ...base };
  if (vb > FACE_SEEN) return useBack ? { pic: 1, m: IDENT, ...base } : { pic: 0, m: turnMap(f, 180), ...base };
  const target = useBack ? 180 : 0;
  const beta = target - CLASS_DEG[cls]!;
  return { pic: useBack ? 1 : 0, m: turnMap(f, beta), ...base };
}

/** A point moved by a face's map (about its part's middle). */
export function mapPoint(p: P3, fp: FaceProjection): P3 {
  const dx = p.x - fp.cx, dz = p.z - fp.cz;
  const [a, b, c, d] = fp.m;
  return { x: fp.cx + a * dx + b * dz, y: p.y, z: fp.cz + c * dx + d * dz };
}

/** The pictures' raw blocks for projecting: the front, and the back if there is one. */
export interface Pictures {
  front: RawBlock;
  back?: RawBlock;
}

export function faceUv(p: P3, fp: FaceProjection, pics: Pictures, backRawAt?: [number, number]): [number, number] {
  if (fp.pic === 1 && pics.back && backRawAt) return rawToUv(backRawAt[0], backRawAt[1], pics.back);
  const q = mapPoint(p, fp);
  if (fp.pic === 1 && pics.back) return projectUv(q.x, q.y, q.z, pics.back, true);
  return projectUv(q.x, q.y, q.z, pics.front, false);
}

/** The direction (unit, proxy space) along which a face's texture position doesn't change. */
export function faceViewDir(fp: FaceProjection, pics: Pictures): P3 {
  const raw = fp.pic === 1 && pics.back ? pics.back : pics.front;
  const d = viewDirection(raw.angleDeg ?? DEFAULT_VIEW_ANGLE_DEG, fp.pic === 1);
  // Undo the face's map: v = (M⁻¹ d.xz, d.y).
  const [a, b, c, e] = fp.m;
  const det = a * e - b * c;
  const vx = (e * d.x - b * d.z) / det, vz = (-c * d.x + a * d.z) / det;
  const l = Math.hypot(vx, d.y, vz);
  return { x: vx / l, y: d.y / l, z: vz / l };
}

// ---------------------------------------------------------------------------
// Geometry (plain arrays; geometry.ts makes the three.js BufferGeometry)

export interface ReliefSampler {
  /** Signed relief, about −1..1, of a picture (0 front, 1 back) at a processed-frame UV. */
  (pic: 0 | 1, u: number, v: number): number;
}

export interface BuildOptions {
  mode: UvMode;
  hasBack: boolean;
  /** Relief on the shapes: amplitude in raw pixels (0 off), and the sampler. */
  relief?: { amplitude: number; sample: ReliefSampler };
}

/** Relief grid: raw pixels per cell (sides are clamped to RELIEF_MIN_CELLS..RELIEF_MAX_CELLS). */
export const RELIEF_CELL_PX = 24;
export const RELIEF_MIN_CELLS = 6;
export const RELIEF_MAX_CELLS = 24;
/** Relief fades to 0 over this many raw pixels from a face's edges (at most 30% of the face). */
export const RELIEF_FADE_PX = 40;

export interface ProxyArrays {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  /** The back picture's UV of a dual (flat top) vertex; else the same as uv. */
  uv2: Float32Array;
  /** 0 front picture, 1 back picture, 2 dual (front uv or back uv2 by the camera's side). */
  tex: Float32Array;
  index: Uint32Array;
  /** Per-vertex: undisplaced position (for tests: relief moves only along the view). */
  base: Float32Array;
  /** Per-vertex: 1 if the vertex is on its face's edge. */
  edge: Uint8Array;
  /** Per-vertex: the face it belongs to. */
  face: Uint32Array;
  /** Local bounds: min x, y, z, max x, y, z. */
  bounds: [number, number, number, number, number, number];
}

const lerp3 = (a: P3, b: P3, t: number): P3 => v3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
const dist3 = (a: P3, b: P3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Builds the arrays for a proxy: each face subdivided (with relief), textured by pickProjection. */
export function buildProxyArrays(faces: readonly Face[], pics: Pictures, o: BuildOptions): ProxyArrays {
  const pos: number[] = [], nor: number[] = [], uvs: number[] = [], uv2s: number[] = [], tex: number[] = [], idx: number[] = [];
  const base: number[] = [], edge: number[] = [], faceOf: number[] = [];
  const amp = o.relief?.amplitude ?? 0;
  const hasBack = o.hasBack && !!pics.back;
  faces.forEach((f, fi) => {
    const fp = pickProjection(f, o.mode, hasBack, pics.front.angleDeg);
    const dir = faceViewDir(fp, pics);
    const first = pos.length / 3;
    // Pinned back UVs don't follow the projection: no relief on them.
    const pinned = !!f.backRaw && hasBack && (fp.pic === 1 || !!fp.dual);
    const backFp: FaceProjection = { ...fp, pic: 1, m: IDENT };
    const pushV = (p: P3, n: P3, onEdge: boolean, fade: number, br?: [number, number]) => {
      const [u, v] = faceUv(p, fp, pics, br);
      const [u2, v2] = fp.dual ? faceUv(p, backFp, pics, br) : [u, v];
      let q = p;
      if (amp > 0 && fade > 0 && !pinned && !fp.dual) {
        const r = o.relief!.sample(fp.pic, u, v);
        const d = r * amp * fade;
        q = v3(p.x + dir.x * d, p.y + dir.y * d, p.z + dir.z * d);
      }
      pos.push(q.x, q.y, q.z);
      nor.push(n.x, n.y, n.z);
      uvs.push(u, v);
      uv2s.push(u2, v2);
      tex.push(fp.dual ? 2 : fp.pic);
      base.push(p.x, p.y, p.z);
      edge.push(onEdge ? 1 : 0);
      faceOf.push(fi);
    };
    if (f.pts.length === 4) {
      const [a, b, c, d] = f.pts as [P3, P3, P3, P3];
      const lu = Math.max(dist3(a, b), dist3(d, c)), lv = Math.max(dist3(a, d), dist3(b, c));
      const cells = (l: number) => (amp > 0 ? Math.min(RELIEF_MAX_CELLS, Math.max(f.subdiv ?? RELIEF_MIN_CELLS, Math.round(l / RELIEF_CELL_PX))) : 1);
      const nu = f.subdiv && amp > 0 ? f.subdiv : cells(lu), nv = f.subdiv && amp > 0 ? f.subdiv : cells(lv);
      const fade = Math.max(1e-6, Math.min(RELIEF_FADE_PX, 0.3 * Math.min(lu, lv)));
      for (let j = 0; j <= nv; j++) {
        for (let i = 0; i <= nu; i++) {
          const s = i / nu, t = j / nv;
          const p = lerp3(lerp3(a, b, s), lerp3(d, c, s), t);
          const dEdge = Math.min(s * lu, (1 - s) * lu, t * lv, (1 - t) * lv);
          const n = f.vn ? norm3(lerp3(lerp3(f.vn[0]!, f.vn[1]!, s), lerp3(f.vn[3]!, f.vn[2]!, s), t)) : f.n;
          const R = f.backRaw;
          const br: [number, number] | undefined = R ? [
            (R[0]![0] * (1 - s) + R[1]![0] * s) * (1 - t) + (R[3]![0] * (1 - s) + R[2]![0] * s) * t,
            (R[0]![1] * (1 - s) + R[1]![1] * s) * (1 - t) + (R[3]![1] * (1 - s) + R[2]![1] * s) * t] : undefined;
          pushV(p, n, i === 0 || j === 0 || i === nu || j === nv, smooth(0, fade, dEdge), br);
        }
      }
      for (let j = 0; j < nv; j++) {
        for (let i = 0; i < nu; i++) {
          const k = first + j * (nu + 1) + i;
          idx.push(k, k + 1, k + nu + 2, k, k + nu + 2, k + nu + 1);
        }
      }
      if (amp > 0 && !f.vn) gridNormals(pos, nor, first, nu, nv, f.n);
    } else {
      const [a, b, c] = f.pts as [P3, P3, P3];
      const lm = Math.max(dist3(a, b), dist3(b, c), dist3(c, a));
      const n = amp > 0 ? Math.min(RELIEF_MAX_CELLS, Math.max(f.subdiv ?? RELIEF_MIN_CELLS, Math.round(lm / RELIEF_CELL_PX))) : 1;
      // Altitudes, for the distance to each edge.
      const area2 = triArea2(a, b, c);
      const ha = area2 / Math.max(1e-6, dist3(b, c)), hb = area2 / Math.max(1e-6, dist3(c, a)), hc = area2 / Math.max(1e-6, dist3(a, b));
      const fade = Math.max(1e-6, Math.min(RELIEF_FADE_PX, 0.3 * Math.min(ha, hb, hc)));
      const rowStart: number[] = [];
      for (let j = 0; j <= n; j++) {
        rowStart.push(pos.length / 3);
        for (let i = 0; i <= n - j; i++) {
          const wb = i / n, wc = j / n, wa = 1 - wb - wc;
          const p = v3(a.x * wa + b.x * wb + c.x * wc, a.y * wa + b.y * wb + c.y * wc, a.z * wa + b.z * wb + c.z * wc);
          const dEdge = Math.min(wa * ha, wb * hb, wc * hc);
          const nn = f.vn ? norm3(v3(
            f.vn[0]!.x * wa + f.vn[1]!.x * wb + f.vn[2]!.x * wc,
            f.vn[0]!.y * wa + f.vn[1]!.y * wb + f.vn[2]!.y * wc,
            f.vn[0]!.z * wa + f.vn[1]!.z * wb + f.vn[2]!.z * wc)) : f.n;
          const R = f.backRaw;
          const br: [number, number] | undefined = R ? [
            R[0]![0] * wa + R[1]![0] * wb + R[2]![0] * wc, R[0]![1] * wa + R[1]![1] * wb + R[2]![1] * wc] : undefined;
          pushV(p, nn, i === 0 || j === 0 || i + j === n, smooth(0, fade, dEdge), br);
        }
      }
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n - j; i++) {
          const k = rowStart[j]! + i, up = rowStart[j + 1]! + i;
          idx.push(k, k + 1, up);
          if (i < n - j - 1) idx.push(k + 1, up + 1, up);
        }
      }
    }
  });
  const bounds: [number, number, number, number, number, number] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let k = 0; k < pos.length; k += 3) {
    for (let a = 0; a < 3; a++) {
      bounds[a] = Math.min(bounds[a]!, pos[k + a]!);
      bounds[a + 3] = Math.max(bounds[a + 3]!, pos[k + a]!);
    }
  }
  return {
    position: new Float32Array(pos), normal: new Float32Array(nor), uv: new Float32Array(uvs), uv2: new Float32Array(uv2s), tex: new Float32Array(tex),
    index: new Uint32Array(idx), base: new Float32Array(base), edge: new Uint8Array(edge), face: new Uint32Array(faceOf), bounds,
  };
}

function norm3(p: P3): P3 {
  const l = Math.hypot(p.x, p.y, p.z);
  return l > 1e-9 ? v3(p.x / l, p.y / l, p.z / l) : v3(0, 1, 0);
}

function triArea2(a: P3, b: P3, c: P3): number {
  const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}

/** Normals of a displaced grid from its neighbours (relief catches the light), kept on the face's side. */
function gridNormals(pos: number[], nor: number[], first: number, nu: number, nv: number, fn: P3): void {
  const P = (i: number, j: number) => {
    const k = (first + Math.min(nv, Math.max(0, j)) * (nu + 1) + Math.min(nu, Math.max(0, i))) * 3;
    return v3(pos[k]!, pos[k + 1]!, pos[k + 2]!);
  };
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const du = P(i + 1, j), dl = P(i - 1, j), dt = P(i, j + 1), db = P(i, j - 1);
      const ax = du.x - dl.x, ay = du.y - dl.y, az = du.z - dl.z;
      const bx = dt.x - db.x, by = dt.y - db.y, bz = dt.z - db.z;
      let n = norm3(v3(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx));
      if (n.x * fn.x + n.y * fn.y + n.z * fn.z < 0) n = v3(-n.x, -n.y, -n.z);
      // Keep most of the face's own normal: the relief only shades a little.
      n = norm3(v3(fn.x * 0.5 + n.x * 0.5, fn.y * 0.5 + n.y * 0.5, fn.z * 0.5 + n.z * 0.5));
      const k = (first + j * (nu + 1) + i) * 3;
      nor[k] = n.x; nor[k + 1] = n.y; nor[k + 2] = n.z;
    }
  }
}

// ---------------------------------------------------------------------------
// Picking a point on the shape

/**
 * Where the ray from the painted viewer through a picture point first meets
 * the proxy (raw pixel rawX, rawRow of the front picture): a point on the
 * shape, in proxy space. Misses fall back to the plane through the middle
 * (z = 0). Used to put effects (smoke holes, torches, fire) on the shape.
 */
export function pointOnShape(faces: readonly Face[], raw: RawBlock, rawX: number, rawRow: number): P3 {
  const t = (raw.angleDeg * Math.PI) / 180;
  const su = raw.anchorRow - rawRow;
  const x = rawX - raw.anchorX;
  const d = viewDirection(raw.angleDeg);
  // The point on the view line closest to the origin, then far out toward the viewer.
  const p0 = v3(x, su * Math.cos(t), -su * Math.sin(t));
  const o = v3(p0.x + d.x * 1e5, p0.y + d.y * 1e5, p0.z + d.z * 1e5);
  const dir = v3(-d.x, -d.y, -d.z);
  let best = Infinity;
  for (const f of faces) {
    for (let k = 1; k + 1 < f.pts.length; k++) {
      const hit = rayTri(o, dir, f.pts[0]!, f.pts[k]!, f.pts[k + 1]!);
      if (hit !== null && hit < best) best = hit;
    }
  }
  if (best === Infinity) return v3(x, su / Math.cos(t), 0);
  return v3(o.x + dir.x * best, o.y + dir.y * best, o.z + dir.z * best);
}

function rayTri(o: P3, d: P3, a: P3, b: P3, c: P3): number | null {
  const e1x = b.x - a.x, e1y = b.y - a.y, e1z = b.z - a.z;
  const e2x = c.x - a.x, e2y = c.y - a.y, e2z = c.z - a.z;
  const px = d.y * e2z - d.z * e2y, py = d.z * e2x - d.x * e2z, pz = d.x * e2y - d.y * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  const tx = o.x - a.x, ty = o.y - a.y, tz = o.z - a.z;
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < 0 || u > 1) return null;
  const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
  const v = (d.x * qx + d.y * qy + d.z * qz) * inv;
  if (v < 0 || u + v > 1) return null;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return t > 0 ? t : null;
}
