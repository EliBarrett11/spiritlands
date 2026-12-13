// Stage 13: the messages between the game and the relay (server/relay/room.ts).
//
// Shared by the client (src/net/) and the relay. No imports beyond the sim's
// command types, so the relay can bundle it without the renderer. Every
// message is a JSON object with a `t` field. Client messages are at most
// MAX_MESSAGE_BYTES once encoded; relay messages have no limit.
//
// Connecting: POST {relay}/lobby makes a new lobby and answers { code }. The
// client then opens {relay(ws)}/lobby/CODE and sends `hello` first.
//
// Ticks: turn T carries the commands applied on tick T (each command's `tick`
// is T and its `player` the tribe id). A client runs tick T once it has turn T.

import type { Command, CommandPayload } from '../sim/commands';

/** Bumped whenever a message changes shape or meaning. */
export const PROTOCOL_VERSION = 1;

export const MAX_MESSAGE_BYTES = 4096;
/** Most messages a socket may send in one second (the rest are dropped). */
export const MAX_MESSAGES_PER_SECOND = 30;
export const MAX_PLAYERS = 4;
export const MAX_SPECTATORS = 8;
/** Lobby codes: 5 characters, no look-alikes (no 0, O, 1, I, L). */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;
/** Checksums are reported every this many ticks. */
export const SUM_EVERY = 10;
/** A tribe whose player has been dropped this long is handed to the AI (ms). */
export const AI_TAKEOVER_MS = 30_000;
/** A socket that sends nothing for this long is dropped (ms). Clients send `ping`/`pong` well inside it. */
export const SILENT_DROP_MS = 10_000;
/** Each player may pause this many times a match, for at most PAUSE_MS each. */
export const PAUSES_PER_PLAYER = 3;
export const PAUSE_MS = 60_000;
/** After `start`, clients have this long to report `loaded`; later ones count as dropped (ms). */
export const LOAD_TIMEOUT_MS = 30_000;
/** Countdown before a match starts (seconds, one `countdown` message each). */
export const COUNTDOWN_SECONDS = 3;
// Added by the relay (server/relay/room.ts):
/** The relay pings every socket this often (ms); the round trip shows as `ping` in the lobby and players views. */
export const PING_EVERY_MS = 2_000;
/** In the lobby, a player whose socket closed keeps their slot this long for a rejoin with the token (ms). */
export const LOBBY_HOLD_MS = 30_000;
/** A lobby (or running match) with nobody connected for this long is closed (ms). */
export const EMPTY_CLOSE_MS = 10 * 60_000;
/** A lobby open for longer than this is closed, match or not (ms). */
export const MAX_LOBBY_MS = 4 * 60 * 60_000;
/** A socket that goes over MAX_MESSAGES_PER_SECOND in this many seconds running is closed (refused 'flood'). */
export const FLOOD_CLOSE_SECONDS = 3;
/** A rejoin's turn log comes in `turns` messages of at most this many ticks each. */
export const TURNS_CHUNK = 2_000;
/** The lobby chat keeps this many lines; new joiners get them as `chat` messages. */
export const CHAT_LINES = 50;

/** Tribe colours, by index (the sim knows only the index; names in src/client/names.ts). */
export const COLOUR_BLUE = 0;
export const COLOUR_RED = 1;
export const COLOUR_YELLOW = 2;
export const COLOUR_GREEN = 3;
export const COLOUR_COUNT = 4;

// --- the lobby

export type SlotKind = 'human' | 'open' | 'closed' | 'ai';

export interface SlotInfo {
  kind: SlotKind;
  /** The player's name ('' for open and closed; 'Easy AI' and so on for AI). */
  name: string;
  /** COLOUR_*; -1 for open and closed slots. */
  colour: number;
  /** AI difficulty (0 Easy, 1 Normal, 2 Hard) for kind 'ai'; -1 otherwise. */
  ai: number;
  ready: boolean;
  /** Round trip to the relay in ms (-1 unknown; AI and empty slots -1). */
  ping: number;
  /** A human's socket is connected. */
  connected: boolean;
}

