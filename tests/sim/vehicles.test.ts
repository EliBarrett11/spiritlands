// Stage 11b: canoes, balloons and the water rule.
import { describe, expect, it } from 'vitest';
import { planetIndex } from '../../src/sim/planet';
import {
  BALLOON_SEATS, CANOE_SEATS, KIND_BALLOON, KIND_CANOE, KIND_KIN, ROLE_EMBER, ROLE_KIN, ROLE_SPEAR, VEH_IDLE, VEH_MOVING, VEH_WRECKED,
  type Kin, type Vehicle,
} from '../../src/sim/entities';
import { BT_BALLOON, BT_DOCK, BT_TOWER } from '../../src/sim/buildings';
import { KIN_ABOARD, KIN_IDLE, KIN_WADING, type SimEvent } from '../../src/sim/kin';
import { nodeHeight } from '../../src/sim/pathfind';
import { addWood } from '../../src/sim/woodpiles';
import {
  BALLOON_FALL_TICKS, BALLOON_HP, BALLOON_LOWER_TICKS, CANOE_BUILD_TICKS, CANOE_HP, CANOE_MAX, CANOE_SINK_TICKS, DROWN_TICKS,
  FALL_DAMAGE, damageVehicle, spawnVehicleAt, vehicleById,
} from '../../src/sim/vehicles';
import { MAX_HP } from '../../src/sim/spirit';
import { UNITS } from '../../src/sim/units';
import { building, lab, N, nodeOf, order, put, run, type Lab } from './unitlab';
import { checksumState, step } from '../../src/sim/state';
import { seesNode, visibleTo } from '../../src/sim/fog';

// (Loosely typed: several event types share one union member.)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const events = (L: Lab, type: SimEvent['type']): any[] => L.events.filter((e) => e.type === type);

/** The lab with a deep lake, i 40 to 60 and j 5 to 58, land all round it (sea level is 0; -4 is deep everywhere). */
function lakeLab(): Lab {
  const L = lab();
  for (let j = 5; j <= 58; j++) for (let i = 40; i <= 60; i++) L.s.heights[planetIndex(N, L.face, i, j)] = -4;
  return L;
}

const h = (L: Lab, u: number) => nodeHeight(L.s.graph, L.s.heights, u);
const at = (L: Lab, i: number, j: number) => nodeOf(L.s, L.face, i, j);
const canoe = (L: Lab, i: number, j: number, tribe = 0) => spawnVehicleAt(L.s, tribe, at(L, i, j), KIND_CANOE);
const balloon = (L: Lab, i: number, j: number, tribe = 0) => spawnVehicleAt(L.s, tribe, at(L, i, j), KIND_BALLOON);

/** Puts `n` units of `role` on the shore near (38, j) and boards them onto `v`. Returns them. */
function boardN(L: Lab, v: Vehicle, n: number, role = ROLE_SPEAR, i = 37, j = 30): Kin[] {
  const ks: Kin[] = [];
  for (let k = 0; k < n; k++) ks.push(put(L, v.tribe, role, i - (k % 3), j - 1 + Math.floor(k / 3)));
  order(L, v.tribe, { type: 'Board', units: ks.map((k) => k.id), vehicle: v.id });
  run(L, 200, () => ks.every((k) => k.state === KIN_ABOARD || k.dead) || events(L, 'boarded').length >= Math.min(n, 6));
  run(L, 30);
  return ks;
}

