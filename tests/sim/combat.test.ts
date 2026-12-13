// Stage 6: the rival tribe, Spearbearer combat, raided buildings, fleeing Kin,
// the rival AI, and determinism and speed with all of it running.
import { describe, expect, it } from 'vitest';
import { createMatch, step, checksumState, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command, type CommandPayload } from '../../src/sim/commands';
import { bfs, type Graph } from '../../src/sim/graph';
import {
  KIND_KIN, KIND_LODGE, ROLE_CALLER, ROLE_EMBER, ROLE_KIN, ROLE_SHADE, ROLE_SPEAR, ROLE_TRUTH, removeEntity, type Kin, type Lodge,
} from '../../src/sim/entities';
import { BT_HUT, BT_SPEAR, BUILDING_TYPES } from '../../src/sim/buildings';
import { SPOT_OK, WRECK_TICKS, checkLodgeSpot, createLodge } from '../../src/sim/lodges';
import { addWood } from '../../src/sim/woodpiles';
import { MAX_HP, SECOND } from '../../src/sim/spirit';
import { JOB_FLEE, JOB_GATHER, spawnKinAt, stepsChord2, type SimEvent } from '../../src/sim/kin';
import { chord2 } from '../../src/sim/topology';
import {
  ATTACK_TICKS, AUTO_RANGE, BURN_TICKS, FLEE_RANGE, FLEE_TICKS, HIT_TICK, SPEAR_DAMAGE, STAFF_DAMAGE,
} from '../../src/sim/combat';
import { AI_THINK_TICKS, COMMAND_LEAD, PHASE_ATTACK, RivalAI } from '../../src/ai/rival';
import { placeAtNode as placeAt } from '../../src/sim/entities';
import { callerOf, fillCharges } from '../../src/sim/spirit';
import { DIFF_HARD } from '../../src/sim/difficulty';

const N = 64;

function unitsOf(s: MatchState, tribe: number, role = -1): Kin[] {
  return s.entities.list.filter((e): e is Kin => e.kind === KIND_KIN && !e.dead && e.tribe === tribe && (role < 0 || e.role === role));
}
function lodgesOf(s: MatchState, tribe: number, btype = -1): Lodge[] {
  return s.entities.list.filter((e): e is Lodge => e.kind === KIND_LODGE && e.tribe === tribe && (btype < 0 || e.btype === btype));
}
function gridLoc(graph: Graph, u: number): { face: number; i: number; j: number } {
  const g = graph.g0[u]!;
  const face = Math.floor(g / (N * N));
  const rem = g - face * N * N;
  const j = Math.floor(rem / N);
  return { face, i: rem - j * N, j };
}
/** Open land nodes between minD and maxD steps from a node, in BFS order. */
function openAround(s: MatchState, from: number, minD: number, maxD: number): number[] {
  const out: number[] = [];
  bfs(s.graph, from, maxD, (u, d) => {
    if (s.heights[s.graph.g0[u]!]! <= 0) return false;
    if (d >= minD && !s.blocked[u]) out.push(u);
    return true;
  });
  return out;
}
/** The nearest valid spot for a building near a tribe's home. */
function spotFor(s: MatchState, tribe: number, btype: number, minDist = 6, maxDist = 20): { face: number; i: number; j: number } {
  const home = gridLoc(s.graph, s.tribes[tribe]!.homeNode);
  for (let d = minDist; d <= maxDist; d++) {
    for (let dj = -d; dj <= d; dj++) {
      for (let di = -d; di <= d; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== d) continue;
        if (checkLodgeSpot(s, home.face, home.i + di, home.j + dj, 0, btype) === SPOT_OK) return { face: home.face, i: home.i + di, j: home.j + dj };
      }
    }
  }
  throw new Error(`no spot for type ${btype}`);
}
function run(s: MatchState, q: CommandQueue, ticks: number, events?: SimEvent[], each?: () => boolean | void): void {
  for (let t = 0; t < ticks; t++) {
    step(s, q.take(s.tick));
    events?.push(...s.events);
    if (each?.()) return;
  }
}
const cmd = (s: MatchState, player: number, c: CommandPayload): Command => ({ ...c, tick: s.tick, player } as Command);

