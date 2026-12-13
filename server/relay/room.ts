// Stage 13: one lobby of the relay, and the match played in it.
//
// The whole lobby and lockstep logic, with no Cloudflare or Node imports:
// worker.ts (a Durable Object) and dev.ts (a local ws server) are thin adapters
// that feed it sockets, messages and a clock. Time comes only from the injected
// now() (and tick(nowMs)), randomness only from the injected random(), so the
// tests drive it with fake sockets and a fake clock.
//
// The rules are in docs/prompts/stage-13-online-lobbies-and-four-tribes.md
// (Parts 4 to 8) and the design in docs/notes/stage-13-relay.md.

import type { Command, CommandPayload } from '../../src/sim/commands';
import {
  AI_TAKEOVER_MS,
  CHAT_LINES,
  CODE_ALPHABET,
  CODE_LENGTH,
  COLOUR_COUNT,
  COUNTDOWN_SECONDS,
  EMPTY_CLOSE_MS,
  FLOOD_CLOSE_SECONDS,
  LOAD_TIMEOUT_MS,
  LOBBY_HOLD_MS,
  MAX_LOBBY_MS,
  MAX_MESSAGE_BYTES,
  MAX_MESSAGES_PER_SECOND,
  MAX_PLAYERS,
  MAX_SPECTATORS,
  PAUSE_MS,
  PAUSES_PER_PLAYER,
  PING_EVERY_MS,
  PROTOCOL_VERSION,
  REFUSE_MESSAGES,
  SILENT_DROP_MS,
  SUM_EVERY,
  TURNS_CHUNK,
  type LobbySettings,
  type LobbyView,
  type PlayerView,
  type RefuseReason,
  type RelayMessage,
  type SlotKind,
  type StartInfo,
  type SumReport,
  type TribeStatus,
} from '../../src/net/protocol';
import { relayValidCommand } from './validate';

// TODO(stage 13 merge): replace with `validCommand` from src/sim/commands.ts.
const validCommand: (cmd: unknown) => cmd is CommandPayload = relayValidCommand;

/** What the room needs from a WebSocket. */
export interface RelaySocket {
  send(text: string): void;
  close(code?: number, reason?: string): void;
}

export interface RoomDeps {
  /** Milliseconds, any fixed origin. */
  now(): number;
  /** Uniform in [0, 1). Adapters use crypto.getRandomValues. */
  random(): number;
}

/** The only page origins allowed to use the relay. */
export function originAllowed(origin: string | null | undefined): boolean {
  if (!origin) return false;
  if (origin === 'https://elibarrett11.github.io') return true;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(origin);
}

export function makeCode(random: () => number): string {
  let code = '';
  for (let k = 0; k < CODE_LENGTH; k++) code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  return code;
}

export function validCode(code: string): boolean {
  if (code.length !== CODE_LENGTH) return false;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return false;
  return true;
}

/** WebSocket close codes the relay uses (4000+ are free for applications). */
export const CLOSE_REFUSED = 4001;
export const CLOSE_SILENT = 4002;
export const CLOSE_ROOM = 4003;
export const CLOSE_LEFT = 1000;

const AI_NAMES = ['Easy AI', 'Normal AI', 'Hard AI'];
const TOKEN_ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Most turns emitted in one tick() call; further behind than this, the clock skips ahead. */
const MAX_CATCHUP_TURNS = 100;
/** A `turns` message stops growing past about this many characters, even under TURNS_CHUNK ticks. */
const TURNS_CHUNK_CHARS = 256 * 1024;
/** Decided checksum ticks kept for late reporters (a rejoining client), oldest dropped first. */
const MAX_DECIDED = 20_000;
/** Ticks waiting for reports kept at most (about 10 minutes at 2x). */
const MAX_PENDING_SUMS = 1_200;
const MAX_NAME = 20;
const MAX_CHAT = 200;

interface Client {
  socket: RelaySocket;
  joined: boolean;
  name: string;
  /** The lobby slot, -1 for a spectator or before hello. */
  slot: number;
  spectator: boolean;
  lastHeard: number;
  // rate limit: the current one-second window
  winStart: number;
  winCount: number;
  winOver: boolean;
  floodStreak: number;
  // pings
  pingId: number;
  pingAt: number;
  rtt: number;
}

interface Slot {
  kind: SlotKind;
  name: string;
  colour: number;
  ai: number;
  ready: boolean;
  /** A human's rejoin token, null once they leave. */
  token: string | null;
  client: Client | null;
  /** When a human's socket went (lobby hold), -1 while connected. */
  goneAt: number;
}

interface Match {
  start: StartInfo;
  /** slot -> tribe id, -1 for none. */
  tribeOfSlot: number[];
  status: TribeStatus[];
  droppedAt: number[];
  loaded: boolean[];
  loadingSince: number;
  /** When the next turn is due (running, not paused). */
  nextDue: number;
  log: Command[][];
  pending: Command[];
  paused: { by: number; until: number } | null;
  pausesLeft: number[];
  /** Reports per tick not yet decided. */
  sums: Map<number, Map<number, SumReport>>;
  /** Decided ticks: the reports that agreed (first one is the reference). */
  decided: Map<number, SumReport[]>;
  desync: { tick: number; sums: SumReport[] } | null;
  ends: Map<number, { tick: number; winner: number }>;
  result: { tick: number; winner: number } | null;
}

