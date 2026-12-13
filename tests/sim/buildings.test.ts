// Stage 5e: the building table, every type's footprint, door, cost and
// stages, unit training, and determinism with all of it running.
import { describe, expect, it } from 'vitest';
import { createMatch, step, checksumState, TICK_RATE, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { createRng, rngInt } from '../../src/sim/rng';
import { nodeHeight } from '../../src/sim/pathfind';
import { type Graph } from '../../src/sim/graph';
import {
  KIND_KIN, KIND_LODGE, ROLE_EMBER, ROLE_KIN, ROLE_SHADE, ROLE_SPEAR, ROLE_TRUTH, type Kin, type Lodge,
} from '../../src/sim/entities';
import {
  BT_EMBER, BT_HUT, BT_SHADE, BT_SPEAR, BT_TOWER, BT_TRUTH, BUILDING_TYPES, TICKS_PER_SECOND, TRAIN_QUEUE_MAX,
  buildingTypeOf, doorPoint, footprintGrid,
} from '../../src/sim/buildings';
import {
  LINE_MAX, LODGE_BUILD, LODGE_LEVEL, SPOT_OK, checkLodgeSpot, createLodge, footprintOf, waitingForWood,
} from '../../src/sim/lodges';
import { expectedKin } from '../../src/sim/outcome';
import { addWood, takeWoodNear } from '../../src/sim/woodpiles';
import { MAX_HP } from '../../src/sim/spirit';
import { JOB_TRAINLINE, type SimEvent } from '../../src/sim/kin';

const N = 64;
const TYPES = [BT_HUT, BT_SPEAR, BT_EMBER, BT_TRUTH, BT_SHADE, BT_TOWER];
const UNIT_LODGES = [BT_SPEAR, BT_EMBER, BT_TRUTH, BT_SHADE];

function kinOf(s: MatchState): Kin[] {
  return s.entities.list.filter((e): e is Kin => e.kind === KIND_KIN && !e.dead);
}
function lodgesOf(s: MatchState): Lodge[] {
  return s.entities.list.filter((e): e is Lodge => e.kind === KIND_LODGE && !e.dead);
}
function gridLoc(graph: Graph, u: number): { face: number; i: number; j: number } {
  const g = graph.g0[u]!;
  const face = Math.floor(g / (N * N));
  const rem = g - face * N * N;
  const j = Math.floor(rem / N);
  return { face, i: rem - j * N, j };
}
function setWood(s: MatchState, n: number): void {
  const tribe = s.tribes[0]!;
  if (tribe.wood < n) addWood(s, tribe, n - tribe.wood);
  else tribe.woodUsed += takeWoodNear(s, 0, tribe.homeNode, tribe.wood - n);
  expect(tribe.wood).toBe(n);
}
/** The nearest valid spot for a building type and facing, on the home face. */
function spotFor(s: MatchState, btype: number, facing: number, minDist = 6, maxDist = 18): { face: number; i: number; j: number } {
  const home = gridLoc(s.graph, s.tribes[0]!.homeNode);
  for (let d = minDist; d <= maxDist; d++) {
    for (let dj = -d; dj <= d; dj++) {
      for (let di = -d; di <= d; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== d) continue;
        const i = home.i + di, j = home.j + dj;
        if (checkLodgeSpot(s, home.face, i, j, facing, btype) === SPOT_OK) return { face: home.face, i, j };
      }
    }
  }
  throw new Error(`no spot for type ${btype}`);
}
function runFor(s: MatchState, q: CommandQueue, ticks: number, events: SimEvent[], each?: () => void): void {
  for (let t = 0; t < ticks; t++) {
    step(s, q.take(s.tick));
    events.push(...s.events);
    each?.();
  }
}

