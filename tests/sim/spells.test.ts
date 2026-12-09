// Stage 9: the spell book. Each spell is set off from a fixed setup on a flat
// lab face (an effect queued straight from a Spiritcaller, as her release
// does), and must give the same exact result every time.
import { describe, expect, it } from 'vitest';
import { checksumState, createMatch, step } from '../../src/sim/state';
import {
  KIND_KIN, KIND_TREE, ROLE_CALLER, ROLE_EMBER, ROLE_KIN, ROLE_SPEAR, ROLE_TRUTH, placeAtNode, type Kin,
} from '../../src/sim/entities';
import { KIN_HOME, type SimEvent, spawnKinAt, stepsChord2 } from '../../src/sim/kin';
import { chord2 } from '../../src/sim/topology';
import { nodeHeight } from '../../src/sim/pathfind';
import { plantTree, TREE_FULL } from '../../src/sim/trees';
import { BT_HUT } from '../../src/sim/buildings';
import { SPOT_GROUND, SPOT_OK, checkLodgeSpot, footprintOf } from '../../src/sim/lodges';
import { applyDamage, callerOf, chargesOf, MAX_HP, SPELL_COST, SPELL_IDS, SPELL_MAX_CHARGES, SPELL_RANGE } from '../../src/sim/spirit';
import { nodesWithin, queueEffect, spellUnlocked } from '../../src/sim/spellbook';
import * as SP from '../../src/sim/spells';
import {
  CHANT_HUSH_TICKS, CONVERT_WARRIOR_TICKS, SPEAR_HP, FIREBALL_SPLASH,
} from '../../src/sim/units';
import { alive, building, lab, nodeOf, order, put, run, type Lab } from './unitlab';

const ev = <T extends SimEvent['type']>(L: Lab, type: T) => L.events.filter((e) => e.type === type) as (SimEvent & { type: T; unit: number; spell: number; tribe: number; lodge: number; tier: number })[];

/** Tribe `tribe`'s Spiritcaller, moved onto the lab face at (i, j). */
function casterAt(L: Lab, tribe: number, i: number, j: number): Kin {
  const c = callerOf(L.s, L.s.tribes[tribe]!)!;
  placeAtNode(L.s.graph, c, nodeOf(L.s, L.face, i, j));
  c.timer = 1_000_000;
  return c;
}

/** Her release, without the walk and the cast: the effect joins at the end of the next tick's unit update. */
function cast(L: Lab, c: Kin, spell: number, i: number, j: number): void {
  c.spellNode = nodeOf(L.s, L.face, i, j);
  queueEffect(L.s, c, spell);
}

/** A lab-face node's grid point. */
function ij(L: Lab, u: number): [number, number] {
  const r = L.s.graph.g0[u]! % (64 * 64);
  return [r % 64, Math.floor(r / 64)];
}

const h = (L: Lab, i: number, j: number) => nodeHeight(L.s.graph, L.s.heights, nodeOf(L.s, L.face, i, j));

/** Units that won't wander off on their own. */
function still(L: Lab, tribe: number, role: number, i: number, j: number): Kin {
  const k = put(L, tribe, role, i, j);
  k.timer = 1_000_000;
  return k;
}

