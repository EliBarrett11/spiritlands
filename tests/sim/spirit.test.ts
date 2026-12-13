import { explored } from '../../src/sim/fog';
import { describe, expect, it } from 'vitest';
import { createMatch, step, TICK_RATE, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command, type CommandPayload } from '../../src/sim/commands';
import { FX_ONE } from '../../src/sim/fixed';
import { planetIndex } from '../../src/sim/planet';
import { nodeHeight } from '../../src/sim/pathfind';
import {
  KIND_KIN, KIND_LODGE, ROLE_CALLER, ROLE_KIN, ROLE_WANDERER, type Kin, nodeFace, placeAtNode, removeEntity,
  compactEntities,
} from '../../src/sim/entities';
import {
  JOB_MOVE, KIN_CASTING, KIN_DEAD, KIN_DYING, KIN_IDLE, KIN_PRAYING, KIN_WADING, type SimEvent, spawnKinAt, within,
} from '../../src/sim/kin';
import {
  BOLT_FLIGHT_TICKS, BRIDGE_HEIGHT, CAST_RELEASE_TICK, CONVERT_TICKS, DEATH_TICKS, RESERVE_MAX, MAX_HP, fillCharges, RESPAWN_TICKS,
  SECOND, SPELL_MAX_CHARGES, SPELL_BOLT, applyDamage, WANDERER_COUNT, WANDERER_GROUP_MAX, WANDERER_MIN_DIST, callerOf, damage,
  foldPosition, manaIncome, unfoldNode, wandererCount,
} from '../../src/sim/spirit';

const N = 64;

function units(s: MatchState, role: number): Kin[] {
  return s.entities.list.filter((e): e is Kin => e.kind === KIND_KIN && e.role === role && !e.dead);
}
function caller(s: MatchState): Kin {
  return callerOf(s, s.tribes[0]!)!;
}
function nodeOf(s: MatchState, face: number, i: number, j: number): number {
  return s.graph.topo.uniqueOf[planetIndex(N, face, i, j)]!;
}
function hOf(s: MatchState, u: number): number {
  return nodeHeight(s.graph, s.heights, u);
}

/** Runs ticks, applying commands; returns every event. */
function run(s: MatchState, ticks: number, cmds: CommandPayload[] = []): SimEvent[] {
  const q = new CommandQueue();
  for (const c of cmds) q.push({ ...c, tick: s.tick, player: 0 } as Command);
  const ev: SimEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    step(s, q.take(s.tick));
    ev.push(...s.events);
  }
  return ev;
}

/**
 * A test lab on the face opposite the village: the whole face under water,
 * with rectangles of land given as [i0, i1, j0, j1, height].
 */
function lab(seed = 11, land: number[][] = [[10, 54, 10, 54, 10]], water = -10): { s: MatchState; face: number } {
  // (Stage 10: no fog of war: the lab face is far from home, unexplored.)
  const s = createMatch(seed, { wanderers: 0, fog: false });
  const face = nodeFace(s.graph, s.tribes[0]!.homeNode) ^ 1;
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) s.heights[planetIndex(N, face, i, j)] = water;
  for (const [i0, i1, j0, j1, h] of land) {
    for (let j = j0!; j <= j1!; j++) for (let i = i0!; i <= i1!; i++) s.heights[planetIndex(N, face, i, j)] = h!;
  }
  // Nothing on the lab face but what the test puts there.
  for (const e of s.entities.list) if (e.face === face && e.kind !== KIND_KIN) removeEntity(s.entities, e);
  compactEntities(s.entities);
  return { s, face };
}

/** A unit that stays put (a Wanderer with a long wait), standing exactly on a grid point. */
function dummy(s: MatchState, face: number, i: number, j: number, hp = 100): Kin {
  const k = spawnKinAt(s, -1, nodeOf(s, face, i, j), ROLE_WANDERER);
  placeAtNode(s.graph, k, nodeOf(s, face, i, j));
  k.timer = 1_000_000;
  k.hp = hp;
  return k;
}

function putCaller(s: MatchState, face: number, i: number, j: number): Kin {
  const c = caller(s);
  placeAtNode(s.graph, c, nodeOf(s, face, i, j));
  c.timer = 1_000_000;
  return c;
}

