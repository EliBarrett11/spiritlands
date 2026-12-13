// Stage 8: the four warriors, the Lookout Tower, and the rules that tie them
// together. Each fight is on a flat lab face, set up by hand, and must end
// the same way every time.
import { describe, expect, it } from 'vitest';
import { createMatch, step, checksumState } from '../../src/sim/state';
import { planetIndex } from '../../src/sim/planet';
import { type Command } from '../../src/sim/commands';
import {
  KIND_KIN, placeAtNode, ROLE_CALLER, ROLE_EMBER, ROLE_KIN, ROLE_SHADE, ROLE_SPEAR, ROLE_TRUTH, type Kin, type Lodge,
} from '../../src/sim/entities';
import { KIN_SABOTAGE, KIN_TOWER, type SimEvent, stepsChord2 } from '../../src/sim/kin';
import { chord2 } from '../../src/sim/topology';
import { BT_HUT, BT_TOWER, BUILDING_TYPES } from '../../src/sim/buildings';
import { applyDamage, callerOf, fillCharges, MAX_HP } from '../../src/sim/spirit';
import { MELEE_TENTHS, nearestEnemy, prepareCombat } from '../../src/sim/combat';
import { footprintOf } from '../../src/sim/lodges';
import {
  CHANT_HUSH_TICKS, CHANT_RANGE, CONVERT_KIN_TICKS, CONVERT_WARRIOR_TICKS, EMBER_HP, EMBER_RANGE, EMBER_RELOAD_TICKS,
  EMBER_SPEED, EMBER_SWAT, FIREBALL_DAMAGE, FIREBALL_SPLASH, SABOTAGE_TICKS, SHADE_DAMAGE, SHADE_HP, SHADE_SPEED,
  SPEAR_DAMAGE, SPEAR_HP, TOWER_DROP_PERCENT, TOWER_EMBER_BONUS, TRUTH_HP, TRUTH_SPEED, TRUTH_SWAT, UNITS, convertTicks,
} from '../../src/sim/units';
import { RivalAI } from '../../src/ai/rival';
import { alive, building, describeUnits, lab, nodeOf, order, put, run, type Lab } from './unitlab';

const events = <T extends SimEvent['type']>(L: Lab, type: T) => L.events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

describe('the unit table', () => {
  it('holds the numbers from the design', () => {
    expect([SPEAR_HP, SPEAR_DAMAGE, UNITS[ROLE_SPEAR]!.speed]).toEqual([200, 12, 100]);
    expect([EMBER_HP, EMBER_SPEED, EMBER_RANGE, EMBER_RELOAD_TICKS, FIREBALL_DAMAGE, FIREBALL_SPLASH, EMBER_SWAT]).toEqual([150, 90, 6, 25, 18, 8, 4]);
    expect([TRUTH_HP, TRUTH_SPEED, CHANT_RANGE, TRUTH_SWAT, CONVERT_KIN_TICKS, CONVERT_WARRIOR_TICKS, CHANT_HUSH_TICKS]).toEqual([120, 90, 4, 4, 40, 60, 20]);
    expect([SHADE_HP, SHADE_SPEED, SHADE_DAMAGE, SABOTAGE_TICKS]).toEqual([120, 110, 10, 60]);
    for (const r of [ROLE_SPEAR, ROLE_EMBER, ROLE_TRUTH, ROLE_SHADE]) expect(MAX_HP[r]).toBe(UNITS[r]!.hp);
    expect(UNITS[ROLE_SPEAR]!.strong).toEqual([ROLE_SHADE, ROLE_TRUTH, ROLE_EMBER]);
    expect(UNITS[ROLE_EMBER]!.strong).toEqual([ROLE_SPEAR]);
    expect(UNITS[ROLE_TRUTH]!.strong).toEqual([ROLE_SPEAR, ROLE_KIN]);
    expect(UNITS[ROLE_SHADE]!.strong).toEqual([ROLE_EMBER]);
    expect([ROLE_KIN, ROLE_SPEAR, ROLE_SHADE, ROLE_EMBER, ROLE_TRUTH, ROLE_CALLER].map(convertTicks)).toEqual([40, 60, 60, 0, 0, 0]);
  });
});

