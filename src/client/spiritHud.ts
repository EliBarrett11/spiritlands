// The Spiritcaller's panel (bottom left): her portrait, health or respawn
// timer, the tribe's mana with its income, the spell buttons and Pray.
// Also the overlay that draws health bars and conversion rings over units.

import { TRIBE_CSS } from './minimap';
import type { MatchState } from '../sim/state';
import { KIND_KIN, ROLE_CALLER, type Kin } from '../sim/entities';
import {
  MANA_CAP, MAX_HP, SPELL_BOLT, SPELL_BRIDGE, SPELL_COST, SPELL_MAX_CHARGES, SECOND,
  chargesOf, manaIncome,
} from '../sim/spirit';
import { KIN_DEAD, KIN_DYING } from '../sim/kin';
import { ASSET_BASE } from './assets';
import type { UnitBar } from './entityView';

const SPELLS = [
  { spell: SPELL_BOLT, name: 'Spirit Bolt', key: 'Z', icon: 'icon_spirit_bolt.png' },
  { spell: SPELL_BRIDGE, name: 'Land Bridge', key: 'X', icon: 'icon_land_bridge.png' },
];

export interface SpiritHudActions {
  /** Portrait click: select her and move the camera to her. */
  focus(): void;
  /** A spell button: pick (or drop) that spell. */
  pickSpell(spell: number): void;
  /** The Pray button: send the selected Kin (or idle ones) to pray. */
  pray(): void;
}

export class SpiritHud {
  private el: HTMLDivElement;
  private hpFill: HTMLDivElement;
  private hpText: HTMLDivElement;
  private portrait: HTMLButtonElement;
  private manaFill: HTMLDivElement;
  private manaText: HTMLDivElement;
  private spellBtns: { b: HTMLButtonElement; charges: HTMLDivElement; spell: number }[] = [];
  private prayBtn: HTMLButtonElement;


  /** Hides the panel (debug pages). */
  hide(): void {
    this.el.style.display = 'none';
  }

