// Globe camera: drag to spin the planet like a globe (with inertia), scroll to
// zoom from a whole-globe view down to a close view of the land. The camera
// always looks down steeply (the art is drawn from high above): about 75
// degrees below the horizon zoomed out, easing to 40 degrees fully zoomed in.
// It never goes inside the terrain.

import * as THREE from 'three';
import { PLANET_RADIUS } from './planetMesh';

export interface SurfaceProbe {
  /** Surface radius (never below sea level) under a unit direction. */
  surfaceRadius(dir: THREE.Vector3): number;
}

const MIN_DIST = 4.5; // closest zoom, distance from the look-at point
const MAX_DIST = 420; // whole-globe view
/** How far below the horizon the camera looks: fully zoomed in, and zoomed out. */
export const MIN_PITCH_DEG = 40;
export const MAX_PITCH_DEG = 75;
const CLEARANCE = 0.9; // minimum height of the camera above the ground

const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _axis = new THREE.Vector3();

export class GlobeCamera {
  /** Orientation of the look-at frame: local +Z is "up" at the target, +Y is "north". */
  readonly frame = new THREE.Quaternion();
  dist = 260;
  targetDist = 260;
  heading = 0; // radians, rotation of the view about the local up axis
  private vel = new THREE.Vector2(); // angular velocity, radians/second (x: east, y: north)
  private headingVel = 0;
  private dragging: 'rotate' | 'turn' | null = null;
  private dragButton = -1;
  private lastX = 0;
  private lastY = 0;
  private lastMoveTime = 0;
  /** Pointer velocity in pixels/second, from event timestamps. */
  private pxVel = new THREE.Vector2();
  /** Typical time between pointer moves (ms); slow machines deliver them less often. */
  private moveInterval = 16;
  private pendingDX = 0;
  private pendingDY = 0;
  private targetHeight = PLANET_RADIUS;

  constructor(
    readonly camera: THREE.PerspectiveCamera,
    private dom: HTMLElement,
    public probe: SurfaceProbe,
  ) {
    dom.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Points the view at a direction on the planet (keeps north roughly toward +Y). */
  lookAtDirection(dir: THREE.Vector3): void {
    const up = dir.clone().normalize();
    let north = new THREE.Vector3(0, 1, 0).addScaledVector(up, -up.y);
    if (north.lengthSq() < 1e-6) north = new THREE.Vector3(1, 0, 0).addScaledVector(up, -up.x);
    north.normalize();
    const east = new THREE.Vector3().crossVectors(north, up);
    this.frame.setFromRotationMatrix(new THREE.Matrix4().makeBasis(east, north, up));
    this.vel.set(0, 0);
    this.targetHeight = this.probe.surfaceRadius(up);
  }

  /** Glides the view to a direction over about half a second (H: jump to the Spiritcaller). */
  flyTo(dir: THREE.Vector3): void {
    const keep = this.frame.clone();
    const targetHeight = this.targetHeight;
    this.lookAtDirection(dir);
    this.fly = this.frame.clone();
    this.frame.copy(keep);
    this.targetHeight = targetHeight;
  }

  private fly: THREE.Quaternion | null = null;

  /** 0 when fully zoomed out, 1 when fully zoomed in. */
  get zoomT(): number {
    const t = Math.log(this.dist / MIN_DIST) / Math.log(MAX_DIST / MIN_DIST);
    return 1 - THREE.MathUtils.clamp(t, 0, 1);
  }

  /** Degrees below the horizon the camera looks at this zoom. */
  get pitchDeg(): number {
    const t = THREE.MathUtils.smoothstep(this.zoomT, 0.3, 1);
    return MAX_PITCH_DEG + (MIN_PITCH_DEG - MAX_PITCH_DEG) * t;
  }

  /** Angle of the view away from straight down (radians). */
  get tilt(): number {
    return THREE.MathUtils.degToRad(90 - this.pitchDeg);
  }

  /** Arrow-key spin input, -1..1 on each axis (x: east, y: north). */
  readonly keySpin = new THREE.Vector2();

  /** Whether a left-drag spins the globe (false while a sculpting tool owns the left button). */
  leftDragRotates: () => boolean = () => true;

  private onDown = (e: PointerEvent) => {
    if (e.button === 0 && this.leftDragRotates()) this.dragging = 'rotate';
    else if (e.button === 1) {
      e.preventDefault(); // no autoscroll
      this.dragging = 'rotate';
    } else if (e.button === 2) this.dragging = 'turn';
    else return;
    this.dragButton = e.button;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.vel.set(0, 0);
    this.pxVel.set(0, 0);
    this.moveInterval = 16;
    this.headingVel = 0;
    this.lastMoveTime = e.timeStamp;
    this.dom.setPointerCapture?.(e.pointerId);
  };

  private onMove = (e: PointerEvent) => {
    if (!this.dragging) return;
    const dx = e.clientX - this.lastX;
    const dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.pendingDX += dx;
    this.pendingDY += dy;
    const dtMs = Math.max(1, e.timeStamp - this.lastMoveTime);
    this.moveInterval += (Math.min(dtMs, 500) - this.moveInterval) * 0.3;
    const k = Math.min(1, dtMs / 50);
    this.pxVel.lerp(new THREE.Vector2((dx * 1000) / dtMs, (dy * 1000) / dtMs), k);
    this.lastMoveTime = e.timeStamp;
  };

  private onUp = (e: PointerEvent) => {
    // Only the button that started the drag ends it.
    if (!this.dragging || e.button !== this.dragButton) return;
    // Fling with the pointer's recent velocity, unless it rested before release.
    const rested = e.timeStamp - this.lastMoveTime > Math.max(90, this.moveInterval * 2);
    const rpp = this.radiansPerPixel();
    if (this.dragging === 'rotate') {
      this.vel.set(-this.pxVel.x * rpp, this.pxVel.y * rpp);
      const max = 2.5; // radians/second
      if (this.vel.length() > max) this.vel.setLength(max);
    } else {
      this.headingVel = this.pxVel.x * 0.006;
    }
    if (rested) {
      this.vel.set(0, 0);
      this.headingVel = 0;
    }
    this.dragging = null;
    this.dom.releasePointerCapture?.(e.pointerId);
  };

  /** Stage 14a: wheel events something else uses (Shift+wheel turns the build ghost): no zoom for them. */
  wheelBlocked: (e: WheelEvent) => boolean = () => false;

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (this.wheelBlocked(e)) return;
    const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    this.targetDist = THREE.MathUtils.clamp(this.targetDist * Math.exp(delta * 0.0015), MIN_DIST, MAX_DIST);
  };