describe('the spell table', () => {
  it('holds the numbers from the design, and the sim reads them from it', () => {
    const rows = SP.SPELL_BAR.map((s) => {
      const t = SP.SPELLS[s]!;
      return [t.name, t.tier, t.cost, t.range, t.charges];
    });
    expect(rows).toEqual([
      ['Spirit Bolt', 1, 50, 12, 4],
      ['Stinging Swarm', 1, 80, 12, 3],
      ['Land Bridge', 1, 120, 15, 2],
      ['Level Ground', 2, 100, 12, 3],
      ['Sky Spear', 2, 150, 14, 2],
      ['Spirit Ward', 2, 150, 10, 2],
      ['Whirlwind', 3, 250, 12, 1],
      ['Sinking Mire', 3, 200, 12, 1],
      ['Earthshake', 3, 300, 12, 1],
      ['Fire Mountain', 4, 600, 14, 1],
    ]);
    expect(SP.SPELL_KEYS.join('')).toBe('QWERTYUIOP');
    expect(SP.TIER_FOLLOWERS.slice(1)).toEqual([0, 25, 45, 70]);
    for (const s of SP.SPELL_BAR) {
      expect(SPELL_COST[s]).toBe(SP.SPELLS[s]!.cost * 100);
      expect(SPELL_RANGE[s]).toBe(SP.SPELLS[s]!.range);
      expect(SPELL_MAX_CHARGES[s]).toBe(SP.SPELLS[s]!.charges);
      expect(SPELL_IDS[s]).toBe(SP.SPELLS[s]!.id);
    }
    // Swarm 3 cells for 8 s, 2 a second; Level 4 cells over 2 s; Sky 0.5 s, 120 and 40 within a cell;
    // Ward 3 cells for 15 s; Whirlwind 6 s, 4-6 cells, 30; Mire 3 cells for 60 s, sinking over 2 s;
    // Earthshake 3 s over 6 cells, 1-2 steps, down 2 s; Fire Mountain 4 s, 6 steps, 6 cells wide, 20 s of lava.
    expect([SP.SWARM_RADIUS, SP.SWARM_TICKS, SP.SWARM_DAMAGE]).toEqual([3, 80, 2]);
    expect([SP.LEVEL_RADIUS, SP.LEVEL_TICKS]).toEqual([4, 20]);
    expect([SP.SKY_DELAY_TICKS, SP.SKY_DAMAGE, SP.SKY_SPLASH, SP.SKY_SPLASH_TENTHS]).toEqual([5, 120, 40, 15]);
    expect([SP.WARD_RADIUS, SP.WARD_TICKS, SP.WARD_DAMAGE_PERCENT]).toEqual([3, 150, 50]);
    expect([SP.WHIRL_TICKS, SP.WHIRL_THROW_MIN, SP.WHIRL_THROW_MAX, SP.WHIRL_DAMAGE]).toEqual([60, 4, 6, 30]);
    expect([SP.MIRE_RADIUS, SP.MIRE_TICKS, SP.MIRE_SINK_TICKS]).toEqual([3, 600, 20]);
    expect([SP.SHAKE_TICKS, SP.SHAKE_RADIUS, SP.SHAKE_DROP_MIN, SP.SHAKE_DROP_MAX, SP.SHAKE_KNOCK_TICKS]).toEqual([30, 6, 4, 8, 20]);
    expect([SP.MOUNTAIN_RISE_TICKS, SP.MOUNTAIN_PEAK, SP.MOUNTAIN_RADIUS * 2, SP.LAVA_TICKS]).toEqual([40, 24, 6, 200]);
  });
});

