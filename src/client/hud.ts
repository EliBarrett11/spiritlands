// The debug readout (FPS, tick, checksum, seed, tool and mesh rebuild time),
// the tribe's numbers and the rival's plaque.
//
// Stage 11: the debug readout folds into a small fps chip in the top-left
// corner (click it or press F3 for the full panel); the tribe's numbers go to
// the top bar and, with nothing selected, to the village summary in the
// bottom-left panel; the rival's numbers to a plaque in the top-right corner.

import { settings, type Quality } from './settings';
import { cycleLook, getLook, getTurning, LOOK_NAMES, lookStatus, onLookChange, setTurning, UPGRADES, type UpgradeName } from './buildings3d';
import { dock } from './ui/layout';
import { unitReliefSwitch } from './relief/unitReliefSetting';
import { UNIT_RELIEF } from './relief/unitBatch';
import { glyph, h, keycap, pressKey, setTip, uiButton } from './ui/kit';
import { ensureTheme } from './ui/theme';
import { topBar } from './ui/topBar';
import { selectionSlots } from './ui/selectionDock';

export interface HudInfo {
  /** Stage 11d: relief units drawn this frame per distance step. */
  unitRelief?: { near: number; mid: number; far: number };
  tick: number;
  checksum: string;
  seed: number;
  land: number; // per mille
  tool: string;
  brush: number;
  rebuildMs: number;
  rebuildPatches: number;
  entities: number;
  tickMs: number;
  pathNodes: number;
  pathQueue: number;
  selected: number;
  showPaths: boolean;
  speed: number;
  wanderers: number;
}

/** Every key, for the debug panel and the settings' Controls list. */
export const KEY_HELP: readonly [string, string][] = [
  ['Click / drag', 'Select Kin and units'],
  ['Double-click', 'All of that kind on screen'],
  ['Right-click', 'Move, chop a tree, attack, train'],
  ['A + right-click', 'Attack-move'],
  ['Q W E R T Y U I O P', 'Spells, in tier order'],
  ['B', 'Build (1-9 pick, V turns, Shift-click places several)'],
  ['1 2 3 · Esc', 'Raise, lower, flatten · camera'],
  ['[ ]', 'Brush size'],
  ['Ctrl+1-9 · 1-9', 'Save a group · select it (twice: look there)'],
  ['Tab · Enter', 'Next kind in the selection · keep only those'],
  ['K · Shift+K', 'Send a Kin to train (up to 5)'],
  ['J', 'Pray: selected or idle Kin'],
  ['X · Z · S', 'Guard the Spiritcaller · patrol · stand ground'],
  [', · . · Shift+.', 'Next idle Kin · warriors on screen · all warriors'],
  ['H · C', 'Home · the Spiritcaller'],
  ['M · F', 'Pause menu · 1x / 2x speed'],
  ['L · D · G', 'Show paths · damage numbers · graphics quality'],
  ['Shift+B', 'Building look: flat, relief, shapes'],
  ['Middle-drag, Space+drag, arrows', 'Spin the planet'],
  ['Right-drag · wheel', 'Turn · zoom'],
  ['F3', 'Debug readout'],
  ['Shift+R · N', 'Reset the land · new world'],
];

export class DebugHud {
  /** The fps chip (its text starts with "fps"). */
  readonly el: HTMLDivElement;
  private chip: HTMLSpanElement;
  private panel: HTMLDivElement;
  private text: HTMLDivElement;
  private shakeBtn: HTMLButtonElement;
  private qualityBtn: HTMLButtonElement;
  /** Called when the graphics button is clicked. */
  onQuality: (() => void) | null = null;
  private frames = 0;
  private acc = 0;
  private fps = 0;
  private open = false;

  /** Camera rumble (the settings' Camera shake). */
  get shake(): boolean { return settings.cameraShake; }
  set shake(v: boolean) { settings.cameraShake = v; }