export interface LobbySettings {
  /** '' for a random world. Decimal digits only. */
  seed: string;
  /** Fog off. */
  reveal: boolean;
  /** 1 or 2 (ticks per second 10 or 20, for the whole match). */
  speed: number;
}

export interface LobbyView {
  code: string;
  /** The host's slot. */
  host: number;
  slots: SlotInfo[];
  settings: LobbySettings;
  /** 'lobby' before start, 'countdown', 'loading' and 'running' during a match, 'ended' after it. */
  phase: 'lobby' | 'countdown' | 'loading' | 'running' | 'ended';
  spectators: string[];
}

/** One tribe of a match: tribe id = its index in StartInfo.tribes. */
export interface StartTribe {
  /** The lobby slot it came from (0 to 3). */
  slot: number;
  colour: number;
  /** AI difficulty, or null for a human. */
  ai: number | null;
  name: string;
}

/** Everything every client needs to build the same match. */
export interface StartInfo {
  seed: number;
  tribes: StartTribe[];
  reveal: boolean;
  speed: number;
  build: string;
  proto: number;
}

/** A tribe's state in a running match, for the players panel. */
export type TribeStatus = 'playing' | 'dropped' | 'ai' | 'defeated' | 'left';

export interface PlayerView {
  tribe: number;
  status: TribeStatus;
  /** Round trip in ms, -1 for AI or unknown. */
  ping: number;
  /** Whether this tribe's player is the host now. */
  host: boolean;
}

/** One client's checksum report (relay to clients in `desync`). */
export interface SumReport {
  tribe: number;
  /** -1 for a client with no tribe (spectators never report). */
  sum: number;
  /** Section hashes, in SECTION_NAMES order (src/sim/checksum sections). */
  sections: number[];
}

// --- client to relay

export type ClientMessage =
  /** First message on a socket. `token` rejoins a slot held before (from `welcome`). `watch` joins as a spectator. */
  | { t: 'hello'; proto: number; build: string; name: string; token?: string; colour?: number; watch?: boolean }
  | { t: 'ping'; id: number }
  | { t: 'pong'; id: number }
  // lobby
  /** Host: set a slot open, closed or AI (`ai` 0 to 2). */
  | { t: 'setSlot'; slot: number; kind: 'open' | 'closed' | 'ai'; ai?: number }
  /** Host: kick the player in a slot (it goes back to open). */
  | { t: 'kick'; slot: number }
  | { t: 'settings'; settings: LobbySettings }
  /** Pick a colour: your own, or (host) an AI slot's. */
  | { t: 'colour'; colour: number; slot?: number }
  | { t: 'ready'; on: boolean }
  | { t: 'chat'; text: string }
  | { t: 'start' }
  | { t: 'leave' }
  // match
  | { t: 'loaded' }
  /** A command for the next turn. `as`: the host sending for an AI tribe (or one handed to the AI). */
  | { t: 'cmd'; cmd: CommandPayload; as?: number }
  | { t: 'sum'; tick: number; sum: number; sections: number[] }
  | { t: 'pause' }
  | { t: 'resume' }
  /** Leave the match on purpose: the tribe goes to the AI, no rejoin. */
  | { t: 'leaveMatch' }
  /** A rejoined or late client has replayed every turn and plays again. */
  | { t: 'caughtUp' }
  /** After the end screen: back to the same lobby. */
  | { t: 'backToLobby' }
  // Added by the relay (server/relay/room.ts):
  /**
   * Your tribe (or, from the host, `as` an AI tribe or one handed to the AI)
   * was defeated: the relay stops expecting its `sum`s and drops its commands.
   * A defeated player stays connected as a spectator and keeps getting turns.
   */
  | { t: 'defeated'; as?: number }
  /**
   * Your sim ended the match on `tick` (`winner` a tribe id, -1 a draw or no
   * winner). The relay doesn't judge it (the end goes into the checksums); once
   * every connected, undropped player tribe (playing or defeated) has sent
   * `ended`, or every human tribe has left, the lobby phase becomes 'ended',
   * turns stop, and `backToLobby` is accepted.
   */
  | { t: 'ended'; tick: number; winner: number };

