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
import { isActive } from '../sim/spirit';
import { ASSET_BASE } from './assets';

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

  constructor(parent: HTMLElement, onClick: (n: number, ctrl: boolean) => void) {
    const style = document.createElement('style');
    style.textContent = `
      .cg { position: fixed; left: 50%; bottom: 174px; transform: translateX(-50%); display: flex; gap: 4px; z-index: 10;
        font: 11px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; user-select: none; }
      .cg button { all: unset; cursor: pointer; min-width: 30px; padding: 4px 5px; border-radius: 6px; text-align: center;
        background: rgba(6, 10, 18, 0.78); border: 1px solid rgba(255, 200, 120, 0.35); color: #ffe2b0; display: none; }
      .cg button b { color: #ffb45a; margin-right: 3px; }
      .cg button.on { border-color: #8fe0d0; color: #bff3ea; background: rgba(20, 60, 60, 0.8); }
      .cg button:hover { border-color: #ffd28a; }
    `;
    document.head.appendChild(style);
    this.el = document.createElement('div');
    this.el.className = 'cg';
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation());
    for (let n = 1; n <= GROUP_COUNT; n++) {
      const b = document.createElement('button');
      b.title = `Group ${n}: press ${n} to select it (twice to look there), Ctrl+${n} or Ctrl-click to save the selection as it`;
      b.addEventListener('click', (e) => onClick(n, e.ctrlKey || e.metaKey));
      this.tabs.push(b);
      this.el.appendChild(b);
    }
    parent.appendChild(this.el);
  }

  update(groups: ControlGroups, selected: ReadonlySet<number>, show: boolean): void {
    this.el.style.display = show ? 'flex' : 'none';
    groups.groups.forEach((g, k) => {
      const b = this.tabs[k]!;
      b.style.display = g.length > 0 ? 'block' : 'none';
      const text = `<b>${k + 1}</b>${g.length}`;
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
  private sig = '';
  /** The highlighted kind (Tab moves it), or -1. */
  focus = -1;
  /** Stage 10: patrol points are being picked (the button shows it). */
  patrolling = false;

  constructor(
    parent: HTMLElement,
    private onPick: (role: number) => void,
    private onExit: () => void,
    /** Stage 10: the order buttons. */
    private orders?: { patrol: () => void; stand: () => void; guard: () => void },
  ) {
    const style = document.createElement('style');
    style.textContent = `
      .sp { position: fixed; right: 14px; bottom: 240px; width: 200px; padding: 7px 8px; display: none; z-index: 10;
        background: rgba(6, 10, 18, 0.8); border: 1px solid rgba(255, 200, 120, 0.35); border-radius: 10px; color: #ffe2b0;
        font: 12px/1.3 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; user-select: none; }
      .sp .r { display: flex; align-items: center; gap: 7px; padding: 2px 3px; border-radius: 6px; cursor: pointer; border: 1px solid transparent; }
      .sp .r:hover { background: rgba(255, 210, 140, 0.08); }
      .sp .r.f { border-color: #8fe0d0; background: rgba(20, 60, 60, 0.55); }
      .sp img { width: 32px; height: 32px; image-rendering: pixelated; border-radius: 5px; background: rgba(255,255,255,0.06); }
      .sp .n { flex: 1; }
      .sp .c { font-weight: bold; color: #ffb45a; }
      .sp .h { opacity: .6; font-size: 10px; margin-top: 4px; }
      .sp button { all: unset; cursor: pointer; display: block; margin-top: 6px; padding: 4px 8px; border-radius: 7px;
        border: 1px solid #8fe0d0; color: #bff3ea; text-align: center; }
      .sp .o { display: flex; gap: 4px; }
      .sp .o button { flex: 1; padding: 3px 2px; font-size: 11px; }
      .sp .o button.on { background: rgba(143, 224, 208, 0.28); color: #fff; }
    `;
    document.head.appendChild(style);
    this.el = document.createElement('div');
    this.el.className = 'sp';
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.rows = document.createElement('div');
    const hint = document.createElement('div');
    hint.className = 'h';
    hint.textContent = 'Tab: next kind · Enter or click: only these';
    this.exit = document.createElement('button');
    this.exit.textContent = 'Exit tower';
    this.exit.addEventListener('click', () => this.onExit());
    // Stage 10: Patrol, Stand ground, Guard the Spiritcaller.
    const row = document.createElement('div');
    row.className = 'o';
    const btn = (label: string, title: string, fn?: () => void) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', () => fn?.());
      row.appendChild(b);
      return b;
    };
    this.patrolBtn = btn('Patrol', 'Patrol (Z): click two or more points, then Enter', () => this.orders?.patrol());
    this.standBtn = btn('Stand', 'Stand ground (S): fight only what comes into reach, never chase', () => this.orders?.stand());
    this.guardBtn = btn('Guard', 'Guard the Spiritcaller (X): warriors keep near her and fight what comes close', () => this.orders?.guard());
    this.el.append(this.rows, row, this.exit, hint);
    parent.appendChild(this.el);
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
      this.el.style.display = 'none';
      this.focus = -1;
      return;
    }
    if (!sum.some((s) => s.role === this.focus)) this.focus = sum.length > 1 ? sum[0]!.role : -1;
    let inTower = false, standing = 0, total = 0, warriors = 0;
    for (const id of ids) {
      const e = match.entities.byId.get(id);
      if (e && e.kind === KIND_KIN && (e as Kin).state === KIN_TOWER) inTower = true;
      if (e && e.kind === KIND_KIN) {
        total++;
        if ((e as Kin).stand === 1) standing++;
        if (e.role >= ROLE_SPEAR) warriors++;
      }
    }
    this.standBtn.classList.toggle('on', total > 0 && standing === total);
    this.guardBtn.style.visibility = warriors > 0 ? 'visible' : 'hidden';
    this.patrolBtn.classList.toggle('on', !!this.patrolling);
    this.el.style.display = 'block';
    this.exit.style.display = inTower ? 'block' : 'none';
    const sig = sum.map((s) => `${s.role}:${s.count}`).join(',') + `|${this.focus}`;
    if (sig === this.sig) return;
    this.sig = sig;
    this.rows.replaceChildren(...sum.map((s) => {
      const kind = PANEL_KINDS.find((k) => k.role === s.role)!;
      const r = document.createElement('div');
      r.className = `r${s.role === this.focus ? ' f' : ''}`;
      r.title = `Select only the ${unitPlural(kind.role)}`;
      const img = document.createElement('img');
      img.src = `${ASSET_BASE}portraits/${kind.portrait}.png`;
      img.alt = '';
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = kind.name;
      const c = document.createElement('span');
      c.className = 'c';
      c.textContent = `×${s.count}`;
      r.append(img, n, c);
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
