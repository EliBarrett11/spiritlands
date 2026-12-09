// Building: the build tool (ghost lodge and footprint under the cursor),
// the "Can't build here" note, and labels over lodges (progress bars,
// occupant counts and the hover tooltip).
//
// The ghost's colour uses the same placement check as the sim, but the sim
// checks again when the PlaceBuilding command is applied.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import type { CommandPayload } from '../sim/commands';
import { type Lodge, KIND_LODGE } from '../sim/entities';
import {
  BREED_MIN, BREED_TICKS, BUILD_WORK, LODGE_COST, LODGE_HAUL, LODGE_HALF, LODGE_LEVEL, LODGE_TYPE, POPULATION_CAP,
  SPOT_BLOCKED, SPOT_DOOR, SPOT_EDGE, SPOT_OK, SPOT_SEALS, SPOT_STEEP, SPOT_WATER, capacityOf, checkLodgeSpot, defaultFacing, housingOf, populationOf,
} from '../sim/lodges';
import { TICK_RATE } from '../sim/state';
import { HEIGHT_SCALE, PLANET_RADIUS, type GridLocation, type PlanetView } from './planetMesh';
import { positionDir, type ScreenSprite } from './entityView';

const REASONS: Record<number, string> = {
  [SPOT_EDGE]: "Can't build here",
  [SPOT_WATER]: "Can't build here: water",
  [SPOT_STEEP]: "Can't build here: too steep",
  [SPOT_BLOCKED]: "Can't build here: something is in the way",
  [SPOT_DOOR]: "Can't build here: it would block a door or the prayer ring",
  [SPOT_SEALS]: "Can't build here: it would wall off the land behind it",
};

export class BuildTool {
  /** The building being placed, or null when the tool is off. */
  building: string | null = null;
  /** Grid point under the cursor (the footprint's centre). */
  hover: GridLocation | null = null;
  /** Whether the spot under the cursor is valid (client-side check). */
  ok = false;
  /** Placement check result for the hovered spot. */
  reason = SPOT_OK;
  /** Quarter turns (R) added to the default facing, which points the door at the Spirit Circle. */
  turns = 0;
  /** performance.now() when the tool last closed (to swallow the closing right-click). */
  closedAt = -Infinity;
  readonly footprint: THREE.Mesh;
  private fpPos: Float32Array;
  private fpMat: THREE.MeshBasicMaterial;
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private pointerInside = false;
  private checkedKey = '';
  private listeners: (() => void)[] = [];
  private note: HTMLDivElement;
  private noteTimer = 0;
  private mouse = { x: 0, y: 0 };

