// Stage 11: plots lined up with the camera's turn (not the grid), and the
// sprites' two-layer depth fill. (11h: the building pictures, their ground
// splits and the foundations are gone with the Flat look; plots are the
// sim footprint, round for the round buildings.)
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { alignedPlot, plotOf } from '../../src/client/entityView';
import { fillDepth } from '../../src/client/spriteAtlas';
import { BUILDING_TYPES } from '../../src/sim/buildings';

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

describe('plots', () => {
  it("are every type's sim footprint, round for the round buildings", () => {
    BUILDING_TYPES.forEach((t, k) => {
      const p = plotOf(k);
      expect(p.footprint).toEqual([t.width, t.depth]);
      expect(p.round, t.name).toBe(t.name === 'truth_lodge' || t.name === 'campfire');
    });
  });
});

describe('two layers', () => {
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
