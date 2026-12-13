// Stage 13: a fake network between a RelayRoom (fake clock) and clients
// (RelayConnection + LockstepClient), for the lockstep end-to-end tests.
//
// Every socket direction delivers in order (as WebSockets do) after a delay of
// its own base latency plus random jitter. Time moves in frames of `frameMs`:
// each frame delivers what is due, ticks the room, pumps each connection and
// runs each client's frame().

import { RelayRoom, type RelaySocket } from '../../server/relay/room';
import { RelayConnection, MemoryStore, type SocketLike } from '../../src/net/connection';
import { LockstepClient, type LockstepOptions, type ReplayThink } from '../../src/net/lockstep';
import type { MatchOptions, MatchState } from '../../src/sim/state';
import type { RelayMessage } from '../../src/net/protocol';

/** A small deterministic RNG for delays (mulberry32). */
export function rng32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Pending {
  at: number;
  seq: number;
  run: () => void;
}

class Channel {
  last = 0;
  constructor(readonly net: FakeNet, readonly base: number, readonly jitter: number, readonly spikes = 0) {}
  send(run: () => void): void {
    // A spike: a lost packet resent (TCP), holding up this message and everything after it.
    const spike = this.spikes > 0 && this.net.random() < this.spikes ? 200 + this.net.random() * 200 : 0;
    const at = Math.max(this.last, this.net.now + this.base + this.net.random() * this.jitter + spike);
    this.last = at;
    this.net.schedule(at, run);
  }
}

/** The relay's end of one fake socket. */
class RelayEnd implements RelaySocket {
  constructor(readonly pair: SocketPair) {}
  send(text: string): void {
    const p = this.pair;
    if (p.closed) return;
    p.down.send(() => {
      if (!p.client.dead) p.client.onmessage?.({ data: text });
    });
  }
  close(code = 1000, reason = ''): void {
    const p = this.pair;
    if (p.closed) return;
    p.closed = true;
    p.down.send(() => p.client.fireClose(code, reason));
  }
}