type Phase = LobbyView['phase'];

type Msg = Record<string, unknown>;

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);

export class RelayRoom {
  readonly code: string;
  private deps: RoomDeps;
  private created = false;
  private closed = false;
  private createdAt = 0;
  private lastConnectedAt = 0;
  private build: string | null = null;
  private host = -1;
  private phase: Phase = 'lobby';
  private slots: Slot[] = [];
  private settings: LobbySettings = { seed: '', reveal: false, speed: 1 };
  private chat: { name: string; colour: number; text: string }[] = [];
  private clients = new Map<RelaySocket, Client>();
  private lastPingAt = 0;
  private countdownAt = 0;
  private countdownNext = 0;
  private match: Match | null = null;
  private lastLobbyText = '';
  private lastPlayersText = '';

  constructor(code: string, deps: RoomDeps) {
    this.code = code;
    this.deps = deps;
    for (let s = 0; s < MAX_PLAYERS; s++) this.slots.push(emptySlot('open'));
  }

  // --- lifecycle (for the adapters)

  /** Marks the lobby made (POST /lobby). False if it is already in use. */
  create(): boolean {
    if (this.created && !this.closed) return false;
    const now = this.deps.now();
    this.created = true;
    this.createdAt = now;
    this.lastConnectedAt = now;
    this.lastPingAt = now;
    return true;
  }

  inUse(): boolean {
    return this.created && !this.closed;
  }

  isClosed(): boolean {
    return this.closed;
  }

  socketCount(): number {
    return this.clients.size;
  }

  connect(socket: RelaySocket, origin: string | null | undefined): void {
    const now = this.deps.now();
    if (!originAllowed(origin)) {
      this.refuseSocket(socket, 'origin');
      return;
    }
    this.clients.set(socket, {
      socket,
      joined: false,
      name: '',
      slot: -1,
      spectator: false,
      lastHeard: now,
      winStart: now,
      winCount: 0,
      winOver: false,
      floodStreak: 0,
      pingId: 0,
      pingAt: 0,
      rtt: -1,
    });
  }

  message(socket: RelaySocket, text: string): void {
    const c = this.clients.get(socket);
    if (!c) return;
    const now = this.deps.now();
    c.lastHeard = now;
    if (!this.rateOk(c, now)) return;
    if (byteLength(text) > MAX_MESSAGE_BYTES) return;
    let m: unknown;
    try {
      m = JSON.parse(text);
    } catch {
      return;
    }
    if (typeof m !== 'object' || m === null || Array.isArray(m)) return;
    const msg = m as Msg;
    if (typeof msg.t !== 'string') return;
    if (!c.joined) {
      if (msg.t === 'hello') this.onHello(c, msg);
      return;
    }
    this.dispatch(c, msg, now);
  }

  close(socket: RelaySocket): void {
    const c = this.clients.get(socket);
    if (!c) return;
    this.clients.delete(socket);
    if (!c.joined) return;
    const now = this.deps.now();
    if (c.spectator) {
      this.broadcastLobby();
      return;
    }
    const slot = this.slots[c.slot];
    if (!slot || slot.client !== c) return;
    slot.client = null;
    slot.goneAt = now;
    if (this.phase === 'lobby' || this.phase === 'countdown') {
      slot.ready = false;
      if (this.phase === 'countdown') this.cancelCountdown();
    } else if (this.match) {
      const tribe = this.match.tribeOfSlot[c.slot];
      if (tribe >= 0 && this.match.status[tribe] === 'playing') this.dropTribe(tribe, now);
    }
    this.ensureHost();
    if (this.match) {
      this.evaluateSums();
      this.checkEnded();
    }
    this.broadcastLobby();
    this.broadcastPlayers();
  }