/** Two lines of units facing each other `gap` cells apart; runs until one side is gone. Returns "ticks:a|b" and the winner. */
function fight(blue: number[], red: number[], gap: number, max = 3000): { text: string; winner: number } {
  const L = lab();
  const a = blue.map((r, k) => put(L, 0, r, 26, 28 + k * 2));
  const b = red.map((r, k) => put(L, 1, r, 26 + gap, 28 + k * 2));
  order(L, 0, { type: 'Attack', units: a.map((k) => k.id), target: b[0]!.id });
  order(L, 1, { type: 'Attack', units: b.map((k) => k.id), target: a[0]!.id });
  // A unit can change sides (chant), so the sides are counted by tribe at the end.
  const all = [...a, ...b];
  const side = (t: number) => all.filter((k) => alive(k) && k.tribe === t).length;
  const t = run(L, max, () => side(0) === 0 || side(1) === 0);
  return { text: `${t}:${describeUnits(a)}|${describeUnits(b)}`, winner: side(0) === 0 ? 1 : side(1) === 0 ? 0 : -1 };
}

describe('pairings (fixed small fights, exact and repeatable)', () => {
  it('3 Spearbearers charging 3 Emberthrowers win', () => {
    const r = fight([ROLE_SPEAR, ROLE_SPEAR, ROLE_SPEAR], [ROLE_EMBER, ROLE_EMBER, ROLE_EMBER], 5);
    expect(r.winner).toBe(0);
    expect(fight([ROLE_SPEAR, ROLE_SPEAR, ROLE_SPEAR], [ROLE_EMBER, ROLE_EMBER, ROLE_EMBER], 5).text).toBe(r.text);
    // (Stage 10: the two untouched survivors heal 8 hp in the 10 s after the last blow at them.)
    // (Stage 11: the three no longer charge into one spot; they spread round their targets.)
    expect(r.text).toMatchInlineSnapshot(`"235:0:38,0:100,0:152|dead,dead,dead"`);
  });

  it('2 Truthsingers against 4 Spearbearers win them over', () => {
    const r = fight([ROLE_TRUTH, ROLE_TRUTH], [ROLE_SPEAR, ROLE_SPEAR, ROLE_SPEAR, ROLE_SPEAR], 6);
    expect(r.winner).toBe(0);
    expect(fight([ROLE_TRUTH, ROLE_TRUTH], [ROLE_SPEAR, ROLE_SPEAR, ROLE_SPEAR, ROLE_SPEAR], 6).text).toBe(r.text);
    expect(r.text).toMatchInlineSnapshot(`"190:0:120,0:120|0:200,0:128,dead,0:200"`);
  });

  it('an Emberthrower beats a Truthsinger, and a Spearbearer beats a Shade', () => {
    const a = fight([ROLE_EMBER], [ROLE_TRUTH], 6);
    const b = fight([ROLE_SPEAR], [ROLE_SHADE], 3);
    expect([a.winner, b.winner]).toEqual([0, 0]);
    // (Stage 10: fireballs thrown up close fly 6 ticks, not 8, so fewer miss the walking Truthsinger.)
    // (Stage 11: unit spacing, 304 ticks, was 301.)
    expect(`${a.text} ${b.text}`).toMatchInlineSnapshot(`"304:0:58|dead 106:0:100|dead"`);
  });

  it('a Shade beats an Emberthrower and a Truthsinger', () => {
    const a = fight([ROLE_SHADE], [ROLE_EMBER], 3);
    const b = fight([ROLE_SHADE], [ROLE_TRUTH], 3);
    expect([a.winner, b.winner]).toEqual([0, 0]);
    expect(`${a.text} ${b.text}`).toMatchInlineSnapshot(`"180:0:68|dead 126:0:76|dead"`);
  });

  it('2 Shades sabotage an unguarded hut: it burns for half its health', () => {
    const go = () => {
      const L = lab();
      const hut = building(L, 1, BT_HUT, 32, 32);
      const s = [put(L, 0, ROLE_SHADE, 24, 31), put(L, 0, ROLE_SHADE, 24, 33)];
      order(L, 0, { type: 'Attack', units: s.map((k) => k.id), target: hut.id });
      const t = run(L, 600, () => hut.fire > 0);
      const lit = hut.fire > 0;
      run(L, 200);
      return { L, hut, t, lit };
    };
    const r = go();
    expect(r.lit).toBe(true);
    expect(events(r.L, 'sabotage').length).toBeGreaterThanOrEqual(1);
    expect(r.hut.hp).toBeLessThanOrEqual(BUILDING_TYPES[BT_HUT]!.hp / 2 + 1);
    expect(go().t).toBe(r.t);
    expect(`${r.t}:${r.hut.hp}`).toMatchInlineSnapshot(`"98:0"`);
  });
});

