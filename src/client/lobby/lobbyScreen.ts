// Stage 13: the lobby screen, over the turning planet. It only renders a
// LobbyView (protocol.ts) and turns clicks into intents (LobbyIntents): the
// offline controller (offlineLobby.ts) carries them out locally, and the
// online client will send them to the relay, so the one screen serves both.
//
//   four slot rows: colour swatch (click: pick a free colour), name, type
//     (You / Open / Closed / AI Easy / Normal / Hard; no Open offline),
//     ready tick, ping (online only)
//   the match settings (host only, everyone sees them): world seed, Reveal
//     the map, Game speed; and the world preview (a small turning globe)
//   Back, Start (once the rules allow it) and the 3-2-1 countdown

import { MAX_PLAYERS, type LobbySettings, type LobbyView, type SlotInfo } from '../../net/protocol';
import { TRIBE_COLOURS } from '../names';
import { PLAYER_NAME_MAX, cleanPlayerName } from '../settings';
import { h, setTip, uiButton } from '../ui/kit';
import { segmented } from '../ui/settingsPanel';
import { sfx } from '../ui/sfx';
import { ensureTheme } from '../ui/theme';
import { AI_LEVELS, cleanSeed, colourTaken, filled, isSandbox, startCheck, type LobbyIntents } from './lobbyRules';
import { previewHomes } from './matchOptions';
import { WorldPreview } from './worldPreview';

export interface LobbyScreenOptions {
  intents: LobbyIntents;
  /** Back: leave the lobby (the caller shows the title again). */
  onBack: () => void;
  /** Online: the invite link for a code (Copy invite link). */
  invite?: (code: string) => string;
}

/** Copies text to the clipboard (with the old select-and-copy fallback for http pages). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall back */ }
  try {
    const t = document.createElement('textarea');
    t.value = text;
    t.style.position = 'fixed';
    t.style.opacity = '0';
    document.body.appendChild(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  } catch {
    return false;
  }
}

/** The type selector's choices: value and label. */
const TYPE_CHOICES: { value: string; label: string; online?: boolean }[] = [
  { value: 'open', label: 'Open', online: true },
  { value: 'closed', label: 'Closed' },
  ...AI_LEVELS.map((l, k) => ({ value: `ai${k}`, label: `AI ${l}` })),
];

interface Row {
  el: HTMLDivElement;
  swatch: HTMLButtonElement;
  name: HTMLInputElement;
  nameText: HTMLSpanElement;
  type: HTMLSelectElement;
  kick: HTMLButtonElement;
  ready: HTMLButtonElement;
  ping: HTMLSpanElement;
}

/** The relay counts the host's Start as the host's ready: check Start as if the host were ready. */
export function hostReady(view: LobbyView): LobbyView {
  const host = view.slots[view.host];
  if (!host || host.kind !== 'human' || host.ready) return view;
  return { ...view, slots: view.slots.map((s, k) => (k === view.host ? { ...s, ready: true } : s)) };
}

export class LobbyScreen {
  readonly el: HTMLDivElement;
  private title: HTMLDivElement;
  private code: HTMLDivElement;
  private codeBox: HTMLDivElement;
  private codeValue: HTMLSpanElement;
  private copied: HTMLSpanElement;
  private rows: Row[] = [];
  private picker: HTMLDivElement;
  private pickerSlot = -1;
  private seed: HTMLInputElement;
  private reveal: HTMLDivElement & { sync?: () => void };
  private speed: HTMLDivElement & { sync?: () => void };
  private startBtn: HTMLButtonElement;
  private status: HTMLDivElement;
  private chatBox: HTMLDivElement;
  private chatLog: HTMLDivElement;
  private chatInput: HTMLInputElement;
  private countEl: HTMLDivElement;
  private preview: WorldPreview;
  private view: LobbyView | null = null;
  private mySlot = 0;
  private online = false;

