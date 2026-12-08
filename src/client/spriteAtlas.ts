// Packs the processed sprites and animation sheets into one texture at load
// time, so every billboard on the planet can be drawn from a single atlas.

import * as THREE from 'three';
import { ASSET_BASE, type Atlas } from './assets';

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
}

export interface SpriteSet {
  frames: SpriteFrame[];
  fps: number;
}

export interface PackedAtlas {
  texture: THREE.Texture;
  sets: Map<string, SpriteSet>;
  get(id: string): SpriteSet;
}

const PAD = 6;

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

interface Item {
  id: string;
  img: CanvasImageSource;
  /** Source rectangles of the frames inside img. */
  rects: { x: number; y: number; w: number; h: number }[];
  anchorX: number;
  fps: number;
}

export async function packAtlas(atlas: Atlas | null, ids: readonly string[]): Promise<PackedAtlas> {
  const items: Item[] = [];
  await Promise.all(ids.map(async (id) => {
    const anim = atlas?.animations[id];
    const sprite = atlas?.sprites[id];
    if (anim) {
      const img = await loadImage(`${ASSET_BASE}${anim.file}`);
      items.push({
        id,
        img: img ?? placeholder(anim.frameW * anim.frames.length, anim.frameH),
        rects: anim.frames,
        anchorX: anim.anchor[0] / anim.frameW,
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
    sets.get(r.item.id)!.frames[r.k] = {
      u0: r.x / SIZE,
      u1: (r.x + r.w) / SIZE,
      // Canvas rows go down; texture v goes up (flipY).
      v0: 1 - (r.y + r.h) / height,
      v1: 1 - r.y / height,
      w: r.w,
      h: r.h,
      anchorX: r.item.anchorX,
    };
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  // Premultiplied, so mipmaps don't pick up dark fringes from transparent pixels.
  texture.premultiplyAlpha = true;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;

  return {
    texture,
    sets,
    get(id: string): SpriteSet {
      return sets.get(id) ?? sets.values().next().value!;
    },
  };
}
