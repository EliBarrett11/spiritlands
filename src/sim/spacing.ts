// Stage 11: every unit has its own space.
//
// Each unit has a small round body (BODY_RADIUS_MILLI in units.ts: Kin and
// warriors 0.35 cells, the Spiritcaller 0.4). Once a tick, right after the
// unit update (step() in state.ts), pairs of units on the ground closer than
// their two radii are pushed apart a little, in id order, in whole 16.16
// steps, until they aren't:
//
// - A spatial hash buckets the units by the grid node they stand nearest to;
//   a unit only looks at the units in its own node's bucket and its (up to 8)
//   graph neighbours' (two bodies that touch are never more than one node
//   apart; the graph's neighbours cross face edges, so the hash does too).
//   To keep it cheap, each pair is looked at every other tick: on the ticks
//   matching the parity of its first unit's id.
// - How far each of a pair gives way follows how free it is to move: a unit
//   holding a place (waiting in a training line, praying, dancing round a
//   Campfire, levelling a plot, building, chopping, sinking in a mire) is an
//   anchor and is never moved by others, though it pushes them; a standing
//   unit gives way a little; a walking unit most (MOBILITY_*). Two anchors
//   that overlap (two units given the same spot) push apart like any other
//   pair. Of two walkers, the one with less of its path left goes first.
//   (A unit in a tower or a lodge has no body here at all. A warrior on
//   guard is a standing unit: nudged a little, it stays well inside the
//   1.5-cell leash that would walk it back to its post.)
// - A walking unit with another body ahead of it side-steps: it slides to
//   the side the other body isn't on, or to its right when the other is dead
//   ahead, so two units walking at each other pass right shoulder to right
//   shoulder, and a walker goes round a standing unit instead of through it.
//   Being pushed back by a body ahead slows it, but never by more than half
//   its pace, so a crowd always moves on.
// - A walker whose next path node has someone standing on it takes that node
//   as passed; on its last leg, if its spot is taken or someone stands just
//   ahead of it, it ends its walk there (an ordered move, attack-move, guard
//   post, gathering, going home, building or patrol: their arrival checks
//   allow it) and that becomes its spot. So a crowd sent to one point ends in
//   a ring round it, and nobody circles a taken spot. Prayers, dancers, a
//   caster walking into range and one going into a tower need their exact
//   place: they walk on to it and the unit there is pushed off.
// - A push never takes a unit onto a node it couldn't walk to from where it
//   stands: inside a building, from land into water, onto mire or lava, or up
//   or down more than a walkable step (so never off the ground it can reach).
//   Such a push goes only as far as the edge of the unit's own grid point's
//   square. Each unit stays on its own face, clamped to its edges (a position
//   on an edge is the same point as the neighbouring face's edge).
//
// The pass keeps no state of its own: everything it needs comes from the
// units' positions, paths and jobs, which the checksum already covers. All
// maths is integer (the few divisions done in doubles are exact; see fx and
// div), and pairs are visited in a fixed order.

import { type Fx, FX_ONE, fxCos, fxSin, idiv, isqrt } from './fixed';
import { aliasOnFace, MAX_NEIGHBOURS } from './graph';
import { FACES } from './planet';
import { MAX_CLIMB, nodeHeight } from './pathfind';
import { type Kin, isRaptor, kinOf, nearestNode } from './entities';
import { GROUND_LAVA, GROUND_MIRE } from './spells';
import { BODY_RADIUS_MILLI, UNITS } from './units';
import {
  type World, JOB_AMOVE, JOB_BUILD, JOB_FLEE, JOB_GATHER, JOB_GUARDCALLER, JOB_HOME, JOB_MOVE, JOB_NONE, JOB_PATROL,
  KIN_ABOARD, KIN_BUILDING, KIN_CHOPPING, KIN_DANCING, KIN_DEAD, KIN_DYING, KIN_HOME, KIN_LEVELLING, KIN_SPEED,
  KIN_PRAYING, KIN_QUEUING, KIN_THROWN, KIN_TOWER, KIN_WADING,
} from './kin';

