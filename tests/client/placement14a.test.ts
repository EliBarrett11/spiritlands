// Stage 14a (placement client): the build ghost asks only the sim's own
// functions (through placementApi.ts), its reason texts, the trodden paths
// being read only, and the land border texture being rebuilt only when the
// land changes.
import { describe, expect, it } from 'vitest';
import { checksumState, createMatch, step, type MatchState } from '../../src/sim/state';
import { bfs } from '../../src/sim/graph';
import { BT_HUT, BT_SPEAR, BT_TOWER, BUILDING_TYPES } from '../../src/sim/buildings';
import { createLodge, checkLodgeSpot as simCheck, SPOT_OK as SIM_OK, SPOT_WALKWAY as SIM_WALKWAY } from '../../src/sim/lodges';
import type { Lodge } from '../../src/sim/entities';
import * as api from '../../src/client/placementApi';
import { SPOT_TEXT, spotText } from '../../src/client/placementText';
import { ghostCells } from '../../src/client/buildTool';
import { TroddenPaths, troddenPathNodes } from '../../src/client/troddenPaths';
import { GroundMarks, landEdgeNodes, marksUniforms } from '../../src/client/groundMarks';

/** Grid location of a node (its first alias). */
function loc(m: MatchState, u: number): { face: number; i: number; j: number } {
  const n = m.planet.n;
  const g = m.graph.g0[u]!;
  const face = Math.floor(g / (n * n));
  const r = g - face * n * n;
  return { face, i: r % n, j: Math.floor(r / n) };
}

/** Nodes `a`..`z` steps from `from` (collected first: the sim's checks run bfs themselves, which must not nest). */
function around(m: MatchState, from: number, a: number, z: number, step = 1): number[] {
  const out: number[] = [];
  bfs(m.graph, from, z, (u, d) => { if (d >= a && d % step === 0) out.push(u); return true; });
  return out;
}

/** Finished buildings of tribe 0 round its home, at the first valid spots `a`..`z` steps out. */
function settle(m: MatchState, types: number[], a = 5, z = 12): Lodge[] {
  const home = m.tribes[0]!.homeNode;
  const out: Lodge[] = [];
  for (const bt of types) {
    let made: Lodge | null = null;
    for (const u of around(m, home, a, z)) {
      const g = loc(m, u);
      for (let f = 0; f < 4 && !made; f++) {
        if (simCheck(m, g.face, g.i, g.j, f, bt) === SIM_OK) made = createLodge(m, m.tribes[0]!, g.face, g.i, g.j, true, f, bt);
      }
      if (made) break;
    }
    if (made) out.push(made);
  }
  return out;
}

const match = (seed = 42) => createMatch(seed, { wanderers: 0, fog: false, tribes: [{ colour: 1, ai: null }, { colour: 2, ai: null }] });

