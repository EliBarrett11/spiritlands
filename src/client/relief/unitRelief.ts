// Stage 11d: the relief units, their distance steps and their shadows.
//
// While Unit relief is on, every picture the entity view adds to its sprite
// batch that is a unit frame (any frame of a unit sheet or still: the depth
// texture knows them) goes here instead (SpriteBatch.divert): the game's
// units, corpses, units in canoes and balloons, and the debug pages' units.
// Each is drawn by one of three instanced batches, by its distance from
// the camera: a 40 x 40 grid near, 16 x 16 at mid range, and the flat quad
// (one cell) far away, with a short dithered cross-fade between steps (each
// draws its share of the same 4 x 4 pattern, so no pixel is drawn twice or
// missed). Every step lights alike (the normal comes from the depth in the
// fragment shader), so the steps only differ in their outline's push.
//
// Silhouettes of hidden own units stay flat sprites (their own batch), as
// do build ghosts and anything grounded.

import * as THREE from 'three';
import type { SpriteExtra } from '../spriteBatch';
import type { SpriteFrame } from '../spriteAtlas';
import type { SunShadow } from '../sunShadow';
import type { UnitDepth } from './unitDepth';
import {
  UNIT_GRID_FAR, UNIT_GRID_MID, UNIT_GRID_NEAR, UNIT_LIGHT_MIX, UNIT_RELIEF, UnitReliefBatch, unitUniforms,
} from './unitBatch';

/** Distance steps (world units from the camera): the 40-grid within NEAR, the 16-grid within MID, then the flat quad. */
export const UNIT_LOD_NEAR = 16;
export const UNIT_LOD_MID = 60;
/** Width of the dithered cross-fade round each step (world units). */
export const UNIT_LOD_FADE = 5;
/** On Low quality the steps come this much closer. */
export const UNIT_LOD_LOW = 0.6;
/** The soft blob under a unit, as a share of its usual strength, while the sun shadow map draws its real shadow. */
export const UNIT_BLOB_SHADOWED = 0.45;

/** Which steps draw a unit at distance `d`, and each one's share of the dither pattern: (lo, hi]. */
export function unitLod(d: number, near = UNIT_LOD_NEAR, mid = UNIT_LOD_MID, fade = UNIT_LOD_FADE): [number, number, number][] {
  // [step (0 near, 1 mid, 2 far), lo, hi]
  const h = fade / 2;
  if (d < near - h) return [[0, -1, 2]];
  if (d < near + h) {
    const t = (d - (near - h)) / fade;
    return [[0, t, 2], [1, -1, t]];
  }
  if (d < mid - h) return [[1, -1, 2]];
  if (d < mid + h) {
    const t = (d - (mid - h)) / fade;
    return [[1, t, 2], [2, -1, t]];
  }
  return [[2, -1, 2]];
}

export class UnitRelief {
  readonly batches: UnitReliefBatch[];
  readonly uniforms: Record<string, THREE.IUniform>;
  /** Drawing units as relief (the Unit relief switch). */
  on = true;
  /** Low quality: the steps come closer. */
  low = false;
  /** Units added this frame per step (near, mid, far). */
  readonly stats = { near: 0, mid: 0, far: 0 };
  private eye = new THREE.Vector3();

  constructor(map: THREE.Texture, readonly depth: UnitDepth) {
    this.uniforms = unitUniforms(map, depth.texture);
    // Near units cast their shadows with the mid grid: the outline comes from the alpha test.
    this.batches = [UNIT_GRID_NEAR, UNIT_GRID_MID, UNIT_GRID_FAR].map((g) =>
      new UnitReliefBatch(this.uniforms, g, g === UNIT_GRID_NEAR ? 128 : 256, Math.min(g, UNIT_GRID_MID)));
  }

  get meshes(): THREE.Mesh[] {
    return this.batches.map((b) => b.mesh);
  }

