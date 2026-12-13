// Stage 11g (G): modelled buildings in the game (for now the Lodge).
//
// When the Lodge style is Modelled (lodgeStyle.ts), EntityView.drawBuilding
// hands every building whose type has a model (setModelLookup; only the
// Lodge in 11g) to the view here instead of the painted picture.
//
// - Instancing, per building type: one model (its builder at
//   MODEL_LODGE_SEED), three InstancedMeshes (solid, feathers, cloth). The
//   three share one instance matrix attribute and one iTint / iFx attribute
//   each, so a building is one slot written once a frame; `LodgeInstances`
//   keeps that bookkeeping (it needs no GL, so the tests run it on the CPU).
//   iTint: the tribe colour (linear) and 1, or 0 for none.
//   iFx: build progress (parts whose aOrder is above it are not drawn), burn
//   (0..1, darkens), charred (1: black, the roof sunk), highlight.
// - Placement (lodgePlacement): like the painted shape (ShapesView.placement):
//   the footprint centre on the lowest ground under it, up along the ground
//   normal, the model's +z (its door) along the sim's facing. Size: one model
//   step is one grid step × drawScaleOf('lodge') / BUILDING_DRAW_SCALE, so at
//   the default draw scale the door is exactly one Kin tall (the door rule),
//   the eaves are as wide as the painted Lodge's picture (2.07 against 2.06
//   steps), and `?bscale=` scales it as it scales every other building.
// - Building sites: the parts appear in assembly order as the site goes up
//   (modelBuildProgress: the sim's progress / BUILD_WORK, the footing stones
//   already as the wood is hauled): the walls log by
//   log, door and windows, the skirts, the crown and the lantern.
// - Fire: burn darkens; charred blackens and sinks the roof; caving in takes
//   the parts away from the top down (collapseProgress), each with dust.
// - Picking, effects and the selection ring use the box round the model
//   (`draw` returns its width, height, base and a picture-point mapping).

import * as THREE from 'three';
import type { BuildingModel } from './building';
import { BUILDING_MODELS } from './registry';
import { loadModelAtlas, type ModelAtlas } from './atlas';
import {
  applyPixelLook, MODEL_LAYER, modelMaterials, useAtlas, useModelPass, type ModelMeshKind,
} from './pixelLook';
import { TRIBE_LINEAR } from '../proxy/material';
import { BUILDING_DRAW_SCALE, drawScaleOf } from '../buildingScale';
import { BUILD_WORK, LODGE_LEVEL } from '../../sim/lodges';
import type { SunShadow } from '../sunShadow';

/** The seed every in-game Lodge is built from (one shared model). */
export const MODEL_LODGE_SEED = 1;
/** Build progress when the hauled wood is all in: the footing stones (aOrder 0..0.1) are down. */
export const STONES_DONE = 0.11;
/** Caving in: the progress left standing when the ruin has fallen (the walls' stumps, aOrder up to the liner). */
export const COLLAPSED_PROGRESS = 0.43;
/** Dust puffs a Lodge may throw in one frame as parts drop. */
export const DROP_PUFFS_PER_FRAME = 3;
/** World units per model step for the game's grid cell and a building type's draw scale (see the header). */
export function modelWorldPerStep(cell: number, type = 'lodge'): number {
  return cell * (drawScaleOf(type) / BUILDING_DRAW_SCALE);
}

/** How far a Lodge site has come, as model build progress (0: nothing; 1: finished). */
export function modelBuildProgress(l: { built: boolean | number; phase: number; delivered: number; progress: number }, cost: number): number {
  if (l.built) return 1;
  // The sim's own share of the work (progress / BUILD_WORK) is the model's;
  // while the wood is hauled (before any work) the footing stones go down.
  const work = Math.min(1, Math.max(0, l.progress / BUILD_WORK));
  const stones = l.phase === LODGE_LEVEL ? 0 : STONES_DONE * Math.min(1, l.delivered / Math.max(1, cost));
  return Math.max(work, stones);
}

/** Caving in: lodgeLook's stand (1 standing .. 0.3 fallen) as build progress (the top parts go first). */
export function collapseProgress(stand: number): number {
  const t = Math.min(1, Math.max(0, (stand - 0.3) / 0.7));
  return COLLAPSED_PROGRESS + (1 - COLLAPSED_PROGRESS) * t;
}

