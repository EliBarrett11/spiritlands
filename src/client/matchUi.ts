// Stage 7: the match flow around the game. The title screen (over the
// turning planet) with its settings, the pause menu, the end screen with
// both tribes' stats, attack alerts (a banner, a red flash round the screen
// edge; the minimap pings), and the small pause and speed buttons.
//
// Plain DOM, styled to match the rest of the HUD. None of it touches the
// sim: game.ts decides what each button does.

import { SPELLS, SPELL_BAR } from '../sim/spells';
import type { MatchState } from '../sim/state';
import type { TribeStats } from '../sim/outcome';
import { RESULT_DRAW, RESULT_NONE } from '../sim/outcome';
import { TICK_MS } from '../sim/state';
import type { Quality } from './shaders';
import { TRIBE_CSS } from './minimap';

export type DifficultyName = 'easy' | 'normal' | 'hard';

export interface MatchSettings {
  difficulty: DifficultyName;
  /** Blank: a new random seed each match. */
  seed: string;
  rival: boolean;
  quality: Quality;
  /** Stage 10: no fog of war (both tribes see the whole map). */
  reveal: boolean;
}

const SETTINGS_KEY = 'spiritlands.settings';
export const TRIBE_NAMES = ['Bison Clan', 'Heron Clan', 'Gold Clan', 'Violet Clan'];

export function loadSettings(): MatchSettings {
  const d: MatchSettings = { difficulty: 'normal', seed: '', rival: true, quality: 'high', reveal: false };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<MatchSettings>;
      if (s.difficulty === 'easy' || s.difficulty === 'normal' || s.difficulty === 'hard') d.difficulty = s.difficulty;
      if (typeof s.seed === 'string') d.seed = s.seed;
      if (typeof s.rival === 'boolean') d.rival = s.rival;
      if (s.quality === 'low' || s.quality === 'high') d.quality = s.quality;
      if (typeof s.reveal === 'boolean') d.reveal = s.reveal;
    }
  } catch { /* storage blocked or bad JSON */ }
  return d;
}

export function saveSettings(s: MatchSettings): void {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* storage blocked */ }
}

