// `npm run balance`: the AI-against-AI balance sweep (Normal, seeds 1-20, plus
// the quick seeds `npm test` plays), split over one process per core. It
// writes every seed's row to tools/balance/latest.jsonl and rewrites the
// recorded results the tests check (tests/sim/rivalry-recorded.json), then
// prints the table.
//
//   npm run balance                 the whole sweep
//   npm run balance -- 3,7,12       just these seeds (printed, nothing rewritten)
//   npm run balance -- --ffa        stage 13: the 4-AI free-for-all sweep (seeds 1-12, Normal,
//                                   slot k colour k; tools/balance/ffa.run.ts), rewriting
//                                   tests/sim/ffa-recorded.json (`--ffa 3,5`: just those, printed)
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SWEEP = Array.from({ length: 20 }, (_, k) => k + 1);
/**
 * The quick seeds for `npm test`: short matches, two of them (33, 43) with
 * the Spiritcaller bridging water (see BUILD_LOG stage 9). Re-picked at
 * stage 9b: seed 28 no longer bridges and 24/28 ran long once Kin fight back.
 * Re-picked at stage 10 (fog of war, healing, levelling by jumps, training
 * lines): 21/26/29 changed. 33, 34 and 43 are among the cheapest of seeds
 * 21-45 to play (match length times time a tick), 33 and 43 bridge, and 43
 * is a Bison win.
 * Re-picked at stage 11 (unit spacing): 33 no longer bridges and 34 now runs
 * 34 minutes. 37 and 41 are the cheapest of seeds 21-45 to play now (22-23
 * minutes), and 43 still has both Spiritcallers bridging water and is a Bison
 * win.
 * Re-picked at stage 11b (canoes, balloons, Wanderers drinking): the drinking
 * draws on the match RNG, so every match plays out differently from tick ~1
 * on; 37/41/43 now run 36-50 minutes. 34 and 31 are among the cheapest of
 * seeds 21-45 to play (17 and 28 minutes), 31 a Bison win, and 24 (31
 * minutes) starts with the homes on different landmasses and has the Heron
 * Spiritcaller bridging.
 * Re-picked at stage 12 (charging, the full spell book): 24 and 31 now run
 * 40 and 49 minutes. 23 and 34 are the cheapest of seeds 21-45 to play (17
 * and 18 minutes, Heron wins) and 21 is the cheapest Bison win (28 minutes).
 * Re-picked after the stage 12 balance step (charging plans, the new spell
 * rules, 2 tier-3 spells a wave on Normal): 21 and 23 now run 42 minutes
 * and past 60. 34, 44 and 43 are the cheapest of seeds 21-45 to play (19,
 * 32 and 26 minutes; 0.4-0.9 ms a tick), 34 a Heron win, 43 and 44 Bison
 * wins with Land Bridges cast.
 * Re-picked at stage 14a (training costs no wood, the land rule, outposts):
 * 43 and 44 now run 38 minutes. 34, 38 and 28 are the cheapest of seeds
 * 21-45 to play (22, 20 and 17 minutes; 0.5-1.3 ms a tick), 34 and 28
 * Heron wins, 38 a Bison win.
 */
export const QUICK = [34, 38, 28];

const ffa = process.argv[2] === '--ffa';
const args = process.argv.slice(ffa ? 3 : 2);
const only = args[0] ? args[0].split(',').map(Number) : null;
/** Stage 13: the 4-AI sweep's seeds. */
const FFA_SWEEP = Array.from({ length: 12 }, (_, k) => k + 1);
// (QUICK_TRY=21,22,...: extra seeds to play while choosing new quick seeds; they go into latest.jsonl only.)
const tryQuick = process.env.QUICK_TRY ? process.env.QUICK_TRY.split(',').map(Number) : [];
const seeds = only ?? (ffa ? FFA_SWEEP : [...new Set([...SWEEP, ...QUICK, ...tryQuick])]);
// (BALANCE_WORKERS=n: fewer worker processes, on a shared machine.)
const workers = Math.max(1, Math.min(seeds.length, Number(process.env.BALANCE_WORKERS) || availableParallelism()));
const dir = mkdtempSync(join(tmpdir(), 'spirit-balance-'));

