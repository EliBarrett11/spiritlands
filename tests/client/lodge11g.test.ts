// Stage 11g (G): the Modelled Lodge in the game, on the CPU (fast).
// - the Lodge style setting: Painted by default, remembered, live, and
//   `?lodge=modelled|painted` for one visit;
// - instance bookkeeping: Lodges added and dropped frame to frame, the
//   arrays growing without losing what was written, and build progress,
//   burn, charred and highlight written to iFx, the tribe colour to iTint;
// - build progress and caving in as model progress;
// - stability (11f's test, adapted): every 5° round and at three zooms, the
//   Lodge's placement, every sample point's world position and the texel it
//   reads are the same: nothing depends on the camera, so nothing pops or
//   morphs. (scripts/stable11g.cjs measures the same on rendered pixels.)
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SettingsStore, type SettingsStorage } from '../../src/client/settings';
import { LodgeStyleSwitch, parseLodgeStyle } from '../../src/client/lodgeStyle';
import {
  COLLAPSED_PROGRESS, LodgeInstances, ModelBuildingView, STONES_DONE, setModelLookup, DEFAULT_MODEL_LOOKUP, collapseProgress, lodgePlacement, modelBuildProgress, modelWorldPerStep,
  placementMatrix,
} from '../../src/client/model/lodgeView';
import { createModelMaterial, TEXELS_PER_STEP } from '../../src/client/model/pixelLook';
import { TRIBE_LINEAR } from '../../src/client/proxy/material';
import { BUILD_WORK, LODGE_BUILD, LODGE_HAUL, LODGE_LEVEL } from '../../src/sim/lodges';
import { BUILDING_TYPES, doorPoint } from '../../src/sim/buildings';
import { FACES } from '../../src/sim/planet';
import { facingVector } from '../../src/client/buildingViews';
import { footprintCentre } from '../../src/client/entityView';
import { doorNodeOf } from '../../src/client/model/building';

function memory(init: Record<string, string> = {}): SettingsStorage & { data: Record<string, string> } {
  const data = { ...init };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
}

describe('stage 11g: the Lodge style setting', () => {
  it('is Painted by default, remembered, and tells its listeners', () => {
    const st = memory();
    const sw = new LodgeStyleSwitch(new SettingsStore(st));
    expect(sw.get()).toBe('painted');
    const heard: string[] = [];
    sw.onChange((s) => heard.push(s));
    sw.set('modelled');
    expect(sw.get()).toBe('modelled');
    expect(heard).toEqual(['modelled']);
    expect(new LodgeStyleSwitch(new SettingsStore(st)).get()).toBe('modelled');
    // A bad stored value falls back to Painted.
    expect(new LodgeStyleSwitch(new SettingsStore(memory({ 'spiritlands.client': '{"lodgeStyle":"cubes"}' }))).get()).toBe('painted');
  });

  it('?lodge= switches the style for one visit only', () => {
    const st = memory();
    const store = new SettingsStore(st);
    const sw = new LodgeStyleSwitch(store);
    const heard: string[] = [];
    sw.onChange((s) => heard.push(s));
    sw.fromUrl('?seed=42&lodge=modelled');
    expect(sw.get()).toBe('modelled');
    expect(sw.modelled).toBe(true);
    expect(store.lodgeStyle).toBe('painted'); // not saved
    expect(heard).toEqual(['modelled']);
    // The player's pick ends the visit's.
    sw.set('painted');
    expect(sw.get()).toBe('painted');
    expect(heard).toEqual(['modelled', 'painted']);
    // And the other way round: a saved Modelled, ?lodge=painted for the visit.
    store.lodgeStyle = 'modelled';
    const sw2 = new LodgeStyleSwitch(store);
    sw2.fromUrl('?lodge=painted');
    expect(sw2.get()).toBe('painted');
    expect(store.lodgeStyle).toBe('modelled');
    expect(parseLodgeStyle('MODELLED')).toBe('modelled');
    expect(parseLodgeStyle('model')).toBe('modelled');
    expect(parseLodgeStyle('painted')).toBe('painted');
    expect(parseLodgeStyle('x')).toBeNull();
    sw2.fromUrl('?lodge=x');
    expect(sw2.get()).toBe('painted');
  });
});

