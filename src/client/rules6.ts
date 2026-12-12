// Stage 11e (D): the building-specific rules of the v6 shapes (prompt parts
// 5 and 6), client only. Pure helpers, no DOM: entityView.ts and
// vehicleView.ts call them with the placements ShapesView recorded
// (shapesView.ts, contract section 6), and tests/client/rules11e.test.ts
// runs them in Node.
//
// - Tower: the manning unit stands on the fitted platform (anchor `stand`).
// - Dock: a new canoe waits on the water just past the slipway's open end
//   (anchor `slipEnd`), which faces the sim's pier (flipFacing).
// - Balloon Lodge: a new balloon waits on the ground in front of the ramp
//   (anchor `door`); while it does, the painted balloon and basket are hidden.
// - Spirit Circle: praying units stand just outside the stones; the worn
//   earth ring lies under the prayer ring.
// - Foundations fitted to each shape's footprint (round for round shapes).
//
// Stage 11f (R): the Spirit Circle is sized from its art (spiritCircleScale:
// the stones reach SPIRIT_STONE_STEPS from the centre), well inside the sim's
// prayer ring, which keeps its thin worn path (PRAYER_PATH_*); foundations
// only in the Flat look (foundationShown).
// - Sites: a finished building rises out of its scaffold over RISE_S.
// - Burning: darkens with health, charred at CHARRED_AT, collapse dust.

import * as THREE from 'three';
import type { Proxy6 } from './proxy/v6';
import { activeShapes, type ShapePlacement } from './proxy/shapesView';
import type { Type6 } from './proxy/library';
import { drawsBuilding, type Look3D } from './buildings3d';
import { getGraph } from '../sim/graph';
import { PLANET_RADIUS } from './planetMesh';

// --- Sites, burning and collapse

/** A finished building rises out of its site from the ground up over this long (seconds). */
export const RISE_S = 0.8;
/** How far it has risen `age` seconds after finishing (0..1, eased out; 1 for a negative or long age). */
export function riseAt(age: number): number {
  if (!(age >= 0) || age >= RISE_S) return 1;
  const t = age / RISE_S;
  return 1 - (1 - t) * (1 - t);
}
/** Dust puffs while rising: one each time the rise passes another of these steps. */
export const RISE_DUST_STEPS = 4;
/** A collapsing ruin puffs dust each time it sinks this much further (of its height). */
export const COLLAPSE_DUST_STEP = 0.12;

/**
 * The burn state to send to the shape (setBurn): how far it has burnt
 * (0..1) and whether it is charred. `char` is lodgeLook's char (past 1 the
 * ruin breaks up), `charredAt` the share at which the hut becomes charred.
 */
export function burnState(char: number, charredAt: number, ruin = false): { level: number; charred: boolean } {
  if (ruin) return { level: 1, charred: true };
  return { level: Math.max(0, Math.min(1, char)), charred: char >= charredAt };
}

// --- Tower

/**
 * The Tower's standing spot from its proxy: `stand` (the deck's top centre),
 * and the railing's lowest bar above the deck (proxy units; Infinity with no
 * railing), for the knee check.
 */
export function towerDeck(p: Proxy6): { stand: [number, number, number] | null; railGap: number } {
  const stand = p.anchors?.stand ?? null;
  let railGap = Infinity;
  const rail = p.parts.find((q) => q.name === 'railing') as { ring?: { outer: [number, number][]; inner: [number, number][] } } | undefined;
  if (stand && rail?.ring) {
    const lowest = Math.min(...rail.ring.outer.map((q) => q[1]), ...rail.ring.inner.map((q) => q[1]));
    railGap = lowest - stand[1];
  }
  return { stand, railGap };
}

/** The knee: share of a unit's height below it. The railing must leave the legs visible up to here. */
export const KNEE_SHARE = 0.28;

// --- Placed shapes

