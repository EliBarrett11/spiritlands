// Army control (stage 8, client only): control groups and the selection
// panel. Ctrl+1-9 saves the selection as a group (Ctrl-clicking a tab does
// the same, for browsers that keep Ctrl+number for their tabs), 1-9 selects
// it again and a second press within DOUBLE_PRESS_MS flies the camera there.
// The numbered tabs along the bottom show each group's size. The selection
// panel lists each kind of unit selected, with its portrait and count; Tab
// moves the highlight from kind to kind, and clicking a kind keeps only those.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import { KIND_KIN, ROLE_CALLER, ROLE_EMBER, ROLE_KIN, ROLE_SHADE, ROLE_SPEAR, ROLE_TRUTH, type Kin } from '../sim/entities';
import { KIN_TOWER } from '../sim/kin';
import { UNIT_NAMES, unitPlural } from './names';
import { MAX_HP, isActive } from '../sim/spirit';
import { ASSET_BASE } from './assets';
import { h, pressKey, setTip, uiButton } from './ui/kit';
import { ensureTheme } from './ui/theme';
import { selectionSlots } from './ui/selectionDock';

/** Two presses of a group key this close together fly the camera to it. */
export const DOUBLE_PRESS_MS = 350;
export const GROUP_COUNT = 9;

/** The kinds the panel lists, in its order, with their names and portraits. */
export const PANEL_KINDS: readonly { role: number; name: string; portrait: string }[] = [
  { role: ROLE_SPEAR, name: UNIT_NAMES[ROLE_SPEAR]!, portrait: 'spearbearer_idle' },
  { role: ROLE_EMBER, name: UNIT_NAMES[ROLE_EMBER]!, portrait: 'emberthrower_idle' },
  { role: ROLE_TRUTH, name: UNIT_NAMES[ROLE_TRUTH]!, portrait: 'truthsinger_idle' },
  { role: ROLE_SHADE, name: UNIT_NAMES[ROLE_SHADE]!, portrait: 'shade_idle' },
  { role: ROLE_CALLER, name: UNIT_NAMES[ROLE_CALLER]!, portrait: 'spiritcaller_idle' },
  { role: ROLE_KIN, name: UNIT_NAMES[ROLE_KIN]!, portrait: 'kin_idle' },
];

/** Saved groups of unit ids, and which was pressed last (for the double press). Pure logic, testable. */
export class ControlGroups {
  readonly groups: number[][] = Array.from({ length: GROUP_COUNT }, () => []);
  private last = { n: -1, time: -1e9 };

  save(n: number, ids: Iterable<number>): void {
    if (n < 1 || n > GROUP_COUNT) return;
    this.groups[n - 1] = [...ids].sort((a, b) => a - b);
  }

  /** The group's units still alive and ours (the dead drop out), and whether this was a double press. */
  recall(n: number, time: number, alive: (id: number) => boolean): { ids: number[]; double: boolean } {
    if (n < 1 || n > GROUP_COUNT) return { ids: [], double: false };
    const ids = this.groups[n - 1]!.filter(alive);
    this.groups[n - 1] = ids;
    const double = this.last.n === n && time - this.last.time < DOUBLE_PRESS_MS;
    this.last = { n, time };
    return { ids, double };
  }

  clear(): void {
    for (let k = 0; k < GROUP_COUNT; k++) this.groups[k] = [];
    this.last = { n: -1, time: -1e9 };
  }
}

/** The numbered group tabs along the bottom of the screen. */
export class GroupTabs {
  readonly el: HTMLDivElement;
  private tabs: HTMLButtonElement[] = [];

  constructor(_parent: HTMLElement, onClick: (n: number, ctrl: boolean) => void) {
    ensureTheme();
    this.el = document.createElement('div');
    this.el.className = 'cg';
    for (let n = 1; n <= GROUP_COUNT; n++) {
      const b = document.createElement('button');
      b.type = 'button';
      setTip(b, () => ({
        name: `Group ${n}`, key: String(n),
        desc: `Press ${n} to select it (twice to look there). Ctrl+${n} or Ctrl-click saves the selection as group ${n}.`,
      }));
      b.addEventListener('click', (e) => onClick(n, e.ctrlKey || e.metaKey));
      this.tabs.push(b);
      this.el.appendChild(b);
    }
    selectionSlots().tabs.appendChild(this.el);
  }

