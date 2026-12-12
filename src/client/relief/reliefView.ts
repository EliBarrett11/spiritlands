// Stage 11c (relief): draws trees, stumps, wood piles and (in the Relief
// look) finished buildings as depth relief instead of flat sprites.
//
// EntityView keeps working out where everything stands; at the few places
// it would add a tree's or a building's sprite it asks this view first
// (marked "stage 11c (relief)" in entityView.ts):
//   - prop(): a tree, stump or wood pile. Close to the camera it is drawn
//     as relief; past TREE_RELIEF_FAR it is the flat sprite again, with a
//     short dithered cross-fade between the two. Returns the share the flat
//     sprite still draws.
//   - building(): a finished (or burning, or ruined) building in the Relief
//     look, claimed through buildings3d's drawer registry.
//
// Turning: a relief faces its painted view, and turns about its up axis
// only as far as it must to stay within FOLLOW_MAX_DEG of the camera (the
// "Follow" rule). A building's painted view is its door side. A tree has no
// front, so it always faces the camera (paintedTreeDir is kept for tests).
// stats: trees = props drawn as relief (some fading), treesFlat = props
// past TREE_RELIEF_FAR left wholly to the flat sprite, buildings = claimed.

import * as THREE from 'three';
import type { Atlas } from '../assets';
import type { PackedAtlas, SpriteFrame } from '../spriteAtlas';
import { GROUNDED_LEAN_DEG } from '../spriteBatch';
import { getLook, registerBuildingDrawer, type BuildingDraw, type PicturePoint } from '../buildings3d';
import { BUILDING_ART } from '../entityView';
import { BUILDING_RELIEF_GRID, ReliefBatch, TREE_RELIEF_GRID } from './reliefBatch';
import { buildReliefDepth, type ReliefDepth } from './reliefDepth';

/** Camera distance (world units) out to which trees are drawn as relief; past it, flat sprites. */
export const TREE_RELIEF_FAR = 95;
/** The dithered fade between relief and flat, inside TREE_RELIEF_FAR (world units). */
export const TREE_RELIEF_FADE = 12;
/** A relief turns to stay within this many degrees of its painted view. */
export const FOLLOW_MAX_DEG = 35;
/** Push at full depth, as a share of the picture's width: trees, stumps and wood piles, buildings. */
export const TREE_RELIEF_AMP = 0.42;
export const PROP_RELIEF_AMP = 0.3;
export const BUILDING_RELIEF_AMP = 0.26;
/** The sprites' lean toward the screen from above (spriteBatch uLean): trees lean back the same, so the relief matches the flat tree. */
const SPRITE_LEAN = 0.85;

/** Share of a tree drawn as relief at a camera distance: 1 inside, 0 past TREE_RELIEF_FAR, a ramp across the fade. */
export function treeReliefShare(dist: number, far = TREE_RELIEF_FAR, fade = TREE_RELIEF_FADE): number {
  if (dist <= far - fade) return 1;
  if (dist >= far) return 0;
  return (far - dist) / fade;
}

/**
 * The Follow rule: `painted` (unit, on the ground plane) turned about `up`
 * toward `toCam` (unit, on the ground plane) just far enough to be within
 * `maxRad` of it. Returns `out`.
 */
export function followFacing(
  painted: THREE.Vector3, toCam: THREE.Vector3, up: THREE.Vector3, maxRad: number, out: THREE.Vector3,
): THREE.Vector3 {
  const c = THREE.MathUtils.clamp(painted.dot(toCam), -1, 1);
  const s = _fc.crossVectors(painted, toCam).dot(up);
  const ang = Math.atan2(s, c);
  if (Math.abs(ang) <= maxRad) return out.copy(painted);
  // Rotate toCam back by maxRad toward the painted side.
  const back = -Math.sign(ang) * maxRad;
  return out.copy(toCam).applyAxisAngle(up, back).normalize();
}
const _fc = new THREE.Vector3();

/** A relief building's placement this frame (for its contact shadow, smoke and lights). */
export interface ReliefPlacement {
  base: THREE.Vector3;
  right: THREE.Vector3;
  tall: THREE.Vector3;
  /** Horizontal unit toward the painted viewer (the drawn facing). */
  facing: THREE.Vector3;
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
  flip: boolean;
}

