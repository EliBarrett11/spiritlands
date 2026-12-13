// Stage 13: desync reports (prompt Part 7) and comparing two of them.
//
// A report holds what it takes to rebuild the match anywhere: the build id,
// the start message, every turn's commands up to the desync, this client's
// checksums and section hashes every SUM_EVERY ticks, the relay's `desync`
// sums, and two state dumps:
// - `dump`: the state at the desync tick, re-simulated from the start and
//   the turns when the report is made (the desync is only seen some ticks
//   later, and the sim is deterministic, so this is the state this client
//   had then, unless something outside the turns changed it);
// - `liveDump`: the client's own state as it is when the report is made.
// The re-simulation's checksums are compared with the ones recorded live;
// `resim.firstMismatch` >= 0 means the live state was changed by something
// outside the turns (client code writing into the sim, or memory gone bad).
//
// No DOM: saveReport() returns the JSON text; the UI makes the download.
// tools/replay.ts replays a report and compares two.

import { step, checksumSections, combineSections, dumpState, type MatchOptions, type MatchState } from '../sim/state';
import type { Command } from '../sim/commands';
import { BUILD_ID } from './build';
import { SECTION_NAMES, SUM_EVERY, type StartInfo, type SumReport } from './protocol';
import { differingSections, matchFromStart, type LockstepClient, type SumRecord } from './lockstep';

export const REPORT_FORMAT = 'spiritlands-desync-report';
export const REPORT_VERSION = 1;

export interface DesyncReport {
  format: typeof REPORT_FORMAT;
  version: number;
  build: string;
  start: StartInfo;
  /** Test-only match options the clients were built with ({} in the game). */
  matchOptions: Partial<MatchOptions>;
  /** The reporting client's tribe (-1 a spectator) and its section names. */
  tribe: number;
  sectionNames: string[];
  /** The relay's `desync` (null for a report made without one). */
  desync: { tick: number; sums: SumReport[] } | null;
  /** The sections the relay's sums disagree on. */
  desyncSections: string[];
  /** Turns 0 .. turnCount-1 are in the report; `turns` lists the non-empty ones as [tick, commands]. */
  turnCount: number;
  turns: [number, Command[]][];
  /** [tick, checksum, sections] every SUM_EVERY ticks, as this client worked them out live. */
  sums: [number, number, number[]][];
  /** The state at dumpTick (the desync tick, or as far as the turns reach), re-simulated from the turns. */
  dumpTick: number;
  dump: Record<string, unknown>;
  /** The client's own state when the report was made. */
  liveTick: number;
  liveDump: Record<string, unknown>;
  /** The re-simulation's checksums against the live ones: the first tick they differ (-1: they agree). */
  resim: { firstMismatch: number; checked: number };
}

/** What a report is made from (a LockstepClient has it all). */
export interface ReportSource {
  start: StartInfo;
  matchOptions?: Partial<MatchOptions>;
  tribe: number;
  turns: readonly (Command[] | undefined)[];
  /** Turns 0 .. received-1 are all there. */
  received: number;
  sums: readonly SumRecord[];
  desync: { tick: number; sums: SumReport[] } | null;
  live: MatchState;
  build?: string;
}

export function reportSource(c: LockstepClient): ReportSource {
  return {
    start: c.start,
    matchOptions: c.matchOptions,
    tribe: c.myTribe,
    turns: c.turns,
    received: c.received,
    sums: c.sums,
    desync: c.desync,
    live: c.match,
  };
}

/**
 * Makes a report in slices (re-simulating to the desync tick takes about as
 * long as the match did, a second or so per 1,000 ticks of a big match):
 * call work(ticks) until it returns true, showing `progress`.
 */
export class ReportBuilder {
  readonly src: ReportSource;
  /** The tick the dump is taken at. */
  readonly target: number;
  private m: MatchState | null = null;
  private live: Map<number, SumRecord>;
  private firstMismatch = -1;
  private checked = 0;
  private report: DesyncReport | null = null;

  constructor(src: ReportSource) {
    this.src = src;
    const want = src.desync ? src.desync.tick : src.live.tick;
    this.target = Math.max(0, Math.min(want, src.received, src.live.tick));
    this.live = new Map(src.sums.map((s) => [s.tick, s]));
  }

  get progress(): number {
    if (this.report) return 1;
    if (!this.m || this.target === 0) return 0;
    return this.m.tick / this.target;
  }

  /** Re-simulates up to `maxTicks` more ticks; true once the report is ready. */
  work(maxTicks: number): boolean {
    if (this.report) return true;
    if (!this.m) this.m = matchFromStart(this.src.start, this.src.matchOptions ?? {});
    const m = this.m;
    let n = 0;
    while (m.tick < this.target && n < maxTicks) {
      step(m, this.src.turns[m.tick] ?? []);
      n++;
      if (m.tick % SUM_EVERY === 0) {
        const rec = this.live.get(m.tick);
        if (rec) {
          this.checked++;
          if (this.firstMismatch < 0 && rec.sum !== combineSections(checksumSections(m))) this.firstMismatch = m.tick;
        }
      }
    }
    if (m.tick < this.target) return false;
    this.report = this.finish(m);
    return true;
  }

