// Stage 10: building plots, levelling by jumps, and walkways between buildings.
import { describe, expect, it } from 'vitest';
import { checksumState, createMatch, step } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { planetIndex } from '../../src/sim/planet';
import { nodeHeight } from '../../src/sim/pathfind';
import {
  KIND_KIN, KIND_LODGE, KIND_TREE, ROLE_KIN, addEntity, placeAtNode, type Kin, type Lodge, type Tree,
} from '../../src/sim/entities';
import { BT_CAMPFIRE, BT_HUT, BT_SPEAR, BUILDING_TYPES } from '../../src/sim/buildings';
import {
  LEVEL_JUMP_TICKS, LODGE_BUILD, LODGE_HAUL, LODGE_LEVEL, MAX_BUILDERS, SPOT_OK, SPOT_WALKWAY, checkLodgeSpot,
  footprintOf,
} from '../../src/sim/lodges';
import { JOB_BUILD, KIN_LEVELLING, TASK_LEVEL, type SimEvent } from '../../src/sim/kin';
import { RivalAI } from '../../src/ai/rival';
import { N, building, claimLand, lab, nodeOf, order, put, run, type Lab } from './unitlab';

const hOf = (L: Lab, u: number) => nodeHeight(L.s.graph, L.s.heights, u);

/** Sets the height of grid point (i, j) of the lab face. */
function setH(L: Lab, i: number, j: number, v: number): void {
  L.s.heights[planetIndex(N, L.face, i, j)] = v;
}

function sites(L: Lab): Lodge[] {
  return L.s.entities.list.filter((e): e is Lodge => e.kind === KIND_LODGE && !e.dead && !e.built);
}

/** A bumpy 3 x 3 hut plot at (20, 20) on the lab face, with four Kin of tribe 0 beside it, placed by command. */
function bumpyPlot(seed = 11): { L: Lab; site: Lodge; offs: Map<number, number> } {
  const L = lab(seed);
  const bumps: [number, number, number][] = [[19, 19, 13], [20, 19, 12], [21, 21, 7], [19, 21, 8], [21, 19, 11]];
  for (const [i, j, v] of bumps) setH(L, i, j, v);
  for (let k = 0; k < 4; k++) put(L, 0, ROLE_KIN, 16 + k, 16);
  // (Stage 14a: the tribe's land, from a tower of its own.)
  claimLand(L.s, 0, L.face, 20, 20);
  order(L, 0, { type: 'PlaceBuilding', building: 'lodge', face: L.face, i: 20, j: 20, facing: 0 });
  run(L, 1);
  const site = sites(L)[0]!;
  const offs = new Map<number, number>();
  for (const u of footprintOf(L.s, site)) offs.set(u, hOf(L, u) - site.levelTarget);
  return { L, site, offs };
}