describe('stage 11g: Lodge instances', () => {
  const m = (x: number) => new THREE.Matrix4().makeTranslation(x, 0, 0);

  it('rebuilds each frame: Lodges added and dropped, slots and fx written', () => {
    const inst = new LodgeInstances();
    inst.begin();
    inst.add(10, m(1), { tribe: 0, progress: 1 });
    inst.add(11, m(2), { tribe: 1, progress: 0.5, burn: 0.3, highlight: 0.45 });
    inst.add(12, m(3), { tribe: -1, progress: 0.8, burn: 1, charred: true });
    expect(inst.count).toBe(3);
    expect([...inst.fx.subarray(4, 8)].map((v) => +v.toFixed(3))).toEqual([0.5, 0.3, 0, 0.45]);
    expect([...inst.fx.subarray(8, 12)]).toEqual([0.8, 1, 1, 0].map(Math.fround));
    const red = TRIBE_LINEAR[0]!;
    expect([...inst.tint.subarray(0, 4)]).toEqual([red.r, red.g, red.b, 1].map(Math.fround));
    expect(inst.tint[11]).toBe(0); // untribed: the painted blue
    expect(inst.matrix[2 * 16 + 12]).toBe(3);
    // Next frame: Lodge 11 is gone (burnt down), 12 caves in.
    inst.begin();
    inst.add(10, m(1), { tribe: 0 });
    inst.add(12, m(3), { progress: collapseProgress(0.3), charred: true, burn: 1 });
    expect(inst.count).toBe(2);
    expect(inst.slotOf(11)).toBe(-1);
    expect(inst.slotOf(12)).toBe(1);
    expect(inst.fx[4]).toBeCloseTo(COLLAPSED_PROGRESS, 5);
    expect(inst.matrix[16 + 12]).toBe(3);
  });

  it('grows without losing what was written', () => {
    const inst = new LodgeInstances();
    inst.begin();
    for (let k = 0; k < 8; k++) inst.add(k, m(k), { progress: k / 8 });
    const gen = inst.generation;
    for (let k = 8; k < 61; k++) inst.add(k, m(k), { progress: k / 64 });
    expect(inst.count).toBe(61);
    expect(inst.cap).toBeGreaterThanOrEqual(61);
    expect(inst.generation).toBeGreaterThan(gen);
    for (let k = 0; k < 61; k++) {
      expect(inst.matrix[k * 16 + 12]).toBe(k);
      expect(inst.fx[k * 4]).toBeCloseTo(k / (k < 8 ? 8 : 64), 6);
    }
  });

  it('the view shares one matrix, iTint and iFx across its three meshes', () => {
    const v = new ModelBuildingView();
    const cam = new THREE.PerspectiveCamera(50, 1.6, 0.1, 4000);
    cam.position.set(0, 160, 30);
    cam.lookAt(0, 100, 0);
    cam.updateMatrixWorld();
    const up = new THREE.Vector3(0, 1, 0), fwd = new THREE.Vector3(0, 0, 1);
    for (let frame = 0; frame < 2; frame++) {
      v.begin();
      const n = frame === 0 ? 12 : 5;
      for (let k = 0; k < n; k++) {
        v.draw('lodge', k, new THREE.Vector3(k * 6, 100, 0), up, fwd, cam, 2.5, { tribe: k % 2, progress: modelBuildProgress({ built: 0, phase: LODGE_BUILD, delivered: 5, progress: k * 20 }, 5) });
      }
      v.end(cam);
      const [a, b, c] = v.meshesOf('lodge');
      expect(a!.count).toBe(n);
      expect(b!.instanceMatrix).toBe(a!.instanceMatrix);
      expect(c!.geometry.getAttribute('iFx')).toBe(a!.geometry.getAttribute('iFx'));
      expect(b!.geometry.getAttribute('iTint')).toBe(a!.geometry.getAttribute('iTint'));
      const fx = a!.geometry.getAttribute('iFx').array as Float32Array;
      expect(fx[4 * 3]).toBeCloseTo(Math.max(STONES_DONE, 60 / BUILD_WORK), 5);
      expect(v.visible).toBeGreaterThan(0);
      expect(v.visible).toBeLessThanOrEqual(n);
    }
    // Their materials carry the depth and normal passes (sun shadow, outline).
    expect(v.meshesOf('lodge')[0]!.userData.modelMaterials.depth).toBeDefined();
    expect(v.meshesOf('lodge')[0]!.layers.mask & (1 << 11)).toBeTruthy();
  });

  it('keys the instances by building type, from the model lookup', () => {
    const v = new ModelBuildingView();
    expect(v.has('lodge')).toBe(true);
    expect(v.has('hut')).toBe(false);
    expect(v.meshesOf('hut')).toEqual([]);
    // A second type from a lookup (as stage 11h's registry): its own three meshes and instances.
    const lodge = v.modelOf('lodge')!;
    setModelLookup((t) => (t === 'lodge' || t === 'kiln' ? () => lodge : null));
    try {
      const w = new ModelBuildingView();
      const cam = new THREE.PerspectiveCamera(50, 1.6, 0.1, 4000);
      cam.position.set(0, 160, 30); cam.lookAt(0, 100, 0); cam.updateMatrixWorld();
      const up = new THREE.Vector3(0, 1, 0), fwd = new THREE.Vector3(0, 0, 1);
      w.begin();
      w.draw('lodge', 1, new THREE.Vector3(0, 100, 0), up, fwd, cam, 2.5, {});
      w.draw('kiln', 2, new THREE.Vector3(6, 100, 0), up, fwd, cam, 2.5, {});
      w.draw('kiln', 3, new THREE.Vector3(12, 100, 0), up, fwd, cam, 2.5, {});
      w.end(cam);
      expect(w.meshesOf('lodge')[0]!.count).toBe(1);
      expect(w.meshesOf('kiln')[0]!.count).toBe(2);
      expect(w.meshesOf('kiln')[0]).not.toBe(w.meshesOf('lodge')[0]);
      expect(w.drawn).toBe(3);
      expect(w.placed.get(3)!.type).toBe('kiln');
      expect(w.group.children.length).toBe(6);
    } finally {
      setModelLookup(DEFAULT_MODEL_LOOKUP);
    }
  });
});