describe('combat numbers', () => {
  it('has the stage 6 health, damage and timing', () => {
    expect(MAX_HP[ROLE_KIN]).toBe(100);
    expect(MAX_HP[ROLE_SPEAR]).toBe(200);
    expect(MAX_HP[ROLE_CALLER]).toBe(300);
    expect(BUILDING_TYPES[BT_HUT]!.hp).toBe(300);
    expect(BUILDING_TYPES[BT_SPEAR]!.hp).toBe(400);
    expect(SPEAR_DAMAGE).toBe(12);
    expect(STAFF_DAMAGE).toBe(6);
    expect(ATTACK_TICKS).toBe(SECOND);
    expect(HIT_TICK).toBeGreaterThan(0);
    expect(HIT_TICK).toBeLessThan(ATTACK_TICKS);
    expect(AUTO_RANGE).toBe(6);
    expect(FLEE_RANGE).toBe(5);
    expect(FLEE_TICKS).toBe(10 * SECOND);
    // combat.ts can't build these from other modules (an import cycle), so check they agree.
    expect(BURN_TICKS).toBe(WRECK_TICKS);
    expect(BURN_TICKS).toBe(4 * SECOND);
  });
});

describe('rival tribe', () => {
  it('starts far from the player with the same kit, and ?rival=off means no rival', () => {
    const s = createMatch(42, { rival: true });
    expect(s.tribes.length).toBe(2);
    const [a, b] = s.tribes as [typeof s.tribes[0], typeof s.tribes[0]];
    expect(b.wood).toBe(a.wood);
    expect(unitsOf(s, 1).length).toBe(unitsOf(s, 0).length);
    expect(unitsOf(s, 1, ROLE_CALLER).length).toBe(1);
    // Far apart: more than a third of the way round (the planet is 4 * 63 steps round).
    const steps = new Map<number, number>();
    bfs(s.graph, a.homeNode, 400, (u, d) => { steps.set(u, d); return true; });
    expect(steps.get(b.homeNode)!).toBeGreaterThan(60);
    const solo = createMatch(42);
    expect(solo.tribes.length).toBe(1);
    expect(unitsOf(solo, 1).length).toBe(0);
  });

  it('trains through commands, from its own tribe (stage 14a: paying no wood)', () => {
    const s = createMatch(42, { rival: true });
    const q = new CommandQueue();
    const at = spotFor(s, 1, BT_SPEAR);
    const l = createLodge(s, s.tribes[1]!, at.face, at.i, at.j, true, 0, BT_SPEAR);
    addWood(s, s.tribes[1]!, 20);
    const redWood = s.tribes[0]!.wood, redUsed = s.tribes[0]!.woodUsed;
    const blueUsed = s.tribes[1]!.woodUsed;
    const blueKin = unitsOf(s, 1, ROLE_KIN).length;
    // Player 0 can't train in the rival's lodge.
    q.push(cmd(s, 0, { type: 'Train', building: l.id, count: 1 }));
    run(s, q, 1);
    expect(l.queue).toBe(0);
    q.push(cmd(s, 1, { type: 'Train', building: l.id, count: 2 }));
    run(s, q, 1);
    expect(l.queue).toBe(2);
    // (Stage 10: two of its Kin queue; stage 14a: they go in without paying.)
    expect(l.line.every((id) => (s.entities.byId.get(id) as Kin).tribe === 1)).toBe(true);
    const events: SimEvent[] = [];
    run(s, q, 2 * 150 + 1500, events, () => l.queue === 0 && events.filter((e) => e.type === 'trained').length === 2);
    expect(s.tribes[1]!.woodUsed - blueUsed).toBe(0);
    const trained = events.filter((e): e is Extract<SimEvent, { type: 'trained' }> => e.type === 'trained');
    expect(trained.length).toBe(2);
    for (const t of trained) {
      const u = s.entities.byId.get(t.unit) as Kin;
      expect(u.tribe).toBe(1);
      expect(u.role).toBe(ROLE_SPEAR);
      expect(t.node).toBe(l.door);
    }
    // One Kin each went in; the player's wood was never touched for it.
    expect(unitsOf(s, 1, ROLE_KIN).length).toBeLessThanOrEqual(blueKin - 2 + 4);
    expect(s.tribes[0]!.woodUsed).toBe(redUsed);
    expect(s.tribes[0]!.wood).toBeGreaterThanOrEqual(redWood);
  }, 30000);
});