describe('building table', () => {
  it('has the stage 5e sizes, costs, health and training', () => {
    const row = (k: number) => {
      const t = BUILDING_TYPES[k]!;
      return [t.width, t.depth, t.cost, t.hp, t.trains, t.trainWood, t.trainTicks];
    };
    expect(row(BT_HUT)).toEqual([3, 3, 5, 300, -1, 0, 0]);
    // (Stage 14a: training costs no wood; Shieldbearer and Shade 12 s, Emberthrower and Truthsinger 16 s.)
    expect(row(BT_SPEAR)).toEqual([4, 2, 8, 400, ROLE_SPEAR, 0, 120]);
    expect(row(BT_EMBER)).toEqual([3, 3, 10, 400, ROLE_EMBER, 0, 160]);
    expect(row(BT_TRUTH)).toEqual([3, 3, 10, 400, ROLE_TRUTH, 0, 160]);
    expect(row(BT_SHADE)).toEqual([4, 3, 8, 400, ROLE_SHADE, 0, 120]);
    expect(row(BT_TOWER)).toEqual([2, 2, 4, 250, -1, 0, 0]);
    expect(TRAIN_QUEUE_MAX).toBe(5);
    expect(TICKS_PER_SECOND).toBe(TICK_RATE);
    for (const k of TYPES) expect(buildingTypeOf(BUILDING_TYPES[k]!.name)).toBe(k);
    expect(buildingTypeOf('castle')).toBe(-1);
    expect(buildingTypeOf(3)).toBe(-1);
  });

  it('gives every unit its health', () => {
    expect([ROLE_KIN, ROLE_SPEAR, ROLE_EMBER, ROLE_TRUTH, ROLE_SHADE].map((r) => MAX_HP[r])).toEqual([100, 200, 150, 120, 120]);
    expect(MAX_HP[1]).toBe(300); // the Spiritcaller
  });
});

describe('footprints and doors', () => {
  it('covers width x depth points for every type and facing, with the door one past the middle of the front', () => {
    const s = createMatch(42);
    for (const k of TYPES) {
      const t = BUILDING_TYPES[k]!;
      for (let f = 0; f < 4; f++) {
        const nodes = footprintGrid(s.graph.topo, N, 2, 30, 30, k, f)!;
        expect(nodes.length, `${t.name} facing ${f}`).toBe(t.width * t.depth);
        expect(new Set(nodes).size).toBe(nodes.length);
        // Its extent on the grid: width across the front, depth along the facing.
        const locs = nodes.map((u) => gridLoc(s.graph, u));
        const spanI = Math.max(...locs.map((l) => l.i)) - Math.min(...locs.map((l) => l.i)) + 1;
        const spanJ = Math.max(...locs.map((l) => l.j)) - Math.min(...locs.map((l) => l.j)) + 1;
        expect(f & 1 ? [spanI, spanJ] : [spanJ, spanI]).toEqual([t.width, t.depth]);
        // The door is outside, next to the front row's middle point.
        const [di, dj] = doorPoint(30, 30, k, f);
        expect(locs.some((l) => l.i === di && l.j === dj)).toBe(false);
        const step = [[1, 0], [0, 1], [-1, 0], [0, -1]][f]!;
        expect(locs.some((l) => l.i === di - step[0]! && l.j === dj - step[1]!)).toBe(true);
      }
    }
  });

  it('keeps the hut 3 x 3 round its point, with its door where it was', () => {
    const s = createMatch(42);
    const nodes = footprintGrid(s.graph.topo, N, 2, 30, 30, BT_HUT, 0)!;
    const locs = nodes.map((u) => gridLoc(s.graph, u)).map((l) => `${l.i},${l.j}`).sort();
    const want: string[] = [];
    for (let j = 29; j <= 31; j++) for (let i = 29; i <= 31; i++) want.push(`${i},${j}`);
    expect(locs).toEqual(want.sort());
    expect(doorPoint(30, 30, BT_HUT, 0)).toEqual([32, 30]);
  });

  it('refuses spots off the face edge for every type', () => {
    const s = createMatch(42);
    for (const k of TYPES) expect(footprintGrid(s.graph.topo, N, 2, 0, 0, k, 2)).toBeNull();
  });
});

