// Selecting Kin and giving orders (client side only).
//
// With no sculpt tool: left-click a Kin to select it (or one of our
// buildings, to train from it: stage 5e), drag a box to select
// several, Shift adds to the selection, and double-clicking a Kin selects
// every Kin on screen. Right-click the ground to move there, or a tree to
// chop it. Stage 6: right-click an enemy unit or building to attack it with
// the selected Spearbearers; press A, then right-click the ground, to
// attack-move there. A right-click is told apart from a right-drag (which turns the
// view) by how far the pointer moved. Orders become sim commands stamped
// INPUT_DELAY ticks ahead, like every other input.
//
// Stage 8: every fighting kind attacks (not only Spearbearers); Shift with a
// right-click queues the order after the ones already given, and the queued
// waypoints of the selected units show on the ground; double-clicking a unit
// selects every unit of that kind on screen; right-clicking one of our
// Lookout Towers sends a selected Spearbearer or Emberthrower up it.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import type { CommandPayload, PlayerId } from '../sim/commands';
import { KIND_CIRCLE, KIND_KIN, KIND_LODGE, KIND_TREE, ROLE_EMBER, ROLE_KIN, ROLE_SPEAR, ROLE_WANDERER, ORDER_ATTACK, ORDER_MOVE } from '../sim/entities';
import { isWarrior } from '../sim/combat';
import { BT_CAMPFIRE, BT_TOWER, BUILDING_TYPES } from '../sim/buildings';
import { PATROL_MAX, PATROL_MIN } from '../sim/orders';
import { KIN_MOVING } from '../sim/kin';
import { canPray, isActive } from '../sim/spirit';
import { canDance } from '../sim/campfire';
import { PLANET_RADIUS, HEIGHT_SCALE, type PlanetView } from './planetMesh';
import { type EntityView, type ScreenSprite, positionDir } from './entityView';
import { DECAL_ENEMY, DECAL_MARKER } from './spriteBatch';
// Stage 11b: canoes and balloons (board, sail, fly, unload; vehicleLook.ts has the rules).
import { KIND_BALLOON, KIND_CANOE, VEH_WRECKED, type Vehicle } from '../sim/entities';
import { type VehicleAction, cursorOf, isVehicleKind, rightClickAction } from './vehicleLook';
import { VEHICLE_CURSORS, groundKind, nodeAt } from './vehicleUi';

