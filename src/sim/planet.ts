// Planet terrain: a cube-sphere of 6 faces, each N x N integer height points.
//
// Grid point (face, i, j) sits at the integer cube point
//   n * H + u * a + v * b,  where H = N - 1, a = 2i - H, b = 2j - H
// and n, u, v are the face's normal and tangent axes. Points on a shared edge
// get the exact same integer cube point on both faces, so they get the same
// height. The sphere position is that cube point normalised.
//
// Heights are integers; sea level is 0. Terrain comes from integer value noise
// seeded from the match RNG, so every client generates the same world.

import { FX_ONE, type Fx, fxMul, fxLerp, fxDiv, fxFromInt, isqrt, idiv, fxClamp } from './fixed';

/** Height points per face edge. Change this one constant to resize the planet grid. */
export const PLANET_N = 64;
/** Fraction of grid points that end up above sea level (parts per 1000). */
export const LAND_PER_MILLE = 400;
export const HEIGHT_MIN = -60;
export const HEIGHT_MAX = 120;

export type Vec3i = readonly [number, number, number];

export interface FaceBasis {
  n: Vec3i;
  u: Vec3i;
  v: Vec3i;
}

/** Faces: +X, -X, +Y, -Y, +Z, -Z. For each, u x v = n, so triangles wind outward. */
export const FACES: readonly FaceBasis[] = [
  { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
  { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
];

export interface Planet {
  /** Points per face edge. */
  n: number;
  /** Seed the terrain noise was built from. */
  terrainSeed: number;
  /** Heights indexed by planetIndex(n, face, i, j). Sea level is 0. */
  heights: Int32Array;
}

export function planetIndex(n: number, face: number, i: number, j: number): number {
  return (face * n + j) * n + i;
}

/** Integer cube point for a grid point. Coordinates lie in [-(n-1), n-1]. */
export function cubePoint(n: number, face: number, i: number, j: number): [number, number, number] {
  const f = FACES[face]!;
  const h = n - 1;
  const a = 2 * i - h;
  const b = 2 * j - h;
  return [
    f.n[0] * h + f.u[0] * a + f.v[0] * b,
    f.n[1] * h + f.u[1] * a + f.v[1] * b,
    f.n[2] * h + f.u[2] * a + f.v[2] * b,
  ];
}

/** Unit direction of an integer cube point, in 16.16 fixed point. */
export function cubeDirFx(x: number, y: number, z: number): [Fx, Fx, Fx] {
  // len = |p| * 2^16, computed exactly with an integer square root.
  const len = isqrt((x * x + y * y + z * z) * 4294967296);
  const s = 4294967296; // 2^32: dir = p * 2^32 / len = p / |p| * 2^16
  return [idiv(x * s, len), idiv(y * s, len), idiv(z * s, len)];
}

// ---------------------------------------------------------------------------
// Integer value noise

function hash3(x: number, y: number, z: number, seed: number): number {
  let h = seed ^ Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x1b873593);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return h & 0xffff; // 0..65535 = [0, 1) in 16.16
}

function fade(t: Fx): Fx {
  // Smoothstep: t * t * (3 - 2t)
  return fxMul(fxMul(t, t), (3 * FX_ONE - 2 * t) | 0);
}

/** 3D value noise at a 16.16 position. Returns [0, 1) in 16.16. */
export function valueNoise3(x: Fx, y: Fx, z: Fx, seed: number): Fx {
  const ix = x >> 16;
  const iy = y >> 16;
  const iz = z >> 16;
  const tx = fade(x & 0xffff);
  const ty = fade(y & 0xffff);
  const tz = fade(z & 0xffff);
  const c000 = hash3(ix, iy, iz, seed);
  const c100 = hash3(ix + 1, iy, iz, seed);
  const c010 = hash3(ix, iy + 1, iz, seed);
  const c110 = hash3(ix + 1, iy + 1, iz, seed);
  const c001 = hash3(ix, iy, iz + 1, seed);
  const c101 = hash3(ix + 1, iy, iz + 1, seed);
  const c011 = hash3(ix, iy + 1, iz + 1, seed);
  const c111 = hash3(ix + 1, iy + 1, iz + 1, seed);
  const x00 = fxLerp(c000, c100, tx);
  const x10 = fxLerp(c010, c110, tx);
  const x01 = fxLerp(c001, c101, tx);
  const x11 = fxLerp(c011, c111, tx);
  const y0 = fxLerp(x00, x10, ty);
  const y1 = fxLerp(x01, x11, ty);
  return fxLerp(y0, y1, tz);
}

/** Fractal (fBm) value noise on a unit direction. Returns about [0, 1) in 16.16. */
export function fbm3(
  dx: Fx, dy: Fx, dz: Fx, seed: number, octaves: number, baseFreq: Fx,
): Fx {
  let freq = baseFreq;
  let amp = FX_ONE;
  let sum = 0;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    // Offset each octave so lattice points don't line up between octaves.
    const off = fxFromInt(17 * (o + 1));
    const n = valueNoise3(
      (fxMul(dx, freq) + off) | 0,
      (fxMul(dy, freq) + off * 2) | 0,
      (fxMul(dz, freq) + off * 3) | 0,
      (seed + Math.imul(o, 0x5bd1e995)) | 0,
    );
    sum = (sum + fxMul(n, amp)) | 0;
    total = (total + amp) | 0;
    freq = (freq * 2) | 0;
    amp = amp >> 1;
  }
  return fxDiv(sum, total);
}

