// Stage 9b: the Kin's club. Kin still run from warriors, but one that can't
// get away fights back, and the player (or the rival, as a last defence) can
// order Kin to attack. Every fight is on the flat lab face, set up by hand,
// and must end the same way every time.
import { describe, expect, it } from 'vitest';
import { checksumState } from '../../src/sim/state';
import { ROLE_KIN, ROLE_SPEAR, type Kin } from '../../src/sim/entities';
import {
  JOB_AMOVE, JOB_ATTACK, JOB_FLEE, JOB_GATHER, JOB_NONE, KIN_FIGHTING, startGatherAt, type SimEvent,
} from '../../src/sim/kin';
import { BT_HUT, BUILDING_TYPES } from '../../src/sim/buildings';
import { applyDamage, MAX_HP } from '../../src/sim/spirit';
import { ATTACK_TICKS, HIT_TICK, KIN_HOME_STAND, kinCantFlee, strikeHitTick, strikeTicks } from '../../src/sim/combat';
import {
  KIN_CLUB_DAMAGE, KIN_CLUB_HIT_TICK, KIN_CLUB_TICKS, KIN_FIGHT_BACK_TICKS, SPEAR_DAMAGE, UNITS,
} from '../../src/sim/units';
import { KIND_TREE, type Tree } from '../../src/sim/entities';
import { addEntity, placeAtNode } from '../../src/sim/entities';
import { alive, building, lab, nodeOf, order, put, run, type Lab } from './unitlab';

const events = <T extends SimEvent['type']>(L: Lab, type: T) => L.events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** A lab with tribe 0's home moved onto the lab face at (10, 30): west of where the fights are. */
function homeLab(): Lab {
  const L = lab();
  L.s.tribes[0]!.homeNode = nodeOf(L.s, L.face, 10, 30);
  return L;
}

/** Kin blows (hits by a Kin) in the events so far: [tick-less list of damage, target]. */
function clubHits(L: Lab, kin: readonly Kin[]): { unit: number; damage: number }[] {
  const ids = new Set(kin.map((k) => k.id));
  return events(L, 'hit').filter((e) => ids.has(e.by)).map((e) => ({ unit: e.unit, damage: e.damage }));
}

describe('the Kin\'s club', () => {
  it('has the design numbers, and warriors keep theirs', () => {
    expect([KIN_CLUB_DAMAGE, KIN_CLUB_TICKS, KIN_CLUB_HIT_TICK, KIN_FIGHT_BACK_TICKS, KIN_HOME_STAND]).toEqual([5, 12, 6, 30, 4]);
    expect([UNITS[ROLE_KIN]!.melee, UNITS[ROLE_KIN]!.meleeTicks]).toEqual([5, 12]);
    const L = lab();
    const k = put(L, 0, ROLE_KIN, 20, 20);
    const s = put(L, 0, ROLE_SPEAR, 22, 20);
    expect([strikeTicks(k), strikeHitTick(k)]).toEqual([12, 6]);
    expect([strikeTicks(s), strikeHitTick(s)]).toEqual([ATTACK_TICKS, HIT_TICK]);
  });
});

/** A cornered Kin: an enemy Spearbearer between it and home attacks it. Returns the outcome as text. */
function cornered(): { text: string; sum: number; L: Lab; kin: Kin; spear: Kin } {
  const L = homeLab();
  const kin = put(L, 0, ROLE_KIN, 30, 30);
  const spear = put(L, 1, ROLE_SPEAR, 29, 30);
  order(L, 1, { type: 'Attack', units: [spear.id], target: kin.id });
  const t = run(L, 600, () => !alive(kin));
  return { text: `${t}:${kin.hp}|${spear.hp}`, sum: checksumState(L.s), L, kin, spear };
}