describe('mana', () => {
  it('ticks per second matches the sim', () => {
    expect(SECOND).toBe(TICK_RATE);
  });

  it('income matches the formula over 600 ticks, with a fixed number of Kin and praying Kin', () => {
    const s = createMatch(3, { wanderers: 0 });
    // No lodges, so no births: 10 Kin all the way.
    for (const e of s.entities.list) if (e.kind === KIND_LODGE) removeEntity(s.entities, e);
    compactEntities(s.entities);
    const kin = units(s, ROLE_KIN);
    expect(kin.length).toBe(10);
    for (const k of kin.slice(0, 4)) {
      k.job = 5; // JOB_PRAY: kneeling where they stand
      k.jobNode = k.node;
      k.state = KIN_PRAYING;
    }
    expect(manaIncome(s, s.tribes[0]!)).toEqual({ kin: 10, praying: 4, dancing: 0, perSecond: 50 + 10 * 10 + 30 * 4 });
    // (Stage 12: nothing charging, so it all goes to the reserve.)
    s.tribes[0]!.charging.fill(0);
    run(s, 600);
    expect(units(s, ROLE_KIN).length).toBe(10);
    expect(manaIncome(s, s.tribes[0]!).praying).toBe(4);
    // 2.7 mana a second for 60 seconds, in hundredths.
    expect(s.tribes[0]!.reserve).toBe(270 * 60);
  });

  it('never passes the cap', () => {
    const s = createMatch(3, { wanderers: 0 });
    s.tribes[0]!.charging.fill(0);
    s.tribes[0]!.reserve = RESERVE_MAX - 100;
    for (let t = 0; t < 200; t++) {
      step(s, []);
      expect(s.tribes[0]!.reserve).toBeLessThanOrEqual(RESERVE_MAX);
    }
    expect(s.tribes[0]!.reserve).toBe(RESERVE_MAX);
  });
});

describe('prayer', () => {
  it('praying Kin reach the circle, kneel, stop working and add income', () => {
    const s = createMatch(8, { wanderers: 0 });
    const kin = units(s, ROLE_KIN).filter((k) => k.state !== 5).slice(0, 3);
    expect(kin.length).toBe(3);
    const before = manaIncome(s, s.tribes[0]!).perSecond;
    run(s, 300, [{ type: 'Pray', units: kin.map((k) => k.id) }]);
    const home = s.tribes[0]!.homeNode;
    for (const k of kin) {
      expect(k.state).toBe(KIN_PRAYING);
      expect(within(s.graph, k.node, home, 45)).toBe(true);
    }
    // They stay kneeling: no gathering or building.
    for (let t = 0; t < 300; t++) {
      step(s, []);
      for (const k of kin) expect(k.state).toBe(KIN_PRAYING);
    }
    const inc = manaIncome(s, s.tribes[0]!);
    expect(inc.praying).toBe(3);
    expect(inc.perSecond).toBe(before + 3 * 30 + (inc.kin - 10) * 10);
  });
});

describe('Spirit Bolt', () => {
  it('deals the expected damage and throws units the expected distance', () => {
    const { s, face } = lab();
    const c = putCaller(s, face, 20, 32);
    fillCharges(s.tribes[0]!);
    const a = dummy(s, face, 28, 32); // at the centre
    const b = dummy(s, face, 29, 32); // one step out
    const far = dummy(s, face, 31, 32); // outside the blast
    const ev = run(s, 1, [{ type: 'CastSpell', spell: 'spirit_bolt', face, i: 28, j: 32 }]);
    expect(ev.some((e) => e.type === 'castStart')).toBe(true);
    expect(c.state).toBe(KIN_CASTING);
    const all = run(s, CAST_RELEASE_TICK + BOLT_FLIGHT_TICKS + 10);
    const hits = all.filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit');
    expect(hits.find((e) => e.unit === a.id)!.damage).toBe(60);
    expect(hits.find((e) => e.unit === b.id)!.damage).toBe(45);
    expect(hits.find((e) => e.unit === far.id)).toBeUndefined();
    expect(a.hp).toBe(40);
    expect(b.hp).toBe(55);
    // Stage 12: the cast spent one stored charge.
    expect(s.tribes[0]!.charges[SPELL_BOLT]).toBe(SPELL_MAX_CHARGES[SPELL_BOLT]! - 1);
    // Stage 12: thrown 4 steps from the centre, 3 steps from one step out, along +i.
    // (Stage 11: a and b land together beside `far`, so the three have since
    // stepped apart, each by less than a step.)
    const near = (k: Kin, x: number, y: number) => Math.abs(k.x - x) + Math.abs(k.y - y) < FX_ONE;
    expect(a.face).toBe(face);
    expect(b.face).toBe(face);
    expect(near(a, 32 * FX_ONE, 32 * FX_ONE)).toBe(true);
    expect(near(b, 32 * FX_ONE, 32 * FX_ONE)).toBe(true);
    expect(near(far, 31 * FX_ONE, 32 * FX_ONE)).toBe(true);
    const landed = all.filter((e) => e.type === 'landed').map((e) => (e as { unit: number }).unit);
    expect(landed.sort()).toEqual([a.id, b.id].sort());
    expect(all.filter((e) => e.type === 'landed').length).toBe(2);
  });

  it('kills a unit at low health', () => {
    const { s, face } = lab();
    putCaller(s, face, 20, 32);
    fillCharges(s.tribes[0]!);
    const weak = dummy(s, face, 28, 33, 10);
    const ev = run(s, 40, [{ type: 'CastSpell', spell: 'spirit_bolt', face, i: 28, j: 32 }]);
    expect(ev.some((e) => e.type === 'death' && e.unit === weak.id)).toBe(true);
    expect(weak.dead).toBe(1);
    expect(s.entities.byId.has(weak.id)).toBe(false);
  });

  it('fizzles without a stored charge and costs nothing', () => {
    const { s, face } = lab();
    putCaller(s, face, 20, 32);
    const a = dummy(s, face, 28, 32);
    const t0 = s.tribes[0]!;
    t0.charging.fill(0);
    // (Stage 12: the order needs a charge; it is gone again before the release.)
    t0.charges[SPELL_BOLT] = 1;
    const ev: SimEvent[] = [];
    const q = [{ type: 'CastSpell', spell: 'spirit_bolt', face, i: 28, j: 32 } as CommandPayload];
    ev.push(...run(s, 1, q));
    t0.charges[SPELL_BOLT] = 0;
    for (let t = 0; t < CAST_RELEASE_TICK; t++) ev.push(...run(s, 1));
    expect(t0.charges[SPELL_BOLT]).toBe(0);
    expect(ev.some((e) => e.type === 'fizzle')).toBe(true);
    expect(ev.some((e) => e.type === 'spellRelease')).toBe(false);
    ev.push(...run(s, 20));
    expect(ev.some((e) => e.type === 'hit')).toBe(false);
    expect(a.hp).toBe(100);
  });
});