/** How a claimed building looks this frame (the sprite's extras). */
export interface ReliefLook {
  tribe?: number;
  highlight?: number;
  char?: number;
  opacity?: number;
  grey?: number;
  /** Pose: width and height scale (a settle or a cave-in) and lean. */
  sx?: number;
  sy?: number;
  shear?: number;
}

const _up = new THREE.Vector3();
const _g = new THREE.Vector3();
const _p = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _right = new THREE.Vector3();
const _tall = new THREE.Vector3();
const _toward = new THREE.Vector3();
const _base = new THREE.Vector3();
const _X = new THREE.Vector3(1, 0, 0);
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _Y = new THREE.Vector3(0, 1, 0);

export class ReliefView {
  readonly trees: ReliefBatch;
  readonly buildings: ReliefBatch;
  readonly depth: ReliefDepth;
  /** Placements of the relief buildings drawn this frame, by id. */
  readonly placed = new Map<number, ReliefPlacement>();
  private pool: ReliefPlacement[] = [];
  private camPos = new THREE.Vector3();
  private camUp = new THREE.Vector3();
  /** Stats for the perf page: reliefs and flat fall-backs this frame. */
  readonly stats = { trees: 0, treesFlat: 0, buildings: 0 };

  constructor(packed: PackedAtlas, atlas: Atlas | null, buildingIds: readonly string[]) {
    this.depth = buildReliefDepth(packed, atlas, buildingIds);
    this.trees = new ReliefBatch(packed.texture, this.depth.texture, TREE_RELIEF_GRID, 512);
    this.buildings = new ReliefBatch(packed.texture, this.depth.texture, BUILDING_RELIEF_GRID, 64);
    // Trees: geometry depth with a modest pull; buildings take the stage 11 two-layer depth.
    this.trees.uniforms.uDepthPull!.value = 0.25;
    this.buildings.uniforms.uDepthPull!.value = 0.6;
    // In the Relief look, every building picture with relief depth (finished,
    // burning, the Spirit Circle; entityView leaves sites, frames and ghosts flat) is ours.
    this.frameOf = (art) => {
      const f = packed.sets.get(`${art}.front`)?.frames[0];
      return f && this.depth.frames.has(f) ? f : null;
    };
    registerBuildingDrawer('relief', {
      claims: (b) => !!this.frameOf(b.art),
      draw: (b) => this.drawClaimed(b),
    });
  }

  private frameOf: (art: string) => SpriteFrame | null;

  /** buildings3d's draw call for a claimed building: its relief, and where its picture's points land. */
  private drawClaimed(b: BuildingDraw): PicturePoint | void {
    const f = this.frameOf(b.art);
    if (!f || !b.ground || !b.facing || b.perPx === undefined) return;
    const meas = BUILDING_ART[b.art];
    const leanRad = meas?.leanDeg !== undefined ? (meas.leanDeg * Math.PI) / 180 : undefined;
    const caving = (b.stand ?? 1) !== 1;
    const stand = (b.stand ?? 1) * (b.settle ?? 1);
    const p = this.building(b.id ?? -1, f, f.h * b.perPx, false, b.ground, (b.frontPx ?? 0) * b.perPx, leanRad,
      b.normal ?? _up.copy(b.ground).normalize(), b.facing, {
        tribe: b.tribe, highlight: b.highlight, char: b.char, opacity: b.opacity, grey: b.grey,
        sx: caving ? 1 + (1 - stand) * 0.25 : 1 / Math.sqrt(stand), sy: stand, shear: caving ? Math.max(0, 1 - stand) * 0.25 : 0,
      });
    if (!p) return;
    return (fx, fy, out = new THREE.Vector3()) => placementAt(p, fx, fy, out);
  }

  get meshes(): THREE.Mesh[] {
    return [this.trees.mesh, this.buildings.mesh];
  }

