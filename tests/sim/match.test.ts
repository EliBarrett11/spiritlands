// Stage 7: friendly fire, the rival's attack waves and Spiritcaller, exact
// defeat, whole AI-against-AI matches (a winner, the same on replay and
// across two sims), the stats adding up, and the speed of it all.
import { describe, expect, it } from 'vitest';
import { createMatch, step, checksumState, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { bfs } from '../../src/sim/graph';
import { planetIndex } from '../../src/sim/planet';
import {
  KIND_KIN, KIND_LODGE, ROLE_CALLER, ROLE_KIN, ROLE_SPEAR, compactEntities, nodeFace, placeAtNode, removeEntity,
  type Kin, type Lodge,
} from '../../src/sim/entities';
import { KIN_DEAD, KIN_DYING, spawnKinAt, within, type SimEvent } from '../../src/sim/kin';
import {
  BOLT_FLIGHT_TICKS, CAST_RELEASE_TICK, FRIENDLY_FIRE, RESPAWN_TICKS, SPELL_BOLT, SPELL_COST, callerOf, damage, isActive,
} from '../../src/sim/spirit';
import { RESULT_NONE, expectedKin } from '../../src/sim/outcome';
import { DIFFICULTIES, DIFF_EASY, DIFF_HARD, DIFF_NORMAL, WAVE_MAX, waveSize } from '../../src/sim/difficulty';
import { PHASE_ATTACK, PHASE_RETREAT, RivalAI } from '../../src/ai/rival';

const N = 64;
const MIN = 600;

function nodeOf(s: MatchState, face: number, i: number, j: number): number {
  return s.graph.topo.uniqueOf[planetIndex(N, face, i, j)]!;
}
function put(s: MatchState, tribe: number, role: number, face: number, i: number, j: number): Kin {
  const u = nodeOf(s, face, i, j);
  const k = spawnKinAt(s, tribe, u, role);
  placeAtNode(s.graph, k, u);
  return k;
}
function liveUnits(s: MatchState, tribe: number): Kin[] {
  return s.entities.list.filter((e): e is Kin => e.kind === KIND_KIN && !e.dead && e.hp > 0 && e.tribe === tribe && e.role !== ROLE_CALLER);
}

/** A flat lab face (the far side from tribe 0's home), empty but for what a test puts there. */
function lab(seed = 11): { s: MatchState; face: number } {
  const s = createMatch(seed, { wanderers: 0, rival: true });
  const face = nodeFace(s.graph, s.tribes[0]!.homeNode) ^ 1;
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) s.heights[planetIndex(N, face, i, j)] = 10;
  for (const e of s.entities.list) if (e.face === face && e.kind !== KIND_KIN) removeEntity(s.entities, e);
  for (const e of s.entities.list) {
    if (e.kind === KIND_KIN && e.face === face && e.role !== ROLE_CALLER) removeEntity(s.entities, e);
  }
  compactEntities(s.entities);
  return { s, face };
}

describe('friendly fire', () => {
  it('is on: a Spirit Bolt hurts the caster\'s own units in the blast', () => {
    expect(FRIENDLY_FIRE).toBe(true);
    const { s, face } = lab();
    const c = callerOf(s, s.tribes[0]!)!;
    placeAtNode(s.graph, c, nodeOf(s, face, 20, 32));
    s.tribes[0]!.mana = 100 * 100;
    const mine = put(s, 0, ROLE_SPEAR, face, 28, 32);
    const theirs = put(s, 1, ROLE_SPEAR, face, 28, 33);
    const q = new CommandQueue();
    q.push({ type: 'CastSpell', spell: 'spirit_bolt', face, i: 28, j: 32, tick: s.tick, player: 0 });
    const ev: SimEvent[] = [];
    for (let t = 0; t < CAST_RELEASE_TICK + BOLT_FLIGHT_TICKS + 10; t++) {
      step(s, q.take(s.tick));
      ev.push(...s.events);
    }
    const hits = ev.filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit');
    expect(hits.some((h) => h.unit === mine.id)).toBe(true);
    expect(hits.some((h) => h.unit === theirs.id)).toBe(true);
    expect(mine.hp).toBeLessThan(200);
    // Our own unit hurt by our own bolt is no kill for anyone.
    expect(mine.hitBy).toBe(0);
  });
});

