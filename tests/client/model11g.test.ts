// Stage 11g (M): the Modelled Lodge's geometry, on the CPU.
// - it fits its 3×3 footprint; eaves about 2.0 wide, about 1.7 tall to the feather tips;
// - the door opening is one Kin tall (0.6 steps, within 2%) and 0.36 wide, on the line to the sim's door node;
// - every part touches a part it rests on (gap under 0.01 steps);
// - nothing sits above the feather tips;
// - the lowest skirt's ragged edge clears the door top;
// - the same seed builds the same buffers, another seed different ones;
// - solid normals point outwards (a sanity check on the kit's winding).

import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { buildLodge, DOOR_NODE, KIN_H, LODGE, type LodgeModel, type LodgePart } from '../../src/client/model/lodge';
import { doorPoint, buildingTypeOf, BUILDING_TYPES } from '../../src/sim/buildings';
import { KIN_HEIGHT_MILLI } from '../../src/sim/entities';

const model = buildLodge(1);
const geos = (m: LodgeModel) => [m.solid, m.feathers, m.cloth];

function hashGeo(g: THREE.BufferGeometry): number {
  let h = 2166136261;
  for (const name of Object.keys(g.attributes).sort()) {
    const a = g.getAttribute(name).array as Float32Array;
    const u = new Uint32Array(a.buffer, a.byteOffset, a.length);
    for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i]!, 16777619) >>> 0;
  }
  const idx = g.getIndex()!.array;
  for (let i = 0; i < idx.length; i++) h = Math.imul(h ^ idx[i]!, 16777619) >>> 0;
  return h;
}

