// Stage 13: the relay's RelayRoom with fake sockets and a fake clock (no network).

import { describe, expect, it } from 'vitest';
import {
  AI_TAKEOVER_MS,
  CODE_ALPHABET,
  EMPTY_CLOSE_MS,
  LOAD_TIMEOUT_MS,
  MAX_LOBBY_MS,
  PAUSE_MS,
  PROTOCOL_VERSION,
  REFUSE_MESSAGES,
  SILENT_DROP_MS,
  type ClientMessage,
  type RelayMessage,
} from '../../src/net/protocol';
import { RelayRoom, makeCode, originAllowed, validCode, type RelaySocket } from '../../server/relay/room';

type Of<T extends RelayMessage['t']> = Extract<RelayMessage, { t: T }>;

class FakeSocket implements RelaySocket {
  sent: RelayMessage[] = [];
  closed: { code?: number; reason?: string } | null = null;
  pings: number[] = [];
  constructor(public autoPong = true) {}
  send(text: string): void {
    const msg = JSON.parse(text) as RelayMessage;
    this.sent.push(msg);
    if (msg.t === 'ping') this.pings.push(msg.id);
  }
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }
  all<T extends RelayMessage['t']>(t: T): Of<T>[] {
    return this.sent.filter((m) => m.t === t) as Of<T>[];
  }
  last<T extends RelayMessage['t']>(t: T): Of<T> {
    const list = this.all(t);
    if (list.length === 0) throw new Error(`no ${t} message`);
    return list[list.length - 1];
  }
  clear(): void {
    this.sent = [];
  }
}

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ORIGIN = 'http://localhost:5173';
const BUILD = 'build-1';

class Harness {
  t = 1_000_000;
  room: RelayRoom;
  sockets: FakeSocket[] = [];
  constructor(create = true) {
    this.room = new RelayRoom('ABCDE', { now: () => this.t, random: seeded(7) });
    if (create) this.room.create();
  }
  connect(origin = ORIGIN): FakeSocket {
    const s = new FakeSocket();
    this.sockets.push(s);
    this.room.connect(s, origin);
    return s;
  }
  send(s: FakeSocket, msg: ClientMessage | Record<string, unknown>): void {
    this.room.message(s, JSON.stringify(msg));
  }
  join(name: string, extra: Partial<Extract<ClientMessage, { t: 'hello' }>> = {}): FakeSocket {
    const s = this.connect();
    this.send(s, { t: 'hello', proto: PROTOCOL_VERSION, build: BUILD, name, ...extra });
    return s;
  }
  /** Moves the clock in steps, ticking, with every open socket answering pings. */
  advance(ms: number, step = 50, silent: FakeSocket[] = []): void {
    const end = this.t + ms;
    while (this.t < end) {
      this.t = Math.min(end, this.t + step);
      this.room.tick(this.t);
      for (const s of this.sockets) {
        if (s.closed || silent.includes(s)) continue;
        while (s.pings.length) this.send(s, { t: 'pong', id: s.pings.shift()! });
      }
    }
  }
  /** Host + guests in slots, all ready; starts and loads the match. */
  startMatch(
    names: string[],
    opts: { ais?: number[]; seed?: string; speed?: number } = {},
  ): FakeSocket[] {
    const socks = names.map((n) => this.join(n));
    const host = socks[0];
    let slot = names.length;
    for (const ai of opts.ais ?? []) this.send(host, { t: 'setSlot', slot: slot++, kind: 'ai', ai });
    if (opts.seed !== undefined || opts.speed !== undefined) {
      this.send(host, { t: 'settings', settings: { seed: opts.seed ?? '', reveal: false, speed: opts.speed ?? 1 } });
    }
    for (const s of socks.slice(1)) this.send(s, { t: 'ready', on: true });
    this.send(host, { t: 'start' });
    this.advance(3000);
    for (const s of socks) this.send(s, { t: 'loaded' });
    return socks;
  }
}

const cmd = (extra: Record<string, unknown> = {}) => ({ type: 'MoveUnits', units: [1, 2], face: 0, i: 3, j: 4, ...extra });

