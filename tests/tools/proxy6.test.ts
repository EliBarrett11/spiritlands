// Stage 11e (B): the four-view proxies, their baked meshes and view weights
// (tools/proxy6.mjs; contract sections 1, 3 and 4).

import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BIN_FLOATS, bake, chooseViews, FACING_MIN, readBin, subdivide, writeBin } from '../../src/client/proxy/bake6';
import { camDirection, projectRaw, projectView, viewDepth, type RawBlock } from '../../src/client/proxy/projection';
import { MAX_PARTS, proxyPatches, validateProxy, type ProxyFile } from '../../src/client/proxy/proxyFile';
import { IDS } from '../../tools/outlines6.mjs';
import { AZ_WINDOW, LODGE_CELLS, LODGE_STRUCT_PX, PITCH_RANGE, SPIRIT_STONE_STEPS, STEP_CELLS } from '../../tools/proxy6.mjs';
import { SPIRIT_STONE_STEPS as RULES_STONE_STEPS, spiritCircleScale, stepOfCell } from '../../src/client/rules6';
import { LODGE_FAMILY } from '../../src/client/entityView';
import { PLANET_RADIUS } from '../../src/client/planetMesh';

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
    expect(p.parts.length).toBeLessThanOrEqual(MAX_PARTS);
    // Stage 11f: no camera-facing cards; the field stays, empty, for old readers.
    expect(p.cards).toEqual([]);
    expect(p.views!.map((v) => v.name)).toEqual(['front', 'right', 'back', 'left']);
    // One shared scale and one shared pitch (50 to 60 degrees; the Spirit Circle's is 55).
    for (const v of p.views!) {
      expect(v.scale).toBe(p.views![0]!.scale);
      expect(v.pitchDeg).toBe(p.views![0]!.pitchDeg);
    }
    expect(p.views![0]!.pitchDeg).toBeGreaterThanOrEqual(PITCH_RANGE[0]);
    expect(p.views![0]!.pitchDeg).toBeLessThanOrEqual(PITCH_RANGE[1]);
    if (id === 'spirit_circle') expect(p.views![0]!.pitchDeg).toBe(55);
    // Azimuths within 20 degrees of 0, ±45 and 180 (the round Lodge, Truth Lodge and Campfire: ±90).
    const side = ['lodge', 'truth_lodge', 'campfire'].includes(id) ? 90 : 45;
    const nominal = [0, side, 180, -side];
    expect(p.views![0]!.azimuthDeg).toBe(0);
    p.views!.forEach((v, k) => expect(Math.abs(v.azimuthDeg - nominal[k]!), `${id} view ${k}`).toBeLessThanOrEqual(AZ_WINDOW + 1e-9));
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

