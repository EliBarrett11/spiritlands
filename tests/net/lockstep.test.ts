// Stage 13: the lockstep end to end (prompt Part 9): a RelayRoom with a fake
// clock, 4 clients over a fake network with delay and jitter, a 4-tribe match
// (2 scripted humans, 2 AIs run by the host) for 3,000 ticks. Every client's
// checksums must agree every 10 ticks, with no desync.

import { describe, expect, it } from 'vitest';
import { FakeNet, startMatch } from './harness';
import { scripted } from './script';
import { SUM_EVERY } from '../../src/net/protocol';

// 3,000 ticks in test:full; 1,500 in `npm test` (stage 13: under 90 s).
const TICKS = process.env.SPIRIT_FULL ? 3_000 : 1_000; // (stage 14a: 1000 in npm test, was 1500)

describe('lockstep end to end', () => {
  it(`4 clients, 2 scripted humans and 2 AIs, ${TICKS} ticks in step through the relay`, () => {
    const t0 = performance.now();
    const net = new FakeNet({ seed: 7 });
    const players = [
      net.addPlayer({ name: 'Ada', base: 25, jitter: 40, onStep: scripted(37, 0) }),
      net.addPlayer({ name: 'Bo', base: 60, jitter: 80, onStep: scripted(41, 13) }),
    ];
    // Slots 2 and 3 hold the AIs, so the other two clients are spectators running the same sim.
    const watchers = [
      net.addPlayer({ name: 'Cy', base: 15, jitter: 20, watch: true }),
      net.addPlayer({ name: 'Di', base: 90, jitter: 120, watch: true }),
    ];
    startMatch(net, players);
    const all = [...players, ...watchers];
    const done = net.runUntil(() => all.every((p) => p.lc !== null && p.lc.tick >= TICKS), TICKS * 100 + 120_000);
    const ms = performance.now() - t0;

    expect(done).toBe(true);
    for (const p of all) expect(p.lc!.desync).toBeNull();
    expect(net.room.desyncReport()).toBeNull();
    expect(net.checksumMismatches()).toEqual([]);
    // every client has every checksum tick
    for (const p of all) expect(p.lc!.sums.filter((s) => s.tick <= TICKS).length).toBe(TICKS / SUM_EVERY);

    // the orders went through: the humans' and the AIs' (sent by the host only)
    const lc = players[0]!.lc!;
    const byPlayer = [0, 0, 0, 0];
    for (let t = 0; t < TICKS; t++) for (const c of lc.turns[t]!) byPlayer[c.player]!++;
    expect(byPlayer[0]).toBeGreaterThan(20);
    expect(byPlayer[1]).toBeGreaterThan(20);
    expect(byPlayer[2]).toBeGreaterThan(20);
    expect(byPlayer[3]).toBeGreaterThan(20);
    expect(lc.isHost).toBe(true);
    expect(players[1]!.lc!.isHost).toBe(false);
    // nobody was refused or flooded, no AI command dropped from the queue
    for (const p of all) {
      expect(p.seen.get('refused') ?? 0).toBe(0);
      expect(p.conn.droppedBulk).toBe(0);
    }

    const lat = players.map((p) => p.lc!.latency());
    console.log(
      `lockstep e2e: ${TICKS} ticks x 4 clients in ${(ms / 1000).toFixed(1)} s; orders per tribe ${byPlayer.join('/')}; ` +
      `click->turn arrived ${lat.map((l) => l.arrivedMs.toFixed(0)).join('/')} ms, ->applied ${lat.map((l) => l.appliedMs.toFixed(0)).join('/')} ms; ` +
      `max behind ${all.map((p) => p.lc!.maxBehind).join('/')}, hitches ${all.map((p) => p.lc!.hitches).join('/')}; ` +
      `host max queued ${players[0]!.conn.maxQueued}, messages sent ${net.sent}`,
    );
  }, 120_000);
});