describe('codes and origins', () => {
  it('makes 5-character codes without look-alikes', () => {
    const r = seeded(1);
    for (let k = 0; k < 200; k++) {
      const code = makeCode(r);
      expect(code).toHaveLength(5);
      expect(validCode(code)).toBe(true);
      expect(code).not.toMatch(/[0O1IL]/);
    }
    expect(CODE_ALPHABET).not.toMatch(/[0O1IL]/);
    expect(validCode('ABCD0')).toBe(false);
    expect(validCode('ABCD')).toBe(false);
    expect(validCode('abcde')).toBe(false);
  });

  it('a room is created once', () => {
    const h = new Harness(false);
    expect(h.room.inUse()).toBe(false);
    expect(h.room.create()).toBe(true);
    expect(h.room.create()).toBe(false);
  });

  it('allows only the game origins', () => {
    expect(originAllowed('https://elibarrett11.github.io')).toBe(true);
    expect(originAllowed('http://localhost:5173')).toBe(true);
    expect(originAllowed('http://localhost')).toBe(true);
    expect(originAllowed('http://127.0.0.1:8080')).toBe(true);
    expect(originAllowed('https://evil.example')).toBe(false);
    expect(originAllowed('http://localhost.evil.example')).toBe(false);
    expect(originAllowed(null)).toBe(false);
    const h = new Harness();
    const s = h.connect('https://evil.example');
    expect(s.last('refused').reason).toBe('origin');
    expect(s.closed).not.toBeNull();
  });
});

describe('joining', () => {
  it('the first player is host in slot 1, the next fills the first open slot', () => {
    const h = new Harness();
    const a = h.join('Ann');
    const w = a.last('welcome');
    expect(w.slot).toBe(0);
    expect(w.code).toBe('ABCDE');
    expect(w.token.length).toBeGreaterThan(10);
    const b = h.join('Bob');
    expect(b.last('welcome').slot).toBe(1);
    const view = a.last('lobby').lobby;
    expect(view.host).toBe(0);
    expect(view.slots.map((s) => s.kind)).toEqual(['human', 'human', 'open', 'open']);
    expect(view.slots[1].name).toBe('Bob');
    expect(view.phase).toBe('lobby');
  });

  it('refuses a wrong code, a full lobby and a running match (offering to watch)', () => {
    const none = new Harness(false);
    expect(none.join('X').last('refused').reason).toBe('noLobby');

    const h = new Harness();
    for (const n of ['A', 'B', 'C', 'D']) h.join(n);
    const e = h.join('E');
    expect(e.last('refused')).toEqual({ t: 'refused', reason: 'full', message: REFUSE_MESSAGES.full });
    expect(e.closed).not.toBeNull();

    const r = new Harness();
    r.startMatch(['A']);
    expect(r.join('Late').last('refused').reason).toBe('running');
    expect(r.join('Watcher', { watch: true }).last('welcome').slot).toBe(-1);
  });

  it('refuses other protocol versions and builds with clear messages', () => {
    const h = new Harness();
    const old = h.connect();
    h.send(old, { t: 'hello', proto: PROTOCOL_VERSION - 1, build: BUILD, name: 'Old' });
    expect(old.last('refused').message).toBe('Your game is out of date: refresh the page');
    const nu = h.connect();
    h.send(nu, { t: 'hello', proto: PROTOCOL_VERSION + 1, build: BUILD, name: 'New' });
    expect(nu.last('refused').message).toBe('The server is being updated: try again in a minute');
    h.join('Host');
    const other = h.connect();
    h.send(other, { t: 'hello', proto: PROTOCOL_VERSION, build: 'build-2', name: 'Other' });
    expect(other.last('refused').reason).toBe('build');
  });

  it('sends the chat history (last 50 lines) to new joiners', () => {
    const h = new Harness();
    const a = h.join('Ann');
    for (let k = 0; k < 60; k++) {
      h.t += 100; // stay under the rate limit
      h.send(a, { t: 'chat', text: `line ${k}` });
    }
    const b = h.join('Bob');
    const lines = b.all('chat');
    expect(lines).toHaveLength(50);
    expect(lines[0].text).toBe('line 10');
    expect(lines[49]).toEqual({ t: 'chat', name: 'Ann', colour: 0, text: 'line 59' });
  });
});

