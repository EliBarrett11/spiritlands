// Stage 13: the client's WebSocket to the relay (server/relay/room.ts).
//
// No DOM beyond what is injected: the socket factory (default: the browser's
// WebSocket), the key-value store for the rejoin token (default: localStorage)
// and the clock (default: performance.now) can all be swapped, so the tests
// run it over a fake network. It owns no timers: the game loop calls pump()
// every frame to let queued messages out.
//
// What it does:
// - createLobby(url): POST {http(s) url}/lobby, answers the new code.
// - connect(): opens {ws(s) url}/lobby/CODE, sends `hello` (PROTOCOL_VERSION,
//   BUILD_ID, the name, and the rejoin token if one is stored for this code).
// - Answers the relay's `ping` with `pong` at once.
// - Keeps `{ code, slot, token }` in the store on `welcome` (not for
//   spectators), and forgets it on `refused` (kicked, no lobby, closed...),
//   `closed`, and leave().
// - Paces what it sends: the relay drops more than 30 messages a second from
//   one socket and closes a socket that does so 3 seconds running. A host
//   running 3 AI tribes can produce 20 to 30 commands on one tick (they all
//   think on the same ticks), so sends above SEND_PER_SECOND in any second
//   wait in a queue (bulk ones, the AI's commands, after everything else).

import { BUILD_ID } from './build';
import {
  MAX_MESSAGES_PER_SECOND,
  PROTOCOL_VERSION,
  type ClientMessage,
  type RefuseReason,
  type RelayMessage,
} from './protocol';

