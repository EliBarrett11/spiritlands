// Stage 11e (C), reworked in stage 11f (K): draws the baked v6 buildings in
// the Shapes look, and registers itself as that look's drawer (buildings3d.ts).
//
// One InstancedMesh per building type and quality (High: the baked `high`
// mesh and 2048² atlas, Low: the `low` mesh and 1024² atlas). A type's files
// load the first time one of its buildings is drawn (library.ts); until then
// the flat picture shows.
//
// Placement (placement()): the proxy origin (the footprint centre) on the
// lowest ground under the footprint, standing along the ground normal, as
// big as the flat picture (world per proxy unit = perPx / the flat picture's
// sheet px per frame px × the front view's scale), keeping the building's own
// facing (the Dock may turn 180°, `flipFacing`). Stage 11f: every building is
// Fixed (Follow and the camera-facing Campfire are gone): the picture is
// baked onto the shape, so nothing depends on the camera.
//
// Section 6 of the stage 11e contract (for part D): worldAnchor, setRise,
// setBurn and setBalloonHidden, exported at the bottom; they act on the view
// that last registered.

import * as THREE from 'three';
import {
  type BuildingDraw, type BuildingDrawer, type PicturePoint, registerBuildingDrawer, UPGRADES,
} from '../buildings3d';
import {
  BUILDING_RELIEF_V6, type Library6, type Lod, type Type6, ensureType, pictureToProxy,
} from './library';
import { BUMP_V6, PENNANT_SWAY_V6, TRIBE_LINEAR, createShape6Material } from './material';
import type { Proxy6 } from './v6';
import type { SunShadow } from '../sunShadow';

/** Buildings drawn flat in the game even in Shapes (none: the Spirit Circle is 3D). */
export const SHAPES_FLAT_IN_GAME: readonly string[] = [];
/**
 * Line the shape's front edge up with the flat picture's bottom edge, as 11c
 * did. Off in 11e: B fits each proxy's origin to the footprint centre, which
 * is where the sim's footprint (and the Spirit Circle's prayer ring) is.
 */
export const ORIGIN_LINEUP = false;

// 11f(K): stand-in for part R's rules6.spiritCircleScale(proxy, cell); swap on merge.
/** The Spirit Circle's stones reach this many typical steps from its centre (Part 3). */
export const SPIRIT_STONES_STEPS = 1.7;
/** A typical step in cells at n = 64 (11e D's typicalStep). */
export const STEP_CELLS = 1.02;
/** World units per proxy unit for the Spirit Circle: its stones at SPIRIT_STONES_STEPS from the centre. */
export function spiritCircleScaleStandIn(proxy: Proxy6, cell: number): number {
  const r = proxy.extra?.stoneRadius ?? proxy.extra?.prayerRing?.stoneOuterR ?? 261;
  return (SPIRIT_STONES_STEPS * STEP_CELLS * cell) / r;
}

/** A shape placed in the world: origin and unit axes, world units per proxy unit, collapse. */
export interface ShapePlacement {
  origin: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  fwd: THREE.Vector3;
  scale: number;
  /** Squash: across (x and z) and up. */
  sx: number;
  sy: number;
}

export interface ShapeLook {
  tribe?: number;
  highlight?: number;
  opacity?: number;
  char?: number;
  grey?: number;
  normal?: THREE.Vector3;
}

/** Part D's per-building state (section 6). */
export interface Shape6State {
  /** 0..1 risen (1: standing; the default). */
  rise: number;
  /** 0..1 burnt. */
  burn: number;
  charred: boolean;
  balloonHidden: boolean;
}

interface Slot {
  mesh: THREE.InstancedMesh;
  mat: THREE.ShaderMaterial;
  depthMat: THREE.ShaderMaterial;
  cap: number;
  count: number;
  /** Per instance, 4 floats each. */
  attrs: Record<string, Float32Array>;
}

interface TypeMesh {
  t: Type6;
  slots: Partial<Record<Lod, Slot>>;
  /** World units per proxy unit of the last instance (bump). */
  scale: number;
}

const INST = ['iTint', 'iFx', 'iGround', 'iFx2'] as const;

const _m = new THREE.Matrix4();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _f = new THREE.Vector3();
const _g = new THREE.Vector3();

function growArray(a: Float32Array | undefined, n: number): Float32Array {
  const b = new Float32Array(n);
  if (a) b.set(a.subarray(0, Math.min(a.length, n)));
  return b;
}

