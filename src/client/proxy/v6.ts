// Stage 11e (C): the v6 four-view buildings' file formats and the painted
// cameras, on the CPU. Nothing here touches the DOM or three.js, so the
// tests run it in Node and the shader (material6.ts) mirrors it exactly.
//
// The formats are the stage 11e contract's (docs/notes/stage-11e-contract.md):
//   section 1, the four view cameras;
//   section 2, A's `public/assets/buildings6/<id>.json` (crops and atlas
//     rects are end-exclusive, see docs/notes/stage-11e-art.md);
//   section 3, B's `public/assets/proxies/<id>.json` with version 6;
//   section 4, B's baked mesh `public/assets/proxies/<id>.v6.<lod>.bin`.

/** View order everywhere: 0 front, 1 right (front-right corner), 2 back, 3 left (front-left corner). */
export const VIEW_NAMES = ['front', 'right', 'back', 'left'] as const;

/** One painted view camera (contract sections 1 and 3). */
export interface ViewCam {
  name?: string;
  /** Degrees; positive = the camera moved round towards +x. */
  azimuthDeg: number;
  /** Degrees looking down. */
  pitchDeg: number;
  /** Sheet px per proxy unit. */
  scale: number;
  /** The proxy origin in this view, sheet px [x, row]. */
  anchor: [number, number];
  groundRow?: number;
  crop?: [number, number, number, number];
}

/** A's per-building art file (contract section 2). */
export interface Building6 {
  id: string;
  sheet: { file: string; w: number; h: number };
  atlas: { w: number; h: number; pad?: number };
  views: { name: string; crop: [number, number, number, number]; atlasRect: [number, number, number, number]; groundRow: number; anchorGuess: [number, number] }[];
  textures: { colour: string; relief: string; bump: string; glow: string; cloth: string; depth?: string };
  cloth: { view: number; rect: [number, number, number, number]; top: number; what?: string }[];
  lights: { view: number; x: number; row: number; colour: 'warm' | 'cyan'; kind: string }[];
  flat: string;
  flatInfo?: { w: number; h: number; rawPerPx: number; sheetCrop: [number, number, number, number] };
  reliefScale?: number;
}

/** A card: an upright quad that turns about its up axis to face the camera (contract section 3). */
export interface Card6 {
  name: string;
  /** Proxy space; the quad's bottom middle (B's notes). */
  pos: [number, number, number];
  /** Proxy units. */
  w: number;
  h: number;
  /** Per view, the card's picture in the atlas (atlas px, end-exclusive). */
  views: { rect: [number, number, number, number]; sheet?: [number, number, number, number]; skyline?: number[] }[];
  /** Optional: sways in the wind (feathers, pennants); 0..1. */
  sway?: number;
}

export type FootprintShape = 'round' | 'rect' | 'u' | 'long';

/** B's v6 proxy file (contract section 3); parts are only read for their names. */
export interface Proxy6 {
  id: string;
  version: 6;
  views: ViewCam[];
  parts: { name?: string }[];
  cards?: Card6[];
  anchors?: {
    stand?: [number, number, number];
    slipEnd?: [number, number, number];
    door?: [number, number, number];
    balloon?: { rect: [number, number, number, number][]; parts?: number[] };
    smoke?: [number, number, number][];
    fires?: [number, number, number][];
    pools?: [number, number, number, ('warm' | 'cyan')?][];
  };
  footprint?: { shape: FootprintShape; r?: number; w?: number; d?: number };
  flipFacing?: boolean;
  /** B's extras; the Spirit Circle's `prayerRing.stepsPerUnit` sets its scale. */
  extra?: { prayerRing?: { stepsPerUnit?: number } };
}

/** Floats per vertex in the baked mesh (contract section 4). */
export const BIN_STRIDE = 12;

/** The baked mesh, read from its bin. */
export interface Mesh6 {
  vertexCount: number;
  /** BIN_STRIDE floats per vertex: px py pz nx ny nz viewA viewB weightB edge part isCard. */
  data: Float32Array;
  index: Uint32Array;
}

