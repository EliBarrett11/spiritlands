// AI against AI on Normal, one sim per seed, up to 60 minutes. Prints one JSON
// line per seed (winner, end tick, per-tribe stats) for the build log tables.
import { it } from 'vitest';
import { createMatch, step } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { RESULT_NONE } from '../../src/sim/outcome';
import { DIFF_NORMAL } from '../../src/sim/difficulty';
import { RivalAI } from '../../src/ai/rival';
import { appendFileSync } from 'node:fs';

const range = (process.env.SEEDS ?? '1-20').split('-').map(Number);
const seeds: number[] = [];
for (let s = range[0]!; s <= (range[1] ?? range[0]!); s++) seeds.push(s);
const out = process.env.OUT ?? 'balance.jsonl';
const MAX = 36_000;

it('sweep', () => {
  for (const seed of seeds) {
    const m = createMatch(seed, { rival: true, difficulty: DIFF_NORMAL });
    const q = new CommandQueue();
    const ais = [new RivalAI(0, { difficulty: DIFF_NORMAL }), new RivalAI(1, { difficulty: DIFF_NORMAL })];
    const t0 = performance.now();
    while (m.result.winner === RESULT_NONE && m.tick < MAX) {
      for (const ai of ais) for (const c of ai.think(m)) q.push(c as Command);
      step(m, q.take(m.tick));
    }
    const ms = (performance.now() - t0) / Math.max(1, m.tick);
    const row = { seed, winner: m.result.winner, end: m.result.winner === RESULT_NONE ? -1 : m.result.endTick, ms: +ms.toFixed(2),
      stats: m.tribes.map((t) => t.stats) };
    appendFileSync(out, JSON.stringify(row) + '\n');
    console.log(JSON.stringify(row));
  }
});
