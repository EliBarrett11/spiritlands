// Stage 11h (H): every building is its model, in the game (CPU, fast).
// - every sim type (and the Spirit Circle) has a real model, never the placeholder;
// - door heights, nothing floating and the same model from the same seed, for every type;
// - stability (11g's test for the Lodge, for every type): every 5° round and
//   at three zooms nothing on the model depends on the camera;
// - the far version: fewer parts, one mesh, deterministic;
// - the Tower unit on its stand, the Dock's pier out front, the Balloon
//   Lodge's (and Dock's) hidden parts while a vehicle waits;
// - the Spirit Circle fits inside the prayer ring, praying units outside its stones;
// - nothing loads a building asset from a removed folder;
// - the ghost and a portrait for every type.
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { BUILDING_TYPES } from '../../src/sim/buildings';
import { PLANET_N } from '../../src/sim/planet';
import { PLANET_RADIUS } from '../../src/client/planetMesh';
import { BUILDING_MODELS, MODEL_IDS, modelEntry, modelFootprint } from '../../src/client/model/registry';
import { doorNodeOf, SPIRIT_CIRCLE } from '../../src/client/model/building';
import { BALLOON_PARTS } from '../../src/client/model/buildings/balloon_lodge';
import { DOCK_LAND_DOOR } from '../../src/client/model/buildings/dock';
import {
  DEFAULT_MODEL_LOOKUP, LOW_DETAIL_CELLS, MODEL_SCALE, ModelBuildingView, hideableParts, lodgePlacement, lowDetailDrops, modelGeometries,
  modelWorldPerStep, placementMatrix,
} from '../../src/client/model/lodgeView';
import {
  PRAYER_CLEAR_CELLS, balloonWaitPoint, canoeWaitPoint, circleStoneRadius, clearOfStones, towerDeck, towerStandPoint, typicalStep,
  vehicleWaiting,
} from '../../src/client/model/buildingRules';
import { createModelMaterial, TEXELS_PER_STEP } from '../../src/client/model/pixelLook';
import { PORTRAIT_PX, portraitCells, portraitFrame } from '../../src/client/model/portraits';
import { doorProblems, hashModel, untouchedParts } from './modelChecks';

const root = join(__dirname, '..', '..');
const CELL = (PLANET_RADIUS * Math.PI) / 2 / (PLANET_N - 1);
const view = new ModelBuildingView();
const models = new Map(MODEL_IDS.map((id) => [id, view.modelOf(id)!]));
const tris = (g: THREE.BufferGeometry) => (g.getIndex()?.count ?? 0) / 3;

/** A camera `dist` from `at`, turned `yaw` degrees, 55° down. */
function camAt(at: THREE.Vector3, yaw: number, dist: number): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(50, 1.6, 0.1, 4000);
  const a = (yaw * Math.PI) / 180, pitch = (55 * Math.PI) / 180;
  cam.position.set(at.x + Math.sin(a) * Math.cos(pitch) * dist, at.y + Math.sin(pitch) * dist, at.z + Math.cos(a) * Math.cos(pitch) * dist);
  cam.lookAt(at);
  cam.updateMatrixWorld();
  return cam;
}

describe('stage 11h: every type is its model', () => {
  it('has a real model for every sim building type and the Spirit Circle (no placeholder)', () => {
    expect(MODEL_IDS).toEqual([...BUILDING_TYPES.map((t) => t.name), 'spirit_circle']);
    for (const id of MODEL_IDS) {
      expect(BUILDING_MODELS[id], id).toBeTruthy();
      expect(modelEntry(id).placeholder, id).toBeFalsy();
      expect(DEFAULT_MODEL_LOOKUP(id), id).toBe(BUILDING_MODELS[id]!.build);
      const m = models.get(id)!;
      expect(m, id).toBeTruthy();
      expect(m.parts.some((p) => p.kind === 'placeholder' || /placeholder/i.test(p.name)), id).toBe(false);
      expect(m.solid.getAttribute('position').count, id).toBeGreaterThan(100);
    }
    // The game's lookup never falls back to the placeholder: an unknown id draws nothing.
    expect(DEFAULT_MODEL_LOOKUP('no_such_building')).toBeNull();
    expect(view.modelOf('no_such_building')).toBeNull();
  });

  it('door heights, nothing floating, the same model from the same seed, for every type', () => {
    for (const id of MODEL_IDS) {
      const e = modelEntry(id);
      const m = e.build(1);
      // (The Dock's shed door faces inland, -z; its sim door node is the pier.)
      if (e.door) expect(doorProblems(m, id === 'dock' ? DOCK_LAND_DOOR : doorNodeOf(id)), id).toEqual([]);
      expect(untouchedParts(m), id).toEqual([]);
      expect(hashModel(e.build(1)), id).toEqual(hashModel(m));
    }
  });
});