  constructor(
    private dom: HTMLElement,
    private camera: THREE.PerspectiveCamera,
    private host: () => { match: MatchState; view: PlanetView },
    private issue: (cmd: CommandPayload) => void,
    private spaceHeld: () => boolean,
  ) {
    // The 3 x 3 cell footprint the lodge stands on (its pad): 4 x 4 points
    // half a step either side of the grid points, 18 triangles, following the ground.
    this.fpPos = new Float32Array(16 * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.fpPos, 3).setUsage(THREE.DynamicDrawUsage));
    const index: number[] = [];
    for (let j = 0; j < 3; j++) {
      for (let i = 0; i < 3; i++) {
        const a = j * 4 + i, b = a + 1, c = a + 4, d = a + 5;
        index.push(a, b, d, a, d, c);
      }
    }
    geo.setIndex(index);
    this.fpMat = new THREE.MeshBasicMaterial({
      color: 0x50ff70, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    this.footprint = new THREE.Mesh(geo, this.fpMat);
    this.footprint.frustumCulled = false;
    this.footprint.renderOrder = 4;
    this.footprint.visible = false;

    this.note = document.createElement('div');
    Object.assign(this.note.style, {
      position: 'fixed', padding: '3px 8px', background: 'rgba(40, 6, 4, 0.8)', color: '#ffb4a8',
      border: '1px solid rgba(255, 120, 100, 0.5)', borderRadius: '5px', pointerEvents: 'none', zIndex: '12',
      font: 'bold 12px/1.3 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', display: 'none',
      transform: 'translate(-50%, -150%)', whiteSpace: 'nowrap',
    } satisfies Partial<CSSStyleDeclaration>);
    document.body.appendChild(this.note);

    dom.addEventListener('pointermove', (e) => this.setPointer(e));
    dom.addEventListener('pointerleave', () => { this.pointerInside = false; });
    dom.addEventListener('pointerdown', (e) => {
      if (!this.building || this.spaceHeld()) return;
      this.setPointer(e);
      if (e.button === 0) this.place(e.shiftKey);
    });
    window.addEventListener('pointerup', (e) => {
      // Right-click (without dragging much) leaves the tool.
      if (e.button === 2 && this.building) this.set(null);
    });
  }

  get active(): boolean {
    return this.building !== null;
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  set(building: string | null): void {
    if (this.building && !building) this.closedAt = performance.now();
    this.building = building;
    this.checkedKey = '';
    this.dom.style.cursor = building ? 'crosshair' : '';
    for (const fn of this.listeners) fn();
  }

  toggle(): void {
    this.set(this.building ? null : LODGE_TYPE);
  }

  private setPointer(e: PointerEvent): void {
    const rect = this.dom.getBoundingClientRect();
    this.ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.mouse = { x: e.clientX, y: e.clientY };
    this.pointerInside = true;
  }

  /** Shows a short note by the cursor (or at a screen point). */
  showNote(text: string, x = this.mouse.x, y = this.mouse.y): void {
    this.note.textContent = text;
    this.note.style.left = `${x}px`;
    this.note.style.top = `${y}px`;
    this.note.style.display = 'block';
    this.noteTimer = 1.6;
  }

  private place(keep: boolean): void {
    const { match } = this.host();
    if (!this.hover) return;
    this.check(match, true);
    if (!this.ok) {
      this.showNote(REASONS[this.reason] ?? "Can't build here");
      return;
    }
    const tribe = match.tribes[0];
    if (tribe && tribe.wood < LODGE_COST && !keep) {
      // Builders will chop trees for it; just say so.
      this.showNote('Not enough wood: builders will chop trees');
    }
    this.issue({
      type: 'PlaceBuilding', building: this.building!, face: this.hover.face, i: this.hover.i, j: this.hover.j,
      facing: this.facing(match),
    });
    this.checkedKey = '';
    if (!keep) this.set(null);
  }

  private check(match: MatchState, force = false): void {
    if (!this.hover) return;
    const facing = this.facing(match);
    const key = `${this.hover.face},${this.hover.i},${this.hover.j},${facing},${match.tick}`;
    if (!force && key === this.checkedKey) return;
    this.checkedKey = key;
    const before = this.reason;
    this.reason = checkLodgeSpot(match, this.hover.face, this.hover.i, this.hover.j, facing);
    this.ok = this.reason === SPOT_OK;
    // The red ghost says why (stage 5d), as the reason changes.
    if (!this.ok && this.reason !== before && !force) this.showNote(REASONS[this.reason] ?? "Can't build here");
  }

  /** Raycasts the cursor, checks the spot and updates the footprint. Once per frame. */
  update(dt: number): void {
    if (this.noteTimer > 0) {
      this.noteTimer -= dt;
      if (this.noteTimer <= 0) this.note.style.display = 'none';
    }
    const { match, view } = this.host();
    this.hover = null;
    if (this.building && this.pointerInside) {
      this.raycaster.setFromCamera(this.ndc, this.camera);
      const hits = this.raycaster.intersectObjects(view.patchMeshes, false);
      let point: THREE.Vector3 | null = hits[0]?.point ?? null;
      if (!point) point = this.raycaster.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), PLANET_RADIUS), new THREE.Vector3());
      if (point) {
        const loc = view.locate(point.clone().normalize());
        const n = match.planet.n;
        // Keep the whole footprint on one face.
        this.hover = {
          face: loc.face,
          i: Math.min(n - 1 - LODGE_HALF, Math.max(LODGE_HALF, loc.i)),
          j: Math.min(n - 1 - LODGE_HALF, Math.max(LODGE_HALF, loc.j)),
        };
      }
    }
    if (!this.hover) {
      this.footprint.visible = false;
      return;
    }
    this.check(match);
    this.fpMat.color.setHex(this.ok ? 0x50ff70 : 0xff4a3a);
    const d = new THREE.Vector3();
    let k = 0;
    const n = match.planet.n;
    for (let dj = 0; dj < 4; dj++) {
      for (let di = 0; di < 4; di++) {
        const x = Math.min(n - 1, Math.max(0, this.hover.i + (di - 1.5) * LODGE_HALF));
        const y = Math.min(n - 1, Math.max(0, this.hover.j + (dj - 1.5) * LODGE_HALF));
        positionDir(n, this.hover.face, Math.round(x * 65536), Math.round(y * 65536), d);
        const r = PLANET_RADIUS + Math.max(0, view.heightAt(d)) * HEIGHT_SCALE + 0.08;
        this.fpPos[k++] = d.x * r;
        this.fpPos[k++] = d.y * r;
        this.fpPos[k++] = d.z * r;
      }
    }
    this.footprint.geometry.getAttribute('position').needsUpdate = true;
    this.footprint.geometry.computeBoundingSphere();
    this.footprint.visible = true;
  }

  /** The ghost to draw this frame, if any. */
  ghost(): { dir: THREE.Vector3; ok: boolean; face: number; facing: number } | null {
    if (!this.hover) return null;
    const { match, view } = this.host();
    return { dir: view.dirOf(this.hover), ok: this.ok, face: this.hover.face, facing: this.facing(match) };
  }

  /** The facing for the hovered spot: door toward the Spirit Circle, plus the R turns. */
  facing(match: MatchState): number {
    const tribe = match.tribes[0];
    if (!this.hover || !tribe) return this.turns & 3;
    return (defaultFacing(match, tribe, this.hover.face, this.hover.i, this.hover.j) + this.turns) & 3;
  }

  /** R: turns the ghost a quarter turn (counter-clockwise seen from above). */
  rotate(): void {
    this.turns = (this.turns + 1) & 3;
  }
}