  update(groups: ControlGroups, selected: ReadonlySet<number>, show: boolean): void {
    this.el.style.display = show ? 'flex' : 'none';
    groups.groups.forEach((g, k) => {
      const b = this.tabs[k]!;
      b.style.display = g.length > 0 ? 'block' : 'none';
      const text = `<kbd class="kc">${k + 1}</kbd><span>${g.length}</span>`;
      if (b.innerHTML !== text) b.innerHTML = text;
      b.classList.toggle('on', g.length > 0 && g.length === selected.size && g.every((id) => selected.has(id)));
    });
  }
}

/** What the panel shows: a count per kind (in PANEL_KINDS order) and how many are in a tower. Pure, testable. */
export function selectionSummary(match: MatchState, ids: Iterable<number>): { role: number; count: number }[] {
  const counts = new Map<number, number>();
  for (const id of ids) {
    const e = match.entities.byId.get(id);
    if (!e || e.kind !== KIND_KIN || !isActive(e)) continue;
    counts.set(e.role, (counts.get(e.role) ?? 0) + 1);
  }
  return PANEL_KINDS.filter((k) => counts.has(k.role)).map((k) => ({ role: k.role, count: counts.get(k.role)! }));
}

/** The selection panel: a row per kind selected, with portrait and count, and the tower's Exit button. */
export class SelectionPanel {
  readonly el: HTMLDivElement;
  private rows: HTMLDivElement;
  private exit: HTMLButtonElement;
  private patrolBtn!: HTMLButtonElement;
  private standBtn!: HTMLButtonElement;
  private guardBtn!: HTMLButtonElement;
  private head: HTMLSpanElement;
  private sub: HTMLSpanElement;
  private hpBar: HTMLDivElement;
  private hpFill: HTMLDivElement;
  private hpText: HTMLDivElement;
  private sig = '';
  /** The highlighted kind (Tab moves it), or -1. */
  focus = -1;
  /** Stage 10: patrol points are being picked (the button shows it). */
  patrolling = false;

  constructor(
    _parent: HTMLElement,
    private onPick: (role: number) => void,
    private onExit: () => void,
    /** Stage 10: the order buttons. */
    private orders?: { patrol: () => void; stand: () => void; guard: () => void },
  ) {
    ensureTheme();
    this.el = document.createElement('div');
    this.el.className = 'sp';
    const head = h('div', 'ctx-h');
    this.head = h('span', 'ctx-t');
    this.sub = h('span', 'ctx-s');
    head.append(this.head, this.sub);
    this.rows = h('div', 'sp-tiles');
    // Stage 11: the selection's health, all together.
    this.hpBar = h('div', 'ui-bar hp sp-hp');
    this.hpFill = h('div', 'fill');
    this.hpText = h('div', 'bar-t');
    this.hpBar.append(this.hpFill, this.hpText);
    // Stage 10: Patrol, Stand ground, Guard the Spiritcaller (stage 11: and attack-move, Exit tower).
    const row = h('div', 'o ctx-orders');
    this.patrolBtn = uiButton({ icon: 'patrol', label: 'Patrol', key: 'Z', tip: { name: 'Patrol', key: 'Z', desc: 'Click two or more points, then Enter. They walk the loop and fight what they meet.' }, onClick: () => this.orders?.patrol() });
    this.standBtn = uiButton({ icon: 'stand', label: 'Stand', key: 'S', tip: { name: 'Stand ground', key: 'S', desc: 'Fight only what comes into reach; never chase.' }, onClick: () => this.orders?.stand() });
    this.guardBtn = uiButton({ icon: 'guard', label: 'Guard', key: 'X', tip: { name: 'Guard the Spiritcaller', key: 'X', desc: 'Warriors keep near her and fight what comes close.' }, onClick: () => this.orders?.guard() });
    const attack = uiButton({ icon: 'attack', label: 'Attack', key: 'A', tip: { name: 'Attack-move', key: 'A', desc: 'Then right-click where to go: they fight everything on the way.' }, onClick: () => pressKey('a') });
    this.exit = uiButton({ icon: 'exit', label: 'Exit', tip: { name: 'Exit tower', desc: 'Bring the unit down from the Lookout Tower.' }, onClick: () => this.onExit() });
    row.append(this.patrolBtn, this.standBtn, this.guardBtn, attack, this.exit);
    this.el.append(head, this.rows, this.hpBar, row);
    selectionSlots().ctx.appendChild(this.el);
  }