  result(): DesyncReport {
    while (!this.work(10_000)) {
      // all at once
    }
    return this.report!;
  }

  private finish(m: MatchState): DesyncReport {
    const s = this.src;
    const turnCount = Math.min(s.received, Math.max(this.target, s.live.tick));
    const turns: [number, Command[]][] = [];
    for (let t = 0; t < turnCount; t++) {
      const cmds = s.turns[t];
      if (cmds && cmds.length > 0) turns.push([t, cmds]);
    }
    return {
      format: REPORT_FORMAT,
      version: REPORT_VERSION,
      build: s.build ?? BUILD_ID,
      start: s.start,
      matchOptions: s.matchOptions ?? {},
      tribe: s.tribe,
      sectionNames: [...SECTION_NAMES],
      desync: s.desync,
      desyncSections: s.desync ? differingSections(s.desync.sums) : [],
      turnCount,
      turns,
      sums: s.sums.map((r) => [r.tick, r.sum, [...r.sections]]),
      dumpTick: m.tick,
      dump: dumpState(m),
      liveTick: s.live.tick,
      liveDump: dumpState(s.live),
      resim: { firstMismatch: this.firstMismatch, checked: this.checked },
    };
  }
}

/** The report as one object (blocking: see ReportBuilder for slices). */
export function makeReport(src: ReportSource | LockstepClient): DesyncReport {
  const s = 'live' in src ? src : reportSource(src);
  return new ReportBuilder(s).result();
}

/** The report as JSON text, for the UI's "Save report" download. */
export function saveReport(src: ReportSource | LockstepClient): string {
  return JSON.stringify(makeReport(src));
}

export function parseReport(text: string): DesyncReport {
  const r = JSON.parse(text) as DesyncReport;
  if (r.format !== REPORT_FORMAT) throw new Error('not a Spiritlands desync report');
  if (r.version !== REPORT_VERSION) throw new Error(`report version ${r.version}, this tool reads ${REPORT_VERSION}`);
  return r;
}

/** The report's turns as a dense list (ticks 0 .. turnCount-1). */
export function turnList(r: DesyncReport): Command[][] {
  const out: Command[][] = Array.from({ length: r.turnCount }, () => []);
  for (const [t, cmds] of r.turns) if (t < r.turnCount) out[t] = cmds;
  return out;
}

// --- replaying and comparing

export interface ReplayCheck {
  /** Ticks replayed. */
  ticks: number;
  /** Checksums compared with the report's. */
  checked: number;
  /** The first tick whose checksum differs from the report's (-1 none), with the sections. */
  firstMismatch: number;
  sections: string[];
  /** The replayed match at the end. */
  match: MatchState;
}

/** Rebuilds the match from a report and replays every turn, checking the report's checksums. */
export function replayReport(r: DesyncReport, upto: number = r.turnCount): ReplayCheck {
  const m = matchFromStart(r.start, r.matchOptions);
  const turns = turnList(r);
  const want = new Map(r.sums.map(([t, sum, sections]) => [t, { sum, sections }]));
  let checked = 0, firstMismatch = -1;
  let sections: string[] = [];
  const end = Math.min(upto, turns.length);
  while (m.tick < end) {
    step(m, turns[m.tick]!);
    if (m.tick % SUM_EVERY !== 0) continue;
    const w = want.get(m.tick);
    if (!w) continue;
    checked++;
    if (firstMismatch >= 0) continue;
    const mine = checksumSections(m);
    if (combineSections(mine) !== w.sum) {
      firstMismatch = m.tick;
      sections = SECTION_NAMES.filter((_n, k) => mine[k] !== w.sections[k]);
    }
  }
  return { ticks: m.tick, checked, firstMismatch, sections, match: m };
}

export interface ReportComparison {
  /** The first tick both reports have a checksum for and they differ (-1 none). */
  firstTick: number;
  sections: string[];
  /** Readable lines: what differs between the dumps (first 20 entities, then other fields). */
  dumpDiff: string[];
  /** Which dumps were compared ('dump' at dumpTick, 'live' at liveTick, or none at a common tick). */
  dumpsCompared: 'dump' | 'live' | 'none';
  dumpTick: number;
  /**
   * When the dumps show nothing: each report's live state against a replay of
   * its own turns to the same tick (liveDiff), which shows what changed in a
   * client outside the turns. Empty lists when not worked out or the same.
   */
  liveDiffs: [string[], string[]];
}