// Deal the seeds out round robin.
const lots = Array.from({ length: workers }, () => []);
seeds.forEach((s, k) => lots[k % workers].push(s));

const t0 = Date.now();
await Promise.all(lots.map((lot, k) => new Promise((resolve, reject) => {
  const out = join(dir, `w${k}.jsonl`);
  const p = spawn('npx', ['vitest', 'run', '--config', 'tools/balance/balance.config.ts'], {
    cwd: root, stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32',
    env: { ...process.env, SEEDS: lot.join(','), OUT: out, FFA: ffa ? '1' : '0' },
  });
  p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`sweep worker ${k} failed (${code})`))));
})));

const rows = [];
for (let k = 0; k < workers; k++) {
  const f = join(dir, `w${k}.jsonl`);
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, 'utf8').split('\n')) if (line.trim()) rows.push(JSON.parse(line));
}
rows.sort((a, b) => a.seed - b.seed);

if (ffa) {
  const hm = (t) => (t < 0 ? '90:00+' : `${Math.floor(t / 600)}:${String(Math.floor((t % 600) / 10)).padStart(2, '0')}`);
  const COLOURS = ['Blue', 'Red', 'Yellow', 'Green'];
  for (const r of rows) {
    console.log(`seed ${String(r.seed).padStart(4)}  slot ${r.winner}  ${(COLOURS[r.colour] ?? 'none').padEnd(6)} ${hm(r.end).padStart(7)}  think ${r.think} step ${r.step} ms/tick`);
  }
  console.log(`${rows.length} seeds in ${Math.round((Date.now() - t0) / 1000)} s`);
  if (!only) {
    const recorded = {
      $comment: 'Written by `npm run balance -- --ffa` (tools/balance/balance.mjs): four AIs on Normal, slot k colour k. Do not edit by hand.',
      sweep: Object.fromEntries(rows.map((r) => [r.seed, { winner: r.winner, colour: r.colour, end: r.end }])),
    };
    writeFileSync(join(root, 'tests/sim/ffa-recorded.json'), JSON.stringify(recorded, null, 1) + '\n');
    writeFileSync(join(root, 'tools/balance/ffa-latest.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    console.log('wrote tests/sim/ffa-recorded.json and tools/balance/ffa-latest.jsonl');
  }
  process.exit(0);
}

const mmss = (t) => (t < 0 ? '60:00+' : `${Math.floor(t / 600)}:${String(Math.floor((t % 600) / 10)).padStart(2, '0')}`);
const name = (w) => (w === 0 ? 'Bison' : w === 1 ? 'Heron' : 'none');
for (const r of rows) console.log(`seed ${String(r.seed).padStart(4)}  ${name(r.winner).padEnd(6)} ${mmss(r.end).padStart(7)}  ${r.ms} ms/tick`);
console.log(`${rows.length} seeds in ${Math.round((Date.now() - t0) / 1000)} s`);

// (BALANCE_OUT=file: also write the rows there, e.g. to gather a sweep run in parts; `node tools/balance/report.mjs file` prints the tables.)
if (process.env.BALANCE_OUT) writeFileSync(process.env.BALANCE_OUT, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
if (!only) {
  writeFileSync(join(root, 'tools/balance/latest.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const pick = (list) => Object.fromEntries(rows.filter((r) => list.includes(r.seed)).map((r) => [r.seed, { winner: r.winner, end: r.end }]));
  const recorded = {
    $comment: 'Written by `npm run balance` (tools/balance/balance.mjs): AI against AI on Normal. Do not edit by hand.',
    sweep: pick(SWEEP),
    quick: pick(QUICK),
  };
  writeFileSync(join(root, 'tests/sim/rivalry-recorded.json'), JSON.stringify(recorded, null, 1) + '\n');
  console.log('wrote tests/sim/rivalry-recorded.json and tools/balance/latest.jsonl');
}
