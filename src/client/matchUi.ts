// Stage 7: the match flow around the game. The title screen (over the
// turning planet) with its settings, the pause menu, the end screen with
// both tribes' stats, attack alerts (a banner, a red flash round the screen
// edge; the minimap pings), and the small pause and speed buttons.
//
// Plain DOM, styled to match the rest of the HUD. None of it touches the
// sim: game.ts decides what each button does.
//
// Stage 11: every screen in the carved wood and bone style (ui/theme.css),
// with the settings panel (ui/settingsPanel.ts) on the title and pause
// screens, keys on every button, and alerts that slide in under the top bar.

import { SPELLS, SPELL_BAR } from '../sim/spells';
import type { MatchState } from '../sim/state';
import type { TribeStats } from '../sim/outcome';
import { RESULT_DRAW, RESULT_NONE } from '../sim/outcome';
import { TICK_MS } from '../sim/state';
import type { Quality } from './shaders';
import { tribeCss } from './tribePalette';
import { clanName } from './names';
import { settings } from './settings';
import { ensureTheme } from './ui/theme';
import { glyph, keycap, uiButton } from './ui/kit';
import { dock } from './ui/layout';
import { topBar } from './ui/topBar';
import { sfx } from './ui/sfx';
import { settingsPanel } from './ui/settingsPanel';
import { VEHICLE_STAT_ROWS } from './vehicleUi'; // stage 11b

export type DifficultyName = 'easy' | 'normal' | 'hard';

export interface MatchSettings {
  difficulty: DifficultyName;
  /** Blank: a new random seed each match. */
  seed: string;
  rival: boolean;
  quality: Quality;
  /** Stage 10: no fog of war (both tribes see the whole map). */
  reveal: boolean;
  /** Stage 13: the single-player lobby's other slots: an AI difficulty (0..2) each, or -1 closed. */
  ais: number[];
  /** Stage 13: game speed for the match, 1 or 2. */
  speed: number;
}

const SETTINGS_KEY = 'spiritlands.settings';

export function loadSettings(): MatchSettings {
  const d: MatchSettings = { difficulty: 'normal', seed: '', rival: true, quality: 'high', reveal: false, ais: [1, -1, -1], speed: 1 };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<MatchSettings>;
      if (s.difficulty === 'easy' || s.difficulty === 'normal' || s.difficulty === 'hard') d.difficulty = s.difficulty;
      if (typeof s.seed === 'string') d.seed = s.seed;
      if (typeof s.rival === 'boolean') d.rival = s.rival;
      if (s.quality === 'low' || s.quality === 'high') d.quality = s.quality;
      if (typeof s.reveal === 'boolean') d.reveal = s.reveal;
      if (Array.isArray(s.ais) && s.ais.length === 3 && s.ais.every((a) => Number.isInteger(a) && a >= -1 && a <= 2)) d.ais = s.ais;
      else if (s.rival === false) d.ais = [-1, -1, -1]; // before stage 13: the sandbox
      else d.ais = [Math.max(0, ['easy', 'normal', 'hard'].indexOf(d.difficulty)), -1, -1];
      if (s.speed === 2) d.speed = 2;
    }
  } catch { /* storage blocked or bad JSON */ }
  // Stage 11: the graphics quality lives in the client settings store.
  d.quality = settings.quality;
  return d;
}

export function saveSettings(s: MatchSettings): void {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* storage blocked */ }
}

