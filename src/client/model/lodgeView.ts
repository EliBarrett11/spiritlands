// Stage 11g (G), 11h (H): the modelled buildings in the game.
//
// Every building (each sim type, the Spirit Circle, the Campfire) is drawn
// here; EntityView.drawBuilding hands each one over by its type (the
// registry's key, registry.ts).
//
// - Instancing, per draw key (a type, or a variant of it: `type|hide` with
//   its hideable parts dropped, `type|low` the far, simpler version): one
//   model (its builder at MODEL_LODGE_SEED), three InstancedMeshes (solid,
//   feathers, cloth; the far version is one merged solid mesh). They share
//   one instance matrix attribute and one iTint / iFx / iFx2 attribute each,
//   so a building is one slot written once a frame; `LodgeInstances` keeps
//   that bookkeeping (it needs no GL, so the tests run it on the CPU).
//   iTint: the tribe colour (linear) and 1, or 0 for none.
//   iFx: build progress (parts whose aOrder is above it are not drawn), burn
//   (0..1, darkens, glowing edges), charred (1: black, the roof sunk), highlight.
//   iFx2: grey (remembered under fog), part motion band (falling > 0,
//   assembling < 0), opacity (a ruin fading), the model's height.
// - Placement (lodgePlacement): the footprint centre on the lowest ground
//   under it, up along the ground normal, the model's +z (its door) along the
//   sim's facing, x = up × front. One model step is one grid step (the door
//   rule: every door one Kin tall); `?bscale=` scales them for comparison shots.
// - Building sites: the parts appear in assembly order as the site goes up
//   (modelBuildProgress: the sim's progress / BUILD_WORK, the footing stones
//   already as the wood is hauled), the newest settling into place.
// - Fire: burn darkens with glowing edges; charred blackens and sinks the
//   roof; caving in drops the parts in order from the top (collapseProgress),
//   each with dust.
// - Picking, effects and the selection ring use the box round the model
//   (`draw` returns its width, height, base and a picture-point mapping).

import * as THREE from 'three';
import type { BuildingModel } from './building';
import { BUILDING_MODELS } from './registry';
import { VEHICLE_MODELS } from './vehicles/registry';
import { loadModelAtlas, type ModelAtlas } from './atlas';
import {
  applyPixelLook, MODEL_LAYER, modelMaterials, useAtlas, useModelPass, type ModelMeshKind,
} from './pixelLook';
import { TRIBE_LINEAR } from './light';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { withoutParts } from './buildings/balloon_lodge';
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
export function modelWorldPerStep(cell: number, _type = 'lodge'): number {
  return cell * MODEL_SCALE;
}

/** A debug size factor (`?bscale=0.8`) for comparison shots; 1 is the door rule. */
export const MODEL_SCALE = (() => {
  if (typeof location === 'undefined') return 1;
  const q = Number(new URLSearchParams(location.search).get('bscale'));
  return q > 0 && q <= 2 ? q : 1;
})();

/** Collapse: how far (of the assembly order) the falling parts trail the progress (they drop, then vanish). */
export const FALL_BAND = 0.12;
/** A site going up: the newest parts (this far of the order behind the progress) settle down into place. */
export const SETTLE_BAND = 0.06;
/**
 * 11h(H): the far version. Beyond this camera distance (in grid steps) a
 * building is drawn as its simpler model: parts smaller than LOW_DETAIL_MIN
 * (their box's longest side, steps) dropped and the three meshes merged
 * into one (no sway). About the game's mid zoom.
 */
export const LOW_DETAIL_CELLS = 55;
export const LOW_DETAIL_MIN = 0.14;
/** Part kinds kept in the far version whatever their size (they carry light or are the point). */
const LOW_KEEP = /lantern|window|door|lintel|flame|crown|gem/i;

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
  /** 11h(H): greyed (a building remembered under the fog), 0..1. */
  grey?: number;
  /** 11h(H): part motion: > 0 falling (caving in), < 0 assembling (a site). */
  band?: number;
  /** 11h(H): opacity (a ruin fading), dithered. */
  opacity?: number;
  /** 11h(H): its hideable parts hidden (a built balloon or canoe waits at it). */
  hide?: boolean;
  /** 11h(H): always the full model (the debug pages, the portraits). */
  full?: boolean;
  /** 14a: its height scaled by this (a falling balloon sags); 1 or unset: as built. */
  stretch?: number;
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
  /** 11h(H): grey, motion band, opacity, model height. */
  fx2 = new Float32Array(0);
  /** The model's height (steps), written to every slot's iFx2.w. */
  height = 2;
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
    this.fx2 = g(this.fx2, 4);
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
    this.fx2[k * 4] = Math.min(1, Math.max(0, look.grey ?? 0));
    this.fx2[k * 4 + 1] = look.band ?? 0;
    this.fx2[k * 4 + 2] = Math.min(1, Math.max(0, look.opacity ?? 1));
    this.fx2[k * 4 + 3] = this.height;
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
export const DEFAULT_MODEL_LOOKUP = (type: string): ModelBuilder | null => BUILDING_MODELS[type]?.build ?? VEHICLE_MODELS[type]?.build ?? null; // 14a: + the vehicles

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

