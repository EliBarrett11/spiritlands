// Stage 11e (C): the stage 11c Shapes view, kept for the 11c debug page (proxyDebug.ts) only; the game draws the v6 buildings with shapesView.ts.
// Stage 11c (Shapes): draws the building proxies, one InstancedMesh per
// building type, and registers itself as the Shapes look's drawer.
//
// Placement (place()): the proxy's origin on the lowest ground under the
// footprint (lined up with the flat picture: see originShiftRaw), standing
// along the ground's normal, as big as the flat picture. It faces the
// building's own facing (Fixed), or turns with the camera but never more
// than FOLLOW_MAX_DEG off it, so the camera always sees it within that much
// of the painted view (Follow). A building without a back picture follows
// in Fixed too. The round Spirit Circle and Campfire (no back picture) look
// the same from every side, so they always face the camera square on: from
// any side they show exactly the painted picture. Turned shapes of thin
// stones and logs came out as smeared slabs; turning a ring with the view
// is hardly seen.

import * as THREE from 'three';
import {
  type BuildingDraw, type BuildingDrawer, type PicturePoint, getTurning, registerBuildingDrawer, UPGRADES,
} from '../buildings3d';
import { type ProxyLibrary, type ProxyType, originShiftRaw, proxyGeometry, rawPerFramePx, RELIEF_AMPLITUDE_PX } from './library';
import { BUMP_STRENGTH, createProxyMaterial, TRIBE_LINEAR } from './material';
import { type UvMode, pointOnShape } from './proxyFile';
import type { SunShadow } from '../sunShadow';

/** Follow: the most the camera may see a shape off its painted view before the shape turns with it. */
export const FOLLOW_MAX_DEG = 35;
/** Round buildings without a back picture: they always face the camera square on. */
export const ROUND = new Set(['spirit_circle', 'campfire']);
/** Buildings drawn flat in the game even in Shapes (see ShapesView.flatInGame). */
export const SHAPES_FLAT_IN_GAME: readonly string[] = ['spirit_circle'];
/** The most a round building is leaned toward the painted view's pitch. */
export const ROUND_LEAN_MAX_DEG = 25;

interface TypeMesh {
  t: ProxyType;
  mesh: THREE.InstancedMesh;
  depthMat: THREE.ShaderMaterial;
  mat: THREE.ShaderMaterial;
  geoKey: string;
  cap: number;
  count: number;
  tint: Float32Array;
  fx: Float32Array;
  ground: Float32Array;
  /** Scale (world per raw px) of the last instance: for the bump uniform. */
  scale: number;
}

const _m = new THREE.Matrix4();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _f = new THREE.Vector3();
const _g = new THREE.Vector3();
const _gf = new THREE.Vector3();

/** A shape placed in the world: origin and unit axes, world units per raw pixel, collapse. */
export interface ShapePlacement {
  origin: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  fwd: THREE.Vector3;
  scale: number;
  /** Squash: across (x and z) and up. */
  sx: number;
  sy: number;
  /** Shear of the up axis toward the viewer (along fwd, per unit up); round buildings only. */
  lean?: number;
}

export interface ShapeLook {
  tribe?: number;
  highlight?: number;
  opacity?: number;
  char?: number;
  grey?: number;
  normal?: THREE.Vector3;
}

export class ShapesView implements BuildingDrawer {
  readonly group = new THREE.Group();
  private types = new Map<string, TypeMesh>();
  /** Forced picture mode (debug pages): null follows the settings and upgrades. */
  forceMode: UvMode | null = null;
  /** Debug: draw relief regardless of the upgrade toggle (null: the toggle). */
  forceRelief: boolean | null = null;
  /** Off: nothing claimed (the flat pictures show). */
  enabled = true;
  /** The sun shadow pass, if the game has one (shadows replace the flat blob). */
  shadow: SunShadow | null = null;
  private unregister: (() => void) | null = null;

