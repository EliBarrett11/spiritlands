// Stage 13: a whole online match to the end (prompt Part 9, test:full only):
// 2 human clients (played by RivalAI through sendCommand, as a person
// clicking would, both Normal; seed 2 ends offline at tick 15,323. With a
// third AI tribe, or Hard against Easy, today's RivalAIs stalemated past 90
// minutes on the seeds tried, offline too: see docs/notes/stage-13-net.md). The host's
// connection breaks at tick 2,000: the other player becomes host at once;
// 30 s later the dropped tribe goes to the AI, run by the new host; at tick 2,600 the dropped player refreshes the page and
// rejoins: a fresh client replays the log, says caughtUp and takes its tribe
// back. Every checksum of every client agrees, to the end.

import { describe, expect, it } from 'vitest';
import { FakeNet, startMatch, type NetPlayer } from '../net/harness';
import { RivalAI } from '../../src/ai/rival';
import { DIFF_NORMAL } from '../../src/sim/difficulty';
import type { LockstepClient } from '../../src/net/lockstep';
import type { MatchState } from '../../src/sim/state';

const MAX_TICKS = 54_000; // 90 minutes

describe('online match with a drop and a rejoin', () => {
  it('plays to the end; the host drops at 2,000 and rejoins at 2,600; all checksums agree', () => {
    const t0 = performance.now();
    const drivers = new WeakMap<LockstepClient, RivalAI>();
    const drive = (p: NetPlayer, m: MatchState) => {
      const lc = p.lc;
      if (!lc || lc.replaying || lc.myTribe < 0) return;
      let ai = drivers.get(lc);
      if (!ai) {
        ai = new RivalAI(lc.myTribe, { difficulty: DIFF_NORMAL });
        drivers.set(lc, ai);
      }
      const out = ai.think(m);
      if (lc.canCommand) for (const c of out) lc.sendCommand(c);
    };
    const net = new FakeNet({ seed: 11 });
    const ada = net.addPlayer({ name: 'Ada', base: 30, jitter: 40, onStep: drive });
    const bo = net.addPlayer({ name: 'Bo', base: 50, jitter: 60, onStep: drive });
    startMatch(net, [ada, bo], '2', []);
    expect(ada.lc!.isHost).toBe(true);

    // to tick 2,000, then Ada's connection breaks
    net.runUntil(() => ada.lc!.tick >= 2_000, 400_000);
    const adaOld = ada.lc!;
    net.drop(ada);
    net.runUntil(() => bo.lc!.isHost, 5_000);
    expect(bo.lc!.isHost).toBe(true);
    expect(bo.lc!.status[0]).toBe('dropped');
    // after 30 s the AI takes Ada's tribe (Bo, the host, runs it)
    net.runUntil(() => bo.lc!.status[0] === 'ai', 40_000);
    expect(bo.lc!.status[0]).toBe('ai');
    const aiFrom = bo.lc!.tick;
    // tick 2,600: Ada refreshes the page and rejoins with her token
    net.runUntil(() => bo.lc!.tick >= 2_600, 100_000);
    const aiCmdsForAda = countCmds(bo.lc!, 0, aiFrom, bo.lc!.tick);
    net.rejoin(ada);
    net.runUntil(() => ada.lc !== null && ada.lc !== adaOld && ada.lc.received > 0, 5_000);
    const adaNew = ada.lc!;
    expect(adaNew).not.toBe(adaOld);
    const rejoinAt = net.now;
    net.runUntil(() => !adaNew.replaying && adaNew.tick > 2_600 && adaNew.status[0] === 'playing' && bo.lc!.status[0] === 'playing', 120_000);
    const rejoinMs = net.now - rejoinAt;
    expect(adaNew.status[0]).toBe('playing');
    expect(bo.lc!.status[0]).toBe('playing');
    expect(bo.lc!.isHost).toBe(true);
    const backAt = bo.lc!.tick;

    // to the end
    const ended = net.runUntil(() => [ada, bo].every((p) => p.lc!.ended) && net.room.view().phase === 'ended', MAX_TICKS * 100);
    if (!ended) {
      console.log(`not ended: ticks ${ada.lc!.tick}/${bo.lc!.tick} received ${ada.lc!.received}/${bo.lc!.received} phase ${net.room.view().phase} ` +
        `results ${JSON.stringify(ada.lc!.match.result)} ${JSON.stringify(bo.lc!.match.result)} status ${bo.lc!.status} defeated ${bo.lc!.match.tribes.map((t) => t.defeated)} ` +
        `desync ${JSON.stringify(net.room.desyncReport())} ada replaying ${ada.lc!.replaying} paused ${JSON.stringify(bo.lc!.paused)}`);
    }
    expect(ended).toBe(true);
    const end = bo.lc!.match.result;
    expect(adaNew.match.result).toEqual(end);
    for (const p of [ada, bo]) expect(p.lc!.desync).toBeNull();
    expect(net.room.desyncReport()).toBeNull();
    const mismatches = net.checksumMismatches();
    // the old Ada client's sums (to tick 2,000) agree too
    for (const s of adaOld.sums) {
      const ref = bo.lc!.sums.find((x) => x.tick === s.tick);
      if (ref && ref.sum !== s.sum) mismatches.push(`old Ada tick ${s.tick}`);
    }
    expect(mismatches).toEqual([]);
    expect(aiCmdsForAda).toBeGreaterThan(0);
    // Ada commands her tribe again after the rejoin
    expect(countCmds(bo.lc!, 0, backAt, bo.lc!.tick)).toBeGreaterThan(0);
    const ms = performance.now() - t0;
    console.log(
      `online match: ended at tick ${end.endTick}, winner ${end.winner}; AI ran Ada's tribe from tick ${aiFrom} ` +
      `(${aiCmdsForAda} orders); rejoin replayed ${adaNew.replayTicks} ticks in ${adaNew.replayMs.toFixed(0)} ms of CPU, ` +
      `${(rejoinMs / 1000).toFixed(1)} s of match time to control again; whole test ${(ms / 1000).toFixed(0)} s`,
    );
  }, 1_800_000);
});

function countCmds(lc: LockstepClient, player: number, from: number, to: number): number {
  let n = 0;
  for (let t = from; t < to; t++) for (const c of lc.turns[t] ?? []) if (c.player === player) n++;
  return n;
}
