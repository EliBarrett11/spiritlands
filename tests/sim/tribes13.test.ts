// Stage 13: one to four tribes in the sim (MatchOptions.tribes): building in
// step, homes, even forests and Wanderers, turn order, colours in the
// checksum, fog with four tribes and the free-for-all result.
import { describe, expect, it } from 'vitest';
import {
  type MatchState, CHECKSUM_SECTIONS, checksumSections, checksumState, combineSections, createMatch, dumpState, step,
} from '../../src/sim/state';
import { type Command, CommandQueue, orderCommands } from '../../src/sim/commands';
import { findHomePair, findHomes, homeCandidates } from '../../src/sim/kin';
import { createRng, rngNextU32 } from '../../src/sim/rng';
import { generatePlanet, PLANET_N } from '../../src/sim/planet';
import { getGraph } from '../../src/sim/graph';
import { chord2 } from '../../src/sim/topology';
import { stepsChord2 } from '../../src/sim/kin';
import {
  KIND_KIN, KIND_LODGE, KIND_TREE, ROLE_CALLER, ROLE_KIN, ROLE_WANDERER, compactEntities, nodeCoords, nodeFace, removeEntity,
} from '../../src/sim/entities';
import { FOREST_FAIR_STEPS } from '../../src/sim/trees';
import { DIFFICULTIES, DIFF_EASY, DIFF_HARD, DIFF_NORMAL } from '../../src/sim/difficulty';
import { COLOUR_BLUE, COLOUR_GREEN, COLOUR_RED, COLOUR_YELLOW, matchTribes, type TribeOption } from '../../src/sim/tribes';
import * as protocol from '../../src/net/protocol';
import { FOG_UNEXPLORED, FOG_VISIBLE } from '../../src/sim/fog';
import { isEnemyOf } from '../../src/sim/combat';
import { RESULT_DRAW, RESULT_NONE } from '../../src/sim/outcome';

const humans = (n: number): TribeOption[] => Array.from({ length: n }, (_, k) => ({ colour: k, ai: null }));

/** Terrain as createMatch generates it for `seed` (before the villages flatten their ground). */
function planetOf(seed: number) {
  const rng = createRng(seed);
  return generatePlanet(rngNextU32(rng) | 0, PLANET_N);
}

/** A few orders from every tribe each 25 ticks: walk, chop, build, pray. The same on any sim in the same state. */
function scripted(m: MatchState): Command[] {
  const out: Command[] = [];
  if (m.tick % 25 !== 3) return out;
  for (const t of m.tribes) {
    const kin = m.entities.list.filter((e) => e.kind === KIND_KIN && e.tribe === t.id && e.role === ROLE_KIN && !e.dead);
    if (kin.length === 0) continue;
    const ids = kin.map((k) => k.id);
    const face = nodeFace(m.graph, t.homeNode);
    const [x, y] = nodeCoords(m.graph, t.homeNode, face);
    const i = Math.max(1, Math.min(m.graph.n - 2, (x >> 16) + (Math.floor(m.tick / 25) % 5) - 2));
    const j = Math.max(1, Math.min(m.graph.n - 2, (y >> 16) + 3));
    const step4 = Math.floor(m.tick / 25) % 4;
    if (step4 === 0) out.push({ type: 'MoveUnits', units: ids.slice(0, 3), face, i, j, tick: m.tick, player: t.player });
    if (step4 === 1) {
      const tree = m.entities.list.find((e) => e.kind === KIND_TREE && !e.dead && chord2(m.graph.topo, e.node, t.homeNode) < stepsChord2(m.graph, 150));
      if (tree) out.push({ type: 'GatherTree', units: ids.slice(0, 4), tree: tree.id, tick: m.tick, player: t.player });
    }
    if (step4 === 2) out.push({ type: 'PlaceBuilding', building: 'lodge', face, i, j: Math.min(m.graph.n - 2, j + 3), tick: m.tick, player: t.player });
    if (step4 === 3) out.push({ type: 'Pray', units: ids.slice(-2), tick: m.tick, player: t.player });
  }
  return out;
}

