// Stage 11e (C): loads the v6 four-view buildings for the Shapes look.
//
// At start only the small JSON files are read: A's art description
// (`buildings6/<id>.json`) and B's proxy (`proxies/<id>.json`, version 6).
// The heavy parts load lazily, the first time a building of that type is
// drawn (ensureType): the baked mesh for the quality in use
// (`<id>.v6.high.bin` or `.low.bin`), the colour atlas (sRGB, mipmapped,
// anisotropic) and one packed "maps" texture in the same layout:
//
//   R: bump (A's blurred depth plus a little brightness)
//   G: cloth sway weight (0 at a hanging edge, 1 at the hem)
//   B: warm glow (windows, lanterns, braziers, fire)
//   A: cyan glow (spirit flames)
//
// The relief map never goes to the GPU: it is sampled once per vertex on the
// CPU (mixed over the vertex's two views, times its edge fade) and baked
// into the positions, so the shadow pass and the picking use the same shape.
//
// Two 2048² textures with mipmaps are about 45 MB of GPU memory a building
// type, so only the types that exist in the world are loaded.
//
// `?proxydir=proxies-standin` (dev) reads the stand-in bake of
// scripts/standin6.mjs instead of B's files.

import * as THREE from 'three';
import { ASSET_BASE } from '../assets';
import {
  BIN_STRIDE, type Building6, type Mesh6, type Proxy6, VIEW_NAMES, parseMesh6, uvOf, validateProxy6, viewDir, viewUvRows,
} from './v6';

/** Every v6 building. */
export const IDS6 = [
  'lodge', 'truth_lodge', 'ember_lodge', 'spear_lodge', 'shade_lodge', 'tower', 'dock', 'balloon_lodge', 'spirit_circle', 'campfire',
] as const;

/** Relief: proxy units (front sheet px) a vertex moves along its normal at full relief (±1) and full edge. */
export const BUILDING_RELIEF_V6 = 5;
/** Anisotropic filtering: never more than this (nor the renderer's maximum). */
export const MAX_ANISOTROPY = 8;
/**
 * The anisotropy the colour atlas gets by default. 1 (trilinear mipmaps only):
 * on the SwiftShader benchmark 8 cost +35% and 2 +21% frame time at High, past
 * the 15% budget. `?aniso=N` (dev) asks for more, up to MAX_ANISOTROPY.
 */
export const ANISOTROPY_DEFAULT = 1;

export type Lod = 'high' | 'low';

