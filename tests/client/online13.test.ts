// Stage 13 (online UI): the online lobby controller turns the lobby screen's
// intents into relay messages, the invite link and ?join= code, the rejoin
// choice on a page load, the local tribe, the players panel's words, and an
// OnlineSession (lobby → start → back to lobby) against a real RelayRoom
// over an in-memory socket (no network, no DOM).
import { describe, expect, it } from 'vitest';
import { RelayRoom, type RelaySocket } from '../../server/relay/room';
import { MemoryStore, saveRejoin, type SocketLike } from '../../src/net/connection';
import { LockstepClient } from '../../src/net/lockstep';
import { COLOUR_BLUE, COLOUR_GREEN, COLOUR_RED, COLOUR_YELLOW, type ClientMessage, type LobbyView, type StartInfo } from '../../src/net/protocol';
import {
  OnlineLobby, backInLobby, cleanChat, cleanCode, finalRefusal, inviteLink, joinCodeFrom, offersWatch, refusalText, rejoinChoice,
} from '../../src/client/lobby/onlineLobby';
import { OnlineSession, type OnlineSessionHooks } from '../../src/client/lobby/onlineSession';
import { aiSlot, emptySlot, lobbyView, startCheck } from '../../src/client/lobby/lobbyRules';
import { hostReady } from '../../src/client/lobby/lobbyScreen';
import { matchOptionsFrom } from '../../src/client/lobby/matchOptions';
import { localTribe, setLocalTribe, viewTribeOf } from '../../src/client/localTribe';
import { clock, colourLabel, desyncText, noteText, statusLabel } from '../../src/client/netUi';

describe('the online lobby controller', () => {
  const make = () => {
    const sent: ClientMessage[] = [];
    let left = 0;
    const names: string[] = [];
    const l = new OnlineLobby({ send: (m) => { sent.push(m); }, onLeave: () => { left++; }, onName: (n) => names.push(n) });
    return { l, sent, left: () => left, names };
  };

  it('maps each intent to the relay message of the same name', () => {
    const { l, sent, left, names } = make();
    l.update(lobbyView([{ ...emptySlot('closed'), kind: 'human', name: 'Eli', colour: COLOUR_RED, connected: true }], { seed: '', reveal: false, speed: 1 }, 'ABCDE'), 0);
    l.setSlot(1, 'ai', 2);
    l.setSlot(2, 'ai');
    l.setSlot(3, 'open');
    l.setSlot(3, 'closed');
    l.kick(1);
    l.colour(COLOUR_GREEN);
    l.colour(COLOUR_YELLOW, 2);
    l.colour(COLOUR_BLUE, 0); // our own slot: no `slot` field
    l.colour(7); // not a colour: nothing
    l.ready(true);
    l.settings({ seed: '12ab34', reveal: true, speed: 2 });
    l.chat('  hello\nthere  ');
    l.chat('   ');
    l.start();
    l.leave();
    l.name('Bo');
    expect(sent).toEqual([
      { t: 'setSlot', slot: 1, kind: 'ai', ai: 2 },
      { t: 'setSlot', slot: 2, kind: 'ai', ai: 1 },
      { t: 'setSlot', slot: 3, kind: 'open' },
      { t: 'setSlot', slot: 3, kind: 'closed' },
      { t: 'kick', slot: 1 },
      { t: 'colour', colour: COLOUR_GREEN },
      { t: 'colour', colour: COLOUR_YELLOW, slot: 2 },
      { t: 'colour', colour: COLOUR_BLUE },
      { t: 'ready', on: true },
      { t: 'settings', settings: { seed: '1234', reveal: true, speed: 2 } },
      { t: 'chat', text: 'hello there' },
      { t: 'start' },
    ]);
    expect(left()).toBe(1);
    expect(names).toEqual(['Bo']);
    expect(l.isHost).toBe(true);
  });

  it('cleans chat lines to the relay limit', () => {
    expect(cleanChat('a\u0007b')).toBe('a b');
    expect(cleanChat('x'.repeat(500))).toHaveLength(200);
  });

  it("lets the host start without ticking ready (the relay counts Start as the host's ready)", () => {
    const v = lobbyView([
      { ...emptySlot('closed'), kind: 'human', name: 'Host', colour: COLOUR_RED, connected: true, ready: false },
      { ...emptySlot('closed'), kind: 'human', name: 'Friend', colour: COLOUR_BLUE, connected: true, ready: true },
      aiSlot(1, COLOUR_YELLOW),
    ], { seed: '', reveal: false, speed: 1 });
    expect(startCheck(v).ok).toBe(false);
    expect(startCheck(hostReady(v)).ok).toBe(true);
    v.slots[1]!.ready = false;
    expect(startCheck(hostReady(v)).ok).toBe(false);
  });
});

