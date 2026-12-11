// The panel for a selected building of ours (stage 5e): its name and
// health, and for a unit lodge its training line (stage 10), the progress
// of the unit in training, and the Send a Kin button (K; Shift sends up to 5). Training is a sim
// command like any other: Train (building id, count), stamped ahead.

import type { MatchState } from '../sim/state';
import type { CommandPayload } from '../sim/commands';
import { KIND_CANOE, KIND_KIN, KIND_LODGE, ROLE_EMBER, ROLE_SPEAR, type Lodge } from '../sim/entities';
import { BT_TOWER, BUILDING_TYPES, TRAIN_QUEUE_MAX } from '../sim/buildings';
import { LINE_MAX } from '../sim/lodges';
import { TICK_RATE } from '../sim/state';
import { BUILDING_INFO, UNIT_NAMES } from './buildTool';
import { ASSET_BASE } from './assets';
import { glyph, h, keycap, type TipContent, uiButton } from './ui/kit';
import { ensureTheme } from './ui/theme';
import { selectionSlots } from './ui/selectionDock';
import { vehicleCard } from './vehicleUi'; // stage 11b: Build Canoe / Build Balloon

export class TrainPanel {
  private root: HTMLDivElement;
  private title: HTMLDivElement;
  private info: HTMLDivElement;
  private button: HTMLButtonElement;
  private bar: HTMLElement;
  private lodge: Lodge | null = null;
  private pic: HTMLDivElement;
  private hp: HTMLDivElement;
  private hpFill: HTMLDivElement;
  private hpText: HTMLDivElement;
  private picFor = '';
  private btnKey = '';
  private tip: TipContent = { name: '' };
  /** Stage 11b: the panel shows a Dock or Balloon Lodge's Build card. */
  private vehicles = false;

  constructor(_parent: HTMLElement, private issue: (cmd: CommandPayload) => void) {
    ensureTheme();
    this.root = document.createElement('div');
    this.root.className = 'tp';
    const head = h('div', 'ctx-h');
    this.pic = h('div', 'tp-pic');
    this.title = h('div', 'ctx-t t');
    this.hp = h('div', 'ui-bar hp');
    this.hpFill = h('div', 'fill');
    this.hpText = h('div', 'bar-t');
    this.hp.append(this.hpFill, this.hpText);
    const col = h('div', 'tp-col');
    col.append(this.title, this.hp);
    head.append(this.pic, col);
    this.info = h('div', 'i');
    const barBox = h('div', 'ui-bar train bar');
    this.bar = h('div', 'fill');
    barBox.appendChild(this.bar);
    this.button = uiButton({ cls: 'tp-btn', tip: () => this.tip });
    this.button.addEventListener('click', (e) => {
      // Stage 8: a manned Lookout Tower's button brings its unit down.
      if (this.lodge && this.lodge.btype === BT_TOWER && this.lodge.garrison >= 0) {
        this.issue({ type: 'ExitTower', units: [this.lodge.garrison] });
        return;
      }
      this.train(e.shiftKey ? TRAIN_QUEUE_MAX : 1);
    });
    this.root.append(head, this.info, barBox, this.button);
    selectionSlots().ctx.prepend(this.root);
  }

  /** Whether the panel shows a unit lodge (so T trains). */
  get canTrain(): boolean {
    if (this.vehicles) return true; // stage 11b
    return !!this.lodge && !!this.lodge.built && (BUILDING_TYPES[this.lodge.btype]?.trains ?? -1) >= 0;
  }

  /** Queues `count` units at the selected lodge. */
  train(count: number): void {
    if (!this.canTrain || !this.lodge) return;
    // Stage 11b: a Dock or Balloon Lodge builds one vehicle (BuildVehicle; no count).
    if (this.vehicles) { if (!this.button.disabled) this.issue({ type: 'BuildVehicle', building: this.lodge.id }); return; }
    this.issue({ type: 'Train', building: this.lodge.id, count });
  }

