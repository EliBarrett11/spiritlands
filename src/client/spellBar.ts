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
import { ensureTheme } from './ui/theme';
import { glyph, setTip, type TipContent } from './ui/kit';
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
  lock: HTMLDivElement;
  key: string;
}

export class SpellBar {
  private el: HTMLDivElement;
  private slots: Slot[] = [];
  private match: MatchState | null = null;

  constructor(_parent: HTMLElement, pick: (spell: number) => void) {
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
      const fill = document.createElement('div');
      fill.className = 'fill';
      const key = document.createElement('div');
      key.className = 'key kc';
      key.textContent = SPELL_KEYS[k]!;
      const pips = document.createElement('div');
      pips.className = 'pips';
      pips.innerHTML = '<i></i>'.repeat(s.charges);
      const lock = document.createElement('div');
      lock.className = 'lock';
      lock.innerHTML = `<b>${TIER_FOLLOWERS[s.tier]}</b>${glyph('pop')}`;
      b.prepend(fill);
      b.append(key, pips, lock);
      b.addEventListener('click', () => pick(spell));
      setTip(b, () => this.tipFor(k));
      this.el.appendChild(b);
      this.slots.push({ spell, b, fill, pips, lock, key: SPELL_KEYS[k]! });
    });
    deck().spells.appendChild(this.el);
  }

  /** Hides the bar (debug pages). */
  hide(): void {
    this.el.style.display = 'none';
    deck().root.style.display = 'none';
  }

  /** A spell has awakened: a short glow on its button. */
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
      s.fill.style.setProperty('--deg', `${deg.toFixed(1)}deg`);
      s.b.classList.toggle('ready', open && n > 0 && !down);
    }
  }

  /** The tooltip: name, key, cost, range and charges, what it does, and when it awakens. */
  private tipFor(k: number): TipContent | null {
    const slot = this.slots[k];
    const match = this.match;
    if (!slot || !match) return null;
    const s = SPELLS[slot.spell]!;
    const tribe = match.tribes[0]!;
    const open = spellUnlocked(tribe, slot.spell);
    return {
      name: s.name, key: slot.key,
      cost: `${s.cost} mana`,
      meta: `range ${s.range} · ${s.charges} ${s.charges === 1 ? 'charge' : 'charges'}`,
      desc: s.blurb,
      warn: open ? undefined : `Awakens at ${TIER_FOLLOWERS[s.tier]} followers (you have ${followersOf(match, 0)})`,
    };
  }
}
