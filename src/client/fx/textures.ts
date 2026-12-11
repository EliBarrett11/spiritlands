// Stage 11 effects: every texture the effects use, made in code at load
// (no art files): a 4 x 4 atlas of particle shapes (soft glow, spark, two
// smoke puffs, a four-frame flame, a star, a ring, a rune, a rock, a leaf,
// a dust cloud, a bubble and a streak), a tiling noise texture (fbm, ridged
// and cell noise, for ribbons, ground effects, the ward dome and the heat
// haze) and the colour ramps particles take over their life (HDR: a
// flame's heart is brighter than white so the bloom picks it up).
//
// The generators are plain functions over arrays so tests can run them
// without a GPU; `createFxTextures` wraps them as three.js textures.

import * as THREE from 'three';

/** Particle shapes, by tile in the atlas. */
export const TILE = {
  GLOW: 0, SPARK: 1, SMOKE: 2, SMOKE2: 3, FLAME: 4, /* 4..7: the flame's frames */ STAR: 8, RING: 9, RUNE: 10,
  ROCK: 11, LEAF: 12, DUST: 13, BUBBLE: 14, STREAK: 15,
} as const;
export const FLAME_FRAMES = 4;
export const ATLAS_TILES = 4;

/** Colour-over-life ramps, by row. */
export const RAMP = {
  FIRE: 0, EMBER: 1, SMOKE: 2, SMOKE_PALE: 3, DUST: 4, SPIRIT: 5, FLAT: 6, FLASH: 7, LAVA: 8, STEAM: 9, SPLASH: 10,
  HOLD: 11, GOLD: 12, VIOLET: 13, ASH: 14, FIRE_SOFT: 15, HAND_FIRE: 16,
} as const;
export const RAMP_ROWS = 17;
export const RAMP_WIDTH = 64;

// --- noise