describe('every building is built', () => {
  for (const k of TYPES) {
    const t = BUILDING_TYPES[k]!;
    it(`${t.name}: costs ${t.cost} wood, is levelled, goes through its stages and blocks its ground`, () => {
      const s = createMatch(42);
      const tribe = s.tribes[0]!;
      setWood(s, 40);
      const facing = 1;
      const spot = spotFor(s, k, facing);
      const q = new CommandQueue();
      q.push({ type: 'PlaceBuilding', tick: s.tick, player: 0, building: t.name, ...spot, facing });
      const events: SimEvent[] = [];
      let site: Lodge | null = null;
      const phases = new Set<number>();
      const usedBefore = tribe.woodUsed;
      runFor(s, q, 5000, events, () => {
        site ??= lodgesOf(s).find((l) => !l.built) ?? null;
        if (site && !site.built) phases.add(site.phase);
      });
      expect(site, t.name).not.toBeNull();
      const l = site! as Lodge;
      expect(l.btype).toBe(k);
      expect(l.facing).toBe(facing);
      expect(l.hp).toBe(t.hp);
      expect(l.built, t.name).toBe(1);
      expect(phases.has(LODGE_LEVEL)).toBe(true);
      expect(phases.has(LODGE_BUILD)).toBe(true);
      expect(l.delivered).toBe(t.cost);
      expect(tribe.woodUsed - usedBefore).toBe(t.cost);
      const fp = footprintOf(s, l);
      expect(fp.length).toBe(t.width * t.depth);
      expect(new Set(fp.map((u) => nodeHeight(s.graph, s.heights, u))).size).toBe(1);
      for (const u of fp) expect(s.blocked[u], `${t.name} node ${u}`).toBe(1);
      expect(s.blocked[l.door]).toBe(0);
      expect(events.some((e) => e.type === 'lodgeDone' && e.lodge === l.id)).toBe(true);
    }, 30000);
  }
});

/** A finished unit lodge of type `k` near home, with `wood` wood in the piles. */
function lodgeWith(k: number, wood: number, seed = 42): { s: MatchState; l: Lodge; q: CommandQueue } {
  const s = createMatch(seed);
  const spot = spotFor(s, k, 0);
  const l = createLodge(s, s.tribes[0]!, spot.face, spot.i, spot.j, true, 0, k);
  setWood(s, wood);
  return { s, l, q: new CommandQueue() };
}

