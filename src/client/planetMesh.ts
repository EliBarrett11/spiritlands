// Builds render meshes from the sim's integer planet heights, and keeps them
// up to date as the sim changes them.
//
// The terrain is split into patches (TILE x TILE quads, several per cube face).
// When heights change, only the patches holding changed points or their
// neighbours (whose normals depend on them) are rebuilt. Displayed heights ease
// toward the sim's heights between ticks, so sculpting animates smoothly.

import * as THREE from 'three';
import { FACES, cubePoint, planetIndex, type Planet } from '../sim/planet';
import { getTopology, type Topology } from '../sim/topology';

export const PLANET_RADIUS = 100;
/** World units per integer height step. */
export const HEIGHT_SCALE = 0.06;
/** Quads per patch edge. */
export const TILE = 16;
/** How quickly displayed heights catch up with the sim (per second). */
const EASE_RATE = 16;

export interface PatchInfo {
  face: number;
  i0: number;
  j0: number;
  i1: number; // inclusive vertex range
  j1: number;
  mesh: THREE.Mesh;
}

export interface GridLocation {
  face: number;
  i: number;
  j: number;
}

export class PlanetView {
  readonly group = new THREE.Group();
  readonly patches: PatchInfo[] = [];
  readonly patchMeshes: THREE.Mesh[] = [];
  readonly topo: Topology;
  readonly n: number;
  /** Unit direction per grid point (float, for rendering), xyz interleaved. */
  readonly dirs: Float32Array;
  /** Heights currently shown, per grid index. They ease toward the sim's heights. */
  readonly shown: Float32Array;
  /** Normal per unique point, xyz interleaved. */
  private normals: Float32Array;
  private readonly tilesPerFace: number;
  private readonly animating = new Set<number>();
  water: THREE.Mesh;
  private waterDepth: THREE.BufferAttribute;
  /** Milliseconds spent rebuilding meshes in the last update. */
  lastRebuildMs = 0;
  /** Patches rebuilt in the last update. */
  lastRebuildPatches = 0;

