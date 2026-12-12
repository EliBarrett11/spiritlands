// Stage 11f (Z): buildings drawn smaller than their sim footprints
// (src/client/buildingScale.ts), CPU only. Each building is placed as the game
// places it in the Shapes look: drawBuilding's perPx (its family's `cells`
// times the drawn-size factor) through ShapesView.placement, and its proxy
// geometry (bake6.subdivide) measured in cells. Checks: the Lodge against a
// Kin, every building inside its sim footprint (with the art's known
// overhangs), and the Tower's stand point on its scaled deck.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Building6, Proxy6 } from '../../src/client/proxy/v6';
import { ShapesView } from '../../src/client/proxy/shapesView';
import { makeType6 } from '../../src/client/proxy/library';
import { subdivide } from '../../src/client/proxy/bake6';
import { BUILDING_DRAW_SCALE, drawScaleOf } from '../../src/client/buildingScale';
import { CIRCLE_SPLIT_FAMILY, FAMILIES, type BuildingFamily } from '../../src/client/entityView';
import { placedPoint, typicalStep } from '../../src/client/rules6';
import { PLANET_RADIUS } from '../../src/client/planetMesh';
import { CIRCLE_WIDTH_MILLI, KIN_HEIGHT_MILLI } from '../../src/sim/entities';
import { BUILDING_TYPES } from '../../src/sim/buildings';
import { CIRCLE_SOLID_TENTHS, PRAYER_INNER_TENTHS } from '../../src/sim/solid';

const ROOT = join(__dirname, '../..');
const read = (f: string) => JSON.parse(readFileSync(join(ROOT, f), 'utf8'));
const atlasViews = read('public/assets/atlas.json').views as Record<string, { structPx: number }>;
/** World units per grid cell at planet size n (as EntityView.cell). */
const cellOf = (n: number) => (PLANET_RADIUS * Math.PI) / 2 / (n - 1);
const N = 64;
const CELL = cellOf(N);
const KIN = KIN_HEIGHT_MILLI / 1000; // cells

interface Drawn { id: string; proxy: Proxy6; k: number; pos: number[]; origin: THREE.Vector3 }

/** A building placed as drawBuilding places it (Shapes), `factor` × its 11e size; k = cells per proxy unit. */
function drawn(fam: BuildingFamily, factor = drawScaleOf(fam.finished)): Drawn {
  const id = fam.finished;
  const proxy = read(`public/assets/proxies/${id}.json`) as Proxy6;
  const t = makeType6(id, proxy, read(`public/assets/buildings6/${id}.json`) as Building6);
  const view = new ShapesView(new Map([[id, t]]));
  view.cell = CELL;
  const cells = id === 'spirit_circle' ? CIRCLE_WIDTH_MILLI / 1000 : fam.cells;
  const dir = new THREE.Vector3(0.2, 0.9, 0.3).normalize();
  const ground = dir.clone().multiplyScalar(PLANET_RADIUS);
  const fwd = new THREE.Vector3(1, 0, 0).addScaledVector(dir, -dir.x).normalize();
  const camera = new THREE.PerspectiveCamera();
  camera.position.copy(ground).addScaledVector(dir, 30).addScaledVector(fwd, 20);
  camera.up.copy(dir);
  camera.lookAt(ground);
  camera.updateMatrixWorld();
  const structPx = atlasViews[id]!.structPx;
  // drawBuilding: perPx = cells × cell × drawScaleOf(art) / structPx.
  const perPx = (cells * CELL * factor) / structPx;
  const p = view.placement(t, ground, dir, fwd, camera, perPx, 0);
  // The Spirit Circle ignores perPx (rules6.spiritCircleScale), so apply a test factor by hand.
  const scale = id === 'spirit_circle' ? p.scale * (factor / drawScaleOf(id)) : p.scale;
  view.dispose();
  return { id, proxy, k: scale / CELL, pos: subdivide(proxy as never, 'low').pos, origin: p.origin };
}

/** Proxy bounds (x across, y up, z towards the door) in cells. */
function bounds(d: Drawn, maxY = Infinity) {
  let x0 = Infinity, x1 = -Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < d.pos.length; i += 3) {
    const y = d.pos[i + 1]!;
    if (y > maxY) continue;
    x0 = Math.min(x0, d.pos[i]!); x1 = Math.max(x1, d.pos[i]!); y1 = Math.max(y1, y);
    z0 = Math.min(z0, d.pos[i + 2]!); z1 = Math.max(z1, d.pos[i + 2]!);
  }
  const c = (v: number) => v * d.k;
  return { x0: c(x0), x1: c(x1), top: c(y1), z0: c(z0), z1: c(z1) };
}

/** The highest point of a named part (proxy units), from its definition. */
function partTop(proxy: Proxy6, name: string): number {
  const part = (proxy.parts as { name?: string; lathe?: number[][]; box?: number[] }[]).find((q) => q.name === name);
  if (!part) throw new Error(`no part ${name}`);
  if (part.lathe) return Math.max(...part.lathe.map((q) => q[1]!));
  if (part.box) return part.box[3]!;
  throw new Error(`part ${name}: not a lathe or box`);
}

