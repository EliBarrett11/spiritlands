// Stage 5d: solid buildings. Lodges, sites and the Spirit Circle are walls
// for the pathfinder; units on a new footprint are pushed out the same way on
// every machine; placements that would wall something off are refused.

import { describe, expect, it } from 'vitest';
import { createMatch, step, checksumState, type MatchState } from '../../src/sim/state';
import { CommandQueue } from '../../src/sim/commands';
import { nodeHeight } from '../../src/sim/pathfind';
import { KIND_KIN, KIND_LODGE, KIND_TREE, ROLE_KIN, placeAtNode, removeEntity, type Kin, type Lodge } from '../../src/sim/entities';
import {
  SPOT_DOOR, SPOT_OK, SPOT_SEALS, SPOT_WALKWAY, checkLodgeSpot, createLodge, footprintOf,
} from '../../src/sim/lodges';
import { KIN_DYING, KIN_HOME, KIN_THROWN, type SimEvent } from '../../src/sim/kin';
import { circleFootprint } from '../../src/sim/solid';
import { claimLand } from './unitlab';

function kinOf(s: MatchState): Kin[] {
  return s.entities.list.filter((e): e is Kin => e.kind === KIND_KIN && e.role === ROLE_KIN && !e.dead);
}
function lodgesOf(s: MatchState): Lodge[] {
  return s.entities.list.filter((e): e is Lodge => e.kind === KIND_LODGE && !e.dead);
}
function nodeAt(s: MatchState, face: number, i: number, j: number): number {
  const n = s.graph.n;
  return s.graph.topo.uniqueOf[(face * n + j) * n + i]!;
}
function setHeight(s: MatchState, u: number, value: number): void {
  const topo = s.graph.topo;
  for (let k = topo.aliasStart[u]!; k < topo.aliasStart[u + 1]!; k++) s.heights[topo.aliasList[k]!] = value;
}
/** A face other than home's, and its middle, for a test area away from the village. */
function awayFrom(s: MatchState): { face: number; i: number; j: number } {
  const n = s.graph.n;
  const g = s.graph.g0[s.tribes[0]!.homeNode]!;
  const home = Math.floor(g / (n * n));
  return { face: (home + 3) % 6, i: n >> 1, j: n >> 1 };
}
/**
 * Makes the box of radius r round (face, i, j) flat land (height 10) with no
 * trees, except where `water(di, dj)` says sea.
 */
function shapeArea(s: MatchState, at: { face: number; i: number; j: number }, r: number, water: (di: number, dj: number) => boolean = () => false): void {
  const inBox = new Set<number>();
  for (let dj = -r; dj <= r; dj++) {
    for (let di = -r; di <= r; di++) {
      const u = nodeAt(s, at.face, at.i + di, at.j + dj);
      inBox.add(u);
      setHeight(s, u, water(di, dj) ? -5 : 10);
    }
  }
  for (const e of s.entities.list) if (e.kind === KIND_TREE && !e.dead && inBox.has(e.node)) removeEntity(s.entities, e);
}
/** A Kin that is out and about (not resting in a lodge). */
function outsideKin(s: MatchState, count: number): Kin[] {
  return kinOf(s).filter((k) => k.state !== KIN_HOME).slice(0, count);
}
/** No path waiting to be walked crosses a blocked node, and nobody out walking stands on one. */
function checkPaths(s: MatchState): void {
  for (const k of kinOf(s)) {
    if (k.state === KIN_HOME || k.state === KIN_THROWN || k.state === KIN_DYING) continue;
    if (!k.pathPending) for (let p = 1; p < k.path.length; p++) expect(s.blocked[k.path[p]!]).toBe(0);
  }
}