describe('cast flow', () => {
  it('walks into range first, and releases on the release tick', () => {
    const { s, face } = lab();
    const c = putCaller(s, face, 12, 32);
    fillCharges(s.tribes[0]!);
    const q = new CommandQueue();
    q.push({ type: 'CastSpell', spell: 'spirit_bolt', face, i: 50, j: 32, tick: s.tick, player: 0 });
    let castTick = -1, releaseTick = -1, hitTick = -1;
    let walked = false;
    for (let t = 0; t < 600 && hitTick < 0; t++) {
      const tick = s.tick;
      step(s, q.take(tick));
      if (castTick < 0 && c.state !== KIN_CASTING && c.path.length > 0) walked = true;
      for (const e of s.events) {
        if (e.type === 'castStart') castTick = tick;
        if (e.type === 'spellRelease') releaseTick = tick;
        if (e.type === 'boltHit') hitTick = tick;
      }
    }
    expect(walked).toBe(true);
    expect(castTick).toBeGreaterThan(5);
    expect(within(s.graph, c.node, nodeOf(s, face, 50, 32), 120)).toBe(true);
    expect(releaseTick).toBe(castTick + CAST_RELEASE_TICK);
    expect(hitTick).toBe(releaseTick + BOLT_FLIGHT_TICKS);
  });
});

describe('Land Bridge', () => {
  // Two islands with a channel 7 steps wide between them, and a rock in the channel.
  const islands = [[12, 24, 26, 38, 10], [32, 44, 26, 38, 10], [28, 28, 32, 32, 30]];

  it('lets a Kin walk from one island to the other, and never lowers land', () => {
    const { s, face } = lab(11, islands);
    putCaller(s, face, 22, 32);
    fillCharges(s.tribes[0]!);
    const walker = spawnKinAt(s, 0, nodeOf(s, face, 18, 32));
    placeAtNode(s.graph, walker, nodeOf(s, face, 18, 32));
    walker.job = JOB_MOVE;
    walker.jobNode = walker.node;
    walker.timer = 1_000_000;
    const rock = nodeOf(s, face, 28, 32);
    const far = nodeOf(s, face, 33, 32);
    const ev = run(s, 80, [{ type: 'CastSpell', spell: 'land_bridge', face, i: 33, j: 32 }]);
    expect(ev.some((e) => e.type === 'bridgeDone')).toBe(true);
    expect(ev.some((e) => e.type === 'splash')).toBe(true);
    for (let i = 25; i <= 31; i++) expect(hOf(s, nodeOf(s, face, i, 32)), `i ${i}`).toBeGreaterThanOrEqual(BRIDGE_HEIGHT);
    expect(hOf(s, rock)).toBe(30);
    expect(hOf(s, far)).toBe(10);
    expect(hOf(s, nodeOf(s, face, 23, 32))).toBe(10);
    // Off the strip, still water.
    expect(hOf(s, nodeOf(s, face, 28, 28))).toBe(-10);
    // Walk across without wading.
    let waded = false;
    const q = new CommandQueue();
    q.push({ type: 'MoveUnits', units: [walker.id], face, i: 38, j: 32, tick: s.tick, player: 0 });
    // (Stage 11: it gets there; once idle, a Kin may wander off again, so look for it arriving.)
    let reached = false;
    for (let t = 0; t < 300; t++) {
      step(s, q.take(s.tick));
      if (walker.state === KIN_WADING) waded = true;
      if (within(s.graph, walker.node, nodeOf(s, face, 38, 32), 25)) reached = true;
    }
    expect(waded).toBe(false);
    expect(reached).toBe(true);
  });
});