function addStyle(): void {
  ensureTheme();
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

/** A menu button: label, key hint, and the menu style. */
function button(text: string, onClick: () => void, cls = '', key = ''): HTMLButtonElement {
  return uiButton({ label: text, key, cls: `mu-btn ${cls}`.trim(), onClick: () => onClick() });
}

/** Shows an overlay with its fade-in. */
function reveal(e: HTMLElement): void {
  e.style.display = 'flex';
  e.classList.remove('in');
  void e.offsetWidth;
  e.classList.add('in');
}

/** The carved crest over the title. */
const CREST = `<svg class="crest" viewBox="0 0 240 40" aria-hidden="true">
  <path d="M8 20h86M146 20h86" stroke="#cbb994" stroke-width="1.4" opacity=".7"/>
  <path d="M30 20l8-5 8 5-8 5zM194 20l8-5 8 5-8 5z" fill="#f2c46b" opacity=".85"/>
  <circle cx="120" cy="20" r="15" fill="#1a110a" stroke="#e9dcc0" stroke-width="1.6"/>
  <circle cx="120" cy="20" r="10" fill="none" stroke="#f2c46b" stroke-width="1" opacity=".7"/>
  <path d="M120 9c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z" fill="#5ff0e0"/>
  <path d="M100 20h-6M140 20h6" stroke="#e9dcc0" stroke-width="1.6"/>
</svg>`;

/**
 * The title screen. Stage 13: Single player and Play online (both open the
 * lobby screen, shown in this same overlay over the turning planet), and the
 * settings. The match options moved to the lobby.
 */
export class TitleScreen {
  readonly el: HTMLDivElement;
  private panel: HTMLDivElement;
  private note: HTMLDivElement;
  private lobbyEl: HTMLElement | null = null;
  private lobbyKey: ((e: KeyboardEvent) => boolean) | null = null;
  private rejoinBtn: HTMLButtonElement;
  private onRejoin: (() => void) | null = null;

  constructor(parent: HTMLElement, private on: { single: () => void; online: () => void }) {
    addStyle();
    this.el = el('div', 'mu-overlay mu-title-screen');
    const panel = el('div', 'mu-panel ui-frame title-panel');
    this.panel = panel;
    const head = el('div', 'title-head');
    head.innerHTML = `${CREST}<div class="mu-title">Spiritlands</div>` +
      `<div class="mu-sub">Shape the land. Grow your clan. Outlast the others.</div>`;
    panel.appendChild(head);
    const single = button('Single player', () => { sfx.play('ui.open'); on.single(); }, 'big primary', 'Enter');
    single.insertAdjacentHTML('afterbegin', glyph('play'));
    single.dataset.action = 'single';
    const online = button('Play online', () => { sfx.play('ui.open'); on.online(); }, 'big', 'P');
    online.insertAdjacentHTML('afterbegin', glyph('pop'));
    online.dataset.action = 'online';
    const col = el('div', 'mu-col title-play');
    // Stage 13: "Rejoin match (ABCDE)" when a token from an earlier visit is stored.
    this.rejoinBtn = button('Rejoin match', () => this.onRejoin?.(), 'rejoin', 'J');
    this.rejoinBtn.insertAdjacentHTML('afterbegin', glyph('patrol'));
    this.rejoinBtn.dataset.action = 'rejoin';
    this.rejoinBtn.style.display = 'none';
    col.append(single, online, this.rejoinBtn);
    panel.appendChild(col);
    this.note = el('div', 'title-note');
    this.note.style.display = 'none';
    panel.appendChild(this.note);
    const foot = el('div', 'title-foot');
    const set = uiButton({ icon: 'gear', label: 'Settings', key: 'O', cls: 'mu-btn', onClick: () => settingsPanel().open() });
    set.dataset.action = 'settings';
    foot.appendChild(set);
    panel.appendChild(foot);
    const keys = el('div', 'title-keys');
    keys.innerHTML = [['H', 'home'], ['C', 'Spiritcaller'], ['M', 'pause'], ['F', 'speed'], [',', 'idle Kin'], ['.', 'warriors'],
      ['X', 'guard'], ['Z', 'patrol'], ['S', 'stand']].map(([k, v]) => `<span>${keycap(k!)} ${v}</span>`).join('');
    panel.appendChild(keys);
    this.el.append(panel, el('div', 'title-vignette'));
    this.el.style.display = 'none';
    parent.appendChild(this.el);
    window.addEventListener('keydown', (e) => {
      if (!this.visible || settingsPanel().visible) return;
      if (this.lobbyEl) {
        if (this.lobbyKey?.(e)) e.preventDefault();
        return;
      }
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'Enter') { e.preventDefault(); this.on.single(); }
      else if (e.key === 'p' || e.key === 'P') this.on.online();
      else if ((e.key === 'j' || e.key === 'J') && this.onRejoin) this.onRejoin();
      else if (e.key === 'o' || e.key === 'O') settingsPanel().open();
    });
  }

  /** Stage 13: offers "Rejoin match (CODE)" (null hides it). */
  setRejoin(code: string | null, on: (() => void) | null): void {
    this.onRejoin = code ? on : null;
    this.rejoinBtn.style.display = code ? '' : 'none';
    const lb = this.rejoinBtn.querySelector('.lb');
    if (lb) lb.textContent = code ? `Rejoin match (${code})` : 'Rejoin match';
  }

  /** A short note under the buttons ("Online play isn't set up yet"); '' hides it. */
  message(text: string): void {
    this.note.textContent = text;
    this.note.style.display = text ? '' : 'none';
    if (text) {
      this.note.classList.remove('in');
      void this.note.offsetWidth;
      this.note.classList.add('in');
    }
  }

  /** Shows the lobby screen in place of the title's panel (`key` gets the keys while it is up). */
  showLobby(lobby: HTMLElement, key: (e: KeyboardEvent) => boolean): void {
    this.message('');
    if (this.lobbyEl !== lobby) {
      this.lobbyEl?.remove();
      this.lobbyEl = lobby;
      this.el.insertBefore(lobby, this.panel);
    }
    this.lobbyKey = key;
    this.panel.style.display = 'none';
    lobby.style.display = '';
    this.el.classList.add('lobby-mode');
    this.el.classList.remove('in');
    void this.el.offsetWidth;
    this.el.classList.add('in');
  }

  /** Back to the title's own panel. */
  showMain(): void {
    if (this.lobbyEl) this.lobbyEl.style.display = 'none';
    this.lobbyEl = null;
    this.lobbyKey = null;
    this.panel.style.display = '';
    this.el.classList.remove('lobby-mode');
  }

  /** Stage 13: whether `el` is the panel shown in place of the title's (the lobby, or the Play online panel). */
  showing(el: HTMLElement): boolean {
    return this.lobbyEl === el && el.style.display !== 'none';
  }

  /** Whether the lobby is up. */
  get inLobby(): boolean {
    return this.lobbyEl !== null;
  }

  /** Shows the title, hiding the game's HUD (everything on the page but `keep`). */
  show(keep: HTMLElement[] = []): void {
    reveal(this.el);
    document.body.classList.add('ui-title');
    for (const c of document.body.children) {
      if (!(c instanceof HTMLElement) || c === this.el || keep.some((k) => c.contains(k)) || c.tagName === 'STYLE') continue;
      if (c.classList.contains('mu-settings') || c.classList.contains('ui-tip')) continue;
      if (c.dataset.muHidden === undefined) {
        c.dataset.muHidden = c.style.visibility;
        c.style.visibility = 'hidden';
      }
    }
  }
  hide(): void {
    this.el.style.display = 'none';
    document.body.classList.remove('ui-title');
    for (const c of document.body.querySelectorAll<HTMLElement>('[data-mu-hidden]')) {
      c.style.visibility = c.dataset.muHidden ?? '';
      delete c.dataset.muHidden;
    }
  }
  get visible(): boolean { return this.el.style.display !== 'none'; }
}

