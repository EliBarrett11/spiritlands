// Stage 11g (G): the Lodge style switch.
//
// `lodgeStyle` in the client settings (remembered, Painted by default) picks
// how Lodges are drawn: 'painted' (the 11f shape, or the picture in the Flat
// look) or 'modelled' (the kit-built Lodge, model/lodgeView.ts).
// `?lodge=modelled` (or `?lodge=painted`) sets it for one visit, until the
// player picks one. The settings panel, the debug HUD and window.spirit all
// go through here, and the change is live. Same shape as the Unit relief
// switch (relief/unitReliefSetting.ts).

import { settings, type LodgeStyle, type SettingsStore } from './settings';

export const LODGE_STYLES: readonly LodgeStyle[] = ['painted', 'modelled'];
export const LODGE_STYLE_NAMES: Record<LodgeStyle, string> = { painted: 'Painted', modelled: 'Modelled' };

type Listener = (style: LodgeStyle) => void;

/** 'modelled', 'model', '3d' -> modelled; 'painted', 'paint', 'shape' -> painted; anything else null. */
export function parseLodgeStyle(v: string | null | undefined): LodgeStyle | null {
  const s = (v ?? '').toLowerCase();
  if (s === 'modelled' || s === 'modeled' || s === 'model') return 'modelled';
  if (s === 'painted' || s === 'paint' || s === 'shape' || s === 'shapes') return 'painted';
  return null;
}

/** One switch over a settings store (the game's, or a test's). */
export class LodgeStyleSwitch {
  /** The visit's choice from the URL (null: none). */
  private visit: LodgeStyle | null = null;
  private listeners = new Set<Listener>();

  constructor(private store: SettingsStore = settings) {
    store.subscribe((_s, changed) => {
      if (!changed.includes('lodgeStyle')) return;
      this.visit = null;
      this.notify();
    });
  }

  /** Reads `?lodge=modelled|painted` (once, at start). */
  fromUrl(search: string): void {
    const v = parseLodgeStyle(new URLSearchParams(search).get('lodge'));
    if (v === null || v === this.get()) return;
    this.visit = v;
    this.notify();
  }

  get(): LodgeStyle {
    return this.visit ?? this.store.lodgeStyle;
  }

  get modelled(): boolean {
    return this.get() === 'modelled';
  }

  /** The player's choice: remembered, and it ends the visit's. */
  set(style: LodgeStyle): void {
    const was = this.get();
    this.visit = null;
    if (this.store.lodgeStyle !== style) this.store.lodgeStyle = style; // tells the listeners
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

/** The game's switch. */
export const lodgeStyleSwitch = new LodgeStyleSwitch();
