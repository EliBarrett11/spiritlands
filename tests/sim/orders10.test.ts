// Stage 10 orders: guarding the Spiritcaller, patrols, standing ground, and
// dancers stepping round the Campfire's ring.
import { describe, expect, it } from 'vitest';
import { createMatch, step, checksumState } from '../../src/sim/state';
import { CommandQueue, type Command, type CommandPayload } from '../../src/sim/commands';
import {
  KIND_KIN, KIND_LODGE, ROLE_EMBER, nodeFace, ROLE_KIN, ROLE_SPEAR, compactEntities, placeAtNode, removeEntity, type Kin,
} from '../../src/sim/entities';
import { BT_CAMPFIRE } from '../../src/sim/buildings';
import { JOB_GUARDCALLER, JOB_MOVE, JOB_PATROL, KIN_DANCING, within } from '../../src/sim/kin';
import { DANCE_STEP_TICKS, danceCycle, danceStepping } from '../../src/sim/campfire';
import { GUARD_CALLER_RING } from '../../src/sim/orders';
import { callerOf, manaIncome } from '../../src/sim/spirit';
import { alive, building, lab, nodeOf, order, put, run, type Lab } from './unitlab';

/** Tribe `tribe`'s Spiritcaller, moved onto the lab face at (i, j) and told to wait there. */
function callerAt(L: Lab, tribe: number, i: number, j: number): Kin {
  const c = callerOf(L.s, L.s.tribes[tribe]!)!;
  placeAtNode(L.s.graph, c, nodeOf(L.s, L.face, i, j));
  c.timer = 1_000_000;
  return c;
}

/** An enemy that stays put (stunned) at (i, j). */
function dummy(L: Lab, i: number, j: number, role = ROLE_KIN): Kin {
  const k = put(L, 1, role, i, j);
  k.stun = 100_000;
  return k;
}

const near = (L: Lab, a: number, b: number, cells: number) => within(L.s.graph, a, b, cells * 10);

describe('GuardCaller', () => {
  it('warriors follow their Spiritcaller in a loose ring and walk after her when she moves', () => {
    const L = lab();
    const c = callerAt(L, 0, 20, 20);
    const guards = [put(L, 0, ROLE_SPEAR, 20, 30), put(L, 0, ROLE_SPEAR, 22, 30), put(L, 0, ROLE_EMBER, 24, 30)];
    const kin = put(L, 0, ROLE_KIN, 26, 30);
    order(L, 0, { type: 'GuardCaller', units: [...guards, kin].map((k) => k.id) });
    run(L, 300, () => guards.every((g) => near(L, g.node, c.node, GUARD_CALLER_RING)));
    for (const g of guards) {
      expect(g.job).toBe(JOB_GUARDCALLER);
      expect(near(L, g.node, c.node, GUARD_CALLER_RING)).toBe(true);
    }
    expect(kin.job).not.toBe(JOB_GUARDCALLER); // warriors only
    // Each its own spot.
    run(L, 60);
    expect(new Set(guards.map((g) => g.node)).size).toBe(guards.length);
    // She walks off: they come after her.
    order(L, 0, { type: 'MoveUnits', units: [c.id], face: L.face, i: 40, j: 20 });
    run(L, 600, () => near(L, c.node, nodeOf(L.s, L.face, 40, 20), 2) && guards.every((g) => near(L, g.node, c.node, GUARD_CALLER_RING)));
    for (const g of guards) expect(near(L, g.node, c.node, GUARD_CALLER_RING)).toBe(true);
  });

  it('they fight an enemy near her, leave one far off alone, come back, and any other order ends it', () => {
    const L = lab();
    const c = callerAt(L, 0, 20, 20);
    const guards = [put(L, 0, ROLE_SPEAR, 19, 22), put(L, 0, ROLE_SPEAR, 21, 22)];
    order(L, 0, { type: 'GuardCaller', units: guards.map((k) => k.id) });
    // 9 grid steps east: over 11 cells from her, beyond the 6.
    const far = dummy(L, 29, 20);
    const hp0 = far.hp;
    run(L, 120);
    expect(far.hp).toBe(hp0);
    for (const g of guards) expect(near(L, g.node, c.node, GUARD_CALLER_RING)).toBe(true);
    // 4 steps (about 5 cells) from her: they go for it and kill it.
    const foe = dummy(L, 20, 24);
    run(L, 600, () => !alive(foe));
    expect(alive(foe)).toBe(false);
    expect(far.hp).toBe(hp0);
    run(L, 300, () => guards.every((g) => near(L, g.node, c.node, GUARD_CALLER_RING)));
    for (const g of guards) {
      expect(g.job).toBe(JOB_GUARDCALLER);
      expect(near(L, g.node, c.node, GUARD_CALLER_RING)).toBe(true);
    }
    order(L, 0, { type: 'MoveUnits', units: [guards[0]!.id], face: L.face, i: 30, j: 30 });
    run(L, 3);
    expect(guards[0]!.job).toBe(JOB_MOVE);
    expect(guards[1]!.job).toBe(JOB_GUARDCALLER);
  });
});