/** The parts a model hides while a vehicle waits at it: the Balloon Lodge's balloon (`hideable`), the Dock's canoe (kind 'canoe'). */
export function hideableParts(m: BuildingModel): string[] {
  const own = (m as BuildingModel & { hideable?: string[] }).hideable;
  if (own?.length) return [...own];
  return m.parts.filter((p) => p.kind === 'canoe').map((p) => p.name);
}

/** Kinds the far version thins (every other one, when there are LOW_THIN_MIN or more): the footing stones and the feathers. */
const LOW_THIN = new Set(['stone', 'feather']);
const LOW_THIN_MIN = 4;
/** Small trimmings the far version leaves off altogether. */
const LOW_DROP = new Set(['carving', 'decal', 'charm', 'prop', 'pennant', 'bundle', 'roast']);

/**
 * The parts the far version drops (deterministic, from the model alone):
 * small ones (by their box's longest side), the trimmings (LOW_DROP), and
 * every other footing stone and feather; never lights, doors or crowns.
 */
export function lowDetailDrops(m: BuildingModel, min = LOW_DETAIL_MIN): string[] {
  const count = new Map<string, number>();
  for (const p of m.parts) count.set(p.kind, (count.get(p.kind) ?? 0) + 1);
  const seen = new Map<string, number>();
  return m.parts.filter((p) => {
    if (LOW_KEEP.test(p.name) || LOW_KEEP.test(p.kind)) return false;
    const k = seen.get(p.kind) ?? 0;
    seen.set(p.kind, k + 1);
    if (LOW_DROP.has(p.kind)) return true;
    if (LOW_THIN.has(p.kind) && (count.get(p.kind) ?? 0) >= LOW_THIN_MIN && k % 2 === 1) return true;
    const big = Math.max(p.max[0] - p.min[0], p.max[1] - p.min[1], p.max[2] - p.min[2]);
    return big < min;
  }).map((p) => p.name);
}

/**
 * 14a: the three kinds' geometries in one, each vertex carrying its kind
 * (aKind: 0 solid, 1 feathers, 2 cloth) so the 'mixed' material sways it as
 * its own mesh would and culls the solid's back faces: one draw instead of
 * three (the vehicles, many on screen at once). Null if they don't merge.
 */
export function mixedGeometry(kinds: readonly THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  const parts: THREE.BufferGeometry[] = [];
  kinds.forEach((geo, kind) => {
    if ((geo.getIndex()?.count ?? 0) === 0) return;
    const c = geo.clone();
    const n = c.getAttribute('position').count;
    c.setAttribute('aKind', new THREE.Float32BufferAttribute(new Float32Array(n).fill(kind), 1));
    parts.push(c);
  });
  if (parts.length === 0) return null;
  try { return parts.length > 1 ? mergeGeometries(parts, false) : parts[0]!; } catch { return null; }
}

/**
 * The geometries one draw key shows: the model's three, or with parts
 * dropped (withoutParts), or (far) the kept parts merged into one mesh.
 */
