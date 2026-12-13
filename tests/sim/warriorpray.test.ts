// Stage 9c: warriors can be sent to pray at their Spirit Circle with the
// same Pray command as Kin. They kneel in the same KIN_PRAYING state and
// bring exactly the mana a praying Kin brings. Spearbearers and
// Emberthrowers can also dance at the Campfire, as Kin do.
import { describe, expect, it } from 'vitest';
import { checksumState, createMatch, step, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command, type CommandPayload } from '../../src/sim/commands';
import {
  KIND_KIN, KIND_LODGE, ROLE_CALLER, ROLE_EMBER, ROLE_KIN, ROLE_SHADE, ROLE_SPEAR, ROLE_TRUTH, type Kin, compactEntities, removeEntity,
} from '../../src/sim/entities';
import {
  JOB_ATTACK, JOB_DANCE, JOB_MOVE, JOB_NONE, JOB_PRAY, KIN_DANCING, KIN_FIGHTING, KIN_MOVING, KIN_PRAYING, spawnKinAt,
  within,
} from '../../src/sim/kin';
import { MANA_BASE, MANA_PER_KIN, MANA_PER_PRAYER, canPray, manaIncome } from '../../src/sim/spirit';
import { BT_CAMPFIRE, CAMPFIRE_MANA_PER_DANCER } from '../../src/sim/buildings';
import { canDance } from '../../src/sim/campfire';
import { alive, building, lab, nodeOf, order, put, run as runLab } from './unitlab';

function kinOf(s: MatchState): Kin[] {
  return s.entities.list.filter((e): e is Kin => e.kind === KIND_KIN && e.role === ROLE_KIN && e.tribe === 0 && !e.dead);
}

/** A match with no lodges (so no births), tribe 0 given a Spearbearer and an Emberthrower beside its Kin. */
function village(seed = 8): { s: MatchState; spear: Kin; ember: Kin } {
  const s = createMatch(seed, { wanderers: 0 });
  for (const e of s.entities.list) if (e.kind === KIND_LODGE) removeEntity(s.entities, e);
  compactEntities(s.entities);
  const at = kinOf(s)[0]!.node;
  const spear = spawnKinAt(s, 0, at, ROLE_SPEAR);
  const ember = spawnKinAt(s, 0, at, ROLE_EMBER);
  return { s, spear, ember };
}

/** Steps `ticks` ticks, applying `cmds` (player 0) on the first; returns each tick's checksum. */
function run(s: MatchState, ticks: number, cmds: CommandPayload[] = []): number[] {
  const q = new CommandQueue();
  for (const c of cmds) q.push({ ...c, tick: s.tick, player: 0 } as Command);
  const sums: number[] = [];
  for (let t = 0; t < ticks; t++) {
    step(s, q.take(s.tick));
    sums.push(checksumState(s));
  }
  return sums;
}