describe('stage 11f scale: buildings drawn to scale with the units', () => {
  it('one factor, below the 11e size', () => {
    expect(BUILDING_DRAW_SCALE).toBeGreaterThanOrEqual(0.65);
    expect(BUILDING_DRAW_SCALE).toBeLessThanOrEqual(0.85);
    for (const fam of [...FAMILIES, CIRCLE_SPLIT_FAMILY]) expect(drawScaleOf(fam.finished)).toBeLessThan(1);
  });

  // (The art's door is 0.38 of the roof's height, so with the roof in the band the door comes out about a
  // Kin tall, a little under; a door clearly taller than a Kin would put the roof above 2.6 Kin.)
  it("the Lodge's walls and roof stand 2.2 to 2.5 Kin tall, its door about a Kin", () => {
    const fam = FAMILIES[0]!;
    const d = drawn(fam);
    const roof = partTop(d.proxy, 'roof') * d.k, door = partTop(d.proxy, 'door') * d.k;
    expect(roof / KIN).toBeGreaterThanOrEqual(2.2);
    expect(roof / KIN).toBeLessThanOrEqual(2.5);
    expect(door / KIN).toBeGreaterThan(0.85);
    expect(door / KIN).toBeLessThan(1.2);
    // (11e: about 3.3 Kin to the roof's peak, the door 1.24.)
    const old = drawn(fam, 1);
    expect(partTop(old.proxy, 'roof') * old.k / KIN).toBeGreaterThan(3);
    // The feather crown above the peak stays under 3.3 Kin.
    expect(bounds(d).top / KIN).toBeLessThan(3.3);
  });

  it('the Spirit Circle keeps its size against the Lodge (stones about 1.3 times its wall width)', () => {
    const lodge = drawn(FAMILIES[0]!), circle = drawn(CIRCLE_SPLIT_FAMILY);
    const wallR = (read('public/assets/proxies/lodge.json').parts[0].lathe[0][0] as number) * lodge.k;
    const stoneR = (circle.proxy.extra as { stoneRadius?: number })?.stoneRadius ?? 262;
    const ratio = (stoneR * circle.k) / wallR;
    expect(ratio).toBeGreaterThan(1.15);
    expect(ratio).toBeLessThan(1.5);
  });

  // Each building's drawn extent in its footprint's axes (x across, z deep), against the sim footprint
  // (width × depth grid points: W / 2 and D / 2 cells from the middle). Some art reaches past its footprint
  // by design, as in 11e: the War Lodge's yard and back wing and the Balloon Lodge's balloon run deeper
  // (inside the walkway ring, one cell past the footprint, where nothing else may be built), the Dock's
  // pier reaches out over the water, the Tower's pennant flies past the deck (its base, below the
  // deck, is inside) and the Spirit Circle's low front step lies past its solid disc (1.6 steps), short of
  // the prayer ring (2.6 steps).
  const STEP = typicalStep(N) / CELL; // cells
  const DEEPER: Record<string, number> = {
    spear_lodge: 1, balloon_lodge: 1, dock: Infinity, spirit_circle: ((PRAYER_INNER_TENTHS - CIRCLE_SOLID_TENTHS) / 10) * STEP,
  };
  const BASE_ONLY: Record<string, number> = { tower: 440 };
  for (const fam of [...FAMILIES, CIRCLE_SPLIT_FAMILY]) {
    it(`${fam.finished}: drawn inside its sim footprint`, () => {
      const d = drawn(fam);
      const bt = BUILDING_TYPES.find((t) => t.name === fam.finished);
      // (The circle's footprint is its solid disc.)
      const [w, dp] = bt ? [bt.width, bt.depth] : [2 * (CIRCLE_SOLID_TENTHS / 10) * STEP, 2 * (CIRCLE_SOLID_TENTHS / 10) * STEP];
      const b = bounds(d, BASE_ONLY[fam.finished]);
      const eps = 1e-6;
      expect(Math.max(-b.x0, b.x1)).toBeLessThanOrEqual(w / 2 + eps);
      expect(Math.max(-b.z0, b.z1)).toBeLessThanOrEqual(dp / 2 + (DEEPER[fam.finished] ?? 0) + eps);
      // And smaller than 11e drew it.
      const old = bounds(drawn(fam, 1));
      expect(b.top).toBeLessThan(old.top);
    });
  }

  it("a manned Tower's unit stands on the scaled deck", () => {
    const fam = FAMILIES.find((f) => f.finished === 'tower')!;
    const d = drawn(fam);
    const stand = d.proxy.anchors!.stand!;
    const deck = (d.proxy.parts as { name?: string; box?: number[] }[]).find((q) => q.name === 'platform')!.box!;
    // On the deck's floor, inside its edges (proxy units), and at the deck's height in the world.
    expect(stand[0]!).toBeGreaterThan(deck[0]!);
    expect(stand[0]!).toBeLessThan(deck[1]!);
    expect(stand[2]!).toBeGreaterThan(deck[4]!);
    expect(stand[2]!).toBeLessThan(deck[5]!);
    expect(Math.abs(stand[1]! - deck[3]!)).toBeLessThan(2);
    // The world point the game uses (placedPoint on the placement) rises the deck's scaled height.
    const t = makeType6('tower', d.proxy, read('public/assets/buildings6/tower.json') as Building6);
    const view = new ShapesView(new Map([['tower', t]]));
    const up = d.origin.clone().normalize();
    const fwd = new THREE.Vector3(1, 0, 0).addScaledVector(up, -up.x).normalize();
    const cam = new THREE.PerspectiveCamera();
    cam.position.copy(d.origin).addScaledVector(up, 30);
    cam.updateMatrixWorld();
    const perPx = (fam.cells * CELL * drawScaleOf('tower')) / atlasViews.tower!.structPx;
    const p = view.placement(t, d.origin, up, fwd, cam, perPx, 0);
    view.dispose();
    const at = placedPoint(p, stand);
    const rise = at.clone().sub(d.origin).dot(up) / CELL;
    expect(rise).toBeCloseTo(deck[3]! * d.k, 2);
    // Still a good way up: a Kin on it stands clear above the ground, below the roof posts.
    expect(rise / KIN).toBeGreaterThan(2);
  });
});