  constructor(private o: LobbyScreenOptions) {
    ensureTheme();
    this.el = h('div', 'mu-panel ui-frame lobby-panel');
    const head = h('div', 'lb-head');
    this.title = h('div', 'mu-h lb-title', 'Single player');
    this.code = h('div', 'lb-code');
    // Online: the code in large letters, Copy code and Copy invite link.
    this.codeBox = h('div', 'lb-code-box');
    this.codeValue = h('span', 'lb-code-v');
    this.codeValue.dataset.code = '';
    this.copied = h('span', 'lb-copied');
    const copy = (what: 'code' | 'link') => {
      const code = this.view?.code ?? '';
      if (!code) return;
      const text = what === 'code' ? code : this.o.invite?.(code) ?? code;
      void copyText(text).then((ok) => {
        this.copied.textContent = ok ? (what === 'code' ? 'Code copied' : 'Link copied') : 'Select and copy';
        sfx.play('ui.toggle');
        setTimeout(() => { this.copied.textContent = ''; }, 2500);
      });
    };
    const copyCode = uiButton({ icon: 'board', label: 'Copy code', cls: 'lb-copy', tip: { name: 'Copy code', desc: 'Your friends type it in Play online, Join.' }, onClick: () => copy('code') });
    copyCode.dataset.action = 'copy-code';
    const copyLink = uiButton({ icon: 'pop', label: 'Copy invite link', cls: 'lb-copy', tip: { name: 'Copy invite link', desc: 'Opening the link joins this lobby.' }, onClick: () => copy('link') });
    copyLink.dataset.action = 'copy-link';
    this.codeBox.append(h('span', 'lb-code-l', 'Lobby code'), this.codeValue, copyCode, copyLink, this.copied);
    head.append(this.title, this.code, this.codeBox);
    this.el.appendChild(head);

    const body = h('div', 'lb-body');
    // The slots.
    const slots = h('div', 'lb-slots');
    slots.appendChild(h('div', 'set-sec', 'Tribes'));
    const hdr = h('div', 'lb-row lb-hdr');
    hdr.innerHTML = '<span></span><span>Name</span><span>Player</span><span class="lb-rd">Ready</span><span class="lb-ping">Ping</span>';
    slots.appendChild(hdr);
    for (let k = 0; k < MAX_PLAYERS; k++) slots.appendChild(this.makeRow(k).el);
    this.status = h('div', 'lb-status');
    slots.appendChild(this.status);
    // Chat (online only).
    this.chatBox = h('div', 'lb-chat');
    this.chatLog = h('div', 'lb-chat-log');
    this.chatInput = document.createElement('input');
    this.chatInput.type = 'text';
    this.chatInput.placeholder = 'Say something (Enter)';
    this.chatInput.maxLength = 200;
    this.chatInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && this.chatInput.value.trim()) {
        this.o.intents.chat(this.chatInput.value.trim());
        this.chatInput.value = '';
      }
    });
    this.chatBox.append(this.chatLog, this.chatInput);
    slots.appendChild(this.chatBox);
    body.appendChild(slots);

    // The world and the settings.
    const world = h('div', 'lb-world');
    world.appendChild(h('div', 'set-sec', 'The world'));
    this.preview = new WorldPreview(168);
    world.appendChild(this.preview.el);
    const row = (name: string, control: HTMLElement) => {
      const r = h('div', 'mu-row');
      r.append(h('label', '', name), control);
      world.appendChild(r);
    };
    this.seed = document.createElement('input');
    this.seed.type = 'text';
    this.seed.placeholder = 'random';
    this.seed.inputMode = 'numeric';
    this.seed.addEventListener('input', () => {
      const v = cleanSeed(this.seed.value);
      if (v !== this.seed.value) this.seed.value = v;
      this.sendSettings({ seed: v });
    });
    this.seed.addEventListener('keydown', (e) => e.stopPropagation());
    row('World seed', this.seed);
    this.reveal = segmented(['off', 'on'] as const, ['Off', 'On'], () => (this.view?.settings.reveal ? 'on' : 'off'), (v) => this.sendSettings({ reveal: v === 'on' }));
    row('Reveal the map', this.reveal);
    this.speed = segmented(['1', '2'] as const, ['1x', '2x'], () => (this.view?.settings.speed === 2 ? '2' : '1'), (v) => this.sendSettings({ speed: v === '2' ? 2 : 1 }));
    row('Game speed', this.speed);
    body.appendChild(world);
    this.el.appendChild(body);

    // Back and Start.
    const foot = h('div', 'mu-foot lb-foot');
    const back = uiButton({ icon: 'exit', label: 'Back', key: 'Esc', cls: 'mu-btn', onClick: () => this.back() });
    back.dataset.action = 'back';
    this.startBtn = uiButton({ icon: 'play', label: 'Start', key: 'Enter', cls: 'mu-btn big primary', onClick: () => this.start() });
    this.startBtn.dataset.action = 'start';
    setTip(this.startBtn, () => {
      if (!this.view) return null;
      const c = startCheck(hostReady(this.view));
      if (this.view.host !== this.mySlot) return { name: 'Start', desc: 'The host starts the match.' };
      return c.ok ? { name: 'Start', key: 'Enter', desc: isSandbox(this.view) ? 'Only your tribe: the sandbox (no win or lose).' : 'Every tribe for itself: the last one standing wins.' }
        : { name: 'Start', warn: c.why };
    });
    foot.append(back, this.startBtn);
    this.el.appendChild(foot);

    // The colour picker (one, moved to the row it is for).
    this.picker = h('div', 'lb-picker ui-frame');
    this.picker.style.display = 'none';
    this.el.appendChild(this.picker);
    this.el.addEventListener('pointerdown', (e) => {
      if (this.picker.style.display !== 'none' && !this.picker.contains(e.target as Node) && !(e.target as HTMLElement).closest('.lb-sw')) this.closePicker();
    });

    this.countEl = h('div', 'lb-count');
    this.countEl.style.display = 'none';
    this.el.appendChild(this.countEl);
  }

  private makeRow(k: number): Row {
    const el = h('div', 'lb-row lb-slot');
    el.dataset.slot = String(k);
    const swatch = h('button', 'lb-sw');
    swatch.type = 'button';
    swatch.addEventListener('click', (e) => { e.stopPropagation(); this.openPicker(k); });
    const nameCell = h('div', 'lb-name');
    const name = document.createElement('input');
    name.type = 'text';
    name.maxLength = PLAYER_NAME_MAX;
    name.placeholder = 'Your name';
    name.addEventListener('keydown', (e) => e.stopPropagation());
    name.addEventListener('change', () => {
      const v = cleanPlayerName(name.value);
      if (v) this.o.intents.name(v);
      else name.value = this.view?.slots[k]?.name ?? '';
    });
    const nameText = h('span', 'lb-name-t');
    nameCell.append(name, nameText);
    const typeCell = h('div', 'lb-type');
    const type = document.createElement('select');
    type.addEventListener('change', () => {
      const v = type.value;
      if (v === 'open' || v === 'closed') this.o.intents.setSlot(k, v);
      else if (v.startsWith('ai')) this.o.intents.setSlot(k, 'ai', Number(v.slice(2)));
      sfx.play('ui.toggle');
    });
    const kick = uiButton({ icon: 'close', cls: 'lb-kick', tip: { name: 'Kick', desc: 'Send this player away (the slot opens again).' }, onClick: () => this.o.intents.kick(k) });
    typeCell.append(type, kick);
    const ready = h('button', 'lb-ready');
    ready.type = 'button';
    ready.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    ready.addEventListener('click', (e) => {
      e.stopPropagation();
      if (k === this.mySlot && this.view) this.o.intents.ready(!this.view.slots[k]!.ready);
    });
    const ping = h('span', 'lb-ping');
    el.append(swatch, nameCell, typeCell, ready, ping);
    const row: Row = { el, swatch, name, nameText, type, kick, ready, ping };
    this.rows.push(row);
    return row;
  }

  private get isHost(): boolean {
    return !!this.view && this.view.host === this.mySlot;
  }

  /** Whether we may change slot `k`'s colour: our own, or (host) an AI's. */
  private canColour(k: number): boolean {
    const s = this.view?.slots[k];
    if (!s || this.view!.phase !== 'lobby') return false;
    return k === this.mySlot ? filled(s) : this.isHost && s.kind === 'ai';
  }

  private openPicker(k: number, refresh = false): void {
    if (!this.view || !this.canColour(k)) { this.closePicker(); return; }
    if (!refresh && this.pickerSlot === k && this.picker.style.display !== 'none') { this.closePicker(); return; }
    this.pickerSlot = k;
    this.picker.replaceChildren();
    const slots = this.view.slots;
    TRIBE_COLOURS.forEach((c, colour) => {
      const taken = colourTaken(slots, colour, k);
      const b = h('button', `lb-pick${taken ? ' taken' : ''}${slots[k]!.colour === colour ? ' on' : ''}`);
      b.type = 'button';
      b.dataset.colour = String(colour);
      b.innerHTML = `<span class="lb-pick-sw" style="background:${c.css}"></span><span><b>${c.name}</b><small>${c.clan}</small></span>`;
      if (taken) {
        b.disabled = true;
        const by = slots.find((s, j) => j !== k && filled(s) && s.colour === colour);
        setTip(b, { name: c.name, desc: `Taken by ${by?.name || 'another tribe'}` });
      }
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (taken) return;
        this.o.intents.colour(colour, k === this.mySlot ? undefined : k);
        sfx.play('ui.toggle');
        this.closePicker();
      });
      this.picker.appendChild(b);
    });
    const r = this.rows[k]!.swatch;
    this.picker.style.display = 'grid';
    this.picker.style.left = `${r.offsetLeft}px`;
    this.picker.style.top = `${r.offsetTop + r.offsetHeight + 6}px`;
  }

  private closePicker(): void {
    this.picker.style.display = 'none';
    this.pickerSlot = -1;
  }

  private sendSettings(patch: Partial<LobbySettings>): void {
    if (!this.view || !this.isHost) return;
    this.o.intents.settings({ ...this.view.settings, ...patch });
  }

  /** Online or offline: the title, Open slots, ready ticks, pings and chat. */
  setMode(online: boolean): void {
    this.online = online;
    this.el.classList.toggle('online', online);
    this.title.textContent = online ? 'Online lobby' : 'Single player';
    this.chatLog.replaceChildren();
  }

  /** Shows a lobby, seen from `mySlot`; `blocked` keeps Start off with that note. */
  render(view: LobbyView, mySlot: number, blocked = ''): void {
    this.view = view;
    this.mySlot = mySlot;
    const host = this.isHost;
    const editable = view.phase === 'lobby';
    this.code.innerHTML = '';
    this.codeBox.classList.toggle('has', this.online && !!view.code);
    if (this.codeValue.dataset.code !== view.code) {
      this.codeValue.dataset.code = view.code;
      this.codeValue.textContent = view.code;
    }
    view.slots.forEach((s, k) => this.renderRow(this.rows[k]!, s, k, host && editable));
    if (this.pickerSlot >= 0) this.openPicker(this.pickerSlot, true); // the taken colours may have changed
    // Settings: everyone sees them, the host changes them.
    if (document.activeElement !== this.seed) this.seed.value = view.settings.seed;
    this.seed.disabled = !host || !editable;
    this.reveal.sync?.();
    this.speed.sync?.();
    this.reveal.classList.toggle('dis', !host || !editable);
    this.speed.classList.toggle('dis', !host || !editable);
    // The world preview.
    const seed = view.settings.seed === '' ? null : Number.parseInt(view.settings.seed, 10);
    this.preview.setSeed(Number.isFinite(seed) ? seed : null);
    const tribes = view.slots.filter(filled);
    this.preview.setHomes(seed === null ? [] : previewHomes(seed, tribes.length), tribes.map((s) => s.colour));
    // Start.
    const check = startCheck(hostReady(view));
    this.startBtn.disabled = !host || !check.ok || !!blocked;
    this.startBtn.classList.toggle('dis', this.startBtn.disabled);
    const n = tribes.length;
    this.status.textContent = blocked ? blocked : view.phase !== 'lobby' ? 'The match is starting…'
      : !check.ok ? check.why
        : isSandbox(view) ? 'Only your tribe: the sandbox, no win or lose.'
          : `${n} tribes, every tribe for itself.`;
  }

  private renderRow(r: Row, s: SlotInfo, k: number, host: boolean): void {
    const mine = k === this.mySlot;
    const tribe = filled(s);
    r.el.classList.toggle('mine', mine);
    r.el.classList.toggle('empty', !tribe);
    r.el.dataset.kind = s.kind;
    // Swatch.
    const c = TRIBE_COLOURS[s.colour];
    r.swatch.style.background = tribe && c ? c.css : '';
    r.swatch.classList.toggle('none', !tribe || !c);
    r.swatch.disabled = !this.canColour(k);
    setTip(r.swatch, tribe && c ? { name: `${c.name}, the ${c.clan}`, desc: this.canColour(k) ? 'Click to pick another colour.' : undefined } : { name: 'No tribe' });
    // Name.
    const editName = mine && s.kind === 'human' && !this.online;
    r.name.style.display = editName ? '' : 'none';
    r.nameText.style.display = editName ? 'none' : '';
    if (editName && document.activeElement !== r.name) r.name.value = s.name;
    r.nameText.textContent = tribe ? s.name || 'Player' : s.kind === 'open' ? 'Waiting for a friend…' : '—';
    r.nameText.classList.toggle('dim', !tribe);
    // Type.
    const opts: { value: string; label: string }[] = [];
    if (s.kind === 'human') opts.push({ value: 'human', label: mine ? 'You' : 'Player' });
    if (!(mine && s.kind === 'human')) for (const t of TYPE_CHOICES) if (this.online || !t.online) opts.push(t);
    const value = s.kind === 'ai' ? `ai${s.ai}` : s.kind;
    const key = opts.map((o) => o.value).join(',');
    if (r.type.dataset.key !== key) {
      r.type.dataset.key = key;
      r.type.replaceChildren(...opts.map((o) => { const e = document.createElement('option'); e.value = o.value; e.textContent = o.label; return e; }));
    }
    r.type.value = value;
    r.type.disabled = !host || mine || s.kind === 'human';
    r.kick.style.display = host && this.online && s.kind === 'human' && !mine ? '' : 'none';
    // Ready and ping.
    r.ready.classList.toggle('on', tribe && s.ready);
    r.ready.classList.toggle('na', !tribe);
    r.ready.disabled = !(mine && this.online && s.kind === 'human');
    r.ping.textContent = s.kind === 'human' && s.ping >= 0 ? `${s.ping} ms` : '';
  }

  /** The 3-2-1 countdown (0 hides it). */
  countdown(n: number): void {
    if (n <= 0) { this.countEl.style.display = 'none'; return; }
    this.closePicker();
    this.countEl.style.display = 'flex';
    this.countEl.innerHTML = `<span>${n}</span><small>The match begins</small>`;
    const num = this.countEl.firstElementChild as HTMLElement;
    num.classList.remove('pop');
    void num.offsetWidth;
    num.classList.add('pop');
    sfx.play('ui.toggle');
  }

  /** A chat line (online). */
  addChat(name: string, colour: number, text: string): void {
    const line = h('div', 'lb-chat-line');
    const who = h('b');
    who.textContent = `${name}: `;
    who.style.color = TRIBE_COLOURS[colour]?.css ?? 'var(--bone-2)';
    line.append(who, document.createTextNode(text));
    this.chatLog.appendChild(line);
    while (this.chatLog.childElementCount > 50) this.chatLog.firstElementChild!.remove();
    this.chatLog.scrollTop = this.chatLog.scrollHeight;
  }

  private start(): void {
    if (!this.view || !this.isHost || !startCheck(hostReady(this.view)).ok) return;
    sfx.play('ui.start');
    this.o.intents.start();
  }

  private back(): void {
    this.countdown(0);
    this.closePicker();
    this.o.onBack();
  }

  /** Keys while the lobby is up: Enter starts, Esc goes back. Returns whether it used the key. */
  key(e: KeyboardEvent): boolean {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return false;
    if (e.key === 'Enter') { this.start(); return true; }
    if (e.key === 'Escape') {
      if (this.picker.style.display !== 'none') this.closePicker();
      else this.back();
      return true;
    }
    return false;
  }

  /** The preview turns only while the lobby is shown. */
  shown(on: boolean): void {
    if (on) this.preview.start();
    else { this.preview.stop(); this.countdown(0); this.closePicker(); }
  }

  /** The preview (for the debug console and tests in a browser). */
  get world(): WorldPreview {
    return this.preview;
  }
}
