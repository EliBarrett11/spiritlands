// Stage 13: RelayConnection (src/net/connection.ts) with a fake socket, and
// once against the local dev relay (server/relay/dev.ts) over real WebSockets.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  MemoryStore, REJOIN_KEY, RelayConnection, SEND_PER_SECOND, createLobby, httpUrl, loadRejoin, saveRejoin, wsUrl, type SocketLike,
} from '../../src/net/connection';
import { PROTOCOL_VERSION, type ClientMessage, type RelayMessage } from '../../src/net/protocol';
import { BUILD_ID } from '../../src/net/build';
import { startDevRelay, type DevRelay } from '../../server/relay/dev';

class FakeSocket implements SocketLike {
  readyState = 0;
  sent: ClientMessage[] = [];
  closed = false;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  constructor(readonly url: string) {}
  send(text: string): void {
    this.sent.push(JSON.parse(text) as ClientMessage);
  }
  close(): void {
    this.closed = true;
  }
  open(): void {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(msg: RelayMessage): void {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

function setup(opts: { store?: MemoryStore; watch?: boolean } = {}) {
  let now = 0;
  const sockets: FakeSocket[] = [];
  const store = opts.store ?? new MemoryStore();
  const conn = new RelayConnection({
    url: 'wss://relay.example.dev/',
    code: 'abcde',
    name: 'Ada',
    colour: 2,
    watch: opts.watch,
    store,
    now: () => now,
    socketFactory: (url) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    },
  });
  const got: RelayMessage[] = [];
  conn.onMessage = (m) => got.push(m);
  return { conn, sockets, store, got, tick: (ms: number) => (now += ms) };
}

describe('RelayConnection', () => {
  it('urls: http(s) for POST, ws(s) for the socket', () => {
    expect(httpUrl('wss://x.workers.dev/')).toBe('https://x.workers.dev');
    expect(httpUrl('ws://localhost:8787')).toBe('http://localhost:8787');
    expect(wsUrl('https://x.workers.dev')).toBe('wss://x.workers.dev');
    expect(wsUrl('ws://localhost:8787/')).toBe('ws://localhost:8787');
  });

  it('opens /lobby/CODE and says hello with the protocol, build, name and colour', () => {
    const { conn, sockets } = setup();
    conn.connect();
    expect(sockets[0]!.url).toBe('wss://relay.example.dev/lobby/ABCDE');
    expect(conn.state).toBe('connecting');
    sockets[0]!.open();
    expect(conn.state).toBe('open');
    expect(sockets[0]!.sent[0]).toEqual({ t: 'hello', proto: PROTOCOL_VERSION, build: BUILD_ID, name: 'Ada', colour: 2 });
  });

  it('answers pings, keeps the rejoin token from welcome, and sends it on the next hello', () => {
    const { conn, sockets, store } = setup();
    conn.connect();
    sockets[0]!.open();
    sockets[0]!.receive({ t: 'ping', id: 9 });
    expect(sockets[0]!.sent[1]).toEqual({ t: 'pong', id: 9 });
    sockets[0]!.receive({ t: 'welcome', slot: 2, token: 'tok123', code: 'ABCDE' });
    expect(conn.slot).toBe(2);
    expect(loadRejoin(store)).toEqual({ code: 'ABCDE', slot: 2, token: 'tok123' });
    // the connection breaks; reconnecting sends the token
    sockets[0]!.onclose?.({ code: 1006, reason: '' });
    expect(conn.state).toBe('closed');
    conn.reconnect();
    sockets[1]!.open();
    expect(sockets[1]!.sent[0]).toMatchObject({ t: 'hello', token: 'tok123' });
  });

  it('a token for another lobby is not sent; refusals and a closed lobby forget the token', () => {
    const store = new MemoryStore();
    saveRejoin(store, { code: 'ZZZZZ', slot: 1, token: 'other' });
    const { conn, sockets } = setup({ store });
    conn.connect();
    sockets[0]!.open();
    expect(sockets[0]!.sent[0]).not.toHaveProperty('token');
    saveRejoin(store, { code: 'ABCDE', slot: 1, token: 'mine' });
    sockets[0]!.receive({ t: 'refused', reason: 'running', message: 'x' });
    expect(conn.refused?.reason).toBe('running');
    expect(store.getItem(REJOIN_KEY)).toBeNull();
    saveRejoin(store, { code: 'ABCDE', slot: 1, token: 'mine' });
    sockets[0]!.receive({ t: 'closed', message: 'bye' });
    expect(conn.closedMessage).toBe('bye');
    expect(loadRejoin(store)).toBeNull();
  });

  it('spectators keep no token; leave() sends leave or leaveMatch and forgets it', () => {
    const { conn, sockets, store } = setup({ watch: true });
    conn.connect();
    sockets[0]!.open();
    expect(sockets[0]!.sent[0]).toMatchObject({ watch: true });
    sockets[0]!.receive({ t: 'welcome', slot: -1, token: '', code: 'ABCDE' });
    expect(loadRejoin(store)).toBeNull();
    saveRejoin(store, { code: 'ABCDE', slot: 0, token: 't' });
    conn.leave(true);
    expect(sockets[0]!.sent.at(-1)).toEqual({ t: 'leaveMatch' });
    expect(sockets[0]!.closed).toBe(true);
    expect(loadRejoin(store)).toBeNull();
    expect(conn.send({ t: 'ready', on: true })).toBe(false);
  });

  it('paces sends under the relay limit, bulk (AI commands) last', () => {
    const { conn, sockets, tick } = setup();
    conn.connect();
    sockets[0]!.open(); // hello counts
    for (let k = 0; k < 30; k++) conn.send({ t: 'cmd', cmd: { type: 'noop' }, as: 2 }, true);
    for (let k = 0; k < 5; k++) conn.send({ t: 'chat', text: `hi ${k}` });
    const s = sockets[0]!;
    expect(s.sent.length).toBe(SEND_PER_SECOND);
    expect(conn.queued).toBe(36 - SEND_PER_SECOND);
    tick(500);
    conn.pump();
    expect(s.sent.length).toBe(SEND_PER_SECOND);
    tick(600);
    conn.pump();
    expect(s.sent.length).toBe(36);
    // the chat lines jumped the AI queue
    const order = s.sent.map((m) => m.t);
    expect(order.indexOf('chat')).toBeLessThan(order.lastIndexOf('cmd'));
    expect(conn.queued).toBe(0);
  });

  it('createLobby posts to /lobby and returns the code', async () => {
    const calls: string[] = [];
    const code = await createLobby('wss://r.example/', async (url, init) => {
      calls.push(`${init.method} ${url}`);
      return { ok: true, status: 200, json: async () => ({ code: 'QWERT' }) };
    });
    expect(code).toBe('QWERT');
    expect(calls).toEqual(['POST https://r.example/lobby']);
    await expect(createLobby('ws://x', async () => ({ ok: false, status: 403, json: async () => ({}) }))).rejects.toThrow(/403/);
    await expect(createLobby('ws://x', async () => { throw new Error('net'); })).rejects.toThrow(/reach the relay/);
  });
});

describe('RelayConnection against the dev relay', () => {
  let relay: DevRelay;
  beforeAll(async () => {
    relay = await startDevRelay(0);
  });
  afterAll(async () => {
    await relay.close();
  });

  it('creates a lobby, joins as host, a second client joins and sees both', async () => {
    const origin = 'http://localhost:5173';
    const url = `ws://127.0.0.1:${relay.port}`;
    const code = await createLobby(url, (u, init) => fetch(u, { ...init, headers: { Origin: origin } }));
    const factory = (u: string) => new WebSocket(u, { headers: { Origin: origin } }) as unknown as SocketLike;
    const mk = (name: string) => {
      const c = new RelayConnection({ url, code, name, socketFactory: factory, store: new MemoryStore() });
      const got: RelayMessage[] = [];
      c.onMessage = (m) => got.push(m);
      c.connect();
      return { c, got };
    };
    const until = (pred: () => boolean) =>
      new Promise<void>((resolve, reject) => {
        const t0 = Date.now();
        const poll = () => (pred() ? resolve() : Date.now() - t0 > 5000 ? reject(new Error('timeout')) : setTimeout(poll, 10));
        poll();
      });
    const a = mk('Ann');
    await until(() => a.c.slot === 0);
    const b = mk('Ben');
    await until(() => b.c.slot === 1);
    await until(() => a.got.some((m) => m.t === 'lobby' && m.lobby.slots[1]!.name === 'Ben'));
    a.c.close();
    b.c.close();
  }, 15_000);
});
