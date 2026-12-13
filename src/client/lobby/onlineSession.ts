// Stage 13: one online session: the connection to a lobby on the relay, the
// lobby controller, and (once the relay sends `start`) the LockstepClient of
// the match. No DOM: the game screen (game.ts) gives it hooks and calls
// pump() every frame. Timers (for reconnecting) are injectable for tests.
//
//   connect ─ welcome, lobby ─▶ 'lobby' ─ countdown 3, 2, 1 ─ start ─▶ 'match'
//   'match' ─ lobby (phase lobby: after the end or a desync, someone pressed
//   Back to lobby) ─▶ 'lobby' again, the same connection
//
// A socket that closes without a refusal (the relay restarting, a wifi blip)
// is reconnected with the stored token, a few times with growing waits; the
// relay puts us back in our slot (in a match: the start message and the turn
// log again, and the same LockstepClient carries on: isSameMatch).

import { RelayConnection, type KeyValueStore, type SocketFactory } from '../../net/connection';
import type { LockstepClient } from '../../net/lockstep';
import type { ClientMessage, LobbyView, RefuseReason, RelayMessage, StartInfo } from '../../net/protocol';
import { OnlineLobby, backInLobby, finalRefusal, refusalText } from './onlineLobby';

export type OnlinePhase = 'connecting' | 'lobby' | 'match' | 'closed';

export interface OnlineSessionHooks {
  /** A lobby view to show (in the lobby phase). */
  lobby(view: LobbyView, mySlot: number): void;
  countdown(n: number): void;
  chat(name: string, colour: number, text: string): void;
  /** `start`: build the match's client (the game screen passes its per-tick hooks). */
  makeClient(start: StartInfo, slot: number, send: (m: ClientMessage, bulk?: boolean) => void): LockstepClient;
  /** The match begins (or, `fresh` false, a reconnect found the same match). */
  matchStarted(lc: LockstepClient, fresh: boolean): void;
  /** Back in the lobby after a match (the end or a desync). */
  backToLobby(view: LobbyView, mySlot: number): void;
  /** Every relay message in a match, after the LockstepClient has seen it (notes, players, pauses, desync). */
  relay(msg: RelayMessage): void;
  /** The relay said no (full, wrong code, running, outdated...). */
  refused(reason: RefuseReason, text: string): void;
  /** The connection is gone: `retrying` while reconnecting, else for good (with why). */
  lost(text: string, retrying: boolean): void;
  /** A reconnect worked. */
  reconnected(): void;
}

export interface OnlineSessionOptions {
  url: string;
  code: string;
  name: string;
  colour?: number;
  watch?: boolean;
  hooks: OnlineSessionHooks;
  socketFactory?: SocketFactory;
  store?: KeyValueStore;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
}

/** Waits between reconnect tries (ms); after the last one the session gives up. */
export const RECONNECT_WAITS = [500, 1000, 2000, 4000, 8000, 8000];

export class OnlineSession {
  readonly conn: RelayConnection;
  readonly lobby: OnlineLobby;
  phase: OnlinePhase = 'connecting';
  /** The relay's last lobby view. */
  view: LobbyView | null = null;
  /** The match's client (in the 'match' phase). */
  lc: LockstepClient | null = null;
  /** Set once we left or the relay refused or closed: no more reconnects. */
  done = false;
  private tries = 0;
  private timer: unknown = null;
  private everOpen = false;

  constructor(private o: OnlineSessionOptions) {
    this.conn = new RelayConnection({
      url: o.url, code: o.code, name: o.name, colour: o.colour, watch: o.watch,
      socketFactory: o.socketFactory, store: o.store,
    });
    this.lobby = new OnlineLobby({ send: (m) => this.conn.send(m), onLeave: () => this.leave() });
    this.conn.onMessage = (m) => this.onMessage(m);
    this.conn.onOpen = () => {
      if (this.everOpen && this.tries > 0) this.o.hooks.reconnected();
      this.everOpen = true;
    };
    this.conn.onClose = () => this.onClose();
  }

  get code(): string {
    return this.conn.code;
  }

  get slot(): number {
    return this.conn.slot;
  }

  get watching(): boolean {
    return !!this.o.watch;
  }

  connect(): void {
    this.conn.connect();
  }

  /** Every frame: lets queued messages out. */
  pump(): void {
    this.conn.pump();
  }

  /** Leave the lobby, or the match (the tribe goes to the AI, no rejoin). */
  leave(): void {
    if (this.done) return;
    this.done = true;
    this.cancelTimer();
    this.conn.leave(this.phase === 'match' && !this.watching);
    this.phase = 'closed';
  }

  /**
   * Close without telling the relay (a test hook: the relay counts it as a
   * drop). `stay` keeps it closed (no reconnect), as if the network were gone.
   */
  drop(stay = false): void {
    if (stay) {
      this.done = true;
      this.cancelTimer();
    }
    this.conn.close();
  }

  send(m: ClientMessage): boolean {
    return this.conn.send(m);
  }

  private onMessage(m: RelayMessage): void {
    const h = this.o.hooks;
    if (m.t === 'welcome') this.tries = 0;
    switch (m.t) {
      case 'lobby': {
        this.view = m.lobby;
        this.lobby.update(m.lobby, this.conn.slot);
        if (this.phase === 'match') {
          if (backInLobby(m.lobby)) {
            this.phase = 'lobby';
            this.lc = null;
            h.backToLobby(m.lobby, this.conn.slot);
          }
        } else if (m.lobby.phase === 'lobby' || m.lobby.phase === 'countdown' || !this.lc) {
          if (this.phase === 'connecting') this.phase = 'lobby';
          // A watcher (or a rejoiner) arriving mid-match gets `start` next: no lobby flash.
          if (m.lobby.phase === 'lobby' || m.lobby.phase === 'countdown') h.lobby(m.lobby, this.conn.slot);
        }
        return;
      }
      case 'countdown':
        h.countdown(m.n);
        return;
      case 'chat':
        h.chat(m.name, m.colour, m.text);
        return;
      case 'start': {
        if (this.lc && this.lc.isSameMatch(m.start)) {
          this.phase = 'match';
          h.matchStarted(this.lc, false);
          return;
        }
        this.lc = h.makeClient(m.start, this.conn.slot, (msg, bulk) => { this.conn.send(msg, bulk); });
        this.phase = 'match';
        h.matchStarted(this.lc, true);
        return;
      }
      case 'refused':
        if (finalRefusal(m.reason)) this.done = true;
        h.refused(m.reason, refusalText(m.reason, m.message));
        return;
      case 'closed':
        this.done = true;
        h.lost(m.message || 'The lobby has closed', false);
        return;
    }
    if (this.lc) this.lc.receive(m);
    h.relay(m);
  }

  private onClose(): void {
    if (this.done) {
      this.phase = 'closed';
      return;
    }
    if (this.tries >= RECONNECT_WAITS.length || !this.everOpen) {
      this.done = true;
      this.phase = 'closed';
      this.o.hooks.lost(this.everOpen ? 'Lost the connection to the relay' : "Couldn't reach the relay: check your connection and try again", false);
      return;
    }
    const wait = RECONNECT_WAITS[this.tries++]!;
    this.o.hooks.lost('Connection lost: reconnecting…', true);
    const set = this.o.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    this.timer = set(() => {
      this.timer = null;
      if (!this.done) this.conn.reconnect();
    }, wait);
  }

  private cancelTimer(): void {
    if (this.timer === null) return;
    const clear = this.o.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
    clear(this.timer);
    this.timer = null;
  }
}