  /** Refreshes for the selected building (or hides). Returns the id still selected, or -1 if it is gone. */
  update(match: MatchState, id: number): number {
    const e = id >= 0 ? match.entities.byId.get(id) : undefined;
    if (!e || e.kind !== KIND_LODGE || e.dead || e.wreck) {
      this.lodge = null;
      this.root.classList.remove('on');
      return -1;
    }
    this.lodge = e;
    const t = BUILDING_TYPES[e.btype] ?? BUILDING_TYPES[0]!;
    const name = BUILDING_INFO[e.btype]?.label ?? 'Lodge';
    this.root.classList.add('on');
    const title = e.built ? name : `${name} (going up)`;
    if (this.title.textContent !== title) this.title.textContent = title;
    if (this.picFor !== t.name) {
      this.picFor = t.name;
      this.pic.innerHTML = `<img src="${ASSET_BASE}sprites/${t.name}_front.png" alt="">`;
    }
    const hpText = `${e.hp} / ${t.hp}`;
    if (this.hpText.textContent !== hpText) this.hpText.textContent = hpText;
    this.hpFill.style.width = `${((100 * e.hp) / t.hp).toFixed(1)}%`;
    this.hp.classList.toggle('low', e.hp < t.hp * 0.35);
    const wood = match.tribes[e.tribe]?.wood ?? 0;
    const lines: string[] = [];
    let pct = 0;
    // Stage 11b: a finished Dock or Balloon Lodge builds canoes or balloons.
    const vc = vehicleCard(match, e);
    this.vehicles = !!vc;
    if (vc) {
      lines.push(...vc.lines);
      pct = vc.pct;
      this.button.style.display = '';
      this.setButton(vc.kind === KIND_CANOE ? 'canoe' : 'balloon', vc.label, 'K');
      this.tip = vc.tip;
      this.button.disabled = vc.disabled;
    } else if (t.trains >= 0 && e.built) {
      const unit = UNIT_NAMES[t.trains] ?? 'unit';
      // Stage 10: Kin line up round the door; the front one goes in and pays the wood then.
      const line = e.line.length;
      lines.push(`line ${line}/${LINE_MAX}${e.trainTimer > 0 ? ' (+1 inside)' : ''}`);
      if (e.trainTimer > 0 || line > 0) {
        const left = e.trainTimer + line * t.trainTicks;
        lines.push(e.trainTimer > 0 ? `${unit}: ${Math.ceil(e.trainTimer / TICK_RATE)} s left` : wood < t.trainWood ? `waiting for ${t.trainWood} wood` : 'next one going in');
        if (line > 0) lines.push(`all done in about ${Math.ceil(left / TICK_RATE)} s`);
        if (e.trainTimer > 0) pct = (1 - e.trainTimer / t.trainTicks) * 100;
      } else {
        lines.push('right-click it with Kin selected');
      }
      this.button.style.display = '';
      this.setButton('train', `Send a Kin <small>${t.trainWood} wood · ${t.trainTicks / TICK_RATE} s</small>`, 'K');
      this.tip = {
        name: `Train a ${unit}`, key: 'K', cost: `1 Kin + ${t.trainWood} wood · ${t.trainTicks / TICK_RATE} s`,
        desc: `The nearest idle Kin joins the line to become a ${unit}. Shift: up to ${TRAIN_QUEUE_MAX}.`,
        warn: wood < t.trainWood ? `Not enough wood (${wood})` : line >= LINE_MAX ? 'The line is full' : undefined,
      };
      this.button.disabled = line >= LINE_MAX;
    } else if (e.btype === BT_TOWER && e.built) {
      // Stage 8: who is up the tower, and the way down.
      const g = e.garrison >= 0 ? match.entities.byId.get(e.garrison) : undefined;
      const who = g && g.kind === KIND_KIN ? UNIT_NAMES[g.role] ?? 'unit' : '';
      lines.push(who ? `up the tower: ${who}` : `empty: right-click it with a ${UNIT_NAMES[ROLE_SPEAR]} or ${UNIT_NAMES[ROLE_EMBER]} selected`);
      this.button.style.display = who ? '' : 'none';
      this.setButton('exit', 'Exit tower', '');
      this.tip = { name: 'Exit tower', desc: 'Bring the unit down.' };
      this.button.disabled = false;
    } else {
      this.button.style.display = 'none';
      if (!e.built) lines.push(`wood ${e.delivered}/${t.cost}`);
      else if (t.housing > 0) lines.push(`inside ${e.occupants}/${t.housing}`);
      lines.push(BUILDING_INFO[e.btype]?.hint ?? '');
    }
    this.info.textContent = lines.join('\n');
    this.bar.style.width = `${Math.max(0, Math.min(100, pct)).toFixed(0)}%`;
    (this.bar.parentElement as HTMLElement).style.display = (t.trains >= 0 && e.built) || vc ? '' : 'none';
    return id;
  }

  private setButton(icon: 'train' | 'exit' | 'canoe' | 'balloon', label: string, key: string): void {
    const sig = icon + label + key;
    if (sig === this.btnKey) return;
    this.btnKey = sig;
    this.button.innerHTML = `${glyph(icon)}<span class="lb">${label}</span>${key ? keycap(key, 'corner') : ''}`;
  }
}
