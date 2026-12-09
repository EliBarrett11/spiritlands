import { describe, expect, it, beforeAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
// @ts-expect-error: plain JS module without type declarations
import { processArt, normalizeName, findRawFile, countMagentaPixels, UNIT_HEIGHT, BUILDING_WIDTH, TEXTURE_SIZE, keyMagenta, splitByGrid, isMagentaShadow, detectGrid, pixelDownsample, findBase, isTribeColour, markTribeColour, makeImage } from '../../tools/process-art.mjs';

// Synthetic "AI pixel art on magenta" fixtures: chunky pixels, a magenta
// background that drifts across the image, and pink-blended edge pixels.

type Img = { w: number; h: number; data: Uint8ClampedArray };

function magentaBg(w: number, h: number): Img {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = (x / w + y / h) / 2; // fade from (244,22,249) to (255,0,255)
      const p = (y * w + x) * 4;
      data[p] = 244 + 11 * t;
      data[p + 1] = 22 * (1 - t);
      data[p + 2] = 249 + 6 * t;
      data[p + 3] = 255;
    }
  }
  return { w, h, data };
}

/** Draws a chunky figure; edge "art pixels" are blended 50% with magenta. */
function drawFigure(img: Img, cx: number, baseY: number, px: number, frame: number, weapon: boolean) {
  const cells: [number, number, number[]][] = [];
  const body = [70, 110, 160];
  const skin = [200, 150, 110];
  // Head 4x4, torso 6x8, legs alternate with frame.
  for (let y = 0; y < 4; y++) for (let x = -2; x < 2; x++) cells.push([x, -20 + y, skin]);
  for (let y = 0; y < 8; y++) for (let x = -3; x < 3; x++) cells.push([x, -16 + y, body]);
  const swing = [0, 1, 2, 1, 0, -1, -2, -1][frame % 8]!;
  for (let y = 0; y < 8; y++) {
    cells.push([-2 + Math.round((swing * y) / 8), -8 + y, [60, 50, 40]]);
    cells.push([1 - Math.round((swing * y) / 8), -8 + y, [60, 50, 40]]);
  }
  if (weapon) for (let x = 3; x < 3 + (frame % 4) * 3; x++) cells.push([x, -14, [180, 180, 190]]);
  const set = new Set(cells.map(([x, y]) => `${x},${y}`));
  for (const [x, y, col] of cells) {
    const openL = !set.has(`${x - 1},${y}`), openR = !set.has(`${x + 1},${y}`);
    const openU = !set.has(`${x},${y - 1}`), openD = !set.has(`${x},${y + 1}`);
    for (let yy = 0; yy < px; yy++) {
      for (let xx = 0; xx < px; xx++) {
        const X = cx + x * px + xx, Y = baseY + y * px + yy;
        if (X < 0 || Y < 0 || X >= img.w || Y >= img.h) continue;
        const p = (Y * img.w + X) * 4;
        // Anti-aliased fringe: the outer ring of real pixels on edge cells is pinkish.
        const ring = (openL && xx === 0) || (openR && xx === px - 1) || (openU && yy === 0) || (openD && yy === px - 1);
        for (let c = 0; c < 3; c++) img.data[p + c] = ring ? (col[c]! + img.data[p + c]!) / 2 : col[c]!;
      }
    }
  }
}

async function save(img: Img, path: string) {
  await sharp(Buffer.from(img.data), { raw: { width: img.w, height: img.h, channels: 4 } }).png().toFile(path);
}

