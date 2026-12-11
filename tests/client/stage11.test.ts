// Stage 11: plots and foundations lined up with the picture (the camera's
// turn, not the grid), foundations on and off with their constant, and the
// two-layer split (ground and upright) of every building picture.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import {
  CIRCLE_SPLIT_FAMILY, FAMILIES, FOUNDATIONS, alignedPlot, defaultSplit, foundationKind, registerFamilyArt, BUILDING_ART,
} from '../../src/client/entityView';
import { fillDepth, type PackedAtlas } from '../../src/client/spriteAtlas';
import { DECAL_ASH_RING, DECAL_FOUNDATION, DECAL_FOUNDATION_ROUND, DECAL_MUD_BANK } from '../../src/client/spriteBatch';

const atlasJson = JSON.parse(readFileSync(join(__dirname, '..', '..', 'public/assets/atlas.json'), 'utf8'));

/** The grid's axes at a point on the planet (up = +y here), turned `grid` radians. */
function axes(grid: number) {
  const up = new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3(Math.cos(grid), 0, Math.sin(grid));
  const depth = new THREE.Vector3().crossVectors(side, up).normalize();
  return { up, side, depth };
}

describe('plots follow the camera', () => {
  it("lie along the camera's right at every camera turn", () => {
    const { up, side, depth } = axes(0.3);
    for (let k = 0; k < 16; k++) {
      const turn = (k / 16) * Math.PI * 2;
      const right = new THREE.Vector3(Math.cos(turn), 0.2, Math.sin(turn));
      const axis = new THREE.Vector3();
      alignedPlot(up, side, depth, right, 3, 3, false, axis);
      const flat = right.clone().setY(0).normalize();
      expect(axis.dot(flat)).toBeCloseTo(1, 6);
      expect(Math.abs(axis.dot(up))).toBeLessThan(1e-9);
    }
  });

  it('give a square building a square plot that covers its footprint at every turn', () => {
    const { up, side, depth } = axes(0);
    for (const turn of [0, 0.2, Math.PI / 4, 1.1, 2.5]) {
      const right = new THREE.Vector3(Math.cos(turn), 0, Math.sin(turn));
      const axis = new THREE.Vector3();
      const { hx, hy } = alignedPlot(up, side, depth, right, 3, 3, false, axis);
      expect(hx).toBeCloseTo(hy, 9);
      const across = new THREE.Vector3().crossVectors(up, axis);
      // Every corner of the 3 x 3 footprint lies inside the plot.
      for (const [a, b] of [[1.5, 1.5], [1.5, -1.5], [-1.5, 1.5], [-1.5, -1.5]]) {
        const c = side.clone().multiplyScalar(a).addScaledVector(depth, b);
        expect(Math.abs(c.dot(axis))).toBeLessThanOrEqual(hx + 1e-9);
        expect(Math.abs(c.dot(across))).toBeLessThanOrEqual(hy + 1e-9);
      }
    }
    // Lined up with the grid it is exactly the footprint; turned 45 degrees, its outline.
    expect(alignedPlot(up, side, depth, side, 3, 3, false, new THREE.Vector3()).hx).toBeCloseTo(1.5, 9);
    const diag = side.clone().add(depth).normalize();
    expect(alignedPlot(up, side, depth, diag, 3, 3, false, new THREE.Vector3()).hx).toBeCloseTo(1.5 * Math.SQRT2, 9);
  });

  it('give a round building a round plot that covers its footprint', () => {
    const { up, side, depth } = axes(0);
    const { hx, hy } = alignedPlot(up, side, depth, side, 2, 2, true, new THREE.Vector3());
    expect(hx).toBe(hy);
    expect(hx).toBeCloseTo(Math.SQRT2, 9);
  });
});

describe('foundations', () => {
  it('are on by default, and off with the constant', () => {
    expect(FOUNDATIONS).toBe(true);
    for (const fam of FAMILIES) {
      expect(foundationKind(fam)).not.toBeNull();
      expect(foundationKind(fam, false)).toBeNull();
    }
  });
  it('are packed dirt, a ring of ash at the Campfire and a muddy bank at the Dock', () => {
    const kinds = FAMILIES.map((f) => foundationKind(f));
    expect(kinds[0]).toBe(DECAL_FOUNDATION);
    expect(kinds[6]).toBe(DECAL_ASH_RING);
    expect(kinds[7]).toBe(DECAL_MUD_BANK);
    expect(kinds[3]).toBe(DECAL_FOUNDATION_ROUND);
  });
});

describe('two layers for every building', () => {
  // registerFamilyArt sets each picture's scale from the atlas (as the game does).
  const viewSets = new Map(Object.entries(atlasJson.views as Record<string, { structPx?: number }>));
  registerFamilyArt({ viewSets } as unknown as PackedAtlas);

  it('every building picture has a ground split inside its frame', () => {
    for (const fam of [...FAMILIES, CIRCLE_SPLIT_FAMILY]) {
      const vs = atlasJson.views[fam.finished];
      expect(vs, fam.finished).toBeTruthy();
      const anchorX = vs.anchor[0] / vs.w, anchorY = (vs.h - vs.anchor[1]) / vs.h;
      const s = defaultSplit(vs.w, vs.h, anchorX, anchorY, BUILDING_ART[fam.finished]?.structPx ?? vs.w, fam);
      // Its outline starts near the picture's bottom and leaves an upright part above it.
      expect(s.rx, fam.finished).toBeGreaterThan(vs.w * 0.2);
      expect(s.ry, fam.finished).toBeGreaterThan(0);
      expect(s.cy - s.ry, fam.finished).toBeLessThan(vs.h * 0.25);
      expect(s.cy + s.ry, fam.finished).toBeLessThan(vs.h);
      expect(s.round).toBe(!!fam.round);
    }
  });

  it('every building picture carries its tuned split in the atlas (from art/manifest.json)', () => {
    for (const fam of [...FAMILIES, CIRCLE_SPLIT_FAMILY]) {
      const g = atlasJson.views[fam.finished].ground;
      expect(g, fam.finished).toBeTruthy();
      for (const k of ['cx', 'cy', 'rx', 'ry']) expect(g[k], `${fam.finished}.${k}`).toBeGreaterThan(0);
      expect(g.cy + g.ry, fam.finished).toBeLessThan(1);
      expect(!!g.round, fam.finished).toBe(!!fam.round);
    }
  });

  it('upright pixels stand on the far edge of the ground layer; ground pixels on themselves', () => {
    // A 4 x 10 frame, fully opaque; the ground outline covers rows 0..4 (cy 2.5, ry 2.5).
    const W = 4, H = 10;
    const px = new Uint8Array(W * H * 4).fill(255);
    const out = new Uint8Array(W * H * 4);
    fillDepth(px, out, W, 0, 0, W, H, { cx: 2, cy: 2.5, rx: 2, ry: 2.5, round: false });
    const r = (x: number, y: number) => out[(y * W + x) * 4]! / 255 * H;
    expect(r(1, 2)).toBeCloseTo(0, 1); // ground: on itself
    expect(r(1, 8)).toBeCloseTo(3, 1); // upright: 3 rows down to the outline's top (row 5)
    expect(out[(9 * W + 1) * 4 + 2]).toBe(255); // has data
  });
});