  constructor(
    readonly planet: Planet,
    terrainMaterial: THREE.Material,
    waterMaterial: THREE.Material,
  ) {
    const n = planet.n;
    this.n = n;
    this.topo = getTopology(n);
    this.tilesPerFace = Math.ceil((n - 1) / TILE);
    const count = 6 * n * n;
    this.dirs = new Float32Array(count * 3);
    for (let face = 0; face < 6; face++) {
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const idx = planetIndex(n, face, i, j);
          const [x, y, z] = cubePoint(n, face, i, j);
          const len = Math.hypot(x, y, z);
          this.dirs[idx * 3] = x / len;
          this.dirs[idx * 3 + 1] = y / len;
          this.dirs[idx * 3 + 2] = z / len;
        }
      }
    }
    this.shown = Float32Array.from(planet.heights);
    this.normals = new Float32Array(this.topo.uniqueCount * 3);
    for (let u = 0; u < this.topo.uniqueCount; u++) this.computeNormal(u);

    for (let face = 0; face < 6; face++) {
      for (let tj = 0; tj < this.tilesPerFace; tj++) {
        for (let ti = 0; ti < this.tilesPerFace; ti++) {
          const i0 = ti * TILE, j0 = tj * TILE;
          const i1 = Math.min(n - 1, i0 + TILE);
          const j1 = Math.min(n - 1, j0 + TILE);
          const geo = new THREE.BufferGeometry();
          const mesh = new THREE.Mesh(geo, terrainMaterial);
          const patch: PatchInfo = { face, i0, j0, i1, j1, mesh };
          this.fillPatch(patch, true);
          this.patches.push(patch);
          this.patchMeshes.push(mesh);
          this.group.add(mesh);
        }
      }
    }
    const { geometry, depth } = this.buildWaterGeometry();
    this.waterDepth = depth;
    this.water = new THREE.Mesh(geometry, waterMaterial);
    this.water.renderOrder = 1;
    this.group.add(this.water);
  }

  private radiusAt(g: number): number {
    return PLANET_RADIUS + this.shown[g]! * HEIGHT_SCALE;
  }

  private posInto(g: number, out: THREE.Vector3): THREE.Vector3 {
    const r = this.radiusAt(g);
    return out.set(this.dirs[g * 3]! * r, this.dirs[g * 3 + 1]! * r, this.dirs[g * 3 + 2]! * r);
  }

  /**
   * Smooth normal of one unique point: the sum of the face normals of every
   * triangle that touches it, on every face it appears on. Because shared
   * points use one normal, there are no lighting seams at face edges.
   */
  private computeNormal(u: number): void {
    const { n, topo } = this;
    const a = _a, b = _b, c = _c, acc = _acc.set(0, 0, 0);
    for (let k = topo.aliasStart[u]!; k < topo.aliasStart[u + 1]!; k++) {
      const g = topo.aliasList[k]!;
      const face = Math.floor(g / (n * n));
      const rem = g - face * n * n;
      const j = Math.floor(rem / n);
      const i = rem - j * n;
      for (let qj = j - 1; qj <= j; qj++) {
        if (qj < 0 || qj > n - 2) continue;
        for (let qi = i - 1; qi <= i; qi++) {
          if (qi < 0 || qi > n - 2) continue;
          const i00 = planetIndex(n, face, qi, qj), i10 = i00 + 1;
          const i01 = i00 + n, i11 = i01 + 1;
          // Triangles 00-10-11 and 00-11-01 (u x v points outward).
          if (g === i00 || g === i10 || g === i11) {
            this.posInto(i00, a); this.posInto(i10, b); this.posInto(i11, c);
            acc.add(_fn.crossVectors(_e1.subVectors(b, a), _e2.subVectors(c, a)));
          }
          if (g === i00 || g === i11 || g === i01) {
            this.posInto(i00, a); this.posInto(i11, b); this.posInto(i01, c);
            acc.add(_fn.crossVectors(_e1.subVectors(b, a), _e2.subVectors(c, a)));
          }
        }
      }
    }
    acc.normalize();
    this.normals[u * 3] = acc.x;
    this.normals[u * 3 + 1] = acc.y;
    this.normals[u * 3 + 2] = acc.z;
  }

  /** Writes one patch's vertex data from the displayed heights. */
  fillPatch(p: PatchInfo, first = false): void {
    const { n, dirs } = this;
    const unique = this.topo.uniqueOf;
    const w = p.i1 - p.i0 + 1;
    const h = p.j1 - p.j0 + 1;
    const geo = p.mesh.geometry as THREE.BufferGeometry;
    let posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
    let norAttr = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
    if (!posAttr || !norAttr) {
      posAttr = new THREE.BufferAttribute(new Float32Array(w * h * 3), 3);
      norAttr = new THREE.BufferAttribute(new Float32Array(w * h * 3), 3);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      norAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', posAttr);
      geo.setAttribute('normal', norAttr);
    }
    const pos = posAttr.array as Float32Array;
    const nor = norAttr.array as Float32Array;
    let k = 0;
    for (let j = p.j0; j <= p.j1; j++) {
      for (let i = p.i0; i <= p.i1; i++) {
        const idx = planetIndex(n, p.face, i, j);
        const r = this.radiusAt(idx);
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
    posAttr.needsUpdate = true;
    norAttr.needsUpdate = true;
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
    geo.computeBoundingBox();
  }

  /** Index of every patch that contains grid point (face, i, j) as a vertex. */
  private patchesOf(face: number, i: number, j: number, out: Set<number>): void {
    const T = this.tilesPerFace;
    const ti = Math.min(Math.floor(i / TILE), T - 1);
    const tj = Math.min(Math.floor(j / TILE), T - 1);
    const tiLo = i % TILE === 0 && i > 0 ? ti - 1 : ti;
    const tjLo = j % TILE === 0 && j > 0 ? tj - 1 : tj;
    for (let a = tiLo; a <= ti; a++) for (let b = tjLo; b <= tj; b++) out.add((face * T + b) * T + a);
  }

  /** Water: a sphere at sea level on the same grid, carrying the depth per vertex. */
  private buildWaterGeometry(): { geometry: THREE.BufferGeometry; depth: THREE.BufferAttribute } {
    const { n, dirs } = this;
    const count = 6 * n * n;
    const pos = new Float32Array(count * 3);
    const depth = new Float32Array(count);
    for (let idx = 0; idx < count; idx++) {
      pos[idx * 3] = dirs[idx * 3]! * PLANET_RADIUS;
      pos[idx * 3 + 1] = dirs[idx * 3 + 1]! * PLANET_RADIUS;
      pos[idx * 3 + 2] = dirs[idx * 3 + 2]! * PLANET_RADIUS;
      depth[idx] = -this.shown[idx]!;
    }
    // Every quad is included, because sculpting can turn any land into sea.
    // The shader discards water that is above the ground.
    const index: number[] = [];
    for (let face = 0; face < 6; face++) {
      for (let j = 0; j < n - 1; j++) {
        for (let i = 0; i < n - 1; i++) {
          const a = planetIndex(n, face, i, j), b = a + 1;
          const c = a + n, d = c + 1;
          index.push(a, b, d, a, d, c);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(pos.map((v) => v / PLANET_RADIUS), 3));
    const depthAttr = new THREE.BufferAttribute(depth, 1);
    depthAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('depth', depthAttr);
    geometry.setIndex(index);
    geometry.computeBoundingSphere();
    return { geometry, depth: depthAttr };
  }

  /** Tells the view which grid points the sim changed this tick. */
  markChanged(indices: readonly number[]): void {
    for (const g of indices) this.animating.add(g);
  }

  /** Snaps every displayed height to the sim and rebuilds everything. */
  resetAll(): void {
    this.shown.set(this.planet.heights);
    this.animating.clear();
    for (let u = 0; u < this.topo.uniqueCount; u++) this.computeNormal(u);
    for (const p of this.patches) this.fillPatch(p);
    const depth = this.waterDepth.array as Float32Array;
    for (let g = 0; g < depth.length; g++) depth[g] = -this.shown[g]!;
    this.waterDepth.needsUpdate = true;
  }

  /** Eases displayed heights toward the sim and rebuilds the patches that moved. */
  update(dt: number): void {
    if (this.animating.size === 0) {
      this.lastRebuildMs = 0;
      this.lastRebuildPatches = 0;
      return;
    }
    const t0 = performance.now();
    const { n, topo } = this;
    const heights = this.planet.heights;
    const k = 1 - Math.exp(-dt * EASE_RATE);
    const dirtyUnique = new Set<number>();
    const depth = this.waterDepth.array as Float32Array;
    for (const g of this.animating) {
      const target = heights[g]!;
      let s = this.shown[g]!;
      s += (target - s) * k;
      if (Math.abs(target - s) < 0.02) {
        s = target;
        this.animating.delete(g);
      }
      this.shown[g] = s;
      depth[g] = -s;
      // This point and its 1-ring neighbours need new normals. Neighbours on
      // other faces are covered because every alias of a changed point is listed.
      const face = Math.floor(g / (n * n));
      const rem = g - face * n * n;
      const j = Math.floor(rem / n);
      const i = rem - j * n;
      for (let dj = -1; dj <= 1; dj++) {
        const jj = j + dj;
        if (jj < 0 || jj >= n) continue;
        for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          if (ii < 0 || ii >= n) continue;
          dirtyUnique.add(topo.uniqueOf[planetIndex(n, face, ii, jj)]!);
        }
      }
    }
    this.waterDepth.needsUpdate = true;

    const dirtyPatches = new Set<number>();
    for (const u of dirtyUnique) {
      this.computeNormal(u);
      for (let a = topo.aliasStart[u]!; a < topo.aliasStart[u + 1]!; a++) {
        const g = topo.aliasList[a]!;
        const face = Math.floor(g / (n * n));
        const rem = g - face * n * n;
        const j = Math.floor(rem / n);
        this.patchesOf(face, rem - j * n, j, dirtyPatches);
      }
    }
    for (const p of dirtyPatches) this.fillPatch(this.patches[p]!);
    this.lastRebuildPatches = dirtyPatches.size;
    this.lastRebuildMs = performance.now() - t0;
  }

  /** The grid location nearest to a direction, plus fractional coordinates. */
  locate(dir: THREE.Vector3): GridLocation & { fi: number; fj: number } {
    const H = this.n - 1;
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
    return { face, fi, fj, i: Math.round(fi), j: Math.round(fj) };
  }

  /** Displayed terrain height (height units, interpolated) under a direction. */
  heightAt(dir: THREE.Vector3): number {
    const n = this.n;
    const H = n - 1;
    const { face, fi, fj } = this.locate(dir);
    const i0 = Math.min(H - 1, Math.floor(fi)), j0 = Math.min(H - 1, Math.floor(fj));
    const ti = fi - i0, tj = fj - j0;
    const hs = this.shown;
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

  /** Unit direction of a grid point. */
  dirOf(loc: GridLocation, out = new THREE.Vector3()): THREE.Vector3 {
    const g = planetIndex(this.n, loc.face, loc.i, loc.j);
    return out.set(this.dirs[g * 3]!, this.dirs[g * 3 + 1]!, this.dirs[g * 3 + 2]!);
  }

  /** Chord length of one grid step at a grid point (matches the sim's brush measure). */
  stepChord(loc: GridLocation): number {
    const ni = loc.i < this.n - 1 ? loc.i + 1 : loc.i - 1;
    const a = this.dirOf(loc, new THREE.Vector3());
    const b = this.dirOf({ face: loc.face, i: ni, j: loc.j }, new THREE.Vector3());
    return a.distanceTo(b);
  }

  /** A direction over a sizeable piece of lowland, to point the camera at first. */
  landmarkDirection(): THREE.Vector3 {
    const n = this.n;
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
    if (best < 0) return new THREE.Vector3(0, 0, 1);
    return new THREE.Vector3(this.dirs[best * 3]!, this.dirs[best * 3 + 1]!, this.dirs[best * 3 + 2]!);
  }

  dispose(): void {
    for (const p of this.patches) p.mesh.geometry.dispose();
    this.water.geometry.dispose();
  }
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _acc = new THREE.Vector3();
const _fn = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
