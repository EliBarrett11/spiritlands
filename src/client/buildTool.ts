// Building: the build tool (ghost building under the cursor, for any of the
// building types), and labels over buildings (progress bars, occupant
// counts, training progress and queue counts, and the hover tooltip).
//
// Stage 14a: the ghost snaps to the best spot near the cursor (snapSpot), a
// faint mark shows where the mouse really is, the footprint and its walkway
// ring are drawn cell by cell on the ground (green, red where a rule is
// broken, with the reason beside the ghost) with the levelling the builders
// will do, V or Shift+wheel turns it, Shift+click places and keeps the tool.
// Every answer comes from the sim's own functions (placementApi.ts), so the
// ghost agrees with the sim and with every other client online; nothing here
// writes to the match.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import type { CommandPayload } from '../sim/commands';
import { type Lodge, KIND_LODGE } from '../sim/entities';
import {
  BREED_MIN, BREED_TICKS, BUILD_WORK, LODGE_HAUL, LODGE_LEVEL, LODGE_TYPE, POPULATION_CAP,
  capacityOf, housingOf, populationOf,
} from '../sim/lodges';
import { TICK_RATE } from '../sim/state';
import { HEIGHT_SCALE, PLANET_RADIUS, type GridLocation, type PlanetView } from './planetMesh';
import { footprintCentre, positionDir, type BuildGhost, type ScreenSprite } from './entityView';
import {
  BT_BALLOON, BT_CAMPFIRE, BT_DOCK, BT_EMBER, BT_HUT, BT_SHADE, BT_SPEAR, BT_TOWER, BT_TRUTH, BUILDING_TYPES, FACING_DIRS,
  TRAIN_QUEUE_MAX, buildingTypeOf, footprintPoint, isComingSoon, sideLo,
} from '../sim/buildings';
import { ROLE_EMBER, ROLE_SHADE, ROLE_SPEAR, ROLE_TRUTH } from '../sim/entities';
import { BUILDING_NAMES, UNIT_NAMES, unitPlural } from './names';
import { localTribe } from './localTribe'; // stage 13: our tribe online
import {
  SPOT_ENEMY_LAND, SPOT_OK, checkLodgeSpot, defaultFacing, enemyLandAt, levelWork, snapSpot, spotProblems, type Snap,
} from './placementApi';
import { spotText } from './placementText';

/** Stage 14a: a unit lodge's line in the Build menu: what it trains and how long one takes (no wood since 14a). */
function trainsHint(btype: number, role: number): string {
  const t = BUILDING_TYPES[btype]!;
  return `Trains ${unitPlural(role)}: a Kin goes in and comes out trained after ${Math.round(t.trainTicks / TICK_RATE)} s.`;
}

/** What the player sees of each building type (index: BT_*). */
export const BUILDING_INFO: readonly { label: string; hint: string }[] = [
  { label: BUILDING_NAMES[BT_HUT]!, hint: 'Houses 5 Kin; Kin inside have children.' },
  { label: BUILDING_NAMES[BT_SPEAR]!, hint: trainsHint(BT_SPEAR, ROLE_SPEAR) },
  { label: BUILDING_NAMES[BT_EMBER]!, hint: trainsHint(BT_EMBER, ROLE_EMBER) },
  { label: BUILDING_NAMES[BT_TRUTH]!, hint: trainsHint(BT_TRUTH, ROLE_TRUTH) },
  { label: BUILDING_NAMES[BT_SHADE]!, hint: trainsHint(BT_SHADE, ROLE_SHADE) },
  { label: BUILDING_NAMES[BT_TOWER]!, hint: 'A lookout over the land. Finished, it claims the land round it for building.' },
  { label: BUILDING_NAMES[BT_CAMPFIRE]!, hint: 'Kin dance round it for mana (0.2 a second each, up to 8); your units resting nearby heal. One per tribe.' },
  { label: BUILDING_NAMES[BT_DOCK]!, hint: 'Builds canoes (K). Snaps to the shore, its pier over the water.' } /* stage 11b */,
  { label: BUILDING_NAMES[BT_BALLOON]!, hint: 'Builds balloons (K) that carry units over anything.' } /* stage 11b */,
];

