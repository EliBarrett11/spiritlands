// Stage 9: the spell bar along the bottom of the screen. Stage 12: the spell
// panel. Round buttons grouped by kind (attack and people spells over land
// and great spells, each group in its own carved inset), with no locked
// state. Each button shows its icon, its key (Q to P, then Shift+Q to
// Shift+Y), its stored charges as pips up to its maximum, and a ring filling
// toward the next charge. A charging spell has a glowing rim, and while it
// draws mana a faint stream flows into it from the mana well at the top of
// the panel (the mana orb's echo; the orb itself is at the top of the
// screen). The readout there shows the sharing ("3 spells charging").
//
// Right-click, or Ctrl with the key, toggles charging (SetCharging, through
// game.ts). Left-click or the key targets the spell; with no charge the
// button shakes and says why. Tooltips: name, kind, charge cost, max charges,
// range, a one-line effect, and whether it is charging. The pure parts
// (groups, pips, ring, keys, readout, the reason) are in spellPanelState.ts.

import type { MatchState } from '../sim/state';
import { KIND_KIN, ROLE_CALLER, type Kin } from '../sim/entities';
import { KIN_DEAD, KIN_DYING } from '../sim/kin';
import { manaIncome } from '../sim/spirit';
import { SPELLS } from '../sim/spells';
import { ensureTheme } from './ui/theme';
import { glyph, h, setTip, type TipContent } from './ui/kit';
import { deck } from './ui/deck';
import { sfx } from './ui/sfx';
import { KIND_LABEL, PANEL_ROWS, chargingReadout, keyCap, keyOf, slotState, spellGroups, whyNot } from './spellPanelState';
import { localTribe } from './localTribe'; // stage 13: our tribe online

/** The spell icons (tools/spell-icons.mjs). */
export const SPELL_ICON_BASE = `${import.meta.env.BASE_URL}assets/ui/spells/`;

/** How long the charging hint stays (seconds) unless a spell is charged first. */
const HINT_S = 16;
/** How long the "why not" bubble stays (seconds). */
const WHY_S = 2.2;

