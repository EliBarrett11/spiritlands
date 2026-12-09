// Selecting Kin and giving orders (client side only).
//
// With no sculpt tool: left-click a Kin to select it (or one of our
// buildings, to train from it: stage 5e), drag a box to select
// several, Shift adds to the selection, and double-clicking a Kin selects
// every Kin on screen. Right-click the ground to move there, or a tree to
// chop it. A right-click is told apart from a right-drag (which turns the
// view) by how far the pointer moved. Orders become sim commands stamped
// INPUT_DELAY ticks ahead, like every other input.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import type { CommandPayload, PlayerId } from '../sim/commands';
import { KIND_KIN, KIND_LODGE, KIND_TREE } from '../sim/entities';
import { PLANET_RADIUS, HEIGHT_SCALE, type PlanetView } from './planetMesh';
import { type EntityView, type ScreenSprite, positionDir } from './entityView';
import { DECAL_MARKER } from './spriteBatch';

/** Pointer travel (px) below which a press counts as a click, not a drag. */
const CLICK_SLOP = 6;
const DOUBLE_CLICK_MS = 350;
const MARKER_LIFE = 0.8;

export interface SelectionHost {
  match: MatchState;
  view: PlanetView;
  entities: EntityView;
}

export class SelectionControl {
  readonly selected = new Set<number>();
  /** A building of ours that is selected (its id), or -1. Selecting units clears it, and back. */
  selectedLodge = -1;
  hoverId = -1;
  targetTree = -1;
  showPaths = false;
  readonly pathLines: THREE.LineSegments;
  private pathPos = new Float32Array(3 * 4096);
  private markers: { pos: THREE.Vector3; age: number }[] = [];
  private box: HTMLDivElement;
  private pointer = new THREE.Vector2(-1, -1);
  private pointerInside = false;
  private left: { x: number; y: number; boxing: boolean } | null = null;
  private right: { x: number; y: number; moved: number } | null = null;
  private lastClick = { time: 0, id: -1 };
  private raycaster = new THREE.Raycaster();