/** Names of the units (re-exported from names.ts, the one table). */
export { UNIT_NAMES };

/** The most points any footprint reaches from its anchor (keeps the cursor's footprint on one face). */
const REACH = Math.max(...BUILDING_TYPES.map((t) => Math.max(-sideLo(t.width), sideLo(t.width) + t.width - 1,
  -sideLo(t.depth), sideLo(t.depth) + t.depth - 1)));

/** Stage 11: draw the grid-aligned footprint under the ghost too (debug); the check still uses it. */
export const SHOW_GRID_FOOTPRINT = new URLSearchParams(typeof location === 'undefined' ? '' : location.search).has('gridfoot');
/** Points per side of the footprint mesh, for the largest building (4 + 1). */
const FP_MAX = 5;

/** Stage 14a: the hint beside the ghost. */
export const TURN_HINT = 'V / Shift+wheel: turn';

/** Stage 14a: one cell of the ghost's ground marks. */
export interface GhostCell {
  /** Grid point on the ghost's face. */
  gi: number;
  gj: number;
  node: number;
  /** In the footprint (else the walkway ring round it). */
  inside: boolean;
  /** SPOT_OK, or the rule this cell breaks. */
  reason: number;
  /** Height steps the builders will move here (footprint cells). */
  level: number;
}

/**
 * Stage 14a: the cells to draw for a ghost at (face, i, j, facing): its
 * footprint and the walkway ring round it, each with the rule it breaks
 * (spotProblems) and its levelling (levelWork). Read only.
 */
export function ghostCells(match: MatchState, btype: number, face: number, i: number, j: number, facing: number, tribe: number): GhostCell[] {
  const t = BUILDING_TYPES[btype];
  if (!t) return [];
  const n = match.graph.n;
  const uniq = match.graph.topo.uniqueOf;
  const bad = new Map<number, number>();
  for (const p of spotProblems(match, face, i, j, facing, btype, tribe)) if (!bad.has(p.node)) bad.set(p.node, p.reason);
  const work = levelWork(match, face, i, j, facing, btype);
  const out: GhostCell[] = [];
  const a0 = sideLo(t.width), a1 = a0 + t.width - 1, b0 = sideLo(t.depth), b1 = b0 + t.depth - 1;
  let k = 0;
  // Footprint first, in the sim's order (levelWork's order), then the ring.
  for (const ring of [false, true]) {
    for (let b = b0 - 1; b <= b1 + 1; b++) {
      for (let a = a0 - 1; a <= a1 + 1; a++) {
        const inside = a >= a0 && a <= a1 && b >= b0 && b <= b1;
        if (inside === ring) continue;
        const [gi, gj] = footprintPoint(i, j, facing, a, b);
        if (gi < 0 || gj < 0 || gi > n - 1 || gj > n - 1) { if (inside) k++; continue; }
        const node = uniq[(face * n + gj) * n + gi]!;
        out.push({ gi, gj, node, inside, reason: bad.get(node) ?? SPOT_OK, level: inside ? work[k++] ?? 0 : 0 });
      }
    }
  }
  return out;
}

/** Most cells the ghost's ground marks hold (the largest footprint and its ring, and the mouse mark). */
const MAX_CELLS = 64;
/** Vertices per cell: 3 x 3, so a cell follows the terrain's half-step mesh. */
const CELL_V = 9;