/** Three red Spearbearers against two blue ones on open ground, no Kin about. */
function skirmish(): { s: MatchState; q: CommandQueue; red: Kin[]; blue: Kin[] } {
  // (Stage 10: no fog of war; the field is out past the explored ground.)
  const s = createMatch(42, { rival: true, kinCount: 0, wanderers: 0, fog: false });
  const q = new CommandQueue();
  const field = openAround(s, s.tribes[0]!.homeNode, 24, 24)[0]!;
  const spots = openAround(s, field, 0, 6);
  const red = [0, 1, 2].map((k) => spawnKinAt(s, 0, spots[k]!, ROLE_SPEAR));
  const far = openAround(s, field, 5, 5);
  const blue = [0, 1].map((k) => spawnKinAt(s, 1, far[k]!, ROLE_SPEAR));
  return { s, q, red, blue };
}

describe('Spearbearer fights', () => {
  it('a fixed 3 v 2 fight ends with the same survivors and health every time', () => {
    const results: string[] = [];
    for (let rep = 0; rep < 2; rep++) {
      const { s, q, red, blue } = skirmish();
      q.push(cmd(s, 0, { type: 'Attack', units: red.map((u) => u.id), target: blue[0]!.id }));
      const events: SimEvent[] = [];
      run(s, q, 1200, events, () => blue.every((u) => u.dead) || red.every((u) => u.dead));
      expect(blue.every((u) => u.dead)).toBe(true);
      const hits = events.filter((e) => e.type === 'hit');
      for (const h of hits) expect((h as { damage: number }).damage).toBe(SPEAR_DAMAGE);
      // Two blue Spearbearers at 200 health take exactly ceil(200 / 12) = 17 hits each.
      const onBlue = hits.filter((h) => blue.some((b) => b.id === (h as { unit: number }).unit));
      expect(onBlue.length).toBe(2 * 17);
      results.push(`${s.tick}:` + red.map((u) => `${u.id}=${u.dead ? 'dead' : u.hp}`).join(','));
    }
    expect(results[0]).toBe(results[1]);
    // Blue focuses one red Spearbearer (17 hits kill it) and lands 2 more on the next.
    // (Stage 8: blows are dealt together after the unit update, so the end comes on tick 156, was 154.)
    // (Stage 11: the attackers no longer stand inside each other; the 2 extra blows land on 328, a tick later.)
    expect(results[0]).toBe('158:326=200,327=dead,328=164');
  }, 30000);

  it('strikes once a second, a melee cell away, and picks the closest enemy (lowest id on ties)', () => {
    const { s, q, red, blue } = skirmish();
    const strikes: number[] = [];
    run(s, q, 900, undefined, () => {
      for (const e of s.events) if (e.type === 'hit' && (e as { by: number }).by === blue[0]!.id) strikes.push(s.tick);
      return strikes.length >= 4;
    });
    expect(strikes.length).toBe(4);
    for (let k = 1; k < strikes.length; k++) expect(strikes[k]! - strikes[k - 1]!).toBe(ATTACK_TICKS);
    void red;
  }, 30000);

  it('idle Spearbearers fight enemies that come within 6 cells, then go back to their post', () => {
    const s = createMatch(42, { rival: true, kinCount: 0, wanderers: 0 });
    const q = new CommandQueue();
    const field = openAround(s, s.tribes[0]!.homeNode, 24, 24)[0]!;
    const guard = spawnKinAt(s, 0, field, ROLE_SPEAR);
    const far = openAround(s, field, 9, 9)[0]!;
    const kin = spawnKinAt(s, 1, far, ROLE_KIN);
    run(s, q, 50);
    expect(guard.target).toBe(-1); // 9 cells: out of reach
    const near = openAround(s, field, 4, 4)[0]!;
    const intruder = spawnKinAt(s, 1, near, ROLE_KIN);
    let chased = false;
    run(s, q, 20, undefined, () => { chased = guard.target === intruder.id; return chased; });
    expect(chased).toBe(true);
    // The Kin flees home; the Spearbearer catches it (stage 9b: caught, it
    // fights back with its club, and dies), then stands back at its post.
    const events: SimEvent[] = [];
    run(s, q, 1200, events, () => guard.target < 0 && guard.path.length === 0 && intruder.dead === 1);
    expect(events.some((e) => e.type === 'fightBack' && e.unit === intruder.id && e.target === guard.id)).toBe(true);
    expect(guard.hp).toBeLessThan(MAX_HP[ROLE_SPEAR]!);
    expect(guard.target).toBe(-1);
    expect(guard.post).toBe(field);
    expect(chord2(s.graph.topo, guard.node, field)).toBeLessThanOrEqual(stepsChord2(s.graph, 15));
    void kin;
  }, 30000);

  it('the Spiritcaller hits back with her staff', () => {
    const s = createMatch(42, { rival: true, kinCount: 0, wanderers: 0 });
    const q = new CommandQueue();
    const caller = unitsOf(s, 1, ROLE_CALLER)[0]!;
    const spot = openAround(s, caller.node, 3, 3)[0]!;
    const spear = spawnKinAt(s, 0, spot, ROLE_SPEAR);
    q.push(cmd(s, 0, { type: 'Attack', units: [spear.id], target: caller.id }));
    const events: SimEvent[] = [];
    run(s, q, 400, events, () => events.filter((e) => e.type === 'staff').length >= 3);
    const staff = events.filter((e) => e.type === 'staff');
    expect(staff.length).toBe(3);
    expect(spear.hp).toBe(MAX_HP[ROLE_SPEAR]! - 3 * STAFF_DAMAGE);
  }, 30000);
});