  constructor(readonly lib: ProxyLibrary) {
    this.group.name = 'shapes';
    for (const t of lib.values()) {
      const opts = {
        atlas: t.atlasTex,
        frontRect: [t.frame.u0, t.frame.v0, t.frame.u1, t.frame.v1] as [number, number, number, number],
        atlasSize: [((t.atlasTex.image as { width: number }).width ?? 2048), ((t.atlasTex.image as { height: number }).height ?? 2048)] as [number, number],
        frameSize: [t.frameW, t.frameH] as [number, number],
        back: t.backTex ?? null,
        backSize: t.backTex ? [(t.backTex.image as { width: number }).width, (t.backTex.image as { height: number }).height] as [number, number] : undefined,
        backTribe: !t.backIsRaw,
        relief: t.reliefTex,
        glow: t.glowTex,
        holed: t.holedTex,
        cloth: t.clothTex,
        clothRects: t.cloth.map((c) => c.frameRect),
      };
      const mat = createProxyMaterial(opts);
      const depthMat = createProxyMaterial(opts, true);
      const geo = new THREE.BufferGeometry();
      const mesh = new THREE.InstancedMesh(geo, mat, 1);
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.name = `shape:${t.id}`;
      const tm: TypeMesh = { t, mesh, mat, depthMat, geoKey: '', cap: 0, count: 0, tint: new Float32Array(0), fx: new Float32Array(0), ground: new Float32Array(0), scale: 0.01 };
      this.types.set(t.id, tm);
      this.group.add(mesh);
    }
  }

  /** Registers as the Shapes look's drawer (buildings3d.ts). */
  register(): void {
    this.unregister?.();
    this.unregister = registerBuildingDrawer('shapes', this);
  }

  dispose(): void {
    this.unregister?.();
    for (const tm of this.types.values()) {
      tm.mesh.geometry.dispose();
      tm.mat.dispose();
      tm.depthMat.dispose();
    }
  }

  has(id: string): boolean {
    return this.types.has(id);
  }

  type(id: string): ProxyType | undefined {
    return this.lib.get(id);
  }

  /**
   * Types the game leaves flat even in Shapes. The Spirit Circle: its thin
   * stones, seen from the game camera (steeper than the painting), came out
   * as a jumble of slabs with a heavy ring of shadow; the flat picture reads
   * far better. Its proxy stays (the debug pages, and to try again).
   */
  flatInGame = new Set(SHAPES_FLAT_IN_GAME);

  claims(b: BuildingDraw): boolean {
    return this.enabled && this.types.has(b.art) && !this.flatInGame.has(b.art);
  }

  castsShadows(): boolean {
    return !!this.shadow?.on;
  }

  begin(): void {
    for (const tm of this.types.values()) tm.count = 0;
  }

  /** The picture mode a type draws with now. */
  modeOf(_t: ProxyType): { mode: UvMode; back: boolean } {
    if (this.forceMode) return { mode: this.forceMode, back: true };
    return { mode: 'turned', back: UPGRADES.back };
  }

  /** Whether a building of this type keeps its facing (Fixed) or turns with the camera (Follow). */
  fixed(t: ProxyType): boolean {
    if (getTurning() !== 'fixed') return false;
    return !!t.back && UPGRADES.back && !ROUND.has(t.id);
  }

