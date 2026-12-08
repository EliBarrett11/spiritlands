// Terrain sculpting: raise, lower and flatten with an integer brush.
//
// The brush is measured on the sphere, so it works the same across cube face
// edges and corners. Edits are made per unique point and copied to all of its
// aliases, so shared points always keep identical heights on every face.

import { idiv, isqrt } from './fixed';
import { HEIGHT_MAX, HEIGHT_MIN, planetIndex, type Planet } from './planet';
import { chord2, getTopology, type Topology } from './topology';
import type { BrushTarget } from './commands';

/** Height change per tick at the centre of a raise or lower brush. */
export const RAISE_STEP = 4;
/** Height change per tick for each point under a flatten brush. */
export const FLATTEN_STEP = 1;
/** Deepest ocean and highest peak that sculpting can reach. */
export const SCULPT_MIN = HEIGHT_MIN;
export const SCULPT_MAX = HEIGHT_MAX;
export const BRUSH_RADIUS_MIN = 1;
export const BRUSH_RADIUS_MAX = 16;

/** Falloff weights are in 0..FALLOFF_ONE. */
const FALLOFF_ONE = 1024;

export type SculptMode = 'raise' | 'lower' | 'flatten';

export function isValidBrush(planet: Planet, b: BrushTarget): boolean {
  const n = planet.n;
  const int = (v: unknown) => typeof v === 'number' && (v | 0) === v;
  return int(b.face) && int(b.i) && int(b.j) && int(b.radius)
    && b.face >= 0 && b.face < 6 && b.i >= 0 && b.i < n && b.j >= 0 && b.j < n
    && b.radius >= BRUSH_RADIUS_MIN && b.radius <= BRUSH_RADIUS_MAX;
}

/** Squared chord length of one grid step at the brush centre (on the centre's face). */
function stepChord2(topo: Topology, planet: Planet, b: BrushTarget): number {
  const n = planet.n;
  const c = topo.uniqueOf[planetIndex(n, b.face, b.i, b.j)]!;
  const ni = b.i < n - 1 ? b.i + 1 : b.i - 1;
  const o = topo.uniqueOf[planetIndex(n, b.face, ni, b.j)]!;
  return chord2(topo, c, o);
}

/**
 * Smooth bell falloff from 1 at the centre to 0 at the edge (smoothstep of
 * 1 - distance), all in integers. d2 and r2 are squared distances.
 */
export function falloff(d2: number, r2: number): number {
  if (d2 >= r2) return 0;
  // x = distance / radius in 0..1024
  const x = isqrt(idiv(d2 * FALLOFF_ONE * FALLOFF_ONE, r2));
  const s = FALLOFF_ONE - x;
  return idiv(s * s * (3 * FALLOFF_ONE - 2 * s), FALLOFF_ONE * FALLOFF_ONE);
}

/**
 * Applies one tick of a sculpt brush. Unique points flagged in `locked` are left alone. Pushes the grid index of every point
 * whose height changed (all aliases) onto `changed`.
 */
export function applySculpt(
  planet: Planet, mode: SculptMode, b: BrushTarget, changed: number[], locked?: Uint8Array,
): void {
  if (!isValidBrush(planet, b)) return;
  const topo = getTopology(planet.n);
  const heights = planet.heights;
  const centre = topo.uniqueOf[planetIndex(planet.n, b.face, b.i, b.j)]!;
  const r2 = stepChord2(topo, planet, b) * b.radius * b.radius;
  const target = heights[topo.aliasList[topo.aliasStart[centre]!]!]!;

  for (let u = 0; u < topo.uniqueCount; u++) {
    const d2 = chord2(topo, centre, u);
    if (d2 >= r2) continue;
    if (locked && locked[u]) continue; // e.g. under the Spirit Circle
    const g0 = topo.aliasList[topo.aliasStart[u]!]!;
    const h = heights[g0]!;
    let next = h;
    if (mode === 'flatten') {
      if (h < target) next = Math.min(target, h + FLATTEN_STEP);
      else if (h > target) next = Math.max(target, h - FLATTEN_STEP);
    } else {
      const delta = (RAISE_STEP * falloff(d2, r2) + (FALLOFF_ONE >> 1)) >> 10;
      next = mode === 'raise' ? h + delta : h - delta;
    }
    if (next < SCULPT_MIN) next = SCULPT_MIN;
    if (next > SCULPT_MAX) next = SCULPT_MAX;
    if (next === h) continue;
    for (let k = topo.aliasStart[u]!; k < topo.aliasStart[u + 1]!; k++) {
      const g = topo.aliasList[k]!;
      heights[g] = next;
      changed.push(g);
    }
  }
}