describe('difficulty', () => {
  it('has the stage 7 table: first wave, interval, size, spells and training speed', () => {
    const e = DIFFICULTIES[DIFF_EASY]!, n = DIFFICULTIES[DIFF_NORMAL]!, h = DIFFICULTIES[DIFF_HARD]!;
    expect([e.firstWave, e.waveEvery, e.firstSize, e.spells, e.trainPercent]).toEqual([12 * MIN, 6 * MIN, 4, false, 100]);
    expect([n.firstWave, n.waveEvery, n.firstSize, n.spells, n.trainPercent]).toEqual([8 * MIN, 5 * MIN, 6, true, 100]);
    expect([h.firstWave, h.waveEvery, h.firstSize, h.spells, h.trainPercent]).toEqual([5 * MIN, 4 * MIN, 8, true, 80]);
    expect(waveSize(n, 0)).toBe(6);
    expect(waveSize(n, 1)).toBe(8);
    expect(waveSize(n, 50)).toBe(WAVE_MAX);
    expect(WAVE_MAX).toBe(20);
  });
});

describe('attack waves', () => {
  it('a Normal first wave sets off on time, reaches the base, and retreats after heavy losses', () => {
    const s = createMatch(42, { rival: true, difficulty: DIFF_NORMAL });
    const ai = new RivalAI(1, { difficulty: DIFF_NORMAL });
    // The player does nothing but has guards round the home.
    const home = s.tribes[0]!.homeNode;
    const spots: number[] = [];
    bfs(s.graph, home, 6, (u, d) => {
      if (s.heights[s.graph.g0[u]!]! <= 0) return false;
      if (d >= 3 && !s.blocked[u]) spots.push(u);
      return true;
    });
    for (let k = 0; k < 14; k++) {
      const u = spots[(k * 3) % spots.length]!;
      placeAtNode(s.graph, spawnKinAt(s, 0, u, ROLE_SPEAR), u);
    }
    const q = new CommandQueue();
    let attackAt = -1, retreatAt = -1, reached = false, size = 0;
    for (let t = 0; t < 20 * MIN && retreatAt < 0; t++) {
      for (const c of ai.think(s)) q.push(c);
      step(s, q.take(s.tick));
      if (ai.phase === PHASE_ATTACK && attackAt < 0) { attackAt = s.tick; size = ai.group.length; }
      if (ai.phase === PHASE_ATTACK && s.tick % 10 === 0) {
        for (const id of ai.group) {
          const e = s.entities.byId.get(id);
          if (e && e.kind === KIND_KIN && isActive(e) && within(s.graph, e.node, home, 100)) reached = true;
        }
      }
      if (ai.phase === PHASE_RETREAT) retreatAt = s.tick;
    }
    const d = DIFFICULTIES[DIFF_NORMAL]!;
    // Launched (gathering) at 8 minutes, attacking within the gathering time.
    expect(ai.launchedAt).toBeGreaterThanOrEqual(d.firstWave);
    expect(ai.launchedAt).toBeLessThanOrEqual(d.firstWave + 2 * MIN);
    expect(attackAt).toBeGreaterThan(ai.launchedAt);
    expect(attackAt - ai.launchedAt).toBeLessThanOrEqual(30 * 10 + 10);
    expect(size).toBe(waveSize(d, 0));
    expect(reached).toBe(true);
    expect(retreatAt).toBeGreaterThan(attackAt);
    const alive = ai.group.filter((id) => { const e = s.entities.byId.get(id); return e && e.kind === KIND_KIN && isActive(e); }).length;
    expect(alive * 100).toBeLessThanOrEqual(size * 40);
    expect(s.result.winner).toBe(RESULT_NONE);
  }, 120_000);
});

describe('the rival Spiritcaller', () => {
  it('bolts only with the mana, and never where she would hit as many own units as enemies', () => {
    const { s, face } = lab();
    const ai = new RivalAI(1, { difficulty: DIFF_NORMAL });
    const c = callerOf(s, s.tribes[1]!)!;
    placeAtNode(s.graph, c, nodeOf(s, face, 20, 32));
    const cost = SPELL_COST[SPELL_BOLT]!;
    // Three enemies close together, nobody of hers near them.
    const a = [put(s, 0, ROLE_SPEAR, face, 28, 32), put(s, 0, ROLE_SPEAR, face, 28, 33), put(s, 0, ROLE_SPEAR, face, 29, 32)];
    expect(ai.boltTarget(s, 1, c, cost - 1)).toBeNull();
    const t = ai.boltTarget(s, 1, c, cost)!;
    expect(t).not.toBeNull();
    expect(t.enemies).toBe(3);
    expect(t.own).toBe(0);
    expect(a.some((k) => k.node === t.node)).toBe(true);
    // Three of hers in among them: no bolt.
    put(s, 1, ROLE_SPEAR, face, 28, 31);
    put(s, 1, ROLE_SPEAR, face, 27, 32);
    put(s, 1, ROLE_SPEAR, face, 29, 33);
    expect(ai.boltTarget(s, 1, c, cost * 10)).toBeNull();
    // Off Easy: no spells at all.
    const easy = new RivalAI(1, { difficulty: DIFF_EASY });
    removeEntity(s.entities, s.entities.list.find((e) => e.kind === KIND_KIN && e.tribe === 1 && e.role === ROLE_SPEAR)!);
    compactEntities(s.entities);
    expect(easy.boltTarget(s, 1, c, cost * 10)).toBeNull();
  });
});