  zoomBy(factor: number): void {
    this.targetDist = THREE.MathUtils.clamp(this.targetDist * factor, MIN_DIST, MAX_DIST);
  }

  /** Radians of planet rotation per screen pixel at the current zoom. */
  private radiansPerPixel(): number {
    const h = this.dom.clientHeight || 1;
    const viewH = 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.dist;
    // At low tilt the ground under the cursor follows it; at high tilt the far
    // ground is further away, so the near-centre point is a good compromise.
    return viewH / h / this.targetHeight;
  }

  private rotateFrame(east: number, north: number): void {
    // Rotate the frame so the target moves `east` / `north` radians in the
    // heading-adjusted directions.
    const c = Math.cos(this.heading), s = Math.sin(this.heading);
    const e = east * c + north * s;
    const n = -east * s + north * c;
    if (e !== 0) {
      _q.setFromAxisAngle(_axis.set(0, 1, 0), e);
      this.frame.multiply(_q);
    }
    if (n !== 0) {
      _q.setFromAxisAngle(_axis.set(1, 0, 0), -n);
      this.frame.multiply(_q);
    }
    this.frame.normalize();
  }

  update(dt: number): void {
    dt = Math.min(dt, 0.1);
    const rpp = this.radiansPerPixel();
    if (this.dragging === 'rotate') {
      // Dragging right moves the land right: the target moves west.
      const east = -this.pendingDX * rpp;
      const north = this.pendingDY * rpp;
      this.rotateFrame(east, north);
    } else if (this.dragging === 'turn') {
      const dh = this.pendingDX * 0.006;
      this.heading += dh;
    } else {
      // Inertia.
      const decay = Math.exp(-dt * 4.5);
      this.vel.multiplyScalar(decay);
      this.headingVel *= decay;
      if (this.vel.lengthSq() > 1e-10) this.rotateFrame(this.vel.x * dt, this.vel.y * dt);
      this.heading += this.headingVel * dt;
    }
    this.pendingDX = 0;
    this.pendingDY = 0;
    if (this.fly) {
      if (this.dragging === 'rotate' || this.keySpin.lengthSq() > 0) this.fly = null;
      else {
        this.frame.slerp(this.fly, 1 - Math.exp(-dt * 7));
        if (this.frame.angleTo(this.fly) < 1e-4) this.fly = null;
      }
    }
    if (this.keySpin.lengthSq() > 0 && this.dragging !== 'rotate') {
      // About 500 screen pixels per second, whatever the zoom.
      const k = rpp * 500 * dt;
      this.rotateFrame(this.keySpin.x * k, this.keySpin.y * k);
      this.vel.set(0, 0);
    }

    // Smooth zoom.
    this.dist += (this.targetDist - this.dist) * (1 - Math.exp(-dt * 10));

    // Frame axes.
    const up = new THREE.Vector3(0, 0, 1).applyQuaternion(this.frame);
    const north0 = new THREE.Vector3(0, 1, 0).applyQuaternion(this.frame);
    const north = north0.applyAxisAngle(up, -this.heading);

    // Look-at point sits on the ground (smoothed so it doesn't jump on cliffs).
    const ground = this.probe.surfaceRadius(up);
    this.targetHeight += (ground - this.targetHeight) * (1 - Math.exp(-dt * 6));
    const target = up.clone().multiplyScalar(this.targetHeight);

    const tilt = this.tilt;
    const offset = up.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(north, -Math.sin(tilt));
    const pos = target.clone().addScaledVector(offset, this.dist);

    // Never inside the terrain: check under the camera and a little around it.
    const dir = _v.copy(pos).normalize();
    let minR = this.probe.surfaceRadius(dir);
    const side = new THREE.Vector3().crossVectors(dir, north).normalize();
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const d = dir.clone().addScaledVector(north, a * 0.012).addScaledVector(side, b * 0.012).normalize();
      minR = Math.max(minR, this.probe.surfaceRadius(d));
    }
    minR += CLEARANCE;
    if (pos.length() < minR) pos.setLength(minR);

    this.camera.position.copy(pos);
    this.camera.up.copy(north).multiplyScalar(Math.cos(tilt)).addScaledVector(up, Math.sin(tilt));
    this.camera.lookAt(target);
    // Tight near plane up close, looser far away, for depth precision.
    const near = THREE.MathUtils.clamp(this.dist * 0.02, 0.05, 4);
    if (Math.abs(this.camera.near - near) > 1e-4) {
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }
  }
}
