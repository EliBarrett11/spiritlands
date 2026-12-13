// Stage 11h (F): the shared CPU checks for modelled buildings (no DOM).
// Per-building tests call checkBuilding(...) for the standard set, or the
// single checks. Every check returns a list of problems (empty: good), so a
// failing test says what is wrong:
// - fitsFootprint: every vertex inside ±footprint/2 on x and z (strictly), nothing below -0.1;
// - doorProblems: the door is DOOR_H (0.6) tall ±2% at the sim's door node (or the one given);
// - untouchedParts: every part touches a part it rests on (gap < 0.01; the 11g Lodge test's algorithm);
// - aboveTop: no part above anchors.top;
// - hashModel: a hash of every buffer (the same seed must give the same hash);
// - clothWithoutMask: every cloth part uses a tribe-masked slot (its cloth takes the tribe colour).

import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import type { BuildingModel, BuildingPart } from '../../src/client/model/building';
import { DOOR_H } from '../../src/client/model/building';
import { MASK_SLOTS, SLOTS } from '../../src/client/model/kit';

export const geosOf = (m: BuildingModel) => [m.solid, m.feathers, m.cloth];
const geoOf = (m: BuildingModel, mesh: BuildingPart['mesh']) => (mesh === 'solid' ? m.solid : mesh === 'feathers' ? m.feathers : m.cloth);

/** FNV-1a over every attribute (sorted by name) and the index. */
export function hashGeo(g: THREE.BufferGeometry): number {
  let h = 2166136261;
  for (const name of Object.keys(g.attributes).sort()) {
    const a = g.getAttribute(name).array as Float32Array;
    const u = new Uint32Array(a.buffer, a.byteOffset, a.length);
    for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i]!, 16777619) >>> 0;
  }
  const idx = g.getIndex()?.array ?? [];
  for (let i = 0; i < idx.length; i++) h = Math.imul(h ^ idx[i]!, 16777619) >>> 0;
  return h;
}

/** One hash per geometry (solid, feathers, cloth). */
export const hashModel = (m: BuildingModel): number[] => geosOf(m).map(hashGeo);

/** Vertices and triangles of one part (from whichever mesh it is in). */
export function partMesh(m: BuildingModel, index: number) {
  const p = m.parts[index]!;
  const g = geoOf(m, p.mesh);
  const pos = g.getAttribute('position').array as Float32Array;
  const part = g.getAttribute('aPart').array as Float32Array;
  const idx = g.getIndex()!.array;
  const verts: number[][] = [];
  for (let i = 0; i < part.length; i++) if (part[i] === index) verts.push([pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!]);
  const tris: number[][][] = [];
  for (let t = 0; t < idx.length; t += 3) {
    if (part[idx[t]!] !== index) continue;
    tris.push([0, 1, 2].map((k) => { const v = idx[t + k]!; return [pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!]; }));
  }
  return { verts, tris };
}

/** Distance from point p to triangle abc. */
export function pointTri(p: number[], a: number[], b: number[], c: number[]): number {
  const sub = (x: number[], y: number[]) => [x[0]! - y[0]!, x[1]! - y[1]!, x[2]! - y[2]!];
  const dot = (x: number[], y: number[]) => x[0]! * y[0]! + x[1]! * y[1]! + x[2]! * y[2]!;
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  const at = (v: number[]) => Math.hypot(...sub(p, v));
  if (d1 <= 0 && d2 <= 0) return at(a);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return at(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return at([a[0]! + ab[0]! * v, a[1]! + ab[1]! * v, a[2]! + ab[2]! * v]); }
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return at(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return at([a[0]! + ac[0]! * w, a[1]! + ac[1]! * w, a[2]! + ac[2]! * w]); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return at([b[0]! + (c[0]! - b[0]!) * w, b[1]! + (c[1]! - b[1]!) * w, b[2]! + (c[2]! - b[2]!) * w]);
  }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
  return at([a[0]! + ab[0]! * v + ac[0]! * w, a[1]! + ab[1]! * v + ac[1]! * w, a[2]! + ab[2]! * v + ac[2]! * w]);
}

