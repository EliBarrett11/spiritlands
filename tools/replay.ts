// Stage 13: `npm run replay -- report.json [other.json]` (prompt Part 7).
//
// One report: rebuilds the match from its start message, replays every turn
// and checks its own checksums against the report's (the first mismatch, if
// any, means the reporting client's state was changed outside the turns, or
// that this machine runs the sim differently).
// Two reports (of one match, from two clients): also the first tick their
// checksums differ, the sections that differ, and a readable diff of their
// state dumps (the first 20 differing entities and their fields).

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { compareReports, liveDiff, parseReport, replayReport, type DesyncReport, type ReportComparison } from '../src/net/report';
import { BUILD_ID } from '../src/net/build';

export { compareReports };

/** This checkout's build id (the git commit, as vite.config.ts gives the game). */
function toolBuild(): string {
  if (BUILD_ID !== 'dev') return BUILD_ID;
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'dev';
  } catch {
    return 'dev';
  }
}

function load(path: string): DesyncReport {
  return parseReport(readFileSync(path, 'utf8'));
}

function tribeName(r: DesyncReport): string {
  if (r.tribe < 0) return 'a spectator';
  const t = r.start.tribes[r.tribe];
  return t ? `tribe ${r.tribe} (${t.name || 'player'}, slot ${t.slot})` : `tribe ${r.tribe}`;
}

function summary(path: string, r: DesyncReport): string[] {
  const out = [
    `${path}: build ${r.build}, seed ${r.start.seed}, ${r.start.tribes.length} tribes, speed ${r.start.speed}x${r.start.reveal ? ', revealed' : ''}, from ${tribeName(r)}`,
    `  ${r.turnCount} turns (${r.turns.length} with commands), ${r.sums.length} checksums, dump at tick ${r.dumpTick}, live state at tick ${r.liveTick}`,
  ];
  if (r.desync) {
    out.push(`  the relay saw the desync at tick ${r.desync.tick}, in: ${r.desyncSections.join(', ') || '?'}`);
    for (const s of r.desync.sums) out.push(`    tribe ${s.tribe}: ${s.sum} [${s.sections.join(', ')}]`);
  }
  if (r.resim.firstMismatch >= 0) {
    out.push(`  when the report was made, re-simulating disagreed with the live checksums at tick ${r.resim.firstMismatch}: the live state was changed outside the turns`);
  }
  return out;
}

export function checkOne(r: DesyncReport): string[] {
  const t0 = performance.now();
  const res = replayReport(r);
  const ms = performance.now() - t0;
  const out = [`  replayed ${res.ticks} ticks in ${(ms / 1000).toFixed(1)} s, ${res.checked} checksums compared`];
  if (res.firstMismatch < 0) out.push('  every checksum matches the report');
  else {
    out.push(`  FIRST MISMATCH at tick ${res.firstMismatch}, in: ${res.sections.join(', ')} (this report's client went its own way there)`);
    const diff = liveDiff(r);
    if (diff.length > 0) {
      out.push(`  its live state (tick ${r.liveTick}) against a replay of its turns (replayed, then live):`);
      for (const line of diff) out.push(`    ${line}`);
    }
  }
  const build = toolBuild();
  if (r.build !== build) out.push(`  note: the report is from build ${r.build}; this checkout is ${build}, so a mismatch may only be the build`);
  return out;
}

export function formatComparison(c: ReportComparison): string[] {
  const out: string[] = [];
  if (c.firstTick < 0) out.push('The two reports agree on every tick both have a checksum for.');
  else out.push(`First differing tick: ${c.firstTick}, sections: ${c.sections.join(', ')}`);
  if (c.dumpsCompared === 'none') out.push('No state dumps at a common tick to compare.');
  else if (c.dumpDiff.length === 0) out.push(`The state dumps (${c.dumpsCompared}, tick ${c.dumpTick}) are the same.`);
  else {
    out.push(`State dump differences (${c.dumpsCompared === 'dump' ? 're-simulated' : 'live'} state, tick ${c.dumpTick}), first then second:`);
    for (const line of c.dumpDiff) out.push(`  ${line}`);
  }
  c.liveDiffs.forEach((lines, k) => {
    if (lines.length === 0) return;
    out.push(`The ${k === 0 ? 'first' : 'second'} report's live state differs from a replay of its turns (replayed, then live):`);
    for (const line of lines) out.push(`  ${line}`);
  });
  return out;
}

function main(argv: string[]): number {
  const paths = argv.filter((a) => !a.startsWith('-'));
  if (paths.length < 1 || paths.length > 2) {
    console.log('usage: npm run replay -- report.json [other.json]');
    return 2;
  }
  const reports = paths.map(load);
  let bad = false;
  reports.forEach((r, k) => {
    for (const line of summary(paths[k]!, r)) console.log(line);
    const lines = checkOne(r);
    for (const line of lines) console.log(line);
    if (lines.some((l) => l.includes('FIRST MISMATCH'))) bad = true;
  });
  if (reports.length === 2) {
    const [a, b] = reports as [DesyncReport, DesyncReport];
    if (a.start.seed !== b.start.seed || JSON.stringify(a.start.tribes) !== JSON.stringify(b.start.tribes)) {
      console.log('Warning: the two reports are from different matches.');
    }
    console.log('');
    for (const line of formatComparison(compareReports(a, b))) console.log(line);
  }
  return bad ? 1 : 0;
}

const invoked = process.argv[1] ?? '';
if (/replay\.ts$/.test(invoked)) process.exitCode = main(process.argv.slice(2));