describe('slots and colours', () => {
  it('gives each slot a unique colour, new slots the first free one', () => {
    const h = new Harness();
    const a = h.join('Ann', { colour: 2 });
    const b = h.join('Bob', { colour: 2 });
    h.send(a, { t: 'setSlot', slot: 2, kind: 'ai', ai: 2 });
    const v = a.last('lobby').lobby;
    expect(v.slots[0].colour).toBe(2);
    expect(v.slots[1].colour).toBe(0);
    expect(v.slots[2]).toMatchObject({ kind: 'ai', ai: 2, name: 'Hard AI', colour: 1 });
    // a taken colour is refused
    h.send(b, { t: 'colour', colour: 2 });
    expect(a.last('lobby').lobby.slots[1].colour).toBe(0);
    h.send(b, { t: 'colour', colour: 3 });
    expect(a.last('lobby').lobby.slots[1].colour).toBe(3);
    // the host picks AI colours, a guest may not
    h.send(b, { t: 'colour', colour: 0, slot: 2 });
    expect(a.last('lobby').lobby.slots[2].colour).toBe(1);
    h.send(a, { t: 'colour', colour: 0, slot: 2 });
    expect(a.last('lobby').lobby.slots[2].colour).toBe(0);
    const colours = a.last('lobby').lobby.slots.filter((s) => s.colour >= 0).map((s) => s.colour);
    expect(new Set(colours).size).toBe(colours.length);
  });

  it('host controls: open, closed, AI, kick, settings; guests cannot; any change un-readies', () => {
    const h = new Harness();
    const a = h.join('Ann');
    const b = h.join('Bob');
    h.send(b, { t: 'setSlot', slot: 2, kind: 'closed' });
    expect(a.last('lobby').lobby.slots[2].kind).toBe('open');
    h.send(b, { t: 'ready', on: true });
    expect(a.last('lobby').lobby.slots[1].ready).toBe(true);
    h.send(a, { t: 'setSlot', slot: 2, kind: 'closed' });
    let v = a.last('lobby').lobby;
    expect(v.slots[2].kind).toBe('closed');
    expect(v.slots[1].ready).toBe(false);
    h.send(a, { t: 'setSlot', slot: 3, kind: 'ai' });
    expect(a.last('lobby').lobby.slots[3]).toMatchObject({ kind: 'ai', ai: 1, name: 'Normal AI' });
    h.send(a, { t: 'settings', settings: { seed: '1234', reveal: true, speed: 2 } });
    expect(a.last('lobby').lobby.settings).toEqual({ seed: '1234', reveal: true, speed: 2 });
    h.send(a, { t: 'settings', settings: { seed: '12x', reveal: true, speed: 2 } });
    h.send(a, { t: 'settings', settings: { seed: '', reveal: true, speed: 3 } });
    h.send(b, { t: 'settings', settings: { seed: '9', reveal: false, speed: 1 } });
    expect(a.last('lobby').lobby.settings.seed).toBe('1234');
    // a closed slot doesn't take joiners
    h.send(a, { t: 'setSlot', slot: 3, kind: 'closed' });
    expect(h.join('Cat').last('refused').reason).toBe('full');
    // kick
    h.send(a, { t: 'kick', slot: 1 });
    expect(b.last('refused').reason).toBe('kicked');
    expect(b.closed).not.toBeNull();
    v = a.last('lobby').lobby;
    expect(v.slots[1].kind).toBe('open');
    // setting a player's slot to AI removes the player
    const d = h.join('Dan');
    expect(d.last('welcome').slot).toBe(1);
    h.send(a, { t: 'setSlot', slot: 1, kind: 'ai', ai: 0 });
    expect(d.last('refused').reason).toBe('kicked');
    expect(a.last('lobby').lobby.slots[1].kind).toBe('ai');
  });

  it('the host passes on to the next player when the host leaves or drops', () => {
    const h = new Harness();
    const a = h.join('Ann');
    const b = h.join('Bob');
    const c = h.join('Cat');
    h.send(a, { t: 'leave' });
    expect(b.last('lobby').lobby.host).toBe(1);
    expect(b.last('lobby').lobby.slots[0].kind).toBe('open');
    h.room.close(b);
    expect(c.last('lobby').lobby.host).toBe(2);
    // Bob's slot is held for a rejoin, then opens
    expect(c.last('lobby').lobby.slots[1]).toMatchObject({ kind: 'human', connected: false });
    h.advance(31_000);
    expect(c.last('lobby').lobby.slots[1].kind).toBe('open');
  });

  it('a player who refreshes in the lobby gets the same slot back with the token', () => {
    const h = new Harness();
    h.join('Ann');
    const b = h.join('Bob');
    const token = b.last('welcome').token;
    h.room.close(b);
    const b2 = h.join('Bob', { token });
    expect(b2.last('welcome').slot).toBe(1);
  });
});

