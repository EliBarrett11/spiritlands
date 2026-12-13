// Stage 13: one worker of the 4-AI free-for-all sweep (Normal, up to 90
// minutes): `npm run balance -- --ffa` (balance.mjs) sets FFA=1, SEEDS and
// OUT. One JSON line per seed: winner slot and colour, end tick, the tick
// each tribe fell, waves per AI, and the time a tick (think and step).
import { it } from 'vitest';
import { appendFileSync } from 'node:fs';
import { ffaMatch } from '../../tests/sim/ffa';

it.runIf(process.env.FFA === '1')('4-AI sweep', () => {
  const seeds = (process.env.SEEDS ?? '1').split(',').map(Number);
  for (const seed of seeds) {
    const r = ffaMatch(seed);
    appendFileSync(process.env.OUT ?? 'ffa.jsonl', JSON.stringify({
      seed, winner: r.winner, colour: r.colour, end: r.end, defeated: r.defeated, waves: r.ais.map((a) => a.waves),
      canoeWaves: r.ais.map((a) => a.canoeWaves), think: +(r.thinkMs / r.ticks).toFixed(3), step: +(r.stepMs / r.ticks).toFixed(3),
      worstThink: +r.worstThink.toFixed(1), worstStep: +r.worstStep.toFixed(1),
    }) + '\n');
  }
}, 7_200_000);
