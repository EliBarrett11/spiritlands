// Stage 9: the spell bar along the bottom of the screen. One round button per
// spell in tier order (SPELL_BAR), each with its icon, its hotkey (Q to P),
// its charges as pips and a fill that shows mana building toward the next
// charge. A locked spell is dimmed with its tier's follower count; when it
// awakens it glows for a moment (game.ts adds the alert). Hovering shows a
// tooltip: name, cost, range, charges and what it does.

import type { MatchState } from '../sim/state';
import { KIND_KIN, ROLE_CALLER, type Kin } from '../sim/entities';
import { KIN_DEAD, KIN_DYING } from '../sim/kin';
import { SPELL_COST, chargesOf } from '../sim/spirit';
import { SPELLS, SPELL_BAR, SPELL_KEYS, TIER_FOLLOWERS } from '../sim/spells';
import { followersOf, spellUnlocked } from '../sim/spellbook';
import { ASSET_BASE } from './assets';

/** How long an awakened spell glows (seconds). */
const AWAKE_GLOW_S = 2.4;

interface Slot {
  spell: number;
  b: HTMLButtonElement;
  fill: HTMLDivElement;
  pips: HTMLDivElement;
  lock: HTMLDivElement;
  key: string;
}

export class SpellBar {
  private el: HTMLDivElement;
  private tip: HTMLDivElement;
  private slots: Slot[] = [];
  private hover = -1;
  private lastTip = '';

  constructor(parent: HTMLElement, pick: (spell: number) => void) {
    const style = document.createElement('style');
    style.textContent = `
      .sbar { position: fixed; left: 50%; bottom: 12px; transform: translateX(-50%); display: flex; gap: 7px; padding: 7px 10px 9px;
        background: rgba(10, 7, 5, 0.72); border: 1px solid rgba(233, 220, 192, 0.28); border-radius: 34px; z-index: 10;
        font: 11px/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #e9dcc0; user-select: none; }
      .sbar button { all: unset; cursor: pointer; box-sizing: border-box; }
      .sbar .s { position: relative; width: 54px; height: 54px; border-radius: 50%; }
      .sbar .s img { position: absolute; inset: 0; width: 54px; height: 54px; border-radius: 50%; transition: filter .2s; }
      .sbar .s .fill { position: absolute; inset: -3px; border-radius: 50%; pointer-events: none;
        -webkit-mask: radial-gradient(circle, transparent 28px, #000 28.5px); mask: radial-gradient(circle, transparent 28px, #000 28.5px); }
      .sbar .s .key { position: absolute; left: -2px; top: -3px; min-width: 15px; height: 15px; border-radius: 4px; text-align: center;
        background: #1c130d; border: 1px solid rgba(233,220,192,.55); font-weight: bold; line-height: 15px; color: #f4ead2; }
      .sbar .s .pips { position: absolute; left: 0; right: 0; bottom: -6px; display: flex; justify-content: center; gap: 3px; }
      .sbar .s .pips i { width: 6px; height: 6px; border-radius: 50%; background: #2a1d14; border: 1px solid rgba(233,220,192,.5); }
      .sbar .s .pips i.on { background: #9ffbf0; box-shadow: 0 0 5px #3fe8d8; border-color: #dffffa; }
      .sbar .s .lock { position: absolute; inset: 0; display: none; align-items: center; justify-content: center; text-align: center;
        font-weight: bold; color: #f4ead2; text-shadow: 0 1px 2px #000, 0 0 4px #000; line-height: 1.05; }
      .sbar .s.locked img { filter: grayscale(1) brightness(.38); }
      .sbar .s.locked .lock { display: flex; }
      .sbar .s.locked .key { opacity: .45; }
      .sbar .s.dry img { filter: saturate(.35) brightness(.62); }
      .sbar .s:hover img { filter: brightness(1.18); }
      .sbar .s.on { box-shadow: 0 0 0 2px #9ffbf0, 0 0 14px 3px rgba(63,232,216,.7); }
      .sbar .s.awake { animation: sbar-awake ${AWAKE_GLOW_S}s ease-out; }
      @keyframes sbar-awake {
        0% { box-shadow: 0 0 0 3px #fff, 0 0 30px 12px rgba(120,255,240,1); transform: scale(1.18); }
        40% { box-shadow: 0 0 0 2px #9ffbf0, 0 0 22px 8px rgba(63,232,216,.85); transform: scale(1.06); }
        100% { box-shadow: 0 0 0 0 transparent; transform: scale(1); }
      }
      .sbar-tip { position: fixed; z-index: 11; pointer-events: none; display: none; max-width: 250px; padding: 7px 9px;
        background: rgba(14, 10, 7, 0.94); border: 1px solid rgba(233, 220, 192, 0.45); border-radius: 7px;
        font: 11px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #e9dcc0; }
      .sbar-tip b { color: #9ffbf0; font-size: 12px; }
      .sbar-tip .k { float: right; opacity: .7; }
      .sbar-tip .d { margin-top: 4px; color: #f4ead2; }
      .sbar-tip .l { margin-top: 4px; color: #ffb27a; }
    `;
    document.head.appendChild(style);
    this.el = document.createElement('div');
    this.el.className = 'sbar';
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.el.addEventListener('wheel', (e) => e.stopPropagation());
    this.tip = document.createElement('div');
    this.tip.className = 'sbar-tip';
    SPELL_BAR.forEach((spell, k) => {
      const s = SPELLS[spell]!;
      const b = document.createElement('button');
      b.className = 's';
      b.innerHTML = `<img src="${ASSET_BASE}icons/icon_${s.id}.png" alt="${s.name}">`;
      const fill = document.createElement('div');
      fill.className = 'fill';
      const key = document.createElement('div');
      key.className = 'key';
      key.textContent = SPELL_KEYS[k]!;
      const pips = document.createElement('div');
      pips.className = 'pips';
      pips.innerHTML = '<i></i>'.repeat(s.charges);
      const lock = document.createElement('div');
      lock.className = 'lock';
      lock.innerHTML = `${TIER_FOLLOWERS[s.tier]}<br>followers`;
      b.append(fill, key, pips, lock);
      b.addEventListener('click', () => pick(spell));
      b.addEventListener('pointerenter', () => { this.hover = k; });
      b.addEventListener('pointerleave', () => { if (this.hover === k) this.hover = -1; });
      this.el.appendChild(b);
      this.slots.push({ spell, b, fill, pips, lock, key: SPELL_KEYS[k]! });
    });
    parent.append(this.el, this.tip);
  }