describe('stage 11g: placement is not mirrored', () => {
  it("model x (up × front) runs along the sim's across axis, so every type's door node lands on the sim's door node", () => {
    for (let face = 0; face < 6; face++) {
      const f = FACES[face]!;
      const up = new THREE.Vector3(...f.n);
      const U = new THREE.Vector3(...f.u), V = new THREE.Vector3(...f.v);
      const grid = (i: number, j: number) => U.clone().multiplyScalar(i).add(V.clone().multiplyScalar(j));
      for (let facing = 0; facing < 4; facing++) {
        const fwd = facingVector(face, facing, up, new THREE.Vector3());
        const p = lodgePlacement(new THREE.Vector3(), up, fwd, 1);
        for (const t of BUILDING_TYPES) {
          const [ci, cj] = footprintCentre(0, 0, BUILDING_TYPES.indexOf(t), facing);
          const [x, , z] = doorNodeOf(t.name);
          const model = grid(ci, cj).addScaledVector(p.right, x).addScaledVector(p.fwd, z);
          const [ni, nj] = doorPoint(0, 0, BUILDING_TYPES.indexOf(t), facing);
          expect(model.distanceTo(grid(ni, nj))).toBeLessThan(1e-9);
        }
      }
    }
  });
});

describe('stage 11g: assembly and caving in', () => {
  it('build progress rises through the site phases; stones first, then the rest', () => {
    const at = (phase: number, delivered: number, progress: number) => modelBuildProgress({ built: 0, phase, delivered, progress }, 5);
    const seq = [at(LODGE_LEVEL, 0, 0), at(LODGE_HAUL, 0, 0), at(LODGE_HAUL, 3, 0), at(LODGE_HAUL, 5, 0), at(LODGE_BUILD, 5, 0),
      at(LODGE_BUILD, 5, BUILD_WORK / 2), at(LODGE_BUILD, 5, BUILD_WORK), modelBuildProgress({ built: 1, phase: 3, delivered: 5, progress: 0 }, 5)];
    for (let k = 1; k < seq.length; k++) expect(seq[k]!).toBeGreaterThanOrEqual(seq[k - 1]!);
    expect(seq[0]).toBe(0);
    expect(seq[3]).toBeCloseTo(STONES_DONE, 6);
    expect(seq[seq.length - 1]).toBe(1);
    // The work share is the sim's own progress / BUILD_WORK (scripts/shots11g.cjs assembly).
    expect(at(LODGE_BUILD, 5, BUILD_WORK / 4)).toBeCloseTo(0.25, 6);
    expect(at(LODGE_BUILD, 5, BUILD_WORK / 2)).toBeCloseTo(0.5, 6);
    // The stones (aOrder 0..0.1) are all down when the wood is in; no log yet (0.12).
    expect(STONES_DONE).toBeGreaterThan(0.1);
    expect(STONES_DONE).toBeLessThan(0.12);
  });

  it('caving in takes the parts from the top, leaving the wall stumps', () => {
    expect(collapseProgress(1)).toBe(1);
    expect(collapseProgress(0.3)).toBeCloseTo(COLLAPSED_PROGRESS, 6);
    for (let s = 0.3; s < 1; s += 0.05) expect(collapseProgress(s + 0.05)).toBeGreaterThanOrEqual(collapseProgress(s));
  });
});