describe('start', () => {
  it('needs every guest ready; only the host starts; countdown 3-2-1 then start', () => {
    const h = new Harness();
    const a = h.join('Ann');
    const b = h.join('Bob');
    h.send(a, { t: 'setSlot', slot: 3, kind: 'ai', ai: 2 });
    h.send(a, { t: 'start' });
    expect(a.last('lobby').lobby.phase).toBe('lobby');
    h.send(b, { t: 'ready', on: true });
    h.send(b, { t: 'start' });
    expect(a.last('lobby').lobby.phase).toBe('lobby');
    h.send(a, { t: 'start' });
    expect(a.last('lobby').lobby.phase).toBe('countdown');
    expect(b.all('countdown').map((m) => m.n)).toEqual([3]);
    h.advance(1000);
    expect(b.all('countdown').map((m) => m.n)).toEqual([3, 2]);
    h.advance(1000);
    expect(b.all('countdown').map((m) => m.n)).toEqual([3, 2, 1]);
    expect(b.all('start')).toHaveLength(0);
    h.advance(1000);
    const start = b.last('start').start;
    expect(start.tribes).toEqual([
      { slot: 0, colour: 0, ai: null, name: 'Ann' },
      { slot: 1, colour: 1, ai: null, name: 'Bob' },
      { slot: 3, colour: 2, ai: 2, name: 'Hard AI' },
    ]);
    expect(start.build).toBe(BUILD);
    expect(start.proto).toBe(PROTOCOL_VERSION);
    expect(Number.isSafeInteger(start.seed)).toBe(true);
    expect(start.seed).toBeGreaterThan(0);
    expect(a.last('start')).toEqual(b.last('start'));
    expect(a.last('lobby').lobby.phase).toBe('loading');
  });

  it('a fixed seed is kept; a lone human can start (sandbox)', () => {
    const h = new Harness();
    const [a] = h.startMatch(['Solo'], { seed: '424242', speed: 2 });
    const start = a.last('start').start;
    expect(start.seed).toBe(424242);
    expect(start.speed).toBe(2);
    expect(start.tribes).toHaveLength(1);
  });

  it('someone leaving during the countdown cancels it', () => {
    const h = new Harness();
    const a = h.join('Ann');
    const b = h.join('Bob');
    h.send(b, { t: 'ready', on: true });
    h.send(a, { t: 'start' });
    h.send(b, { t: 'leave' });
    expect(a.last('lobby').lobby.phase).toBe('lobby');
    h.advance(4000);
    expect(a.all('start')).toHaveLength(0);
  });
});

describe('turns', () => {
  it('sends 10 turns a second (20 at 2x), catching up after a late timer', () => {
    const h = new Harness();
    const [a] = h.startMatch(['Ann']);
    expect(a.last('lobby').lobby.phase).toBe('running');
    h.advance(1000);
    const turns = a.all('turn');
    expect(turns.length).toBeGreaterThanOrEqual(10);
    expect(turns.length).toBeLessThanOrEqual(11);
    expect(turns.map((t) => t.tick)).toEqual(turns.map((_t, k) => k));
    a.clear();
    h.advance(500, 500); // one late tick: 5 turns at once
    expect(a.all('turn')).toHaveLength(5);

    const f = new Harness();
    const [b] = f.startMatch(['Bea'], { speed: 2 });
    f.advance(1000);
    expect(b.all('turn').length).toBeGreaterThanOrEqual(20);
    expect(b.all('turn').length).toBeLessThanOrEqual(21);
  });

  it('stamps each command with the sender tribe and the turn tick, ignoring the client', () => {
    const h = new Harness();
    const [a, b] = h.startMatch(['Ann', 'Bob']);
    h.advance(200);
    h.send(b, { t: 'cmd', cmd: cmd({ player: 0, tick: 99999 }) });
    h.send(a, { t: 'cmd', cmd: cmd({ units: [7] }) });
    const before = h.room.turnCount();
    h.advance(100);
    const turn = a.all('turn').find((t) => t.cmds.length > 0)!;
    expect(turn.tick).toBe(before);
    expect(turn.cmds).toEqual([
      { ...cmd(), player: 1, tick: before },
      { ...cmd({ units: [7] }), player: 0, tick: before },
    ]);
    expect(b.last('turn')).toEqual(a.last('turn'));
  });

  it('rejects non-integer and unknown commands', () => {
    const h = new Harness();
    const [a] = h.startMatch(['Ann']);
    h.send(a, { t: 'cmd', cmd: cmd({ i: 1.5 }) });
    h.send(a, { t: 'cmd', cmd: { type: 'Nuke', face: 0 } });
    h.send(a, { t: 'cmd', cmd: [1, 2] });
    h.send(a, { t: 'cmd', cmd: cmd({ x: { y: 1e300 } }) });
    h.advance(500);
    expect(a.all('turn').every((t) => t.cmds.length === 0)).toBe(true);
  });

  it('only the host sends for AI tribes, and never for a human tribe', () => {
    const h = new Harness();
    const [a, b] = h.startMatch(['Ann', 'Bob'], { ais: [1] });
    h.send(b, { t: 'cmd', cmd: cmd(), as: 2 }); // guest for AI: no
    h.send(a, { t: 'cmd', cmd: cmd(), as: 1 }); // host for a human: no
    h.send(a, { t: 'cmd', cmd: cmd(), as: 5 }); // no such tribe
    h.send(a, { t: 'cmd', cmd: cmd({ units: [9] }), as: 2 }); // host for AI: yes
    h.advance(200);
    const cmds = a.all('turn').flatMap((t) => t.cmds);
    expect(cmds).toHaveLength(1);
    expect(cmds[0]).toMatchObject({ player: 2, units: [9] });
  });
});