/** Body radius of each role (ROLE_*), 16.16 cells. */
export const BODY_RADIUS: readonly Fx[] = BODY_RADIUS_MILLI.map((m) => idiv(m * FX_ONE, 1000));
/** The most a standing unit is pushed by one neighbour at a time (1/8 cell; each pair is seen every other tick). */
export const PUSH_STAND: Fx = idiv(FX_ONE, 8);
/** The most a walking unit is pushed (or side-steps) by one neighbour at a time (1/5 cell; a Kin walks 0.14 a tick). */
export const PUSH_MOVE: Fx = idiv(FX_ONE, 5);
/** Units are parted to this much (1/32 cell) past their two radii. */
export const SPACE_SLACK: Fx = FX_ONE >> 5;
/** How readily a unit gives way: an anchor not at all, a standing unit a little, a walking unit most. */
export const MOBILITY_ANCHOR = 0;
export const MOBILITY_STAND = 1;
export const MOBILITY_MOVE = 3;

/** Body radius of a unit, 16.16 cells. */
export function bodyRadius(k: Kin): Fx {
  return BODY_RADIUS[k.role] ?? BODY_RADIUS[0]!;
}

/** Whether a unit has a body on the ground (not inside a lodge or tower, flying, dying or dead). */
export function hasBody(k: Kin): boolean {
  const s = k.state;
  // (Stage 12: a Night Raptor flies: no body on the ground.)
  return !k.dead && s !== KIN_HOME && s !== KIN_TOWER && s !== KIN_THROWN && s !== KIN_DYING && s !== KIN_DEAD && s !== KIN_ABOARD && !isRaptor(k);
}

/** Whether a unit is walking a path. */
function walking(k: Kin): boolean {
  return k.pathIdx < k.path.length;
}

/** How readily a unit gives way (MOBILITY_*). */
export function mobility(k: Kin): number {
  const s = k.state;
  // Holding its place in a line, a prayer ring, a dance or on a plot, even while stepping between places.
  if (s === KIN_QUEUING || s === KIN_PRAYING || s === KIN_DANCING || s === KIN_LEVELLING || k.sink > 0) return MOBILITY_ANCHOR;
  if (walking(k)) return MOBILITY_MOVE;
  if (s === KIN_BUILDING || s === KIN_CHOPPING) return MOBILITY_ANCHOR;
  return MOBILITY_STAND;
}

/**
 * Where a position on face `from` lies in face `face`'s grid coordinates
 * (16.16), unfolding the neighbouring face flat onto it (spirit.ts's
 * unfoldNode, for any position).
 */
export function unfoldPosition(n: number, face: number, from: number, x: Fx, y: Fx): [Fx, Fx] {
  const H = (n - 1) * FX_ONE;
  const f0 = FACES[from]!, f = FACES[face]!;
  const a0 = 2 * x - H, b0 = 2 * y - H;
  const p0 = f0.n[0] * H + f0.u[0] * a0 + f0.v[0] * b0;
  const p1 = f0.n[1] * H + f0.u[1] * a0 + f0.v[1] * b0;
  const p2 = f0.n[2] * H + f0.u[2] * a0 + f0.v[2] * b0;
  let a = p0 * f.u[0] + p1 * f.u[1] + p2 * f.u[2];
  let b = p0 * f.v[0] + p1 * f.v[1] + p2 * f.v[2];
  const e = H - (p0 * f.n[0] + p1 * f.n[1] + p2 * f.n[2]);
  if (e > 0) {
    if (Math.abs(a) >= Math.abs(b)) a += a < 0 ? -e : e;
    else b += b < 0 ? -e : e;
  }
  return [(a + H) >> 1, (b + H) >> 1];
}

/** Position of unit `b` in unit `a`'s face coordinates. */
function posOn(w: World, a: Kin, b: Kin): [Fx, Fx] {
  return a.face === b.face ? [b.x, b.y] : unfoldPosition(w.graph.n, a.face, b.face, b.x, b.y);
}

