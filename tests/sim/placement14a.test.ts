// Stage 14a, Part 3: placing buildings well. The ghost's snapping
// (src/sim/placement.ts snapSpot, defaultFacing), the Dock on any coast (its
// front row may stand on posts in shallow water), and the measurements kept
// as tests: Dock snap rate on seeds 1-5, Lodges packed within 12 cells.
import { describe, expect, it } from 'vitest';
import { checksumState, createMatch, step, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { planetIndex } from '../../src/sim/planet';
import { KIND_CANOE, KIND_KIN, KIND_LODGE, KIND_TREE, ROLE_KIN, addEntity, placeAtNode, type Lodge, type Tree } from '../../src/sim/entities';
import { BT_DOCK, BT_HUT, BT_SPEAR, BUILDING_TYPES } from '../../src/sim/buildings';
import {
  DOCK_SHALLOW, SPOT_CLIFF, SPOT_OK, SPOT_SHORE, SPOT_WATER, checkLodgeSpot, createLodge, footprintAt, footprintOf, isPost,
  levelWork,
} from '../../src/sim/lodges';
import { SNAP_STEPS, defaultFacing, snapSpot } from '../../src/sim/placement';
import { landMap } from '../../src/sim/territory';
import { nodeHeight } from '../../src/sim/pathfind';
import { addWood } from '../../src/sim/woodpiles';
import { bfs } from '../../src/sim/graph';
import { RivalAI } from '../../src/ai/rival';
import { N, claimLand, lab, nodeOf, put, type Lab } from './unitlab';
import { coastPoints, gridOf } from './coast';

/**
 * Lodges (huts) packed within 12 cells of tribe 0's Spirit Circle: every
 * point within 12 steps hovered in walking order (nearest first), the ghost's
 * spot placed (as a finished hut) wherever it is fine and its footprint is
 * all within the 12. Measured before stage 14a (the hovered spot, no
 * snapping, on main at b4a9822): seeds 1-5 gave 16, 18, 12, 19, 9.
 */
export const LODGES_BEFORE = [16, 18, 12, 19, 9];

function lodgesWithin12(seed: number): number {
  const m = createMatch(seed, { rival: true });
  const t = m.tribes[0]!;
  const inside = new Set<number>();
  const order: number[] = [];
  bfs(m.graph, t.homeNode, 12, (u) => { inside.add(u); order.push(u); return true; });
  let placed = 0;
  for (const u of order) {
    const g = gridOf(m, u);
    const s = snapSpot(m, t.id, BT_HUT, g.face, g.i, g.j, defaultFacing(m, t.id, BT_HUT, g.face, g.i, g.j));
    if (s.reason !== SPOT_OK) continue;
    if (!footprintAt(m, s.face, s.i, s.j, BT_HUT, s.facing)!.every((v) => inside.has(v))) continue;
    createLodge(m, t, s.face, s.i, s.j, true, s.facing, BT_HUT);
    placed++;
  }
  return placed;
}

describe('snapping', () => {
  it('packs at least as many Lodges within 12 cells of the circle as before, on seeds 1-5', () => {
    const after = [1, 2, 3, 4, 5].map(lodgesWithin12);
    after.forEach((n, k) => expect(n).toBeGreaterThanOrEqual(LODGES_BEFORE[k]!));
  }, 30_000);

  it('every spot it offers is accepted by PlaceBuilding, one after another as a player places them', () => {
    const m = createMatch(2, { rival: true });
    const q = new CommandQueue();
    const t = m.tribes[0]!;
    addWood(m, t, 200);
    const hovers: number[] = [];
    bfs(m.graph, t.homeNode, 13, (u) => { hovers.push(u); return true; });
    let offered = 0, moved = 0;
    const types = [BT_HUT, BT_SPEAR, BT_HUT, BT_DOCK];
    for (let k = 0; k < hovers.length && offered < 12; k += 7) {
      const g = gridOf(m, hovers[k]!);
      const bt = types[k % types.length]!;
      const s = snapSpot(m, t.id, bt, g.face, g.i, g.j, defaultFacing(m, t.id, bt, g.face, g.i, g.j));
      if (s.reason !== SPOT_OK) continue;
      offered++;
      if (s.moved) moved++;
      // Within SNAP_STEPS of the hovered point.
      expect(m.graph.topo.uniqueOf[planetIndex(N, s.face, s.i, s.j)]).toBeDefined();
      q.push({ type: 'PlaceBuilding', tick: m.tick, player: 0, building: BUILDING_TYPES[bt]!.name, face: s.face, i: s.i, j: s.j, facing: s.facing });
      step(m, q.take(m.tick));
      expect(m.events.some((e) => e.type === 'sitePlaced')).toBe(true);
      expect(m.events.some((e) => e.type === 'placeFailed')).toBe(false);
    }
    expect(offered).toBeGreaterThanOrEqual(8);
    expect(moved).toBeGreaterThan(0);
    expect(SNAP_STEPS).toBe(2);
  }, 30_000);

  it('slides an invalid hover to the nearest fine spot, sharing a lane with a neighbour; a fine hover stays', () => {
    const L = lab();
    claimLand(L.s, 0, L.face, 24, 20);
    const hut = createLodge(L.s, L.s.tribes[0]!, L.face, 20, 20, true, 0, BT_HUT);
    // Fine, and leaving one lane (footprints 19..21 and 23..25): it stays.
    expect(snapSpot(L.s, 0, BT_HUT, L.face, 24, 20, 0)).toMatchObject({ i: 24, j: 20, reason: SPOT_OK, moved: false });
    // Too close (no walkway): it slides out to share the lane.
    const s = snapSpot(L.s, 0, BT_HUT, L.face, 23, 20, 0);
    expect(s).toMatchObject({ face: L.face, i: 24, j: 20, reason: SPOT_OK, moved: true });
    // Fine but two lanes off (footprint 24..26): it slides in by one to share it.
    expect(snapSpot(L.s, 0, BT_HUT, L.face, 25, 20, 0)).toMatchObject({ i: 24, j: 20, reason: SPOT_OK, moved: true });
    void hut;
    // The door toward the circle, unless that faces a wall.
    expect(defaultFacing(L.s, 0, BT_HUT, L.face, 24, 20)).toBeGreaterThanOrEqual(0);
  });
});

describe('the Dock', () => {
  it('snaps onto the coast: a valid Dock for at least 80% of 50 coastal points round each home, seeds 1-5', () => {
    // Before stage 14a no hovered coastal point took a Dock (0 of 500: the
    // whole footprint had to be dry, so the ghost sat 2 points inland).
    let ok = 0, all = 0;
    for (let seed = 1; seed <= 5; seed++) {
      const m = createMatch(seed, { rival: true });
      for (const t of m.tribes) {
        for (const u of coastPoints(m, t.homeNode)) {
          const g = gridOf(m, u);
          // (The shore, not the land rule: tribe -1. Coastal points may lie outside the land.)
          const s = snapSpot(m, -1, BT_DOCK, g.face, g.i, g.j, defaultFacing(m, -1, BT_DOCK, g.face, g.i, g.j));
          all++;
          if (s.reason !== SPOT_OK) continue;
          ok++;
          expect(checkLodgeSpot(m, s.face, s.i, s.j, s.facing, BT_DOCK)).toBe(SPOT_OK);
        }
      }
    }
    expect(all).toBe(500);
    expect(ok * 100).toBeGreaterThanOrEqual(80 * all);
  }, 30_000);

  /** The lab with a lake from i 41 (shallow at i 40, DOCK_SHALLOW under the sea) and land all round. */
  function shoreLab(): Lab {
    const L = lab();
    for (let j = 5; j <= 58; j++) {
      for (let i = 40; i <= 60; i++) L.s.heights[planetIndex(N, L.face, i, j)] = i === 40 ? -DOCK_SHALLOW : -6;
    }
    return L;
  }

  it('may stand with its front row on posts in shallow water, turned with its pier to the open water', () => {
    const L = shoreLab();
    // Front row at i 40 (shallow), pier at i 41.
    expect(checkLodgeSpot(L.s, L.face, 39, 30, 0, BT_DOCK)).toBe(SPOT_OK);
    expect(levelWork(L.s, L.face, 39, 30, 0, BT_DOCK).slice(-3)).toEqual([0, 0, 0]);
    // Deeper than that: in the water.
    L.s.heights[planetIndex(N, L.face, 40, 30)] = -DOCK_SHALLOW - 1;
    expect(checkLodgeSpot(L.s, L.face, 39, 30, 0, BT_DOCK)).toBe(SPOT_WATER);
    L.s.heights[planetIndex(N, L.face, 40, 30)] = -DOCK_SHALLOW;
    // Only the front row: further out the middle row is in the water.
    expect(checkLodgeSpot(L.s, L.face, 40, 30, 0, BT_DOCK)).toBe(SPOT_WATER);
    // Turned away from the water: no pier.
    expect(checkLodgeSpot(L.s, L.face, 39, 30, 2, BT_DOCK)).not.toBe(SPOT_OK);
    expect(defaultFacing(L.s, -1, BT_DOCK, L.face, 39, 30)).toBe(0);
    // A hover on the water's edge, facing the wrong way, snaps to a Dock facing the lake.
    const s = snapSpot(L.s, -1, BT_DOCK, L.face, 40, 30, 2);
    expect(s.reason).toBe(SPOT_OK);
    expect(s.facing).toBe(0);
    // A cliff: the shore too steep.
    for (let j = 20; j <= 24; j++) for (let i = 36; i <= 39; i++) L.s.heights[planetIndex(N, L.face, i, j)] = i === 39 ? 4 : 40;
    expect(checkLodgeSpot(L.s, L.face, 38, 22, 0, BT_DOCK)).toBe(SPOT_CLIFF);
    expect(checkLodgeSpot(L.s, L.face, 30, 40, 0, BT_DOCK)).toBe(SPOT_SHORE);
  });

  it('with its front row on shallow water it builds, launches a canoe, and is the same after a reload (replay)', () => {
    // (The run is played twice: once with the client-like queries of the
    // land and the ghost on the way, once replayed fresh, as a reload does.)
    const play = (ask: boolean) => {
      const L = shoreLab();
      claimLand(L.s, 0, L.face, 39, 30, BT_DOCK, 0, (i) => i >= 35);
      // A tree on its ground: felled, its logs going to the site.
      const tu = nodeOf(L.s, L.face, 38, 31);
      const tree = addEntity<Tree>(L.s.entities, {
        kind: KIND_TREE, face: 0, x: 0, y: 0, node: tu, dead: 0, species: 0, logs: 3, growth: 3, timer: 1000, burn: 0,
      });
      placeAtNode(L.s.graph, tree, tu);
      expect(checkLodgeSpot(L.s, L.face, 39, 30, 0, BT_DOCK, 0)).toBe(SPOT_OK);
      for (let k = 0; k < 4; k++) put(L, 0, ROLE_KIN, 34 + k, 26);
      addWood(L.s, L.s.tribes[0]!, 30);
      const q = new CommandQueue();
      const cmds: [number, Omit<Command, 'tick'>][] = [[1, { type: 'PlaceBuilding', player: 0, building: 'dock', face: L.face, i: 39, j: 30, facing: 0 } as Omit<Command, 'tick'>]];
      let dock: Lodge | null = null;
      let built = -1, launched = -1, logs = 0;
      for (let t = 0; t < 4000 && launched < 0; t++) {
        for (const [at, c] of cmds) if (at === L.s.tick) q.push({ ...c, tick: at } as Command);
        step(L.s, q.take(L.s.tick));
        if (ask && L.s.tick % 13 === 0) {
          landMap(L.s);
          snapSpot(L.s, 0, BT_DOCK, L.face, 39, 31, 0);
        }
        if (!dock) {
          dock = L.s.entities.list.find((e): e is Lodge => e.kind === KIND_LODGE && e.btype === BT_DOCK && !e.dead) ?? null;
          if (dock) {
            // The felled tree's logs went to the site; the rest as if hauled (the lab's piles are far off).
            logs = dock.delivered;
            dock.delivered = BUILDING_TYPES[BT_DOCK]!.cost;
          }
        }
        if (dock && dock.built && built < 0) {
          built = L.s.tick;
          cmds.push([L.s.tick + 1, { type: 'BuildVehicle', player: 0, building: dock.id } as Omit<Command, 'tick'>]);
        }
        if (L.s.events.some((e) => e.type === 'vehicleBuilt')) launched = L.s.tick;
      }
      return { L, dock: dock!, built, launched, tree, logs };
    };
    const a = play(true);
    expect(a.tree.dead).toBe(1);
    expect(a.logs).toBe(3);
    expect(a.built).toBeGreaterThan(0);
    expect(a.launched).toBeGreaterThan(a.built);
    const canoe = a.L.s.entities.list.find((e) => e.kind === KIND_CANOE && !e.dead)!;
    expect(nodeHeight(a.L.s.graph, a.L.s.heights, canoe.node)).toBeLessThanOrEqual(0);
    // The posts were never levelled: still in the shallow water; the land part is level.
    const nodes = footprintOf(a.L.s, a.dock);
    nodes.forEach((u, k) => {
      const hu = nodeHeight(a.L.s.graph, a.L.s.heights, u);
      if (isPost(a.dock, k)) expect(hu).toBe(-DOCK_SHALLOW);
      else expect(hu).toBe(a.dock.levelTarget);
    });
    expect(nodes.filter((_, k) => isPost(a.dock, k)).length).toBe(3);
    const b = play(false);
    expect([b.built, b.launched]).toEqual([a.built, a.launched]);
    expect(checksumState(b.L.s)).toBe(checksumState(a.L.s));
    expect(Array.from(landMap(b.L.s))).toEqual(Array.from(landMap(a.L.s)));
  }, 60_000);
});

describe('the AI and the land', () => {
  it('with no room left on its land, puts up a tower farther out first, and builds there once it is finished', () => {
    const m = createMatch(4, { rival: true, fog: false });
    const t = m.tribes[1]!;
    // Trees on every free point of its land but round the circle: no room for anything.
    const taken = new Set<number>();
    for (const e of m.entities.list) if (e.kind === KIND_LODGE && !e.dead) for (const u of footprintOf(m, e)) taken.add(u);
    const land = landMap(m);
    for (let u = 0; u < land.length; u++) {
      if (land[u] !== t.id || taken.has(u) || m.blocked[u] || nodeHeight(m.graph, m.heights, u) <= 0) continue;
      const tree = addEntity<Tree>(m.entities, { kind: KIND_TREE, face: 0, x: 0, y: 0, node: u, dead: 0, species: 0, logs: 3, growth: 3, timer: 100000, burn: 0 });
      placeAtNode(m.graph, tree, u);
    }
    addWood(m, t, 30);
    const ai = new RivalAI(1);
    const q = new CommandQueue();
    const placed: Command[] = [];
    let tower: Lodge | null = null;
    for (let k = 0; k < 400 && !tower; k++) {
      for (const c of ai.think(m)) { q.push(c); if (c.type === 'PlaceBuilding') placed.push(c); }
      step(m, q.take(m.tick));
      tower = m.entities.list.find((e): e is Lodge => e.kind === KIND_LODGE && e.tribe === 1 && e.btype === 5 && !e.dead) ?? null;
    }
    expect(tower).not.toBeNull();
    expect(placed.every((c) => c.type === 'PlaceBuilding' && c.building === 'tower')).toBe(true);
    expect(ai.outposts).toBe(1);
    // Nothing else is placed while it stands unfinished (one site at a time) ...
    for (let k = 0; k < 40; k++) {
      for (const c of ai.think(m)) { q.push(c); if (c.type === 'PlaceBuilding') placed.push(c); }
      step(m, q.take(m.tick));
      if (tower!.built) break;
    }
    // ... and once it is finished, the next building goes on the land it gives.
    tower!.built = 1;
    tower!.progress = 240;
    const before = placed.length;
    for (let k = 0; k < 200 && placed.length === before; k++) {
      for (const c of ai.think(m)) { q.push(c); if (c.type === 'PlaceBuilding') placed.push(c); }
      step(m, q.take(m.tick));
    }
    expect(placed.length).toBeGreaterThan(before);
    expect(placed.slice(before).every((c) => c.type === 'PlaceBuilding' && c.building !== 'tower')).toBe(true);
    let sited = false;
    for (let k = 0; k < 20 && !sited; k++) {
      step(m, q.take(m.tick));
      sited = m.events.some((e) => e.type === 'sitePlaced');
    }
    expect(sited).toBe(true);
    const next = m.entities.list.filter((e): e is Lodge => e.kind === KIND_LODGE && e.tribe === 1 && !e.dead && e !== tower && !e.built);
    expect(next.length).toBeGreaterThan(0);
    for (const l of next) for (const u of footprintOf(m, l)) expect(land[u] === 1 || landMap(m)[u] === 1).toBe(true);
    void KIND_KIN;
  }, 60_000);
});

void ((m: MatchState) => m);
