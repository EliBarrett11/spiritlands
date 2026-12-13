// Placing buildings well (stage 14a): the spot the Build tool's ghost shows
// for a hovered point, and the facing a new ghost starts with. Integer only
// and read only: the client and the AI ask, the sim never calls these on its
// own. Every spot snapSpot gives with SPOT_OK passes checkLodgeSpot with the
// same tribe, so PlaceBuilding accepts it on the same state.
//
// - Snapping: the hovered spot if it is fine, else the best fine spot whose
//   anchor is within SNAP_STEPS walking steps of the hovered point (across a
//   cube-face seam too: each point is tried anchored on every face it lies
//   on, as footprints stay on one face; another face's anchor counts a step
//   further). Best: nearest as the crow flies, less a little for each point
//   of walkway shared with a neighbour's (a gap of exactly one lane).
//   A fine hovered spot that leaves a two-wide gap to a neighbour slides one
//   point to share the lane, if that spot is fine too.
// - The Dock: every facing at every spot is tried; best is the least
//   levelling, then the nearest, then the facing asked for.

import { BT_DOCK, BUILDING_TYPES, FACING_DIRS, doorPoint, footprintGrid } from './buildings';
import { FACES } from './planet';
import { bfs } from './graph';
import { chord2 } from './topology';
import { KIND_CIRCLE } from './entities';
import { type World, stepsChord2 } from './kin';
import { idiv } from './fixed';
import {
  type SpotContext, SPOT_EDGE, SPOT_OK, checkLodgeSpot, facingToward, levelWork, spotContext, validFacing,
} from './lodges';

export interface Snap { face: number; i: number; j: number; facing: number; reason: number; moved: boolean }

/** How far (walking steps from the hovered point) the ghost slides to a fine spot. */
export const SNAP_STEPS = 2;

/** One spot to try: an anchor (face, i, j), a facing, and how far it is from the hovered point. */
interface Cand { face: number; i: number; j: number; facing: number; steps: number; d2: number }

function gridOfAlias(n: number, g: number): { face: number; i: number; j: number } {
  const face = Math.floor(g / (n * n));
  const rem = g - face * n * n;
  const j = Math.floor(rem / n);
  return { face, i: rem - j * n, j };
}

/** The 3D grid direction of a facing on a face (integer). */
function facingDir(face: number, facing: number): [number, number, number] {
  const f = FACES[face]!;
  const [di, dj] = FACING_DIRS[facing]!;
  return [f.u[0] * di + f.v[0] * dj, f.u[1] * di + f.v[1] * dj, f.u[2] * di + f.v[2] * dj];
}

/** The facing on `toFace` that points most the way `facing` points on `face` (the same one on the same face). */
function carryFacing(face: number, facing: number, toFace: number): number {
  if (toFace === face) return facing;
  const d = facingDir(face, facing);
  let best = facing, bestDot = -0x7fffffff;
  for (let k = 0; k < 4; k++) {
    const e = facingDir(toFace, k);
    const dot = d[0] * e[0] + d[1] * e[1] + d[2] * e[2];
    if (dot > bestDot) { bestDot = dot; best = k; }
  }
  return best;
}

/** Points of `ctx.walls` (other buildings' footprints) two points out from a footprint: lanes it would share. */
function sharedLanes(w: World, ctx: SpotContext, c: { face: number; i: number; j: number; facing: number }, btype: number): number {
  let n = 0;
  for (const u of footprintGrid(w.graph.topo, w.graph.n, c.face, c.i, c.j, btype, c.facing, 2) ?? []) if (ctx.walls.has(u)) n++;
  return n;
}

/** Every anchor within SNAP_STEPS of the hovered point, on every face it lies on, nearest first. */
function candidates(w: World, face: number, i: number, j: number, facing: number, allFacings: boolean): Cand[] {
  const { graph } = w;
  const n = graph.n;
  const start = graph.topo.uniqueOf[(face * n + j) * n + i]!;
  const out: Cand[] = [];
  const nodes: [number, number][] = [];
  bfs(graph, start, SNAP_STEPS, (u, depth) => {
    nodes.push([u, depth]);
    return true;
  });
  for (const [u, depth] of nodes) {
    let steps = depth;
    const d2 = chord2(graph.topo, start, u);
    for (let k = graph.topo.aliasStart[u]!; k < graph.topo.aliasStart[u + 1]!; k++) {
      const a = gridOfAlias(n, graph.topo.aliasList[k]!);
      const f0 = carryFacing(face, facing, a.face);
      // (Another face's anchor counts a step further: the hovered face first.)
      steps += a.face === face ? 0 : 1;
      if (allFacings) for (let f = 0; f < 4; f++) out.push({ ...a, facing: f, steps: steps + (f === f0 ? 0 : 1), d2 });
      else out.push({ ...a, facing: f0, steps, d2 });
    }
  }
  return out;
}

function inGrid(w: World, face: number, i: number, j: number): boolean {
  const n = w.graph.n;
  const ok = (v: unknown) => typeof v === 'number' && (v | 0) === v;
  return ok(face) && ok(i) && ok(j) && face >= 0 && face <= 5 && i >= 0 && j >= 0 && i < n && j < n;
}

/**
 * The spot the ghost shows for a hover (see the head of the file). reason is
 * SPOT_OK when a fine spot was found (moved: whether it isn't the hovered
 * one), else the hovered spot's own reason (moved false).
 */
