// Shared-point topology of the cube-sphere grid.
//
// Points on cube edges and corners appear on 2 or 3 faces. Each distinct
// physical point gets one "unique id"; the sculpting code edits unique points
// and writes the result to every alias, so faces can never disagree.

import { type Fx } from './fixed';
import { cubePoint, cubeDirFx, planetIndex } from './planet';

export interface Topology {
  n: number;
  /** Grid index -> unique point id. */
  uniqueOf: Int32Array;
  uniqueCount: number;
  /** CSR list of grid indices per unique id: aliasList[aliasStart[u] .. aliasStart[u + 1]). */
  aliasStart: Int32Array;
  aliasList: Int32Array;
  /** Unit direction of each unique point, 16.16 fixed point, xyz interleaved. */
  dir: Int32Array;
}

const cache = new Map<number, Topology>();

export function getTopology(n: number): Topology {
  const hit = cache.get(n);
  if (hit) return hit;
  const count = 6 * n * n;
  const uniqueOf = new Int32Array(count);
  const keyToId = new Map<number, number>();
  const span = 2 * (n - 1) + 1;
  const dirs: Fx[] = [];
  for (let face = 0; face < 6; face++) {
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const [x, y, z] = cubePoint(n, face, i, j);
        const key = ((x + n - 1) * span + (y + n - 1)) * span + (z + n - 1);
        let id = keyToId.get(key);
        if (id === undefined) {
          id = keyToId.size;
          keyToId.set(key, id);
          const [dx, dy, dz] = cubeDirFx(x, y, z);
          dirs.push(dx, dy, dz);
        }
        uniqueOf[planetIndex(n, face, i, j)] = id;
      }
    }
  }
  const uniqueCount = keyToId.size;
  const aliasStart = new Int32Array(uniqueCount + 1);
  for (let g = 0; g < count; g++) aliasStart[uniqueOf[g]! + 1]!++;
  for (let u = 0; u < uniqueCount; u++) aliasStart[u + 1]! += aliasStart[u]!;
  const fill = aliasStart.slice(0, uniqueCount);
  const aliasList = new Int32Array(count);
  for (let g = 0; g < count; g++) aliasList[fill[uniqueOf[g]!]!++] = g;
  const topo: Topology = { n, uniqueOf, uniqueCount, aliasStart, aliasList, dir: Int32Array.from(dirs) };
  cache.set(n, topo);
  return topo;
}

/** Squared chord distance between two unique points, in (16.16 units)^2. Exact integer. */
export function chord2(topo: Topology, a: number, b: number): number {
  const d = topo.dir;
  const dx = d[a * 3]! - d[b * 3]!;
  const dy = d[a * 3 + 1]! - d[b * 3 + 1]!;
  const dz = d[a * 3 + 2]! - d[b * 3 + 2]!;
  return dx * dx + dy * dy + dz * dz; // < 2^36: exact
}