describe('limits', () => {
  it('drops messages over 30 a second and over 4 KB; closes a socket that floods for 3 seconds', () => {
    const h = new Harness();
    const a = h.join('Ann');
    const b = h.join('Bob');
    b.clear();
    for (let k = 0; k < 40; k++) h.send(a, { t: 'chat', text: `m${k}` });
    expect(b.all('chat')).toHaveLength(29); // the hello counted as one
    h.t += 1000;
    b.clear();
    h.send(a, { t: 'chat', text: 'x'.repeat(5000) });
    expect(b.all('chat')).toHaveLength(0);
    h.send(a, { t: 'chat', text: 'ok' });
    expect(b.all('chat')).toHaveLength(1);
    // a steady flood
    for (let sec = 0; sec < 3; sec++) {
      for (let k = 0; k < 35; k++) h.send(a, { t: 'ping', id: k });
      h.t += 1000;
    }
    expect(a.last('refused').reason).toBe('flood');
    expect(a.closed).not.toBeNull();
    expect(b.last('lobby').lobby.slots[0].connected).toBe(false);
    expect(b.last('lobby').lobby.host).toBe(1);
  });

  it('a short burst is dropped but not closed', () => {
    const h = new Harness();
    const a = h.join('Ann');
    for (let k = 0; k < 50; k++) h.send(a, { t: 'ping', id: k });
    h.t += 1500;
    for (let k = 0; k < 10; k++) h.send(a, { t: 'ping', id: k });
    expect(a.closed).toBeNull();
    expect(a.all('pong')).toHaveLength(29 + 10);
  });
});

describe('pause', () => {
  it('3 pauses per player, 60 s each, any player resumes, no turns while paused', () => {
    const h = new Harness();
    const [a, b] = h.startMatch(['Ann', 'Bob']);
    h.advance(500);
    h.send(a, { t: 'pause' });
    expect(b.last('paused')).toEqual({ t: 'paused', by: 0, ms: PAUSE_MS, left: [2, 3] });
    const n = h.room.turnCount();
    h.advance(5000);
    expect(h.room.turnCount()).toBe(n);
    h.send(b, { t: 'resume' });
    expect(a.last('resumed').by).toBe(1);
    h.advance(1000);
    expect(h.room.turnCount()).toBeGreaterThanOrEqual(n + 10);
    // second pause runs out by itself
    h.send(a, { t: 'pause' });
    h.advance(PAUSE_MS - 100);
    expect(a.all('resumed')).toHaveLength(1);
    h.advance(200);
    expect(a.last('resumed').by).toBe(-1);
    h.send(a, { t: 'pause' });
    h.send(a, { t: 'resume' });
    h.send(a, { t: 'pause' });
    expect(a.all('paused')).toHaveLength(3);
    expect(a.last('paused').left).toEqual([0, 3]);
  });
});

