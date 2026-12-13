// Stage 13: which tribe the AI goes for (RivalAI.targetTribe). The one that
// attacked it most recently within ATTACK_MEMORY (3 minutes), else the
// nearest it has found by walking distance from home (a step onto water
// counting WATER_STEP; lower id on ties),
// else none (-1). Held while a wave is out. Waves, raids and spells pick the
// target tribe's things.
import { describe, expect, it } from 'vitest';
import { CHECKSUM_SECTIONS, checksumSections, createMatch, step, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { ffaMatchState } from './ffa';
import { MAX_NEIGHBOURS } from '../../src/sim/graph';
import { nodeHeight } from '../../src/sim/pathfind';
import { KIND_KIN, KIND_LODGE, ROLE_KIN, ROLE_SPEAR, type Kin } from '../../src/sim/entities';
import { spawnKinAt } from '../../src/sim/kin';
import { applyDamage } from '../../src/sim/spirit';
import { DIFF_NORMAL } from '../../src/sim/difficulty';
import { ATTACK_MEMORY, AI_THINK_TICKS, WATER_STEP, PHASE_ATTACK, PHASE_HOME, RivalAI } from '../../src/ai/rival';

const four = (seed: number, fog = false) => createMatch(seed, {
  tribes: [0, 1, 2, 3].map((colour) => ({ colour, ai: DIFF_NORMAL })), fog, wanderers: 0,
});

/** The walk from tribe `from`'s home to every home, a step onto water counting WATER_STEP (Dijkstra, the slow plain way). */
function walks(m: MatchState, from: number): number[] {
  const g = m.graph;
  const dist = new Array<number>(g.topo.uniqueCount).fill(Infinity);
  const done = new Uint8Array(g.topo.uniqueCount);
  dist[m.tribes[from]!.homeNode] = 0;
  const open = [m.tribes[from]!.homeNode];
  while (open.length > 0) {
    let k = 0;
    for (let i = 1; i < open.length; i++) if (dist[open[i]!]! < dist[open[k]!]!) k = i;
    const u = open.splice(k, 1)[0]!;
    if (done[u]) continue;
    done[u] = 1;
    for (let s = 0; s < g.count[u]!; s++) {
      const v = g.nbr[u * MAX_NEIGHBOURS + s]!;
      const d = dist[u]! + (nodeHeight(g, m.heights, v) > 0 ? 1 : WATER_STEP);
      if (d < dist[v]!) { dist[v] = d; open.push(v); }
    }
  }
  return m.tribes.map((t) => dist[t.homeNode]!);
}

const kinOfTribe = (m: MatchState, t: number) =>
  m.entities.list.find((e): e is Kin => e.kind === KIND_KIN && e.tribe === t && e.role === ROLE_KIN && !e.dead)!;

/** An enemy Spearbearer of tribe `t` hits one of tribe `victim`'s Kin now. */
function hit(m: MatchState, t: number, victim: number): void {
  const k = kinOfTribe(m, victim);
  const spear = spawnKinAt(m, t, k.node, ROLE_SPEAR);
  applyDamage(m, k, 1, spear.id);
}

describe('the AI target tribe', () => {
  it('with nothing found it has none; with all found (fog off) it is the nearest by walking', () => {
    const fogged = four(3, true);
    const ai0 = new RivalAI(0);
    ai0.updateTarget(fogged, 0, fogged.tribes[0]!.homeNode);
    expect(ai0.targetTribe).toBe(-1);

    for (const seed of [3, 8]) {
      const m = four(seed);
      for (let me = 0; me < 4; me++) {
        const ai = new RivalAI(me);
        ai.updateTarget(m, me, m.tribes[me]!.homeNode);
        const w = walks(m, me);
        // Its walks match a plain search (water steps counting WATER_STEP).
        for (let t = 0; t < 4; t++) if (t !== me) expect(ai.walk[t]).toBe(w[t]);
        let want = -1;
        for (let t = 0; t < 4; t++) {
          if (t === me) continue;
          if (want < 0 || ai.walk[t]! < ai.walk[want]! || (ai.walk[t] === ai.walk[want] && t < want)) want = t;
        }
        expect(ai.targetTribe).toBe(want);
        expect(ai.targetTribe).not.toBe(me);
      }
    }
  });

  it('goes for the tribe that attacked it last within 3 minutes, then back to the nearest', () => {
    const m = four(3);
    const ai = new RivalAI(0);
    const home = m.tribes[0]!.homeNode;
    ai.updateTarget(m, 0, home);
    const nearest = ai.targetTribe;
    const others = [1, 2, 3].filter((t) => t !== nearest);
    // Hit by a far tribe: that one.
    m.tick = 100;
    hit(m, others[0]!, 0);
    ai.updateTarget(m, 0, home);
    expect(ai.targetTribe).toBe(others[0]);
    expect(ai.attackedAt[others[0]!]).toBe(100);
    // Then by another: the most recent.
    m.tick = 140;
    hit(m, others[1]!, 0);
    ai.updateTarget(m, 0, home);
    expect(ai.targetTribe).toBe(others[1]);
    // A unit going for one of its buildings counts too.
    m.tick = 180;
    const lodge = m.entities.list.find((e) => e.kind === KIND_LODGE && e.tribe === 0)!;
    const raider = spawnKinAt(m, others[0]!, lodge.node, ROLE_SPEAR);
    raider.target = lodge.id;
    ai.updateTarget(m, 0, home);
    expect(ai.targetTribe).toBe(others[0]);
    raider.target = -1;
    // Old hits aren't counted again; past ATTACK_MEMORY it goes back to the nearest.
    m.tick = 180 + ATTACK_MEMORY;
    ai.updateTarget(m, 0, home);
    expect(ai.targetTribe).toBe(others[0]);
    m.tick = 181 + ATTACK_MEMORY;
    ai.updateTarget(m, 0, home);
    expect(ai.targetTribe).toBe(nearest);
    // A beaten tribe is never the target.
    m.tick += 20;
    hit(m, others[1]!, 0);
    m.tribes[others[1]!]!.defeated = m.tick;
    ai.updateTarget(m, 0, home);
    expect(ai.targetTribe).toBe(nearest);
  });

  it('holds the target while a wave is out', () => {
    const m = four(8);
    const ai = new RivalAI(0);
    const home = m.tribes[0]!.homeNode;
    ai.updateTarget(m, 0, home);
    const first = ai.targetTribe;
    const other = [1, 2, 3].find((t) => t !== first)!;
    ai.phase = PHASE_ATTACK;
    m.tick = 60;
    hit(m, other, 0);
    ai.updateTarget(m, 0, home);
    expect(ai.targetTribe).toBe(first);
    ai.phase = PHASE_HOME;
    m.tick = 80;
    ai.updateTarget(m, 0, home);
    expect(ai.targetTribe).toBe(other);
  });

  it('two copies thinking on the same match agree, and its waves go for the target tribe', () => {
    const m = four(8);
    const a = new RivalAI(1, { difficulty: DIFF_NORMAL }), b = new RivalAI(1, { difficulty: DIFF_NORMAL });
    m.tick = AI_THINK_TICKS * 5 + a.thinkPhase(4);
    expect(a.thinkPhase(4)).toBe(AI_THINK_TICKS / 4);
    expect(new RivalAI(1).thinkPhase(2)).toBe(0);
    hit(m, 3, 1);
    expect(JSON.stringify(a.think(m))).toBe(JSON.stringify(b.think(m)));
    expect(a.targetTribe).toBe(3);
    expect(b.targetTribe).toBe(3);
    // The goal a wave would go for: a building of the target tribe (fog off: all known).
    const goal = (a as unknown as { findGoal(m: MatchState, t: number, h: number): number }).findGoal(m, 1, m.tribes[1]!.homeNode);
    const g = m.entities.byId.get(goal)!;
    expect(g.kind === KIND_LODGE && g.tribe).toBe(3);
  });

  it('with two tribes the target is the other one', () => {
    const m = createMatch(5, { rival: true, fog: false, wanderers: 0 });
    const ai = new RivalAI(1);
    ai.updateTarget(m, 1, m.tribes[1]!.homeNode);
    expect(ai.targetTribe).toBe(0);
  });

  it('a tribe\'s colour changes nothing but the colour: four AIs, colours turned, play the same', () => {
    const play = (turn: number) => {
      const m = ffaMatchState(7, DIFF_NORMAL, 4, turn);
      const ais = m.tribes.map((t) => new RivalAI(t.id));
      const q = new CommandQueue();
      const log: string[] = [];
      while (m.tick < 3 * 600) {
        const cmds = ais.flatMap((ai) => ai.think(m));
        if (cmds.length > 0) log.push(JSON.stringify(cmds));
        for (const c of cmds) q.push(c as Command);
        step(m, q.take(m.tick));
        if (m.tick % 200 === 0) log.push(checksumSections(m).filter((_, k) => CHECKSUM_SECTIONS[k] !== 'tribes').join());
      }
      return { m, log, targets: ais.map((ai) => ai.targetTribe) };
    };
    const a = play(0), b = play(1);
    expect(a.m.tribes.map((t) => t.colour)).toEqual([0, 1, 2, 3]);
    expect(b.m.tribes.map((t) => t.colour)).toEqual([1, 2, 3, 0]);
    expect(b.log).toEqual(a.log);
    expect(b.targets).toEqual(a.targets);
  });
});