interface Slot {
  spell: number;
  b: HTMLButtonElement;
  fill: HTMLDivElement;
  pips: HTMLDivElement;
  key: string;
  /** The stream into it (an SVG path), shown while it draws mana. */
  stream: SVGPathElement;
  streamGlow: SVGPathElement;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export class SpellBar {
  private el: HTMLDivElement;
  private slots: Slot[] = [];
  private match: MatchState | null = null;
  private readText: HTMLSpanElement;
  private readSub: HTMLSpanElement;
  private well: HTMLDivElement;
  private svg: SVGSVGElement;
  private hintEl: HTMLDivElement;
  private whyEl: HTMLDivElement;
  private hintTimer = 0;
  private whyTimer = 0;
  private streamsAt = '';
  private callerDown = false;

  /** Stage 12: sends SetCharging (game.ts issues the command). */
  private setCharging: (spell: number, on: boolean) => void;

  constructor(_parent: HTMLElement, private pick: (spell: number) => void, setCharging: (spell: number, on: boolean) => void = () => {}) {
    this.setCharging = setCharging;
    ensureTheme();
    this.el = h('div', 'sbar');
    // The readout: a little well of mana and how the income is shared.
    const head = h('div', 'sb-head');
    this.well = h('div', 'sb-well', glyph('mana'));
    this.readText = h('span', 'sb-n');
    this.readSub = h('span', 'sb-sub');
    head.append(this.well, this.readText, this.readSub);
    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.classList.add('sb-streams');
    this.el.append(head, this.svg);
    const groups = spellGroups();
    for (const row of PANEL_ROWS) {
      const r = h('div', 'sb-row');
      for (const kind of row) {
        const g = groups.find((x) => x.kind === kind)!;
        const box = h('div', `sg sg-${kind}`);
        box.append(h('div', 'sg-cap', KIND_LABEL[kind]));
        const btns = h('div', 'sg-btns');
        for (const spell of g.spells) btns.appendChild(this.makeSlot(spell));
        box.appendChild(btns);
        r.appendChild(box);
      }
      this.el.appendChild(r);
    }
    this.hintEl = h('div', 'sb-hint', `<b>Right-click</b> a spell to charge it`);
    this.whyEl = h('div', 'sb-why');
    this.el.append(this.hintEl, this.whyEl);
    deck().spells.appendChild(this.el);
  }

  private makeSlot(spell: number): HTMLButtonElement {
    const s = SPELLS[spell]!;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 's';
    b.dataset.spell = s.id;
    b.innerHTML = `<div class="ring"></div><img src="${SPELL_ICON_BASE}icon_${s.id}.png" alt="${s.name}"><div class="rim"></div>`;
    const img = b.querySelector('img')!;
    img.addEventListener('error', () => { img.src = `${SPELL_ICON_BASE}icon_spirit_bolt.png`; }, { once: true });
    const fill = h('div', 'fill');
    const key = h('div', `key kc${keyOf(spell).startsWith('Shift') ? ' sh' : ''}`);
    key.textContent = keyCap(spell);
    const pips = h('div', 'pips', '<i></i>'.repeat(s.charges));
    b.prepend(fill);
    b.append(key, pips);
    b.addEventListener('click', () => this.tryPick(spell));
    b.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      this.toggleCharging(spell);
    });
    setTip(b, () => this.tipFor(spell));
    const streamGlow = document.createElementNS(SVG_NS, 'path');
    streamGlow.classList.add('st-glow');
    const stream = document.createElementNS(SVG_NS, 'path');
    stream.classList.add('st');
    this.svg.append(streamGlow, stream);
    this.slots.push({ spell, b, fill, pips, key: keyOf(spell), stream, streamGlow });
    return b;
  }

  /** Hides the bar (debug pages). */
  hide(): void {
    this.el.style.display = 'none';
    deck().root.style.display = 'none';
  }

  /** Stage 12: switches a spell's charging (right-click, or Ctrl with its key). */
  toggleCharging(spell: number): void {
    const tribe = this.match?.tribes[localTribe()];
    if (!tribe) return;
    const on = !slotState(tribe, spell).charging;
    this.setCharging(spell, on);
    sfx.play(on ? 'ui.awaken' : 'ui.click');
    this.hideHint();
    const s = this.slots.find((x) => x.spell === spell);
    if (s) {
      s.b.classList.remove('flip');
      void s.b.offsetWidth;
      s.b.classList.add('flip');
    }
  }

  /** Left-click or the key: target the spell, or (no charge) shake and say why. Returns whether it was picked. */
  tryPick(spell: number): boolean {
    const tribe = this.match?.tribes[localTribe()];
    const why = tribe ? whyNot(tribe, spell, this.callerDown) : null;
    if (!why) {
      this.pick(spell);
      return true;
    }
    const s = this.slots.find((x) => x.spell === spell);
    if (!s) return false;
    s.b.classList.remove('shake');
    void s.b.offsetWidth; // restart the animation
    s.b.classList.add('shake');
    sfx.play('ui.denied');
    this.showWhy(s.b, why);
    return false;
  }

  /** The one-time hint ("Right-click a spell to charge it"), from the sim's chargeHint event. */
  hint(): void {
    this.hintEl.classList.add('show');
    clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => this.hideHint(), HINT_S * 1000);
  }

  private hideHint(): void {
    this.hintEl.classList.remove('show');
  }

  private showWhy(b: HTMLElement, text: string): void {
    this.whyEl.textContent = text;
    const { x, y } = this.offsetIn(b);
    this.whyEl.style.left = `${x + b.offsetWidth / 2}px`;
    this.whyEl.style.top = `${y - 10}px`;
    this.whyEl.classList.remove('show');
    void this.whyEl.offsetWidth;
    this.whyEl.classList.add('show');
    clearTimeout(this.whyTimer);
    this.whyTimer = window.setTimeout(() => this.whyEl.classList.remove('show'), WHY_S * 1000);
  }

  /** Kept for old callers: a short glow on a spell's button. */
  awaken(spell: number): void {
    const s = this.slots.find((x) => x.spell === spell);
    if (!s) return;
    s.b.classList.remove('awake');
    void s.b.offsetWidth;
    s.b.classList.add('awake');
  }

  /** An element's offset inside the panel (unscaled CSS px: the HUD's scale is a transform above it). */
  private offsetIn(el: HTMLElement): { x: number; y: number } {
    let x = 0, y = 0;
    let e: HTMLElement | null = el;
    while (e && e !== this.el) {
      x += e.offsetLeft;
      y += e.offsetTop;
      e = e.offsetParent as HTMLElement | null;
    }
    return { x, y };
  }

  update(match: MatchState, picked: number): void {
    this.match = match;
    const tribe = match.tribes[localTribe()];
    if (!tribe) return;
    const e = match.entities.byId.get(tribe.caller);
    const caller = e && e.kind === KIND_KIN && e.role === ROLE_CALLER ? (e as Kin) : null;
    const down = !caller || caller.state === KIN_DYING || caller.state === KIN_DEAD;
    this.callerDown = down;
    const drawing: number[] = [];
    for (const s of this.slots) {
      const st = slotState(tribe, s.spell);
      s.b.classList.toggle('dry', st.charges === 0 || down);
      s.b.classList.toggle('on', picked === s.spell);
      s.b.classList.toggle('charging', st.charging);
      s.b.classList.toggle('drawing', st.drawing);
      s.b.classList.toggle('full', st.full);
      s.b.classList.toggle('ready', st.charges > 0 && !down);
      const pips = s.pips.children;
      for (let k = 0; k < pips.length; k++) pips[k]!.classList.toggle('on', !!st.pips[k]);
      s.fill.style.setProperty('--deg', `${(st.ring * 360).toFixed(1)}deg`);
      if (st.drawing) drawing.push(s.spell);
    }
    const r = chargingReadout(tribe, manaIncome(match, tribe).perSecond);
    if (this.readText.textContent !== r.text) this.readText.textContent = r.text;
    if (this.readSub.textContent !== r.sub) this.readSub.textContent = r.sub;
    this.well.classList.toggle('flow', drawing.length > 0);
    this.drawStreams(drawing);
  }

  /** The streams from the well into every spell drawing mana (redrawn only when that set changes). */
  private drawStreams(drawing: number[]): void {
    const key = drawing.join(',');
    if (key === this.streamsAt || this.el.offsetWidth === 0) return;
    this.streamsAt = key;
    const w = this.el.offsetWidth, hgt = this.el.offsetHeight;
    this.svg.setAttribute('viewBox', `0 0 ${w} ${hgt}`);
    this.svg.setAttribute('width', String(w));
    this.svg.setAttribute('height', String(hgt));
    const src = this.offsetIn(this.well);
    const sx = src.x + this.well.offsetWidth / 2, sy = src.y + this.well.offsetHeight * 0.8;
    for (const s of this.slots) {
      const on = drawing.includes(s.spell);
      for (const p of [s.stream, s.streamGlow]) p.style.display = on ? '' : 'none';
      if (!on) continue;
      const o = this.offsetIn(s.b);
      const tx = o.x + s.b.offsetWidth / 2, ty = o.y + 4;
      const d = `M${sx.toFixed(1)} ${sy.toFixed(1)} C${sx.toFixed(1)} ${(sy + (ty - sy) * 0.55).toFixed(1)} ${tx.toFixed(1)} ${(ty - (ty - sy) * 0.6).toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}`;
      s.stream.setAttribute('d', d);
      s.streamGlow.setAttribute('d', d);
    }
  }

  /** The tooltip: name and key, charge cost, kind, range and charges, what it does, and whether it is charging. */
  private tipFor(spell: number): TipContent | null {
    const match = this.match;
    if (!match) return null;
    const s = SPELLS[spell]!;
    const tribe = match.tribes[localTribe()]!;
    const st = slotState(tribe, spell);
    const why = whyNot(tribe, spell, this.callerDown);
    let warn: string;
    if (st.charging) {
      warn = st.full ? 'Charging: full (right-click to stop)' : `Charging: ${Math.floor(st.ring * 100)}% to the next (right-click to stop)`;
    } else warn = 'Not charging: right-click to charge it';
    if (why && st.charging) warn = `${why} · ${warn}`;
    else if (why && why !== 'No charge: right-click to charge it') warn = `${why} · ${warn}`;
    return {
      name: s.name, key: keyOf(spell),
      cost: `${s.cost} mana a charge · holds ${s.charges}`,
      meta: `${KIND_LABEL[s.kind as keyof typeof KIND_LABEL]} spell · range ${s.range} · ${st.charges} of ${s.charges} stored`,
      desc: s.blurb,
      warn,
    };
  }
}