describe('checksums', () => {
  const sum = (tick: number, s: number, sections = [1, 2, 3, 4, 5, 6]) => ({ t: 'sum', tick, sum: s, sections });

  it('matching sums pass; a mismatch sends desync with every report and stops the turns', () => {
    const h = new Harness();
    const [a, b, c] = h.startMatch(['Ann', 'Bob', 'Cat']);
    h.advance(3000);
    h.send(a, sum(10, 111));
    h.send(b, sum(10, 111));
    h.send(c, sum(10, 111));
    h.send(a, sum(20, 222));
    h.send(b, sum(20, 222));
    expect(a.all('desync')).toHaveLength(0);
    h.send(c, sum(20, 999, [1, 9, 3, 4, 5, 6]));
    const d = b.last('desync');
    expect(d.tick).toBe(20);
    expect(d.sums).toEqual([
      { tribe: 0, sum: 222, sections: [1, 2, 3, 4, 5, 6] },
      { tribe: 1, sum: 222, sections: [1, 2, 3, 4, 5, 6] },
      { tribe: 2, sum: 999, sections: [1, 9, 3, 4, 5, 6] },
    ]);
    expect(h.room.desyncReport()).toEqual({ tick: 20, sums: d.sums });
    const n = h.room.turnCount();
    h.advance(1000);
    expect(h.room.turnCount()).toBe(n);
    // back to the lobby after a desync
    h.send(c, { t: 'backToLobby' });
    expect(a.last('lobby').lobby.phase).toBe('lobby');
  });

  it('waits for every live client, but not for a dropped or defeated one', () => {
    const h = new Harness();
    const [a, b, c] = h.startMatch(['Ann', 'Bob', 'Cat']);
    h.advance(3000);
    h.send(a, sum(10, 1));
    h.send(b, sum(10, 2)); // differs, but Cat hasn't reported yet
    expect(a.all('desync')).toHaveLength(0);
    h.room.close(c); // dropped: no longer waited for
    expect(a.last('desync').tick).toBe(10);

    const g = new Harness();
    const [x, y] = g.startMatch(['X', 'Y']);
    g.advance(3000);
    g.send(y, { t: 'defeated' });
    g.send(x, sum(10, 5));
    g.send(y, sum(10, 6)); // a defeated client's sums are ignored
    g.send(x, sum(20, 5));
    expect(x.all('desync')).toHaveLength(0);
    expect(x.last('players').players[1].status).toBe('defeated');
  });

  it('a rejoining client is checked against the decided sums', () => {
    const h = new Harness();
    const [a, b] = h.startMatch(['Ann', 'Bob']);
    const token = b.last('welcome').token;
    h.advance(3000);
    h.room.close(b);
    h.send(a, sum(10, 7));
    h.send(a, sum(20, 8));
    const b2 = h.join('Bob', { token });
    h.send(b2, sum(10, 7));
    expect(a.all('desync')).toHaveLength(0);
    h.send(b2, sum(20, 9));
    expect(a.last('desync').sums.map((s) => s.sum)).toEqual([8, 9]);
  });
});