describe('solid buildings', () => {
  it('marks the circle and every lodge footprint as blocked', () => {
    const s = createMatch(42);
    for (const u of circleFootprint(s, s.tribes[0]!.homeNode)) expect(s.blocked[u]).toBe(1);
    const lodges = lodgesOf(s);
    expect(lodges.length).toBeGreaterThan(0);
    for (const l of lodges) {
      for (const u of footprintOf(s, l)) expect(s.blocked[u]).toBe(1);
      expect(s.blocked[l.door]).toBe(0);
    }
  });

  it('never hands out a path through a blocked node', () => {
    const s = createMatch(7);
    const q = new CommandQueue();
    // Send everyone across the village and back, through the buildings' way.
    const home = s.tribes[0]!.homeNode;
    const n = s.graph.n;
    const g = s.graph.g0[home]!;
    const face = Math.floor(g / (n * n));
    const rem = g - face * n * n;
    const hj = Math.floor(rem / n), hi = rem - hj * n;
    const units = kinOf(s).map((k) => k.id);
    q.push({ type: 'MoveUnits', tick: 1, player: 0, units, face, i: hi + 6, j: hj + 6 });
    q.push({ type: 'MoveUnits', tick: 200, player: 0, units, face, i: hi - 6, j: hj - 6 });
    q.push({ type: 'MoveUnits', tick: 400, player: 0, units, face, i: hi, j: hj });
    for (let t = 0; t < 700; t++) {
      step(s, q.take(s.tick));
      checkPaths(s);
    }
    expect(s.pathfinder.searches).toBeGreaterThan(20);
  });

  it('units walk round a lodge, not through it', () => {
    const s = createMatch(42);
    const at = awayFrom(s);
    shapeArea(s, at, 7);
    const lodge = createLodge(s, s.tribes[0]!, at.face, at.i, at.j, true);
    const inside = new Set(footprintOf(s, lodge));
    const kin = outsideKin(s, 1)[0]!;
    // From just left of the lodge to just right of it: straight through is shortest.
    placeAtNode(s.graph, kin, nodeAt(s, at.face, at.i - 3, at.j));
    const q = new CommandQueue();
    q.push({ type: 'MoveUnits', tick: s.tick, player: 0, units: [kin.id], face: at.face, i: at.i + 3, j: at.j });
    const goal = nodeAt(s, at.face, at.i + 3, at.j);
    let arrived = false;
    for (let t = 0; t < 400 && !arrived; t++) {
      step(s, q.take(s.tick));
      expect(inside.has(kin.node)).toBe(false);
      checkPaths(s);
      arrived = kin.node === goal && kin.pathIdx >= kin.path.length;
    }
    expect(arrived).toBe(true);
  });

  it('a lodge placed on Kin pushes them out, the same way on two machines', () => {
    const run = () => {
      const s = createMatch(42);
      const at = awayFrom(s);
      shapeArea(s, at, 7);
      // (Stage 14a: the tribe's land there, from a tower of its own.)
      claimLand(s, 0, at.face, at.i, at.j);
      const kin = outsideKin(s, 4);
      // Stand them on the footprint (and keep them there).
      const spots = [[0, 0], [1, 0], [-1, 1], [0, -1]];
      kin.forEach((k, idx) => placeAtNode(s.graph, k, nodeAt(s, at.face, at.i + spots[idx]![0]!, at.j + spots[idx]![1]!)));
      const q = new CommandQueue();
      q.push({ type: 'MoveUnits', tick: s.tick, player: 0, units: kin.map((k) => k.id), face: at.face, i: at.i, j: at.j });
      step(s, q.take(s.tick));
      expect(checkLodgeSpot(s, at.face, at.i, at.j)).toBe(SPOT_OK);
      q.push({ type: 'PlaceBuilding', tick: s.tick, player: 0, building: 'lodge', ...at });
      const events: SimEvent[] = [];
      step(s, q.take(s.tick));
      events.push(...s.events);
      expect(events.some((e) => e.type === 'sitePlaced')).toBe(true);
      const site = lodgesOf(s).find((l) => l.face === at.face && l.gi === at.i && l.gj === at.j)!;
      const inside = new Set(footprintOf(s, site));
      for (const k of kin) expect(inside.has(k.node)).toBe(false);
      for (let t = 0; t < 60; t++) {
        step(s, q.take(s.tick));
        for (const k of kin) expect(inside.has(k.node)).toBe(false);
        checkPaths(s);
      }
      return { sum: checksumState(s), where: kin.map((k) => [k.node, k.x, k.y]) };
    };
    const a = run();
    const b = run();
    expect(b.where).toEqual(a.where);
    expect(b.sum).toBe(a.sum);
  });

  it('refuses a lodge over another lodge’s door', () => {
    const s = createMatch(42);
    const at = awayFrom(s);
    shapeArea(s, at, 8);
    const lodge = createLodge(s, s.tribes[0]!, at.face, at.i, at.j, true, 0); // door toward +i
    const n = s.graph.n;
    const door = lodge.door;
    expect(door).toBe(nodeAt(s, at.face, at.i + 2, at.j));
    expect(n).toBeGreaterThan(at.i + 4);
    // Centred two along from the door: its footprint covers it.
    // (Stage 10: one point clear all round, so the nearest free spot diagonally is 4 along.)
    expect(checkLodgeSpot(s, at.face, at.i + 4, at.j + 4)).toBe(SPOT_OK);
    expect(checkLodgeSpot(s, at.face, at.i + 3, at.j + 3)).toBe(SPOT_WALKWAY);
    expect(checkLodgeSpot(s, at.face, at.i + 3, at.j)).not.toBe(SPOT_OK);
    expect(checkLodgeSpot(s, at.face, at.i + 3, at.j - 1)).not.toBe(SPOT_OK);
    // A spot whose footprint only overlaps the door (not the lodge) says so.
    const r = checkLodgeSpot(s, at.face, at.i + 3, at.j + 1);
    expect([SPOT_DOOR, SPOT_SEALS]).toContain(r);
  });

  it('refuses a placement that would seal off land, through the command too', () => {
    const s = createMatch(42);
    const at = awayFrom(s);
    // A pocket of land (dj 1..4) reached only through a corridor 3 nodes wide (di -1..1).
    shapeArea(s, at, 7, (di, dj) => {
      if (dj >= 1 && dj <= 4 && Math.abs(di) <= 3) return false;
      if (dj <= 0 && Math.abs(di) <= 1) return false;
      return true;
    });
    // Blocking the mouth of the corridor seals the pocket.
    expect(checkLodgeSpot(s, at.face, at.i, at.j)).toBe(SPOT_SEALS);
    const before = lodgesOf(s).length;
    const q = new CommandQueue();
    q.push({ type: 'PlaceBuilding', tick: s.tick, player: 0, building: 'lodge', ...at });
    step(s, q.take(s.tick));
    expect(s.events.some((e) => e.type === 'placeFailed')).toBe(true);
    expect(lodgesOf(s).length).toBe(before);
    // Inside the pocket itself nothing is sealed.
    expect(checkLodgeSpot(s, at.face, at.i, at.j + 2)).not.toBe(SPOT_SEALS);
    expect(nodeHeight(s.graph, s.heights, nodeAt(s, at.face, at.i, at.j + 3))).toBeGreaterThan(0);
  });

  it('a long run with building and moving still replays identically', () => {
    const run = () => {
      const s = createMatch(99);
      const q = new CommandQueue();
      const units = kinOf(s).map((k) => k.id);
      const home = s.tribes[0]!.homeNode;
      const n = s.graph.n;
      const g = s.graph.g0[home]!;
      const face = Math.floor(g / (n * n));
      const rem = g - face * n * n;
      const hj = Math.floor(rem / n), hi = rem - hj * n;
      let placed = 0;
      const sums: number[] = [];
      for (let t = 0; t < 1500; t++) {
        if (t % 300 === 10) q.push({ type: 'MoveUnits', tick: s.tick, player: 0, units: units.slice(0, 5), face, i: hi + ((t / 30) % 9) - 4, j: hj + 5 });
        if (t % 250 === 5 && placed < 3) {
          for (let d = 5; d < 12 && placed < 3; d++) {
            if (checkLodgeSpot(s, face, hi + d, hj - d) === SPOT_OK) {
              q.push({ type: 'PlaceBuilding', tick: s.tick, player: 0, building: 'lodge', face, i: hi + d, j: hj - d });
              placed++;
              break;
            }
          }
        }
        step(s, q.take(s.tick));
        if (t % 100 === 0) sums.push(checksumState(s));
      }
      return sums;
    };
    expect(run()).toEqual(run());
  }, 30000);
});