let out: string;
let atlas: any;

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'spirit-art-'));
  const raw = join(dir, 'raw');
  out = join(dir, 'out');
  mkdirSync(raw);

  // Single unit sprite, with an id prefix and changed punctuation in the name.
  const idle = magentaBg(300, 400);
  drawFigure(idle, 150, 380, 12, 0, false);
  await save(idle, join(raw, '0012_tribal-warrior_in ceremonial attire.png'));

  // Gap-separated walk sheet, figures at uneven positions.
  const walk = magentaBg(8 * 120, 260);
  for (let k = 0; k < 8; k++) drawFigure(walk, k * 120 + 55 + ((k * 7) % 11), 240 - (k % 3), 8, k, false);
  await save(walk, join(raw, 'Eight-Frame Tribal Villager Walk Cycle.png'));

  // Touching 2x2 grid with a weapon that changes the bounding box.
  const attack = magentaBg(400, 400);
  for (let k = 0; k < 4; k++) drawFigure(attack, (k % 2) * 200 + 80 + k * 3, Math.floor(k / 2) * 200 + 190, 7, k, true);
  await save(attack, join(raw, 'Tribal Warrior Spear Thrust Sprite Sheet (1).png'));

  // Building sprite.
  const lodge = magentaBg(500, 300);
  for (let k = -5; k <= 5; k++) drawFigure(lodge, 250 + k * 40, 290, 6, 0, false);
  await save(lodge, join(raw, 'Pixel Art Tribal Lodge on Magenta.png'));

  // A non-seamless texture.
  const tex = { w: 512, h: 512, data: new Uint8ClampedArray(512 * 512 * 4) };
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
    const p = (y * 512 + x) * 4;
    tex.data[p] = x / 2; tex.data[p + 1] = 120 + ((x >> 4) + (y >> 4)) % 2 * 40; tex.data[p + 2] = y / 2; tex.data[p + 3] = 255;
  }
  await save(tex, join(raw, 'Seamless Pixel Art Meadow Tile.png'));

  const icon = magentaBg(256, 300);
  drawFigure(icon, 128, 280, 10, 0, false);
  await save(icon, join(raw, 'Enchanted Log Pile Icon.png'));

  // A building view set: a chunky dome with a tribe-red band, drawn at a
  // different place in each canvas, with a stray fringe pixel under the base.
  mkdirSync(join(raw, 'v2'));
  const views: [string, number, number][] = [['front', 0, 0], ['right', 37, -11], ['back', -23, 17]];
  for (const [name, ox, oy] of views) {
    const img = magentaBg(520, 520);
    const B = 4; // art pixel size
    const cx = 260 + ox, base = 470 + oy;
    for (let y = base - 200; y < base; y += B) {
      for (let x = cx - 160; x < cx + 160; x += B) {
        const dx = (x + B / 2 - cx) / 160, dy = (base - (y + B / 2)) / 200;
        if (dx * dx + dy * dy > 1) continue;
        const band = dy > 0.2 && dy < 0.3;
        const col = band ? [214, 32, 26] : dy > 0.6 ? [230, 140, 40] : [150, 100, 60];
        for (let yy = 0; yy < B; yy++) for (let xx = 0; xx < B; xx++) {
          const q = ((y + yy) * img.w + x + xx) * 4;
          img.data[q] = col[0]!; img.data[q + 1] = col[1]!; img.data[q + 2] = col[2]!;
        }
      }
    }
    // A fringe tip hanging below the base, off to one side.
    for (let yy = 0; yy < 12; yy++) for (let xx = 0; xx < B; xx++) {
      const q = ((base + yy) * img.w + cx + 100 + xx) * 4;
      img.data[q] = 120; img.data[q + 1] = 80; img.data[q + 2] = 40;
    }
    await save(img, join(raw, 'v2', `house_${name}.png`));
  }

  const manifest = {
    items: [
      {
        id: 'house', kind: 'views', category: 'building', dir: 'v2', tribeColour: true, worldScale: 1.2,
        views: { front: 'house_front.png', right: 'house_right.png', back: 'house_back.png' }, mirrored: { left: 'right' },
      },
      { id: 'tex_grass', file: 'Seamless Pixel Art Meadow Tile.png', kind: 'texture' },
      { id: 'tex_snow', file: 'Pixel Art Snowdrift Texture.png', kind: 'texture' },
      { id: 'lodge', file: 'Pixel Art Tribal Lodge on Magenta.png', kind: 'sprite', category: 'building' },
      { id: 'kin_idle', file: 'Tribal Warrior in Ceremonial Attire.png', kind: 'sprite', category: 'unit' },
      { id: 'kin_walk', file: 'Eight-Frame Tribal Villager Walk Cycle.png', kind: 'sheet', category: 'unit', frames: 8, mode: 'gaps' },
      { id: 'spearbearer_attack', file: 'Tribal Warrior Spear Thrust Sprite Sheet (1).png', kind: 'sheet', category: 'unit', frames: 4, mode: 'grid', cols: 2, rows: 2 },
      { id: 'icon_wood', file: 'Enchanted Log Pile Icon.png', kind: 'icon' },
      { id: 'missing_thing', file: 'Nope.png', kind: 'sprite', category: 'tree' },
    ],
  };
  const manPath = join(dir, 'manifest.json');
  writeFileSync(manPath, JSON.stringify(manifest));
  atlas = await processArt({ raw, out, manifest: manPath });
}, 60000);

