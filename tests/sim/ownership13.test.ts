// Stage 13: a player can only order its own tribe. For every command type,
// tribe 1's command naming tribe 0's units, buildings or vehicles leaves
// everything of tribe 0's as it would have been without it (compared with a
// world that never got the command). Each case is also given by tribe 0
// itself, to show it does change something there.
import { describe, expect, it } from 'vitest';
import { createMatch, step, type MatchState } from '../../src/sim/state';
import { type Command, type CommandPayload } from '../../src/sim/commands';
import { planetIndex } from '../../src/sim/planet';
import {
  KIND_BALLOON, KIND_CANOE, KIND_KIN, KIND_TREE, ROLE_CALLER, ROLE_KIN, ROLE_SPEAR, compactEntities, nodeFace, placeAtNode,
  removeEntity, type Kin,
} from '../../src/sim/entities';
import { KIN_ABOARD, KIN_TOWER, spawnKinAt } from '../../src/sim/kin';
import { createLodge } from '../../src/sim/lodges';
import { BT_BALLOON, BT_CAMPFIRE, BT_DOCK, BT_SPEAR, BT_TOWER } from '../../src/sim/buildings';
import { spawnVehicleAt } from '../../src/sim/vehicles';
import { addWood } from '../../src/sim/woodpiles';
import { fillCharges } from '../../src/sim/spirit';
import { nodeCoords } from '../../src/sim/entities';

const N = 32;

interface World {
  s: MatchState;
  face: number;
  kin: Kin[];
  spear: Kin;
  inTower: Kin;
  enemy: Kin;
  tower: number;
  campfire: number;
  lodge: number;
  dock: number;
  canoe: number;
  balloon: number;
  tree: number;
  circle: { face: number; i: number; j: number };
}

/**
 * A small world with tribe 0's things on a flat face away from both homes (a
 * lake in it): Kin, a Spearbearer, one up a Lookout Tower, a Campfire, a War
 * Lodge, a Dock with a canoe and a Balloon Lodge with a balloon (each with a
 * passenger), and one of tribe 1's Kin.
 */
function world(): World {
  const s = createMatch(11, { planetN: N, wanderers: 0, rival: true, fog: false });
  const homes = s.tribes.map((t) => nodeFace(s.graph, t.homeNode));
  const face = [0, 1, 2, 3, 4, 5].find((f) => !homes.includes(f))!;
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) s.heights[planetIndex(N, face, i, j)] = i >= 22 && i <= 29 && j >= 4 && j <= 27 ? -4 : 10;
  for (const e of s.entities.list) if (e.face === face && !(e.kind === KIND_KIN && e.role === ROLE_CALLER)) removeEntity(s.entities, e);
  compactEntities(s.entities);
  const at = (i: number, j: number) => s.graph.topo.uniqueOf[planetIndex(N, face, i, j)]!;
  const put = (tribe: number, role: number, i: number, j: number) => {
    const k = spawnKinAt(s, tribe, at(i, j), role);
    placeAtNode(s.graph, k, at(i, j));
    return k;
  };
  const t0 = s.tribes[0]!;
  const kin = [put(0, ROLE_KIN, 10, 10), put(0, ROLE_KIN, 11, 10), put(0, ROLE_KIN, 12, 10)];
  const spear = put(0, ROLE_SPEAR, 10, 12);
  const inTower = put(0, ROLE_SPEAR, 6, 20);
  const enemy = put(1, ROLE_KIN, 14, 14);
  const tower = createLodge(s, t0, face, 4, 20, true, 0, BT_TOWER);
  const campfire = createLodge(s, t0, face, 5, 5, true, 0, BT_CAMPFIRE);
  const lodge = createLodge(s, t0, face, 14, 22, true, 0, BT_SPEAR);
  const dock = createLodge(s, t0, face, 20, 8, true, 0, BT_DOCK);
  const blodge = createLodge(s, t0, face, 16, 4, true, 0, BT_BALLOON);
  void blodge;
  addWood(s, t0, 40);
  fillCharges(t0);
  const canoe = spawnVehicleAt(s, 0, at(23, 15), KIND_CANOE);
  const balloon = spawnVehicleAt(s, 0, at(18, 26), KIND_BALLOON);
  const sailor = put(0, ROLE_KIN, 21, 15);
  const flyer = put(0, ROLE_KIN, 18, 25);
  // Tribe 0 puts a unit up the tower and boards its vehicles.
  const tick = () => s.tick;
  const cmds: Command[] = [
    { type: 'EnterTower', units: [inTower.id], tower: tower.id, tick: tick(), player: 0 },
    { type: 'Board', units: [sailor.id], vehicle: canoe.id, tick: tick(), player: 0 },
    { type: 'Board', units: [flyer.id], vehicle: balloon.id, tick: tick(), player: 0 },
  ];
  step(s, cmds);
  for (let t = 0; t < 120 && !(inTower.state === KIN_TOWER && sailor.state === KIN_ABOARD && flyer.state === KIN_ABOARD); t++) step(s, []);
  expect([inTower.state, sailor.state, flyer.state]).toEqual([KIN_TOWER, KIN_ABOARD, KIN_ABOARD]);
  const tree = s.entities.list.find((e) => e.kind === KIND_TREE && !e.dead)!;
  const c = s.entities.byId.get(t0.circle)!;
  const [cx, cy] = nodeCoords(s.graph, c.node, c.face);
  return {
    s, face, kin, spear, inTower, enemy, tower: tower.id, campfire: campfire.id, lodge: lodge.id, dock: dock.id,
    canoe: canoe.id, balloon: balloon.id, tree: tree.id, circle: { face: c.face, i: (cx + 32768) >> 16, j: (cy + 32768) >> 16 },
  };
}