describe('raided buildings', () => {
  it('a lodge at 0 health burns, lets its Kin out to flee, and is removed', () => {
    // (Stage 10: no fog of war: the Spearbearers appear beside a hut their tribe has never seen.)
    const s = createMatch(42, { rival: true, fog: false });
    const q = new CommandQueue();
    run(s, q, 600); // the rival's Kin settle into their hut
    const lodge = lodgesOf(s, 1, BT_HUT).find((l) => l.built && l.occupants > 0)!;
    expect(lodge).toBeDefined();
    expect(lodge.hp).toBe(300);
    const inside = lodge.occupants;
    const spears = openAround(s, lodge.door, 2, 4).slice(0, 4).map((u) => spawnKinAt(s, 0, u, ROLE_SPEAR));
    q.push(cmd(s, 0, { type: 'Attack', units: spears.map((u) => u.id), target: lodge.id }));
    const events: SimEvent[] = [];
    run(s, q, 1200, events, () => lodge.wreck > 0);
    expect(lodge.hp).toBe(0);
    expect(lodge.wreck).toBeGreaterThan(0);
    expect(lodge.occupants).toBe(0);
    const hits = events.filter((e) => e.type === 'buildingHit');
    expect(hits.length).toBe(Math.ceil(300 / SPEAR_DAMAGE));
    const fled = events.filter((e) => e.type === 'flee').length;
    expect(fled).toBeGreaterThanOrEqual(inside);
    const wreckedAt = s.tick;
    run(s, q, BURN_TICKS + 2, events, () => !s.entities.byId.get(lodge.id));
    expect(s.entities.byId.get(lodge.id)).toBeUndefined();
    expect(s.tick - wreckedAt).toBeLessThanOrEqual(BURN_TICKS + 1);
  }, 30000);
});