  tick(nowMs: number = this.deps.now()): void {
    if (this.closed) return;
    const now = nowMs;
    // expiry
    if (this.created && now - this.createdAt >= MAX_LOBBY_MS) {
      this.closeRoom('This lobby was open for 4 hours and has closed');
      return;
    }
    if (this.clients.size > 0) this.lastConnectedAt = now;
    else if (this.created && now - this.lastConnectedAt >= EMPTY_CLOSE_MS) {
      this.closeRoom('This lobby closed after 10 minutes with nobody in it');
      return;
    }
    // silent sockets
    for (const c of [...this.clients.values()]) {
      if (now - c.lastHeard >= SILENT_DROP_MS) {
        closeQuietly(c.socket, CLOSE_SILENT, 'silent');
        this.close(c.socket);
      }
    }
    // pings
    if (now - this.lastPingAt >= PING_EVERY_MS) {
      this.lastPingAt = now;
      for (const c of this.clients.values()) {
        if (!c.joined) continue;
        c.pingId++;
        c.pingAt = now;
        this.send(c, { t: 'ping', id: c.pingId });
      }
      this.broadcastLobby();
      this.broadcastPlayers();
    }
    // lobby holds
    if (this.phase === 'lobby') {
      let changed = false;
      for (const s of this.slots) {
        if (s.kind === 'human' && !s.client && s.goneAt >= 0 && now - s.goneAt >= LOBBY_HOLD_MS) {
          Object.assign(s, emptySlot('open'));
          changed = true;
        }
      }
      if (changed) {
        this.unreadyAll();
        this.ensureHost();
        this.broadcastLobby();
      }
    }
    // countdown
    if (this.phase === 'countdown') {
      while (this.countdownNext >= 1 && now - this.countdownAt >= (COUNTDOWN_SECONDS - this.countdownNext) * 1000) {
        this.broadcast({ t: 'countdown', n: this.countdownNext });
        this.countdownNext--;
      }
      if (now - this.countdownAt >= COUNTDOWN_SECONDS * 1000) this.beginMatch(now);
    }
    const m = this.match;
    if (!m) return;
    // loading timeout
    if (this.phase === 'loading' && now - m.loadingSince >= LOAD_TIMEOUT_MS) {
      for (let t = 0; t < m.status.length; t++) {
        if (m.start.tribes[t].ai === null && !m.loaded[t] && m.status[t] === 'playing') this.dropTribe(t, now);
      }
      this.startRunning(now);
    }
    // AI takeover
    let changed = false;
    for (let t = 0; t < m.status.length; t++) {
      if (m.status[t] === 'dropped' && now - m.droppedAt[t] >= AI_TAKEOVER_MS) {
        m.status[t] = 'ai';
        this.broadcast({ t: 'note', tribe: t, what: 'ai' });
        changed = true;
      }
    }
    if (changed) this.broadcastPlayers();
    // pause expiry
    if (m.paused && now >= m.paused.until) this.unpause(-1, now);
    // turns
    if (this.phase === 'running' && !m.paused && !m.desync) {
      const period = 100 / Math.max(1, m.start.speed);
      let n = 0;
      while (m.nextDue <= now && n < MAX_CATCHUP_TURNS) {
        this.emitTurn(m);
        m.nextDue += period;
        n++;
      }
      if (m.nextDue <= now) m.nextDue = now + period;
    }
  }

  // --- lobby view (also for tests)

  view(): LobbyView {
    return {
      code: this.code,
      host: this.host,
      slots: this.slots.map((s) => ({
        kind: s.kind,
        name: s.name,
        colour: s.colour,
        ai: s.ai,
        ready: s.ready,
        ping: s.client ? s.client.rtt : -1,
        connected: s.client !== null,
      })),
      settings: { ...this.settings },
      phase: this.phase,
      spectators: [...this.clients.values()].filter((c) => c.joined && c.spectator).map((c) => c.name),
    };
  }

  players(): PlayerView[] {
    const m = this.match;
    if (!m) return [];
    return m.start.tribes.map((tr, t) => {
      const client = this.slots[tr.slot].client;
      return {
        tribe: t,
        status: m.status[t],
        ping: tr.ai === null && client ? client.rtt : -1,
        host: tr.slot === this.host,
      };
    });
  }

  /** The turn log so far (tests). */
  turnCount(): number {
    return this.match ? this.match.log.length : 0;
  }

  /** The reports kept for the desync tick, or null (tests and logs). */
  desyncReport(): { tick: number; sums: SumReport[] } | null {
    return this.match?.desync ?? null;
  }

  // --- hello

