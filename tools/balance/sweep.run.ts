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
    const t0 = performance.now();
    while (m.result.winner === RESULT_NONE && m.tick < MAX) {
      for (const ai of ais) for (const c of ai.think(m)) q.push(c as Command);
      step(m, q.take(m.tick));
      for (const ev of m.events) {
        if (ev.type === 'spellRelease') casts[ev.tribe]![ev.spell]!++;
        else if (ev.type === 'converted' && ev.chant) chants++;
      }
    }
    const ms = (performance.now() - t0) / Math.max(1, m.tick);
    const row = {
      seed, winner: m.result.winner, end: m.result.winner === RESULT_NONE ? -1 : m.result.endTick, ms: +ms.toFixed(2),
      casts, chants, stats: m.tribes.map((t) => t.stats),
    };
    appendFileSync(out, JSON.stringify(row) + '\n');
  }
}, 7_200_000);