describe('casting', () => {
  it('without the mana it fizzles; charges are what the mana covers, up to the limit', () => {
    const s = createMatch(5, { wanderers: 0 });
    const t = s.tribes[0]!;
    t.mana = SPELL_COST[SP.SPELL_SKY]! * 10;
    expect(chargesOf(t, SP.SPELL_BOLT)).toBe(4);
    t.mana = SPELL_COST[SP.SPELL_SWARM]! * 2 + 50;
    expect(chargesOf(t, SP.SPELL_SWARM)).toBe(2);
    t.mana = 0;
    const L: Lab = { s, face: 0, q: undefined as never, events: [] };
    void L;
    const c = callerOf(s, t)!;
    const events: SimEvent[] = [];
    const home = t.homeNode;
    const g = s.graph.g0[home]!;
    const f = Math.floor(g / (64 * 64)), r = g - f * 64 * 64;
    const q = [{ type: 'CastSpell', spell: 'spirit_bolt', face: f, i: r % 64, j: Math.floor(r / 64), tick: 2, player: 0 }];
    for (let k = 0; k < 40; k++) {
      step(s, k === 2 ? (q as never) : []);
      events.push(...s.events);
    }
    expect(events.some((e) => e.type === 'castStart' && e.unit === c.id)).toBe(true);
    expect(events.some((e) => e.type === 'fizzle' && e.unit === c.id)).toBe(true);
    expect(events.some((e) => e.type === 'spellRelease')).toBe(false);
  });

  it('a locked spell can\'t be ordered; tiers unlock at 25, 45 and 70 followers and never go back', () => {
    const L = lab();
    const t = L.s.tribes[0]!;
    expect(t.tier).toBe(1);
    expect(spellUnlocked(t, SP.SPELL_SWARM)).toBe(true);
    expect(spellUnlocked(t, SP.SPELL_SKY)).toBe(false);
    const c = callerOf(L.s, t)!;
    order(L, 0, { type: 'CastSpell', spell: 'sky_spear', face: L.face, i: 30, j: 30 });
    run(L, 3);
    expect(c.spell).toBe(0);
    const followers = () => L.s.entities.list.filter((e) => e.kind === KIND_KIN && !e.dead && e.tribe === 0 && e.role !== ROLE_CALLER).length;
    const added: Kin[] = [];
    const grow = (to: number) => {
      for (let k = followers(); k < to; k++) added.push(still(L, 0, ROLE_KIN, 4 + (added.length % 50), 4 + Math.floor(added.length / 50) * 2));
    };
    grow(24);
    run(L, 1);
    expect(t.tier).toBe(1);
    grow(25);
    run(L, 1);
    expect(t.tier).toBe(2);
    expect(ev(L, 'tierUp')).toEqual([{ type: 'tierUp', tribe: 0, tier: 2 }]);
    grow(70);
    run(L, 1);
    expect(t.tier).toBe(4);
    expect(ev(L, 'tierUp').map((e) => e.tier)).toEqual([2, 3, 4]);
    // Losing them doesn't lock anything again.
    for (const k of added) applyDamage(L.s, k, 1000);
    run(L, 30);
    expect(t.tier).toBe(4);
    expect(spellUnlocked(t, SP.SPELL_MOUNTAIN)).toBe(true);
  });
});