describe('Spiritcaller', () => {
  it('starts beside the circle with 300 health', () => {
    const s = createMatch(5);
    const c = caller(s);
    expect(c.role).toBe(ROLE_CALLER);
    expect(c.hp).toBe(MAX_HP[ROLE_CALLER]);
    expect(within(s.graph, c.node, s.tribes[0]!.homeNode, 45)).toBe(true);
  });

  it('dies at 0 health and respawns at the circle 30 seconds later', () => {
    const { s, face } = lab();
    const c = putCaller(s, face, 30, 30);
    damage(s, c, 1000);
    expect(c.state).toBe(KIN_DYING);
    run(s, DEATH_TICKS);
    expect(c.state).toBe(KIN_DEAD);
    run(s, RESPAWN_TICKS - DEATH_TICKS - 1);
    expect(c.state).toBe(KIN_DEAD);
    const ev = run(s, 1);
    expect(ev.some((e) => e.type === 'respawn')).toBe(true);
    expect(c.state).toBe(KIN_IDLE);
    expect(c.hp).toBe(300);
    expect(within(s.graph, c.node, s.tribes[0]!.homeNode, 45)).toBe(true);
    expect(s.entities.byId.get(c.id)).toBe(c);
  });
});

describe('Wanderers', () => {
  it('are placed deterministically from the seed, far from the tribe, in small groups', () => {
    const a = createMatch(21), b = createMatch(21), c = createMatch(22);
    const where = (s: MatchState) => units(s, ROLE_WANDERER).map((k) => [k.id, k.node, k.x, k.y].join(','));
    expect(where(a)).toEqual(where(b));
    expect(where(a)).not.toEqual(where(c));
    const ws = units(a, ROLE_WANDERER);
    expect(ws.length).toBe(WANDERER_COUNT);
    const groups = new Map<number, number>();
    for (const w of ws) {
      expect(w.tribe).toBe(-1);
      expect(w.hp).toBe(100);
      expect(hOf(a, w.node)).toBeGreaterThan(0);
      expect(within(a.graph, w.node, a.tribes[0]!.homeNode, WANDERER_MIN_DIST * 10 - 30)).toBe(false);
      groups.set(w.jobNode, (groups.get(w.jobNode) ?? 0) + 1);
    }
    for (const n of groups.values()) expect(n).toBeLessThanOrEqual(WANDERER_GROUP_MAX);
    expect(groups.size).toBeGreaterThanOrEqual(4);
  });

  it('convert after 3 seconds with the Spiritcaller within 4 steps, then count as Kin', () => {
    const { s, face } = lab();
    putCaller(s, face, 30, 30);
    const w = dummy(s, face, 32, 31);
    const out = dummy(s, face, 40, 30);
    run(s, CONVERT_TICKS - 1);
    expect(w.role).toBe(ROLE_WANDERER);
    expect(w.convert).toBe(CONVERT_TICKS - 1);
    const ev = run(s, 1);
    expect(ev.some((e) => e.type === 'converted' && e.unit === w.id)).toBe(true);
    expect(w.role).toBe(ROLE_KIN);
    expect(w.tribe).toBe(0);
    expect(out.role).toBe(ROLE_WANDERER);
    expect(wandererCount(s)).toBe(1);
    expect(manaIncome(s, s.tribes[0]!).kin).toBe(units(s, ROLE_KIN).length);
  });
});