describe('defeat', () => {
  it('comes on the exact tick a tribe has no Kin, no warriors and no buildings (sites count)', () => {
    const s = createMatch(42, { rival: true });
    // Tribe 1 keeps one Kin and one building site.
    for (const e of [...s.entities.list]) {
      if (e.kind === KIND_LODGE && e.tribe === 1) removeEntity(s.entities, e);
    }
    const kin = liveUnits(s, 1);
    for (const k of kin.slice(1)) removeEntity(s.entities, k);
    compactEntities(s.entities);
    const last = kin[0]!;
    const site = s.entities.list.find((e): e is Lodge => e.kind === KIND_LODGE && e.tribe === 0)!;
    // Borrow tribe 0's starting hut as tribe 1's "site" for the check.
    site.tribe = 1;
    site.built = 0;
    for (let t = 0; t < 20; t++) step(s, []);
    expect(s.tribes[1]!.defeated).toBe(-1);
    // The last Kin dies: not yet, the site still stands.
    damage(s, last, 10_000, -1, 0);
    for (let t = 0; t < 5; t++) step(s, []);
    expect(s.tribes[1]!.defeated).toBe(-1);
    expect(s.result.winner).toBe(RESULT_NONE);
    // The site goes: defeated on that very tick.
    removeEntity(s.entities, site);
    compactEntities(s.entities);
    const before = checksumState(s);
    const tick = s.tick;
    step(s, []);
    expect(s.events.some((e) => e.type === 'defeated' && e.tribe === 1)).toBe(true);
    expect(s.tribes[1]!.defeated).toBe(tick);
    expect(s.result.winner).toBe(0);
    expect(s.result.endTick).toBe(tick);
    expect(before).not.toBe(checksumState(s));
    // The defeated caller fades and never comes back.
    const c = callerOf(s, s.tribes[1]!);
    for (let t = 0; t < RESPAWN_TICKS + 50; t++) step(s, []);
    if (c) expect([KIN_DYING, KIN_DEAD]).toContain(c.state);
    expect(s.result.winner).toBe(0);
  });

  it('never comes with one tribe (the sandbox)', () => {
    const s = createMatch(42, { rival: false });
    for (const e of [...s.entities.list]) if (e.kind === KIND_LODGE || (e.kind === KIND_KIN && e.tribe === 0 && e.role === ROLE_KIN)) removeEntity(s.entities, e);
    compactEntities(s.entities);
    for (let t = 0; t < 30; t++) step(s, []);
    expect(s.tribes[0]!.defeated).toBe(-1);
    expect(s.result.winner).toBe(RESULT_NONE);
  });
});

/**
 * Plays an AI-against-AI match on two sims side by side, each with its own
 * pair of AIs. Returns the result, tick cost, and checks along the way.
 */