// Notes on the relay's rules (server/relay/room.ts, docs/notes/stage-13-relay.md):
// - `start` is the host's own "ready": the host need not send `ready`; every other human must be ready.
// - `backToLobby` works after the match ended or after a desync, from any player; it brings everyone back.
// - Any lobby change (slots, kick, settings, colours, someone joining or leaving) un-readies everyone.

// --- relay to client

export type RefuseReason =
  | 'outdated' // the client's protocol is older: "Your game is out of date: refresh the page"
  | 'serverOld' // the relay's is older: "The server is being updated: try again in a minute"
  | 'build' // another build id in this lobby
  | 'full'
  | 'noLobby'
  | 'running' // a match is running (the client may send hello again with watch: true)
  | 'kicked'
  | 'origin'
  | 'flood'
  | 'closed';

export type RelayMessage =
  /** You are in: your slot (-1 for a spectator) and a token to rejoin it with. */
  | { t: 'welcome'; slot: number; token: string; code: string }
  | { t: 'refused'; reason: RefuseReason; message: string }
  | { t: 'ping'; id: number }
  | { t: 'pong'; id: number }
  | { t: 'lobby'; lobby: LobbyView }
  | { t: 'chat'; name: string; colour: number; text: string }
  | { t: 'countdown'; n: number }
  | { t: 'start'; start: StartInfo }
  /** One tick's commands (each stamped with tick and player). */
  | { t: 'turn'; tick: number; cmds: Command[] }
  /** Many turns at once, for a rejoin or a spectator: turns[k] is tick `from + k`. */
  | { t: 'turns'; from: number; turns: Command[][] }
  | { t: 'players'; players: PlayerView[] }
  /** `by` the tribe that paused (-1 the relay), `ms` left before it resumes itself, pauses left per tribe. */
  | { t: 'paused'; by: number; ms: number; left: number[] }
  | { t: 'resumed'; by: number }
  /** A player's connection changed: for the "Red (Bison Clan) lost connection" note. */
  | { t: 'note'; tribe: number; what: 'dropped' | 'back' | 'ai' | 'left' }
  | { t: 'desync'; tick: number; sums: SumReport[] }
  | { t: 'closed'; message: string };

/** Added by the relay: the `message` it sends with each `refused` reason. */
export const REFUSE_MESSAGES: Record<RefuseReason, string> = {
  outdated: 'Your game is out of date: refresh the page',
  serverOld: 'The server is being updated: try again in a minute',
  build: 'Your game is a different version from this lobby: refresh the page (if it keeps happening, the host should refresh too)',
  full: 'This lobby is full',
  noLobby: 'There is no lobby with that code',
  running: 'A match is already running in this lobby: you can watch it',
  kicked: 'The host removed you from the lobby',
  origin: 'This page may not use the relay',
  flood: 'Too many messages: disconnected',
  closed: 'This lobby has closed',
};

/** Section names for the section hashes, in order. */
export const SECTION_NAMES = ['planet', 'entities', 'tribes', 'fog', 'missiles', 'rng'] as const;

/** True for a JSON value made only of objects, arrays, strings, booleans and integers (what commands may hold). */
export function plainIntegerJson(v: unknown, depth = 0): boolean {
  if (depth > 6) return false;
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return true;
  if (typeof v === 'number') return Number.isSafeInteger(v);
  if (Array.isArray(v)) return v.length <= 512 && v.every((x) => plainIntegerJson(x, depth + 1));
  if (typeof v === 'object') {
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return false;
    return Object.values(v as Record<string, unknown>).every((x) => plainIntegerJson(x, depth + 1));
  }
  return false;
}