describe('stage 11g: stability (every 5°, three zooms)', () => {
  it('nothing on the Lodge depends on the camera: no pop, no morph, the same texels', () => {
    const v = new ModelBuildingView();
    const model = v.modelOf('lodge')!;
    // 200 fixed sample points on the solid mesh (seeded), as 11f's 200 surface points.
    const geo = model.solid;
    const pos = geo.getAttribute('position'), uv = geo.getAttribute('uv'), mat = geo.getAttribute('aMat');
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    const samples = Array.from({ length: 200 }, () => Math.floor(rnd() * pos.count));
    // The texel a tiled sample reads (the shader: t = uv × TPS / tile size, wrapped; one tile of 128 for the test).
    const texel = (i: number) => {
      const mode = mat.getY(i);
      const u = uv.getX(i), w = uv.getY(i);
      if (mode < 0.5) return [Math.floor((((u * TEXELS_PER_STEP) / 128) % 1 + 1) % 1 * 128), Math.floor((((w * TEXELS_PER_STEP) / 128) % 1 + 1) % 1 * 128)];
      return [u, w];
    };
    const cell = 2.49;
    const ground = new THREE.Vector3(0.3, 100, -0.2), normal = new THREE.Vector3(0.05, 1, 0.02).normalize(), facing = new THREE.Vector3(1, 0, 0.2).normalize();
    // (As uploaded: float32.)
    const ref = new THREE.Matrix4().fromArray(Float32Array.from(placementMatrix(lodgePlacement(ground, normal, facing, modelWorldPerStep(cell))).elements));
    const refWorld = samples.map((i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(ref));
    const refTexel = samples.map(texel);
    const cam = new THREE.PerspectiveCamera(50, 1.6, 0.1, 4000);
    const frames: [number, number][] = [];
    for (let yaw = 0; yaw < 360; yaw += 5) frames.push([yaw, 20]);
    for (const yaw of [0, 45, 135]) for (const dist of [12, 30, 55]) frames.push([yaw, dist]);
    let observations = 0;
    for (const [yaw, dist] of frames) {
      const a = (yaw * Math.PI) / 180, pitch = (55 * Math.PI) / 180;
      cam.position.set(ground.x + Math.sin(a) * Math.cos(pitch) * dist, ground.y + Math.sin(pitch) * dist, ground.z + Math.cos(a) * Math.cos(pitch) * dist);
      cam.lookAt(ground);
      cam.updateMatrixWorld();
      v.begin();
      const d = v.draw('lodge', 1, ground, normal, facing, cam, cell, { tribe: 0, progress: 1 });
      v.end(cam);
      const m = new THREE.Matrix4().fromArray(v.instancesOf('lodge')!.matrix, 0);
      expect(m.equals(ref)).toBe(true);
      // Every sample point stays where it was in the world, reading the same texel.
      samples.forEach((i, k) => {
        const w = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m);
        expect(w.distanceTo(refWorld[k]!)).toBe(0);
        expect(texel(i)).toEqual(refTexel[k]);
        observations++;
      });
      // The effects box follows the camera (it is only where flames spawn), the model does not.
      expect(d.width).toBeCloseTo(model.size.eaves! * modelWorldPerStep(cell), 6);
    }
    expect(observations).toBe(200 * (72 + 9));
    // And the vertex shader has no camera-facing term: only the view and projection matrices see the camera.
    const vs = createModelMaterial('solid').vertexShader;
    expect(vs).not.toMatch(/cameraPosition/);
    expect(vs).not.toMatch(/inverse\(viewMatrix\)/);
  });
});