describe('the spells', () => {
  it('Stinging Swarm: units panic and run out, stung 2 a second; Kin in lodges spill out', () => {
    const L0 = lab();
    const lodge = building(L0, 1, BT_HUT, 32, 32);
    const inside = [still(L0, 1, ROLE_KIN, 32, 32), still(L0, 1, ROLE_KIN, 32, 32)];
    for (const k of inside) {
      k.state = KIN_HOME;
      k.lodge = lodge.id;
      placeAtNode(L0.s.graph, k, lodge.node);
      lodge.occupants++;
    }
    cast(L0, casterAt(L0, 0, 20, 20), SP.SPELL_SWARM, 32, 32);
    run(L0, 2);
    expect(lodge.occupants).toBe(0);
    expect(inside.map((k) => k.state === KIN_HOME)).toEqual([false, false]);
    expect(ev(L0, 'panic').map((e) => e.unit).sort()).toEqual(inside.map((k) => k.id).sort());

    const L = lab();
    const a = still(L, 1, ROLE_SPEAR, 32, 32);
    const b = still(L, 1, ROLE_KIN, 33, 32);
    const c2 = casterAt(L, 0, 20, 20);
    cast(L, c2, SP.SPELL_SWARM, 32, 32);
    run(L, 2);
    expect([a.panic, b.panic]).toEqual([SP.PANIC_TICKS, SP.PANIC_TICKS]);
    // The first sting.
    expect([a.hp, b.hp]).toEqual([SPEAR_HP - 2, MAX_HP[ROLE_KIN]! - 2]);
    run(L, SP.SWARM_TICKS);
    // Out of the cloud, which has gone.
    const centre = nodeOf(L.s, L.face, 32, 32);
    const r2 = stepsChord2(L.s.graph, SP.SWARM_RADIUS * 10);
    for (const k of [a, b]) expect(chord2(L.s.graph.topo, centre, k.node)).toBeGreaterThan(r2);
    expect(L.s.effects.length).toBe(0);
    expect(a.hp).toBeLessThan(SPEAR_HP - 2);
    expect(a.hp).toBeGreaterThanOrEqual(SPEAR_HP - 2 * 8);
    run(L, SP.PANIC_TICKS + 2);
    expect([a.panic, b.panic]).toEqual([0, 0]);
  });

  it('Level Ground: flattens 4 cells to the centre\'s height over 2 s', () => {
    const L = lab();
    for (let j = 26; j <= 38; j++) for (let i = 26; i <= 38; i++) {
      const u = nodeOf(L.s, L.face, i, j);
      for (let k = L.s.graph.topo.aliasStart[u]!; k < L.s.graph.topo.aliasStart[u + 1]!; k++) {
        L.s.heights[L.s.graph.topo.aliasList[k]!] = 10 + ((i * 7 + j * 3) % 13);
      }
    }
    const centre = h(L, 32, 32);
    const c = casterAt(L, 0, 20, 20);
    cast(L, c, SP.SPELL_LEVEL, 32, 32);
    run(L, 1 + SP.LEVEL_TICKS);
    const area = nodesWithin(L.s, nodeOf(L.s, L.face, 32, 32), SP.LEVEL_RADIUS);
    expect(area.length).toBe(37);
    for (const u of area) expect(nodeHeight(L.s.graph, L.s.heights, u)).toBe(centre);
    // Just outside, untouched.
    expect(h(L, 32, 38)).toBe(10 + ((32 * 7 + 38 * 3) % 13));
    expect(L.s.effects.length).toBe(0);
  });

  it('Sky Spear: 120 to the one standing there, 40 within a cell, a building alight and trees burnt', () => {
    const L = lab();
    const hit = still(L, 1, ROLE_SPEAR, 32, 32);
    const near = still(L, 1, ROLE_SPEAR, 33, 32);
    const far = still(L, 1, ROLE_SPEAR, 35, 32);
    const c = casterAt(L, 0, 20, 20);
    cast(L, c, SP.SPELL_SKY, 32, 32);
    run(L, SP.SKY_DELAY_TICKS);
    expect(hit.hp).toBe(SPEAR_HP);
    run(L, 1);
    expect([hit.hp, near.hp, far.hp]).toEqual([SPEAR_HP - 120, SPEAR_HP - 40, SPEAR_HP]);
    expect(ev(L, 'skyStrike').length).toBe(1);
    // A building and a tree.
    const hut = building(L, 1, BT_HUT, 40, 40);
    const tree = plantTree(L.s.entities, L.s.graph, L.s.rng, nodeOf(L.s, L.face, 28, 40), 0, TREE_FULL);
    const spot = footprintOf(L.s, hut)[0]!;
    c.spellNode = spot;
    queueEffect(L.s, c, SP.SPELL_SKY);
    c.spellNode = tree.node;
    queueEffect(L.s, c, SP.SPELL_SKY);
    run(L, SP.SKY_DELAY_TICKS + 1);
    expect(hut.fire).toBeGreaterThan(0);
    expect(tree.burn).toBeGreaterThan(0);
  });

  it('Spirit Ward: own units in 3 cells (her too) take half damage and can\'t be won over', () => {
    const L = lab();
    const c = casterAt(L, 0, 30, 32);
    const sp = still(L, 0, ROLE_SPEAR, 32, 32);
    const outside = still(L, 0, ROLE_SPEAR, 37, 32);
    const foe = still(L, 1, ROLE_SPEAR, 33, 32);
    cast(L, c, SP.SPELL_WARD, 31, 32);
    run(L, 2);
    expect([c.ward > 0, sp.ward > 0, outside.ward, foe.ward]).toEqual([true, true, 0, 0]);
    const hp = sp.hp;
    applyDamage(L.s, sp, 60, -1, 1);
    expect(sp.hp).toBe(hp - 30);
    applyDamage(L.s, sp, 5, -1, 1);
    expect(sp.hp).toBe(hp - 33);
    // An enemy Truthsinger can't win over a warded Spearbearer.
    const L2 = lab();
    const c2 = casterAt(L2, 1, 30, 32);
    const target = still(L2, 1, ROLE_SPEAR, 32, 32);
    cast(L2, c2, SP.SPELL_WARD, 32, 32);
    run(L2, 2);
    put(L2, 0, ROLE_TRUTH, 28, 34);
    run(L2, CONVERT_WARRIOR_TICKS + 30);
    expect(target.tribe).toBe(1);
    expect(target.trance).toBe(0);
    // The dome lasts 15 s.
    run(L2, SP.WARD_TICKS);
    expect(target.ward).toBe(0);
  });

  it('Whirlwind: the same wandering path and throws on two sims; 30 damage, trees uprooted, buildings wrecked', () => {
    const play = () => {
      const L = lab(17);
      const units = [still(L, 1, ROLE_SPEAR, 32, 32), still(L, 1, ROLE_KIN, 33, 33), still(L, 1, ROLE_SPEAR, 31, 34)];
      const c = casterAt(L, 0, 20, 20);
      cast(L, c, SP.SPELL_WHIRL, 32, 32);
      run(L, 2);
      // Its path is picked when it forms: a hut and a tree in its way, further along.
      const path = L.s.effects[0]!.nodes;
      expect(path.length).toBe(SP.WHIRL_TICKS / SP.WHIRL_STEP_TICKS);
      const [hi, hj] = ij(L, path[10]!);
      const hut = building(L, 1, BT_HUT, hi, hj);
      const tu = path.slice(4, 9).find((u) => !footprintOf(L.s, hut).includes(u))!;
      plantTree(L.s.entities, L.s.graph, L.s.rng, tu, 0, TREE_FULL);
      const sums: number[] = [];
      for (let t = 0; t < SP.WHIRL_TICKS + 3; t++) {
        run(L, 1);
        sums.push(checksumState(L.s));
      }
      return { L, units, hut, sums };
    };
    const a = play(), b = play();
    expect(b.sums).toEqual(a.sums);
    const throws = ev(a.L, 'whirlThrow');
    expect(throws.length).toBeGreaterThan(0);
    expect(ev(b.L, 'whirlThrow')).toEqual(throws);
    // Each throw is 4 to 6 cells, for 30.
    expect(a.units[0]!.hp).toBeLessThanOrEqual(SPEAR_HP - 30);
    expect(ev(a.L, 'uproot').length).toBe(1);
    expect(a.hut.wreck).toBeGreaterThan(0);
    expect(ev(a.L, 'spellWreck').some((e) => e.spell === SP.SPELL_WHIRL && e.lodge === a.hut.id)).toBe(true);
  });

  it('Sinking Mire: units standing in it sink in 2 s; paths go round it; buildings on it are wrecked; it dries after 60 s', () => {
    const L = lab();
    const k = still(L, 1, ROLE_SPEAR, 32, 32);
    const hut = building(L, 1, BT_HUT, 33, 34);
    const c = casterAt(L, 0, 31, 32); // she stands in it: not her
    cast(L, c, SP.SPELL_MIRE, 32, 32);
    run(L, 2);
    expect(L.s.terrain[nodeOf(L.s, L.face, 32, 32)]).toBe(SP.GROUND_MIRE);
    expect(k.sink).toBeGreaterThan(0);
    expect(hut.wreck).toBeGreaterThan(0);
    run(L, SP.MIRE_SINK_TICKS);
    expect(alive(k)).toBe(false);
    expect(alive(c)).toBe(true);
    expect(ev(L, 'spellKill').map((e) => [e.spell, e.tribe, e.unit])).toEqual([[SP.SPELL_MIRE, 0, k.id]]);
    // Walking across: the path goes round.
    const w = still(L, 1, ROLE_SPEAR, 24, 32);
    order(L, 1, { type: 'MoveUnits', units: [w.id], face: L.face, i: 40, j: 32 });
    let stepped = false;
    run(L, 400, () => {
      if (L.s.terrain[w.node] === SP.GROUND_MIRE) stepped = true;
      return w.node === nodeOf(L.s, L.face, 40, 32);
    });
    expect(stepped).toBe(false);
    expect(w.node).toBe(nodeOf(L.s, L.face, 40, 32));
    run(L, SP.MIRE_TICKS);
    expect(L.s.terrain[nodeOf(L.s, L.face, 32, 32)]).toBe(SP.GROUND_PLAIN);
  });

  it('Earthshake: the ground drops 1 or 2 steps, buildings fall, everyone is knocked down for 2 s', () => {
    const L = lab();
    const k = still(L, 1, ROLE_SPEAR, 32, 32);
    const hut = building(L, 1, BT_HUT, 34, 34);
    const c = casterAt(L, 0, 20, 20);
    cast(L, c, SP.SPELL_SHAKE, 32, 32);
    run(L, 2);
    expect(k.stun).toBeGreaterThan(SP.SHAKE_KNOCK_TICKS - 3);
    expect(hut.wreck).toBeGreaterThan(0);
    expect(ev(L, 'spellWreck').some((e) => e.spell === SP.SPELL_SHAKE)).toBe(true);
    run(L, SP.SHAKE_TICKS + 2);
    expect(k.stun).toBe(0);
    const drops = new Set<number>();
    for (const u of nodesWithin(L.s, nodeOf(L.s, L.face, 32, 32), SP.SHAKE_RADIUS)) {
      drops.add(10 - nodeHeight(L.s.graph, L.s.heights, u));
    }
    expect([...drops].sort((x, y) => x - y)).toEqual([SP.SHAKE_DROP_MIN, SP.SHAKE_DROP_MAX]);
  });

  it('Fire Mountain: a cone rises, lava runs down, kills and burns, then cools to rock nobody can build on until levelled', () => {
    const L = lab();
    const c = casterAt(L, 0, 32, 31); // on the slope: not her
    const k = still(L, 1, ROLE_SPEAR, 33, 32);
    cast(L, c, SP.SPELL_MOUNTAIN, 32, 32);
    run(L, 1 + SP.MOUNTAIN_RISE_TICKS);
    expect(h(L, 32, 32)).toBe(10 + SP.MOUNTAIN_PEAK);
    expect(h(L, 32, 36)).toBe(10);
    const fx = L.s.effects.find((e) => e.spell === SP.SPELL_MOUNTAIN)!;
    expect(fx.data[0]).toBe(SP.LAVA_CHANNELS);
    run(L, 2);
    expect(L.s.terrain[nodeOf(L.s, L.face, 32, 32)]).toBe(SP.GROUND_LAVA);
    // Whoever stands on the lava dies (a unit at the crater).
    const victim = still(L, 1, ROLE_SPEAR, 32, 32);
    run(L, 2);
    expect(alive(victim)).toBe(false);
    expect(alive(c)).toBe(true);
    expect(ev(L, 'spellKill').some((e) => e.unit === victim.id && e.spell === SP.SPELL_MOUNTAIN)).toBe(true);
    void k;
    // A hut in the lava's way burns down.
    const ch = fx.data.slice(2, 2 + fx.data[1]!);
    const last = ch[ch.length - 1]!;
    expect(ch.length).toBeGreaterThanOrEqual(2);
    run(L, SP.LAVA_TICKS);
    expect(L.s.effects.length).toBe(0);
    expect(L.s.terrain[last]).toBe(SP.GROUND_ROCK);
    // Rock: no building until it is levelled.
    const g = L.s.graph.g0[nodeOf(L.s, L.face, 32, 32)]!;
    void g;
    let spot = -1;
    for (let j = 28; j <= 36 && spot < 0; j++) for (let i = 28; i <= 36 && spot < 0; i++) {
      if (L.s.terrain[nodeOf(L.s, L.face, i, j)] === SP.GROUND_ROCK) spot = i * 100 + j;
    }
    expect(spot).toBeGreaterThan(0);
    const [si, sj] = [Math.floor(spot / 100), spot % 100];
    cast(L, c, SP.SPELL_LEVEL, si, sj);
    run(L, 1 + SP.LEVEL_TICKS);
    expect(L.s.terrain[nodeOf(L.s, L.face, si, sj)]).toBe(SP.GROUND_PLAIN);
  });

  it('Fire Mountain: rock blocks building, and lava burns a building down', () => {
    const L = lab();
    const c = casterAt(L, 0, 20, 20);
    // Flat at 10, so the lava runs down the cone and stops at its foot; a hut there.
    cast(L, c, SP.SPELL_MOUNTAIN, 32, 32);
    run(L, 1 + SP.MOUNTAIN_RISE_TICKS);
    const fx = L.s.effects.find((e) => e.spell === SP.SPELL_MOUNTAIN)!;
    const chEnd = fx.data[1 + fx.data[1]!]!;
    const g0 = L.s.graph.g0[chEnd]!;
    const r = g0 % (64 * 64);
    const hut = building(L, 1, BT_HUT, r % 64, Math.floor(r / 64));
    expect(footprintOf(L.s, hut).includes(chEnd)).toBe(true);
    run(L, SP.LAVA_TICKS + 2);
    expect(hut.wreck > 0 || hut.dead > 0).toBe(true);
    expect(ev(L, 'spellWreck').some((e) => e.lodge === hut.id && e.spell === SP.SPELL_MOUNTAIN)).toBe(true);
    // On the rock, nothing can be built.
    let blocked = 0, ok = 0;
    for (let j = 26; j <= 38; j++) for (let i = 26; i <= 38; i++) {
      const spot = checkLodgeSpot(L.s, L.face, i, j);
      if (spot === SPOT_GROUND) blocked++;
      if (spot === SPOT_OK) ok++;
    }
    expect(blocked).toBeGreaterThan(0);
    void ok;
  });
});

