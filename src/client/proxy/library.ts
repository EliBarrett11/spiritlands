// Stage 11e (C), rewritten in stage 11f (K): loads the baked v6 buildings for the Shapes look.
//
// Each building is an ordinary textured model, baked once offline by
// tools/bake11f.mjs from the four paintings (public/assets/baked6/<id>.*).
// At start only the small JSON files are read: the proxy (`proxies/<id>.json`:
// part names, anchors, footprint), A's art description (`buildings6/<id>.json`:
// the flat picture's frame, lights) and the bake's description
// (`baked6/<id>.json`). The heavy parts load lazily, the first time a
// building of that type is drawn (ensureType), for the quality in use:
//
//   High: `<id>.high.bin`, the 2048² colour atlas and maps
//   Low:  `<id>.low.bin`, the 1024² copies
//
// The colour atlas is sRGB with mipmaps (anisotropy 4 on High, off on Low);
// its alpha is the tribe mask. The maps texture packs, in the same layout:
//
//   R: bump      G: cloth sway weight (0 at a hanging edge, 1 at the hem)
//   B: warm glow (windows, lanterns, braziers, fire)      A: cyan glow (spirit flames)
//
// Both are decoded with premultiplyAlpha 'none' (an alpha of 0 must keep its
// colour). The relief is baked per vertex; it is pushed along the normal here
// (relief × edge × amount, the Spirit Circle × SPIRIT_CIRCLE_RELIEF), so the
// shadow pass and the picking use the same shape.

import * as THREE from 'three';
import { ASSET_BASE } from '../assets';
import {
  BAKED_STRIDE, type Baked6Info, type Baked6Mesh, type Building6, type Proxy6, VIEW_NAMES, parseBaked, validateProxy6, viewDir,
} from './v6';

/** Every v6 building. */
export const IDS6 = [
  'lodge', 'truth_lodge', 'ember_lodge', 'spear_lodge', 'shade_lodge', 'tower', 'dock', 'balloon_lodge', 'spirit_circle', 'campfire',
] as const;

/** Relief: proxy units (front sheet px) a vertex moves along its normal at full relief (±1) and full edge. */
export const BUILDING_RELIEF_V6 = 5;
/** The Spirit Circle's carved faces and diamonds stand out more (× the relief). */
export const SPIRIT_CIRCLE_RELIEF = 1.5;
/** Anisotropic filtering of the colour atlas on High (never more than the renderer allows); Low has none. */
export const ANISOTROPY_HIGH = 4;

export type Lod = 'high' | 'low';

export interface Type6 {
  id: string;
  proxy: Proxy6;
  b6: Building6;
  baked: Baked6Info;
  /** Part index by name. */
  parts: Map<string, number>;
  /** Sheet px per flat-picture px (the flat look's frame), and the flat picture's sheet crop. */
  flatRawPerPx: number;
  flatCrop: [number, number, number, number];
  colour: Partial<Record<Lod, THREE.Texture>>;
  maps: Partial<Record<Lod, THREE.Texture>>;
  meshes: Partial<Record<Lod, Baked6Mesh>>;
  geos: Partial<Record<Lod, THREE.BufferGeometry>>;
  /** The relief amount each geometry was baked with. */
  geoRelief: Partial<Record<Lod, number>>;
  state: Partial<Record<Lod, 'loading' | 'ready' | 'failed'>>;
  /** Highest point of the shape (proxy units). */
  topY: number;
  /** Cached picture points (front-view rays onto the shape). */
  picks: Map<string, [number, number, number]>;
}

export type Library6 = Map<string, Type6>;

let maxAniso = 1;
/** The renderer's maximum anisotropy (call once with renderer.capabilities.getMaxAnisotropy()); `?aniso=N` (dev) overrides High's 4. */
export function setMaxAnisotropy(n: number, search = typeof location !== 'undefined' ? location.search : ''): void {
  const asked = Number(new URLSearchParams(search).get('aniso') ?? ANISOTROPY_HIGH) || 1;
  maxAniso = Math.max(1, Math.min(n, asked));
}

/** The folder the proxies come from (`?proxydir=` in dev). */
export function proxyDir(search = typeof location !== 'undefined' ? location.search : ''): string {
  const d = new URLSearchParams(search).get('proxydir');
  return d && /^[a-z0-9_-]+$/i.test(d) ? d : 'proxies';
}

