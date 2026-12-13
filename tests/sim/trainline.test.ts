// Stage 10: training lines. Kin queue at a unit lodge's door, go in one at a
// time (stage 14a: paying no wood), and leave the line when given other orders.
import { describe, expect, it } from 'vitest';
import { step } from '../../src/sim/state';
import { KIND_KIN, ROLE_KIN, ROLE_SPEAR, type Kin, type Lodge } from '../../src/sim/entities';
import { BT_SPEAR, BUILDING_TYPES, footprintGrid } from '../../src/sim/buildings';
import { LINE_MAX, footprintOf, lineSpots, waitingForWood } from '../../src/sim/lodges';
import { JOB_GATHER, JOB_MOVE, JOB_TRAINLINE, KIN_HOME, KIN_QUEUING, within } from '../../src/sim/kin';
import { addWood, takeWoodNear } from '../../src/sim/woodpiles';
import { free } from '../../src/sim/solid';
import { building, lab, order, put, run, type Lab } from './unitlab';

const SPEAR_WOOD = BUILDING_TYPES[BT_SPEAR]!.trainWood;

/** Sets tribe 0's wood (adding piles at home, or taking logs away). */
function setWood(L: Lab, n: number): void {
  const t = L.s.tribes[0]!;
  if (t.wood < n) addWood(L.s, t, n - t.wood);
  else t.woodUsed += takeWoodNear(L.s, 0, t.homeNode, t.wood - n);
}

/** A War Lodge on the lab face for tribe 0 (door toward +i at (22, 20)), and `count` of its Kin standing a little off. */
function setup(count: number, wood = 30, seed = 11): { L: Lab; l: Lodge; kin: Kin[] } {
  const L = lab(seed);
  const l = building(L, 0, BT_SPEAR, 20, 20, 0);
  const kin: Kin[] = [];
  for (let k = 0; k < count; k++) kin.push(put(L, 0, ROLE_KIN, 30 + (k % 6), 26 + Math.floor(k / 6)));
  setWood(L, wood);
  return { L, l, kin };
}

const ids = (ks: Kin[]) => ks.map((k) => k.id);

describe('line spots', () => {
  it('start at the door and wrap round the building outside the walkway, each its own free point', () => {
    const { L, l } = setup(0);
    const spots = lineSpots(L.s, l);
    expect(spots[0]).toBe(l.door);
    expect(spots.length).toBe(LINE_MAX);
    expect(new Set(spots).size).toBe(spots.length);
    const feet = new Set(footprintOf(L.s, l));
    const walkway = new Set(footprintGrid(L.s.graph.topo, 64, l.face, l.gi, l.gj, l.btype, l.facing, 1)!);
    for (const u of spots) {
      expect(feet.has(u)).toBe(false);
      expect(free(L.s, u)).toBe(true);
    }
    // All but the door are two out (outside the walkway ring), and each is next to the one before.
    for (const u of spots.slice(1)) expect(walkway.has(u)).toBe(false);
    for (let k = 1; k < spots.length; k++) expect(within(L.s.graph, spots[k - 1]!, spots[k]!, 16)).toBe(true);
  });
});

