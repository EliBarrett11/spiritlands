// Stage 11d: two debug scenes for the relief units, on a paused world.
//
//   ?debug=unitrelief   a Lodge with one unit of every role in a row in front
//                       of it (Kin, Spiritcaller, Shieldbearer, Emberthrower,
//                       Truthsinger, Shade, Wanderer), and a second row of
//                       the same turned the other way, for close-up shots.
//   ?debug=perfunits    a 300-unit battle: two armies of mixed roles facing
//                       each other near home, for the frame times
//                       (scripts/perfunits.cjs).
//
// Client only: the units and the lodge are put straight into the local
// match (as the debug pages may), never through the sim's commands, and the
// world stays paused.

import * as THREE from 'three';
import type { MatchState } from '../../sim/state';
import {
  KIND_KIN, ROLE_CALLER, ROLE_EMBER, ROLE_KIN, ROLE_SHADE, ROLE_SPEAR, ROLE_TRUTH, ROLE_WANDERER, type Kin,
} from '../../sim/entities';
import { spawnKinAt } from '../../sim/kin';
import { SPOT_OK, checkLodgeSpot, createLodge } from '../../sim/lodges';
import { refreshBlocked } from '../../sim/solid';
import { positionDir } from '../entityView';

/** The roles in the close-up row, left to right. */
export const SCENE_ROLES = [ROLE_KIN, ROLE_CALLER, ROLE_SPEAR, ROLE_EMBER, ROLE_TRUTH, ROLE_SHADE, ROLE_WANDERER] as const;
/** The battle: units a side, and the mix of roles (repeated). */
export const PERF_UNITS = { perSide: 150, cameraDist: 34 } as const;
const BATTLE_MIX = [ROLE_SPEAR, ROLE_SPEAR, ROLE_KIN, ROLE_EMBER, ROLE_SPEAR, ROLE_TRUTH, ROLE_KIN, ROLE_SHADE, ROLE_EMBER, ROLE_SPEAR];
const FX = 65536;

function locOf(match: MatchState, u: number): { face: number; i: number; j: number } {
  const n = match.planet.n;
  const g = match.graph.g0[u]!;
  const face = Math.floor(g / (n * n));
  const rem = g - face * n * n;
  const j = Math.floor(rem / n);
  return { face, i: rem - j * n, j };
}

function unit(match: MatchState, tribe: number, role: number, face: number, x: number, y: number): Kin {
  const k = spawnKinAt(match, tribe, match.tribes[Math.min(tribe, match.tribes.length - 1)]!.homeNode, role);
  const max = (match.planet.n - 1) * FX;
  k.face = face;
  k.x = Math.round(Math.min(max, Math.max(0, x * FX)));
  k.y = Math.round(Math.min(max, Math.max(0, y * FX)));
  return k;
}

/**
 * The close-up: a Lodge near home and a row of every role in front of it.
 * Returns the direction to look at (between the lodge and the row).
 */
export function buildUnitCloseup(match: MatchState): { centre: THREE.Vector3; lodge: number; units: number[] } {
  const home = match.tribes[0]!;
  const { face, i: i0, j: j0 } = locOf(match, home.homeNode);
  const n = match.planet.n;
  let at: [number, number] | null = null;
  for (let r = 4; r < 20 && !at; r++) {
    for (let di = -r; di <= r && !at; di++) {
      for (let dj = -r; dj <= r && !at; dj++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const i = i0 + di, j = j0 + dj;
        if (i < 6 || j < 6 || i > n - 7 || j > n - 7) continue;
        if (checkLodgeSpot(match , face, i, j, 0, 0) === SPOT_OK) at = [i, j];
      }
    }
  }
  const [li, lj] = at ?? [i0 + 5, j0 + 5];
  const lodge = createLodge(match , home, face, li, lj, true, 0, 0);
  refreshBlocked(match);
  const units: number[] = [];
  SCENE_ROLES.forEach((role, k) => {
    const x = li - 2.1 + k * 0.7;
    units.push(unit(match, 0, role, face, x, lj + 2.3).id);
    units.push(unit(match, 0, role, face, x + 0.35, lj + 3.4).id);
  });
  const centre = positionDir(n, face, li * FX, (lj + 1.6) * FX, new THREE.Vector3());
  return { centre, lodge: lodge.id, units };
}

/**
 * The battle: two blocks of PERF_UNITS.perSide units of mixed roles near
 * home, a few cells apart, one per tribe (both the home tribe's when there
 * is no rival). Returns the direction to look at.
 */
export function buildUnitBattle(match: MatchState): { centre: THREE.Vector3; units: number } {
  const home = match.tribes[0]!;
  const { face, i: i0, j: j0 } = locOf(match, home.homeNode);
  const n = match.planet.n;
  const ci = Math.min(n - 12, Math.max(12, i0 + 6)), cj = Math.min(n - 12, Math.max(12, j0));
  const enemy = match.tribes.length > 1 ? 1 : 0;
  let count = 0;
  const cols = 15;
  for (let side = 0; side < 2; side++) {
    for (let k = 0; k < PERF_UNITS.perSide; k++) {
      const row = Math.floor(k / cols), col = k % cols;
      const x = ci - 5.25 + col * 0.75 + (row % 2) * 0.3;
      const y = cj + (side === 0 ? -1.2 - row * 0.7 : 1.2 + row * 0.7);
      const role = BATTLE_MIX[(k + side * 3) % BATTLE_MIX.length]!;
      unit(match, side === 0 ? 0 : enemy, role, face, x, y);
      count++;
    }
  }
  return { centre: positionDir(n, face, ci * FX, cj * FX, new THREE.Vector3()), units: count };
}

/** Our own Shades in the close-up are hidden (to show the shimmer), one per row. */
export function hideShades(match: MatchState, ids: readonly number[]): void {
  for (const id of ids) {
    const e = match.entities.byId.get(id);
    if (e && e.kind === KIND_KIN && e.role === ROLE_SHADE) { e.hidden = 1; break; }
  }
}