const CELL_VERTEX = /* glsl */ `
  attribute vec4 cellColor;
  attribute vec3 cellUV;
  varying vec4 vColor;
  varying vec3 vUV;
  void main() {
    vColor = cellColor;
    vUV = cellUV;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
// cellUV: x, y across the cell (-1..1), z: 0 a cell, 1 the mouse mark, 2+ a cell with levelling (z - 2: 0..1).
const CELL_FRAGMENT = /* glsl */ `
  varying vec4 vColor;
  varying vec3 vUV;
  void main() {
    float e = max(abs(vUV.x), abs(vUV.y));
    float a;
    vec3 col = vColor.rgb;
    if (vUV.z > 0.5 && vUV.z < 1.5) {
      float r = length(vUV.xy);
      a = smoothstep(0.45, 0.55, r) * (1.0 - smoothstep(0.8, 0.9, r));
      a = max(a, 1.0 - smoothstep(0.08, 0.16, r));
    } else {
      float rim = smoothstep(0.7, 0.86, e);
      a = mix(0.5, 1.0, rim) * (1.0 - smoothstep(0.9, 0.97, e));
      if (vUV.z >= 2.0) {
        // Levelling: faint earth-coloured stripes, stronger the more to move.
        float lv = vUV.z - 2.0;
        float s = abs(fract((vUV.x + vUV.y) * 2.0) - 0.5);
        float stripe = (1.0 - smoothstep(0.12, 0.2, s)) * (1.0 - smoothstep(0.6, 0.75, e));
        col = mix(col, vec3(0.86, 0.62, 0.32), stripe * (0.5 + 0.5 * lv));
        a = max(a, stripe * (0.35 + 0.4 * lv) / max(vColor.a, 0.01) * 0.5);
      }
    }
    gl_FragColor = vec4(col, vColor.a * a);
  }