function aiMatch(seed: number, maxTicks: number): {
  a: MatchState; b: MatchState; diverged: number; badIdentity: string[]; boltErrors: string[]; ms: number; ticks: number;
  callerDeaths: number;
} {
  const mk = () => {
    const m = createMatch(seed, { rival: true, difficulty: DIFF_NORMAL });
    return { m, q: new CommandQueue(), ais: [new RivalAI(0, { difficulty: DIFF_NORMAL }), new RivalAI(1, { difficulty: DIFF_NORMAL })] };
  };
  const A = mk(), B = mk();
  let diverged = -1;
  const badIdentity: string[] = [];
  const boltErrors: string[] = [];
  let ms = 0;
  let ticks = 0;
  let callerDeaths = 0;
  while (A.m.result.winner === RESULT_NONE && A.m.tick < maxTicks) {
    const t0 = performance.now();
    const seen = A.ais.map((ai) => ai.spellOrders.length);
    for (const ai of A.ais) for (const c of ai.think(A.m)) A.q.push(c as Command);
    // Each new bolt order: the mana was there, and fewer own units than enemies in the blast.
    A.ais.forEach((ai, k) => {
      for (const o of ai.spellOrders.slice(seen[k])) {
        if (o.spell !== SPELL_BOLT) continue;
        if (A.m.tribes[k]!.mana < SPELL_COST[SPELL_BOLT]!) boltErrors.push(`tick ${o.tick}: no mana`);
        if (o.own >= o.enemies) boltErrors.push(`tick ${o.tick}: own ${o.own} >= enemies ${o.enemies}`);
      }
    });
    const ca = step(A.m, A.q.take(A.m.tick));
    ms += performance.now() - t0;
    ticks++;
    for (const ai of B.ais) for (const c of ai.think(B.m)) B.q.push(c as Command);
    const cb = step(B.m, B.q.take(B.m.tick));
    if (diverged < 0 && ca !== cb) diverged = A.m.tick;
    for (const e of A.m.events) if (e.type === 'death' && e.role === ROLE_CALLER) callerDeaths++;
    if (A.m.tick % 100 === 0) {
      for (const t of A.m.tribes) {
        const n = A.m.entities.list.filter((e) => e.kind === KIND_KIN && e.role === ROLE_KIN && e.tribe === t.id && !e.dead && e.hp > 0).length;
        if (n !== expectedKin(t) && badIdentity.length < 5) badIdentity.push(`tick ${A.m.tick} tribe ${t.id}: ${n} Kin, stats say ${expectedKin(t)}`);
      }
    }
  }
  return { a: A.m, b: B.m, diverged, badIdentity, boltErrors, ms, ticks, callerDeaths };
}

describe('AI against AI', () => {
  // Seeds whose homes are joined by land (42, 4242) and split by water (7: bridges needed).
  for (const seed of [42, 4242, 7]) {
    it(`seed ${seed}: someone wins within 60 minutes, the same on two sims, and the stats add up`, () => {
      const r = aiMatch(seed, 60 * MIN);
      expect(r.a.result.winner).toBeGreaterThanOrEqual(0);
      expect(r.a.result.endTick).toBeLessThanOrEqual(60 * MIN);
      expect(r.diverged).toBe(-1);
      expect(checksumState(r.a)).toBe(checksumState(r.b));
      expect(r.b.result).toEqual(r.a.result);
      expect(r.badIdentity).toEqual([]);
      expect(r.boltErrors).toEqual([]);
      // The loser is defeated by the rule, the winner isn't.
      const loser = r.a.tribes[1 - r.a.result.winner]!;
      expect(loser.defeated).toBe(r.a.result.endTick);
      expect(liveUnits(r.a, loser.id).length).toBe(0);
      expect(r.a.entities.list.some((e) => e.kind === KIND_LODGE && e.tribe === loser.id && !e.wreck)).toBe(false);
      // Stats that must hold whatever happened.
      for (const t of r.a.tribes) {
        expect(t.stats.trained).toBeLessThanOrEqual(t.stats.enlisted);
        expect(t.stats.peakPop).toBeGreaterThanOrEqual(t.stats.startKin);
      }
      const kills = r.a.tribes.reduce((n, t) => n + t.stats.kills, 0);
      // Every kill is someone's loss (Spiritcallers count as kills but not as Kin or units lost).
      const lost = r.a.tribes.reduce((n, t) => n + t.stats.kinLost + t.stats.unitsLost, 0) + r.callerDeaths;
      expect(kills).toBeLessThanOrEqual(lost);
      // Speed: both AIs thinking and the sim stepping, on average.
      expect(r.ms / r.ticks).toBeLessThan(6);
    }, 600_000);
  }

  it('commands go through the queue, stamped ahead', () => {
    // A quick replay check from a recorded command log: the same commands give the same match.
    const s1 = createMatch(4242, { rival: true });
    const s2 = createMatch(4242, { rival: true });
    const ai = new RivalAI(1);
    const log: Command[] = [];
    const q1 = new CommandQueue();
    for (let t = 0; t < 3 * MIN; t++) {
      for (const c of ai.think(s1)) { q1.push(c as Command); log.push(c as Command); }
      step(s1, q1.take(s1.tick));
    }
    for (const c of log) expect(c.tick).toBeGreaterThan(0);
    const q2 = new CommandQueue();
    for (const c of log) q2.push(c);
    for (let t = 0; t < 3 * MIN; t++) step(s2, q2.take(s2.tick));
    expect(checksumState(s2)).toBe(checksumState(s1));
  });
});

