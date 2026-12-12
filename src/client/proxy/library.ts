// Stage 11c (Shapes): loads each building's proxy and its pictures, and
// makes its geometry.
//
// The front picture is the building's frame in the packed atlas (the very
// pixels the flat sprite shows). The back picture, relief and glow maps,
// cloth pieces and the holed front come from the atlas entry's `back`,
// `maps` and `cloth` (the art pipeline, contract section 1). Missing ones:
// no back (faces that look away take the front turned round), relief worked
// out here from the picture's brightness, no glow, no cloth. In a dev build
// with no processed back picture, the raw back painting is keyed and used
// (so the back can be checked before the pipeline makes it).

import * as THREE from 'three';
import { ASSET_BASE, type AtlasViewSet } from '../assets';
import { bleedColours, type PackedAtlas, type SpriteFrame } from '../spriteAtlas';
import { type RawBlock, DEFAULT_VIEW_ANGLE_DEG } from './projection';
import {
  type Face, type ProxyArrays, type ProxyFile, type UvMode, buildProxyArrays, proxyFaces, validateProxy,
} from './proxyFile';

/** Every building with a proxy. */
export const PROXY_IDS = [
  'lodge', 'spear_lodge', 'ember_lodge', 'truth_lodge', 'shade_lodge', 'tower', 'campfire', 'dock', 'balloon_lodge', 'spirit_circle',
] as const;

/** Relief amplitude: raw pixels the faces move along the painted view at full relief (relief map ±1). */
export const RELIEF_AMPLITUDE_PX = 30;

/** The atlas entry's stage 11c additions (contract section 1); all optional until the pipeline writes them. */
export interface ViewSet3D extends AtlasViewSet {
  raw?: RawBlock;
  back?: { file: string; w: number; h: number; raw: RawBlock };
  maps?: { depth?: string; relief?: string; backRelief?: string; glow?: string; backGlow?: string; holed?: string };
  cloth?: { file: string; w: number; h: number; rect: [number, number, number, number]; frameRect: [number, number, number, number] }[];
}

/** A grey map on the CPU (relief: -1..1), with its size. */
export interface GreyMap { w: number; h: number; data: Float32Array }

export interface ClothPiece {
  /** Frame pixels (from the top-left) of the piece in the front picture. */
  frameRect: [number, number, number, number];
}

export interface ProxyType {
  id: string;
  file: ProxyFile;
  faces: Face[];
  /** The front picture's raw block (crop from the atlas when it has one). */
  front: RawBlock;
  back?: RawBlock;
  /** The front frame in the packed atlas, and the atlas. */
  frame: SpriteFrame;
  atlasTex: THREE.Texture;
  /** The back picture, if there is one. */
  backTex?: THREE.Texture;
  /** The back came from the raw painting (dev only): no tribe colour key. */
  backIsRaw?: boolean;
  /** The back picture's pixels (RGBA, rows from the top), for the debug page's match. */
  backPixels?: { w: number; h: number; rgba: Uint8ClampedArray };
  /** Relief maps (front, back) on the CPU and as textures (128 = 0). */
  relief: [GreyMap | null, GreyMap | null];
  reliefTex: [THREE.Texture | null, THREE.Texture | null];
  glowTex: [THREE.Texture | null, THREE.Texture | null];
  holedTex: THREE.Texture | null;
  cloth: ClothPiece[];
  /** Every cloth piece at its place in a frame-sized picture (living layers), or null. */
  clothTex: THREE.Texture | null;
  /** Processed frame size (pixels). */
  frameW: number;
  frameH: number;
  /** The view set (structPx etc). */
  vs: ViewSet3D;
  /** Geometry by mode and relief. */
  geos: Map<string, THREE.BufferGeometry>;
  /** Plain arrays by the same key (tests, picking). */
  arrays: Map<string, ProxyArrays>;
}

export type ProxyLibrary = Map<string, ProxyType>;

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function imageData(img: CanvasImageSource & { width: number; height: number }): { g: CanvasRenderingContext2D; w: number; h: number } {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  return { g, w: c.width, h: c.height };
}

