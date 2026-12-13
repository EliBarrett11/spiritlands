// Stage 14a: coastal points for the Dock tests and measurements: land points
// next to open water (a water body of at least OPEN_WATER points, not a pond),
// within 8 steps of a home; where a home has fewer than `want`, the nearest
// `want` within 40 steps. `want` of them are picked at random (a fixed LCG
// seeded by the home: test code, not the sim), repeating if there are fewer.
import { MAX_NEIGHBOURS, bfs } from '../../src/sim/graph';
import { nodeHeight } from '../../src/sim/pathfind';
import type { MatchState } from '../../src/sim/state';

export const OPEN_WATER = 60;

export function coastPoints(m: MatchState, home: number, want = 50): number[] {
  const h = (u: number) => nodeHeight(m.graph, m.heights, u);
  const N = m.graph.topo.uniqueCount;
  const body = new Int32Array(N).fill(-1);
  const size: number[] = [];
  for (let v = 0; v < N; v++) {
    if (h(v) > 0 || body[v]! >= 0) continue;
    const id = size.length;
    const q = [v];
    body[v] = id;
    for (let k = 0; k < q.length; k++) {
      const x = q[k]!;
      for (let s = 0; s < m.graph.count[x]!; s++) {
        const y = m.graph.nbr[x * MAX_NEIGHBOURS + s]!;
        if (h(y) <= 0 && body[y]! < 0) { body[y] = id; q.push(y); }
      }
    }
    size.push(q.length);
  }
  const nodes: [number, number][] = [];
  bfs(m.graph, home, 40, (u, d) => { nodes.push([u, d]); return true; });
  const list: [number, number][] = [];
  for (const [u, d] of nodes) {
    if (h(u) <= 0) continue;
    for (let k = 0; k < m.graph.count[u]!; k++) {
      const v = m.graph.nbr[u * MAX_NEIGHBOURS + k]!;
      if (h(v) <= 0 && size[body[v]!]! >= OPEN_WATER) { list.push([u, d]); break; }
    }
  }
  let pool = list.filter(([, d]) => d <= 8).map(([u]) => u);
  if (pool.length < want) pool = list.slice(0, Math.max(want, pool.length)).map(([u]) => u);
  let x = Math.imul(home, 2654435761) >>> 0;
  const rnd = () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x; };
  const out: number[] = [];
  const left = pool.slice();
  for (let k = 0; k < want && pool.length > 0; k++) {
    if (left.length === 0) left.push(...pool);
    out.push(left.splice(rnd() % left.length, 1)[0]!);
  }
  return out;
}

/** The grid point (on its first face) of a node. */
export function gridOf(m: MatchState, u: number): { face: number; i: number; j: number } {
  const n = m.graph.n;
  const g = m.graph.g0[u]!;
  const face = Math.floor(g / (n * n));
  const rem = g - face * n * n;
  const j = Math.floor(rem / n);
  return { face, i: rem - j * n, j };
}