let styled = false;
function addStyle(): void {
  if (styled) return;
  styled = true;
  const css = document.createElement('style');
  css.textContent = `
  .mu-overlay { position: fixed; inset: 0; z-index: 40; display: flex; align-items: center; justify-content: center;
    font: 14px/1.4 system-ui, -apple-system, 'Segoe UI', sans-serif; color: #f3e6cc; }
  .mu-dim { background: radial-gradient(ellipse at center, rgba(4, 8, 16, 0.35), rgba(4, 8, 16, 0.85)); }
  .mu-panel { background: rgba(20, 14, 10, 0.88); border: 1px solid rgba(255, 190, 110, 0.4); border-radius: 12px;
    box-shadow: 0 10px 40px rgba(0, 0, 0, 0.6); padding: 22px 28px; min-width: 300px; text-align: center; }
  .mu-title { font: 700 54px/1.05 Georgia, 'Times New Roman', serif; letter-spacing: 2px; color: #ffe2a8;
    text-shadow: 0 2px 18px rgba(255, 150, 60, 0.55), 0 2px 2px #000; margin-bottom: 4px; }
  .mu-sub { color: #cdb894; margin-bottom: 18px; font-style: italic; }
  .mu-h { font: 700 30px/1.1 Georgia, serif; margin-bottom: 6px; }
  .mu-btn { display: inline-block; margin: 6px; padding: 9px 22px; border-radius: 8px; cursor: pointer;
    background: linear-gradient(#8a4a1e, #5c2f12); color: #ffefd2; border: 1px solid #c78a4a; font: 600 15px system-ui, sans-serif; }
  .mu-btn:hover { background: linear-gradient(#a65a26, #6e3916); }
  .mu-btn.big { font-size: 20px; padding: 12px 46px; }
  .mu-row { display: flex; align-items: center; justify-content: space-between; gap: 14px; margin: 8px 0; text-align: left; }
  .mu-row label { color: #d9c7a6; }
  .mu-seg button { background: rgba(255, 255, 255, 0.06); color: #e8d8b8; border: 1px solid rgba(255, 190, 110, 0.3);
    padding: 4px 10px; cursor: pointer; font: 13px system-ui, sans-serif; }
  .mu-seg button:first-child { border-radius: 6px 0 0 6px; } .mu-seg button:last-child { border-radius: 0 6px 6px 0; }
  .mu-seg button.on { background: rgba(255, 170, 80, 0.35); color: #fff; }
  .mu-row input { width: 110px; background: rgba(0, 0, 0, 0.35); color: #fff; border: 1px solid rgba(255, 190, 110, 0.3);
    border-radius: 6px; padding: 4px 8px; font: 13px ui-monospace, monospace; }
  .mu-stats { border-collapse: collapse; margin: 12px auto 6px; font-size: 13px; }
  .mu-stats td, .mu-stats th { padding: 3px 12px; border-bottom: 1px solid rgba(255, 255, 255, 0.08); }
  .mu-stats td:first-child { text-align: left; color: #cdb894; } .mu-stats td { text-align: right; }
  .mu-alert { position: fixed; top: 56px; left: 50%; transform: translateX(-50%); z-index: 30; padding: 8px 18px;
    background: rgba(90, 10, 6, 0.85); border: 1px solid rgba(255, 110, 80, 0.7); border-radius: 8px; color: #ffe8dc;
    font: 600 15px system-ui, sans-serif; cursor: pointer; box-shadow: 0 4px 18px rgba(0, 0, 0, 0.5); transition: opacity 0.4s; }
  .mu-alert small { opacity: 0.7; font-weight: 400; margin-left: 8px; }
  .mu-flash { position: fixed; inset: 0; z-index: 29; pointer-events: none; opacity: 0; transition: opacity 0.25s;
    box-shadow: inset 0 0 90px 30px rgba(255, 30, 20, 0.55); }
  .mu-ctl { position: fixed; bottom: 192px; right: 12px; z-index: 20; display: flex; gap: 6px; }
  .mu-ctl button { background: rgba(20, 14, 10, 0.8); color: #ffe9c0; border: 1px solid rgba(255, 190, 110, 0.45);
    border-radius: 6px; padding: 5px 10px; cursor: pointer; font: 600 13px system-ui, sans-serif; min-width: 40px; }
  .mu-ctl button.on { background: rgba(255, 170, 80, 0.35); }
  `;
  document.head.appendChild(css);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function button(text: string, onClick: () => void, cls = 'mu-btn'): HTMLButtonElement {
  const b = el('button', cls, text);
  b.addEventListener('click', (ev) => { ev.stopPropagation(); onClick(); });
  return b;
}

/** A row of buttons, one of which is on. */
function segmented<T extends string>(options: readonly T[], labels: readonly string[], get: () => T, set: (v: T) => void): HTMLDivElement {
  const box = el('div', 'mu-seg');
  const sync = () => box.querySelectorAll('button').forEach((b, k) => b.classList.toggle('on', options[k] === get()));
  options.forEach((o, k) => box.appendChild(button(labels[k] ?? o, () => { set(o); sync(); }, '')));
  sync();
  return box;
}

/** The title screen: Play, and the settings (remembered). */
export class TitleScreen {
  readonly el: HTMLDivElement;
  private s: MatchSettings;

  constructor(parent: HTMLElement, onPlay: (s: MatchSettings) => void) {
    addStyle();
    this.s = loadSettings();
    this.el = el('div', 'mu-overlay mu-dim');
    // To the left, so the turning planet shows beside it.
    this.el.style.justifyContent = 'flex-start';
    this.el.style.paddingLeft = '7vw';
    const panel = el('div', 'mu-panel');
    panel.style.background = 'rgba(20, 14, 10, 0.62)';
    panel.append(el('div', 'mu-title', 'Spiritlands'), el('div', 'mu-sub', 'Shape the land. Grow the Bison Clan. Outlast the Heron Clan.'));
    const play = button('Play', () => { saveSettings(this.s); onPlay({ ...this.s }); }, 'mu-btn big');
    play.dataset.action = 'play';
    panel.appendChild(play);
    const settings = el('div');
    settings.style.marginTop = '16px';
    const row = (name: string, control: HTMLElement) => {
      const r = el('div', 'mu-row');
      r.append(el('label', '', name), control);
      settings.appendChild(r);
    };
    row('Rival', segmented(['easy', 'normal', 'hard'] as const, ['Easy', 'Normal', 'Hard'], () => this.s.difficulty, (v) => { this.s.difficulty = v; saveSettings(this.s); }));
    row('Rival tribe', segmented(['on', 'off'] as const, ['On', 'Off (sandbox)'], () => (this.s.rival ? 'on' : 'off'), (v) => { this.s.rival = v === 'on'; saveSettings(this.s); }));
    row('Reveal the map', segmented(['off', 'on'] as const, ['Off', 'On'], () => (this.s.reveal ? 'on' : 'off'), (v) => { this.s.reveal = v === 'on'; saveSettings(this.s); }));
    row('Graphics', segmented(['high', 'low'] as const, ['High', 'Low'], () => this.s.quality, (v) => { this.s.quality = v; saveSettings(this.s); }));
    const seed = el('input');
    seed.placeholder = 'random';
    seed.value = this.s.seed;
    seed.addEventListener('input', () => { this.s.seed = seed.value.replace(/[^0-9-]/g, ''); saveSettings(this.s); });
    row('World seed', seed);
    panel.appendChild(settings);
    const keys = el('div', '', 'H home · C Spiritcaller · M pause · F speed · , idle Kin · . warriors · X guard · Z patrol · S stand ground');
    keys.style.cssText = 'margin-top:12px;color:#a8977a;font-size:12px;max-width:360px;margin-left:auto;margin-right:auto';
    panel.appendChild(keys);
    this.el.appendChild(panel);
    this.el.style.display = 'none';
    parent.appendChild(this.el);
  }

  get settings(): MatchSettings { return { ...this.s }; }
  /** Shows the title, hiding the game's HUD (everything on the page but `keep`). */
  show(keep: HTMLElement[] = []): void {
    this.el.style.display = 'flex';
    for (const c of document.body.children) {
      if (!(c instanceof HTMLElement) || c === this.el || keep.some((k) => c.contains(k)) || c.tagName === 'STYLE') continue;
      if (c.dataset.muHidden === undefined) {
        c.dataset.muHidden = c.style.visibility;
        c.style.visibility = 'hidden';
      }
    }
  }
  hide(): void {
    this.el.style.display = 'none';
    for (const c of document.body.querySelectorAll<HTMLElement>('[data-mu-hidden]')) {
      c.style.visibility = c.dataset.muHidden ?? '';
      delete c.dataset.muHidden;
    }
  }
  get visible(): boolean { return this.el.style.display !== 'none'; }
}

/** The pause menu: Resume, Restart, Main menu. */
export class PauseMenu {
  readonly el: HTMLDivElement;
  constructor(parent: HTMLElement, on: { resume: () => void; restart: () => void; menu: () => void }) {
    addStyle();
    this.el = el('div', 'mu-overlay mu-dim');
    const panel = el('div', 'mu-panel');
    panel.append(el('div', 'mu-h', 'Paused'));
    const col = el('div');
    col.style.cssText = 'display:flex;flex-direction:column;align-items:stretch;margin-top:10px';
    col.append(button('Resume', on.resume), button('Restart', on.restart), button('Main menu', on.menu));
    panel.appendChild(col);
    this.el.appendChild(panel);
    this.el.style.display = 'none';
    parent.appendChild(this.el);
  }
  show(): void { this.el.style.display = 'flex'; }
  hide(): void { this.el.style.display = 'none'; }
  get visible(): boolean { return this.el.style.display !== 'none'; }
}

/** Rows of the end screen's stats table. */
const STAT_ROWS: { label: string; value: (s: TribeStats) => number | string }[] = [
  { label: 'Peak population', value: (s) => s.peakPop },
  { label: 'Kin born', value: (s) => s.born },
  { label: 'Wanderers converted', value: (s) => s.converted },
  { label: 'Kin lost', value: (s) => s.kinLost },
  { label: 'Wood gathered', value: (s) => s.wood },
  { label: 'Buildings built / lost', value: (s) => `${s.built} / ${s.buildingsLost}` },
  { label: 'Warriors trained / lost', value: (s) => `${s.trained} / ${s.unitsLost}` },
  { label: 'Kills', value: (s) => s.kills },
  { label: 'Spells cast', value: (s) => s.spells },
  // Stage 8.
  { label: 'Fireballs thrown', value: (s) => s.fireballs },
  { label: 'Buildings sabotaged', value: (s) => s.sabotaged },
  { label: 'Won over by chant', value: (s) => s.chanted },
  { label: 'Warriors taken by chant', value: (s) => s.unitsTaken },
];

export function formatMatchTime(ticks: number): string {
  const secs = Math.floor((ticks * TICK_MS) / 1000);
  const m = Math.floor(secs / 60), s = secs % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** The end screen: who won, the match time, both tribes' stats. */
export class EndScreen {
  readonly el: HTMLDivElement;
  private body: HTMLDivElement;
  constructor(parent: HTMLElement, on: { again: () => void; menu: () => void }) {
    addStyle();
    this.el = el('div', 'mu-overlay mu-dim');
    const panel = el('div', 'mu-panel');
    this.body = el('div');
    panel.appendChild(this.body);
    const again = button('Play again', on.again);
    again.dataset.action = 'again';
    panel.append(again, button('Main menu', on.menu));
    this.el.appendChild(panel);
    this.el.style.display = 'none';
    parent.appendChild(this.el);
  }

  show(match: MatchState, local: number): void {
    const r = match.result;
    const won = r.winner === local;
    const head = el('div', 'mu-h', r.winner === RESULT_DRAW ? 'Both tribes are gone' : won ? 'Victory' : 'Defeat');
    head.style.color = won ? '#ffe08a' : r.winner === RESULT_DRAW ? '#ddd' : '#ff9a80';
    const loser = match.tribes.find((t) => t.defeated >= 0 && t.id !== local);
    const sub = el('div', 'mu-sub',
      r.winner === RESULT_DRAW ? 'No one is left standing.'
        : won ? `The ${TRIBE_NAMES[loser?.id ?? 1] ?? 'rival'} is no more.` : 'Your people are gone from the land.');
    const time = el('div', '', `Match time ${formatMatchTime(r.endTick)}`);
    time.style.marginBottom = '4px';
    const table = el('table', 'mu-stats');
    const hr = el('tr');
    hr.appendChild(el('th'));
    for (const t of match.tribes) {
      const th = el('th', '', TRIBE_NAMES[t.id] ?? `Tribe ${t.id}`);
      th.style.color = TRIBE_CSS[t.id] ?? '#fff';
      hr.appendChild(th);
    }
    table.appendChild(hr);
    for (const row of STAT_ROWS) {
      const tr = el('tr');
      tr.appendChild(el('td', '', row.label));
      for (const t of match.tribes) tr.appendChild(el('td', '', String(row.value(t.stats))));
      table.appendChild(tr);
    }
    // Stage 9: each spell any tribe cast: casts, units killed and buildings wrecked by it.
    for (const sp of SPELL_BAR) {
      if (!match.tribes.some((t) => t.spellCasts[sp]! > 0)) continue;
      const tr = el('tr');
      tr.appendChild(el('td', '', `${SPELLS[sp]!.name}: cast / kills / wrecks`));
      for (const t of match.tribes) tr.appendChild(el('td', '', `${t.spellCasts[sp]} / ${t.spellKills[sp]} / ${t.spellWrecks[sp]}`));
      table.appendChild(tr);
    }
    this.body.replaceChildren(head, sub, time, table);
    this.el.style.display = 'flex';
  }
  hide(): void { this.el.style.display = 'none'; }
  get visible(): boolean { return this.el.style.display !== 'none'; }
}

/** Whether a match has ended. */
export function matchOver(match: MatchState): boolean {
  return match.result.winner !== RESULT_NONE;
}

/** Attack alerts: a banner (click to jump there) and a red flash round the screen edge. */
export class Alerts {
  private banner: HTMLDivElement;
  private flash: HTMLDivElement;
  private hideAt = 0;
  private target: unknown = null;

  constructor(parent: HTMLElement, private onJump: (target: unknown) => void) {
    addStyle();
    this.banner = el('div', 'mu-alert');
    this.banner.style.display = 'none';
    this.banner.addEventListener('click', () => { if (this.target) this.onJump(this.target); });
    this.flash = el('div', 'mu-flash');
    parent.append(this.flash, this.banner);
  }

  /** Shows an alert for a few seconds; `target` is handed back on a click. */
  show(text: string, target: unknown, now: number): void {
    this.banner.innerHTML = '';
    this.banner.append(document.createTextNode(text), el('small', '', 'click to look'));
    this.banner.style.display = 'block';
    this.banner.style.opacity = '1';
    this.target = target;
    this.hideAt = now + 6;
    this.flash.style.opacity = '1';
    setTimeout(() => { this.flash.style.opacity = '0'; }, 450);
    setTimeout(() => { this.flash.style.opacity = '0.8'; }, 700);
    setTimeout(() => { this.flash.style.opacity = '0'; }, 1100);
  }

  update(now: number): void {
    if (this.banner.style.display === 'none') return;
    if (now > this.hideAt) this.banner.style.display = 'none';
    else if (now > this.hideAt - 0.5) this.banner.style.opacity = '0';
  }

  clear(): void { this.banner.style.display = 'none'; this.flash.style.opacity = '0'; }
}

/** The pause and speed buttons (top right, beside the minimap). */
export class MatchControls {
  private pauseBtn: HTMLButtonElement;
  private speedBtn: HTMLButtonElement;
  readonly el: HTMLDivElement;
  constructor(parent: HTMLElement, on: { pause: () => void; speed: () => void }) {
    addStyle();
    this.el = el('div', 'mu-ctl');
    this.pauseBtn = button('II', on.pause, '');
    this.pauseBtn.title = 'Pause (M)';
    this.speedBtn = button('1x', on.speed, '');
    this.speedBtn.title = 'Game speed, 1x or 2x (F)';
    this.el.append(this.pauseBtn, this.speedBtn);
    parent.appendChild(this.el);
  }
  update(speed: number): void {
    const t = `${speed}x`;
    if (this.speedBtn.textContent !== t) this.speedBtn.textContent = t;
    this.speedBtn.classList.toggle('on', speed > 1);
  }
}