function hash2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise; `period` (lattice cells) makes it tile. */
export function vnoise2(x: number, y: number, seed = 0, period = 0): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const w = (a: number) => (period > 0 ? ((a % period) + period) % period : a);
  const a = hash2(w(ix), w(iy), seed), b = hash2(w(ix + 1), w(iy), seed);
  const c = hash2(w(ix), w(iy + 1), seed), d = hash2(w(ix + 1), w(iy + 1), seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function fbm2(x: number, y: number, seed = 0, octaves = 4, period = 0): number {
  let s = 0, amp = 0.5, norm = 0, f = 1;
  for (let o = 0; o < octaves; o++) {
    s += vnoise2(x * f, y * f, seed + o * 17, period > 0 ? period * f : 0) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return s / norm;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// --- the particle atlas

type Px = [number, number, number, number];

/** One tile's pixel at (x, y) in -1..1 (y up): rgb (brightness or colour) and alpha. */
function tilePixel(tile: number, x: number, y: number, out: Px): Px {
  const r = Math.hypot(x, y);
  out[0] = out[1] = out[2] = 1;
  out[3] = 0;
  switch (tile) {
    case TILE.GLOW:
      out[3] = Math.exp(-r * r * 4.5) * (1 - smooth(0.75, 1, r));
      break;
    case TILE.SPARK:
      out[3] = Math.min(1, Math.exp(-r * r * 38) + 0.4 * Math.exp(-r * r * 7)) * (1 - smooth(0.85, 1, r));
      break;
    case TILE.SMOKE: case TILE.SMOKE2: {
      const seed = tile === TILE.SMOKE ? 3 : 9;
      const n = fbm2(x * 2.2 + 5, y * 2.2 + 5, seed, 5);
      const n2 = fbm2(x * 4.5, y * 4.5, seed + 40, 3);
      const edge = 1 - smooth(0.35, 1.0, r + (n - 0.5) * 0.7);
      out[3] = clamp01(edge * (0.55 + 0.6 * n) * (0.8 + 0.4 * n2));
      // Lit from above: billows catch the light on top, shade underneath.
      const lum = 0.62 + 0.28 * y * 0.6 + 0.35 * (n2 - 0.5) + 0.15 * (1 - r);
      out[0] = out[1] = out[2] = clamp01(lum);
      break;
    }
    case TILE.FLAME: case TILE.FLAME + 1: case TILE.FLAME + 2: case TILE.FLAME + 3: {
      // A tongue of flame, wide at the base, licking up; each frame the
      // noise has moved on, so playing them in turn it flickers and rises.
      const f = tile - TILE.FLAME;
      const h = (y + 1) / 2; // 0 bottom .. 1 top
      const n = fbm2(x * 2.4 + f * 1.7, y * 2.0 - f * 0.9, 21, 4);
      const xs = x + (n - 0.5) * 0.7 * (0.2 + h);
      const width = 0.62 * Math.pow(Math.max(0, 1 - h), 0.75) * (0.75 + 0.5 * fbm2(f * 0.8, y * 3 - f, 5, 2));
      const body = width > 0.001 ? 1 - smooth(width * 0.45, width, Math.abs(xs)) : 0;
      const base = smooth(0.0, 0.18, h);
      const lick = smooth(0.25, 0.55, n + (1 - h) * 0.35);
      out[3] = clamp01(body * base * (0.35 + 0.65 * lick));
      // Hot (bright) at the heart, cooler at the edges and tips.
      const core = (1 - smooth(0, width * 0.7 + 0.01, Math.abs(xs))) * (1 - smooth(0.2, 0.8, h));
      out[0] = out[1] = out[2] = clamp01(0.45 + 0.55 * core + 0.1 * n);
      break;
    }
    case TILE.STAR: {
      const ax = Math.abs(x), ay = Math.abs(y);
      const rays = Math.exp(-ax * 26 - ay * 2.2) + Math.exp(-ay * 26 - ax * 2.2);
      out[3] = clamp01(Math.exp(-r * r * 30) + rays * 0.8 + 0.25 * Math.exp(-r * r * 5)) * (1 - smooth(0.85, 1, r));
      break;
    }
    case TILE.RING: {
      const d = (r - 0.74) / 0.11;
      out[3] = Math.exp(-d * d) * (1 - smooth(0.92, 1, r)) + 0.08 * (1 - smooth(0, 0.74, r));
      break;
    }
    case TILE.RUNE: {
      // A rune: a stave and a few angled strokes, from a fixed set of lines.
      const seg = (ax: number, ay: number, bx: number, by: number) => {
        const vx = bx - ax, vy = by - ay;
        const t = clamp01(((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy));
        return Math.hypot(x - ax - vx * t, y - ay - vy * t);
      };
      const d = Math.min(seg(0, -0.75, 0, 0.75), seg(0, 0.45, 0.45, 0.05), seg(0, 0.05, -0.42, -0.35), seg(0, -0.2, 0.38, -0.6));
      out[3] = clamp01(Math.exp(-d * d * 260) + 0.35 * Math.exp(-d * d * 30));
      break;
    }
    case TILE.ROCK: {
      const a = Math.atan2(y, x);
      const R = 0.62 + 0.22 * vnoise2(Math.cos(a) * 1.6 + 2, Math.sin(a) * 1.6 + 2, 77);
      const inside = 1 - smooth(R - 0.04, R, r);
      const speck = fbm2(x * 6, y * 6, 31, 3);
      const lum = clamp01(0.5 + 0.45 * (-x * 0.4 + y * 0.6) / R + 0.3 * (speck - 0.5));
      out[0] = 0.5 * lum; out[1] = 0.44 * lum; out[2] = 0.38 * lum;
      out[3] = inside;
      break;
    }
    case TILE.LEAF: {
      const e = (x * x) / 0.7 + (y * y) / 0.12;
      const rib = Math.exp(-y * y * 400) * (Math.abs(x) < 0.8 ? 1 : 0);
      out[0] = 0.42 - rib * 0.1; out[1] = 0.5 - rib * 0.1; out[2] = 0.16;
      out[3] = 1 - smooth(0.8, 1, e);
      break;
    }
    case TILE.DUST: {
      const n = fbm2(x * 1.8 + 11, y * 1.8, 13, 5);
      out[3] = clamp01((1 - smooth(0.2, 1, r + (n - 0.5) * 0.5)) * (0.4 + 0.8 * n));
      out[0] = out[1] = out[2] = clamp01(0.75 + 0.25 * y * 0.5 + 0.2 * (n - 0.5));
      break;
    }
    case TILE.BUBBLE: {
      const d = (r - 0.78) / 0.09;
      const hl = Math.exp(-((x + 0.32) ** 2 + (y - 0.34) ** 2) * 40);
      out[3] = clamp01(Math.exp(-d * d) * 0.85 + hl + 0.12 * (1 - smooth(0.7, 0.85, r)));
      break;
    }
    case TILE.STREAK:
      out[3] = Math.exp(-x * x * 1.6 - y * y * 55) * (1 - smooth(0.9, 1, Math.abs(x)));
      break;
  }
  return out;
}

/** The particle atlas: `tiles` x `tiles` shapes of `size` pixels, RGBA8. */
export function makeParticleAtlas(size = 128): { data: Uint8Array; width: number } {
  const width = size * ATLAS_TILES;
  const data = new Uint8Array(width * width * 4);
  const px: Px = [0, 0, 0, 0];
  for (let t = 0; t < ATLAS_TILES * ATLAS_TILES; t++) {
    const tx = (t % ATLAS_TILES) * size, ty = Math.floor(t / ATLAS_TILES) * size;
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        const x = ((i + 0.5) / size) * 2 - 1;
        const y = ((j + 0.5) / size) * 2 - 1; // row 0 is the bottom (texture v up)
        tilePixel(t, x, y, px);
        const o = ((ty + j) * width + tx + i) * 4;
        data[o] = Math.round(px[0] * 255);
        data[o + 1] = Math.round(px[1] * 255);
        data[o + 2] = Math.round(px[2] * 255);
        data[o + 3] = Math.round(clamp01(px[3]) * 255);
      }
    }
  }
  return { data, width };
}

/** Tiling noise: R and G fbm, B ridged, A cells (distance to the nearest point). */
export function makeNoise(size = 128): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  const P = 8; // lattice cells across
  const pts: [number, number][] = [];
  for (let k = 0; k < 64; k++) pts.push([hash2(k, 1, 91) * P, hash2(k, 2, 91) * P]);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = (i / size) * P, y = (j / size) * P;
      const a = fbm2(x, y, 1, 5, P);
      const b = fbm2(x + 3.3, y + 1.7, 2, 5, P);
      const rd = 1 - Math.abs(fbm2(x * 0.5, y * 0.5, 3, 4, P / 2) * 2 - 1);
      let cell = 9;
      for (const [px, py] of pts) {
        let dx = Math.abs(x - px), dy = Math.abs(y - py);
        dx = Math.min(dx, P - dx); dy = Math.min(dy, P - dy);
        cell = Math.min(cell, Math.hypot(dx, dy));
      }
      const o = (j * size + i) * 4;
      data[o] = Math.round(a * 255);
      data[o + 1] = Math.round(b * 255);
      data[o + 2] = Math.round(rd * rd * 255);
      data[o + 3] = Math.round(clamp01(cell / 0.9) * 255);
    }
  }
  return data;
}