async function load(file: string): Promise<Img> {
  const { data, info } = await sharp(join(out, file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, data: new Uint8ClampedArray(data) };
}

function bottomCentroid(img: Img, x0: number, w: number): { bottom: number; cx: number } {
  let bottom = -1;
  for (let y = img.h - 1; y >= 0 && bottom < 0; y--)
    for (let x = x0; x < x0 + w; x++) if (img.data[(y * img.w + x) * 4 + 3]! > 0) { bottom = y; break; }
  let s = 0, c = 0;
  for (let y = bottom - 4; y <= bottom; y++)
    for (let x = x0; x < x0 + w; x++) if (img.data[(y * img.w + x) * 4 + 3]! > 0) { s += x - x0; c++; }
  return { bottom, cx: s / c };
}

describe('art pipeline', () => {
  it('matches file names loosely', () => {
    expect(normalizeName("Pixel-Art Shaman's Final Collapse.png")).toBe(normalizeName('pixel art shamans final collapse.PNG'));
    const files = ['17_Pixel_Art_Shamans_Final_Collapse.png', 'other.png'];
    expect(findRawFile("Pixel-Art Shaman's Final Collapse.png", files)).toBe(files[0]);
    expect(findRawFile('Tribal Warrior Spear Thrust Sprite Sheet (1).png', ['Tribal Warrior Spear Thrust Sprite Sheet.png'])).toBe('Tribal Warrior Spear Thrust Sprite Sheet.png');
    expect(findRawFile('Missing.png', files)).toBeNull();
  });

  it('records missing files and makes placeholder textures', () => {
    expect(atlas.missing.map((m: any) => m.id).sort()).toEqual(['missing_thing', 'tex_snow']);
    expect(atlas.textures.tex_snow.placeholder).toBe(true);
    expect(existsSync(join(out, 'textures/tex_snow.png'))).toBe(true);
    const written = JSON.parse(readFileSync(join(out, 'atlas.json'), 'utf8'));
    expect(Object.keys(written.animations).sort()).toEqual(['kin_walk', 'spearbearer_attack']);
  });

  it('scales units to the unit height with no magenta left', async () => {
    const s = atlas.sprites.kin_idle;
    const img = await load(s.file);
    // A whole number of art pixels per screen pixel, so near (not exactly) the unit height.
    expect(Math.abs(s.h - UNIT_HEIGHT)).toBeLessThanOrEqual(8);
    expect(countMagentaPixels(img)).toBe(0);
    // No pinkish pixels at all: the fixture colours have no magenta cast.
    let pink = 0;
    for (let p = 0; p < img.data.length; p += 4) {
      if (img.data[p + 3]! > 0 && Math.min(img.data[p]!, img.data[p + 2]!) - img.data[p + 1]! > 40) pink++;
    }
    expect(pink).toBe(0);
    expect(s.anchor[1]).toBe(s.h);
  });

  it('scales buildings to BUILDING_WIDTH px wide', () => {
    expect(Math.abs(atlas.sprites.lodge.w - BUILDING_WIDTH)).toBeLessThanOrEqual(6);
  });

  for (const id of ['kin_walk', 'spearbearer_attack']) {
    it(`${id}: all frames share one anchor (no jitter)`, async () => {
      const a = atlas.animations[id];
      const img = await load(a.file);
      expect(img.w).toBe(a.frameW * a.frames.length);
      expect(countMagentaPixels(img)).toBe(0);
      const centroids = a.frames.map((f: any) => bottomCentroid(img, f.x, f.w));
      for (const c of centroids) {
        expect(c.bottom).toBe(a.frameH - 1);
        expect(Math.abs(c.cx - a.anchor[0])).toBeLessThanOrEqual(3);
      }
      // Same figure height in every frame (nothing lost to speck removal).
      const tops = a.frames.map((f: any) => {
        for (let y = 0; y < img.h; y++)
          for (let x = f.x; x < f.x + f.w; x++) if (img.data[(y * img.w + x) * 4 + 3]! > 0) return y;
        return -1;
      });
      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
      const xs = centroids.map((c: any) => c.cx);
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(3);
    });
  }

  it('makes textures TEXTURE_SIZE square and seamless', async () => {
    const img = await load(atlas.textures.tex_grass.file);
    const S = TEXTURE_SIZE;
    expect(img.w).toBe(S);
    expect(img.h).toBe(S);
    let seam = 0, inner = 0;
    for (let y = 0; y < S; y++) {
      const a = (y * S) * 4, b = (y * S + S - 1) * 4, c = (y * S + S / 2) * 4, d = (y * S + S / 2 - 1) * 4;
      seam += Math.abs(img.data[a]! - img.data[b]!);
      inner += Math.abs(img.data[c]! - img.data[d]!);
    }
    expect(seam).toBeLessThan(inner * 3 + S * 8);
  });

  it('makes 128x128 icons', async () => {
    const img = await load(atlas.icons.icon_wood.file);
    expect(img.w).toBe(128);
    expect(countMagentaPixels(img)).toBe(0);
  });
});

describe('art pipeline: keying details', () => {
  function rect(img: Img, x0: number, y0: number, w: number, h: number, c: number[]) {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
      const p = (y * img.w + x) * 4;
      img.data[p] = c[0]!; img.data[p + 1] = c[1]!; img.data[p + 2] = c[2]!; img.data[p + 3] = 255;
    }
  }

  it('keys out dark magenta drop shadows but keeps reds and pinks', () => {
    expect(isMagentaShadow(112, 0, 112)).toBe(true);
    expect(isMagentaShadow(60, 4, 58)).toBe(true);
    expect(isMagentaShadow(150, 20, 40)).toBe(false); // dark red
    expect(isMagentaShadow(230, 170, 180)).toBe(false); // pale pink
    const img = magentaBg(60, 40);
    rect(img, 10, 30, 40, 6, [110, 0, 110]); // shadow
    rect(img, 20, 5, 20, 25, [180, 40, 40]); // red body
    keyMagenta(img);
    let shadow = 0, red = 0;
    for (let p = 0; p < img.data.length; p += 4) {
      if (!img.data[p + 3]) continue;
      if (img.data[p + 1]! < 10 && Math.abs(img.data[p]! - img.data[p + 2]!) < 20) shadow++;
      if (img.data[p]! > 150 && img.data[p + 2]! < 80) red++;
    }
    expect(shadow).toBe(0);
    expect(red).toBeGreaterThan(300);
  });

  it('despills translucent smoke tinted by the magenta background', () => {
    const img = magentaBg(40, 40);
    rect(img, 10, 10, 20, 20, [120, 70, 124]); // grey smoke over magenta
    keyMagenta(img);
    const p = (20 * 40 + 20) * 4;
    const r = img.data[p]!, g = img.data[p + 1]!, b = img.data[p + 2]!;
    expect(Math.min(r, b) - g).toBeLessThan(15);
  });

  it('grid split keeps figures whole across cell lines and drops neighbour slivers', () => {
    // 4 cells of 50 px. Each figure is a body plus a weapon that pokes 12 px
    // into the next cell; the last figure's headdress pokes back into cell 2.
    const img = { w: 200, h: 60, data: new Uint8ClampedArray(200 * 60 * 4) };
    for (let k = 0; k < 4; k++) {
      rect(img, k * 50 + 15, 10, 20, 45, [90, 120, 160]);
      if (k < 3) rect(img, k * 50 + 35, 20, 27, 3, [200, 200, 210]); // weapon into next cell
    }
    rect(img, 145, 8, 21, 4, [200, 50, 40]); // headdress of figure 3, from x=145 (cell 2) to its body
    const frames = splitByGrid(img, 4, 1, 4);
    expect(frames.length).toBe(4);
    // Figures 0-2 include their whole weapon (body 20 + weapon 27 = 47 px wide).
    for (let k = 0; k < 3; k++) expect(frames[k]!.w).toBe(47);
    // Figure 3 includes its headdress, which starts left of its cell.
    expect(frames[3]!.w).toBe(185 - 145);
  });
});

