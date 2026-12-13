// Stage 13: LockstepClient on its own (no relay): pacing, catch-up, fast
// replay, checksums, shadow AIs and host handover, latency, pause, desync.

import { describe, expect, it } from 'vitest';
import {
  LockstepClient, MAX_CATCHUP_PER_FRAME, REPLAY_ENTER, REPLAY_SUM_EVERY, type AIPlayer, type LockstepOptions,
} from '../../src/net/lockstep';
import { PROTOCOL_VERSION, SUM_EVERY, type ClientMessage, type PlayerView, type StartInfo, type TribeStatus } from '../../src/net/protocol';
import { DIFF_NORMAL } from '../../src/sim/difficulty';
import type { Command } from '../../src/sim/commands';
import type { MatchState } from '../../src/sim/state';

const start: StartInfo = {
  seed: 99,
  tribes: [
    { slot: 0, colour: 1, ai: null, name: 'Ada' },
    { slot: 1, colour: 0, ai: null, name: 'Bo' },
    { slot: 2, colour: 2, ai: 2, name: 'Hard AI' },
  ],
  reveal: false,
  speed: 1,
  build: 'test',
  proto: PROTOCOL_VERSION,
};

/** An AI that orders a noop every 5 ticks and remembers how often it thought. */
class CountingAI implements AIPlayer {
  thoughts = 0;
  constructor(readonly tribe: number, readonly difficulty: number) {}
  think(m: MatchState): Command[] {
    this.thoughts++;
    return m.tick % 5 === 0 ? [{ type: 'noop', tick: m.tick + 2, player: this.tribe }] : [];
  }
}

function client(slot: number, extra: Partial<LockstepOptions> = {}) {
  let now = 0;
  const sent: { msg: ClientMessage; bulk: boolean }[] = [];
  const made: CountingAI[] = [];
  const c = new LockstepClient({
    start,
    slot,
    send: (msg, bulk) => sent.push({ msg, bulk: !!bulk }),
    now: () => now,
    makeAI: (t, d) => {
      const ai = new CountingAI(t, d);
      made.push(ai);
      return ai;
    },
    matchOptions: { planetN: 32 },
    ...extra,
  });
  const turn = (cmds: Command[] = []) => c.receive({ t: 'turn', tick: c.received, cmds: cmds.map((x) => ({ ...x, tick: c.received })) });
  const players = (st: TribeStatus[], host: number) =>
    c.receive({ t: 'players', players: st.map((status, tribe): PlayerView => ({ tribe, status, ping: 20, host: tribe === host })) });
  return { c, sent, made, turn, players, at: (ms: number) => (now = ms), get now() { return now; } };
}

const of = (sent: { msg: ClientMessage }[], t: ClientMessage['t']) => sent.filter((s) => s.msg.t === t).map((s) => s.msg);

