// Stage 13: a desync is caught (prompt Part 9): a client that changes one
// Kin's health at tick 500 is reported at tick 500 with 'entities' named; the
// two clients' reports go through the replay tool's comparison, which finds
// tick 500 and the Kin.

import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FakeNet, startMatch } from './harness';
import { scripted } from './script';
import { compareReports, liveDiff, parseReport, replayReport, saveReport } from '../../src/net/report';
import { compareReports as toolCompare, formatComparison } from '../../tools/replay';
import { KIND_KIN, ROLE_KIN } from '../../src/sim/entities';
import type { MatchState } from '../../src/sim/state';

describe('desync detection', () => {
  it("a client that changes a Kin's hp at tick 500 is caught at tick 500, in entities, and the reports find it", () => {
    let victim = -1;
    const corrupt = (m: MatchState) => {
      if (m.tick !== 500) return;
      const k = m.entities.list.find((e) => e.kind === KIND_KIN && e.tribe === 1 && e.role === ROLE_KIN && !e.dead);
      if (k && k.kind === KIND_KIN) {
        victim = k.id;
        k.hp -= 7;
      }
    };
    const net = new FakeNet({
      seed: 3,
      clientOptions: (p, o) => (p.name === 'Bo' ? { ...o, onStep: (m) => { o.onStep?.(m); corrupt(m); } } : o),
    });
    const a = net.addPlayer({ name: 'Ada', base: 30, jitter: 30, onStep: scripted(23, 0) });
    const b = net.addPlayer({ name: 'Bo', base: 50, jitter: 50, onStep: scripted(29, 5) });
    startMatch(net, [a, b], '777', []);
    const ticksAtDesync: number[] = [];
    const seen = net.runUntil(() => {
      for (const p of [a, b]) if (p.lc!.desync && ticksAtDesync.length < 2 && !ticksAtDesync.includes(p.lc!.tick)) ticksAtDesync.push(p.lc!.tick);
      return a.lc!.desync !== null && b.lc!.desync !== null;
    }, 120_000);
    expect(seen).toBe(true);
    expect(victim).toBeGreaterThan(0);
    for (const p of [a, b]) {
      expect(p.lc!.desync!.tick).toBe(500);
      expect(p.lc!.desyncSections()).toContain('entities');
      // the match stops: neither client got far past the bad tick
      expect(p.lc!.tick).toBeLessThan(530);
    }
    expect(net.room.desyncReport()!.tick).toBe(500);
    // stopped for good
    const t = [a.lc!.tick, b.lc!.tick];
    net.runUntil(() => false, 3_000);
    expect([a.lc!.tick, b.lc!.tick]).toEqual(t);

    // The reports
    const ta = saveReport(a.lc!), tb = saveReport(b.lc!);
    // NET_REPORT_DIR=dir keeps the two reports, for trying `npm run replay -- a.json b.json`
    if (process.env.NET_REPORT_DIR) {
      writeFileSync(`${process.env.NET_REPORT_DIR}/desync-ada.json`, ta);
      writeFileSync(`${process.env.NET_REPORT_DIR}/desync-bo.json`, tb);
    }
    const ra = parseReport(ta);
    const rb = parseReport(tb);
    expect(ra.dumpTick).toBe(500);
    expect(rb.dumpTick).toBe(500);
    expect(ra.desync!.tick).toBe(500);
    expect(ra.desyncSections).toContain('entities');
    expect(ra.resim.firstMismatch).toBe(-1); // Ada's live state is what her turns give
    expect(rb.resim.firstMismatch).toBe(500); // Bo's isn't, from tick 500
    // The replay tool: each report replayed against its own checksums
    expect(replayReport(ra).firstMismatch).toBe(-1);
    const rbCheck = replayReport(rb);
    expect(rbCheck.firstMismatch).toBe(500);
    expect(rbCheck.sections).toContain('entities');
    // and the two compared
    const cmp = toolCompare(ra, rb);
    expect(cmp).toEqual(compareReports(ra, rb));
    expect(cmp.firstTick).toBe(500);
    expect(cmp.sections).toContain('entities');
    // (the re-simulated dumps agree: the change was outside the turns; Bo's live state shows it)
    expect(cmp.liveDiffs[0]).toEqual([]);
    expect(cmp.liveDiffs[1].join('\n')).toMatch(new RegExp(`entity ${victim} .*hp`));
    expect(liveDiff(rb).length).toBeGreaterThan(0);
    const text = formatComparison(cmp).join('\n');
    expect(text).toContain('First differing tick: 500');
    console.log(`desync: seen by the clients at ticks ${ticksAtDesync.join('/')}; report sizes ${JSON.stringify(ra).length}/${JSON.stringify(rb).length} chars\n${text}`);
  }, 60_000);
});