describe('art pipeline: pixel grid', () => {
  it('turns an image of 6x6 blocks into exact 1-px pixels with no blended colours', () => {
    const W = 40, H = 30, B = 6;
    const palette = [[200, 60, 40], [40, 120, 60], [230, 210, 150], [30, 30, 50], [90, 160, 220], [250, 250, 250]];
    // Pseudo-random block colours, not a regular pattern.
    const colourAt = (x: number, y: number) => palette[((x * 7919 + y * 104729) ^ (x * y)) % palette.length]!;
    const img: Img = { w: W * B, h: H * B, data: new Uint8ClampedArray(W * B * H * B * 4) };
    for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
      const c = colourAt(Math.floor(x / B), Math.floor(y / B));
      const p = (y * img.w + x) * 4;
      img.data[p] = c[0]!; img.data[p + 1] = c[1]!; img.data[p + 2] = c[2]!; img.data[p + 3] = 255;
    }
    const grid = detectGrid(img);
    expect(grid.size).toBeCloseTo(B, 0);
    const out = pixelDownsample(img, grid.xs, grid.ys);
    expect(out.w).toBe(W);
    expect(out.h).toBe(H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      expect([out.data[p], out.data[p + 1], out.data[p + 2], out.data[p + 3]]).toEqual([...colourAt(x, y), 255]);
    }
  });
});