describe('LockstepClient', () => {
  it('runs a tick only when its turn is here, at the match rate', () => {
    const k = client(0);
    const { c } = k;
    expect(c.myTribe).toBe(0);
    expect(c.status).toEqual(['playing', 'playing', 'ai']);
    expect(k.made.map((a) => [a.tribe, a.difficulty])).toEqual([[2, 2]]);
    k.at(0);
    expect(c.frame(0)).toBe(0);
    k.turn();
    // the first turn runs at once (the buffer starts empty)
    expect(c.frame(16)).toBe(1);
    expect(c.frame(32)).toBe(0); // no turn
    k.turn();
    k.turn();
    let ran = 0;
    for (let t = 48; t <= 250; t += 16) ran += c.frame(t);
    expect(ran).toBe(2);
    expect(c.tick).toBe(3);
  });

  it('catches up at most MAX_CATCHUP_PER_FRAME ticks a frame, then fast replay when far behind', () => {
    const k = client(0);
    const { c } = k;
    for (let t = 0; t < 30; t++) k.turn();
    c.frame(0);
    expect(c.frame(16)).toBeLessThanOrEqual(MAX_CATCHUP_PER_FRAME);
    expect(c.replaying).toBe(false);
    for (let t = 0; t < REPLAY_ENTER + 10; t++) k.turn();
    c.frame(32);
    expect(c.replaying || c.behindTicks <= 2).toBe(true);
    // far behind: fast replay, a slice of wall time a frame, until caught up
    for (let t = 48; c.replaying && t < 10_000; t += 16) c.frame(t);
    expect(c.behindTicks).toBeLessThanOrEqual(2);
    expect(c.replaying).toBe(false);
    expect(c.replayTicks).toBeGreaterThan(REPLAY_ENTER);
  });

  it('reports checksums every SUM_EVERY ticks; a spectator never does', () => {
    const k = client(0);
    const s = client(-1);
    for (let t = 0; t < 40; t++) {
      k.turn();
      s.turn();
    }
    k.c.advance(40);
    s.c.advance(40);
    const sums = of(k.sent, 'sum');
    expect(sums.map((m) => (m.t === 'sum' ? m.tick : -1))).toEqual([10, 20, 30, 40]);
    expect(k.c.sums.map((r) => r.sum)).toEqual(s.c.sums.map((r) => r.sum));
    expect(of(s.sent, 'sum')).toEqual([]);
    expect(s.c.myTribe).toBe(-1);
    expect(s.c.sendCommand({ type: 'noop' })).toBe(false);
  });

  it('a rejoin replays the log, spot-checking old ticks and reporting live ones, then says caughtUp', () => {
    const k = client(1);
    const { c } = k;
    k.players(['playing', 'ai', 'ai'], 0); // my tribe is in the AI's hands until I catch up
    expect([...c.ais.keys()].sort()).toEqual([1, 2]);
    const log: Command[][] = Array.from({ length: 1200 }, () => []);
    c.receive({ t: 'turns', from: 0, turns: log });
    c.receive({ t: 'turn', tick: 1200, cmds: [] });
    let frames = 0;
    for (let t = 0; c.replaying || c.tick < 1201; t += 16, frames++) {
      c.frame(t);
      if (frames === 0) expect(c.replaying || c.tick >= 1199).toBe(true);
      if (frames > 1000) break;
    }
    expect(c.progress).toBe(1);
    const ticks = of(k.sent, 'sum').map((m) => (m.t === 'sum' ? m.tick : -1));
    // old ticks only every REPLAY_SUM_EVERY; from (first live turn - 100) on, every one
    expect(ticks.filter((t) => t < 1100)).toEqual([REPLAY_SUM_EVERY, 2 * REPLAY_SUM_EVERY]);
    expect(ticks.filter((t) => t >= 1100)).toEqual(Array.from({ length: 11 }, (_v, i) => 1100 + i * SUM_EVERY));
    expect(of(k.sent, 'caughtUp')).toHaveLength(1);
    // not the host: the shadow AIs' commands were thrown away
    expect(of(k.sent, 'cmd')).toEqual([]);
    k.players(['playing', 'playing', 'ai'], 0);
    expect([...c.ais.keys()]).toEqual([2]);
    expect(c.canCommand).toBe(true);
  });

  it('only the host sends the AI tribes\' commands; a new host starts at once with the same AI', () => {
    const a = client(0);
    const b = client(1);
    a.players(['playing', 'playing', 'ai'], 0);
    b.players(['playing', 'playing', 'ai'], 0);
    for (let t = 0; t < 20; t++) {
      a.turn();
      b.turn();
    }
    a.c.advance(20);
    b.c.advance(20);
    const cmdsA = of(a.sent, 'cmd');
    expect(cmdsA.length).toBe(4);
    expect(cmdsA[0]).toEqual({ t: 'cmd', cmd: { type: 'noop' }, as: 2 });
    expect(a.sent.filter((s) => s.msg.t === 'cmd').every((s) => s.bulk)).toBe(true);
    expect(of(b.sent, 'cmd')).toEqual([]);
    expect(b.made[0]!.thoughts).toBe(a.made[0]!.thoughts);
    // A drops: B is host now and goes on with its shadow AI
    b.players(['dropped', 'playing', 'ai'], 1);
    const ai = b.c.ais.get(2);
    for (let t = 0; t < 10; t++) b.turn();
    b.c.advance(10);
    expect(b.c.ais.get(2)).toBe(ai);
    expect(of(b.sent, 'cmd').length).toBe(2);
    // 30 s on, A's tribe goes to the AI: a fresh Normal AI on B, which B (host) runs
    b.players(['ai', 'playing', 'ai'], 1);
    expect(b.made.at(-1)).toMatchObject({ tribe: 0, difficulty: DIFF_NORMAL });
    for (let t = 0; t < 10; t++) b.turn();
    b.c.advance(10);
    expect(of(b.sent, 'cmd').filter((m) => m.t === 'cmd' && m.as === 0).length).toBe(2);
    // A is back: its AI stops
    b.players(['playing', 'playing', 'ai'], 1);
    expect(b.c.ais.has(0)).toBe(false);
  });

  it('commands go out as payloads; click-to-applied latency is measured', () => {
    const k = client(0);
    const { c } = k;
    k.players(['playing', 'playing', 'ai'], 1);
    k.turn();
    c.frame(0);
    k.at(1000);
    expect(c.sendCommand({ type: 'Pray', units: [1, 2], tick: 77, player: 3 } as Command)).toBe(true);
    expect(of(k.sent, 'cmd')).toEqual([{ t: 'cmd', cmd: { type: 'Pray', units: [1, 2] } }]);
    k.at(1080);
    k.turn([{ type: 'Pray', units: [1, 2], tick: 0, player: 0 }]);
    k.at(1100);
    c.frame(1100);
    const lat = c.latency();
    expect(lat.arrivedMs).toBe(80);
    expect(lat.appliedMs).toBe(100);
    expect(lat.samples).toBe(1);
  });

  it('pause holds the clock, desync stops it for good', () => {
    const k = client(0);
    const { c } = k;
    c.receive({ t: 'paused', by: 1, ms: 60_000, left: [3, 2, 3] });
    expect(c.paused?.by).toBe(1);
    expect(c.canCommand).toBe(false);
    expect(c.pauseMsLeft()).toBe(60_000);
    c.requestResume();
    expect(of(k.sent, 'resume')).toHaveLength(1);
    c.receive({ t: 'resumed', by: 1 });
    expect(c.paused).toBeNull();
    for (let t = 0; t < 5; t++) k.turn();
    c.receive({ t: 'desync', tick: 10, sums: [{ tribe: 0, sum: 1, sections: [1, 2, 3, 4, 5, 6] }, { tribe: 1, sum: 2, sections: [1, 9, 3, 4, 5, 6] }] });
    expect(c.frame(0)).toBe(0);
    expect(c.frame(500)).toBe(0);
    expect(c.desyncSections()).toEqual(['entities']);
  });

  it('a repeated log (reconnect without refresh) is ignored where it overlaps', () => {
    const k = client(0);
    const { c } = k;
    for (let t = 0; t < 5; t++) k.turn([{ type: 'noop', tick: 0, player: 1 }]);
    c.receive({ t: 'turns', from: 0, turns: Array.from({ length: 8 }, () => []) });
    expect(c.received).toBe(8);
    expect(c.turns[0]).toHaveLength(1);
    expect(c.turns[6]).toHaveLength(0);
  });
});