  private onHello(c: Client, m: Msg): void {
    if (!isInt(m.proto) || typeof m.build !== 'string') return;
    if (m.proto < PROTOCOL_VERSION) return this.refuse(c, 'outdated');
    if (m.proto > PROTOCOL_VERSION) return this.refuse(c, 'serverOld');
    if (this.closed) return this.refuse(c, 'closed');
    if (!this.created) return this.refuse(c, 'noLobby');
    const build = m.build.slice(0, 64);
    if (this.build !== null && build !== this.build) return this.refuse(c, 'build');
    c.name = cleanText(typeof m.name === 'string' ? m.name : '', MAX_NAME) || 'Player';
    const now = this.deps.now();

    // rejoin a held slot
    if (typeof m.token === 'string' && m.token !== '') {
      const s = this.slots.findIndex((sl) => sl.kind === 'human' && sl.token === m.token);
      if (s >= 0) {
        const slot = this.slots[s];
        if (slot.client && slot.client !== c) {
          const old = slot.client;
          this.clients.delete(old.socket);
          closeQuietly(old.socket, CLOSE_LEFT, 'replaced');
        }
        this.build ??= build;
        c.slot = s;
        slot.client = c;
        slot.goneAt = -1;
        slot.name = c.name;
        const mt = this.match;
        if (mt) {
          const tribe = mt.tribeOfSlot[s];
          if (tribe >= 0 && mt.status[tribe] === 'dropped') {
            mt.status[tribe] = 'playing';
            this.broadcast({ t: 'note', tribe, what: 'back' }); // to the others (c isn't joined yet)
          }
        }
        this.ensureHost();
        c.joined = true;
        this.send(c, { t: 'welcome', slot: s, token: slot.token ?? '', code: this.code });
        this.sendCatchUp(c);
        this.broadcastLobby();
        this.broadcastPlayers();
        return;
      }
    }

    // watch
    const running = this.phase !== 'lobby';
    if (m.watch === true) {
      const watching = [...this.clients.values()].filter((x) => x.joined && x.spectator).length;
      if (watching >= MAX_SPECTATORS) return this.refuse(c, 'full');
      this.build ??= build;
      c.joined = true;
      c.spectator = true;
      c.slot = -1;
      this.send(c, { t: 'welcome', slot: -1, token: '', code: this.code });
      this.sendCatchUp(c);
      this.broadcastLobby();
      return;
    }
    if (running) return this.refuse(c, 'running');

    // a new player takes the first open slot
    const s = this.slots.findIndex((sl) => sl.kind === 'open');
    if (s < 0) return this.refuse(c, 'full');
    this.build ??= build;
    const slot = this.slots[s];
    const wanted = isInt(m.colour) ? m.colour : -1;
    Object.assign(slot, {
      kind: 'human',
      name: c.name,
      colour: this.colourFree(wanted, s) ? wanted : this.firstFreeColour(s),
      ai: -1,
      ready: false,
      token: this.makeToken(),
      client: c,
      goneAt: -1,
    } satisfies Slot);
    c.slot = s;
    this.lastConnectedAt = now;
    this.unreadyAll();
    this.ensureHost();
    c.joined = true;
    this.send(c, { t: 'welcome', slot: s, token: slot.token ?? '', code: this.code });
    this.sendCatchUp(c);
    this.broadcastLobby();
  }

  /** Chat history, and for a match: start, the turn log, players, pause and desync. */
  private sendCatchUp(c: Client): void {
    for (const line of this.chat) this.send(c, { t: 'chat', ...line });
    this.send(c, { t: 'lobby', lobby: this.view() });
    const m = this.match;
    if (!m) return;
    this.send(c, { t: 'start', start: m.start });
    let from = 0;
    while (from < m.log.length) {
      const turns: Command[][] = [];
      let chars = 0;
      while (from + turns.length < m.log.length && turns.length < TURNS_CHUNK) {
        const turn = m.log[from + turns.length];
        turns.push(turn);
        chars += 3 + (turn.length === 0 ? 0 : JSON.stringify(turn).length);
        if (chars >= TURNS_CHUNK_CHARS) break;
      }
      this.send(c, { t: 'turns', from, turns });
      from += turns.length;
    }
    this.send(c, { t: 'players', players: this.players() });
    if (m.paused) {
      this.send(c, {
        t: 'paused',
        by: m.paused.by,
        ms: Math.max(0, m.paused.until - this.deps.now()),
        left: [...m.pausesLeft],
      });
    }
    if (m.desync) this.send(c, { t: 'desync', tick: m.desync.tick, sums: m.desync.sums });
  }

  // --- messages after hello

  private dispatch(c: Client, m: Msg, now: number): void {
    switch (m.t) {
      case 'ping':
        if (isInt(m.id)) this.send(c, { t: 'pong', id: m.id });
        return;
      case 'pong':
        if (m.id === c.pingId && c.pingAt > 0) c.rtt = Math.max(0, now - c.pingAt);
        return;
      case 'chat':
        return this.onChat(c, m);
      case 'leave':
        return this.onLeave(c, now);
      case 'leaveMatch':
        return this.onLeave(c, now);
    }
    if (c.spectator) return;
    const isHost = c.slot === this.host;
    if (this.phase === 'lobby') {
      switch (m.t) {
        case 'setSlot':
          if (isHost) this.onSetSlot(m);
          return;
        case 'kick':
          if (isHost && isInt(m.slot) && m.slot !== this.host) this.kick(m.slot);
          return;
        case 'settings':
          if (isHost) this.onSettings(m);
          return;
        case 'colour':
          return this.onColour(c, m, isHost);
        case 'ready': {
          const slot = this.slots[c.slot];
          if (typeof m.on === 'boolean' && slot.ready !== m.on) {
            slot.ready = m.on;
            this.broadcastLobby();
          }
          return;
        }
        case 'start':
          if (isHost) this.onStart(now);
          return;
      }
      return;
    }
    const mt = this.match;
    if (!mt) return;
    const tribe = mt.tribeOfSlot[c.slot] ?? -1;
    switch (m.t) {
      case 'loaded':
        return this.onLoaded(mt, tribe, now);
      case 'cmd':
        return this.onCmd(mt, tribe, isHost, m);
      case 'sum':
        return this.onSum(mt, tribe, m);
      case 'pause':
        return this.onPause(mt, tribe, now);
      case 'resume':
        if (mt.paused && tribe >= 0 && mt.status[tribe] === 'playing') this.unpause(tribe, now);
        return;
      case 'caughtUp':
        if (tribe >= 0 && mt.status[tribe] === 'ai' && mt.start.tribes[tribe].ai === null) {
          mt.status[tribe] = 'playing';
          this.broadcast({ t: 'note', tribe, what: 'back' });
          this.ensureHost();
          this.broadcastPlayers();
        }
        return;
      case 'defeated': {
        let target = tribe;
        if (m.as !== undefined) {
          if (!isHost || !isInt(m.as) || !this.aiControlled(mt, m.as)) return;
          target = m.as;
        }
        if (target < 0 || mt.status[target] === 'defeated') return;
        if (target === tribe && mt.status[tribe] !== 'playing') return;
        mt.status[target] = 'defeated';
        this.evaluateSums();
        this.checkEnded();
        this.broadcastPlayers();
        return;
      }
      case 'ended':
        if (tribe < 0 || !isInt(m.tick) || !isInt(m.winner)) return;
        if (mt.status[tribe] !== 'playing' && mt.status[tribe] !== 'defeated' && mt.status[tribe] !== 'ai') return;
        if (!mt.ends.has(tribe)) mt.ends.set(tribe, { tick: m.tick, winner: m.winner });
        this.checkEnded();
        return;
      case 'backToLobby':
        if (this.phase === 'ended' || mt.desync) this.backToLobby(now);
        return;
    }
  }