/** Whether a push may take a unit from node `from` to its neighbour `to` (see the header). */
function canStep(w: World, from: number, to: number): boolean {
  if (w.blocked[to]) return false;
  const t = w.terrain[to];
  if ((t === GROUND_MIRE || t === GROUND_LAVA) && w.terrain[from] !== t) return false;
  const hf = nodeHeight(w.graph, w.heights, from);
  const ht = nodeHeight(w.graph, w.heights, to);
  if (hf > 0 && ht <= 0) return false;
  return (ht > hf ? ht - hf : hf - ht) <= MAX_CLIMB;
}

/** Moves a unit by (dx, dy) on its face if it may stand there; returns whether it moved. */
function shove(w: World, k: Kin, dx: Fx, dy: Fx): boolean {
  if (dx === 0 && dy === 0) return false;
  const H = (w.graph.n - 1) * FX_ONE;
  let x = (k.x + dx) | 0, y = (k.y + dy) | 0;
  x = x < 0 ? 0 : x > H ? H : x;
  y = y < 0 ? 0 : y > H ? H : y;
  if (x === k.x && y === k.y) return false;
  let v = nearestNode(w.graph, k.face, x, y);
  if (v !== k.node && !canStep(w, k.node, v)) {
    // It can't go there: as far as it can toward it without leaving its own grid point's square.
    const half = FX_ONE >> 1;
    const cx = ((k.x + half) >> 16) << 16, cy = ((k.y + half) >> 16) << 16;
    x = x < cx - half + 1 ? cx - half + 1 : x > cx + half - 1 ? cx + half - 1 : x;
    y = y < cy - half + 1 ? cy - half + 1 : y > cy + half - 1 ? cy + half - 1 : y;
    x = x < 0 ? 0 : x > H ? H : x;
    y = y < 0 ? 0 : y > H ? H : y;
    if (x === k.x && y === k.y) return false;
    v = nearestNode(w.graph, k.face, x, y);
    if (v !== k.node) return false;
  }
  k.x = x;
  k.y = y;
  k.node = v;
  if (k.atNode >= 0 && k.atNode !== v) k.atNode = -1;
  return true;
}

/** Where a node lies in a unit's face coordinates (16.16). */
function nodeOn(w: World, k: Kin, u: number): [Fx, Fx] {
  const n = w.graph.n;
  const g = aliasOnFace(w.graph, u, k.face);
  if (g >= 0) {
    const rem = g - k.face * n * n;
    const j = Math.floor(rem / n);
    return [(rem - j * n) * FX_ONE, j * FX_ONE];
  }
  const gu = w.graph.g0[u]!;
  const f = Math.floor(gu / (n * n));
  const rem = gu - f * n * n;
  const j = Math.floor(rem / n);
  return unfoldPosition(n, k.face, f, (rem - j * n) * FX_ONE, j * FX_ONE);
}

/** A walker stops short when someone stands this far ahead of it on its last leg (cosine, 16.16: within 60 degrees). */
const AHEAD_STOP: Fx = FX_ONE >> 1;

/**
 * Whether a walking unit may end its walk next to its goal instead of on it:
 * yes for moves, attack-moves, gathering, going home, building, guarding and
 * patrols (whose arrival checks allow it), not for a Spiritcaller walking
 * into casting range, a prayer, a dancer or one going into a tower (they
 * need their exact place, and walk on through), nor one in the water.
 */
function stopsShort(w: World, k: Kin): boolean {
  // (Nor one wading to land, or still in the water.)
  if (k.spell !== 0 || k.state === KIN_WADING || nodeHeight(w.graph, w.heights, k.node) <= 0) return false;
  const j = k.job;
  return j === JOB_MOVE || j === JOB_AMOVE || j === JOB_NONE || j === JOB_GATHER || j === JOB_HOME || j === JOB_BUILD
    || j === JOB_GUARDCALLER || j === JOB_PATROL || j === JOB_FLEE;
}

/**
 * Ends a unit's walk where it stands (it arrives on its next update), and
 * makes this its spot: where an ordered move or attack-move ended, or the
 * guard post it was walking back to (so it doesn't walk back to a taken spot).
 */
