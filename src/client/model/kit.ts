// Stage 11g (M): the building kit. Small, seeded, deterministic part
// builders that write into one GeoBuilder, which turns into merged
// BufferGeometries (one per material: solid, feathers, cloth).
//
// Units are grid steps (a Kin is KIN_HEIGHT_MILLI / 1000 = 0.6 tall); x is
// right, y up, +z the front (the door); the origin is the footprint centre
// on the ground.
//
// Per vertex (see docs/notes/stage-11g-model.md for the atlas scheme):
// - position, normal;
// - uv: for a tiled texture, surface distance in steps (the shader turns it
//   into tile repeats with TEXELS_PER_STEP, so the texel density is fixed
//   everywhere and the debug slider needs no rebuild); for a strip (bands,
//   fringe) u in strip widths along and v 0..1 across; for a decal 0..1
//   (v = 0 at the image's top);
// - aMat: texture slot (SLOTS), mode (0 tile, 1 strip, 2 decal), sway
//   weight (0 fixed .. 1 free), outline group;
// - aShellN: the "shell" normal the outline pass compares (a log's is the
//   wall's radial normal, so logs side by side don't each get outlined);
// - aPart (part index) and aOrder (assembly order, 0..1).
//
// Nothing here needs the DOM; the tests build the Lodge on the CPU.

import * as THREE from 'three';

export type V3 = [number, number, number];

/**
 * Texture slots: index = position here (stored per vertex in aMat.x, so
 * never reorder: only append). The atlas (atlas.ts) packs them all.
 * 11h(F): batch 2 is appended after `dark`, so batch 1's indices (and the
 * Lodge's buffers) are unchanged. See docs/notes/stage-11h-foundation.md.
 */
export const SLOTS = [
  'thatch', 'logs', 'bark', 'planks', 'rope', 'stones', 'band_blue',
  'thatch_fringe', 'banner_door', 'window', 'feather_blue', 'feather_teal', 'feather_cream', 'crown_band', 'lantern',
  'dark',
  // 11h(F): batch 2 tiles...
  'woven', 'stone_floor', 'standing_stone', 'clay', 'clay_hot', 'sand', 'cloth_blue', 'patchwork', 'wet_wood',
  // ...and decals.
  'banner_tall', 'canoe_top', 'crossed_spears', 'diamond_glyph', 'flame_cyan', 'pennant', 'spiral', 'spirit_eye', 'target', 'totem_face',
] as const;
export type SlotId = (typeof SLOTS)[number];
export const slotIndex = (id: SlotId): number => SLOTS.indexOf(id);
/** Tiles repeat both ways; the rest are decals or strips. */
export const TILE_SLOTS: readonly SlotId[] = [
  'thatch', 'logs', 'bark', 'planks', 'rope', 'stones', 'band_blue', 'dark',
  'woven', 'stone_floor', 'standing_stone', 'clay', 'clay_hot', 'sand', 'cloth_blue', 'patchwork', 'wet_wood',
];
/** Decals (mode MODE_DECAL, uv 0..1, v = 0 at the image's top). thatch_fringe is a strip (MODE_STRIP), not listed. */
export const DECAL_SLOTS: readonly SlotId[] = [
  'banner_door', 'window', 'feather_blue', 'feather_teal', 'feather_cream', 'crown_band', 'lantern',
  'banner_tall', 'canoe_top', 'crossed_spears', 'diamond_glyph', 'flame_cyan', 'pennant', 'spiral', 'spirit_eye', 'target', 'totem_face',
];
/** Slots with a tribe mask (their royal-blue cloth takes the tribe colour). */
export const MASK_SLOTS: readonly SlotId[] = ['band_blue', 'banner_door', 'cloth_blue', 'patchwork', 'banner_tall', 'pennant'];
/** Slots with a glow map: warm firelight, or (GLOW_SELF_SLOTS) their own cyan colour. Glows from dusk. */
export const GLOW_SLOTS: readonly SlotId[] = ['window', 'lantern', 'clay_hot', 'flame_cyan', 'spiral', 'totem_face', 'diamond_glyph'];
export const GLOW_SELF_SLOTS: readonly SlotId[] = ['flame_cyan', 'spiral', 'totem_face', 'diamond_glyph'];

export const MODE_TILE = 0;
export const MODE_STRIP = 1;
export const MODE_DECAL = 2;
/** A decal wrapped round a solid (the lantern): its clear texels show WRAP_FILL instead of a hole. */
export const MODE_WRAP = 3;

/** Which merged geometry a part goes into (each has its own material variant). */
export type MeshKind = 'solid' | 'feathers' | 'cloth';

export interface PartInfo {
  name: string;
  /** Assembly order 0..1 (also per vertex as aOrder). */
  order: number;
  kind: string;
  mesh: MeshKind;
  /** Outline group (aMat.w). */
  group: number;
  /** The parts (names; 'ground' for the ground) this one rests on; touching any of them is enough. */
  on: string[];
  min: V3;
  max: V3;
}

// ---------------------------------------------------------------------------
// Seeded randomness

/** mulberry32: a small seeded generator, the same on every machine. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export type Rand = () => number;
/** A value in [a, b). */
export const range = (r: Rand, a: number, b: number) => a + (b - a) * r();