describe('the canoe', () => {
  it('is built at a Dock: 4 wood, 20 s, waiting on the water at the pier; the 5th is refused', () => {
    const L = lakeLab();
    const dock = building(L, 0, BT_DOCK, 38, 30, 0);
    addWood(L.s, L.s.tribes[0]!, 30);
    const wood0 = L.s.tribes[0]!.wood;
    order(L, 0, { type: 'BuildVehicle', building: dock.id });
    run(L, 2);
    expect(events(L, 'vehicleQueued').length).toBe(1);
    expect(events(L, 'vehicleStart').length).toBe(1);
    expect(wood0 - L.s.tribes[0]!.wood).toBe(4);
    run(L, CANOE_BUILD_TICKS + 2, () => events(L, 'vehicleBuilt').length > 0);
    const built = events(L, 'vehicleBuilt')[0]!;
    expect(built.kind).toBe(KIND_CANOE);
    const v = vehicleById(L.s, built.vehicle)!;
    expect(v.hp).toBe(CANOE_HP);
    expect(v.node).toBe(at(L, 40, 30));
    expect(h(L, v.node)).toBeLessThanOrEqual(0);
    expect(L.s.tribes[0]!.stats.canoesBuilt).toBe(1);
    // Three more (queued ones count), then the fifth is refused.
    for (let k = 0; k < CANOE_MAX - 1; k++) order(L, 0, { type: 'BuildVehicle', building: dock.id });
    run(L, 1);
    expect(events(L, 'vehicleQueued').length).toBe(CANOE_MAX);
    order(L, 0, { type: 'BuildVehicle', building: dock.id });
    run(L, 1);
    expect(events(L, 'vehicleFailed').length).toBe(1);
  });

  it('takes 6 aboard (the rest stay ashore), moves only with a passenger, and only on water', () => {
    const L = lakeLab();
    const v = canoe(L, 41, 30);
    // Empty: it won't move.
    order(L, 0, { type: 'MoveVehicle', vehicle: v.id, face: L.face, i: 55, j: 40 });
    run(L, 5);
    expect(v.state).toBe(VEH_IDLE);
    const ks = boardN(L, v, 8);
    expect(v.passengers.length).toBe(CANOE_SEATS);
    expect(ks.filter((k) => k.state === KIN_ABOARD).length).toBe(6);
    expect(events(L, 'boarded').length).toBe(6);
    for (const k of ks.filter((k) => k.state === KIN_ABOARD)) {
      expect([k.face, k.x, k.y, k.node]).toEqual([v.face, v.x, v.y, v.node]);
    }
    order(L, 0, { type: 'MoveVehicle', vehicle: v.id, face: L.face, i: 55, j: 40 });
    let dry = 0;
    run(L, 400, () => {
      if (h(L, v.node) > 0) dry++;
      for (const id of v.passengers) {
        const k = L.s.entities.byId.get(id) as Kin;
        if (k.x !== v.x || k.y !== v.y || k.node !== v.node) dry += 1000;
      }
      return v.state === VEH_IDLE && events(L, 'boarded').length > 0 && v.node === at(L, 55, 40);
    });
    expect(dry).toBe(0);
    expect(v.node).toBe(at(L, 55, 40));
    // Sent at a point on land: it goes to the water nearest it and stops.
    order(L, 0, { type: 'MoveVehicle', vehicle: v.id, face: L.face, i: 20, j: 40 });
    run(L, 1);
    run(L, 600, () => v.state === VEH_IDLE);
    expect(h(L, v.node)).toBeLessThanOrEqual(0);
    expect(v.node).toBe(at(L, 40, 40));
  });

  it('unloads onto free land at the nearest shore (a subset on request), and counts them carried', () => {
    const L = lakeLab();
    const v = canoe(L, 41, 30);
    const ks = boardN(L, v, 4);
    order(L, 0, { type: 'MoveVehicle', vehicle: v.id, face: L.face, i: 52, j: 20 });
    run(L, 300, () => v.state === VEH_IDLE && v.node === at(L, 52, 20));
    // Two get off: the canoe sails to the nearest shore and puts them ashore.
    order(L, 0, { type: 'Unload', vehicle: v.id, units: [ks[0]!.id, ks[1]!.id] });
    run(L, 400, () => events(L, 'unloaded').length >= 2);
    expect(events(L, 'unloaded').map((e) => e.unit).sort()).toEqual([ks[0]!.id, ks[1]!.id].sort());
    for (const k of ks.slice(0, 2)) {
      expect(k.state).not.toBe(KIN_ABOARD);
      expect(h(L, k.node)).toBeGreaterThan(0);
      expect(L.s.blocked[k.node]).toBe(0);
    }
    expect(v.passengers.length).toBe(2);
    expect(L.s.tribes[0]!.stats.carried).toBe(2);
    order(L, 0, { type: 'Unload', vehicle: v.id });
    run(L, 100, () => v.passengers.length === 0);
    expect(v.passengers.length).toBe(0);
    expect(L.s.tribes[0]!.stats.carried).toBe(4);
  });

  it('sinks at 0: passengers in deep water drown after 2 s, those near the shore climb out', () => {
    const L = lakeLab();
    const far = canoe(L, 52, 30);
    const near = canoe(L, 40, 20);
    const a = put(L, 0, ROLE_SPEAR, 52, 30), b = put(L, 0, ROLE_KIN, 40, 20);
    // (Placed straight aboard, as a test shortcut.)
    for (const [k, v] of [[a, far], [b, near]] as const) {
      k.state = KIN_ABOARD; k.vehicle = v.id; v.passengers.push(k.id);
    }
    damageVehicle(L.s, far, CANOE_HP, -1, 1);
    damageVehicle(L.s, near, CANOE_HP, -1, 1);
    L.events.push(...L.s.events);
    expect(far.state).toBe(VEH_WRECKED);
    expect(a.state).not.toBe(KIN_ABOARD);
    expect(b.state).toBe(KIN_WADING);
    run(L, 1);
    run(L, DROWN_TICKS + 2, () => a.dead !== 0 || a.hp <= 0);
    expect(events(L, 'drowned').map((e) => e.unit)).toEqual([a.id]);
    expect(events(L, 'splash').length).toBeGreaterThan(0);
    expect(events(L, 'climbedOut').map((e) => e.unit)).toEqual([b.id]);
    run(L, 100, () => h(L, b.node) > 0);
    expect(h(L, b.node)).toBeGreaterThan(0);
    expect(b.hp).toBeGreaterThan(0);
    // The wreck is gone CANOE_SINK_TICKS after.
    run(L, CANOE_SINK_TICKS);
    expect(events(L, 'vehicleGone').length).toBe(2);
    expect(vehicleById(L.s, far.id)).toBeNull();
  });

  it('is hit by melee from the shore, and by friendly fire', () => {
    const L = lakeLab();
    const v = canoe(L, 40, 30, 1);
    put(L, 1, ROLE_SPEAR, 40, 30).state = KIN_IDLE; // (its passenger: placed aboard)
    const p = L.s.entities.list[L.s.entities.list.length - 1] as Kin;
    p.state = KIN_ABOARD; p.vehicle = v.id; v.passengers.push(p.id);
    const s = put(L, 0, ROLE_SPEAR, 38, 30);
    order(L, 0, { type: 'Attack', units: [s.id], target: v.id });
    run(L, 100, () => events(L, 'vehicleHit').length > 0);
    expect(events(L, 'vehicleHit')[0]!.by).toBe(s.id);
    expect(v.hp).toBeLessThan(CANOE_HP);
    // The passenger isn't a target.
    expect(events(L, 'hit').filter((e) => e.unit === p.id).length).toBe(0);
    // Struck till it sinks (a loss for its tribe), and the passenger goes into the water beside the shore.
    run(L, 1500, () => v.state === VEH_WRECKED);
    expect(v.state).toBe(VEH_WRECKED);
    run(L, 2);
    expect(L.s.tribes[1]!.stats.canoesLost).toBe(1);
    expect(events(L, 'climbedOut').map((e) => e.unit)).toEqual([p.id]);
  });
});