function arriveHere(w: World, k: Kin, dx: Fx, dy: Fx): void {
  k.pathIdx = k.path.length;
  k.atNode = -1;
  shove(w, k, dx, dy);
  if (k.job === JOB_MOVE) k.jobNode = k.node;
  else if (k.job === JOB_AMOVE) k.amove = k.node;
  else if (k.job === JOB_NONE && k.post >= 0) {
    k.post = k.node;
    k.jobNode = k.node;
  }
}

/**
 * A product of two 16.16 values (or a value and a 16.16 fraction) back to
 * 16.16, truncated toward zero: idiv(v, FX_ONE). Dividing by a power of two
 * is exact in a double for any |v| < 2^53, so this needs no correction.
 */
function fx(v: number): Fx {
  return Math.trunc(v / FX_ONE);
}

/**
 * n / d truncated toward zero, for the small values here (|n| < 2^40, 0 < d
 * < 2^20): the true quotient of a non-whole division is at least 1/d from a
 * whole number, far more than a double's rounding error, so truncating the
 * double quotient is exact (idiv without its correction loops).
 */
function div(n: number, d: number): number {
  return Math.trunc(n / d);
}

/** A walking unit's pace in a tick on the flat (16.16 cells; kin.ts speedOf without the slope). */
function paceOf(k: Kin): Fx {
  let pct = UNITS[k.role]?.speed ?? 100;
  if (k.speedCap > 0 && k.speedCap < pct) pct = k.speedCap;
  return idiv(KIN_SPEED * pct, 100);
}

/**
 * Works out body `ki`'s heading: the next path node in its face coordinates
 * (txOf, tyOf) and the unit vector toward it (hxOf, hyOf; 0, 0 when on it),
 * for path index headOf.
 */
function heading(w: World, k: Kin, ki: number): void {
  const [tx, ty] = nodeOn(w, k, k.path[k.pathIdx]!);
  let hx = tx - k.x, hy = ty - k.y;
  const len = isqrt(hx * hx + hy * hy);
  if (len > 0) {
    hx = div(hx * FX_ONE, len);
    hy = div(hy * FX_ONE, len);
  }
  txOf[ki] = tx;
  tyOf[ki] = ty;
  hxOf[ki] = hx;
  hyOf[ki] = hy;
  headOf[ki] = k.pathIdx;
}

/**
 * Pushes unit `k` away from the other along the unit vector (ux, uy)
 * (pointing from the other to `k`) by its share of the overlap: `weight` of
 * `sum`. The other stands at (ox, oy) in `k`'s face coordinates; `r` is the
 * two radii; `otherWalks` whether the other is walking.
 *
 * A walking unit:
 * - whose next path node has a unit standing on it counts that node as
 *   reached (the last one: it has arrived, next to that unit), so it never
 *   circles a taken spot;
 * - with the other ahead side-steps (see the header);
 * - is never pushed back more than half its pace, so it always gets on, slowed.
 */