describe('fleeing Kin', () => {
  it('flee from a Spearbearer within 5 cells and go back to work after 10 s', () => {
    const s = createMatch(42, { rival: true });
    const q = new CommandQueue();
    let worker: Kin | undefined;
    run(s, q, 1500, undefined, () => {
      worker = unitsOf(s, 1, ROLE_KIN).find((k) => k.job === JOB_GATHER);
      return worker !== undefined;
    });
    expect(worker).toBeDefined();
    const w = worker!;
    const spot = openAround(s, w.node, 3, 3)[0]!;
    const spear = spawnKinAt(s, 0, spot, ROLE_SPEAR);
    run(s, q, 3);
    expect(w.job).toBe(JOB_FLEE);
    const fledAt = s.tick;
    // Take the threat away; the Kin goes back to gathering once the flight runs out.
    removeEntity(s.entities, spear);
    run(s, q, FLEE_TICKS + 50, undefined, () => w.job !== JOB_FLEE);
    expect(w.job).toBe(JOB_GATHER);
    expect(s.tick - fledAt).toBeGreaterThanOrEqual(FLEE_TICKS - 5);
  }, 30000);
});

describe('rival AI', () => {
  it('from a fixed seed builds 4 lodges and a Spear Lodge within 15 minutes, by commands alone', () => {
    const s = createMatch(42, { rival: true });
    const q = new CommandQueue();
    const ai = new RivalAI(1);
    let issued = 0;
    for (let t = 0; t < 15 * 60 * SECOND; t++) {
      if (ai.due(s)) {
        const before = checksumState(s);
        const cmds = ai.think(s);
        expect(checksumState(s)).toBe(before); // thinking changes nothing
        for (const c of cmds) {
          expect(c.player).toBe(1);
          expect(c.tick).toBe(s.tick + COMMAND_LEAD);
          q.push(c);
          issued++;
        }
      }
      step(s, q.take(s.tick));
    }
    expect(issued).toBeGreaterThan(0);
    expect(lodgesOf(s, 1, BT_HUT).filter((l) => l.built).length).toBeGreaterThanOrEqual(4);
    expect(lodgesOf(s, 1, BT_SPEAR).filter((l) => l.built).length).toBeGreaterThanOrEqual(1);
    expect(AI_THINK_TICKS).toBe(2 * SECOND);
  }, 120000);

  it('its guards attack an intruder near home', () => {
    const s = createMatch(42, { rival: true });
    const q = new CommandQueue();
    const ai = new RivalAI(1);
    const home = s.tribes[1]!.homeNode;
    const guards = openAround(s, home, 3, 4).slice(0, 2).map((u) => spawnKinAt(s, 1, u, ROLE_SPEAR));
    const tick = () => {
      if (ai.due(s)) for (const c of ai.think(s)) q.push(c);
      step(s, q.take(s.tick));
    };
    for (let t = 0; t < 60; t++) tick();
    const intruder = spawnKinAt(s, 0, openAround(s, home, 10, 10)[0]!, ROLE_SPEAR);
    let attacked = false;
    for (let t = 0; t < 400 && !attacked; t++) {
      tick();
      attacked = guards.some((g) => g.target === intruder.id) || intruder.hp < MAX_HP[ROLE_SPEAR]!;
    }
    expect(attacked).toBe(true);
  }, 30000);
});