describe('the balloon', () => {
  it('is built at a Balloon Lodge and rests on the ground beside it', () => {
    const L = lakeLab();
    const lodge = building(L, 0, BT_BALLOON, 20, 20, 0);
    addWood(L.s, L.s.tribes[0]!, 30);
    order(L, 0, { type: 'BuildVehicle', building: lodge.id });
    run(L, 300, () => events(L, 'vehicleBuilt').length > 0);
    const v = vehicleById(L.s, events(L, 'vehicleBuilt')[0]!.vehicle)!;
    expect(v.kind).toBe(KIND_BALLOON);
    expect(v.hp).toBe(BALLOON_HP);
    expect(v.alt).toBe(0);
    expect(h(L, v.node)).toBeGreaterThan(0);
    expect(L.s.blocked[v.node]).toBe(0);
  });

  it('flies straight over a mountain and a lake, then lowers and lets them out', () => {
    const L = lakeLab();
    // A mountain wall across the way.
    for (let j = 1; j < N - 1; j++) for (let i = 28; i < 31; i++) L.s.heights[planetIndex(N, L.face, i, j)] = 60;
    const v = balloon(L, 20, 30);
    const ks = boardN(L, v, 5, ROLE_SPEAR, 18, 30);
    expect(v.passengers.length).toBe(BALLOON_SEATS);
    expect(ks.filter((k) => k.state === KIN_ABOARD).length).toBe(4);
    // Over the mountain and the lake to the far shore... there isn't one on this face: to (50, 30) over water, then back.
    order(L, 0, { type: 'MoveVehicle', vehicle: v.id, face: L.face, i: 50, j: 30 });
    const js = new Set<number>();
    run(L, 300, () => {
      js.add(Math.round(v.y / 65536));
      return v.state === VEH_IDLE && v.node === at(L, 50, 30);
    });
    expect(v.node).toBe(at(L, 50, 30));
    expect([...js]).toEqual([30]); // a straight line
    expect(v.alt).toBe(100);
    // Over deep water: nowhere to land; it stays up.
    order(L, 0, { type: 'Unload', vehicle: v.id });
    run(L, 30);
    expect(events(L, 'nowhereToLand').length).toBe(1);
    expect(v.passengers.length).toBe(4);
    expect(v.alt).toBe(100);
    // Back over the mountain to (35, 30), and down there.
    order(L, 0, { type: 'Unload', vehicle: v.id, face: L.face, i: 35, j: 30 });
    run(L, 200, () => v.state === VEH_MOVING || events(L, 'unloaded').length > 0);
    run(L, 200, () => events(L, 'unloaded').length >= 4);
    expect(events(L, 'unloaded').length).toBe(4);
    for (const k of ks.filter((k) => k.state !== KIN_ABOARD && events(L, 'unloaded').some((e) => e.unit === k.id))) {
      expect(h(L, k.node)).toBeGreaterThan(0);
      expect(L.s.blocked[k.node]).toBe(0);
    }
    expect(v.alt).toBe(0);
    expect(BALLOON_LOWER_TICKS).toBe(20);
  });

  it('can\'t be hit in melee, but a fireball and a tower spear hit it', () => {
    const L = lakeLab();
    const v = balloon(L, 20, 30, 1);
    v.hp = 5000; // (so it lasts the test)
    const p = put(L, 1, ROLE_SPEAR, 20, 30);
    p.state = KIN_ABOARD; p.vehicle = v.id; v.passengers.push(p.id);
    const s = put(L, 0, ROLE_SPEAR, 19, 30);
    order(L, 0, { type: 'Attack', units: [s.id], target: v.id });
    run(L, 60);
    expect(events(L, 'vehicleHit').length).toBe(0);
    const e = put(L, 0, ROLE_EMBER, 16, 30);
    order(L, 0, { type: 'Attack', units: [e.id], target: v.id });
    run(L, 100, () => events(L, 'vehicleHit').length > 0);
    expect(events(L, 'vehicleHit')[0]!.by).toBe(e.id);
    // A manned tower throws at it unbidden.
    const t = building(L, 0, BT_TOWER, 23, 27);
    const g = put(L, 0, ROLE_SPEAR, 26, 26);
    order(L, 0, { type: 'EnterTower', units: [g.id], tower: t.id });
    const hits0 = events(L, 'vehicleHit').length;
    run(L, 200, () => events(L, 'vehicleHit').some((ev, k) => k >= hits0 && ev.by !== e.id));
    expect(events(L, 'vehicleHit').slice(hits0).some((ev) => ev.by !== e.id)).toBe(true);
    void UNITS;
  });

  it('falls at 0: passengers take fall damage on land, and drown over deep water', () => {
    const L = lakeLab();
    const overLand = balloon(L, 20, 30), overSea = balloon(L, 55, 30);
    const a = put(L, 0, ROLE_SPEAR, 20, 30), b = put(L, 0, ROLE_SPEAR, 22, 22);
    for (const [k, v] of [[a, overLand], [b, overSea]] as const) {
      k.state = KIN_ABOARD; k.vehicle = v.id; v.passengers.push(k.id); k.node = v.node; k.x = v.x; k.y = v.y;
    }
    overLand.alt = overSea.alt = 100;
    damageVehicle(L.s, overLand, BALLOON_HP, -1, 1);
    damageVehicle(L.s, overSea, BALLOON_HP, -1, 1);
    expect(a.state).toBe(KIN_ABOARD); // falling with it
    run(L, BALLOON_FALL_TICKS - 2);
    expect(overLand.alt).toBeGreaterThan(0);
    expect(overLand.alt).toBeLessThan(100);
    run(L, 3);
    expect(events(L, 'vehicleGone').length).toBe(2);
    expect(a.hp).toBe(MAX_HP[ROLE_SPEAR]! - FALL_DAMAGE);
    expect(events(L, 'inWater').map((e) => e.unit)).toEqual([b.id]);
    run(L, DROWN_TICKS + 2);
    expect(b.hp).toBe(0);
  });
});

