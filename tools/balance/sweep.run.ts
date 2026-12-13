// AI against AI on Normal, one sim per seed, up to 60 minutes. Writes one JSON
// line per seed (winner, end tick, per-tribe stats, spells cast per side, chant
// conversions) to OUT. Run by `npm run balance` (balance.mjs), which splits
// the seeds over several of these and gathers the lines.
//   SEEDS=1,2,3 OUT=file npx vitest run --config tools/balance/balance.config.ts
import { it } from 'vitest';
import { appendFileSync } from 'node:fs';
import { createMatch, step } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { RESULT_NONE } from '../../src/sim/outcome';
import { DIFF_NORMAL, difficultyIndex } from '../../src/sim/difficulty';
import { RivalAI } from '../../src/ai/rival';
import { SPELL_COUNT, SPELLS } from '../../src/sim/spells';
import { KIND_KIN, KIND_LODGE, ROLE_KIN } from '../../src/sim/entities';
import { BT_CAMPFIRE } from '../../src/sim/buildings';
import { KIN_DANCING } from '../../src/sim/kin';
import { SECOND, manaIncome } from '../../src/sim/spirit';
import { isWarrior } from '../../src/sim/combat';

const seeds = (process.env.SEEDS ?? '1').split(',').map(Number);
const out = process.env.OUT ?? 'balance.jsonl';
const difficulty = process.env.DIFFICULTY ? difficultyIndex(process.env.DIFFICULTY) : DIFF_NORMAL;
const MAX = 36_000;

it.skipIf(process.env.FFA === '1')('sweep', () => {
  for (const seed of seeds) {
    const m = createMatch(seed, { rival: true, difficulty });
    const q = new CommandQueue();
    const ais = [new RivalAI(0, { difficulty }), new RivalAI(1, { difficulty })];
    const casts = m.tribes.map(() => new Array<number>(SPELL_COUNT).fill(0));
    // Stage 12: charges gained per spell, ticks spent charging per spell, the
    // mana earned (whole mana, summed each second), and when the earnings
    // first covered each great spell's cost (all of it into one spell from the start).
    const charged = m.tribes.map(() => new Array<number>(SPELL_COUNT).fill(0));
    const chargingTicks = m.tribes.map(() => new Array<number>(SPELL_COUNT).fill(0));
    const earned = m.tribes.map(() => 0);
    const earnedAt10 = m.tribes.map(() => 0);
    const earnedByMin = m.tribes.map((): number[] => []);
    const covers = m.tribes.map(() => SPELLS.map(() => -1));
    let chants = 0;
    // Stage 9b: Campfires finished, the most Kin dancing at once, Kin fighting back, and kills by Kin clubs (per tribe).
    const campfires = m.tribes.map(() => 0);
    const maxDancers = m.tribes.map(() => 0);
    const fightBacks = m.tribes.map(() => 0);
    const clubKills = m.tribes.map(() => 0);
    // Stage 14a: warriors per tribe at 10, 20 and 30 minutes (-1: the match was over).
    const army = m.tribes.map(() => [-1, -1, -1]);
    const t0 = performance.now();
    while (m.result.winner === RESULT_NONE && m.tick < MAX) {
      for (const ai of ais) for (const c of ai.think(m)) q.push(c as Command);
      step(m, q.take(m.tick));
      const clubbed = new Map<number, number>();
      for (const ev of m.events) {
        if (ev.type === 'spellRelease') casts[ev.tribe]![ev.spell]!++;
        else if (ev.type === 'charged') charged[ev.tribe]![ev.spell]!++;
        else if (ev.type === 'converted' && ev.chant) chants++;
        else if (ev.type === 'fightBack') {
          const k = m.entities.byId.get(ev.unit);
          if (k && k.kind === KIND_KIN) fightBacks[k.tribe]!++;
        } else if (ev.type === 'hit') {
          const by = m.entities.byId.get(ev.by);
          if (by && by.kind === KIND_KIN && by.role === ROLE_KIN && by.tribe >= 0) clubbed.set(ev.unit, by.tribe);
        } else if (ev.type === 'death' && clubbed.has(ev.unit)) clubKills[clubbed.get(ev.unit)!]!++;
        else if (ev.type === 'lodgeDone') {
          const l = m.entities.byId.get(ev.lodge);
          if (l && l.kind === KIND_LODGE && l.btype === BT_CAMPFIRE) campfires[l.tribe]!++;
        }
      }
      if (m.tick % SECOND === 0) {
        for (const t of m.tribes) {
          earned[t.id]! += manaIncome(m, t).perSecond;
          for (let sp = 1; sp < SPELL_COUNT; sp++) {
            if (t.charging[sp]) chargingTicks[t.id]![sp]! += SECOND;
            if (covers[t.id]![sp]! < 0 && earned[t.id]! >= SPELLS[sp]!.cost * 100) covers[t.id]![sp] = m.tick;
          }
          if (m.tick === 10 * 60 * SECOND) earnedAt10[t.id] = Math.floor(earned[t.id]! / 100);
          if (m.tick % (60 * SECOND) === 0 && m.tick <= 20 * 60 * SECOND) earnedByMin[t.id]!.push(Math.floor(earned[t.id]! / 100));
        }
      }
      if (m.tick % (10 * 60 * SECOND) === 0 && m.tick <= 30 * 60 * SECOND) {
        const k = m.tick / (10 * 60 * SECOND) - 1;
        for (const t of m.tribes) army[t.id]![k] = m.entities.list.filter((e) => e.kind === KIND_KIN && !e.dead && e.tribe === t.id && isWarrior(e)).length;
      }
      if (m.tick % 100 === 0) {
        const n = m.tribes.map(() => 0);
        for (const e of m.entities.list) if (e.kind === KIND_KIN && e.state === KIN_DANCING && e.tribe >= 0) n[e.tribe]!++;
        n.forEach((c, t) => { if (c > maxDancers[t]!) maxDancers[t] = c; });
      }
    }
    const ms = (performance.now() - t0) / Math.max(1, m.tick);
    const row = {
      seed, winner: m.result.winner, army, end: m.result.winner === RESULT_NONE ? -1 : m.result.endTick, ms: +ms.toFixed(2),
      casts, charged, chargingTicks, earned: earned.map((e) => Math.floor(e / 100)), earnedAt10, earnedByMin, covers, chants, stats: m.tribes.map((t) => t.stats),
      campfires, maxDancers, fightBacks, clubKills, kinDefences: ais.map((ai) => ai.kinDefences),
      // Stage 11b: waves sent by canoe and balloon raids landed, per side.
      canoeWaves: ais.map((ai) => ai.canoeWaves), fieldPeak: ais.map((ai) => ai.fieldPeak), balloonRaids: ais.map((ai) => ai.balloonRaids),
    };
    appendFileSync(out, JSON.stringify(row) + '\n');
  }
}, 7_200_000);
