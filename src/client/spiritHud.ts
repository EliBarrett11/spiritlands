// The Spiritcaller's card (stage 9; stage 11: the left of the bottom-left
// panel): her portrait in a carved arch (click or C to find her), her health
// or the respawn timer, and Pray. The tribe's mana and the match time go to
// the top bar (ui/topBar.ts). Also the overlay that draws health bars and
// conversion rings over units.

import { tribeCss } from './tribePalette';
import type { MatchState } from '../sim/state';
import { TICK_MS } from '../sim/state';
import { KIND_KIN, ROLE_CALLER, type Kin } from '../sim/entities';
import { RESERVE_MAX, MAX_HP, SECOND, manaIncome } from '../sim/spirit';
import { KIN_DEAD, KIN_DYING } from '../sim/kin';
import { ASSET_BASE } from './assets';
import type { UnitBar } from './entityView';
import { h, keycap, setTip, uiButton } from './ui/kit';
import { ensureTheme } from './ui/theme';
import { topBar } from './ui/topBar';
import { selectionSlots } from './ui/selectionDock';
import { localTribe } from './localTribe'; // stage 13: our tribe online

export interface SpiritHudActions {
  /** Portrait click: select her and move the camera to her. */
  focus(): void;
  /** The Pray button: send the selected Kin (or idle ones) to pray. */
  pray(): void;
}

/** Match time as m:ss (h:mm:ss past an hour). */
function clock(ticks: number): string {
  const secs = Math.floor((ticks * TICK_MS) / 1000);
  const hr = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = secs % 60;
  const ss = String(s).padStart(2, '0');
  return hr > 0 ? `${hr}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export class SpiritHud {
  private el: HTMLDivElement;
  private hpFill: HTMLDivElement;
  private hpText: HTMLDivElement;
  private portrait: HTMLButtonElement;
  private prayBtn: HTMLButtonElement;

  /** Hides the panel (debug pages). */
  hide(): void {
    this.el.style.display = 'none';
    (this.el.closest('.ui-dock') as HTMLElement | null)?.style.setProperty('display', 'none');
  }

  constructor(_parent: HTMLElement, actions: SpiritHudActions) {
    ensureTheme();
    this.el = h('div', 'sc');
    this.portrait = document.createElement('button');
    this.portrait.type = 'button';
    this.portrait.className = 'por';
    this.portrait.innerHTML = `<div class="por-clip"><img src="${ASSET_BASE}portraits/spiritcaller_idle.png" alt=""></div>` +
      `<div class="t"></div>${keycap('C', 'corner')}`;
    this.portrait.addEventListener('click', () => actions.focus());
    setTip(this.portrait, { name: 'Spiritcaller', key: 'C', desc: 'Your tribe\'s spirit leader. Select her and look there. She casts the spells; if she falls she returns at the Spirit Circle.' });

    const name = h('div', 'sc-name', 'Spiritcaller');
    const hp = h('div', 'ui-bar hp');
    this.hpFill = h('div', 'fill');
    this.hpText = h('div', 'bar-t');
    hp.append(this.hpFill, this.hpText);
    this.prayBtn = uiButton({
      icon: 'pray', label: 'Pray', key: 'J', cls: 'pray',
      tip: { name: 'Pray', key: 'J', desc: 'The selected Kin (or, with none selected, the idle Kin) pray at the Spirit Circle for more mana.' },
      onClick: () => actions.pray(),
    });
    this.el.append(this.portrait, name, hp, this.prayBtn);
    selectionSlots().hero.appendChild(this.el);
  }

  update(match: MatchState): void {
    const tribe = match.tribes[localTribe()];
    if (!tribe) return;
    const e = match.entities.byId.get(tribe.caller);
    const caller = e && e.kind === KIND_KIN && e.role === ROLE_CALLER ? (e as Kin) : null;
    const down = !caller || caller.state === KIN_DYING || caller.state === KIN_DEAD;
    this.portrait.classList.toggle('dead', down);
    const t = this.portrait.querySelector('.t')!;
    let hpText: string, pct: number;
    if (down && tribe.defeated >= 0) {
      // Stage 7: the tribe is defeated; she has faded for good.
      if (t.textContent !== '') t.textContent = '';
      hpText = 'gone';
      pct = 0;
    } else if (down) {
      const left = caller ? Math.ceil(caller.convert / SECOND) : 0;
      const text = `${left}s`;
      if (t.textContent !== text) t.textContent = text;
      hpText = `returns in ${left}s`;
      pct = 0;
    } else {
      if (t.textContent) t.textContent = '';
      const max = MAX_HP[ROLE_CALLER];
      hpText = `${caller!.hp} / ${max}`;
      pct = (100 * caller!.hp) / max;
    }
    if (this.hpText.textContent !== hpText) this.hpText.textContent = hpText;
    this.hpFill.style.width = `${pct.toFixed(1)}%`;
    this.hpFill.parentElement!.classList.toggle('low', pct < 35);
    const inc = manaIncome(match, tribe).perSecond;
    // Stage 12: the orb shows the spare-mana reserve (the spells' own charges are on the bar).
    topBar().setMana(tribe.reserve / 100, RESERVE_MAX / 100, inc / 100);
    topBar().setTime(clock(match.tick));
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

  update(bars: readonly UnitBar[], w: number, h: number, time: number, shields: readonly { x: number; y: number }[] = []): void {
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
        c.fillStyle = b.tribe !== undefined && b.tribe >= 0 ? tribeCss(b.tribe)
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
    // Stage 10: a small shield over each guard of the selected Spiritcaller.
    for (const p of shields) {
      const x = p.x, y = p.y - 6, r = 6;
      c.beginPath();
      c.moveTo(x - r, y - r * 0.8);
      c.lineTo(x + r, y - r * 0.8);
      c.lineTo(x + r, y);
      c.quadraticCurveTo(x + r * 0.8, y + r * 0.9, x, y + r * 1.3);
      c.quadraticCurveTo(x - r * 0.8, y + r * 0.9, x - r, y);
      c.closePath();
      c.fillStyle = 'rgba(143, 224, 208, 0.85)';
      c.strokeStyle = 'rgba(10, 30, 30, 0.9)';
      c.lineWidth = 1.5;
      c.fill();
      c.stroke();
      c.fillStyle = 'rgba(255, 255, 255, 0.8)';
      c.fillRect(x - 0.8, y - r * 0.5, 1.6, r * 1.3);
    }
  }
}