/** Where a Lodge stands: origin (footprint centre on the ground), unit axes, world units per step. */
export interface LodgePlacement {
  origin: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  fwd: THREE.Vector3;
  scale: number;
}

export function newPlacement(): LodgePlacement {
  return { origin: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(), fwd: new THREE.Vector3(), scale: 1 };
}

/** The placement on the ground (as ShapesView.placement: up on the ground normal, +z along the facing). */
export function lodgePlacement(
  ground: THREE.Vector3, normal: THREE.Vector3, facing: THREE.Vector3, worldPerStep: number, out = newPlacement(),
): LodgePlacement {
  out.up.copy(normal).normalize();
  out.fwd.copy(facing).addScaledVector(out.up, -facing.dot(out.up));
  if (out.fwd.lengthSq() < 1e-10) out.fwd.set(1, 0, 0).addScaledVector(out.up, -out.up.x);
  out.fwd.normalize();
  out.right.crossVectors(out.up, out.fwd).normalize();
  out.origin.copy(ground);
  out.scale = worldPerStep;
  return out;
}

/** A model point (steps) in world space. */
export function placeToWorld(p: LodgePlacement, x: number, y: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  const k = p.scale;
  return out.copy(p.origin).addScaledVector(p.right, x * k).addScaledVector(p.up, y * k).addScaledVector(p.fwd, z * k);
}

/** The instance matrix for a placement. */
export function placementMatrix(p: LodgePlacement, out = new THREE.Matrix4()): THREE.Matrix4 {
  const k = p.scale;
  _r.copy(p.right).multiplyScalar(k);
  _u.copy(p.up).multiplyScalar(k);
  _f.copy(p.fwd).multiplyScalar(k);
  return out.makeBasis(_r, _u, _f).setPosition(p.origin);
}

const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _f = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _c = new THREE.Vector3();
const _s = new THREE.Sphere();
const _fr = new THREE.Frustum();
const _pm = new THREE.Matrix4();

/** One Lodge's look this frame. */
export interface LodgeFx {
  tribe?: number;
  progress?: number;
  burn?: number;
  charred?: boolean;
  highlight?: number;
}

/**
 * The per-instance arrays the three meshes share: 16 matrix floats, iTint
 * and iFx (4 each) per Lodge, rebuilt every frame (begin, add each Lodge
 * drawn, end). Grows by doubling, keeping what was written.
 */
export class LodgeInstances {
  cap = 0;
  count = 0;
  matrix = new Float32Array(0);
  tint = new Float32Array(0);
  fx = new Float32Array(0);
  /** The entity drawn in each slot this frame. */
  ids: number[] = [];
  /** Bumped when the arrays are reallocated (the GL attributes must be remade). */
  generation = 0;

  begin(): void {
    this.count = 0;
    this.ids.length = 0;
  }

  private grow(n: number): void {
    const cap = Math.max(8, this.cap * 2, n);
    const g = (a: Float32Array, w: number) => { const b = new Float32Array(cap * w); b.set(a.subarray(0, Math.min(a.length, cap * w))); return b; };
    this.matrix = g(this.matrix, 16);
    this.tint = g(this.tint, 4);
    this.fx = g(this.fx, 4);
    this.cap = cap;
    this.generation++;
  }

  /** Adds a Lodge; returns its slot. */
  add(id: number, matrix: THREE.Matrix4, look: LodgeFx): number {
    if (this.count + 1 > this.cap) this.grow(this.count + 1);
    const k = this.count++;
    this.ids[k] = id;
    this.matrix.set(matrix.elements, k * 16);
    const tribe = look.tribe ?? -1;
    const c = tribe >= 0 ? TRIBE_LINEAR[tribe % TRIBE_LINEAR.length] : undefined;
    this.tint[k * 4] = c?.r ?? 0;
    this.tint[k * 4 + 1] = c?.g ?? 0;
    this.tint[k * 4 + 2] = c?.b ?? 0;
    this.tint[k * 4 + 3] = c ? 1 : 0;
    this.fx[k * 4] = Math.min(1, Math.max(0, look.progress ?? 1));
    this.fx[k * 4 + 1] = Math.min(1, Math.max(0, look.burn ?? 0));
    this.fx[k * 4 + 2] = look.charred ? 1 : 0;
    this.fx[k * 4 + 3] = look.highlight ?? 0;
    return k;
  }

