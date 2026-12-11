// Stage 11: the client settings store. Night brightness defaults to the middle,
// changes are saved and read back by a new store, bad stored values fall back
// to the defaults, listeners hear each change once, and the old quality key
// is still honoured.
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY, SettingsStore, type SettingsStorage } from '../../src/client/settings';

function memory(init: Record<string, string> = {}): SettingsStorage & { data: Record<string, string> } {
  const data = { ...init };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
}

describe('client settings', () => {
  it('start at the defaults, night brightness in the middle', () => {
    const s = new SettingsStore(memory());
    expect(s.nightBrightness).toBe(0.5);
    expect(s.quality).toBe('high');
    expect(s.all).toEqual(DEFAULT_SETTINGS);
  });

  it('are remembered by the next store', () => {
    const store = memory();
    const a = new SettingsStore(store);
    a.nightBrightness = 0.8;
    a.set({ quality: 'low', cameraShake: false });
    const b = new SettingsStore(store);
    expect(b.nightBrightness).toBe(0.8);
    expect(b.quality).toBe('low');
    expect(b.cameraShake).toBe(false);
    expect(JSON.parse(store.data[SETTINGS_STORAGE_KEY]!).nightBrightness).toBe(0.8);
  });

  it('clamp and clean bad values', () => {
    const s = new SettingsStore(memory({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ nightBrightness: 7, quality: 'ultra', masterVolume: 'loud' }) }));
    expect(s.nightBrightness).toBe(1);
    expect(s.quality).toBe('high');
    expect(s.masterVolume).toBe(DEFAULT_SETTINGS.masterVolume);
    s.nightBrightness = -3;
    expect(s.nightBrightness).toBe(0);
    expect(new SettingsStore(memory({ [SETTINGS_STORAGE_KEY]: '{not json' })).nightBrightness).toBe(0.5);
    expect(new SettingsStore(null).nightBrightness).toBe(0.5);
  });

  it('tell listeners what changed, once, until unsubscribed', () => {
    const s = new SettingsStore(memory());
    const heard: string[][] = [];
    const off = s.subscribe((_, changed) => heard.push([...changed]));
    s.nightBrightness = 0.3;
    s.nightBrightness = 0.3; // no change, no call
    s.set({ quality: 'low', nightBrightness: 0.3 });
    off();
    s.nightBrightness = 0.9;
    expect(heard).toEqual([['nightBrightness'], ['quality']]);
    const viaOnChange: number[] = [];
    s.onChange((v) => viaOnChange.push(v.nightBrightness));
    s.reset();
    expect(viaOnChange).toEqual([0.5]);
  });

  it('read the quality saved before stage 11', () => {
    const s = new SettingsStore(memory({ 'spiritlands.quality': 'low' }));
    expect(s.quality).toBe('low');
    expect(s.nightBrightness).toBe(0.5);
  });
});