/** A proxy point of a placed shape in world space (as ShapesView.toWorld). */
export function placedPoint(p: ShapePlacement, q: readonly number[], out = new THREE.Vector3()): THREE.Vector3 {
  return out.copy(p.origin).addScaledVector(p.right, q[0]! * p.scale * p.sx).addScaledVector(p.up, q[1]! * p.scale * p.sy)
    .addScaledVector(p.fwd, q[2]! * p.scale * p.sx);
}

// --- Dock and Balloon Lodge: where a new vehicle waits

/** Past the slipway's end, the canoe's middle lies this many of its lengths out. */
export const CANOE_WAIT_OUT = 0.55;
/** In front of the Balloon Lodge's ramp, the balloon's middle lies this many cells out from the ramp's foot. */
export const BALLOON_WAIT_OUT = 0.75;
/** A vehicle within this many cells of where it was launched counts as waiting there (drawn at its waiting spot). */
export const WAIT_NEAR_CELLS = 0.9;
/** ... and is drawn fully at its own place from this many cells on (in between, it slides). */
export const WAIT_FAR_CELLS = 2.2;

/**
 * Where a new canoe waits: on the water just past the Dock's slipway end,
 * along the slipway (away from the shed). `canoeLen` in world units. Null
 * without the anchor.
 */
export function canoeWaitPoint(proxy: Proxy6, p: ShapePlacement, canoeLen: number, out = new THREE.Vector3()): THREE.Vector3 | null {
  const a = proxy.anchors?.slipEnd;
  if (!a) return null;
  placedPoint(p, [a[0], 0, a[2]], out);
  // Along the slipway: from the shed's door (proxy +z) out past the end (proxy -z).
  const along = Math.sign(a[2] - (proxy.anchors?.door?.[2] ?? 0)) || -1;
  return out.addScaledVector(p.fwd, along * canoeLen * CANOE_WAIT_OUT);
}

/**
 * How far (cells) from its lodge's centre a vehicle may first be seen and
 * still count as launched there: the sim puts a balloon on the ring round
 * the footprint (any free side) and a canoe at the pier.
 */
export const YARD_CELLS = 4.5;

/** Where a new balloon waits: on the ground in front of the Balloon Lodge's ramp. Null without the anchor. */
export function balloonWaitPoint(proxy: Proxy6, p: ShapePlacement, cell: number, out = new THREE.Vector3()): THREE.Vector3 | null {
  const a = proxy.anchors?.door;
  if (!a) return null;
  placedPoint(p, [a[0], 0, a[2]], out);
  return out.addScaledVector(p.fwd, cell * BALLOON_WAIT_OUT);
}

/**
 * How much of the way to its waiting spot a vehicle is drawn (1: there, 0:
 * at its own place), from how far (cells) it is from where it was launched.
 */
export function waitWeight(distCells: number): number {
  if (distCells <= WAIT_NEAR_CELLS) return 1;
  if (distCells >= WAIT_FAR_CELLS) return 0;
  const t = (distCells - WAIT_NEAR_CELLS) / (WAIT_FAR_CELLS - WAIT_NEAR_CELLS);
  return 1 - t * t * (3 - 2 * t);
}

/** A balloon waiting at its lodge: idle on the ground near where it was launched. */
export function balloonWaiting(o: { idle: boolean; alt: number; distCells: number }): boolean {
  return o.idle && o.alt <= 0 && o.distCells <= WAIT_NEAR_CELLS;
}

/**
 * Hides each Balloon Lodge's painted balloon while one of its balloons
 * waits, and shows it again once none does. `waiting` is this frame's set of
 * lodge ids; `shown` keeps the ones hidden last frame (updated in place).
 */
export function updateBalloonMasks(waiting: ReadonlySet<number>, hidden: Set<number>, set: (lodge: number, hide: boolean) => void): void {
  for (const id of [...hidden]) {
    if (!waiting.has(id)) {
      set(id, false);
      hidden.delete(id);
    }
  }
  for (const id of waiting) {
    if (!hidden.has(id)) {
      set(id, true);
      hidden.add(id);
    }
  }
}

// --- Spirit Circle