  /** The slot of entity `id` this frame (-1: not drawn). */
  slotOf(id: number): number {
    return this.ids.indexOf(id);
  }
}

/** What drawBuilding gets back for a modelled Lodge (world units). */
export interface ModelDrawn {
  /** The base at the front of the model (toward the camera), as the painted picture's bottom edge. */
  pos: THREE.Vector3;
  width: number;
  height: number;
  /** A picture point (fractions of the box from its top-left, as the camera sees it) on the model's front. */
  at: (fx: number, fy: number, out?: THREE.Vector3) => THREE.Vector3;
  /** Dust where parts dropped this frame (caving in). */
  drops: THREE.Vector3[];
}

export type { BuildingModel };
/** Builds a model from a seed. */
export type ModelBuilder = (seed: number) => BuildingModel;

/**
 * Which building types (the sim's type names: 'lodge', 'spear_lodge', ...)
 * have a model, and how to build it: the registry (registry.ts; the Lodge
 * and, until 11h fills them in, placeholder boxes for the rest).
 */
export const DEFAULT_MODEL_LOOKUP = (type: string): ModelBuilder | null => BUILDING_MODELS[type]?.build ?? null;

/** Replaces the lookup (tests). */
export function setModelLookup(f: (type: string) => ModelBuilder | null): void {
  lookup = f;
}

let lookup: (type: string) => ModelBuilder | null = DEFAULT_MODEL_LOOKUP;


/** The model's width across (its eaves, or its footprint's longer side). */
function eavesOf(m: BuildingModel): number {
  return m.size.eaves ?? Math.max(m.size.footprint[0], m.size.footprint[1]);
}

/** Height bins for a model's front-surface radius (effects and picking points). */
const RADIUS_BINS = 24;

/** One building type's model, its three instanced meshes and this frame's instances. */
class TypeModel {
  readonly inst = new LodgeInstances();
  readonly meshes: THREE.InstancedMesh[];
  generation = -1;
  /** Parts by assembly order, top first (for dust as they drop). */
  readonly partsByOrder: { order: number; centre: [number, number, number] }[];
  /** The farthest a part reaches from the axis in each height bin (steps): the front surface the effects sit on. */
  readonly radii = new Float32Array(RADIUS_BINS);
  /** The contact shadow's radius (steps): the widest part in the lowest bin. */
  readonly contactR: number;

  constructor(readonly type: string, readonly model: BuildingModel, group: THREE.Group) {
    this.partsByOrder = model.parts
      .map((p) => ({ order: p.order, centre: [(p.min[0] + p.max[0]) / 2, (p.min[1] + p.max[1]) / 2, (p.min[2] + p.max[2]) / 2] as [number, number, number] }))
      .sort((a, b) => b.order - a.order);
    const h = model.size.height;
    for (const p of model.parts) {
      const r = Math.max(Math.abs(p.min[0]), Math.abs(p.max[0]), Math.abs(p.min[2]), Math.abs(p.max[2]));
      const b0 = Math.max(0, Math.floor((p.min[1] / h) * RADIUS_BINS));
      const b1 = Math.min(RADIUS_BINS - 1, Math.floor((p.max[1] / h) * RADIUS_BINS));
      for (let b = b0; b <= b1; b++) this.radii[b] = Math.max(this.radii[b]!, r);
    }
    this.contactR = this.radii[0]!;
    const kinds: [THREE.BufferGeometry, ModelMeshKind][] = [[model.solid, 'solid'], [model.feathers, 'feathers'], [model.cloth, 'cloth']];
    this.meshes = kinds.map(([geo, kind]) => {
      const mats = modelMaterials(kind);
      const mesh = new THREE.InstancedMesh(geo, mats.colour, 1);
      mesh.userData.modelMaterials = mats;
      mesh.layers.enable(MODEL_LAYER);
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.count = 0;
      mesh.name = `model:${type}:${kind}`;
      group.add(mesh);
      return mesh;
    });
  }