describe('Patrol', () => {
  it('walks the loop for ever, fights what it meets on the way and carries on', () => {
    const L = lab();
    const a = { face: L.face, i: 16, j: 20 }, b = { face: L.face, i: 30, j: 20 }, c = { face: L.face, i: 30, j: 30 };
    const spear = put(L, 0, ROLE_SPEAR, 16, 21);
    order(L, 0, { type: 'Patrol', units: [spear.id], points: [a, b, c] });
    run(L, 2);
    expect(spear.job).toBe(JOB_PATROL);
    expect(spear.patrol.length).toBe(3);
    // The visits: the point it heads for moves on 0 -> 1 -> 2 -> 0 -> ...
    const seen: number[] = [];
    run(L, 2400, () => {
      if (seen[seen.length - 1] !== spear.patrolIdx) seen.push(spear.patrolIdx);
      return seen.length >= 8;
    });
    expect(seen).toEqual([0, 1, 2, 0, 1, 2, 0, 1]);
    // An enemy on the way (beside the leg from a to b): fought, then on round the loop.
    const foe = dummy(L, 23, 22);
    run(L, 2400, () => !alive(foe));
    expect(alive(foe)).toBe(false);
    expect(spear.job).toBe(JOB_PATROL);
    const idx = spear.patrolIdx;
    run(L, 1200, () => spear.patrolIdx !== idx);
    expect(spear.patrolIdx).not.toBe(idx);
  });

  it('Kin patrol too; a bad loop is ignored; any other order ends it', () => {
    const L = lab();
    const k = put(L, 0, ROLE_KIN, 20, 20);
    const p = (i: number, j: number) => ({ face: L.face, i, j });
    order(L, 0, { type: 'Patrol', units: [k.id], points: [p(20, 20)] }); // one point
    order(L, 0, { type: 'Patrol', units: [k.id], points: Array.from({ length: 9 }, (_, n) => p(20 + n, 20)) }); // nine
    order(L, 0, { type: 'Patrol', units: [k.id], points: [p(20, 20), { face: 9, i: 0, j: 0 }] }); // off the planet
    run(L, 3);
    expect(k.job).not.toBe(JOB_PATROL);
    order(L, 0, { type: 'Patrol', units: [k.id], points: [p(20, 20), p(26, 20)] });
    run(L, 3);
    expect(k.job).toBe(JOB_PATROL);
    const idx0 = k.patrolIdx;
    run(L, 600, () => k.patrolIdx !== idx0);
    expect(k.patrolIdx).not.toBe(idx0);
    order(L, 0, { type: 'MoveUnits', units: [k.id], face: L.face, i: 30, j: 30 });
    run(L, 3);
    expect(k.job).toBe(JOB_MOVE);
  });
});