// ---------------------------------------------------------------------------
// Terrain generation

function smoothstepFx(edge0: Fx, edge1: Fx, x: Fx): Fx {
  const t = fxClamp(fxDiv((x - edge0) | 0, (edge1 - edge0) | 0), 0, FX_ONE);
  return fade(t);
}

export function generatePlanet(terrainSeed: number, n: number = PLANET_N): Planet {
  const count = 6 * n * n;
  const heights = new Int32Array(count);
  const raw = new Int32Array(count);
  const hills = new Int32Array(count);
  const ridges = new Int32Array(count);

  const sContinent = terrainSeed | 0;
  const sWarp = (terrainSeed ^ 0x3c6ef372) | 0;
  const sHills = (terrainSeed ^ 0x1f83d9ab) | 0;
  const sRidge = (terrainSeed ^ 0x5be0cd19) | 0;

  for (let face = 0; face < 6; face++) {
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const [cx, cy, cz] = cubePoint(n, face, i, j);
        const [dx, dy, dz] = cubeDirFx(cx, cy, cz);
        const idx = planetIndex(n, face, i, j);

        // Domain warp gives the coastlines more interesting shapes.
        const warpAmp = 29491 /* 0.45 */;
        const wx = fxMul((fbm3(dx, dy, dz, sWarp, 2, FX_ONE) - (FX_ONE >> 1)) | 0, warpAmp);
        const wy = fxMul((fbm3(dy, dz, dx, sWarp + 1, 2, FX_ONE) - (FX_ONE >> 1)) | 0, warpAmp);
        const wz = fxMul((fbm3(dz, dx, dy, sWarp + 2, 2, FX_ONE) - (FX_ONE >> 1)) | 0, warpAmp);

        raw[idx] = fbm3((dx + wx) | 0, (dy + wy) | 0, (dz + wz) | 0, sContinent, 5, 98304 /* 1.5 */);
        hills[idx] = fbm3(dx, dy, dz, sHills, 3, fxFromInt(6));
        // Ridged noise for mountain chains: 1 - |2n - 1|, sharpened.
        const r = fbm3(dx, dy, dz, sRidge, 3, fxFromInt(3));
        let rr = (FX_ONE - Math.abs(2 * r - FX_ONE)) | 0;
        rr = fxMul(rr, rr);
        rr = fxMul(rr, rr);
        ridges[idx] = rr;
      }
    }
  }

  // Sea level: pick the threshold so that LAND_PER_MILLE of the points are land.
  const sorted = Int32Array.from(raw).sort();
  const seaIdx = Math.min(count - 1, ((count * (1000 - LAND_PER_MILLE)) / 1000) | 0);
  const sea = sorted[seaIdx]!;

  const landSpan = 11796 /* 0.18 */; // raw distance above sea for full inland height
  const oceanSpan = 9830 /* 0.15 */;
  const mountainStart = 3932 /* 0.06 */;
  const mountainFull = 13107 /* 0.2 */;

  for (let idx = 0; idx < count; idx++) {
    const elev = (raw[idx]! - sea) | 0;
    let h: number;
    if (elev >= 0) {
      const inland = fxClamp(fxDiv(elev, landSpan), 0, FX_ONE);
      // Gentle base rise from the coast, rolling hills, then mountains inland.
      const base = fxMul(inland, fxFromInt(16));
      const hillAmp = fxMul(inland, fxFromInt(30)) + fxFromInt(14);
      // Hills only add height, so lowlands roll instead of flattening at the coast.
      const hill = fxMul(fxClamp((hills[idx]! - 19661 /* 0.3 */) | 0, 0, FX_ONE), hillAmp);
      const mMask = smoothstepFx(mountainStart, mountainFull, elev);
      const mountain = fxMul(fxMul(ridges[idx]!, mMask), fxFromInt(95));
      h = ((base + hill + mountain) >> 16) + 1;
      if (h < 1) h = 1;
    } else {
      const depth = fxClamp(fxDiv(-elev | 0, oceanSpan), 0, FX_ONE);
      // sqrt-ish curve: shelves drop off quickly, then flatten into the deep.
      const curve = (FX_ONE - fxMul((FX_ONE - depth) | 0, (FX_ONE - depth) | 0)) | 0;
      h = -1 - (fxMul(curve, fxFromInt(-HEIGHT_MIN - 1)) >> 16);
    }
    heights[idx] = h < HEIGHT_MIN ? HEIGHT_MIN : h > HEIGHT_MAX ? HEIGHT_MAX : h;
  }

  return { n, terrainSeed, heights };
}

/** Fraction of land points in parts per 1000 (for tests and debug). */
export function landPerMille(planet: Planet): number {
  let land = 0;
  for (let k = 0; k < planet.heights.length; k++) if (planet.heights[k]! > 0) land++;
  return idiv(land * 1000, planet.heights.length);
}