describe('stage 6 determinism and speed', () => {
  /** Both tribes, the AI, training, a raid on the rival and a lodge burning. */
  function scenario(ticks: number): { sums: number[]; final: number } {
    const s = createMatch(4242, { rival: true });
    const q = new CommandQueue();
    const ai = new RivalAI(1);
    const sums: number[] = [];
    let raid: number[] = [];
    for (let t = 0; t < ticks; t++) {
      if (ai.due(s)) for (const c of ai.think(s)) q.push(c);
      if (t === 100) {
        const at = spotFor(s, 0, BT_SPEAR);
        const l = createLodge(s, s.tribes[0]!, at.face, at.i, at.j, true, 0, BT_SPEAR);
        addWood(s, s.tribes[0]!, 30);
        q.push(cmd(s, 0, { type: 'Train', building: l.id, count: 5 }));
      }
      if (t === 3000) {
        raid = unitsOf(s, 0, ROLE_SPEAR).map((u) => u.id);
        const c = gridLoc(s.graph, s.tribes[1]!.homeNode);
        q.push(cmd(s, 0, { type: 'AttackMove', units: raid, face: c.face, i: c.i, j: c.j }));
      }
      if (t === 6000) {
        const target = lodgesOf(s, 1, BT_HUT).find((l) => l.built && l.hp > 0);
        const alive = raid.filter((id) => s.entities.byId.get(id));
        if (target && alive.length) q.push(cmd(s, 0, { type: 'Attack', units: alive, target: target.id }));
      }
      sums.push(step(s, q.take(s.tick)));
    }
    return { sums, final: checksumState(s) };
  }

  // (Stage 10: 4000 ticks, training and the raid, in `npm test`, the whole 10 000 in `npm run test:full` and nightly, to keep the quick run under 90 s.)
  const REPLAY_TICKS = process.env.SPIRIT_FULL ? 10000 : 4000;
  it(`${REPLAY_TICKS} ticks with both tribes, training, a raid and burning replay identically`, () => {
    const a = scenario(REPLAY_TICKS);
    const b = scenario(REPLAY_TICKS);
    expect(b.final).toBe(a.final);
    for (let k = 0; k < a.sums.length; k += 97) expect(b.sums[k]).toBe(a.sums[k]);
  }, 300000);

  // (Stage 14a, npm test under 90 s: 2500 ticks here, 4000 in test:full.)
  const STEP_TICKS = process.env.SPIRIT_FULL ? 4000 : 2500;
  it('two sims fed the same commands stay in step', () => {
    const s1 = createMatch(7, { rival: true });
    const s2 = createMatch(7, { rival: true });
    const q1 = new CommandQueue(), q2 = new CommandQueue();
    const ai = new RivalAI(1);
    for (let t = 0; t < STEP_TICKS; t++) {
      // One AI drives both: the commands it gives from s1 go into both queues.
      if (ai.due(s1)) for (const c of ai.think(s1)) { q1.push(c); q2.push({ ...c }); }
      if (t === 500) {
        const near = openAround(s1, s1.tribes[1]!.homeNode, 8, 8).slice(0, 3);
        const ids1 = near.map((u) => spawnKinAt(s1, 0, u, ROLE_SPEAR).id);
        const ids2 = near.map((u) => spawnKinAt(s2, 0, u, ROLE_SPEAR).id);
        expect(ids2).toEqual(ids1);
      }
      expect(step(s2, q2.take(s2.tick))).toBe(step(s1, q1.take(s1.tick)));
    }
  }, 120000);

  it('2 x 150 Kin and 20 Spearbearers average under 6 ms a tick, fog of war on', () => {
    const s = createMatch(42, { rival: true, kinCount: 150 });
    expect(s.fogOn).toBe(true);
    const q = new CommandQueue();
    const ai = new RivalAI(1);
    for (let k = 0; k < 10; k++) {
      spawnKinAt(s, 0, openAround(s, s.tribes[0]!.homeNode, 4, 6)[k]!, ROLE_SPEAR);
      spawnKinAt(s, 1, openAround(s, s.tribes[1]!.homeNode, 4, 6)[k]!, ROLE_SPEAR);
    }
    const c = gridLoc(s.graph, s.tribes[1]!.homeNode);
    q.push(cmd(s, 0, { type: 'AttackMove', units: unitsOf(s, 0, ROLE_SPEAR).map((u) => u.id), face: c.face, i: c.i, j: c.j }));
    const tick = () => {
      if (ai.due(s)) for (const c2 of ai.think(s)) q.push(c2);
      step(s, q.take(s.tick));
    };
    for (let t = 0; t < 200; t++) tick(); // warm up
    const t0 = performance.now();
    const TICKS = 1000;
    for (let t = 0; t < TICKS; t++) tick();
    const ms = (performance.now() - t0) / TICKS;
    expect(unitsOf(s, 0).length + unitsOf(s, 1).length).toBeGreaterThan(250);
    process.stderr.write(`300-unit match, fog on: ${ms.toFixed(2)} ms/tick\n`);
    expect(ms).toBeLessThan(6);
  }, 120000);

  it('a 200-unit mixed battle averages under 6 ms a tick with both AIs thinking and casting', () => {
    const s = createMatch(42, { rival: true, difficulty: DIFF_HARD });
    const q = new CommandQueue();
    const ais = [new RivalAI(0, { difficulty: DIFF_HARD }), new RivalAI(1, { difficulty: DIFF_HARD })];
    // 100 a side: 40 Spearbearers, 25 Emberthrowers, 15 Truthsingers, 20 Shades.
    const mix = [[ROLE_SPEAR, 40], [ROLE_EMBER, 25], [ROLE_TRUTH, 15], [ROLE_SHADE, 20]] as const;
    // Tribe 0 arrives at tribe 1's home, where tribe 1's army stands.
    const home1 = s.tribes[1]!.homeNode;
    for (const tribe of [0, 1]) {
      const spots = tribe === 0 ? openAround(s, home1, 9, 16) : openAround(s, home1, 3, 8);
      let k = 0;
      for (const [role, n] of mix) for (let c = 0; c < n; c++) spawnKinAt(s, tribe, spots[k++]!, role);
    }
    const warriors = (t: number) => unitsOf(s, t).filter((u) => u.role >= ROLE_SPEAR);
    expect(warriors(0).length + warriors(1).length).toBe(200);
    for (const t of [0, 1]) {
      const c = gridLoc(s.graph, s.tribes[1 - t]!.homeNode);
      q.push(cmd(s, t, { type: 'AttackMove', units: warriors(t).map((u) => u.id), face: c.face, i: c.i, j: c.j }));
    }
    // Both Spiritcallers in it with a full pool, every spell awake (100 followers a side), each with
    // her army (each AI is told its army is its attack group).
    for (const t of s.tribes) fillCharges(t);
    placeAt(s.graph, callerOf(s, s.tribes[0]!)!, openAround(s, home1, 9, 16)[120]!);
    placeAt(s.graph, callerOf(s, s.tribes[1]!)!, openAround(s, home1, 3, 8)[110]!);
    for (const t of [0, 1]) {
      Object.assign(ais[t]!, { group: warriors(t).map((u) => u.id), groupStart: 100, phase: PHASE_ATTACK, withCaller: true, goal: -1 });
    }
    const casts = [0, 0];
    const tick = () => {
      for (const ai of ais) if (ai.due(s)) for (const c2 of ai.think(s)) q.push(c2);
      step(s, q.take(s.tick));
      for (const e of s.events) if (e.type === 'spellRelease') casts[e.tribe]!++;
    };
    for (let t = 0; t < 200; t++) tick(); // warm up
    const t0 = performance.now();
    const TICKS = 1000;
    for (let t = 0; t < TICKS; t++) tick();
    const ms = (performance.now() - t0) / TICKS;
    const kills = s.tribes.reduce((n, t) => n + t.stats.kills, 0);
    process.stderr.write(`mixed battle: ${ms.toFixed(2)} ms/tick, ${kills} kills, spells ${casts.join('/')}, ${ais.map((a) => a.spellOrders.map((o) => o.spell).join(',')).join(' | ')}\n`);
    expect(kills).toBeGreaterThan(20); // they did fight
    expect(Math.min(...casts)).toBeGreaterThan(2); // and both cast
    expect(ms).toBeLessThan(6);
  }, 120000);
});