  private onChat(c: Client, m: Msg): void {
    if (typeof m.text !== 'string') return;
    const text = cleanText(m.text, MAX_CHAT);
    if (!text) return;
    const line = { name: c.name, colour: c.spectator ? -1 : this.slots[c.slot].colour, text };
    this.chat.push(line);
    if (this.chat.length > CHAT_LINES) this.chat.splice(0, this.chat.length - CHAT_LINES);
    this.broadcast({ t: 'chat', ...line });
  }

  private onLeave(c: Client, now: number): void {
    this.clients.delete(c.socket);
    closeQuietly(c.socket, CLOSE_LEFT, 'left');
    if (c.spectator) {
      this.broadcastLobby();
      return;
    }
    const slot = this.slots[c.slot];
    if (slot.client !== c) return;
    const mt = this.match;
    if (this.phase === 'lobby' || this.phase === 'countdown' || !mt) {
      Object.assign(slot, emptySlot('open'));
      if (this.phase === 'countdown') this.cancelCountdown();
      this.unreadyAll();
    } else {
      // leaving a match on purpose: the tribe goes to the AI, no rejoin
      slot.client = null;
      slot.token = null;
      slot.goneAt = now;
      const tribe = mt.tribeOfSlot[c.slot];
      const st = tribe >= 0 ? mt.status[tribe] : 'left';
      if (st === 'playing' || st === 'dropped' || st === 'ai') {
        mt.status[tribe] = 'left';
        this.broadcast({ t: 'note', tribe, what: 'left' });
      }
      this.evaluateSums();
      this.checkEnded();
    }
    this.ensureHost();
    this.broadcastLobby();
    this.broadcastPlayers();
  }

  private onSetSlot(m: Msg): void {
    const s = m.slot;
    if (!isInt(s) || s < 0 || s >= MAX_PLAYERS || s === this.host) return;
    const kind = m.kind;
    if (kind !== 'open' && kind !== 'closed' && kind !== 'ai') return;
    const slot = this.slots[s];
    if (slot.kind === 'human') this.kick(s);
    if (kind === 'ai') {
      const ai = m.ai === undefined ? 1 : m.ai;
      if (!isInt(ai) || ai < 0 || ai >= AI_NAMES.length) return;
      const colour = slot.kind === 'ai' ? slot.colour : this.firstFreeColour(s);
      Object.assign(slot, emptySlot('ai'), { name: AI_NAMES[ai], colour, ai });
    } else {
      Object.assign(slot, emptySlot(kind));
    }
    this.unreadyAll();
    this.broadcastLobby();
  }

  private kick(s: number): void {
    if (s < 0 || s >= MAX_PLAYERS) return;
    const slot = this.slots[s];
    if (slot.kind !== 'human') return;
    const c = slot.client;
    Object.assign(slot, emptySlot('open'));
    if (c) {
      this.clients.delete(c.socket);
      this.send(c, { t: 'refused', reason: 'kicked', message: REFUSE_MESSAGES.kicked });
      closeQuietly(c.socket, CLOSE_REFUSED, 'kicked');
    }
    this.unreadyAll();
    this.broadcastLobby();
  }

  private onSettings(m: Msg): void {
    const st = m.settings;
    if (typeof st !== 'object' || st === null) return;
    const { seed, reveal, speed } = st as Record<string, unknown>;
    if (typeof seed !== 'string' || !/^\d{0,9}$/.test(seed)) return;
    if (typeof reveal !== 'boolean' || (speed !== 1 && speed !== 2)) return;
    this.settings = { seed, reveal, speed };
    this.unreadyAll();
    this.broadcastLobby();
  }