describe('training', () => {
  for (const k of UNIT_LODGES) {
    const t = BUILDING_TYPES[k]!;
    it(`${t.name}: one unit costs a Kin (stage 14a: no wood), takes ${t.trainTicks / TICK_RATE} s and comes out of the door`, () => {
      const { s, l, q } = lodgeWith(k, 20);
      const tribe = s.tribes[0]!;
      const usedBefore = tribe.woodUsed;
      q.push({ type: 'Train', tick: s.tick, player: 0, building: l.id, count: 1 });
      const events: SimEvent[] = [];
      let trainee = -1;
      runFor(s, q, 1500, events, () => { if (l.trainee >= 0) trainee = l.trainee; });
      // (Idle Kin keep gathering, so count the wood spent, not the wood held.)
      expect(tribe.woodUsed - usedBefore).toBe(t.trainWood);
      const start = events.findIndex((e) => e.type === 'trainStart');
      const done = events.find((e) => e.type === 'trained');
      expect(start).toBeGreaterThanOrEqual(0);
      expect(done).toBeDefined();
      const unit = s.entities.byId.get((done as { unit: number }).unit) as Kin;
      expect(unit.role).toBe(t.trains);
      expect(unit.hp).toBe(MAX_HP[t.trains]);
      expect((done as { node: number }).node).toBe(l.door);
      // The Kin who went in is gone: the unit is a new entity in its place.
      expect(trainee).toBeGreaterThanOrEqual(0);
      expect(s.entities.byId.get(trainee)).toBeUndefined();
      expect(unit.id).not.toBe(trainee);
      expect(l.queue).toBe(0);
    }, 30000);
  }

  it('takes exactly the training time between the Kin going in and the unit coming out', () => {
    const { s, l, q } = lodgeWith(BT_EMBER, 20);
    q.push({ type: 'Train', tick: s.tick, player: 0, building: l.id, count: 1 });
    let startAt = -1, doneAt = -1;
    for (let t = 0; t < 1500 && doneAt < 0; t++) {
      step(s, q.take(s.tick));
      for (const e of s.events) {
        if (e.type === 'trainStart') startAt = s.tick;
        if (e.type === 'trained') doneAt = s.tick;
      }
    }
    expect(startAt).toBeGreaterThan(0);
    expect(doneAt - startAt).toBe(BUILDING_TYPES[BT_EMBER]!.trainTicks);
  }, 30000);

  it('stage 14a: a line of 3 Kin with no wood turns into 3 Shieldbearers in 3 x the training time, the wood untouched', () => {
    const { s, l, q } = lodgeWith(BT_SPEAR, 0);
    const tribe = s.tribes[0]!;
    const events: SimEvent[] = [];
    q.push({ type: 'Train', tick: s.tick, player: 0, building: l.id, count: 3 });
    runFor(s, q, 1, events);
    expect(l.line.length).toBe(3);
    const used = tribe.woodUsed;
    const ticks = BUILDING_TYPES[BT_SPEAR]!.trainTicks;
    let firstIn = -1, lastOut = -1, emptied = 0;
    // (The wood gathered meanwhile is taken away again, so the store stays empty.)
    runFor(s, q, 3 * ticks + 600, events, () => {
      for (const e of s.events) {
        if (e.type === 'trainStart' && firstIn < 0) firstIn = s.tick;
        if (e.type === 'trained') lastOut = s.tick;
        if (e.type === 'trainStart') expect(tribe.woodUsed - emptied).toBe(used);
      }
      const before = tribe.woodUsed;
      if (tribe.wood > 0) setWood(s, 0);
      emptied += tribe.woodUsed - before;
      // Nobody waits at the door for wood (no log over its head).
      for (const k of kinOf(s)) expect(waitingForWood(s, k)).toBe(false);
    });
    expect(events.filter((e) => e.type === 'trained').length).toBe(3);
    expect(kinOf(s).filter((e) => e.role === ROLE_SPEAR).length).toBe(3);
    expect(tribe.woodUsed - emptied).toBe(used);
    // One at a time, each going in as the last comes out: 3 x the time, start to end.
    expect(lastOut - firstIn).toBe(3 * ticks);
    expect(l.queue).toBe(0);
    expect(TRAIN_QUEUE_MAX).toBeLessThanOrEqual(LINE_MAX);
  }, 60000);

  it('stage 14a: wrecking the lodge mid-training lets the Kin out of the door, unhurt and still a Kin', () => {
    const { s, l, q } = lodgeWith(BT_SPEAR, 0);
    const tribe = s.tribes[0]!;
    q.push({ type: 'Train', tick: s.tick, player: 0, building: l.id, count: 1 });
    const events: SimEvent[] = [];
    for (let t = 0; t < 1500 && l.trainTimer === 0; t++) runFor(s, q, 1, events);
    expect(l.trainTimer).toBeGreaterThan(0);
    const kinBefore = kinOf(s).filter((e) => e.role === ROLE_KIN).length;
    expect(expectedKin(tribe)).toBe(kinBefore);
    // Burnt down in the next tick (as a raid does it).
    l.hp = 1;
    l.fire = 1;
    l.fireDmg = 100;
    runFor(s, q, 1, events);
    expect(l.wreck).toBeGreaterThan(0);
    const out = s.events.find((e) => e.type === 'trainCancelled') as { unit: number; node: number } | undefined;
    expect(out).toBeDefined();
    const k = s.entities.byId.get(out!.unit) as Kin;
    expect(k.role).toBe(ROLE_KIN);
    expect(k.tribe).toBe(0);
    expect(k.hp).toBe(MAX_HP[ROLE_KIN]);
    expect(out!.node).toBe(l.door);
    expect(s.events.some((e) => e.type === 'death')).toBe(false);
    expect(l.trainTimer).toBe(0);
    runFor(s, q, 100, events);
    expect(events.filter((e) => e.type === 'trained').length).toBe(0);
    expect(k.dead).toBe(0);
    // Counted as a Kin again (the stats agree with what is on the map).
    expect(kinOf(s).filter((e) => e.role === ROLE_KIN).length).toBe(kinBefore + 1);
    expect(expectedKin(tribe)).toBe(kinBefore + 1);
  }, 60000);

  it('ignores Train for huts, towers, sites, other players and bad input', () => {
    const s = createMatch(42);
    setWood(s, 30);
    const hut = lodgesOf(s)[0]!;
    const spot = spotFor(s, BT_TOWER, 0);
    const tower = createLodge(s, s.tribes[0]!, spot.face, spot.i, spot.j, true, 0, BT_TOWER);
    const spot2 = spotFor(s, BT_SPEAR, 0);
    const site = createLodge(s, s.tribes[0]!, spot2.face, spot2.i, spot2.j, false, 0, BT_SPEAR);
    const q = new CommandQueue();
    const bad: Command[] = [
      { type: 'Train', tick: s.tick, player: 0, building: hut.id, count: 1 },
      { type: 'Train', tick: s.tick, player: 0, building: tower.id, count: 1 },
      { type: 'Train', tick: s.tick, player: 0, building: site.id, count: 1 },
      { type: 'Train', tick: s.tick, player: 1, building: site.id, count: 1 },
      { type: 'Train', tick: s.tick, player: 0, building: 99999, count: 1 },
      { type: 'Train', tick: s.tick, player: 0, building: site.id, count: 0 },
      { type: 'Train', tick: s.tick, player: 0, building: 1.5, count: 1 } as Command,
    ];
    for (const c of bad) q.push(c);
    step(s, q.take(s.tick));
    expect(s.tribes[0]!.wood).toBe(30);
    for (const l of [hut, tower, site]) expect(l.queue).toBe(0);
  });

  it('wrecking a lodge mid-training clears its queue and breaks up its line', () => {
    const { s, l, q } = lodgeWith(BT_SHADE, 20);
    q.push({ type: 'Train', tick: s.tick, player: 0, building: l.id, count: 3 });
    const events: SimEvent[] = [];
    runFor(s, q, 1, events);
    const lined = [...l.line];
    expect(lined.length).toBe(3);
    // Until the first is inside.
    for (let t = 0; t < 600 && l.trainTimer === 0; t++) runFor(s, q, 1, events);
    expect(l.trainTimer).toBeGreaterThan(0);
    expect(l.trainee).toBe(lined[0]);
    // Raise the ground under it: it is wrecked.
    const loc = { face: l.face, i: l.gi, j: l.gj };
    for (let k = 0; k < 6; k++) q.push({ type: 'RaiseLand', tick: s.tick + k, player: 0, ...loc, radius: 2 });
    runFor(s, q, 400, events);
    expect(l.dead || l.wreck).toBeTruthy();
    expect(l.queue).toBe(0);
    expect(l.line).toEqual([]);
    for (const id of lined.slice(1)) {
      const t = s.entities.byId.get(id) as Kin | undefined;
      if (t && !t.dead) expect(t.job).not.toBe(JOB_TRAINLINE);
    }
    expect(events.some((e) => e.type === 'trained')).toBe(false);
  }, 30000);
});