  /** Stage 11: the two-layer building depth map, once EntityView has built it, and the depth biases (world units). */
  setStage11Depth(map: THREE.Texture | undefined, footBias: number, buildBias: number): void {
    for (const b of [this.trees, this.buildings]) {
      if (map) b.uniforms.uDepthMap!.value = map;
      b.uniforms.uFootBias!.value = footBias;
      b.uniforms.uBuildBias!.value = buildBias;
    }
  }

  /** Whether trees are relief (Relief and Shapes looks). */
  get treesOn(): boolean {
    return getLook() !== 'flat';
  }

  private camera: THREE.Camera | null = null;

  begin(camera: THREE.Camera): void {
    this.camera = camera;
    this.trees.begin();
    this.buildings.begin();
    for (const p of this.placed.values()) this.pool.push(p);
    this.placed.clear();
    this.camPos.copy(camera.position);
    this.camUp.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
    this.stats.trees = 0;
    this.stats.treesFlat = 0;
    this.stats.buildings = 0;
  }

  end(): void {
    this.trees.end();
    this.buildings.end();
    if (this.camera) {
      this.trees.setCamera(this.camera);
      this.buildings.setCamera(this.camera);
    }
  }

  /**
   * A tree, stump or wood pile standing at `pos`. Draws its relief (if it
   * has depth and is close enough) and returns the share of it the flat
   * sprite must still draw (1: all flat, 0: all relief).
   */
  prop(
    pos: THREE.Vector3, frame: SpriteFrame, height: number, flip: boolean, highlight: number,
    normal: THREE.Vector3, shear: number, grey: number, kind: 'tree' | 'prop',
  ): number {
    if (!this.treesOn || !this.depth.frames.has(frame)) return 1;
    const dist = this.camPos.distanceTo(pos);
    const share = treeReliefShare(dist);
    if (share <= 0) { this.stats.treesFlat++; return 1; }
    const up = _up.copy(pos).normalize();
    // Toward the camera on the ground, and the camera's elevation seen from here.
    _cam.subVectors(this.camPos, pos);
    const elev = THREE.MathUtils.clamp(_cam.dot(up) / Math.max(1e-6, _cam.length()), -1, 1);
    _cam.addScaledVector(up, -_cam.dot(up));
    if (_cam.lengthSq() < 1e-10) _cam.copy(this.camUp).addScaledVector(up, -this.camUp.dot(up)).negate();
    _cam.normalize();
    // A tree has no front: it faces the camera from every heading, as its
    // flat sprite does (a 35-degree Follow limit, as buildings have, turned
    // trees edge-on into thin sticks when the camera was turned 90 degrees).
    _g.copy(_cam);
    // The tall axis leans toward the screen's up exactly as the flat sprite's
    // does (so near the painted view the relief is the sprite); the picture
    // plane then faces its own (turned) direction about that axis.
    const lean = SPRITE_LEAN * THREE.MathUtils.smoothstep(elev, 0.3, 0.9);
    _v.subVectors(this.camPos, pos).normalize();
    _tall.copy(this.camUp).addScaledVector(_v, -this.camUp.dot(_v));
    if (_tall.lengthSq() > 1e-6) _tall.normalize(); else _tall.copy(up);
    _tall.multiplyScalar(lean).addScaledVector(up, 1 - lean).normalize();
    // A tree's painted viewer is the camera itself, turned with the tree: the
    // push runs along the line of sight (so facing the camera the relief is
    // exactly the sprite), turned about the up axis as far as the tree is.
    _q.setFromUnitVectors(_cam, _g);
    _toward.copy(_v).applyQuaternion(_q);
    // Right runs across the line of sight, as the flat sprite's does. (Taken
    // across the ground facing instead, it collapsed for trees nearly below
    // the camera, whose leaned tall axis is almost along that facing: they
    // were drawn as thin sticks.)
    _right.crossVectors(_tall, _v);
    if (_right.lengthSq() < 1e-8) _right.crossVectors(up, _g);
    _right.normalize();
    const width = (height * frame.w) / frame.h;
    this.trees.add({
      base: pos, right: _right, tall: _tall, toward: _toward, width, height,
      amp: width * (kind === 'tree' ? TREE_RELIEF_AMP : PROP_RELIEF_AMP),
      uv: frame, anchorX: frame.anchorX, anchorY: frame.anchorY, flip, normal, facing: _g,
      highlight, grey, shear, flatShare: 1 - share,
    });
    this.stats.trees++;
    return 1 - share;
  }

