// Stage 14a, Part 5: two sims stepping the same 4-tribe AI match for 6,000
// ticks stay in step (checksum every tick, the land map at the end), one of
// them asked what a client asks on the way (the land, the ghost's snapping)
// as the territory overlay and the ghost would. No AI sits on wood with
// nowhere legal to build: none goes more than STUCK_MAX ticks with wood for a
// hut and neither a site of its own nor a PlaceBuilding, nor that long
// wanting a building it has the wood for and finding no room (noRoom) with
// no site of its own (an outpost tower's included) going up.

import { describe, expect, it } from 'vitest';
import { checksumState, createMatch, step, type MatchState } from '../../src/sim/state';
import { CommandQueue } from '../../src/sim/commands';
import { RivalAI } from '../../src/ai/rival';
import { KIND_LODGE } from '../../src/sim/entities';
import { BT_DOCK, BT_HUT, BUILDING_TYPES } from '../../src/sim/buildings';
import { landMap } from '../../src/sim/territory';
import { defaultFacing, snapSpot } from '../../src/sim/placement';
import { gridOf } from '../sim/coast';

const TICKS = 6000;
const STUCK_MAX = 3 * 60 * 10;

function side(seed: number) {
  const m = createMatch(seed, { tribes: [0, 1, 2, 3].map((colour) => ({ colour, ai: 1 })) });
  const ais = m.tribes.map((t) => new RivalAI(t.id));
  return { m, ais, q: new CommandQueue() };
}

describe('stage 14a lockstep', () => {
  it(`two sims of a 4-tribe AI match stay in step for ${TICKS} ticks, and no AI is stuck with wood`, () => {
    const a = side(14), b = side(14);
    const hut = BUILDING_TYPES[BT_HUT]!.cost;
    const idle = a.m.tribes.map(() => 0), worst = a.m.tribes.map(() => 0);
    const cramped = a.m.tribes.map(() => 0), worstCramped = a.m.tribes.map(() => 0);
    for (let t = 0; t < TICKS; t++) {
      for (const s of [a, b]) for (const ai of s.ais) for (const c of ai.think(s.m)) s.q.push(c);
      const ca = a.q.take(a.m.tick), cb = b.q.take(b.m.tick);
      expect(cb).toEqual(ca);
      const sa = step(a.m, ca), sb = step(b.m, cb);
      if (sa !== sb) throw new Error(`out of step at tick ${a.m.tick}`);
      if (t % 37 === 0) client(a.m, t);
      for (const tr of a.m.tribes) {
        const site = a.m.entities.list.some((e) => e.kind === KIND_LODGE && !e.dead && e.tribe === tr.id && !e.built);
        const placed = ca.some((c) => c.type === 'PlaceBuilding' && c.player === tr.player);
        if (tr.defeated || tr.wood < hut || site || placed) idle[tr.id] = 0;
        else worst[tr.id] = Math.max(worst[tr.id]!, ++idle[tr.id]!);
        if (tr.defeated || !a.ais[tr.id]!.noRoom || site || placed) cramped[tr.id] = 0;
        else worstCramped[tr.id] = Math.max(worstCramped[tr.id]!, ++cramped[tr.id]!);
      }
    }
    expect(checksumState(b.m)).toBe(checksumState(a.m));
    expect(Array.from(landMap(b.m))).toEqual(Array.from(landMap(a.m)));
    console.log(`longest with wood and no site, per tribe (ticks): ${worst.join(', ')}; with no room and no site: ${worstCramped.join(', ')}`);
    for (const w of [...worst, ...worstCramped]) expect(w).toBeLessThanOrEqual(STUCK_MAX);
  }, 600_000);
});

/** What a client's overlay and ghost ask: the land, and a snapped spot near each home. */
function client(m: MatchState, t: number): void {
  landMap(m);
  const tr = m.tribes[t % m.tribes.length]!;
  const g = gridOf(m, tr.homeNode);
  const bt = t % 2 ? BT_HUT : BT_DOCK;
  const i = Math.min(62, Math.max(1, g.i + (t % 11) - 5)), j = Math.min(62, Math.max(1, g.j + (t % 7) - 3));
  snapSpot(m, tr.id, bt, g.face, i, j, defaultFacing(m, tr.id, bt, g.face, i, j));
}