describe('art pipeline: building views', () => {
  it('puts every view on one frame, with its base centre on the shared anchor and the same scale', async () => {
    const vs = atlas.views.house;
    expect(vs).toBeTruthy();
    expect(Object.keys(vs.views).sort()).toEqual(['back', 'front', 'right']);
    expect(vs.mirrored).toEqual({ left: 'right' });
    expect(vs.worldScale).toBe(1.2);
    const widths: number[] = [];
    for (const name of ['front', 'right', 'back']) {
      const img = await load(vs.views[name].file);
      expect(img.w).toBe(vs.w);
      expect(img.h).toBe(vs.h);
      const b = findBase(img)!;
      // The base row's bottom edge and centre sit on the anchor (within a pixel),
      // even though the fringe tip hangs lower.
      expect(Math.abs(b.y + 1 - vs.anchor[1])).toBeLessThanOrEqual(1);
      expect(Math.abs(b.x + 0.5 - vs.anchor[0])).toBeLessThanOrEqual(1);
      widths.push(b.run);
    }
    // Same scale in every view: the domes are equally wide (within a pixel).
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
  });

  it('marks tribe red for recolouring and leaves other colours alone', async () => {
    const vs = atlas.views.house;
    expect(vs.tribePixels).toBeGreaterThan(0);
    expect(vs.tribeCaughtFar).toEqual([]);
    const img = await load(vs.views.front.file);
    let marked = 0, orange = 0;
    for (let p = 0; p < img.data.length; p += 4) {
      if (!img.data[p + 3]) continue;
      if (img.data[p + 1] === 0 && img.data[p + 2] === 0) marked++;
      if (img.data[p] === 230 && img.data[p + 1] === 140) orange++;
    }
    expect(marked).toBeGreaterThan(0);
    expect(orange).toBeGreaterThan(0);
    expect(isTribeColour(214, 32, 26)).toBe(true);
    expect(isTribeColour(230, 140, 40)).toBe(false); // orange
    expect(isTribeColour(150, 100, 60)).toBe(false); // brown
    expect(isTribeColour(120, 20, 15)).toBe(false); // too dark
    expect(isTribeColour(240, 120, 110)).toBe(false); // too pale
  });
});