export function parseMesh6(buf: ArrayBuffer): Mesh6 {
  const dv = new DataView(buf);
  const vertexCount = dv.getUint32(0, true), indexCount = dv.getUint32(4, true);
  const need = 8 + vertexCount * BIN_STRIDE * 4 + indexCount * 4;
  if (buf.byteLength < need) throw new Error(`mesh bin too short: ${buf.byteLength} < ${need}`);
  // Copies, so the arrays are aligned whatever the buffer.
  const data = new Float32Array(vertexCount * BIN_STRIDE);
  for (let i = 0; i < data.length; i++) data[i] = dv.getFloat32(8 + i * 4, true);
  const index = new Uint32Array(indexCount);
  const io = 8 + vertexCount * BIN_STRIDE * 4;
  for (let i = 0; i < indexCount; i++) index[i] = dv.getUint32(io + i * 4, true);
  return { vertexCount, data, index };
}

/** The inverse of parseMesh6 (the stand-in bake and the tests). */
export function writeMesh6(m: { data: Float32Array | number[]; index: Uint32Array | number[] }): ArrayBuffer {
  const vc = m.data.length / BIN_STRIDE;
  const buf = new ArrayBuffer(8 + m.data.length * 4 + m.index.length * 4);
  const dv = new DataView(buf);
  dv.setUint32(0, vc, true);
  dv.setUint32(4, m.index.length, true);
  for (let i = 0; i < m.data.length; i++) dv.setFloat32(8 + i * 4, m.data[i]!, true);
  const io = 8 + m.data.length * 4;
  for (let i = 0; i < m.index.length; i++) dv.setUint32(io + i * 4, m.index[i]!, true);
  return buf;
}

export function validateProxy6(p: unknown): string[] {
  const f = p as Proxy6;
  const errs: string[] = [];
  if (!f || typeof f !== 'object') return ['not an object'];
  if (f.version !== 6) errs.push(`version ${String(f.version)}, not 6`);
  if (!Array.isArray(f.views) || f.views.length !== 4) errs.push('needs four views');
  else f.views.forEach((v, k) => {
    const ok = [v.azimuthDeg, v.pitchDeg, v.scale, v.anchor?.[0], v.anchor?.[1]].every((x) => typeof x === 'number' && Number.isFinite(x));
    if (!ok) errs.push(`view ${k}: needs azimuthDeg, pitchDeg, scale, anchor`);
  });
  for (const c of f.cards ?? []) if (!c.views || c.views.length !== 4) errs.push(`card ${c.name}: needs four view rects`);
  return errs;
}

/**
 * Contract section 1: a proxy point's sheet position in view `v`.
 *   x' = x·cos φ − z·sin φ;  z' = x·sin φ + z·cos φ
 *   screenUp = y·cos θ − z'·sin θ
 *   sheetX = ax + s·x';  sheetRow = arow − s·screenUp
 */
export function projectView(v: ViewCam, x: number, y: number, z: number): [number, number] {
  const p = (v.azimuthDeg * Math.PI) / 180, t = (v.pitchDeg * Math.PI) / 180;
  const xr = x * Math.cos(p) - z * Math.sin(p);
  const zr = x * Math.sin(p) + z * Math.cos(p);
  const up = y * Math.cos(t) - zr * Math.sin(t);
  return [v.anchor[0] + v.scale * xr, v.anchor[1] - v.scale * up];
}

/** Whether view `v`'s camera faces a normal (z'·cos θ + y·sin θ > 0; no occlusion test). */
export function viewFaces(v: ViewCam, nx: number, ny: number, nz: number): number {
  const p = (v.azimuthDeg * Math.PI) / 180, t = (v.pitchDeg * Math.PI) / 180;
  const zr = nx * Math.sin(p) + nz * Math.cos(p);
  return zr * Math.cos(t) + ny * Math.sin(t);
}