describe('placement api (the adapter the ghost uses)', () => {
  it('has the contract codes and land values', () => {
    expect([api.SPOT_TERRITORY, api.SPOT_ENEMY_LAND, api.SPOT_UNEXPLORED, api.SPOT_CLIFF]).toEqual([10, 11, 12, 13]);
    expect([api.LAND_NONE, api.LAND_SHARED]).toEqual([-1, -2]);
    expect(api.LAND_CIRCLE).toBeGreaterThan(api.LAND_BUILDING);
  });

  it('gives home ground to its tribe, and every snapped spot is one the sim accepts', () => {
    const m = match();
    const home = m.tribes[0]!.homeNode;
    expect(api.landOwner(m, home)).toBe(0);
    expect(api.landMap(m).length).toBe(m.graph.topo.uniqueCount);
    let snapped = 0, moved = 0;
    for (const u of around(m, home, 3, 11, 2).slice(0, 160)) {
      const g = loc(m, u);
      const f = api.defaultFacing(m, 0, BT_HUT, g.face, g.i, g.j);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(4);
      const s = api.snapSpot(m, 0, BT_HUT, g.face, g.i, g.j, f);
      if (s.reason !== api.SPOT_OK) {
        expect(s.moved).toBe(false);
        continue;
      }
      snapped++;
      if (s.moved) moved++;
      expect(api.checkLodgeSpot(m, s.face, s.i, s.j, s.facing, BT_HUT, 0)).toBe(api.SPOT_OK);
      expect(simCheck(m, s.face, s.i, s.j, s.facing, BT_HUT)).toBe(SIM_OK);
      expect(api.spotProblems(m, s.face, s.i, s.j, s.facing, BT_HUT, 0)).toEqual([]);
    }
    expect(snapped).toBeGreaterThan(5);
    expect(moved).toBeGreaterThan(0);
  });

  it('ghost cells: a good spot is all green with its walkway ring; a crowded one shows red where it breaks a rule', () => {
    const m = match();
    const [l] = settle(m, [BT_HUT]);
    const t = BUILDING_TYPES[BT_HUT]!;
    const cells = ghostCells(m, BT_HUT, l!.face, l!.gi, l!.gj, l!.facing, 0);
    expect(cells.filter((c) => c.inside).length).toBe(t.width * t.depth);
    expect(cells.filter((c) => !c.inside).length).toBe((t.width + 2) * (t.depth + 2) - t.width * t.depth);
    // Right on top of the finished Lodge: every footprint cell is in the way.
    expect(cells.some((c) => c.reason !== api.SPOT_OK)).toBe(true);
    // Two points along: the ring overlaps the Lodge (the walkway rule).
    const r = simCheck(m, l!.face, l!.gi + 3, l!.gj, l!.facing, BT_HUT);
    if (r === SIM_WALKWAY) {
      const c2 = ghostCells(m, BT_HUT, l!.face, l!.gi + 3, l!.gj, l!.facing, 0);
      expect(c2.some((c) => c.reason !== api.SPOT_OK)).toBe(true);
    }
    // Levelling: one number per footprint point, never negative.
    const work = api.levelWork(m, l!.face, l!.gi, l!.gj, l!.facing, BT_HUT);
    expect(work.length).toBe(t.width * t.depth);
    for (const w of work) expect(w).toBeGreaterThanOrEqual(0);
  });
});

describe('reason texts', () => {
  it('say what is wrong for every code, and name the clan whose land it is', () => {
    const m = match();
    for (const code of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]) expect(SPOT_TEXT[code], `code ${code}`).toBeTruthy();
    expect(spotText(m, api.SPOT_OK)).toBe('');
    expect(spotText(m, api.SPOT_STEEP)).toBe('Too steep');
    expect(spotText(m, api.SPOT_WATER)).toBe('In the water');
    expect(spotText(m, api.SPOT_DOOR)).toBe('Blocks a door');
    expect(spotText(m, api.SPOT_TERRITORY)).toMatch(/^Outside your land: build a .+ here first$/);
    expect(spotText(m, api.SPOT_CLIFF)).toBe('The shore is too steep here');
    // Tribe 1 is Yellow: the Owl Clan.
    expect(spotText(m, api.SPOT_ENEMY_LAND, 1)).toBe("That is the Owl Clan's land");
    expect(spotText(m, 99)).toBe("Can't build here");
  });

  it('a spot far from home is outside our land, and one on another tribe\'s land names them', () => {
    const m = match();
    const home = m.tribes[0]!.homeNode;
    const far = around(m, home, 20, 22).find((u) => { const g = loc(m, u); return simCheck(m, g.face, g.i, g.j, 0, BT_HUT) === SIM_OK; }) ?? -1;
    expect(far).toBeGreaterThanOrEqual(0);
    const g = loc(m, far);
    expect(api.checkLodgeSpot(m, g.face, g.i, g.j, 0, BT_HUT, 0)).toBe(api.SPOT_TERRITORY);
    // A tower may go there; and once tribe 1 has finished it, the land is theirs.
    expect(api.checkLodgeSpot(m, g.face, g.i, g.j, 0, BT_TOWER, 0)).toBe(api.SPOT_OK);
    createLodge(m, m.tribes[1]!, g.face, g.i, g.j, true, 0, BT_TOWER);
    const near = around(m, far, 4, 6).find((u) => { const q = loc(m, u); return simCheck(m, q.face, q.i, q.j, 0, BT_HUT) === SIM_OK; }) ?? -1;
    const q = loc(m, near);
    expect(api.checkLodgeSpot(m, q.face, q.i, q.j, 0, BT_HUT, 0)).toBe(api.SPOT_ENEMY_LAND);
    const enemy = api.enemyLandAt(m, q.face, q.i, q.j, 0, BT_HUT, 0);
    expect(enemy).toBe(1);
    expect(spotText(m, api.SPOT_ENEMY_LAND, enemy)).toBe("That is the Owl Clan's land");
  });
});

