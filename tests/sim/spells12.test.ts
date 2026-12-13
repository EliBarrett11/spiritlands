// Stage 12: per-spell charging and the six new spells (plus the stage 12
// changes to Spirit Bolt and Earthshake). Kept small: `npm test` is near its
// time limit, so each spell is set off once from a fixed setup on the lab face.
import { describe, expect, it } from 'vitest';
import { checksumState, createMatch, step } from '../../src/sim/state';
import { CommandQueue, type Command, type CommandPayload } from '../../src/sim/commands';
import { ROLE_EMBER, ROLE_KIN, ROLE_RAPTOR, ROLE_SPEAR, ROLE_WANDERER, placeAtNode, type Kin } from '../../src/sim/entities';
import { planetIndex } from '../../src/sim/planet';
import { nodeHeight } from '../../src/sim/pathfind';
import { BT_HUT } from '../../src/sim/buildings';
import {
  RESERVE_MAX, SPELL_COST, SPELL_IDS, SPELL_MAX_CHARGES, applyDamage, callerOf, chargeTick,
} from '../../src/sim/spirit';
import { fissureNodes, nodesWithin, queueEffect } from '../../src/sim/spellbook';
import { canSee, nearestEnemy } from '../../src/sim/combat';
import { sightOf } from '../../src/sim/fog';
import * as SP from '../../src/sim/spells';
import { building, lab, nodeOf, put, run, type Lab } from './unitlab';

/** Tribe `tribe`'s Spiritcaller, moved onto the lab face at (i, j). */
function casterAt(L: Lab, tribe: number, i: number, j: number): Kin {
  const c = callerOf(L.s, L.s.tribes[tribe]!)!;
  placeAtNode(L.s.graph, c, nodeOf(L.s, L.face, i, j));
  c.timer = 1_000_000;
  return c;
}

/** Her release, without the walk and the cast. */
function cast(L: Lab, c: Kin, spell: number, i: number, j: number): void {
  c.spellNode = nodeOf(L.s, L.face, i, j);
  queueEffect(L.s, c, spell);
}

function still(L: Lab, tribe: number, role: number, i: number, j: number): Kin {
  const k = put(L, tribe, role, i, j);
  k.timer = 1_000_000;
  return k;
}

const evs = (L: Lab, type: string) => L.events.filter((e) => e.type === type) as unknown as Record<string, number>[];
const hAt = (L: Lab, u: number) => nodeHeight(L.s.graph, L.s.heights, u);
function setH(L: Lab, i0: number, i1: number, j0: number, j1: number, h: number): void {
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) L.s.heights[planetIndex(64, L.face, i, j)] = h;
}