  /**
   * A building claimed in the Relief look: its picture as relief standing
   * on the footprint whose middle (at the lowest ground) is `centre`, its
   * bottom edge `front` world units out toward the viewer, leaned back like
   * the art. `painted` is its door side on the ground. Returns its
   * placement, or null if the Relief look isn't on (another look claimed it).
   */
  building(
    id: number, frame: SpriteFrame, height: number, flip: boolean, centre: THREE.Vector3, front: number,
    leanRad: number | undefined, normal: THREE.Vector3, painted: THREE.Vector3, look: ReliefLook,
  ): ReliefPlacement | null {
    if (getLook() !== 'relief') return null;
    const up = _up.copy(centre).normalize();
    // Toward the camera along its view (as the grounded sprites face), turned to within reach of the door side.
    _cam.copy(this.camUp).addScaledVector(up, -this.camUp.dot(up)).negate();
    if (_cam.lengthSq() < 1e-10) _cam.copy(painted);
    _cam.normalize();
    _p.copy(painted).addScaledVector(up, -painted.dot(up));
    if (_p.lengthSq() < 1e-10) _p.copy(_cam);
    _p.normalize();
    followFacing(_p, _cam, up, THREE.MathUtils.degToRad(FOLLOW_MAX_DEG), _g);
    const back = leanRad ?? THREE.MathUtils.degToRad(GROUNDED_LEAN_DEG);
    _tall.copy(up).multiplyScalar(Math.cos(back)).addScaledVector(_g, -Math.sin(back));
    _toward.copy(up).multiplyScalar(Math.sin(back)).addScaledVector(_g, Math.cos(back));
    _right.crossVectors(up, _g).normalize();
    _base.copy(centre).addScaledVector(_g, front);
    const width = (height * frame.w) / frame.h * (look.sx ?? 1);
    const h = height * (look.sy ?? 1);
    this.buildings.add({
      base: _base, right: _right, tall: _tall, toward: _toward, width, height: h, amp: width * BUILDING_RELIEF_AMP,
      uv: frame, anchorX: frame.anchorX, anchorY: frame.anchorY, flip, normal, facing: _g,
      tribe: look.tribe, highlight: look.highlight, char: look.char, opacity: look.opacity, grey: look.grey,
      shear: look.shear, building: true,
    });
    this.stats.buildings++;
    const p = this.pool.pop() ?? {
      base: new THREE.Vector3(), right: new THREE.Vector3(), tall: new THREE.Vector3(), facing: new THREE.Vector3(),
      width: 0, height: 0, anchorX: 0, anchorY: 0, flip: false,
    };
    p.base.copy(_base); p.right.copy(_right); p.tall.copy(_tall); p.facing.copy(_g);
    p.width = width; p.height = h; p.anchorX = frame.anchorX; p.anchorY = frame.anchorY; p.flip = flip;
    this.placed.set(id, p);
    return p;
  }
}

/**
 * The direction (on the ground at `up`) a tree's picture is painted from:
 * toward the camera at heading 0 (globeCamera keeps north toward the
 * planet's +y, and stands south of what it looks at).
 */
export function paintedTreeDir(up: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  out.copy(_Y).addScaledVector(up, -up.y);
  if (out.lengthSq() < 1e-6) out.copy(_X).addScaledVector(up, -up.x);
  return out.normalize().negate();
}

/** Where a point of a relief building's picture is (fractions of its width from the left and height from the top). */
export function placementAt(p: ReliefPlacement, fx: number, fy: number, out: THREE.Vector3): THREE.Vector3 {
  const ax = p.flip ? 1 - p.anchorX : p.anchorX;
  return out.copy(p.base)
    .addScaledVector(p.right, ((p.flip ? 1 - fx : fx) - ax) * p.width)
    .addScaledVector(p.tall, (1 - fy - p.anchorY) * p.height);
}
