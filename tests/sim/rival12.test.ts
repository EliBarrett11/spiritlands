// Stage 12: the rival's charging plans and its rules for the new spells.
//
// Charging: each difficulty charges only spells of its own list (Easy: Spirit
// Bolt and Call of Kin; Normal: spells 1-13; Hard: those, Ember Rain and the
// great spells, saving toward one from 10 minutes), its mix changes with the
// match, and in a real match it never charges or casts anything else.
//
// Spell rules, each from a small fixed setup (fog off, one spell charged so
// nothing else can go first): Call of Kin on a group of Wanderers, Mist Veil
// on a wave setting out, Spirit Ward on a wave about to meet the enemy,
// Trance Song on the biggest enemy group, Night Raptor against 10 or more
// enemy warriors, Ember Rain on a cluster of enemy buildings, Sea's Hunger on
// enemy buildings near water, and none of them on its own buildings or with
// as many of its own units as enemies.
import { describe, expect, it } from 'vitest';
import { createMatch, step, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { bfs } from '../../src/sim/graph';
import { chord2 } from '../../src/sim/topology';
import { nodeHeight } from '../../src/sim/pathfind';
import {
  KIND_KIN, ROLE_KIN, ROLE_SPEAR, ROLE_WANDERER, placeAtNode, removeEntity, type Kin,
} from '../../src/sim/entities';
import { spawnKinAt, stepsChord2 } from '../../src/sim/kin';
import { SPELL_IDS, callerOf } from '../../src/sim/spirit';
import { SPOT_OK, checkLodgeSpot, createLodge } from '../../src/sim/lodges';
import { BT_HUT } from '../../src/sim/buildings';
import { DIFFICULTIES, DIFF_EASY, DIFF_HARD, DIFF_NORMAL } from '../../src/sim/difficulty';
import {
  SPELLS, SPELL_BOLT, SPELL_CALL, SPELL_EMBER, SPELL_HUNGER, SPELL_MOUNTAIN, SPELL_RAPTOR, SPELL_TRANCE, SPELL_VEIL,
  SPELL_WARD,
} from '../../src/sim/spells';
import { FIELD_MEMORY, PHASE_ATTACK, RAPTOR_WARRIORS, RivalAI, VEIL_SETOUT, type SpellOrder } from '../../src/ai/rival';
import { spellOrderErrors } from './aimatch';

const MIN = 600;
const N = 64;

function grid(s: MatchState, u: number) {
  const g = s.graph.g0[u]!;
  const face = Math.floor(g / (N * N));
  const r = g - face * N * N;
  return { face, i: r % N, j: Math.floor(r / N) };
}

const landAt = (s: MatchState, u: number) => nodeHeight(s.graph, s.heights, u) > 0;

/** Open land nodes `minD`-`maxD` steps from `from`, nearest first. */
function openAround(s: MatchState, from: number, minD: number, maxD: number): number[] {
  const out: number[] = [];
  bfs(s.graph, from, maxD, (u, d) => {
    if (!landAt(s, u)) return false;
    if (d >= minD && !s.blocked[u]) out.push(u);
    return true;
  });
  return out;
}

/** Steps from `a` to `b` over land (-1 if more than `max`). */
function steps(s: MatchState, a: number, b: number, max = 40): number {
  let d = -1;
  bfs(s.graph, a, max, (u, dd) => {
    if (u === b) d = dd;
    return d < 0;
  });
  return d;
}

/** A fog-off match with the Wanderers gone, tribe 1's AI, and only `spell` charged for tribe 1 (`charges` of it). */
function setup(difficulty: number, spell: number, charges = SPELLS[spell]?.charges ?? 1) {
  const s = createMatch(42, { rival: true, difficulty, fog: false });
  for (const e of [...s.entities.list]) if (e.kind === KIND_KIN && e.role === ROLE_WANDERER) removeEntity(s.entities, e);
  const ai = new RivalAI(1, { difficulty });
  const t = s.tribes[1]!;
  t.charges.fill(0);
  t.charges[spell] = charges;
  const caller = callerOf(s, t)!;
  return { s, ai, t, caller };
}

/** One look by the AI (the match is at tick 0, a thinking tick); its new spell orders. */
function look(s: MatchState, ai: RivalAI): { orders: SpellOrder[]; commands: Command[] } {
  const seen = ai.spellOrders.length;
  const commands = ai.think(s);
  const orders = ai.spellOrders.slice(seen);
  for (const o of orders) expect(spellOrderErrors(s, ai, 1, o)).toEqual([]);
  return { orders, commands };
}

/** Makes `units` the AI's wave, attacking, set out `ago` ticks back, with its Spiritcaller. */
function asWave(s: MatchState, ai: RivalAI, units: Kin[], ago = 0): void {
  Object.assign(ai, {
    group: units.map((u) => u.id), groupStart: units.length, phase: PHASE_ATTACK, phaseTick: s.tick - ago, withCaller: true, goal: -1,
  });
}

/** A land point about `d` steps from tribe 1's home toward open country, with room round it. */
function field(s: MatchState, d: number): number {
  return openAround(s, s.tribes[1]!.homeNode, d, d + 1).find((u) => openAround(s, u, 0, 2).length >= 12)!;
}

describe('the rival\'s charging plans (stage 12)', () => {
  it('each difficulty plans only spells of its own list, 4 at most; Easy charges Spirit Bolt and Call of Kin', () => {
    expect(DIFFICULTIES[DIFF_EASY]!.spells).toEqual([SPELL_BOLT, SPELL_CALL]);
    expect([...DIFFICULTIES[DIFF_NORMAL]!.spells].sort((a, b) => a - b)).toEqual(Array.from({ length: 13 }, (_, k) => k + 1));
    expect(DIFFICULTIES[DIFF_HARD]!.spells).toEqual(expect.arrayContaining([SPELL_EMBER, SPELL_RAPTOR, SPELL_MOUNTAIN]));
    for (const d of [DIFF_EASY, DIFF_NORMAL, DIFF_HARD]) {
      const diff = DIFFICULTIES[d]!;
      for (const st of diff.plan) for (const sp of st.spells) expect(diff.spells).toContain(sp);
      for (const sp of diff.great) expect(diff.spells).toContain(sp);
      const s = createMatch(42, { rival: true, difficulty: d });
      const ai = new RivalAI(1, { difficulty: d });
      for (const tick of [0, 5 * MIN, 12 * MIN, 20 * MIN, 30 * MIN]) {
        s.tick = tick;
        const list = ai.chargeList(s, s.tribes[1]!);
        expect(list.length).toBeLessThanOrEqual(diff.charging);
        for (const sp of list) expect(diff.spells).toContain(sp);
        if (d === DIFF_EASY) expect(list).toEqual([SPELL_BOLT, SPELL_CALL]);
      }
    }
  });

  it('Normal keeps 3 to 4 spells charging and changes the mix as the match goes on; never a great spell', () => {
    const s = createMatch(42, { rival: true, difficulty: DIFF_NORMAL });
    const ai = new RivalAI(1, { difficulty: DIFF_NORMAL });
    const t = s.tribes[1]!;
    const mixes: string[] = [];
    for (const tick of [0, 10 * MIN, 20 * MIN, 30 * MIN]) {
      s.tick = tick;
      const list = ai.chargeList(s, t);
      expect(list.length).toBeGreaterThanOrEqual(3);
      expect(list.length).toBeLessThanOrEqual(4);
      for (const sp of list) expect(sp).toBeLessThanOrEqual(13);
      mixes.push([...list].sort((a, b) => a - b).join(','));
    }
    expect(new Set(mixes).size).toBe(4);
    // A full spell makes room for the next.
    s.tick = 0;
    const first = ai.chargeList(s, t);
    t.charges[first[0]!] = SPELLS[first[0]!]!.charges;
    expect(ai.chargeList(s, t)).not.toContain(first[0]);
    expect(ai.chargeList(s, t).length).toBe(first.length);
  });

  it('Hard saves toward a great spell from 10 minutes: Fire Mountain, or Night Raptor against 10 warriors in the field', () => {
    const s = createMatch(42, { rival: true, difficulty: DIFF_HARD, fog: false });
    const ai = new RivalAI(1, { difficulty: DIFF_HARD });
    const t = s.tribes[1]!;
    s.tick = 10 * MIN - 20;
    expect(ai.chargeList(s, t).some((sp) => SPELLS[sp]!.kind === 'great')).toBe(false);
    s.tick = 10 * MIN;
    let list = ai.chargeList(s, t);
    expect(list).toEqual([SPELL_MOUNTAIN]); // saving: nothing else beside it
    // Ten enemy warriors seen out in the field lately: the Night Raptor instead.
    const spots = openAround(s, s.tribes[0]!.homeNode, 6, 12);
    for (let k = 0; k < RAPTOR_WARRIORS; k++) spawnKinAt(s, 0, spots[k * 2]!, ROLE_SPEAR);
    ai.seeEnemyArmy(s, 1);
    expect(ai.fieldArmy()).toBe(RAPTOR_WARRIORS);
    list = ai.chargeList(s, t);
    expect(list[0]).toBe(SPELL_RAPTOR);
    // A minute on with none of them seen again, they are forgotten.
    for (const e of [...s.entities.list]) if (e.kind === KIND_KIN && e.tribe === 0 && e.role === ROLE_SPEAR) removeEntity(s.entities, e);
    s.tick += FIELD_MEMORY + 20;
    ai.seeEnemyArmy(s, 1);
    expect(ai.fieldArmy()).toBe(0);
    expect(ai.chargeList(s, t)[0]).toBe(SPELL_MOUNTAIN);
    s.tick = 10 * MIN;
    // Once it has started on one, it keeps to it; with one stored, it saves for no other.
    t.progress[SPELL_MOUNTAIN] = 100;
    expect(ai.chargeList(s, t)[0]).toBe(SPELL_MOUNTAIN);
    t.charges[SPELL_MOUNTAIN] = 1;
    expect(ai.chargeList(s, t).some((sp) => SPELLS[sp]!.kind === 'great')).toBe(false);
    // Normal never does.
    const n = new RivalAI(1, { difficulty: DIFF_NORMAL });
    expect(n.chargeList(s, t).some((sp) => SPELLS[sp]!.kind === 'great')).toBe(false);
  });

  // About 7 s: run by `npm run test:full` only, to keep `npm test` under 90 s.
  it.runIf(!!process.env.SPIRIT_FULL)('in a real match each difficulty only charges and casts what its difficulty allows (and Hard saves for a great spell)', () => {
    for (const [d, ticks] of [[DIFF_EASY, 3000], [DIFF_NORMAL, 3000], [DIFF_HARD, 10 * MIN + 600]] as const) {
      const diff = DIFFICULTIES[d]!;
      const s = createMatch(7, { rival: true, difficulty: d });
      const q = new CommandQueue();
      const ais = [new RivalAI(0, { difficulty: d }), new RivalAI(1, { difficulty: d })];
      let greatCharging = false;
      while (s.tick < ticks) {
        for (const ai of ais) {
          for (const c of ai.think(s)) {
            if (c.type === 'SetCharging' && c.on) expect(diff.spells).toContain(SPELL_IDS.indexOf(c.spell as string));
            if (c.type === 'CastSpell') expect(diff.spells).toContain(SPELL_IDS.indexOf(c.spell as string));
            q.push(c);
          }
        }
        step(s, q.take(s.tick));
        if (s.tick % 100 === 0) {
          for (const t of s.tribes) {
            for (let sp = 1; sp < SPELLS.length; sp++) if (t.charging[sp]) expect(diff.spells).toContain(sp);
            if (t.charging[SPELL_RAPTOR] || t.charging[SPELL_MOUNTAIN]) {
              expect(s.tick).toBeGreaterThanOrEqual(10 * MIN);
              greatCharging = true;
            }
          }
        }
      }
      expect(greatCharging).toBe(d === DIFF_HARD);
    }
  }, 120_000);
});

describe('the rival\'s spell rules (stage 12)', () => {
  it('Call of Kin goes on a group of Wanderers, not a lone one (unless every charge is stored)', () => {
    const { s, ai, caller } = setup(DIFF_NORMAL, SPELL_CALL, 1);
    const home = s.tribes[1]!.homeNode;
    placeAtNode(s.graph, caller, home);
    const lone = openAround(s, home, 4, 4)[0]!;
    const groupAt = openAround(s, home, 9, 9).find((u) => steps(s, u, lone) >= 8)!;
    spawnKinAt(s, -1, lone, ROLE_WANDERER);
    const ring = openAround(s, groupAt, 0, 1);
    for (let k = 0; k < 3; k++) spawnKinAt(s, -1, ring[k]!, ROLE_WANDERER);
    const { orders } = look(s, ai);
    expect(orders.map((o) => o.spell)).toEqual([SPELL_CALL]);
    expect(steps(s, orders[0]!.node, groupAt)).toBeLessThanOrEqual(1);
    expect(orders[0]!.enemies).toBe(3);

    // A lone Wanderer: only with every charge stored.
    for (const full of [false, true]) {
      const b = setup(DIFF_NORMAL, SPELL_CALL, full ? SPELLS[SPELL_CALL]!.charges : 1);
      placeAtNode(b.s.graph, b.caller, b.s.tribes[1]!.homeNode);
      spawnKinAt(b.s, -1, lone, ROLE_WANDERER);
      expect(look(b.s, b.ai).orders.map((o) => o.spell)).toEqual(full ? [SPELL_CALL] : []);
    }
  });

  it('Mist Veil goes on a wave as it sets out (not later on)', () => {
    for (const ago of [0, VEIL_SETOUT + 20]) {
      const { s, ai, caller } = setup(DIFF_NORMAL, SPELL_VEIL);
      const at = field(s, 8);
      placeAtNode(s.graph, caller, at);
      const wave = openAround(s, at, 0, 2).slice(0, 8).map((u) => spawnKinAt(s, 1, u, ROLE_SPEAR));
      asWave(s, ai, wave, ago);
      const { orders } = look(s, ai);
      if (ago === 0) {
        expect(orders.map((o) => o.spell)).toEqual([SPELL_VEIL]);
        expect(orders[0]!.own).toBeGreaterThanOrEqual(3);
      } else expect(orders).toEqual([]);
    }
  });

  it('Spirit Ward goes on a wave about to meet enemy warriors, not while they are far off', () => {
    for (const gap of [7, 16]) {
      const { s, ai, caller } = setup(DIFF_NORMAL, SPELL_WARD);
      const at = field(s, 8);
      placeAtNode(s.graph, caller, at);
      const wave = openAround(s, at, 0, 2).slice(0, 8).map((u) => spawnKinAt(s, 1, u, ROLE_SPEAR));
      asWave(s, ai, wave);
      const far = openAround(s, at, gap, gap + 1).filter((u) => openAround(s, u, 0, 1).length >= 5)[0]!;
      for (const u of openAround(s, far, 0, 1).slice(0, 4)) spawnKinAt(s, 0, u, ROLE_SPEAR);
      const { orders } = look(s, ai);
      expect(orders.map((o) => o.spell)).toEqual(gap === 7 ? [SPELL_WARD] : []);
    }
  });

  it('Trance Song goes on the biggest enemy group in reach', () => {
    const { s, ai, caller } = setup(DIFF_NORMAL, SPELL_TRANCE);
    const at = field(s, 8);
    placeAtNode(s.graph, caller, at);
    asWave(s, ai, [spawnKinAt(s, 1, at, ROLE_SPEAR)]);
    const spots = openAround(s, at, 6, 9);
    const big = spots[0]!;
    const small = spots.find((u) => steps(s, u, big) >= 7)!;
    for (const u of openAround(s, big, 0, 1).slice(0, 5)) spawnKinAt(s, 0, u, ROLE_KIN);
    for (const u of openAround(s, small, 0, 1).slice(0, 3)) spawnKinAt(s, 0, u, ROLE_KIN);
    const { orders } = look(s, ai);
    expect(orders.map((o) => o.spell)).toEqual([SPELL_TRANCE]);
    expect(steps(s, orders[0]!.node, big)).toBeLessThanOrEqual(2);
    expect(orders[0]!.enemies).toBe(5);
  });

  it('Night Raptor once the enemy has 10 warriors in the field (Hard only)', () => {
    for (const [d, n, want] of [[DIFF_HARD, RAPTOR_WARRIORS, true], [DIFF_HARD, RAPTOR_WARRIORS - 1, false], [DIFF_NORMAL, 14, false]] as const) {
      const { s, ai, caller } = setup(d, SPELL_RAPTOR);
      const at = field(s, 8);
      placeAtNode(s.graph, caller, at);
      asWave(s, ai, [spawnKinAt(s, 1, at, ROLE_SPEAR)]);
      const spots = openAround(s, at, 6, 10);
      for (let k = 0; k < n; k++) spawnKinAt(s, 0, spots[k * 2]!, ROLE_SPEAR);
      expect(look(s, ai).orders.map((o) => o.spell)).toEqual(want ? [SPELL_RAPTOR] : []);
    }
  });

  /** Built huts of tribe 0 on free spots within `reach` steps of `centre` (`count` of them, within 4.5 cells of the first). */
  function huts(s: MatchState, centre: number, count: number, reach: number): number[] {
    const out: number[] = [];
    for (const u of openAround(s, centre, 0, reach)) {
      if (out.length >= count) break;
      // (Kept close: each within 4.5 cells of the first.)
      if (out.length > 0 && chord2(s.graph.topo, out[0]!, u) > stepsChord2(s.graph, 45)) continue;
      const g = grid(s, u);
      if (checkLodgeSpot(s, g.face, g.i, g.j, 0, BT_HUT) !== SPOT_OK) continue;
      createLodge(s, s.tribes[0]!, g.face, g.i, g.j, true, 0, BT_HUT);
      out.push(u);
    }
    return out;
  }

  /** A land node with room round it and water within 3 steps (or, `wantWater` false, none within 8), `minD`-`maxD` steps from tribe 0's home (none of the rival's buildings near). */
  function shore(s: MatchState, wantWater: boolean, minD: number, maxD: number): number {
    return openAround(s, s.tribes[0]!.homeNode, minD, maxD).find((u) => {
      let water = false;
      bfs(s.graph, u, wantWater ? 3 : 8, (v) => {
        if (!landAt(s, v)) water = true;
        return !water;
      });
      return water === wantWater && openAround(s, u, 0, 3).length >= 20;
    }) ?? -1;
  }

  it('Ember Rain (Hard) goes on a cluster of enemy buildings', () => {
    const { s, ai, caller } = setup(DIFF_HARD, SPELL_EMBER);
    const at = shore(s, false, 8, 20);
    expect(at).toBeGreaterThanOrEqual(0);
    const built = huts(s, at, 3, 7);
    expect(built.length).toBe(3);
    const near = openAround(s, at, 10, 11)[0]!;
    placeAtNode(s.graph, caller, near);
    asWave(s, ai, [spawnKinAt(s, 1, near, ROLE_SPEAR)]);
    const { orders } = look(s, ai);
    expect(orders.map((o) => o.spell)).toEqual([SPELL_EMBER]);
    expect(orders[0]!.enemyLodges).toBeGreaterThanOrEqual(3);
    expect(orders[0]!.ownLodges).toBe(0);
  });

  it('Sea\'s Hunger goes on enemy buildings near water, not inland ones', () => {
    for (const wet of [true, false]) {
      const { s, ai, caller } = setup(DIFF_NORMAL, SPELL_HUNGER);
      const at = shore(s, wet, 6, 30);
      expect(at).toBeGreaterThanOrEqual(0);
      const built = huts(s, at, 2, 7);
      expect(built.length).toBe(2);
      const near = openAround(s, at, 10, 11)[0]!;
      placeAtNode(s.graph, caller, near);
      asWave(s, ai, [spawnKinAt(s, 1, near, ROLE_SPEAR)]);
      const { orders } = look(s, ai);
      expect(orders.map((o) => o.spell)).toEqual(wet ? [SPELL_HUNGER] : []);
      if (wet) {
        expect(orders[0]!.enemyLodges).toBeGreaterThanOrEqual(2);
        expect(orders[0]!.own).toBe(0);
        expect(chord2(s.graph.topo, orders[0]!.node, at)).toBeLessThanOrEqual(stepsChord2(s.graph, 50));
      }
    }
  });

  it('never on its own buildings, nor with as many of its own units as enemies there', () => {
    // Ember Rain with the rival's own hut among the enemy's, and Trance Song with as many of its own in the group.
    const a = setup(DIFF_HARD, SPELL_EMBER);
    const at = shore(a.s, false, 8, 20);
    const built = huts(a.s, at, 3, 7);
    const own = openAround(a.s, at, 0, 5).find((u) => {
      const g = grid(a.s, u);
      return checkLodgeSpot(a.s, g.face, g.i, g.j, 0, BT_HUT) === SPOT_OK;
    })!;
    const g = grid(a.s, own);
    createLodge(a.s, a.s.tribes[1]!, g.face, g.i, g.j, true, 0, BT_HUT);
    const near = openAround(a.s, at, 10, 11)[0]!;
    placeAtNode(a.s.graph, a.caller, near);
    asWave(a.s, a.ai, [spawnKinAt(a.s, 1, near, ROLE_SPEAR)]);
    for (const o of look(a.s, a.ai).orders) expect(o.ownLodges).toBe(0);
    void built;

    const b = setup(DIFF_NORMAL, SPELL_TRANCE);
    const c = field(b.s, 8);
    placeAtNode(b.s.graph, b.caller, c);
    const group = openAround(b.s, c, 6, 7)[0]!;
    const ring = openAround(b.s, group, 0, 1);
    const mine = [] as Kin[];
    for (let k = 0; k < 4; k++) {
      spawnKinAt(b.s, 0, ring[k]!, ROLE_KIN);
      mine.push(spawnKinAt(b.s, 1, ring[k]!, ROLE_SPEAR));
    }
    asWave(b.s, b.ai, mine);
    expect(look(b.s, b.ai).orders).toEqual([]);
  });
});