describe('StandGround', () => {
  it('a warrior standing its ground fights only what is in reach and never chases', () => {
    const L = lab();
    const s = put(L, 0, ROLE_SPEAR, 20, 20);
    order(L, 0, { type: 'StandGround', units: [s.id], on: true });
    run(L, 2);
    expect(s.stand).toBe(1);
    const home = s.node;
    // 4 steps off (5 cells): well within its usual auto range, but out of reach.
    const far = dummy(L, 24, 20);
    const farHp = far.hp;
    run(L, 200);
    expect(s.node).toBe(home);
    expect(far.hp).toBe(farHp);
    // One beside it: fought.
    const foe = dummy(L, 21, 20);
    run(L, 400, () => !alive(foe));
    expect(alive(foe)).toBe(false);
    expect(near(L, s.node, home, 1)).toBe(true);
    // The stance outlasts a move order.
    order(L, 0, { type: 'MoveUnits', units: [s.id], face: L.face, i: 20, j: 30 });
    run(L, 400, () => near(L, s.node, nodeOf(L.s, L.face, 20, 30), 1.5));
    expect(s.stand).toBe(1);
    // Turned off: it goes after the far one like anyone.
    order(L, 0, { type: 'StandGround', units: [s.id], on: false });
    const far2 = dummy(L, 20, 34);
    run(L, 600, () => !alive(far2));
    expect(s.stand).toBe(0);
    expect(alive(far2)).toBe(false);
  });

  it('an Emberthrower standing its ground throws at what is in range without moving', () => {
    const L = lab();
    const e = put(L, 0, ROLE_EMBER, 20, 20);
    order(L, 0, { type: 'StandGround', units: [e.id], on: true });
    run(L, 2);
    const home = e.node;
    const foe = dummy(L, 23, 20, ROLE_SPEAR);
    const hp0 = foe.hp;
    run(L, 300);
    expect(foe.hp).toBeLessThan(hp0);
    expect(e.node).toBe(home);
  });

  it('is refused for the other player\'s units and for bad input', () => {
    const L = lab();
    const mine = put(L, 0, ROLE_SPEAR, 20, 20);
    const theirs = put(L, 1, ROLE_SPEAR, 30, 30);
    order(L, 0, { type: 'StandGround', units: [theirs.id], on: true });
    order(L, 0, { type: 'StandGround', units: [mine.id], on: 1 as unknown as boolean });
    run(L, 3);
    expect([mine.stand, theirs.stand]).toEqual([0, 0]);
  });
});

describe('dancing round the ring', () => {
  it('dancers step on to the next spot round the fire together, still dancing, and the mana is unchanged', () => {
    const L = lab();
    for (const e of L.s.entities.list) {
      if (e.kind === KIND_LODGE && e.tribe === 0) removeEntity(L.s.entities, e);
      if (e.kind === KIND_KIN && e.tribe === 0 && e.role === ROLE_KIN) removeEntity(L.s.entities, e);
    }
    compactEntities(L.s.entities);
    const fire = building(L, 0, BT_CAMPFIRE, 30, 30);
    const kin = Array.from({ length: 4 }, (_, k) => put(L, 0, ROLE_KIN, 26, 26 + k));
    order(L, 0, { type: 'Dance', units: kin.map((k) => k.id), campfire: fire.id });
    run(L, 300, () => kin.every((k) => k.state === KIN_DANCING && !danceStepping(k)));
    const cycle = danceCycle(L.s, fire);
    expect(cycle.length).toBeGreaterThanOrEqual(4);
    const at0 = kin.map((k) => k.jobNode);
    for (const u of at0) expect(cycle).toContain(u);
    const tribe = L.s.tribes[0]!;
    let stepping = 0;
    run(L, DANCE_STEP_TICKS + 1, () => {
      if (kin.some(danceStepping)) stepping++;
      for (const k of kin) expect(k.state).toBe(KIN_DANCING);
      expect(manaIncome(L.s, tribe).dancing).toBe(4);
      return kin.every((k) => k.jobNode !== at0[kin.indexOf(k)]);
    });
    expect(stepping).toBeGreaterThan(0);
    kin.forEach((k, n) => expect(k.jobNode).toBe(cycle[(cycle.indexOf(at0[n]!) + 1) % cycle.length]));
    run(L, 200, () => kin.every((k) => !danceStepping(k)));
    for (const k of kin) {
      expect(k.state).toBe(KIN_DANCING);
      expect(k.node).toBe(k.jobNode);
    }
  });
});

describe('determinism', () => {
  it('two sims given the stage 10 orders stay in step', () => {
    const play = () => {
      const s = createMatch(5, { wanderers: 4, rival: true });
      const q = new CommandQueue();
      const units = (role: number) => s.entities.list.filter((e) => e.kind === KIND_KIN && (e as Kin).tribe === 0 && (e as Kin).role === role).map((e) => e.id);
      const sums: number[] = [];
      for (let t = 0; t < 1500; t++) {
        const push = (c: CommandPayload) => q.push({ ...c, tick: s.tick + 2, player: 0 } as Command);
        if (t === 10) {
          const ks = units(ROLE_KIN).slice(0, 4);
          const home = s.tribes[0]!.homeNode;
          const face = nodeFace(s.graph, home);
          push({ type: 'StandGround', units: ks.slice(0, 2), on: true });
          push({ type: 'Patrol', units: ks.slice(2), points: [{ face, i: 10, j: 10 }, { face, i: 14, j: 12 }] });
          push({ type: 'GuardCaller', units: units(ROLE_SPEAR) });
        }
        step(s, q.take(s.tick));
        sums.push(checksumState(s));
      }
      return sums;
    };
    expect(play()).toEqual(play());
  });
});