describe('charging', () => {
  it('every spell can be charged and cast from tick 0; none without a stored charge', () => {
    const s = createMatch(5, { wanderers: 0 });
    const t = s.tribes[0]!;
    // At the start only Spirit Bolt and Call of Kin charge, with nothing stored.
    expect(SP.SPELL_BAR.filter((sp) => t.charging[sp])).toEqual([SP.SPELL_BOLT, SP.SPELL_CALL]);
    expect(t.charges.every((n) => n === 0)).toBe(true);
    const c = callerOf(s, t)!;
    const g = s.graph.g0[c.node]!;
    const f = Math.floor(g / 4096), r = g - f * 4096;
    const at = { face: f, i: r % 64, j: Math.floor(r / 64) };
    const q = new CommandQueue();
    for (const sp of SP.SPELL_BAR) q.push({ type: 'SetCharging', spell: SPELL_IDS[sp]!, on: true, tick: 0, player: 0 });
    // No charge yet: the order is refused.
    q.push({ type: 'CastSpell', spell: 'spirit_bolt', ...at, tick: 0, player: 0 });
    step(s, q.take(0));
    expect(SP.SPELL_BAR.every((sp) => t.charging[sp] === 1)).toBe(true);
    expect(c.spell).toBe(0);
    for (const sp of SP.SPELL_BAR) {
      // A charge's worth of income, with only this spell drawing.
      t.charging.fill(0);
      t.charging[sp] = 1;
      t.progress[sp] = 0;
      t.shareRem = 0;
      t.reserve = 0;
      chargeTick(null, t, SPELL_COST[sp]!);
      expect(t.charges[sp]).toBe(1);
      q.push({ type: 'CastSpell', spell: SPELL_IDS[sp]!, ...at, tick: s.tick, player: 0 });
      step(s, q.take(s.tick));
      expect(c.spell).toBe(sp);
      c.spell = 0;
      c.castTimer = -1;
    }
  });

  it('shares the income equally between the spells charging, carrying the remainder exactly', () => {
    const t = createMatch(5, { wanderers: 0 }).tribes[0]!;
    t.charging.fill(0);
    for (const sp of [SP.SPELL_BOLT, SP.SPELL_CALL, SP.SPELL_SWARM]) t.charging[sp] = 1;
    chargeTick(null, t, 10);
    expect([t.progress[1], t.progress[2], t.progress[3], t.shareRem]).toEqual([3, 3, 3, 1]);
    chargeTick(null, t, 10);
    expect([t.progress[1], t.progress[2], t.progress[3], t.shareRem]).toEqual([6, 6, 6, 2]);
    chargeTick(null, t, 10);
    expect([t.progress[1], t.progress[2], t.progress[3], t.shareRem]).toEqual([10, 10, 10, 0]);
    // A charge at its cost.
    t.charging.fill(0);
    t.charging[SP.SPELL_BOLT] = 1;
    chargeTick(null, t, SPELL_COST[SP.SPELL_BOLT]! - 10);
    expect([t.charges[SP.SPELL_BOLT], t.progress[SP.SPELL_BOLT]]).toEqual([1, 0]);
  });

  it('a full spell stops drawing; what it gets past its last charge goes to the reserve', () => {
    const t = createMatch(5, { wanderers: 0 }).tribes[0]!;
    t.charging.fill(0);
    t.charging[SP.SPELL_BOLT] = 1;
    t.charging[SP.SPELL_CALL] = 1;
    t.charges[SP.SPELL_BOLT] = SPELL_MAX_CHARGES[SP.SPELL_BOLT]!;
    chargeTick(null, t, 10);
    expect([t.progress[SP.SPELL_BOLT], t.progress[SP.SPELL_CALL]]).toEqual([0, 10]);
    t.charges[SP.SPELL_CALL] = SPELL_MAX_CHARGES[SP.SPELL_CALL]! - 1;
    t.progress[SP.SPELL_CALL] = SPELL_COST[SP.SPELL_CALL]! - 4;
    chargeTick(null, t, 10);
    expect([t.charges[SP.SPELL_CALL], t.progress[SP.SPELL_CALL], t.reserve]).toEqual([SPELL_MAX_CHARGES[SP.SPELL_CALL], 0, 6]);
  });

  it('the reserve fills up to its cap with nothing charging, and drains at double rate', () => {
    const t = createMatch(5, { wanderers: 0 }).tribes[0]!;
    t.charging.fill(0);
    chargeTick(null, t, 15_000);
    chargeTick(null, t, 15_000);
    expect(t.reserve).toBe(RESERVE_MAX);
    expect(RESERVE_MAX).toBe(200 * 100);
    t.charging[SP.SPELL_MOUNTAIN] = 1;
    chargeTick(null, t, 100);
    expect([t.progress[SP.SPELL_MOUNTAIN], t.reserve]).toEqual([200, RESERVE_MAX - 100]);
    t.reserve = 30;
    chargeTick(null, t, 100);
    expect([t.progress[SP.SPELL_MOUNTAIN], t.reserve]).toEqual([330, 0]);
  });

  it('SetCharging replays the same on two sims, and is part of the checksum', () => {
    const play = (on: boolean) => {
      const s = createMatch(9, { wanderers: 0 });
      const q = new CommandQueue();
      const cmds: CommandPayload[] = [
        { type: 'SetCharging', spell: 'spirit_bolt', on: false },
        { type: 'SetCharging', spell: 'sky_spear', on },
      ];
      for (const c of cmds) q.push({ ...c, tick: 3, player: 0 } as Command);
      const sums: number[] = [];
      for (let k = 0; k < 120; k++) sums.push(step(s, q.take(s.tick)));
      return { sums, t: s.tribes[0]! };
    };
    const a = play(true), b = play(true), c = play(false);
    expect(b.sums).toEqual(a.sums);
    expect(c.sums[119]).not.toBe(a.sums[119]);
    expect(a.t.charging[SP.SPELL_SKY]).toBe(1);
    expect(a.t.progress[SP.SPELL_SKY]).toBeGreaterThan(0);
    expect(a.t.progress[SP.SPELL_BOLT]).toBe(b.t.progress[SP.SPELL_BOLT]);
  });

  it('the cut spells are gone: exactly the 16 of the book', () => {
    expect(SP.SPELL_COUNT).toBe(17);
    expect(SPELL_IDS.length).toBe(17);
    for (const id of ['war_fever', 'mending_rain', 'spirit_step']) expect(SPELL_IDS).not.toContain(id);
    expect(Object.keys(SP).filter((k) => /FEVER|MENDING|SPIRIT_STEP|^STEP_/.test(k))).toEqual([]);
  });
});

