// Builds render meshes from the sim's integer planet heights.
//
// The terrain is split into patches (TILE x TILE quads per patch, several per
// cube face) so later stages can rebuild only the patch whose heights changed.

import * as THREE from 'three';
import { FACES, cubePoint, planetIndex, type Planet } from '../sim/planet';

export const PLANET_RADIUS = 100;
/** World units per integer height step. */
export const HEIGHT_SCALE = 0.06;
/** Quads per patch edge. */
export const TILE = 16;

export interface PlanetGrid {
  n: number;
  /** Unit sphere direction per grid point (indexed like the sim heights), xyz. */
  dirs: Float32Array;
  /** Unique vertex id per grid point: shared edge points get one id. */
  unique: Int32Array;
  uniqueCount: number;
}

export function buildGrid(n: number): PlanetGrid {
  const count = 6 * n * n;
  const dirs = new Float32Array(count * 3);
  const unique = new Int32Array(count);
  const keyToId = new Map<number, number>();
  const span = 2 * (n - 1) + 1;
  for (let face = 0; face < 6; face++) {
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const idx = planetIndex(n, face, i, j);
        const [x, y, z] = cubePoint(n, face, i, j);
        const len = Math.hypot(x, y, z);
        dirs[idx * 3] = x / len;
        dirs[idx * 3 + 1] = y / len;
        dirs[idx * 3 + 2] = z / len;
        const key = ((x + n - 1) * span + (y + n - 1)) * span + (z + n - 1);
        let id = keyToId.get(key);
        if (id === undefined) {
          id = keyToId.size;
          keyToId.set(key, id);
        }
        unique[idx] = id;
      }
    }
  }
  return { n, dirs, unique, uniqueCount: keyToId.size };
}

/** Radius of a grid point's surface. Underwater points sit at their true depth. */
function radiusFor(h: number): number {
  return PLANET_RADIUS + h * HEIGHT_SCALE;
}

/** Smooth vertex normals over the whole planet, shared across face edges. */
export function computeNormals(grid: PlanetGrid, heights: Int32Array): Float32Array {
  const { n, dirs, unique, uniqueCount } = grid;
  const acc = new Float32Array(uniqueCount * 3);
  const pos = (idx: number, out: THREE.Vector3) => {
    const r = radiusFor(heights[idx]!);
    return out.set(dirs[idx * 3]! * r, dirs[idx * 3 + 1]! * r, dirs[idx * 3 + 2]! * r);
  };
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), fn = new THREE.Vector3();
  const add = (idx: number, v: THREE.Vector3) => {
    const u = unique[idx]! * 3;
    acc[u] += v.x; acc[u + 1] += v.y; acc[u + 2] += v.z;
  };
  for (let face = 0; face < 6; face++) {
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        const i00 = planetIndex(n, face, i, j), i10 = planetIndex(n, face, i + 1, j);
        const i01 = planetIndex(n, face, i, j + 1), i11 = planetIndex(n, face, i + 1, j + 1);
        pos(i00, a); pos(i10, b); pos(i01, c); pos(i11, d);
        // Triangle 1: 00, 10, 11. Triangle 2: 00, 11, 01. (u x v = outward)
        fn.crossVectors(e1.subVectors(b, a), e2.subVectors(d, a));
        add(i00, fn); add(i10, fn); add(i11, fn);
        fn.crossVectors(e1.subVectors(d, a), e2.subVectors(c, a));
        add(i00, fn); add(i11, fn); add(i01, fn);
      }
    }
  }
  for (let u = 0; u < uniqueCount; u++) {
    const x = acc[u * 3]!, y = acc[u * 3 + 1]!, z = acc[u * 3 + 2]!;
    const l = Math.hypot(x, y, z) || 1;
    acc[u * 3] = x / l; acc[u * 3 + 1] = y / l; acc[u * 3 + 2] = z / l;
  }
  return acc;
}

