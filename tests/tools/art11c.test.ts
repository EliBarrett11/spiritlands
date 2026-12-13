// Stage 11c (art pipeline): the 3D source data in the atlas: trees, stumps
// and woodpiles have depth maps at their sprite size, and the relief map is
// signed about 128. (11h: the building pictures' raw blocks, backs, maps and
// living layers are gone with the pictures.)
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
// @ts-expect-error: plain ES module without types
import { reliefMap } from '../../tools/art3d.mjs';

const root = join(__dirname, '..', '..');
const assets = join(root, 'public/assets');
const atlas = JSON.parse(readFileSync(join(assets, 'atlas.json'), 'utf8'));

const size = async (file: string) => {
  const m = await sharp(join(assets, file)).metadata();
  return [m.width, m.height];
};

describe('stage 11c art: maps', () => {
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