  /** Tab: the highlight moves to the next kind in the selection (Shift: back). */
  cycle(match: MatchState, ids: Iterable<number>, back = false): number {
    const kinds = selectionSummary(match, ids).map((s) => s.role);
    if (kinds.length === 0) return (this.focus = -1);
    const at = kinds.indexOf(this.focus);
    this.focus = kinds[(at < 0 ? (back ? kinds.length - 1 : 0) : at + (back ? kinds.length - 1 : 1)) % kinds.length]!;
    this.sig = '';
    return this.focus;
  }

  update(match: MatchState, ids: ReadonlySet<number>): void {
    const sum = selectionSummary(match, ids);
    if (sum.length === 0) {
      this.el.classList.remove('on');
      this.focus = -1;
      return;
    }
    if (!sum.some((s) => s.role === this.focus)) this.focus = sum.length > 1 ? sum[0]!.role : -1;
    let inTower = false, standing = 0, total = 0, warriors = 0, hp = 0, hpMax = 0;
    for (const id of ids) {
      const e = match.entities.byId.get(id);
      if (e && e.kind === KIND_KIN && (e as Kin).state === KIN_TOWER) inTower = true;
      if (e && e.kind === KIND_KIN) {
        total++;
        if ((e as Kin).stand === 1) standing++;
        if (e.role >= ROLE_SPEAR) warriors++;
        hp += Math.max(0, e.hp);
        hpMax += MAX_HP[e.role] ?? e.hp;
      }
    }
    this.standBtn.classList.toggle('on', total > 0 && standing === total);
    this.guardBtn.classList.toggle('off', warriors === 0);
    this.patrolBtn.classList.toggle('on', !!this.patrolling);
    this.el.classList.add('on');
    const f = hpMax > 0 ? Math.min(1, hp / hpMax) : 1;
    this.hpFill.style.width = `${(f * 100).toFixed(1)}%`;
    this.hpBar.classList.toggle('low', f < 0.35);
    const hpText = `health ${Math.round(f * 100)}%`;
    if (this.hpText.textContent !== hpText) this.hpText.textContent = hpText;
    this.exit.style.display = inTower ? '' : 'none';
    const sig = sum.map((s) => `${s.role}:${s.count}`).join(',') + `|${this.focus}`;
    if (sig === this.sig) return;
    this.sig = sig;
    const focus = sum.find((s) => s.role === this.focus) ?? (sum.length === 1 ? sum[0]! : null);
    this.head.textContent = focus
      ? `${focus.count === 1 ? PANEL_KINDS.find((k) => k.role === focus.role)!.name : unitPlural(focus.role)}`
      : 'Your army';
    this.sub.textContent = `${total} selected${sum.length > 1 ? ' · Tab next kind · Enter keep' : ''}`;
    this.rows.replaceChildren(...sum.map((s) => {
      const kind = PANEL_KINDS.find((k) => k.role === s.role)!;
      const r = document.createElement('button');
      r.type = 'button';
      r.className = `r${s.role === this.focus ? ' f' : ''}`;
      setTip(r, { name: kind.name, desc: `Click (or Tab to it, then Enter) to keep only the ${unitPlural(kind.role)}.` });
      r.innerHTML = `<img src="${ASSET_BASE}portraits/${kind.portrait}.png" alt=""><span class="c">${s.count}</span>`;
      r.addEventListener('click', () => this.onPick(s.role));
      return r;
    }));
  }
}

/** The middle of a set of units, as a direction from the planet's centre (for flying the camera there). */
export function groupCentre(dirs: readonly THREE.Vector3[]): THREE.Vector3 | null {
  if (dirs.length === 0) return null;
  const c = new THREE.Vector3();
  for (const d of dirs) c.add(d);
  return c.lengthSq() > 1e-12 ? c.normalize() : dirs[0]!.clone().normalize();
}
