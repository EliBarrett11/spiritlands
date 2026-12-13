// Stage 13: the online match's screens and panels (plain DOM, styled in
// ui/theme.css; none of it touches the sim):
//
//   PlayOnlinePanel  the title's Play online panel: your name, Create lobby, Join with a code (and Watch)
//   PlayersPanel     top right, foldable: every tribe's colour, clan, player, AI or human, ping, status
//   NetBanner        under the alerts: who paused and the countdown, Catching up, AI in control, Reconnecting
//   RejoinOverlay    "Rejoining… 64%" while the match replays after a rejoin (the world isn't drawn)
//   MatchChat        Enter opens a line, Enter sends; lines show over the minimap for 8 s
//   DesyncScreen     "The worlds drifted apart at 12:34 (tick 7406, in: entities)", Save report, Back to lobby

import type { TribeStatus } from '../net/protocol';
import { TRIBE_COLOURS } from './names';
import { PLAYER_NAME_MAX, cleanPlayerName } from './settings';
import { glyph, h, setTip, uiButton } from './ui/kit';
import { dock } from './ui/layout';
import { sfx } from './ui/sfx';
import { ensureTheme } from './ui/theme';
import { AI_LEVELS } from './lobby/lobbyRules';
import { cleanChat, cleanCode } from './lobby/onlineLobby';

// ---- pure helpers (tested)

/** A tribe's status for the players panel. */
export function statusLabel(status: TribeStatus, human: boolean, defeated: boolean): string {
  if (defeated || status === 'defeated') return 'defeated';
  switch (status) {
    case 'playing': return human ? 'playing' : 'AI';
    case 'dropped': return 'lost connection';
    case 'ai': return human ? 'AI in control' : 'AI';
    case 'left': return 'left, AI in control';
  }
  return status;
}

/** "Red (Bison Clan)" for a colour index. */
export function colourLabel(colour: number): string {
  const c = TRIBE_COLOURS[colour];
  return c ? `${c.name} (${c.clan})` : 'A tribe';
}

/** The text of a relay `note` ("Red (Bison Clan) lost connection"). */
export function noteText(what: 'dropped' | 'back' | 'ai' | 'left', colour: number, name: string): string {
  const who = colourLabel(colour);
  const n = name ? ` ${name}` : '';
  switch (what) {
    case 'dropped': return `${who} lost connection`;
    case 'back': return `${who}${n ? `:${n}` : ''} is back`;
    case 'ai': return `${who}: AI in control`;
    case 'left': return `${who}${n ? `:${n}` : ''} left the match (AI in control)`;
  }
}

/** Seconds as m:ss. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The desync line: "The worlds drifted apart at 12:34 (tick 7406, in: entities)". */
export function desyncText(time: string, tick: number, sections: readonly string[]): string {
  return `The worlds drifted apart at ${time} (tick ${tick}, in: ${sections.length ? sections.join(', ') : 'unknown'})`;
}

// ---- the title's Play online panel

export interface PlayOnlineActions {
  create(name: string): void;
  join(name: string, code: string): void;
  watch(name: string, code: string): void;
  back(): void;
}

export class PlayOnlinePanel {
  readonly el: HTMLDivElement;
  private name: HTMLInputElement;
  private code: HTMLInputElement;
  private msg: HTMLDivElement;
  private watchBtn: HTMLButtonElement;
  private createBtn: HTMLButtonElement;
  private joinBtn: HTMLButtonElement;
  private busy = false;

