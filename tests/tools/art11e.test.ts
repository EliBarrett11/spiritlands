// Stage 11e (art pipeline, part A): the v6 four-view buildings. Every v6
// sheet is split into four views with crops on the sheet; each building has
// a power-of-two atlas whose colour, relief, bump, glow and cloth textures
// share one layout; the Campfire's depth is computed (it has no depth map);
// the glow and cloth maps are filled where their lights and cloth rects say;
// and the front view's flat picture replaces the v5 picture in atlas.json.
// Reads only image headers and a few small maps, so it stays fast.
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const root = join(__dirname, '..', '..');
const assets = join(root, 'public/assets');
const atlas = JSON.parse(readFileSync(join(assets, 'atlas.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(join(root, 'art/manifest.json'), 'utf8'));

type Rect = [number, number, number, number];
interface View6 { name: string; crop: Rect; atlasRect: Rect; groundRow: number; anchorGuess: [number, number] }
interface Building6 {
  id: string; sheet: { file: string; w: number; h: number }; atlas: { w: number; h: number };
  views: View6[]; textures: Record<string, string>;
  cloth: { view: number; rect: Rect; top: number }[];
  lights: { view: number; x: number; row: number; colour: string; kind: string }[];
  flat: string; depthSource: { computed: boolean };
}

const IDS = ['lodge', 'truth_lodge', 'ember_lodge', 'spear_lodge', 'shade_lodge', 'tower', 'dock', 'balloon_lodge', 'spirit_circle', 'campfire'];
const items = manifest.items.filter((i: { kind?: string }) => i.kind === 'fourViews');
const load = (id: string): Building6 => JSON.parse(readFileSync(join(assets, 'buildings6', `${id}.json`), 'utf8'));
const pow2 = (n: number) => n > 0 && (n & (n - 1)) === 0;
const inside = (r: Rect, w: number, h: number) => r[0] >= 0 && r[1] >= 0 && r[2] <= w && r[3] <= h && r[2] > r[0] && r[3] > r[1];
const overlap = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

describe('stage 11e art: v6 four-view buildings', () => {
  it('has a fourViews manifest item for every v6 building', () => {
    expect(items.map((i: { replaces: string }) => i.replaces).sort()).toEqual([...IDS].sort());
  });

  for (const id of IDS) {
    describe(id, () => {
      const b = load(id);

      it('has four views with crops on the sheet, laid out 1:1 in a power-of-two atlas', () => {
        expect(b.views.map((v) => v.name)).toEqual(['front', 'right', 'back', 'left']);
        expect(pow2(b.atlas.w) && pow2(b.atlas.h)).toBe(true);
        for (const v of b.views) {
          expect(inside(v.crop, b.sheet.w, b.sheet.h), v.name).toBe(true);
          expect(inside(v.atlasRect, b.atlas.w, b.atlas.h), v.name).toBe(true);
          expect(v.atlasRect[2] - v.atlasRect[0], v.name).toBe(v.crop[2] - v.crop[0]);
          expect(v.atlasRect[3] - v.atlasRect[1], v.name).toBe(v.crop[3] - v.crop[1]);
          expect(v.groundRow).toBeGreaterThan(v.crop[1]);
          expect(v.groundRow).toBeLessThanOrEqual(v.crop[3]);
        }
        for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
          const a = b.views[i].atlasRect, c = b.views[j].atlasRect;
          // At least 8 px of padding between views.
          expect(overlap([a[0] - 8, a[1] - 8, a[2] + 8, a[3] + 8], c), `${b.views[i].name}/${b.views[j].name}`).toBe(false);
        }
      });

      it('writes colour, relief, bump, glow and cloth textures the atlas size', async () => {
        for (const k of ['colour', 'relief', 'bump', 'glow', 'cloth']) {
          const file = join(assets, b.textures[k]);
          expect(existsSync(file), k).toBe(true);
          const m = await sharp(file).metadata();
          expect([m.width, m.height], k).toEqual([b.atlas.w, b.atlas.h]);
        }
      });

      it('computes depth only for the Campfire (it has no depth map)', () => {
        expect(b.depthSource.computed).toBe(id === 'campfire');
      });

      it('lists lights inside their views, and every cloth rect inside its view', () => {
        expect(b.lights.length).toBeGreaterThan(0);
        for (const l of b.lights) {
          const r = b.views[l.view].atlasRect;
          expect(l.x >= r[0] && l.x <= r[2] && l.row >= r[1] && l.row <= r[3], `${l.view} ${l.kind}`).toBe(true);
          expect(['warm', 'cyan']).toContain(l.colour);
          expect(['window', 'lantern', 'brazier', 'fire', 'door']).toContain(l.kind);
        }
        for (const c of b.cloth) {
          const r = b.views[c.view].atlasRect;
          expect(c.rect[0] >= r[0] && c.rect[1] >= r[1] && c.rect[2] <= r[2] && c.rect[3] <= r[3], `${c.view}`).toBe(true);
          expect(c.top).toBe(c.rect[1]);
        }
        if (id !== 'campfire') expect(b.cloth.length).toBeGreaterThan(0);
      });

      it('replaces the v5 picture with the front view in atlas.json', () => {
        const vs = atlas.views[id];
        expect(b.flat).toBe(`sprites/${id}_v6.png`);
        expect(vs.views.front.file).toBe(b.flat);
        expect(vs.v6).toBe(`buildings6/${id}.json`);
        expect(vs.v5.file).toMatch(/^sprites\//);
        expect(existsSync(join(assets, b.flat))).toBe(true);
        expect(vs.structPx).toBeGreaterThan(0);
        expect(vs.ground.rx).toBeGreaterThan(0);
      });
    });
  }

  it('lights the glow map where a light is listed and fills the cloth map in its rects (Lodge)', async () => {
    const b = load('lodge');
    const read = async (k: string) => sharp(join(assets, b.textures[k])).greyscale().raw().toBuffer({ resolveWithObject: true });
    const glow = await read('glow');
    const near = (x: number, y: number, r: number) => {
      let best = 0;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) best = Math.max(best, glow.data[(Math.round(y) + dy) * glow.info.width + Math.round(x) + dx]);
      return best;
    };
    for (const l of b.lights) expect(near(l.x, l.row, 12), `${l.view} ${l.kind}`).toBeGreaterThan(40);
    const cloth = await read('cloth');
    for (const c of b.cloth) {
      let lit = 0;
      for (let y = c.rect[1]; y < c.rect[3]; y++) for (let x = c.rect[0]; x < c.rect[2]; x++) if (cloth.data[y * cloth.info.width + x] > 0) lit++;
      expect(lit, `${c.view}`).toBeGreaterThan(50);
    }
  });
});