describe('dropping, AI takeover and rejoining', () => {
  it('a closed socket is dropped, the AI takes over after 30 s, and the host may send for it', () => {
    const h = new Harness();
    const [a, b] = h.startMatch(['Ann', 'Bob']);
    h.advance(1000);
    h.room.close(b);
    expect(a.last('note')).toEqual({ t: 'note', tribe: 1, what: 'dropped' });
    expect(a.last('players').players[1].status).toBe('dropped');
    h.send(a, { t: 'cmd', cmd: cmd(), as: 1 });
    h.advance(AI_TAKEOVER_MS - 200);
    expect(a.last('players').players[1].status).toBe('dropped');
    h.advance(300);
    expect(a.last('note')).toEqual({ t: 'note', tribe: 1, what: 'ai' });
    expect(a.last('players').players[1].status).toBe('ai');
    a.clear();
    h.send(a, { t: 'cmd', cmd: cmd(), as: 1 });
    h.advance(100);
    expect(a.all('turn').flatMap((t) => t.cmds)).toEqual([{ ...cmd(), player: 1, tick: expect.any(Number) }]);
  });

  it('a silent socket is dropped after 10 s', () => {
    const h = new Harness();
    const [a, b] = h.startMatch(['Ann', 'Bob']);
    h.advance(SILENT_DROP_MS + 100, 50, [b]);
    expect(b.closed).not.toBeNull();
    expect(a.last('players').players[1].status).toBe('dropped');
  });

  it('the host dropping passes the host on at once', () => {
    const h = new Harness();
    const [a, b] = h.startMatch(['Ann', 'Bob'], { ais: [1] });
    h.room.close(a);
    const p = b.last('players').players;
    expect(p[0]).toMatchObject({ status: 'dropped', host: false });
    expect(p[1].host).toBe(true);
    h.send(b, { t: 'cmd', cmd: cmd(), as: 2 });
    h.advance(100);
    expect(b.all('turn').flatMap((t) => t.cmds)).toHaveLength(1);
  });

  it('a rejoin gets the start, the whole turn log in chunks, then live turns; caughtUp takes control back', () => {
    const h = new Harness();
    const [a, b] = h.startMatch(['Ann', 'Bob']);
    const token = b.last('welcome').token;
    h.send(a, { t: 'cmd', cmd: cmd() });
    h.advance(100);
    h.room.close(b);
    h.advance(AI_TAKEOVER_MS + 200_000); // well past 2000 ticks
    const ticks = h.room.turnCount();
    expect(ticks).toBeGreaterThan(2000);
    const b2 = h.join('Bob', { token });
    expect(b2.last('welcome').slot).toBe(1);
    expect(b2.last('start').start).toEqual(a.last('start').start);
    const chunks = b2.all('turns');
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    let next = 0;
    const log: unknown[][] = [];
    for (const c of chunks) {
      expect(c.from).toBe(next);
      expect(c.turns.length).toBeLessThanOrEqual(2000);
      next += c.turns.length;
      log.push(...c.turns);
    }
    expect(next).toBe(ticks);
    expect(log).toEqual(a.all('turn').map((t) => t.cmds));
    // still the AI until caught up; the host's AI commands still count
    expect(b2.last('players').players[1].status).toBe('ai');
    h.send(b2, { t: 'cmd', cmd: cmd() });
    h.advance(100);
    expect(b2.last('turn').tick).toBe(ticks);
    expect(b2.all('turn').flatMap((t) => t.cmds)).toHaveLength(0);
    h.send(b2, { t: 'caughtUp' });
    expect(a.last('note')).toEqual({ t: 'note', tribe: 1, what: 'back' });
    expect(a.last('players').players[1].status).toBe('playing');
    b2.clear();
    h.send(a, { t: 'cmd', cmd: cmd(), as: 1 }); // the AI stops
    h.send(b2, { t: 'cmd', cmd: cmd({ units: [5] }) });
    h.advance(100);
    expect(b2.all('turn').flatMap((t) => t.cmds)).toEqual([{ ...cmd({ units: [5] }), player: 1, tick: expect.any(Number) }]);
  });

  it('a quick rejoin (before the AI) is back to playing at once', () => {
    const h = new Harness();
    const [a, b] = h.startMatch(['Ann', 'Bob']);
    const token = b.last('welcome').token;
    h.room.close(b);
    h.advance(5000);
    h.join('Bob', { token });
    expect(a.last('note').what).toBe('back');
    expect(a.last('players').players[1].status).toBe('playing');
  });

  it('leaving the match hands the tribe to the AI for good', () => {
    const h = new Harness();
    const [a, b] = h.startMatch(['Ann', 'Bob']);
    const token = b.last('welcome').token;
    h.send(b, { t: 'leaveMatch' });
    expect(a.last('note')).toEqual({ t: 'note', tribe: 1, what: 'left' });
    expect(a.last('players').players[1].status).toBe('left');
    expect(h.join('Bob', { token }).last('refused').reason).toBe('running');
    h.send(a, { t: 'cmd', cmd: cmd(), as: 1 });
    h.advance(100);
    expect(a.all('turn').flatMap((t) => t.cmds)).toHaveLength(1);
  });

  it('a player not loaded within 30 s counts as dropped and the match runs', () => {
    const h = new Harness();
    const a = h.join('Ann');
    const b = h.join('Bob');
    h.send(b, { t: 'ready', on: true });
    h.send(a, { t: 'start' });
    h.advance(3000);
    h.send(a, { t: 'loaded' });
    h.advance(LOAD_TIMEOUT_MS - 100);
    expect(a.last('lobby').lobby.phase).toBe('loading');
    expect(a.all('turn')).toHaveLength(0);
    h.advance(200);
    expect(a.last('lobby').lobby.phase).toBe('running');
    expect(a.last('players').players[1].status).toBe('dropped');
    h.send(b, { t: 'loaded' });
    expect(a.last('players').players[1].status).toBe('playing');
  });
});