/**
 * The stones' outer radius in proxy units: 11f's `extra.stoneRadius` (P),
 * else B's `extra.prayerRing.stoneOuterR` (11e), else null.
 */
export function stoneOuterR(p: Proxy6): number | null {
  const x = p.extra as { stoneRadius?: number; prayerRing?: { stoneOuterR?: number } } | undefined;
  const r = x?.stoneRadius ?? x?.prayerRing?.stoneOuterR;
  return typeof r === 'number' && r > 0 ? r : null;
}
/** A praying unit stands at least this far (cells) outside the stones' outer edge. */
export const PRAYER_CLEAR_CELLS = 0.12;
/** 11e: the worn earth ring's decal radius in typical steps (no longer drawn under a shape; see PRAYER_PATH_STEPS). */
export const WORN_RING_STEPS = 3.85;

// 11f(R): the Spirit Circle's size, from its art.

/** The stones' outer edge, in typical steps from the centre (inside the sim's solid 1.6 to the prayer ring's 2.6). */
export const SPIRIT_STONE_STEPS = 1.7;
/** The stones' outer radius (proxy units) when the proxy gives none: B's 11e stones. */
export const STONE_RADIUS_FALLBACK = 261;
/** A typical step in cells when the cell size matches no planet size (about 1.02 at n = 64). */
export const STEP_CELLS_FALLBACK = 1.02;

/** The stones' outer radius in proxy units, with the fallback. */
export function stoneRadius(p: Proxy6): number {
  return stoneOuterR(p) ?? STONE_RADIUS_FALLBACK;
}

/**
 * A typical step (world units) for a cell size (world units per grid cell,
 * as EntityView.cell): from the planet size the cell belongs to, else
 * STEP_CELLS_FALLBACK cells.
 */
export function stepOfCell(cell: number): number {
  const n = Math.round((PLANET_RADIUS * Math.PI) / 2 / cell) + 1;
  const exact = (PLANET_RADIUS * Math.PI) / 2 / (n - 1);
  if (n >= 8 && n <= 1024 && Math.abs(exact - cell) <= cell * 1e-6) return (typicalStep(n) / exact) * cell;
  return STEP_CELLS_FALLBACK * cell;
}

/**
 * World units per proxy unit for the Spirit Circle (ShapesView.scaleOf): its
 * stones' outer edge (`extra.stoneRadius`) at SPIRIT_STONE_STEPS typical
 * steps from the centre. `cell` is world units per grid cell.
 */
export function spiritCircleScale(proxy: Proxy6, cell: number): number {
  return (SPIRIT_STONE_STEPS * stepOfCell(cell)) / stoneRadius(proxy);
}

/** A standing stone's footprint: a disc in proxy units (centre x, z on the ground, radius). */
export interface StoneDisc { x: number; z: number; r: number }

/** The stones' footprints from the proxy's parts named `stone...` (lathes at x, z; boxes too). */
export function stoneDiscs(p: Proxy6): StoneDisc[] {
  const out: StoneDisc[] = [];
  for (const q of p.parts as { name?: string; lathe?: number[][]; x?: number; z?: number; sx?: number; sz?: number; box?: number[] }[]) {
    if (!q.name?.startsWith('stone')) continue;
    if (q.lathe) {
      const r = Math.max(...q.lathe.map((v) => v[0]!)) * Math.max(q.sx ?? 1, q.sz ?? 1);
      out.push({ x: q.x ?? 0, z: q.z ?? 0, r });
    } else if (q.box) {
      const [x0, x1, , , z0, z1] = q.box as [number, number, number, number, number, number];
      out.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: Math.hypot(x1 - x0, z1 - z0) / 2 });
    }
  }
  return out;
}

/** The worn prayer path: its middle, in typical steps from the centre (the middle of the sim's 2.6 to 3.6 ring). */
export const PRAYER_PATH_STEPS = 3.1;
/** Where the path's band lies in its decal (share of the decal's radius; spriteBatch's DECAL_PRAYER_PATH). */
export const PRAYER_PATH_BAND = 0.9;
/** The path decal's radius in typical steps (its band at PRAYER_PATH_STEPS). */
export const PRAYER_PATH_DECAL_STEPS = PRAYER_PATH_STEPS / PRAYER_PATH_BAND;