export interface PatchInfo {
  face: number;
  i0: number;
  j0: number;
  i1: number; // inclusive vertex range
  j1: number;
  mesh: THREE.Mesh;
}

export class PlanetView {
  readonly group = new THREE.Group();
  readonly patches: PatchInfo[] = [];
  readonly grid: PlanetGrid;
  private normals: Float32Array;
  water: THREE.Mesh;

  constructor(
    readonly planet: Planet,
    terrainMaterial: THREE.Material,
    waterMaterial: THREE.Material,
  ) {
    const n = planet.n;
    this.grid = buildGrid(n);
    this.normals = computeNormals(this.grid, planet.heights);
    for (let face = 0; face < 6; face++) {
      for (let j0 = 0; j0 < n - 1; j0 += TILE) {
        for (let i0 = 0; i0 < n - 1; i0 += TILE) {
          const i1 = Math.min(n - 1, i0 + TILE);
          const j1 = Math.min(n - 1, j0 + TILE);
          const geo = new THREE.BufferGeometry();
          const mesh = new THREE.Mesh(geo, terrainMaterial);
          const patch: PatchInfo = { face, i0, j0, i1, j1, mesh };
          this.fillPatch(patch, true);
          this.patches.push(patch);
          this.group.add(mesh);
        }
      }
    }
    this.water = new THREE.Mesh(this.buildWaterGeometry(), waterMaterial);
    this.water.renderOrder = 1;
    this.group.add(this.water);
  }

  /** Rebuilds one patch's vertex data from the current heights. */
  fillPatch(p: PatchInfo, first = false): void {
    const { n, dirs, unique } = this.grid;
    const heights = this.planet.heights;
    const w = p.i1 - p.i0 + 1;
    const h = p.j1 - p.j0 + 1;
    const pos = new Float32Array(w * h * 3);
    const nor = new Float32Array(w * h * 3);
    let k = 0;
    for (let j = p.j0; j <= p.j1; j++) {
      for (let i = p.i0; i <= p.i1; i++) {
        const idx = planetIndex(n, p.face, i, j);
        const r = radiusFor(heights[idx]!);
        pos[k] = dirs[idx * 3]! * r;
        pos[k + 1] = dirs[idx * 3 + 1]! * r;
        pos[k + 2] = dirs[idx * 3 + 2]! * r;
        const u = unique[idx]! * 3;
        nor[k] = this.normals[u]!;
        nor[k + 1] = this.normals[u + 1]!;
        nor[k + 2] = this.normals[u + 2]!;
        k += 3;
      }
    }
    const geo = p.mesh.geometry as THREE.BufferGeometry;
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    if (first) {
      const idx: number[] = [];
      for (let j = 0; j < h - 1; j++) {
        for (let i = 0; i < w - 1; i++) {
          const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
          idx.push(a, b, d, a, d, c);
        }
      }
      geo.setIndex(idx);
    }
    geo.computeBoundingSphere();
  }

