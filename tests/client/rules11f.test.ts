// Stage 11f (R): the Spirit Circle sized from its art and the brown pads gone
// (rules6.ts), CPU only: the stones' outer edge at about 1.7 typical steps
// from the centre at the in-game scale (ShapesView, which calls
// spiritCircleScale), no prayer spot of the sim's ring inside a stone, the
// stones and totem standing tall next to the Lodge (P's extra.heights), and
// no foundation under a finished building in the Relief and Shapes looks.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Building6, Proxy6 } from '../../src/client/proxy/v6';
import { ShapesView } from '../../src/client/proxy/shapesView';
import { drawScaleOf } from '../../src/client/buildingScale'; // 11f(Z)
import { makeType6 } from '../../src/client/proxy/library';
import { CIRCLE_SPLIT_FAMILY, FAMILIES, positionDir } from '../../src/client/entityView';
import { facingVector } from '../../src/client/buildingViews';
import { LOOKS } from '../../src/client/buildings3d';
import { PLANET_RADIUS } from '../../src/client/planetMesh';
import {
  FOUNDATION_LOOKS, PRAYER_PATH_BAND, PRAYER_PATH_DECAL_STEPS, PRAYER_PATH_STEPS, SPIRIT_STONE_STEPS, STONE_RADIUS_FALLBACK,
  foundationShown, placedPoint, spiritCircleScale, stepOfCell, stoneDiscs, stoneRadius, typicalStep,
} from '../../src/client/rules6';
import { createMatch } from '../../src/sim/state';
import { KIND_CIRCLE, nodeCoords, nodeFace, type Entity } from '../../src/sim/entities';
import { prayerSpots } from '../../src/sim/spirit';
import { PRAYER_INNER_TENTHS, PRAYER_OUTER_TENTHS } from '../../src/sim/solid';
import { contactShadowSize, contactShadowSize6, CONTACT } from '../../src/client/relief/contactShadow';

const ROOT = join(__dirname, '../..');
const read = (f: string) => JSON.parse(readFileSync(join(ROOT, f), 'utf8'));
const proxyOf = (id: string) => read(`public/assets/proxies/${id}.json`) as Proxy6;
const atlasViews = read('public/assets/atlas.json').views as Record<string, { structPx: number }>;
const typeOf = (id: string) => makeType6(id, proxyOf(id), read(`public/assets/buildings6/${id}.json`) as Building6);

/** World units per grid cell at planet size n (as EntityView.cell). */
const cellOf = (n: number) => (PLANET_RADIUS * Math.PI) / 2 / (n - 1);

/** The Spirit Circle placed as the game draws it (drawBuilding: 3 cells wide, its picture's sizes) at `dir`, facing `fv`. */
function placeCircle(n: number, dir: THREE.Vector3, fv: THREE.Vector3) {
  const t = typeOf('spirit_circle');
  const view = new ShapesView(new Map([[t.id, t]]));
  const cell = cellOf(n);
  view.cell = cell;
  const ground = dir.clone().multiplyScalar(PLANET_RADIUS);
  const up = dir.clone();
  const camera = new THREE.PerspectiveCamera();
  camera.position.copy(ground).addScaledVector(up, 30).addScaledVector(fv, 20);
  camera.up.copy(up);
  camera.lookAt(ground);
  camera.updateMatrixWorld();
  // Its picture's sizes as registerFamilyArt sets them from the atlas.
  const fam = CIRCLE_SPLIT_FAMILY;
  const structPx = atlasViews.spirit_circle!.structPx;
  const frontPx = ((fam.frontCells ?? 0.6) * structPx) / fam.cells;
  const p = view.placement(t, ground, up, fv, camera, (fam.cells * cell) / structPx, frontPx);
  view.dispose();
  return { t, p, ground, up };
}

/** Distance along the ground (the tangent plane at `up`) between two world points. */
const flatDist = (a: THREE.Vector3, b: THREE.Vector3, up: THREE.Vector3) => {
  const d = a.clone().sub(b);
  return d.addScaledVector(up, -d.dot(up)).length();
};