/**
 * Pushes a praying unit's point `pos` outward from the circle's `centre`
 * (both world points on the ground; `up` the planet's up) so it stands at
 * least `minR` from the centre. Returns `pos`.
 */
export function clearOfStones(pos: THREE.Vector3, centre: THREE.Vector3, up: THREE.Vector3, minR: number): THREE.Vector3 {
  _d.subVectors(pos, centre);
  _d.addScaledVector(up, -_d.dot(up));
  const r = _d.length();
  if (r >= minR || r < 1e-9) return pos;
  return pos.addScaledVector(_d, (minR - r) / r);
}
const _d = new THREE.Vector3();

// --- Foundations

/** Foundation shapes for the v6 buildings: round, a rectangle (hx across, hz deep) or none. */
export interface Foundation6 {
  round: boolean;
  /** Half sizes in proxy units: across (proxy x) and deep (proxy z). */
  hx: number;
  hz: number;
  /** Its middle, proxy units along x and z. */
  cx: number;
  cz: number;
}
/** How far a foundation reaches past the shape's footprint (share). */
export const FOUNDATION6_GROW = 1.08;

/**
 * 11f(R): which looks put a foundation under a finished (or charred)
 * building: only Flat, where the old pictures fade into it. In Relief and
 * Shapes the contact shadow grounds the building. Sites keep their scaffold
 * ground in every look (the plot and the code site, not a foundation).
 */
export const FOUNDATION_LOOKS: Readonly<Record<Look3D, boolean>> = { flat: true, relief: false, shapes: false };

/** Whether a building at `stage` gets a foundation in `look`. */
export function foundationShown(look: Look3D, stage: string): boolean {
  return FOUNDATION_LOOKS[look] && (stage === 'finished' || stage === 'charred');
}

/**
 * A v6 shape's foundation, from its footprint: a disc for a round shape, the
 * footprint's rectangle otherwise. The Dock's sits under its shed only
 * (on land; the slipway's stilts stand in the water).
 */
export function foundation6(p: Proxy6): Foundation6 | null {
  const f = p.footprint;
  if (!f) return null;
  if (p.id === 'dock') {
    const box = (p.parts.find((q) => q.name === 'walls') ?? p.parts.find((q) => q.name === 'plinth')) as { box?: number[] } | undefined;
    if (box?.box) {
      const [x0, x1, , , z0, z1] = box.box as [number, number, number, number, number, number];
      return { round: false, hx: ((x1 - x0) / 2) * FOUNDATION6_GROW, hz: ((z1 - z0) / 2) * FOUNDATION6_GROW, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 };
    }
  }
  if (f.shape === 'round' && f.r) return { round: true, hx: f.r * FOUNDATION6_GROW, hz: f.r * FOUNDATION6_GROW, cx: 0, cz: 0 };
  if (f.w && f.d) return { round: false, hx: (f.w / 2) * FOUNDATION6_GROW, hz: (f.d / 2) * FOUNDATION6_GROW, cx: 0, cz: 0 };
  return null;
}

// --- Which buildings are drawn as shapes now

/**
 * Where building `id` (picture set `art`) was drawn as a v6 shape, if the
 * Shapes look draws it now (null in the Flat or Relief look, or before its
 * shape has loaded).
 */
export function shapePlaced(id: number, art: string): { t: Type6; p: ShapePlacement } | null {
  const s = activeShapes();
  if (!s || drawsBuilding({ art }) !== s) return null;
  return s.placedOf(id) ?? null;
}

/** A typical grid step in world units (the sim's distances in steps are of this: 4/5 of the longest step). */
export function typicalStep(n: number): number {
  let s = steps.get(n);
  if (s === undefined) steps.set(n, (s = ((getGraph(n).maxStepChord * 0.8) / 65536) * PLANET_RADIUS));
  return s;
}
const steps = new Map<number, number>();
