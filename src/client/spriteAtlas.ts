// Packs the processed sprites, animation sheets and building views into one
// texture at load time, so every billboard on the planet can be drawn from a
// single atlas. A few small pictures (a log, a pole, wood piles) are drawn in code.

import * as THREE from 'three';
import { ASSET_BASE, type Atlas, type AtlasViewSet } from './assets';
import { KIN_HEIGHT_MILLI, LOG_LENGTH_MILLI, LOG_THICK_MILLI, PILE_HEIGHT_MILLI, PILE_WIDTH_MILLI } from '../sim/entities';

export interface SpriteFrame {
  /** UV rectangle in the packed texture (v0 is the bottom edge). */
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  /** Size in source pixels. */
  w: number;
  h: number;
  /** Anchor (feet) x as a fraction of the width. */
  anchorX: number;
  /** Anchor height above the bottom edge, as a fraction of the height (0 for most sprites). */
  anchorY: number;
}

export interface SpriteSet {
  frames: SpriteFrame[];
  fps: number;
}

export interface PackedAtlas {
  texture: THREE.Texture;
  sets: Map<string, SpriteSet>;
  get(id: string): SpriteSet;
  has(id: string): boolean;
  /** Building view sets that loaded (with their front view), by id. */
  viewSets: Map<string, AtlasViewSet>;
}

// Space around each frame, filled with the frame's own edge pixels so that
// sampling just past an edge (rounding, mipmaps) never picks up a neighbour.
const PAD = 2;

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** A visible stand-in for missing art: a magenta-free grey block. */
function placeholder(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = '#8a7a66';
  g.fillRect(w * 0.2, 0, w * 0.6, h);
  return c;
}

/** A log carried on the shoulder, drawn in code: bark with a pale cut end. */
function drawLog(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 56;
  c.height = 18;
  const g = c.getContext('2d')!;
  const bark = g.createLinearGradient(0, 2, 0, 16);
  bark.addColorStop(0, '#8a5a32');
  bark.addColorStop(0.45, '#6b4226');
  bark.addColorStop(1, '#3d2414');
  g.fillStyle = bark;
  g.beginPath();
  g.roundRect(3, 2, 46, 14, 6);
  g.fill();
  g.strokeStyle = 'rgba(30, 16, 8, 0.6)';
  g.lineWidth = 1;
  for (let k = 0; k < 6; k++) {
    g.beginPath();
    g.moveTo(6 + k * 7, 4 + (k % 2) * 2);
    g.lineTo(12 + k * 7, 6 + (k % 3) * 2);
    g.stroke();
  }
  g.fillStyle = '#e0b878';
  g.beginPath();
  g.ellipse(49, 9, 5, 7, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#b07a42';
  g.beginPath();
  g.ellipse(49, 9, 2.6, 4, 0, 0, Math.PI * 2);
  g.stroke();
  return c;
}

/** A scaffolding pole, drawn in code: a peeled sapling with rope lashings. */
function drawPole(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 10;
  c.height = 120;
  const g = c.getContext('2d')!;
  const wood = g.createLinearGradient(1, 0, 9, 0);
  wood.addColorStop(0, '#5a3a1e');
  wood.addColorStop(0.4, '#a7784a');
  wood.addColorStop(1, '#4a2e17');
  g.fillStyle = wood;
  g.fillRect(2, 0, 6, 120);
  g.fillStyle = '#d8c08c';
  for (const y of [22, 58, 92]) g.fillRect(1, y, 8, 4);
  g.fillStyle = 'rgba(40, 24, 10, 0.5)';
  for (let y = 6; y < 120; y += 13) g.fillRect(3 + (y % 3), y, 2, 3);
  return c;
}

/** Canvas pixels per milli-step when drawing wood piles (a Kin is 256 px tall). */
const PILE_PX = 256 / KIN_HEIGHT_MILLI;

/**
 * Where the logs of a pile lie (stage 5d), as seen from steeply above:
 * height above the pile's base (in log thicknesses), sideways shift (share
 * of the length) and length factor, in drawing order (back to front, the
 * bottom layer first). 5 logs: three on the ground and two on top.
 */
const PILE_LAYOUT: readonly (readonly [number, number, number])[][] = [
  [],
  [[0, 0, 1]],
  [[0.85, 0.03, 0.97], [0, -0.02, 1]],
  [[0.85, 0.03, 0.97], [0, -0.02, 1], [1.45, 0.0, 0.94]],
  [[1.7, 0.02, 0.96], [0.85, -0.03, 1], [0, 0.02, 0.98], [2.25, -0.01, 0.93]],
  [[1.7, 0.02, 0.96], [0.85, -0.03, 1], [0, 0.02, 0.98], [2.55, 0.03, 0.92], [1.75, -0.02, 0.95]],
];

/** A pile of `count` logs, drawn in code from its logs at the sizes in entities.ts. */
function drawPile(count: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.ceil(PILE_WIDTH_MILLI[count]! * PILE_PX);
  c.height = Math.max(4, Math.ceil(PILE_HEIGHT_MILLI[count]! * PILE_PX));
  const g = c.getContext('2d')!;
  const t = LOG_THICK_MILLI * PILE_PX;
  const len = LOG_LENGTH_MILLI * PILE_PX * 0.98;
  for (const [up, shift, lf] of PILE_LAYOUT[count]!) {
    const l = len * lf;
    const x = (c.width - l) / 2 + shift * l;
    const y = c.height - t - up * t * 0.95;
    const bark = g.createLinearGradient(0, y, 0, y + t);
    bark.addColorStop(0, '#b07848');
    bark.addColorStop(0.35, '#8a5a32');
    bark.addColorStop(1, '#40240f');
    g.fillStyle = bark;
    g.beginPath();
    g.roundRect(x, y, l, t, t * 0.45);
    g.fill();
    // Bark grain.
    g.strokeStyle = 'rgba(40, 20, 8, 0.55)';
    g.lineWidth = 1.2;
    for (let k = 1; k < 9; k++) {
      const gx = x + (k / 9) * l;
      g.beginPath();
      g.moveTo(gx, y + t * (0.25 + (k % 3) * 0.12));
      g.lineTo(gx + l * 0.06, y + t * (0.5 + (k % 2) * 0.2));
      g.stroke();
    }
    // The pale cut end.
    g.fillStyle = '#e8bf82';
    g.beginPath();
    g.ellipse(x + l - t * 0.25, y + t / 2, t * 0.3, t * 0.5, 0, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#a8703a';
    g.lineWidth = 1;
    g.beginPath();
    g.ellipse(x + l - t * 0.25, y + t / 2, t * 0.14, t * 0.26, 0, 0, Math.PI * 2);
    g.stroke();
  }
  return c;
}

/** Pictures drawn in code rather than loaded (stage 5c; wood piles since 5d). */
const GENERATED: Record<string, { draw: () => HTMLCanvasElement; anchorX: number; anchorY: number }> = {
  fx_log: { draw: drawLog, anchorX: 0.5, anchorY: 0.5 },
  fx_pole: { draw: drawPole, anchorX: 0.5, anchorY: 0 },
  ...Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`fx_pile_${n}`, { draw: () => drawPile(n), anchorX: 0.5, anchorY: 0 }])),
};