describe('tribe colour masks (stage 7)', () => {
  /** A 20 x 10 picture: a red patch shading from key red into crimson and orange-red, skin and fire beside it. */
  function picture() {
    const img = makeImage(20, 10);
    const set = (x: number, y: number, c: number[]) => {
      const p = (y * 20 + x) * 4;
      img.data[p] = c[0]!; img.data[p + 1] = c[1]!; img.data[p + 2] = c[2]!; img.data[p + 3] = 255;
    };
    for (let y = 0; y < 10; y++) {
      for (let x = 0; x < 20; x++) set(x, y, [120, 90, 60]); // brown wood
      set(2, y, [214, 32, 26]); // key red
      set(3, y, [110, 10, 25]); // deep crimson shade, touching it
      set(4, y, [230, 70, 30]); // orange-red highlight, touching it
      set(10, y, [110, 10, 25]); // the same crimson, but alone
      set(14, y, [225, 150, 120]); // skin
      set(16, y, [250, 160, 40]); // fire
    }
    return img;
  }
  const marked = (img: { data: Uint8ClampedArray | Uint8Array }, x: number, y = 5) => {
    const p = (y * 20 + x) * 4;
    return img.data[p + 1] === 0 && img.data[p + 2] === 0;
  };

  it('grow from the key colour to the whole connected red patch, and no further', () => {
    const img = picture();
    expect(isTribeColour(110, 10, 25)).toBe(false);
    markTribeColour(img);
    expect(marked(img, 2)).toBe(true);
    expect(marked(img, 3)).toBe(true);
    expect(marked(img, 4)).toBe(true);
    expect(marked(img, 10)).toBe(false); // crimson with no key red in its patch
    expect(marked(img, 14)).toBe(false); // skin
    expect(marked(img, 16)).toBe(false); // fire
    expect(marked(img, 0)).toBe(false); // wood
  });

  it('obey tribeExclude and tribeInclude boxes, and paint accents in code', () => {
    const ex = picture();
    markTribeColour(ex, false, { exclude: [[0, 0, 1, 0.5]] });
    expect(marked(ex, 2, 2)).toBe(false);
    expect(marked(ex, 2, 7)).toBe(true);
    const inc = picture();
    markTribeColour(inc, false, { include: [[0.45, 0, 0.6, 1]] });
    expect(marked(inc, 10)).toBe(true);
    const acc = picture();
    const n = markTribeColour(acc, false, { accents: [{ a: [0.8, 0.5], b: [0.95, 0.5], width: 0.2 }] }).count;
    expect(marked(acc, 17)).toBe(true);
    expect(marked(acc, 18)).toBe(true);
    expect(n).toBeGreaterThan(markTribeColour(picture()).count);
  });
});