/** Keys: [life fraction, r, g, b, alpha]. Colours above 1 glow (bloom). */
type Key = [number, number, number, number, number];
const RAMP_KEYS: Record<number, Key[]> = {
  [RAMP.FIRE]: [[0, 3.2, 2.2, 1.0, 0], [0.08, 2.6, 1.15, 0.25, 1], [0.35, 1.7, 0.42, 0.07, 0.9], [0.65, 0.95, 0.16, 0.03, 0.6], [0.85, 0.18, 0.1, 0.07, 0.35], [1, 0.08, 0.07, 0.06, 0]],
  // The Emberthrowers' hand fire: many tongues overlap there, so it starts orange, not white-hot.
  [RAMP.HAND_FIRE]: [[0, 1.9, 0.7, 0.15, 0], [0.1, 1.5, 0.42, 0.06, 1], [0.4, 1.1, 0.22, 0.03, 0.95], [0.7, 0.6, 0.09, 0.02, 0.6], [1, 0.08, 0.04, 0.03, 0]],
  [RAMP.FIRE_SOFT]: [[0, 2.6, 1.4, 0.45, 0], [0.1, 2.3, 0.95, 0.22, 0.85], [0.5, 1.4, 0.36, 0.06, 0.6], [1, 0.4, 0.07, 0.02, 0]],
  [RAMP.EMBER]: [[0, 6, 3.4, 1.2, 1], [0.3, 3.6, 1.2, 0.25, 1], [0.75, 1.6, 0.3, 0.05, 0.8], [1, 0.5, 0.06, 0.01, 0]],
  [RAMP.SMOKE]: [[0, 0.22, 0.2, 0.19, 0], [0.12, 0.2, 0.18, 0.17, 0.6], [0.6, 0.17, 0.16, 0.16, 0.45], [1, 0.16, 0.16, 0.16, 0]],
  [RAMP.SMOKE_PALE]: [[0, 0.75, 0.73, 0.7, 0], [0.15, 0.72, 0.7, 0.68, 0.5], [0.6, 0.66, 0.65, 0.64, 0.35], [1, 0.62, 0.62, 0.62, 0]],
  [RAMP.DUST]: [[0, 0.5, 0.41, 0.3, 0], [0.1, 0.48, 0.4, 0.3, 0.75], [0.55, 0.45, 0.38, 0.3, 0.5], [1, 0.43, 0.37, 0.3, 0]],
  [RAMP.SPIRIT]: [[0, 2.2, 3, 3, 1], [0.2, 0.7, 2.4, 2.3, 1], [0.6, 0.2, 1.2, 1.2, 0.7], [1, 0.05, 0.3, 0.35, 0]],
  [RAMP.FLAT]: [[0, 1, 1, 1, 1], [0.6, 1, 1, 1, 0.8], [1, 1, 1, 1, 0]],
  [RAMP.FLASH]: [[0, 3.6, 3.6, 4, 1], [0.15, 2, 2.3, 3, 0.9], [0.5, 0.6, 0.8, 1.5, 0.5], [1, 0.15, 0.25, 0.6, 0]],
  [RAMP.LAVA]: [[0, 5, 2.6, 0.6, 1], [0.4, 2.6, 0.7, 0.12, 1], [0.8, 0.5, 0.1, 0.04, 0.9], [1, 0.12, 0.06, 0.05, 0]],
  [RAMP.STEAM]: [[0, 0.95, 0.96, 0.98, 0], [0.2, 0.92, 0.94, 0.97, 0.35], [1, 0.9, 0.92, 0.95, 0]],
  [RAMP.SPLASH]: [[0, 1.2, 1.3, 1.4, 0.95], [0.5, 0.85, 0.95, 1, 0.7], [1, 0.8, 0.9, 1, 0]],
  [RAMP.HOLD]: [[0, 1, 1, 1, 1], [1, 1, 1, 1, 1]],
  [RAMP.GOLD]: [[0, 5, 4.4, 2.6, 1], [0.25, 2.6, 1.8, 0.6, 1], [0.7, 1, 0.55, 0.15, 0.6], [1, 0.3, 0.12, 0.02, 0]],
  [RAMP.VIOLET]: [[0, 4, 3, 5, 1], [0.3, 1.6, 0.6, 3, 0.9], [1, 0.3, 0.1, 0.6, 0]],
  [RAMP.ASH]: [[0, 0.3, 0.28, 0.27, 0], [0.1, 0.26, 0.25, 0.25, 0.9], [0.8, 0.24, 0.23, 0.23, 0.8], [1, 0.22, 0.22, 0.22, 0]],
};