/** What the connection needs from a WebSocket (the browser's fits). */
export interface SocketLike {
  readonly readyState: number;
  send(text: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number; reason: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export type SocketFactory = (url: string) => SocketLike;

/** The part of Storage the rejoin token needs (localStorage fits; tests use MemoryStore). */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export class MemoryStore implements KeyValueStore {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

/** Where a page refresh finds its way back into the same slot. */
export interface RejoinInfo {
  code: string;
  slot: number;
  token: string;
}

export const REJOIN_KEY = 'spiritlands.rejoin';

export function loadRejoin(store: KeyValueStore): RejoinInfo | null {
  try {
    const raw = store.getItem(REJOIN_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<RejoinInfo>;
    if (typeof v.code !== 'string' || typeof v.slot !== 'number' || typeof v.token !== 'string') return null;
    return { code: v.code, slot: v.slot, token: v.token };
  } catch {
    return null;
  }
}

export function saveRejoin(store: KeyValueStore, info: RejoinInfo): void {
  try {
    store.setItem(REJOIN_KEY, JSON.stringify(info));
  } catch {
    // storage full or blocked: no rejoin after a refresh, nothing worse
  }
}

export function clearRejoin(store: KeyValueStore): void {
  try {
    store.removeItem(REJOIN_KEY);
  } catch {
    // as above
  }
}

/** The relay's base URL as http(s) (for POST /lobby), from ws(s) or http(s). No trailing slash. */
export function httpUrl(relay: string): string {
  return relay.replace(/^ws(s?):\/\//i, 'http$1://').replace(/\/+$/, '');
}

/** The relay's base URL as ws(s), from ws(s) or http(s). No trailing slash. */
export function wsUrl(relay: string): string {
  return relay.replace(/^http(s?):\/\//i, 'ws$1://').replace(/\/+$/, '');
}

export type FetchLike = (url: string, init: { method: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Asks the relay for a new lobby: POST {url}/lobby → { code }. Throws with a readable message on failure. */
export async function createLobby(relay: string, fetchFn: FetchLike = (u, i) => fetch(u, i)): Promise<string> {
  let res: Awaited<ReturnType<FetchLike>>;
  try {
    res = await fetchFn(`${httpUrl(relay)}/lobby`, { method: 'POST' });
  } catch {
    throw new Error("Couldn't reach the relay: check your connection and try again");
  }
  if (!res.ok) throw new Error(`The relay refused to make a lobby (${res.status})`);
  const body = (await res.json()) as { code?: unknown };
  if (typeof body.code !== 'string') throw new Error('The relay sent a strange answer');
  return body.code;
}

/** Messages sent in any one second, at most (the relay allows MAX_MESSAGES_PER_SECOND; the rest is margin for jitter). */
export const SEND_PER_SECOND = MAX_MESSAGES_PER_SECOND - 8;
/** A bulk queue longer than this drops its oldest entries (stale AI commands are worse than none). */
export const MAX_BULK_QUEUE = 120;

const WS_OPEN = 1;

export type ConnectionState = 'idle' | 'connecting' | 'open' | 'closed';

export interface RelayConnectionOptions {
  /** The relay, ws(s):// or http(s):// (the client agent picks it: VITE_RELAY_URL, ?relay=...). */
  url: string;
  code: string;
  name: string;
  colour?: number;
  /** Join as a spectator. */
  watch?: boolean;
  /** Default BUILD_ID. */
  build?: string;
  /** Default PROTOCOL_VERSION (tests send others). */
  proto?: number;
  /** Default: the browser's WebSocket. */
  socketFactory?: SocketFactory;
  /** Default: localStorage (or a MemoryStore where there is none). */
  store?: KeyValueStore;
  /** Send the stored token for this code in `hello` (rejoin). Default true. */
  useToken?: boolean;
  /** Milliseconds, any origin. Default performance.now. */
  now?: () => number;
}

function defaultStore(): KeyValueStore {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // blocked storage (privacy settings)
  }
  return new MemoryStore();
}

function defaultFactory(url: string): SocketLike {
  return new WebSocket(url) as unknown as SocketLike;
}

export class RelayConnection {
  readonly url: string;
  readonly code: string;
  readonly store: KeyValueStore;
  state: ConnectionState = 'idle';
  /** From `welcome`: my slot (-1 a spectator), and the rejoin token. */
  slot = -2;
  token = '';
  /** The last refusal, if any (show `message`). */
  refused: { reason: RefuseReason; message: string } | null = null;
  /** The last `closed` message from the relay (lobby expired), if any. */
  closedMessage: string | null = null;
  /** The socket's close code and reason, once closed. */
  closeCode = 0;
  closeReason = '';
  /** Every relay message, after the connection's own handling (ping, welcome...). */
  onMessage: ((msg: RelayMessage) => void) | null = null;
  onOpen: (() => void) | null = null;
  onClose: ((code: number, reason: string) => void) | null = null;
  /** Messages sent and dropped (bulk queue overflow), for the debug HUD and tests. */
  sentCount = 0;
  droppedBulk = 0;
  /** The most messages waiting at once. */
  maxQueued = 0;

  private opts: RelayConnectionOptions;
  private socket: SocketLike | null = null;
  private now: () => number;
  private sentAt: number[] = [];
  private queue: string[] = [];
  private bulk: string[] = [];

  constructor(opts: RelayConnectionOptions) {
    this.opts = opts;
    this.url = opts.url;
    this.code = opts.code.toUpperCase();
    this.store = opts.store ?? defaultStore();
    this.now = opts.now ?? (() => performance.now());
  }

  /** Opens the socket and sends `hello` once it is open. Calling it again (after a close) reconnects with the token. */
  connect(): void {
    if (this.state === 'connecting' || this.state === 'open') return;
    this.state = 'connecting';
    this.refused = null;
    this.queue = [];
    this.bulk = [];
    const factory = this.opts.socketFactory ?? defaultFactory;
    const socket = factory(`${wsUrl(this.url)}/lobby/${this.code}`);
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.state = 'open';
      this.sendHello();
      this.onOpen?.();
    };
    socket.onmessage = (ev) => {
      if (this.socket !== socket || typeof ev.data !== 'string') return;
      let msg: RelayMessage;
      try {
        msg = JSON.parse(ev.data) as RelayMessage;
      } catch {
        return;
      }
      if (typeof msg !== 'object' || msg === null || typeof msg.t !== 'string') return;
      this.handle(msg);
    };
    socket.onclose = (ev) => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.state = 'closed';
      this.closeCode = ev.code;
      this.closeReason = ev.reason;
      this.onClose?.(ev.code, ev.reason);
    };
    socket.onerror = () => {
      // a close event follows
    };
  }

  /** The same as connect() after a drop: hello carries the stored token, so the relay puts us back in our slot. */
  reconnect(): void {
    if (this.socket) this.dropSocket();
    this.state = 'idle';
    this.connect();
  }

  /**
   * Sends a message (queued if over the rate). `bulk` (the host's AI commands)
   * goes after everything else. False if the socket isn't open.
   */
  send(msg: ClientMessage, bulk = false): boolean {
    if (this.state !== 'open' || !this.socket) return false;
    const text = JSON.stringify(msg);
    if (bulk) {
      this.bulk.push(text);
      if (this.bulk.length > MAX_BULK_QUEUE) {
        this.bulk.shift();
        this.droppedBulk++;
      }
    } else this.queue.push(text);
    this.pump();
    return true;
  }

  /** Lets queued messages out, within the rate. Call every frame. */
  pump(): void {
    const s = this.socket;
    if (!s || this.state !== 'open') return;
    const now = this.now();
    while (this.sentAt.length > 0 && now - this.sentAt[0]! >= 1000) this.sentAt.shift();
    this.maxQueued = Math.max(this.maxQueued, this.queue.length + this.bulk.length);
    while (this.sentAt.length < SEND_PER_SECOND && (this.queue.length > 0 || this.bulk.length > 0)) {
      const text = this.queue.length > 0 ? this.queue.shift()! : this.bulk.shift()!;
      if (s.readyState !== WS_OPEN) return;
      try {
        s.send(text);
      } catch {
        return;
      }
      this.sentAt.push(now);
      this.sentCount++;
    }
  }

  /** Messages waiting for the rate. */
  get queued(): number {
    return this.queue.length + this.bulk.length;
  }

  /** Leave the lobby (or, in a match, `leaveMatch`: the tribe goes to the AI) and forget the rejoin token. */
  leave(inMatch = false): void {
    if (this.state === 'open' && this.socket) {
      try {
        this.socket.send(JSON.stringify({ t: inMatch ? 'leaveMatch' : 'leave' } satisfies ClientMessage));
      } catch {
        // closing anyway
      }
    }
    clearRejoin(this.store);
    this.close();
  }

  /** Closes the socket without telling the relay anything (it counts as a drop; the token stays for a rejoin). */
  close(): void {
    if (!this.socket) {
      this.state = 'closed';
      return;
    }
    this.dropSocket();
    this.state = 'closed';
    this.onClose?.(1000, 'closed');
  }

  private dropSocket(): void {
    const s = this.socket;
    if (!s) return;
    this.socket = null;
    s.onopen = s.onmessage = s.onclose = s.onerror = null;
    try {
      s.close(1000, 'bye');
    } catch {
      // already closed
    }
  }

  private sendHello(): void {
    const saved = loadRejoin(this.store);
    const token = this.opts.useToken !== false && saved && saved.code === this.code ? saved.token : undefined;
    const hello: ClientMessage = {
      t: 'hello',
      proto: this.opts.proto ?? PROTOCOL_VERSION,
      build: this.opts.build ?? BUILD_ID,
      name: this.opts.name,
      ...(token ? { token } : {}),
      ...(this.opts.colour !== undefined ? { colour: this.opts.colour } : {}),
      ...(this.opts.watch ? { watch: true } : {}),
    };
    this.socket?.send(JSON.stringify(hello));
    this.sentAt.push(this.now());
    this.sentCount++;
  }

  private handle(msg: RelayMessage): void {
    switch (msg.t) {
      case 'ping':
        // straight out, ahead of the queue: the round trip is the ping shown to everyone
        try {
          this.socket?.send(JSON.stringify({ t: 'pong', id: msg.id } satisfies ClientMessage));
          this.sentAt.push(this.now());
          this.sentCount++;
        } catch {
          // closing
        }
        break;
      case 'welcome':
        this.slot = msg.slot;
        this.token = msg.token;
        if (msg.slot >= 0 && msg.token) saveRejoin(this.store, { code: msg.code, slot: msg.slot, token: msg.token });
        break;
      case 'refused':
        this.refused = { reason: msg.reason, message: msg.message };
        // a refused token (closed lobby, kicked, no lobby) is no use any more
        if (msg.reason !== 'flood' && msg.reason !== 'origin') {
          const saved = loadRejoin(this.store);
          if (saved && saved.code === this.code) clearRejoin(this.store);
        }
        break;
      case 'closed': {
        this.closedMessage = msg.message;
        const saved = loadRejoin(this.store);
        if (saved && saved.code === this.code) clearRejoin(this.store);
        break;
      }
    }
    this.onMessage?.(msg);
  }
}