export class ShapesView implements BuildingDrawer {
  readonly group = new THREE.Group();
  private types = new Map<string, TypeMesh>();
  /** Low quality: the coarser bins. */
  low = false;
  /** Off: nothing claimed (the flat pictures show). */
  enabled = true;
  /** Debug: the relief amount (null: BUILDING_RELIEF_V6, or 0 with the relief upgrade off). */
  forceRelief: number | null = null;
  /** Debug: the baked picture without light (1), or the atlas UV as colour (2, the stability test). */
  unlit: boolean | number = false;
  /** The sun shadow pass, if the game has one. */
  shadow: SunShadow | null = null;
  /** Part D's state per building id (section 6). */
  readonly state = new Map<number, Shape6State>();
  /** Where each building was last drawn (for worldAnchor). */
  private placed = new Map<number, { t: Type6; p: ShapePlacement }>();
  private unregister: (() => void) | null = null;

  constructor(readonly lib: Library6) {
    this.group.name = 'shapes6';
    for (const t of lib.values()) this.types.set(t.id, { t, slots: {}, scale: 0.01 });
  }

  /** Registers as the Shapes look's drawer, and as the target of the section 6 exports. */
  register(): void {
    this.unregister?.();
    this.unregister = registerBuildingDrawer('shapes', this);
    active = this;
  }

  dispose(): void {
    this.unregister?.();
    if (active === this) active = null;
    for (const tm of this.types.values()) {
      for (const s of Object.values(tm.slots)) {
        s.mesh.dispose();
        s.mat.dispose();
        s.depthMat.dispose();
      }
    }
  }

  has(id: string): boolean {
    return this.types.has(id);
  }

  type(id: string): Type6 | undefined {
    return this.lib.get(id);
  }

  get lod(): Lod {
    return this.low ? 'low' : 'high';
  }

  relief(): number {
    return this.forceRelief ?? (UPGRADES.relief ? BUILDING_RELIEF_V6 : 0);
  }

  /** Types the game leaves flat even in Shapes. */
  flatInGame = new Set(SHAPES_FLAT_IN_GAME);

  /** Whether this type is loaded for the current quality (starts loading it if not). */
  ready(id: string): boolean {
    const t = this.lib.get(id);
    return !!t && ensureType(t, this.lod, this.relief());
  }

  claims(b: BuildingDraw): boolean {
    return this.enabled && this.types.has(b.art) && !this.flatInGame.has(b.art) && this.ready(b.art);
  }

  castsShadows(): boolean {
    return !!this.shadow?.on;
  }

  begin(): void {
    for (const tm of this.types.values()) for (const s of Object.values(tm.slots)) s.count = 0;
  }

  /** World units per sim step (the grid cell), if the game set it: for scales B gives in steps. */
  cell = 0;

  /**
   * World units per proxy unit for a flat-picture scale (world units per
   * frame px). The Spirit Circle, once the cell size is known, is scaled from
   * Elliott's art: its stones about 1.7 steps from the centre (stage 11f).
   */
  scaleOf(t: Type6, perPx: number): number {
    if (t.id === 'spirit_circle' && this.cell > 0) return spiritCircleScaleStandIn(t.proxy, this.cell); // 11f(K): rules6.spiritCircleScale on merge
    return (perPx / t.flatRawPerPx) * (t.proxy.views[0]!.scale || 1);
  }

  /**
   * How far (proxy units, along the facing) the origin moves so that, seen
   * from the front view, the shape's ground line in front is where the flat
   * picture's bottom edge is (`frontPx` frame px in front of the middle).
   */
  originShift(t: Type6, frontPx: number): number {
    if (!ORIGIN_LINEUP) return 0;
    const v = t.proxy.views[0]!;
    const s = v.scale || 1;
    const th = (v.pitchDeg * Math.PI) / 180;
    const zBottom = (t.flatCrop[3] - v.anchor[1]) / (s * Math.sin(th));
    return (frontPx * t.flatRawPerPx) / s - zBottom;
  }