/** The ramps as RGBA floats, RAMP_WIDTH x RAMP_ROWS. */
export function makeRamps(): Float32Array {
  const out = new Float32Array(RAMP_WIDTH * RAMP_ROWS * 4);
  for (let row = 0; row < RAMP_ROWS; row++) {
    const keys = RAMP_KEYS[row] ?? RAMP_KEYS[RAMP.FLAT]!;
    for (let i = 0; i < RAMP_WIDTH; i++) {
      const t = i / (RAMP_WIDTH - 1);
      let k = 0;
      while (k < keys.length - 2 && keys[k + 1]![0] < t) k++;
      const a = keys[k]!, b = keys[Math.min(k + 1, keys.length - 1)]!;
      const f = b[0] > a[0] ? clamp01((t - a[0]) / (b[0] - a[0])) : 0;
      const o = (row * RAMP_WIDTH + i) * 4;
      for (let c = 0; c < 4; c++) out[o + c] = a[c + 1]! + (b[c + 1]! - a[c + 1]!) * f;
    }
  }
  return out;
}

export interface FxTextures {
  atlas: THREE.DataTexture;
  noise: THREE.DataTexture;
  ramps: THREE.DataTexture;
}

let cached: FxTextures | null = null;

/** The effects' textures (made once). `small` halves the atlas (Low quality uses the same; it is cheap). */
export function createFxTextures(): FxTextures {
  if (cached) return cached;
  const a = makeParticleAtlas(128);
  const atlas = new THREE.DataTexture(a.data, a.width, a.width);
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.magFilter = THREE.LinearFilter;
  atlas.generateMipmaps = true;
  atlas.needsUpdate = true;
  const noise = new THREE.DataTexture(makeNoise(128), 128, 128);
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  noise.minFilter = THREE.LinearMipmapLinearFilter;
  noise.magFilter = THREE.LinearFilter;
  noise.generateMipmaps = true;
  noise.needsUpdate = true;
  const rf = makeRamps();
  const half = new Uint16Array(rf.length);
  for (let k = 0; k < rf.length; k++) half[k] = THREE.DataUtils.toHalfFloat(rf[k]!);
  const ramps = new THREE.DataTexture(half, RAMP_WIDTH, RAMP_ROWS, THREE.RGBAFormat, THREE.HalfFloatType);
  ramps.minFilter = ramps.magFilter = THREE.LinearFilter;
  ramps.wrapS = ramps.wrapT = THREE.ClampToEdgeWrapping;
  ramps.needsUpdate = true;
  cached = { atlas, noise, ramps };
  return cached;
}
