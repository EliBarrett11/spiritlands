// Stage 13: how long a rejoin takes (prompt Part 8): a 30-minute (18,000
// tick) 4-tribe match log (2 "humans" played by RivalAI, 2 AI tribes) is
// replayed by a fresh LockstepClient, as after a page refresh, with the
// shadow AIs thinking on every tick, only in the last REPLAY_THINK_TAIL ticks,
// or not at all. Prints the times (docs/notes/stage-13-net.md has them). The
// rejoin must take under 60 s.

import { describe, expect, it } from 'vitest';
import { createMatch, step } from '../../src/sim/state';
import { CommandQueue, type Command } from '../../src/sim/commands';
import { RivalAI } from '../../src/ai/rival';
import { LockstepClient, matchOptionsFor, type ReplayThink } from '../../src/net/lockstep';
import { PROTOCOL_VERSION, TURNS_CHUNK, type StartInfo } from '../../src/net/protocol';

const TICKS = Number(process.env.REJOIN_TICKS ?? 18_000);

const start: StartInfo = {
  seed: 5150,
  tribes: [
    { slot: 0, colour: 1, ai: null, name: 'Ada' },
    { slot: 1, colour: 0, ai: null, name: 'Bo' },
    { slot: 2, colour: 2, ai: 1, name: 'Normal AI' },
    { slot: 3, colour: 3, ai: 1, name: 'Normal AI' },
  ],
  reveal: false,
  speed: 1,
  build: 'test',
  proto: PROTOCOL_VERSION,
};

/** The turn log of the match, as the relay would have it, and the final checksum. */
function makeLog(): { turns: Command[][]; ms: number; sum: number; end: number } {
  const t0 = performance.now();
  const m = createMatch(start.seed, matchOptionsFor(start));
  const ais = start.tribes.map((_t, k) => new RivalAI(k, { difficulty: 1 }));
  const q = new CommandQueue();
  const turns: Command[][] = [];
  let sum = 0;
  while (m.tick < TICKS) {
    for (const ai of ais) for (const c of ai.think(m)) q.push(c);
    const cmds = q.take(m.tick);
    turns.push(cmds);
    sum = step(m, cmds);
  }
  return { turns, ms: performance.now() - t0, sum, end: m.result.endTick };
}

function rejoin(turns: Command[][], think: ReplayThink): { ms: number; sum: number; client: LockstepClient } {
  const sent: string[] = [];
  const t0 = performance.now();
  const c = new LockstepClient({ start, slot: 1, send: (m) => sent.push(m.t), replayThink: think });
  // a dropped human (Bo) whose tribe the AI took over: the AI tribes and Bo's own run in shadow
  c.receive({ t: 'players', players: start.tribes.map((_t, k) => ({ tribe: k, status: k === 1 ? 'ai' : k === 0 ? 'playing' : 'ai', ping: -1, host: k === 0 })) });
  for (let from = 0; from < turns.length; from += TURNS_CHUNK) c.receive({ t: 'turns', from, turns: turns.slice(from, from + TURNS_CHUNK) });
  while (c.tick < turns.length) c.replaySlice(30);
  const ms = performance.now() - t0;
  return { ms, sum: c.sums[c.sums.length - 1]!.sum, client: c };
}

describe('rejoin time', () => {
  it(`replays a ${TICKS}-tick 4-tribe match log in under 60 s`, () => {
    const log = makeLog();
    const out: string[] = [`log: ${TICKS} ticks made in ${(log.ms / 1000).toFixed(1)} s (4 AIs thinking; the match ${log.end < 0 ? 'still going' : `ended at tick ${log.end}`})`];
    for (const think of ['none', 'tail', 'all'] as ReplayThink[]) {
      const r = rejoin(log.turns, think);
      expect(r.sum).toBe(log.sum);
      expect(r.client.replaying).toBe(false);
      out.push(`rejoin, shadow AIs think ${think}: ${(r.ms / 1000).toFixed(1)} s (${(r.ms / TICKS).toFixed(2)} ms a tick)`);
      if (think === 'all') expect(r.ms).toBeLessThan(60_000);
    }
    console.log(out.join('\n'));
  }, 600_000);
});
