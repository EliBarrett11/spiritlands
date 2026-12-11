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
import { SPELL_COUNT } from '../../src/sim/spells';
import { KIND_KIN, KIND_LODGE, ROLE_KIN } from '../../src/sim/entities';
import { BT_CAMPFIRE } from '../../src/sim/buildings';
import { KIN_DANCING } from '../../src/sim/kin';

const seeds = (process.env.SEEDS ?? '1').split(',').map(Number);
const out = process.env.OUT ?? 'balance.jsonl';
const difficulty = process.env.DIFFICULTY ? difficultyIndex(process.env.DIFFICULTY) : DIFF_NORMAL;
const MAX = 36_000;

it('sweep', () => {
  for (const seed of seeds) {
    const m = createMatch(seed, { rival: true, difficulty });
    const q = new CommandQueue();
    const ais = [new RivalAI(0, { difficulty }), new RivalAI(1, { difficulty })];
    const casts = m.tribes.map(() => new Array<number>(SPELL_COUNT).fill(0));
    let chants = 0;
    // Stage 9b: Campfires finished, the most Kin dancing at once, Kin fighting back, and kills by Kin clubs (per tribe).
    const campfires = m.tribes.map(() => 0);
    const maxDancers = m.tribes.map(() => 0);
    const fightBacks = m.tribes.map(() => 0);
    const clubKills = m.tribes.map(() => 0);
    const t0 = performance.now();
    while (m.result.winner === RESULT_NONE && m.tick < MAX) {
      for (const ai of ais) for (const c of ai.think(m)) q.push(c as Command);
      step(m, q.take(m.tick));
      const clubbed = new Map<number, number>();
      for (const ev of m.events) {
        if (ev.type === 'spellRelease') casts[ev.tribe]![ev.spell]!++;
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
      if (m.tick % 100 === 0) {
        const n = m.tribes.map(() => 0);
        for (const e of m.entities.list) if (e.kind === KIND_KIN && e.state === KIN_DANCING && e.tribe >= 0) n[e.tribe]!++;
        n.forEach((c, t) => { if (c > maxDancers[t]!) maxDancers[t] = c; });
      }
    }
    const ms = (performance.now() - t0) / Math.max(1, m.tick);
    const row = {
      seed, winner: m.result.winner, end: m.result.winner === RESULT_NONE ? -1 : m.result.endTick, ms: +ms.toFixed(2),
      casts, chants, stats: m.tribes.map((t) => t.stats),
      campfires, maxDancers, fightBacks, clubKills, kinDefences: ais.map((ai) => ai.kinDefences),
      // Stage 11b: waves sent by canoe and balloon raids landed, per side.
      canoeWaves: ais.map((ai) => ai.canoeWaves), balloonRaids: ais.map((ai) => ai.balloonRaids),
    };
    appendFileSync(out, JSON.stringify(row) + '\n');
  }
}, 7_200_000);
