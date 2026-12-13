// Stage 11: the player's client settings, remembered in localStorage.
//
//   import { settings } from './settings';
//   settings.nightBrightness          // 0 (dark) .. 1 (bright), default 0.5
//   settings.set({ quality: 'low' }); // saves and tells every listener
//   const off = settings.subscribe((s, changed) => { ... }); // returns an unsubscribe
//
// Client only: nothing here reaches the sim. The night lighting reads
// `settings.nightBrightness` (each frame, or on change through subscribe);
// the settings panel (ui/settingsPanel.ts) writes it.

export type Quality = 'high' | 'low';

export interface ClientSettings {
  /** How bright nights are: 0 dark .. 1 bright. 0.5 is the designed look. */
  nightBrightness: number;
  /** Graphics quality (G, or the settings panel). */
  quality: Quality;
  /** Camera rumble while sculpting and for big spells. */
  cameraShake: boolean;
  /** Sound volumes 0..1: placeholders until the sound stage. */
  masterVolume: number;
  musicVolume: number;
  effectsVolume: number;
  /** Stage 11d: units drawn as lit, rounded relief (default on); off: the flat frames. */
  unitRelief: boolean;
  /** Stage 13: the player's name in lobbies (at most PLAYER_NAME_MAX characters). */
  playerName: string;
  /** Stage 13: the player's tribe colour (COLOUR_*: 0 Blue, 1 Red, 2 Yellow, 3 Green). */
  colour: number;
  /** Stage 14a: when the land borders show: only with the Build tool open, or always. */
  landBorders: LandBorders;
  /** Stage 14a: trodden earth paths between the doors (cosmetic). */
  paths: boolean;
}

export type LandBorders = 'build' | 'always';

export type SettingsKey = keyof ClientSettings;
export type SettingsListener = (s: Readonly<ClientSettings>, changed: readonly SettingsKey[]) => void;

export const SETTINGS_STORAGE_KEY = 'spiritlands.client';
/** Stage 13: the longest player name. */
export const PLAYER_NAME_MAX = 16;
/** Before stage 11 the quality lived on its own under this key; it is read once as the default. */
const LEGACY_QUALITY_KEY = 'spiritlands.quality';

export const DEFAULT_SETTINGS: Readonly<ClientSettings> = Object.freeze({
  nightBrightness: 0.5,
  quality: 'high',
  cameraShake: true,
  masterVolume: 0.8,
  musicVolume: 0.6,
  effectsVolume: 0.8,
  unitRelief: true,
  playerName: 'Chief',
  colour: 1, // COLOUR_RED: the Bison Clan, as before stage 13
  landBorders: 'build',
  paths: true,
});

/** Stage 13: a player name as stored and shown: printable, single spaces, trimmed, at most PLAYER_NAME_MAX; '' if nothing is left. */
export function cleanPlayerName(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, PLAYER_NAME_MAX).trim();
}

/** The storage the store uses (localStorage in the browser; tests pass their own). */
export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStorage(): SettingsStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null; // storage blocked
  }
}

const unit = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d);

/** Cleans a stored or given value: unknown keys dropped, numbers clamped to 0..1, bad values back to the default. */
export function sanitizeSettings(raw: Partial<Record<SettingsKey, unknown>>, base: Readonly<ClientSettings> = DEFAULT_SETTINGS): ClientSettings {
  return {
    nightBrightness: unit(raw.nightBrightness, base.nightBrightness),
    quality: raw.quality === 'low' || raw.quality === 'high' ? raw.quality : base.quality,
    cameraShake: typeof raw.cameraShake === 'boolean' ? raw.cameraShake : base.cameraShake,
    masterVolume: unit(raw.masterVolume, base.masterVolume),
    musicVolume: unit(raw.musicVolume, base.musicVolume),
    effectsVolume: unit(raw.effectsVolume, base.effectsVolume),
    unitRelief: typeof raw.unitRelief === 'boolean' ? raw.unitRelief : base.unitRelief,
    playerName: cleanPlayerName(raw.playerName) || base.playerName,
    colour: typeof raw.colour === 'number' && Number.isInteger(raw.colour) && raw.colour >= 0 && raw.colour <= 3 ? raw.colour : base.colour,
    landBorders: raw.landBorders === 'build' || raw.landBorders === 'always' ? raw.landBorders : base.landBorders,
    paths: typeof raw.paths === 'boolean' ? raw.paths : base.paths,
  };
}

export class SettingsStore {
  private s: ClientSettings;
  private listeners = new Set<SettingsListener>();

  constructor(private storage: SettingsStorage | null = browserStorage()) {
    this.s = this.load();
  }

  private load(): ClientSettings {
    const st = this.storage;
    if (!st) return { ...DEFAULT_SETTINGS };
    let raw: Partial<Record<SettingsKey, unknown>> = {};
    try {
      const text = st.getItem(SETTINGS_STORAGE_KEY);
      if (text) raw = JSON.parse(text) as typeof raw;
      if (raw === null || typeof raw !== 'object') raw = {};
      if (raw.quality === undefined) {
        const q = st.getItem(LEGACY_QUALITY_KEY);
        if (q === 'low' || q === 'high') raw.quality = q;
      }
    } catch { /* bad JSON or storage blocked: defaults */ }
    return sanitizeSettings(raw);
  }

  private save(): void {
    try { this.storage?.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(this.s)); } catch { /* storage blocked */ }
  }

  /** A copy of every setting. */
  get all(): ClientSettings { return { ...this.s }; }

  get nightBrightness(): number { return this.s.nightBrightness; }
  set nightBrightness(v: number) { this.set({ nightBrightness: v }); }
  get quality(): Quality { return this.s.quality; }
  set quality(v: Quality) { this.set({ quality: v }); }
  get cameraShake(): boolean { return this.s.cameraShake; }
  set cameraShake(v: boolean) { this.set({ cameraShake: v }); }
  get masterVolume(): number { return this.s.masterVolume; }
  get musicVolume(): number { return this.s.musicVolume; }
  get effectsVolume(): number { return this.s.effectsVolume; }
  get unitRelief(): boolean { return this.s.unitRelief; }
  set unitRelief(v: boolean) { this.set({ unitRelief: v }); }
  get playerName(): string { return this.s.playerName; }
  set playerName(v: string) { this.set({ playerName: v }); }
  get colour(): number { return this.s.colour; }
  set colour(v: number) { this.set({ colour: v }); }
  get landBorders(): LandBorders { return this.s.landBorders; }
  set landBorders(v: LandBorders) { this.set({ landBorders: v }); }
  get paths(): boolean { return this.s.paths; }
  set paths(v: boolean) { this.set({ paths: v }); }

  /** Changes some settings; saves and tells the listeners if anything changed. */
  set(patch: Partial<ClientSettings>): void {
    const next = sanitizeSettings({ ...this.s, ...patch }, this.s);
    const changed = (Object.keys(next) as SettingsKey[]).filter((k) => next[k] !== this.s[k]);
    if (changed.length === 0) return;
    this.s = next;
    this.save();
    for (const fn of [...this.listeners]) fn(this.s, changed);
  }

  /** Back to the defaults. */
  reset(): void {
    this.set({ ...DEFAULT_SETTINGS });
  }

  /** Calls `fn` on every change; returns a function that stops it. */
  subscribe(fn: SettingsListener): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  /** The same as subscribe. */
  onChange(fn: SettingsListener): () => void {
    return this.subscribe(fn);
  }
}

/** The one store the game uses. */
export const settings = new SettingsStore();