  /** The front surface's distance from the axis at a model height (steps). */
  frontRadius(y: number): number {
    const b = Math.floor((y / this.model.size.height) * RADIUS_BINS);
    return this.radii[Math.min(RADIUS_BINS - 1, Math.max(0, b))]!;
  }

  /** Uploads this frame's instances (all three meshes share the attributes). */
  upload(): void {
    const n = this.inst.count;
    if (this.generation !== this.inst.generation) {
      this.generation = this.inst.generation;
      const mk = (a: Float32Array, w: number) => new THREE.InstancedBufferAttribute(a, w).setUsage(THREE.DynamicDrawUsage);
      const mat = mk(this.inst.matrix, 16), tint = mk(this.inst.tint, 4), fx = mk(this.inst.fx, 4);
      for (const mesh of this.meshes) {
        mesh.instanceMatrix = mat;
        mesh.geometry.setAttribute('iTint', tint);
        mesh.geometry.setAttribute('iFx', fx);
      }
    }
    for (const mesh of this.meshes) {
      mesh.count = n;
      mesh.visible = n > 0;
    }
    if (n === 0) return;
    const g = this.meshes[0]!.geometry;
    for (const a of [this.meshes[0]!.instanceMatrix, g.getAttribute('iTint'), g.getAttribute('iFx')] as THREE.InstancedBufferAttribute[]) {
      a.needsUpdate = true;
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * a.itemSize);
    }
  }

  /** How many of this frame's instances a sphere round each puts inside the frustum. */
  countVisible(fr: THREE.Frustum): number {
    const { size } = this.model;
    const r = Math.max(eavesOf(this.model), size.height);
    let v = 0;
    for (let k = 0; k < this.inst.count; k++) {
      _m.fromArray(this.inst.matrix, k * 16);
      _c.set(0, size.height * 0.5, 0).applyMatrix4(_m);
      _s.set(_c, r * _m.getMaxScaleOnAxis());
      if (fr.intersectsSphere(_s)) v++;
    }
    return v;
  }
}

/** Where a modelled building was placed this frame, and as what type. */
export type ModelPlaced = LodgePlacement & { type: string };

/**
 * The modelled buildings: per type (the lookup) one model and three
 * InstancedMeshes, built the first time a building of that type is drawn.
 */
export class ModelBuildingView {
  readonly group = new THREE.Group();
  /** Where each building was last placed (for its light pools, smoke and contact shadow). */
  readonly placed = new Map<number, ModelPlaced>();
  /** Visible this frame (inside the camera's view): the outline pass runs only when this is above 0. */
  visible = 0;
  atlas: ModelAtlas | null = null;
  private readonly types = new Map<string, TypeModel | null>();
  private loading: Promise<void> | null = null;
  private lastProgress = new Map<number, number>();

  constructor() {
    this.group.name = 'modelBuildings';
  }

  /** Whether the atlas is loaded (until then the painted buildings show). */
  get ready(): boolean {
    return !!this.atlas;
  }

  /** Loads the shared atlas (once). */
  load(): Promise<void> {
    if (this.loading) return this.loading;
    this.loading = (typeof document === 'undefined' ? Promise.resolve(null) : loadModelAtlas()).then((a) => {
      if (!a) return;
      useAtlas(a);
      applyPixelLook(a);
      this.atlas = a;
    });
    return this.loading;
  }

  /** The type's model and meshes, built on first use; null when the type has no model. */
  private typeModel(type: string): TypeModel | null {
    let t = this.types.get(type);
    if (t === undefined) {
      const build = lookup(type);
      t = build ? new TypeModel(type, build(MODEL_LODGE_SEED), this.group) : null;
      this.types.set(type, t);
    }
    return t;
  }

  /** Whether buildings of this type are drawn modelled (it has a model). */
  has(type: string): boolean {
    return !!this.typeModel(type);
  }

  /** The type's model (built if need be), or null. */
  modelOf(type: string): BuildingModel | null {
    return this.typeModel(type)?.model ?? null;
  }

  /** The type's three meshes (solid, feathers, cloth). */
  meshesOf(type: string): readonly THREE.InstancedMesh[] {
    return this.typeModel(type)?.meshes ?? [];
  }

  /** The type's instance arrays this frame. */
  instancesOf(type: string): LodgeInstances | null {
    return this.typeModel(type)?.inst ?? null;
  }