/** Compares two reports of one match: first differing tick, sections, and the dumps. */
export function compareReports(a: DesyncReport, b: DesyncReport, maxEntities = 20): ReportComparison {
  const bs = new Map(b.sums.map(([t, sum, sections]) => [t, { sum, sections }]));
  let firstTick = -1;
  let sections: string[] = [];
  for (const [t, sum, sec] of [...a.sums].sort((x, y) => x[0] - y[0])) {
    const o = bs.get(t);
    if (!o) continue;
    if (o.sum !== sum || o.sections.some((v, k) => v !== sec[k])) {
      firstTick = t;
      sections = SECTION_NAMES.filter((_n, k) => o.sections[k] !== sec[k]);
      break;
    }
  }
  let dumpsCompared: ReportComparison['dumpsCompared'] = 'none';
  let dumpDiff: string[] = [];
  let dumpTick = -1;
  // Prefer the dumps at the desync tick; if they agree (a re-simulation can't
  // reproduce a change made outside the turns) and the live dumps share a tick, those.
  if (a.dumpTick === b.dumpTick) {
    dumpsCompared = 'dump';
    dumpTick = a.dumpTick;
    dumpDiff = diffDumps(a.dump, b.dump, maxEntities);
  }
  if (dumpDiff.length === 0 && a.liveTick === b.liveTick) {
    const live = diffDumps(a.liveDump, b.liveDump, maxEntities);
    if (live.length > 0 || dumpsCompared === 'none') {
      dumpsCompared = 'live';
      dumpTick = a.liveTick;
      dumpDiff = live;
    }
  }
  let liveDiffs: [string[], string[]] = [[], []];
  if (dumpDiff.length === 0 && firstTick >= 0) liveDiffs = [liveDiff(a, maxEntities), liveDiff(b, maxEntities)];
  return { firstTick, sections, dumpDiff, dumpsCompared, dumpTick, liveDiffs };
}

/**
 * The report's live state against a replay of its turns to the same tick:
 * what the client had that the turns don't explain (first: replayed, second:
 * live). Empty when they agree.
 */
export function liveDiff(r: DesyncReport, maxEntities = 20): string[] {
  if (r.turnCount < r.liveTick) return [`the report has turns to tick ${r.turnCount} only, its live state is at ${r.liveTick}`];
  const res = replayReport(r, r.liveTick);
  return diffDumps(dumpState(res.match), r.liveDump, maxEntities);
}

const SKIP_TOP = new Set(['entities', 'checksum', 'sections']);

/** Readable differences between two dumpState() objects: the first `maxEntities` entities, then up to 40 other fields. */
export function diffDumps(a: Record<string, unknown>, b: Record<string, unknown>, maxEntities = 20): string[] {
  const out: string[] = [];
  const ea = entityMap(a.entities), eb = entityMap(b.entities);
  const ids = [...new Set([...ea.keys(), ...eb.keys()])].sort((x, y) => x - y);
  let shown = 0, more = 0;
  for (const id of ids) {
    const x = ea.get(id), y = eb.get(id);
    let lines: string[];
    if (!x) lines = [`entity ${id}: only in the second (${describe(y)})`];
    else if (!y) lines = [`entity ${id}: only in the first (${describe(x)})`];
    else {
      const fields: string[] = [];
      diffValues(x, y, '', fields, 12);
      if (fields.length === 0) continue;
      lines = [`entity ${id} (${describe(x)}): ${fields.join('; ')}`];
    }
    if (shown < maxEntities) {
      out.push(...lines);
      shown++;
    } else more++;
  }
  if (more > 0) out.push(`... and ${more} more entities differ`);
  const rest: string[] = [];
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !SKIP_TOP.has(k));
  for (const k of keys) diffValues(a[k], b[k], k, rest, 40);
  out.push(...rest.slice(0, 40));
  if (rest.length > 40) out.push(`... and more fields differ`);
  return out;
}

function entityMap(v: unknown): Map<number, Record<string, unknown>> {
  const m = new Map<number, Record<string, unknown>>();
  if (!Array.isArray(v)) return m;
  for (const e of v) if (e && typeof e === 'object' && typeof (e as { id?: unknown }).id === 'number') m.set((e as { id: number }).id, e as Record<string, unknown>);
  return m;
}

function describe(e: Record<string, unknown> | undefined): string {
  if (!e) return '?';
  const parts = [`kind ${String(e.kind)}`];
  if (e.tribe !== undefined) parts.push(`tribe ${String(e.tribe)}`);
  if (e.role !== undefined) parts.push(`role ${String(e.role)}`);
  return parts.join(', ');
}

function show(v: unknown): string {
  const s = JSON.stringify(v);
  if (s === undefined) return 'undefined';
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
}

/** Appends "path: a -> b" for each leaf that differs, up to `max` lines. */
function diffValues(a: unknown, b: unknown, path: string, out: string[], max: number): void {
  if (out.length >= max) return;
  if (a === b) return;
  const bothObjects = a !== null && b !== null && typeof a === 'object' && typeof b === 'object';
  if (!bothObjects || Array.isArray(a) !== Array.isArray(b)) {
    out.push(`${path || '.'}: ${show(a)} -> ${show(b)}`);
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      out.push(`${path}: length ${a.length} -> ${b.length}`);
    }
    const n = Math.min(a.length, b.length);
    for (let k = 0; k < n && out.length < max; k++) diffValues(a[k], b[k], `${path}[${k}]`, out, max);
    return;
  }
  const ao = a as Record<string, unknown>, bo = b as Record<string, unknown>;
  for (const k of new Set([...Object.keys(ao), ...Object.keys(bo)])) {
    if (out.length >= max) return;
    diffValues(ao[k], bo[k], path ? `${path}.${k}` : k, out, max);
  }
}
