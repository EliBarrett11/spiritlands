// Stage 11e (B): the four-view proxies, their baked meshes and view weights
// (tools/proxy6.mjs; contract sections 1, 3 and 4).

import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BIN_FLOATS, bake, chooseViews, FACING_MIN, readBin, subdivide, writeBin } from '../../src/client/proxy/bake6';
import { camDirection, projectRaw, projectView, viewDepth, type RawBlock } from '../../src/client/proxy/projection';
import { proxyPatches, validateProxy, type ProxyFile } from '../../src/client/proxy/proxyFile';
import { IDS } from '../../tools/outlines6.mjs';

const load = (id: string) => JSON.parse(readFileSync(`art/proxies/${id}.json`, 'utf8')) as ProxyFile;
const dot = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => a.x * b.x + a.y * b.y + a.z * b.z;

describe('four-view projection', () => {
  it('equals the 11c projection at azimuth 0 and scale 1', () => {
    const raw: RawBlock = { w: 1254, h: 1254, crop: [177, 135, 1077, 1134], anchorX: 627, anchorRow: 806, angleDeg: 55 };
    const cam = { azimuthDeg: 0, pitchDeg: 55, scale: 1, anchor: [627, 806] as const };
    for (const [x, y, z] of [[0, 0, 0], [120, 300, -50], [-400, 20, 380], [33.3, 412, 9]] as const) {
      const a = projectView(x, y, z, cam), b = projectRaw(x, y, z, raw);
      expect(a[0]).toBeCloseTo(b[0], 9);
      expect(a[1]).toBeCloseTo(b[1], 9);
    }
  });
  it('keeps a point still along its camera direction, and turns with the azimuth', () => {
    const cam = { azimuthDeg: 47, pitchDeg: 53, scale: 1.1, anchor: [300, 400] as const };
    const d = camDirection(cam);
    const a = projectView(50, 80, -30, cam), b = projectView(50 + d.x * 200, 80 + d.y * 200, -30 + d.z * 200, cam);
    expect(b[0]).toBeCloseTo(a[0], 9);
    expect(b[1]).toBeCloseTo(a[1], 9);
    expect(viewDepth(50 + d.x * 200, 80 + d.y * 200, -30 + d.z * 200, cam) - viewDepth(50, 80, -30, cam)).toBeCloseTo(200, 6);
    // A camera moved round towards +x sees the front (+z) on its left.
    const right = { ...cam, azimuthDeg: 90, anchor: [0, 0] as const };
    expect(projectView(0, 0, 100, right)[0]).toBeLessThan(0);
  });
});

describe('version 6 proxies', () => {
  it.each(IDS)('%s is valid, four-view, and equals its public copy', (id) => {
    const p = load(id);
    expect(validateProxy(p)).toEqual([]);
    expect(p.version).toBe(6);
    expect(p.parts.length).toBeGreaterThanOrEqual(4);
    expect(p.parts.length).toBeLessThanOrEqual(16);
    // Cards stand on or above the ground (the Dock's may reach down to the water).
    for (const c of p.cards ?? []) expect(c.pos[1], `${id} ${c.name}`).toBeGreaterThanOrEqual(id === 'dock' ? -60 : 0);
    expect(p.views!.map((v) => v.name)).toEqual(['front', 'right', 'back', 'left']);
    // One shared scale; pitches and azimuths in their fitted ranges.
    for (const v of p.views!) {
      expect(v.scale).toBe(p.views![0]!.scale);
      expect(v.pitchDeg).toBeGreaterThanOrEqual(45);
      expect(v.pitchDeg).toBeLessThanOrEqual(62);
    }
    expect(p.views![0]!.azimuthDeg).toBe(0);
    expect(Math.abs(p.views![2]!.azimuthDeg - 180)).toBeLessThanOrEqual(12);
    for (const c of p.cards ?? []) expect(c.views.length).toBe(4);
    expect(readFileSync(`public/assets/proxies/${id}.json`, 'utf8')).toBe(readFileSync(`art/proxies/${id}.json`, 'utf8'));
    for (const lod of ['high', 'low']) expect(existsSync(`public/assets/proxies/${id}.v6.${lod}.bin`)).toBe(true);
  });
});