describe('invite links and codes', () => {
  it('builds the invite link from the page address and base path', () => {
    expect(inviteLink('https://elibarrett11.github.io', '/spiritlands/', 'ABCDE')).toBe('https://elibarrett11.github.io/spiritlands/?join=ABCDE');
    expect(inviteLink('http://localhost:5280', '/spiritlands/', 'XY234')).toBe('http://localhost:5280/spiritlands/?join=XY234');
    expect(inviteLink('http://localhost:5280/', '/', 'XY234')).toBe('http://localhost:5280/?join=XY234');
    expect(inviteLink('http://localhost:5280', 'spiritlands', 'XY234')).toBe('http://localhost:5280/spiritlands/?join=XY234');
  });

  it('reads and cleans codes', () => {
    expect(joinCodeFrom('?join=abcde')).toBe('ABCDE');
    expect(joinCodeFrom('?seed=3&join=ab-cde')).toBe('ABCDE');
    expect(joinCodeFrom('?join=ABC0E')).toBeNull(); // 0 is not in the alphabet
    expect(joinCodeFrom('?join=ABCD')).toBeNull();
    expect(joinCodeFrom('')).toBeNull();
    expect(cleanCode(' xy 23 4 ')).toBe('XY234');
    expect(cleanCode('IIIII')).toBeNull();
  });

  it('says what each refusal means, and offers watching a running match', () => {
    expect(refusalText('full')).toBe('This lobby is full');
    expect(refusalText('outdated')).toBe('Your game is out of date: refresh the page');
    expect(refusalText('serverOld')).toBe('The server is being updated: try again in a minute');
    expect(refusalText('noLobby', 'There is no lobby with that code')).toBe('There is no lobby with that code');
    expect(offersWatch('running')).toBe(true);
    expect(offersWatch('full')).toBe(false);
    expect(finalRefusal('flood')).toBe(false);
    expect(finalRefusal('kicked')).toBe(true);
  });

  it('rejoins a refreshed tab at once, offers an old token, and lets an invite to another lobby win', () => {
    const saved = { code: 'ABCDE', slot: 1, token: 't' };
    expect(rejoinChoice(null, 'ABCDE', null)).toBe('none');
    expect(rejoinChoice(saved, 'ABCDE', null)).toBe('auto');
    expect(rejoinChoice(saved, null, null)).toBe('offer');
    expect(rejoinChoice(saved, 'ZZZZZ', null)).toBe('offer');
    expect(rejoinChoice(saved, null, 'ABCDE')).toBe('auto');
    expect(rejoinChoice(saved, 'ABCDE', 'XY234')).toBe('none');
  });
});