/** A picture as a texture like the atlas's: colour bled into the clear texels, crisp up close, mipmapped far. */
function pictureTexture(g: CanvasRenderingContext2D, w: number, h: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(bleedColours(g, w, h), w, h);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** A grey map (8-bit, 128 = 0) read into -1..1, rows from the top. */
function greyFromImage(img: HTMLImageElement): GreyMap {
  const { g, w, h } = imageData(img);
  const d = g.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = (d[i * 4]! - 128) / 127;
  return { w, h, data: out };
}

function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r < 1) return src.slice();
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[y * w + Math.min(w - 1, Math.max(0, x))]!;
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / (2 * r + 1);
      acc += src[y * w + Math.min(w - 1, x + r + 1)]! - src[y * w + Math.max(0, x - r)]!;
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x]!;
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / (2 * r + 1);
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x]! - tmp[Math.max(0, y - r) * w + x]!;
    }
  }
  return out;
}

/**
 * Relief worked out from a picture when the pipeline has none: brightness,
 * a fine blur minus a coarse one (light parts stand out, dark gaps sink),
 * normalised to about -1..1, zero where the picture is clear.
 */
export function reliefFromPixels(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, rawPerPx: number): GreyMap {
  const lum = new Float32Array(w * h);
  const alpha = new Float32Array(w * h);
  let mean = 0, n = 0;
  for (let i = 0; i < w * h; i++) {
    const a = rgba[i * 4 + 3]! / 255;
    alpha[i] = a;
    if (a > 0.5) {
      lum[i] = (rgba[i * 4]! * 0.3 + rgba[i * 4 + 1]! * 0.55 + rgba[i * 4 + 2]! * 0.15) / 255;
      mean += lum[i]!;
      n++;
    }
  }
  mean = n ? mean / n : 0.5;
  for (let i = 0; i < w * h; i++) if (alpha[i]! <= 0.5) lum[i] = mean;
  const fine = boxBlur(lum, w, h, Math.max(1, Math.round(2.5 / rawPerPx)));
  const coarse = boxBlur(lum, w, h, Math.max(2, Math.round(16 / rawPerPx)));
  const out = new Float32Array(w * h);
  let peak = 1e-6;
  for (let i = 0; i < w * h; i++) {
    out[i] = alpha[i]! > 0.5 ? fine[i]! - coarse[i]! : 0;
    peak = Math.max(peak, Math.abs(out[i]!));
  }
  // Normalise on a high percentile, not the single brightest spot.
  const sorted = Array.from(out.filter((_, i) => alpha[i]! > 0.5), Math.abs).sort((a, b) => a - b);
  const p = sorted.length ? sorted[Math.floor(sorted.length * 0.98)]! : peak;
  const k = 1 / Math.max(1e-4, p);
  for (let i = 0; i < w * h; i++) out[i] = Math.max(-1, Math.min(1, out[i]! * k));
  return { w, h, data: out };
}

