// Stage 14a, Part 2: territory. A tribe builds only on its own land (round its
// Spirit Circle, its finished towers, and its other finished buildings that
// stand in its land); a Lookout Tower or Campfire may go anywhere explored;
// nothing goes on another tribe's land. See src/sim/territory.ts.
import { describe, expect, it } from 'vitest';
import { checksumState, createMatch, step, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { createRng, rngInt } from '../../src/sim/rng';
import { KIND_LODGE, type Lodge } from '../../src/sim/entities';
import {
  BT_BALLOON, BT_CAMPFIRE, BT_DOCK, BT_EMBER, BT_HUT, BT_SHADE, BT_SPEAR, BT_TOWER, BT_TRUTH, BUILDING_TYPES,
} from '../../src/sim/buildings';
import {
  BUILD_WORK, SPOT_ENEMY_LAND, SPOT_OK, SPOT_TERRITORY, SPOT_UNEXPLORED, checkLodgeSpot, createLodge, enemyLandAt,
  footprintAt, levelWork, spotProblems, wreckLodge,
} from '../../src/sim/lodges';
import {
  LAND_BUILDING, LAND_CIRCLE, LAND_NONE, LAND_SHARED, LAND_TOWER, inLandOf, landMap, landOwner, landVersion,
} from '../../src/sim/territory';
import { RivalAI } from '../../src/ai/rival';
import { FOG_UNEXPLORED } from '../../src/sim/fog';
import { bfs } from '../../src/sim/graph';
import { building, lab, nodeOf, order, run, type Lab } from './unitlab';
import { gridOf } from './coast';

const ALL = [BT_HUT, BT_SPEAR, BT_EMBER, BT_TRUTH, BT_SHADE, BT_TOWER, BT_CAMPFIRE, BT_DOCK, BT_BALLOON];

/** A finished tower of `tribe` at (i, j) on the lab face (as if its builders had finished it). */
function tower(L: Lab, tribe: number, i: number, j: number): Lodge {
  return building(L, tribe, BT_TOWER, i, j, 0);
}

/** Finishes a site at once (as its builders would). */
function finish(l: Lodge): void {
  l.built = 1;
  l.progress = BUILD_WORK;
  l.delivered = BUILDING_TYPES[l.btype]!.cost;
}

/** Buildings of a type on the lab face. */
function sitesOf(L: Lab, btype: number): Lodge[] {
  return L.s.entities.list.filter((e): e is Lodge => e.kind === KIND_LODGE && !e.dead && e.btype === btype && e.face === L.face);
}

describe('the land table', () => {
  it('is 12 round the circle, 10 round a tower, 5 round other buildings', () => {
    expect([LAND_CIRCLE, LAND_TOWER, LAND_BUILDING, LAND_NONE, LAND_SHARED]).toEqual([12, 10, 5, -1, -2]);
    const s = createMatch(5, { rival: true });
    // At the start each tribe has the land round its circle (and its first hut), and nobody's land overlaps.
    for (const t of s.tribes) {
      expect(landOwner(s, t.homeNode)).toBe(t.id);
      let all = true;
      bfs(s.graph, t.homeNode, LAND_CIRCLE, (u) => { if (landOwner(s, u) !== t.id) all = false; return true; });
      expect(all).toBe(true);
    }
    expect(landMap(s).length).toBe(s.graph.topo.uniqueCount);
  });
});

describe('placing on your land', () => {
  it('outside its land a building is refused (SPOT_TERRITORY), by the command too', () => {
    const L = lab();
    expect(landOwner(L.s, nodeOf(L.s, L.face, 20, 20))).toBe(LAND_NONE);
    // Without a tribe (debug scenes) the land isn't looked at.
    expect(checkLodgeSpot(L.s, L.face, 20, 20, 0, BT_HUT)).toBe(SPOT_OK);
    expect(checkLodgeSpot(L.s, L.face, 20, 20, 0, BT_HUT, 0)).toBe(SPOT_TERRITORY);
    const problems = spotProblems(L.s, L.face, 20, 20, 0, BT_HUT, 0);
    expect(problems.length).toBe(9);
    expect(problems.every((p) => p.reason === SPOT_TERRITORY)).toBe(true);
    order(L, 0, { type: 'PlaceBuilding', building: 'lodge', face: L.face, i: 20, j: 20, facing: 0 });
    run(L, 1);
    expect(L.events.some((e) => e.type === 'placeFailed')).toBe(true);
    expect(sitesOf(L, BT_HUT).length).toBe(0);
  });

  it('a tower far away is allowed; a Lodge beside it only once the tower is finished', () => {
    const L = lab();
    expect(checkLodgeSpot(L.s, L.face, 20, 20, 0, BT_TOWER, 0)).toBe(SPOT_OK);
    order(L, 0, { type: 'PlaceBuilding', building: 'tower', face: L.face, i: 20, j: 20, facing: 0 });
    run(L, 1);
    const [t] = sitesOf(L, BT_TOWER);
    expect(t).toBeDefined();
    // The site gives no land yet.
    const v0 = landVersion(L.s);
    expect(checkLodgeSpot(L.s, L.face, 26, 20, 0, BT_HUT, 0)).toBe(SPOT_TERRITORY);
    order(L, 0, { type: 'PlaceBuilding', building: 'lodge', face: L.face, i: 26, j: 20, facing: 0 });
    run(L, 1);
    expect(sitesOf(L, BT_HUT).length).toBe(0);
    finish(t!);
    expect(landVersion(L.s)).not.toBe(v0);
    expect(landOwner(L.s, nodeOf(L.s, L.face, 26, 20))).toBe(0);
    expect(checkLodgeSpot(L.s, L.face, 26, 20, 0, BT_HUT, 0)).toBe(SPOT_OK);
    order(L, 0, { type: 'PlaceBuilding', building: 'lodge', face: L.face, i: 26, j: 20, facing: 0 });
    run(L, 1);
    expect(sitesOf(L, BT_HUT).length).toBe(1);
    // 10 round the tower's footprint (20..21): i 31 is in, 32 is not.
    expect(inLandOf(L.s, 0, nodeOf(L.s, L.face, 31, 20))).toBe(true);
    expect(inLandOf(L.s, 0, nodeOf(L.s, L.face, 32, 20))).toBe(false);
  });

  it('a Campfire far away is allowed (explored ground); a tower or Campfire on unexplored ground is not', () => {
    const L = lab();
    expect(checkLodgeSpot(L.s, L.face, 30, 30, 0, BT_CAMPFIRE, 0)).toBe(SPOT_OK);
    order(L, 0, { type: 'PlaceBuilding', building: 'campfire', face: L.face, i: 30, j: 30, facing: 0 });
    run(L, 1);
    expect(sitesOf(L, BT_CAMPFIRE).length).toBe(1);
    // With fog of war, the far side of the world is unexplored at the start.
    const s = createMatch(5, { rival: true });
    const far = s.tribes[1]!.homeNode;
    expect(s.fog[0]![far]).toBe(FOG_UNEXPLORED);
    let checked = 0;
    bfs(s.graph, far, 30, (u, d) => {
      if (d < 16 || checked >= 3) return checked < 3;
      const g = gridOf(s, u);
      if (checkLodgeSpot(s, g.face, g.i, g.j, 0, BT_TOWER) !== SPOT_OK) return true;
      const nodes = footprintAt(s, g.face, g.i, g.j, BT_TOWER, 0)!;
      if (nodes.some((v) => s.fog[0]![v] !== FOG_UNEXPLORED) || nodes.some((v) => landOwner(s, v) !== LAND_NONE)) return true;
      expect(checkLodgeSpot(s, g.face, g.i, g.j, 0, BT_TOWER, 0)).toBe(SPOT_UNEXPLORED);
      expect(checkLodgeSpot(s, g.face, g.i, g.j, 0, BT_CAMPFIRE, 0)).toBe(SPOT_UNEXPLORED);
      checked++;
      return true;
    });
    expect(checked).toBe(3);
  });

  it('a settlement grows step by step: a hut chained 4 cells past the last building is allowed, 7 is not', () => {
    const L = lab();
    tower(L, 0, 10, 30);
    // The tower's land reaches i 21 (its footprint is i 10..11).
    expect(inLandOf(L.s, 0, nodeOf(L.s, L.face, 21, 30))).toBe(true);
    expect(inLandOf(L.s, 0, nodeOf(L.s, L.face, 22, 30))).toBe(false);
    // A hut on its edge (footprint i 19..21) gives 5 more round it once finished.
    const hut = createLodge(L.s, L.s.tribes[0]!, L.face, 20, 30, false, 0, BT_HUT);
    expect(checkLodgeSpot(L.s, L.face, 25, 30, 0, BT_HUT, 0)).toBe(SPOT_TERRITORY);
    finish(hut);
    expect(inLandOf(L.s, 0, nodeOf(L.s, L.face, 26, 30))).toBe(true);
    expect(inLandOf(L.s, 0, nodeOf(L.s, L.face, 27, 30))).toBe(false);
    // 4 cells past its footprint (centre i 25, footprint 24..26): allowed. 7 past (centre 28): not.
    expect(checkLodgeSpot(L.s, L.face, 25, 30, 0, BT_HUT, 0)).toBe(SPOT_OK);
    expect(checkLodgeSpot(L.s, L.face, 28, 30, 0, BT_HUT, 0)).toBe(SPOT_TERRITORY);
    // And the next hut chains on again.
    finish(createLodge(L.s, L.s.tribes[0]!, L.face, 25, 30, false, 0, BT_HUT));
    expect(checkLodgeSpot(L.s, L.face, 30, 30, 0, BT_HUT, 0)).toBe(SPOT_OK);
    // A Campfire gives no land.
    const fire = createLodge(L.s, L.s.tribes[0]!, L.face, 30, 26, true, 0, BT_CAMPFIRE);
    expect(fire.built).toBe(1);
    expect(inLandOf(L.s, 0, nodeOf(L.s, L.face, 30, 22))).toBe(false);
  });

  it("enemy land refuses every type, towers included, and the client can name the tribe", () => {
    const L = lab();
    tower(L, 1, 40, 40);
    tower(L, 0, 30, 40);
    // Where both lands reach it is nobody's.
    expect(landOwner(L.s, nodeOf(L.s, L.face, 36, 40))).toBe(LAND_SHARED);
    expect(landOwner(L.s, nodeOf(L.s, L.face, 46, 40))).toBe(1);
    for (const bt of ALL) {
      for (const i of [36, 46]) {
        expect(checkLodgeSpot(L.s, L.face, i, 44, 0, bt, 0)).toBe(SPOT_ENEMY_LAND);
        expect(enemyLandAt(L.s, L.face, i, 44, 0, bt, 0)).toBe(1);
      }
      // (The owner itself is fine on its own land, but not where tribe 0's reaches too.)
      expect(checkLodgeSpot(L.s, L.face, 36, 44, 0, bt, 1)).toBe(SPOT_ENEMY_LAND);
      expect(enemyLandAt(L.s, L.face, 36, 44, 0, bt, 1)).toBe(0);
    }
    expect(enemyLandAt(L.s, L.face, 25, 44, 0, BT_HUT, 0)).toBe(-1);
    order(L, 0, { type: 'PlaceBuilding', building: 'tower', face: L.face, i: 46, j: 46, facing: 0 });
    run(L, 1);
    expect(L.events.some((e) => e.type === 'placeFailed')).toBe(true);
  });

  it("wrecking the tower takes its land away (and the buildings' land that hung on it)", () => {
    const L = lab();
    const t = tower(L, 0, 10, 30);
    const hut = building(L, 0, BT_HUT, 20, 30);
    expect(inLandOf(L.s, 0, nodeOf(L.s, L.face, 25, 30))).toBe(true);
    const v = landVersion(L.s);
    wreckLodge(L.s, t, 40, true);
    expect(landVersion(L.s)).not.toBe(v);
    expect(inLandOf(L.s, 0, nodeOf(L.s, L.face, 12, 30))).toBe(false);
    expect(inLandOf(L.s, 0, nodeOf(L.s, L.face, 25, 30))).toBe(false);
    // The hut still stands, but a new building beside it needs land again.
    expect(hut.dead).toBe(0);
    expect(checkLodgeSpot(L.s, L.face, 24, 30, 0, BT_HUT, 0)).toBe(SPOT_TERRITORY);
  });

  it('spotProblems is empty exactly when checkLodgeSpot says fine, with its first reason; levelWork matches the jumps', () => {
    const s = createMatch(7, { rival: true });
    const r = createRng(99);
    const home = gridOf(s, s.tribes[0]!.homeNode);
    let ok = 0;
    for (let k = 0; k < 300; k++) {
      const bt = ALL[rngInt(r, ALL.length)]!;
      const i = home.i + rngInt(r, 31) - 15, j = home.j + rngInt(r, 31) - 15, f = rngInt(r, 4);
      const reason = checkLodgeSpot(s, home.face, i, j, f, bt, 0);
      const p = spotProblems(s, home.face, i, j, f, bt, 0);
      if (reason === SPOT_OK) { ok++; expect(p).toEqual([]); } else {
        expect(p.length).toBeGreaterThan(0);
        expect(p[0]!.reason).toBe(reason);
      }
      const work = levelWork(s, home.face, i, j, f, bt);
      const nodes = footprintAt(s, home.face, i, j, bt, f);
      expect(work.length).toBe(nodes ? nodes.length : 0);
      for (const w of work) expect(w).toBeGreaterThanOrEqual(0);
    }
    expect(ok).toBeGreaterThan(10);
  });
});

/** Plays two AIs for `ticks`, recording every command, and asking for the land at odd times on the way (as a client's ghost would). */
function playRecorded(seed: number, ticks: number, ask: boolean): { m: MatchState; cmds: Command[] } {
  const m = createMatch(seed, { rival: true });
  const q = new CommandQueue();
  const ais = [new RivalAI(0), new RivalAI(1)];
  const cmds: Command[] = [];
  while (m.tick < ticks) {
    for (const ai of ais) for (const c of ai.think(m)) { q.push(c); cmds.push(c); }
    step(m, q.take(m.tick));
    if (ask && m.tick % 37 === 0) landMap(m);
  }
  return { m, cmds };
}

describe('the land in lockstep', () => {
  it('is the same on two sims and rebuilt the same after a rejoin replay (whenever it was asked for)', () => {
    const a = playRecorded(3, 2500, true);
    // A rejoining client: a fresh match, the same commands replayed, nobody asking meanwhile.
    const b = createMatch(3, { rival: true });
    const q = new CommandQueue();
    for (const c of a.cmds) q.push(c);
    while (b.tick < a.m.tick) step(b, q.take(b.tick));
    expect(checksumState(b)).toBe(checksumState(a.m));
    expect(Array.from(landMap(b))).toEqual(Array.from(landMap(a.m)));
    // The AIs built on their land only, and their land grew past the circle.
    let grown = 0;
    for (let u = 0; u < b.graph.topo.uniqueCount; u++) if (landOwner(b, u) >= 0) grown++;
    let circles = 0;
    for (const t of b.tribes) bfs(b.graph, t.homeNode, LAND_CIRCLE, () => { circles++; return true; });
    expect(grown).toBeGreaterThan(circles);
  }, 60_000);
});
