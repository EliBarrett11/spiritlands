// Stage 11e (D): the building rules on the v6 shapes (rules6.ts), CPU only:
// the Tower's standing spot on its deck, the Dock's slipway facing the
// sim's pier, the Balloon Lodge hiding its painted balloon while a built one
// waits, the Spirit Circle's stones inside the prayer ring, the fitted
// foundations, and the rise and burn curves. (11f(R): the circle's size and
// the foundations' looks changed; see rules11f.test.ts.)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Building6, Proxy6 } from '../../src/client/proxy/v6';
import { ShapesView, activeShapes, setBalloonHidden } from '../../src/client/proxy/shapesView';
import { makeType6 } from '../../src/client/proxy/library';
import {
  BALLOON_FAMILY, DOCK_FAMILY, TOWER_FAMILY, buildingDir, positionDir, type BuildingFamily,
} from '../../src/client/entityView';
import { facingVector } from '../../src/client/buildingViews';
import { PLANET_RADIUS } from '../../src/client/planetMesh';
import {
  KNEE_SHARE, PRAYER_CLEAR_CELLS, RISE_S, WAIT_FAR_CELLS, WAIT_NEAR_CELLS, balloonWaitPoint, balloonWaiting, burnState, canoeWaitPoint,
  clearOfStones, foundation6, placedPoint, riseAt, stoneOuterR, towerDeck, typicalStep, updateBalloonMasks, waitWeight,
  spiritCircleScale, // 11f(R)
} from '../../src/client/rules6';
import { BT_DOCK, doorPoint } from '../../src/sim/buildings';
import { KIN_HEIGHT_MILLI } from '../../src/sim/entities';
import { PRAYER_INNER_TENTHS } from '../../src/sim/solid';

const ROOT = join(__dirname, '../..');
const read = (f: string) => JSON.parse(readFileSync(join(ROOT, f), 'utf8'));
const proxyOf = (id: string) => read(`public/assets/proxies/${id}.json`) as Proxy6;
const typeOf = (id: string) => makeType6(id, proxyOf(id), read(`public/assets/buildings6/${id}.json`) as Building6);
const atlasViews = read('public/assets/atlas.json').views as Record<string, { structPx: number; rawPerPx: number }>;

const N = 64;
const CELL = (PLANET_RADIUS * Math.PI) / 2 / (N - 1);

/** Proxy units per cell for a family (as ShapesView sizes it from the flat picture). */
function unitsPerCell(fam: BuildingFamily, t = typeOf(fam.finished)): number {
  const structPx = atlasViews[fam.finished]!.structPx;
  return (structPx * t.flatRawPerPx) / (fam.cells * (t.proxy.views[0]!.scale || 1));
}

/** Places building `id` of family `fam` at the footprint of (face, i, j, facing), as the game does, seen from above its front. */
function place(fam: BuildingFamily, face: number, i: number, j: number, btype: number, facing: number) {
  const t = typeOf(fam.finished);
  const view = new ShapesView(new Map([[t.id, t]]));
  view.cell = CELL;
  const dir = buildingDir(N, face, i, j, btype, facing, new THREE.Vector3());
  const ground = dir.clone().multiplyScalar(PLANET_RADIUS);
  const up = dir.clone();
  const fv = facingVector(face, facing, up, new THREE.Vector3());
  const camera = new THREE.PerspectiveCamera();
  camera.position.copy(ground).addScaledVector(up, 30).addScaledVector(fv, 20);
  camera.up.copy(up);
  camera.lookAt(ground);
  camera.updateMatrixWorld();
  const structPx = atlasViews[fam.finished]!.structPx;
  const p = view.placement(t, ground, up, fv, camera, (fam.cells * CELL) / structPx, 0);
  return { t, p, dir, up, fv, ground };
}

