// Stage 11c (relief): draws trees, stumps and wood piles as depth relief
// instead of flat sprites. (Stage 11h: the buildings are models; the Relief
// look for buildings is gone, and trees are relief always.)
//
// EntityView keeps working out where everything stands; at the few places
// it would add a tree's sprite it asks this view first
// (marked "stage 11c (relief)" in entityView.ts):
//   - prop(): a tree, stump or wood pile. Close to the camera it is drawn
//     as relief; past TREE_RELIEF_FAR it is the flat sprite again, with a
//     short dithered cross-fade between the two. Returns the share the flat
//     sprite still draws.
//
// Turning: a relief faces its painted view, and turns about its up axis
// only as far as it must to stay within FOLLOW_MAX_DEG of the camera (the
// "Follow" rule). A building's painted view is its door side. A tree has no
// front, so it always faces the camera (paintedTreeDir is kept for tests).
// stats: trees = props drawn as relief (some fading), treesFlat = props
// past TREE_RELIEF_FAR left wholly to the flat sprite.

import * as THREE from 'three';
import type { Atlas } from '../assets';
import type { PackedAtlas, SpriteFrame } from '../spriteAtlas';
import { ReliefBatch, TREE_RELIEF_GRID } from './reliefBatch';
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

const _up = new THREE.Vector3();
const _g = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _right = new THREE.Vector3();
const _tall = new THREE.Vector3();
const _toward = new THREE.Vector3();
const _X = new THREE.Vector3(1, 0, 0);
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _Y = new THREE.Vector3(0, 1, 0);

export class ReliefView {
  readonly trees: ReliefBatch;
  readonly depth: ReliefDepth;
  private camPos = new THREE.Vector3();
  private camUp = new THREE.Vector3();
  /** Stats for the perf page: reliefs and flat fall-backs this frame. */
  readonly stats = { trees: 0, treesFlat: 0 };

  constructor(packed: PackedAtlas, atlas: Atlas | null) {
    this.depth = buildReliefDepth(packed, atlas);
    this.trees = new ReliefBatch(packed.texture, this.depth.texture, TREE_RELIEF_GRID, 512);
    // Trees: geometry depth with a modest pull.
    this.trees.uniforms.uDepthPull!.value = 0.25;
  }

  get meshes(): THREE.Mesh[] {
    return [this.trees.mesh];
  }

  /** Stage 11: the sprites' depth map and the depth biases (world units). */
  setStage11Depth(map: THREE.Texture | undefined, footBias: number, buildBias: number): void {
    const b = this.trees;
    if (map) b.uniforms.uDepthMap!.value = map;
    b.uniforms.uFootBias!.value = footBias;
    b.uniforms.uBuildBias!.value = buildBias;
  }

  /** Whether trees are relief (always, since 11h). */
  readonly treesOn = true;

  private camera: THREE.Camera | null = null;

  begin(camera: THREE.Camera): void {
    this.camera = camera;
    this.trees.begin();
    this.camPos.copy(camera.position);
    this.camUp.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
    this.stats.trees = 0;
    this.stats.treesFlat = 0;
  }

  end(): void {
    this.trees.end();
    if (this.camera) this.trees.setCamera(this.camera);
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
