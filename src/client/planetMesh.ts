// Builds render meshes from the sim's integer planet heights, and keeps them
// up to date as the sim changes them.
//
// The terrain is drawn at SUB times the sim's grid resolution: between sim
// points the surface follows a smooth (Catmull-Rom) curve through them, so
// hills are round instead of faceted. This is visual only; the sim's height
// grid is unchanged. The same smooth surface gives unit heights (heightAt),
// normals, and the water depth the water shader colours by.
//
// The terrain is split into patches (TILE x TILE sim quads, several per cube
// face). When heights change, only the patches near changed points are
// rebuilt. Displayed heights ease toward the sim's heights between ticks, so
// sculpting animates smoothly.

import * as THREE from 'three';
import { FACES, planetIndex, type Planet } from '../sim/planet';
import { getTopology, type Topology } from '../sim/topology';
import { fogUV } from './fogView';

export const PLANET_RADIUS = 100;
/** World units per integer height step. */
export const HEIGHT_SCALE = 0.06;
/** Sim quads per patch edge. */
export const TILE = 16;
/** Render vertices per sim grid step (the terrain mesh is SUB times finer than the sim grid). */
export const SUB = 2;
/** How quickly displayed heights catch up with the sim (per second). */
const EASE_RATE = 16;
/** Sim steps around a changed point whose render vertices can move (Catmull-Rom reach, plus normals). */
const REACH = 3;

export interface PatchInfo {
  face: number;
  i0: number;
  j0: number;
  i1: number; // inclusive sim-grid range
  j1: number;
  mesh: THREE.Mesh;
}

export interface GridLocation {
  face: number;
  i: number;
  j: number;
}

/** Catmull-Rom weights for t in 0..1 (points at -1, 0, 1, 2). */
function crWeights(t: number, out: Float64Array): void {
  const t2 = t * t, t3 = t2 * t;
  out[0] = 0.5 * (-t3 + 2 * t2 - t);
  out[1] = 0.5 * (3 * t3 - 5 * t2 + 2);
  out[2] = 0.5 * (-3 * t3 + 4 * t2 + t);
  out[3] = 0.5 * (t3 - t2);
}
const _wi = new Float64Array(4);
const _wj = new Float64Array(4);