describe('stage 11h: stability for every type (every 5°, three zooms)', () => {
  it('nothing on any model depends on the camera: no pop, no morph, the same texels', () => {
    const v = new ModelBuildingView();
    v.lowDetail = false; // (the far version is a deliberate swap at LOW_DETAIL_CELLS; tested below)
    const ground = new THREE.Vector3(0.3, 100, -0.2), normal = new THREE.Vector3(0.05, 1, 0.02).normalize(), facing = new THREE.Vector3(1, 0, 0.2).normalize();
    const ref = new THREE.Matrix4().fromArray(Float32Array.from(placementMatrix(lodgePlacement(ground, normal, facing, modelWorldPerStep(CELL))).elements));
    const frames: [number, number][] = [];
    for (let yaw = 0; yaw < 360; yaw += 5) frames.push([yaw, 20]);
    for (const yaw of [0, 45, 135]) for (const dist of [12, 30, 55]) frames.push([yaw, dist]);
    for (const id of MODEL_IDS) {
      const model = models.get(id)!;
      const pos = model.solid.getAttribute('position'), uv = model.solid.getAttribute('uv');
      let seed = 7;
      const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
      const samples = Array.from({ length: 50 }, () => Math.floor(rnd() * pos.count));
      const refWorld = samples.map((i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(ref));
      const refUv = samples.map((i) => [uv.getX(i), uv.getY(i)]);
      for (const [yaw, dist] of frames) {
        const cam = camAt(ground, yaw, dist);
        v.begin();
        v.draw(id, 1, ground, normal, facing, cam, CELL, { tribe: 0, progress: 1 });
        v.end(cam);
        const m = new THREE.Matrix4().fromArray(v.instancesOf(id)!.matrix, 0);
        expect(m.equals(ref), `${id} ${yaw} ${dist}`).toBe(true);
        samples.forEach((i, k) => {
          expect(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m).distanceTo(refWorld[k]!)).toBe(0);
          expect([uv.getX(i), uv.getY(i)]).toEqual(refUv[k]);
        });
      }
    }
    const vs = createModelMaterial('solid').vertexShader;
    expect(vs).not.toMatch(/cameraPosition/);
    expect(TEXELS_PER_STEP).toBeGreaterThan(0);
  });
});

describe('stage 11h: one instanced mesh per type and mesh kind; the far version', () => {
  it('draws every building of a type in one InstancedMesh per kind', () => {
    const v = new ModelBuildingView();
    const ground = new THREE.Vector3(0, 100, 0), up = new THREE.Vector3(0, 1, 0), fwd = new THREE.Vector3(0, 0, 1);
    const cam = camAt(ground, 0, 20);
    v.begin();
    for (let k = 0; k < 6; k++) v.draw('lodge', k, ground.clone().setX(k * 3), up, fwd, cam, CELL, {});
    v.end(cam);
    expect(v.meshesOf('lodge').length).toBe(3);
    for (const mesh of v.meshesOf('lodge')) expect(mesh.count).toBe(6);
  });

  it('far away, a simpler model: fewer parts, merged into one mesh, the same every time', () => {
    for (const id of MODEL_IDS) {
      const m = models.get(id)!;
      const full = modelGeometries(m, {});
      const low = modelGeometries(m, { low: true });
      expect(low.length, id).toBe(1);
      const fullTris = full.reduce((s, [g]) => s + tris(g), 0);
      expect(tris(low[0]![0]), id).toBeLessThan(fullTris);
      expect(lowDetailDrops(m), id).toEqual(lowDetailDrops(modelEntry(id).build(1)));
      expect(lowDetailDrops(m).length, id).toBeGreaterThan(0);
    }
    // The swap happens past LOW_DETAIL_CELLS cells from the camera.
    const v = new ModelBuildingView();
    const ground = new THREE.Vector3(0, 100, 0), up = new THREE.Vector3(0, 1, 0), fwd = new THREE.Vector3(0, 0, 1);
    const near = LOW_DETAIL_CELLS * CELL * MODEL_SCALE * 0.9, far = LOW_DETAIL_CELLS * CELL * MODEL_SCALE * 1.1;
    v.begin(); v.draw('tower', 1, ground, up, fwd, camAt(ground, 0, near), CELL, {}); expect(v.low).toBe(0);
    v.begin(); v.draw('tower', 1, ground, up, fwd, camAt(ground, 0, far), CELL, {}); expect(v.low).toBe(1);
    v.begin(); v.draw('tower', 1, ground, up, fwd, camAt(ground, 0, far), CELL, { full: true }); expect(v.low).toBe(0);
  });
});

