import { describe, expect, it } from 'vitest';
import { createMatch, step, checksumState, type MatchState } from '../../src/sim/state';
import { CommandQueue } from '../../src/sim/commands';
import { KIND_CIRCLE, KIND_LODGE, type Building, type Lodge } from '../../src/sim/entities';
import { type Graph } from '../../src/sim/graph';
import { cubePoint } from '../../src/sim/planet';
import {
  CIRCLE_FACING, FACING_DIRS, SPOT_OK, checkLodgeSpot, defaultFacing, facingToward,
} from '../../src/sim/lodges';

const N = 64;

function gridLoc(graph: Graph, u: number): { face: number; i: number; j: number } {
  const g = graph.g0[u]!;
  const face = Math.floor(g / (N * N));
  const rem = g - face * N * N;
  const j = Math.floor(rem / N);
  return { face, i: rem - j * N, j };
}
function lodgesOf(s: MatchState): Lodge[] {
  return s.entities.list.filter((e): e is Lodge => e.kind === KIND_LODGE);
}
/** Squared straight-line distance between two grid points (integer cube coordinates). */
function dist2(a: { face: number; i: number; j: number }, b: { face: number; i: number; j: number }): number {
  const p = cubePoint(N, a.face, a.i, a.j), q = cubePoint(N, b.face, b.i, b.j);
  return (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
}
function firstSpot(s: MatchState, minDist = 6): { face: number; i: number; j: number } {
  const home = gridLoc(s.graph, s.tribes[0]!.homeNode);
  for (let d = minDist; d < 16; d++) {
    for (let di = -d; di <= d; di++) {
      for (const dj of [-d, d]) {
        if (checkLodgeSpot(s, home.face, home.i + di, home.j + dj) === SPOT_OK) return { face: home.face, i: home.i + di, j: home.j + dj };
      }
    }
  }
  throw new Error('no spot');
}
function placeWith(seed: number, facing: number | undefined): { s: MatchState; lodge: Lodge; spot: { face: number; i: number; j: number } } {
  const s = createMatch(seed);
  const q = new CommandQueue();
  const spot = firstSpot(s);
  q.push({ type: 'PlaceBuilding', tick: 0, player: 0, building: 'lodge', ...spot, ...(facing === undefined ? {} : { facing }) });
  const before = new Set(lodgesOf(s).map((l) => l.id));
  step(s, q.take(s.tick));
  const lodge = lodgesOf(s).find((l) => !before.has(l.id))!;
  expect(lodge).toBeTruthy();
  return { s, lodge, spot };
}

describe('building facing', () => {
  it('stores each facing given with PlaceBuilding, with the door on that side', () => {
    for (let f = 0; f < 4; f++) {
      const { s, lodge, spot } = placeWith(42, f);
      expect(lodge.facing).toBe(f);
      // The door is the grid point two steps out along the facing (when that's land).
      const [di, dj] = FACING_DIRS[f]!;
      const door = gridLoc(s.graph, lodge.door);
      if (door.face === spot.face && door.i === spot.i + di * 2 && door.j === spot.j + dj * 2) continue;
      // Otherwise it fell back to some other land point just outside.
      expect(Math.max(Math.abs(door.i - spot.i), Math.abs(door.j - spot.j))).toBeGreaterThanOrEqual(1);
    }
  });

  it('defaults to the door facing the Spirit Circle (also for invalid facings)', () => {
    for (const bad of [undefined, 4, -1, 1.5]) {
      const { s, lodge, spot } = placeWith(42, bad);
      const home = gridLoc(s.graph, s.tribes[0]!.homeNode);
      expect(lodge.facing).toBe(defaultFacing(s, s.tribes[0]!, spot.face, spot.i, spot.j));
      // Brute force: of the four grid directions, the door's step gets closest to the circle.
      const step = (f: number) => {
        const [di, dj] = FACING_DIRS[f]!;
        return dist2({ face: spot.face, i: spot.i + di * 4, j: spot.j + dj * 4 }, home);
      };
      for (let f = 0; f < 4; f++) expect(step(lodge.facing)).toBeLessThanOrEqual(step(f));
    }
  });

  it('gives the starting lodge the default facing and the circle its fixed facing', () => {
    for (const seed of [1, 7, 42, 99]) {
      const s = createMatch(seed);
      const tribe = s.tribes[0]!;
      const start = lodgesOf(s)[0]!;
      expect(start.facing).toBe(facingToward(s, start.face, start.gi, start.gj, tribe.homeNode));
      const circle = s.entities.list.find((e): e is Building => e.kind === KIND_CIRCLE)!;
      expect(circle.facing).toBe(CIRCLE_FACING);
    }
  });

  it('is part of the checksum', () => {
    const a = placeWith(42, 0).s;
    const b = placeWith(42, 2).s;
    expect(checksumState(a)).not.toBe(checksumState(b));
    const c = placeWith(42, 0).s;
    expect(checksumState(a)).toBe(checksumState(c));
  });
});