describe('match options: tribes', () => {
  it('the rival shorthand is the old two tribes: red player, blue rival at the difficulty', () => {
    expect(matchTribes(undefined, false, DIFF_NORMAL)).toEqual([{ colour: COLOUR_RED, ai: -1 }]);
    expect(matchTribes(undefined, true, DIFF_HARD)).toEqual([{ colour: COLOUR_RED, ai: -1 }, { colour: COLOUR_BLUE, ai: DIFF_HARD }]);
    const m = createMatch(5, { rival: true, difficulty: DIFF_HARD, planetN: 16, wanderers: 0 });
    expect(m.tribes.map((t) => [t.colour, t.ai, t.trainPercent])).toEqual([
      [COLOUR_RED, -1, 100], [COLOUR_BLUE, DIFF_HARD, DIFFICULTIES[DIFF_HARD]!.trainPercent],
    ]);
    expect(m.difficulty).toBe(DIFF_HARD);
  });

  it('mends bad options: first four only, repeated or bad colours take the first free one, bad AI levels are Normal', () => {
    expect(matchTribes([
      { colour: COLOUR_RED, ai: null }, { colour: COLOUR_RED, ai: 7 }, { colour: 9, ai: DIFF_EASY },
      { colour: COLOUR_GREEN, ai: 1.5 }, { colour: COLOUR_YELLOW, ai: null },
    ], false, DIFF_NORMAL)).toEqual([
      { colour: COLOUR_RED, ai: -1 }, { colour: COLOUR_BLUE, ai: DIFF_NORMAL }, { colour: COLOUR_YELLOW, ai: DIFF_EASY },
      { colour: COLOUR_GREEN, ai: DIFF_NORMAL },
    ]);
    // An empty list falls back on the shorthand.
    expect(matchTribes([], true, DIFF_EASY)).toEqual([{ colour: COLOUR_RED, ai: -1 }, { colour: COLOUR_BLUE, ai: DIFF_EASY }]);
    // The sim's colour numbers are the protocol's.
    expect([COLOUR_BLUE, COLOUR_RED, COLOUR_YELLOW, COLOUR_GREEN]).toEqual([
      protocol.COLOUR_BLUE, protocol.COLOUR_RED, protocol.COLOUR_YELLOW, protocol.COLOUR_GREEN,
    ]);
    expect(CHECKSUM_SECTIONS).toEqual(protocol.SECTION_NAMES);
  });

  it('each AI tribe trains at its own difficulty; humans at 100%', () => {
    const m = createMatch(3, {
      tribes: [{ colour: COLOUR_GREEN, ai: null }, { colour: COLOUR_YELLOW, ai: DIFF_HARD }, { colour: COLOUR_BLUE, ai: DIFF_EASY }],
      planetN: 24, wanderers: 0,
    });
    expect(m.tribes.map((t) => [t.id, t.player, t.colour, t.ai, t.trainPercent])).toEqual([
      [0, 0, COLOUR_GREEN, -1, 100],
      [1, 1, COLOUR_YELLOW, DIFF_HARD, DIFFICULTIES[DIFF_HARD]!.trainPercent],
      [2, 2, COLOUR_BLUE, DIFF_EASY, DIFFICULTIES[DIFF_EASY]!.trainPercent],
    ]);
    expect(m.difficulty).toBe(DIFF_HARD);
  });
});

describe('1, 3 and 4 tribes build and run in step on two sims', () => {
  for (const n of [1, 3, 4]) {
    it(`${n} tribe${n > 1 ? 's' : ''}`, () => {
      const opts = { tribes: humans(n) };
      const a = createMatch(21 + n, opts), b = createMatch(21 + n, opts);
      expect(a.tribes.length).toBe(n);
      expect(checksumState(b)).toBe(checksumState(a));
      let applied = 0;
      for (let t = 0; t < 300; t++) {
        const ca = scripted(a), cb = scripted(b);
        applied += ca.length;
        // (The second sim gets its commands in another order: step() sorts them itself.)
        const sa = step(a, ca), sb = step(b, cb.slice().reverse());
        if (sa !== sb) throw new Error(`diverged at tick ${t}`);
      }
      expect(applied).toBeGreaterThan(0);
      expect(checksumSections(b)).toEqual(checksumSections(a));
      // Every tribe has its circle, Kin and Spiritcaller.
      for (const t of a.tribes) {
        expect(a.entities.list.some((e) => e.kind === KIND_KIN && e.tribe === t.id && e.role === ROLE_CALLER)).toBe(true);
      }
    });
  }
});