export const boxGap = (a: BuildingPart, b: BuildingPart) => Math.max(0, ...[0, 1, 2].map((k) => Math.max(a.min[k]! - b.max[k]!, b.min[k]! - a.max[k]!)));

/** Whether segment pq crosses triangle abc (Möller–Trumbore). */
function segTri(p: number[], q: number[], a: number[], b: number[], c: number[]): boolean {
  const d = [q[0]! - p[0]!, q[1]! - p[1]!, q[2]! - p[2]!];
  const e1 = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], e2 = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
  const h = [d[1]! * e2[2]! - d[2]! * e2[1]!, d[2]! * e2[0]! - d[0]! * e2[2]!, d[0]! * e2[1]! - d[1]! * e2[0]!];
  const det = e1[0]! * h[0]! + e1[1]! * h[1]! + e1[2]! * h[2]!;
  if (Math.abs(det) < 1e-12) return false;
  const f = 1 / det, s = [p[0]! - a[0]!, p[1]! - a[1]!, p[2]! - a[2]!];
  const u = f * (s[0]! * h[0]! + s[1]! * h[1]! + s[2]! * h[2]!);
  if (u < 0 || u > 1) return false;
  const qq = [s[1]! * e1[2]! - s[2]! * e1[1]!, s[2]! * e1[0]! - s[0]! * e1[2]!, s[0]! * e1[1]! - s[1]! * e1[0]!];
  const v = f * (d[0]! * qq[0]! + d[1]! * qq[1]! + d[2]! * qq[2]!);
  if (v < 0 || u + v > 1) return false;
  const t = f * (e2[0]! * qq[0]! + e2[1]! * qq[1]! + e2[2]! * qq[2]!);
  return t >= 0 && t <= 1;
}

/** Whether any edge of one part's triangles passes through a triangle of the other (the surfaces cross: they touch). */
function crosses(A: ReturnType<typeof partMesh>, B: ReturnType<typeof partMesh>): boolean {
  const boxOf = (t: number[][]) => [0, 1, 2].map((k) => [Math.min(t[0]![k]!, t[1]![k]!, t[2]![k]!), Math.max(t[0]![k]!, t[1]![k]!, t[2]![k]!)]);
  const bb = B.tris.map(boxOf);
  for (const t of A.tris) {
    const ta = boxOf(t);
    for (let j = 0; j < B.tris.length; j++) {
      const o = bb[j]!;
      if (ta.some((r, k) => r[1]! < o[k]![0]! || r[0]! > o[k]![1]!)) continue;
      const u = B.tris[j]!;
      for (let e = 0; e < 3; e++) if (segTri(t[e]!, t[(e + 1) % 3]!, u[0]!, u[1]!, u[2]!)) return true;
    }
  }
  return false;
}

/** The smallest distance between two parts' surfaces (0 if they cross; else vertices of each against triangles of the other). */
export function gapBetween(m: BuildingModel, ia: number, ib: number): number {
  const A = partMesh(m, ia), B = partMesh(m, ib);
  if (crosses(A, B) || crosses(B, A)) return 0;
  let best = Infinity;
  const one = (P: typeof A, Q: typeof B) => {
    for (const v of P.verts) {
      for (const t of Q.tris) {
        const lo = [0, 1, 2].map((k) => Math.min(t[0]![k]!, t[1]![k]!, t[2]![k]!) - best);
        const hi = [0, 1, 2].map((k) => Math.max(t[0]![k]!, t[1]![k]!, t[2]![k]!) + best);
        if (v[0]! < lo[0]! || v[0]! > hi[0]! || v[1]! < lo[1]! || v[1]! > hi[1]! || v[2]! < lo[2]! || v[2]! > hi[2]!) continue;
        best = Math.min(best, pointTri(v, t[0]!, t[1]!, t[2]!));
        if (best < 1e-4) return;
      }
    }
  };
  one(A, B);
  if (best > 1e-4) one(B, A);
  return best;
}