describe('stage 11f: the old cards as fixed parts', () => {
  it.each(IDS)('%s: every double-sided quad is baked as two faces with opposite normals; sway edges are on the pole', (id) => {
    const p = load(id);
    const { vertices } = readBin(readFileSync(`public/assets/proxies/${id}.v6.low.bin`));
    p.parts.forEach((q, i) => {
      if (!('quad' in q) || !q.double) return;
      let pos = 0, neg = 0;
      const n0 = (() => {
        const [a, b, c] = q.quad as unknown as number[][];
        const u = [b![0]! - a![0]!, b![1]! - a![1]!, b![2]! - a![2]!], v = [c![0]! - a![0]!, c![1]! - a![1]!, c![2]! - a![2]!];
        return { x: u[1]! * v[2]! - u[2]! * v[1]!, y: u[2]! * v[0]! - u[0]! * v[2]!, z: u[0]! * v[1]! - u[1]! * v[0]! };
      })();
      for (let k = 0; k < vertices.length; k += BIN_FLOATS) {
        if (vertices[k + 10] !== i) continue;
        const d = dot({ x: vertices[k + 3]!, y: vertices[k + 4]!, z: vertices[k + 5]! }, n0);
        if (d > 0) pos++; else if (d < 0) neg++;
      }
      expect(pos, `${id} ${q.name}`).toBeGreaterThan(0);
      expect(neg, `${id} ${q.name}`).toBe(pos);
    });
    for (const q of p.parts) if (q.swayEdge) expect(q.role).toBe('pennant');
  });
  it('turns each card into its geometry: feather stars, lanterns on arms or posts, a pennant, the crest', () => {
    const roles = (id: string) => load(id).parts.map((q) => q.role).filter(Boolean);
    const count = (id: string, r: string) => roles(id).filter((q) => q === r).length;
    for (const id of ['lodge', 'shade_lodge', 'dock', 'balloon_lodge']) expect(count(id, 'star'), id).toBe(3);
    expect(count('spirit_circle', 'star')).toBe(6); // the headdress and the altar flame
    expect(count('tower', 'star')).toBe(3); // the pennant's plume
    expect(count('spear_lodge', 'crest')).toBe(2);
    for (const id of ['lodge', 'tower', 'dock']) expect(count(id, 'arm'), id).toBe(1);
    for (const id of ['lodge', 'tower', 'dock']) expect(count(id, 'lantern'), id).toBe(1);
    for (const id of ['balloon_lodge', 'spirit_circle']) expect(count(id, 'lantern'), id).toBe(2);
    expect(count('tower', 'pennant')).toBe(1);
    // The JSON lists each part's kind for the bake's charts.
    for (const id of IDS) {
      const p = load(id);
      const types = (p.extra as { partTypes: { name: string; kind: string }[] }).partTypes;
      expect(types.map((t) => t.name)).toEqual(p.parts.map((q) => q.name));
      for (const t of types) expect(t.kind).toBeTruthy();
    }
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
  it('sizes the Spirit Circle against the Lodge (stage 11f, Part 3)', () => {
    const p = load('spirit_circle');
    const ex = p.extra as {
      stoneRadius: number; heights: { stones: number; totem: number }; heightsProxy: { stones: number; totem: number };
      lodgeRef: { wallRoof: number; width: number }; ratios: { stones: number; totem: number; unitScale: number };
    };
    const ring = p.extra!.prayerRing as { stoneOuterR: number };
    expect(ex.stoneRadius).toBeCloseTo(ring.stoneOuterR, -1);
    // The Lodge reference is the Lodge proxy's own.
    const lodge = load('lodge');
    const roofTop = Math.max(...(lodge.parts.find((q) => q.name === 'roof') as unknown as { lathe: number[][] }).lathe.map((q) => q[1]!));
    expect(ex.lodgeRef.wallRoof).toBeCloseTo(roofTop, 0);
    // The tool's in-game sizes are the game's: the circle's world units per proxy unit (rules6) over the Lodge's (its family's cells over its picture).
    expect(SPIRIT_STONE_STEPS).toBe(RULES_STONE_STEPS);
    expect(LODGE_CELLS).toBe(LODGE_FAMILY.cells);
    const atlas = JSON.parse(readFileSync('public/assets/atlas.json', 'utf8')) as { views: Record<string, { structPx: number }> };
    expect(LODGE_STRUCT_PX).toBe(atlas.views.lodge!.structPx);
    const lodgeB6 = JSON.parse(readFileSync('public/assets/buildings6/lodge.json', 'utf8')) as { flatInfo: { rawPerPx: number } };
    for (const n of [32, 64, 128]) {
      const cell = (PLANET_RADIUS * Math.PI) / 2 / (n - 1);
      expect(stepOfCell(cell) / cell).toBeCloseTo(STEP_CELLS, 2);
      const lodgePerUnit = ((LODGE_FAMILY.cells * cell) / atlas.views.lodge!.structPx / lodgeB6.flatInfo.rawPerPx) * (lodge.views![0]!.scale || 1);
      expect(spiritCircleScale(p as never, cell) / lodgePerUnit).toBeCloseTo(ex.ratios.unitScale, 2);
    }
    // heights are in Lodge proxy units as seen in game (the circle's own units times unitScale), so heights / wallRoof is the in-game ratio.
    expect(ex.heights.stones).toBeCloseTo(ex.heightsProxy.stones * ex.ratios.unitScale, 0);
    expect(ex.heights.totem).toBeCloseTo(ex.heightsProxy.totem * ex.ratios.unitScale, 0);
    expect(ex.ratios.stones).toBeCloseTo(ex.heights.stones / ex.lodgeRef.wallRoof, 2);
    expect(Math.abs(ex.ratios.stones / 0.9 - 1)).toBeLessThanOrEqual(0.15);
    expect(Math.abs(ex.ratios.totem / 1.6 - 1)).toBeLessThanOrEqual(0.15);
    // The stones and the totem are parts, standing at the heights given.
    const tops = p.parts.filter((q) => /^stone/.test(q.name ?? '')).map((q) => Math.max(...(q as unknown as { lathe: number[][] }).lathe.map((r) => r[1]!)));
    expect(tops.length).toBe(6);
    for (const t of tops) expect(t).toBeCloseTo(ex.heightsProxy.stones, 0);
    // Its footprint (and so its contact shadow) is the floor's radius, not the steps' or lantern posts' reach.
    const floorR = Math.max(...(p.parts.find((q) => q.name === 'floor') as unknown as { lathe: number[][] }).lathe.map((r) => r[0]!));
    expect(p.footprint).toEqual({ shape: 'round', r: Math.round(floorR) });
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