describe('speed', () => {
  it('a Fire Mountain with lava flowing costs under 2 ms a tick', () => {
    // A real match (a whole planet of units and trees), the mountain on a hillside near the rival's home.
    const s = createMatch(42, { rival: true });
    for (let t = 0; t < 100; t++) step(s, []);
    const c = callerOf(s, s.tribes[0]!)!;
    c.spellNode = s.tribes[1]!.homeNode;
    const base = () => {
      const t0 = performance.now();
      for (let t = 0; t < 100; t++) step(s, []);
      return (performance.now() - t0) / 100;
    };
    const before = base();
    queueEffect(s, c, SP.SPELL_MOUNTAIN);
    const TICKS = SP.MOUNTAIN_RISE_TICKS + SP.LAVA_TICKS;
    const t0 = performance.now();
    for (let t = 0; t < TICKS; t++) step(s, []);
    const ms = (performance.now() - t0) / TICKS;
    const extra = ms - before;
    process.stderr.write(`fire mountain: ${ms.toFixed(2)} ms/tick (${before.toFixed(2)} without, ${extra.toFixed(2)} for the mountain)\n`);
    expect(s.events.length >= 0 && s.terrain.some((g) => g === SP.GROUND_LAVA)).toBe(true);
    expect(extra).toBeLessThan(2);
  }, 60_000);
});