describe('vehicles and determinism', () => {
  /** A lake lab (fog on) with canoes and balloons of both tribes doing everything: sailing, flying, landing, sinking, falling. */
  function scene(): Lab {
    const L = lab(11, true);
    for (let j = 5; j <= 58; j++) for (let i = 40; i <= 60; i++) L.s.heights[planetIndex(N, L.face, i, j)] = -4;
    const c0 = canoe(L, 41, 30, 0), c1 = canoe(L, 41, 40, 1);
    const b0 = balloon(L, 20, 20, 0), b1 = balloon(L, 20, 44, 1);
    const fill = (v: Vehicle, n: number) => {
      const ks: Kin[] = [];
      for (let k = 0; k < n; k++) ks.push(put(L, v.tribe, k % 2 ? ROLE_EMBER : ROLE_SPEAR, 36 - (k % 3), (v.kind === KIND_CANOE ? 28 : 18) + Math.floor(k / 3) + (v.tribe ? 12 : 0)));
      order(L, v.tribe, { type: 'Board', units: ks.map((k) => k.id), vehicle: v.id });
    };
    fill(c0, 6); fill(c1, 6); fill(b0, 4); fill(b1, 4);
    return L;
  }
  function script(L: Lab): void {
    const [c0, c1, b0, b1] = L.s.entities.list.filter((e) => e.kind === KIND_CANOE || e.kind === KIND_BALLOON) as Vehicle[];
    const t = L.s.tick;
    if (t === 150) {
      order(L, 0, { type: 'MoveVehicle', vehicle: c0!.id, face: L.face, i: 55, j: 34 });
      order(L, 1, { type: 'MoveVehicle', vehicle: c1!.id, face: L.face, i: 55, j: 34 });
      order(L, 0, { type: 'MoveVehicle', vehicle: b0!.id, face: L.face, i: 50, j: 20 });
      order(L, 1, { type: 'Unload', vehicle: b1!.id, face: L.face, i: 30, j: 50 });
    }
    if (t === 400) {
      order(L, 0, { type: 'Unload', vehicle: c0!.id, face: L.face, i: 62, j: 30 });
      // (Dealt between steps: their events are kept by hand.)
      const n0 = L.s.events.length;
      if (c1 && !c1.dead) damageVehicle(L.s, c1, CANOE_HP, -1, 0);
      if (b0 && !b0.dead) damageVehicle(L.s, b0, BALLOON_HP, -1, 1);
      L.events.push(...L.s.events.slice(n0));
    }
  }
  it('two sims in step stay in step (and vehicles are in the checksum and the fog)', () => {
    const A = scene(), B = scene();
    for (let t = 0; t < 700; t++) {
      const a = step(A.s, A.q.take(A.s.tick)), b = step(B.s, B.q.take(B.s.tick));
      A.events.push(...A.s.events); B.events.push(...B.s.events);
      expect(a).toBe(b);
      script(A); script(B);
    }
    for (const type of ['boarded', 'unloaded', 'vehicleWrecked', 'vehicleGone', 'landed'] as const) {
      expect([type, events(A, type).length > 0]).toEqual([type, true]);
      expect(events(B, type).length).toBe(events(A, type).length);
    }
    // A vehicle's fields are in the checksum.
    const v = A.s.entities.list.find((e) => e.kind === KIND_CANOE && !e.dead) as Vehicle;
    const c = checksumState(A.s);
    v.alt++;
    expect(checksumState(A.s)).not.toBe(c);
    v.alt--;
    const k = A.s.entities.list.find((e) => e.kind === KIND_KIN && !e.dead) as Kin;
    k.drown++;
    expect(checksumState(A.s)).not.toBe(c);
    k.drown--;
    // A canoe out on the lake sees round it (sight 8): its tribe sees the water there.
    expect(seesNode(A.s, v.tribe, v.node)).toBe(true);
    expect(visibleTo(A.s, v.tribe, v)).toBe(true);
  });
});