function script(s: MatchState, seed: number, ticks: number, place = true): Command[] {
  const r = createRng(seed);
  const cmds: Command[] = [];
  const names = BUILDING_TYPES.map((t) => t.name);
  const home = gridLoc(s.graph, s.tribes[0]!.homeNode);
  // Every type is placed early; Train goes to whatever lodges exist (ids
  // are guessed from the order they are made, as a player's client would
  // send them, and wrong guesses are ignored by the sim).
  // The spots are picked one after another on a scratch copy, so none overlap.
  // (Stage 10: with the same wood piles, as the walkway rule moves the spots about.)
  const scratch = createMatch(s.seed);
  addWood(scratch, scratch.tribes[0]!, s.tribes[0]!.wood - scratch.tribes[0]!.wood);
  let t = 3;
  for (const k of place ? TYPES : []) {
    const spot = spotFor(scratch, k, k & 3, 6, 20);
    createLodge(scratch, scratch.tribes[0]!, spot.face, spot.i, spot.j, false, k & 3, k);
    cmds.push({ type: 'PlaceBuilding', tick: t, player: 0, building: names[k]!, ...spot, facing: k & 3 });
    t += 5;
  }
  const firstId = s.entities.nextId;
  for (; t < ticks; t += 40 + rngInt(r, 120)) {
    const pick = rngInt(r, 4);
    if (pick === 0) {
      cmds.push({ type: 'Train', tick: t, player: 0, building: firstId + rngInt(r, 40), count: 1 + rngInt(r, 3) });
    } else if (pick === 1) {
      const units = kinOf(s).map((k) => k.id).filter(() => rngInt(r, 3) === 0);
      cmds.push({ type: 'MoveUnits', tick: t, player: 0, units, face: home.face, i: home.i + rngInt(r, 15) - 7, j: home.j + rngInt(r, 15) - 7 });
    } else if (pick === 2) {
      // Sculpting stays near the circle, so the buildings (6+ points out) stand.
      cmds.push({ type: rngInt(r, 2) ? 'RaiseLand' : 'LowerLand', tick: t, player: 0, face: home.face, i: home.i + rngInt(r, 7) - 3, j: home.j + rngInt(r, 7) - 3, radius: 1 });
    }
  }
  return cmds;
}