  /** Water: a sphere at sea level on the same grid, carrying depth per vertex. */
  private buildWaterGeometry(): THREE.BufferGeometry {
    const { n, dirs } = this.grid;
    const heights = this.planet.heights;
    const count = 6 * n * n;
    const pos = new Float32Array(count * 3);
    const depth = new Float32Array(count);
    for (let idx = 0; idx < count; idx++) {
      pos[idx * 3] = dirs[idx * 3]! * PLANET_RADIUS;
      pos[idx * 3 + 1] = dirs[idx * 3 + 1]! * PLANET_RADIUS;
      pos[idx * 3 + 2] = dirs[idx * 3 + 2]! * PLANET_RADIUS;
      depth[idx] = -heights[idx]!;
    }
    const index: number[] = [];
    for (let face = 0; face < 6; face++) {
      for (let j = 0; j < n - 1; j++) {
        for (let i = 0; i < n - 1; i++) {
          const a = planetIndex(n, face, i, j), b = planetIndex(n, face, i + 1, j);
          const c = planetIndex(n, face, i, j + 1), d = planetIndex(n, face, i + 1, j + 1);
          // Skip quads that are entirely well above the water.
          if (depth[a]! < -6 && depth[b]! < -6 && depth[c]! < -6 && depth[d]! < -6) continue;
          index.push(a, b, d, a, d, c);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(pos.slice().map((v) => v / PLANET_RADIUS), 3));
    geo.setAttribute('depth', new THREE.BufferAttribute(depth, 1));
    geo.setIndex(index);
    geo.computeBoundingSphere();
    return geo;
  }

  /** Terrain height (in integer height units, interpolated) under a direction. */
  heightAt(dir: THREE.Vector3): number {
    const n = this.planet.n;
    const H = n - 1;
    const ax = Math.abs(dir.x), ay = Math.abs(dir.y), az = Math.abs(dir.z);
    let face: number;
    if (ax >= ay && ax >= az) face = dir.x > 0 ? 0 : 1;
    else if (ay >= az) face = dir.y > 0 ? 2 : 3;
    else face = dir.z > 0 ? 4 : 5;
    const f = FACES[face]!;
    const dn = dir.x * f.n[0] + dir.y * f.n[1] + dir.z * f.n[2];
    const s = H / dn;
    const a = (dir.x * f.u[0] + dir.y * f.u[1] + dir.z * f.u[2]) * s;
    const b = (dir.x * f.v[0] + dir.y * f.v[1] + dir.z * f.v[2]) * s;
    const fi = Math.min(H, Math.max(0, (a + H) / 2));
    const fj = Math.min(H, Math.max(0, (b + H) / 2));
    const i0 = Math.min(H - 1, Math.floor(fi)), j0 = Math.min(H - 1, Math.floor(fj));
    const ti = fi - i0, tj = fj - j0;
    const hs = this.planet.heights;
    const h00 = hs[planetIndex(n, face, i0, j0)]!, h10 = hs[planetIndex(n, face, i0 + 1, j0)]!;
    const h01 = hs[planetIndex(n, face, i0, j0 + 1)]!, h11 = hs[planetIndex(n, face, i0 + 1, j0 + 1)]!;
    // Match the mesh triangulation (00-10-11, 00-11-01).
    if (ti >= tj) return h00 + (h10 - h00) * ti + (h11 - h10) * tj;
    return h00 + (h11 - h01) * ti + (h01 - h00) * tj;
  }

  /** Surface radius under a direction (never below sea level). */
  surfaceRadius(dir: THREE.Vector3): number {
    return PLANET_RADIUS + Math.max(0, this.heightAt(dir)) * HEIGHT_SCALE;
  }

  /** A direction over a sizeable piece of land, to point the camera at first. */
  landmarkDirection(): THREE.Vector3 {
    const n = this.planet.n;
    const hs = this.planet.heights;
    let best = -1, bestScore = -1;
    const R = 6;
    for (let face = 0; face < 6; face++) {
      for (let j = R; j < n - R; j += 2) {
        for (let i = R; i < n - R; i += 2) {
          const h = hs[planetIndex(n, face, i, j)]!;
          if (h <= 0) continue;
          let score = 0;
          for (let dj = -R; dj <= R; dj += 2) for (let di = -R; di <= R; di += 2) {
            const hh = hs[planetIndex(n, face, i + di, j + dj)]!;
            if (hh > 0) score += hh < 30 ? 1 : 0.3;
          }
          if (score > bestScore) { bestScore = score; best = planetIndex(n, face, i, j); }
        }
      }
    }
    const d = this.grid.dirs;
    if (best < 0) return new THREE.Vector3(0, 0, 1);
    return new THREE.Vector3(d[best * 3]!, d[best * 3 + 1]!, d[best * 3 + 2]!);
  }

  dispose(): void {
    for (const p of this.patches) p.mesh.geometry.dispose();
    this.water.geometry.dispose();
  }
}