interface Item {
  id: string;
  img: CanvasImageSource;
  /** Source rectangles of the frames inside img. */
  rects: { x: number; y: number; w: number; h: number }[];
  anchorX: number;
  anchorY?: number;
  fps: number;
}

export async function packAtlas(atlas: Atlas | null, ids: readonly string[]): Promise<PackedAtlas> {
  const items: Item[] = [];
  await Promise.all(ids.map(async (id) => {
    const anim = atlas?.animations?.[id];
    const sprite = atlas?.sprites[id];
    const gen = GENERATED[id];
    if (gen) {
      const img = gen.draw();
      items.push({ id, img, rects: [{ x: 0, y: 0, w: img.width, h: img.height }], anchorX: gen.anchorX, anchorY: gen.anchorY, fps: 0 });
    } else if (anim) {
      const img = await loadImage(`${ASSET_BASE}${anim.file}`);
      items.push({
        id,
        img: img ?? placeholder(anim.frameW * anim.frames.length, anim.frameH),
        rects: anim.frames,
        anchorX: anim.anchor[0] / anim.frameW,
        // Sheets are anchored at the ground line, a little above the frame's bottom edge.
        anchorY: (anim.frameH - anim.anchor[1]) / anim.frameH,
        fps: anim.fps,
      });
    } else if (sprite) {
      const img = await loadImage(`${ASSET_BASE}${sprite.file}`);
      items.push({
        id,
        img: img ?? placeholder(sprite.w, sprite.h),
        rects: [{ x: 0, y: 0, w: sprite.w, h: sprite.h }],
        anchorX: sprite.anchor[0] / sprite.w,
        fps: 0,
      });
    } else {
      items.push({ id, img: placeholder(32, 64), rects: [{ x: 0, y: 0, w: 32, h: 64 }], anchorX: 0.5, fps: 0 });
    }
  }));
  // Building views, packed as "<set>.<view>" (mirrored views reuse their source).
  await Promise.all(Object.entries(atlas?.views ?? {}).flatMap(([setId, vs]) =>
    Object.entries(vs.views).map(async ([view, v]) => {
      const img = await loadImage(`${ASSET_BASE}${v.file}`);
      if (!img) return;
      items.push({
        id: `${setId}.${view}`, img, rects: [{ x: 0, y: 0, w: vs.w, h: vs.h }],
        anchorX: vs.anchor[0] / vs.w, anchorY: (vs.h - vs.anchor[1]) / vs.h, fps: 0,
      });
    })));
  // Fixed order so the layout does not depend on load timing.
  items.sort((a, b) => (a.id < b.id ? -1 : 1));

  // Shelf packing, tallest first.
  const rects: { item: Item; k: number; w: number; h: number; x: number; y: number }[] = [];
  for (const item of items) item.rects.forEach((r, k) => rects.push({ item, k, w: r.w, h: r.h, x: 0, y: 0 }));
  rects.sort((a, b) => b.h - a.h || (a.item.id < b.item.id ? -1 : 1) || a.k - b.k);
  const SIZE = 2048;
  let x = PAD, y = PAD, shelf = 0;
  for (const r of rects) {
    if (x + r.w + PAD > SIZE) {
      x = PAD;
      y += shelf + PAD;
      shelf = 0;
    }
    r.x = x;
    r.y = y;
    x += r.w + PAD;
    shelf = Math.max(shelf, r.h);
  }
  const height = THREE.MathUtils.ceilPowerOfTwo(y + shelf + PAD);
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = height;
  const g = canvas.getContext('2d')!;
  g.imageSmoothingEnabled = false;

  const sets = new Map<string, SpriteSet>();
  for (const item of items) sets.set(item.id, { frames: new Array(item.rects.length), fps: item.fps });
  for (const r of rects) {
    const src = r.item.rects[r.k]!;
    g.drawImage(r.item.img, src.x, src.y, src.w, src.h, r.x, r.y, r.w, r.h);
    // Edge padding: stretch the outer rows and columns out by PAD pixels.
    const img = r.item.img;
    g.drawImage(img, src.x, src.y, src.w, 1, r.x, r.y - PAD, r.w, PAD);
    g.drawImage(img, src.x, src.y + src.h - 1, src.w, 1, r.x, r.y + r.h, r.w, PAD);
    g.drawImage(img, src.x, src.y, 1, src.h, r.x - PAD, r.y, PAD, r.h);
    g.drawImage(img, src.x + src.w - 1, src.y, 1, src.h, r.x + r.w, r.y, PAD, r.h);
    sets.get(r.item.id)!.frames[r.k] = {
      u0: r.x / SIZE,
      u1: (r.x + r.w) / SIZE,
      // Canvas rows go down; texture v goes up (flipY).
      v0: 1 - (r.y + r.h) / height,
      v1: 1 - r.y / height,
      w: r.w,
      h: r.h,
      anchorX: r.item.anchorX,
      anchorY: r.item.anchorY ?? 0,
    };
  }

  // Raw pixels (canvas would drop the colour of transparent texels), bottom row first.
  const texture = new THREE.DataTexture(bleedColours(g, SIZE, height), SIZE, height);
  texture.colorSpace = THREE.SRGBColorSpace;
  // Crisp, nearest-neighbour pixels up close; far away, smooth trilinear
  // mipmaps so the detailed v4 art doesn't shimmer. Sprites are alpha-tested,
  // not blended, and transparent texels carry their neighbours' colour, so
  // there are no dark or pink fringes.
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.premultiplyAlpha = false;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;

  const viewSets = new Map<string, AtlasViewSet>();
  for (const [id, vs] of Object.entries(atlas?.views ?? {})) if (sets.has(`${id}.front`)) viewSets.set(id, vs);
  return {
    texture,
    sets,
    viewSets,
    get(id: string): SpriteSet {
      return sets.get(id) ?? sets.values().next().value!;
    },
    has(id: string): boolean {
      return sets.has(id);
    },
  };
}