  /** Works out where a shape stands (see the header). */
  placement(
    t: Type6, ground: THREE.Vector3, normal: THREE.Vector3, facing: THREE.Vector3, camera: THREE.Camera,
    perPx: number, frontPx: number, stand = 1, settle = 1, out?: ShapePlacement,
  ): ShapePlacement {
    const o = out ?? { origin: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(), fwd: new THREE.Vector3(), scale: 1, sx: 1, sy: 1 };
    const up = o.up.copy(normal).normalize();
    // Towards the viewer on the ground.
    _g.setFromMatrixColumn(camera.matrixWorld, 1).negate();
    _g.addScaledVector(up, -_g.dot(up));
    if (_g.lengthSq() < 1e-10) _g.subVectors(camera.position, ground).addScaledVector(up, -_g.dot(up));
    _g.normalize();
    _f.copy(facing).addScaledVector(up, -facing.dot(up));
    if (_f.lengthSq() < 1e-10) _f.copy(_g);
    _f.normalize();
    if (t.proxy.flipFacing) _f.negate();
    o.fwd.copy(_f);
    o.right.crossVectors(up, o.fwd).normalize();
    o.scale = this.scaleOf(t, perPx);
    o.origin.copy(ground).addScaledVector(o.fwd, this.originShift(t, frontPx) * o.scale);
    o.sx = 1 + (1 - stand) * 0.25;
    o.sy = stand * settle;
    return o;
  }

  private slot(tm: TypeMesh, lod: Lod): Slot | null {
    let s = tm.slots[lod];
    if (s) return s;
    const t = tm.t;
    const geo = t.geos[lod];
    const colour = t.colour[lod], maps = t.maps[lod];
    if (!geo || !colour) return null;
    const balloonParts = t.proxy.anchors?.balloon?.parts ?? (t.parts.has('balloon') ? [t.parts.get('balloon')!] : []);
    const balloonPart = balloonParts[0] ?? -1;
    let balloonCentre: [number, number, number] = [0, 0, 0];
    if (balloonPart >= 0) {
      const m = t.meshes[lod]!;
      let n = 0, x = 0, y = 0, z = 0, y0 = Infinity;
      for (let i = 0; i < m.vertexCount; i++) {
        if (Math.round(m.data[i * 12 + 9]!) !== balloonPart) continue;
        x += m.data[i * 12]!; y += m.data[i * 12 + 1]!; z += m.data[i * 12 + 2]!; n++;
        y0 = Math.min(y0, m.data[i * 12 + 1]!);
      }
      if (n) balloonCentre = [x / n, y0, z / n];
    }
    const size = lod === 'high' ? t.baked.atlas.size : t.baked.atlas.low;
    const opts = { colour, maps: maps ?? null, atlasW: size, atlasH: size, balloonParts, balloonCentre };
    const mat = createShape6Material(opts);
    const depthMat = createShape6Material(opts, true);
    const mesh = new THREE.InstancedMesh(geo, mat, 1);
    mesh.name = `shape6:${t.id}:${lod}`;
    mesh.frustumCulled = false;
    mesh.count = 0;
    this.group.add(mesh);
    s = { mesh, mat, depthMat, cap: 0, count: 0, attrs: {} };
    tm.slots[lod] = s;
    return s;
  }

  /** Grows an instanced mesh's capacity (keeping its matrices) and its instance attributes. */
  private grow(mesh: THREE.InstancedMesh, attrs: Record<string, Float32Array>, names: readonly string[], cap: number, n: number): THREE.InstancedMesh {
    const ncap = Math.max(8, cap * 2, n);
    const out = new THREE.InstancedMesh(mesh.geometry, mesh.material, ncap);
    out.frustumCulled = false;
    out.name = mesh.name;
    out.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    out.instanceMatrix.array.set(mesh.instanceMatrix.array.subarray(0, Math.min(cap, ncap) * 16));
    for (const name of names) {
      attrs[name] = growArray(attrs[name], ncap * 4);
      const a = new THREE.InstancedBufferAttribute(attrs[name]!, 4);
      a.setUsage(THREE.DynamicDrawUsage);
      out.geometry.setAttribute(name, a);
    }
    this.group.remove(mesh);
    this.group.add(out);
    mesh.dispose();
    return out;
  }

