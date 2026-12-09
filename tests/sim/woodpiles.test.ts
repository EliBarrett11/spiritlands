import { describe, expect, it } from 'vitest';
import { createMatch, step, type MatchState } from '../../src/sim/state';
import { CommandQueue } from '../../src/sim/commands';
import { nodeHeight } from '../../src/sim/pathfind';
import { KIND_LODGE, KIND_WOODPILE, type Lodge, type WoodPile } from '../../src/sim/entities';
import { SPOT_OK, checkLodgeSpot, footprintOf } from '../../src/sim/lodges';
import { PILE_MAX, START_PILES, pilesOf, takeFromPile, woodInPiles } from '../../src/sim/woodpiles';
import type { SimEvent } from '../../src/sim/kin';

const N = 64;
function loc(s: MatchState, u: number) {
  const g = s.graph.g0[u]!;
  const face = Math.floor(g / (N * N));
  const rem = g - face * N * N;
  return { face, i: rem % N, j: Math.floor(rem / N) };
}
function piles(s: MatchState): WoodPile[] {
  return s.entities.list.filter((e): e is WoodPile => e.kind === KIND_WOODPILE && !e.dead);
}
function lodges(s: MatchState): Lodge[] {
  return s.entities.list.filter((e): e is Lodge => e.kind === KIND_LODGE && !e.dead);
}
function siteSpot(s: MatchState) {
  const home = loc(s, s.tribes[0]!.homeNode);
  for (let d = 5; d < 14; d++) {
    for (let dj = -d; dj <= d; dj++) {
      for (const di of [-d, d]) {
        if (checkLodgeSpot(s, home.face, home.i + di, home.j + dj) === SPOT_OK) return { face: home.face, i: home.i + di, j: home.j + dj };
      }
    }
  }
  throw new Error('no spot');
}

/** Checks the pile invariants after every tick. */
function checkPiles(s: MatchState): void {
  const t = s.tribes[0]!;
  expect(t.wood).toBe(woodInPiles(s, 0));
  const fp = new Set<number>();
  for (const l of lodges(s)) for (const u of footprintOf(s, l)) fp.add(u);
  const seen = new Set<number>();
  for (const p of piles(s)) {
    expect(p.logs).toBeGreaterThan(0);
    expect(p.logs).toBeLessThanOrEqual(PILE_MAX);
    expect(nodeHeight(s.graph, s.heights, p.node)).toBeGreaterThan(0);
    expect(fp.has(p.node)).toBe(false);
    expect(seen.has(p.node)).toBe(false);
    seen.add(p.node);
  }
}

describe('wood piles', () => {
  it('starts with 2 piles of 5 near the circle', () => {
    const s = createMatch(42);
    const ps = piles(s);
    expect(ps.length).toBe(START_PILES);
    for (const p of ps) expect(p.logs).toBe(PILE_MAX);
    expect(s.tribes[0]!.wood).toBe(START_PILES * PILE_MAX);
  });

  it('never creates or loses logs: the total is always the sum of the piles', () => {
    const s = createMatch(42);
    const q = new CommandQueue();
    q.push({ type: 'PlaceBuilding', tick: 50, player: 0, building: 'lodge', ...siteSpot(s) });
    let delivered = 0;
    let maxPiles = 0;
    for (let t = 0; t < 3000; t++) {
      step(s, q.take(s.tick));
      for (const e of s.events) if (e.type === 'wood') delivered++;
      checkPiles(s);
      maxPiles = Math.max(maxPiles, piles(s).length);
    }
    const tr = s.tribes[0]!;
    expect(delivered).toBeGreaterThan(20);
    expect(maxPiles).toBeGreaterThan(START_PILES + 2);
    // Everything that went into a pile is still in one, was used, or was lost.
    expect(tr.wood + tr.woodUsed + tr.woodLost).toBe(START_PILES * PILE_MAX + delivered);
    expect(tr.woodLost).toBe(0);
  }, 30_000);

  it('places piles deterministically', () => {
    const run = () => {
      const s = createMatch(5);
      for (let t = 0; t < 1500; t++) step(s, []);
      return piles(s).map((p) => [p.id, p.node, p.logs]);
    };
    const a = run();
    expect(a.length).toBeGreaterThan(3);
    expect(run()).toEqual(a);
  });

  it('builders draw from several piles', () => {
    const s = createMatch(42);
    // Leave 2 logs on each starting pile: no single pile can pay for a lodge.
    for (const p of piles(s)) takeFromPile(s, p, PILE_MAX - 2);
    s.tribes[0]!.woodUsed += START_PILES * (PILE_MAX - 2);
    const start = piles(s).map((p) => p.id);
    const q = new CommandQueue();
    q.push({ type: 'PlaceBuilding', tick: 0, player: 0, building: 'lodge', ...siteSpot(s) });
    const events: SimEvent[] = [];
    // Keep gatherers from refilling the starting piles: count only logs taken from them.
    const taken = new Map<number, number>(start.map((id) => [id, 0]));
    const before = new Map<number, number>(piles(s).map((p) => [p.id, p.logs]));
    for (let t = 0; t < 3000; t++) {
      step(s, q.take(s.tick));
      events.push(...s.events);
      for (const id of start) {
        const p = s.entities.byId.get(id) as WoodPile | undefined;
        const now = p ? p.logs : 0;
        const was = before.get(id)!;
        if (now < was) taken.set(id, taken.get(id)! + was - now);
        before.set(id, now);
      }
      checkPiles(s);
    }
    expect([...taken.values()].filter((n) => n > 0).length).toBe(2);
    expect(events.some((e) => e.type === 'lodgeDone')).toBe(true);
  });

  it('a pile sunk under water loses its logs', () => {
    const s = createMatch(42);
    const p = pilesOf(s, 0)[0]!;
    const at = loc(s, p.node);
    const q = new CommandQueue();
    for (let t = 0; t < 40; t++) q.push({ type: 'LowerLand', tick: t, player: 0, ...at, radius: 2 });
    const events: SimEvent[] = [];
    for (let t = 0; t < 40 && !p.dead; t++) {
      step(s, q.take(s.tick));
      events.push(...s.events);
    }
    expect(p.dead).toBe(1);
    expect(events.some((e) => e.type === 'pileSunk' && e.pile === p.id)).toBe(true);
    const tr = s.tribes[0]!;
    expect(tr.woodLost).toBe(PILE_MAX);
    expect(tr.wood).toBe(woodInPiles(s, 0));
  });
});