/** Vertices and triangles of one part (from whichever mesh it is in). */
function partMesh(m: LodgeModel, index: number) {
  const p = m.parts[index]!;
  const g = p.mesh === 'solid' ? m.solid : p.mesh === 'feathers' ? m.feathers : m.cloth;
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
function pointTri(p: number[], a: number[], b: number[], c: number[]): number {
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

const boxGap = (a: LodgePart, b: LodgePart) => Math.max(0, ...[0, 1, 2].map((k) => Math.max(a.min[k]! - b.max[k]!, b.min[k]! - a.max[k]!)));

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
function gapBetween(m: LodgeModel, ia: number, ib: number): number {
  const A = partMesh(m, ia), B = partMesh(m, ib);
  if (crosses(A, B) || crosses(B, A)) return 0;
  let best = Infinity;
  const one = (P: typeof A, Q: typeof B) => {
    for (const v of P.verts) {
      for (const t of Q.tris) {
        // Quick reject by the triangle's box.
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

describe('stage 11g: the Modelled Lodge', () => {
  it('fits its 3×3 footprint, about 2.0 wide at the eaves and 1.7 tall', () => {
    const t = BUILDING_TYPES[buildingTypeOf('lodge')]!;
    expect(model.size.footprint).toEqual([t.width, t.depth]);
    const halfW = t.width / 2, halfD = t.depth / 2;
    for (const g of geos(model)) {
      g.computeBoundingBox();
      const bb = g.boundingBox!;
      expect(bb.min.x).toBeGreaterThan(-halfW);
      expect(bb.max.x).toBeLessThan(halfW);
      expect(bb.min.z).toBeGreaterThan(-halfD);
      expect(bb.max.z).toBeLessThan(halfD);
      expect(bb.min.y).toBeGreaterThan(-0.1);
    }
    expect(model.size.eaves).toBeGreaterThan(1.9);
    expect(model.size.eaves).toBeLessThan(2.2);
    expect(model.size.height).toBeGreaterThan(1.6);
    expect(model.size.height).toBeLessThan(1.8);
  });

  it('has a door one Kin tall and 0.36 wide, facing the sim door node', () => {
    expect(KIN_H).toBe(KIN_HEIGHT_MILLI / 1000);
    expect(Math.abs(model.anchors.doorTop - 0.6) / 0.6).toBeLessThan(0.02);
    expect(model.anchors.doorWidth).toBeCloseTo(LODGE.door.width, 3);
    // The sim's door node for a facing-0 lodge at (0, 0): straight ahead of the centre.
    const [di, dj] = doorPoint(0, 0, buildingTypeOf('lodge'), 0);
    expect(DOOR_NODE).toEqual([-dj, 0, di]);
    expect(model.anchors.doorNode).toEqual(DOOR_NODE);
    // The opening's centre is on the line from the centre to the door node, in front.
    expect(model.anchors.door[0]).toBeCloseTo(DOOR_NODE[0], 6);
    expect(model.anchors.door[2]).toBeGreaterThan(0);
    // Measured from the geometry: the posts' inner faces and the lintel's underside.
    const P = (n: string) => model.parts.find((p) => p.name === n)!;
    const inner = P('doorPostR').min[0] - P('doorPostL').max[0];
    // Rope wraps stick out of the posts a little; the bare posts' faces are the opening.
    expect(inner).toBeLessThanOrEqual(LODGE.door.width + 1e-6);
    expect(inner).toBeGreaterThan(LODGE.door.width * 0.85);
    expect(Math.abs(P('lintel').min[1] - 0.6)).toBeLessThan(0.012);
    // Nothing solid inside the opening (a Kin walks in): no logs or stones in front between the posts.
    for (const p of model.parts) {
      if (!['log', 'stone'].includes(p.kind)) continue;
      const blocks = p.max[2] > 0.5 && p.min[0] < LODGE.door.width / 2 - 0.01 && p.max[0] > -LODGE.door.width / 2 + 0.01 && p.min[1] < 0.55;
      expect(blocks, p.name).toBe(false);
    }
  });

  it('every part touches a part it rests on', () => {
    const byName = new Map(model.parts.map((p, i) => [p.name, i]));
    const bad: string[] = [];
    model.parts.forEach((p, i) => {
      let best = Infinity;
      for (const s of p.on) {
        if (s === 'ground') { best = Math.min(best, Math.max(0, p.min[1])); continue; }
        const j = byName.get(s);
        expect(j, `${p.name} rests on unknown ${s}`).toBeDefined();
        if (boxGap(p, model.parts[j!]!) > 0.01) continue;
        best = Math.min(best, gapBetween(model, i, j!));
        if (best < 0.01) break;
      }
      if (!(best < 0.01)) bad.push(`${p.name}: ${best.toFixed(4)}`);
    });
    expect(bad).toEqual([]);
  });

  it('has nothing above the feather tips and the eave clears the door', () => {
    const top = model.anchors.featherTop;
    for (const p of model.parts) expect(p.max[1], p.name).toBeLessThanOrEqual(top + 1e-6);
    // The lowest skirt (and its fringe) over the door stays above the opening's top.
    const sk = model.parts.findIndex((p) => p.name === 'skirt0');
    const { verts } = partMesh(model, sk);
    const overDoor = verts.filter((v) => v[2]! > 0.5 && Math.abs(v[0]!) < LODGE.door.width / 2 + 0.05);
    expect(overDoor.length).toBeGreaterThan(0);
    expect(Math.min(...overDoor.map((v) => v[1]!))).toBeGreaterThanOrEqual(model.anchors.doorTop);
  });

  it('assembles in order: stones, walls, door, roof, crown, lantern', () => {
    const ord = (kind: string) => model.parts.filter((p) => p.kind === kind).map((p) => p.order);
    expect(Math.max(...ord('stone'))).toBeLessThan(Math.min(...ord('log')));
    expect(Math.max(...ord('log'))).toBeLessThan(Math.min(...ord('post')));
    expect(Math.max(...ord('post'))).toBeLessThan(Math.min(...ord('skirt')));
    expect(Math.max(...ord('skirt'))).toBeLessThan(Math.min(...ord('feather')));
    expect(Math.max(...ord('lantern'))).toBe(1);
    for (const g of geos(model)) {
      const o = g.getAttribute('aOrder').array as Float32Array;
      for (const v of o) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
      expect(g.getAttribute('aPart').count).toBe(g.getAttribute('position').count);
    }
  });

  it('is built the same way from the same seed', () => {
    const a = buildLodge(1), b = buildLodge(1), c = buildLodge(2);
    expect(geos(a).map(hashGeo)).toEqual(geos(b).map(hashGeo));
    expect(geos(a).map(hashGeo)).not.toEqual(geos(c).map(hashGeo));
  });

  it('has outward normals on its logs and bands', () => {
    const g = model.solid;
    const pos = g.getAttribute('position').array as Float32Array;
    const nrm = g.getAttribute('normal').array as Float32Array;
    const part = g.getAttribute('aPart').array as Float32Array;
    const count: Record<string, [number, number]> = { log: [0, 0], band: [0, 0] };
    for (let i = 0; i < part.length; i++) {
      const p = model.parts[part[i]!]!;
      if (!(p.kind in count)) continue;
      const cx = p.kind === 'log' ? (p.min[0] + p.max[0]) / 2 : 0, cz = p.kind === 'log' ? (p.min[2] + p.max[2]) / 2 : 0;
      const d = (pos[i * 3]! - cx) * nrm[i * 3]! + (pos[i * 3 + 2]! - cz) * nrm[i * 3 + 2]!;
      count[p.kind]![d >= 0 ? 0 : 1]++;
    }
    for (const [k, [good, bad]] of Object.entries(count)) expect(bad / (good + bad), k).toBeLessThan(0.05);
  });
});
