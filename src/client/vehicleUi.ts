// Stage 11b: the canoe and balloon in the interface (client only).
//
// - VehicleClient: the glue game.ts holds (one object): the view, the
//   effects, the selection panel, the alerts and the U key.
// - VehiclePanel: the selected vehicle in the bottom-left panel: its health,
//   what it is doing, and its passengers as small portraits (click one to
//   put just that unit off), with Unload (U).
// - vehicleCard: the Build Canoe / Build Balloon card on a finished Dock or
//   Balloon Lodge's panel (trainPanel.ts), with its progress like training.
// - Cursors drawn from the stage 11 glyphs (board, sail, fly, unload).
// - The minimap's marks, the end screen's rows, the ground under the cursor.
//
// Every order is a sim command through the queue (Board, MoveVehicle,
// Unload, BuildVehicle), as stage 11 requires.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import type { CommandPayload } from '../sim/commands';
import type { SimEvent } from '../sim/kin';
import type { TribeStats } from '../sim/outcome';
import {
  type Kin, type Lodge, type Vehicle, KIND_BALLOON, KIND_CANOE, KIND_KIN, KIND_LODGE, VEH_IDLE, VEH_MOVING, VEH_UNLOADING, VEH_WRECKED,
} from '../sim/entities';
import { KIN_ABOARD } from '../sim/kin';
import { BT_BALLOON, BT_DOCK, TRAIN_QUEUE_MAX } from '../sim/buildings';
import { TICK_RATE } from '../sim/state';
import { UNIT_NAMES } from './names';
import { PANEL_KINDS } from './armyControl';
import { ASSET_BASE } from './assets';
import { vehiclePortrait } from './model/vehicles/registry'; // 14a
import { GLYPHS, type GlyphName } from './ui/glyphs';
import { glyph, h, setTip, uiButton, type TipContent } from './ui/kit';
import { ensureTheme } from './ui/theme';
import { selectionSlots } from './ui/selectionDock';
import type { PlanetView } from './planetMesh';
import type { EntityView } from './entityView';
import type { PackedAtlas } from './spriteAtlas';
import type { AnimLibrary } from './anims';
import type { FxEngine } from './fx/engine';
import { VehicleView } from './vehicleView';
import { VehicleFx } from './vehicleFx';
import { type GroundKind, VEHICLE_BUILD, vehicleKindOf, vehicleMaxHp } from './vehicleLook';

// --- the ground under the cursor

/** A grid point's node. */
export function nodeAt(match: MatchState, face: number, i: number, j: number): number {
  const n = match.planet.n;
  return match.graph.topo.uniqueOf[face * n * n + j * n + i] ?? -1;
}

/** Whether a node is water (at or below sea level: where canoes go). */
export function isWater(match: MatchState, u: number): boolean {
  return (match.heights[match.graph.g0[u]!] ?? 1) <= 0;
}

/** Water, a shore (land or water with the other beside it) or land, at a node. */
export function groundKind(match: MatchState, u: number): GroundKind {
  const g = match.graph;
  const wet = isWater(match, u);
  const c = g.count[u] ?? 0;
  for (let k = 0; k < c; k++) {
    if (isWater(match, g.nbr[u * 8 + k]!) !== wet) return 'shore';
  }
  return wet ? 'water' : 'land';
}

// --- cursors

/** A cursor drawn from a glyph: a dark outline under bone and spirit-turquoise strokes (the stage 11 hand). */
export function glyphCursor(name: GlyphName, hot: [number, number] = [14, 14]): string {
  const g = GLYPHS[name];
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="-1 -1 26 26">' +
    '<style>.f{fill:currentColor;stroke:none}</style>' +
    `<g fill="none" stroke="#120a05" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round" color="#120a05">${g}</g>` +
    `<g fill="none" stroke="#bffff6" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" color="#3fe8d8">${g}</g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hot[0]} ${hot[1]}, pointer`;
}