describe('warriors at prayer', () => {
  it('every warrior role can pray; the Spiritcaller and Wanderers can\'t', () => {
    const roles = [ROLE_KIN, ROLE_CALLER, 2, ROLE_SPEAR, ROLE_EMBER, ROLE_TRUTH, ROLE_SHADE];
    expect(roles.map((role) => canPray({ role } as Kin))).toEqual([true, false, false, true, true, true, true]);
  });

  it('a Spearbearer and an Emberthrower ordered to pray reach the circle and kneel', () => {
    const { s, spear, ember } = village();
    run(s, 300, [{ type: 'Pray', units: [spear.id, ember.id] }]);
    const home = s.tribes[0]!.homeNode;
    for (const k of [spear, ember]) {
      expect(k.job).toBe(JOB_PRAY);
      expect(k.state).toBe(KIN_PRAYING);
      expect(within(s.graph, k.node, home, 45)).toBe(true);
    }
    // They stay kneeling, each on its own spot.
    run(s, 300);
    expect([spear.state, ember.state]).toEqual([KIN_PRAYING, KIN_PRAYING]);
    expect(spear.jobNode).not.toBe(ember.jobNode);
    const inc = manaIncome(s, s.tribes[0]!);
    expect(inc.praying).toBe(2);
    // Warriors are not Kin: they add prayer income only.
    expect(inc.kin).toBe(kinOf(s).length);
    expect(inc.perSecond).toBe(MANA_BASE + MANA_PER_KIN * inc.kin + 2 * MANA_PER_PRAYER);
  });

  it('a praying warrior brings exactly the mana of a praying Kin', () => {
    // Two copies of one village: in one a Kin prays, in the other the Spearbearer (or the Emberthrower).
    for (const pick of ['spear', 'ember'] as const) {
      const a = village();
      const b = village();
      const kin = kinOf(a.s)[1]!;
      run(a.s, 2, [{ type: 'Pray', units: [kin.id] }]);
      run(b.s, 2, [{ type: 'Pray', units: [b[pick].id] }]);
      let t = 0;
      while (t++ < 600 && (kin.state !== KIN_PRAYING || b[pick].state !== KIN_PRAYING)) {
        run(a.s, 1);
        run(b.s, 1);
      }
      expect([kin.state, b[pick].state]).toEqual([KIN_PRAYING, KIN_PRAYING]);
      expect(manaIncome(b.s, b.s.tribes[0]!)).toEqual(manaIncome(a.s, a.s.tribes[0]!));
      // (Stage 12: nothing charging, so the income all goes to the reserve.)
      a.s.tribes[0]!.charging.fill(0);
      b.s.tribes[0]!.charging.fill(0);
      a.s.tribes[0]!.shareRem = 0;
      b.s.tribes[0]!.shareRem = 0;
      const ma = a.s.tribes[0]!.reserve, mb = b.s.tribes[0]!.reserve;
      const accA = a.s.tribes[0]!.manaAcc, accB = b.s.tribes[0]!.manaAcc;
      run(a.s, 600);
      run(b.s, 600);
      expect(kinOf(a.s).length).toBe(kinOf(b.s).length);
      const gainA = a.s.tribes[0]!.reserve - ma + a.s.tribes[0]!.manaAcc / 10 - accA / 10;
      const gainB = b.s.tribes[0]!.reserve - mb + b.s.tribes[0]!.manaAcc / 10 - accB / 10;
      expect(gainB).toBe(gainA);
      // 60 seconds at the formula's rate.
      expect(gainA).toBe(60 * (MANA_BASE + MANA_PER_KIN * kinOf(a.s).length + MANA_PER_PRAYER));
    }
  });

  it('another order takes a warrior out of prayer', () => {
    const { s, spear, ember } = village();
    run(s, 300, [{ type: 'Pray', units: [spear.id, ember.id] }]);
    expect([spear.state, ember.state]).toEqual([KIN_PRAYING, KIN_PRAYING]);
    const to = kinOf(s)[2]!.node;
    // Move the Spearbearer away (by grid point of a Kin's node), Guard with the Emberthrower.
    const n = s.graph.n;
    let fi = -1, ii = 0, jj = 0;
    for (let f = 0; f < 6 && fi < 0; f++) for (let j = 0; j < n && fi < 0; j++) for (let i = 0; i < n && fi < 0; i++) {
      if (s.graph.topo.uniqueOf[(f * n + j) * n + i] === to) { fi = f; ii = i; jj = j; }
    }
    run(s, 3, [
      { type: 'MoveUnits', units: [spear.id], face: fi, i: ii, j: jj },
      { type: 'Guard', units: [ember.id], face: fi, i: ii, j: jj, radius: 6 },
    ]);
    expect(spear.job).toBe(JOB_MOVE);
    expect(spear.state).toBe(KIN_MOVING);
    expect(ember.job).toBe(JOB_NONE);
    expect(ember.state).not.toBe(KIN_PRAYING);
    expect(manaIncome(s, s.tribes[0]!).praying).toBe(0);
    run(s, 300);
    expect([spear.state, ember.state].includes(KIN_PRAYING)).toBe(false);
  });

  it('a praying Spearbearer that is attacked gets up and fights back', () => {
    const L = lab();
    L.s.tribes[0]!.homeNode = nodeOf(L.s, L.face, 30, 30);
    const spear = put(L, 0, ROLE_SPEAR, 40, 30);
    order(L, 0, { type: 'Pray', units: [spear.id] });
    runLab(L, 200, () => spear.state === KIN_PRAYING);
    expect(spear.state).toBe(KIN_PRAYING);
    const foe = put(L, 1, ROLE_SPEAR, 45, 45);
    order(L, 1, { type: 'Attack', units: [foe.id], target: spear.id });
    runLab(L, 300, () => spear.state === KIN_FIGHTING);
    expect(spear.job).toBe(JOB_NONE);
    expect(spear.state).toBe(KIN_FIGHTING);
    expect(spear.target).toBe(foe.id);
    expect(foe.job).toBe(JOB_ATTACK);
    expect(manaIncome(L.s, L.s.tribes[0]!).praying).toBe(0);
    runLab(L, 1200, () => !alive(spear) || !alive(foe));
    expect(!alive(spear) || !alive(foe)).toBe(true);
  });

  it('two sims fed the same prayer orders stay in step', () => {
    const play = () => {
      const { s, spear, ember } = village(5);
      const sums: number[] = [];
      sums.push(...run(s, 50, [{ type: 'Pray', units: [spear.id, ember.id, kinOf(s)[0]!.id] }]));
      sums.push(...run(s, 400));
      sums.push(...run(s, 50, [{ type: 'Pray', units: [ember.id] }, { type: 'Attack', units: [spear.id], target: ember.id }]));
      sums.push(...run(s, 300));
      return { sums, mana: s.tribes[0]!.progress.join() };
    };
    const a = play();
    const b = play();
    expect(b.sums).toEqual(a.sums);
    expect(b.mana).toBe(a.mana);
  });
});