describe('stage 11h: Tower, Dock and Balloon Lodge in the game view', () => {
  const ground = new THREE.Vector3(0, 100, 0), up = new THREE.Vector3(0, 1, 0), fwd = new THREE.Vector3(1, 0, 0);
  const cam = camAt(ground, 30, 20);

  it("puts the Tower unit's feet on the model's stand, above the ground, inside the footprint", () => {
    const v = new ModelBuildingView();
    v.begin();
    v.draw('tower', 5, ground, up, fwd, cam, CELL, {});
    const p = towerStandPoint(v, 5)!;
    const { stand, railGap } = towerDeck(models.get('tower')!);
    expect(stand).not.toBeNull();
    const k = modelWorldPerStep(CELL);
    expect(p.y - ground.y).toBeCloseTo(stand![1] * k, 6);
    expect(stand![1]).toBeGreaterThan(1);
    const [fw, fd] = modelFootprint('tower');
    expect(Math.abs(stand![0])).toBeLessThan(fw / 2);
    expect(Math.abs(stand![2])).toBeLessThan(fd / 2);
    expect(railGap).toBeGreaterThan(0);
    expect(towerStandPoint(v, 99)).toBeNull();
  });

  it("faces the Dock's slipway and pier out of the front (the sim's shore side), past the footprint", () => {
    const m = models.get('dock')!;
    const v = new ModelBuildingView();
    v.begin();
    v.draw('dock', 7, ground, up, fwd, cam, CELL, {});
    const pl = v.placed.get(7)!;
    const w = canoeWaitPoint(m, pl)!;
    // Out along the sim facing (+z of the model), beyond the footprint's front edge.
    const out = w.clone().sub(pl.origin).dot(fwd) / modelWorldPerStep(CELL);
    expect(out).toBeGreaterThan(modelFootprint('dock')[1] / 2);
    expect(m.anchors.extra?.slipEnd?.[2] ?? 0).toBeGreaterThan(0);
    // The model's own canoe is hideable (it hides while a real one waits).
    expect(hideableParts(m).length).toBeGreaterThan(0);
    expect(m.parts.filter((p) => hideableParts(m).includes(p.name)).every((p) => p.kind === 'canoe')).toBe(true);
  });

  it("hides the Balloon Lodge's balloon only while a built balloon waits there", () => {
    const m = models.get('balloon_lodge')!;
    expect([...hideableParts(m)].sort()).toEqual([...BALLOON_PARTS].sort());
    const v = new ModelBuildingView();
    v.begin();
    v.draw('balloon_lodge', 8, ground, up, fwd, cam, CELL, {});
    v.draw('balloon_lodge', 9, ground.clone().setX(8), up, fwd, cam, CELL, { hide: true });
    expect(v.keys).toEqual(expect.arrayContaining(['balloon_lodge', 'balloon_lodge|hide']));
    const shown = v.meshesOf('balloon_lodge').reduce((s, x) => s + tris(x.geometry), 0);
    const hidden = v.meshesOf('balloon_lodge|hide').reduce((s, x) => s + tris(x.geometry), 0);
    expect(hidden).toBeLessThan(shown);
    expect(balloonWaitPoint(m, v.placed.get(8)!)).not.toBeNull();
    // The rule: idle, on the ground, near where it was launched.
    expect(vehicleWaiting({ idle: true, alt: 0, distCells: 0.2 })).toBe(true);
    expect(vehicleWaiting({ idle: false, alt: 0, distCells: 0.2 })).toBe(false);
    expect(vehicleWaiting({ idle: true, alt: 3, distCells: 0.2 })).toBe(false);
    expect(vehicleWaiting({ idle: true, alt: 0, distCells: 5 })).toBe(false);
  });
});