// ---------------------------------------------------------------------------
// Small vector helpers (plain arrays, no allocation games: the Lodge is small)

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** Two unit vectors perpendicular to `axis` (and to each other). */
export function frame(axis: V3): [V3, V3] {
  const a = norm(axis);
  const ref: V3 = Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm(cross(ref, a));
  return [u, cross(a, u)];
}

// ---------------------------------------------------------------------------
// The builder

interface Buffers {
  pos: number[]; nrm: number[]; uv: number[]; mat: number[]; shell: number[]; part: number[]; order: number[]; idx: number[];
}
const emptyBuffers = (): Buffers => ({ pos: [], nrm: [], uv: [], mat: [], shell: [], part: [], order: [], idx: [] });

export interface SurfaceOpts {
  slot: SlotId;
  mode?: number;
  /** Sway weight per (u, v) (0 fixed .. 1 free); default 0. */
  sway?: (u: number, v: number) => number;
  /** The shell normal per (u, v) for the outline (default: the surface normal). */
  shell?: (u: number, v: number, n: V3) => V3;
  /** Flip the computed normal (and winding). */
  flip?: boolean;
  /** Both sides (two copies, opposite normals). */
  double?: boolean;
  /** Close the surface in u (the last column is the first; UVs still run on). */
  closedU?: boolean;
}

export class GeoBuilder {
  readonly parts: PartInfo[] = [];
  private buf: Record<MeshKind, Buffers> = { solid: emptyBuffers(), feathers: emptyBuffers(), cloth: emptyBuffers() };
  private cur = -1;