  constructor(private on: PlayOnlineActions) {
    ensureTheme();
    this.el = h('div', 'mu-panel ui-frame po-panel');
    this.el.appendChild(h('div', 'mu-h', 'Play online'));
    const nameRow = h('div', 'mu-row');
    this.name = document.createElement('input');
    this.name.type = 'text';
    this.name.maxLength = PLAYER_NAME_MAX;
    this.name.placeholder = 'Your name';
    this.name.dataset.field = 'name';
    nameRow.append(h('label', '', 'Your name'), this.name);
    this.el.appendChild(nameRow);
    this.createBtn = uiButton({ icon: 'pop', label: 'Create lobby', cls: 'mu-btn big primary', onClick: () => this.create() });
    this.createBtn.dataset.action = 'create';
    this.el.appendChild(this.createBtn);
    this.el.appendChild(h('div', 'po-or', 'or join a friend'));
    const joinRow = h('div', 'po-join');
    this.code = document.createElement('input');
    this.code.type = 'text';
    this.code.maxLength = 7;
    this.code.placeholder = 'CODE';
    this.code.dataset.field = 'code';
    this.code.autocapitalize = 'characters';
    this.code.addEventListener('input', () => { this.code.value = this.code.value.toUpperCase(); });
    this.joinBtn = uiButton({ icon: 'play', label: 'Join', cls: 'mu-btn', onClick: () => this.join() });
    this.joinBtn.dataset.action = 'join';
    joinRow.append(this.code, this.joinBtn);
    this.el.appendChild(joinRow);
    this.msg = h('div', 'po-msg');
    this.el.appendChild(this.msg);
    this.watchBtn = uiButton({ icon: 'eye', label: 'Watch the match', cls: 'mu-btn', onClick: () => this.watch() });
    this.watchBtn.dataset.action = 'watch';
    this.watchBtn.style.display = 'none';
    this.el.appendChild(this.watchBtn);
    const back = uiButton({ icon: 'exit', label: 'Back', key: 'Esc', cls: 'mu-btn po-back', onClick: () => this.on.back() });
    back.dataset.action = 'back';
    this.el.appendChild(back);
    for (const inp of [this.name, this.code]) {
      inp.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); if (inp === this.code || this.code.value.trim()) this.join(); else this.create(); }
        if (e.key === 'Escape') this.on.back();
      });
    }
  }

  /** Fills the panel: the remembered name, a code (an invite link's), a message; focuses the name when asked. */
  show(o: { name: string; code?: string; message?: string; focusName?: boolean }): void {
    this.name.value = o.name;
    if (o.code !== undefined) this.code.value = o.code;
    this.message(o.message ?? '');
    this.setBusy(false);
    queueMicrotask(() => (o.focusName ? this.name : this.code).focus());
  }

  /** A message under the buttons; `watch` shows the Watch button (a match is running there). */
  message(text: string, watch = false, error = true): void {
    this.msg.textContent = text;
    this.msg.classList.toggle('err', error && !!text);
    this.watchBtn.style.display = watch ? '' : 'none';
  }

  setBusy(on: boolean, text = ''): void {
    this.busy = on;
    for (const b of [this.createBtn, this.joinBtn]) { b.disabled = on; b.classList.toggle('dis', on); }
    if (on) this.message(text, false, false);
  }

  private getName(): string | null {
    const n = cleanPlayerName(this.name.value);
    if (!n) { this.message('Type your name first'); this.name.focus(); return null; }
    this.name.value = n;
    return n;
  }

  private create(): void {
    if (this.busy) return;
    const n = this.getName();
    if (n) { sfx.play('ui.start'); this.on.create(n); }
  }

  private join(): void {
    if (this.busy) return;
    const n = this.getName();
    if (!n) return;
    const code = cleanCode(this.code.value);
    if (!code) { this.message('A lobby code is 5 letters and numbers'); this.code.focus(); return; }
    this.code.value = code;
    sfx.play('ui.start');
    this.on.join(n, code);
  }

  private watch(): void {
    const n = this.getName();
    const code = cleanCode(this.code.value);
    if (n && code) this.on.watch(n, code);
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Escape') { this.on.back(); return true; }
    return false;
  }
}

// ---- the players panel

export interface PlayerRow {
  tribe: number;
  colour: number;
  name: string;
  /** AI difficulty for an AI slot, null for a human. */
  ai: number | null;
  status: TribeStatus;
  ping: number;
  host: boolean;
  you: boolean;
  defeated: boolean;
}

export class PlayersPanel {
  readonly el: HTMLDivElement;
  private body: HTMLDivElement;
  private folded = false;
  private last = '';

  constructor() {
    ensureTheme();
    this.el = h('div', 'ui-players ui-frame');
    const head = h('button', 'pl-head');
    head.type = 'button';
    head.innerHTML = `<span>Players</span><span class="pl-fold">▾</span>`;
    head.addEventListener('click', () => { this.folded = !this.folded; this.el.classList.toggle('folded', this.folded); sfx.play('ui.toggle'); });
    this.body = h('div', 'pl-body');
    this.el.append(head, this.body);
    this.el.style.display = 'none';
    dock('rival').appendChild(this.el);
  }

  show(on: boolean): void {
    this.el.style.display = on ? '' : 'none';
  }