  /**
   * Works out where a shape stands (see the header). `ground`: the lowest
   * ground under the footprint's middle; `normal`: the ground's up there.
   */
  placement(
    t: ProxyType, ground: THREE.Vector3, normal: THREE.Vector3, facing: THREE.Vector3, camera: THREE.Camera,
    perPx: number, frontPx: number, stand = 1, settle = 1, out?: ShapePlacement,
  ): ShapePlacement {
    const o = out ?? { origin: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(), fwd: new THREE.Vector3(), scale: 1, sx: 1, sy: 1 };
    const up = o.up.copy(normal).normalize();
    // Toward the viewer on the ground, along the camera's view (as the flat picture faces).
    _g.setFromMatrixColumn(camera.matrixWorld, 1).negate();
    _g.addScaledVector(up, -_g.dot(up));
    if (_g.lengthSq() < 1e-10) _g.subVectors(camera.position, ground).addScaledVector(up, -_g.dot(up));
    _g.normalize();
    _f.copy(facing).addScaledVector(up, -facing.dot(up));
    if (_f.lengthSq() < 1e-10) _f.copy(_g);
    _f.normalize();
    if (!this.fixed(t)) {
      // Follow: within FOLLOW_MAX_DEG the shape keeps its facing; beyond, it is dragged round with the view.
      const max = ROUND.has(t.id) ? 0 : (FOLLOW_MAX_DEG * Math.PI) / 180;
      const ang = Math.atan2(_r.crossVectors(_g, _f).dot(up), THREE.MathUtils.clamp(_g.dot(_f), -1, 1));
      if (Math.abs(ang) > max) {
        const a = Math.sign(ang) * max;
        // _g turned about up by a.
        _r.crossVectors(up, _g);
        _f.copy(_g).multiplyScalar(Math.cos(a)).addScaledVector(_r, Math.sin(a)).normalize();
      }
    }
    o.fwd.copy(_f);
    _gf.copy(_f);
    o.right.crossVectors(up, o.fwd).normalize();
    o.lean = 0;
    if (ROUND.has(t.id)) {
      // Seen from straight on, and leaned (sheared, so the ground stays on the
      // ground) so that from the camera's pitch the tall stones and logs stand
      // as tall on screen as they were painted (at most ROUND_LEAN_MAX_DEG).
      _g.subVectors(camera.position, ground).normalize();
      const e = Math.asin(THREE.MathUtils.clamp(_g.dot(up), 0.05, 1));
      const th = (t.front.angleDeg * Math.PI) / 180;
      const max = Math.tan((ROUND_LEAN_MAX_DEG * Math.PI) / 180);
      o.lean = THREE.MathUtils.clamp((Math.cos(e) - Math.cos(th)) / Math.sin(e), -max, max);
    }
    o.scale = perPx / rawPerFramePx(t);
    // Lined up with the flat picture: seen along the painted view, the shape's
    // bottom edge is where the picture's is (frontPx in front of the middle).
    o.origin.copy(ground).addScaledVector(_gf, originShiftRaw(t, frontPx) * o.scale);
    o.sx = 1 + (1 - stand) * 0.25;
    o.sy = stand * settle;
    return o;
  }

  /** Adds one shape this frame. */
  add(t: ProxyType, p: ShapePlacement, look: ShapeLook = {}): void {
    const tm = this.types.get(t.id);
    if (!tm) return;
    this.ensure(tm, tm.count + 1);
    const k = tm.count++;
    const s = p.scale;
    _r.copy(p.right).multiplyScalar(s * p.sx);
    _u.copy(p.up).addScaledVector(p.fwd, p.lean ?? 0).multiplyScalar(s * p.sy);
    _f.copy(p.fwd).multiplyScalar(s * p.sx);
    _m.makeBasis(_r, _u, _f).setPosition(p.origin);
    tm.mesh.setMatrixAt(k, _m);
    tm.scale = s;
    const tribe = look.tribe ?? -1;
    const c = tribe >= 0 ? TRIBE_LINEAR[tribe % TRIBE_LINEAR.length]! : null;
    tm.tint.set([c?.r ?? 0, c?.g ?? 0, c?.b ?? 0, c ? 1 : 0], k * 4);
    tm.fx.set([look.highlight ?? 0, look.opacity ?? 1, look.char ?? 0, look.grey ?? 0], k * 4);
    const n = look.normal ?? p.up;
    const top = this.geoFor(tm).boundingBox?.max.y ?? 600;
    tm.ground.set([n.x, n.y, n.z, top], k * 4);
  }

  /** The draw for the entity view: places the shape and returns where picture points land on it. */
  draw(b: BuildingDraw): PicturePoint | void {
    const t = this.lib.get(b.art);
    if (!t || !b.ground || !b.normal || !b.facing || !b.camera || b.perPx === undefined) return;
    const p = this.placement(t, b.ground, b.normal, b.facing, b.camera, b.perPx, b.frontPx ?? 0, b.stand ?? 1, b.settle ?? 1);
    this.add(t, p, { tribe: b.tribe, highlight: b.highlight, opacity: b.opacity, char: b.char, grey: b.grey, normal: b.normal });
    return this.pictureAt(t, p);
  }

  /** Where a picture point (front frame fractions from the top-left) lies on a placed shape. */
  pictureAt(t: ProxyType, p: ShapePlacement): PicturePoint {
    const origin = p.origin.clone(), right = p.right.clone(), up = p.up.clone(), fwd = p.fwd.clone();
    const { scale, sx, sy } = p;
    const [x0, y0, x1, y1] = t.front.crop;
    return (fx, fy, out = new THREE.Vector3()) => {
      const q = pointOnShape(t.faces, t.front, x0 + fx * (x1 - x0), y0 + fy * (y1 - y0));
      return out.copy(origin).addScaledVector(right, q.x * scale * sx).addScaledVector(up, q.y * scale * sy).addScaledVector(fwd, q.z * scale * sx);
    };
  }