/** The client's end. */
class ClientEnd implements SocketLike {
  readyState = 0;
  dead = false;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  constructor(readonly pair: SocketPair) {}
  send(text: string): void {
    const p = this.pair;
    if (p.closed || this.readyState !== 1) return;
    p.net.sent++;
    p.up.send(() => {
      if (!p.relayGone) p.net.room.message(p.relay, text);
    });
  }
  close(): void {
    const p = this.pair;
    if (this.dead) return;
    p.closed = true;
    this.fireClose(1000, 'client');
    p.up.send(() => p.relayClose());
  }
  fireClose(code: number, reason: string): void {
    if (this.dead) return;
    this.dead = true;
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

class SocketPair {
  closed = false;
  relayGone = false;
  readonly relay: RelayEnd;
  readonly client: ClientEnd;
  readonly up: Channel;
  readonly down: Channel;
  constructor(readonly net: FakeNet, base: number, jitter: number, spikes: number) {
    this.relay = new RelayEnd(this);
    this.client = new ClientEnd(this);
    this.up = new Channel(net, base, jitter, spikes);
    this.down = new Channel(net, base, jitter, spikes);
  }
  relayClose(): void {
    if (this.relayGone) return;
    this.relayGone = true;
    this.net.room.close(this.relay);
  }
}

export interface PlayerOptions {
  name: string;
  /** One-way base latency (ms) and jitter (ms, uniform 0..jitter). */
  base?: number;
  jitter?: number;
  /** Chance per message of a 200 to 400 ms hold-up (a resent packet). */
  spikes?: number;
  watch?: boolean;
  replayThink?: ReplayThink;
  /** Called after every tick of this player's match (scripted commands go here). */
  onStep?: (p: NetPlayer, m: MatchState) => void;
  /** Called on every frame once the match runs. */
  onFrame?: (p: NetPlayer) => void;
}

export interface NetPlayer {
  name: string;
  opts: PlayerOptions;
  store: MemoryStore;
  conn: RelayConnection;
  pair: SocketPair | null;
  lc: LockstepClient | null;
  /** Relay messages seen (by type), for checks. */
  seen: Map<string, number>;
  messages: RelayMessage[];
}

export interface NetOptions {
  seed?: number;
  frameMs?: number;
  matchOptions?: Partial<MatchOptions>;
  /** Wraps each client's options (tests change the AI factory or step hook). */
  clientOptions?: (p: NetPlayer, o: LockstepOptions) => LockstepOptions;
}

export const ORIGIN = 'http://localhost:5173';

export class FakeNet {
  now = 1_000;
  readonly room: RelayRoom;
  readonly random: () => number;
  readonly players: NetPlayer[] = [];
  readonly frameMs: number;
  sent = 0;
  private events: Pending[] = [];
  private seq = 0;
  private opts: NetOptions;

  constructor(opts: NetOptions = {}) {
    this.opts = opts;
    this.random = rng32(opts.seed ?? 1);
    this.frameMs = opts.frameMs ?? 16;
    const roomRandom = rng32((opts.seed ?? 1) * 7 + 3);
    this.room = new RelayRoom('ABCDE', { now: () => this.now, random: roomRandom });
    this.room.create();
  }

  schedule(at: number, run: () => void): void {
    const e = { at, seq: this.seq++, run };
    // keep sorted by (at, seq): insert from the back (most events are the latest)
    let k = this.events.length;
    while (k > 0 && (this.events[k - 1]!.at > at)) k--;
    this.events.splice(k, 0, e);
  }

  /** A new player joins (or rejoins with the token in `store`). */
  addPlayer(opts: PlayerOptions, store = new MemoryStore()): NetPlayer {
    const p: NetPlayer = {
      name: opts.name, opts, store, conn: null as unknown as RelayConnection, pair: null, lc: null, seen: new Map(), messages: [],
    };
    this.connect(p);
    this.players.push(p);
    return p;
  }

  private connect(p: NetPlayer): void {
    const opts = p.opts;
    p.lc = null;
    p.conn = new RelayConnection({
      url: 'ws://relay.test',
      code: 'ABCDE',
      name: opts.name,
      watch: opts.watch,
      build: 'test',
      store: p.store,
      now: () => this.now,
      socketFactory: () => {
        const pair = new SocketPair(this, opts.base ?? 40, opts.jitter ?? 30, opts.spikes ?? 0);
        p.pair = pair;
        pair.up.send(() => {
          this.room.connect(pair.relay, ORIGIN);
          pair.down.send(() => {
            if (pair.client.dead) return;
            pair.client.readyState = 1;
            pair.client.onopen?.({});
          });
        });
        return pair.client;
      },
    });
    p.conn.onMessage = (msg) => {
      p.seen.set(msg.t, (p.seen.get(msg.t) ?? 0) + 1);
      if (msg.t !== 'turn' && msg.t !== 'ping' && msg.t !== 'lobby') p.messages.push(msg);
      if (msg.t === 'start') {
        let o: LockstepOptions = {
          start: msg.start,
          slot: p.conn.slot,
          send: (m, bulk) => p.conn.send(m, bulk),
          now: () => this.now,
          replayThink: opts.replayThink,
          matchOptions: this.opts.matchOptions,
          onStep: opts.onStep ? (m) => opts.onStep!(p, m) : undefined,
        };
        if (this.opts.clientOptions) o = this.opts.clientOptions(p, o);
        p.lc = new LockstepClient(o);
        p.lc.markLoaded();
        return;
      }
      p.lc?.receive(msg);
    };
    p.conn.connect();
  }

  /** The player's connection breaks (both ends see it close; the relay drops the tribe). */
  drop(p: NetPlayer): void {
    const pair = p.pair;
    if (!pair) return;
    pair.closed = true;
    pair.client.fireClose(1006, 'network');
    pair.relayClose();
  }

  /** The player refreshes the page: a fresh client that rejoins with the stored token. */
  rejoin(p: NetPlayer): void {
    this.drop(p);
    this.connect(p);
  }

  /** Delivers due messages, ticks the room, pumps and runs every client, frame by frame. */
  frame(): void {
    this.now += this.frameMs;
    while (this.events.length > 0 && this.events[0]!.at <= this.now) this.events.shift()!.run();
    this.room.tick(this.now);
    for (const p of this.players) {
      p.conn.pump();
      if (p.lc) {
        p.lc.frame(this.now);
        p.opts.onFrame?.(p);
      }
    }
  }

  /** Runs frames until `done()` or `maxMs` of fake time pass; returns whether done. */
  runUntil(done: () => boolean, maxMs: number): boolean {
    const end = this.now + maxMs;
    while (this.now < end) {
      if (done()) return true;
      this.frame();
    }
    return done();
  }

  /** Every pair of clients agrees on every checksum tick both have (returns the problems). */
  checksumMismatches(): string[] {
    const out: string[] = [];
    const clients = this.players.filter((p) => p.lc).map((p) => p.lc!);
    if (clients.length < 2) return out;
    const ref = new Map<number, number>();
    for (const c of clients) {
      for (const s of c.sums) {
        const r = ref.get(s.tick);
        if (r === undefined) ref.set(s.tick, s.sum);
        else if (r !== s.sum && out.length < 10) out.push(`tick ${s.tick}: ${r} vs ${s.sum} (tribe ${c.myTribe})`);
      }
    }
    return out;
  }
}

/** (face, i, j) of a graph node, on its first face (as the AI works it out). */
export function gridOf(m: MatchState, u: number): { face: number; i: number; j: number } {
  const n = m.graph.n;
  const g = m.graph.g0[u]!;
  const face = Math.floor(g / (n * n));
  const rem = g - face * n * n;
  const j = Math.floor(rem / n);
  return { face, i: rem - j * n, j };
}

/** Lobby: the humans in the first slots (the first is the host), AIs (difficulties) after them, a fixed seed; start and wait for the turns. */
export function startMatch(net: FakeNet, humans: NetPlayer[], seed = '4242', ais = [1, 1]): void {
  net.runUntil(() => humans.every((p) => p.conn.slot >= 0), 5_000);
  const host = humans[0]!;
  ais.forEach((ai, k) => host.conn.send({ t: 'setSlot', slot: humans.length + k, kind: 'ai', ai }));
  host.conn.send({ t: 'settings', settings: { seed, reveal: false, speed: 1 } });
  net.runUntil(() => false, 400);
  for (const p of humans.slice(1)) p.conn.send({ t: 'ready', on: true });
  net.runUntil(() => false, 400);
  host.conn.send({ t: 'start' });
  const ok = net.runUntil(() => humans.every((p) => p.lc !== null && p.lc.received > 0), 40_000);
  if (!ok) throw new Error('the match did not start');
}