function runScript(seed: number, ticks: number, wood: number): { sums: number[]; state: MatchState } {
  const s = createMatch(seed);
  addWood(s, s.tribes[0]!, wood);
  const cmds = script(s, seed + 1, ticks);
  const q = new CommandQueue();
  for (const c of cmds) q.push({ ...c });
  const sums: number[] = [];
  for (let t = 0; t < ticks; t++) sums.push(step(s, q.take(s.tick)));
  return { sums, state: s };
}

describe('building determinism', () => {
  it('a 5000-tick run with every building type and training replays identically', () => {
    const a = runScript(42, 5000, 60);
    const b = runScript(42, 5000, 60);
    expect(b.sums).toEqual(a.sums);
    expect(checksumState(b.state)).toBe(checksumState(a.state));
    const built = new Set(lodgesOf(a.state).filter((l) => l.built).map((l) => l.btype));
    expect(built.size).toBe(TYPES.length);
    expect(kinOf(a.state).some((k) => k.role !== ROLE_KIN && k.role !== 1)).toBe(true);
  }, 90000);

  // (Stage 14a, npm test under 90 s: 2000 ticks here, 4000 in test:full.)
  const STEP_TICKS = process.env.SPIRIT_FULL ? 4000 : 2000;
  it('two separate sims fed the same commands stay in step, trained units included', () => {
    const s1 = createMatch(9);
    const s2 = createMatch(9);
    addWood(s1, s1.tribes[0]!, 60);
    addWood(s2, s2.tribes[0]!, 60);
    // Two unit lodges, finished, so training starts at once.
    for (const s of [s1, s2]) {
      for (const k of [BT_SPEAR, BT_EMBER]) {
        const spot = spotFor(s, k, 0, 7);
        createLodge(s, s.tribes[0]!, spot.face, spot.i, spot.j, true, 0, k);
      }
    }
    const ids = lodgesOf(s1).filter((l) => l.btype !== BT_HUT).map((l) => l.id);
    // (No new sites here: builders aren't free Kin, and training needs one.)
    const cmds: Command[] = [...script(s1, 10, STEP_TICKS, false)];
    for (const id of ids) cmds.push({ type: 'Train', tick: 2, player: 0, building: id, count: 3 });
    // (Stage 10: the script's moves take Kin out of the lines, and Kin sent
    // somewhere wait there rather than count as free, so some are sent to queue
    // by name now and then.)
    const all = kinOf(s1).filter((k) => k.role === ROLE_KIN).map((k) => k.id);
    for (const tick of [1002, 2002]) {
      ids.forEach((id, n) => cmds.push({ type: 'QueueTrain', tick, player: 0, building: id, units: all.filter((_, k) => k % ids.length === n) }));
    }
    const q1 = new CommandQueue(), q2 = new CommandQueue();
    for (const c of cmds) { q1.push({ ...c }); q2.push({ ...c }); }
    let trained = 0;
    for (let t = 0; t < STEP_TICKS; t++) {
      const x = step(s1, q1.take(s1.tick));
      const y = step(s2, q2.take(s2.tick));
      trained += s1.events.filter((e) => e.type === 'trained').length;
      if (x !== y) throw new Error(`diverged on tick ${t}`);
    }
    expect(trained).toBeGreaterThan(2);
  }, 90000);
});