  constructor(parent: HTMLElement, actions: SpiritHudActions) {
    const style = document.createElement('style');
    style.textContent = `
      .sc { position: fixed; left: 10px; bottom: 14px; display: flex; gap: 8px; align-items: flex-start; padding: 7px;
        background: rgba(6, 12, 20, 0.76); border: 1px solid rgba(120, 230, 220, 0.3); border-radius: 10px; z-index: 10;
        font: 11px/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #cfeeea; user-select: none; }
      .sc button { all: unset; cursor: pointer; box-sizing: border-box; }
      .sc .por { width: 64px; height: 76px; border-radius: 7px; border: 1px solid rgba(120,230,220,.45);
        background: radial-gradient(circle at 50% 70%, rgba(90,220,210,.28), rgba(0,0,0,.2)); position: relative; overflow: hidden; }
      .sc .por img { position: absolute; left: 50%; bottom: 2px; height: 70px; transform: translateX(-50%); image-rendering: pixelated; }
      .sc .por.dead img { filter: grayscale(1) brightness(.5); }
      .sc .por .t { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
        font: bold 20px/1 ui-monospace, Menlo, monospace; color: #8ff7ee; text-shadow: 0 0 6px #000, 0 1px 0 #000; }
      .sc .por .k { position: absolute; right: 3px; top: 2px; opacity: .7; }
      .sc .col { display: flex; flex-direction: column; width: 214px; gap: 3px; }
      .sc .lbl { display: flex; justify-content: space-between; }
      .sc .bar { height: 9px; border-radius: 3px; background: rgba(255,255,255,.08); overflow: hidden; border: 1px solid rgba(0,0,0,.4); }
      .sc .bar div { height: 100%; width: 0; }
      .sc .hp div { background: linear-gradient(#8ee870, #4cae3c); }
      .sc .mana { height: 13px; }
      .sc .mana div { background: linear-gradient(#8ff7ee, #2fa3b8); box-shadow: 0 0 8px rgba(120,250,240,.6); }
      .sc .mt { color: #8ff7ee; font-weight: bold; }
      .sc .row { display: flex; gap: 6px; margin-top: 4px; }
      .sc .sp { width: 62px; padding: 4px 0 3px; border-radius: 7px; border: 1px solid rgba(120,230,220,.25); text-align: center; position: relative; }
      .sc .sp img { width: 28px; height: 28px; display: block; margin: 0 auto 2px; image-rendering: pixelated; }
      .sc .sp:hover { background: rgba(255,255,255,.07); }
      .sc .sp.on { border-color: #8ff7ee; background: rgba(120,250,240,.16); box-shadow: 0 0 8px rgba(120,250,240,.5); }
      .sc .sp.off img { filter: grayscale(.9) brightness(.6); }
      .sc .sp .c { color: #8ff7ee; }
      .sc .sp .n { position: absolute; top: 2px; right: 3px; font-weight: bold; color: #fff; text-shadow: 0 1px 0 #000; }
      .sc .sp .key { position: absolute; top: 2px; left: 4px; opacity: .6; }
      .sc .pray { flex: 1; border-radius: 7px; border: 1px solid rgba(255,210,140,.3); color: #ffe2b0; text-align: center;
        display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; }
      .sc .pray:hover { background: rgba(255,210,140,.1); }
      .sc .pray svg { width: 26px; height: 26px; image-rendering: pixelated; }
    `;
    document.head.appendChild(style);
    this.el = document.createElement('div');
    this.el.className = 'sc';
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.el.addEventListener('wheel', (e) => e.stopPropagation());

    this.portrait = document.createElement('button');
    this.portrait.className = 'por';
    this.portrait.title = 'Spiritcaller (C)';
    this.portrait.innerHTML = `<img src="${ASSET_BASE}sprites/spiritcaller_idle.png" alt=""><div class="t"></div><div class="k">C</div>`;
    this.portrait.addEventListener('click', () => actions.focus());

    const col = document.createElement('div');
    col.className = 'col';
    const hpLbl = document.createElement('div');
    hpLbl.className = 'lbl';
    hpLbl.innerHTML = `<span>Spiritcaller</span>`;
    this.hpText = document.createElement('div');
    hpLbl.appendChild(this.hpText);
    const hp = document.createElement('div');
    hp.className = 'bar hp';
    this.hpFill = document.createElement('div');
    hp.appendChild(this.hpFill);
    const manaLbl = document.createElement('div');
    manaLbl.className = 'lbl';
    manaLbl.innerHTML = `<span>Mana</span>`;
    this.manaText = document.createElement('div');
    this.manaText.className = 'mt';
    manaLbl.appendChild(this.manaText);
    const mana = document.createElement('div');
    mana.className = 'bar mana';
    this.manaFill = document.createElement('div');
    mana.appendChild(this.manaFill);
    col.append(hpLbl, hp, manaLbl, mana);

    const row = document.createElement('div');
    row.className = 'row';
    for (const s of SPELLS) {
      const b = document.createElement('button');
      b.className = 'sp';
      b.title = `${s.name} (${s.key}): ${SPELL_COST[s.spell]! / 100} mana`;
      b.innerHTML = `<span class="key">${s.key}</span><img src="${ASSET_BASE}icons/${s.icon}" alt=""><div class="c">${SPELL_COST[s.spell]! / 100}</div>`;
      const charges = document.createElement('div');
      charges.className = 'n';
      b.appendChild(charges);
      b.addEventListener('click', () => actions.pickSpell(s.spell));
      row.appendChild(b);
      this.spellBtns.push({ b, charges, spell: s.spell });
    }
    this.prayBtn = document.createElement('button');
    this.prayBtn.className = 'pray';
    this.prayBtn.title = 'Pray: selected Kin (or idle Kin) pray at the Spirit Circle for more mana';
    this.prayBtn.innerHTML =
      `<svg viewBox="0 0 16 16" shape-rendering="crispEdges"><path fill="currentColor" d="M7 1h2v2H7zM6 4h4v1h1v4h-1v1H9v4H7v-4H6V9H5V5h1z"/>` +
      `<path fill="#8ff7ee" opacity=".7" d="M3 2h1v1H3zm9 0h1v1h-1zM2 6h1v1H2zm11 0h1v1h-1z"/></svg><div>Pray</div>`;
    this.prayBtn.addEventListener('click', () => actions.pray());
    row.appendChild(this.prayBtn);

    col.appendChild(row);
    this.el.append(this.portrait, col);
    parent.appendChild(this.el);
  }

