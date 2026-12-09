// Plays whole AI-against-AI matches on two sims in step (stage 7 and 8 tests).
import { createMatch, step, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { KIND_KIN, ROLE_CALLER, ROLE_KIN } from '../../src/sim/entities';
import { SPELL_BOLT, SPELL_COST } from '../../src/sim/spirit';
import { RESULT_NONE, expectedKin } from '../../src/sim/outcome';
import { DIFF_NORMAL } from '../../src/sim/difficulty';
import { RivalAI } from '../../src/ai/rival';

/**
 * Plays an AI-against-AI match on two sims side by side, each with its own
 * pair of AIs. Returns the result, tick cost, and checks along the way.
 */
export function aiMatch(seed: number, maxTicks: number): {
  a: MatchState; b: MatchState; diverged: number; badIdentity: string[]; spellErrors: string[]; ms: number; ticks: number;
  callerDeaths: number;
} {
  const mk = () => {
    const m = createMatch(seed, { rival: true, difficulty: DIFF_NORMAL });
    return { m, q: new CommandQueue(), ais: [new RivalAI(0, { difficulty: DIFF_NORMAL }), new RivalAI(1, { difficulty: DIFF_NORMAL })] };
  };
  const A = mk(), B = mk();
  let diverged = -1;
  const badIdentity: string[] = [];
  const spellErrors: string[] = [];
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
        if (A.m.tribes[k]!.mana < SPELL_COST[SPELL_BOLT]!) spellErrors.push(`tick ${o.tick}: no mana`);
        if (o.own >= o.enemies) spellErrors.push(`tick ${o.tick}: own ${o.own} >= enemies ${o.enemies}`);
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
  return { a: A.m, b: B.m, diverged, badIdentity, spellErrors, ms, ticks, callerDeaths };
}