describe('training lines', () => {
  it('Kin sent queue in order and go in one at a time (stage 14a: no wood)', () => {
    const { L, l, kin } = setup(4, 30);
    const sent = kin.slice(0, 3);
    order(L, 0, { type: 'QueueTrain', units: ids(sent), building: l.id });
    run(L, 1);
    expect(l.line).toEqual(ids(sent));
    expect(l.queue).toBe(3);
    for (const k of sent) expect(k.job).toBe(JOB_TRAINLINE);
    expect(kin[3]!.job).not.toBe(JOB_TRAINLINE);
    const spots = lineSpots(L.s, l);
    // They walk to their spots (and stand there facing the door), the front one goes in.
    let starts = 0, maxInside = 0, queued = 0;
    const order0: number[] = [];
    const woodUsed0 = L.s.tribes[0]!.woodUsed;
    run(L, 3 * 150 + 900, () => {
      queued = Math.max(queued, sent.filter((k) => !k.dead && k.state === KIN_QUEUING).length);
      for (const e of L.s.events) {
        if (e.type === 'trainStart') {
          starts++;
          // The one in front went in (stage 14a: paying nothing).
          order0.push(l.trainee);
          expect(L.s.tribes[0]!.woodUsed - woodUsed0).toBe(0);
        }
      }
      maxInside = Math.max(maxInside, l.trainTimer > 0 ? 1 : 0);
      // Those still in the line stand on (or walk to) their own spots, front first.
      l.line.forEach((id, n) => expect((L.s.entities.byId.get(id) as Kin).jobNode).toBe(spots[n]));
      return starts === 3 && l.trainTimer === 0;
    });
    expect(queued).toBeGreaterThanOrEqual(2);
    expect(maxInside).toBe(1);
    expect(order0).toEqual(ids(sent));
    expect(L.events.filter((e) => e.type === 'trained').length).toBe(3);
    expect(L.s.entities.list.filter((e) => e.kind === KIND_KIN && e.role === ROLE_SPEAR && e.tribe === 0).length).toBe(3);
    expect(l.queue).toBe(0);
  }, 30000);

  it('stage 14a: the front Kin goes in at once with no wood in store, and nobody waits for wood', () => {
    const { L, l, kin } = setup(2, 0);
    order(L, 0, { type: 'QueueTrain', units: ids(kin), building: l.id });
    const used = L.s.tribes[0]!.woodUsed;
    let emptied = 0;
    run(L, 600, () => {
      const before = L.s.tribes[0]!.woodUsed;
      setWood(L, 0);
      emptied += L.s.tribes[0]!.woodUsed - before;
      for (const k of kin) if (!k.dead) expect(waitingForWood(L.s, k)).toBe(false);
      return l.trainTimer > 0;
    });
    expect(l.trainTimer).toBeGreaterThan(0);
    expect(l.trainee).toBe(kin[0]!.id);
    expect(kin[0]!.dead).toBe(1);
    expect(l.line).toEqual([kin[1]!.id]);
    expect(L.s.tribes[0]!.woodUsed - emptied).toBe(used);
    expect(SPEAR_WOOD).toBe(0);
  }, 30000);

  it('a Kin given another order leaves the line and those behind step up', () => {
    // (Stage 14a: the first goes straight in; a very slow training keeps the rest waiting in line.)
    const { L, l, kin: all } = setup(5, 0);
    L.s.tribes[0]!.trainPercent = 100000;
    order(L, 0, { type: 'QueueTrain', units: ids(all), building: l.id });
    const kin = all.slice(1);
    run(L, 600, () => l.trainee === all[0]!.id && kin.every((k) => k.state === KIN_QUEUING));
    const spots = lineSpots(L.s, l);
    expect(kin.map((k) => k.jobNode)).toEqual(spots.slice(0, 4));
    order(L, 0, { type: 'MoveUnits', units: [kin[1]!.id], face: L.face, i: 40, j: 40 });
    run(L, 2);
    expect(kin[1]!.job).toBe(JOB_MOVE);
    expect(l.line).toEqual([kin[0]!.id, kin[2]!.id, kin[3]!.id]);
    expect(kin[2]!.jobNode).toBe(spots[1]);
    expect(kin[3]!.jobNode).toBe(spots[2]);
    run(L, 200, () => kin[2]!.state === KIN_QUEUING && kin[3]!.state === KIN_QUEUING);
    expect(within(L.s.graph, kin[2]!.node, spots[1]!, 10)).toBe(true);
    // Gathering takes one out too.
    order(L, 0, { type: 'GatherTree', units: [kin[0]!.id], tree: -1 });
    order(L, 0, { type: 'Pray', units: [kin[0]!.id] });
    run(L, 2);
    expect(l.line).toEqual([kin[2]!.id, kin[3]!.id]);
    expect(kin[2]!.jobNode).toBe(spots[0]);
  }, 30000);

  it('a full line refuses the rest; they carry on with what they were doing', () => {
    const { L, l, kin } = setup(LINE_MAX + 2, 0);
    for (const k of kin) k.timer = 1000; // (standing idle)
    order(L, 0, { type: 'QueueTrain', units: ids(kin), building: l.id });
    run(L, 1);
    expect(l.line).toEqual(ids(kin.slice(0, LINE_MAX)));
    for (const k of kin.slice(LINE_MAX)) expect(k.job).not.toBe(JOB_TRAINLINE);
    // Sending one already in the line again keeps its place.
    order(L, 0, { type: 'QueueTrain', units: [kin[3]!.id], building: l.id });
    run(L, 1);
    expect(l.line).toEqual(ids(kin.slice(0, LINE_MAX)));
  });

  it('Train sends the nearest free Kin of the tribe to the line', () => {
    const { L, l } = setup(0, 0);
    // Three idle Kin, 4, 8 and 12 points from the door; one gathering nearer but carrying a log.
    const far = put(L, 0, ROLE_KIN, 34, 20), mid = put(L, 0, ROLE_KIN, 30, 20), near = put(L, 0, ROLE_KIN, 26, 20);
    const carrier = put(L, 0, ROLE_KIN, 24, 22);
    carrier.job = JOB_GATHER;
    carrier.carrying = 1;
    for (const k of [far, mid, near, carrier]) k.timer = 1000;
    order(L, 0, { type: 'Train', building: l.id, count: 2 });
    run(L, 1);
    expect(l.line).toEqual([near.id, mid.id]);
    expect(far.job).not.toBe(JOB_TRAINLINE);
    expect(carrier.job).toBe(JOB_GATHER);
    expect(L.events.some((e) => e.type === 'trainQueued')).toBe(true);
    // Not for another player's lodge, or a hut.
    order(L, 1, { type: 'Train', building: l.id, count: 1 });
    order(L, 1, { type: 'QueueTrain', units: [far.id], building: l.id });
    run(L, 1);
    expect(l.line.length).toBe(2);
  });

  it('a Kin in a lodge can be sent, and comes out', () => {
    const { L, l, kin } = setup(1, 0);
    const k = kin[0]!;
    run(L, 600, () => k.state === KIN_HOME);
    if (k.state === KIN_HOME) {
      order(L, 0, { type: 'QueueTrain', units: [k.id], building: l.id });
      run(L, 1);
      expect(k.state).not.toBe(KIN_HOME);
      expect(l.line).toEqual([k.id]);
    }
  }, 30000);

  it('the line breaks up when the lodge is destroyed', () => {
    const { L, l, kin } = setup(3, 0);
    order(L, 0, { type: 'QueueTrain', units: ids(kin), building: l.id });
    run(L, 50);
    expect(l.line.length).toBe(3);
    // Raise the ground under it: it is wrecked.
    for (let k = 0; k < 6; k++) L.q.push({ type: 'RaiseLand', tick: L.s.tick + k, player: 0, face: L.face, i: 20, j: 20, radius: 2 });
    run(L, 10);
    expect(l.wreck > 0 || l.dead).toBeTruthy();
    expect(l.line).toEqual([]);
    for (const k of kin) expect(k.job).not.toBe(JOB_TRAINLINE);
  });

  it('two sims fed the same line orders stay in step', () => {
    const make = () => {
      const x = setup(6, 6);
      order(x.L, 0, { type: 'QueueTrain', units: ids(x.kin.slice(0, 4)), building: x.l.id });
      order(x.L, 0, { type: 'Train', building: x.l.id, count: 2 });
      x.L.q.push({ type: 'MoveUnits', tick: 60, player: 0, units: [x.kin[1]!.id], face: x.L.face, i: 40, j: 30 });
      x.L.q.push({ type: 'QueueTrain', tick: 200, player: 0, units: [x.kin[1]!.id], building: x.l.id });
      return x;
    };
    const a = make(), b = make();
    for (let t = 0; t < 900; t++) {
      expect(step(b.L.s, b.L.q.take(b.L.s.tick))).toBe(step(a.L.s, a.L.q.take(a.L.s.tick)));
    }
    expect(a.L.s.entities.list.some((e) => e.kind === KIND_KIN && e.role === ROLE_SPEAR)).toBe(true);
  }, 30000);
});