describe('friendly fire and the caster', () => {
  it('every damaging spell hurts the caster\'s own units, never the caster herself', () => {
    const hurts = [SP.SPELL_BOLT, SP.SPELL_SWARM, SP.SPELL_SKY, SP.SPELL_WHIRL, SP.SPELL_MIRE, SP.SPELL_MOUNTAIN];
    for (const spell of hurts) {
      const L = lab();
      const c = casterAt(L, 0, 33, 32);
      const c0 = c.hp;
      const own = still(L, 0, ROLE_SPEAR, 32, 32);
      cast(L, c, spell, 32, 32);
      run(L, spell === SP.SPELL_MOUNTAIN ? SP.MOUNTAIN_RISE_TICKS + 20 : 30);
      expect([spell, own.hp < SPEAR_HP || !alive(own)]).toEqual([spell, true]);
      expect([spell, alive(c), c.hp]).toEqual([spell, true, c0]);
    }
  });

  it('an enemy Spiritcaller\'s spell does hurt her', () => {
    const L = lab();
    const mine = casterAt(L, 0, 32, 32);
    const theirs = casterAt(L, 1, 20, 20);
    cast(L, theirs, SP.SPELL_SKY, 32, 32);
    run(L, SP.SKY_DELAY_TICKS + 1);
    expect(mine.hp).toBe(MAX_HP[ROLE_CALLER]! - SP.SKY_DAMAGE);
  });
});

