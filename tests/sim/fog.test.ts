// Stage 10: fog of war. What each tribe has explored and sees now, the
// buildings it remembers, and what it may not attack or cast at while it
// can't see it.
import { describe, expect, it } from 'vitest';
import { createMatch, step, checksumState } from '../../src/sim/state';
import type { Command } from '../../src/sim/commands';
import { KIND_KIN, ROLE_CALLER, ROLE_EMBER, ROLE_KIN, ROLE_SPEAR, placeAtNode, type Kin } from '../../src/sim/entities';
import { stepsChord2, KIN_IDLE } from '../../src/sim/kin';
import { chord2 } from '../../src/sim/topology';
import { BT_HUT } from '../../src/sim/buildings';
import { callerOf, fillCharges } from '../../src/sim/spirit';
import { nearestEnemy } from '../../src/sim/combat';
import {
  FOG_EXPLORED, FOG_START_RADIUS, FOG_UNEXPLORED, FOG_UPDATE_TICKS, FOG_VISIBLE, SIGHT, exploreDisc, fogAt, memoryOf,
  sightOf, visibleTo,
} from '../../src/sim/fog';
import { RivalAI } from '../../src/ai/rival';
import { building, lab, nodeOf, order, put, run, type Lab } from './unitlab';

/** A lab face with fog on, run until the first fog update has been made. */
function fogLab(): Lab {
  const L = lab(11, true);
  run(L, FOG_UPDATE_TICKS);
  return L;
}

/** Steps one fog update further. */
const settle = (L: Lab) => run(L, FOG_UPDATE_TICKS);

