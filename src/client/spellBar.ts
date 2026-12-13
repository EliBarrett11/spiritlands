// Stage 9: the spell bar along the bottom of the screen. One round button per
// spell in book order (SPELL_BAR), each with its icon, its hotkey (Q to P,
// then Shift+Q to Shift+Y), its charges as pips and a fill that shows mana
// building toward the next charge. Stage 12 (the minimal sim-side version; the
// full panel comes later): no locks or tiers; a plain number shows the stored
// charges, a charging spell is marked, and right-click switches its charging
// (SetCharging). Hovering shows a tooltip: name, charge cost, range, charges,
// what it does and whether it is charging.

import type { MatchState } from '../sim/state';
import { KIND_KIN, ROLE_CALLER, type Kin } from '../sim/entities';
import { KIN_DEAD, KIN_DYING } from '../sim/kin';
import { SPELL_COST, chargesOf } from '../sim/spirit';
import { SPELLS, SPELL_BAR, SPELL_KEYS } from '../sim/spells';
import { spellUnlocked } from '../sim/spellbook';
import { ensureTheme } from './ui/theme';
import { setTip, type TipContent } from './ui/kit';
import { deck } from './ui/deck';
import { sfx } from './ui/sfx';

/** The spell icons (tools/spell-icons.mjs). */
export const SPELL_ICON_BASE = `${import.meta.env.BASE_URL}assets/ui/spells/`;

/** How long an awakened spell glows (seconds). */
const AWAKE_GLOW_S = 2.4;

interface Slot {
  spell: number;
  b: HTMLButtonElement;
  fill: HTMLDivElement;
  pips: HTMLDivElement;
  /** Stage 12: the stored charges as a plain number (and a mark while charging). */
  count: HTMLDivElement;
  key: string;
}

export class SpellBar {
  private el: HTMLDivElement;
  private slots: Slot[] = [];
  private match: MatchState | null = null;

  /** Stage 12: sends SetCharging (game.ts issues the command). */
  private setCharging: (spell: number, on: boolean) => void;

  constructor(_parent: HTMLElement, pick: (spell: number) => void, setCharging: (spell: number, on: boolean) => void = () => {}) {
    this.setCharging = setCharging;
    ensureTheme();
    this.el = document.createElement('div');
    this.el.className = 'sbar';
    SPELL_BAR.forEach((spell, k) => {
      const s = SPELLS[spell]!;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 's';
      b.dataset.spell = s.id;
      b.innerHTML = `<div class="ring"></div><img src="${SPELL_ICON_BASE}icon_${s.id}.png" alt="${s.name}">`;
      // (Stage 12: the new spells have no icons yet; the Spirit Bolt's stands in.)
      const img = b.querySelector('img')!;
      img.addEventListener('error', () => { img.src = `${SPELL_ICON_BASE}icon_spirit_bolt.png`; }, { once: true });
      const fill = document.createElement('div');
      fill.className = 'fill';
      const key = document.createElement('div');
      key.className = 'key kc';
      key.textContent = SPELL_KEYS[k]!;
      const pips = document.createElement('div');
      pips.className = 'pips';
      pips.innerHTML = '<i></i>'.repeat(s.charges);
      const count = document.createElement('div');
      count.className = 'lock';
      count.style.display = 'block';
      count.style.opacity = '1';
      b.prepend(fill);
      b.append(key, pips, count);
      b.addEventListener('click', () => pick(spell));
      b.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        this.toggleCharging(spell);
      });
      setTip(b, () => this.tipFor(k));
      this.el.appendChild(b);
      this.slots.push({ spell, b, fill, pips, count, key: SPELL_KEYS[k]! });
    });
    deck().spells.appendChild(this.el);
  }

  /** Hides the bar (debug pages). */
  hide(): void {
    this.el.style.display = 'none';
    deck().root.style.display = 'none';
  }

  /** Stage 12: switches a spell's charging (right-click, or Ctrl with its key). */
  toggleCharging(spell: number): void {
    const tribe = this.match?.tribes[0];
    if (!tribe || !spellUnlocked(tribe, spell)) return;
    this.setCharging(spell, !tribe.charging[spell]);
    sfx.play('ui.awaken');
  }

  /** A spell has awakened: a short glow on its button (unused since stage 12; kept for the panel). */
  awaken(spell: number): void {
    const s = this.slots.find((x) => x.spell === spell);
    if (!s) return;
    s.b.classList.remove('awake');
    void s.b.offsetWidth; // restart the animation
    s.b.style.animationDuration = `${AWAKE_GLOW_S}s`;
    s.b.classList.add('awake');
    sfx.play('ui.awaken');
  }

  update(match: MatchState, picked: number): void {
    this.match = match;
    const tribe = match.tribes[0];
    if (!tribe) return;
    const e = match.entities.byId.get(tribe.caller);
    const caller = e && e.kind === KIND_KIN && e.role === ROLE_CALLER ? (e as Kin) : null;
    const down = !caller || caller.state === KIN_DYING || caller.state === KIN_DEAD;
    for (const s of this.slots) {
      const st = SPELLS[s.spell]!;
      const n = chargesOf(tribe, s.spell);
      const charging = !!tribe.charging[s.spell];
      s.b.classList.toggle('dry', n === 0 || down);
      s.b.classList.toggle('on', picked === s.spell);
      const pips = s.pips.children;
      for (let k = 0; k < pips.length; k++) pips[k]!.classList.toggle('on', k < n);
      const text = `${n}${charging ? '+' : ''}`;
      if (s.count.textContent !== text) s.count.textContent = text;
      s.b.style.outline = charging ? '2px solid rgba(127,245,238,0.8)' : '';
      // Mana toward the next charge, round the rim (full when every charge is stored).
      const cost = SPELL_COST[s.spell]!;
      const toward = n >= st.charges ? 1 : cost > 0 ? (tribe.progress[s.spell] ?? 0) / cost : 0;
      const deg = Math.max(0, Math.min(1, toward)) * 360;
      s.fill.style.setProperty('--deg', `${deg.toFixed(1)}deg`);
      s.b.classList.toggle('ready', n > 0 && !down);
    }
  }

  /** The tooltip: name, key, charge cost, range and charges, what it does, and whether it is charging. */
  private tipFor(k: number): TipContent | null {
    const slot = this.slots[k];
    const match = this.match;
    if (!slot || !match) return null;
    const s = SPELLS[slot.spell]!;
    const tribe = match.tribes[0]!;
    const charging = !!tribe.charging[slot.spell];
    return {
      name: s.name, key: slot.key,
      cost: `${s.cost} mana a charge`,
      meta: `range ${s.range} · ${chargesOf(tribe, slot.spell)} of ${s.charges} ${s.charges === 1 ? 'charge' : 'charges'}`,
      desc: s.blurb,
      warn: charging ? 'Charging (right-click to stop)' : 'Not charging: right-click to charge it',
    };
  }
}