/** Everything of tribe 0's (its entities with all their fields, and the tribe), as text, plus the ground under it. */
function tribe0(s: MatchState): string {
  const mine = s.entities.list.filter((e) => 'tribe' in e && (e as { tribe: number }).tribe === 0);
  const heights: number[] = [];
  for (const e of mine) heights.push(s.heights[s.graph.g0[e.node]!]!);
  return JSON.stringify({ mine, tribe: s.tribes[0], heights });
}

/** tribe0() after the command (or none) and 1 tick, and after 20 more. */
function play(cmd: ((w: World) => CommandPayload) | null, player: number): string[] {
  const w = world();
  const cmds = cmd ? [{ ...cmd(w), tick: w.s.tick, player } as Command] : [];
  step(w.s, cmds);
  const out = [tribe0(w.s)];
  for (let t = 0; t < 20; t++) step(w.s, []);
  out.push(tribe0(w.s));
  return out;
}

let control: string[] | null = null;

/** The world's units of tribe 0 (Kin and the Spearbearer). */
const units0 = (w: World) => [...w.kin, w.spear].map((k) => k.id);
const at = (w: World, i: number, j: number) => ({ face: w.face, i, j });

/** Each command type, naming tribe 0's things; `own`: whether tribe 0 giving it changes something of its own. */
const CASES: { type: CommandPayload['type']; cmd: (w: World) => CommandPayload; own: boolean }[] = [
  { type: 'noop', cmd: () => ({ type: 'noop' }), own: false },
  // (Sculpting names no one's things: it can't touch the ground under a Spirit Circle, whoever sculpts.)
  { type: 'RaiseLand', cmd: (w) => ({ type: 'RaiseLand', ...w.circle, radius: 1 }), own: false },
  { type: 'LowerLand', cmd: (w) => ({ type: 'LowerLand', ...w.circle, radius: 1 }), own: false },
  { type: 'FlattenLand', cmd: (w) => ({ type: 'FlattenLand', ...w.circle, radius: 1 }), own: false },
  { type: 'MoveUnits', cmd: (w) => ({ type: 'MoveUnits', units: units0(w), ...at(w, 8, 26) }), own: true },
  { type: 'GatherTree', cmd: (w) => ({ type: 'GatherTree', units: units0(w), tree: w.tree }), own: true },
  { type: 'PlaceBuilding', cmd: (w) => ({ type: 'PlaceBuilding', building: 'lodge', ...at(w, 10, 16) }), own: true },
  { type: 'Pray', cmd: (w) => ({ type: 'Pray', units: units0(w) }), own: true },
  { type: 'CastSpell', cmd: (w) => ({ type: 'CastSpell', spell: 'spirit_bolt', ...at(w, 14, 14) }), own: true },
  { type: 'SetCharging', cmd: () => ({ type: 'SetCharging', spell: 'spirit_bolt', on: false }), own: true },
  { type: 'Train', cmd: (w) => ({ type: 'Train', building: w.lodge, count: 2 }), own: true },
  { type: 'Attack', cmd: (w) => ({ type: 'Attack', units: units0(w), target: w.enemy.id }), own: true },
  { type: 'AttackMove', cmd: (w) => ({ type: 'AttackMove', units: units0(w), ...at(w, 8, 26) }), own: true },
  { type: 'Guard', cmd: (w) => ({ type: 'Guard', units: units0(w), ...at(w, 8, 26), radius: 5 }), own: true },
  { type: 'EnterTower', cmd: (w) => ({ type: 'EnterTower', units: [w.spear.id], tower: w.tower }), own: false },
  { type: 'ExitTower', cmd: (w) => ({ type: 'ExitTower', units: [w.inTower.id] }), own: true },
  { type: 'Dance', cmd: (w) => ({ type: 'Dance', units: units0(w), campfire: w.campfire }), own: true },
  { type: 'QueueTrain', cmd: (w) => ({ type: 'QueueTrain', units: units0(w), building: w.lodge }), own: true },
  { type: 'GuardCaller', cmd: (w) => ({ type: 'GuardCaller', units: units0(w) }), own: true },
  { type: 'Patrol', cmd: (w) => ({ type: 'Patrol', units: units0(w), points: [at(w, 8, 26), at(w, 12, 26)] }), own: true },
  { type: 'StandGround', cmd: (w) => ({ type: 'StandGround', units: units0(w), on: true }), own: true },
  { type: 'Board', cmd: (w) => ({ type: 'Board', units: units0(w), vehicle: w.canoe }), own: true },
  { type: 'MoveVehicle', cmd: (w) => ({ type: 'MoveVehicle', vehicle: w.canoe, ...at(w, 25, 25) }), own: true },
  { type: 'Unload', cmd: (w) => ({ type: 'Unload', vehicle: w.balloon }), own: true },
  { type: 'BuildVehicle', cmd: (w) => ({ type: 'BuildVehicle', building: w.dock }), own: true },
];