/** DOM labels over lodges: a progress bar over sites, a head count over lodges, and the hover tooltip. */
export class LodgeLabels {
  private labels = new Map<number, HTMLDivElement>();
  private tip: HTMLDivElement;
  private root: HTMLDivElement;

  constructor(parent: HTMLElement) {
    const style = document.createElement('style');
    style.textContent = `
      .ll { position: fixed; transform: translate(-50%, -100%); pointer-events: none; z-index: 8;
        font: bold 11px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #ffe8c4;
        text-shadow: 0 1px 0 #000, 0 0 3px #000; white-space: nowrap; text-align: center; }
      .ll .bar { width: 40px; height: 5px; background: rgba(0,0,0,0.6); border: 1px solid rgba(255,220,160,0.6); border-radius: 2px; margin: 0 auto; }
      .ll .bar i { display: block; height: 100%; background: #ffc860; }
      .ll .bar.level i { background: #b89464; }
      .ll .bar.haul i { background: #d88a3c; }
      .ll .n { display: inline-block; padding: 1px 5px; background: rgba(20,12,6,0.72); border: 1px solid rgba(255,190,110,0.5); border-radius: 8px; }
      .ll .s { font-size: 9px; opacity: .8; margin-bottom: 2px; }
      .lt { position: fixed; pointer-events: none; z-index: 12; padding: 6px 9px; white-space: pre;
        background: rgba(20, 12, 6, 0.86); border: 1px solid rgba(255, 190, 110, 0.5); border-radius: 6px;
        font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #ffe2b0; display: none; }
    `;
    document.head.appendChild(style);
    this.root = document.createElement('div');
    parent.appendChild(this.root);
    this.tip = document.createElement('div');
    this.tip.className = 'lt';
    parent.appendChild(this.tip);
  }