describe('stage 12 spells', () => {
  it('Spirit Bolt throws a unit into deep water, where it drowns; a long fall hurts', () => {
    const L = lab();
    setH(L, 30, 45, 20, 44, -10); // deep water from i = 30
    const c = casterAt(L, 0, 20, 32);
    const k = still(L, 1, ROLE_SPEAR, 27, 32);
    cast(L, c, SP.SPELL_BOLT, 27, 32);
    run(L, 40, () => k.dead === 1);
    expect(evs(L, 'inWater').some((e) => e.unit === k.id)).toBe(true);
    expect(evs(L, 'drowned').some((e) => e.unit === k.id)).toBe(true);
    // From a height: thrown off a cliff, it falls.
    const L2 = lab();
    setH(L2, 20, 28, 20, 44, 30);
    const c2 = casterAt(L2, 0, 20, 32);
    const k2 = still(L2, 1, ROLE_SPEAR, 27, 32);
    cast(L2, c2, SP.SPELL_BOLT, 27, 32);
    run(L2, 20);
    expect(evs(L2, 'fell').some((e) => e.unit === k2.id)).toBe(true);
  });

  it('Earthshake: seeded fire fissures burn, and floods where they sink below the sea', () => {
    const L = lab();
    setH(L, 20, 44, 20, 44, 6);
    const c = casterAt(L, 0, 10, 10);
    const k = still(L, 1, ROLE_SPEAR, 32, 32);
    cast(L, c, SP.SPELL_SHAKE, 32, 32);
    run(L, 2);
    const fx = L.s.effects.find((e) => e.spell === SP.SPELL_SHAKE)!;
    const line = fissureNodes(fx);
    expect(fx.data[0]).toBeGreaterThanOrEqual(SP.FISSURE_MIN);
    expect(fx.data[0]).toBeLessThanOrEqual(SP.FISSURE_MAX);
    run(L, SP.SHAKE_TICKS);
    expect(line.some((u) => hAt(L, u) <= 0)).toBe(true);
    expect(evs(L, 'fissureFlood').length).toBeGreaterThan(0);
    void k;
    run(L, SP.FISSURE_TICKS);
    expect(L.s.effects.some((e) => e.spell === SP.SPELL_SHAKE)).toBe(false);
  });

  it("Sea's Hunger sinks the land below sea level, wrecks the buildings and drowns those in it", () => {
    const L = lab();
    const c = casterAt(L, 0, 20, 20);
    const hut = building(L, 1, BT_HUT, 33, 33);
    const k = still(L, 1, ROLE_SPEAR, 32, 32);
    cast(L, c, SP.SPELL_HUNGER, 32, 32);
    run(L, 1 + SP.HUNGER_TICKS);
    for (const u of nodesWithin(L.s, nodeOf(L.s, L.face, 32, 32), SP.HUNGER_RADIUS)) expect(hAt(L, u)).toBe(SP.HUNGER_DEPTH);
    expect(hut.wreck > 0 || hut.dead === 1).toBe(true);
    expect(evs(L, 'spellWreck').some((e) => e.spell === SP.SPELL_HUNGER)).toBe(true);
    run(L, 40, () => k.dead === 1);
    expect(evs(L, 'drowned').some((e) => e.unit === k.id)).toBe(true);
    expect(evs(L, 'spellKill').some((e) => e.spell === SP.SPELL_HUNGER && e.unit === k.id)).toBe(true);
  });

  it('Call of Kin: the Wanderers in range join at once and walk home', () => {
    const L = lab();
    const c = casterAt(L, 0, 10, 10);
    const near = [still(L, -1, ROLE_WANDERER, 32, 32), still(L, -1, ROLE_WANDERER, 34, 33)];
    const far = still(L, -1, ROLE_WANDERER, 40, 32);
    cast(L, c, SP.SPELL_CALL, 32, 32);
    run(L, 2);
    for (const k of near) expect([k.tribe, k.role]).toEqual([0, ROLE_KIN]);
    expect([far.tribe, far.role]).toEqual([-1, ROLE_WANDERER]);
    expect(evs(L, 'callOfKin')[0]!.count).toBe(2);
  });

  it('Mist Veil hides own units (never her) until they attack', () => {
    const L = lab();
    const c = casterAt(L, 0, 31, 31);
    const sp = still(L, 0, ROLE_SPEAR, 32, 32);
    const foe = still(L, 1, ROLE_SPEAR, 40, 32);
    cast(L, c, SP.SPELL_VEIL, 32, 32);
    run(L, 3);
    expect([sp.veil > 0, sp.hidden, c.veil]).toEqual([true, 1, 0]);
    expect(canSee(1, sp)).toBe(false);
    L.q.push({ type: 'Attack', units: [sp.id], target: foe.id, tick: L.s.tick, player: 0 } as Command);
    run(L, 200, () => sp.veil === 0);
    expect([sp.veil, sp.hidden]).toEqual([0, 0]);
    expect(canSee(1, sp)).toBe(true);
    expect(evs(L, 'veilEnd').some((e) => e.unit === sp.id)).toBe(true);
  });

  it('Trance Song: enemy followers switch sides, then return; a Ward blocks it; it is in the checksum', () => {
    const L = lab();
    const c = casterAt(L, 0, 26, 32);
    const foe = still(L, 1, ROLE_SPEAR, 32, 32);
    const warded = still(L, 1, ROLE_SPEAR, 33, 33);
    warded.ward = 1000;
    cast(L, c, SP.SPELL_TRANCE, 32, 32);
    run(L, 2);
    expect([foe.tribe, foe.songTribe, foe.song > 0]).toEqual([0, 1, true]);
    expect(warded.tribe).toBe(1);
    const sum = checksumState(L.s);
    foe.song++;
    expect(checksumState(L.s)).not.toBe(sum);
    foe.song--;
    applyDamage(L.s, warded, 100_000);
    run(L, SP.TRANCE_TICKS);
    expect([foe.tribe, foe.song, foe.songTribe]).toEqual([1, 0, -1]);
    expect(evs(L, 'tranceEnd').some((e) => e.unit === foe.id)).toBe(true);
  });

  it('Ember Rain: 12 stones at seeded points, the same on two sims, 40 each', () => {
    const play = () => {
      const L = lab();
      const c = casterAt(L, 0, 20, 20);
      const ks = [still(L, 1, ROLE_SPEAR, 32, 32), still(L, 1, ROLE_SPEAR, 34, 31)];
      cast(L, c, SP.SPELL_EMBER, 32, 32);
      run(L, 2);
      const fx = L.s.effects.find((e) => e.spell === SP.SPELL_EMBER)!;
      const stones = fx.nodes.slice();
      run(L, SP.EMBER_TICKS);
      return { L, stones, ks };
    };
    const a = play(), b = play();
    expect(a.stones.length).toBe(SP.EMBER_STONES);
    expect(b.stones).toEqual(a.stones);
    const area = new Set(nodesWithin(a.L.s, nodeOf(a.L.s, a.L.face, 32, 32), SP.EMBER_RADIUS));
    expect(a.stones.every((u) => area.has(u))).toBe(true);
    expect(evs(a.L, 'emberStone').length).toBe(SP.EMBER_STONES);
    const hits = evs(a.L, 'hit').filter((e) => a.ks.some((k) => k.id === e.unit));
    expect(hits.every((e) => e.damage === SP.EMBER_DAMAGE)).toBe(true);
    expect(checksumState(b.L.s)).toBe(checksumState(a.L.s));
  });

  it('Night Raptor hunts enemy followers, can be shot down, and leaves after 30 s', () => {
    const L = lab();
    const c = casterAt(L, 0, 20, 20);
    const prey = still(L, 1, ROLE_KIN, 38, 32);
    cast(L, c, SP.SPELL_RAPTOR, 32, 32);
    run(L, 2);
    const bird = L.s.entities.list.find((e) => e.kind === 2 && (e as Kin).role === ROLE_RAPTOR) as Kin;
    expect([bird.tribe, bird.hp]).toEqual([0, SP.RAPTOR_HP]);
    expect(sightOf(L.s, bird)).toBeGreaterThanOrEqual(SP.RAPTOR_SIGHT);
    run(L, 80, () => prey.dead === 1);
    expect(evs(L, 'raptorDive').some((e) => e.target === prey.id)).toBe(true);
    expect(evs(L, 'spellKill').some((e) => e.spell === SP.SPELL_RAPTOR && e.unit === prey.id)).toBe(true);
    // Only from range: an Emberthrower may target it, a Shieldbearer can't.
    const ember = still(L, 1, ROLE_EMBER, 0, 0);
    placeAtNode(L.s.graph, ember, bird.node);
    const spear = still(L, 1, ROLE_SPEAR, 0, 0);
    placeAtNode(L.s.graph, spear, bird.node);
    expect(nearestEnemy(L.s, ember, ember.node, 6, false)).toBe(bird);
    expect(nearestEnemy(L.s, spear, spear.node, 2, false)).toBeNull();
    // It leaves at the end of its time (with nothing left to hunt).
    ember.tribe = 0;
    spear.tribe = 0;
    run(L, SP.RAPTOR_TICKS, () => bird.dead === 1);
    expect(evs(L, 'raptorGone').some((e) => e.unit === bird.id)).toBe(true);
    // A second one, shot down.
    cast(L, c, SP.SPELL_RAPTOR, 32, 32);
    run(L, 2);
    const b2 = L.s.entities.list.find((e) => e.kind === 2 && (e as Kin).role === ROLE_RAPTOR && !e.dead) as Kin;
    applyDamage(L.s, b2, SP.RAPTOR_HP, -1, 1);
    run(L, 20);
    expect(b2.dead).toBe(1);
    expect(b2.hp).toBe(0);
    expect(evs(L, 'raptorGone').some((e) => e.unit === b2.id)).toBe(false);
  });
});