describe('Emberthrower', () => {
  it('a fireball lands where the target was going: one that turns back is missed', () => {
    const L = lab();
    const e = put(L, 0, ROLE_EMBER, 20, 32);
    const k = put(L, 1, ROLE_SPEAR, 25, 32);
    k.hp = 1000; // (it mustn't die before the test is over)
    order(L, 0, { type: 'Attack', units: [e.id], target: k.id });
    // It walks across the field; when the throw is in the air it turns back.
    order(L, 1, { type: 'MoveUnits', units: [k.id], face: L.face, i: 25, j: 44 });
    run(L, 200, () => events(L, 'throw').length > 0);
    order(L, 1, { type: 'MoveUnits', units: [k.id], face: L.face, i: 25, j: 20 });
    run(L, 12);
    const hit = events(L, 'missileHit')[0]!;
    expect(hit).toBeDefined();
    expect(hit.hit).toBe(false);
  });

  it('splash hurts its own side too (friendly fire)', () => {
    const L = lab();
    const e = put(L, 0, ROLE_EMBER, 20, 32);
    const foe = put(L, 1, ROLE_KIN, 25, 32);
    const mine = put(L, 0, ROLE_KIN, 25, 33);
    foe.timer = mine.timer = 1_000_000;
    order(L, 0, { type: 'Attack', units: [e.id], target: foe.id });
    run(L, 120, () => events(L, 'missileHit').length > 0);
    expect(foe.hp).toBe(100 - FIREBALL_DAMAGE);
    expect(mine.hp).toBe(100 - FIREBALL_SPLASH);
  });
});

describe('Truthsinger', () => {
  it('entrances enemy warriors in range (not the Spiritcaller) and wins over Kin in 4 s, Spearbearers in 8 s', () => {
    const L = lab();
    const t = put(L, 0, ROLE_TRUTH, 26, 32);
    const sp = put(L, 1, ROLE_SPEAR, 29, 32);
    run(L, 2);
    expect(sp.trance).toBe(1);
    const start = L.s.tick;
    run(L, CONVERT_WARRIOR_TICKS + 5, () => sp.tribe === 0);
    expect(sp.tribe).toBe(0);
    expect(L.s.tick - start).toBeGreaterThanOrEqual(CONVERT_WARRIOR_TICKS - 2);
    expect(L.s.tick - start).toBeLessThanOrEqual(CONVERT_WARRIOR_TICKS + 2);
    // (A fresh lab: the won-over Spearbearer would fight the Kin.)
    const L1 = lab();
    put(L1, 0, ROLE_TRUTH, 26, 32);
    const kin = put(L1, 1, ROLE_KIN, 28, 34);
    kin.timer = 1_000_000;
    run(L1, CONVERT_KIN_TICKS + 5, () => kin.tribe === 0);
    expect(kin.tribe).toBe(0);
    expect(L1.s.tick).toBeLessThanOrEqual(CONVERT_KIN_TICKS + 3);
    expect(L1.s.tick).toBeGreaterThanOrEqual(CONVERT_KIN_TICKS - 2);
    // The Spiritcaller is immune; Emberthrowers aren't won over.
    const L2 = lab();
    put(L2, 0, ROLE_TRUTH, 26, 32);
    const c = put(L2, 1, ROLE_CALLER, 28, 32);
    const em = put(L2, 1, ROLE_EMBER, 28, 34);
    run(L2, 100);
    expect(c.trance).toBe(0);
    expect([c.tribe, em.tribe]).toEqual([1, 1]);
    void t;
  });

  it('damage hushes her for 2 s, and two enemy singers in range cancel each other', () => {
    // (A Kin to chant at: it doesn't hit back.)
    const L = lab();
    const t = put(L, 0, ROLE_TRUTH, 26, 32);
    const sp = put(L, 1, ROLE_KIN, 29, 32);
    sp.timer = 1_000_000;
    run(L, 10);
    expect(t.chant).toBe(1);
    applyDamage(L.s, t, 5, -1, 1);
    expect(t.hush).toBe(CHANT_HUSH_TICKS);
    run(L, 1);
    expect(t.chant).toBe(0);
    run(L, CHANT_HUSH_TICKS + 2);
    expect(t.chant).toBe(1);
    void sp;
    const L2 = lab();
    const a = put(L2, 0, ROLE_TRUTH, 26, 32);
    const b = put(L2, 1, ROLE_TRUTH, 29, 32);
    put(L2, 1, ROLE_SPEAR, 28, 34);
    put(L2, 0, ROLE_SPEAR, 27, 34);
    run(L2, 20);
    expect([a.chant, b.chant]).toEqual([0, 0]);
  });
});