/** The pause menu: Resume, Settings, Restart, Main menu. */
export class PauseMenu {
  readonly el: HTMLDivElement;
  private restartBtn: HTMLButtonElement;
  private menuBtn: HTMLButtonElement;
  private title: HTMLDivElement;
  private confirm: HTMLDivElement;
  private online = false;
  private onLeave: (() => void) | null = null;
  constructor(parent: HTMLElement, on: { resume: () => void; restart: () => void; menu: () => void }) {
    addStyle();
    this.el = el('div', 'mu-overlay mu-dim mu-pause');
    const panel = el('div', 'mu-panel ui-frame pause-panel');
    panel.innerHTML = CREST;
    this.title = el('div', 'mu-h', 'Paused');
    panel.appendChild(this.title);
    const col = el('div', 'mu-col');
    const resume = button('Resume', on.resume, 'primary', 'M');
    resume.insertAdjacentHTML('afterbegin', glyph('play'));
    resume.dataset.action = 'resume';
    const set = button('Settings', () => settingsPanel().open(), '', 'O');
    set.insertAdjacentHTML('afterbegin', glyph('gear'));
    set.dataset.action = 'settings';
    const restart = button('Restart', on.restart, '', 'R');
    restart.insertAdjacentHTML('afterbegin', glyph('patrol'));
    const menu = button('Main menu', () => (this.online ? this.askLeave() : on.menu()), '', 'Q');
    menu.insertAdjacentHTML('afterbegin', glyph('home'));
    menu.dataset.action = 'menu';
    this.restartBtn = restart;
    this.menuBtn = menu;
    col.append(resume, set, restart, menu);
    panel.appendChild(col);
    // Stage 13: online, Leave match asks first.
    this.confirm = el('div', 'pause-confirm');
    this.confirm.innerHTML = '<p>Leave the match? Your tribe goes to the AI and you can\'t come back.</p>';
    const yes = button('Leave match', () => { this.confirm.style.display = 'none'; this.onLeave?.(); }, 'primary');
    yes.dataset.action = 'leave-confirm';
    const no = button('Stay', () => { this.confirm.style.display = 'none'; });
    this.confirm.append(yes, no);
    this.confirm.style.display = 'none';
    panel.appendChild(this.confirm);
    panel.appendChild(el('div', 'mu-hint', 'M or Esc to resume'));
    this.el.appendChild(panel);
    this.el.style.display = 'none';
    parent.appendChild(this.el);
    // The menu's own keys (game.ts passes only M and Esc through while paused).
    window.addEventListener('keydown', (e) => {
      if (!this.visible || settingsPanel().visible || e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === 'o') set.click();
      else if (k === 'r' && !e.shiftKey && !this.online) restart.click();
      else if (k === 'q') menu.click();
    });
  }
  show(): void { this.confirm.style.display = 'none'; reveal(this.el); sfx.play('ui.open'); }
  hide(): void { if (this.visible) sfx.play('ui.close'); this.el.style.display = 'none'; }