/** Touching means a gap under this (steps). */
export const TOUCH_GAP = 0.01;

/**
 * Parts that float: each part must touch (gap < TOUCH_GAP) at least one of
 * the parts it says it rests on (`on`), or reach the ground (min y ≤ 0.01)
 * if `on` has 'ground'. Unknown names are problems too.
 */
export function untouchedParts(m: BuildingModel): string[] {
  const byName = new Map(m.parts.map((p, i) => [p.name, i]));
  const bad: string[] = [];
  m.parts.forEach((p, i) => {
    let best = Infinity;
    if (p.on.length === 0) bad.push(`${p.name}: rests on nothing (on is empty)`);
    for (const s of p.on) {
      if (s === 'ground') { best = Math.min(best, Math.max(0, p.min[1])); continue; }
      const j = byName.get(s);
      if (j === undefined) { bad.push(`${p.name}: rests on unknown part ${s}`); continue; }
      if (boxGap(p, m.parts[j]!) > TOUCH_GAP) continue;
      best = Math.min(best, gapBetween(m, i, j));
      if (best < TOUCH_GAP) break;
    }
    if (p.on.length && !(best < TOUCH_GAP)) bad.push(`${p.name}: ${Number.isFinite(best) ? best.toFixed(4) : 'no supporting part near'}`);
  });
  return bad;
}

/** Vertices outside ±footprint/2 on x or z (strict), or below -0.1. */
export function fitsFootprint(m: BuildingModel, footprint: [number, number] = m.size.footprint, outside: (p: BuildingPart) => boolean = () => false): string[] {
  const out: string[] = [];
  const hw = footprint[0] / 2, hd = footprint[1] / 2;
  for (const p of m.parts) {
    if (outside(p)) continue;
    if (p.min[0] <= -hw || p.max[0] >= hw) out.push(`${p.name}: x ${p.min[0].toFixed(3)}..${p.max[0].toFixed(3)} outside ±${hw}`);
    if (p.min[2] <= -hd || p.max[2] >= hd) out.push(`${p.name}: z ${p.min[2].toFixed(3)}..${p.max[2].toFixed(3)} outside ±${hd}`);
    if (p.min[1] < -0.1) out.push(`${p.name}: y ${p.min[1].toFixed(3)} below -0.1`);
  }
  return out;
}

/** Parts above anchors.top (and a top that isn't the highest part). */
export function aboveTop(m: BuildingModel): string[] {
  const top = m.anchors.top;
  const out = m.parts.filter((p) => p.max[1] > top + 1e-6).map((p) => `${p.name}: ${p.max[1].toFixed(3)} above top ${top.toFixed(3)}`);
  const highest = Math.max(...m.parts.map((p) => p.max[1]));
  if (highest < top - 0.02) out.push(`top ${top.toFixed(3)} is above the highest part ${highest.toFixed(3)}`);
  return out;
}

/**
 * The door rule: anchors.doorTop is DOOR_H (0.6) ±2%; a part named
 * `lintel` (if any) has its underside there (±0.012); the opening is on
 * the line from the centre to `doorNode` (same x ±0.02, same side in z)
 * and at least 0.3 wide; anchors.doorNode equals `doorNode`.
 */