function giveWay(
  w: World, k: Kin, ki: number, mob: number, weight: number, sum: number, o: Fx, ux: Fx, uy: Fx, ox: Fx, oy: Fx, otherWalks: boolean, r: Fx,
): void {
  if (weight === 0) return;
  // (It may have arrived earlier in this pass.)
  const walks = mob === MOBILITY_MOVE && walking(k);
  let share = div(o * weight, sum) + 1;
  const cap = walks ? PUSH_MOVE : PUSH_STAND;
  if (share > cap) share = cap;
  let dx = fx(ux * share), dy = fx(uy * share);
  if (walks) {
    // Heading for the next node (worked out once a pass, and again when the unit moves on a node).
    if (headOf[ki] !== k.pathIdx) heading(w, k, ki);
    const tx = txOf[ki]!, ty = tyOf[ki]!, hx = hxOf[ki]!, hy = hyOf[ki]!;
    const len = hx !== 0 || hy !== 0;
    // How far the other is ahead (16.16 cosine of the angle off the heading).
    const ahead = len ? -fx(hx * ux + hy * uy) : 0;
    if (!otherWalks) {
      const ex = ox - tx, ey = oy - ty;
      const onTarget = ex < r && ex > -r && ey < r && ey > -r && ex * ex + ey * ey < r * r;
      if (k.pathIdx + 1 >= k.path.length) {
        // The last leg: the spot is taken, or someone stands in the way just short of it.
        if ((onTarget || ahead > AHEAD_STOP) && stopsShort(w, k)) {
          arriveHere(w, k, dx, dy);
          return;
        }
        // One that needs its exact place goes on to it (the other is pushed off it).
        if (onTarget) return;
      } else if (onTarget) {
        // On the way: on to the node after (it must be on this face, as walking needs), or on through.
        if (aliasOnFace(w.graph, k.path[k.pathIdx + 1]!, k.face) < 0) return;
        k.pathIdx++;
        k.atNode = -1;
      }
    }
    if (len) {
      if (ahead > 0) {
        // Which side the other is on: >0 to the left of the heading.
        const side = fx(hx * -uy - hy * -ux);
        // Step to the right (the heading turned a quarter clockwise) unless the other is clearly on the right.
        const sgn = side < -(FX_ONE >> 3) ? -1 : 1;
        const step = fx(share * ahead);
        dx += sgn * fx(hy * step);
        dy -= sgn * fx(hx * step);
      }
      // Pushed back no more than half a pace.
      const back = -fx(hx * dx + hy * dy);
      if (back > 0) {
        const most = paceOf(k) >> 1;
        if (back > most) {
          dx += fx(hx * (back - most));
          dy += fx(hy * (back - most));
        }
      }
    }
  }
  shove(w, k, dx, dy);
}

/**
 * Pushes two overlapping units apart (a before b in id order): b stands at
 * (bx, by) in a's face coordinates, (dx, dy) from it, d2 the distance
 * squared, r the two radii and the slack; ma and mb their mobility.
 */
function separatePair(w: World, a: Kin, ai: number, b: Kin, bi: number, ma: number, mb: number, r: Fx, bx: Fx, by: Fx, dx: Fx, dy: Fx, d2: number): void {
  let wa = ma, wb = mb;
  if (wa + wb === 0) wa = wb = 1;
  // Two walkers: the one nearer the end of its path goes first (the lower id
  // on a tie) and the other gives way, so a crowd always moves on.
  else if (ma === MOBILITY_MOVE && mb === MOBILITY_MOVE) {
    if (b.path.length - b.pathIdx < a.path.length - a.pathIdx) wb = 0;
    else wa = 0;
  }
  const d = isqrt(d2);
  const o = r - d;
  // Unit vector from a to b (a's face). Two units on exactly the same spot part along a direction set by their ids.
  let ux: Fx, uy: Fx;
  if (d === 0) {
    const ang = ((a.id * 40503 + b.id * 9973) & 0xffff) | 0;
    ux = fxCos(ang);
    uy = fxSin(ang);
  } else {
    ux = div(dx * FX_ONE, d);
    uy = div(dy * FX_ONE, d);
  }
  let vx = ux, vy = uy;
  let ax = a.x, ay = a.y;
  if (a.face !== b.face) {
    // The same direction in b's face coordinates.
    [ax, ay] = posOn(w, b, a);
    dx = b.x - ax;
    dy = b.y - ay;
    const e = isqrt(dx * dx + dy * dy);
    if (e > 0) {
      vx = div(dx * FX_ONE, e);
      vy = div(dy * FX_ONE, e);
    }
  }
  const sum = wa + wb;
  giveWay(w, a, ai, ma, wa, sum, o, -ux, -uy, bx, by, mb === MOBILITY_MOVE && walking(b), r);
  giveWay(w, b, bi, mb, wb, sum, o, vx, vy, ax, ay, ma === MOBILITY_MOVE && walking(a), r);
}