  clear(): void {
    for (const el of this.labels.values()) el.remove();
    this.labels.clear();
    this.tip.style.display = 'none';
  }

  /** Lodge under a screen point (front-most), or -1. */
  static pick(screen: readonly ScreenSprite[], x: number, y: number): number {
    let best: ScreenSprite | null = null;
    for (const s of screen) {
      if (s.kind !== KIND_LODGE) continue;
      if (Math.abs(x - s.x) > s.halfW * 0.8 || y < s.top || y > s.y + 4) continue;
      if (!best || s.depth < best.depth) best = s;
    }
    return best ? best.id : -1;
  }

  update(match: MatchState, screen: readonly ScreenSprite[], hoverId: number, mouse: { x: number; y: number }): void {
    const seen = new Set<number>();
    for (const s of screen) {
      if (s.kind !== KIND_LODGE) continue;
      const l = match.entities.byId.get(s.id);
      if (!l || l.kind !== KIND_LODGE || l.wreck) continue;
      seen.add(l.id);
      let el = this.labels.get(l.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'll';
        this.root.appendChild(el);
        this.labels.set(l.id, el);
      }
      const html = labelHtml(l);
      if (el.dataset.h !== html) {
        el.innerHTML = html;
        el.dataset.h = html;
      }
      el.style.left = `${s.x.toFixed(1)}px`;
      el.style.top = `${(s.top - 4).toFixed(1)}px`;
      el.style.display = html ? 'block' : 'none';
    }
    for (const [id, el] of this.labels) {
      if (!seen.has(id)) {
        el.remove();
        this.labels.delete(id);
      }
    }
    const hl = hoverId >= 0 ? match.entities.byId.get(hoverId) : undefined;
    if (hl && hl.kind === KIND_LODGE && !hl.wreck) {
      this.tip.textContent = tooltip(match, hl);
      this.tip.style.left = `${mouse.x + 16}px`;
      this.tip.style.top = `${mouse.y + 12}px`;
      this.tip.style.display = 'block';
    } else {
      this.tip.style.display = 'none';
    }
  }
}

function labelHtml(l: Lodge): string {
  if (!l.built) {
    const cls = l.phase === LODGE_LEVEL ? 'level' : l.phase === LODGE_HAUL ? 'haul' : '';
    const pct = l.phase === LODGE_LEVEL ? 0 : l.phase === LODGE_HAUL ? (l.delivered / LODGE_COST) * 100 : (l.progress / BUILD_WORK) * 100;
    const what = l.phase === LODGE_LEVEL ? 'levelling' : l.phase === LODGE_HAUL ? `wood ${l.delivered}/${LODGE_COST}` : 'building';
    return `<div class="s">${what}</div><div class="bar ${cls}"><i style="width:${pct.toFixed(0)}%"></i></div>`;
  }
  return l.occupants > 0 ? `<span class="n">${l.occupants}</span>` : '';
}

function seconds(ticks: number): string {
  return `${Math.ceil(ticks / TICK_RATE)} s`;
}

function tooltip(match: MatchState, l: Lodge): string {
  if (!l.built) {
    const phase = l.phase === LODGE_LEVEL ? 'levelling the ground' : l.phase === LODGE_HAUL ? 'waiting for wood' : 'building';
    return `Lodge (under construction)\n${phase}\nwood ${l.delivered}/${LODGE_COST}  work ${Math.floor((l.progress / BUILD_WORK) * 100)}%`;
  }
  const cap = capacityOf(l);
  let birth: string;
  const pop = populationOf(match, l.tribe);
  if (l.occupants < BREED_MIN) birth = `needs ${BREED_MIN} inside`;
  else if (pop >= POPULATION_CAP) birth = 'population cap reached';
  else if (pop >= housingOf(match, l.tribe)) birth = 'no room in the village';
  else birth = seconds(BREED_TICKS - l.breedTimer);
  return `Lodge\ninside ${l.occupants}/${cap}\nnext birth ${birth}`;
}