export function doorProblems(m: BuildingModel, doorNode: [number, number, number]): string[] {
  const out: string[] = [];
  const a = m.anchors;
  if (!a.door || a.doorTop === undefined) return ['no door anchor (anchors.door, anchors.doorTop)'];
  if (Math.abs(a.doorTop - DOOR_H) / DOOR_H > 0.02) out.push(`doorTop ${a.doorTop.toFixed(4)} is not ${DOOR_H} ±2%`);
  const lintel = m.parts.find((p) => p.name === 'lintel');
  if (lintel && Math.abs(lintel.min[1] - a.doorTop) > 0.012) out.push(`lintel underside ${lintel.min[1].toFixed(4)} is not at doorTop`);
  if (Math.abs(a.door[0] - doorNode[0]) > 0.02) out.push(`door x ${a.door[0].toFixed(3)} is not the door node's x ${doorNode[0]}`);
  if (Math.sign(a.door[2]) !== Math.sign(doorNode[2])) out.push(`door z ${a.door[2].toFixed(3)} is not on the door node's side (${doorNode[2]})`);
  if (!a.doorNode || a.doorNode.some((v, k) => Math.abs(v - doorNode[k]!) > 1e-6)) out.push(`anchors.doorNode ${JSON.stringify(a.doorNode)} is not ${JSON.stringify(doorNode)}`);
  if (a.doorWidth !== undefined && a.doorWidth < 0.3) out.push(`doorWidth ${a.doorWidth} under 0.3 (a Kin walks in)`);
  return out;
}

/** Cloth parts (mesh 'cloth') with no tribe-masked texture slot on any vertex. */
export function clothWithoutMask(m: BuildingModel): string[] {
  const masked = new Set(MASK_SLOTS.map((s) => SLOTS.indexOf(s)));
  const mat = m.cloth.getAttribute('aMat');
  const part = m.cloth.getAttribute('aPart');
  const ok = new Set<number>();
  if (mat && part) for (let i = 0; i < part.count; i++) if (masked.has(Math.round(mat.getX(i)))) ok.add(part.getX(i));
  return m.parts.map((p, i) => ({ p, i })).filter(({ p, i }) => p.mesh === 'cloth' && !ok.has(i)).map(({ p }) => `${p.name}: cloth with no tribe-masked slot`);
}

/** Every aOrder in 0..1 and the per-vertex attributes complete. */
export function orderProblems(m: BuildingModel): string[] {
  const out: string[] = [];
  for (const g of geosOf(m)) {
    const o = g.getAttribute('aOrder').array as Float32Array;
    for (const v of o) if (v < 0 || v > 1) { out.push(`aOrder ${v} outside 0..1`); break; }
    if (g.getAttribute('aPart').count !== g.getAttribute('position').count) out.push('aPart count differs from position count');
  }
  return out;
}

export interface CheckOptions {
  /** Footprint to fit (default the model's size.footprint). */
  footprint?: [number, number];
  /** Check the door at this node (registry door: true; usually doorNodeOf(id)). */
  doorNode?: [number, number, number];
  /** Seed for the build (default 1). */
  seed?: number;
  /** Stage 14a: parts allowed past the footprint (the Dock's canoe, out on the water where a built one waits). */
  outside?: (p: BuildingPart) => boolean;
}

/**
 * The standard checks as vitest cases, in a describe block named `name`:
 *   checkBuilding('ember_lodge', buildEmberLodge, { doorNode: doorNodeOf('ember_lodge') });
 */
export function checkBuilding(name: string, build: (seed: number) => BuildingModel, o: CheckOptions = {}): void {
  describe(`modelled building ${name}: the standard checks`, () => {
    const m = build(o.seed ?? 1);
    it('has geometry', () => expect(m.solid.getAttribute('position').count).toBeGreaterThan(0));
    it('fits its footprint', () => expect(fitsFootprint(m, o.footprint ?? m.size.footprint, o.outside)).toEqual([]));
    if (o.doorNode) it('has a door one Kin tall at the sim door node', () => expect(doorProblems(m, o.doorNode!)).toEqual([]));
    it('every part touches what it rests on', () => expect(untouchedParts(m)).toEqual([]));
    it('has nothing above its top', () => expect(aboveTop(m)).toEqual([]));
    it('has assembly orders in 0..1', () => expect(orderProblems(m)).toEqual([]));
    it('takes the tribe colour on its cloth', () => expect(clothWithoutMask(m)).toEqual([]));
    it('is built the same way from the same seed', () => expect(hashModel(build(o.seed ?? 1))).toEqual(hashModel(m)));
  });
}