`;

const GREEN = [0.36, 1.0, 0.45] as const;
const RED = [1.0, 0.28, 0.2] as const;

export class BuildTool {
  /** The building being placed (its PlaceBuilding name), or null when the tool is off. */
  building: string | null = null;
  /** The type B picks up again (the last one chosen). */
  lastType = LODGE_TYPE;
  /** Grid point under the cursor (where the mouse really is). */
  hover: GridLocation | null = null;
  /** Stage 14a: where the ghost is (snapSpot for the hover), or null. */
  snap: Snap | null = null;
  /** Whether the ghost's spot is valid (the sim's own check). */
  ok = false;
  /** Placement check result for the ghost's spot (SPOT_*). */
  reason = SPOT_OK;
  /** Stage 14a: the tribe whose land the ghost is on (SPOT_ENEMY_LAND), or -1. */
  enemy = -1;
  /** Stage 14a: the ghost's footprint and walkway cells, with their problems and levelling. */
  cells: GhostCell[] = [];
  /** Quarter turns (V, Shift+wheel) added to the default facing (defaultFacing). */
  turns = 0;
  /** performance.now() when the tool last closed (to swallow the closing right-click). */
  closedAt = -Infinity;
  /** Stage 11 debug (?gridfoot): the grid-aligned footprint. */
  readonly footprint: THREE.Mesh;
  /** Stage 14a: the ghost's cells and the mouse mark, on the ground. */
  readonly marks: THREE.Mesh;
  private fpPos: Float32Array;
  private fpMat: THREE.MeshBasicMaterial;
  private cellPos: Float32Array;
  private cellCol: Float32Array;
  private cellUV: Float32Array;
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private pointerInside = false;
  private checkedKey = '';
  private listeners: (() => void)[] = [];
  private note: HTMLDivElement;
  private noteTimer = 0;
  private label: HTMLDivElement;
  private labelHtml = '';
  private mouse = { x: 0, y: 0 };
  private indexKey = -1;
  private wheelAcc = 0;
  private wheelAt = 0;

  constructor(
    private dom: HTMLElement,
    private camera: THREE.PerspectiveCamera,
    private host: () => { match: MatchState; view: PlanetView },
    private issue: (cmd: CommandPayload) => void,
    private spaceHeld: () => boolean,
  ) {
    // The footprint the building stands on: (width + 1) x (depth + 1)
    // points half a step either side of its grid points, following the
    // ground. Room for the largest; the index is rebuilt per type.
    this.fpPos = new Float32Array(FP_MAX * FP_MAX * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.fpPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.fpMat = new THREE.MeshBasicMaterial({
      color: 0x50ff70, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    this.footprint = new THREE.Mesh(geo, this.fpMat);
    this.footprint.frustumCulled = false;
    this.footprint.renderOrder = 4;
    this.footprint.visible = false;

    // Stage 14a: the cells (3 x 3 vertices each, on the terrain's half steps).
    this.cellPos = new Float32Array(MAX_CELLS * CELL_V * 3);
    this.cellCol = new Float32Array(MAX_CELLS * CELL_V * 4);
    this.cellUV = new Float32Array(MAX_CELLS * CELL_V * 3);
    const cg = new THREE.BufferGeometry();
    cg.setAttribute('position', new THREE.BufferAttribute(this.cellPos, 3).setUsage(THREE.DynamicDrawUsage));
    cg.setAttribute('cellColor', new THREE.BufferAttribute(this.cellCol, 4).setUsage(THREE.DynamicDrawUsage));
    cg.setAttribute('cellUV', new THREE.BufferAttribute(this.cellUV, 3).setUsage(THREE.DynamicDrawUsage));
    const index: number[] = [];
    for (let c = 0; c < MAX_CELLS; c++) {
      for (let y = 0; y < 2; y++) {
        for (let x = 0; x < 2; x++) {
          const a = c * CELL_V + y * 3 + x, b = a + 1, d = a + 3, e = d + 1;
          index.push(a, b, e, a, e, d);
        }
      }
    }
    cg.setIndex(index);
    this.marks = new THREE.Mesh(cg, new THREE.ShaderMaterial({
      vertexShader: CELL_VERTEX, fragmentShader: CELL_FRAGMENT, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    }));
    this.marks.frustumCulled = false;
    this.marks.renderOrder = 4;
    this.marks.visible = false;

    this.note = document.createElement('div');
    Object.assign(this.note.style, {
      position: 'fixed', padding: '3px 8px', background: 'rgba(40, 6, 4, 0.8)', color: '#ffb4a8',
      border: '1px solid rgba(255, 120, 100, 0.5)', borderRadius: '5px', pointerEvents: 'none', zIndex: '12',
      font: 'bold 12px/1.3 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', display: 'none',
      transform: 'translate(-50%, -150%)', whiteSpace: 'nowrap',
    } satisfies Partial<CSSStyleDeclaration>);
    document.body.appendChild(this.note);
    // Stage 14a: beside the ghost, the reason it won't fit and how to turn it.
    this.label = document.createElement('div');
    this.label.className = 'bt-ghost';
    Object.assign(this.label.style, {
      position: 'fixed', pointerEvents: 'none', zIndex: '11', display: 'none', transform: 'translate(0, -50%)',
      font: 'bold 12px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', whiteSpace: 'nowrap',
      textShadow: '0 1px 0 #000, 0 0 3px #000',
    } satisfies Partial<CSSStyleDeclaration>);
    document.body.appendChild(this.label);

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
    // Stage 14a: Shift+wheel turns the ghost (the camera leaves Shift+wheel alone while building: wheelTurns).
    dom.addEventListener('wheel', (e) => {
      if (!this.wheelTurns(e)) return;
      e.preventDefault();
      // Shift turns some mice's wheel sideways: take whichever moved.
      const raw = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      const delta = e.deltaMode === 0 ? raw : raw * 40;
      const now = e.timeStamp || 0;
      if (now - this.wheelAt > 400) this.wheelAcc = 0;
      this.wheelAt = now;
      this.wheelAcc += delta;
      // One notch (about 100 pixels, or one line step) is one quarter turn; a touchpad adds up to it.
      if (Math.abs(this.wheelAcc) >= 60) {
        this.rotate(this.wheelAcc > 0 ? 1 : -1);
        this.wheelAcc = 0;
      }
    }, { passive: false });
  }

  /** Stage 14a: whether a wheel event turns the ghost (Shift held while building) rather than zooming. */
  wheelTurns(e: { shiftKey: boolean }): boolean {
    return e.shiftKey && this.building !== null;
  }

  get active(): boolean {
    return this.building !== null;
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  /** The type being placed (BT_*), or the last one chosen. */
  get btype(): number {
    const k = buildingTypeOf(this.building ?? this.lastType);
    return k < 0 ? BT_HUT : k;
  }

  /** Stage 9b: whether "coming soon" buildings (Dock, Balloon Lodge) may be placed (only with ?debug=stages). */
  comingSoon = false;

  /** Whether a building type can be picked now. */
  allowed(btype: number): boolean {
    return this.comingSoon || !isComingSoon(btype);
  }

  set(building: string | null): void {
    if (building && !this.allowed(buildingTypeOf(building))) return;
    if (this.building && !building) this.closedAt = performance.now();
    if (building && building !== this.building) this.turns = 0;
    if (building) this.lastType = building;
    this.building = building;
    this.checkedKey = '';
    this.dom.style.cursor = building ? 'crosshair' : '';
    if (!building) {
      this.label.style.display = 'none';
      this.marks.visible = false;
      this.snap = null;
    }
    for (const fn of this.listeners) fn();
  }

  toggle(): void {
    this.set(this.building ? null : this.lastType);
  }

  private setPointer(e: PointerEvent): void {
    const rect = this.dom.getBoundingClientRect();
    this.ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.mouse = { x: e.clientX, y: e.clientY };
    this.pointerInside = true;
  }

  /** Points the tool at a grid spot as if the mouse were there (browser checks; the next update keeps it). */
  hoverAt(loc: GridLocation | null): void {
    this.forced = loc;
    if (loc) this.hover = loc;
    this.checkedKey = '';
  }
  private forced: GridLocation | null = null;

  /** Shows a short note by the cursor (or at a screen point). */
  showNote(text: string, x = this.mouse.x, y = this.mouse.y): void {
    this.note.textContent = text;
    this.note.style.left = `${x}px`;
    this.note.style.top = `${y}px`;
    this.note.style.display = 'block';
    this.noteTimer = 1.6;
  }

  /** Places the ghost (Shift: keep the tool open for another of the same type). */
  place(keep: boolean): void {
    const { match } = this.host();
    if (!this.hover) return;
    this.check(match, true);
    const s = this.snap;
    if (!this.ok || !s) {
      this.showNote(spotText(match, this.reason, this.enemy));
      return;
    }
    const tribe = match.tribes[localTribe()];
    if (tribe && tribe.wood < BUILDING_TYPES[this.btype]!.cost && !keep) {
      // Builders will chop trees for it; just say so.
      this.showNote('Not enough wood: builders will chop trees');
    }
    this.issue({ type: 'PlaceBuilding', building: this.building!, face: s.face, i: s.i, j: s.j, facing: s.facing });
    this.checkedKey = '';
    if (!keep) this.set(null);
  }

  /** The facing asked for at the hovered spot: the default (door toward the Spirit Circle) plus the turns. */
  wantedFacing(match: MatchState): number {
    if (!this.hover) return this.turns & 3;
    return (defaultFacing(match, localTribe(), this.btype, this.hover.face, this.hover.i, this.hover.j) + this.turns) & 3;
  }

  /** Works out the ghost's spot (snapSpot), its reason and its cells, when the hover, turn or match moved on. */
  check(match: MatchState, force = false): void {
    if (!this.hover) return;
    const tribe = localTribe();
    const facing = this.wantedFacing(match);
    // (The sim changes at 10 ticks a second; checking every other tick is plenty for the ghost.)
    const key = `${this.hover.face},${this.hover.i},${this.hover.j},${facing},${this.btype},${match.tick >> 1}`;
    if (!force && key === this.checkedKey) return;
    this.checkedKey = key;
    const s = snapSpot(match, tribe, this.btype, this.hover.face, this.hover.i, this.hover.j, facing);
    this.snap = s;
    this.reason = s.reason;
    this.ok = s.reason === SPOT_OK;
    this.enemy = s.reason === SPOT_ENEMY_LAND ? enemyLandAt(match, s.face, s.i, s.j, s.facing, this.btype, tribe) : -1;
    this.cells = ghostCells(match, this.btype, s.face, s.i, s.j, s.facing, tribe);
  }

  /** Raycasts the cursor, checks the spot and updates the ghost's marks and label. Once per frame. */
  update(dt: number): void {
    if (this.noteTimer > 0) {
      this.noteTimer -= dt;
      if (this.noteTimer <= 0) this.note.style.display = 'none';
    }
    const { match, view } = this.host();
    this.hover = null;
    if (this.building && this.forced) {
      this.hover = this.forced;
    } else if (this.building && this.pointerInside) {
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
          i: Math.min(n - 1 - REACH, Math.max(REACH, loc.i)),
          j: Math.min(n - 1 - REACH, Math.max(REACH, loc.j)),
        };
      }
    }
    if (!this.hover) {
      this.footprint.visible = false;
      this.marks.visible = false;
      this.label.style.display = 'none';
      this.snap = null;
      return;
    }
    this.check(match);
    const s = this.snap!;
    this.updateMarks(view, s);
    this.updateLabel(match, view, s);
    if (!SHOW_GRID_FOOTPRINT) {
      this.footprint.visible = false;
      return;
    }
    // ?gridfoot: the old grid-aligned footprint, for checking.
    this.fpMat.color.setHex(this.ok ? 0x50ff70 : 0xff4a3a);
    const d = new THREE.Vector3();
    let k = 0;
    const n = match.planet.n;
    const t = BUILDING_TYPES[this.btype]!;
    this.setIndex(t.width, t.depth);
    const [fi, fj] = FACING_DIRS[s.facing]!;
    const [pi, pj] = FACING_DIRS[(s.facing + 1) & 3]!;
    for (let bk = 0; bk <= t.depth; bk++) {
      for (let ak = 0; ak <= t.width; ak++) {
        const a = sideLo(t.width) - 0.5 + ak, b = sideLo(t.depth) - 0.5 + bk;
        const x = Math.min(n - 1, Math.max(0, s.i + a * pi + b * fi));
        const y = Math.min(n - 1, Math.max(0, s.j + a * pj + b * fj));
        positionDir(n, s.face, Math.round(x * 65536), Math.round(y * 65536), d);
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

  /** Stage 14a: writes the ghost's cells (and the mouse mark, if the ghost slid away) into the marks mesh. */
  private updateMarks(view: PlanetView, s: Snap): void {
    const d = new THREE.Vector3();
    let c = 0;
    const cell = (face: number, gi: number, gj: number, rgb: readonly number[], alpha: number, style: number) => {
      if (c >= MAX_CELLS) return;
      for (let y = 0; y < 3; y++) {
        for (let x = 0; x < 3; x++) {
          const v = c * CELL_V + y * 3 + x;
          const fi = gi + (x - 1) * 0.5, fj = gj + (y - 1) * 0.5;
          view.gridDir(face, fi, fj, d);
          const r = PLANET_RADIUS + Math.max(0, view.smoothHeight(face, fi, fj)) * HEIGHT_SCALE + 0.04;
          this.cellPos[v * 3] = d.x * r;
          this.cellPos[v * 3 + 1] = d.y * r;
          this.cellPos[v * 3 + 2] = d.z * r;
          this.cellCol[v * 4] = rgb[0]!;
          this.cellCol[v * 4 + 1] = rgb[1]!;
          this.cellCol[v * 4 + 2] = rgb[2]!;
          this.cellCol[v * 4 + 3] = alpha;
          this.cellUV[v * 3] = x - 1;
          this.cellUV[v * 3 + 1] = y - 1;
          this.cellUV[v * 3 + 2] = style;
        }
      }
      c++;
    };
    for (const k of this.cells) {
      const bad = k.reason !== SPOT_OK;
      const rgb = bad ? RED : GREEN;
      const alpha = bad ? 0.62 : k.inside ? 0.34 : 0.16;
      const style = k.inside && k.level > 0 ? 2 + Math.min(1, k.level / 6) : 0;
      cell(s.face, k.gi, k.gj, rgb, alpha, style);
    }
    // Where the mouse really is, when the ghost slid to a better spot.
    const h = this.hover!;
    if (s.moved) cell(h.face, h.i, h.j, [1, 1, 1], 0.5, 1);
    const g = this.marks.geometry;
    g.setDrawRange(0, c * 24);
    for (const name of ['position', 'cellColor', 'cellUV']) g.getAttribute(name).needsUpdate = true;
    this.marks.visible = c > 0;
  }

  /** Stage 14a: the label beside the ghost: the reason it won't fit (red), and how to turn it. */
  private updateLabel(match: MatchState, view: PlanetView, s: Snap): void {
    const [ci, cj] = footprintCentre(s.i, s.j, this.btype, s.facing);
    const d = view.gridDir(s.face, ci, cj, new THREE.Vector3());
    const p = d.multiplyScalar(PLANET_RADIUS + Math.max(0, view.smoothHeight(s.face, ci, cj)) * HEIGHT_SCALE).project(this.camera);
    if (p.z > 1) { this.label.style.display = 'none'; return; }
    const rect = this.dom.getBoundingClientRect();
    const t = BUILDING_TYPES[this.btype]!;
    // Just past the ghost's right side, at its scale on screen.
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const edge = view.gridDir(s.face, ci, cj, new THREE.Vector3()).multiplyScalar(PLANET_RADIUS)
      .addScaledVector(right, (Math.max(t.width, t.depth) / 2 + 0.9) * ((PLANET_RADIUS * Math.PI) / 2 / (match.planet.n - 1))).project(this.camera);
    const x = rect.left + ((Math.max(p.x, edge.x) + 1) / 2) * rect.width;
    const y = rect.top + ((1 - p.y) / 2) * rect.height;
    const why = this.ok ? '' : spotText(match, this.reason, this.enemy);
    const html = `${why ? `<div style="color:#ff9c8c">${why}</div>` : ''}<div style="color:#f4e6c8;opacity:.8">${TURN_HINT}</div>`;
    if (html !== this.labelHtml) {
      this.labelHtml = html;
      this.label.innerHTML = html;
    }
    this.label.style.left = `${x.toFixed(0)}px`;
    this.label.style.top = `${y.toFixed(0)}px`;
    this.label.style.display = 'block';
  }

  /** Rebuilds the footprint's triangles for a width x depth footprint. */
  private setIndex(w: number, d: number): void {
    const key = w * 16 + d;
    if (key === this.indexKey) return;
    this.indexKey = key;
    const index: number[] = [];
    for (let j = 0; j < d; j++) {
      for (let i = 0; i < w; i++) {
        const a = j * (w + 1) + i, b = a + 1, c = a + w + 1, e = c + 1;
        index.push(a, b, e, a, e, c);
      }
    }
    this.footprint.geometry.setIndex(index);
  }

  /** The ghost to draw this frame, if any: at the snapped spot. */
  ghost(): BuildGhost | null {
    const s = this.snap;
    if (!this.hover || !s) return null;
    return { btype: this.btype, face: s.face, i: s.i, j: s.j, facing: s.facing, ok: this.ok };
  }

  /** The facing the ghost shows (after snapping). */
  facing(match: MatchState): number {
    return this.snap?.facing ?? this.wantedFacing(match);
  }

  /**
   * V or Shift+wheel: turns the ghost a quarter turn (dir 1 counter-clockwise
   * seen from above, -1 back). A Dock turns to the next facing that works
   * where it stands, if there is one.
   */
  rotate(dir = 1): void {
    const step = dir < 0 ? 3 : 1;
    const { match } = this.host();
    const s = this.snap;
    if (this.btype === BT_DOCK && s && this.hover) {
      for (let k = 1; k <= 3; k++) {
        const f = (s.facing + step * k) & 3;
        if (checkLodgeSpot(match, s.face, s.i, s.j, f, BT_DOCK, localTribe()) !== SPOT_OK) continue;
        const base = defaultFacing(match, localTribe(), BT_DOCK, this.hover.face, this.hover.i, this.hover.j);
        this.turns = (f - base) & 3;
        this.checkedKey = '';
        return;
      }
    }
    this.turns = (this.turns + step) & 3;
    this.checkedKey = '';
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
      .ll .bar.train i { background: #8fe0d0; }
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
  const t = BUILDING_TYPES[l.btype] ?? BUILDING_TYPES[0]!;
  if (!l.built) {
    const cls = l.phase === LODGE_LEVEL ? 'level' : l.phase === LODGE_HAUL ? 'haul' : '';
    const pct = l.phase === LODGE_LEVEL ? 0 : l.phase === LODGE_HAUL ? (l.delivered / t.cost) * 100 : (l.progress / BUILD_WORK) * 100;
    const what = l.phase === LODGE_LEVEL ? 'levelling' : l.phase === LODGE_HAUL ? `wood ${l.delivered}/${t.cost}` : 'building';
    return `<div class="s">${what}</div><div class="bar ${cls}"><i style="width:${pct.toFixed(0)}%"></i></div>`;
  }
  if (t.trains >= 0) {
    // Training: a bar for the unit in training, and how many are queued.
    if (l.queue <= 0) return '';
    const pct = l.trainTimer > 0 ? (1 - l.trainTimer / t.trainTicks) * 100 : 0;
    const what = l.trainTimer > 0 ? UNIT_NAMES[t.trains] ?? 'training' : 'waiting for a Kin';
    return `<div class="s">${what} <span class="n">${l.queue}</span></div><div class="bar train"><i style="width:${Math.max(0, pct).toFixed(0)}%"></i></div>`;
  }
  return l.occupants > 0 ? `<span class="n">${l.occupants}</span>` : '';
}

function seconds(ticks: number): string {
  return `${Math.ceil(ticks / TICK_RATE)} s`;
}

function tooltip(match: MatchState, l: Lodge): string {
  const t = BUILDING_TYPES[l.btype] ?? BUILDING_TYPES[0]!;
  const name = BUILDING_INFO[l.btype]?.label ?? 'Lodge';
  if (!l.built) {
    const phase = l.phase === LODGE_LEVEL ? 'levelling the ground' : l.phase === LODGE_HAUL ? 'waiting for wood' : 'building';
    return `${name} (under construction)\n${phase}\nwood ${l.delivered}/${t.cost}  work ${Math.floor((l.progress / BUILD_WORK) * 100)}%`;
  }
  const hp = `health ${l.hp}/${t.hp}`;
  if (t.trains >= 0) {
    const unit = UNIT_NAMES[t.trains] ?? 'unit';
    const now = l.queue <= 0 ? 'idle' : l.trainTimer > 0 ? `${unit} ready in ${seconds(l.trainTimer)}` : 'waiting for a free Kin';
    return `${name}\n${hp}\nqueue ${l.queue}/${TRAIN_QUEUE_MAX}: ${now}\nselect it to train (a Kin goes in, ${seconds(t.trainTicks)} each)`;
  }
  if (t.housing <= 0) return `${name}\n${hp}`;
  const cap = capacityOf(l);
  let birth: string;
  const pop = populationOf(match, l.tribe);
  if (l.occupants < BREED_MIN) birth = `needs ${BREED_MIN} inside`;
  else if (pop >= POPULATION_CAP) birth = 'population cap reached';
  else if (pop >= housingOf(match, l.tribe)) birth = 'no room in the village';
  else birth = seconds(BREED_TICKS - l.breedTimer);
  return `${name}\n${hp}\ninside ${l.occupants}/${cap}\nnext birth ${birth}`;
}
