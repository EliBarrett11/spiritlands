// Plays whole AI-against-AI matches on two sims in step (stage 7 and 8 tests).
import { createMatch, step, type MatchState } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { KIND_KIN, ROLE_CALLER, ROLE_KIN } from '../../src/sim/entities';
import { chargesOf } from '../../src/sim/spirit';
import {
  SPELL_BRIDGE, SPELL_CALL, SPELL_EMBER, SPELL_HUNGER, SPELL_LEVEL, SPELL_MOUNTAIN, SPELL_SHAKE, SPELL_SKY, SPELL_VEIL, SPELL_WARD, SPELL_WHIRL,
  SPELLS,
} from '../../src/sim/spells';
import { spellUnlocked } from '../../src/sim/spellbook';
import { RESULT_NONE, expectedKin } from '../../src/sim/outcome';
import { DIFF_NORMAL } from '../../src/sim/difficulty';
import { RivalAI, type SpellOrder } from '../../src/ai/rival';

/** What is wrong with a spell order the AI just gave (nothing, if it keeps the rules). */
export function spellOrderErrors(m: MatchState, ai: RivalAI, tribe: number, o: SpellOrder): string[] {
  const out: string[] = [];
  const name = SPELLS[o.spell]!.name;
  const at = `tick ${o.tick} ${name}`;
  if (!ai.diff.spells.includes(o.spell)) out.push(`${at}: not allowed on ${ai.diff.name}`);
  if (!spellUnlocked(m.tribes[tribe]!, o.spell)) out.push(`${at}: locked`);
  if (chargesOf(m.tribes[tribe]!, o.spell) < 1) out.push(`${at}: no charge`);
  // (Spells only on her own side, or on no one: Ward, Veil, Bridge, Call of Kin.)
  if (o.spell === SPELL_WARD || o.spell === SPELL_VEIL || o.spell === SPELL_BRIDGE || o.spell === SPELL_CALL) return out;
  if (o.ownLodges > 0) out.push(`${at}: on ${o.ownLodges} own buildings`);
  if (o.spell === SPELL_LEVEL) return out;
  const onBuildings = o.spell === SPELL_WHIRL || o.spell === SPELL_SHAKE || o.spell === SPELL_MOUNTAIN || o.spell === SPELL_SKY
    || o.spell === SPELL_HUNGER || o.spell === SPELL_EMBER;
  if (!(o.own < o.enemies || (onBuildings && o.own === 0))) out.push(`${at}: own ${o.own} >= enemies ${o.enemies}`);
  return out;
}

/**
 * Plays an AI-against-AI match on two sims side by side, each with its own
 * pair of AIs. Returns the result, tick cost, and checks along the way.
 */
/** `twinTicks`: the second sim (the in-step check) plays only this far; the default is the whole match. */
export function aiMatch(seed: number, maxTicks: number, diff: number = DIFF_NORMAL, watch?: (m: MatchState) => void, twinTicks = Infinity): {
  a: MatchState; b: MatchState; diverged: number; badIdentity: string[]; spellErrors: string[]; ms: number; ticks: number;
  callerDeaths: number; ais: RivalAI[];
} {
  const mk = () => {
    const m = createMatch(seed, { rival: true, difficulty: diff });
    return { m, q: new CommandQueue(), ais: [new RivalAI(0, { difficulty: diff }), new RivalAI(1, { difficulty: diff })] };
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
    // Each new spell order: allowed by the difficulty and unlocked, the mana there, and (spells that hurt)
    // fewer own units than enemies in the area, or none on a spell at buildings; never on own buildings.
    A.ais.forEach((ai, k) => {
      for (const o of ai.spellOrders.slice(seen[k])) spellErrors.push(...spellOrderErrors(A.m, ai, k, o));
    });
    const ca = step(A.m, A.q.take(A.m.tick));
    ms += performance.now() - t0;
    ticks++;
    if (B.m.tick < twinTicks) {
      for (const ai of B.ais) for (const c of ai.think(B.m)) B.q.push(c as Command);
      const cb = step(B.m, B.q.take(B.m.tick));
      if (diverged < 0 && ca !== cb) diverged = A.m.tick;
    }
    if (watch) watch(A.m);
    for (const e of A.m.events) if (e.type === 'death' && e.role === ROLE_CALLER) callerDeaths++;
    if (A.m.tick % 100 === 0) {
      for (const t of A.m.tribes) {
        // (Stage 12: a Kin entranced by Trance Song is still its home tribe's, on loan for the song.)
        const n = A.m.entities.list.filter((e) => e.kind === KIND_KIN && e.role === ROLE_KIN && (e.song > 0 ? e.songTribe : e.tribe) === t.id
          && !e.dead && e.hp > 0).length;
        if (n !== expectedKin(t) && badIdentity.length < 5) badIdentity.push(`tick ${A.m.tick} tribe ${t.id}: ${n} Kin, stats say ${expectedKin(t)}`);
      }
    }
  }
  return { a: A.m, b: B.m, diverged, badIdentity, spellErrors, ms, ticks, callerDeaths, ais: A.ais };
}