/** The vehicle cursors (selection.ts picks one with rightClickAction). */
export const VEHICLE_CURSORS: Record<'board' | 'sail' | 'fly' | 'unload', string> = {
  board: glyphCursor('board', [14, 16]),
  sail: glyphCursor('sail', [14, 14]),
  fly: glyphCursor('fly', [12, 12]),
  unload: glyphCursor('unload', [14, 14]),
};

// --- counts and the build card

/**
 * A tribe's vehicles of a kind still afloat or flying, plus those queued at its
 * Docks or Balloon Lodges: the number the sim holds to the limit (as its
 * vehicleCount, which takes the sim's World rather than the MatchState).
 */
export function vehicleCount(match: MatchState, tribe: number, kind: number): number {
  const bt = kind === KIND_CANOE ? BT_DOCK : BT_BALLOON;
  let n = 0;
  for (const e of match.entities.list) {
    if (e.dead) continue;
    if (e.kind === kind && (e as Vehicle).tribe === tribe && (e as Vehicle).state !== VEH_WRECKED) n++;
    else if (e.kind === KIND_LODGE && (e as Lodge).tribe === tribe && (e as Lodge).btype === bt && !(e as Lodge).wreck) n += (e as Lodge).queue;
  }
  return n;
}

/** What the building panel shows for a finished Dock or Balloon Lodge: the Build card, its progress and its tooltip. */
export interface VehicleCard {
  kind: number;
  label: string;
  lines: string[];
  /** Progress of the one being built, 0..100. */
  pct: number;
  tip: TipContent;
  disabled: boolean;
}

/**
 * The Build Canoe / Build Balloon card for a lodge, or null if it builds
 * none (or isn't finished). Assumes the sim builds a vehicle on the lodge's
 * training queue: `trainTimer` counts down the one being built and `queue`
 * counts those waiting (check at the merge).
 */
export function vehicleCard(match: MatchState, l: Lodge): VehicleCard | null {
  const kind = vehicleKindOf(l.btype);
  if (kind < 0 || !l.built || l.wreck) return null;
  const b = VEHICLE_BUILD[kind]!;
  const have = vehicleCount(match, l.tribe, kind);
  const wood = match.tribes[l.tribe]?.wood ?? 0;
  const lines = [`${b.name.toLowerCase()}s ${have}/${b.max} · seats ${b.seats}`];
  let pct = 0;
  if (l.trainTimer > 0) {
    lines.push(`${b.name}: ${Math.ceil(l.trainTimer / TICK_RATE)} s left${l.queue > 1 ? ` (+${l.queue - 1} waiting)` : ''}`);
    const total = Math.max(1, Math.floor(b.ticks * (match.tribes[l.tribe]?.trainPercent ?? 100) / 100));
    pct = Math.max(0, Math.min(1, 1 - l.trainTimer / total)) * 100;
  } else {
    lines.push(kind === KIND_CANOE ? 'it waits at the pier when done' : 'it rests tethered here when done');
  }
  const full = have + Math.max(0, l.queue) >= b.max;
  return {
    kind, label: `Build ${b.name} <small>${b.wood} wood · ${b.ticks / TICK_RATE} s</small>`, lines, pct,
    tip: {
      name: `Build ${b.name}`, key: 'K', cost: `${b.wood} wood · ${b.ticks / TICK_RATE} s`,
      desc: kind === KIND_CANOE
        ? `Carries up to ${b.seats} units over water. Select units and right-click it to board; select it and right-click water to sail, land (or U) to unload.`
        : `Carries up to ${b.seats} units over anything. Select units and right-click it to board; select it and right-click anywhere to fly, on it (or U) to land and unload.`,
      warn: full ? `At most ${b.max} a tribe` : wood < b.wood ? `Not enough wood (${wood})` : undefined,
    },
    disabled: full,
  };
}

// --- end screen

/**
 * Stage 11b end-screen rows: canoes and balloons built and lost, and units
 * carried. PLACEHOLDER until the sim counts them: they read the tribe stats
 * by the names below if the sim adds them, else show "–" (check at the merge).
 */
export const VEHICLE_STAT_ROWS: { label: string; value: (s: TribeStats) => string }[] = [
  { label: 'Canoes built / lost', value: (s) => `${s.canoesBuilt} / ${s.canoesLost}` },
  { label: 'Balloons built / lost', value: (s) => `${s.balloonsBuilt} / ${s.balloonsLost}` },
  { label: 'Units carried', value: (s) => String(s.carried) },
];

