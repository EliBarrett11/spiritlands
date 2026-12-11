// The panel for a selected building of ours (stage 5e): its name and
// health, and for a unit lodge its training line (stage 10), the progress
// of the unit in training, and the Send a Kin button (K; Shift sends up to 5). Training is a sim
// command like any other: Train (building id, count), stamped ahead.

import type { MatchState } from '../sim/state';
import type { CommandPayload } from '../sim/commands';
import { KIND_KIN, KIND_LODGE, ROLE_EMBER, ROLE_SPEAR, type Lodge } from '../sim/entities';
import { BT_TOWER, BUILDING_TYPES, TRAIN_QUEUE_MAX } from '../sim/buildings';
import { LINE_MAX } from '../sim/lodges';
import { TICK_RATE } from '../sim/state';
import { BUILDING_INFO, UNIT_NAMES } from './buildTool';

export class TrainPanel {
  private root: HTMLDivElement;
  private title: HTMLDivElement;
  private info: HTMLDivElement;
  private button: HTMLButtonElement;
  private bar: HTMLElement;
  private lodge: Lodge | null = null;

  constructor(parent: HTMLElement, private issue: (cmd: CommandPayload) => void) {
    const style = document.createElement('style');
    style.textContent = `
      .tp { position: fixed; right: 14px; bottom: 240px; width: 220px; padding: 9px 10px; display: none; z-index: 10;
        background: rgba(6, 10, 18, 0.8); border: 1px solid rgba(255, 200, 120, 0.35); border-radius: 10px; color: #ffe2b0;
        font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; user-select: none; }
      .tp .t { font-weight: bold; margin-bottom: 3px; }
      .tp .i { white-space: pre; opacity: .85; }
      .tp button { all: unset; cursor: pointer; display: block; margin-top: 7px; padding: 5px 8px; border-radius: 7px;
        border: 1px solid #8fe0d0; color: #bff3ea; text-align: center; }
      .tp button:hover { background: rgba(143, 224, 208, 0.12); }
      .tp button:disabled { opacity: .4; cursor: default; }
      .tp .bar { height: 6px; margin-top: 6px; background: rgba(0,0,0,0.6); border: 1px solid rgba(143,224,208,0.5); border-radius: 3px; }
      .tp .bar i { display: block; height: 100%; background: #8fe0d0; }
    `;
    document.head.appendChild(style);
    this.root = document.createElement('div');
    this.root.className = 'tp';
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.title = document.createElement('div');
    this.title.className = 't';
    this.info = document.createElement('div');
    this.info.className = 'i';
    const barBox = document.createElement('div');
    barBox.className = 'bar';
    this.bar = document.createElement('i');
    barBox.appendChild(this.bar);
    this.button = document.createElement('button');
    this.button.addEventListener('click', (e) => {
      // Stage 8: a manned Lookout Tower's button brings its unit down.
      if (this.lodge && this.lodge.btype === BT_TOWER && this.lodge.garrison >= 0) {
        this.issue({ type: 'ExitTower', units: [this.lodge.garrison] });
        return;
      }
      this.train(e.shiftKey ? TRAIN_QUEUE_MAX : 1);
    });
    this.root.append(this.title, this.info, barBox, this.button);
    parent.appendChild(this.root);
  }

  /** Whether the panel shows a unit lodge (so T trains). */
  get canTrain(): boolean {
    return !!this.lodge && !!this.lodge.built && (BUILDING_TYPES[this.lodge.btype]?.trains ?? -1) >= 0;
  }

  /** Queues `count` units at the selected lodge. */
  train(count: number): void {
    if (!this.canTrain || !this.lodge) return;
    this.issue({ type: 'Train', building: this.lodge.id, count });
  }

  /** Refreshes for the selected building (or hides). Returns the id still selected, or -1 if it is gone. */
  update(match: MatchState, id: number): number {
    const e = id >= 0 ? match.entities.byId.get(id) : undefined;
    if (!e || e.kind !== KIND_LODGE || e.dead || e.wreck) {
      this.lodge = null;
      this.root.style.display = 'none';
      return -1;
    }
    this.lodge = e;
    const t = BUILDING_TYPES[e.btype] ?? BUILDING_TYPES[0]!;
    const name = BUILDING_INFO[e.btype]?.label ?? 'Lodge';
    this.root.style.display = 'block';
    this.title.textContent = e.built ? name : `${name} (building)`;
    const wood = match.tribes[e.tribe]?.wood ?? 0;
    const lines = [`health ${e.hp}/${t.hp}`];
    let pct = 0;
    if (t.trains >= 0 && e.built) {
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
      this.button.style.display = 'block';
      this.button.textContent = `Send a Kin (K)  ${t.trainWood} wood, ${t.trainTicks / TICK_RATE} s`;
      this.button.title = `The nearest idle Kin joins the line to become a ${unit} (Shift: up to ${TRAIN_QUEUE_MAX})`;
      this.button.disabled = line >= LINE_MAX;
    } else if (e.btype === BT_TOWER && e.built) {
      // Stage 8: who is up the tower, and the way down.
      const g = e.garrison >= 0 ? match.entities.byId.get(e.garrison) : undefined;
      const who = g && g.kind === KIND_KIN ? UNIT_NAMES[g.role] ?? 'unit' : '';
      lines.push(who ? `up the tower: ${who}` : `empty: right-click it with a ${UNIT_NAMES[ROLE_SPEAR]} or ${UNIT_NAMES[ROLE_EMBER]} selected`);
      this.button.style.display = who ? 'block' : 'none';
      this.button.textContent = 'Exit tower';
      this.button.title = 'Bring the unit down';
      this.button.disabled = false;
    } else {
      this.button.style.display = 'none';
      if (!e.built) lines.push(`wood ${e.delivered}/${t.cost}`);
      else if (t.housing > 0) lines.push(`inside ${e.occupants}/${t.housing}`);
      lines.push(BUILDING_INFO[e.btype]?.hint ?? '');
    }
    this.info.textContent = lines.join('\n');
    this.bar.style.width = `${Math.max(0, Math.min(100, pct)).toFixed(0)}%`;
    (this.bar.parentElement as HTMLElement).style.display = t.trains >= 0 && e.built ? 'block' : 'none';
    return id;
  }
}
