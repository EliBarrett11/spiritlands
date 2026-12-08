// Building views (stage 4c): a building keeps a fixed facing on the planet,
// and the picture drawn depends on where the camera stands around it:
// front, right, back or left (the right view mirrored).
//
// The angle is measured on the building's ground plane, from the way its
// door points to the way toward the camera, counter-clockwise seen from
// above. With the camera straight in front of the door (0 degrees) we see
// the front. Turning the camera counter-clockwise by 90 degrees, the door
// points to screen left, which is the right view mirrored: the left view.

import * as THREE from 'three';
import { FACES } from '../sim/planet';
import { FACING_DIRS } from '../sim/lodges';

export const VIEW_FRONT = 0;
export const VIEW_LEFT = 1;
export const VIEW_BACK = 2;
export const VIEW_RIGHT = 3;
export const VIEW_NAMES = ['front', 'left', 'back', 'right'] as const;

/** Each view covers 90 degrees; once in a view, it holds this much further on each side. */
export const VIEW_HYSTERESIS_DEG = 10;
/** Cross-fade time when the view changes, in seconds. */
export const VIEW_FADE_S = 0.15;
/** Camera looking down within this angle of straight down (degrees): keep the last view. */
export const VIEW_TOP_DOWN_DEG = 12;

/** Wraps an angle in degrees to (-180, 180]. */
export function wrapDeg(a: number): number {
  let x = a % 360;
  if (x > 180) x -= 360;
  if (x <= -180) x += 360;
  return x;
}

/**
 * The view for a camera at `angleDeg` around the building (counter-clockwise
 * from the door direction), given the view shown last frame (or -1 for
 * none). `topDown` (the camera looks nearly straight down) keeps the last view.
 */
export function chooseView(angleDeg: number, prev: number, topDown = false): number {
  if (topDown && prev >= 0) return prev;
  const a = wrapDeg(angleDeg);
  if (prev >= 0) {
    // Stay in the previous view while within its sector plus the hysteresis.
    const d = Math.abs(wrapDeg(a - prev * 90));
    if (d <= 45 + VIEW_HYSTERESIS_DEG) return prev;
  }
  return ((Math.round(a / 90) % 4) + 4) % 4;
}

const _u = new THREE.Vector3();
const _v = new THREE.Vector3();

/**
 * The world direction a facing points, at a point on a face: the grid
 * direction on the face, made tangent to the sphere at `dir`.
 */
export function facingVector(face: number, facing: number, dir: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const f = FACES[face]!;
  const [di, dj] = FACING_DIRS[facing & 3]!;
  _u.set(f.u[0], f.u[1], f.u[2]).multiplyScalar(di);
  _v.set(f.v[0], f.v[1], f.v[2]).multiplyScalar(dj);
  out.copy(_u).add(_v);
  out.addScaledVector(dir, -out.dot(dir));
  return out.lengthSq() > 1e-12 ? out.normalize() : out.set(0, 0, 0);
}

const _f = new THREE.Vector3();
const _c = new THREE.Vector3();
const _x = new THREE.Vector3();

/**
 * Camera angle around a building, in degrees counter-clockwise from its
 * door direction, and whether the camera looks nearly straight down on it.
 */
export function cameraAngle(
  face: number, facing: number, up: THREE.Vector3, pos: THREE.Vector3, camera: THREE.Vector3,
): { angle: number; topDown: boolean } {
  facingVector(face, facing, up, _f);
  _c.subVectors(camera, pos);
  const len = _c.length();
  const vertical = _c.dot(up);
  _c.addScaledVector(up, -vertical);
  const flat = _c.length();
  const topDown = len < 1e-9 || flat / len < Math.sin(THREE.MathUtils.degToRad(VIEW_TOP_DOWN_DEG));
  if (flat < 1e-12) return { angle: 0, topDown: true };
  _c.divideScalar(flat);
  const cos = _f.dot(_c);
  const sin = _x.crossVectors(_f, _c).dot(up);
  return { angle: THREE.MathUtils.radToDeg(Math.atan2(sin, cos)), topDown };
}