describe('stage 11e rules: the Tower', () => {
  const proxy = proxyOf('tower');
  const { stand, railGap } = towerDeck(proxy);

  it("the standing spot is on the deck's floor, inside the railing", () => {
    expect(stand).not.toBeNull();
    const deck = proxy.parts.find((q) => q.name === 'platform') as unknown as { box: number[] };
    const [x0, x1, , y1, z0, z1] = deck.box as [number, number, number, number, number, number];
    expect(Math.abs(stand![1] - y1)).toBeLessThan(1);
    expect(stand![0]).toBeGreaterThan(x0);
    expect(stand![0]).toBeLessThan(x1);
    expect(stand![2]).toBeGreaterThan(z0);
    expect(stand![2]).toBeLessThan(z1);
    const rail = proxy.parts.find((q) => q.name === 'railing') as unknown as { ring: { outer: number[][] }; x?: number; z?: number; sz?: number };
    const half = rail.ring.outer[0]![0]! / Math.SQRT2; // a square ring: its corners on the outer radius
    expect(Math.abs(stand![0] - (rail.x ?? 0))).toBeLessThan(half);
    expect(Math.abs(stand![2] - (rail.z ?? 0))).toBeLessThan(half * (rail.sz ?? 1));
  });

  it('the railing is open below the knee of the unit standing there', () => {
    const kinUnits = (KIN_HEIGHT_MILLI / 1000) * unitsPerCell(TOWER_FAMILY);
    expect(railGap).toBeGreaterThan(KNEE_SHARE * kinUnits);
  });

  it('placed in the world, the spot is up on the platform, over the footprint', () => {
    const { p, ground, up } = place(TOWER_FAMILY, 0, 20, 20, 5, 1);
    const w = placedPoint(p, stand!);
    const h = w.clone().sub(ground).dot(up);
    expect(h / CELL).toBeGreaterThan(1.5);
    expect(h / CELL).toBeLessThan(3);
    expect(w.clone().sub(ground).addScaledVector(up, -h).length()).toBeLessThan(0.5 * CELL);
  });
});

describe('stage 11e rules: the Dock', () => {
  const proxy = proxyOf('dock');

  it('has no 11c back-pinning left (no part takes a fixed picture)', () => {
    for (const part of proxy.parts) expect((part as { tex?: string }).tex).toBeUndefined();
    expect(proxy.flipFacing).toBe(true);
  });

  it("the slipway's open end faces the water (the sim's pier), the shed door faces inland, at every facing", () => {
    for (let facing = 0; facing < 4; facing++) {
      const i = 20, j = 24;
      const { p, dir, t } = place(DOCK_FAMILY, 2, i, j, BT_DOCK, facing);
      const [pi, pj] = doorPoint(i, j, BT_DOCK, facing);
      const pier = positionDir(N, 2, pi * 65536, pj * 65536, new THREE.Vector3());
      const toPier = pier.sub(dir).multiplyScalar(PLANET_RADIUS);
      const centre = p.origin;
      const slip = placedPoint(p, t.proxy.anchors!.slipEnd!).sub(centre);
      const door = placedPoint(p, t.proxy.anchors!.door!).sub(centre);
      expect(slip.dot(toPier)).toBeGreaterThan(0);
      expect(door.dot(toPier)).toBeLessThan(0);
      // The new canoe waits further out than the slipway's end, along it.
      const wait = canoeWaitPoint(t.proxy, p, 1.9 * CELL)!.sub(centre);
      expect(wait.dot(toPier)).toBeGreaterThan(slip.dot(toPier) + 0.5 * CELL);
    }
  });

  it("its foundation sits under the shed, not the slipway", () => {
    const f = foundation6(proxy)!;
    const slipZ = proxy.anchors!.slipEnd![2];
    expect(f.round).toBe(false);
    expect(Math.abs(f.cz - slipZ)).toBeGreaterThan(Math.abs(f.cz) + f.hz * 0.5);
    expect(f.cz + f.hz).toBeGreaterThan(proxy.anchors!.door![2] - 1);
  });
});