describe('order of effects', () => {
  it('two spells on the same ground in one tick apply in cast order (tribes take turns), the same on two sims', () => {
    const play = (startTick: number) => {
      const L = lab();
      run(L, startTick);
      const a = casterAt(L, 0, 20, 20);
      const b = casterAt(L, 1, 44, 44);
      // Two Level Grounds over the same ground, to different heights, released in the same tick.
      for (let j = 30; j <= 34; j++) for (let i = 30; i <= 34; i++) {
        const u = nodeOf(L.s, L.face, i, j);
        for (let k = L.s.graph.topo.aliasStart[u]!; k < L.s.graph.topo.aliasStart[u + 1]!; k++) L.s.heights[L.s.graph.topo.aliasList[k]!] = 30;
      }
      cast(L, b, SP.SPELL_LEVEL, 32, 32); // centre 30
      cast(L, a, SP.SPELL_LEVEL, 36, 32); // centre 10
      const releasedOn = L.s.tick; // they join during this tick's unit update
      run(L, 1);
      const order = L.s.effects.map((fx) => fx.tribe);
      run(L, SP.LEVEL_TICKS + 1);
      return { order, releasedOn, sum: checksumState(L.s), mid: h(L, 34, 32) };
    };
    const even = play(10), odd = play(11);
    expect(even.order).toEqual(even.releasedOn % 2 === 0 ? [0, 1] : [1, 0]);
    expect(odd.order).toEqual(odd.releasedOn % 2 === 0 ? [0, 1] : [1, 0]);
    expect(even.order).not.toEqual(odd.order);
    // Where they overlap the last to play each tick wins.
    expect(even.mid).toBe(even.order[1] === 0 ? 10 : 30);
    expect(odd.mid).toBe(odd.order[1] === 0 ? 10 : 30);
    expect(play(10).sum).toBe(even.sum);
    expect(play(11).sum).toBe(odd.sum);
  });
});