describe('baked meshes and view weights', () => {
  it.each(IDS)('%s: every vertex is seen by a view it faces, and the weights sum to 1', (id) => {
    const p = load(id);
    const dirs = p.views!.map((v) => camDirection(v));
    for (const lod of ['low', 'high'] as const) {
      const { vertices, index } = readBin(readFileSync(`public/assets/proxies/${id}.v6.${lod}.bin`));
      const nv = vertices.length / BIN_FLOATS;
      expect(nv).toBeGreaterThan(50);
      expect(index.length % 3).toBe(0);
      for (const i of index) expect(i).toBeLessThan(nv);
      let fallback = 0;
      for (let k = 0; k < nv; k++) {
        const o = k * BIN_FLOATS;
        const n = { x: vertices[o + 3]!, y: vertices[o + 4]!, z: vertices[o + 5]! };
        const a = vertices[o + 6]!, b = vertices[o + 7]!, w = vertices[o + 8]!, edge = vertices[o + 9]!;
        expect(Number.isInteger(a) && Number.isInteger(b) && a >= 0 && a < 4 && b >= 0 && b < 4).toBe(true);
        // As four weights, one per view: never negative, summing to 1; one view alone has no blend.
        const w4 = [0, 0, 0, 0];
        w4[a]! += 1 - w;
        w4[b]! += w;
        expect(Math.min(...w4)).toBeGreaterThanOrEqual(0);
        expect(w4.reduce((s, q) => s + q, 0)).toBeCloseTo(1, 6);
        expect(w).toBeLessThanOrEqual(0.5 + 1e-6);
        if (a === b) expect(w).toBe(0);
        expect(edge).toBeGreaterThanOrEqual(0);
        expect(edge).toBeLessThanOrEqual(1);
        expect(vertices[o + 11]).toBe(0);
        // Seen: the views it takes face it. Undersides no painted camera faces (a balloon's
        // belly) take the one they face most: never a hole.
        if (dirs.some((d) => dot(n, d) > FACING_MIN)) {
          expect(dot(n, dirs[a]!)).toBeGreaterThan(0);
          if (w > 0) expect(dot(n, dirs[b]!)).toBeGreaterThan(0);
        } else {
          // Counted only if a game camera (pitch 45 degrees or more, any azimuth) could
          // see it at all: the underside of a deck or a balloon's belly never shows.
          const flat = Math.hypot(n.x, n.z);
          if (flat * Math.SQRT1_2 + n.y * Math.SQRT1_2 > FACING_MIN) fallback++;
          for (const d of dirs) expect(dot(n, d)).toBeLessThanOrEqual(dot(n, dirs[a]!) + 1e-6);
        }
      }
      expect(fallback / nv).toBeLessThan(0.05);
    }
  });

  it('bakes the same bytes again (deterministic), for the Lodge', () => {
    const p = load('lodge');
    const b = writeBin(bake(p, 'low'));
    expect(Buffer.from(b).equals(readFileSync('public/assets/proxies/lodge.v6.low.bin'))).toBe(true);
  });

  it('gives a face looking straight at a view that view alone', () => {
    for (const id of IDS) {
      const views = load(id).views!;
      const dirs = views.map((v) => camDirection(v));
      dirs.forEach((d, k) => {
        const ch = chooseViews(d, dirs, [true, true, true, true]);
        expect(ch.a, `${id} view ${k}`).toBe(k);
        expect(ch.b).toBe(k);
        expect(ch.w).toBe(0);
      });
    }
    // And through the whole bake: a lone quad square to the right view.
    const p = load('ember_lodge');
    const d = camDirection(p.views![1]!);
    const s1 = { x: d.z, y: 0, z: -d.x }, l1 = Math.hypot(s1.x, s1.z);
    const u = { x: s1.x / l1, y: 0, z: s1.z / l1 };
    const v = { x: d.y * u.z - d.z * u.y, y: d.z * u.x - d.x * u.z, z: d.x * u.y - d.y * u.x };
    const c = (i: number, j: number) => [u.x * i * 100 + v.x * j * 100, 200 + u.y * i * 100 + v.y * j * 100, u.z * i * 100 + v.z * j * 100] as [number, number, number];
    const quad: ProxyFile = { ...p, parts: [{ name: 'q', quad: [c(-1, -1), c(1, -1), c(1, 1), c(-1, 1)] }], cards: [] };
    const baked = bake(quad, 'low');
    for (let k = 0; k < baked.vertices.length; k += BIN_FLOATS) {
      expect(baked.vertices[k + 6]).toBe(1);
      expect(baked.vertices[k + 7]).toBe(1);
      expect(baked.vertices[k + 8]).toBe(0);
    }
  });

  it('subdivides big faces into 16 to 32 cells a side at high, about half at low', () => {
    const p = load('ember_lodge');
    const hi = subdivide(p, 'high'), lo = subdivide(p, 'low');
    expect(hi.pos.length).toBeGreaterThan(lo.pos.length * 2.5);
    expect(proxyPatches(p).length).toBeGreaterThan(5);
  });
});

describe('building anchors', () => {
  it("puts the Tower's standing spot on the platform floor, inside the railing", () => {
    const p = load('tower');
    const stand = p.anchors!.stand!;
    const plat = p.parts.find((q) => q.name === 'platform') as unknown as { box: number[] };
    const [x0, x1, , y1, z0, z1] = plat.box as [number, number, number, number, number, number];
    expect(stand[1]).toBeCloseTo(y1, 0);
    expect(stand[0]).toBeGreaterThan(x0 + (x1 - x0) * 0.3);
    expect(stand[0]).toBeLessThan(x1 - (x1 - x0) * 0.3);
    expect(stand[2]).toBeGreaterThan(z0 + (z1 - z0) * 0.3);
    expect(stand[2]).toBeLessThan(z1 - (z1 - z0) * 0.3);
  });
  it("puts the Dock's slipway end on the water side, opposite its painted door", () => {
    const p = load('dock');
    const { slipEnd, door } = p.anchors!;
    // The painted front (the shed door, +z) faces inland; the slipway runs out the back (−z). The sim's
    // front (its door point, SPOT_SHORE) is over the water, so the art turns 180 degrees: flipFacing.
    expect(door![2]).toBeGreaterThan(0);
    expect(slipEnd![2]).toBeLessThan(-300);
    expect(p.flipFacing).toBe(true);
  });
  it('keeps the Spirit Circle stones inside its prayer ring', () => {
    const p = load('spirit_circle');
    const ring = p.extra!.prayerRing as { stoneOuterR: number; stepsPerUnit: number; innerSteps: number };
    expect(ring.stoneOuterR * ring.stepsPerUnit).toBeLessThanOrEqual(ring.innerSteps);
    expect(ring.stoneOuterR * ring.stepsPerUnit).toBeGreaterThan(ring.innerSteps - 0.3);
  });
  it('places the lodge doors on the painted front', () => {
    for (const id of ['lodge', 'truth_lodge', 'ember_lodge', 'spear_lodge', 'shade_lodge', 'balloon_lodge', 'spirit_circle']) {
      const d = load(id).anchors!.door!;
      expect(d[2], id).toBeGreaterThan(Math.abs(d[0]));
    }
  });
});
