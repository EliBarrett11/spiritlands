// Stage 11c (art pipeline): the 3D source data in the atlas. Every v5
// building, the Spirit Circle and the Campfire carry a raw block; every
// building with a back picture carries a back block whose anchor lines up
// with the front's; trees, stumps and woodpiles have depth maps; every map
// has its frame's size; and the relief map is signed about 128.
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
// @ts-expect-error: plain ES module without types
import { reliefMap, projectToRaw, rawToLocal } from '../../tools/art3d.mjs';

const root = join(__dirname, '..', '..');
const assets = join(root, 'public/assets');
const atlas = JSON.parse(readFileSync(join(assets, 'atlas.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(join(root, 'art/manifest.json'), 'utf8'));

interface RawBlock {
  file: string; w: number; h: number; crop: [number, number, number, number];
  anchorX: number; anchorRow: number; angleDeg: number; scale?: number;
  baseRow?: number; anchorMeasured?: boolean;
}

const buildings: string[] = manifest.items.filter((i: { viewAngleDeg?: number }) => i.viewAngleDeg !== undefined).map((i: { id: string }) => i.id);
const v5 = readdirSync(join(root, 'art/raw/v5'));
const withBack = buildings.filter((id) => v5.includes(atlas.views[id].raw.file.replace(/^v5\//, '').replace(/\.png$/, '_back.png')));

const size = async (file: string) => {
  const m = await sharp(join(assets, file)).metadata();
  return [m.width, m.height];
};

describe('stage 11c art: raw blocks and backs', () => {
  it('covers every v5 building, the Spirit Circle and the Campfire', () => {
    for (const id of ['lodge', 'truth_lodge', 'tower', 'shade_lodge', 'dock', 'balloon_lodge', 'spear_lodge', 'ember_lodge', 'spirit_circle', 'campfire']) {
      expect(buildings, id).toContain(id);
    }
  });

  it('gives every building a raw block inside its raw picture', () => {
    for (const id of buildings) {
      const r: RawBlock = atlas.views[id].raw;
      expect(r, id).toBeTruthy();
      expect(existsSync(join(root, 'art/raw', r.file)), id).toBe(true);
      const [x0, y0, x1, y1] = r.crop;
      expect(x1 - x0, id).toBeGreaterThan(0);
      expect(y1 - y0, id).toBeGreaterThan(0);
      expect(r.anchorX, id).toBeGreaterThan(x0);
      expect(r.anchorX, id).toBeLessThan(x1);
      expect(r.anchorRow, id).toBeGreaterThan(y0);
      expect(r.anchorRow, id).toBeLessThan(y1);
      expect(r.angleDeg, id).toBeGreaterThan(30);
      expect(r.angleDeg, id).toBeLessThan(70);
      expect(atlas.views[id].viewAngleDeg, id).toBe(r.angleDeg);
      // The crop keeps the frame's aspect (the frame is a scaled raw rectangle).
      // 11e(A): the 11c blocks were measured on the v5 picture, kept under `v5` once v6 replaces it.
      const f5 = atlas.views[id].v5 ?? atlas.views[id];
      expect((x1 - x0) / (y1 - y0), id).toBeCloseTo(f5.w / f5.h, 2);
    }
  });

  it('puts the Lodge anchor near the middle of its base', () => {
    const r: RawBlock = atlas.views.lodge.raw;
    expect(Math.abs(r.anchorX - 627)).toBeLessThan(6);
    expect(Math.abs(r.anchorRow - 806)).toBeLessThan(10);
  });

  it('gives every building with a back picture a back block', () => {
    expect(withBack.length).toBe(8);
    for (const id of withBack) {
      const back = atlas.views[id].back;
      expect(back, id).toBeTruthy();
      expect(existsSync(join(assets, back.file)), id).toBe(true);
      expect(back.raw.scale, id).toBeGreaterThan(0.9);
      expect(back.raw.scale, id).toBeLessThan(1.1);
    }
    // The flat game never draws the back: it is not one of the packed views.
    for (const id of withBack) expect(atlas.views[id].views.back, id).toBeUndefined();
  });

  it('lines each back anchor up with its front', () => {
    for (const id of withBack) {
      const f: RawBlock = atlas.views[id].raw;
      const b: RawBlock = atlas.views[id].back.raw;
      // Seen from behind, left and right swap: the anchor's place across the
      // silhouette mirrors the front's.
      const fx = (f.anchorX - f.crop[0]) / (f.crop[2] - f.crop[0]);
      const bx = (b.anchorX - b.crop[0]) / (b.crop[2] - b.crop[0]);
      expect(Math.abs(bx - (1 - fx)), id).toBeLessThan(0.05);
      // Measured anchors sit the same height above the base line (in front px).
      if (b.anchorMeasured && f.anchorMeasured) {
        const fUp = f.baseRow! - f.anchorRow;
        const bUp = (b.baseRow! - b.anchorRow) * (b.scale ?? 1);
        expect(Math.abs(bUp - fUp) / fUp, id).toBeLessThan(0.15);
      }
    }
  });
});

describe('stage 11c art: maps', () => {
  it('gives every building its maps at the frame size', async () => {
    for (const id of buildings) {
      const v = atlas.views[id];
      // 11e(A): the v5 frame the 11c maps were made on.
      const f5 = v.v5 ?? v;
      for (const k of ['depth', 'relief', 'glow']) {
        expect(v.maps?.[k], `${id} ${k}`).toBeTruthy();
        expect(await size(v.maps[k]), `${id} ${k}`).toEqual([f5.w, f5.h]);
      }
      if (v.back) {
        for (const k of ['backRelief', 'backGlow']) expect(await size(v.maps[k]), `${id} ${k}`).toEqual([v.back.w, v.back.h]);
        expect(await size(v.back.file), `${id} back`).toEqual([v.back.w, v.back.h]);
      }
      if (v.maps.holed) expect(await size(v.maps.holed), `${id} holed`).toEqual([f5.w, f5.h]);
      for (const c of v.cloth ?? []) expect(await size(c.file), `${id} ${c.file}`).toEqual([c.w, c.h]);
    }
  });

  it('gives every tree, stump and woodpile a depth map at its sprite size', async () => {
    const ids = Object.keys(atlas.sprites).filter((id) => /^tree_|^stump$|^woodpile$/.test(id));
    expect(ids.length).toBeGreaterThanOrEqual(5);
    for (const id of ids) {
      const s = atlas.sprites[id];
      expect(s.maps?.depth, id).toBeTruthy();
      expect(await size(s.maps.depth), id).toEqual([s.w, s.h]);
    }
  });

  it('gives a flat area relief 128 and a bump relief both ways', () => {
    const w = 96, h = 96;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) { data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = 120; data[i * 4 + 3] = 255; }
    let grey = reliefMap({ w, h, data }, 1).grey as Uint8Array;
    let sum = 0;
    for (let y = 30; y < 66; y++) for (let x = 30; x < 66; x++) sum += grey[y * w + x]!;
    expect(sum / (36 * 36)).toBeCloseTo(128, 0);
    // A small bright dot reads above 128 at its middle, a ring below it around.
    for (let y = 46; y < 50; y++) for (let x = 46; x < 50; x++) { const p = (y * w + x) * 4; data[p] = data[p + 1] = data[p + 2] = 220; }
    grey = reliefMap({ w, h, data }, 1).grey as Uint8Array;
    expect(grey[48 * w + 48]!).toBeGreaterThan(150);
    expect(grey[48 * w + 58]!).toBeLessThan(128);
  });
});

describe('stage 11c art: living layers', () => {
  it('projects every smoke point and doorway light back where it was picked', () => {
    for (const id of buildings) {
      const v = atlas.views[id];
      const living = v.living;
      expect(living, id).toBeTruthy();
      for (const p of [...living.smoke, ...living.glowLights]) {
        const [rx, ry] = projectToRaw(v.raw, p.x, p.y, p.z);
        expect(Math.hypot(rx - p.raw[0], ry - p.raw[1]), `${id} ${JSON.stringify(p)}`).toBeLessThan(1);
        const q = rawToLocal(v.raw, rx, ry, p.z);
        expect(q.y, id).toBeCloseTo(p.y, 0);
      }
    }
    expect(atlas.views.lodge.living.cloth[0].rect).toEqual([543, 910, 724, 1044]);
    expect(atlas.views.lodge.living.smoke.length).toBeGreaterThan(0);
    expect(atlas.views.lodge.living.glowLights.length).toBeGreaterThan(0);
    expect(atlas.views.ember_lodge.living.smoke.length).toBeGreaterThanOrEqual(5);
  });
});