  constructor(
    private dom: HTMLElement,
    private camera: THREE.PerspectiveCamera,
    private host: () => SelectionHost,
    private player: PlayerId,
    /** True when selection owns the mouse (no sculpt tool, Space not held). */
    private active: () => boolean,
    private issue: (cmd: CommandPayload) => void,
  ) {
    this.box = document.createElement('div');
    Object.assign(this.box.style, {
      position: 'fixed', border: '1px solid rgba(140, 255, 200, 0.9)', background: 'rgba(120, 255, 190, 0.12)',
      pointerEvents: 'none', display: 'none', zIndex: '9',
    } satisfies Partial<CSSStyleDeclaration>);
    document.body.appendChild(this.box);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pathPos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setDrawRange(0, 0);
    this.pathLines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
      color: 0x9dffd0, transparent: true, opacity: 0.85, depthTest: false,
    }));
    this.pathLines.frustumCulled = false;
    this.pathLines.renderOrder = 15;

    dom.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    dom.addEventListener('pointerleave', () => { this.pointerInside = false; });
  }

  private localXY(e: PointerEvent): [number, number] {
    const r = this.dom.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private onDown = (e: PointerEvent) => {
    const [x, y] = this.localXY(e);
    if (e.button === 0 && this.active()) this.left = { x, y, boxing: false };
    if (e.button === 2) this.right = { x, y, moved: 0 };
  };

  private onMove = (e: PointerEvent) => {
    const [x, y] = this.localXY(e);
    this.pointer.set(x, y);
    this.pointerInside = e.target === this.dom;
    if (this.left) {
      if (!this.left.boxing && Math.hypot(x - this.left.x, y - this.left.y) > CLICK_SLOP) this.left.boxing = true;
      if (this.left.boxing) {
        const r = this.dom.getBoundingClientRect();
        Object.assign(this.box.style, {
          display: 'block',
          left: `${r.left + Math.min(x, this.left.x)}px`,
          top: `${r.top + Math.min(y, this.left.y)}px`,
          width: `${Math.abs(x - this.left.x)}px`,
          height: `${Math.abs(y - this.left.y)}px`,
        });
      }
    }
    if (this.right) this.right.moved = Math.max(this.right.moved, Math.hypot(x - this.right.x, y - this.right.y));
  };

  private onUp = (e: PointerEvent) => {
    const [x, y] = this.localXY(e);
    if (e.button === 0 && this.left) {
      const start = this.left;
      this.left = null;
      this.box.style.display = 'none';
      if (start.boxing) this.boxSelect(start.x, start.y, x, y, e.shiftKey);
      else this.click(x, y, e.shiftKey, e.timeStamp);
    }
    if (e.button === 2 && this.right) {
      const moved = this.right.moved;
      this.right = null;
      if (moved <= CLICK_SLOP && this.active()) this.order(x, y);
    }
  };

  private isOwn(match: MatchState, id: number): boolean {
    const e = match.entities.byId.get(id);
    return !!e && e.kind === KIND_KIN && match.tribes[e.tribe]?.player === this.player;
  }

  /** The front-most sprite of `kind` under a screen point. */
  pick(x: number, y: number, kind: number): ScreenSprite | null {
    let best: ScreenSprite | null = null;
    for (const s of this.host().entities.screen) {
      if (s.kind !== kind) continue;
      if (Math.abs(x - s.x) > s.halfW + 3 || y < s.top - 3 || y > s.y + 4) continue;
      if (!best || s.depth < best.depth) best = s;
    }
    return best;
  }

  private click(x: number, y: number, shift: boolean, time: number): void {
    const { match } = this.host();
    const hit = this.pick(x, y, KIND_KIN);
    const own = hit && this.isOwn(match, hit.id) ? hit.id : -1;
    const double = own >= 0 && time - this.lastClick.time < DOUBLE_CLICK_MS && this.lastClick.id === own;
    this.lastClick = { time, id: own };
    if (double) {
      // Every one of our Kin on screen.
      const w = this.dom.clientWidth, h = this.dom.clientHeight;
      if (!shift) this.selected.clear();
      for (const s of this.host().entities.screen) {
        if (s.kind === KIND_KIN && s.x >= 0 && s.y >= 0 && s.x <= w && s.y <= h && this.isOwn(match, s.id)) {
          this.selected.add(s.id);
        }
      }
      return;
    }
    if (own < 0) {
      if (!shift) this.selected.clear();
      // A building of ours under the cursor (its picking box is the lower part of the picture).
      let lodge: ScreenSprite | null = null;
      for (const s of this.host().entities.screen) {
        if (s.kind !== KIND_LODGE) continue;
        if (Math.abs(x - s.x) > s.halfW * 0.8 || y < s.top || y > s.y + 4) continue;
        if (!lodge || s.depth < lodge.depth) lodge = s;
      }
      const l = lodge ? match.entities.byId.get(lodge.id) : undefined;
      this.selectedLodge = l && l.kind === KIND_LODGE && match.tribes[l.tribe]?.player === this.player ? l.id : -1;
      if (this.selectedLodge >= 0) this.selected.clear();
      return;
    }
    this.selectedLodge = -1;
    if (shift) {
      if (this.selected.has(own)) this.selected.delete(own);
      else this.selected.add(own);
    } else {
      this.selected.clear();
      this.selected.add(own);
    }
  }

  private boxSelect(x0: number, y0: number, x1: number, y1: number, shift: boolean): void {
    const { match } = this.host();
    const lx = Math.min(x0, x1), hx = Math.max(x0, x1), ly = Math.min(y0, y1), hy = Math.max(y0, y1);
    if (!shift) this.selected.clear();
    this.selectedLodge = -1;
    for (const s of this.host().entities.screen) {
      if (s.kind !== KIND_KIN || !this.isOwn(match, s.id)) continue;
      const cy = (s.y + s.top) / 2;
      if (s.x >= lx && s.x <= hx && cy >= ly && cy <= hy) this.selected.add(s.id);
    }
  }

  /** The grid point on the ground under a screen point, and the world point. */
  groundAt(x: number, y: number): { face: number; i: number; j: number; point: THREE.Vector3 } | null {
    const { view } = this.host();
    const w = this.dom.clientWidth, h = this.dom.clientHeight;
    this.raycaster.setFromCamera(new THREE.Vector2((x / w) * 2 - 1, -(y / h) * 2 + 1), this.camera);
    const hits = this.raycaster.intersectObjects(view.patchMeshes, false);
    let point: THREE.Vector3 | null = hits[0]?.point ?? null;
    if (!point) point = this.raycaster.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), PLANET_RADIUS), new THREE.Vector3());
    if (!point) return null;
    const loc = view.locate(point.clone().normalize());
    return { face: loc.face, i: loc.i, j: loc.j, point };
  }

  private units(): number[] {
    const { match } = this.host();
    return [...this.selected].filter((id) => this.isOwn(match, id)).sort((a, b) => a - b);
  }

  private order(x: number, y: number): void {
    const units = this.units();
    if (units.length === 0) return;
    const { match, view, entities } = this.host();
    const tree = this.pick(x, y, KIND_TREE);
    if (tree) {
      this.issue({ type: 'GatherTree', units, tree: tree.id });
      const e = match.entities.byId.get(tree.id);
      if (e) this.markers.push({ pos: entities.worldPos(match, view, e, 1), age: 0 });
      return;
    }
    const g = this.groundAt(x, y);
    if (!g) return;
    this.issue({ type: 'MoveUnits', units, face: g.face, i: g.i, j: g.j });
    const d = g.point.clone().normalize();
    this.markers.push({ pos: d.multiplyScalar(PLANET_RADIUS + Math.max(0, view.heightAt(d)) * HEIGHT_SCALE), age: 0 });
  }

  /** Hover state, markers and path lines. Call after EntityView.update and before finish. */
  update(dt: number, alpha: number): void {
    const { match, view, entities } = this.host();
    for (const id of this.selected) if (!match.entities.byId.has(id)) this.selected.delete(id);

    this.hoverId = -1;
    this.targetTree = -1;
    if (this.active() && this.pointerInside && !this.left?.boxing) {
      const kin = this.pick(this.pointer.x, this.pointer.y, KIND_KIN);
      if (kin && this.isOwn(match, kin.id)) this.hoverId = kin.id;
      else if (this.selected.size > 0) {
        const tree = this.pick(this.pointer.x, this.pointer.y, KIND_TREE);
        if (tree) this.targetTree = tree.id;
      }
    }
    this.dom.style.cursor = this.active() ? (this.targetTree >= 0 ? 'pointer' : '') : this.dom.style.cursor;

    for (const m of this.markers) m.age += dt;
    this.markers = this.markers.filter((m) => m.age < MARKER_LIFE);
    for (const m of this.markers) {
      const t = m.age / MARKER_LIFE;
      entities.decals.add(m.pos, entities.cell * (0.7 - 0.35 * t), DECAL_MARKER, 1 - t * t);
    }

    this.updatePaths(match, view, entities, alpha);
  }

  private updatePaths(match: MatchState, view: PlanetView, entities: EntityView, alpha: number): void {
    const geo = this.pathLines.geometry;
    if (!this.showPaths || this.selected.size === 0) {
      geo.setDrawRange(0, 0);
      return;
    }
    const n = match.planet.n;
    const pos = this.pathPos;
    const max = pos.length / 3;
    let k = 0;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
    const lift = (dir: THREE.Vector3, out: THREE.Vector3) =>
      out.copy(dir).multiplyScalar(PLANET_RADIUS + Math.max(0, view.heightAt(dir)) * HEIGHT_SCALE + 0.15);
    for (const id of this.selected) {
      const e = match.entities.byId.get(id);
      if (!e || e.kind !== KIND_KIN) continue;
      entities.dirOf(match, e, alpha, d);
      lift(d, a);
      for (let p = e.pathIdx; p < e.path.length && k + 2 <= max; p++) {
        const g = match.graph.g0[e.path[p]!]!;
        const face = Math.floor(g / (n * n));
        const rem = g - face * n * n;
        const j = Math.floor(rem / n);
        positionDir(n, face, (rem - j * n) * 65536, j * 65536, d);
        lift(d, b);
        pos.set([a.x, a.y, a.z], k * 3);
        pos.set([b.x, b.y, b.z], (k + 1) * 3);
        k += 2;
        a.copy(b);
      }
    }
    geo.getAttribute('position').needsUpdate = true;
    geo.setDrawRange(0, k);
  }
}