describe('Shade', () => {
  it('is hidden from the enemy until close, and hidden units are never targeted', () => {
    const L = lab();
    const sh = put(L, 0, ROLE_SHADE, 20, 32);
    const sp = put(L, 1, ROLE_SPEAR, 26, 32);
    prepareCombat(L.s);
    expect(sh.hidden).toBe(1);
    expect(nearestEnemy(L.s, sp, sp.node, 10, false)).toBeNull();
    // The rival's AI can't see it either: no goal, no bolt.
    const ai = new RivalAI(1);
    expect((ai as unknown as { pickGoal: (m: unknown, t: number, h: number) => number }).pickGoal(L.s, 1, sp.node)).not.toBe(sh.id);
    // Within 2 cells of an enemy unit: revealed, and fair game.
    put(L, 1, ROLE_KIN, 21, 32).timer = 1_000_000;
    prepareCombat(L.s);
    expect(sh.hidden).toBe(0);
  });

  it('sabotage: kneels 6 s, then the building is alight', () => {
    const L = lab();
    const hut = building(L, 1, BT_HUT, 32, 32);
    const sh = put(L, 0, ROLE_SHADE, 26, 32);
    order(L, 0, { type: 'Attack', units: [sh.id], target: hut.id });
    run(L, 300, () => sh.state === KIN_SABOTAGE);
    // It kneels at the wall, not where it was ordered from.
    const gap = Math.min(...footprintOf(L.s, hut).map((u) => chord2(L.s.graph.topo, sh.node, u)));
    expect(gap).toBeLessThanOrEqual(stepsChord2(L.s.graph, MELEE_TENTHS));
    const start = L.s.tick;
    run(L, SABOTAGE_TICKS + 5, () => hut.fire > 0);
    expect(hut.fire).toBeGreaterThan(0);
    expect(L.s.tick - start).toBe(SABOTAGE_TICKS);
  });
});

describe('Lookout Tower', () => {
  function manned(role: number): { L: Lab; tower: Lodge; k: Kin } {
    const L = lab();
    const tower = building(L, 0, BT_TOWER, 30, 32);
    const k = put(L, 0, role, 26, 32);
    order(L, 0, { type: 'EnterTower', units: [k.id], tower: tower.id });
    run(L, 300, () => k.state === KIN_TOWER);
    return { L, tower, k };
  }

  it('takes one unit, which no one can hurt while the tower stands', () => {
    const { L, tower, k } = manned(ROLE_SPEAR);
    expect(k.state).toBe(KIN_TOWER);
    expect(tower.garrison).toBe(k.id);
    const other = put(L, 0, ROLE_SPEAR, 26, 34);
    order(L, 0, { type: 'EnterTower', units: [other.id], tower: tower.id });
    run(L, 200);
    expect(other.state).not.toBe(KIN_TOWER);
    applyDamage(L.s, k, 100, -1, 1);
    expect(k.hp).toBe(SPEAR_HP);
  });

  it('an Emberthrower inside throws from 3 cells further', () => {
    const { L, k } = manned(ROLE_EMBER);
    const foe = put(L, 1, ROLE_SPEAR, 36, 32); // (6 grid steps here are about 7.5 cells: past 6, within 9)
    run(L, 300, () => events(L, 'throw').length > 0);
    const th = events(L, 'throw').find((e) => e.unit === k.id)!;
    expect(th).toBeDefined();
    // Thrown from further than an Emberthrower on the ground could.
    expect(chord2(L.s.graph.topo, th.from, th.node)).toBeGreaterThan(stepsChord2(L.s.graph, EMBER_RANGE * 10));
    expect(chord2(L.s.graph.topo, th.from, th.node)).toBeLessThanOrEqual(stepsChord2(L.s.graph, (EMBER_RANGE + TOWER_EMBER_BONUS) * 10));
    void foe;
  });

  it('when the tower falls the unit drops out at half health', () => {
    const { L, tower, k } = manned(ROLE_SPEAR);
    tower.hp = 1;
    const foe = put(L, 1, ROLE_SPEAR, 33, 34);
    order(L, 1, { type: 'Attack', units: [foe.id], target: tower.id });
    run(L, 400, () => k.state !== KIN_TOWER);
    expect(k.state).not.toBe(KIN_TOWER);
    expect(k.hp).toBe((SPEAR_HP * TOWER_DROP_PERCENT) / 100);
  });
});