describe('trodden paths (client only)', () => {
  it('join every finished door to the network without changing the match', () => {
    const m = match();
    const lodges = settle(m, [BT_HUT, BT_HUT, BT_SPEAR, BT_HUT, BT_HUT, BT_TOWER, BT_HUT, BT_HUT]);
    expect(lodges.length).toBe(8);
    for (let k = 0; k < 3; k++) step(m, []);
    const before = checksumState(m);
    const heights = m.heights.slice(), blocked = m.blocked.slice();
    const pf = { ...m.pathfinder, queue: [...m.pathfinder.queue] };
    const w = troddenPathNodes(m, 0);
    expect(checksumState(m)).toBe(before);
    expect(m.heights).toEqual(heights);
    expect(m.blocked).toEqual(blocked);
    expect(m.pathfinder.queue).toEqual(pf.queue);
    expect(m.pathfinder.searches).toBe(pf.searches);
    expect(m.pathfinder.active).toBe(pf.active);
    for (const l of lodges) expect(w[l.door], `door of ${l.id}`).toBe(255);
    // Never on a building or in the water.
    for (let u = 0; u < w.length; u++) if (w[u]) expect(m.blocked[u]).toBe(0);
    // Stepping on afterwards gives the same checksum as a match that never had paths drawn.
    const twin = match();
    settle(twin, [BT_HUT, BT_HUT, BT_SPEAR, BT_HUT, BT_HUT, BT_TOWER, BT_HUT, BT_HUT]);
    for (let k = 0; k < 3; k++) step(twin, []);
    for (let k = 0; k < 20; k++) { step(m, []); step(twin, []); }
    expect(checksumState(m)).toBe(checksumState(twin));
  });

  it('are worked out again only when a building finishes or the ground under them changes', () => {
    const m = match();
    settle(m, [BT_HUT, BT_HUT]);
    const tp = new TroddenPaths();
    expect(tp.update(m, 0)).toBe(true);
    for (let k = 0; k < 5; k++) { step(m, []); tp.update(m, 0); }
    expect(tp.builds).toBe(1);
    const [l] = settle(m, [BT_HUT]);
    expect(tp.update(m, 0)).toBe(true);
    expect(tp.builds).toBe(2);
    // The ground under a path moves: worked out again.
    const u = tp.weights!.findIndex((v, k) => v > 0 && k !== l!.door);
    m.heights[m.graph.g0[u]!]! += 3;
    expect(tp.update(m, 0)).toBe(true);
    expect(tp.builds).toBe(3);
  });
});

describe('land borders', () => {
  it('the border texture is rebuilt only when the land changes', () => {
    const m = match();
    const marks = new GroundMarks(m.planet.n);
    for (let k = 0; k < 5; k++) marks.update(0.016, m, 0, true);
    expect(marks.landBuilds).toBe(1);
    // Ticks with no building finished: no rebuild.
    for (let k = 0; k < 10; k++) { step(m, []); marks.update(0.016, m, 0, k % 2 === 0); }
    expect(marks.landBuilds).toBe(1);
    const v = api.landVersion(m);
    settle(m, [BT_HUT]);
    expect(api.landVersion(m)).not.toBe(v);
    marks.update(0.016, m, 0, true);
    marks.update(0.016, m, 0, true);
    expect(marks.landBuilds).toBe(2);
    // Shown steadily (even at a slow frame rate), and faded out when asked.
    for (let k = 0; k < 6; k++) { marks.update(0.25, m, 0, true); expect(marks.landBuilds).toBe(2); }
    expect(marksUniforms.uLandOn.value).toBe(1);
    for (let k = 0; k < 3; k++) marks.update(0.25, m, 0, false);
    expect(marksUniforms.uLandOn.value).toBe(0);
    // Our land is in the red channel, at home.
    const g = m.graph.g0[m.tribes[0]!.homeNode]!;
    expect(marks.texture.image.data![g * 4]).toBe(255);
    marks.dispose();
  });

  it('the minimap edge points are on the land\'s edge', () => {
    const m = match();
    const edges = landEdgeNodes(m, (_u, t) => t === 0);
    expect(edges.length).toBeGreaterThan(20);
    for (const e of edges) expect(api.landOwner(m, e.node)).toBe(0);
  });
});