/** Bilinear sample of a grey map at a frame UV (v up). */
export function sampleGrey(m: GreyMap | null, u: number, v: number): number {
  if (!m) return 0;
  const x = Math.min(m.w - 1, Math.max(0, u * m.w - 0.5));
  const y = Math.min(m.h - 1, Math.max(0, (1 - v) * m.h - 0.5));
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(m.w - 1, x0 + 1), y1 = Math.min(m.h - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const d = m.data;
  return (d[y0 * m.w + x0]! * (1 - fx) + d[y0 * m.w + x1]! * fx) * (1 - fy) + (d[y1 * m.w + x0]! * (1 - fx) + d[y1 * m.w + x1]! * fx) * fy;
}

function greyTexture(m: GreyMap): THREE.DataTexture {
  const px = new Uint8Array(m.w * m.h * 4);
  for (let y = 0; y < m.h; y++) {
    for (let x = 0; x < m.w; x++) {
      const v = Math.round(128 + 127 * m.data[y * m.w + x]!);
      const o = ((m.h - 1 - y) * m.w + x) * 4; // rows flipped: v goes up
      px[o] = px[o + 1] = px[o + 2] = v;
      px[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(px, m.w, m.h);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

async function loadTexture(file: string | undefined, keep?: (w: number, h: number, rgba: Uint8ClampedArray) => void): Promise<THREE.Texture | null> {
  if (!file) return null;
  const img = await loadImage(`${ASSET_BASE}${file}`);
  if (!img) return null;
  const { g, w, h } = imageData(img);
  keep?.(w, h, g.getImageData(0, 0, w, h).data);
  return pictureTexture(g, w, h);
}

/** The raw painting keyed (magenta out), as a picture; dev builds only. */
async function rawPicture(file: string): Promise<{ tex: THREE.Texture; w: number; h: number; rgba: Uint8ClampedArray } | null> {
  const img = await loadImage(`${import.meta.env.BASE_URL}art/raw/${file}`);
  if (!img) return null;
  const { g, w, h } = imageData(img);
  const id = g.getImageData(0, 0, w, h);
  const d = id.data;
  for (let i = 0; i < w * h; i++) {
    const r = d[i * 4]!, gg = d[i * 4 + 1]!, b = d[i * 4 + 2]!;
    // Magenta, and the pink fringe round the painting.
    const mag = Math.min(r, b) - gg;
    if (mag > 90) d[i * 4 + 3] = 0;
  }
  g.putImageData(id, 0, 0);
  return { tex: pictureTexture(g, w, h), w, h, rgba: d };
}

/** The raw block a picture uses: the atlas's when it has one (its crop), anchors from the proxy file's measure. */
export function block(atlasRaw: RawBlock | undefined, own: RawBlock | undefined, angle: number): RawBlock | undefined {
  if (!atlasRaw && !own) return undefined;
  const a = atlasRaw ?? own!;
  const o = own ?? atlasRaw!;
  return {
    file: a.file ?? o.file,
    w: a.w ?? o.w,
    h: a.h ?? o.h,
    crop: [...a.crop] as [number, number, number, number],
    anchorX: o.anchorX,
    anchorRow: o.anchorRow,
    angleDeg: o.angleDeg ?? a.angleDeg ?? angle,
    // The proxy was fitted with its own anchors, angle and scale: they go together.
    scale: own ? own.scale ?? 1 : a.scale,
  };
}

/** Loads one proxy. */
async function loadOne(atlas: PackedAtlas, id: string, opts: { rawBacks: boolean }): Promise<ProxyType | null> {
  let file: ProxyFile;
  try {
    const res = await fetch(`${ASSET_BASE}proxies/${id}.json`, { cache: 'no-cache' });
    if (!res.ok) return null;
    file = (await res.json()) as ProxyFile;
  } catch {
    return null;
  }
  const errs = validateProxy(file);
  if (errs.length) {
    console.warn(`proxy ${id}: ${errs.join('; ')}`);
    return null;
  }
  const vs = atlas.viewSets.get(id) as ViewSet3D | undefined;
  if (!vs || !atlas.has(`${id}.front`)) return null;
  const angle = file.angleDeg ?? DEFAULT_VIEW_ANGLE_DEG;
  const front = block(vs.raw, file.raw?.front, angle);
  if (!front) return null;
  let back = vs.back ? block(vs.back.raw, file.raw?.back, angle) : undefined;
  const frame = atlas.get(`${id}.front`).frames[0]!;
  const t: ProxyType = {
    id, file, faces: proxyFaces(file), front, back, frame, atlasTex: atlas.texture,
    relief: [null, null], reliefTex: [null, null], glowTex: [null, null], holedTex: null, cloth: [], clothTex: null,
    frameW: vs.w, frameH: vs.h, vs, geos: new Map(), arrays: new Map(),
  };
  const maps = vs.maps ?? {};
  const rawPerPx = (front.crop[2] - front.crop[0]) / vs.w;
  const [backTex, reliefImg, backReliefImg, glow, backGlow, holed, frontImg] = await Promise.all([
    vs.back ? loadTexture(vs.back.file, (w, h, rgba) => { t.backPixels = { w, h, rgba }; }) : Promise.resolve(null),
    maps.relief ? loadImage(`${ASSET_BASE}${maps.relief}`) : Promise.resolve(null),
    maps.backRelief ? loadImage(`${ASSET_BASE}${maps.backRelief}`) : Promise.resolve(null),
    loadTexture(maps.glow),
    loadTexture(maps.backGlow),
    loadTexture(maps.holed),
    maps.relief ? Promise.resolve(null) : loadImage(`${ASSET_BASE}${vs.views.front?.file ?? ''}`),
  ]);
  if (backTex && back) t.backTex = backTex;
  else back = undefined;
  // Dev: the raw back painting, until the pipeline makes the processed one.
  if (!t.backTex && opts.rawBacks && file.raw?.back) {
    const own = file.raw.back;
    const rp = own.file ? await rawPicture(own.file) : null;
    if (rp) {
      back = { ...own, crop: [0, 0, rp.w, rp.h] };
      t.backTex = rp.tex;
      t.backIsRaw = true;
      t.backPixels = { w: rp.w, h: rp.h, rgba: rp.rgba };
      t.relief[1] = reliefFromPixels(rp.rgba, rp.w, rp.h, 1);
    }
  }
  t.back = back;
  if (reliefImg) t.relief[0] = greyFromImage(reliefImg);
  else if (frontImg) {
    const { g, w, h } = imageData(frontImg);
    t.relief[0] = reliefFromPixels(g.getImageData(0, 0, w, h).data, w, h, rawPerPx);
  }
  if (backReliefImg) t.relief[1] = greyFromImage(backReliefImg);
  else if (!t.relief[1] && t.backPixels) t.relief[1] = reliefFromPixels(t.backPixels.rgba, t.backPixels.w, t.backPixels.h, rawPerPx);
  t.reliefTex = [t.relief[0] ? greyTexture(t.relief[0]) : null, t.relief[1] ? greyTexture(t.relief[1]) : null];
  t.glowTex = [glow, backGlow];
  t.holedTex = holed;
  if (vs.cloth?.length) {
    // The pieces, and all of them drawn where they hang in one frame-sized picture.
    const c = document.createElement('canvas');
    c.width = t.frameW;
    c.height = t.frameH;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    for (const piece of vs.cloth) {
      const img = await loadImage(`${ASSET_BASE}${piece.file}`);
      if (!img) continue;
      const [x0, y0, x1, y1] = piece.frameRect;
      g.drawImage(img, x0, y0, x1 - x0, y1 - y0);
      t.cloth.push({ frameRect: piece.frameRect });
    }
    if (t.cloth.length) t.clothTex = pictureTexture(g, t.frameW, t.frameH);
  }
  return t;
}

/** Loads every proxy that has a picture in the atlas (missing ones are left out: those buildings stay flat). */
export async function loadProxyLibrary(atlas: PackedAtlas, opts: { rawBacks?: boolean } = {}): Promise<ProxyLibrary> {
  const lib: ProxyLibrary = new Map();
  const rawBacks = opts.rawBacks ?? (import.meta.env.DEV && new URLSearchParams(location.search).get('rawbacks') !== '0');
  const all = await Promise.all(PROXY_IDS.map((id) => loadOne(atlas, id, { rawBacks })));
  for (const t of all) if (t) lib.set(t.id, t);
  return lib;
}

/** The arrays and geometry for a proxy in a mode, with or without relief (cached). */
export function proxyGeometry(t: ProxyType, mode: UvMode, relief: boolean, useBack = true): THREE.BufferGeometry {
  const hasBack = useBack && !!t.back;
  const key = `${mode}|${relief ? 1 : 0}|${hasBack ? 1 : 0}`;
  let g = t.geos.get(key);
  if (g) return g;
  const a = buildProxyArrays(t.faces, { front: t.front, back: hasBack ? t.back : undefined }, {
    mode, hasBack,
    relief: relief ? { amplitude: RELIEF_AMPLITUDE_PX, sample: (pic, u, v) => sampleGrey(t.relief[pic], u, v) } : undefined,
  });
  t.arrays.set(key, a);
  g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(a.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(a.normal, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(a.uv, 2));
  g.setAttribute('uvB', new THREE.BufferAttribute(a.uv2, 2));
  g.setAttribute('aTex', new THREE.BufferAttribute(a.tex, 1));
  g.setIndex(new THREE.BufferAttribute(a.index, 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  t.geos.set(key, g);
  return g;
}

/** Raw pixels per processed pixel of the front picture. */
export function rawPerFramePx(t: ProxyType): number {
  return (t.front.crop[2] - t.front.crop[0]) / t.frameW;
}

/**
 * How far (raw px, along the proxy's +z) the proxy's origin sits from the
 * point the flat picture treats as the footprint's middle (its bottom edge
 * minus frontPx): so the shape and the picture line up exactly.
 */
export function originShiftRaw(t: ProxyType, frontPx: number): number {
  const th = ((t.front.angleDeg ?? DEFAULT_VIEW_ANGLE_DEG) * Math.PI) / 180;
  const zBottom = (t.front.crop[3] - t.front.anchorRow) / Math.sin(th);
  return frontPx * rawPerFramePx(t) - zBottom;
}