  update(rows: readonly PlayerRow[]): void {
    const html = rows.map((r) => {
      const c = TRIBE_COLOURS[r.colour];
      const human = r.ai === null;
      const st = statusLabel(r.status, human, r.defeated);
      const who = human ? escapeHtml(r.name || 'Player') : `${AI_LEVELS[r.ai ?? 1] ?? 'Normal'} AI`;
      const cls = ['pl-r', r.you ? 'you' : '', r.defeated || r.status === 'defeated' ? 'gone' : '', st === 'AI in control' || st.startsWith('left') ? 'aic' : '', r.status === 'dropped' ? 'drop' : ''].filter(Boolean).join(' ');
      const ping = human && r.ping >= 0 && r.status !== 'dropped' && r.status !== 'left' ? `${r.ping} ms` : '';
      return `<div class="${cls}" data-tribe="${r.tribe}" style="--pl:${c?.css ?? '#888'}">` +
        `<span class="pl-dot"></span>` +
        `<span class="pl-n"><b>${c?.clan ?? 'Tribe'}</b><small>${who}${r.you ? ' (you)' : ''}${r.host ? ' ★' : ''}</small></span>` +
        `<span class="pl-st">${st}</span><span class="pl-p">${ping}</span></div>`;
    }).join('');
    if (html === this.last) return;
    this.last = html;
    this.body.innerHTML = html;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

// ---- the banner (pause, catching up, AI in control, reconnecting)

export class NetBanner {
  readonly el: HTMLDivElement;
  private text: HTMLDivElement;
  private btn: HTMLButtonElement;
  private onBtn: (() => void) | null = null;
  private last = '';

  constructor() {
    ensureTheme();
    this.el = h('div', 'net-banner ui-frame');
    this.text = h('div', 'nb-t');
    this.btn = uiButton({ icon: 'play', label: 'Resume', cls: 'nb-b', onClick: () => this.onBtn?.() });
    this.btn.dataset.action = 'net-resume';
    this.el.append(this.text, this.btn);
    this.el.style.display = 'none';
    dock('alerts').appendChild(this.el);
  }

  /** Shows `html` (or hides with ''); `button` adds a button with that label. */
  set(html: string, kind = '', button: { label: string; on: () => void } | null = null): void {
    const key = `${kind}|${html}|${button?.label ?? ''}`;
    this.onBtn = button?.on ?? null;
    if (key === this.last) return;
    this.last = key;
    this.el.style.display = html ? '' : 'none';
    this.el.dataset.kind = kind;
    this.text.innerHTML = html;
    this.btn.style.display = button ? '' : 'none';
    if (button) this.btn.querySelector('.lb')?.replaceChildren(document.createTextNode(button.label));
  }
}

// ---- rejoining

export class RejoinOverlay {
  readonly el: HTMLDivElement;
  private label: HTMLDivElement;
  private bar: HTMLDivElement;

  constructor() {
    ensureTheme();
    this.el = h('div', 'mu-overlay net-rejoin');
    const panel = h('div', 'mu-panel ui-frame nr-panel');
    this.label = h('div', 'mu-h nr-h', 'Rejoining…');
    const track = h('div', 'nr-track');
    this.bar = h('div', 'nr-bar');
    track.appendChild(this.bar);
    panel.append(this.label, track, h('div', 'mu-hint', 'Replaying the match so far. Your tribe is in the AI’s hands until you catch up.'));
    this.el.appendChild(panel);
    this.el.style.display = 'none';
    document.body.appendChild(this.el);
  }

  show(progress: number): void {
    const pct = Math.floor(Math.max(0, Math.min(1, progress)) * 100);
    this.el.style.display = 'flex';
    this.label.textContent = `Rejoining… ${pct}%`;
    this.bar.style.width = `${pct}%`;
  }

  hide(): void {
    this.el.style.display = 'none';
  }

  get visible(): boolean {
    return this.el.style.display !== 'none';
  }
}

// ---- chat in the match

export class MatchChat {
  readonly el: HTMLDivElement;
  private log: HTMLDivElement;
  private input: HTMLInputElement;
  private lines: { el: HTMLDivElement; until: number }[] = [];
  onSend: ((text: string) => void) | null = null;

  constructor() {
    ensureTheme();
    this.el = h('div', 'match-chat');
    this.log = h('div', 'mc-log');
    this.input = document.createElement('input');
    this.input.type = 'text';
    this.input.maxLength = 200;
    this.input.placeholder = 'Say something to everyone (Enter sends, Esc closes)';
    this.input.className = 'mc-in';
    this.input.style.display = 'none';
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const t = cleanChat(this.input.value);
        if (t) this.onSend?.(t);
        this.close();
      } else if (e.key === 'Escape') this.close();
    });
    this.input.addEventListener('blur', () => this.close());
    this.el.append(this.log, this.input);
    this.el.style.display = 'none';
    dock('minimap').appendChild(this.el);
  }

  show(on: boolean): void {
    this.el.style.display = on ? '' : 'none';
    if (!on) this.close();
  }

  get isOpen(): boolean {
    return this.input.style.display !== 'none';
  }

  open(): void {
    this.input.style.display = '';
    this.input.value = '';
    this.el.classList.add('open');
    this.input.focus();
  }

  close(): void {
    if (!this.isOpen) return;
    this.input.style.display = 'none';
    this.el.classList.remove('open');
    this.input.blur();
  }

  /** A line: a player's message (name in their colour), or a note (no name). */
  add(now: number, text: string, name = '', css = ''): void {
    const line = h('div', `mc-line${name ? '' : ' note'}`);
    if (name) {
      const who = h('b');
      who.textContent = `${name}: `;
      if (css) who.style.color = css;
      line.appendChild(who);
    }
    line.appendChild(document.createTextNode(text));
    this.log.appendChild(line);
    this.lines.push({ el: line, until: now + 8 });
    while (this.lines.length > 8) this.lines.shift()!.el.remove();
  }

  /** Lines fade 8 s after they arrive (all show while the line is open). */
  update(now: number): void {
    const open = this.isOpen;
    this.lines = this.lines.filter((l) => {
      if (!open && now > l.until + 30) { l.el.remove(); return false; }
      l.el.classList.toggle('old', !open && now > l.until);
      return true;
    });
  }

  clear(): void {
    this.lines = [];
    this.log.replaceChildren();
    this.close();
  }
}