export function snapSpot(w: World, tribe: number, btype: number, face: number, i: number, j: number, facing: number): Snap {
  const f = validFacing(facing) ? facing : 0;
  const here: Snap = { face, i, j, facing: f, reason: SPOT_EDGE, moved: false };
  if (!inGrid(w, face, i, j) || !BUILDING_TYPES[btype]) return here;
  const ctx = spotContext(w);
  here.reason = checkLodgeSpot(w, face, i, j, f, btype, tribe, ctx);
  const dock = btype === BT_DOCK;
  const cell2 = Math.max(1, stepsChord2(w.graph, 10));
  if (here.reason === SPOT_OK && (dock || sharedLanes(w, ctx, here, btype) > 0)) return here;
  let best: Snap | null = null;
  let bestScore = 0x7fffffff, bestD2 = 0;
  for (const c of candidates(w, face, i, j, f, dock)) {
    if (c.face === face && c.i === i && c.j === j && c.facing === f) continue;
    // (A fine hovered spot only slides one point, to share a lane.)
    if (here.reason === SPOT_OK && (c.steps > 1 || c.facing !== carryFacing(face, f, c.face))) continue;
    if (checkLodgeSpot(w, c.face, c.i, c.j, c.facing, btype, tribe, ctx) !== SPOT_OK) continue;
    let score: number;
    if (dock) {
      let jumps = 0;
      for (const d of levelWork(w, c.face, c.i, c.j, c.facing, btype)) jumps += d;
      score = jumps * 4 + c.steps * 3;
    } else {
      const shared = Math.min(8, sharedLanes(w, ctx, c, btype));
      if (here.reason === SPOT_OK && shared === 0) continue;
      // Nearest (in quarter cells squared, as the crow flies), less a point per lane shared.
      score = idiv(c.d2 * 4, cell2) + (c.steps > SNAP_STEPS ? 4 : 0) - shared;
    }
    if (!best || score < bestScore || (score === bestScore && c.d2 < bestD2)) {
      best = { face: c.face, i: c.i, j: c.j, facing: c.facing, reason: SPOT_OK, moved: true };
      bestScore = score;
      bestD2 = c.d2;
    }
  }
  return best ?? here;
}

/** The tribe's Spirit Circle node, or -1. */
function homeOf(w: World, tribe: number): number {
  const t = w.tribes[tribe];
  if (t) return t.homeNode;
  for (const e of w.entities.list) if (e.kind === KIND_CIRCLE && !e.dead && e.tribe === tribe) return e.node;
  return -1;
}

/**
 * The facing a new ghost starts with at this spot. A Dock: the fine facing
 * needing the least levelling (its pier toward open water), else one whose
 * pier is over water. Anything else: the door toward the tribe's Spirit
 * Circle; if the spot is no good that way or the door faces a neighbour's
 * wall (the point past the door is a building), the next facing round that is
 * fine and open (a quarter turn either way first, then the back).
 */
export function defaultFacing(w: World, tribe: number, btype: number, face: number, i: number, j: number): number {
  if (!inGrid(w, face, i, j) || !BUILDING_TYPES[btype]) return 0;
  const home = homeOf(w, tribe);
  const f0 = home >= 0 ? facingToward(w, face, i, j, home) : 0;
  const ctx = spotContext(w);
  if (btype === BT_DOCK) {
    let best = -1, bestJumps = 0;
    for (let k = 0; k < 4; k++) {
      const f = (f0 + k) & 3;
      if (checkLodgeSpot(w, face, i, j, f, btype, tribe, ctx) !== SPOT_OK) continue;
      let jumps = 0;
      for (const d of levelWork(w, face, i, j, f, btype)) jumps += d;
      if (best < 0 || jumps < bestJumps) { best = f; bestJumps = jumps; }
    }
    if (best >= 0) return best;
    const n = w.graph.n;
    for (let k = 0; k < 4; k++) {
      const f = (f0 + k) & 3;
      const [pi, pj] = doorPoint(i, j, btype, f);
      if (pi < 0 || pj < 0 || pi >= n || pj >= n) continue;
      const u = w.graph.topo.uniqueOf[(face * n + pj) * n + pi]!;
      if (w.heights[w.graph.g0[u]!]! <= 0) return f;
    }
    return f0;
  }
  const n = w.graph.n;
  const order = [f0, (f0 + 1) & 3, (f0 + 3) & 3, (f0 + 2) & 3];
  let firstFine = -1;
  for (const f of order) {
    if (checkLodgeSpot(w, face, i, j, f, btype, tribe, ctx) !== SPOT_OK) continue;
    if (firstFine < 0) firstFine = f;
    // The point just past the door (two out from the front): open, or a neighbour's wall?
    const [di, dj] = FACING_DIRS[f]!;
    const [fi, fj] = doorPoint(i, j, btype, f);
    const pi = fi + di, pj = fj + dj;
    if (pi < 0 || pj < 0 || pi >= n || pj >= n) return f;
    const u = w.graph.topo.uniqueOf[(face * n + pj) * n + pi]!;
    if (!ctx.walls.has(u) && !ctx.blocked.has(u)) return f;
  }
  return firstFine >= 0 ? firstFine : f0;
}
