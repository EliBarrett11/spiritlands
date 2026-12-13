// Stage 11c (relief), part 5: ?debug=perf3d, the speed scene.
//
// A village of 60 finished buildings of every type round the home Spirit
// Circle, and a forest of 400 grown trees filling the ground between and
// round them, on a paused world (nothing moves but the effects), seen from
// a fixed camera. `&look=flat|relief|shapes` picks the look and
// `&quality=high|low` the quality. tools/perf3d.mjs loads it in each look
// and quality and measures frame times, draw calls and triangles; the page
// shows its counts in a caption and on window.spirit.perf3d.
//
// Client only: the buildings and trees are added straight into the local
// match (as the debug pages may), never through the sim's commands, and the
// sim stays paused.

import * as THREE from 'three';
import type { MatchState } from '../../sim/state';
import { KIND_LODGE, KIND_TREE } from '../../sim/entities';
import { BUILDING_TYPES } from '../../sim/buildings';
import { SPOT_OK, checkLodgeSpot, createLodge } from '../../sim/lodges';
import { goodTreeSpot, plantTree, TREE_FULL } from '../../sim/trees';
import { refreshBlocked } from '../../sim/solid';
import { positionDir } from '../entityView';
import { lookFromUrl, getLook, type Look3D } from '../buildings3d';

/** The scene: buildings and trees wanted. */
export const PERF_SCENE = { buildings: 60, trees: 400, cameraDist: 62 } as const;

/** `&look=` on the perf page. */
export function perfLookFromUrl(): Look3D | null {
  const v = new URLSearchParams(location.search).get('look');
  return v === 'flat' || v === 'relief' || v === 'shapes' ? v : null;
}

/** Grid location of a graph node (its first alias). */
function locOf(match: MatchState, u: number): { face: number; i: number; j: number } {
  const n = match.planet.n;
  const g = match.graph.g0[u]!;
  const face = Math.floor(g / (n * n));
  const rem = g - face * n * n;
  const j = Math.floor(rem / n);
  return { face, i: rem - j * n, j };
}

/**
 * Builds the village and forest into `match` round its first tribe's home.
 * Returns the direction to look at and what was placed.
 */
export function buildPerfScene(match: MatchState): { centre: THREE.Vector3; buildings: number; byType: number[]; trees: number } {
  const home = match.tribes[0]!;
  const { face, i: i0, j: j0 } = locOf(match, home.homeNode);
  const n = match.planet.n;
  const tribe = match.tribes[0]!;
  const byType = new Array<number>(BUILDING_TYPES.length).fill(0);
  let placed = 0;
  // Candidate spots in rings round home, nearest first.
  const spots: [number, number][] = [];
  for (let r = 3; r < 40 && spots.length < 4000; r++) {
    for (let di = -r; di <= r; di++) {
      for (let dj = -r; dj <= r; dj++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const i = i0 + di, j = j0 + dj;
        if (i > 2 && j > 2 && i < n - 3 && j < n - 3) spots.push([i, j]);
      }
    }
  }
  // Every type in turn (60 = 6 or 7 of each), each at the nearest free spot that suits it (the Dock needs water).
  const tries = new Array<number>(BUILDING_TYPES.length).fill(0);
  const allLodges = typeof location !== 'undefined' && new URLSearchParams(location.search).get('lodges') === 'all'; // 11g(G)
  for (let k = 0; placed < PERF_SCENE.buildings && k < PERF_SCENE.buildings * 3; k++) {
    // 11g(G): `&lodges=all` makes every building a Lodge (the Modelled Lodge's worst case).
    const btype = allLodges ? 0 : k % BUILDING_TYPES.length;
    let done = false;
    for (let s = tries[btype]!; s < spots.length && !done; s++) {
      const [i, j] = spots[s]!;
      for (let facing = 0; facing < 4 && !done; facing++) {
        if (checkLodgeSpot(match, face, i, j, facing, btype) !== SPOT_OK) continue;
        createLodge(match, tribe, face, i, j, true, facing, btype);
        byType[btype]!++;
        placed++;
        done = true;
      }
      tries[btype] = s;
    }
  }
  // The forest: grown trees on free, gentle ground round the village, nearest first.
  const taken = new Set<number>();
  for (const e of match.entities.list) if (e.kind === KIND_TREE) taken.add(e.node);
  let trees = 0;
  const centre = positionDir(n, face, i0 * 65536, j0 * 65536, new THREE.Vector3());
  const nodes: { u: number; d: number }[] = [];
  const d = new THREE.Vector3();
  for (let u = 0; u < match.graph.g0.length; u++) {
    const loc = locOf(match, u);
    positionDir(n, loc.face, loc.i * 65536, loc.j * 65536, d);
    const dd = d.distanceToSquared(centre);
    if (dd < 0.3) nodes.push({ u, d: dd });
  }
  nodes.sort((a, b) => a.d - b.d);
  for (const { u } of nodes) {
    if (trees >= PERF_SCENE.trees) break;
    if (taken.has(u) || match.blocked[u] || match.locked[u]) continue;
    if (!goodTreeSpot(match.graph, match.heights, u)) continue;
    plantTree(match.entities, match.graph, match.rng, u, trees % 3, TREE_FULL);
    taken.add(u);
    trees++;
  }
  refreshBlocked(match);
  // Look at the middle of the village.
  const mid = new THREE.Vector3();
  for (const e of match.entities.list) if (e.kind === KIND_LODGE) mid.add(positionDir(n, e.face, e.x, e.y, d));
  if (mid.lengthSq() > 0) centre.copy(mid.normalize());
  let all = 0;
  for (const e of match.entities.list) if (e.kind === KIND_TREE && !e.dead) all++;
  return { centre, buildings: match.entities.list.filter((e) => e.kind === KIND_LODGE).length, byType, trees: Math.min(all, trees) };
}

/** The caption on the perf page. */
export class PerfCaption {
  private el: HTMLDivElement;
  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    Object.assign(this.el.style, {
      position: 'fixed', top: '8px', left: '50%', transform: 'translateX(-50%)', padding: '6px 12px',
      background: 'rgba(4, 8, 16, 0.75)', border: '1px solid rgba(120, 220, 210, 0.35)', borderRadius: '6px',
      font: '12px/1.45 ui-monospace, Menlo, Consolas, monospace', color: '#cfeeea', zIndex: '11', whiteSpace: 'pre',
      pointerEvents: 'none', textAlign: 'center',
    } satisfies Partial<CSSStyleDeclaration>);
    parent.appendChild(this.el);
  }
  set(text: string): void {
    this.el.textContent = text;
  }
}

/** Starts the perf page's look from the URL. */
export function applyPerfLook(): Look3D {
  const l = perfLookFromUrl();
  // For this visit only (as ?buildings3d= does), so the player's saved look is kept.
  if (l) lookFromUrl(`?buildings3d=${l}`);
  return getLook();
}