// Scratch for the spatial hash (not state): bucket heads per node, by graph size.
const heads = new Map<number, Int32Array>();
const bodies: Kin[] = [];
let bucketOf = new Int32Array(0);
let nextIn = new Int32Array(0);
let mobOf = new Int8Array(0);
let radOf = new Int32Array(0);
let faceOf = new Int8Array(0);
let xOf = new Int32Array(0);
let yOf = new Int32Array(0);
/** Each walking body's heading (see heading()), worked out for path index headOf (-1: not yet this pass). */
let headOf = new Int32Array(0);
let txOf = new Int32Array(0);
let tyOf = new Int32Array(0);
let hxOf = new Int32Array(0);
let hyOf = new Int32Array(0);

/** Pushes overlapping units apart, once a tick (see the header). */
export function separateUnits(w: World): void {
  const count = w.graph.topo.uniqueCount;
  let head = heads.get(count);
  if (!head) {
    head = new Int32Array(count).fill(-1);
    heads.set(count, head);
  }
  bodies.length = 0;
  for (const k of kinOf(w.entities)) if (hasBody(k)) bodies.push(k);
  const nb = bodies.length;
  if (nb < 2) {
    bodies.length = 0;
    return;
  }
  if (bucketOf.length < nb) {
    bucketOf = new Int32Array(nb * 2);
    nextIn = new Int32Array(nb * 2);
    mobOf = new Int8Array(nb * 2);
    radOf = new Int32Array(nb * 2);
    faceOf = new Int8Array(nb * 2);
    xOf = new Int32Array(nb * 2);
    yOf = new Int32Array(nb * 2);
    headOf = new Int32Array(nb * 2);
    txOf = new Int32Array(nb * 2);
    tyOf = new Int32Array(nb * 2);
    hxOf = new Int32Array(nb * 2);
    hyOf = new Int32Array(nb * 2);
  }
  // Each unit's mobility is worked out once, as the pass begins.
  for (let i = 0; i < nb; i++) {
    const k = bodies[i]!;
    const u = k.node;
    bucketOf[i] = u;
    nextIn[i] = head[u]!;
    head[u] = i;
    mobOf[i] = mobility(k);
    radOf[i] = bodyRadius(k) + SPACE_SLACK;
    faceOf[i] = k.face;
    xOf[i] = k.x;
    yOf[i] = k.y;
    headOf[i] = -1;
  }
  const { nbr, count: nCount } = w.graph;
  const n = w.graph.n;
  // (Positions are read from copies, kept up to date as units are pushed.)
  const parity = w.tick & 1;
  for (let i = 0; i < nb; i++) {
    // Each pair is seen every other tick, on the ticks that match the parity of its first unit's id (half the work).
    if (((bodies[i]!.id ^ parity) & 1) !== 0) continue;
    const u = bucketOf[i]!;
    const base = u * MAX_NEIGHBOURS;
    const last = nCount[u]!;
    const ra = radOf[i]!;
    const fa = faceOf[i]!;
    for (let s = -1; s < last; s++) {
      const v = s < 0 ? u : nbr[base + s]!;
      for (let j = head[v]!; j >= 0; j = nextIn[j]!) {
        if (j <= i) continue;
        // (Parted to a hair past touching, so pushes from other neighbours in the same pass don't leave them just touching.)
        const r = ra + radOf[j]! - SPACE_SLACK;
        let bx = xOf[j]!, by = yOf[j]!;
        if (fa !== faceOf[j]) {
          const p = unfoldPosition(n, fa, faceOf[j]!, bx, by);
          bx = p[0];
          by = p[1];
        }
        const dx = bx - xOf[i]!, dy = by - yOf[i]!;
        if (dx >= r || dx <= -r || dy >= r || dy <= -r) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r * r) continue;
        const a = bodies[i]!, b = bodies[j]!;
        separatePair(w, a, i, b, j, mobOf[i]!, mobOf[j]!, r, bx, by, dx, dy, d2);
        xOf[i] = a.x;
        yOf[i] = a.y;
        xOf[j] = b.x;
        yOf[j] = b.y;
      }
    }
  }
  for (let i = 0; i < nb; i++) head[bucketOf[i]!] = -1;
  bodies.length = 0;
}
