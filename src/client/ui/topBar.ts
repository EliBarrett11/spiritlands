// Stage 11: the top bar, a carved plank hanging from the top of the screen:
// population and housing, wood and Shieldbearers on the left; the tribe's
// mana as a glowing orb in the middle; the match time, pause and speed on the
// right. One shared instance: the tribe panel (hud.ts), the Spiritcaller
// panel (spiritHud.ts, which has the mana) and the match controls
// (matchUi.ts) each fill in their part.

import { dock } from './layout';
import { glyph, h, setTip, uiButton } from './kit';
import { ensureTheme } from './theme';

export interface TopTribe {
  kin: number; housing: number; busy: number; idle: number; home: number; praying: number;
  wood: number; spears: number; lodges: number; building: number;
}

function stat(icon: Parameters<typeof glyph>[0], cls: string): { el: HTMLDivElement; num: HTMLSpanElement; sub: HTMLSpanElement } {
  const el = h('div', `tb-stat ${cls}`);
  el.innerHTML = `<div class="tb-ico">${glyph(icon)}</div>`;
  const col = h('div', 'tb-col');
  const num = h('span', 'tb-num');
  const sub = h('span', 'tb-sub');
  col.append(num, sub);
  el.appendChild(col);
  return { el, num, sub };
}

const set = (e: HTMLElement, t: string) => { if (e.textContent !== t) e.textContent = t; };

export class TopBar {
  readonly el: HTMLDivElement;
  private pop = stat('pop', 'pop');
  private wood = stat('wood', 'wood');
  private shields = stat('shield', 'shields');
  private time = stat('time', 'time');
  private orb: HTMLDivElement;
  private liquid: HTMLDivElement;
  private orbNum: HTMLDivElement;
  private orbSub: HTMLDivElement;
  private pauseBtn: HTMLButtonElement;
  private speedBtn: HTMLButtonElement;
  private tribe: TopTribe | null = null;
  private mana = { now: 0, cap: 1, income: 0 };
  onPause: (() => void) | null = null;
  onSpeed: (() => void) | null = null;

  constructor() {
    ensureTheme();
    this.el = h('div', 'ui-topbar');
    const plank = h('div', 'tb-plank ui-wood');
    const left = h('div', 'tb-side tb-left');
    const right = h('div', 'tb-side tb-right');
    left.append(this.pop.el, this.wood.el, this.shields.el);
    this.pauseBtn = uiButton({
      icon: 'pause', key: 'M', cls: 'tb-btn',
      tip: { name: 'Pause', key: 'M', desc: 'Pause the match: settings, restart and the main menu.' },
      onClick: () => this.onPause?.(),
    });
    this.pauseBtn.dataset.action = 'pause';
    this.speedBtn = uiButton({
      label: '1×', key: 'F', cls: 'tb-btn tb-speed',
      tip: () => ({ name: 'Game speed', key: 'F', desc: 'Switch between normal and double speed.' }),
      onClick: () => this.onSpeed?.(),
    });
    this.speedBtn.dataset.action = 'speed';
    right.append(this.time.el, this.speedBtn, this.pauseBtn);
    plank.append(left, right);

    // The mana orb: glass, the liquid level with a moving wave, the number and income.
    this.orb = h('div', 'tb-orb');
    this.orb.innerHTML = `<div class="orb-back"></div>`;
    const glass = h('div', 'orb-glass');
    this.liquid = h('div', 'orb-liquid', `<div class="orb-wave"></div><div class="orb-wave w2"></div>`);
    glass.append(this.liquid, h('div', 'orb-shine'));
    this.orbNum = h('div', 'orb-num');
    this.orbSub = h('div', 'orb-sub');
    this.orb.append(glass, h('div', 'orb-ring'), this.orbNum, this.orbSub, h('div', 'orb-label', 'Mana'));
    setTip(this.orb, () => ({
      name: 'Mana',
      cost: `${Math.floor(this.mana.now)} / ${this.mana.cap}`,
      meta: this.mana.now >= this.mana.cap ? 'Full' : `+${this.mana.income.toFixed(1)} a second`,
      desc: 'Followers bring mana; praying Kin and dancers at the Campfire bring more. Spells spend it.',
    }));
    setTip(this.pop.el, () => {
      const t = this.tribe;
      return {
        name: 'Population', desc: 'Kin of the Bison Clan and the housing your huts give. Kin inside a hut have children.',
        meta: t ? `${t.busy} busy · ${t.idle} idle · ${t.home} at home${t.praying ? ` · ${t.praying} praying` : ''}` : '',
      };
    });
    setTip(this.wood.el, { name: 'Wood', desc: 'Kin chop trees and carry the logs home. Buildings and training cost wood.' });
    setTip(this.shields.el, { name: 'Shieldbearers', desc: 'Your trained Shieldbearers. Train them at the War Lodge.' });
    setTip(this.time.el, { name: 'Match time' });
    this.el.append(plank, this.orb);
    dock('topbar').appendChild(this.el);
    set(this.pop.sub, 'Kin');
    set(this.wood.sub, 'Wood');
    set(this.shields.sub, 'Shields');
    set(this.time.sub, 'Time');
  }

  setTribe(t: TopTribe): void {
    this.tribe = t;
    set(this.pop.num, `${t.kin}/${t.housing}`);
    this.pop.el.classList.toggle('warn', t.kin >= t.housing);
    set(this.wood.num, String(t.wood));
    set(this.shields.num, String(t.spears));
  }

  setMana(now: number, cap: number, income: number): void {
    this.mana = { now, cap, income };
    const f = Math.max(0, Math.min(1, now / cap));
    this.liquid.style.height = `${(f * 100).toFixed(1)}%`;
    set(this.orbNum, String(Math.floor(now)));
    set(this.orbSub, now >= cap ? 'full' : `+${income.toFixed(1)}/s`);
    this.orb.classList.toggle('full', now >= cap);
  }

  setTime(text: string): void {
    set(this.time.num, text);
  }

  setSpeed(speed: number): void {
    const lb = this.speedBtn.querySelector('.lb')!;
    set(lb as HTMLElement, `${speed}×`);
    this.speedBtn.classList.toggle('on', speed > 1);
  }
}

let bar: TopBar | null = null;
/** The one top bar (made on first use). */
export function topBar(): TopBar {
  return (bar ??= new TopBar());
}