describe('homes for n tribes', () => {
  const graph = getGraph(PLANET_N);
  let diam = 0;
  for (let u = 0; u < graph.topo.uniqueCount; u += 7) diam = Math.max(diam, chord2(graph.topo, 0, u));

  it('two: exactly findHomePair', () => {
    const p = planetOf(4);
    expect(findHomes(graph, p.heights, 2)).toEqual(findHomePair(graph, p.heights));
  });

  it('three and four: spread apart, on fair ground, dealt out by the match RNG', () => {
    const lines: string[] = [];
    for (const n of [3, 4]) {
      const mins: number[] = [], spreads: number[] = [];
      for (let seed = 1; seed <= 6; seed++) {
        const p = planetOf(seed);
        const homes = findHomes(graph, p.heights, n);
        expect(new Set(homes).size).toBe(n);
        let min = Infinity;
        for (let x = 0; x < n; x++) for (let y = x + 1; y < n; y++) min = Math.min(min, chord2(graph.topo, homes[x]!, homes[y]!));
        const pct = Math.round((min / diam) * 100);
        // At least a third of the widest chord (a third of the way round on most worlds is far more).
        expect(pct).toBeGreaterThanOrEqual(30);
        const { cands, scores } = homeCandidates(graph, p.heights);
        const sc = homes.map((u) => scores[cands.indexOf(u)]!);
        const best = Math.max(...scores);
        // The worst home scores at least half as well as the best spot on the planet.
        expect(Math.min(...sc) * 2).toBeGreaterThanOrEqual(best);
        mins.push(pct);
        spreads.push(Math.round(((Math.max(...sc) - Math.min(...sc)) / Math.max(...sc)) * 100));
      }
      lines.push(`n=${n}: nearest pair ${mins.join(' ')} (% of widest squared chord); score spread ${spreads.join(' ')} (%)`);
    }
    console.log(`homes, seeds 1-6:\n  ${lines.join('\n  ')}`);
  });

  it('the tribes get the spots in an order the match RNG picks', () => {
    const firsts = new Set<number>();
    for (let seed = 1; seed <= 5; seed++) {
      const homes = findHomes(graph, planetOf(seed).heights, 4);
      const m = createMatch(seed, { tribes: humans(4), wanderers: 0 });
      expect(m.tribes.map((t) => t.homeNode).slice().sort((x, y) => x - y)).toEqual(homes);
      firsts.add(homes.indexOf(m.tribes[0]!.homeNode));
    }
    expect(firsts.size).toBeGreaterThan(1);
  });
});

describe('even starts for n tribes', () => {
  for (const n of [3, 4]) {
    it(`${n} tribes: the same trees near every home, and matched Wanderer groups`, () => {
      for (const seed of [2, 9]) {
        const m = createMatch(seed, { tribes: humans(n) });
        const topo = m.graph.topo;
        const homes = m.tribes.map((t) => t.homeNode);
        const reach2 = stepsChord2(m.graph, FOREST_FAIR_STEPS * 10);
        const side = (u: number, reach: number) => {
          let best = -1, bestD = 0, tie = false;
          homes.forEach((h, k) => {
            const d = chord2(topo, h, u);
            if (best < 0 || d < bestD) { best = k; bestD = d; tie = false; } else if (d === bestD) tie = true;
          });
          return tie || bestD > reach ? -1 : best;
        };
        const trees = homes.map(() => 0);
        for (const e of m.entities.list) {
          if (e.kind !== KIND_TREE || e.dead) continue;
          const s = side(e.node, reach2);
          if (s >= 0) trees[s]!++;
        }
        expect(new Set(trees).size, `seed ${seed} trees ${trees}`).toBe(1);
        expect(trees[0]).toBeGreaterThan(20);
        // Wanderer groups (by the centre they keep to): as many per tribe's side, of the same sizes.
        const groups = new Map<number, number>();
        for (const e of m.entities.list) if (e.kind === KIND_KIN && e.role === ROLE_WANDERER) groups.set(e.jobNode, (groups.get(e.jobNode) ?? 0) + 1);
        const sizes: number[][] = homes.map(() => []);
        for (const [c, size] of groups) sizes[side(c, Infinity)]!.push(size);
        for (const s of sizes) s.sort((x, y) => x - y);
        expect(sizes[0]!.length).toBeGreaterThan(0);
        for (const s of sizes) expect(s, `seed ${seed}`).toEqual(sizes[0]);
      }
    });
  }
});