  /** The push at depth 1, as a share of the frame height (UNIT_RELIEF; debug). */
  get amount(): number { return this.uniforms.uRelief!.value as number; }
  set amount(v: number) { this.uniforms.uRelief!.value = Math.max(0, v); }
  /** UNIT_LIGHT_MIX (debug, and 0 for the match test). */
  get lightMix(): number { return this.uniforms.uLightMix!.value as number; }
  set lightMix(v: number) { this.uniforms.uLightMix!.value = THREE.MathUtils.clamp(v, 0, 1); }

  /** The feet's depth pull toward the camera (the flat sprites' stage 11 foot bias). */
  setFootBias(b: number): void {
    this.uniforms.uFootBias!.value = b;
  }

  /** Starts a frame (call before the entity view draws): the steps are measured from this camera. */
  begin(camera: THREE.Camera): void {
    this.eye.copy(camera.position);
    for (const b of this.batches) b.begin();
    this.stats.near = this.stats.mid = this.stats.far = 0;
  }

  /** Uploads the frame (call after everything has drawn its units). */
  end(): void {
    for (const b of this.batches) b.end();
  }

  /**
   * The camera the units face (call just before rendering, after any camera
   * shake: the flat sprites face the camera they are rendered with).
   */
  setCamera(camera: THREE.Camera): void {
    camera.updateMatrixWorld();
    (this.uniforms.uEye!.value as THREE.Vector3).setFromMatrixPosition(camera.matrixWorld);
    (this.uniforms.uCamUp!.value as THREE.Vector3).setFromMatrixColumn(camera.matrixWorld, 1).normalize();
  }

  /** Units drawn this frame. */
  get drawn(): number {
    return this.batches.reduce((n, b) => n + b.count, 0);
  }

  /** Triangles drawn this frame (main pass). */
  get triangles(): number {
    return this.batches.reduce((n, b) => n + b.count * b.trianglesEach, 0);
  }

  /** Triangles drawn this frame into the sun's shadow map (when it is drawn). */
  get shadowTriangles(): number {
    return this.batches.reduce((n, b) => n + b.count * b.shadowTrianglesEach, 0);
  }

  /**
   * SpriteBatch.divert: takes a unit frame (returns true: drawn here), or
   * leaves anything else to the flat sprites (false).
   */
  readonly divert = (
    pos: THREE.Vector3, frame: SpriteFrame, height: number, flip: boolean, highlight: number, ghost: number,
    ground: THREE.Vector3 | undefined, extra: SpriteExtra | undefined, grey: number,
  ): boolean => {
    if (!this.on || ghost !== 0 || !this.depth.frames.has(frame)) return false;
    if (extra && (extra.silhouette || extra.grounded || extra.depthMap || (extra.reveal ?? 1) < 1 || (extra.char ?? 0) > 0)) return false;
    const k = this.low ? UNIT_LOD_LOW : 1;
    for (const [step, lo, hi] of unitLod(this.eye.distanceTo(pos), UNIT_LOD_NEAR * k, UNIT_LOD_MID * k, UNIT_LOD_FADE * k)) {
      this.batches[step]!.add(pos, frame, height, flip, highlight, ground, extra, grey, lo, hi);
      if (hi > 1.5) this.stats[step === 0 ? 'near' : step === 1 ? 'mid' : 'far']++;
    }
    return true;
  };

  /** Draws the units into the sun's shadow map (after `end`); `clear` false keeps what is already there. */
  renderShadow(renderer: THREE.WebGLRenderer, sun: SunShadow, clear: boolean): void {
    for (const b of this.batches) b.shadowPass(true);
    for (const b of this.batches) if (b.count > 0) { sun.render(renderer, b.mesh, clear); clear = false; }
    for (const b of this.batches) b.shadowPass(false);
  }

  /** Back to the constants (debug). */
  resetTuning(): void {
    this.amount = UNIT_RELIEF;
    this.lightMix = UNIT_LIGHT_MIX;
  }
}