describe('positions across face edges', () => {
  it('fold and unfold agree near every edge', () => {
    const s = createMatch(1, { wanderers: 0 });
    const H = (N - 1) * FX_ONE;
    for (let face = 0; face < 6; face++) {
      for (const [i, j] of [[N - 1, 20], [0, 40], [30, N - 1], [12, 0]] as const) {
        // A point 2 steps past the edge, folded onto the neighbour, unfolds back.
        const x = i * FX_ONE + (i === N - 1 ? 2 : i === 0 ? -2 : 0) * FX_ONE;
        const y = j * FX_ONE + (j === N - 1 ? 2 : j === 0 ? -2 : 0) * FX_ONE;
        const [f2, x2, y2] = foldPosition(N, face, x, y);
        expect(f2).not.toBe(face);
        expect(x2 >= 0 && x2 <= H && y2 >= 0 && y2 <= H).toBe(true);
        const u = s.graph.topo.uniqueOf[planetIndex(N, f2, Math.round(x2 / FX_ONE), Math.round(y2 / FX_ONE))]!;
        const [ux, uy] = unfoldNode(N, face, u, s.graph.g0);
        expect(Math.abs(ux - x)).toBeLessThanOrEqual(FX_ONE);
        expect(Math.abs(uy - y)).toBeLessThanOrEqual(FX_ONE);
      }
    }
  });
});

describe('determinism with stage 5', () => {
  function script(seed: number): { sums: number[]; stats: Record<string, number> } {
    const s = createMatch(seed);
    const q = new CommandQueue();
    const stats: Record<string, number> = {};
    const sums: number[] = [];
    const home = s.tribes[0]!.homeNode;
    const loc = (u: number) => {
      const g = s.graph.g0[u]!;
      const f = Math.floor(g / (N * N));
      const r = g - f * N * N;
      return { face: f, i: r % N, j: Math.floor(r / N) };
    };
    // Some water near home for the bridge (stage 10: on explored ground), and the nearest Wanderer to visit.
    let water = -1;
    for (let u = 0; u < s.graph.topo.uniqueCount && water < 0; u++) {
      if (hOf(s, u) <= 0 && within(s.graph, u, home, 200) && !within(s.graph, u, home, 60) && explored(s, 0, u)) water = u;
    }
    const ws = units(s, ROLE_WANDERER);
    const c = caller(s);
    c.hp = 50;
    fillCharges(s.tribes[0]!);
    const push = (tick: number, p: CommandPayload) => q.push({ ...p, tick, player: 0 } as Command);
    const kin = units(s, ROLE_KIN).map((k) => k.id);
    push(5, { type: 'Pray', units: kin.slice(0, 4) });
    if (water >= 0) push(20, { type: 'CastSpell', spell: 'land_bridge', ...loc(water) });
    // Her own bolt at her feet leaves her standing (a caster is immune to her own
    // spells) but hurts the Kin around her; a blow at tick 320 kills her and she
    // respawns 30 seconds later.
    // Weak Kin, so the next bolt kills some.
    for (const k of units(s, ROLE_KIN)) k.hp = 30;
    // After she respawns, walk her to the Wanderers.
    push(900, { type: 'MoveUnits', units: [c.id], ...loc(ws[0]!.node) });
    for (let t = 0; t < 5000; t++) {
      if (s.tick === 300) push(302, { type: 'CastSpell', spell: 'spirit_bolt', ...loc(c.node) });
      if (s.tick === 320) {
        expect(c.dead).toBeFalsy();
        applyDamage(s, c, 1000, -1, -1);
      }
      // Once she is back, a bolt on the praying Kin (aimed where they kneel now).
      // (Stage 10: they heal meanwhile, so they are weakened again first.)
      if (s.tick === 300 || s.tick === 700) for (const k of units(s, ROLE_KIN)) k.hp = 30;
      if (s.tick === 700) push(702, { type: 'CastSpell', spell: 'spirit_bolt', ...loc(units(s, ROLE_KIN).find((k) => k.state === KIN_PRAYING)!.node) });
      sums.push(step(s, q.take(s.tick)));
      for (const e of s.events) stats[e.type] = (stats[e.type] ?? 0) + 1;
    }
    return { sums, stats };
  }

  it('5,000 ticks with prayer, both spells, deaths, a respawn and conversions replay identically', () => {
    const a = script(77);
    const b = script(77);
    expect(b.sums).toEqual(a.sums);
    expect(a.stats.spellRelease ?? 0).toBeGreaterThanOrEqual(2);
    expect(a.stats.boltHit ?? 0).toBeGreaterThanOrEqual(1);
    expect(a.stats.bridgeDone ?? 0).toBe(1);
    expect(a.stats.death ?? 0).toBeGreaterThanOrEqual(2);
    expect(a.stats.respawn ?? 0).toBe(1);
    expect(a.stats.converted ?? 0).toBeGreaterThanOrEqual(1);
  }, 30_000);
});