  /** Adds one building this frame (`id`: its entity, for part D's state and worldAnchor). */
  add(t: Type6, p: ShapePlacement, look: ShapeLook = {}, id?: number): void {
    const tm = this.types.get(t.id);
    if (!tm || !ensureType(t, this.lod, this.relief())) return;
    const s = this.slot(tm, this.lod);
    if (!s) return;
    if (s.count + 1 > s.cap) {
      const cap = Math.max(8, s.cap * 2, s.count + 1);
      s.mesh = this.grow(s.mesh, s.attrs, INST, s.cap, cap);
      s.cap = cap;
    }
    const k = s.count++;
    const sc = p.scale;
    _r.copy(p.right).multiplyScalar(sc * p.sx);
    _u.copy(p.up).multiplyScalar(sc * p.sy);
    _f.copy(p.fwd).multiplyScalar(sc * p.sx);
    _m.makeBasis(_r, _u, _f).setPosition(p.origin);
    s.mesh.setMatrixAt(k, _m);
    tm.scale = sc;
    const tribe = look.tribe ?? -1;
    const c = tribe >= 0 ? TRIBE_LINEAR[tribe % TRIBE_LINEAR.length]! : null;
    const st = id !== undefined ? this.state.get(id) : undefined;
    const n = look.normal ?? p.up;
    const vals: Record<string, number[]> = {
      iTint: [c?.r ?? 0, c?.g ?? 0, c?.b ?? 0, c ? 1 : 0],
      iFx: [look.highlight ?? 0, look.opacity ?? 1, look.char ?? 0, look.grey ?? 0],
      iGround: [n.x, n.y, n.z, t.topY],
      iFx2: [st?.rise ?? 1, st?.burn ?? 0, st?.charred ? 1 : 0, st?.balloonHidden ? 1 : 0],
    };
    for (const name of INST) s.attrs[name]!.set(vals[name]!, k * 4);
    if (id !== undefined) {
      let pl = this.placed.get(id);
      if (!pl) this.placed.set(id, (pl = { t, p: { origin: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(), fwd: new THREE.Vector3(), scale: 1, sx: 1, sy: 1 } }));
      pl.t = t;
      pl.p.origin.copy(p.origin); pl.p.right.copy(p.right); pl.p.up.copy(p.up); pl.p.fwd.copy(p.fwd);
      pl.p.scale = p.scale; pl.p.sx = p.sx; pl.p.sy = p.sy;
    }
  }

  /** The draw for the entity view: places the shape and returns where picture points land on it. */
  draw(b: BuildingDraw): PicturePoint | void {
    const t = this.lib.get(b.art);
    if (!t || !b.ground || !b.normal || !b.facing || !b.camera || b.perPx === undefined) return;
    const p = this.placement(t, b.ground, b.normal, b.facing, b.camera, b.perPx, b.frontPx ?? 0, b.stand ?? 1, b.settle ?? 1);
    this.add(t, p, { tribe: b.tribe, highlight: b.highlight, opacity: b.opacity, char: b.char, grey: b.grey, normal: b.normal }, b.id);
    return this.pictureAt(t, p);
  }

  /** Where a picture point (flat frame fractions from the top-left) lies on a placed shape. */
  pictureAt(t: Type6, p: ShapePlacement): PicturePoint {
    const origin = p.origin.clone(), right = p.right.clone(), up = p.up.clone(), fwd = p.fwd.clone();
    const { scale, sx, sy } = p;
    return (fx, fy, out = new THREE.Vector3()) => {
      const q = pictureToProxy(t, fx, fy);
      return out.copy(origin).addScaledVector(right, q[0] * scale * sx).addScaledVector(up, q[1] * scale * sy).addScaledVector(fwd, q[2] * scale * sx);
    };
  }

  /** A proxy-space point of a placed building in world space. */
  toWorld(p: ShapePlacement, q: readonly number[], out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(p.origin).addScaledVector(p.right, q[0]! * p.scale * p.sx).addScaledVector(p.up, q[1]! * p.scale * p.sy)
      .addScaledVector(p.fwd, q[2]! * p.scale * p.sx);
  }

  /** Where building `id` was last drawn, if it was. */
  placedOf(id: number): { t: Type6; p: ShapePlacement } | undefined {
    return this.placed.get(id);
  }