// ---- desync

export interface DesyncActions {
  save(): void;
  lobby(): void;
  leave(): void;
}

export class DesyncScreen {
  readonly el: HTMLDivElement;
  private text: HTMLDivElement;
  private saveBtn: HTMLButtonElement;
  private progress: HTMLDivElement;

  constructor(on: DesyncActions) {
    ensureTheme();
    this.el = h('div', 'mu-overlay mu-dim net-desync');
    const panel = h('div', 'mu-panel ui-frame nd-panel');
    panel.innerHTML = `<div class="nd-icon">${glyph('alert')}</div><div class="mu-h">Out of step</div>`;
    this.text = h('div', 'mu-sub nd-t');
    this.progress = h('div', 'nd-p');
    const row = h('div', 'mu-foot');
    this.saveBtn = uiButton({ icon: 'board', label: 'Save report', cls: 'mu-btn primary', onClick: () => on.save() });
    this.saveBtn.dataset.action = 'save-report';
    setTip(this.saveBtn, { name: 'Save report', desc: 'Download what this game saw (the turns, checksums and the world at that tick) for `npm run replay`.' });
    const lobby = uiButton({ icon: 'home', label: 'Back to lobby', cls: 'mu-btn', onClick: () => on.lobby() });
    lobby.dataset.action = 'lobby';
    const leave = uiButton({ icon: 'exit', label: 'Leave', cls: 'mu-btn', onClick: () => on.leave() });
    leave.dataset.action = 'leave';
    row.append(this.saveBtn, lobby, leave);
    panel.append(this.text, this.progress, row);
    this.el.appendChild(panel);
    this.el.style.display = 'none';
    document.body.appendChild(this.el);
  }

  show(text: string): void {
    this.text.textContent = text;
    this.progress.textContent = '';
    this.saving(false);
    this.el.style.display = 'flex';
    sfx.play('ui.alert');
  }

  saving(on: boolean, progress = 0): void {
    this.saveBtn.disabled = on;
    this.saveBtn.classList.toggle('dis', on);
    this.progress.textContent = on ? `Making the report… ${Math.floor(progress * 100)}%` : this.progress.textContent;
  }

  done(text: string): void {
    this.saving(false);
    this.progress.textContent = text;
  }

  hide(): void {
    this.el.style.display = 'none';
  }

  get visible(): boolean {
    return this.el.style.display !== 'none';
  }
}