// --- the minimap

/** A vehicle on the minimap: a canoe as a small hull, a balloon as a round envelope over its basket. */
export function drawVehicleMark(ctx: CanvasRenderingContext2D, x: number, y: number, kind: number, fill: string, own: boolean): void {
  ctx.fillStyle = fill;
  ctx.strokeStyle = own ? '#ffe9c0' : '#dfe8ff';
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (kind === KIND_CANOE) {
    ctx.moveTo(x - 4.2, y - 1.2);
    ctx.quadraticCurveTo(x, y + 0.2, x + 4.2, y - 1.2);
    ctx.quadraticCurveTo(x + 2.6, y + 2.6, x, y + 2.4);
    ctx.quadraticCurveTo(x - 2.6, y + 2.6, x - 4.2, y - 1.2);
  } else {
    ctx.arc(x, y - 1.6, 3, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.stroke();
  if (kind === KIND_BALLOON) {
    ctx.fillRect(x - 1.2, y + 2, 2.4, 1.8);
    ctx.strokeRect(x - 1.2, y + 2, 2.4, 1.8);
  }
}

// --- the selection panel

const PANEL_CSS = `
.sel-ctx > .vp.on { display: flex; }
.sel-ctx:has(> .vp.on) > .sp { display: none; }
.vp .sp-tiles { gap: 5px; margin-top: 6px; flex-wrap: nowrap; }
.vp .sp-tiles .r { flex: 1 1 0; min-width: 0; max-width: 46px; height: 50px; }
.vp .sp-tiles .r img { height: 46px; max-width: none; }
.vp .sp-tiles .r.e { opacity: .32; cursor: default; box-shadow: inset 0 0 0 1px rgba(203,185,148,.35); background: rgba(0,0,0,.35); }
.vp .sp-tiles .r.e:hover { transform: none; }
.vp .tp-pic img { max-height: 46px; }
`;

let cssAdded = false;
function addPanelCss(): void {
  if (cssAdded || typeof document === 'undefined') return;
  cssAdded = true;
  const s = document.createElement('style');
  s.textContent = PANEL_CSS;
  document.head.appendChild(s);
}

/** What a vehicle is doing, in a few words. */
export function vehicleDoing(v: Vehicle): string {
  const canoe = v.kind === KIND_CANOE;
  switch (v.state) {
    case VEH_MOVING: return canoe ? 'sailing' : 'flying';
    case VEH_UNLOADING: return canoe ? 'heading for the shore' : 'lowering to unload';
    case VEH_WRECKED: return canoe ? 'sinking!' : 'falling!';
    case VEH_IDLE: default: return v.passengers.length === 0 ? (canoe ? 'waiting at the pier' : 'tethered') : 'waiting';
  }
}

export class VehiclePanel {
  private root: HTMLDivElement;
  private title: HTMLDivElement;
  private pic: HTMLDivElement;
  private hp: HTMLDivElement;
  private hpFill: HTMLDivElement;
  private hpText: HTMLDivElement;
  private info: HTMLDivElement;
  private tiles: HTMLDivElement;
  private unload: HTMLButtonElement;
  private sig = '';
  private vehicle: Vehicle | null = null;

  constructor(private issue: (cmd: CommandPayload) => void) {
    ensureTheme();
    addPanelCss();
    this.root = h('div', 'tp vp');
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
    this.tiles = h('div', 'sp-tiles');
    this.unload = uiButton({
      icon: 'unload', label: 'Unload all', key: 'U', cls: 'tp-btn',
      tip: () => ({ name: 'Unload', key: 'U', desc: this.vehicle?.kind === KIND_BALLOON ? 'Lower the balloon here and let everyone climb out onto free land.' : 'Sail to the nearest shore and let everyone step off.' }),
      onClick: () => this.unloadAll(),
    });
    this.root.append(head, this.info, this.tiles, this.unload);
    selectionSlots().ctx.prepend(this.root);
  }

  get visible(): boolean {
    return this.root.classList.contains('on');
  }

  /** Unload everyone (U). Returns whether a vehicle was selected. */
  unloadAll(): boolean {
    const v = this.vehicle;
    if (!v || v.state === VEH_WRECKED) return false;
    this.issue({ type: 'Unload', vehicle: v.id });
    return true;
  }

  /** Refreshes for the selected vehicle (-1: hides). Returns the id still selectable, or -1. */
  update(match: MatchState, id: number, entity: (id: number) => unknown = (i) => match.entities.byId.get(i)): number {
    const v = id >= 0 ? entity(id) as Vehicle | undefined : undefined;
    if (!v || (v.kind !== KIND_CANOE && v.kind !== KIND_BALLOON) || v.dead || v.state === VEH_WRECKED) {
      this.vehicle = null;
      this.root.classList.remove('on');
      return -1;
    }
    this.vehicle = v;
    this.root.classList.add('on');
    const b = VEHICLE_BUILD[v.kind]!;
    const title = b.name;
    if (this.title.textContent !== title) this.title.textContent = title;
    // 14a: the model's portrait (made at load, like the buildings'), not the old picture.
    const picId = v.kind === KIND_CANOE ? 'canoe' : 'balloon';
    const url = vehiclePortrait(picId);
    if (this.pic.dataset.id !== picId + (url ? '' : '-')) {
      this.pic.dataset.id = picId + (url ? '' : '-');
      this.pic.innerHTML = url ? `<img src="${url}" alt="">` : '';
    }
    const max = vehicleMaxHp(v.kind);
    const hpText = `${Math.max(0, v.hp)} / ${max}`;
    if (this.hpText.textContent !== hpText) this.hpText.textContent = hpText;
    this.hpFill.style.width = `${((100 * Math.max(0, v.hp)) / max).toFixed(1)}%`;
    this.hp.classList.toggle('low', v.hp < max * 0.35);
    const info = `${v.passengers.length}/${b.seats} aboard · ${vehicleDoing(v)}\n` +
      (v.passengers.length === 0 ? 'select units, right-click it to board' : v.kind === KIND_CANOE ? 'right-click water to sail, land to unload' : 'right-click to fly, on it to land');
    if (this.info.textContent !== info) this.info.textContent = info;
    this.unload.disabled = v.passengers.length === 0;
    const sig = `${v.id}|${v.passengers.join(',')}`;
    if (sig === this.sig) return id;
    this.sig = sig;
    const tiles: HTMLElement[] = [];
    for (let s = 0; s < b.seats; s++) {
      const pid = v.passengers[s];
      const k = pid !== undefined ? entity(pid) as Kin | undefined : undefined;
      const r = document.createElement('button');
      r.type = 'button';
      if (!k || k.kind !== KIND_KIN) {
        r.className = 'r e';
        r.innerHTML = glyph('pop');
        setTip(r, { name: 'Empty seat' });
        tiles.push(r);
        continue;
      }
      const kind = PANEL_KINDS.find((p) => p.role === k.role);
      const name = UNIT_NAMES[k.role] ?? 'Unit';
      r.className = 'r';
      r.innerHTML = `<img src="${ASSET_BASE}portraits/${kind?.portrait ?? 'kin_idle'}.png" alt="">`;
      setTip(r, { name, desc: `Click to put this ${name} off ${v.kind === KIND_CANOE ? 'at the nearest shore' : 'here'} (if there is free land).`, warn: k.state !== KIN_ABOARD ? 'Climbing in' : undefined });
      r.addEventListener('click', (e) => {
        e.stopPropagation();
        this.issue({ type: 'Unload', vehicle: v.id, units: [k.id] });
      });
      tiles.push(r);
    }
    this.tiles.replaceChildren(...tiles);
    return id;
  }
}

// --- the glue

export interface VehicleHost {
  atlas: PackedAtlas;
  anims: AnimLibrary;
  entities: EntityView;
  fx: FxEngine;
  issue: (cmd: CommandPayload) => void;
  /** A short note over the build bar ("Can't build: ..."). */
  note: (text: string) => void;
  localTribe: number;
}

export class VehicleClient {
  readonly view: VehicleView;
  readonly fx: VehicleFx;
  readonly panel: VehiclePanel;

  constructor(private host: VehicleHost) {
    this.view = new VehicleView(host.atlas, host.anims, host.entities);
    this.fx = new VehicleFx(host.fx);
    this.panel = new VehiclePanel(host.issue);
  }

  reset(): void {
    this.view.reset();
    this.fx.clear();
  }

  snapshot(match: MatchState): void {
    this.view.snapshot(match);
  }

  /** Effects, notes and alerts from the sim's vehicle events; returns an alert to raise (text, where), or null. */
  onEvent(ev: SimEvent, match: MatchState, view: PlanetView): { text: string; at: THREE.Vector3 } | null {
    const at = (node: number): THREE.Vector3 | null => {
      if (node < 0 || node >= match.graph.g0.length) return null;
      const n = match.planet.n, g = match.graph.g0[node]!;
      const face = Math.floor(g / (n * n)), rem = g - face * n * n, j = Math.floor(rem / n);
      const d = view.dirOf({ face, i: rem - j * n, j }).clone();
      return this.host.entities.groundPos(view, d, new THREE.Vector3(), 0);
    };
    this.fx.onEvent(ev, at, (u) => u >= 0 && isWater(match, u));
    const local = this.host.localTribe;
    switch (ev.type) {
      case 'vehicleWrecked': {
        if (ev.tribe !== local) return null;
        const v = this.view.entity(match, ev.vehicle) as Vehicle | undefined;
        const p = v ? this.view.worldPos(match, view, v) : at(ev.node);
        return p ? { text: ev.kind === KIND_BALLOON ? 'Our balloon is falling!' : 'Our canoe is sinking!', at: p } : null;
      }
      case 'nowhereToLand': {
        if (ev.tribe !== local) return null;
        const v = this.view.entity(match, ev.vehicle) as Vehicle | undefined;
        const p = v ? this.view.worldPos(match, view, v) : at(ev.node);
        return p ? { text: 'Nowhere to land', at: p } : null;
      }
      case 'vehicleFailed': {
        if (ev.tribe !== local) return null;
        const b = VEHICLE_BUILD[ev.kind];
        if (!b) return null;
        // Refused orders: at the limit (queued ones count) or a full queue; a finished one with nowhere to launch.
        // (Short of wood is no failure: the queue waits for it.)
        const have = vehicleCount(match, ev.tribe, ev.kind);
        const lodge = this.view.entity(match, ev.lodge) as Lodge | undefined;
        this.host.note(have >= b.max ? `Can't build: at most ${b.max} ${b.name.toLowerCase()}s`
          : lodge && lodge.queue >= TRAIN_QUEUE_MAX ? `Can't build: the ${lodge.btype === BT_DOCK ? 'Dock' : 'Balloon Lodge'}'s queue is full`
          : `No room to launch the ${b.name.toLowerCase()}`);
        return null;
      }
      case 'vehicleBuilt':
        if (ev.tribe === local) this.host.note(ev.kind === KIND_BALLOON ? 'A balloon is ready' : 'A canoe is ready at the pier');
        return null;
      default:
        return null;
    }
  }

  /** Draws the vehicles (after EntityView.update). */
  draw(match: MatchState, view: PlanetView, camera: THREE.PerspectiveCamera, alpha: number, time: number, w: number, h: number,
    selected: number, hover: number): void {
    this.view.draw(match, view, camera, alpha, time, w, h, { selected, hover });
  }

  /** Effects for the frame (after the effects engine has begun it). */
  updateFx(dt: number, time: number): void {
    this.fx.update(dt, this.view.drawn, time);
  }

  /** U: unload the selected vehicle. Returns whether one was selected (else U is a spell key). */
  unloadKey(): boolean {
    return this.panel.unloadAll();
  }

  /** The building panel's Build card was pressed (or K): queue a vehicle. */
  build(l: Lodge): void {
    this.host.issue({ type: 'BuildVehicle', building: l.id });
  }
}