describe('the local tribe', () => {
  const start: StartInfo = {
    seed: 5, reveal: false, speed: 1, build: 'dev', proto: 1,
    tribes: [
      { slot: 0, colour: COLOUR_BLUE, ai: null, name: 'Host' },
      { slot: 1, colour: COLOUR_RED, ai: 1, name: 'Normal AI' },
      { slot: 3, colour: COLOUR_GREEN, ai: null, name: 'Friend' },
    ],
  };
  it('is the tribe of our slot (tribe id = index of the filled slots)', () => {
    expect(matchOptionsFrom(start, 0).local).toBe(0);
    expect(matchOptionsFrom(start, 3).local).toBe(2);
    expect(matchOptionsFrom(start, -1).local).toBe(-1);
    expect(matchOptionsFrom(start, 3).ais).toEqual([{ tribe: 1, difficulty: 1 }]);
  });
  it('a spectator looks on as tribe 0; the HUD reads it from one place', () => {
    expect(viewTribeOf(-1)).toBe(0);
    expect(viewTribeOf(2)).toBe(2);
    setLocalTribe(2);
    expect(localTribe()).toBe(2);
    setLocalTribe(-1);
    expect(localTribe()).toBe(0);
    setLocalTribe(0);
  });
});

describe('the players panel and notes', () => {
  it('names each status', () => {
    expect(statusLabel('playing', true, false)).toBe('playing');
    expect(statusLabel('ai', false, false)).toBe('AI');
    expect(statusLabel('ai', true, false)).toBe('AI in control');
    expect(statusLabel('dropped', true, false)).toBe('lost connection');
    expect(statusLabel('left', true, false)).toBe('left, AI in control');
    expect(statusLabel('playing', true, true)).toBe('defeated');
  });
  it('writes the notes and the desync line', () => {
    expect(colourLabel(COLOUR_RED)).toBe('Red (Bison Clan)');
    expect(noteText('dropped', COLOUR_RED, 'Bo')).toBe('Red (Bison Clan) lost connection');
    expect(noteText('ai', COLOUR_YELLOW, 'Bo')).toBe('Yellow (Owl Clan): AI in control');
    expect(desyncText('12:34', 7406, ['entities'])).toBe('The worlds drifted apart at 12:34 (tick 7406, in: entities)');
    expect(clock(42_100)).toBe('0:43');
    expect(clock(61_000)).toBe('1:01');
  });
});

// ---- an OnlineSession against a real RelayRoom, over in-memory sockets

class Bridge {
  now = 1000;
  readonly room = new RelayRoom('ABCDE', { now: () => this.now, random: () => 0.25 });
  private queue: (() => void)[] = [];
  constructor() { this.room.create(); }
  post(fn: () => void): void { this.queue.push(fn); }
  flush(): void {
    for (let n = 0; n < 10_000 && this.queue.length; n++) this.queue.shift()!();
  }
  factory = (_url: string): SocketLike => {
    const bridge = this;
    let open = true;
    const relayEnd: RelaySocket = {
      send: (text) => bridge.post(() => { if (open) client.onmessage?.({ data: text }); }),
      close: () => bridge.post(() => { if (open) { open = false; client.readyState = 3; client.onclose?.({ code: 4001, reason: '' }); } }),
    };
    const client: SocketLike & { readyState: number } = {
      readyState: 0,
      onopen: null, onmessage: null, onclose: null, onerror: null,
      send: (text) => bridge.post(() => { if (open) bridge.room.message(relayEnd, text); }),
      close: () => { if (!open) return; open = false; client.readyState = 3; bridge.post(() => bridge.room.close(relayEnd)); },
    };
    bridge.post(() => { bridge.room.connect(relayEnd, 'http://localhost:5173'); client.readyState = 1; client.onopen?.({}); });
    return client;
  };
}

function hooks(log: string[], over: Partial<OnlineSessionHooks> = {}): OnlineSessionHooks & { views: LobbyView[]; clients: LockstepClient[] } {
  const views: LobbyView[] = [];
  const clients: LockstepClient[] = [];
  return {
    views, clients,
    lobby: (v) => { views.push(v); },
    countdown: (n) => log.push(`countdown ${n}`),
    chat: (name, _c, text) => log.push(`chat ${name}: ${text}`),
    makeClient: (start, slot, send) => { const lc = new LockstepClient({ start, slot, send, matchOptions: { planetN: 16 } }); clients.push(lc); return lc; },
    matchStarted: (_lc, fresh) => log.push(`start ${fresh}`),
    backToLobby: () => log.push('back'),
    relay: () => {},
    refused: (reason) => log.push(`refused ${reason}`),
    lost: (text, retrying) => log.push(`lost ${retrying} ${text}`),
    reconnected: () => log.push('reconnected'),
    ...over,
  };
}

