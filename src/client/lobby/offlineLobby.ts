// Stage 13: the single-player lobby. It carries out the lobby screen's
// intents locally, with the same rules an online lobby has (lobbyRules.ts),
// and hands the screen a fresh LobbyView after every change. You are always
// slot 1 (index 0), the host, and always ready; there are no Open slots and
// no chat offline.

import { COUNTDOWN_SECONDS, MAX_PLAYERS, type LobbySettings, type LobbyView, type SlotInfo, type StartInfo } from '../../net/protocol';
import {
  aiSlot, cleanSettings, colourTaken, emptySlot, firstFreeColour, lobbyView, startCheck, validColour, type LobbyIntents,
} from './lobbyRules';
import { seedOf, startInfoFrom } from './matchOptions';

/** Our slot offline. */
export const OFFLINE_SLOT = 0;

export interface OfflineLobbyOptions {
  name: string;
  /** Your colour (COLOUR_*). */
  colour: number;
  /** AI difficulty of each AI slot after yours (at most 3). */
  ais: number[];
  settings: LobbySettings;
  /** Called on every change (and once at once). */
  onChange?: (view: LobbyView) => void;
  /** Countdown ticks: 3, 2, 1. */
  onCountdown?: (n: number) => void;
  /** The countdown is over: build the match. */
  onStart?: (start: StartInfo) => void;
  onLeave?: () => void;
  /** Your name or colour changed (to remember them). */
  onRemember?: (name: string, colour: number) => void;
  /** Timers (tests pass their own). */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
  /** The seed for a blank seed box (client side: Math.random). */
  randomSeed?: () => number;
  /** The build id for the start message. */
  build?: string;
}

export class OfflineLobby implements LobbyIntents {
  private view: LobbyView;
  private timers: unknown[] = [];

  constructor(private o: OfflineLobbyOptions) {
    const you: SlotInfo = { kind: 'human', name: o.name, colour: validColour(o.colour) ? o.colour : -1, ai: -1, ready: true, ping: -1, connected: true };
    const slots: SlotInfo[] = [you];
    if (you.colour < 0) you.colour = firstFreeColour(slots, OFFLINE_SLOT);
    for (const ai of o.ais.slice(0, MAX_PLAYERS - 1)) slots.push(aiSlot(ai, firstFreeColour(slots)));
    this.view = lobbyView(slots, cleanSettings(o.settings));
    this.changed();
  }

  /** The lobby now (a copy). */
  get lobby(): LobbyView {
    return structuredClone(this.view);
  }

  get mySlot(): number {
    return OFFLINE_SLOT;
  }

  private changed(): void {
    this.o.onChange?.(this.lobby);
  }

  private editable(slot: number): boolean {
    return this.view.phase === 'lobby' && Number.isInteger(slot) && slot >= 0 && slot < this.view.slots.length;
  }

  setSlot(slot: number, kind: 'open' | 'closed' | 'ai', ai = 1): void {
    if (!this.editable(slot) || slot === OFFLINE_SLOT) return;
    const cur = this.view.slots[slot]!;
    // Offline there is nobody to wait for: an Open slot is a closed one.
    if (kind === 'ai') {
      const colour = cur.kind === 'ai' && validColour(cur.colour) ? cur.colour : firstFreeColour(this.view.slots, slot);
      if (colour < 0) return;
      this.view.slots[slot] = aiSlot(ai, colour);
    } else {
      this.view.slots[slot] = emptySlot('closed');
    }
    this.changed();
  }

  kick(slot: number): void {
    // Nobody to kick offline; an AI slot is closed instead.
    this.setSlot(slot, 'closed');
  }

  colour(colour: number, slot = OFFLINE_SLOT): void {
    if (!this.editable(slot) || !validColour(colour)) return;
    const s = this.view.slots[slot]!;
    if (s.kind !== 'human' && s.kind !== 'ai') return;
    if (colourTaken(this.view.slots, colour, slot)) return;
    s.colour = colour;
    if (slot === OFFLINE_SLOT) this.o.onRemember?.(s.name, colour);
    this.changed();
  }

  ready(_on: boolean): void {
    // Offline you are always ready.
  }

  settings(s: LobbySettings): void {
    if (this.view.phase !== 'lobby') return;
    this.view.settings = cleanSettings(s);
    this.changed();
  }

  chat(_text: string): void {
    // No chat offline.
  }

  name(name: string): void {
    const s = this.view.slots[OFFLINE_SLOT]!;
    if (s.name === name) return;
    s.name = name;
    this.o.onRemember?.(name, s.colour);
    this.changed();
  }

  /** Whether Start can be pressed now. */
  get canStart(): boolean {
    return startCheck(this.view).ok;
  }

  start(): void {
    if (!startCheck(this.view).ok) return;
    this.view.phase = 'countdown';
    this.changed();
    const set = this.o.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    for (let k = 0; k < COUNTDOWN_SECONDS; k++) {
      this.timers.push(set(() => this.o.onCountdown?.(COUNTDOWN_SECONDS - k), k * 1000));
    }
    this.timers.push(set(() => {
      this.timers = [];
      this.view.phase = 'loading';
      this.changed();
      const seed = seedOf(this.view.settings.seed, this.o.randomSeed ?? (() => Math.floor(Math.random() * 1_000_000)));
      this.o.onStart?.(startInfoFrom(this.view, seed, this.o.build ?? ''));
    }, COUNTDOWN_SECONDS * 1000));
  }

  /** Stops a countdown (Back pressed during it). */
  cancel(): void {
    const clear = this.o.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
    for (const t of this.timers) clear(t);
    this.timers = [];
    if (this.view.phase !== 'lobby') {
      this.view.phase = 'lobby';
      this.changed();
    }
  }

  /** Back to the lobby after a match (settings and slots kept). */
  reopen(): void {
    this.cancel();
  }

  leave(): void {
    this.cancel();
    this.o.onLeave?.();
  }
}