describe('stage 11f rules: the Spirit Circle sized from its art', () => {
  const proxy = proxyOf('spirit_circle');

  it('reads the stones radius from the proxy, falling back to the 11e stones', () => {
    const r = stoneRadius(proxy);
    const given = (proxy.extra as { stoneRadius?: number } | undefined)?.stoneRadius;
    if (given) expect(r).toBe(given);
    else expect(r).toBe(STONE_RADIUS_FALLBACK);
    const bare = { ...proxy, extra: undefined } as Proxy6;
    expect(stoneRadius(bare)).toBe(STONE_RADIUS_FALLBACK);
    // The radius matches the stones' own footprint from the parts (within a few units).
    const discs = stoneDiscs(proxy);
    expect(discs.length).toBeGreaterThanOrEqual(4);
    const outer = Math.max(...discs.map((s) => Math.hypot(s.x, s.z) + s.r));
    expect(Math.abs(outer - r) / r).toBeLessThan(0.05);
  });

  it('the typical step is about 1.02 cells at n = 64, from the cell size alone', () => {
    const cell = cellOf(64);
    expect(stepOfCell(cell)).toBeCloseTo(typicalStep(64), 9);
    expect(stepOfCell(cell) / cell).toBeGreaterThan(0.95);
    expect(stepOfCell(cell) / cell).toBeLessThan(1.1);
    expect(stepOfCell(1.2345)).toBeCloseTo(1.02 * 1.2345, 9); // no planet size: the fallback
    expect(spiritCircleScale(proxy, cell) * stoneRadius(proxy)).toBeCloseTo(SPIRIT_STONE_STEPS * typicalStep(64), 9);
  });

  for (const n of [32, 64]) {
    // 11f(Z): changed from the prompt's 1.6 to 1.8 steps after Elliott's scale feedback: every building is
    // drawn at buildingScale.ts's factor, the circle too (so it stays about 1.3 times the Lodge's width).
    it(`in game (n = ${n}), the stones reach 1.6 to 1.8 typical steps from the centre, times the drawn-size factor`, () => {
      const dir = new THREE.Vector3(0.3, 0.8, 0.5).normalize();
      const fv = facingVector(0, 1, dir, new THREE.Vector3());
      const { p, up } = placeCircle(n, dir, fv);
      const step = typicalStep(n);
      let outer = 0;
      for (const s of stoneDiscs(proxy)) {
        const c = placedPoint(p, [s.x, 0, s.z]);
        outer = Math.max(outer, flatDist(c, p.origin, up) + s.r * p.scale * p.sx);
      }
      const k = drawScaleOf('spirit_circle');
      expect(outer / step).toBeGreaterThanOrEqual(1.6 * k);
      expect(outer / step).toBeLessThanOrEqual(1.8 * k);
    });
  }

  it("no prayer spot of the sim's ring is inside a stone (or within a unit's half width of one)", () => {
    let checked = 0;
    for (const seed of [1, 3, 8]) {
      const s = createMatch(seed, { wanderers: 0 });
      const n = s.planet.n;
      const step = typicalStep(n);
      const cell = cellOf(n);
      for (const [ti, tribe] of s.tribes.entries()) {
        const circle = s.entities.list.find((e) => e.kind === KIND_CIRCLE && e.tribe === ti) as (Entity & { facing: number }) | undefined;
        if (!circle) throw new Error(`no circle for tribe ${ti}`);
        const dir = positionDir(n, circle.face, circle.x, circle.y, new THREE.Vector3());
        const fv = facingVector(circle.face, circle.facing, dir, new THREE.Vector3());
        const { p, up, ground } = placeCircle(n, dir, fv);
        const stones = stoneDiscs(proxyOf('spirit_circle')).map((d) => ({
          c: placedPoint(p, [d.x, 0, d.z]), r: d.r * p.scale * p.sx,
        }));
        for (const u of prayerSpots(s, tribe)) {
          const face = nodeFace(s.graph, u);
          const [x, y] = nodeCoords(s.graph, u, face);
          const at = positionDir(n, face, x, y, new THREE.Vector3()).multiplyScalar(PLANET_RADIUS);
          const fromCentre = flatDist(at, ground, up) / step;
          expect(fromCentre).toBeGreaterThan(PRAYER_INNER_TENTHS / 10 - 0.15);
          for (const st of stones) expect(flatDist(at, st.c, up) - st.r).toBeGreaterThan(0.3 * cell);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('the worn prayer path is a thin circle at the middle of the prayer ring, outside the stones', () => {
    expect(PRAYER_PATH_STEPS).toBeCloseTo((PRAYER_INNER_TENTHS + PRAYER_OUTER_TENTHS) / 20, 9);
    expect(PRAYER_PATH_DECAL_STEPS * PRAYER_PATH_BAND).toBeCloseTo(PRAYER_PATH_STEPS, 9);
    expect(PRAYER_PATH_STEPS - 0.5).toBeGreaterThan(SPIRIT_STONE_STEPS);
  });
});

describe('stage 11f rules: the Spirit Circle stands tall next to the Lodge', () => {
  const extra = proxyOf('spirit_circle').extra as {
    heights?: { stones: number; totem: number }; lodgeRef?: { wallRoof: number; width: number };
  } | undefined;
  const have = !!(extra?.heights && extra?.lodgeRef);
  // Part P writes extra.heights and extra.lodgeRef (proxy units, both sheets at front-sheet pixels);
  // until its refit lands they are absent and these checks are skipped.
  it.skipIf(!have)('stones about 0.9 and the totem about 1.6 times the Lodge wall and roof (within 15%)', () => {
    const { heights, lodgeRef } = extra!;
    const stones = heights!.stones / lodgeRef!.wallRoof, totem = heights!.totem / lodgeRef!.wallRoof;
    expect(Math.abs(stones / 0.9 - 1)).toBeLessThanOrEqual(0.15);
    expect(Math.abs(totem / 1.6 - 1)).toBeLessThanOrEqual(0.15);
  });
  it.skipIf(have)('(skipped until part P writes extra.heights and extra.lodgeRef)', () => {
    expect(have).toBe(false);
  });
});

describe('stage 11f rules: no brown pads', () => {
  it('no foundation under a finished or charred building in Relief or Shapes; Flat keeps them', () => {
    expect(FOUNDATION_LOOKS).toEqual({ flat: true, relief: false, shapes: false });
    for (const look of LOOKS) {
      for (const stage of ['finished', 'charred']) expect(foundationShown(look, stage), `${look} ${stage}`).toBe(look === 'flat');
      // Sites and frames never had one: they keep their scaffold ground (plot and code site).
      for (const stage of ['site', 'frame']) expect(foundationShown(look, stage), `${look} ${stage}`).toBe(false);
    }
  });

  it('the contact shadow is 1.2 times as dark and ends at the footprint plus 5%', () => {
    expect(CONTACT.strength).toBeCloseTo(0.75 * 1.2, 9);
    expect(CONTACT.fit + CONTACT.blurShare).toBeCloseTo(CONTACT.reach, 9);
    expect(CONTACT.reach).toBeCloseTo(1.05, 9);
    const cell = 0.5;
    for (const fam of FAMILIES) {
      const s = contactShadowSize(fam, cell);
      const [fw, fd] = fam.footprint;
      const halfX = fam.round ? Math.min(Math.max(fw, fd), fam.cells) / 2 : fw / 2;
      const halfY = fam.round ? halfX : fd / 2;
      expect(s.hx + s.blur, fam.finished).toBeLessThanOrEqual(halfX * cell * CONTACT.reach + 1e-9);
      expect(s.hy + s.blur, fam.finished).toBeLessThanOrEqual(halfY * cell * CONTACT.reach + 1e-9);
    }
    for (const id of ['lodge', 'spear_lodge', 'tower', 'spirit_circle', 'dock']) {
      const fp = proxyOf(id).footprint!;
      const s = contactShadowSize6(fp, 0.01, FAMILIES[0]!, 1);
      const hx = fp.shape === 'round' ? fp.r! : fp.w! / 2, hy = fp.shape === 'round' ? fp.r! : fp.d! / 2;
      expect(s.hx + s.blur, id).toBeLessThanOrEqual(hx * 0.01 * CONTACT.reach + 1e-9);
      expect(s.hy + s.blur, id).toBeLessThanOrEqual(hy * 0.01 * CONTACT.reach + 1e-9);
      expect(s.hx + s.blur, id).toBeGreaterThan(hx * 0.01); // it still reaches past the footprint
    }
  });
});