describe('Kin fight back when they can\'t flee', () => {
  it('a cornered Kin clubs its attacker until it dies, exactly and the same every time', () => {
    const a = cornered();
    const { L, kin, spear } = a;
    // It turned on the Spearbearer at its first blow, and struck back every 1.2 s.
    const fb = events(L, 'fightBack');
    expect(fb.length).toBe(1);
    expect(fb[0]).toMatchObject({ unit: kin.id, target: spear.id });
    const blows = clubHits(L, [kin]);
    expect(blows.every((b) => b.unit === spear.id && b.damage === KIN_CLUB_DAMAGE)).toBe(true);
    // 100 health takes 9 spear blows (one a second), and the Kin lands one every 1.2 s meanwhile.
    expect(Math.ceil(MAX_HP[ROLE_KIN]! / SPEAR_DAMAGE)).toBe(9);
    expect(blows.length).toBe(7);
    expect(spear.hp).toBe(MAX_HP[ROLE_SPEAR]! - 7 * KIN_CLUB_DAMAGE);
    expect(a.text).toBe(cornered().text);
    expect(a.sum).toBe(cornered().sum);
  });

  it('the rule: caught running, cornered, or at home', () => {
    const L = homeLab();
    const kin = put(L, 0, ROLE_KIN, 30, 30);
    const east = put(L, 1, ROLE_SPEAR, 31, 30);
    const west = put(L, 1, ROLE_SPEAR, 29, 30);
    expect(kinCantFlee(L.s, kin, east)).toBe(false); // the way home is open
    expect(kinCantFlee(L.s, kin, west)).toBe(true); // cornered
    kin.job = JOB_FLEE;
    expect(kinCantFlee(L.s, kin, east)).toBe(true); // caught running
    kin.job = JOB_NONE;
    const athome = put(L, 0, ROLE_KIN, 12, 30);
    const foe = put(L, 1, ROLE_SPEAR, 13, 30);
    expect(kinCantFlee(L.s, athome, foe)).toBe(true); // nowhere left to run
  });

  it('a Kin struck with the way home open runs instead, and a blow from afar never makes it fight', () => {
    const L = homeLab();
    const kin = put(L, 0, ROLE_KIN, 30, 30);
    const spear = put(L, 1, ROLE_SPEAR, 31, 30);
    applyDamage(L.s, kin, SPEAR_DAMAGE, spear.id);
    expect(kin.job).toBe(JOB_FLEE);
    expect(kin.fightBack).toBe(0);
    // A blow from an enemy 4 cells off (a thrown spear or fireball, say), even from the home side: no fight.
    const k2 = put(L, 0, ROLE_KIN, 30, 40);
    const far = put(L, 1, ROLE_SPEAR, 26, 40);
    applyDamage(L.s, k2, SPEAR_DAMAGE, far.id);
    expect(k2.job).not.toBe(JOB_ATTACK);
    expect(k2.fightBack).toBe(0);
  });

  it('Kin still run from warriors that can\'t reach them, and go back to work after', () => {
    const L = homeLab();
    const kin = put(L, 0, ROLE_KIN, 30, 30);
    // A Spearbearer standing guard 4 cells east (radius 1: it doesn't chase).
    const spear = put(L, 1, ROLE_SPEAR, 34, 30);
    order(L, 1, { type: 'Guard', units: [spear.id], face: L.face, i: 34, j: 30, radius: 1 });
    run(L, 30);
    expect(kin.job).toBe(JOB_FLEE);
    run(L, 400);
    expect(events(L, 'fightBack').length).toBe(0);
    expect(kin.hp).toBe(MAX_HP[ROLE_KIN]);
    expect(kin.job).not.toBe(JOB_FLEE); // back from the Circle once the threat is out of range
    expect(spear.hp).toBe(MAX_HP[ROLE_SPEAR]);
  });

  it('a Kin that fought back goes back to its work once the attacker is dead', () => {
    const L = homeLab();
    const tree = addEntity<Tree>(L.s.entities, {
      kind: KIND_TREE, face: 0, x: 0, y: 0, node: 0, dead: 0, species: 0, logs: 9, growth: 3, timer: 1000, burn: 0,
    });
    placeAtNode(L.s.graph, tree, nodeOf(L.s, L.face, 31, 30));
    const kin = put(L, 0, ROLE_KIN, 30, 30);
    expect(startGatherAt(L.s, kin, tree.id)).toBe(true);
    run(L, 5);
    const spear = put(L, 1, ROLE_SPEAR, 29, 30);
    spear.hp = 2 * KIN_CLUB_DAMAGE; // two blows
    order(L, 1, { type: 'Attack', units: [spear.id], target: kin.id });
    run(L, 200, () => !alive(spear));
    expect(alive(spear)).toBe(false);
    expect(clubHits(L, [kin]).length).toBe(2);
    run(L, 2);
    expect(kin.job).toBe(JOB_GATHER);
    expect(kin.jobTree).toBe(tree.id);
    expect(kin.hp).toBe(MAX_HP[ROLE_KIN]! - 2 * SPEAR_DAMAGE);
  });
});

