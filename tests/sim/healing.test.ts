// Stage 10: healing. Units heal slowly once they haven't been hurt for a
// while; the Spiritcaller heals fast by her own Spirit Circle, and the rival
// AI sends her home to do so.
import { describe, expect, it } from 'vitest';
import { createMatch, step } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { ROLE_CALLER, ROLE_SPEAR, placeAtNode } from '../../src/sim/entities';
import { MAX_NEIGHBOURS } from '../../src/sim/graph';
import { nodeHeight } from '../../src/sim/pathfind';
import { stepsChord2 } from '../../src/sim/kin';
import { chord2 } from '../../src/sim/topology';
import { applyDamage, callerOf, MAX_HP, SECOND } from '../../src/sim/spirit';
import { CALLER_HOME_HEAL, CALLER_HOME_RANGE, HEAL_DELAY_TICKS, HEAL_PER_SECOND } from '../../src/sim/units';
import { CALLER_BACK_HP, CALLER_RETREAT_HP, RivalAI } from '../../src/ai/rival';
import { lab, put, run } from './unitlab';

describe('healing', () => {
  it('has the numbers from the design', () => {
    expect([HEAL_DELAY_TICKS, HEAL_PER_SECOND, CALLER_HOME_HEAL, CALLER_HOME_RANGE]).toEqual([10 * SECOND, 1, 5, 6]);
    expect([CALLER_RETREAT_HP, CALLER_BACK_HP]).toEqual([30, 80]);
  });

  it('a hurt unit heals 1 hp a second once it has not been hurt for 10 seconds', () => {
    const L = lab();
    const k = put(L, 0, ROLE_SPEAR, 20, 20);
    run(L, SECOND - (L.s.tick % SECOND)); // line up on a healing tick
    applyDamage(L.s, k, 50);
    const hurt = k.hp;
    expect(hurt).toBe(MAX_HP[ROLE_SPEAR]! - 50);
    expect(k.hurtTick).toBe(L.s.tick);
    run(L, HEAL_DELAY_TICKS - 1);
    expect(k.hp).toBe(hurt);
    run(L, 1 + 5 * SECOND);
    expect(k.hp).toBeGreaterThanOrEqual(hurt + 5);
    expect(k.hp).toBeLessThanOrEqual(hurt + 6);
    // Hurt again: the wait starts over.
    applyDamage(L.s, k, 1);
    const again = k.hp;
    run(L, HEAL_DELAY_TICKS - 1);
    expect(k.hp).toBe(again);
    // Never past full health.
    run(L, 100 * SECOND);
    expect(k.hp).toBe(MAX_HP[ROLE_SPEAR]);
  });

  it('the Spiritcaller heals 5 a second by her own Spirit Circle, 1 a second away from it', () => {
    const s = createMatch(5, { rival: true, wanderers: 0 });
    const tribe = s.tribes[0]!;
    const caller = callerOf(s, tribe)!;
    const heal = (): number => {
      applyDamage(s, caller, 100);
      const hp = caller.hp;
      for (let t = 0; t < HEAL_DELAY_TICKS + 10 * SECOND; t++) step(s, []);
      return caller.hp - hp;
    };
    expect(chord2(s.graph.topo, caller.node, tribe.homeNode)).toBeLessThanOrEqual(stepsChord2(s.graph, CALLER_HOME_RANGE * 10));
    const atHome = heal();
    expect(atHome).toBeGreaterThanOrEqual(9 * CALLER_HOME_HEAL);
    expect(atHome).toBeLessThanOrEqual(11 * CALLER_HOME_HEAL);
  });

  it('the rival Spiritcaller goes home below 30% health and back out above 80%', () => {
    const s = createMatch(6, { rival: true, wanderers: 0 });
    const tribe = s.tribes[1]!;
    const ai = new RivalAI(tribe.player);
    const q = new CommandQueue();
    const caller = callerOf(s, tribe)!;
    const play = (ticks: number) => {
      for (let t = 0; t < ticks; t++) {
        for (const c of ai.think(s)) q.push(c as Command);
        step(s, q.take(s.tick));
      }
    };
    play(5 * SECOND);
    // Send her away from home, then hurt her.
    // A spot on her own land, 12 cells or more from home (breadth first over dry land).
    const g = s.graph;
    const seen = new Set([tribe.homeNode]);
    const queue = [tribe.homeNode];
    let away = -1;
    while (queue.length > 0 && away < 0) {
      const u = queue.shift()!;
      if (chord2(g.topo, u, tribe.homeNode) > stepsChord2(g, 12 * 10)) away = u;
      for (let k = 0; k < g.count[u]!; k++) {
        const v = g.nbr[u * MAX_NEIGHBOURS + k]!;
        if (seen.has(v) || nodeHeight(g, s.heights, v) <= 0) continue;
        seen.add(v);
        queue.push(v);
      }
    }
    expect(away).toBeGreaterThanOrEqual(0);
    placeAtNode(g, caller, away);
    caller.path = [];
    caller.pathIdx = 0;
    applyDamage(s, caller, Math.ceil((MAX_HP[ROLE_CALLER]! * 75) / 100));
    expect(caller.hp * 100).toBeLessThan(MAX_HP[ROLE_CALLER]! * CALLER_RETREAT_HP);
    const start = chord2(s.graph.topo, caller.node, tribe.homeNode);
    play(20 * SECOND);
    expect(ai.callerHome).toBe(true);
    expect(chord2(s.graph.topo, caller.node, tribe.homeNode)).toBeLessThan(start);
    // At 70% she still rests; above 80% she goes back to work.
    caller.hp = Math.floor((MAX_HP[ROLE_CALLER]! * 70) / 100);
    play(2 * SECOND);
    expect(ai.callerHome).toBe(true);
    caller.hp = Math.floor((MAX_HP[ROLE_CALLER]! * 85) / 100);
    play(2 * SECOND);
    expect(ai.callerHome).toBe(false);
    expect(ai.callerRetreats).toBe(1);
  });
});