async function json<T>(url: string): Promise<T | null> {
  try {
    const r = await fetch(url, { cache: 'no-cache' });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

/** Reads the small files of every v6 building (the ones missing, not version 6 or not baked are left out). */
export async function loadLibrary6(dir = proxyDir()): Promise<Library6> {
  const lib: Library6 = new Map();
  await Promise.all(IDS6.map(async (id) => {
    const [proxy, b6, baked] = await Promise.all([
      json<Proxy6>(`${ASSET_BASE}${dir}/${id}.json`), json<Building6>(`${ASSET_BASE}buildings6/${id}.json`), json<Baked6Info>(`${ASSET_BASE}baked6/${id}.json`),
    ]);
    if (!proxy || !b6 || !baked || proxy.version !== 6) return;
    const errs = validateProxy6(proxy);
    if (errs.length) {
      console.warn(`proxy6 ${id}: ${errs.join('; ')}`);
      return;
    }
    lib.set(id, makeType6(id, proxy, b6, baked));
  }));
  return lib;
}

/** A bake description for a type with no bake yet (tests): nothing to load. */
export function emptyBaked(id: string): Baked6Info {
  return {
    id, version: 1, atlas: { size: 2048, low: 1024, pad: 4, texelsPerUnit: 1 },
    textures: { colour: '', maps: '', colourLow: '', mapsLow: '' }, meshes: { high: '', low: '' },
    width: 0, height: 0, band: 0, charts: [], seams: [], keep: [], match: [], samples: [], stats: {},
  };
}

export function makeType6(id: string, proxy: Proxy6, b6: Building6, baked: Baked6Info = emptyBaked(id)): Type6 {
  const parts = new Map<string, number>();
  proxy.parts.forEach((p, k) => { if (p.name) parts.set(p.name, k); });
  const fi = b6.flatInfo;
  const front = b6.views[0]!;
  return {
    id, proxy, b6, baked, parts,
    flatRawPerPx: fi?.rawPerPx ?? (front.crop[2] - front.crop[0]) / 320,
    flatCrop: fi?.sheetCrop ?? front.crop,
    colour: {}, maps: {}, meshes: {}, geos: {}, geoRelief: {}, state: {}, topY: 0, picks: new Map(),
  };
}

/** A PNG decoded as it is stored: no premultiplied alpha, no colour conversion (the maps' alpha is data). */
async function bitmap(url: string): Promise<ImageBitmap | HTMLImageElement | null> {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const blob = await r.blob();
    if (typeof createImageBitmap === 'function') {
      return await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none', imageOrientation: 'none' });
    }
    const img = new Image();
    img.src = URL.createObjectURL(blob);
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

function filtered<T extends THREE.Texture>(tex: T, aniso: number): T {
  tex.flipY = false; // UVs from the top, as the atlas rows
  tex.premultiplyAlpha = false;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = aniso;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** The textures of a type for one quality. */
async function loadTextures(t: Type6, lod: Lod): Promise<boolean> {
  if (t.colour[lod]) return true;
  const tx = t.baked.textures;
  const [colour, maps] = await Promise.all([
    bitmap(`${ASSET_BASE}${lod === 'high' ? tx.colour : tx.colourLow}`), bitmap(`${ASSET_BASE}${lod === 'high' ? tx.maps : tx.mapsLow}`),
  ]);
  if (!colour || !maps) return false;
  const ct = new THREE.Texture(colour as unknown as HTMLImageElement);
  ct.colorSpace = THREE.SRGBColorSpace;
  t.colour[lod] = filtered(ct, lod === 'high' ? maxAniso : 1);
  t.maps[lod] = filtered(new THREE.Texture(maps as unknown as HTMLImageElement), 1);
  return true;
}

/** The relief amount for a type (the Spirit Circle's is stronger). */
export function reliefFor(id: string, relief: number): number {
  return id === 'spirit_circle' ? relief * SPIRIT_CIRCLE_RELIEF : relief;
}

/** Starts loading a type's LOD (and its textures); true once it is ready to draw. */
export function ensureType(t: Type6, lod: Lod, relief = BUILDING_RELIEF_V6): boolean {
  const st = t.state[lod];
  if (st === 'ready') {
    if (t.geoRelief[lod] !== relief) bakeGeometry(t, lod, relief);
    return true;
  }
  if (st) return false;
  t.state[lod] = 'loading';
  void (async () => {
    try {
      const [buf, ok] = await Promise.all([
        fetch(`${ASSET_BASE}${t.baked.meshes[lod]}`).then((r) => (r.ok ? r.arrayBuffer() : null)),
        loadTextures(t, lod),
      ]);
      if (!buf || !ok) throw new Error('missing files');
      t.meshes[lod] = parseBaked(buf);
      bakeGeometry(t, lod, relief);
      t.state[lod] = 'ready';
    } catch (err) {
      console.warn(`baked6 ${t.id} ${lod}: ${String(err)}`);
      t.state[lod] = 'failed';
    }
  })();
  return false;
}

/**
 * The geometry of a type's LOD: the baked mesh with its relief pushed along
 * each normal (relief × edge × amount). Attributes: position (moved),
 * normal, uv (the atlas, fixed to the surface), aMisc (edge, part, sway).
 */
export function bakeGeometry(t: Type6, lod: Lod, relief: number): THREE.BufferGeometry {
  const m = t.meshes[lod]!;
  const n = m.vertexCount, d = m.data;
  const amount = reliefFor(t.id, relief);
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), misc = new Float32Array(n * 3);
  let top = 0;
  for (let i = 0; i < n; i++) {
    const o = i * BAKED_STRIDE;
    const x = d[o]!, y = d[o + 1]!, z = d[o + 2]!, nx = d[o + 3]!, ny = d[o + 4]!, nz = d[o + 5]!;
    const edge = d[o + 8]!;
    const k = d[o + 10]! * edge * amount;
    pos[i * 3] = x + nx * k; pos[i * 3 + 1] = y + ny * k; pos[i * 3 + 2] = z + nz * k;
    nor[i * 3] = nx; nor[i * 3 + 1] = ny; nor[i * 3 + 2] = nz;
    uv[i * 2] = d[o + 6]!; uv[i * 2 + 1] = d[o + 7]!;
    misc[i * 3] = edge; misc[i * 3 + 1] = d[o + 9]!; misc[i * 3 + 2] = d[o + 11]!;
    top = Math.max(top, y);
  }
  t.topY = top;
  const g = t.geos[lod] ?? new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aMisc', new THREE.BufferAttribute(misc, 3));
  g.setIndex(new THREE.BufferAttribute(m.index, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  t.geos[lod] = g;
  t.geoRelief[lod] = relief;
  return g;
}

/** 11e(D): picture points are looked up on this grid (per side of the picture). */
const PICK_GRID = 64;

/**
 * A point of the flat picture (front frame fractions from the top-left) on
 * the shape, proxy space: the front camera's ray through it meets the baked
 * mesh. A miss lies on the plane through the middle. Cached per point.
 */
export function pictureToProxy(t: Type6, fx: number, fy: number): [number, number, number] {
  // 11e(D): snapped to a 1/64 grid, so the burning fire's random points hit the cache (each miss is a ray against every triangle).
  fx = Math.round(fx * PICK_GRID) / PICK_GRID;
  fy = Math.round(fy * PICK_GRID) / PICK_GRID;
  const key = `${fx.toFixed(4)},${fy.toFixed(4)}`;
  const hit = t.picks.get(key);
  if (hit) return hit;
  const cam = t.proxy.views[0]!;
  const [x0, y0, x1, y1] = t.flatCrop;
  const sx = x0 + fx * (x1 - x0), sr = y0 + fy * (y1 - y0);
  const p = (cam.azimuthDeg * Math.PI) / 180, th = (cam.pitchDeg * Math.PI) / 180;
  const xr = (sx - cam.anchor[0]) / cam.scale, up = (cam.anchor[1] - sr) / cam.scale;
  // On the plane z' = 0 of the view: y = up / cos θ.
  const px = xr * Math.cos(p), py = up / Math.cos(th), pz = -xr * Math.sin(p);
  const [dx, dy, dz] = viewDir(cam);
  let out: [number, number, number] = [px, py, pz];
  const m = t.meshes.high ?? t.meshes.low;
  if (m) {
    const ox = px + dx * 1e4, oy = py + dy * 1e4, oz = pz + dz * 1e4;
    let best = Infinity;
    const d = m.data, idx = m.index;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i]! * BAKED_STRIDE, b = idx[i + 1]! * BAKED_STRIDE, c = idx[i + 2]! * BAKED_STRIDE;
      const e1x = d[b]! - d[a]!, e1y = d[b + 1]! - d[a + 1]!, e1z = d[b + 2]! - d[a + 2]!;
      const e2x = d[c]! - d[a]!, e2y = d[c + 1]! - d[a + 1]!, e2z = d[c + 2]! - d[a + 2]!;
      // Ray direction −d.
      const qx = -dy * e2z + dz * e2y, qy = -dz * e2x + dx * e2z, qz = -dx * e2y + dy * e2x;
      const det = e1x * qx + e1y * qy + e1z * qz;
      if (Math.abs(det) < 1e-9) continue;
      const inv = 1 / det;
      const tx = ox - d[a]!, ty = oy - d[a + 1]!, tz = oz - d[a + 2]!;
      const u = (tx * qx + ty * qy + tz * qz) * inv;
      if (u < 0 || u > 1) continue;
      const rx = ty * e1z - tz * e1y, ry = tz * e1x - tx * e1z, rz = tx * e1y - ty * e1x;
      const v = (-dx * rx - dy * ry - dz * rz) * inv;
      if (v < 0 || u + v > 1) continue;
      const s = (e2x * rx + e2y * ry + e2z * rz) * inv;
      if (s > 0 && s < best) best = s;
    }
    if (best < Infinity) out = [ox - dx * best, oy - dy * best, oz - dz * best];
    t.picks.set(key, out);
  }
  return out;
}

/** The view names, for labels. */
export const VIEWS6 = VIEW_NAMES;
