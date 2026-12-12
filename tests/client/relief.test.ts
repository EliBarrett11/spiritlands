// Stage 11c (relief): the relief grid keeps every vertex's uv and plants
// its base, every tree and prop has a depth map (or the fallback), the tree
// relief's distance switch, the Follow rule, and the contact shadow sizes.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import sharp from 'sharp';
import {
  RELIEF_PLANT, RELIEF_VERTEX_SHADER, TREE_RELIEF_GRID, reliefGrid, reliefVertex,
} from '../../src/client/relief/reliefBatch';
import { RELIEF_PROPS, depthSources, fallbackDepth } from '../../src/client/relief/reliefDepth';
import { TREE_RELIEF_FADE, TREE_RELIEF_FAR, followFacing, treeReliefShare } from '../../src/client/relief/reliefView';
import { CONTACT, contactAlpha, contactShadowSize } from '../../src/client/relief/contactShadow';
import { CIRCLE_SPLIT_FAMILY, FAMILIES } from '../../src/client/entityView';
import type { Atlas } from '../../src/client/assets';
import { livingToFrame, type LivingPoint } from '../../src/client/relief/buildingLife';

const root = join(__dirname, '..', '..');
const atlas = JSON.parse(readFileSync(join(root, 'public/assets/atlas.json'), 'utf8')) as Atlas;

const relief = {
  base: new THREE.Vector3(3, 100, -2),
  right: new THREE.Vector3(1, 0, 0),
  tall: new THREE.Vector3(0, 0.8, -0.6),
  toward: new THREE.Vector3(0, 0.6, 0.8),
  width: 1.7, height: 1.6, amp: 0.42,
  uv: [0.25, 0.5, 0.375, 0.625] as const,
  anchorX: 0.49, anchorY: 0,
};

describe('relief grid', () => {
  it('is a 32 x 32 grid for trees', () => {
    const { corners, index } = reliefGrid(TREE_RELIEF_GRID);
    expect(corners.length).toBe(33 * 33 * 2);
    expect(index.length).toBe(32 * 32 * 6);
  });

  it("never changes a vertex's uv, whatever the depth", () => {
    const { corners } = reliefGrid(8);
    const flat = new THREE.Vector3(), pushed = new THREE.Vector3();
    for (let k = 0; k < corners.length; k += 2) {
      const a = reliefVertex(corners[k]!, corners[k + 1]!, relief, () => 0, flat);
      const b = reliefVertex(corners[k]!, corners[k + 1]!, relief, (u, v) => 0.5 + 0.5 * Math.sin(u * 40 + v * 17), pushed);
      expect(b.u).toBe(a.u);
      expect(b.v).toBe(a.v);
    }
    // The shader works out the uv before (and apart from) the push.
    const uvLine = RELIEF_VERTEX_SHADER.split('\n').find((l) => l.includes('vec2 uv ='))!;
    expect(uvLine).not.toMatch(/push|depth/);
    expect(RELIEF_VERTEX_SHADER).toMatch(/vUv = uv;/);
  });

  it('keeps the base planted and pushes only toward the painted viewer', () => {
    const p = new THREE.Vector3(), q = new THREE.Vector3();
    for (let x = 0; x <= 1; x += 0.125) {
      const v = reliefVertex(x, relief.anchorY, relief, () => 1, p);
      expect(v.push).toBe(0);
      const plane = reliefVertex(x, relief.anchorY, relief, () => 0, q);
      expect(v.pos.distanceTo(plane.pos)).toBe(0);
    }
    // Above the planting band, full depth pushes by the full amount, along `toward`.
    const up = reliefVertex(0.5, RELIEF_PLANT * 2, relief, () => 1, p).pos.clone();
    const flat = reliefVertex(0.5, RELIEF_PLANT * 2, relief, () => 0, q).pos.clone();
    const d = up.sub(flat);
    expect(d.length()).toBeCloseTo(relief.amp, 6);
    expect(d.normalize().dot(relief.toward)).toBeCloseTo(1, 6);
  });
});

