// Stage 9b: Elliott's v5 art. The manifest names the v5 pictures with the
// blue tribe key (v4 pictures keep red), every sheet's data-file frames sit
// inside its picture in the atlas, and the blue key marks royal-blue cloth
// with its shading but never turquoise or teal.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// @ts-expect-error: plain JS module without type declarations
import { makeImage, markTribeColour } from '../../tools/process-art.mjs';

const root = join(__dirname, '..', '..');
const assets = join(root, 'public/assets');
const manifest = JSON.parse(readFileSync(join(root, 'art/manifest.json'), 'utf8'));
const atlas = JSON.parse(readFileSync(join(assets, 'atlas.json'), 'utf8'));
const items: { id: string; dir?: string; kind: string; tribeColour?: boolean; tribeKey?: string }[] = manifest.items;
const byId = new Map(items.map((i) => [i.id, i]));

const V5_BUILDINGS = ['lodge', 'spirit_circle', 'tower', 'spear_lodge', 'truth_lodge', 'ember_lodge', 'shade_lodge', 'campfire', 'dock', 'balloon_lodge'];
const V5_KIN = ['kin_idle', 'kin_idle_loop', 'kin_walk', 'kin_carry_walk', 'kin_chop', 'kin_build', 'kin_pray', 'kin_attack', 'kin_hurt', 'kin_die', 'kin_jump', 'kin_ragdoll', 'kin_land', 'kin_dance', 'kin_turn'];
const V5_CALLER = ['spiritcaller_idle', 'spiritcaller_idle_loop', 'spiritcaller_walk', 'spiritcaller_turn', 'spiritcaller_pray', 'spiritcaller_attack', 'spiritcaller_hurt', 'spiritcaller_die', 'spiritcaller_ragdoll', 'spiritcaller_land', 'spiritcaller_dance', 'spiritcaller_cast', 'spiritcaller_cast_big'];

describe('v5 art manifest', () => {
  it('names every v5 picture, from art/raw/v5, with the blue tribe key', () => {
    for (const id of [...V5_BUILDINGS, ...V5_KIN, ...V5_CALLER]) {
      const it = byId.get(id);
      expect(it, id).toBeDefined();
      expect(it!.dir, id).toBe('v5');
      expect(it!.tribeKey, id).toBe('blue');
    }
  });
  it('keeps the red key on every tribe-coloured v4 picture', () => {
    // 11e(A): the v6 four-view sheets are blue-keyed too.
    for (const it of items) if (it.tribeColour && it.dir !== 'v5' && it.dir !== 'v6') expect(it.tribeKey, it.id).toBe('red');
    // (Stage 11b: the Wanderer and Truthsinger stills are v5 now.)
    for (const id of ['kin_carry_idle', 'lodge_s', 'tower_v4']) expect(byId.get(id)?.dir, id).not.toBe('v5');
  });
  it('puts every v5 building in the atlas, 320 px wide, with tribe pixels', () => {
    for (const id of V5_BUILDINGS) {
      const v = atlas.views[id];
      expect(v, id).toBeDefined();
      expect(v.w, id).toBe(320);
      expect(v.tribePixels, id).toBeGreaterThan(0);
    }
  });
  it('has every sheet data-file frame inside its picture in the atlas', () => {
    for (const id of [...V5_KIN, ...V5_CALLER].filter((i) => byId.get(i)!.kind === 'anim')) {
      const a = atlas.animations[id];
      expect(a, id).toBeDefined();
      const d = JSON.parse(readFileSync(join(assets, a.data), 'utf8'));
      expect(d.frames.length, id).toBeGreaterThan(0);
      for (const f of d.frames) {
        const r = a.frames[f.index];
        expect(r, `${id} frame ${f.index}`).toBeDefined();
        expect(r.w, id).toBe(d.frameW);
        expect(r.h, id).toBe(d.frameH);
      }
      const png = readFileSync(join(assets, a.file));
      const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
      for (const r of a.frames) {
        expect(r.x + r.w, id).toBeLessThanOrEqual(w);
        expect(r.y + r.h, id).toBeLessThanOrEqual(h);
      }
    }
  });
});

describe('blue tribe key', () => {
  // One row of cloth: royal blue in light, mid and shadow, a dark navy fold
  // line between, then turquoise and teal trim, skin and wood.
  const COLOURS: [number, number, number][] = [
    [55, 95, 175], [40, 72, 145], [26, 46, 110], [14, 16, 44], [40, 72, 150], // cloth, shading, fold
    [40, 200, 210], [30, 150, 160], [20, 120, 120], // turquoise, teal, dark teal
    [200, 140, 100], [120, 80, 40], // skin, wood
  ];
  const picture = () => {
    const img = makeImage(COLOURS.length, 3);
    for (let y = 0; y < 3; y++) {
      COLOURS.forEach(([r, g, b], x) => {
        const p = (y * img.w + x) * 4;
        img.data[p] = r; img.data[p + 1] = g; img.data[p + 2] = b; img.data[p + 3] = 255;
      });
    }
    return img;
  };
  const marked = (img: { w: number; data: Uint8ClampedArray }, x: number) => {
    const p = (img.w + x) * 4;
    return img.data[p + 1] === 0 && img.data[p + 2] === 0 && img.data[p]! > 0;
  };
  it('marks the blue cloth and its shading, keeping light and shadow apart', () => {
    const img = picture();
    markTribeColour(img, false, { key: 'blue' });
    for (const x of [0, 1, 2, 3, 4]) expect(marked(img, x), `x ${x}`).toBe(true);
    // Shading survives as brightness: light > mid > shadow > fold.
    const v = (x: number) => img.data[(img.w + x) * 4]!;
    expect(v(0)).toBeGreaterThan(v(1));
    expect(v(1)).toBeGreaterThan(v(2));
    expect(v(2)).toBeGreaterThan(v(3));
  });
  it('never marks turquoise, teal, skin or wood', () => {
    const img = picture();
    markTribeColour(img, false, { key: 'blue' });
    for (const x of [5, 6, 7, 8, 9]) expect(marked(img, x), `x ${x}`).toBe(false);
  });
  it('leaves blue alone under the red key (v4 art)', () => {
    const img = picture();
    markTribeColour(img, false, { key: 'red' });
    for (let x = 0; x < COLOURS.length; x++) expect(marked(img, x), `x ${x}`).toBe(false);
  });
});