  /** Starts a new part: everything added until the next begin belongs to it. */
  begin(name: string, kind: string, order: number, group: number, on: string[], mesh: MeshKind = 'solid'): number {
    this.parts.push({ name, kind, order, group, on, mesh, min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
    return (this.cur = this.parts.length - 1);
  }

  get part(): PartInfo { return this.parts[this.cur]!; }

  private vert(b: Buffers, p: V3, n: V3, uv: [number, number], slot: number, mode: number, sway: number, shell: V3): number {
    const P = this.part;
    b.pos.push(p[0], p[1], p[2]);
    b.nrm.push(n[0], n[1], n[2]);
    b.uv.push(uv[0], uv[1]);
    b.mat.push(slot, mode, sway, P.group);
    b.shell.push(shell[0], shell[1], shell[2]);
    b.part.push(this.cur);
    b.order.push(P.order);
    for (let k = 0; k < 3; k++) {
      P.min[k] = Math.min(P.min[k]!, p[k]!);
      P.max[k] = Math.max(P.max[k]!, p[k]!);
    }
    return b.pos.length / 3 - 1;
  }

  /**
   * A parametric surface: `pos(u, v)` for u, v in [0, 1] on an nu × nv grid,
   * UVs from `uv(u, v)`. Normals come from the grid (central differences),
   * pointing along d/du × d/dv (flip to turn them).
   */
  surface(nu: number, nv: number, pos: (u: number, v: number) => V3, uv: (u: number, v: number) => [number, number], o: SurfaceOpts): void {
    const b = this.buf[this.part.mesh];
    const slot = slotIndex(o.slot);
    const mode = o.mode ?? MODE_TILE;
    const e = 1e-3;
    const normalAt = (u: number, v: number): V3 => {
      const u0 = o.closedU ? u - e : Math.max(0, u - e), u1 = o.closedU ? u + e : Math.min(1, u + e);
      const v0 = Math.max(0, v - e), v1 = Math.min(1, v + e);
      const du = sub(pos(u1, v), pos(u0, v)), dv = sub(pos(u, v1), pos(u, v0));
      let n = cross(du, dv);
      if (len(n) < 1e-12) {
        // Degenerate at a pole: step inwards.
        const vv = v < 0.5 ? v + 0.02 : v - 0.02;
        n = cross(sub(pos(u1, vv), pos(u0, vv)), sub(pos(u, Math.min(1, vv + e)), pos(u, Math.max(0, vv - e))));
      }
      n = norm(n);
      return o.flip ? mul(n, -1) : n;
    };
    const sides = o.double ? [1, -1] : [1];
    for (const sgn of sides) {
      const first = b.pos.length / 3;
      for (let j = 0; j <= nv; j++) {
        for (let i = 0; i <= nu; i++) {
          const u = i / nu, v = j / nv;
          const n0 = normalAt(u, v);
          const n = mul(n0, sgn);
          const sh = o.shell ? o.shell(u, v, n0) : n0;
          this.vert(b, pos(u, v), n, uv(u, v), slot, mode, o.sway ? o.sway(u, v) : 0, mul(sh, sgn));
        }
      }
      const row = nu + 1;
      for (let j = 0; j < nv; j++) {
        for (let i = 0; i < nu; i++) {
          const k = first + j * row + i;
          const t1 = [k, k + 1, k + row + 1], t2 = [k, k + row + 1, k + row];
          const flipWind = (o.flip ? -1 : 1) * sgn < 0;
          for (const t of [t1, t2]) {
            if (flipWind) b.idx.push(t[0]!, t[2]!, t[1]!);
            else b.idx.push(t[0]!, t[1]!, t[2]!);
          }
        }
      }
    }
  }

  /** Flat-shaded triangles (stones): each face its own normal; UVs by the face's main axis (box mapping, in steps). */
  faceted(tris: V3[][], slot: SlotId): void {
    // Winding: counter-clockwise seen from outside (the normal is (c - a) × (d - a)).
    const b = this.buf[this.part.mesh];
    const s = slotIndex(slot);
    for (const [a, c, d] of tris) {
      const n = norm(cross(sub(c!, a!), sub(d!, a!)));
      const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
      const proj = (p: V3): [number, number] => (ay >= ax && ay >= az ? [p[0], p[2]] : ax >= az ? [p[2], -p[1]] : [p[0], -p[1]]);
      for (const p of [a!, c!, d!]) b.idx.push(this.vert(b, p, n, proj(p), s, MODE_TILE, 0, n));
    }
  }

  /** The merged geometry of one mesh kind (null if empty). */
  geometry(kind: MeshKind): THREE.BufferGeometry {
    const b = this.buf[kind];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
    g.setAttribute('aMat', new THREE.Float32BufferAttribute(b.mat, 4));
    g.setAttribute('aShellN', new THREE.Float32BufferAttribute(b.shell, 3));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(b.part, 1));
    g.setAttribute('aOrder', new THREE.Float32BufferAttribute(b.order, 1));
    g.setIndex(b.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(b.idx, 1) : new THREE.Uint16BufferAttribute(b.idx, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

// ---------------------------------------------------------------------------
// Part builders (they add to the builder's current part)

/** Cylinder (or cone, r1 at `to`) between two points; u round, v along. Tiled UVs in steps. */
export function tube(b: GeoBuilder, from: V3, to: V3, r0: number, r1 = r0, o: { slot?: SlotId; seg?: number; caps?: boolean; shell?: SurfaceOpts['shell']; twist?: number } = {}): void {
  const axis = sub(to, from);
  const L = len(axis);
  const [e1, e2] = frame(axis);
  const seg = o.seg ?? 8;
  const tw = o.twist ?? 0;
  const at = (u: number, v: number): V3 => {
    const a = (u + tw) * Math.PI * 2, r = r0 + (r1 - r0) * v;
    return add(lerp3(from, to, v), add(mul(e1, Math.cos(a) * r), mul(e2, Math.sin(a) * r)));
  };
  const circ = Math.PI * 2 * Math.max(r0, r1);
  b.surface(seg, 1, at, (u, v) => [u * circ, -v * L], { slot: o.slot ?? 'bark', closedU: true, shell: o.shell });
  if (o.caps) {
    for (const end of [0, 1]) {
      const c = end ? to : from, r = end ? r1 : r0;
      b.surface(seg, 1, (u, v) => {
        const a = (u + tw) * Math.PI * 2;
        return add(c, add(mul(e1, Math.cos(a) * r * (1 - v)), mul(e2, Math.sin(a) * r * (1 - v))));
      }, (u, v) => {
        const a = u * Math.PI * 2;
        return [Math.cos(a) * r * (1 - v), Math.sin(a) * r * (1 - v)];
      }, { slot: o.slot ?? 'bark', closedU: true, flip: end === 0 });
    }
  }
}

/**
 * ringOfLogs: upright cylinders round a circle, each with a little seeded
 * lean and height jitter; logs whose centre falls in a gap (door) are left
 * out. One part per log (they rise one by one while building).
 */
export function ringOfLogs(
  b: GeoBuilder, r: Rand, o: {
    radius: number; height: number; count: number; logRadius: number; slot?: SlotId;
    gap?: (x: number, z: number) => boolean; order0: number; order1: number; group: number; on: string[]; jitter?: number; lean?: number; y0?: number;
  },
): { angle: number; x: number; z: number; top: number }[] {
  const out: { angle: number; x: number; z: number; top: number }[] = [];
  const kept: number[] = [];
  for (let k = 0; k < o.count; k++) {
    const a = ((k + 0.5) / o.count) * Math.PI * 2;
    const x = Math.sin(a) * o.radius, z = Math.cos(a) * o.radius;
    if (o.gap && o.gap(x, z)) continue;
    kept.push(k);
  }
  kept.forEach((k, n) => {
    const a = ((k + 0.5) / o.count) * Math.PI * 2;
    const x = Math.sin(a) * o.radius, z = Math.cos(a) * o.radius;
    const top = o.height + range(r, -1, 1) * (o.jitter ?? 0.02);
    const lean = o.lean ?? 0.015;
    const lx = range(r, -1, 1) * lean, lz = range(r, -1, 1) * lean;
    const rr = o.logRadius * range(r, 0.92, 1.06);
    const twist = r();
    // Logs go up in order round the ring, from the door's left round to its right.
    b.begin(`log${n}`, 'log', o.order0 + ((o.order1 - o.order0) * n) / Math.max(1, kept.length - 1), o.group, o.on);
    const radial: V3 = [Math.sin(a), 0, Math.cos(a)];
    tube(b, [x, o.y0 ?? 0, z], [x + lx, top, z + lz], rr, rr * 0.96, { slot: o.slot ?? 'bark', seg: 8, twist, shell: () => radial });
    out.push({ angle: a, x, z, top });
  });
  return out;
}

/** One rounded low-poly stone: a jittered, flattened icosahedron (detail 1), sitting on y = 0 (sunk a little). */
export function stone(b: GeoBuilder, r: Rand, c: V3, size: number): void {
  const ico = new THREE.IcosahedronGeometry(1, 1);
  const p = ico.getAttribute('position') as THREE.BufferAttribute;
  // Merge equal corners so the jitter keeps the stone closed.
  const keyOf = (i: number) => `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
  const jit = new Map<string, number>();
  const sx = size * range(r, 0.85, 1.15), sz = size * range(r, 0.8, 1.05), sy = size * range(r, 0.5, 0.65);
  const rot = r() * Math.PI * 2;
  const pts: V3[] = [];
  for (let i = 0; i < p.count; i++) {
    const k = keyOf(i);
    if (!jit.has(k)) jit.set(k, range(r, 0.86, 1.08));
    const j = jit.get(k)!;
    const x = p.getX(i) * j * sx, y = p.getY(i) * j * sy, z = p.getZ(i) * j * sz;
    pts.push([Math.cos(rot) * x + Math.sin(rot) * z, y, -Math.sin(rot) * x + Math.cos(rot) * z]);
  }
  let minY = Infinity;
  for (const q of pts) minY = Math.min(minY, q[1]);
  const lift = -minY - size * 0.18; // sunk into the ground a little
  const tris: V3[][] = [];
  for (let i = 0; i < pts.length; i += 3) tris.push([0, 1, 2].map((k) => add(pts[i + k]!, [c[0], c[1] + lift, c[2]])) as V3[]);
  ico.dispose();
  b.faceted(tris, 'stones');
}

/** stoneRing: `count` stones on a circle, one part each. */
export function stoneRing(b: GeoBuilder, r: Rand, o: { radius: number; count: number; size: number; order0: number; order1: number; group: number; a0?: number; a1?: number }): void {
  const a0 = o.a0 ?? 0, a1 = o.a1 ?? Math.PI * 2;
  const closed = o.a0 === undefined;
  for (let k = 0; k < o.count; k++) {
    const t = closed ? (k + range(r, -0.12, 0.12)) / o.count : (k + 0.5 + range(r, -0.1, 0.1)) / o.count;
    const a = a0 + (a1 - a0) * t;
    const rad = o.radius + range(r, -0.03, 0.03);
    b.begin(`stone${k}`, 'stone', o.order0 + ((o.order1 - o.order0) * k) / Math.max(1, o.count - 1), o.group, ['ground']);
    stone(b, r, [Math.sin(a) * rad, 0, Math.cos(a) * rad], o.size * range(r, 0.85, 1.15));
  }
}

/** A short rope wrap round a pole at `at` (axis direction `axis`). */
export function ropeWrap(b: GeoBuilder, at: V3, axis: V3, radius: number, length: number): void {
  const a = norm(axis);
  tube(b, sub(at, mul(a, length / 2)), add(at, mul(a, length / 2)), radius, radius, { slot: 'rope', seg: 8, caps: true });
}

/** post(from, to, radius): an upright pole, optional rope wraps (a share of the way up). */
export function post(b: GeoBuilder, from: V3, to: V3, radius: number, o: { ropes?: number[]; slot?: SlotId; caps?: boolean } = {}): void {
  tube(b, from, to, radius, radius * 0.95, { slot: o.slot ?? 'bark', seg: 8, caps: o.caps ?? true });
  for (const t of o.ropes ?? []) ropeWrap(b, lerp3(from, to, t), sub(to, from), radius * 1.22, radius * 1.6);
}

/** beam(from, to, radius): a lying pole; `ropeEnds` adds rope wraps just inside each end. */
export function beam(b: GeoBuilder, from: V3, to: V3, radius: number, o: { ropeEnds?: number; slot?: SlotId } = {}): void {
  tube(b, from, to, radius, radius, { slot: o.slot ?? 'bark', seg: 8, caps: true });
  if (o.ropeEnds !== undefined) {
    const L = len(sub(to, from));
    for (const t of [o.ropeEnds / L, 1 - o.ropeEnds / L]) ropeWrap(b, lerp3(from, to, t), sub(to, from), radius * 1.25, radius * 1.8);
  }
}

/** bentArm(points, radius): a beam in segments through the points (a joint knot at each bend). */
export function bentArm(b: GeoBuilder, pts: V3[], radius: number, o: { slot?: SlotId; taper?: number } = {}): void {
  const taper = o.taper ?? 0.8;
  for (let k = 0; k + 1 < pts.length; k++) {
    const r0 = radius * (1 - ((1 - taper) * k) / (pts.length - 1));
    const r1 = radius * (1 - ((1 - taper) * (k + 1)) / (pts.length - 1));
    tube(b, pts[k]!, pts[k + 1]!, r0, r1, { slot: o.slot ?? 'bark', seg: 7, caps: true });
    if (k > 0) ropeWrap(b, pts[k]!, sub(pts[k + 1]!, pts[k - 1]!), r0 * 1.3, r0 * 2.2);
  }
}

/**
 * A ring band round a solid of revolution: from (rBottom, yBottom) to
 * (rTop, yTop), optionally only between two angles (radians from +z,
 * clockwise seen from above: x = sin a). Strip mode: v 0 at the top edge.
 * `radiusAt(y)` (if given) keeps every row at least that far out.
 */
export function band(
  b: GeoBuilder, o: {
    rBottom: number; yBottom: number; rTop: number; yTop: number; slot?: SlotId; seg?: number; rows?: number;
    a0?: number; a1?: number; radiusAt?: (y: number) => number; mode?: number; aspect?: number;
  },
): void {
  const a0 = o.a0 ?? 0, a1 = o.a1 ?? Math.PI * 2;
  const full = o.a0 === undefined;
  const seg = o.seg ?? 48, rows = o.rows ?? 1;
  const width = Math.hypot(o.rTop - o.rBottom, o.yTop - o.yBottom);
  const rMid = (o.rTop + o.rBottom) / 2;
  const at = (u: number, v: number): V3 => {
    const a = a0 + (a1 - a0) * u;
    const y = o.yTop + (o.yBottom - o.yTop) * v;
    let rr = o.rTop + (o.rBottom - o.rTop) * v;
    if (o.radiusAt) rr = Math.max(rr, o.radiusAt(y));
    return [Math.sin(a) * rr, y, Math.cos(a) * rr];
  };
  const along = (a1 - a0) * rMid;
  const mode = o.mode ?? MODE_STRIP;
  b.surface(seg, rows, at, (u, v) => (mode === MODE_STRIP ? [(u * along) / width, v] : [u, v]), { slot: o.slot ?? 'band_blue', mode, closedU: full, flip: true });
}

/** decalQuad: a flat decal centred at `c`, facing `n`, `w` × `h`, lifted `lift` off the surface. */
export function decalQuad(b: GeoBuilder, c: V3, n: V3, w: number, h: number, slot: SlotId, o: { lift?: number; up?: V3; double?: boolean; bend?: number } = {}): void {
  const nn = norm(n);
  const up = o.up ?? [0, 1, 0];
  const right = norm(cross(up, nn));
  const upv = cross(nn, right);
  const c2 = add(c, mul(nn, o.lift ?? 0.006));
  const bend = o.bend ?? 0;
  b.surface(2, 2, (u, v) => {
    const x = (u - 0.5) * w, y = (0.5 - v) * h;
    // `bend`: the quad curves back round a cylinder of that radius (0: flat).
    const back = bend > 0 ? bend - Math.sqrt(Math.max(0, bend * bend - x * x)) : 0;
    return add(add(c2, mul(right, x)), add(mul(upv, y), mul(nn, -back)));
  }, (u, v) => [u, v], { slot, mode: MODE_DECAL, double: o.double, flip: true });
}

/**
 * clothQuad: a hanging cloth, `w` × `h`, its top edge centred at `top`,
 * facing `n`. It sways from its top edge in the vertex shader (sway weight
 * 0 at the top, 1 at the hem); a slight belly so it isn't flat.
 */
export function clothQuad(b: GeoBuilder, top: V3, n: V3, w: number, h: number, slot: SlotId, o: { belly?: number } = {}): void {
  const nn = norm(n);
  const right = norm(cross([0, 1, 0], nn));
  const belly = o.belly ?? 0.012;
  b.surface(4, 6, (u, v) => {
    const x = (u - 0.5) * w;
    return add(top, add(mul(right, x), add([0, -v * h, 0], mul(nn, Math.sin(v * Math.PI) * belly * (1 - (2 * (u - 0.5)) ** 2)))));
  }, (u, v) => [u, v], { slot, mode: MODE_DECAL, double: true, flip: true, sway: (_u, v) => v });
}

/**
 * thatchSkirt: one layer of the roof. The outer surface follows `profile`
 * (radius at height) from its lower edge `yEdge` up to `yTop`, pushed out by
 * `out`; the lower edge is ragged (seeded, `rag` deep, `ragFront` near the
 * door); an underside closes it back in to (`innerR`, `innerY`(angle)); the
 * thatch_fringe strip hangs `fringe` below the edge. Returns the edge heights.
 */
export function thatchSkirt(
  b: GeoBuilder, r: Rand, o: {
    profile: (y: number) => number; yEdge: number; yTop: number; out: number; segments: number; rows?: number;
    rag: number; ragFront?: number; innerR: (a: number) => number; innerY: (a: number) => number; fringe: number; fringeUp?: number;
    fringeOn?: boolean; topClose?: boolean;
  },
): { edge: number[]; minEdgeFront: number } {
  const seg = o.segments;
  const rows = o.rows ?? 6;
  // Ragged lower edge: per column, a drop and a little radial wobble (seeded, closed round).
  const drop: number[] = [], wob: number[] = [];
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const front = Math.max(0, Math.cos(a)) ** 4; // the door side: shallower rag
    const deep = o.rag * (1 - front) + (o.ragFront ?? o.rag) * front;
    drop.push(deep * (0.25 + 0.75 * r()) * (i % 2 ? 0.55 : 1));
    wob.push(range(r, -0.012, 0.012));
  }
  drop.push(drop[0]!);
  wob.push(wob[0]!);
  const colAt = (uu: number) => {
    const u = ((uu % 1) + 1) % 1; // the normals' differences step just past the seam
    const f = u * seg, i = Math.min(seg - 1, Math.floor(f)), t = f - i;
    // Stepped: each column keeps its drop (a ragged, saw-tooth edge).
    return { drop: drop[i]! * (1 - t) + drop[i + 1]! * t, wob: wob[i]! * (1 - t) + wob[i + 1]! * t };
  };
  const outer = (u: number, v: number): V3 => {
    // v = 0 top .. 1 lower edge
    const a = u * Math.PI * 2;
    const c = colAt(u);
    const y = o.yTop + (o.yEdge - o.yTop) * v - c.drop * v * v;
    const rr = o.profile(Math.max(y, o.yEdge)) + o.out + c.wob * v + 0.01 * v * v;
    return [Math.sin(a) * rr, y, Math.cos(a) * rr];
  };
  const H = Math.hypot(o.yTop - o.yEdge, o.profile(o.yEdge) - o.profile(o.yTop));
  const circ = Math.PI * 2 * (o.profile(o.yEdge) + o.out);
  const radialShell = (u: number, _v: number, n: V3): V3 => {
    // The skirt's shell: its smooth cone normal (no rag), so only the edge outlines.
    const a = u * Math.PI * 2;
    return norm([Math.sin(a) * Math.max(0.2, Math.hypot(n[0], n[2])), n[1], Math.cos(a) * Math.max(0.2, Math.hypot(n[0], n[2]))]);
  };
  b.surface(seg, rows, outer, (u, v) => [u * circ, v * H], { slot: 'thatch', closedU: true, flip: true, shell: radialShell });
  // Underside: from the ragged edge in to the support.
  b.surface(seg, 1, (u, v) => {
    const e = outer(u, 1);
    const a = u * Math.PI * 2;
    const ir = o.innerR(a), iy = o.innerY(a);
    const inner: V3 = [Math.sin(a) * ir, iy, Math.cos(a) * ir];
    return lerp3(e, inner, v);
  }, (u, v) => [u * circ, v * 0.2], { slot: 'thatch', closedU: true, flip: false });
  // The fringe strip: laid on the skirt's lowest `fringeUp` (slant) and hanging
  // `fringe` below its ragged edge (alpha-cut strip, repeating round).
  if (o.fringeOn !== false && o.fringe > 0) {
    const fr = o.fringe, upL = o.fringeUp ?? 0.1, total = upL + fr;
    b.surface(seg, 4, (u, v) => {
      const d = v * total; // 0 at the strip's top (up the slope) .. total at the tips
      const a = u * Math.PI * 2;
      if (d <= upL) {
        const p = outer(u, Math.max(0, 1 - (upL - d) / Math.max(1e-6, H)));
        return [p[0] + Math.sin(a) * 0.007, p[1] + 0.004, p[2] + Math.cos(a) * 0.007];
      }
      const e = outer(u, 1);
      const k = (d - upL) / fr;
      const out = 0.007 + k * 0.01;
      return [e[0] + Math.sin(a) * out, e[1] - k * fr + 0.004, e[2] + Math.cos(a) * out];
    }, (u, v) => [(u * circ) / total, v], { slot: 'thatch_fringe', mode: MODE_STRIP, closedU: true, flip: true, double: true, shell: radialShell });
  }
  if (o.topClose) {
    // A low cap over the top opening (hidden under the crown).
    b.surface(seg, 2, (u, v) => {
      const p = outer(u, 0);
      const a = u * Math.PI * 2;
      void a;
      return [p[0] * (1 - v), p[1] + v * 0.03, p[2] * (1 - v)];
    }, (u, v) => [u, v], { slot: 'thatch', closedU: true, flip: true });
  }
  const edge: number[] = [];
  let minEdgeFront = Infinity;
  for (let i = 0; i < seg; i++) {
    const p = outer(i / seg, 1);
    edge.push(p[1]);
    if (p[2] > 0 && Math.abs(p[0]) < 0.4) minEdgeFront = Math.min(minEdgeFront, p[1] - (o.fringeOn !== false ? o.fringe - 0.004 : 0));
  }
  return { edge, minEdgeFront };
}

/**
 * lathe(profile, segments, tex): a solid of revolution round the y axis
 * through `c`; profile points are [radius, y] from the top down. `planar`
 * maps a decal flat from the front (u from x, v from y) so a front-painted
 * picture (the lantern) wraps round it.
 */
export function lathe(b: GeoBuilder, c: V3, profile: [number, number][], segments: number, slot: SlotId, o: { planar?: { w: number; top: number; h: number }; mode?: number } = {}): void {
  const n = profile.length - 1;
  const at = (u: number, v: number): V3 => {
    const f = v * n, i = Math.min(n - 1, Math.floor(f)), t = f - i;
    const rr = profile[i]![0] + (profile[i + 1]![0] - profile[i]![0]) * t;
    const y = profile[i]![1] + (profile[i + 1]![1] - profile[i]![1]) * t;
    const a = u * Math.PI * 2;
    return [c[0] + Math.sin(a) * rr, c[1] + y, c[2] + Math.cos(a) * rr];
  };
  const pl = o.planar;
  b.surface(segments, n * 2, at, (u, v) => {
    if (pl) {
      const p = at(u, v);
      return [0.5 + (p[0] - c[0]) / pl.w, (pl.top - (p[1] - c[1])) / pl.h];
    }
    return [u, v];
  }, { slot, mode: o.mode ?? (pl ? MODE_WRAP : MODE_TILE), closedU: true, flip: true });
}

/**
 * featherFan: `count` curved feather strips in fixed positions round a
 * point, each with one of the three feather decals (cycled), leaning out by
 * `spread` (radians from upright, more at the front), bending outwards to
 * the tip. Sway weight rises from root to tip. One part per feather.
 */
export function featherFan(
  b: GeoBuilder, r: Rand, o: {
    centre: V3; rootRadius: number; count: number; length: number; width: number; spread: number;
    order0: number; order1: number; group: number; on: string[]; tipY?: number; frontAngle?: number; prefix?: string; slotOffset?: number;
  },
): { tips: V3[] } {
  const slots: SlotId[] = ['feather_blue', 'feather_teal', 'feather_cream'];
  const tips: V3[] = [];
  const front = o.frontAngle ?? 0;
  for (let k = 0; k < o.count; k++) {
    const a = ((k + 0.5) / o.count) * Math.PI * 2 + front;
    const radial: V3 = [Math.sin(a), 0, Math.cos(a)];
    const tangent: V3 = [Math.cos(a), 0, -Math.sin(a)];
    const facing = Math.cos(a); // 1 at the front
    // Back feathers stand taller and straighter; front ones lean out more (as painted).
    const lean = o.spread * (0.75 + 0.3 * (facing * 0.5 + 0.5)) + range(r, -0.06, 0.06);
    const L = o.length * (1 - 0.12 * (facing * 0.5 + 0.5)) * range(r, 0.95, 1.03);
    const root: V3 = add(o.centre, mul(radial, o.rootRadius));
    const curve = 0.35 + range(r, -0.05, 0.05);
    const pt = (s: number): V3 => {
      const ang = lean + curve * s * s;
      // Integrate the bend (a few steps is plenty for a smooth strip).
      let x = 0, y = 0;
      const N = 12;
      for (let i = 0; i < N; i++) {
        const ss = ((i + 0.5) / N) * s;
        const aa = lean + curve * ss * ss;
        x += Math.sin(aa) * (L * s) / N;
        y += Math.cos(aa) * (L * s) / N;
      }
      void ang;
      return add(root, add(mul(radial, x), [0, y, 0]));
    };
    b.begin(`${o.prefix ?? 'feather'}${k}`, 'feather', o.order0 + ((o.order1 - o.order0) * k) / Math.max(1, o.count - 1), o.group, o.on, 'feathers');
    const w = o.width * range(r, 0.92, 1.08);
    b.surface(2, 8, (u, v) => {
      const s = 1 - v; // v = 0 at the image's top (the tip)
      const c = pt(s);
      // A slight trough across the strip (the vane curls).
      const across = (u - 0.5) * w * (0.35 + 0.65 * Math.sin(Math.min(1, s * 1.15) * Math.PI * 0.5 + 0.35));
      const dip = -Math.abs(u - 0.5) * w * 0.25;
      return add(c, add(mul(tangent, across), mul(radial, dip)));
    }, (u, v) => [u, v], { slot: slots[(k + (o.slotOffset ?? 0)) % 3]!, mode: MODE_DECAL, double: true, flip: true, sway: (_u, v) => (1 - v) ** 1.5 });
    tips.push(pt(1));
  }
  return { tips };
}

/**
 * 11h(F): box(min, max, slot): an axis-aligned box (flat shaded, tiled UVs
 * in steps by box mapping, like the stones). `open` leaves faces out
 * ('bottom' by default: it stands on something). For plinths, walls, crates.
 */
export function box(b: GeoBuilder, min: V3, max: V3, slot: SlotId, o: { open?: ('top' | 'bottom' | 'front' | 'back' | 'left' | 'right')[] } = {}): void {
  const [x0, y0, z0] = min, [x1, y1, z1] = max;
  const open = new Set(o.open ?? ['bottom']);
  const q = (a: V3, c: V3, d: V3, e: V3): V3[][] => [[a, c, d], [a, d, e]];
  const tris: V3[][] = [];
  if (!open.has('top')) tris.push(...q([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]));
  if (!open.has('bottom')) tris.push(...q([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]));
  if (!open.has('front')) tris.push(...q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]));
  if (!open.has('back')) tris.push(...q([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]));
  if (!open.has('right')) tris.push(...q([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]));
  if (!open.has('left')) tris.push(...q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]));
  b.faceted(tris, slot);
}

// ---------------------------------------------------------------------------
// 11h(B3): additions for the Balloon Lodge, Spirit Circle and Campfire.

/**
 * 11h(B3): the sway weight that marks breathing cloth. A cloth-mesh vertex
 * with weight SWAY_BREATH + b (b 0 at the tie .. 1 at the crown) swells and
 * sinks along its normal and leans downwind (pixelLook.ts, `11h(B3)`), so
 * the balloon breathes; weights 0..1 sway as before.
 */
export const SWAY_BREATH = 2;

/**
 * 11h(B3): offsetBuild(offset, fn): runs `fn` (which begins its own parts and
 * may use the origin-centred builders: ringOfLogs, thatchSkirt, band,
 * featherFan) and moves everything it added by `offset`, bounds included.
 */
export function offsetBuild(b: GeoBuilder, offset: V3, fn: () => void): void {
  const bufs = (b as unknown as { buf: Record<MeshKind, Buffers> }).buf;
  const start: Record<MeshKind, number> = { solid: bufs.solid.pos.length, feathers: bufs.feathers.pos.length, cloth: bufs.cloth.pos.length };
  const firstPart = b.parts.length;
  fn();
  for (const k of ['solid', 'feathers', 'cloth'] as MeshKind[]) {
    const pos = bufs[k].pos;
    for (let i = start[k]; i < pos.length; i += 3) {
      pos[i] += offset[0];
      pos[i + 1] += offset[1];
      pos[i + 2] += offset[2];
    }
  }
  for (let p = firstPart; p < b.parts.length; p++) {
    const P = b.parts[p]!;
    if (!Number.isFinite(P.min[0])) continue;
    for (let k = 0; k < 3; k++) {
      P.min[k] += offset[k]!;
      P.max[k] += offset[k]!;
    }
  }
}

/** 11h(B3): a torus round the y axis through `c` (rope coils, rim rings): ring radius R, tube radius rt. Tiled UVs in steps. */
export function torus(b: GeoBuilder, c: V3, R: number, rt: number, slot: SlotId = 'rope', o: { seg?: number; tubeSeg?: number } = {}): void {
  const seg = o.seg ?? 16, ts = o.tubeSeg ?? 6;
  b.surface(seg, ts, (u, v) => {
    const a = u * Math.PI * 2, t = v * Math.PI * 2;
    const rr = R + Math.cos(t) * rt;
    return [c[0] + Math.sin(a) * rr, c[1] + Math.sin(t) * rt, c[2] + Math.cos(a) * rr];
  }, (u, v) => [u * Math.PI * 2 * R, v * Math.PI * 2 * rt], { slot, closedU: true });
}

/**
 * 11h(B3): hexa(corners, slot): a six-sided solid from 8 corners (the bottom
 * four in the order -x-z, +x-z, +x+z, -x+z as on an axis box, then the top
 * four above them), flat
 * shaded with box-mapped tile UVs: ramps, steps, slabs, bevelled stones.
 * The bottom is left out unless `bottom` is set (it stands on something).
 */
export function hexa(b: GeoBuilder, p: V3[], slot: SlotId, o: { bottom?: boolean } = {}): void {
  const q = (a: V3, c: V3, d: V3, e: V3): V3[][] => [[a, c, d], [a, d, e]];
  const [b0, b1, b2, b3, t0, t1, t2, t3] = p as [V3, V3, V3, V3, V3, V3, V3, V3];
  const tris: V3[][] = [
    ...q(t0, t3, t2, t1), // top
    ...q(b0, t0, t1, b1), ...q(b1, t1, t2, b2), ...q(b2, t2, t3, b3), ...q(b3, t3, t0, b0),
  ];
  if (o.bottom) tris.push(...q(b0, b1, b2, b3));
  b.faceted(tris, slot);
}

/**
 * 11h(B3): latheTiled: like lathe (profile [r, y] from the top down, round
 * the y axis through `c`), but with tile UVs in steps (u round the widest
 * circumference, v along the profile), for tiled stone, wood and wicker.
 */
export function latheTiled(b: GeoBuilder, c: V3, profile: [number, number][], segments: number, slot: SlotId): void {
  const n = profile.length - 1;
  const lens = [0];
  for (let i = 0; i < n; i++) lens.push(lens[i]! + Math.hypot(profile[i + 1]![0] - profile[i]![0], profile[i + 1]![1] - profile[i]![1]));
  const rMax = Math.max(...profile.map((p) => p[0]));
  const at = (u: number, v: number): V3 => {
    const f = v * n, i = Math.min(n - 1, Math.floor(f)), t = f - i;
    const rr = profile[i]![0] + (profile[i + 1]![0] - profile[i]![0]) * t;
    const y = profile[i]![1] + (profile[i + 1]![1] - profile[i]![1]) * t;
    const a = u * Math.PI * 2;
    return [c[0] + Math.sin(a) * rr, c[1] + y, c[2] + Math.cos(a) * rr];
  };
  b.surface(segments, n * 2, at, (u, v) => {
    const f = v * n, i = Math.min(n - 1, Math.floor(f)), t = f - i;
    return [u * Math.PI * 2 * rMax, lens[i]! + (lens[i + 1]! - lens[i]!) * t];
  }, { slot, closedU: true, flip: true });
}

/** 11h(B3): loopTube: a tube along a closed path of points (rope ties round stones, headbands). */
export function loopTube(b: GeoBuilder, pts: V3[], radius: number, slot: SlotId = 'rope', o: { seg?: number } = {}): void {
  const n = pts.length, seg = o.seg ?? 6;
  const P = (i: number) => pts[((i % n) + n) % n]!;
  const at = (u: number, v: number): V3 => {
    const f = u * n, i = Math.floor(f) % n, t = f - Math.floor(f);
    const p = lerp3(P(i), P(i + 1), t);
    const tan = norm(sub(P(i + 1), P(i - 1 < 0 ? n - 1 : i - 1)));
    const tan2 = norm(sub(P(i + 2), P(i)));
    const T = norm(lerp3(tan, tan2, t));
    const [e1, e2] = frame(T);
    const a = v * Math.PI * 2;
    return add(p, add(mul(e1, Math.cos(a) * radius), mul(e2, Math.sin(a) * radius)));
  };
  let L = 0;
  for (let i = 0; i < n; i++) L += len(sub(P(i + 1), P(i)));
  b.surface(n, seg, at, (u, v) => [u * L, v * Math.PI * 2 * radius], { slot, closedU: true, flip: true });
}