  private onColour(c: Client, m: Msg, isHost: boolean): void {
    const colour = m.colour;
    if (!isInt(colour) || colour < 0 || colour >= COLOUR_COUNT) return;
    let s = c.slot;
    if (m.slot !== undefined) {
      if (!isInt(m.slot) || m.slot < 0 || m.slot >= MAX_PLAYERS) return;
      if (m.slot !== c.slot) {
        if (!isHost || this.slots[m.slot].kind !== 'ai') return;
        s = m.slot;
      }
    }
    if (!this.colourFree(colour, s) || this.slots[s].colour === colour) return;
    this.slots[s].colour = colour;
    this.unreadyAll();
    this.broadcastLobby();
  }

  /** The start rules: at least one tribe, every human but the host ready and connected. */
  canStart(): boolean {
    let tribes = 0;
    for (let s = 0; s < MAX_PLAYERS; s++) {
      const slot = this.slots[s];
      if (slot.kind === 'ai') tribes++;
      if (slot.kind === 'human') {
        tribes++;
        if (!slot.client) return false;
        if (s !== this.host && !slot.ready) return false;
      }
    }
    return tribes > 0 && this.host >= 0;
  }

  private onStart(now: number): void {
    if (!this.canStart()) return;
    this.phase = 'countdown';
    this.countdownAt = now;
    this.broadcastLobby();
    this.broadcast({ t: 'countdown', n: COUNTDOWN_SECONDS });
    this.countdownNext = COUNTDOWN_SECONDS - 1;
  }

  private cancelCountdown(): void {
    this.phase = 'lobby';
    this.unreadyAll();
  }

  private beginMatch(now: number): void {
    const seed = this.settings.seed !== '' ? Number(this.settings.seed) : 1 + Math.floor(this.deps.random() * 0x7ffffffe);
    const tribeOfSlot = [-1, -1, -1, -1];
    const tribes: StartInfo['tribes'] = [];
    this.slots.forEach((s, slot) => {
      if (s.kind !== 'human' && s.kind !== 'ai') return;
      tribeOfSlot[slot] = tribes.length;
      tribes.push({ slot, colour: s.colour, ai: s.kind === 'ai' ? s.ai : null, name: s.name });
    });
    const start: StartInfo = {
      seed,
      tribes,
      reveal: this.settings.reveal,
      speed: this.settings.speed,
      build: this.build ?? '',
      proto: PROTOCOL_VERSION,
    };
    this.match = {
      start,
      tribeOfSlot,
      status: tribes.map((t) => (t.ai === null ? 'playing' : 'ai')),
      droppedAt: tribes.map(() => 0),
      loaded: tribes.map(() => false),
      loadingSince: now,
      nextDue: now,
      log: [],
      pending: [],
      paused: null,
      pausesLeft: tribes.map(() => PAUSES_PER_PLAYER),
      sums: new Map(),
      decided: new Map(),
      desync: null,
      ends: new Map(),
      result: null,
    };
    this.phase = 'loading';
    this.broadcast({ t: 'start', start });
    this.broadcastLobby();
    this.broadcastPlayers(true);
  }

  private onLoaded(m: Match, tribe: number, now: number): void {
    if (tribe < 0 || m.loaded[tribe]) return;
    m.loaded[tribe] = true;
    if (this.phase === 'loading') {
      const all = m.start.tribes.every((t, k) => t.ai !== null || m.loaded[k] || m.status[k] !== 'playing');
      if (all) this.startRunning(now);
    } else if (m.status[tribe] === 'dropped') {
      m.status[tribe] = 'playing';
      this.broadcast({ t: 'note', tribe, what: 'back' });
      this.broadcastPlayers();
    }
  }

  private startRunning(now: number): void {
    const m = this.match;
    if (!m || this.phase !== 'loading') return;
    this.phase = 'running';
    m.nextDue = now;
    this.broadcastLobby();
    this.broadcastPlayers();
  }

  // --- the match

  /** A tribe the host may command or report for: AI from the start, handed to the AI, or left. */
  private aiControlled(m: Match, tribe: number): boolean {
    return tribe >= 0 && tribe < m.status.length && (m.status[tribe] === 'ai' || m.status[tribe] === 'left');
  }

  private onCmd(m: Match, tribe: number, isHost: boolean, msg: Msg): void {
    if (this.phase !== 'running' || m.paused || m.desync) return;
    let player: number;
    if (msg.as !== undefined) {
      if (!isHost || !isInt(msg.as) || !this.aiControlled(m, msg.as)) return;
      player = msg.as;
    } else {
      if (tribe < 0 || m.status[tribe] !== 'playing') return;
      player = tribe;
    }
    if (!validCommand(msg.cmd)) return;
    // The relay stamps tick and player; anything the client put there is overwritten.
    m.pending.push({ ...msg.cmd, tick: m.log.length, player });
  }

  private emitTurn(m: Match): void {
    const tick = m.log.length;
    const cmds = m.pending;
    m.pending = [];
    m.log.push(cmds);
    this.broadcast({ t: 'turn', tick, cmds });
  }

  private onPause(m: Match, tribe: number, now: number): void {
    if (this.phase !== 'running' || m.paused || m.desync) return;
    if (tribe < 0 || m.status[tribe] !== 'playing' || m.pausesLeft[tribe] <= 0) return;
    m.pausesLeft[tribe]--;
    m.paused = { by: tribe, until: now + PAUSE_MS };
    this.broadcast({ t: 'paused', by: tribe, ms: PAUSE_MS, left: [...m.pausesLeft] });
  }