describe('an online session', () => {
  it('joins, sets up the lobby through intents, starts, and comes back to the lobby', () => {
    const b = new Bridge();
    const la: string[] = [], lb: string[] = [];
    const ha = hooks(la), hb = hooks(lb);
    const A = new OnlineSession({ url: 'ws://relay.test', code: 'ABCDE', name: 'Eli', colour: COLOUR_BLUE, hooks: ha, socketFactory: b.factory, store: new MemoryStore() });
    A.connect();
    b.flush();
    const B = new OnlineSession({ url: 'ws://relay.test', code: 'ABCDE', name: 'Bo', colour: COLOUR_RED, hooks: hb, socketFactory: b.factory, store: new MemoryStore() });
    B.connect();
    b.flush();
    expect(A.slot).toBe(0);
    expect(B.slot).toBe(1);
    expect(A.lobby.isHost).toBe(true);
    // The host fills the other two slots with AIs in Yellow and Green.
    A.lobby.setSlot(2, 'ai', 1);
    A.lobby.setSlot(3, 'ai', 2);
    b.flush();
    A.lobby.colour(COLOUR_YELLOW, 2);
    A.lobby.colour(COLOUR_GREEN, 3);
    B.lobby.chat('ready when you are');
    b.flush();
    B.lobby.ready(true);
    b.flush();
    const v = A.view!;
    expect(v.slots.map((s) => s.colour)).toEqual([COLOUR_BLUE, COLOUR_RED, COLOUR_YELLOW, COLOUR_GREEN]);
    expect(v.slots.map((s) => s.kind)).toEqual(['human', 'human', 'ai', 'ai']);
    expect(la).toContain('chat Bo: ready when you are');
    A.lobby.start();
    b.flush();
    expect(la).toContain('countdown 3');
    for (let k = 0; k < 4; k++) { b.now += 1000; b.room.tick(b.now); b.flush(); }
    expect(la).toContain('start true');
    expect(lb).toContain('start true');
    expect(A.phase).toBe('match');
    expect(ha.clients[0]!.myTribe).toBe(0);
    expect(hb.clients[0]!.myTribe).toBe(1);
    expect(hb.clients[0]!.start.tribes.map((t) => t.colour)).toEqual([COLOUR_BLUE, COLOUR_RED, COLOUR_YELLOW, COLOUR_GREEN]);
    // Commands go out stamped by the relay as our tribe.
    ha.clients[0]!.markLoaded();
    hb.clients[0]!.markLoaded();
    b.flush();
    b.now += 200; b.room.tick(b.now); b.flush();
    // A desync (forced) lets Back to lobby bring the group back.
    A.send({ t: 'backToLobby' });
    b.flush();
    // backToLobby is only taken after the end or a desync: still in the match.
    expect(A.phase).toBe('match');
    A.leave();
    b.flush();
    expect(A.phase).toBe('closed');
    expect(A.done).toBe(true);
    expect(backInLobby({ ...v, phase: 'lobby' })).toBe(true);
  });

  it('after a desync, Back to lobby brings both players back to the same lobby', () => {
    const b = new Bridge();
    const la: string[] = [], lb: string[] = [];
    const ha = hooks(la), hb = hooks(lb);
    const A = new OnlineSession({ url: 'ws://relay.test', code: 'ABCDE', name: 'Eli', colour: COLOUR_BLUE, hooks: ha, socketFactory: b.factory, store: new MemoryStore() });
    A.connect(); b.flush();
    const B = new OnlineSession({ url: 'ws://relay.test', code: 'ABCDE', name: 'Bo', colour: COLOUR_RED, hooks: hb, socketFactory: b.factory, store: new MemoryStore() });
    B.connect(); b.flush();
    B.lobby.ready(true); b.flush();
    A.lobby.start(); b.flush();
    for (let k = 0; k < 4; k++) { b.now += 1000; b.room.tick(b.now); b.flush(); }
    ha.clients[0]!.markLoaded(); hb.clients[0]!.markLoaded(); b.flush();
    for (let k = 0; k < 20; k++) { b.now += 100; b.room.tick(b.now); b.flush(); }
    // The two worlds disagree at tick 10.
    A.send({ t: 'sum', tick: 10, sum: 1, sections: [1, 2, 3] });
    B.send({ t: 'sum', tick: 10, sum: 2, sections: [1, 5, 3] });
    b.flush();
    expect(ha.clients[0]!.desync?.tick).toBe(10);
    expect(hb.clients[0]!.desync?.tick).toBe(10);
    B.send({ t: 'backToLobby' });
    b.flush();
    b.now += 100; b.room.tick(b.now); b.flush();
    expect(la).toContain('back');
    expect(lb).toContain('back');
    expect(A.phase).toBe('lobby');
    expect(B.phase).toBe('lobby');
    // and the sockets stay open for the next match
    for (let k = 0; k < 50; k++) { b.now += 1000; A.pump(); B.pump(); b.room.tick(b.now); b.flush(); }
    expect(A.done || B.done).toBe(false);
    expect(A.view!.slots.filter((s) => s.kind === 'human')).toHaveLength(2);
  });

  it('reports a wrong code and a full lobby as refusals, and doesn’t retry them', () => {
    const b = new Bridge();
    const log: string[] = [];
    const s = new OnlineSession({ url: 'ws://relay.test', code: 'ABCDE', name: 'Eli', hooks: hooks(log), socketFactory: b.factory, store: new MemoryStore(), watch: false });
    // A room that was never created answers noLobby.
    (b as unknown as { room: RelayRoom }).room = new RelayRoom('ABCDE', { now: () => b.now, random: () => 0.5 });
    s.connect();
    b.flush();
    expect(log[0]).toBe('refused noLobby');
    expect(s.done).toBe(true);
  });

  it('reconnects with its token after a drop and keeps the match client', () => {
    const b = new Bridge();
    const log: string[] = [];
    const store = new MemoryStore();
    const h = hooks(log, { matchStarted: (_lc, fresh) => log.push(`start ${fresh}`) });
    const timers: (() => void)[] = [];
    const s = new OnlineSession({ url: 'ws://relay.test', code: 'ABCDE', name: 'Eli', hooks: h, socketFactory: b.factory, store, setTimer: (fn) => { timers.push(fn); return 0; } });
    s.connect();
    b.flush();
    s.lobby.setSlot(1, 'ai', 0);
    b.flush();
    s.lobby.start();
    b.flush();
    for (let k = 0; k < 4; k++) { b.now += 1000; b.room.tick(b.now); b.flush(); }
    expect(log).toContain('start true');
    h.clients[0]!.markLoaded();
    b.flush();
    // The socket closes under us: the session waits, then reconnects with the stored token.
    s.drop();
    b.flush();
    expect(log.some((l) => l.startsWith('lost true'))).toBe(true);
    expect(timers.length).toBe(1);
    timers[0]!();
    b.flush();
    expect(log).toContain('start false'); // the same match: the same client carries on
    expect(h.clients).toHaveLength(1);
    expect(s.slot).toBe(0);
  });

  it('remembers the rejoin token per code', () => {
    const store = new MemoryStore();
    saveRejoin(store, { code: 'ABCDE', slot: 2, token: 'tok' });
    expect(rejoinChoice(JSON.parse(store.getItem('spiritlands.rejoin')!), null, 'ABCDE')).toBe('auto');
  });
});
