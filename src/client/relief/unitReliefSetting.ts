// Stage 11d: the Unit relief switch.
//
// `unitRelief` in the client settings (remembered, on by default) turns the
// relief units on and off; `?unitrelief=0` (or 1) sets it for one visit,
// until the player picks one. The settings panel, the debug HUD and
// window.spirit.unitRelief all go through here, and the change is live.

import { settings, type SettingsStore } from '../settings';

type Listener = (on: boolean) => void;

/** One switch over a settings store (the game's, or a test's). */
export class UnitReliefSwitch {
  /** The visit's choice from the URL (null: none). */
  private visit: boolean | null = null;
  private listeners = new Set<Listener>();

  constructor(private store: SettingsStore = settings) {
    store.subscribe((_s, changed) => {
      if (!changed.includes('unitRelief')) return;
      this.visit = null;
      this.notify();
    });
  }

  /** Reads `?unitrelief=0|1|off|on` (once, at start). */
  fromUrl(search: string): void {
    const v = parseUnitRelief(new URLSearchParams(search).get('unitrelief'));
    if (v === null || v === this.get()) return;
    this.visit = v;
    this.notify();
  }

  get(): boolean {
    return this.visit ?? this.store.unitRelief;
  }

  /** The player's choice: remembered, and it ends the visit's. */
  set(on: boolean): void {
    const was = this.get();
    this.visit = null;
    if (this.store.unitRelief !== on) this.store.unitRelief = on; // tells the listeners
    else if (this.get() !== was) this.notify();
  }

  onChange(cb: Listener): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  private notify(): void {
    for (const cb of [...this.listeners]) cb(this.get());
  }
}

/** '0', 'off', 'false', 'flat' -> false; '1', 'on', 'true' -> true; anything else null. */
export function parseUnitRelief(v: string | null | undefined): boolean | null {
  const s = (v ?? '').toLowerCase();
  if (s === '0' || s === 'off' || s === 'false' || s === 'flat') return false;
  if (s === '1' || s === 'on' || s === 'true') return true;
  return null;
}

/** The game's switch. */
export const unitReliefSwitch = new UnitReliefSwitch();