/** The direction (proxy space, unit) towards view `v`'s camera. */
export function viewDir(v: ViewCam): [number, number, number] {
  const p = (v.azimuthDeg * Math.PI) / 180, t = (v.pitchDeg * Math.PI) / 180;
  return [Math.sin(p) * Math.cos(t), Math.sin(t), Math.cos(p) * Math.cos(t)];
}

/** Sheet px to atlas px for a view (contract section 2; end-exclusive rects). */
export function sheetToAtlas(b: Building6, view: number, sx: number, srow: number): [number, number] {
  const vw = b.views[view]!;
  return [vw.atlasRect[0] + (sx - vw.crop[0]), vw.atlasRect[1] + (srow - vw.crop[1])];
}

/**
 * Per view, the affine map from proxy space straight to atlas UV (top-down,
 * u = ax / atlas.w, v = ay / atlas.h): u = dot(U, (x, y, z, 1)), v = dot(V, ...).
 * The shader takes these as uniforms, so it projects exactly as projectView.
 */
export function viewUvRows(b: Building6, cam: ViewCam, view: number): { U: [number, number, number, number]; V: [number, number, number, number] } {
  const vw = b.views[view]!;
  const p = (cam.azimuthDeg * Math.PI) / 180, t = (cam.pitchDeg * Math.PI) / 180;
  const s = cam.scale, cp = Math.cos(p), sp = Math.sin(p), ct = Math.cos(t), st = Math.sin(t);
  const ox = vw.atlasRect[0] - vw.crop[0], oy = vw.atlasRect[1] - vw.crop[1];
  const W = b.atlas.w, H = b.atlas.h;
  // sheetX = ax + s(x cp − z sp)
  const U: [number, number, number, number] = [(s * cp) / W, 0, (-s * sp) / W, (cam.anchor[0] + ox) / W];
  // sheetRow = arow − s(y ct − (x sp + z cp) st)
  const V: [number, number, number, number] = [(s * sp * st) / H, (-s * ct) / H, (s * cp * st) / H, (cam.anchor[1] + oy) / H];
  return { U, V };
}

export function uvOf(rows: { U: readonly number[]; V: readonly number[] }, x: number, y: number, z: number): [number, number] {
  const { U, V } = rows;
  return [U[0]! * x + U[1]! * y + U[2]! * z + U[3]!, V[0]! * x + V[1]! * y + V[2]! * z + V[3]!];
}

/** Signed angle a → b in degrees, in (−180, 180]. */
export function angleDiff(a: number, b: number): number {
  let d = (b - a) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

/** Cards: the cross-fade width between two views (degrees). */
export const CARD_FADE_DEG = 15;

/**
 * Which views a card shows for a camera at azimuth `camDeg` (degrees, proxy
 * space, positive towards +x): the nearest view, and within CARD_FADE_DEG/2
 * of the half-way line to the next nearest, a cross-fade into it. Returns
 * [view A, view B, weight of B]. The shader does the same (material6.ts).
 */
export function cardViews(az: readonly number[], camDeg: number, fade = CARD_FADE_DEG): [number, number, number] {
  let a = 0, b = 0, da = Infinity, db = Infinity;
  for (let k = 0; k < az.length; k++) {
    const d = Math.abs(angleDiff(camDeg, az[k]!));
    if (d < da) { b = a; db = da; a = k; da = d; } else if (d < db) { b = k; db = d; }
  }
  // Half-way between the two: (db − da)/2 is the distance past the line.
  const past = (db - da) / 2;
  const w = 0.5 * (1 - smoothstep(0, fade / 2, past));
  return w > 1e-4 ? [a, b, w] : [a, a, 0];
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** A vertex's weights over the four views (vec4 the shader interpolates): view A gets 1 − weightB, view B weightB. */
export function viewWeights4(viewA: number, viewB: number, weightB: number): [number, number, number, number] {
  const w: [number, number, number, number] = [0, 0, 0, 0];
  w[viewA] = (w[viewA] ?? 0) + 1 - weightB;
  w[viewB] = (w[viewB] ?? 0) + weightB;
  return w;
}