  constructor(_parent: HTMLElement) {
    ensureTheme();
    this.el = h('div', 'ui-debug');
    this.chip = h('span', 'dbg-chip', 'fps –');
    this.el.appendChild(this.chip);
    this.el.insertAdjacentHTML('beforeend', keycap('F3', 'dbg-k'));
    setTip(this.el, { name: 'Debug readout', key: 'F3', desc: 'Frame rate, tick, checksum, seed and the sim timings.' });
    this.el.addEventListener('click', () => this.toggle());
    this.panel = h('div', 'dbg-panel ui-frame');
    this.text = h('div', 'dbg-text');
    const row = h('div', 'dbg-row');
    this.shakeBtn = uiButton({ cls: 'small', onClick: () => { this.shake = !this.shake; this.syncShake(); } });
    this.qualityBtn = uiButton({ cls: 'small', key: 'G', onClick: () => this.onQuality?.() });
    row.append(this.shakeBtn, this.qualityBtn);
    // Stage 11c: the building look and the Shapes upgrades, live.
    const looks = h('div', 'dbg-row');
    this.lookBtn = uiButton({ cls: 'small', key: 'Shift+B', onClick: () => { cycleLook(); this.syncLook(); } });
    this.turnBtn = uiButton({ cls: 'small', onClick: () => { setTurning(getTurning() === 'fixed' ? 'follow' : 'fixed'); this.syncLook(); } });
    looks.append(this.lookBtn, this.turnBtn);
    const ups = h('div', 'dbg-row');
    for (const name of Object.keys(UPGRADES) as UpgradeName[]) {
      const b = uiButton({ cls: 'small', onClick: () => { UPGRADES[name] = !UPGRADES[name]; this.syncLook(); } });
      this.upgradeBtns.set(name, b);
      ups.append(b);
    }
    // Stage 11d: Unit relief on/off, and the relief amount (UNIT_RELIEF) as a slider.
    const units = h('div', 'dbg-row');
    this.unitBtn = uiButton({ cls: 'small', onClick: () => { unitReliefSwitch.set(!unitReliefSwitch.get()); this.syncUnits(); } });
    const amt = document.createElement('input');
    amt.type = 'range';
    amt.min = '0';
    amt.max = '0.5';
    amt.step = '0.01';
    amt.value = String(UNIT_RELIEF);
    amt.title = 'Unit relief amount (UNIT_RELIEF, share of the frame height)';
    amt.addEventListener('input', () => { this.unitAmount?.set(Number(amt.value)); this.syncUnits(); });
    amt.addEventListener('keydown', (e) => e.stopPropagation());
    this.unitAmountLabel = h('span', 'dbg-amt');
    units.append(this.unitBtn, amt, this.unitAmountLabel);
    this.panel.append(this.text, row, looks, ups, units);
    this.syncUnits();
    unitReliefSwitch.onChange(() => this.syncUnits());
    this.syncLook();
    onLookChange(() => this.syncLook());
    this.panel.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.panel.addEventListener('wheel', (e) => e.stopPropagation());
    const d = dock('debug');
    d.append(this.el, this.panel);
    this.syncShake();
    settings.subscribe((_, changed) => { if (changed.includes('cameraShake')) this.syncShake(); });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'F3') { e.preventDefault(); this.toggle(); }
    });
  }

  private toggle(): void {
    this.open = !this.open;
    this.panel.classList.toggle('on', this.open);
    this.el.classList.toggle('on', this.open);
  }

  /** Shows the current graphics quality on its button. */
  setQuality(q: Quality): void {
    this.qualityBtn.querySelector('.lb')?.remove();
    this.qualityBtn.insertAdjacentHTML('afterbegin', `<span class="lb">Graphics: ${q === 'high' ? 'High' : 'Low'}</span>`);
  }

  private lookBtn: HTMLButtonElement;
  private turnBtn: HTMLButtonElement;
  private upgradeBtns = new Map<UpgradeName, HTMLButtonElement>();

  private syncLook(): void {
    this.lookBtn.querySelector('.lb')?.remove();
    this.lookBtn.insertAdjacentHTML('afterbegin', `<span class="lb">Buildings: ${LOOK_NAMES[getLook()]}</span>`);
    this.turnBtn.innerHTML = `<span class="lb">Shapes turn: ${getTurning()}</span>`;
    for (const [name, b] of this.upgradeBtns) b.innerHTML = `<span class="lb">${name}: ${UPGRADES[name] ? 'on' : 'off'}</span>`;
  }

  /** Stage 11d: the relief amount, read and set by the debug slider (the game fills this in). */
  unitAmount: { get(): number; set(v: number): void } | null = null;
  private unitBtn: HTMLButtonElement;
  private unitAmountLabel: HTMLSpanElement;

  private syncUnits(): void {
    this.unitBtn.innerHTML = `<span class="lb">Unit relief: ${unitReliefSwitch.get() ? 'on' : 'off'}</span>`;
    this.unitAmountLabel.textContent = ` amount ${(this.unitAmount?.get() ?? UNIT_RELIEF).toFixed(2)}`;
  }

  private syncShake(): void {
    this.shakeBtn.innerHTML = `<span class="lb">Camera shake: ${this.shake ? 'on' : 'off'}</span>`;
  }

  update(dt: number, info: HudInfo): void {
    this.frames++;
    this.acc += dt;
    if (this.acc >= 0.5) {
      this.fps = this.frames / this.acc;
      this.frames = 0;
      this.acc = 0;
      const t = `fps ${this.fps.toFixed(0)}`;
      if (this.chip.textContent !== t) this.chip.textContent = t;
      this.el.classList.toggle('slow', this.fps < 40);
    }
    if (!this.open) return;
    this.text.textContent =
      `fps      ${this.fps.toFixed(0)}\n` +
      `tick     ${info.tick}\n` +
      `checksum ${info.checksum}\n` +
      `seed     ${info.seed}\n` +
      `land     ${(info.land / 10).toFixed(1)}%\n` +
      `tool     ${info.tool}\n` +
      `brush    ${info.brush}\n` +
      `rebuild  ${info.rebuildMs.toFixed(2)} ms (${info.rebuildPatches} patches)\n` +
      `entities ${info.entities}\n` +
      `sim tick ${info.tickMs.toFixed(2)} ms\n` +
      `paths    ${info.pathNodes} nodes (${info.pathQueue} waiting)\n` +
      `selected ${info.selected}${info.showPaths ? '  (paths shown)' : ''}\n` +
      `speed    x${info.speed}\n` +
      `wanderers ${info.wanderers} left\n` +
      `buildings ${lookStatus()}\n` +
      `units    relief ${unitReliefSwitch.get() ? 'on' : 'off'}, amount ${(this.unitAmount?.get() ?? UNIT_RELIEF).toFixed(2)}${info.unitRelief ? `  (near ${info.unitRelief.near}, mid ${info.unitRelief.mid}, far ${info.unitRelief.far})` : ''}\n\n` +
      KEY_HELP.map(([k, v]) => `${k.padEnd(18)} ${v}`).join('\n');
  }
}