/** The sword cursor over an enemy (stage 6). */
const SWORD_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">' +
  '<g stroke="#1a0505" stroke-width="1.4" stroke-linejoin="round">' +
  '<path d="M3 3 L17 15 L15 17 L3 3 Z" fill="#f2e6d0"/>' +
  '<path d="M13 19 L19 13 L21 15 L15 21 Z" fill="#d83a22"/>' +
  '<path d="M18 18 L24 24 L22 26 L16 20 Z" fill="#7a4a22"/></g></svg>',
)}") 3 3, crosshair`;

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
  /** An enemy unit or building under the cursor, or -1 (stage 6). */
  hoverEnemy = -1;
  /** A pressed: the next right-click on the ground is an attack-move. */
  attackMode = false;
  /** Stage 11b: our selected canoe or balloon (its id), or -1, and the vehicle under the cursor. */
  selectedVehicle = -1;
  hoverVehicle = -1;
  /** Stage 11b: a short note for the player (game.ts sets it). */
  note: (text: string) => void = () => {};
  /** Stage 10: picking patrol points (null: not), and the ones picked so far. */
  patrolPoints: { face: number; i: number; j: number; pos: THREE.Vector3 }[] | null = null;
  showPaths = false;
  readonly pathLines: THREE.LineSegments;
  private pathPos = new Float32Array(3 * 4096);
  private markers: { pos: THREE.Vector3; age: number; kind: number }[] = [];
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
      else if (this.patrolPoints) this.addPatrolPoint(x, y);
      else this.click(x, y, e.shiftKey, e.timeStamp);
    }
    if (e.button === 2 && this.right) {
      const moved = this.right.moved;
      this.right = null;
      if (moved <= CLICK_SLOP && this.active()) {
        if (this.patrolPoints) this.addPatrolPoint(x, y);
        else this.order(x, y, e.shiftKey);
      }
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
      // Stage 8: every one of our units of that kind on screen.
      const role = (match.entities.byId.get(own) as { role?: number } | undefined)?.role ?? -1;
      this.selectKindOnScreen(role, shift);
      return;
    }
    // Stage 11b: one of our canoes or balloons (a balloon is picked in the air, where it is drawn).
    const veh = own < 0 ? this.vehicleAt(x, y, true) : -1;
    if (veh >= 0) {
      this.selected.clear();
      this.selectedLodge = -1;
      this.selectedVehicle = veh;
      return;
    }
    this.selectedVehicle = -1;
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

  /** Every unit of ours of `role` on screen (Shift: added to the selection). */
  selectKindOnScreen(role: number, add = false): void {
    const { match } = this.host();
    const w = this.dom.clientWidth, h = this.dom.clientHeight;
    if (!add) this.selected.clear();
    this.selectedLodge = -1;
    for (const s of this.host().entities.screen) {
      if (s.kind !== KIND_KIN || s.x < 0 || s.y < 0 || s.x > w || s.y > h || !this.isOwn(match, s.id)) continue;
      const e = match.entities.byId.get(s.id);
      if (e && e.kind === KIND_KIN && e.role === role) this.selected.add(s.id);
    }
  }

  /** Keeps only the selected units of `role` (the selection panel). */
  keepKind(role: number): void {
    const { match } = this.host();
    for (const id of [...this.selected]) {
      const e = match.entities.byId.get(id);
      if (!e || e.kind !== KIND_KIN || e.role !== role) this.selected.delete(id);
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

  private order(x: number, y: number, queued = false): void {
    const units = this.units();
    if (this.vehicleOrder(x, y, units)) return; // stage 11b
    if (units.length === 0) return;
    const { match, view, entities } = this.host();
    const spears = this.spears();
    const q = queued ? { queued: true } : {};
    // An enemy under the cursor: the fighters attack it, everyone else walks there.
    const enemy = this.enemyAt(x, y);
    if (enemy >= 0) {
      this.attackMode = false;
      const e = match.entities.byId.get(enemy);
      if (spears.length > 0) this.issue({ type: 'Attack', units: spears, target: enemy, ...q });
      const rest = units.filter((id) => !spears.includes(id));
      const g = this.groundAt(x, y);
      if (rest.length > 0 && g) this.issue({ type: 'MoveUnits', units: rest, face: g.face, i: g.i, j: g.j, ...q });
      if (e) this.markers.push({ pos: entities.worldPos(match, view, e, 1), age: 0, kind: DECAL_ENEMY });
      return;
    }
    // One of our towers: a Spearbearer or Emberthrower goes up (an Emberthrower first).
    const tower = this.ownTowerAt(x, y);
    if (tower >= 0) {
      const up = units.map((id) => match.entities.byId.get(id)).filter((e) => e && e.kind === KIND_KIN
        && (e.role === ROLE_EMBER || e.role === ROLE_SPEAR)) as { id: number; role: number }[];
      const who = up.find((e) => e.role === ROLE_EMBER) ?? up[0];
      if (who) {
        this.issue({ type: 'EnterTower', units: [who.id], tower });
        const t = match.entities.byId.get(tower);
        if (t) this.markers.push({ pos: entities.worldPos(match, view, t, 1), age: 0, kind: DECAL_MARKER });
        return;
      }
    }
    // Stage 10: one of our unit lodges: the Kin line up round its door to be trained.
    if (!this.attackMode && !queued) {
      const kin = units.filter((id) => { const e = match.entities.byId.get(id); return !!e && e.kind === KIND_KIN && e.role === ROLE_KIN; });
      const lodge = kin.length > 0 ? this.ownUnitLodgeAt(x, y) : -1;
      if (lodge >= 0) {
        this.issue({ type: 'QueueTrain', units: kin, building: lodge });
        const t = match.entities.byId.get(lodge);
        if (t) this.markers.push({ pos: entities.worldPos(match, view, t, 1), age: 0, kind: DECAL_MARKER });
        return;
      }
    }
    // Stage 9c: our Spirit Circle: Kin and warriors go and pray; our
    // Campfire: they go and dance round it.
    if (!this.attackMode && !queued) {
      const prayers = this.worshippers(units), dancers = this.worshippers(units, true);
      const circle = prayers.length > 0 ? this.ownCircleAt(x, y) : -1;
      const fire = dancers.length > 0 && circle < 0 ? this.ownBuildingAt(x, y, BT_CAMPFIRE) : -1;
      if (circle >= 0 || fire >= 0) {
        this.issue(circle >= 0 ? { type: 'Pray', units: prayers } : { type: 'Dance', units: dancers, campfire: fire });
        const t = match.entities.byId.get(circle >= 0 ? circle : fire);
        if (t) this.markers.push({ pos: entities.worldPos(match, view, t, 1), age: 0, kind: DECAL_MARKER });
        return;
      }
    }
    const tree = this.attackMode || queued ? null : this.pick(x, y, KIND_TREE);
    if (tree) {
      this.issue({ type: 'GatherTree', units, tree: tree.id });
      const e = match.entities.byId.get(tree.id);
      if (e) this.markers.push({ pos: entities.worldPos(match, view, e, 1), age: 0, kind: DECAL_MARKER });
      return;
    }
    const g = this.groundAt(x, y);
    if (!g) return;
    const attack = this.attackMode;
    this.attackMode = false;
    const rest = attack ? units.filter((id) => !spears.includes(id)) : units;
    if (attack && spears.length > 0) this.issue({ type: 'AttackMove', units: spears, face: g.face, i: g.i, j: g.j, ...q });
    if (rest.length > 0) this.issue({ type: 'MoveUnits', units: rest, face: g.face, i: g.i, j: g.j, ...q });
    const d = g.point.clone().normalize();
    this.markers.push({
      pos: d.multiplyScalar(PLANET_RADIUS + Math.max(0, view.heightAt(d)) * HEIGHT_SCALE), age: 0,
      kind: attack && spears.length > 0 ? DECAL_ENEMY : DECAL_MARKER,
    });
  }

  /** The enemy unit (or else building) under a screen point, or -1. */
  enemyAt(x: number, y: number): number {
    const { match } = this.host();
    const own = match.tribes.find((t) => t.player === this.player)?.id ?? -1;
    let best: ScreenSprite | null = null;
    for (const s of this.host().entities.screen) {
      if (s.kind !== KIND_KIN) continue;
      if (Math.abs(x - s.x) > s.halfW + 3 || y < s.top - 3 || y > s.y + 4) continue;
      const e = match.entities.byId.get(s.id);
      if (!e || e.kind !== KIND_KIN || e.tribe < 0 || e.tribe === own || e.role === ROLE_WANDERER || !isActive(e)) continue;
      if (!best || s.depth < best.depth) best = s;
    }
    if (best) return best.id;
    // Stage 11b: an enemy canoe or balloon (fought like a building).
    for (const s of this.host().entities.screen) {
      if (!isVehicleKind(s.kind) || Math.abs(x - s.x) > s.halfW || y < s.top || y > s.y + 6) continue;
      const v = match.entities.byId.get(s.id) as Vehicle | undefined;
      if (!v || v.tribe === own || v.state === VEH_WRECKED) continue;
      if (!best || s.depth < best.depth) best = s;
    }
    if (best) return best.id;
    for (const s of this.host().entities.screen) {
      if (s.kind !== KIND_LODGE) continue;
      if (Math.abs(x - s.x) > s.halfW * 0.8 || y < s.top || y > s.y + 4) continue;
      const e = match.entities.byId.get(s.id);
      if (!e || e.kind !== KIND_LODGE || e.tribe === own || e.wreck) continue;
      if (!best || s.depth < best.depth) best = s;
    }
    return best ? best.id : -1;
  }

  /** One of our finished Lookout Towers under a screen point, or -1. */
  ownTowerAt(x: number, y: number): number {
    return this.ownBuildingAt(x, y, BT_TOWER);
  }

  /** Stage 9c: our finished building of type `btype` under the cursor (the front-most), or -1. */
  /** Stage 10: one of our finished unit lodges (one that trains a warrior) under a screen point, or -1. */
  ownUnitLodgeAt(x: number, y: number): number {
    const { match } = this.host();
    let best: ScreenSprite | null = null;
    for (const s of this.host().entities.screen) {
      if (s.kind !== KIND_LODGE) continue;
      if (Math.abs(x - s.x) > s.halfW * 0.8 || y < s.top || y > s.y + 4) continue;
      const e = match.entities.byId.get(s.id);
      if (!e || e.kind !== KIND_LODGE || !e.built || e.wreck || match.tribes[e.tribe]?.player !== this.player) continue;
      if ((BUILDING_TYPES[e.btype]?.trains ?? -1) < 0) continue;
      if (!best || s.depth < best.depth) best = s;
    }
    return best ? best.id : -1;
  }

  ownBuildingAt(x: number, y: number, btype: number): number {
    const { match } = this.host();
    let best: ScreenSprite | null = null;
    for (const s of this.host().entities.screen) {
      if (s.kind !== KIND_LODGE) continue;
      // The Campfire is low and wide: take its whole picture.
      const reach = s.low ? 1 : 0.8;
      if (Math.abs(x - s.x) > s.halfW * reach || y < s.top - (s.low ? 6 : 0) || y > s.y + (s.low ? 10 : 4)) continue;
      const e = match.entities.byId.get(s.id);
      if (!e || e.kind !== KIND_LODGE || e.btype !== btype || !e.built || e.wreck || match.tribes[e.tribe]?.player !== this.player) continue;
      if (!best || s.depth < best.depth) best = s;
    }
    return best ? best.id : -1;
  }

  /** Stage 9c: our Spirit Circle under the cursor, or -1. */
  ownCircleAt(x: number, y: number): number {
    const { match } = this.host();
    for (const s of this.host().entities.screen) {
      if (s.kind !== KIND_CIRCLE) continue;
      if (Math.abs(x - s.x) > s.halfW * 0.8 || y < s.top || y > s.y + 6) continue;
      const e = match.entities.byId.get(s.id);
      if (e && e.kind === KIND_CIRCLE && match.tribes[e.tribe]?.player === this.player) return e.id;
    }
    return -1;
  }

  /** The selected units the sim lets pray (`dance`: dance): Kin and (stage 9c) warriors. */
  private worshippers(units: number[], dance = false): number[] {
    const { match } = this.host();
    return units.filter((id) => {
      const e = match.entities.byId.get(id);
      return !!e && e.kind === KIND_KIN && (dance ? canDance(e) : canPray(e));
    });
  }

  /** The selected units that fight (stage 8: every warrior kind; before, only Spearbearers). */
  private spears(): number[] {
    const { match } = this.host();
    return this.units().filter((id) => {
      const e = match.entities.byId.get(id);
      return !!e && e.kind === KIND_KIN && isWarrior(e);
    });
  }

  // --- stage 11b: canoes and balloons

  /** Our (`own`) or any canoe or balloon drawn under a screen point (the front-most), or -1. */
  vehicleAt(x: number, y: number, own: boolean): number {
    const { match } = this.host();
    let best: ScreenSprite | null = null;
    for (const s of this.host().entities.screen) {
      if (!isVehicleKind(s.kind)) continue;
      if (Math.abs(x - s.x) > s.halfW + 3 || y < s.top - 3 || y > s.y + 6) continue;
      const v = match.entities.byId.get(s.id) as Vehicle | undefined;
      if (!v || v.state === VEH_WRECKED || (own && match.tribes[v.tribe]?.player !== this.player)) continue;
      if (!best || s.depth < best.depth) best = s;
    }
    return best ? best.id : -1;
  }

  /** What a right-click here would do with a vehicle (rightClickAction), and the ground point under it. */
  private vehicleAction(x: number, y: number, units: number): { act: VehicleAction; g: ReturnType<SelectionControl['groundAt']>; sel: Vehicle | null } {
    const { match, entities } = this.host();
    const get = (id: number) => {
      const v = id >= 0 ? match.entities.byId.get(id) as Vehicle | undefined : undefined;
      return v && isVehicleKind(v.kind) && !v.dead ? v : null;
    };
    const sel = get(this.selectedVehicle);
    const over = get(this.vehicleAt(x, y, true));
    const g = this.groundAt(x, y);
    const ground = g ? groundKind(match, nodeAt(match, g.face, g.i, g.j)) : null;
    // A balloon's own spot: the ground right under it lowers it (as clicking the balloon does).
    let onSelf = false;
    if (sel && sel.kind === KIND_BALLOON && g) {
      const d = positionDir(match.planet.n, sel.face, sel.x, sel.y, new THREE.Vector3());
      onSelf = d.angleTo(g.point.clone().normalize()) * PLANET_RADIUS < entities.cell * 0.9;
    }
    const seats = (v: Vehicle) => (v.kind === KIND_CANOE ? 6 : 4) - v.passengers.length;
    const act = rightClickAction({
      units,
      vehicle: sel ? { kind: sel.kind, passengers: sel.passengers.length, state: sel.state } : null,
      over: over ? { id: over.id, kind: over.kind, free: seats(over), state: over.state, selected: over.id === sel?.id } : null,
      ground, onSelf,
    });
    return { act, g, sel };
  }

  /** A right-click with a vehicle selected, or on our vehicle with units selected. Returns whether it was a vehicle order. */
  private vehicleOrder(x: number, y: number, units: number[]): boolean {
    const { match, view, entities } = this.host();
    const { act, g, sel } = this.vehicleAction(x, y, units.length);
    const mark = (pos: THREE.Vector3 | null) => { if (pos) this.markers.push({ pos, age: 0, kind: DECAL_MARKER }); };
    const groundMark = () => {
      if (!g) return null;
      const d = g.point.clone().normalize();
      return d.multiplyScalar(PLANET_RADIUS + Math.max(0, view.heightAt(d)) * HEIGHT_SCALE);
    };
    switch (act.kind) {
      case 'board': {
        this.issue({ type: 'Board', units, vehicle: act.vehicle });
        const v = match.entities.byId.get(act.vehicle);
        mark(v ? entities.worldPos(match, view, v, 1) : null);
        return true;
      }
      case 'sail': case 'fly':
        if (!sel || !g) return !!sel;
        this.issue({ type: 'MoveVehicle', vehicle: sel.id, face: g.face, i: g.i, j: g.j });
        if (sel.passengers.length === 0) this.note(`The ${sel.kind === KIND_CANOE ? 'canoe' : 'balloon'} needs someone aboard to move`);
        mark(groundMark());
        return true;
      case 'unload':
        if (!sel) return false;
        if (sel.passengers.length === 0) { this.note('No one aboard'); return true; }
        this.issue(sel.kind === KIND_CANOE && g ? { type: 'Unload', vehicle: sel.id, face: g.face, i: g.i, j: g.j } : { type: 'Unload', vehicle: sel.id });
        mark(groundMark());
        return true;
      default:
        return !!sel;
    }
  }

  /** A: arm an attack-move (only with fighters selected). Returns whether it armed. */
  /** Stage 10: Patrol (Z or the button): the next clicks pick 2 to 8 points; Enter or Z again starts it. */
  armPatrol(): boolean {
    if (this.patrolPoints) return this.finishPatrol();
    if (this.units().length === 0) return false;
    this.attackMode = false;
    this.patrolPoints = [];
    return true;
  }

  private addPatrolPoint(x: number, y: number): void {
    const pts = this.patrolPoints;
    const g = this.groundAt(x, y);
    if (!pts || !g) return;
    const { view } = this.host();
    const d = g.point.clone().normalize();
    const pos = d.multiplyScalar(PLANET_RADIUS + Math.max(0, view.heightAt(d)) * HEIGHT_SCALE);
    // Clicking the first point again closes the loop.
    if (pts.length >= PATROL_MIN && pos.distanceTo(pts[0]!.pos) < this.host().entities.cell * 1.5) { this.finishPatrol(); return; }
    pts.push({ face: g.face, i: g.i, j: g.j, pos });
    this.markers.push({ pos: pos.clone(), age: 0, kind: DECAL_MARKER });
    if (pts.length >= PATROL_MAX) this.finishPatrol();
  }

  /** Sends the patrol if enough points were picked; either way leaves patrol picking. */
  finishPatrol(): boolean {
    const pts = this.patrolPoints;
    this.patrolPoints = null;
    const units = this.units();
    if (!pts || pts.length < PATROL_MIN || units.length === 0) return false;
    this.issue({ type: 'Patrol', units, points: pts.map(({ face, i, j }) => ({ face, i, j })) });
    return true;
  }

  /** Stage 10: X: the selected warriors guard our Spiritcaller. */
  guardCaller(): boolean {
    const units = this.spears();
    if (units.length === 0) return false;
    this.issue({ type: 'GuardCaller', units });
    return true;
  }

  /** Stage 10: S: the selected units take the stand-ground stance (or, if all already hold it, leave it). */
  toggleStand(): boolean | null {
    const units = this.units();
    if (units.length === 0) return null;
    const { match } = this.host();
    const on = !units.every((id) => { const e = match.entities.byId.get(id); return !!e && e.kind === KIND_KIN && e.stand === 1; });
    this.issue({ type: 'StandGround', units, on });
    return on;
  }

  armAttack(): boolean {
    this.attackMode = this.spears().length > 0;
    return this.attackMode;
  }

  /** Hover state, markers and path lines. Call after EntityView.update and before finish. */
  update(dt: number, alpha: number): void {
    const { match, view, entities } = this.host();
    for (const id of this.selected) if (!match.entities.byId.has(id)) this.selected.delete(id);

    this.hoverId = -1;
    this.targetTree = -1;
    this.hoverEnemy = -1;
    if (this.attackMode && this.spears().length === 0) this.attackMode = false;
    if (this.active() && this.pointerInside && !this.left?.boxing) {
      const kin = this.pick(this.pointer.x, this.pointer.y, KIND_KIN);
      if (kin && this.isOwn(match, kin.id)) this.hoverId = kin.id;
      else {
        this.hoverEnemy = this.enemyAt(this.pointer.x, this.pointer.y);
        if (this.hoverEnemy < 0 && this.selected.size > 0 && !this.attackMode) {
          const tree = this.pick(this.pointer.x, this.pointer.y, KIND_TREE);
          if (tree) this.targetTree = tree.id;
        }
      }
    }
    // Stage 11b: a selected vehicle stays selected only on its own; the board, sail, fly and unload cursors.
    if (this.selected.size > 0 || this.selectedLodge >= 0) this.selectedVehicle = -1;
    this.hoverVehicle = -1;
    let vehicleCursor: string | null = null;
    if (this.active() && this.pointerInside && !this.left?.boxing) {
      this.hoverVehicle = this.vehicleAt(this.pointer.x, this.pointer.y, true);
      if (this.selectedVehicle >= 0 || (this.hoverVehicle >= 0 && this.selected.size > 0)) {
        const c = cursorOf(this.vehicleAction(this.pointer.x, this.pointer.y, this.units().length).act);
        if (c) vehicleCursor = VEHICLE_CURSORS[c];
      }
    }
    const fight = this.attackMode || (this.hoverEnemy >= 0 && this.spears().length > 0);
    this.dom.style.cursor = this.active()
      ? (vehicleCursor ?? (fight ? SWORD_CURSOR : this.targetTree >= 0 ? 'pointer' : ''))
      : this.dom.style.cursor;

    for (const m of this.markers) m.age += dt;
    this.markers = this.markers.filter((m) => m.age < MARKER_LIFE);
    for (const m of this.markers) {
      const t = m.age / MARKER_LIFE;
      entities.decals.add(m.pos, entities.cell * (0.7 - 0.35 * t), m.kind, 1 - t * t);
    }
    this.drawWaypoints(match, view, entities);

    this.updatePaths(match, view, entities, alpha);
  }

  /**
   * Stage 8: the queued orders of the selected units, as small markers on the
   * ground (where each is going now, then each queued stop; red for an attack).
   */
  private drawWaypoints(match: MatchState, view: PlanetView, entities: EntityView): void {
    const seen = new Set<string>();
    const n = match.planet.n;
    const d = new THREE.Vector3();
    const mark = (node: number, attack: boolean) => {
      const key = `${node}:${attack ? 1 : 0}`;
      if (node < 0 || seen.has(key)) return;
      seen.add(key);
      const g = match.graph.g0[node]!;
      const face = Math.floor(g / (n * n));
      const rem = g - face * n * n;
      const j = Math.floor(rem / n);
      positionDir(n, face, (rem - j * n) * 65536, j * 65536, d);
      const p = d.clone().multiplyScalar(PLANET_RADIUS + Math.max(0, view.heightAt(d)) * HEIGHT_SCALE);
      entities.decals.add(p, entities.cell * 0.32, attack ? DECAL_ENEMY : DECAL_MARKER, 0.75);
    };
    for (const id of this.selected) {
      const e = match.entities.byId.get(id);
      if (!e || e.kind !== KIND_KIN || e.orders.length === 0) continue;
      if (e.state === KIN_MOVING && e.goalNode >= 0) mark(e.goalNode, e.amove >= 0);
      for (let k = 0; k + 1 < e.orders.length; k += 2) {
        const kind = e.orders[k]!, arg = e.orders[k + 1]!;
        if (kind === ORDER_ATTACK) {
          const t = match.entities.byId.get(arg);
          if (t) mark(t.node, true);
        } else mark(arg, kind !== ORDER_MOVE);
      }
    }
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