describe('levelling by jumps', () => {
  it('a flat plot needs no jumps: the site goes straight on to hauling', () => {
    const L = lab();
    for (let k = 0; k < 4; k++) put(L, 0, ROLE_KIN, 16 + k, 16);
    claimLand(L.s, 0, L.face, 20, 20);
    order(L, 0, { type: 'PlaceBuilding', building: 'lodge', face: L.face, i: 20, j: 20, facing: 0 });
    run(L, 1);
    const site = sites(L)[0]!;
    expect(site.phase).toBe(LODGE_HAUL);
    // Its ground is solid from the start.
    for (const u of footprintOf(L.s, site)) expect(L.s.blocked[u]).toBe(1);
    run(L, 300);
    expect(L.events.some((e) => e.type === 'levelJump')).toBe(false);
    expect(L.s.entities.list.some((e) => e.kind === KIND_KIN && e.state === KIN_LEVELLING)).toBe(false);
  });

  it('builders jump on the points furthest from level, each landing moving its point one step, until level', () => {
    const { L, site, offs } = bumpyPlot();
    expect(site.phase).toBe(LODGE_LEVEL);
    // While it is levelled the plot is open ground.
    for (const u of footprintOf(L.s, site)) expect(L.s.blocked[u]).toBe(0);
    const total = [...offs.values()].reduce((a, b) => a + Math.abs(b), 0);
    expect(total).toBeGreaterThan(8);
    const maxOff = Math.max(...[...offs.values()].map(Math.abs));
    const feet = new Set(footprintOf(L.s, site));
    let jumps = 0, first = -1, sawJumper = false, most = 0;
    for (let t = 0; t < 3000 && site.phase === LODGE_LEVEL; t++) {
      const before = new Map([...feet].map((u) => [u, hOf(L, u)]));
      step(L.s, L.q.take(L.s.tick));
      const claimed: number[] = [];
      for (const e of L.s.entities.list) {
        if (e.kind !== KIND_KIN || e.job !== JOB_BUILD || e.site !== site.id) continue;
        if (e.state === KIN_LEVELLING) {
          sawJumper = true;
          expect(feet.has(e.jobNode)).toBe(true);
          expect(e.node).toBe(e.jobNode);
          expect(e.timer).toBeGreaterThan(0);
          expect(e.timer).toBeLessThanOrEqual(LEVEL_JUMP_TICKS);
        }
        if ((e.state === KIN_LEVELLING || e.task === TASK_LEVEL) && e.jobNode >= 0) claimed.push(e.jobNode);
      }
      // No two builders on the same point.
      expect(new Set(claimed).size).toBe(claimed.length);
      most = Math.max(most, claimed.length);
      for (const ev of L.s.events) {
        if (ev.type !== 'levelJump') continue;
        expect(ev.lodge).toBe(site.id);
        const k = L.s.entities.byId.get(ev.unit) as Kin;
        expect(k.site).toBe(site.id);
        const was = before.get(ev.node)!, now = hOf(L, ev.node);
        // One step toward the target, never past it.
        expect(Math.abs(was - site.levelTarget) - Math.abs(now - site.levelTarget)).toBe(1);
        if (first < 0) first = ev.node;
        jumps++;
        // The terrain hooks hear of it.
        expect(L.s.lastChanged).toContain(L.s.graph.g0[ev.node]);
      }
      // Building only starts once every point is level.
      if (site.phase === LODGE_LEVEL) expect(site.progress).toBe(0);
    }
    expect(sawJumper).toBe(true);
    expect(most).toBeLessThanOrEqual(MAX_BUILDERS);
    expect(most).toBeGreaterThan(1);
    // The first jump was on a point furthest from level.
    expect(Math.abs(offs.get(first)!)).toBe(maxOff);
    // Exactly one jump per height step to move.
    expect(jumps).toBe(total);
    expect(site.phase).not.toBe(LODGE_LEVEL);
    for (const u of feet) expect(hOf(L, u)).toBe(site.levelTarget);
    // Now solid, and nobody stands on it.
    for (const u of feet) expect(L.s.blocked[u]).toBe(1);
    run(L, 1);
    for (const e of L.s.entities.list) if (e.kind === KIND_KIN && !e.dead) expect(feet.has(e.node) && e.state !== 5).toBe(false);
  });

  it('builds once level: hauling and building follow, the footprint stays level', () => {
    const { L, site } = bumpyPlot();
    // (The wood is already there: the lab is far from the tribe's piles.)
    site.delivered = BUILDING_TYPES[BT_HUT]!.cost;
    const phases: number[] = [];
    run(L, 4000, () => {
      if (phases[phases.length - 1] !== site.phase) phases.push(site.phase);
      return !!site.built;
    });
    expect(site.built).toBe(1);
    expect(phases[0]).toBe(LODGE_LEVEL);
    expect(phases).toContain(LODGE_BUILD);
    expect(new Set(footprintOf(L.s, site).map((u) => hOf(L, u))).size).toBe(1);
  }, 30000);

  it('levelling is the same on two sims', () => {
    const a = bumpyPlot(), b = bumpyPlot();
    for (let t = 0; t < 600; t++) {
      const x = step(a.L.s, a.L.q.take(a.L.s.tick));
      const y = step(b.L.s, b.L.q.take(b.L.s.tick));
      expect(y).toBe(x);
    }
    expect(a.site.phase).not.toBe(LODGE_LEVEL);
  });
});

