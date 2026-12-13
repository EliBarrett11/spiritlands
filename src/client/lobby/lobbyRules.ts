// Stage 13: the lobby's rules, as plain functions on a LobbyView (no DOM, no
// network), shared by the offline controller, the lobby screen (which
// buttons are enabled) and, later, the online client. The relay keeps its
// own copy of the rules for online lobbies (server/relay/room.ts).

import { COLOUR_BLUE, COLOUR_COUNT, COLOUR_GREEN, COLOUR_RED, COLOUR_YELLOW, MAX_PLAYERS, type LobbySettings, type LobbyView, type SlotInfo, type StartTribe } from '../../net/protocol';

/** The order free colours are handed out in: Blue, Red, Yellow, Green. */
export const COLOUR_ORDER: readonly number[] = [COLOUR_BLUE, COLOUR_RED, COLOUR_YELLOW, COLOUR_GREEN];

/** AI difficulty names, by index (0 Easy, 1 Normal, 2 Hard). */
export const AI_LEVELS = ['Easy', 'Normal', 'Hard'] as const;

/** A slot that is a tribe of the match when it starts (a player or an AI). */
export function filled(s: SlotInfo): boolean {
  return s.kind === 'human' || s.kind === 'ai';
}

/** Whether `colour` is held by a slot other than `bySlot`. */
export function colourTaken(slots: readonly SlotInfo[], colour: number, bySlot = -1): boolean {
  return slots.some((s, k) => k !== bySlot && filled(s) && s.colour === colour);
}

/** The first colour (Blue, Red, Yellow, Green) no other slot holds; -1 if all four are taken. */
export function firstFreeColour(slots: readonly SlotInfo[], bySlot = -1): number {
  return COLOUR_ORDER.find((c) => !colourTaken(slots, c, bySlot)) ?? -1;
}

/** Whether a colour index is one of the four. */
export function validColour(c: unknown): c is number {
  return typeof c === 'number' && Number.isInteger(c) && c >= 0 && c < COLOUR_COUNT;
}

/** An empty slot. */
export function emptySlot(kind: 'open' | 'closed'): SlotInfo {
  return { kind, name: '', colour: -1, ai: -1, ready: false, ping: -1, connected: false };
}

/** An AI slot. */
export function aiSlot(ai: number, colour: number): SlotInfo {
  const level = Math.max(0, Math.min(AI_LEVELS.length - 1, ai | 0));
  return { kind: 'ai', name: `${AI_LEVELS[level]} AI`, colour, ai: level, ready: true, ping: -1, connected: false };
}

/** A seed as typed: decimal digits only (a leading minus allowed), at most 9 digits; '' for a random world. */
export function cleanSeed(raw: string): string {
  const neg = raw.trim().startsWith('-');
  const digits = raw.replace(/[^0-9]/g, '').slice(0, 9);
  return digits ? (neg ? `-${digits}` : digits) : '';
}

/** Settings cleaned: seed digits, speed 1 or 2. */
export function cleanSettings(s: Partial<LobbySettings>): LobbySettings {
  return { seed: cleanSeed(String(s.seed ?? '')), reveal: !!s.reveal, speed: s.speed === 2 ? 2 : 1 };
}

export interface StartCheck {
  ok: boolean;
  /** Why not, for the button's tooltip. */
  why: string;
}

/** Start is allowed once at least one tribe is filled and every human is ready (and the lobby isn't already starting). */
export function startCheck(view: LobbyView): StartCheck {
  if (view.phase !== 'lobby') return { ok: false, why: 'The match is starting' };
  const tribes = view.slots.filter(filled);
  if (tribes.length === 0) return { ok: false, why: 'Fill at least one slot' };
  const waiting = view.slots.filter((s) => s.kind === 'human' && !s.ready);
  if (waiting.length) return { ok: false, why: `Waiting for ${waiting.map((s) => s.name || 'a player').join(', ')} to be ready` };
  const colours = new Set(tribes.map((s) => s.colour));
  if (colours.size !== tribes.length || tribes.some((s) => !validColour(s.colour))) return { ok: false, why: 'Every tribe needs its own colour' };
  return { ok: true, why: '' };
}

/** A match with only one tribe, a player's: the sandbox (no win or lose). */
export function isSandbox(view: LobbyView): boolean {
  const tribes = view.slots.filter(filled);
  return tribes.length === 1 && tribes[0]!.kind === 'human';
}

/** The tribes a match starts with: the filled slots in slot order (tribe id = index). */
export function startTribes(view: LobbyView): StartTribe[] {
  const out: StartTribe[] = [];
  view.slots.forEach((s, slot) => {
    if (filled(s)) out.push({ slot, colour: s.colour, ai: s.kind === 'ai' ? s.ai : null, name: s.name });
  });
  return out;
}

/** A fresh lobby view with `slots` (padded to MAX_PLAYERS with closed ones). */
export function lobbyView(slots: SlotInfo[], settings: LobbySettings, code = ''): LobbyView {
  const all = [...slots];
  while (all.length < MAX_PLAYERS) all.push(emptySlot('closed'));
  return { code, host: 0, slots: all.slice(0, MAX_PLAYERS), settings, phase: 'lobby', spectators: [] };
}

/**
 * What the player asks of a lobby: the lobby screen calls these, a controller
 * carries them out (offlineLobby.ts locally; online, messages to the relay:
 * the names match ClientMessage's `t`). The screen only ever renders the
 * LobbyView the controller gives it.
 */
export interface LobbyIntents {
  /** Host: a slot becomes open, closed or an AI (`ai` 0 to 2). */
  setSlot(slot: number, kind: 'open' | 'closed' | 'ai', ai?: number): void;
  /** Host: the player in a slot is sent away (the slot goes back to open). */
  kick(slot: number): void;
  /** Pick a colour: your own, or (host) an AI slot's. */
  colour(colour: number, slot?: number): void;
  ready(on: boolean): void;
  /** Host: the match settings. */
  settings(s: LobbySettings): void;
  chat(text: string): void;
  start(): void;
  leave(): void;
  /** Your name (remembered); offline it changes your row at once. */
  name(name: string): void;
}