describe('stage 11h: the Spirit Circle', () => {
  it('fits inside the prayer ring; praying units stand outside its stones', () => {
    const m = models.get('spirit_circle')!;
    expect(modelFootprint('spirit_circle')).toEqual(SPIRIT_CIRCLE.footprint);
    const r = circleStoneRadius(m);
    expect(r).toBeGreaterThan(0.5);
    expect(r).toBeLessThanOrEqual(SPIRIT_CIRCLE.prayerInner);
    // In world units: the stones (and the clearance) inside the sim's ring (prayerInner typical steps).
    const minR = r * modelWorldPerStep(CELL) + CELL * PRAYER_CLEAR_CELLS;
    expect(minR).toBeLessThan(SPIRIT_CIRCLE.prayerOuter * typicalStep(PLANET_N));
    // And a unit drawn too near is pushed out to minR, along its own direction.
    const centre = new THREE.Vector3(0, 100, 0), up = new THREE.Vector3(0, 1, 0);
    const p = clearOfStones(new THREE.Vector3(minR * 0.3, 100, 0), centre, up, minR);
    expect(p.distanceTo(centre)).toBeCloseTo(minR, 9);
    expect(p.z).toBe(0);
    const q = new THREE.Vector3(minR * 2, 100, 0);
    expect(clearOfStones(q.clone(), centre, up, minR).equals(q)).toBe(true);
  });
});

describe('stage 11h: the old building assets are gone', () => {
  function filesUnder(dir: string): string[] {
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) out.push(...filesUnder(p));
      else out.push(p);
    }
    return out;
  }

  it('has no removed folder on disk', () => {
    for (const d of ['public/assets/buildings6', 'public/assets/baked6', 'public/assets/proxies', 'src/client/proxy', 'art/proxies']) {
      expect(existsSync(join(root, d)), d).toBe(false);
    }
  });

  it('loads no building asset from a removed folder (code and asset lists)', () => {
    const files = [...filesUnder(join(root, 'src')), join(root, 'index.html'), join(root, 'public/assets/atlas.json'), join(root, 'art/manifest.json')];
    const bad = /buildings6\/|baked6|assets\/proxies|proxies\/|_front\.png|_back3d|_v6\.png|buildings3d|lodgeStyle/;
    const hits = files.filter((f) => /\.(ts|json|html)$/.test(f) && bad.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
    // No building picture left in the sprite list either.
    const atlas = JSON.parse(readFileSync(join(root, 'public/assets/atlas.json'), 'utf8'));
    for (const id of MODEL_IDS) expect(atlas.sprites?.[id] ?? atlas.views?.[id], id).toBeUndefined();
  });
});

describe('stage 11h: the ghost and the portraits', () => {
  it('shows the ghost for every type, tinted by whether it fits', () => {
    const v = new ModelBuildingView();
    const p = lodgePlacement(new THREE.Vector3(0, 100, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), modelWorldPerStep(CELL));
    for (const id of MODEL_IDS) {
      v.ghost.begin();
      expect(v.ghost.group.visible).toBe(false);
      v.ghost.show(id, p, id !== 'tower');
      expect(v.ghost.group.visible, id).toBe(true);
      expect(v.ghost.type).toBe(id);
      expect(v.ghost.ok).toBe(id !== 'tower');
      expect((v.ghost.group.children[0] as THREE.Mesh).geometry, id).toBe(v.modelOf(id)!.solid);
    }
    // See-through, and never writing depth (it must not hide what is under it).
    expect(v.ghost.material.transparent).toBe(true);
    expect(v.ghost.material.depthWrite).toBe(false);
  });

  it('gives every type its own portrait cell, and a framing that holds the whole model', () => {
    const cells = portraitCells();
    expect([...cells.keys()]).toEqual([...MODEL_IDS]);
    const seen = new Set<string>();
    for (const [id, c] of cells) {
      expect(c.size).toBe(PORTRAIT_PX);
      const key = `${c.x},${c.y}`;
      expect(seen.has(key), id).toBe(false);
      seen.add(key);
      const f = portraitFrame(models.get(id)!);
      expect(f.half, id).toBeGreaterThan(0.3);
      expect(Number.isFinite(f.centre.x + f.centre.y + f.centre.z), id).toBe(true);
    }
  });

  it('the Build menu and the building panel use the portraits, not pictures', () => {
    for (const f of ['src/client/toolbar.ts', 'src/client/trainPanel.ts']) {
      const s = readFileSync(join(root, f), 'utf8');
      expect(s, f).toMatch(/buildingPortraitImg\(t\.name\)/);
      expect(s, f).not.toMatch(/sprites\/\$\{t\.name\}/);
    }
  });
});