  private unpause(by: number, now: number): void {
    const m = this.match;
    if (!m || !m.paused) return;
    m.paused = null;
    m.nextDue = now;
    this.broadcast({ t: 'resumed', by });
  }

  private dropTribe(tribe: number, now: number): void {
    const m = this.match;
    if (!m || m.status[tribe] !== 'playing') return;
    m.status[tribe] = 'dropped';
    m.droppedAt[tribe] = now;
    this.broadcast({ t: 'note', tribe, what: 'dropped' });
  }

  private onSum(m: Match, tribe: number, msg: Msg): void {
    if (tribe < 0) return;
    const st = m.status[tribe];
    if (st !== 'playing' && st !== 'ai') return; // 'ai': a rejoining client replaying
    if (m.start.tribes[tribe].ai !== null) return;
    const { tick, sum, sections } = msg;
    if (!isInt(tick) || tick < 0 || tick % SUM_EVERY !== 0 || tick > m.log.length + SUM_EVERY) return;
    if (!isInt(sum) || !Array.isArray(sections) || sections.length > 16 || !sections.every(isInt)) return;
    const report: SumReport = { tribe, sum, sections: sections as number[] };
    const decided = m.decided.get(tick);
    if (decided) {
      if (decided.some((r) => r.tribe === tribe)) return;
      if (sameSum(decided[0], report)) decided.push(report);
      else this.declareDesync(m, tick, [...decided, report]);
      return;
    }
    let reps = m.sums.get(tick);
    if (!reps) {
      if (m.desync) return;
      reps = new Map();
      m.sums.set(tick, reps);
      // A live client that never reports must not grow this for ever: forget the oldest waiting ticks.
      while (m.sums.size > MAX_PENDING_SUMS) m.sums.delete(Math.min(...m.sums.keys()));
    }
    if (!reps.has(tribe)) reps.set(tribe, report);
    this.evaluateSums();
  }

  /** Compares every pending tick that all live clients have reported. */
  private evaluateSums(): void {
    const m = this.match;
    if (!m || m.desync) return;
    const live: number[] = [];
    m.start.tribes.forEach((t, k) => {
      if (t.ai === null && m.status[k] === 'playing' && this.slots[t.slot].client) live.push(k);
    });
    const ticks = [...m.sums.keys()].sort((a, b) => a - b);
    for (const tick of ticks) {
      const reps = m.sums.get(tick)!;
      if (!live.every((k) => reps.has(k))) continue;
      m.sums.delete(tick);
      const list = [...reps.values()].sort((a, b) => a.tribe - b.tribe);
      if (list.length === 0) continue;
      if (list.every((r) => sameSum(r, list[0]))) {
        m.decided.set(tick, list);
        if (m.decided.size > MAX_DECIDED) m.decided.delete(m.decided.keys().next().value!);
      } else {
        this.declareDesync(m, tick, list);
        return;
      }
    }
  }

  private declareDesync(m: Match, tick: number, sums: SumReport[]): void {
    if (m.desync) return;
    m.desync = { tick, sums };
    m.sums.clear();
    this.broadcast({ t: 'desync', tick, sums });
  }

  private checkEnded(): void {
    const m = this.match;
    if (!m || (this.phase !== 'running' && this.phase !== 'loading')) return;
    const humans = m.start.tribes.map((_t, k) => k).filter((k) => m.start.tribes[k].ai === null);
    let end = humans.every((k) => m.status[k] === 'left');
    if (!end) {
      const reporters = humans.filter(
        (k) => (m.status[k] === 'playing' || m.status[k] === 'defeated') && this.slots[m.start.tribes[k].slot].client,
      );
      end = reporters.length > 0 && reporters.every((k) => m.ends.has(k));
    }
    if (!end) return;
    this.phase = 'ended';
    m.result = [...m.ends.values()][0] ?? null;
    this.broadcastLobby();
  }

  private backToLobby(now: number): void {
    this.match = null;
    this.phase = 'lobby';
    for (const s of this.slots) {
      if (s.kind !== 'human') continue;
      if (s.token === null) Object.assign(s, emptySlot('open'));
      else if (!s.client) s.goneAt = now;
    }
    this.unreadyAll();
    this.ensureHost();
    this.lastPlayersText = '';
    this.broadcastLobby();
  }

  // --- host, colours, readiness

  /** 2: a connected human able to run the AIs; 1: connected but catching up; 0: not eligible. */
  private hostTier(s: number): number {
    if (s < 0 || s >= MAX_PLAYERS) return 0;
    const slot = this.slots[s];
    if (slot.kind !== 'human' || !slot.client) return 0;
    const m = this.match;
    if (!m) return 2;
    const tribe = m.tribeOfSlot[s];
    if (tribe < 0) return 0;
    const st = m.status[tribe];
    if (st === 'playing' || st === 'defeated') return 2;
    if (st === 'ai') return 1;
    return 0;
  }