  /** The type's contact shadow radius (steps). */
  contactR(type: string): number {
    return this.typeModel(type)?.contactR ?? 1;
  }

  begin(): void {
    for (const t of this.types.values()) t?.inst.begin();
  }

  /**
   * Draws one building of a modelled type this frame. `camera` sets which
   * way the picture-point box faces (for effects and picking).
   */
  draw(
    type: string, id: number, ground: THREE.Vector3, normal: THREE.Vector3, facing: THREE.Vector3, camera: THREE.Camera, cell: number, look: LodgeFx,
  ): ModelDrawn {
    const t = this.typeModel(type)!;
    const m = t.model;
    let p = this.placed.get(id);
    if (!p) this.placed.set(id, (p = { ...newPlacement(), type }));
    p.type = type;
    lodgePlacement(ground, normal, facing, modelWorldPerStep(cell, type), p);
    t.inst.add(id, placementMatrix(p, _m), look);
    const k = p.scale;
    // The box the camera sees: across the screen and up the ground normal.
    const up = p.up.clone();
    const toCam = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).negate();
    toCam.addScaledVector(up, -toCam.dot(up));
    if (toCam.lengthSq() < 1e-10) toCam.copy(p.fwd);
    toCam.normalize();
    const across = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    across.addScaledVector(up, -across.dot(up)).normalize();
    const eaves = eavesOf(m);
    const width = eaves * k;
    const height = m.size.height * k;
    const origin = p.origin.clone();
    const pos = origin.clone().addScaledVector(toCam, t.contactR * k);
    const at = (fx: number, fy: number, out = new THREE.Vector3()) => {
      const x = (fx - 0.5) * eaves;
      const y = (1 - fy) * m.size.height;
      const r = t.frontRadius(y);
      const z = Math.sqrt(Math.max(0, r * r - x * x));
      return out.copy(origin).addScaledVector(across, x * k).addScaledVector(up, y * k).addScaledVector(toCam, z * k);
    };
    // Dust where parts dropped since the last frame (caving in: progress falling).
    const drops: THREE.Vector3[] = [];
    const now = look.progress ?? 1;
    const was = this.lastProgress.get(id);
    if (was !== undefined && now < was - 1e-4) {
      for (const part of t.partsByOrder) {
        if (drops.length >= DROP_PUFFS_PER_FRAME) break;
        if (part.order <= was && part.order > now) drops.push(placeToWorld(p, part.centre[0], part.centre[1] * 0.5, part.centre[2]));
      }
    }
    this.lastProgress.set(id, now);
    return { pos, width, height, at, drops };
  }

  /** Forget a building (gone from the world). */
  forget(id: number): void {
    this.placed.delete(id);
    this.lastProgress.delete(id);
  }

  /** Uploads this frame's instances; counts those inside the camera's view. */
  end(camera?: THREE.Camera): void {
    if (camera) {
      camera.updateMatrixWorld();
      _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      _fr.setFromProjectionMatrix(_pm);
    }
    this.visible = 0;
    for (const t of this.types.values()) {
      if (!t) continue;
      t.upload();
      if (camera) this.visible += t.countVisible(_fr);
    }
  }

  /** Buildings drawn this frame (all types). */
  get drawn(): number {
    let n = 0;
    for (const t of this.types.values()) n += t?.inst.count ?? 0;
    return n;
  }

  /** Triangles per building of a type (solid, feathers, cloth together). */
  trianglesOf(type: string): number {
    return this.meshesOf(type).reduce((t, m) => t + (m.geometry.getIndex()?.count ?? 0) / 3, 0);
  }

  /** Draws the buildings' depth from the sun (after end, before the main render). */
  renderShadow(renderer: THREE.WebGLRenderer, sun: SunShadow, clear: boolean): void {
    useModelPass(this.group, 'depth');
    sun.render(renderer, this.group, clear);
    useModelPass(this.group, 'colour');
  }
}

let active: ModelBuildingView | null = null;

/** The game's view (set by game.ts), or null. */
export function modelBuildings(): ModelBuildingView | null {
  return active;
}

export function setModelBuildings(v: ModelBuildingView | null): void {
  active = v;
}