describe('spectators', () => {
  it('a watcher gets the start and every turn, sends no commands, max 8', () => {
    const h = new Harness();
    const [a] = h.startMatch(['Ann']);
    h.advance(1000);
    const w = h.join('Watcher', { watch: true });
    expect(w.last('start').start).toEqual(a.last('start').start);
    expect(w.last('turns').turns).toHaveLength(h.room.turnCount());
    h.send(w, { t: 'cmd', cmd: cmd() });
    h.send(w, { t: 'pause' });
    h.advance(200);
    expect(w.all('turn').length).toBeGreaterThan(0);
    expect(w.all('turn').flatMap((t) => t.cmds)).toHaveLength(0);
    expect(w.all('paused')).toHaveLength(0);
    expect(a.last('lobby').lobby.spectators).toEqual(['Watcher']);
    for (let k = 0; k < 7; k++) h.join(`W${k}`, { watch: true });
    expect(h.join('W9', { watch: true }).last('refused').reason).toBe('full');
  });
});

describe('the end of a match', () => {
  it('ends when every player reports it, then back to the same lobby, settings kept, un-ready', () => {
    const h = new Harness();
    const [a, b] = h.startMatch(['Ann', 'Bob'], { ais: [2], seed: '77' });
    h.advance(1000);
    h.send(a, { t: 'backToLobby' }); // not yet: the match is running
    expect(a.last('lobby').lobby.phase).toBe('running');
    h.send(a, { t: 'ended', tick: 9, winner: 0 });
    expect(a.last('lobby').lobby.phase).toBe('running');
    h.send(b, { t: 'ended', tick: 9, winner: 0 });
    expect(a.last('lobby').lobby.phase).toBe('ended');
    const n = h.room.turnCount();
    h.advance(1000);
    expect(h.room.turnCount()).toBe(n);
    h.send(b, { t: 'backToLobby' });
    const v = a.last('lobby').lobby;
    expect(v.phase).toBe('lobby');
    expect(v.settings.seed).toBe('77');
    expect(v.slots.map((s) => s.kind)).toEqual(['human', 'human', 'ai', 'open']);
    expect(v.slots.every((s) => !s.ready)).toBe(true);
    // a rematch can start
    h.send(b, { t: 'ready', on: true });
    h.send(a, { t: 'start' });
    expect(a.last('lobby').lobby.phase).toBe('countdown');
  });
});

describe('expiry', () => {
  it('closes a lobby with nobody connected for 10 minutes', () => {
    const h = new Harness();
    const a = h.join('Ann');
    h.room.close(a);
    h.advance(EMPTY_CLOSE_MS - 1000, 1000);
    expect(h.room.isClosed()).toBe(false);
    h.advance(2000, 1000);
    expect(h.room.isClosed()).toBe(true);
    expect(h.join('Ann').last('refused').reason).toBe('closed');
  });

  it('keeps a running match with nobody connected for 10 minutes, then closes it', () => {
    const h = new Harness();
    const [a] = h.startMatch(['Ann']);
    h.room.close(a);
    h.advance(EMPTY_CLOSE_MS - 1000, 1000);
    expect(h.room.isClosed()).toBe(false);
    h.advance(2000, 1000);
    expect(h.room.isClosed()).toBe(true);
  });

  it('closes any lobby after 4 hours', () => {
    const h = new Harness();
    const a = h.join('Ann');
    h.advance(MAX_LOBBY_MS + 1000, 5000);
    expect(h.room.isClosed()).toBe(true);
    expect(a.last('closed').message).toMatch(/4 hours/);
  });

  it('ping round trips show in the lobby view', () => {
    const h = new Harness();
    const a = h.join('Ann');
    h.advance(2000, 50, [a]);
    const id = a.last('ping').id;
    h.t += 37;
    h.send(a, { t: 'pong', id });
    expect(h.room.view().slots[0].ping).toBe(37);
    h.advance(2000, 50, [a]);
    expect(a.last('lobby').lobby.slots[0].ping).toBe(37);
  });
});