  /** Stage 13: online the menu doesn't stop the world (the title says so), Restart goes and Main menu becomes Leave match. */
  setOnline(online: boolean, onLeave: (() => void) | null = null, heading = 'Paused'): void {
    this.online = online;
    this.onLeave = onLeave;
    this.restartBtn.style.display = online ? 'none' : '';
    const lb = this.menuBtn.querySelector('.lb');
    if (lb) lb.textContent = online ? 'Leave match' : 'Main menu';
    this.title.textContent = heading;
  }

  private askLeave(): void {
    this.confirm.style.display = '';
  }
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
  ...VEHICLE_STAT_ROWS, // stage 11b: canoes and balloons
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
  private againBtn: HTMLButtonElement;
  private menuBtn: HTMLButtonElement;
  constructor(parent: HTMLElement, on: { again: () => void; menu: () => void }) {
    addStyle();
    this.el = el('div', 'mu-overlay mu-dim mu-end');
    const panel = el('div', 'mu-panel ui-frame end-panel');
    this.body = el('div');
    panel.appendChild(this.body);
    const row = el('div', 'mu-foot');
    const again = button('Play again', on.again, 'primary', 'Enter');
    again.insertAdjacentHTML('afterbegin', glyph('play'));
    again.dataset.action = 'again';
    const menu = button('Main menu', on.menu, '', 'Q');
    menu.insertAdjacentHTML('afterbegin', glyph('home'));
    this.againBtn = again;
    this.menuBtn = menu;
    row.append(again, menu);
    panel.appendChild(row);
    this.el.appendChild(panel);
    this.el.style.display = 'none';
    parent.appendChild(this.el);
    window.addEventListener('keydown', (e) => {
      if (!this.visible || settingsPanel().visible) return;
      if (e.key === 'Enter') { e.preventDefault(); on.again(); }
      else if (e.key === 'q' || e.key === 'Q') on.menu();
    });
  }

  /** Stage 13: the buttons' labels (online: Back to lobby, Leave). */
  setLabels(again: string, menu: string): void {
    const a = this.againBtn.querySelector('.lb'), m = this.menuBtn.querySelector('.lb');
    if (a) a.textContent = again;
    if (m) m.textContent = menu;
  }

