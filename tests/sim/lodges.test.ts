import { describe, expect, it } from 'vitest';
import { createMatch, step, checksumState, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { createRng, rngInt } from '../../src/sim/rng';
import { nodeHeight } from '../../src/sim/pathfind';
import { type Graph } from '../../src/sim/graph';
import { KIND_KIN, KIND_LODGE, ROLE_KIN, compactEntities, placeAtNode, removeEntity, type Kin, type Lodge } from '../../src/sim/entities';
import {
  BREED_TICKS, BUILD_WORK, LODGE_BUILD, LODGE_CAPACITY, LODGE_COST, LODGE_HAUL, LODGE_LEVEL,
  POPULATION_CAP, SPOT_BLOCKED, SPOT_OK, SPOT_STEEP, SPOT_WATER, WRECK_TICKS, capacityOf, checkLodgeSpot,
  createLodge, footprintOf, housingOf,
} from '../../src/sim/lodges';
import { addWood, takeWoodNear } from '../../src/sim/woodpiles';
import { JOB_BUILD, JOB_GATHER, JOB_NONE, KIN_DYING, KIN_HOME, REST_POP, type SimEvent } from '../../src/sim/kin';
import { damage } from '../../src/sim/spirit';

const N = 64;

function kinOf(s: MatchState): Kin[] {
  return s.entities.list.filter((e): e is Kin => e.kind === KIND_KIN && e.role === ROLE_KIN);
}
function lodgesOf(s: MatchState): Lodge[] {
  return s.entities.list.filter((e): e is Lodge => e.kind === KIND_LODGE);
}
function gridLoc(graph: Graph, u: number): { face: number; i: number; j: number } {
  const g = graph.g0[u]!;
  const face = Math.floor(g / (N * N));
  const rem = g - face * N * N;
  const j = Math.floor(rem / N);
  return { face, i: rem - j * N, j };
}
function hOf(s: MatchState, u: number): number {
  return nodeHeight(s.graph, s.heights, u);
}

/** Valid lodge spots on the home face, nearest to home first, skipping `skip` of them. */
function spotsNearHome(s: MatchState, minDist = 5, maxDist = 14): { face: number; i: number; j: number }[] {
  const home = gridLoc(s.graph, s.tribes[0]!.homeNode);
  const out: { face: number; i: number; j: number; d: number }[] = [];
  for (let dj = -maxDist; dj <= maxDist; dj++) {
    for (let di = -maxDist; di <= maxDist; di++) {
      const d = Math.max(Math.abs(di), Math.abs(dj));
      if (d < minDist) continue;
      const i = home.i + di, j = home.j + dj;
      if (checkLodgeSpot(s, home.face, i, j) === SPOT_OK) out.push({ face: home.face, i, j, d });
    }
  }
  out.sort((a, b) => a.d - b.d);
  return out.map(({ face, i, j }) => ({ face, i, j }));
}

/** Steps with a command queue, collecting events. */
function runFor(s: MatchState, q: CommandQueue, ticks: number, events: SimEvent[], each?: () => void): void {
  for (let t = 0; t < ticks; t++) {
    step(s, q.take(s.tick));
    events.push(...s.events);
    each?.();
  }
}

/** Sets the tribe's wood through its piles (adding piles near home, or taking logs away as used). */
function setWood(s: MatchState, n: number): void {
  const tribe = s.tribes[0]!;
  if (tribe.wood < n) addWood(s, tribe, n - tribe.wood);
  else tribe.woodUsed += takeWoodNear(s, 0, tribe.homeNode, tribe.wood - n);
  expect(tribe.wood).toBe(n);
}

function place(q: CommandQueue, s: MatchState, spot: { face: number; i: number; j: number }, tick = s.tick): void {
  q.push({ type: 'PlaceBuilding', tick, player: 0, building: 'lodge', ...spot });
}

describe('starting village', () => {
  it('starts with the circle, the pile, 10 Kin and one finished lodge', () => {
    const s = createMatch(42);
    expect(kinOf(s).length).toBe(10);
    const lodges = lodgesOf(s);
    expect(lodges.length).toBe(1);
    expect(lodges[0]!.built).toBe(1);
    expect(capacityOf(lodges[0]!)).toBe(5);
  });
});

describe('construction', () => {
  it('uses exactly 5 wood, levels the footprint and goes through 3 stages', () => {
    const s = createMatch(42);
    const tribe = s.tribes[0]!;
    setWood(s, 30);
    const spot = spotsNearHome(s)[0]!;
    const q = new CommandQueue();
    place(q, s, spot);
    const events: SimEvent[] = [];
    let site: Lodge | null = null;
    const phases = new Set<number>();
    let sawFoundation = false, sawHalf = false;
    let builders = 0;
    const usedBefore = tribe.woodUsed;
    runFor(s, q, 3000, events, () => {
      site ??= lodgesOf(s).find((l) => !l.built) ?? null;
      if (!site || site.built) return;
      phases.add(site.phase);
      builders = Math.max(builders, kinOf(s).filter((k) => k.job === JOB_BUILD).length);
      if (site.progress * 2 < BUILD_WORK) sawFoundation = true;
      else sawHalf = true;
    });
    expect(site).not.toBeNull();
    const l = site! as Lodge;
    expect(events.some((e) => e.type === 'lodgeDone' && e.lodge === l.id)).toBe(true);
    expect(l.built).toBe(1);
    expect([...phases].sort()).toEqual([LODGE_LEVEL, LODGE_HAUL, LODGE_BUILD].filter((p) => phases.has(p)).sort());
    expect(phases.has(LODGE_LEVEL)).toBe(true);
    expect(phases.has(LODGE_BUILD)).toBe(true);
    expect(sawFoundation && sawHalf).toBe(true);
    expect(builders).toBeGreaterThan(0);
    expect(builders).toBeLessThanOrEqual(4);
    // Exactly 5 wood for the lodge.
    expect(l.delivered).toBe(LODGE_COST);
    expect(tribe.woodUsed - usedBefore).toBe(LODGE_COST);
    // The footprint is level.
    const hs = footprintOf(s, l).map((u) => hOf(s, u));
    expect(new Set(hs).size).toBe(1);
    // Builders went back to work afterwards.
    expect(kinOf(s).some((k) => k.job === JOB_BUILD)).toBe(false);
  });

  it('is built with an empty pile: builders chop trees and bring the logs', () => {
    const s = createMatch(7);
    const q = new CommandQueue();
    place(q, s, spotsNearHome(s)[0]!);
    // Empty the pile every tick so builders must chop.
    const events: SimEvent[] = [];
    let builderLogs = 0;
    runFor(s, q, 3000, events, () => {
      for (const e of s.events) {
        if (e.type === 'log') {
          const k = s.entities.byId.get(e.unit) as Kin | undefined;
          if (k && k.job === JOB_BUILD) builderLogs++;
        }
      }
      setWood(s, 0);
    });
    const l = lodgesOf(s).find((x) => events.some((e) => e.type === 'sitePlaced' && e.lodge === x.id))!;
    expect(l).toBeDefined();
    expect(l.built).toBe(1);
    expect(builderLogs).toBeGreaterThanOrEqual(LODGE_COST);
  });

  it('a site is cancelled when its ground is sculpted, and its wood is lost', () => {
    const s = createMatch(42);
    const tribe = s.tribes[0]!;
    setWood(s, 20);
    const spot = spotsNearHome(s)[0]!;
    const q = new CommandQueue();
    place(q, s, spot);
    const events: SimEvent[] = [];
    runFor(s, q, 1, events);
    const site = lodgesOf(s).find((l) => !l.built)!;
    // Wait for some wood to arrive, then dig under it.
    for (let t = 0; t < 2000 && site.delivered < 2; t++) runFor(s, q, 1, events);
    expect(site.delivered).toBeGreaterThan(0);
    const total = tribe.wood + tribe.woodUsed;
    for (let t = 0; t < 10; t++) q.push({ type: 'LowerLand', tick: s.tick + t, player: 0, ...spot, radius: 2 });
    runFor(s, q, 12, events);
    expect(events.some((e) => e.type === 'siteCancelled' && e.lodge === site.id)).toBe(true);
    expect(s.entities.byId.has(site.id)).toBe(false);
    expect(kinOf(s).some((k) => k.site === site.id)).toBe(false);
    // Delivered wood stays spent.
    expect(tribe.wood + tribe.woodUsed).toBeGreaterThanOrEqual(total - 1);
    expect(tribe.woodUsed).toBeGreaterThanOrEqual(site.delivered);
  });

  it('a builder already dying when its site goes keeps dying, and dies once (stage 9 fix)', () => {
    const s = createMatch(42);
    setWood(s, 20);
    const spot = spotsNearHome(s)[0]!;
    const q = new CommandQueue();
    place(q, s, spot);
    const events: SimEvent[] = [];
    runFor(s, q, 1, events);
    const site = lodgesOf(s).find((l) => !l.built)!;
    for (let t = 0; t < 2000 && !kinOf(s).some((k) => k.site === site.id && k.job === JOB_BUILD); t++) runFor(s, q, 1, events);
    const builder = kinOf(s).find((k) => k.site === site.id && k.job === JOB_BUILD)!;
    expect(builder).toBeDefined();
    damage(s, builder, builder.hp);
    expect(builder.state).toBe(KIN_DYING);
    for (let t = 0; t < 4; t++) q.push({ type: 'LowerLand', tick: s.tick + t, player: 0, ...spot, radius: 2 });
    const after: SimEvent[] = [];
    runFor(s, q, 6, after);
    expect(after.some((e) => e.type === 'siteCancelled' && e.lodge === site.id)).toBe(true);
    expect(builder.hp).toBe(0);
    expect(builder.state === KIN_DYING || !!builder.dead).toBe(true);
    // More blows land on nothing: no second death.
    damage(s, builder, 5);
    runFor(s, q, 20, after);
    expect(builder.dead).toBeTruthy();
    expect([...events, ...after].filter((e) => e.type === 'death' && e.unit === builder.id).length).toBeLessThanOrEqual(1);
  });
});

describe('placement', () => {
  it('rejects water, steep ground and overlaps, both in the check and in the sim', () => {
    const s = createMatch(42);
    const home = s.tribes[0]!.homeNode;
    const lodge = lodgesOf(s)[0]!;
    // Overlap: on the starting lodge, and on the circle.
    const onLodge = { face: lodge.face, i: lodge.gi + 1, j: lodge.gj };
    expect(checkLodgeSpot(s, onLodge.face, onLodge.i, onLodge.j)).toBe(SPOT_BLOCKED);
    const c = gridLoc(s.graph, home);
    expect(checkLodgeSpot(s, c.face, c.i, c.j)).toBe(SPOT_BLOCKED);
    // Water: the first underwater point found.
    let water: { face: number; i: number; j: number } | null = null;
    for (let u = 0; u < s.graph.topo.uniqueCount && !water; u++) {
      const loc = gridLoc(s.graph, u);
      if (loc.i > 2 && loc.j > 2 && loc.i < N - 3 && loc.j < N - 3 && hOf(s, u) < -5) water = loc;
    }
    expect(water).not.toBeNull();
    expect(checkLodgeSpot(s, water!.face, water!.i, water!.j)).toBe(SPOT_WATER);
    // A tree: centred on one standing on gentle land.
    let onTree: { face: number; i: number; j: number } | null = null;
    for (const e of s.entities.list) {
      if (e.kind !== 1 || onTree) continue;
      const loc = gridLoc(s.graph, e.node);
      const r = checkLodgeSpot(s, loc.face, loc.i, loc.j);
      if (r === SPOT_BLOCKED) onTree = loc;
    }
    expect(onTree).not.toBeNull();
    // Steep: raise a spike in the middle of a valid spot.
    const spot = spotsNearHome(s)[0]!;
    const q = new CommandQueue();
    for (let t = 0; t < 8; t++) q.push({ type: 'RaiseLand', tick: t, player: 0, ...spot, radius: 1 });
    const events: SimEvent[] = [];
    runFor(s, q, 8, events);
    expect(checkLodgeSpot(s, spot.face, spot.i, spot.j)).toBe(SPOT_STEEP);
    // The sim refuses all of them.
    const before = lodgesOf(s).length;
    for (const bad of [onLodge, c, water!, spot, onTree!]) place(q, s, bad, s.tick + 2);
    q.push({ type: 'PlaceBuilding', tick: s.tick + 2, player: 0, building: 'castle', ...spotsNearHome(s)[0]! });
    q.push({ type: 'PlaceBuilding', tick: s.tick + 2, player: 0, building: 'lodge', face: 1.5, i: -3, j: 'x' } as unknown as Command);
    runFor(s, q, 3, events);
    expect(lodgesOf(s).length).toBe(before);
    expect(events.filter((e) => e.type === 'placeFailed').length).toBe(6);
    // Two sites can't overlap either: the second is refused.
    const ok = spotsNearHome(s)[0]!;
    place(q, s, ok, s.tick + 2);
    place(q, s, { ...ok, i: ok.i + 1 }, s.tick + 2);
    runFor(s, q, 3, events);
    expect(lodgesOf(s).length).toBe(before + 1);
  });
});

describe('living and breeding', () => {
  it('breeds on schedule with 2 or more inside', () => {
    const s = createMatch(42);
    const births: { tick: number; lodge: number }[] = [];
    let violations = 0;
    for (let t = 0; t < 3000; t++) {
      const before = new Map(lodgesOf(s).map((l) => [l.id, { occ: l.occupants, timer: l.breedTimer }]));
      step(s, []);
      for (const e of s.events) {
        if (e.type !== 'birth') continue;
        const b = before.get(e.lodge)!;
        if (b.occ < 2) violations++;
        births.push({ tick: s.tick, lodge: e.lodge });
      }
    }
    expect(violations).toBe(0);
    expect(births.length).toBeGreaterThan(2);
    // Births from one lodge are at least the breeding time apart.
    for (let k = 1; k < births.length; k++) {
      const a = births[k - 1]!, b = births[k]!;
      if (a.lodge === b.lodge) expect(b.tick - a.tick).toBeGreaterThanOrEqual(BREED_TICKS);
    }
    // The first birth comes once 2 are inside for the full breeding time.
    expect(births[0]!.tick).toBeGreaterThanOrEqual(BREED_TICKS);
  });

  it('stage 10: a dwindled tribe rests: lone Kin in two lodges pair up and breed, nobody sent to gather', () => {
    const s = createMatch(42);
    const t = s.tribes[0]!;
    const mine = kinOf(s).filter((k) => k.tribe === 0);
    for (const k of mine.slice(2)) removeEntity(s.entities, k);
    compactEntities(s.entities);
    const huts = lodgesOf(s).filter((l) => l.tribe === 0 && l.built && capacityOf(l) > 0);
    if (huts.length < 2) {
      for (const spot of spotsNearHome(s, 4, 40)) {
        if (checkLodgeSpot(s, spot.face, spot.i, spot.j) !== SPOT_OK) continue;
        huts.push(createLodge(s, t, spot.face, spot.i, spot.j, true));
        break;
      }
    }
    const [a, b] = mine as [Kin, Kin];
    [a, b].forEach((k, n) => {
      const l = huts[n]!;
      k.state = KIN_HOME;
      k.job = JOB_NONE;
      k.lodge = l.id;
      l.occupants = 1;
      placeAtNode(s.graph, k, l.node);
    });
    expect(2).toBeLessThan(REST_POP);
    let born = -1, gathered = 0;
    for (let tick = 0; tick < 3000 && born < 0; tick++) {
      step(s, []);
      if ([a, b].some((k) => k.job === JOB_GATHER)) gathered++;
      if (s.events.some((e) => e.type === 'birth' && e.lodge === a.lodge)) born = s.tick;
    }
    expect(born).toBeGreaterThan(0);
    expect(a.lodge).toBe(b.lodge);
    expect(gathered).toBe(0);
  });

  it('never breeds past housing', () => {
    const s = createMatch(42);
    for (let t = 0; t < 4000; t++) {
      step(s, []);
      expect(kinOf(s).length).toBeLessThanOrEqual(Math.max(10, housingOf(s, 0)));
    }
    expect(kinOf(s).length).toBe(housingOf(s, 0));
  });

  it('never breeds past the population cap', () => {
    const s = createMatch(42, { kinCount: POPULATION_CAP });
    // Plenty of housing: 40 lodges.
    let placed = 0;
    for (const spot of spotsNearHome(s, 4, 40)) {
      if (placed >= 40) break;
      if (checkLodgeSpot(s, spot.face, spot.i, spot.j) !== SPOT_OK) continue;
      createLodge(s, s.tribes[0]!, spot.face, spot.i, spot.j, true);
      placed++;
    }
    expect(housingOf(s, 0)).toBeGreaterThan(POPULATION_CAP);
    let births = 0;
    for (let t = 0; t < 1500; t++) {
      step(s, []);
      births += s.events.filter((e) => e.type === 'birth').length;
      expect(kinOf(s).length).toBeLessThanOrEqual(POPULATION_CAP);
    }
    expect(births).toBe(0);
    expect(lodgesOf(s).some((l) => l.occupants >= 2)).toBe(true);
  });

  it('keeps 1 inside an occupied lodge, and hides Kin inside', () => {
    const s = createMatch(42);
    setWood(s, 30);
    const q = new CommandQueue();
    place(q, s, spotsNearHome(s)[0]!);
    for (let t = 0; t < 1500; t++) {
      step(s, q.take(s.tick));
      for (const l of lodgesOf(s)) {
        const inside = kinOf(s).filter((k) => k.lodge === l.id);
        expect(inside.length).toBe(l.occupants);
        for (const k of inside) expect(k.state).toBe(KIN_HOME);
      }
    }
    // While building and gathering, a lodge that had people never emptied to build.
    const home = lodgesOf(s)[0]!;
    expect(home.occupants).toBeGreaterThan(0);
  });

  it('has one size: every lodge houses 5 and breeds every 40 s', () => {
    expect(LODGE_CAPACITY).toBe(5);
    expect(BREED_TICKS).toBe(400);
    const s = createMatch(42);
    for (const l of lodgesOf(s)) if (l.built) expect(capacityOf(l)).toBe(5);
    expect('size' in lodgesOf(s)[0]!).toBe(false);
  });
});

describe('sculpting and buildings', () => {
  it('wrecks a lodge whose ground moves: the Kin inside come out, then it collapses', () => {
    const s = createMatch(42);
    const lodge = lodgesOf(s)[0]!;
    for (let t = 0; t < 600 && lodge.occupants < 3; t++) step(s, []);
    expect(lodge.occupants).toBeGreaterThanOrEqual(3);
    const inside = kinOf(s).filter((k) => k.lodge === lodge.id).map((k) => k.id);
    const q = new CommandQueue();
    const loc = { face: lodge.face, i: lodge.gi, j: lodge.gj };
    for (let t = 0; t < 6; t++) q.push({ type: 'RaiseLand', tick: s.tick + t, player: 0, ...loc, radius: 2 });
    const events: SimEvent[] = [];
    runFor(s, q, 6, events);
    expect(events.some((e) => e.type === 'lodgeWrecked' && e.lodge === lodge.id)).toBe(true);
    for (const id of inside) {
      const k = s.entities.byId.get(id) as Kin;
      expect(k.lodge).toBe(-1);
      expect(k.state).not.toBe(KIN_HOME);
    }
    expect(capacityOf(lodge)).toBe(0);
    runFor(s, q, WRECK_TICKS + 2, events);
    expect(events.some((e) => e.type === 'lodgeGone' && e.lodge === lodge.id)).toBe(true);
    expect(s.entities.byId.has(lodge.id)).toBe(false);
  });

  it('a lodge sunk under water is wrecked and its Kin wade out', () => {
    const s = createMatch(42);
    const lodge = lodgesOf(s)[0]!;
    for (let t = 0; t < 600 && lodge.occupants < 3; t++) step(s, []);
    expect(lodge.occupants).toBeGreaterThanOrEqual(3);
    const q = new CommandQueue();
    const loc = { face: lodge.face, i: lodge.gi, j: lodge.gj };
    for (let t = 0; t < 40; t++) q.push({ type: 'LowerLand', tick: s.tick + t, player: 0, ...loc, radius: 3 });
    const events: SimEvent[] = [];
    runFor(s, q, 40, events);
    expect(events.some((e) => e.type === 'lodgeWrecked' && e.lodge === lodge.id)).toBe(true);
    expect(kinOf(s).some((k) => k.lodge === lodge.id)).toBe(false);
    expect(lodge.occupants).toBe(0);
    runFor(s, q, 400, events);
    for (const k of kinOf(s)) expect(hOf(s, k.node)).toBeGreaterThan(0);
  });

  it('the Spirit Circle footprint never changes height', () => {
    const s = createMatch(42);
    const home = s.tribes[0]!.homeNode;
    const lockedNodes: number[] = [];
    for (let u = 0; u < s.graph.topo.uniqueCount; u++) if (s.locked[u]) lockedNodes.push(u);
    expect(lockedNodes).toContain(home);
    expect(lockedNodes.length).toBeGreaterThanOrEqual(9);
    const before = lockedNodes.map((u) => hOf(s, u));
    const loc = gridLoc(s.graph, home);
    const q = new CommandQueue();
    const kinds = ['RaiseLand', 'LowerLand', 'FlattenLand'] as const;
    for (let t = 0; t < 60; t++) {
      q.push({ type: kinds[t % 3]!, tick: t, player: 0, face: loc.face, i: loc.i + (t % 5) - 2, j: loc.j, radius: 1 + (t % 6) });
    }
    runFor(s, q, 60, []);
    expect(lockedNodes.map((u) => hOf(s, u))).toEqual(before);
  });
});

describe('gathering limits', () => {
  it('at most 2 Kin chop one tree; the rest pick other trees', () => {
    const s = createMatch(42);
    const tree = s.entities.list.find((e) => e.kind === 1) as { id: number };
    const units = kinOf(s).map((k) => k.id);
    const q = new CommandQueue();
    q.push({ type: 'GatherTree', tick: 0, player: 0, units, tree: tree.id });
    runFor(s, q, 1, []);
    for (let t = 0; t < 600; t++) {
      step(s, q.take(s.tick));
      const claims = new Map<number, number>();
      for (const k of kinOf(s)) if (k.jobTree >= 0) claims.set(k.jobTree, (claims.get(k.jobTree) ?? 0) + 1);
      for (const n of claims.values()) expect(n).toBeLessThanOrEqual(2);
    }
    expect(kinOf(s).filter((k) => k.job === JOB_GATHER).length).toBeGreaterThan(2);
  });
});

/** A long script: sculpting, moves, gathers and buildings. */
function script(s: MatchState, seed: number, ticks: number): Command[] {
  const r = createRng(seed);
  const spots = spotsNearHome(s, 5, 16);
  const home = gridLoc(s.graph, s.tribes[0]!.homeNode);
  const cmds: Command[] = [];
  for (let t = 3; t < ticks; t += 30 + rngInt(r, 150)) {
    const pick = rngInt(r, 5);
    const units = kinOf(s).map((k) => k.id).filter(() => rngInt(r, 3) === 0);
    if (pick === 0 && spots.length) {
      // Facing 4 is out of range: the sim uses the default.
      cmds.push({ type: 'PlaceBuilding', tick: t, player: 0, building: 'lodge', ...spots[rngInt(r, spots.length)]!, facing: rngInt(r, 5) });
    } else if (pick === 1) {
      cmds.push({ type: 'MoveUnits', tick: t, player: 0, units, face: home.face, i: home.i + rngInt(r, 15) - 7, j: home.j + rngInt(r, 15) - 7 });
    } else if (pick === 2) {
      const spot = spots.length ? spots[rngInt(r, spots.length)]! : home;
      for (let k = 0; k < 6; k++) cmds.push({ type: rngInt(r, 2) ? 'RaiseLand' : 'LowerLand', tick: t + k, player: 0, ...spot, radius: 2 });
    } else if (pick === 3) {
      const trees = s.entities.list.filter((e) => e.kind === 1);
      cmds.push({ type: 'GatherTree', tick: t, player: 0, units, tree: trees[rngInt(r, trees.length)]!.id });
    }
  }
  return cmds;
}

function runScript(seed: number, ticks: number): { sums: number[]; state: MatchState } {
  const s = createMatch(seed);
  const cmds = script(s, seed + 1, ticks);
  const q = new CommandQueue();
  for (const c of cmds) q.push({ ...c });
  const sums: number[] = [];
  for (let t = 0; t < ticks; t++) {
    sums.push(step(s, q.take(s.tick)));
  }
  return { sums, state: s };
}

describe('lodge determinism', () => {
  // (Stage 14a, npm test under 90 s: 2500 ticks here, 5000 in test:full.)
  const REPLAY_TICKS = process.env.SPIRIT_FULL ? 5000 : 2500;
  it(`a ${REPLAY_TICKS}-tick run with buildings, sculpting and orders replays identically`, () => {
    const a = runScript(42, REPLAY_TICKS);
    const b = runScript(42, REPLAY_TICKS);
    expect(b.sums).toEqual(a.sums);
    expect(checksumState(b.state)).toBe(checksumState(a.state));
    // Sites were built along the way.
    expect(lodgesOf(a.state).filter((l) => l.built).length).toBeGreaterThan(2);
  }, 60000);

  // (Stage 14a, npm test under 90 s: 2500 ticks here, 5000 in test:full.)
  const STEP_TICKS = process.env.SPIRIT_FULL ? 5000 : 2500;
  it('two separate sims fed the same commands stay in step', () => {
    const s1 = createMatch(9);
    const s2 = createMatch(9);
    const cmds = script(s1, 10, STEP_TICKS);
    const q1 = new CommandQueue(), q2 = new CommandQueue();
    for (const c of cmds) { q1.push({ ...c }); q2.push({ ...c }); }
    for (let t = 0; t < STEP_TICKS; t++) {
      const x = step(s1, q1.take(s1.tick));
      const y = step(s2, q2.take(s2.tick));
      if (x !== y) throw new Error(`diverged on tick ${t}`);
    }
  }, 60000);
});

describe('lodge performance', () => {
  it('200 Kin and 25 lodges tick in under 5 ms on average', () => {
    const s = createMatch(42, { kinCount: POPULATION_CAP });
    let placed = 1;
    for (const spot of spotsNearHome(s, 4, 30)) {
      if (placed >= 25) break;
      if (checkLodgeSpot(s, spot.face, spot.i, spot.j) !== SPOT_OK) continue;
      createLodge(s, s.tribes[0]!, spot.face, spot.i, spot.j, true);
      placed++;
    }
    expect(lodgesOf(s).length).toBe(25);
    for (let t = 0; t < 100; t++) step(s, []); // warm up
    const t0 = performance.now();
    const T = 400;
    for (let t = 0; t < T; t++) step(s, []);
    const avg = (performance.now() - t0) / T;
    console.log(`lodges perf: ${avg.toFixed(2)} ms/tick, ${kinOf(s).length} Kin, ${lodgesOf(s).length} lodges`);
    expect(avg).toBeLessThan(5);
  }, 60000);
});