describe('fog of war', () => {
  it('starts with home explored and the rest of the world unexplored', () => {
    const s = createMatch(5, { rival: true });
    expect(s.fogOn).toBe(true);
    expect(s.fog.length).toBe(s.tribes.length);
    for (const t of s.tribes) {
      const f = s.fog[t.id]!;
      expect(f.length).toBe(s.graph.topo.uniqueCount);
      expect(f[t.homeNode]).toBe(FOG_VISIBLE);
      const other = s.tribes[t.id ^ 1]!;
      expect(fogAt(s, t.id, other.homeNode)).toBe(FOG_UNEXPLORED);
      // Everything within the start radius has been explored.
      const r2 = stepsChord2(s.graph, FOG_START_RADIUS * 10);
      for (let u = 0; u < f.length; u++) if (chord2(s.graph.topo, u, t.homeNode) <= r2) expect(f[u]).not.toBe(FOG_UNEXPLORED);
    }
    // A spectator (tribe -1) sees everything.
    expect(fogAt(s, -1, s.tribes[1]!.homeNode)).toBe(FOG_VISIBLE);
  });

  it('a unit explores and sees within its sight, and the ground stays explored once it leaves', () => {
    const L = fogLab();
    const k = put(L, 0, ROLE_KIN, 10, 32);
    settle(L);
    const s = L.s;
    const sight = SIGHT[ROLE_KIN]!;
    expect(sightOf(s, k)).toBe(sight); // flat ground: no bonus
    const near = nodeOf(s, L.face, 10 + sight - 1, 32);
    const far = nodeOf(s, L.face, 10 + sight + 3, 32);
    expect(fogAt(s, 0, near)).toBe(FOG_VISIBLE);
    expect(fogAt(s, 0, far)).toBe(FOG_UNEXPLORED);
    expect(fogAt(s, 1, near)).toBe(FOG_UNEXPLORED);
    order(L, 0, { type: 'MoveUnits', units: [k.id], face: L.face, i: 50, j: 32 });
    run(L, 900, () => k.state === KIN_IDLE && k.node === nodeOf(s, L.face, 50, 32));
    settle(L);
    expect(fogAt(s, 0, near)).toBe(FOG_EXPLORED);
    expect(fogAt(s, 0, far)).toBe(FOG_EXPLORED);
    expect(fogAt(s, 0, nodeOf(s, L.face, 50, 32))).toBe(FOG_VISIBLE);
  });

  it('enemy units in the fog are hidden, cannot be attacked by command, and are not picked as targets', () => {
    const L = fogLab();
    const s = L.s;
    const me = put(L, 0, ROLE_SPEAR, 10, 32);
    const foe = put(L, 1, ROLE_KIN, 30, 32);
    settle(L);
    expect(visibleTo(s, 0, foe)).toBe(false);
    expect(visibleTo(s, 1, foe)).toBe(true);
    order(L, 0, { type: 'Attack', units: [me.id], target: foe.id });
    run(L, 3);
    expect(me.target).not.toBe(foe.id);
    expect(nearestEnemy(s, me, me.node, 40, true)).toBeNull();
    // Once seen, the same command goes through.
    placeAtNode(s.graph, foe, nodeOf(s, L.face, 14, 32));
    settle(L);
    expect(visibleTo(s, 0, foe)).toBe(true);
    order(L, 0, { type: 'Attack', units: [me.id], target: foe.id });
    run(L, 3);
    expect(me.target).toBe(foe.id);
  });

  it('a chaser loses its target in the fog', () => {
    const L = fogLab();
    const s = L.s;
    const me = put(L, 0, ROLE_SPEAR, 10, 32);
    const foe = put(L, 1, ROLE_KIN, 13, 32);
    settle(L);
    order(L, 0, { type: 'Attack', units: [me.id], target: foe.id });
    run(L, 3);
    expect(me.target).toBe(foe.id);
    // The enemy vanishes into the fog far away.
    placeAtNode(s.graph, foe, nodeOf(s, L.face, 50, 50));
    run(L, 40);
    expect(me.target).not.toBe(foe.id);
  });

  it('the rival AI does not see or target enemies in the fog', () => {
    const L = fogLab();
    const s = L.s;
    const foe = put(L, 0, ROLE_KIN, 30, 32);
    const mine = put(L, 1, ROLE_EMBER, 10, 32);
    settle(L);
    const ai = new RivalAI(1);
    for (let t = 0; t < 60; t++) {
      for (const c of ai.think(s)) {
        if (c.type === 'Attack') expect(c.target).not.toBe(foe.id);
        if (c.type === 'CastSpell') expect(fogAt(s, 1, nodeOf(s, c.face, c.i, c.j))).not.toBe(FOG_UNEXPLORED);
      }
      step(s, []);
    }
    expect(visibleTo(s, 1, foe)).toBe(false);
    expect(mine.target).not.toBe(foe.id);
  });

  it('remembers enemy buildings as last seen until it looks again', () => {
    const L = fogLab();
    const s = L.s;
    const hut = building(L, 1, BT_HUT, 30, 30);
    const eye = put(L, 0, ROLE_KIN, 26, 32);
    settle(L);
    expect(visibleTo(s, 0, hut)).toBe(true);
    const seen = memoryOf(s, 0, hut.id)!;
    expect(seen).not.toBeNull();
    expect(seen.hp).toBe(hut.hp);
    // Walk away; the hut burns down out of sight.
    placeAtNode(s.graph, eye, nodeOf(s, L.face, 4, 4));
    settle(L);
    expect(visibleTo(s, 0, hut)).toBe(false);
    const before = hut.hp;
    hut.hp = Math.floor(before / 2);
    settle(L);
    expect(memoryOf(s, 0, hut.id)!.hp).toBe(before);
    // Back in sight, the memory is brought up to date.
    placeAtNode(s.graph, eye, nodeOf(s, L.face, 26, 32));
    settle(L);
    expect(memoryOf(s, 0, hut.id)!.hp).toBe(hut.hp);
    // Their own buildings are never in a tribe's memory.
    expect(memoryOf(s, 1, hut.id)).toBeNull();
  });

  it('spells cannot be cast at unexplored ground', () => {
    const L = fogLab();
    const s = L.s;
    const caller = callerOf(s, s.tribes[0]!)!;
    const tribe = s.tribes[0]!;
    fillCharges(tribe);
    // Find an unexplored node and an explored one, each on the lab face.
    let dark: [number, number] | null = null;
    for (let i = 2; i < 62 && !dark; i++) {
      for (let j = 2; j < 62 && !dark; j++) if (fogAt(s, 0, nodeOf(s, L.face, i, j)) === FOG_UNEXPLORED) dark = [i, j];
    }
    expect(dark).not.toBeNull();
    order(L, tribe.player, { type: 'CastSpell', spell: 'spirit_bolt', face: L.face, i: dark![0], j: dark![1] });
    run(L, 2);
    expect(caller.spell).toBe(0);
    exploreDisc(s, 0, nodeOf(s, L.face, dark![0], dark![1]), 2);
    order(L, tribe.player, { type: 'CastSpell', spell: 'spirit_bolt', face: L.face, i: dark![0], j: dark![1] });
    run(L, 2);
    expect(caller.spell).not.toBe(0);
  });

  it('is in the checksum, and the same on two sims playing the same match', () => {
    const play = (fog: boolean) => {
      const s = createMatch(7, { rival: true, fog });
      const ai = [new RivalAI(0), new RivalAI(1)];
      const sums: number[] = [];
      const q: Command[] = [];
      for (let t = 0; t < 900; t++) {
        for (const a of ai) for (const c of a.think(s)) q.push(c as Command);
        step(s, q.filter((c) => c.tick === s.tick));
        if (t % 100 === 0) sums.push(checksumState(s));
      }
      return { s, sums };
    };
    const a = play(true), b = play(true);
    expect(a.sums).toEqual(b.sums);
    for (let t = 0; t < a.s.fog.length; t++) expect(a.s.fog[t]).toEqual(b.s.fog[t]);
    expect(a.s.memory).toEqual(b.s.memory);
    // Fog on or off is part of the state.
    expect(createMatch(7, { fog: false }).fogOn).toBe(false);
    expect(checksumState(createMatch(7, { rival: true, fog: false }))).not.toBe(checksumState(createMatch(7, { rival: true })));
    // Exploring a cell changes the checksum.
    const s = createMatch(7, { rival: true });
    const before = checksumState(s);
    exploreDisc(s, 0, s.tribes[1]!.homeNode, 3);
    expect(checksumState(s)).not.toBe(before);
  });

  it('with fog off everything is visible to everyone', () => {
    const s = createMatch(5, { rival: true, fog: false });
    for (const t of s.tribes) expect(fogAt(s, t.id, s.tribes[t.id ^ 1]!.homeNode)).toBe(FOG_VISIBLE);
    for (const e of s.entities.list) if (e.kind === KIND_KIN) expect(visibleTo(s, 0, e)).toBe(true);
  });

  it('a Spiritcaller sees farther than Kin and warriors', () => {
    expect(SIGHT[ROLE_CALLER]).toBeGreaterThan(SIGHT[ROLE_SPEAR]!);
    expect(SIGHT[ROLE_SPEAR]).toBeGreaterThan(SIGHT[ROLE_KIN]!);
  });

  it('updates fast enough: 300 units walking: the fog under 1 ms a tick on average', async () => {
    const { updateFog } = await import('../../src/sim/fog');
    const L = lab(11, true);
    const s = L.s;
    const units: Kin[] = [];
    for (let k = 0; k < 300; k++) {
      const i = 4 + (k % 28) * 2, j = 4 + Math.floor(k / 28) * 5;
      const u = put(L, k % 2, k % 3 === 0 ? ROLE_SPEAR : ROLE_KIN, i, j);
      units.push(u);
      // Everyone walks across the face, so the fog moves every update.
      order(L, u.tribe, { type: 'MoveUnits', units: [u.id], face: L.face, i: 60 - i, j: 60 - j });
    }
    run(L, 20);
    let fogMs = 0, fogN = 0;
    let tickMs = 0, tickN = 0;
    // Whole ticks are timed in blocks of 10 and the median block is checked:
    // the test files run in parallel, and on a busy two-core CI runner a few
    // blocks can be slowed by the other files rather than by the match.
    const blocks: number[] = [];
    let blockMs = 0;
    for (let t = 0; t < 300; t++) {
      // Time the fog on its own: a forced update as if every unit had moved.
      if (t % FOG_UPDATE_TICKS === 0) {
        const f0 = performance.now();
        updateFog(s, true);
        fogMs += performance.now() - f0;
        fogN++;
      }
      const t0 = performance.now();
      run(L, 1);
      const dt = performance.now() - t0;
      tickMs += dt;
      blockMs += dt;
      tickN++;
      if (tickN % 10 === 0) { blocks.push(blockMs / 10); blockMs = 0; }
    }
    blocks.sort((a, b) => a - b);
    const tickMedian = blocks[blocks.length >> 1];
    expect(units.filter((k) => !k.dead && k.kind === KIND_KIN).length).toBeGreaterThan(250);
    // Averaged over all ticks (the fog runs one tick in FOG_UPDATE_TICKS).
    process.stderr.write(`fog: ${(fogMs / tickN).toFixed(3)} ms a tick averaged, ${(fogMs / fogN).toFixed(2)} ms an update; whole tick ${(tickMs / tickN).toFixed(2)} ms mean, ${tickMedian.toFixed(2)} ms median\n`);
    expect(fogMs / tickN).toBeLessThan(1);
    expect(fogMs / fogN).toBeLessThan(FOG_UPDATE_TICKS);
    // The whole tick here is a stress case (300 units re-pathing at once, the fog forced every
    // update) and is only printed. The 6 ms whole-tick budget is held in combat.test.ts by the
    // 300-unit match, which plays with the fog on: on a two-core CI runner this case reads ~7 ms.
  });
});