describe("tribe 1's commands naming tribe 0's things change nothing of tribe 0's", () => {
  it('covers every command type', () => {
    const types = CASES.map((c) => c.type);
    expect(new Set(types).size).toBe(types.length);
    expect(types.length).toBe(25);
  });

  for (const c of CASES) {
    it(c.type, () => {
      control ??= play(null, 0);
      expect(play(c.cmd, 1)).toEqual(control);
      // (The same from a player outside the match is ignored too.)
      if (c.type === 'MoveUnits') expect(play(c.cmd, 7)).toEqual(control);
      if (c.own) expect(play(c.cmd, 0)).not.toEqual(control);
    });
  }

  it("tribe 1's own units can't board tribe 0's canoe or climb its tower", () => {
    control ??= play(null, 0);
    expect(play((w) => ({ type: 'Board', units: [w.enemy.id], vehicle: w.canoe }), 1)).toEqual(control);
    expect(play((w) => ({ type: 'EnterTower', units: [w.enemy.id], tower: w.tower }), 1)).toEqual(control);
    expect(play((w) => ({ type: 'Dance', units: [w.enemy.id], campfire: w.campfire }), 1)).toEqual(control);
    expect(play((w) => ({ type: 'QueueTrain', units: [w.enemy.id], building: w.lodge }), 1)).toEqual(control);
  });
});