export interface Type6 {
  id: string;
  proxy: Proxy6;
  b6: Building6;
  /** Per view, proxy space to atlas UV (top-down): u = U·(x,y,z,1), v = V·(x,y,z,1). */
  uv: { U: [number, number, number, number]; V: [number, number, number, number] }[];
  /** Part index by name. */
  parts: Map<string, number>;
  /** Sheet px per flat-picture px (the flat look's frame), and the flat picture's sheet crop. */
  flatRawPerPx: number;
  flatCrop: [number, number, number, number];
  colour: THREE.Texture | null;
  maps: THREE.DataTexture | null;
  /** The relief map on the CPU (0..255, 128 = 0), atlas layout, rows from the top. */
  relief: Uint8Array | null;
  meshes: Partial<Record<Lod, Mesh6>>;
  /** B's vis bits per vertex (bit k: view k sees it), if the file is there. */
  vis: Partial<Record<Lod, Uint8Array>>;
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
/** The renderer's maximum anisotropy (call once with renderer.capabilities.getMaxAnisotropy()). */
export function setMaxAnisotropy(n: number, search = typeof location !== 'undefined' ? location.search : ''): void {
  const asked = Number(new URLSearchParams(search).get('aniso') ?? ANISOTROPY_DEFAULT) || 1;
  maxAniso = Math.max(1, Math.min(MAX_ANISOTROPY, n, asked));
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

/** Reads the small files of every v6 building (the ones missing or not version 6 are left out). */
export async function loadLibrary6(dir = proxyDir()): Promise<Library6> {
  const lib: Library6 = new Map();
  await Promise.all(IDS6.map(async (id) => {
    const [proxy, b6] = await Promise.all([json<Proxy6>(`${ASSET_BASE}${dir}/${id}.json`), json<Building6>(`${ASSET_BASE}buildings6/${id}.json`)]);
    if (!proxy || !b6 || proxy.version !== 6) return;
    const errs = validateProxy6(proxy);
    if (errs.length) {
      console.warn(`proxy6 ${id}: ${errs.join('; ')}`);
      return;
    }
    lib.set(id, makeType6(id, proxy, b6, dir));
  }));
  return lib;
}

const dirs = new WeakMap<Type6, string>();

export function makeType6(id: string, proxy: Proxy6, b6: Building6, dir = 'proxies'): Type6 {
  const parts = new Map<string, number>();
  proxy.parts.forEach((p, k) => { if (p.name) parts.set(p.name, k); });
  const fi = b6.flatInfo;
  const front = b6.views[0]!;
  const t: Type6 = {
    id, proxy, b6,
    uv: proxy.views.map((cam, k) => viewUvRows(b6, cam, k)),
    parts,
    flatRawPerPx: fi?.rawPerPx ?? (front.crop[2] - front.crop[0]) / 320,
    flatCrop: fi?.sheetCrop ?? front.crop,
    colour: null, maps: null, relief: null,
    meshes: {}, vis: {}, geos: {}, geoRelief: {}, state: {}, topY: 0, picks: new Map(),
  };
  dirs.set(t, dir);
  return t;
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function pixels(img: HTMLImageElement | null, w: number, h: number): Uint8ClampedArray | null {
  if (!img) return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}

function filtered<T extends THREE.Texture>(tex: T): T {
  tex.flipY = false; // top-down UVs, as the atlas rects are
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = maxAniso;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** The textures of a type (shared by both LODs). */
async function loadTextures(t: Type6): Promise<boolean> {
  if (t.colour) return true;
  const { w, h } = t.b6.atlas;
  const tx = t.b6.textures;
  const [colour, relief, bump, glow, cloth] = await Promise.all([
    loadImage(`${ASSET_BASE}${tx.colour}`), loadImage(`${ASSET_BASE}${tx.relief}`), loadImage(`${ASSET_BASE}${tx.bump}`),
    loadImage(`${ASSET_BASE}${tx.glow}`), loadImage(`${ASSET_BASE}${tx.cloth}`),
  ]);
  if (!colour) return false;
  const ct = new THREE.Texture(colour);
  ct.colorSpace = THREE.SRGBColorSpace;
  t.colour = filtered(ct);
  const rp = pixels(relief, w, h), bp = pixels(bump, w, h), gp = pixels(glow, w, h), cp = pixels(cloth, w, h);
  const maps = new Uint8Array(w * h * 4);
  t.relief = new Uint8Array(w * h).fill(128);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    maps[o] = bp ? bp[o]! : 128;
    maps[o + 1] = cp ? cp[o]! : 0;
    if (gp) {
      const r = gp[o]!, g = gp[o + 1]!;
      // A's glow is either warm (255, 138, 48) or spirit cyan (56, 236, 214), scaled.
      if (g > r) maps[o + 3] = Math.min(255, Math.round((g * 255) / 236));
      else maps[o + 2] = r;
    }
    if (rp) t.relief[i] = rp[o]!;
  }
  t.maps = filtered(new THREE.DataTexture(maps, w, h));
  t.maps.anisotropy = 1; // bump, cloth and glow don't need it (and it costs)
  return true;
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
      const dir = dirs.get(t) ?? 'proxies';
      const [buf, vis, ok] = await Promise.all([
        fetch(`${ASSET_BASE}${dir}/${t.id}.v6.${lod}.bin`).then((r) => (r.ok ? r.arrayBuffer() : null)),
        fetch(`${ASSET_BASE}${dir}/${t.id}.v6.${lod}.vis.bin`).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
        loadTextures(t),
      ]);
      if (!buf || !ok) throw new Error('missing files');
      t.meshes[lod] = parseMesh6(buf);
      if (vis && vis.byteLength === t.meshes[lod]!.vertexCount) t.vis[lod] = new Uint8Array(vis);
      bakeGeometry(t, lod, relief);
      t.state[lod] = 'ready';
    } catch (err) {
      console.warn(`proxy6 ${t.id} ${lod}: ${String(err)}`);
      t.state[lod] = 'failed';
    }
  })();
  return false;
}