  update(match: MatchState, picked: number): void {
    const tribe = match.tribes[0];
    if (!tribe) return;
    const e = match.entities.byId.get(tribe.caller);
    const caller = e && e.kind === KIND_KIN && e.role === ROLE_CALLER ? (e as Kin) : null;
    const down = !caller || caller.state === KIN_DYING || caller.state === KIN_DEAD;
    this.portrait.classList.toggle('dead', down);
    const t = this.portrait.querySelector('.t')!;
    if (down && tribe.defeated >= 0) {
      // Stage 7: the tribe is defeated; she has faded for good.
      if (t.textContent !== '') t.textContent = '';
      this.hpText.textContent = 'gone';
      this.hpFill.style.width = '0%';
    } else if (down) {
      const left = caller ? Math.ceil(caller.convert / SECOND) : 0;
      const text = `${left}s`;
      if (t.textContent !== text) t.textContent = text;
      this.hpText.textContent = `returns in ${left}s`;
      this.hpFill.style.width = '0%';
    } else {
      if (t.textContent) t.textContent = '';
      const max = MAX_HP[ROLE_CALLER];
      this.hpText.textContent = `${caller!.hp} / ${max}`;
      this.hpFill.style.width = `${(100 * caller!.hp) / max}%`;
    }
    const inc = manaIncome(match, tribe).perSecond;
    const full = tribe.mana >= MANA_CAP;
    this.manaText.textContent = `${Math.floor(tribe.mana / 100)}/${MANA_CAP / 100}  ${full ? 'full' : `+${(inc / 100).toFixed(1)}/s`}`;
    this.manaFill.style.width = `${(100 * tribe.mana) / MANA_CAP}%`;
    for (const s of this.spellBtns) {
      const n = chargesOf(tribe, s.spell);
      s.charges.textContent = `${n}/${SPELL_MAX_CHARGES[s.spell]}`;
      s.b.classList.toggle('off', n === 0 || down);
      s.b.classList.toggle('on', picked === s.spell);
    }
  }
}

/** Draws health bars and conversion rings over units (screen pixels from EntityView). */
export class UnitBarsOverlay {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  constructor(parent: HTMLElement) {
    this.canvas = document.createElement('canvas');
    Object.assign(this.canvas.style, {
      position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '7',
    } satisfies Partial<CSSStyleDeclaration>);
    parent.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
  }

  update(bars: readonly UnitBar[], w: number, h: number, time: number): void {
    const dpr = Math.min(window.devicePixelRatio, 2);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;
    }
    const c = this.ctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    for (const b of bars) {
      if (b.hp < 1) {
        // Stage 8: in the tribe's colour (low health still warns in the frame), fading out after the last hit.
        const bw = b.wide ? 44 : b.caller ? 34 : 24;
        const bh = b.wide ? 4 : 3;
        const x = Math.round(b.x - bw / 2), y = Math.round(b.y - 8);
        const f = Math.max(0, Math.min(1, b.hp));
        c.globalAlpha = b.alpha ?? 1;
        c.fillStyle = f > 0.3 ? 'rgba(0,0,0,0.7)' : 'rgba(120,0,0,0.85)';
        c.fillRect(x - 1, y - 1, bw + 2, bh + 2);
        c.fillStyle = b.tribe !== undefined && b.tribe >= 0 ? TRIBE_CSS[b.tribe] ?? '#7be35e'
          : f > 0.6 ? '#7be35e' : f > 0.3 ? '#f0c33c' : '#e8503a';
        c.fillRect(x, y, Math.round(bw * f), bh);
        c.globalAlpha = 1;
      }
      if (b.convert >= 0) {
        const r = 9, cx = b.x, cy = b.y - 18;
        c.lineWidth = 3;
        c.strokeStyle = 'rgba(0,0,0,0.55)';
        c.beginPath();
        c.arc(cx, cy, r, 0, Math.PI * 2);
        c.stroke();
        c.strokeStyle = '#8ff7ee';
        c.shadowColor = '#8ff7ee';
        c.shadowBlur = 6 + 3 * Math.sin(time * 8);
        c.beginPath();
        c.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * b.convert);
        c.stroke();
        c.shadowBlur = 0;
      }
    }
  }
}