  /** Hides the bar (debug pages). */
  hide(): void {
    this.el.style.display = 'none';
  }

  /** A spell has awakened: a short glow on its button. */
  awaken(spell: number): void {
    const s = this.slots.find((x) => x.spell === spell);
    if (!s) return;
    s.b.classList.remove('awake');
    void s.b.offsetWidth; // restart the animation
    s.b.classList.add('awake');
  }

  update(match: MatchState, picked: number): void {
    const tribe = match.tribes[0];
    if (!tribe) return;
    const e = match.entities.byId.get(tribe.caller);
    const caller = e && e.kind === KIND_KIN && e.role === ROLE_CALLER ? (e as Kin) : null;
    const down = !caller || caller.state === KIN_DYING || caller.state === KIN_DEAD;
    for (const s of this.slots) {
      const st = SPELLS[s.spell]!;
      const open = spellUnlocked(tribe, s.spell);
      const n = open ? chargesOf(tribe, s.spell) : 0;
      s.b.classList.toggle('locked', !open);
      s.b.classList.toggle('dry', open && (n === 0 || down));
      s.b.classList.toggle('on', picked === s.spell);
      const pips = s.pips.children;
      for (let k = 0; k < pips.length; k++) pips[k]!.classList.toggle('on', k < n);
      // Mana toward the next charge, round the rim (full when every charge is ready).
      const cost = SPELL_COST[s.spell]!;
      const toward = !open ? 0 : n >= st.charges ? 1 : (tribe.mana - n * cost) / cost;
      const deg = Math.max(0, Math.min(1, toward)) * 360;
      s.fill.style.background = open
        ? `conic-gradient(rgba(159,251,240,.9) ${deg}deg, rgba(40,28,20,.6) ${deg}deg)`
        : 'rgba(40,28,20,.6)';
    }
    this.updateTip(match);
  }

  private updateTip(match: MatchState): void {
    if (this.hover < 0) {
      this.tip.style.display = 'none';
      return;
    }
    const slot = this.slots[this.hover]!;
    const s = SPELLS[slot.spell]!;
    const tribe = match.tribes[0]!;
    const open = spellUnlocked(tribe, slot.spell);
    const lock = open ? '' : `<div class="l">Awakens at ${TIER_FOLLOWERS[s.tier]} followers (you have ${followersOf(match, 0)})</div>`;
    const html = `<span class="k">${slot.key}</span><b>${s.name}</b><br>` +
      `cost ${s.cost} mana · range ${s.range} · ${s.charges} ${s.charges === 1 ? 'charge' : 'charges'}` +
      `<div class="d">${s.blurb}</div>${lock}`;
    if (html !== this.lastTip) {
      this.tip.innerHTML = html;
      this.lastTip = html;
    }
    const r = slot.b.getBoundingClientRect();
    this.tip.style.display = 'block';
    const w = this.tip.offsetWidth;
    this.tip.style.left = `${Math.max(6, Math.min(window.innerWidth - w - 6, r.left + r.width / 2 - w / 2))}px`;
    this.tip.style.top = `${r.top - this.tip.offsetHeight - 10}px`;
  }
}
