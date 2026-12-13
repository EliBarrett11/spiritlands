// Stage 11: the settings panel, opened from the title screen and the pause
// menu. Graphics quality, Night brightness (dark .. bright, the middle is the
// designed look), camera shake, the building look (stage 11c), unit relief (stage 11d), the sound volumes (placeholders until the
// sound stage) and the list of keys. Everything is saved at once by the
// settings store (src/client/settings.ts); Esc or Done closes it.

import { DEFAULT_SETTINGS, settings, type ClientSettings } from '../settings';
import { KEY_HELP } from '../hud';
import { getLook, LOOK_NAMES, LOOKS, setLook } from '../buildings3d'; // 11f(K): no Building turning row (Follow is gone)
import { glyph, h, keycap, uiButton } from './kit';
import { unitReliefSwitch } from '../relief/unitReliefSetting';
import { LODGE_STYLES, LODGE_STYLE_NAMES, lodgeStyleSwitch } from '../lodgeStyle'; // 11g(G)
import { ensureTheme } from './theme';
import { sfx } from './sfx';

type Tab = 'game' | 'sound' | 'keys';

/** A segmented switch (two or three options). */
export function segmented<T extends string>(options: readonly T[], labels: readonly string[], get: () => T, set: (v: T) => void): HTMLDivElement {
  const box = h('div', 'ui-seg');
  const sync = () => box.querySelectorAll('button').forEach((b, k) => b.classList.toggle('on', options[k] === get()));
  options.forEach((o, k) => {
    const b = h('button', '', labels[k] ?? o);
    b.type = 'button';
    b.addEventListener('click', (e) => { e.stopPropagation(); if (get() !== o) sfx.play('ui.toggle'); set(o); sync(); });
    box.appendChild(b);
  });
  sync();
  (box as HTMLDivElement & { sync?: () => void }).sync = sync;
  return box;
}

/** A themed slider 0..1 with end labels and a mark at the default. */
function slider(opts: { get: () => number; set: (v: number) => void; left: string; right: string; mark?: number; disabled?: boolean; name: string }): HTMLDivElement {
  const box = h('div', `ui-slider${opts.disabled ? ' dis' : ''}`);
  const input = document.createElement('input');
  input.type = 'range';
  input.min = '0';
  input.max = '100';
  input.step = '1';
  input.setAttribute('aria-label', opts.name);
  const track = h('div', 'sl-track');
  if (opts.mark !== undefined) {
    const m = h('div', 'sl-mark');
    m.style.left = `${opts.mark * 100}%`;
    track.appendChild(m);
  }
  const wrap = h('div', 'sl-wrap');
  wrap.append(track, input);
  box.append(h('span', 'sl-l', opts.left), wrap, h('span', 'sl-r', opts.right));
  let lastSound = 0;
  const sync = () => {
    const v = opts.get();
    input.value = String(Math.round(v * 100));
    box.style.setProperty('--v', `${(v * 100).toFixed(1)}%`);
  };
  input.addEventListener('input', () => {
    opts.set(Number(input.value) / 100);
    sync();
    const now = performance.now();
    if (now - lastSound > 70) { sfx.play('ui.slider'); lastSound = now; }
  });
  input.addEventListener('keydown', (e) => e.stopPropagation());
  sync();
  (box as HTMLDivElement & { sync?: () => void }).sync = sync;
  return box;
}

export class SettingsPanel {
  readonly el: HTMLDivElement;
  private body: HTMLDivElement;
  private tabs = new Map<Tab, HTMLButtonElement>();
  private pages = new Map<Tab, HTMLDivElement>();
  private syncers: (() => void)[] = [];
  private onClose: (() => void) | null = null;

  constructor(parent: HTMLElement = document.body) {
    ensureTheme();
    this.el = h('div', 'mu-overlay mu-dim mu-settings');
    this.el.style.display = 'none';
    const panel = h('div', 'mu-panel ui-frame settings-panel');
    panel.innerHTML = `<div class="mu-h">${glyph('gear', 'h-ico')}Settings</div>`;
    const tabRow = h('div', 'set-tabs');
    for (const [tab, label, icon, key] of [['game', 'Game', 'eye', '1'], ['sound', 'Sound', 'sound', '2'], ['keys', 'Controls', 'keys', '3']] as const) {
      const b = uiButton({ icon, label, key, cls: 'set-tab', onClick: () => this.show(tab) });
      this.tabs.set(tab, b);
      tabRow.appendChild(b);
    }
    this.body = h('div', 'set-body');
    panel.append(tabRow, this.body);
    this.pages.set('game', this.gamePage());
    this.pages.set('sound', this.soundPage());
    this.pages.set('keys', this.keysPage());
    for (const p of this.pages.values()) this.body.appendChild(p);
    const foot = h('div', 'mu-foot');
    foot.append(
      uiButton({ label: 'Reset to defaults', cls: 'ghost', onClick: () => { settings.reset(); this.sync(); } }),
      uiButton({ label: 'Done', key: 'Esc', cls: 'primary', onClick: () => this.close() }),
    );
    panel.appendChild(foot);
    this.el.appendChild(panel);
    this.el.addEventListener('pointerdown', (e) => { if (e.target === this.el) this.close(); });
    parent.appendChild(this.el);
    this.show('game');
    settings.subscribe(() => this.sync());
    // While open, the panel has the keyboard: Esc closes it, nothing reaches the game.
    window.addEventListener('keydown', (e) => {
      if (!this.visible) return;
      if (e.key === 'Escape') this.close();
      else if (e.key === '1') this.show('game');
      else if (e.key === '2') this.show('sound');
      else if (e.key === '3') this.show('keys');
      e.stopImmediatePropagation();
    }, true);
  }