  /** Keeps the host a connected human; passes it on to the next one in slot order. */
  private ensureHost(): void {
    for (const want of [2, 1]) {
      if (this.hostTier(this.host) >= want) return;
      const startAt = this.host < 0 ? 0 : this.host + 1;
      for (let k = 0; k < MAX_PLAYERS; k++) {
        const s = (startAt + k) % MAX_PLAYERS;
        if (this.hostTier(s) >= want) {
          this.host = s;
          return;
        }
      }
    }
  }

  private colourFree(colour: number, exceptSlot: number): boolean {
    if (!isInt(colour) || colour < 0 || colour >= COLOUR_COUNT) return false;
    return this.slots.every((s, k) => k === exceptSlot || s.colour !== colour);
  }

  private firstFreeColour(exceptSlot: number): number {
    for (let c = 0; c < COLOUR_COUNT; c++) if (this.colourFree(c, exceptSlot)) return c;
    return -1;
  }

  private unreadyAll(): void {
    for (const s of this.slots) s.ready = false;
  }

  private makeToken(): string {
    let t = '';
    for (let k = 0; k < 24; k++) t += TOKEN_ALPHABET[Math.floor(this.deps.random() * TOKEN_ALPHABET.length)];
    return t;
  }

  // --- sending

  private send(c: Client, msg: RelayMessage): void {
    sendQuietly(c.socket, JSON.stringify(msg));
  }

  private broadcast(msg: RelayMessage): void {
    const text = JSON.stringify(msg);
    for (const c of this.clients.values()) if (c.joined) sendQuietly(c.socket, text);
  }

  /** Sends the lobby view if it changed (or always, with `force`). */
  private broadcastLobby(force = false): void {
    const text = JSON.stringify({ t: 'lobby', lobby: this.view() } satisfies RelayMessage);
    if (!force && text === this.lastLobbyText) return;
    this.lastLobbyText = text;
    for (const c of this.clients.values()) if (c.joined) sendQuietly(c.socket, text);
  }

  private broadcastPlayers(force = false): void {
    if (!this.match) return;
    const text = JSON.stringify({ t: 'players', players: this.players() } satisfies RelayMessage);
    if (!force && text === this.lastPlayersText) return;
    this.lastPlayersText = text;
    for (const c of this.clients.values()) if (c.joined) sendQuietly(c.socket, text);
  }

  private refuse(c: Client, reason: RefuseReason): void {
    this.clients.delete(c.socket);
    this.refuseSocket(c.socket, reason);
  }

  private refuseSocket(socket: RelaySocket, reason: RefuseReason): void {
    sendQuietly(socket, JSON.stringify({ t: 'refused', reason, message: REFUSE_MESSAGES[reason] } satisfies RelayMessage));
    closeQuietly(socket, CLOSE_REFUSED, reason);
  }

  private closeRoom(message: string): void {
    this.closed = true;
    const text = JSON.stringify({ t: 'closed', message } satisfies RelayMessage);
    for (const c of this.clients.values()) {
      sendQuietly(c.socket, text);
      closeQuietly(c.socket, CLOSE_ROOM, 'closed');
    }
    this.clients.clear();
    this.match = null;
  }

  // --- limits

  /** Counts the message in this socket's one-second window; false drops it (and closes a flooder). */
  private rateOk(c: Client, now: number): boolean {
    if (now - c.winStart >= 1000) {
      const consecutive = c.winOver && now - c.winStart < 2000;
      if (!consecutive) c.floodStreak = 0;
      c.winStart = now;
      c.winCount = 0;
      c.winOver = false;
    }
    c.winCount++;
    if (c.winCount <= MAX_MESSAGES_PER_SECOND) return true;
    if (!c.winOver) {
      c.winOver = true;
      c.floodStreak++;
      if (c.floodStreak >= FLOOD_CLOSE_SECONDS) {
        this.refuseSocket(c.socket, 'flood');
        this.close(c.socket); // as if the socket had closed: a player in a match is dropped
      }
    }
    return false;
  }
}

function emptySlot(kind: SlotKind): Slot {
  return { kind, name: '', colour: -1, ai: -1, ready: false, token: null, client: null, goneAt: -1 };
}

function sameSum(a: SumReport, b: SumReport): boolean {
  return a.sum === b.sum && a.sections.length === b.sections.length && a.sections.every((v, k) => v === b.sections[k]);
}

function byteLength(text: string): number {
  if (text.length * 3 <= MAX_MESSAGE_BYTES) return text.length;
  if (text.length > MAX_MESSAGE_BYTES) return text.length;
  return new TextEncoder().encode(text).length;
}

/** Strips control characters, trims and caps the length. */
function cleanText(text: string, max: number): string {
  return text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function sendQuietly(socket: RelaySocket, text: string): void {
  try {
    socket.send(text);
  } catch {
    // a socket that already closed; its close event cleans up
  }
}

function closeQuietly(socket: RelaySocket, code: number, reason: string): void {
  try {
    socket.close(code, reason);
  } catch {
    // already closed
  }
}