/**
 * Gives fully transparent texels the colour of a nearby opaque one (alpha
 * stays 0), a few rings out from every sprite, so mipmap averages and edge
 * samples never pull in black. Returns the pixels with rows flipped (texture v goes up).
 */
function bleedColours(g: CanvasRenderingContext2D, w: number, h: number): Uint8Array {
  const d = g.getImageData(0, 0, w, h).data;
  let edge: number[] = [];
  const done = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (d[i * 4 + 3]! > 0) done[i] = 1;
  for (let i = 0; i < w * h; i++) if (done[i]) edge.push(i);
  for (let ring = 0; ring < 4 && edge.length; ring++) {
    const next: number[] = [];
    for (const i of edge) {
      const x = i % w;
      for (const j of [i - 1, i + 1, i - w, i + w]) {
        if (j < 0 || j >= w * h || done[j] || (j === i - 1 && x === 0) || (j === i + 1 && x === w - 1)) continue;
        done[j] = 1;
        d[j * 4] = d[i * 4]!; d[j * 4 + 1] = d[i * 4 + 1]!; d[j * 4 + 2] = d[i * 4 + 2]!;
        next.push(j);
      }
    }
    edge = next;
  }
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) out.set(d.subarray(y * w * 4, (y + 1) * w * 4), (h - 1 - y) * w * 4);
  return out;
}