  private geoFor(tm: TypeMesh): THREE.BufferGeometry {
    const { mode, back } = this.modeOf(tm.t);
    const relief = this.forceRelief ?? UPGRADES.relief;
    const src = proxyGeometry(tm.t, mode, relief, back);
    const key = `${mode}|${relief}|${back}`;
    if (key !== tm.geoKey) {
      tm.geoKey = key;
      const g = tm.mesh.geometry;
      for (const name of ['position', 'normal', 'uv', 'uvB', 'aTex']) g.setAttribute(name, src.getAttribute(name));
      g.setIndex(src.getIndex());
      g.boundingBox = src.boundingBox;
      g.boundingSphere = src.boundingSphere;
    }
    return tm.mesh.geometry;
  }

  private ensure(tm: TypeMesh, n: number): void {
    if (n <= tm.cap) return;
    const cap = Math.max(8, tm.cap * 2, n);
    const old = tm.mesh;
    const mesh = new THREE.InstancedMesh(old.geometry, tm.mat, cap);
    mesh.frustumCulled = false;
    mesh.name = old.name;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const grow = (a: Float32Array) => { const b = new Float32Array(cap * 4); b.set(a); return b; };
    tm.tint = grow(tm.tint);
    tm.fx = grow(tm.fx);
    tm.ground = grow(tm.ground);
    for (const [name, a] of [['iTint', tm.tint], ['iFx', tm.fx], ['iGround', tm.ground]] as const) {
      const attr = new THREE.InstancedBufferAttribute(a, 4);
      attr.setUsage(THREE.DynamicDrawUsage);
      mesh.geometry.setAttribute(name, attr);
    }
    for (let k = 0; k < tm.count; k++) {
      old.getMatrixAt(k, _m);
      mesh.setMatrixAt(k, _m);
    }
    this.group.remove(old);
    this.group.add(mesh);
    old.dispose();
    tm.mesh = mesh;
    tm.cap = cap;
  }

  /** Uploads this frame's instances and sets the live uniforms. */
  end(camera: THREE.Camera): void {
    for (const tm of this.types.values()) {
      tm.mesh.count = tm.count;
      tm.mesh.visible = tm.count > 0;
      if (tm.count === 0) continue;
      this.geoFor(tm);
      tm.mesh.instanceMatrix.needsUpdate = true;
      for (const name of ['iTint', 'iFx', 'iGround']) {
        const a = tm.mesh.geometry.getAttribute(name) as THREE.InstancedBufferAttribute | undefined;
        if (a) a.needsUpdate = true;
      }
      const u = tm.mat.uniforms;
      (u.uCamUp!.value as THREE.Vector3).setFromMatrixColumn(camera.matrixWorld, 1).normalize();
      const living = UPGRADES.living;
      u.uBump!.value = UPGRADES.bump && tm.t.reliefTex[0] ? BUMP_STRENGTH * RELIEF_AMPLITUDE_PX * tm.scale * 0.5 : 0;
      u.uGlow!.value = living && (tm.t.glowTex[0] || tm.t.glowTex[1]) ? 1 : 0;
      u.uUseHoled!.value = living && tm.t.holedTex && tm.t.clothTex ? 1 : 0;
    }
  }

  /** Draws the shapes' depth from the sun (call after end, before the main render). */
  renderShadow(renderer: THREE.WebGLRenderer, sun: SunShadow): void {
    for (const tm of this.types.values()) tm.mesh.material = tm.depthMat;
    sun.render(renderer, this.group);
    for (const tm of this.types.values()) tm.mesh.material = tm.mat;
  }

  /** Instances drawn this frame (all types). */
  get drawn(): number {
    let n = 0;
    for (const tm of this.types.values()) n += tm.count;
    return n;
  }

  /** Triangles per instance of a type now (for the cost notes). */
  triangles(id: string): number {
    const tm = this.types.get(id);
    if (!tm) return 0;
    const g = this.geoFor(tm);
    return (g.getIndex()?.count ?? 0) / 3;
  }
}