describe('relief depth', () => {
  it('gives every tree, stump and woodpile a depth map or the fallback', () => {
    const src = depthSources(atlas, ['lodge']);
    for (const id of RELIEF_PROPS) {
      expect(atlas.sprites[id], id).toBeTruthy();
      const s = src.get(id)!;
      expect(s === 'fallback' || s.endsWith('.png'), `${id}: ${s}`).toBe(true);
    }
    expect(src.has('lodge.front')).toBe(true);
  });

  it('takes the pipeline map when the atlas has one', () => {
    const withMap = { ...atlas, sprites: { ...atlas.sprites, tree_pine: { ...atlas.sprites.tree_pine, maps: { depth: 'sprites/tree_pine.depth.png' } } } } as Atlas;
    expect(depthSources(withMap, []).get('tree_pine')).toBe('sprites/tree_pine.depth.png');
  });

  it('builds a fallback that bulges inside the picture and is zero outside', async () => {
    for (const id of ['tree_orange', 'tree_pine']) {
      const file = (atlas.sprites[id] as { file: string }).file;
      const { data, info } = await sharp(join(root, 'public/assets', file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const d = fallbackDepth(data, info.width, info.height);
      let inside = 0, insideMax = 0, outside = 0, outsideSum = 0;
      for (let k = 0; k < d.length; k++) {
        if (data[k * 4 + 3]! > 200) { inside++; insideMax = Math.max(insideMax, d[k]!); } else if (data[k * 4 + 3]! === 0) { outside++; outsideSum += d[k]!; }
        expect(d[k]! >= 0 && d[k]! <= 1).toBe(true);
      }
      expect(inside).toBeGreaterThan(1000);
      expect(insideMax).toBeGreaterThan(0.5);
      // (A little blur spills past the edge; the clear area stays near zero.)
      expect(outsideSum / outside).toBeLessThan(0.05);
    }
  });
});

describe('tree relief distance', () => {
  it('is relief up close, flat past TREE_RELIEF_FAR, with a short fade between', () => {
    expect(treeReliefShare(10)).toBe(1);
    expect(treeReliefShare(TREE_RELIEF_FAR - TREE_RELIEF_FADE)).toBe(1);
    expect(treeReliefShare(TREE_RELIEF_FAR - TREE_RELIEF_FADE / 2)).toBeCloseTo(0.5, 6);
    expect(treeReliefShare(TREE_RELIEF_FAR)).toBe(0);
    expect(treeReliefShare(400)).toBe(0);
    expect(TREE_RELIEF_FADE).toBeLessThan(TREE_RELIEF_FAR / 4);
  });
});

describe('Follow rule', () => {
  it('keeps a relief within 35 degrees of the camera', () => {
    const up = new THREE.Vector3(0, 1, 0);
    const painted = new THREE.Vector3(0, 0, 1);
    const max = THREE.MathUtils.degToRad(35);
    const out = new THREE.Vector3();
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const cam = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
      followFacing(painted, cam, up, max, out);
      expect(out.angleTo(cam)).toBeLessThanOrEqual(max + 1e-6);
      if (painted.angleTo(cam) <= max) expect(out.distanceTo(painted)).toBeLessThan(1e-9);
      expect(Math.abs(out.y)).toBeLessThan(1e-9);
    }
  });
});

describe('contact shadows', () => {
  const cell = 0.5;
  it('hug each footprint, a little inside it', () => {
    for (const fam of FAMILIES) {
      const s = contactShadowSize(fam, cell);
      const [fw, fd] = fam.footprint;
      if (fam.round) {
        expect(s.round).toBe(true);
        expect(s.hx).toBe(s.hy);
        expect(s.hx * 2).toBeLessThanOrEqual(Math.max(fw, fd) * cell);
      } else {
        expect(s.round).toBe(false);
        expect(s.hx).toBeCloseTo((fw / 2) * CONTACT.fit * cell, 9);
        expect(s.hy).toBeCloseTo((fd / 2) * CONTACT.fit * cell, 9);
        expect(s.corner).toBeLessThan(Math.min(s.hx, s.hy));
      }
      // The soft edge reaches past the footprint by less than a cell.
      expect(s.hx + s.blur).toBeLessThan((Math.max(fw, fd) / 2 + 1) * cell);
      expect(s.blur).toBeGreaterThan(0);
    }
    expect(contactShadowSize(CIRCLE_SPLIT_FAMILY, cell).round).toBe(true);
  });

  it('is darkest at the wall, fading to nothing outside', () => {
    const b = 0.2;
    expect(contactAlpha(0, b)).toBeCloseTo(1, 6);
    expect(contactAlpha(b, b)).toBe(0);
    expect(contactAlpha(-b, b)).toBeCloseTo(CONTACT.inner, 6);
    let last = 2;
    for (let d = -b; d <= b; d += b / 10) {
      const a = contactAlpha(d, b);
      if (d > 0) { expect(a).toBeLessThanOrEqual(last + 1e-9); last = a; }
    }
  });
});

describe('living points', () => {
  it("land on the raw picture pixel the art pipeline measured them at", () => {
    let n = 0;
    for (const [id, v] of Object.entries(atlas.views as Record<string, any>)) {
      const raw = v.raw, living = v.living;
      if (!raw || !living) continue;
      const f = { w: v.w, h: v.h, anchor: v.anchor, rawPerPx: v.rawPerPx, angle: THREE.MathUtils.degToRad(raw.angleDeg ?? 55), frontPx: 0, raw };
      for (const p of [...living.smoke, ...living.glowLights] as (LivingPoint & { raw?: [number, number] })[]) {
        if (!p.raw) continue;
        const o = livingToFrame(p, f, { fx: 0, fy: 0 });
        const [x0, y0, x1, y1] = raw.crop;
        expect(x0 + o.fx * (x1 - x0), id).toBeCloseTo(p.raw[0], 0);
        expect(y0 + o.fy * (y1 - y0), id).toBeCloseTo(p.raw[1], 0);
        n++;
      }
    }
    expect(n).toBeGreaterThan(5);
  });
});
