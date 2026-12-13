// Prints the balance tables from sweep rows (JSON lines, as `npm run balance`
// writes them): wins and match lengths, spells charged and cast per side, and
// (stage 12) when each tribe's earnings first covered the great spells.
//
//   node tools/balance/report.mjs [file ...]     default tools/balance/latest.jsonl
//
// Several files are merged (a later row for a seed replaces an earlier one).
import { readFileSync } from 'node:fs';

const NAMES = [
  '', 'Spirit Bolt', 'Call of Kin', 'Stinging Swarm', 'Mist Veil', 'Spirit Ward', 'Land Bridge', 'Sky Spear', 'Trance Song',
  'Whirlwind', 'Sinking Mire', 'Level Ground', 'Earthshake', "Sea's Hunger", 'Ember Rain', 'Night Raptor', 'Fire Mountain',
];
const files = process.argv.length > 2 ? process.argv.slice(2) : ['tools/balance/latest.jsonl'];
const bySeed = new Map();
for (const f of files) {
  for (const line of readFileSync(f, 'utf8').split('\n')) if (line.trim()) { const r = JSON.parse(line); bySeed.set(r.seed, r); }
}
const rows = [...bySeed.values()].sort((a, b) => a.seed - b.seed);
const sweep = rows.filter((r) => r.seed >= 1 && r.seed <= 20);
const mmss = (t) => (t < 0 ? '60:00+' : `${Math.floor(t / 600)}:${String(Math.floor((t % 600) / 10)).padStart(2, '0')}`);
const name = (w) => (w === 0 ? 'Bison' : w === 1 ? 'Heron' : 'none');

console.log('| Seed | Winner | Length | Bison casts | Heron casts | Canoe waves |');
console.log('| --- | --- | --- | --- | --- | --- |');
for (const r of rows) {
  const n = (t) => r.casts[t].reduce((a, b) => a + b, 0);
  console.log(`| ${r.seed} | ${name(r.winner)} | ${mmss(r.end)} | ${n(0)} | ${n(1)} | ${(r.canoeWaves ?? []).join(' / ')} |`);
}
const wins = [0, 1].map((t) => sweep.filter((r) => r.winner === t).length);
const ended = sweep.filter((r) => r.winner >= 0 && r.end <= 36000);
const lengths = ended.map((r) => r.end);
console.log(`\nSeeds 1-20 (${sweep.length} played): Bison ${wins[0]}, Heron ${wins[1]}; ${ended.length} ended within 60 minutes;`
  + ` longest ${mmss(Math.max(...lengths, 0))}, average ${mmss(Math.round(lengths.reduce((a, b) => a + b, 0) / Math.max(1, lengths.length)))}`);

if (sweep[0]?.charged) {
  console.log('\nSpells over seeds 1-20 (charges gained / cast), per side:\n');
  console.log('| # | Spell | Bison charged | Bison cast | Heron charged | Heron cast | Seeds cast in |');
  console.log('| --- | --- | --- | --- | --- | --- | --- |');
  for (let sp = 1; sp < NAMES.length; sp++) {
    const sum = (key, t) => sweep.reduce((a, r) => a + (r[key]?.[t]?.[sp] ?? 0), 0);
    const seeds = sweep.filter((r) => r.casts[0][sp] + r.casts[1][sp] > 0).length;
    console.log(`| ${sp} | ${NAMES[sp]} | ${sum('charged', 0)} | ${sum('casts', 0)} | ${sum('charged', 1)} | ${sum('casts', 1)} | ${seeds} |`);
  }
}
if (sweep[0]?.covers) {
  console.log('\nWhen a tribe\'s earnings (everything from tick 0 into one spell) first covered each great spell, seeds 1-20:\n');
  for (const sp of [12, 13, 14, 15, 16]) {
    const ts = sweep.flatMap((r) => r.covers.map((c) => c[sp])).filter((t) => t >= 0).sort((a, b) => a - b);
    if (ts.length === 0) { console.log(`- ${NAMES[sp]}: never`); continue; }
    console.log(`- ${NAMES[sp]}: earliest ${mmss(ts[0])}, median ${mmss(ts[Math.floor(ts.length / 2)])} (${ts.length} tribes)`);
  }
  const at10 = sweep.flatMap((r) => r.earnedAt10).sort((a, b) => a - b);
  console.log(`- Mana earned by 10:00: lowest ${at10[0]}, median ${at10[Math.floor(at10.length / 2)]}, highest ${at10[at10.length - 1]}`);
}