describe('walkways', () => {
  it('refuses a footprint with no gap to another building, accepts a one-point gap', () => {
    const L = lab();
    building(L, 0, BT_HUT, 20, 20);
    // Hut footprints are 3 x 3 round their point: 3 apart they touch, 4 apart leave one point between.
    // (Its door is at (22, 20): a footprint over it is refused for that first.)
    expect(checkLodgeSpot(L.s, L.face, 20, 23, 0, BT_HUT)).toBe(SPOT_WALKWAY);
    expect(checkLodgeSpot(L.s, L.face, 23, 23, 0, BT_HUT)).toBe(SPOT_WALKWAY);
    expect(checkLodgeSpot(L.s, L.face, 17, 20, 0, BT_HUT)).toBe(SPOT_WALKWAY);
    expect(checkLodgeSpot(L.s, L.face, 20, 24, 0, BT_HUT)).toBe(SPOT_OK);
    expect(checkLodgeSpot(L.s, L.face, 24, 24, 0, BT_HUT)).toBe(SPOT_OK);
    expect(checkLodgeSpot(L.s, L.face, 16, 20, 0, BT_HUT)).toBe(SPOT_OK);
    // Other types and sites too: a War Lodge (4 x 2, its door toward +i) and a Campfire site (2 x 2).
    building(L, 0, BT_SPEAR, 40, 20, 0);
    expect(checkLodgeSpot(L.s, L.face, 38, 20, 0, BT_CAMPFIRE)).toBe(SPOT_WALKWAY);
    expect(checkLodgeSpot(L.s, L.face, 37, 20, 0, BT_CAMPFIRE)).toBe(SPOT_OK);
    order(L, 0, { type: 'PlaceBuilding', building: 'campfire', face: L.face, i: 37, j: 20, facing: 0 });
    run(L, 1);
    expect(sites(L).length).toBe(1);
    expect(checkLodgeSpot(L.s, L.face, 37, 23, 0, BT_HUT)).toBe(SPOT_WALKWAY);
    expect(checkLodgeSpot(L.s, L.face, 37, 24, 0, BT_HUT)).toBe(SPOT_OK);
  });

  it('a tree on the walkway is fine', () => {
    const L = lab();
    building(L, 0, BT_HUT, 20, 20);
    // A tree on the gap point between the two.
    const u = nodeOf(L.s, L.face, 20, 22);
    const tree = addEntity<Tree>(L.s.entities, {
      kind: KIND_TREE, face: 0, x: 0, y: 0, node: u, dead: 0, species: 0, logs: 3, growth: 3, timer: 1000, burn: 0,
    });
    placeAtNode(L.s.graph, tree, u);
    expect(checkLodgeSpot(L.s, L.face, 20, 24, 0, BT_HUT)).toBe(SPOT_OK);
    const t2 = addEntity<Tree>(L.s.entities, {
      kind: KIND_TREE, face: 0, x: 0, y: 0, node: u, dead: 0, species: 0, logs: 3, growth: 3, timer: 1000, burn: 0,
    });
    // (But not under the footprint.)
    placeAtNode(L.s.graph, t2, nodeOf(L.s, L.face, 20, 25));
    expect(checkLodgeSpot(L.s, L.face, 20, 24, 0, BT_HUT)).not.toBe(SPOT_OK);
  });

  it('the command refuses it too', () => {
    const L = lab();
    building(L, 0, BT_HUT, 20, 20);
    // (Stage 14a: on its land, so the walkway is what refuses it.)
    claimLand(L.s, 0, L.face, 23, 20, BT_HUT, 0, (i) => i < 26);
    const before = L.s.entities.list.filter((e) => e.kind === KIND_LODGE).length;
    order(L, 0, { type: 'PlaceBuilding', building: 'lodge', face: L.face, i: 23, j: 20, facing: 0 });
    run(L, 1);
    expect(L.events.some((e) => e.type === 'placeFailed')).toBe(true);
    expect(L.s.entities.list.filter((e) => e.kind === KIND_LODGE).length).toBe(before);
  });

  it('the rival keeps the walkways: every pair of its buildings has a gap', () => {
    const s = createMatch(21, { rival: true });
    const q = new CommandQueue();
    const ais = [new RivalAI(0), new RivalAI(1)];
    const placed: SimEvent[] = [];
    // 15 minutes in test:full; 10 in `npm test` (stage 13: under 90 s).
    const ticks = process.env.SPIRIT_FULL ? 9000 : 6000;
    for (let t = 0; t < ticks; t++) {
      for (const ai of ais) for (const c of ai.think(s)) q.push(c as Command);
      step(s, q.take(s.tick));
      for (const e of s.events) if (e.type === 'sitePlaced') placed.push(e);
    }
    expect(placed.length).toBeGreaterThan(8);
    const lodges = s.entities.list.filter((e): e is Lodge => e.kind === KIND_LODGE && !e.dead);
    const ringOf = (l: Lodge) => new Set(footprintOf(s, l).flatMap((u) => [u, ...neighbours(s, u)]));
    for (const a of lodges) {
      const ring = ringOf(a);
      for (const b of lodges) {
        if (a === b) continue;
        // (The starting huts were placed before the rule; a building placed by command keeps it.)
        if (!placed.some((e) => 'lodge' in e && (e.lodge === a.id || e.lodge === b.id))) continue;
        for (const u of footprintOf(s, b)) expect(ring.has(u), `${BUILDING_TYPES[a.btype]!.name} ${a.id} and ${b.id}`).toBe(false);
      }
    }
    expect(checksumState(s)).toBeTypeOf('number');
  }, 60000);
});

function neighbours(s: { graph: { count: Uint8Array | number[]; nbr: Int32Array | number[] } }, u: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < s.graph.count[u]!; k++) out.push(s.graph.nbr[u * 8 + k]!);
  return out;
}