  private row(label: string, control: HTMLElement, hint = ''): HTMLDivElement {
    const r = h('div', 'set-row');
    const l = h('div', 'set-l');
    l.innerHTML = `<div class="set-n">${label}</div>${hint ? `<div class="set-hint">${hint}</div>` : ''}`;
    r.append(l, control);
    return r;
  }

  private bind<T extends HTMLElement>(el: T): T {
    const s = (el as T & { sync?: () => void }).sync;
    if (s) this.syncers.push(s);
    return el;
  }

  private gamePage(): HTMLDivElement {
    const p = h('div', 'set-page');
    p.append(
      h('div', 'set-sec', 'Graphics'),
      this.row('Quality', this.bind(segmented(['high', 'low'] as const, ['High', 'Low'], () => settings.quality, (v) => { settings.quality = v; })),
        'High adds bloom, clouds and their shadows, the sea swell and detail. Low is faster on slower machines. (G)'),
      this.row('Night brightness', this.bind(slider({
        name: 'Night brightness', left: 'dark', right: 'bright', mark: DEFAULT_SETTINGS.nightBrightness,
        get: () => settings.nightBrightness, set: (v) => { settings.nightBrightness = v; },
      })), 'How much you can see at night. The mark is the designed look.'),
      this.row('Camera shake', this.bind(segmented(['on', 'off'] as const, ['On', 'Off'], () => (settings.cameraShake ? 'on' : 'off'), (v) => { settings.cameraShake = v === 'on'; })),
        'A rumble while shaping the land and for big spells.'),
      this.row('Buildings', this.bind(segmented(LOOKS, LOOKS.map((l) => LOOK_NAMES[l]), getLook, setLook)),
        'Flat pictures, pictures with relief, or solid shapes with the pictures on them. (Shift+B)'),
      this.row('Unit relief', this.bind(segmented(['on', 'off'] as const, ['On', 'Off'], () => (unitReliefSwitch.get() ? 'on' : 'off'), (v) => unitReliefSwitch.set(v === 'on'))),
        'Units drawn softly rounded and lit from the side the light is on, casting their real shadows. Off: the flat pictures.'),
      // 11g(G): the modelled Lodge trial.
      this.row('Lodge style', this.bind(segmented(LODGE_STYLES, LODGE_STYLES.map((l) => LODGE_STYLE_NAMES[l]), () => lodgeStyleSwitch.get(), (v) => lodgeStyleSwitch.set(v))),
        'Painted: the Lodge as a shape with its paintings on it. Modelled: a Lodge built from logs, thatch and stones at its true size, drawn as pixel art.'),
    );
    const icons = p.querySelector('.ui-slider');
    if (icons) {
      icons.querySelector('.sl-l')!.insertAdjacentHTML('afterbegin', glyph('moon'));
      icons.querySelector('.sl-r')!.insertAdjacentHTML('beforeend', glyph('sun'));
    }
    return p;
  }

  private soundPage(): HTMLDivElement {
    const p = h('div', 'set-page');
    const vol = (name: string, key: 'masterVolume' | 'musicVolume' | 'effectsVolume') =>
      this.row(name, this.bind(slider({
        name, left: '0', right: '100', disabled: false,
        get: () => settings[key], set: (v) => settings.set({ [key]: v } as Partial<ClientSettings>),
      })));
    p.append(
      h('div', 'set-sec', 'Sound'),
      h('div', 'set-note', 'Spiritlands has no sound yet: these are kept for the sound stage.'),
      vol('Master', 'masterVolume'), vol('Music', 'musicVolume'), vol('Effects', 'effectsVolume'),
    );
    return p;
  }

  private keysPage(): HTMLDivElement {
    const p = h('div', 'set-page keys');
    const list = h('div', 'set-keys');
    for (const [k, v] of KEY_HELP) {
      const caps = k.split(' · ').map((alt) => keycap(alt, 'wide')).join('<span class="or">·</span>');
      list.insertAdjacentHTML('beforeend', `<div class="kr"><div class="kk">${caps}</div><div class="kv">${v}</div></div>`);
    }
    p.append(list);
    return p;
  }

  private show(tab: Tab): void {
    for (const [t, b] of this.tabs) b.classList.toggle('on', t === tab);
    for (const [t, p] of this.pages) p.classList.toggle('on', t === tab);
  }

  private sync(): void {
    for (const s of this.syncers) s();
  }

  open(onClose?: () => void): void {
    this.onClose = onClose ?? null;
    this.sync();
    this.el.style.display = 'flex';
    this.el.classList.remove('in');
    void this.el.offsetWidth;
    this.el.classList.add('in');
    sfx.play('ui.open');
  }

  close(): void {
    if (!this.visible) return;
    this.el.style.display = 'none';
    sfx.play('ui.close');
    const fn = this.onClose;
    this.onClose = null;
    fn?.();
  }

  get visible(): boolean { return this.el.style.display !== 'none'; }
}

let panel: SettingsPanel | null = null;
/** The one settings panel. */
export function settingsPanel(): SettingsPanel {
  return (panel ??= new SettingsPanel());
}