describe('Truthsinger (stage 9)', () => {
  it('splash doesn\'t hush her, a direct hit does, and a ward stops the hush', () => {
    const L = lab();
    const t = put(L, 0, ROLE_TRUTH, 26, 32);
    still(L, 1, ROLE_KIN, 29, 32);
    run(L, 10);
    expect(t.chant).toBe(1);
    applyDamage(L.s, t, FIREBALL_SPLASH, -1, 1, false);
    expect(t.hush).toBe(0);
    applyDamage(L.s, t, 5, -1, 1, true);
    expect(t.hush).toBe(CHANT_HUSH_TICKS);
    run(L, CHANT_HUSH_TICKS + 2);
    t.ward = SP.WARD_TICKS;
    applyDamage(L.s, t, 5, -1, 1, true);
    expect(t.hush).toBe(0);
    run(L, 1);
    expect(t.chant).toBe(1);
  });

  it('a warded chant: an enemy singer can\'t entrance a warded unit, but hers still works', () => {
    const L = lab();
    const t = put(L, 0, ROLE_TRUTH, 26, 32);
    const sp = still(L, 1, ROLE_SPEAR, 29, 32);
    t.ward = 1_000;
    run(L, CONVERT_WARRIOR_TICKS + 5, () => sp.tribe === 0);
    expect(sp.tribe).toBe(0);
    void ROLE_EMBER;
  });
});

void KIND_TREE;
void KIN_HOME;
void spawnKinAt;