describe('queued orders', () => {
  it('Shift-queued moves and attacks replay to the same checksum', () => {
    const go = () => {
      const L = lab();
      const a = [put(L, 0, ROLE_SPEAR, 20, 30), put(L, 0, ROLE_EMBER, 20, 32), put(L, 0, ROLE_TRUTH, 20, 34)];
      const foe = put(L, 1, ROLE_KIN, 40, 40);
      foe.timer = 1_000_000;
      const ids = a.map((k) => k.id);
      order(L, 0, { type: 'MoveUnits', units: ids, face: L.face, i: 30, j: 30 });
      order(L, 0, { type: 'MoveUnits', units: ids, face: L.face, i: 30, j: 40, queued: true });
      order(L, 0, { type: 'Attack', units: ids.slice(0, 2), target: foe.id, queued: true });
      run(L, 20);
      const queued = a[0]!.orders.length;
      run(L, 900);
      return { sum: checksumState(L.s), queued, done: !alive(foe) || foe.tribe === 0 };
    };
    const r = go();
    expect(r.queued).toBe(4);
    expect(r.done).toBe(true);
    expect(go().sum).toBe(r.sum);
  });
});

describe('stage 7 loose end: Land Bridge friendly fire', () => {
  /**
   * Two islands with a channel 7 steps wide, a hut standing in its shallows
   * and a unit wading there (built straight into the state). The caster's
   * tribe bridges the channel; `owner` owns the hut and the unit.
   */
  function bridgeOver(owner: number): { hut: Lodge; k: Kin; text: string } {
    const s = createMatch(11, { wanderers: 0, rival: true });
    const L = lab();
    void s;
    const face = L.face;
    for (let j = 1; j < 63; j++) for (let i = 1; i < 63; i++) L.s.heights[planetIndex(64, face, i, j)] = -10;
    for (const [i0, i1] of [[12, 24], [32, 44]]) {
      for (let j = 26; j <= 38; j++) for (let i = i0!; i <= i1!; i++) L.s.heights[planetIndex(64, face, i, j)] = 10;
    }
    const c = callerOf(L.s, L.s.tribes[0]!)!;
    placeAtNode(L.s.graph, c, nodeOf(L.s, face, 22, 32));
    c.timer = 1_000_000;
    fillCharges(L.s.tribes[0]!);
    const hut = building(L, owner, BT_HUT, 28, 32);
    const k = put(L, owner, ROLE_KIN, 29, 34);
    k.timer = 1_000_000;
    order(L, 0, { type: 'CastSpell', spell: 'land_bridge', face, i: 33, j: 32 });
    // (Stage 11: 90 ticks, not 120: soon after, the idle Kin's next whim (to wander,
    // or to go home, which only one tribe has) comes from the shared random stream.)
    run(L, 90);
    return { hut, k, text: `${hut.wreck > 0 ? 'wrecked' : 'standing'} ${k.state}@${k.node} ${k.hp}` };
  }

  it("raising ground under the caster's own building wrecks it, and moves own units, exactly like enemy ones", () => {
    const own = bridgeOver(0);
    const enemy = bridgeOver(1);
    expect(enemy.hut.wreck > 0 || enemy.hut.dead === 1).toBe(true);
    expect(own.hut.wreck > 0 || own.hut.dead === 1).toBe(true);
    expect(own.text).toBe(enemy.text);
  });
});

void step; void KIND_KIN;
void ({} as Command);
