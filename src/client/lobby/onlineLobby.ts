// Stage 13: the online lobby's controller. The lobby screen (lobbyScreen.ts)
// renders the relay's LobbyView and emits intents; this turns each intent
// into the relay message of the same name (protocol.ts). The relay owns the
// lobby: nothing changes here until its next `lobby` message comes back.
//
// Also the small pure helpers of online play: invite links, the ?join= code,
// the refusal texts, and whether a page load should rejoin a match.

import {
  CODE_ALPHABET, CODE_LENGTH, REFUSE_MESSAGES,
  type ClientMessage, type LobbySettings, type LobbyView, type RefuseReason,
} from '../../net/protocol';
import type { RejoinInfo } from '../../net/connection';
import { AI_LEVELS, cleanSettings, validColour, type LobbyIntents } from './lobbyRules';

/** Longest chat line the relay keeps. */
export const CHAT_MAX = 200;

export interface OnlineLobbyOptions {
  /** Sends a message to the relay (RelayConnection.send). */
  send: (msg: ClientMessage) => boolean | void;
  /** Leave pressed: the caller closes the connection and shows the title. */
  onLeave?: () => void;
  /** Our name changed (remembered for next time; the relay knows us by the name in `hello`). */
  onName?: (name: string) => void;
}

export class OnlineLobby implements LobbyIntents {
  /** The relay's last lobby view, and our slot in it. */
  view: LobbyView | null = null;
  mySlot = -1;

  constructor(private o: OnlineLobbyOptions) {}

  private send(msg: ClientMessage): void {
    this.o.send(msg);
  }

  /** The relay's `lobby` message. */
  update(view: LobbyView, mySlot: number): void {
    this.view = view;
    this.mySlot = mySlot;
  }

  get isHost(): boolean {
    return !!this.view && this.mySlot >= 0 && this.view.host === this.mySlot;
  }

  setSlot(slot: number, kind: 'open' | 'closed' | 'ai', ai?: number): void {
    if (!Number.isInteger(slot)) return;
    if (kind === 'ai') {
      const level = Math.max(0, Math.min(AI_LEVELS.length - 1, (ai ?? 1) | 0));
      this.send({ t: 'setSlot', slot, kind, ai: level });
    } else this.send({ t: 'setSlot', slot, kind });
  }

  kick(slot: number): void {
    if (Number.isInteger(slot)) this.send({ t: 'kick', slot });
  }

  colour(colour: number, slot?: number): void {
    if (!validColour(colour)) return;
    if (slot === undefined || slot === this.mySlot) this.send({ t: 'colour', colour });
    else this.send({ t: 'colour', colour, slot });
  }

  ready(on: boolean): void {
    this.send({ t: 'ready', on: !!on });
  }

  settings(s: LobbySettings): void {
    this.send({ t: 'settings', settings: cleanSettings(s) });
  }

  chat(text: string): void {
    const line = cleanChat(text);
    if (line) this.send({ t: 'chat', text: line });
  }

  start(): void {
    this.send({ t: 'start' });
  }

  leave(): void {
    this.o.onLeave?.();
  }

  name(name: string): void {
    this.o.onName?.(name);
  }
}

/** A chat line as sent: control characters gone, single spaces, at most CHAT_MAX characters; '' for nothing. */
export function cleanChat(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
}

/** A lobby code as typed (spaces, dashes and case forgiven), or null if it can't be one. */
export function cleanCode(raw: string | null | undefined): string | null {
  const v = (raw ?? '').toUpperCase().replace(/[\s-]/g, '');
  if (v.length !== CODE_LENGTH) return null;
  for (const ch of v) if (!CODE_ALPHABET.includes(ch)) return null;
  return v;
}

/** The lobby code an invite link carries (`?join=CODE`), or null. */
export function joinCodeFrom(search: string): string | null {
  return cleanCode(new URLSearchParams(search).get('join'));
}

/**
 * The invite link for a code: this page's own address (so dev links point at
 * localhost), e.g. https://elibarrett11.github.io/spiritlands/?join=ABCDE.
 * `base` is Vite's BASE_URL ('/spiritlands/').
 */
export function inviteLink(origin: string, base: string, code: string): string {
  const path = `/${base.replace(/^\/+|\/+$/g, '')}/`.replace(/\/+/g, '/');
  return `${origin.replace(/\/+$/, '')}${path}?join=${encodeURIComponent(code)}`;
}

/** What to tell the player for a refusal (the relay's own text, else ours). */
export function refusalText(reason: RefuseReason, message?: string): string {
  return message && message.trim() ? message : REFUSE_MESSAGES[reason] ?? 'The relay refused';
}

/** A refusal after which watching the match is offered. */
export function offersWatch(reason: RefuseReason): boolean {
  return reason === 'running';
}

/** A refusal a reconnect can't fix (stop retrying). */
export function finalRefusal(reason: RefuseReason): boolean {
  return reason !== 'flood';
}

/** The session-storage key that marks "this tab was in an online lobby or match" (a refresh keeps it, a new tab doesn't). */
export const ONLINE_TAB_KEY = 'spiritlands.onlineTab';

/**
 * What a page load does about a stored rejoin token:
 * - 'auto': the page was refreshed while in that lobby or match (this tab's
 *   session marks the code, or the invite link names the same code): rejoin at once.
 * - 'offer': a token from another visit: the title offers "Rejoin match".
 * - 'none': no token (or the invite link names another lobby: join that one).
 */
export function rejoinChoice(saved: RejoinInfo | null, tabCode: string | null, joinCode: string | null): 'auto' | 'offer' | 'none' {
  if (!saved) return 'none';
  if (joinCode) return joinCode === saved.code ? 'auto' : 'none';
  if (tabCode && tabCode === saved.code) return 'auto';
  return 'offer';
}

/** "Red (Bison Clan)" style label from a colour name and clan. */
export function tribeLabel(colourName: string, clan: string): string {
  return `${colourName} (${clan})`;
}

/** Whether a relay `lobby` view, seen during a match, means the group is back in the lobby (after the end or a desync). */
export function backInLobby(view: LobbyView): boolean {
  return view.phase === 'lobby';
}