describe('ordered Kin attack', () => {
  /** `n` Kin ordered onto one enemy Spearbearer 3 cells off. */
  function mob(n: number): { text: string; sum: number; L: Lab; kin: Kin[]; spear: Kin } {
    const L = homeLab();
    const kin = Array.from({ length: n }, (_, k) => put(L, 0, ROLE_KIN, 30, 27 + k * 2));
    const spear = put(L, 1, ROLE_SPEAR, 33, 30);
    order(L, 0, { type: 'Attack', units: kin.map((k) => k.id), target: spear.id });
    const t = run(L, 1500, () => !alive(spear) || kin.every((k) => !alive(k)));
    return { text: `${t}:${kin.map((k) => (alive(k) ? k.hp : 'dead')).join(',')}|${alive(spear) ? spear.hp : 'dead'}`, sum: checksumState(L.s), L, kin, spear };
  }

  it('the Attack command takes Kin, and a crowd of them clubs a Spearbearer to death, the same every time', () => {
    const a = mob(5);
    expect(alive(a.spear)).toBe(false);
    const blows = clubHits(a.L, a.kin);
    // 200 health in blows of 5: the 40th blow kills it.
    expect(blows.length).toBe(MAX_HP[ROLE_SPEAR]! / KIN_CLUB_DAMAGE);
    expect(blows.every((b) => b.damage === KIN_CLUB_DAMAGE && b.unit === a.spear.id)).toBe(true);
    expect(a.text).toBe(mob(5).text);
    expect(a.sum).toBe(mob(5).sum);
    // They went for it (they didn't run), and none had to fight back on its own.
    expect(events(a.L, 'fightBack').length).toBe(0);
    // Afterwards they go back to what they were doing (idle, free to work).
    run(a.L, 5);
    for (const k of a.kin.filter(alive)) expect([JOB_ATTACK, JOB_AMOVE]).not.toContain(k.job);
  });

  it('ordered Kin club a building, 5 a blow every 1.2 s each', () => {
    const L = homeLab();
    const hut = building(L, 1, BT_HUT, 36, 30);
    const kin = [put(L, 0, ROLE_KIN, 32, 29), put(L, 0, ROLE_KIN, 32, 31)];
    order(L, 0, { type: 'Attack', units: kin.map((k) => k.id), target: hut.id });
    run(L, 60, () => kin.every((k) => k.state === KIN_FIGHTING));
    expect(kin.every((k) => k.state === KIN_FIGHTING)).toBe(true);
    const start = hut.hp;
    expect(start).toBe(BUILDING_TYPES[BT_HUT]!.hp);
    // 10 s of clubbing by two Kin: 2 x (100 / 12, rounded down or up by where each is in its swing) blows.
    run(L, 100);
    const dealt = start - hut.hp;
    expect(dealt % KIN_CLUB_DAMAGE).toBe(0);
    expect(dealt / KIN_CLUB_DAMAGE).toBeGreaterThanOrEqual(16);
    expect(dealt / KIN_CLUB_DAMAGE).toBeLessThanOrEqual(18);
  });

  it('attack-moving Kin club an enemy met on the way, then stand at the spot', () => {
    const L = homeLab();
    const kin = [0, 1, 2, 3, 4, 5].map((k) => put(L, 0, ROLE_KIN, 20, 27 + k));
    const spear = put(L, 1, ROLE_SPEAR, 30, 30);
    spear.hp = 30;
    order(L, 0, { type: 'AttackMove', units: kin.map((k) => k.id), face: L.face, i: 40, j: 30 });
    run(L, 1000, () => !alive(spear));
    expect(alive(spear)).toBe(false);
    expect(clubHits(L, kin).length).toBe(6);
    run(L, 600, () => kin.filter(alive).every((k) => k.job === JOB_NONE));
    for (const k of kin.filter(alive)) {
      expect(k.job).toBe(JOB_NONE);
      expect(k.jobNode).toBeGreaterThanOrEqual(0);
    }
  });

  it('the rival\'s warriors-only orders are unchanged: Guard still refuses Kin', () => {
    const L = homeLab();
    const kin = put(L, 0, ROLE_KIN, 30, 30);
    order(L, 0, { type: 'Guard', units: [kin.id], face: L.face, i: 35, j: 30, radius: 4 });
    run(L, 3);
    expect(kin.guard).toBe(0);
  });
});