describe('warriors at the Campfire', () => {
  it('Kin, Spearbearers and Emberthrowers can dance; others can\'t', () => {
    const roles = [ROLE_KIN, ROLE_CALLER, 2, ROLE_SPEAR, ROLE_EMBER, ROLE_TRUTH, ROLE_SHADE];
    expect(roles.map((role) => canDance({ role } as Kin))).toEqual([true, false, false, true, true, false, false]);
  });

  /** A lab with tribe 0's own Kin and lodges gone, a finished Campfire, and a Kin, a Spearbearer and an Emberthrower sent to dance. */
  function dance(): { sums: number[]; kin: Kin; spear: Kin; ember: Kin; L: ReturnType<typeof lab> } {
    const L = lab();
    for (const e of L.s.entities.list) {
      if (e.kind === KIND_LODGE && e.tribe === 0) removeEntity(L.s.entities, e);
      if (e.kind === KIND_KIN && e.tribe === 0 && e.role === ROLE_KIN) removeEntity(L.s.entities, e);
    }
    compactEntities(L.s.entities);
    const fire = building(L, 0, BT_CAMPFIRE, 30, 30);
    const kin = put(L, 0, ROLE_KIN, 22, 26);
    const spear = put(L, 0, ROLE_SPEAR, 22, 28);
    const ember = put(L, 0, ROLE_EMBER, 22, 30);
    order(L, 0, { type: 'Dance', units: [kin.id, spear.id, ember.id], campfire: fire.id });
    const sums: number[] = [];
    for (let t = 0; t < 300; t++) {
      runLab(L, 1);
      sums.push(checksumState(L.s));
    }
    return { sums, kin, spear, ember, L };
  }

  it('a Spearbearer and an Emberthrower sent with Dance dance and count toward the Campfire mana', () => {
    const { L, kin, spear, ember } = dance();
    for (const k of [kin, spear, ember]) {
      expect(k.job).toBe(JOB_DANCE);
      expect(k.state).toBe(KIN_DANCING);
    }
    expect(new Set([kin.jobNode, spear.jobNode, ember.jobNode]).size).toBe(3);
    const inc = manaIncome(L.s, L.s.tribes[0]!);
    expect(inc.dancing).toBe(3);
    expect(inc.kin).toBe(1);
    expect(inc.perSecond).toBe(MANA_BASE + MANA_PER_KIN + 3 * CAMPFIRE_MANA_PER_DANCER);
  });

  it('two sims fed the same Dance orders stay in step', () => {
    const a = dance();
    const b = dance();
    expect(b.sums).toEqual(a.sums);
    expect(b.L.s.tribes[0]!.progress).toEqual(a.L.s.tribes[0]!.progress);
  });
});