export function modelGeometries(m: BuildingModel, v: { hide?: readonly string[]; low?: boolean; mixed?: boolean }): [THREE.BufferGeometry, ModelMeshKind][] {
  const drop = [...(v.hide ?? []), ...(v.low ? lowDetailDrops(m) : [])];
  const g = drop.length ? withoutParts(m, drop) : { solid: m.solid, feathers: m.feathers, cloth: m.cloth };
  if (v.mixed && !v.low) {
    const mixed = mixedGeometry([g.solid, g.feathers, g.cloth]);
    if (mixed) return [[mixed, 'mixed']];
  }
  if (v.low) {
    const parts = [g.solid, g.feathers, g.cloth].filter((x) => (x.getIndex()?.count ?? 0) > 0);
    let merged: THREE.BufferGeometry | null = null;
    try { merged = parts.length > 1 ? mergeGeometries(parts, false) : parts[0] ?? g.solid; } catch { merged = null; }
    if (merged) return [[merged, 'solid']];
  }
  return [[g.solid, 'solid'], [g.feathers, 'feathers'], [g.cloth, 'cloth']];
}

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

  constructor(readonly type: string, readonly model: BuildingModel, group: THREE.Group, variant: { hide?: readonly string[]; low?: boolean; mixed?: boolean } = {}) {
    this.inst.height = model.size.height;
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
    const kinds = modelGeometries(model, variant);
    this.meshes = kinds.map(([geo, kind]) => {
      const mats = modelMaterials(kind);
      if (variant.low) mats.colour.side = THREE.DoubleSide; // (the merged far mesh holds cloth and feathers too)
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
      const mat = mk(this.inst.matrix, 16), tint = mk(this.inst.tint, 4), fx = mk(this.inst.fx, 4), fx2 = mk(this.inst.fx2, 4);
      for (const mesh of this.meshes) {
        mesh.instanceMatrix = mat;
        mesh.geometry.setAttribute('iTint', tint);
        mesh.geometry.setAttribute('iFx', fx);
        mesh.geometry.setAttribute('iFx2', fx2);
      }
    }
    for (const mesh of this.meshes) {
      mesh.count = n;
      mesh.visible = n > 0;
    }
    if (n === 0) return;
    const g = this.meshes[0]!.geometry;
    for (const a of [this.meshes[0]!.instanceMatrix, g.getAttribute('iTint'), g.getAttribute('iFx'), g.getAttribute('iFx2')] as THREE.InstancedBufferAttribute[]) {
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
export type ModelPlaced = LodgePlacement & { type: string; /** 11i(3): drawn with its hideable parts hidden (no burner glow then). */ hide?: boolean };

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
  private readonly models = new Map<string, BuildingModel | null>();
  /** 11h(H): the far version beyond LOW_DETAIL_CELLS (off: always the full model). */
  lowDetail = true;
  /** Buildings drawn as the far version this frame. */
  low = 0;
  private loading: Promise<void> | null = null;
  private lastProgress = new Map<number, number>();

  /** 11h(H): the placement ghost (its own group: never outlined, never casts a shadow). */
  readonly ghost: ModelGhost;

  constructor() {
    this.group.name = 'modelBuildings';
    this.ghost = new ModelGhost((t) => this.baseModel(t));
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
  private typeModel(key: string): TypeModel | null {
    let t = this.types.get(key);
    if (t === undefined) {
      const [type, ...flags] = key.split('|') as [string, ...string[]];
      const model = this.baseModel(type);
      const variant = {
        hide: flags.includes('hide') && model ? hideableParts(model) : undefined, low: flags.includes('low'),
        mixed: type in VEHICLE_MODELS, // 14a: a vehicle is one mesh (one draw a pass)
      };
      t = model ? new TypeModel(key, model, this.group, variant) : null;
      this.types.set(key, t);
    }
    return t;
  }

  /** One model per type (seed MODEL_LODGE_SEED), shared by its draw keys. */
  private baseModel(type: string): BuildingModel | null {
    let m = this.models.get(type);
    if (m === undefined) {
      const build = lookup(type);
      m = build ? build(MODEL_LODGE_SEED) : null;
      this.models.set(type, m);
    }
    return m;
  }

  /** The draw key for a type and its state: `type`, `type|hide`, `type|low`, `type|hide|low`. */
  static keyOf(type: string, hide: boolean, low: boolean): string {
    return type + (hide ? '|hide' : '') + (low ? '|low' : '');
  }

  /** Every draw key made so far (tests, the perf caption). */
  get keys(): string[] {
    return [...this.types.keys()].filter((k) => this.types.get(k));
  }

  /** Whether buildings of this type are drawn modelled (it has a model). */
  has(type: string): boolean {
    return !!this.baseModel(type.split('|')[0]!);
  }

  /** The type's model (built if need be), or null. */
  modelOf(type: string): BuildingModel | null {
    return this.baseModel(type.split('|')[0]!);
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
    this.low = 0;
  }

  /**
   * 14a: places one instance of a modelled type this frame and nothing else (no
   * picking box, no dust): the vehicles and their paddles, drawn many times a
   * frame. Returns its placement (also in `placed`).
   */
  place(type: string, id: number, ground: THREE.Vector3, normal: THREE.Vector3, facing: THREE.Vector3, camera: THREE.Camera, cell: number, look: LodgeFx): LodgePlacement {
    this.placeType(type, id, ground, normal, facing, camera, cell, look);
    return this.placed.get(id)!;
  }

  private placeType(
    type: string, id: number, ground: THREE.Vector3, normal: THREE.Vector3, facing: THREE.Vector3, camera: THREE.Camera, cell: number, look: LodgeFx,
  ): TypeModel {
    // 11h(H): far away, the simpler version; with a vehicle waiting, the hideable parts dropped.
    const far = this.lowDetail && !look.full && camera.position.distanceTo(ground) > LOW_DETAIL_CELLS * cell * MODEL_SCALE;
    if (far) this.low++;
    const t = this.typeModel(ModelBuildingView.keyOf(type, !!look.hide, far))!;
    let p = this.placed.get(id);
    if (!p) this.placed.set(id, (p = { ...newPlacement(), type }));
    p.type = type;
    p.hide = !!look.hide; // 11i(3)
    lodgePlacement(ground, normal, facing, modelWorldPerStep(cell, type), p);
    placementMatrix(p, _m);
    if (look.stretch !== undefined && look.stretch !== 1) { const e = _m.elements; e[4]! *= look.stretch; e[5]! *= look.stretch; e[6]! *= look.stretch; } // 14a
    t.inst.add(id, _m, look);
    return t;
  }

  /**
   * Draws one building of a modelled type this frame. `camera` sets which
   * way the picture-point box faces (for effects and picking).
   */
  draw(
    type: string, id: number, ground: THREE.Vector3, normal: THREE.Vector3, facing: THREE.Vector3, camera: THREE.Camera, cell: number, look: LodgeFx,
  ): ModelDrawn {
    const t = this.placeType(type, id, ground, normal, facing, camera, cell, look);
    const m = t.model;
    const p = this.placed.get(id)!;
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
      if (!camera) continue;
      const n = t.countVisible(_fr);
      this.visible += n;
      // 14a: a type with nothing in view stays out of the outline pass (it still casts its shadow into view).
      for (const mesh of t.meshes) {
        if (n > 0) mesh.layers.enable(MODEL_LAYER);
        else mesh.layers.disable(MODEL_LAYER);
      }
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

// ---------------------------------------------------------------------------
// 11h(H): the placement ghost

/** The ghost's tint where the building fits, and where it doesn't (linear), and its opacity. */
export const GHOST_LOOK = { ok: new THREE.Color(0.25, 1.0, 0.35), bad: new THREE.Color(1.0, 0.2, 0.15), opacity: 0.42 } as const;

const GHOST_VERT = /* glsl */ `
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vN = normalize(mat3(modelMatrix) * normal);
    vV = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const GHOST_FRAG = /* glsl */ `
  uniform vec3 uColour;
  uniform float uOpacity;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    // (Clamped: f can come out a hair over 1, and pow() of a negative is NaN, which the bloom spreads over the whole screen.)
    float f = min(abs(dot(normalize(vN), normalize(vV))), 1.0);
    // Lit by facing the eye, with a brighter rim so the shape reads through itself.
    vec3 c = uColour * (0.45 + 0.4 * f) + uColour * pow(1.0 - f, 3.0) * 0.6;
    gl_FragColor = vec4(c, uOpacity * (0.75 + 0.25 * (1.0 - f)));
  }`;

/**
 * The building being placed: its model, see-through, tinted green where it
 * fits and red where it doesn't. One mesh per kind, its geometry swapped
 * by type (models from the view, so they are built once).
 */
export class ModelGhost {
  readonly group = new THREE.Group();
  readonly material = new THREE.ShaderMaterial({
    uniforms: { uColour: { value: new THREE.Color() }, uOpacity: { value: GHOST_LOOK.opacity } },
    vertexShader: GHOST_VERT, fragmentShader: GHOST_FRAG,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  private readonly meshes: THREE.Mesh[] = [];
  type: string | null = null;
  ok = true;

  constructor(private readonly models: (type: string) => BuildingModel | null) {
    this.group.name = 'modelGhost';
    for (let k = 0; k < 3; k++) {
      const m = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
      m.frustumCulled = false;
      m.renderOrder = 5;
      this.meshes.push(m);
      this.group.add(m);
    }
    this.group.visible = false;
  }

  /** Hide it (nothing being placed this frame). */
  begin(): void {
    this.group.visible = false;
  }

  /** Show `type` at a placement, tinted by `ok`. */
  show(type: string, p: LodgePlacement, ok: boolean): void {
    const m = this.models(type);
    if (!m) return;
    if (type !== this.type) {
      this.type = type;
      [m.solid, m.feathers, m.cloth].forEach((g, k) => { this.meshes[k]!.geometry = g; });
    }
    this.ok = ok;
    (this.material.uniforms.uColour!.value as THREE.Color).copy(ok ? GHOST_LOOK.ok : GHOST_LOOK.bad);
    placementMatrix(p, this.group.matrix);
    this.group.matrixAutoUpdate = false;
    this.group.matrixWorldNeedsUpdate = true;
    this.group.visible = true;
  }
}