/** Bilinear read of the relief map (−1..1) at an atlas UV. */
export function reliefAt(t: Type6, u: number, v: number): number {
  const r = t.relief;
  if (!r) return 0;
  const { w, h } = t.b6.atlas;
  const x = Math.min(w - 1, Math.max(0, u * w - 0.5)), y = Math.min(h - 1, Math.max(0, v * h - 0.5));
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const a = r[y0 * w + x0]! * (1 - fx) + r[y0 * w + x1]! * fx;
  const b = r[y1 * w + x0]! * (1 - fx) + r[y1 * w + x1]! * fx;
  return ((a * (1 - fy) + b * fy) - 128) / 127;
}

/**
 * The geometry of a type's LOD: the baked mesh with the relief pushed along
 * each normal (mixed relief × edge × relief amount). Attributes: position
 * (moved), normal, aLocal (unmoved: the shader projects it, so the picture
 * stays where it was painted), aW (the vertex's baked weights over the four
 * views), aVis (B's vis bits: which views see it), aMisc (edge, part).
 */
export function bakeGeometry(t: Type6, lod: Lod, relief: number): THREE.BufferGeometry {
  const m = t.meshes[lod]!;
  const n = m.vertexCount, d = m.data;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), loc = new Float32Array(n * 3);
  const w4 = new Float32Array(n * 4), misc = new Float32Array(n * 2), vis4 = new Float32Array(n * 4);
  const vis = t.vis[lod];
  let top = 0;
  for (let i = 0; i < n; i++) {
    const o = i * BIN_STRIDE;
    const x = d[o]!, y = d[o + 1]!, z = d[o + 2]!, nx = d[o + 3]!, ny = d[o + 4]!, nz = d[o + 5]!;
    const a = Math.round(d[o + 6]!) & 3, b = Math.round(d[o + 7]!) & 3, wb = Math.min(1, Math.max(0, d[o + 8]!));
    const edge = d[o + 9]!;
    let r = 0;
    if (relief > 0 && edge > 0) {
      const [ua, va] = uvOf(t.uv[a]!, x, y, z);
      r = reliefAt(t, ua, va) * (1 - wb);
      if (wb > 0) {
        const [ub, vb] = uvOf(t.uv[b]!, x, y, z);
        r += reliefAt(t, ub, vb) * wb;
      }
    }
    const k = r * edge * relief;
    pos[i * 3] = x + nx * k; pos[i * 3 + 1] = y + ny * k; pos[i * 3 + 2] = z + nz * k;
    nor[i * 3] = nx; nor[i * 3 + 1] = ny; nor[i * 3 + 2] = nz;
    loc[i * 3] = x; loc[i * 3 + 1] = y; loc[i * 3 + 2] = z;
    w4[i * 4 + a] += 1 - wb;
    w4[i * 4 + b] += wb;
    if (vis) for (let j = 0; j < 4; j++) vis4[i * 4 + j] = (vis[i]! >> j) & 1;
    misc[i * 2] = edge;
    misc[i * 2 + 1] = d[o + 10]!;
    top = Math.max(top, y);
  }
  for (const c of t.proxy.cards ?? []) top = Math.max(top, c.pos[1] + c.h);
  t.topY = top;
  const g = t.geos[lod] ?? new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('aLocal', new THREE.BufferAttribute(loc, 3));
  g.setAttribute('aW', new THREE.BufferAttribute(w4, 4));
  g.setAttribute('aMisc', new THREE.BufferAttribute(misc, 2));
  g.setAttribute('aVis', new THREE.BufferAttribute(vis4, 4));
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
      const a = idx[i]! * BIN_STRIDE, b = idx[i + 1]! * BIN_STRIDE, c = idx[i + 2]! * BIN_STRIDE;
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