describe('turn order', () => {
  it('rotates which player goes first through all n, then keeps arrival order', () => {
    const cmds = [3, 1, 0, 2, 1, 3].map((player, k) => ({ type: 'noop' as const, tick: 0, player, k }));
    expect(orderCommands(cmds, 0, 4).map((c) => c.k)).toEqual([2, 1, 4, 3, 0, 5]);
    expect(orderCommands(cmds, 1, 4).map((c) => c.k)).toEqual([1, 4, 3, 0, 5, 2]);
    expect(orderCommands(cmds, 2, 4).map((c) => c.k)).toEqual([3, 0, 5, 2, 1, 4]);
    expect(orderCommands(cmds, 7, 4).map((c) => c.k)).toEqual([0, 5, 2, 1, 4, 3]);
    expect(orderCommands(cmds, 5, 3).filter((c) => c.player < 3).map((c) => c.player)).toEqual([2, 0, 1, 1]);
  });

  it('for two tribes it is the old CommandQueue order', () => {
    const rng = createRng(99);
    for (let tick = 0; tick < 40; tick++) {
      const q = new CommandQueue();
      const list: Command[] = [];
      for (let k = 0; k < 6; k++) {
        const c = { type: 'noop' as const, tick, player: rngNextU32(rng) & 1, k } as Command;
        list.push(c);
        q.push(c);
      }
      expect(orderCommands(list, tick, 2)).toEqual(q.take(tick));
    }
  });

  it('step() applies them in that order (seen from failed placements) and ignores players outside the match', () => {
    const m = createMatch(6, { tribes: humans(4), planetN: 24, wanderers: 0 });
    for (let tick = 0; tick < 4; tick++) {
      const cmds: Command[] = [0, 1, 2, 3, 4, -1].map((player) => ({ type: 'PlaceBuilding', building: 'lodge', face: 0, i: -5, j: 0, tick, player }));
      const before = m.commandsApplied;
      step(m, cmds);
      expect(m.commandsApplied - before).toBe(4);
      const order = m.events.filter((e) => e.type === 'placeFailed').map((e) => (e as { player: number }).player);
      expect(order).toEqual([0, 1, 2, 3].map((k) => (k + tick) % 4));
    }
  });
});

describe('colours and sections in the checksum', () => {
  it('two matches differing only in a colour differ, in the tribes section only', () => {
    const a = createMatch(8, { tribes: [{ colour: 0, ai: null }, { colour: 1, ai: null }, { colour: 2, ai: 1 }], planetN: 24, wanderers: 0 });
    const b = createMatch(8, { tribes: [{ colour: 0, ai: null }, { colour: 3, ai: null }, { colour: 2, ai: 1 }], planetN: 24, wanderers: 0 });
    const c = createMatch(8, { tribes: [{ colour: 0, ai: null }, { colour: 1, ai: null }, { colour: 2, ai: 0 }], planetN: 24, wanderers: 0 });
    expect(checksumState(b)).not.toBe(checksumState(a));
    expect(checksumState(c)).not.toBe(checksumState(a));
    const sa = checksumSections(a), sb = checksumSections(b);
    expect(CHECKSUM_SECTIONS.filter((_, k) => sa[k] !== sb[k])).toEqual(['tribes']);
    expect(combineSections(sa)).toBe(checksumState(a));
  });

  it('dumpState is plain JSON with every entity and the sections', () => {
    const m = createMatch(8, { tribes: humans(2), planetN: 24, wanderers: 4 });
    for (let t = 0; t < 5; t++) step(m, []);
    const d = dumpState(m);
    const back = JSON.parse(JSON.stringify(d));
    expect(back).toEqual(d);
    expect(back.tick).toBe(5);
    expect(back.entities.length).toBe(m.entities.list.length);
    expect(back.sections.entities).toBe(checksumSections(m)[1]);
    expect(back.checksum).toBe(checksumState(m));
    expect(back.tribes[1].colour).toBe(1);
    // The villages flattened some ground.
    expect(back.planet.changed.length).toBeGreaterThan(0);
  });
});