export interface TribeInfo {
  wood: number;
  kin: number;
  housing: number;
  busy: number;
  idle: number;
  home: number;
  praying: number;
  lodges: number;
  building: number;
  /** Shieldbearers (stage 6; ROLE_SPEAR). */
  spears: number;
}

export interface RivalInfo {
  name: string;
  kin: number;
  spears: number;
  lodges: number;
  building: number;
}

/** The tribe's numbers: the top bar, and the village summary when nothing is selected. */
export class TribeHud {
  private sum: HTMLDivElement;
  private rows: HTMLDivElement;
  private last = '';

  constructor(_parent: HTMLElement) {
    ensureTheme();
    topBar();
    this.sum = h('div', 'vsum');
    this.sum.innerHTML = `<div class="ctx-h"><span class="ctx-t">Bison Clan</span><span class="ctx-s">your village</span></div>`;
    this.rows = h('div', 'vsum-rows');
    const quick = h('div', 'ctx-orders');
    quick.append(
      uiButton({ icon: 'idle', label: 'Idle Kin', key: ',', tip: { name: 'Next idle Kin', key: ',', desc: 'Select the next Kin with nothing to do and look there.' }, onClick: () => pressKey(',') }),
      uiButton({ icon: 'warriors', label: 'Warriors', key: '.', tip: { name: 'Warriors on screen', key: '.', desc: 'Select your warriors on screen (Shift+. for all of them).' }, onClick: (e) => pressKey(e.shiftKey ? '>' : '.', { shiftKey: e.shiftKey }) }),
      uiButton({ icon: 'home', label: 'Home', key: 'H', tip: { name: 'Home', key: 'H', desc: 'Look at your village.' }, onClick: () => pressKey('h') }),
    );
    this.sum.append(this.rows, quick);
    selectionSlots().ctx.appendChild(this.sum);
  }

  update(t: TribeInfo): void {
    topBar().setTribe(t);
    const row = (icon: Parameters<typeof glyph>[0], label: string, value: string, cls = '') =>
      `<div class="vs-r ${cls}">${glyph(icon)}<span class="vs-l">${label}</span><span class="vs-v">${value}</span></div>`;
    const html =
      row('pop', 'Kin', `${t.kin} <small>/ ${t.housing} housing</small>`, t.kin >= t.housing ? 'warn' : '') +
      row('wood', 'At work', `${t.busy} <small>busy</small> · ${t.idle} <small>idle</small>`) +
      row('home', 'At home', `${t.home}${t.praying ? ` <small>· ${t.praying} praying</small>` : ''}`) +
      row('lodge', 'Buildings', `${t.lodges}${t.building ? ` <small>+${t.building} going up</small>` : ''}`);
    if (html !== this.last) {
      this.rows.innerHTML = html;
      this.last = html;
    }
  }
}

/** The rival's plaque (stage 6; top right): what we know of their population and buildings. */
export class RivalHud {
  readonly el: HTMLDivElement;
  private body: HTMLDivElement;
  private last = '';

  constructor(_parent: HTMLElement) {
    ensureTheme();
    this.el = h('div', 'ui-rival ui-frame');
    this.el.innerHTML = `<div class="rv-h"><span class="rv-dot"></span><span class="rv-n"></span></div>`;
    this.body = h('div', 'rv-b');
    this.el.appendChild(this.body);
    setTip(this.el, { name: 'The rival tribe', desc: 'What your people have seen of them. With fog of war on, only what is in sight (buildings: what you remember).' });
    dock('rival').appendChild(this.el);
  }

  update(r: RivalInfo | null): void {
    this.el.style.display = r ? '' : 'none';
    if (!r) return;
    const name = r.name.replace(/\s*\(rival\)\s*/, '');
    const html =
      `<span class="rv-s">${glyph('pop')}<b>${r.kin}</b></span>` +
      `<span class="rv-s">${glyph('shield')}<b>${r.spears}</b></span>` +
      `<span class="rv-s">${glyph('lodge')}<b>${r.lodges}</b>${r.building ? `<small>+${r.building}</small>` : ''}</span>`;
    const key = name + html;
    if (key === this.last) return;
    this.last = key;
    this.el.querySelector('.rv-n')!.textContent = name;
    this.body.innerHTML = html;
  }
}