  /** Uploads this frame's instances and sets the live uniforms. */
  end(_camera?: THREE.Camera): void {
    for (const tm of this.types.values()) {
      for (const [lod, s] of Object.entries(tm.slots) as [Lod, Slot][]) {
        const geo = tm.t.geos[lod];
        if (geo && s.mesh.geometry !== geo && s.count > 0) {
          // Re-baked (relief changed): the instance attributes move to the new geometry.
          for (const name of INST) geo.setAttribute(name, s.mesh.geometry.getAttribute(name));
          s.mesh.geometry = geo;
        }
        s.mesh.count = s.count;
        s.mesh.visible = s.count > 0;
        if (s.count === 0) continue;
        s.mesh.instanceMatrix.needsUpdate = true;
        for (const name of INST) {
          const a = s.mesh.geometry.getAttribute(name) as THREE.InstancedBufferAttribute | undefined;
          if (a) a.needsUpdate = true;
        }
        for (const mat of [s.mat, s.depthMat]) {
          const u = mat.uniforms;
          // uBump: world units of height per unit of the bump map.
          u.uBump!.value = UPGRADES.bump ? BUMP_V6 * tm.scale : 0;
          u.uGlow!.value = UPGRADES.living ? 1 : 0;
          u.uSway!.value = UPGRADES.living ? 1 : 0;
          u.uSwayV!.value = UPGRADES.living ? PENNANT_SWAY_V6 : 0;
          u.uUnlit!.value = Number(this.unlit);
          u.uBalloonLife!.value = UPGRADES.living ? 1 : 0;
        }
      }
    }
  }

  /** Draws the shapes' depth from the sun (call after end, before the main render). */
  renderShadow(renderer: THREE.WebGLRenderer, sun: SunShadow): void {
    const swap = (depth: boolean) => {
      for (const tm of this.types.values()) {
        for (const s of Object.values(tm.slots)) {
          s.mesh.material = depth ? s.depthMat : s.mat;
        }
      }
    };
    swap(true);
    sun.render(renderer, this.group);
    swap(false);
  }

  /** Instances drawn this frame (all types). */
  get drawn(): number {
    let n = 0;
    for (const tm of this.types.values()) for (const s of Object.values(tm.slots)) n += s.count;
    return n;
  }

  /** Triangles per instance of a type at the current quality (0 until loaded). */
  triangles(id: string): number {
    const g = this.lib.get(id)?.geos[this.lod];
    return g ? (g.getIndex()?.count ?? 0) / 3 : 0;
  }

  /** Part D's state of a building (created on first use). */
  stateOf(id: number): Shape6State {
    let s = this.state.get(id);
    if (!s) this.state.set(id, (s = { rise: 1, burn: 0, charred: false, balloonHidden: false }));
    return s;
  }

  /** Forget a building (gone from the world). */
  forget(id: number): void {
    this.state.delete(id);
    this.placed.delete(id);
  }
}

// ---------------------------------------------------------------------------
// Section 6: exports for part D

let active: ShapesView | null = null;

/** The Shapes view the exports act on (the one that registered last). */
export function activeShapes(): ShapesView | null {
  return active;
}

type LodgeRef = number | { id: number };
const idOf = (l: LodgeRef) => (typeof l === 'number' ? l : l.id);

/**
 * A proxy anchor of a building in world space, where it was last drawn:
 * 'stand' (Tower platform), 'slipEnd' (Dock), 'door', or 'smoke:k',
 * 'fires:k', 'pools:k' (k from 0; a bare 'smoke' is 'smoke:0'). Null if the
 * building has not been drawn as a shape, or has no such anchor.
 */
export function worldAnchor(lodge: LodgeRef, name: string, out = new THREE.Vector3()): THREE.Vector3 | null {
  const pl = active?.placedOf(idOf(lodge));
  if (!pl) return null;
  const a = pl.t.proxy.anchors;
  if (!a) return null;
  const [key, idx] = name.split(':');
  let q: readonly unknown[] | undefined;
  if (key === 'stand' || key === 'slipEnd' || key === 'door') q = a[key];
  else if (key === 'smoke' || key === 'fires' || key === 'pools') q = a[key]?.[Number(idx ?? 0)];
  if (!q || q.length < 3) return null;
  return active!.toWorld(pl.p, q as number[], out);
}

/** Clip a building from the ground up while it rises (t01: 0 nothing shows, 1 all of it). */
export function setRise(lodgeId: number, t01: number): void {
  if (active) active.stateOf(lodgeId).rise = Math.max(0, Math.min(1, t01));
}

/** Burning: darken towards charcoal by `level01` with glowing cracks; `charred`: fully dark, the roof partly sunk. */
export function setBurn(lodgeId: number, level01: number, charred: boolean): void {
  if (!active) return;
  const s = active.stateOf(lodgeId);
  s.burn = Math.max(0, Math.min(1, level01));
  s.charred = charred;
}

/** The Balloon Lodge: hide the painted balloon and basket (while a built balloon waits on the ground). */
export function setBalloonHidden(lodgeId: number, hidden: boolean): void {
  if (active) active.stateOf(lodgeId).balloonHidden = hidden;
}