  /**
   * Who won and every tribe's stats (up to four columns). `local` -1: a
   * spectator. `names` (online): each tribe's player, under its clan.
   */
  show(match: MatchState, local: number, names: readonly string[] = []): void {
    const r = match.result;
    const won = local >= 0 && r.winner === local;
    const draw = r.winner === RESULT_DRAW;
    const watching = local < 0;
    this.el.classList.toggle('won', won);
    this.el.classList.toggle('lost', !won && !draw && !watching);
    this.el.classList.toggle('many', match.tribes.length > 2);
    const banner = el('div', 'end-banner');
    const n = match.tribes.length;
    const head = watching ? (draw ? 'A draw' : r.winner >= 0 ? `The ${clanName(match, r.winner)} wins` : 'The match is over')
      : draw ? (n > 2 ? 'The last tribes fell together' : 'Both tribes are gone') : won ? 'Victory' : 'Defeat';
    banner.innerHTML = `${CREST}<div class="mu-h end-h">${head}</div>`;
    // Stage 13: the tribes are named by their colour's clan.
    const losers = match.tribes.filter((t) => t.defeated >= 0 && t.id !== local);
    const winner = r.winner >= 0 && r.winner !== local ? `The ${clanName(match, r.winner)} rules the land.` : '';
    const sub = el('div', 'mu-sub',
      watching ? (draw ? 'No one is left standing.' : r.winner >= 0 ? `The ${clanName(match, r.winner)} rules the land.` : '')
      : draw ? 'No one is left standing.'
        : won ? (losers.length === 1 ? `The ${clanName(match, losers[0]!.id)} is no more.` : 'Every other clan is gone from the land.')
          : `Your people are gone from the land.${winner ? ` ${winner}` : ''}`);
    const time = el('div', 'end-time');
    time.innerHTML = `${glyph('time')} Match time <b>${formatMatchTime(r.endTick)}</b>`;
    const table = el('table', 'mu-stats');
    const hr = el('tr');
    hr.appendChild(el('th'));
    for (const t of match.tribes) {
      const th = el('th', '', clanName(match, t.id));
      th.style.color = tribeCss(t.id);
      if (names[t.id]) th.appendChild(el('small', '', names[t.id]!));
      if (t.id === local) th.classList.add('you');
      if (t.id === r.winner) th.classList.add('win');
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
      const tr = el('tr', 'spell');
      tr.appendChild(el('td', '', `${SPELLS[sp]!.name}: cast / kills / wrecks`));
      for (const t of match.tribes) tr.appendChild(el('td', '', `${t.spellCasts[sp]} / ${t.spellKills[sp]} / ${t.spellWrecks[sp]}`));
      table.appendChild(tr);
    }
    const scroll = el('div', 'mu-scroll');
    scroll.appendChild(table);
    this.body.replaceChildren(banner, sub, time, scroll);
    reveal(this.el);
    sfx.play('ui.open');
  }
  hide(): void { this.el.style.display = 'none'; }
  get visible(): boolean { return this.el.style.display !== 'none'; }
}

/** Whether a match has ended. */
export function matchOver(match: MatchState): boolean {
  return match.result.winner !== RESULT_NONE;
}

/** Alerts: a banner sliding in under the top bar (click to jump there) and, for attacks, a red flash round the screen edge. */
export class Alerts {
  private banner: HTMLDivElement;
  private text: HTMLDivElement;
  private flash: HTMLDivElement;
  private hideAt = 0;
  private target: unknown = null;

  constructor(parent: HTMLElement, private onJump: (target: unknown) => void) {
    addStyle();
    this.banner = el('div', 'mu-alert ui-frame');
    this.text = el('div', 'al-t');
    const icon = el('div', 'al-i');
    this.banner.append(icon, this.text);
    this.banner.addEventListener('click', () => { if (this.target) this.onJump(this.target); });
    this.flash = el('div', 'mu-flash');
    parent.append(this.flash);
    dock('alerts').appendChild(this.banner);
  }

  /** Shows an alert for a few seconds; `target` is handed back on a click. */
  show(text: string, target: unknown, now: number): void {
    const spirit = /awaken|charge it/i.test(text); // stage 12: the charging hint is a spirit note, not an alarm
    this.banner.classList.toggle('spirit', spirit);
    (this.banner.firstChild as HTMLElement).innerHTML = glyph(spirit ? 'mana' : 'alert');
    this.text.innerHTML = '';
    this.text.append(document.createTextNode(text), el('small', '', 'click to look'));
    this.banner.classList.remove('show');
    void this.banner.offsetWidth;
    this.banner.classList.add('show');
    this.target = target;
    this.hideAt = now + 6;
    sfx.play('ui.alert');
    if (spirit) return;
    this.flash.style.opacity = '1';
    setTimeout(() => { this.flash.style.opacity = '0'; }, 450);
    setTimeout(() => { this.flash.style.opacity = '0.8'; }, 700);
    setTimeout(() => { this.flash.style.opacity = '0'; }, 1100);
  }

  update(now: number): void {
    if (!this.banner.classList.contains('show')) return;
    if (now > this.hideAt - 0.5) this.banner.classList.remove('show');
  }

  clear(): void { this.banner.classList.remove('show'); this.flash.style.opacity = '0'; }
}

/** The pause and speed buttons (stage 11: on the top bar). */
export class MatchControls {
  readonly el: HTMLDivElement;
  constructor(_parent: HTMLElement, on: { pause: () => void; speed: () => void }) {
    addStyle();
    const bar = topBar();
    bar.onPause = on.pause;
    bar.onSpeed = on.speed;
    this.el = bar.el;
  }
  update(speed: number): void {
    topBar().setSpeed(speed);
  }
}