describe('free for all with four tribes', () => {
  it('fog: each tribe sees its own home and none of the others', () => {
    const m = createMatch(12, { tribes: humans(4), wanderers: 0 });
    step(m, []);
    for (const t of m.tribes) {
      for (const o of m.tribes) {
        expect(m.fog[t.id]![o.homeNode]).toBe(t.id === o.id ? FOG_VISIBLE : FOG_UNEXPLORED);
        const lodge = m.entities.list.find((e) => e.kind === KIND_LODGE && e.tribe === o.id)!;
        // Another tribe's hut is an enemy once seen; not before (fog), and never one's own.
        expect(isEnemyOf(t.id, lodge, m)).toBe(false);
      }
    }
    m.fogOn = false;
    for (const t of m.tribes) {
      for (const o of m.tribes) {
        const lodge = m.entities.list.find((e) => e.kind === KIND_LODGE && e.tribe === o.id)!;
        expect(isEnemyOf(t.id, lodge, m)).toBe(t.id !== o.id);
      }
    }
  });

  /** Removes a tribe's Kin, warriors and buildings, so it falls at the end of the next tick. */
  const wipe = (m: MatchState, tribe: number) => {
    for (const e of m.entities.list) {
      if ((e.kind === KIND_KIN && e.tribe === tribe && e.role !== ROLE_CALLER) || (e.kind === KIND_LODGE && e.tribe === tribe)) removeEntity(m.entities, e);
    }
    compactEntities(m.entities);
  };

  it('the last tribe standing wins', () => {
    const m = createMatch(14, { tribes: humans(4), planetN: 32, wanderers: 0 });
    step(m, []);
    wipe(m, 2);
    step(m, []);
    expect(m.tribes[2]!.defeated).toBe(1);
    expect(m.result.winner).toBe(RESULT_NONE);
    wipe(m, 0);
    step(m, []);
    step(m, []);
    wipe(m, 3);
    step(m, []);
    expect(m.tribes.map((t) => t.defeated)).toEqual([2, -1, 1, 4]);
    expect(m.result).toEqual({ winner: 1, endTick: 4 });
  });

  it('the last two falling on the same tick draw', () => {
    const m = createMatch(14, { tribes: humans(4), planetN: 32, wanderers: 0 });
    wipe(m, 1);
    wipe(m, 3);
    step(m, []);
    expect(m.result.winner).toBe(RESULT_NONE);
    wipe(m, 0);
    wipe(m, 2);
    step(m, []);
    expect(m.result).toEqual({ winner: RESULT_DRAW, endTick: 1 });
  });

  it('a 4-tribe match runs 2000 ticks with orders from every tribe (tick time)', () => {
    const m = createMatch(31, { tribes: humans(4) });
    const times: number[] = [];
    for (let t = 0; t < 2000; t++) {
      const cmds = scripted(m);
      const t0 = performance.now();
      step(m, cmds);
      times.push(performance.now() - t0);
    }
    const avg = times.reduce((x, y) => x + y, 0) / times.length;
    const worst = Math.max(...times);
    console.log(`4 tribes, 2000 ticks: average ${avg.toFixed(3)} ms, worst ${worst.toFixed(2)} ms a tick`);
    expect(avg).toBeLessThan(5);
  });
});