export class PlanetView {
  readonly group = new THREE.Group();
  readonly patches: PatchInfo[] = [];
  readonly patchMeshes: THREE.Mesh[] = [];
  readonly topo: Topology;
  readonly n: number;
  /** Render vertices per face edge (SUB * (n - 1) + 1). */
  readonly m: number;
  /** Unit direction per grid point (float, for rendering), xyz interleaved. */
  readonly dirs: Float32Array;
  /** Heights currently shown, per grid index. They ease toward the sim's heights. */
  readonly shown: Float32Array;
  /** Ambient occlusion per sim grid point (1 open, lower in valleys and creases). */
  private aoGrid: Float32Array;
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
    this.m = SUB * (n - 1) + 1;
    this.topo = getTopology(n);
    this.tilesPerFace = Math.ceil((n - 1) / TILE);
    const count = 6 * n * n;
    this.dirs = new Float32Array(count * 3);
    const d = new THREE.Vector3();
    for (let face = 0; face < 6; face++) {
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const idx = planetIndex(n, face, i, j);
          this.gridDir(face, i, j, d);
          this.dirs[idx * 3] = d.x;
          this.dirs[idx * 3 + 1] = d.y;
          this.dirs[idx * 3 + 2] = d.z;
        }
      }
    }
    this.shown = Float32Array.from(planet.heights);
    this.aoGrid = new Float32Array(count).fill(1);
    for (let g = 0; g < count; g++) this.computeAO(g);

    const { geometry, depth } = this.buildWaterGeometry();
    this.waterDepth = depth;
    this.water = new THREE.Mesh(geometry, waterMaterial);
    this.water.renderOrder = 1;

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
    this.waterDepth.needsUpdate = true;
    this.group.add(this.water);
  }

  /** Unit direction of a (fractional) grid position on a face. */
  gridDir(face: number, fi: number, fj: number, out: THREE.Vector3): THREE.Vector3 {
    const f = FACES[face]!;
    const H = this.n - 1;
    const a = 2 * fi - H, b = 2 * fj - H;
    return out.set(
      f.n[0] * H + f.u[0] * a + f.v[0] * b,
      f.n[1] * H + f.u[1] * a + f.v[1] * b,
      f.n[2] * H + f.u[2] * a + f.v[2] * b,
    ).normalize();
  }

  /** A shown height on a face, extended linearly past the face's edges. */
  private hAt(face: number, i: number, j: number): number {
    const H = this.n - 1;
    const n = this.n;
    const base = face * n * n;
    const s = this.shown;
    const ci = i < 0 ? 0 : i > H ? H : i;
    const cj = j < 0 ? 0 : j > H ? H : j;
    let h = s[base + cj * n + ci]!;
    if (ci !== i) {
      const inner = i < 0 ? 1 : H - 1;
      h += (h - s[base + cj * n + inner]!) * Math.abs(i - ci);
    }
    if (cj !== j) {
      const inner = j < 0 ? 1 : H - 1;
      h += (s[base + cj * n + ci]! - s[base + inner * n + ci]!) * Math.abs(j - cj);
    }
    return h;
  }

  /** Smooth (Catmull-Rom) height at a fractional grid position on a face. */
  smoothHeight(face: number, fi: number, fj: number): number {
    const H = this.n - 1;
    const i0 = Math.min(H - 1, Math.max(0, Math.floor(fi)));
    const j0 = Math.min(H - 1, Math.max(0, Math.floor(fj)));
    crWeights(fi - i0, _wi);
    crWeights(fj - j0, _wj);
    let sum = 0;
    for (let b = 0; b < 4; b++) {
      const wj = _wj[b]!;
      if (wj === 0) continue;
      let row = 0;
      for (let a = 0; a < 4; a++) {
        const wi = _wi[a]!;
        if (wi !== 0) row += wi * this.hAt(face, i0 - 1 + a, j0 - 1 + b);
      }
      sum += wj * row;
    }
    return sum;
  }

  /** Ambient occlusion of one sim grid point: lower where the land around stands higher. */
  private computeAO(g: number): void {
    const n = this.n;
    const face = Math.floor(g / (n * n));
    const rem = g - face * n * n;
    const j = Math.floor(rem / n);
    const i = rem - j * n;
    const h = Math.max(0, this.shown[g]!);
    let sum = 0, cnt = 0;
    for (let dj = -2; dj <= 2; dj++) {
      for (let di = -2; di <= 2; di++) {
        if (di === 0 && dj === 0) continue;
        sum += Math.max(0, this.hAt(face, i + di, j + dj));
        cnt++;
      }
    }
    const rise = sum / cnt - h; // + in hollows, - on ridges
    this.aoGrid[g] = Math.min(1.08, Math.max(0.45, 1 - rise * 0.022));
  }

  private aoAt(face: number, fi: number, fj: number): number {
    const H = this.n - 1, n = this.n;
    const i0 = Math.min(H - 1, Math.floor(fi)), j0 = Math.min(H - 1, Math.floor(fj));
    const ti = fi - i0, tj = fj - j0;
    const b = face * n * n, a = this.aoGrid;
    const a00 = a[b + j0 * n + i0]!, a10 = a[b + j0 * n + i0 + 1]!;
    const a01 = a[b + (j0 + 1) * n + i0]!, a11 = a[b + (j0 + 1) * n + i0 + 1]!;
    return (a00 * (1 - ti) + a10 * ti) * (1 - tj) + (a01 * (1 - ti) + a11 * ti) * tj;
  }

  /**
   * Surface normal at a direction, from the smooth heights a small step
   * around it. Every sample finds its own face, so normals agree across
   * face edges (no lighting seams).
   */
  private normalAt(dir: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const t1 = _t1.crossVectors(dir, Math.abs(dir.y) < 0.9 ? _Y : _X).normalize();
    const t2 = _t2.crossVectors(dir, t1);
    const e = 0.35 / (this.n - 1) / SUB;
    const r = (v: THREE.Vector3) => PLANET_RADIUS + this.heightAt(v) * HEIGHT_SCALE;
    const pa = _pa.copy(dir).addScaledVector(t1, e).normalize();
    const pb = _pb.copy(dir).addScaledVector(t1, -e).normalize();
    pa.multiplyScalar(r(pa));
    pb.multiplyScalar(r(pb));
    const pc = _pc.copy(dir).addScaledVector(t2, e).normalize();
    const pd = _pd.copy(dir).addScaledVector(t2, -e).normalize();
    pc.multiplyScalar(r(pc));
    pd.multiplyScalar(r(pd));
    out.crossVectors(_e1.subVectors(pa, pb), _e2.subVectors(pc, pd));
    if (out.dot(dir) < 0) out.negate();
    return out.normalize();
  }

  /** Writes one patch's vertex data (and the water depth under it) from the displayed heights. */
  fillPatch(p: PatchInfo, first = false): void {
    const { m } = this;
    const fi0 = p.i0 * SUB, fj0 = p.j0 * SUB, fi1 = p.i1 * SUB, fj1 = p.j1 * SUB;
    const w = fi1 - fi0 + 1;
    const h = fj1 - fj0 + 1;
    const geo = p.mesh.geometry as THREE.BufferGeometry;
    let posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
    let norAttr = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
    let aoAttr = geo.getAttribute('ao') as THREE.BufferAttribute | undefined;
    if (!posAttr || !norAttr || !aoAttr) {
      posAttr = new THREE.BufferAttribute(new Float32Array(w * h * 3), 3);
      norAttr = new THREE.BufferAttribute(new Float32Array(w * h * 3), 3);
      aoAttr = new THREE.BufferAttribute(new Float32Array(w * h), 1);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      norAttr.setUsage(THREE.DynamicDrawUsage);
      aoAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', posAttr);
      geo.setAttribute('normal', norAttr);
      geo.setAttribute('ao', aoAttr);
    }
    const pos = posAttr.array as Float32Array;
    const nor = norAttr.array as Float32Array;
    const ao = aoAttr.array as Float32Array;
    const depth = this.waterDepth.array as Float32Array;
    const base = p.face * m * m;
    const d = _d, nv = _nv;
    let k = 0;
    for (let fj = fj0; fj <= fj1; fj++) {
      for (let fi = fi0; fi <= fi1; fi++) {
        const gi = fi / SUB, gj = fj / SUB;
        const hh = this.smoothHeight(p.face, gi, gj);
        this.gridDir(p.face, gi, gj, d);
        const r = PLANET_RADIUS + hh * HEIGHT_SCALE;
        pos[k * 3] = d.x * r;
        pos[k * 3 + 1] = d.y * r;
        pos[k * 3 + 2] = d.z * r;
        this.normalAt(d, nv);
        nor[k * 3] = nv.x;
        nor[k * 3 + 1] = nv.y;
        nor[k * 3 + 2] = nv.z;
        ao[k] = this.aoAt(p.face, gi, gj);
        depth[base + fj * m + fi] = -hh;
        k++;
      }
    }
    posAttr.needsUpdate = true;
    norAttr.needsUpdate = true;
    aoAttr.needsUpdate = true;
    if (first) {
      // Stage 10: where each vertex reads the fog texture (fixed).
      const fuv = new Float32Array(w * h * 2);
      let q = 0;
      for (let fj = fj0; fj <= fj1; fj++) for (let fi = fi0; fi <= fi1; fi++) fogUV(this.n, p.face, fi / SUB, fj / SUB, fuv, q++);
      geo.setAttribute('fogUV', new THREE.BufferAttribute(fuv, 2));
      const idx: number[] = [];
      for (let j = 0; j < h - 1; j++) {
        for (let i = 0; i < w - 1; i++) {
          const a = j * w + i, b = a + 1, c = a + w, dd = c + 1;
          idx.push(a, b, dd, a, dd, c);
        }
      }
      geo.setIndex(idx);
    }
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
  }

  /** Every patch within REACH sim steps of grid point (face, i, j). */
  private patchesNear(face: number, i: number, j: number, out: Set<number>): void {
    const T = this.tilesPerFace, H = this.n - 1;
    const lo = (v: number) => Math.max(0, Math.min(T - 1, Math.floor(Math.max(0, v - REACH) / TILE)));
    const hi = (v: number) => Math.max(0, Math.min(T - 1, Math.floor(Math.min(H, v + REACH) / TILE)));
    // A point on a tile boundary is a vertex of the tile below it too.
    for (let a = lo(i); a <= hi(i); a++) for (let b = lo(j); b <= hi(j); b++) out.add((face * T + b) * T + a);
  }

  /** Water: a sphere at sea level on the render grid, carrying the depth per vertex. */
  private buildWaterGeometry(): { geometry: THREE.BufferGeometry; depth: THREE.BufferAttribute } {
    const { m } = this;
    const count = 6 * m * m;
    const pos = new Float32Array(count * 3);
    const nrm = new Float32Array(count * 3);
    const depth = new Float32Array(count);
    const fuv = new Float32Array(count * 2);
    const d = new THREE.Vector3();
    for (let face = 0; face < 6; face++) {
      for (let fj = 0; fj < m; fj++) {
        for (let fi = 0; fi < m; fi++) {
          const idx = face * m * m + fj * m + fi;
          this.gridDir(face, fi / SUB, fj / SUB, d);
          pos[idx * 3] = d.x * PLANET_RADIUS;
          pos[idx * 3 + 1] = d.y * PLANET_RADIUS;
          pos[idx * 3 + 2] = d.z * PLANET_RADIUS;
          nrm[idx * 3] = d.x; nrm[idx * 3 + 1] = d.y; nrm[idx * 3 + 2] = d.z;
          fogUV(this.n, face, fi / SUB, fj / SUB, fuv, idx);
        }
      }
    }
    // Every quad is included, because sculpting can turn any land into sea.
    // The shader discards water that is above the ground.
    const index = new Uint32Array(6 * (m - 1) * (m - 1) * 6);
    let k = 0;
    for (let face = 0; face < 6; face++) {
      for (let j = 0; j < m - 1; j++) {
        for (let i = 0; i < m - 1; i++) {
          const a = face * m * m + j * m + i, b = a + 1;
          const c = a + m, dd = c + 1;
          index[k++] = a; index[k++] = b; index[k++] = dd;
          index[k++] = a; index[k++] = dd; index[k++] = c;
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    const depthAttr = new THREE.BufferAttribute(depth, 1);
    depthAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('depth', depthAttr);
    geometry.setAttribute('fogUV', new THREE.BufferAttribute(fuv, 2));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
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
    for (let g = 0; g < this.shown.length; g++) this.computeAO(g);
    for (const p of this.patches) this.fillPatch(p);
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
    const { n } = this;
    const heights = this.planet.heights;
    const k = 1 - Math.exp(-dt * EASE_RATE);
    const dirtyPatches = new Set<number>();
    const dirtyAO = new Set<number>();
    for (const g of this.animating) {
      const target = heights[g]!;
      let s = this.shown[g]!;
      s += (target - s) * k;
      if (Math.abs(target - s) < 0.02) {
        s = target;
        this.animating.delete(g);
      }
      this.shown[g] = s;
      // Every alias of a changed point is listed, so neighbouring faces are covered.
      const face = Math.floor(g / (n * n));
      const rem = g - face * n * n;
      const j = Math.floor(rem / n);
      const i = rem - j * n;
      this.patchesNear(face, i, j, dirtyPatches);
      for (let dj = -2; dj <= 2; dj++) {
        for (let di = -2; di <= 2; di++) {
          const ii = i + di, jj = j + dj;
          if (ii >= 0 && jj >= 0 && ii < n && jj < n) dirtyAO.add(planetIndex(n, face, ii, jj));
        }
      }
    }
    for (const g of dirtyAO) this.computeAO(g);
    for (const p of dirtyPatches) this.fillPatch(this.patches[p]!);
    this.waterDepth.needsUpdate = true;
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

  /** Displayed terrain height (height units, on the smooth surface) under a direction. */
  heightAt(dir: THREE.Vector3): number {
    const { face, fi, fj } = this.locate(dir);
    return this.smoothHeight(face, fi, fj);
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

const _X = new THREE.Vector3(1, 0, 0);
const _Y = new THREE.Vector3(0, 1, 0);
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();
const _pa = new THREE.Vector3();
const _pb = new THREE.Vector3();
const _pc = new THREE.Vector3();
const _pd = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _d = new THREE.Vector3();
const _nv = new THREE.Vector3();