describe('stage 11e rules: the Balloon Lodge', () => {
  it('a new balloon waits on the ground in front of the ramp', () => {
    const { p, t } = place(BALLOON_FAMILY, 1, 30, 30, 8, 2);
    const door = placedPoint(p, t.proxy.anchors!.door!);
    const wait = balloonWaitPoint(t.proxy, p, CELL)!;
    expect(wait.clone().sub(p.origin).dot(p.fwd)).toBeGreaterThan(door.clone().sub(p.origin).dot(p.fwd));
  });

  it('hides its painted balloon while a built balloon waits, and shows it once it leaves', () => {
    const t = typeOf('balloon_lodge');
    const view = new ShapesView(new Map([[t.id, t]]));
    view.register();
    expect(activeShapes()).toBe(view);
    const hidden = new Set<number>();
    const LODGE = 42;
    const frame = (o: { idle: boolean; alt: number; distCells: number } | null) => {
      const waiting = new Set<number>();
      if (o && balloonWaiting(o)) waiting.add(LODGE);
      updateBalloonMasks(waiting, hidden, setBalloonHidden);
      return view.stateOf(LODGE).balloonHidden;
    };
    expect(frame(null)).toBe(false); // none built yet: the painted one shows
    expect(frame({ idle: true, alt: 0, distCells: 0 })).toBe(true); // built, waiting
    expect(frame({ idle: true, alt: 0, distCells: 0.3 })).toBe(true);
    expect(frame({ idle: false, alt: 0, distCells: 0.5 })).toBe(false); // off it goes
    expect(frame({ idle: true, alt: 2, distCells: 3 })).toBe(false); // flying elsewhere
    expect(frame(null)).toBe(false);
    view.dispose();
  });

  it('a waiting vehicle slides smoothly back to its own place as it leaves', () => {
    expect(waitWeight(0)).toBe(1);
    expect(waitWeight(WAIT_NEAR_CELLS)).toBe(1);
    expect(waitWeight(WAIT_FAR_CELLS)).toBe(0);
    let last = 1;
    for (let d = 0; d <= WAIT_FAR_CELLS + 0.5; d += 0.05) {
      const w = waitWeight(d);
      expect(w).toBeLessThanOrEqual(last + 1e-12);
      expect(last - w).toBeLessThan(0.1);
      last = w;
    }
  });
});

describe('stage 11e rules: the Spirit Circle', () => {
  const proxy = proxyOf('spirit_circle');
  // 11f(R): the circle is now sized from its art (spiritCircleScale: stones at 1.7 steps), so the
  // sim's ring is well outside the stones rather than just outside them (rules11f.test.ts).
  it("the sim's prayer ring lies outside the stones", () => {
    const r = stoneOuterR(proxy)!;
    const stones = r * spiritCircleScale(proxy, CELL);
    const ring = (PRAYER_INNER_TENTHS / 10) * typicalStep(N);
    expect(ring).toBeGreaterThan(stones + PRAYER_CLEAR_CELLS * CELL);
  });

  it('a praying unit drawn inside the stones is moved out to their edge', () => {
    const up = new THREE.Vector3(0, 1, 0), centre = new THREE.Vector3(0, 100, 0);
    const pos = clearOfStones(new THREE.Vector3(1, 100, 1), centre, up, 3);
    expect(Math.hypot(pos.x, pos.z)).toBeCloseTo(3, 9);
    const out = clearOfStones(new THREE.Vector3(4, 100, 0), centre, up, 3);
    expect(out.x).toBe(4);
  });
});

describe('stage 11e rules: foundations, rising and burning', () => {
  it('round shapes get a round foundation, the rest their footprint', () => {
    for (const id of ['lodge', 'truth_lodge', 'spirit_circle', 'campfire', 'balloon_lodge']) {
      const f = foundation6(proxyOf(id))!;
      expect(f.round, id).toBe(true);
      expect(f.hx, id).toBe(f.hz);
    }
    for (const id of ['ember_lodge', 'spear_lodge', 'shade_lodge', 'tower']) {
      const f = foundation6(proxyOf(id))!;
      expect(f.round, id).toBe(false);
      expect(f.hx * f.hz, id).toBeGreaterThan(0);
    }
  });

  it('a finished building rises from nothing to whole over RISE_S', () => {
    expect(riseAt(0)).toBe(0);
    expect(riseAt(RISE_S)).toBe(1);
    expect(riseAt(-99)).toBe(1); // finished long before (a loaded game): standing
    let last = 0;
    for (let s = 0; s <= RISE_S; s += RISE_S / 20) {
      expect(riseAt(s)).toBeGreaterThanOrEqual(last);
      last = riseAt(s);
    }
  });

  it('burning darkens with the fire, then the ruin is charred', () => {
    expect(burnState(0.3, 0.85)).toEqual({ level: 0.3, charred: false });
    expect(burnState(0.9, 0.85)).toEqual({ level: 0.9, charred: true });
    expect(burnState(1.6, 0.85)).toEqual({ level: 1, charred: true });
    expect(burnState(0, 0.85, true)).toEqual({ level: 1, charred: true });
  });
});
