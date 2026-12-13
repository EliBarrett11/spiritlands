// Stage 11b: drawing the canoe and the balloon (client only; it reads the
// sim's Vehicle entities and never changes them). Stage 14a: both are real
// 3D models (model/vehicles/), drawn by the buildings' instanced model view
// (model/lodgeView.ts) with the same atlas, pixel look, outline, light and
// tribe colours; the old pictures are gone.
//
// The canoe lies on the water along its heading (no mirroring), sits low,
// pitches and rolls on the waves and bobs; an empty one rocks at its pier.
// Its passengers sit in a row on the thwarts, each its picture's top half
// with its depth at its seat, so the hull's near side hides the hips; each
// paddles with a modelled paddle (its own instance), the blades dipping in
// turn. Sinking (the sim's 3 s), it tips bow down, rolls and slides forward
// and under the water, and its passengers are thrown out, ragdolling.
//
// The balloon floats with its basket about six Kin heights over the ground
// (Vehicle.alt), following the ground's height smoothly, turned to its
// heading, swaying and tilting into its movement. Its passengers' heads and
// shoulders show over the basket's rim. A soft shadow on the ground marks
// where it is, with the selection ring round it. Lowering follows the sim's
// 2 s timer down; falling (2.5 s) it sags, spins about itself and tips over.
//
// Every frame this fills `drawn` (where each is, its wake and paddle points,
// its burner) for vehicleFx.ts, and pushes screen boxes (for picking: the
// balloon's whole shape in the air), health bars and decals into the
// EntityView it draws beside.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import { FACES } from '../sim/planet';
import {
  type Entity, type Kin, type Vehicle, KIND_BALLOON, KIND_CANOE, KIND_KIN, KIN_HEIGHT_MILLI, ROLE_KIN,
  VEH_MOVING, VEH_UNLOADING, VEH_WRECKED,
  KIND_LODGE, VEH_IDLE, // 11e(D)
} from '../sim/entities';
import { KIN_ABOARD } from '../sim/kin';
import { HEIGHT_SCALE, PLANET_RADIUS, type PlanetView } from './planetMesh';
import { type EntityView, FOOT_DEPTH_BIAS_CELLS, ROLE_ART, ROLE_SCALE, positionDir } from './entityView';
// 11e(D): a new canoe or balloon waits at its yard; 11h(H): its lodge's model hides its own balloon or canoe meanwhile.
import { YARD_CELLS, balloonWaitPoint, canoeWaitPoint, vehicleWaiting, waitWeight } from './model/buildingRules';
import { modelBuildings, placeToWorld, type ModelBuildingView, type LodgePlacement } from './model/lodgeView';
import { CANOE, PADDLE, canoeSeatPoint } from './model/vehicles/canoe';
import { BALLOON } from './model/vehicles/balloon';
import type { PackedAtlas, SpriteFrame } from './spriteAtlas';
import { DECAL_HOVER, DECAL_SELECT, DECAL_SHADOW, DECAL_TRIBE } from './spriteBatch';
import { FOG_SEEN } from './fogView';
import { type AnimLibrary, frameSlot, ragdollTime } from './anims';
import {
  BALLOON_CRUISE_KIN, BALLOON_FALL_TICKS, BALLOON_HEAD_SHARE, BALLOON_LOWER_TICKS, BALLOON_SWAY,
  CANOE_DRAFT, CANOE_ROCK, CANOE_SINK_TICKS, CANOE_SITTER_SHARE, CANOE_WAVES, PADDLE_STROKE,
  approachAltitude, balloonCruise, balloonFall, canoeSink,
  fallAltitude, lowerAltitude, topOf, vehicleMaxHp, wreckProgress,
} from './vehicleLook';

/** A vehicle as drawn this frame (for the effects). */
export interface DrawnVehicle {
  id: number;
  kind: number;
  tribe: number;
  state: number;
  /** Canoe: its middle on the water. Balloon: the bottom of its basket. */
  pos: THREE.Vector3;
  /** The ground (or water surface) under it, and the planet's up there. */
  ground: THREE.Vector3;
  up: THREE.Vector3;
  /** Its heading along the ground (unit), and how fast it is drawn moving (cells a second). */
  heading: THREE.Vector3;
  speed: number;
  /** Sinking, falling or lowering: how far through (0..1); else 0. */
  t: number;
  overWater: boolean;
  /** Canoe: its two ends on the water (the stern trails), and its side (unit). */
  bow: THREE.Vector3;
  stern: THREE.Vector3;
  side: THREE.Vector3;
  /** Canoe: paddle blades dipping into the water this frame. */
  strokes: THREE.Vector3[];
  /** Balloon: the burner, how hard it burns (0..1), the envelope's middle, its height above the ground (Kin heights) and drawn height. */
  burner: THREE.Vector3;
  burn: number;
  envelope: THREE.Vector3;
  alt: number;
  height: number;
  /** Passengers thrown out reaching the water or the ground this frame (splashes, dust). */
  landed: { pos: THREE.Vector3; water: boolean }[];
  /** The canoe or balloon reached the bottom of its wreck this frame (gone under; hit the ground). */
  ended: boolean;
}

/** Fake vehicles and passengers drawn as if they were in the match (debug pages; never in the sim). */
export interface VehicleExtras {
  vehicles: Vehicle[];
  kin: Map<number, Kin>;
}

/** What the view needs from the selection this frame. */
export interface VehicleDrawOptions {
  selected: number;
  hover: number;
}

interface Track {
  /** Smoothed height of the ground under a balloon (world radius), its floating height (Kin heights) and last frame's. */
  ground: number;
  alt: number;
  lastAlt: number;
  /** Height when a lowering or fall began. */
  from: number;
  fromState: number;
  heading: THREE.Vector3;
  flip: boolean;
  last: THREE.Vector3 | null;
  speed: number;
  hp: number;
  hitAt: number;
  /** Client time the wreck began (for passengers thrown out), and passengers already landed. */
  wreckAt: number;
  ejected: Set<number>;
  ended: boolean;
  phase: number;
  /** Paddle stroke phase last frame per seat (to spot a blade dipping in). */
  strokes: number[];
  /** The passengers last seen aboard (a sinking canoe's are put in the water at once; they are thrown from these seats). */
  seated: number[];
  /** 14a: its record in `drawn`, reused frame to frame (no allocation a frame). */
  rec: DrawnVehicle | null;
  /** 14a: this frame's passengers aboard (aboard()), reused. */
  aboard: { k: Kin; seat: number }[];
}

/** How much of a unit in deep water shows above it (from the top). */
const SWIMMER_SHARE = 0.4;

const _p = new THREE.Vector3();
const _q = new THREE.Vector3();
const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _view = new THREE.Vector3();
const _ndc = new THREE.Vector3();
const _h = new THREE.Vector3();
const _s = new THREE.Vector3();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
// 14a: scratch for the per-frame vehicle work (no allocations per vehicle, sitter or paddle).
const _surface = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _mUp = new THREE.Vector3();
const _mFwd = new THREE.Vector3();
const _seat = new THREE.Vector3();
const _grip = new THREE.Vector3();
const _pUp = new THREE.Vector3();
const _pFwd = new THREE.Vector3();
const _toCam = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _depth = new THREE.Vector3();
const _nrm = new THREE.Vector3();
/** 14a: a still's top share (the sitter's or the head's picture), cropped once per frame and share. */
const _tops = new Map<number, WeakMap<SpriteFrame, SpriteFrame>>();
function cropTop(f: SpriteFrame, share: number): SpriteFrame {
  let m = _tops.get(share);
  if (!m) _tops.set(share, (m = new WeakMap()));
  let c = m.get(f);
  if (!c) m.set(f, (c = topOf(f, share)));
  return c;
}
/** The canoe's seats (model steps), made once. */
const CANOE_SEAT_POINTS = Array.from({ length: CANOE.seats }, (_, k) => canoeSeatPoint(k));
/** 14a: paddles are left out past this many cells from the camera (a few pixels long there). */
const PADDLE_CELLS = 40;

/** The heading of a vehicle (its 16.16 unit step on its face) as a world direction along the ground at `up`. */
export function headingOf(v: Vehicle, up: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 | null {
  if (v.dirX === 0 && v.dirY === 0) return null;
  const f = FACES[v.face];
  if (!f) return null;
  out.set(f.u[0] * v.dirX + f.v[0] * v.dirY, f.u[1] * v.dirX + f.v[1] * v.dirY, f.u[2] * v.dirX + f.v[2] * v.dirY);
  out.addScaledVector(up, -out.dot(up));
  if (out.lengthSq() < 1e-12) return null;
  return out.normalize();
}

export class VehicleView {
  readonly drawn: DrawnVehicle[] = [];
  /** Debug pages' fake vehicles (null: none). */
  extras: VehicleExtras | null = null;
  private prev = new Map<number, THREE.Vector3>();
  private tracks = new Map<number, Track>();
  private lastTime = -1;
  private kinH: number;
  private kinPx: number;
  /** Kin in mid-air from a sinking canoe this frame: EntityView skips them (it draws them once they are down). */
  private thrown = new Set<number>();
  /** 11e(D): where each vehicle was first seen (its launch spot, for waiting at its yard). */
  private born = new Map<number, THREE.Vector3>();
  /** 11h(H): the lodges with their vehicle waiting (their model's balloon or canoe hidden; EntityView reads it). */
  private waiting = new Set<number>();

  /** 14a: the paddles drawn last frame (model ids), to forget the ones no longer drawn. */
  private paddles = new Set<number>();
  private paddlesNow = new Set<number>();
  private seen = new Set<number>();
  private list: Vehicle[] = [];

  constructor(private atlas: PackedAtlas, private anims: AnimLibrary, private ev: EntityView) {
    this.kinH = (KIN_HEIGHT_MILLI / 1000) * ev.cell;
    const kf = atlas.has('kin_idle') ? atlas.get('kin_idle').frames[0]! : null;
    this.kinPx = kf ? this.kinH / kf.h : 0;
    ev.thrownKin = this.thrown;
  }

  /** Every vehicle the view knows of: the match's and the debug page's. */
  vehicles(match: MatchState): Vehicle[] {
    const out = this.list;
    out.length = 0;
    for (const e of match.entities.list) if (e.kind === KIND_CANOE || e.kind === KIND_BALLOON) out.push(e as Vehicle);
    if (this.extras) out.push(...this.extras.vehicles);
    return out;
  }

  /** An entity by id, the debug page's fakes first. */
  entity(match: MatchState, id: number): Entity | Vehicle | undefined {
    return this.extras?.kin.get(id) ?? this.extras?.vehicles.find((v) => v.id === id) ?? match.entities.byId.get(id);
  }

  /** Call just before a sim step: remembers where every vehicle was (for interpolation). */
  snapshot(match: MatchState): void {
    for (const v of this.vehicles(match)) {
      let p = this.prev.get(v.id);
      if (!p) this.prev.set(v.id, (p = new THREE.Vector3()));
      positionDir(match.planet.n, v.face, v.x, v.y, p);
    }
  }

  reset(): void {
    this.prev.clear();
    this.tracks.clear();
    this.drawn.length = 0;
  }

  private track(id: number): Track {
    let t = this.tracks.get(id);
    if (!t) {
      t = {
        ground: 0, alt: -1, lastAlt: -1, from: 0, fromState: -1, heading: new THREE.Vector3(), flip: false, last: null, speed: 0,
        hp: -1, hitAt: -99, wreckAt: -1, ejected: new Set(), ended: false, phase: Math.random(), strokes: [], seated: [], rec: null, aboard: [],
      };
      this.tracks.set(id, t);
    }
    return t;
  }

  /** The interpolated direction of a vehicle. */
  dirOf(match: MatchState, v: Vehicle, alpha: number, out: THREE.Vector3): THREE.Vector3 {
    positionDir(match.planet.n, v.face, v.x, v.y, out);
    const p = this.prev.get(v.id);
    if (p && p.distanceToSquared(out) < 1e-4) out.lerpVectors(p, out, alpha).normalize();
    return out;
  }

  /** Draws every vehicle (after EntityView.update, before EntityView.finish). */
  draw(
    match: MatchState, view: PlanetView, camera: THREE.PerspectiveCamera, alpha: number, time: number, w: number, h: number,
    opts: VehicleDrawOptions,
  ): void {
    this.drawn.length = 0;
    const ml = modelBuildings();
    this.paddlesNow.clear();
    this.thrown.clear();
    const dt = this.lastTime < 0 ? 0 : Math.min(0.25, Math.max(0, time - this.lastTime));
    this.lastTime = time;
    const seen = this.seen;
    seen.clear();
    const waiting = this.waiting; // 11h(H): Balloon Lodges and Docks with their vehicle waiting
    waiting.clear();
    this.ev.hiddenParts = waiting;
    for (const v of this.vehicles(match)) {
      if (v.dead) continue;
      seen.add(v.id);
      // 11e(D): where it was launched (first seen), before the fog check so it is known when it comes into sight.
      if (!this.born.has(v.id)) this.born.set(v.id, positionDir(match.planet.n, v.face, v.x, v.y, new THREE.Vector3()));
      // Fog: another tribe's vehicle shows only in sight (a debug page's fakes always show).
      if (v.tribe !== this.ev.localTribe && this.ev.known(match, v.node) < FOG_SEEN && !this.extras?.vehicles.includes(v)) continue;
      const dir = this.dirOf(match, v, alpha, _dir);
      if (this.waitAtYard(match, v, dir)) waiting.add(v.home);
      if (!ml?.ready) continue;
      if (v.kind === KIND_CANOE) this.drawCanoe(match, view, camera, ml, v, dir, alpha, time, dt, w, h, opts);
      else this.drawBalloon(match, view, camera, ml, v, dir, alpha, time, dt, w, h, opts);
    }
    this.drawSwimmers(match, view, camera, alpha, time);
    for (const id of this.tracks.keys()) if (!seen.has(id)) { this.tracks.delete(id); this.prev.delete(id); ml?.forget(id); }
    for (const id of this.paddles) if (!this.paddlesNow.has(id)) ml?.forget(id);
    [this.paddles, this.paddlesNow] = [this.paddlesNow, this.paddles];
    for (const id of this.born.keys()) if (!seen.has(id)) this.born.delete(id); // 11e(D)
  }

  /**
   * 11e(D): a new canoe waits on the water at its Dock's pier, a new balloon
   * on the ground in front of its lodge's ramp (model/buildingRules.ts, the
   * models' anchors). Near where it was launched, `dir` moves there (sliding
   * back to the sim's place as it leaves); an idle canoe lies along the
   * slipway, bow out. Returns whether it is waiting (the lodge's model then
   * hides its own balloon or canoe).
   */
  private waitAtYard(match: MatchState, v: Vehicle, dir: THREE.Vector3): boolean {
    if (v.home < 0 || v.state === VEH_WRECKED) return false;
    const l = match.entities.byId.get(v.home);
    if (!l || l.kind !== KIND_LODGE || l.wreck) return false;
    const ml = modelBuildings();
    const pl = ml?.placed.get(l.id);
    const m = pl ? ml!.modelOf(pl.type) : null;
    const born = this.born.get(v.id);
    if (!pl || !m || !born) return false;
    const cell = this.ev.cell;
    const spot = v.kind === KIND_CANOE ? canoeWaitPoint(m, pl, _p) : balloonWaitPoint(m, pl, _p);
    if (!spot) return false;
    // Launched at its yard (the sim puts it on the ring round the lodge, any side), not first seen far off.
    if (born.distanceTo(_q.copy(pl.origin).normalize()) * PLANET_RADIUS > cell * YARD_CELLS) return false;
    const dist = positionDir(match.planet.n, v.face, v.x, v.y, _q).distanceTo(born) * PLANET_RADIUS / cell;
    const w = waitWeight(dist);
    if (w <= 0) return false;
    dir.multiplyScalar(PLANET_RADIUS).lerp(spot, w).normalize();
    if (v.kind === KIND_CANOE && v.dirX === 0 && v.dirY === 0 && w > 0.5) {
      // Lying along the slipway, its bow out to the water (the model's +z, the pier side).
      this.track(v.id).heading.copy(pl.fwd);
    }
    return vehicleWaiting({ idle: v.state === VEH_IDLE, alt: v.kind === KIND_BALLOON ? v.alt : 0, distCells: dist });
  }

  /** Common per-frame bookkeeping: the drawn speed and the hits (for the health bar). */
  private follow(t: Track, v: Vehicle, pos: THREE.Vector3, dt: number, time: number): void {
    if (t.last && dt > 0) {
      const sp = t.last.distanceTo(pos) / this.ev.cell / dt;
      t.speed += (Math.min(sp, 6) - t.speed) * (1 - Math.exp(-dt * 6));
    }
    if (!t.last) t.last = new THREE.Vector3();
    t.last.copy(pos);
    if (t.hp >= 0 && v.hp < t.hp) t.hitAt = time;
    t.hp = v.hp;
    if (v.state === VEH_WRECKED && t.wreckAt < 0) t.wreckAt = time;
    if (v.state !== VEH_WRECKED) { t.wreckAt = -1; t.ejected.clear(); t.ended = false; }
  }

  /** The heading to draw: the sim's, else the last one, else along the screen. */
  private heading(v: Vehicle, t: Track, up: THREE.Vector3, camera: THREE.Camera): THREE.Vector3 {
    if (headingOf(v, up, _h)) {
      if (t.heading.lengthSq() < 0.5) t.heading.copy(_h);
      else t.heading.lerp(_h, 0.25).normalize();
    }
    if (t.heading.lengthSq() < 0.5) t.heading.setFromMatrixColumn(camera.matrixWorld, 0);
    t.heading.addScaledVector(up, -t.heading.dot(up));
    if (t.heading.lengthSq() < 1e-10) t.heading.set(1, 0, 0).addScaledVector(up, -up.x);
    return t.heading.normalize();
  }

  /** A world point's screen position (pixels, y down) into _ndc; false if behind the camera. */
  private project(p: THREE.Vector3, camera: THREE.Camera, w: number, h: number): boolean {
    _ndc.copy(p).project(camera);
    if (_ndc.z > 1) return false;
    _ndc.x = (_ndc.x * 0.5 + 0.5) * w;
    _ndc.y = (-_ndc.y * 0.5 + 0.5) * h;
    return true;
  }

  /** Whether a point is on the camera's side of the planet. */
  private facing(p: THREE.Vector3, camera: THREE.Camera): boolean {
    return _q.subVectors(camera.position, p).dot(p) > 0;
  }

  /** How strongly the health bar shows: while selected, and for a while after a hit. */
  private barAlpha(t: Track, time: number, selected: boolean): number {
    if (selected) return 1;
    const since = time - t.hitAt;
    return since < 3 ? 1 : Math.max(0, 1 - (since - 3));
  }

  /** The idle picture of a passenger's role (the still), as drawn sitting. */
  private still(k: Kin): SpriteFrame | null {
    const art = ROLE_ART[k.role] ?? ROLE_ART[ROLE_KIN]!;
    const id = this.atlas.has(art.still) ? art.still : 'kin_idle';
    return this.atlas.has(id) ? this.atlas.get(id).frames[0]! : null;
  }

  /** A passenger thrown out: its ragdoll frame `s` seconds in, or its still. */
  private ragdoll(k: Kin, s: number): SpriteFrame | null {
    const art = ROLE_ART[k.role] ?? ROLE_ART[ROLE_KIN]!;
    const id = `${art.prefix}_ragdoll`;
    const d = this.atlas.has(id) ? this.anims.get(id) : undefined;
    if (d) return this.atlas.get(id).frames[d.frames[frameSlot(d, ragdollTime(d, s))]!.index]!;
    return this.still(k);
  }

  /** Passengers still aboard, in seat order (each with its seat number). */
  private aboard(match: MatchState, v: Vehicle, t: Track): { k: Kin; seat: number }[] {
    const out = t.aboard;
    out.length = 0;
    // The sim empties a sinking canoe at once (its passengers go into the water): throw them from where they sat.
    const thrownOut = v.kind === KIND_CANOE && v.state === VEH_WRECKED && v.passengers.length === 0;
    const ids = thrownOut ? t.seated : v.passengers;
    for (let seat = 0; seat < ids.length; seat++) {
      const k = this.entity(match, ids[seat]!);
      if (!k || k.kind !== KIND_KIN || k.dead || !(thrownOut || (k as Kin).state === KIN_ABOARD)) continue;
      const slot = (out[out.length] ??= { k: k as Kin, seat });
      slot.k = k as Kin;
      slot.seat = seat;
    }
    if (v.state !== VEH_WRECKED) { t.seated.length = 0; for (const id of v.passengers) t.seated.push(id); }
    return out;
  }

  // --- units in deep water (put there by a wreck; the sim drowns them after 2 s unless land comes near)

  /** Head and shoulders above the water, bobbing and flailing; EntityView skips them meanwhile. */
  private drawSwimmers(match: MatchState, view: PlanetView, camera: THREE.Camera, alpha: number, time: number): void {
    const ev = this.ev, cell = ev.cell;
    for (const e of match.entities.list) {
      if (e.kind !== KIND_KIN || e.dead || !(e.drown > 0) || this.thrown.has(e.id)) continue;
      this.thrown.add(e.id);
      if (e.tribe !== ev.localTribe && ev.known(match, e.node) < FOG_SEEN) continue;
      const still = this.still(e);
      if (!still) continue;
      const pos = ev.worldPos(match, view, e, alpha, new THREE.Vector3());
      const up = pos.clone().normalize();
      if (!this.facing(pos, camera)) continue;
      const kh = still.h * this.kinPx * (ROLE_SCALE[e.role] ?? 1);
      const ph = e.id * 1.7;
      const top = pos.clone().addScaledVector(up, Math.sin(time * 3.1 + ph) * cell * 0.03 - kh * 0.02);
      ev.sprites.add(top, topOf(still, SWIMMER_SHARE), kh * SWIMMER_SHARE, (e.id & 1) === 1, 0, 0, up, {
        tribe: e.tribe, pose: { sx: 1, sy: 1, shear: 0, rot: 0.22 * Math.sin(time * 5.3 + ph) },
      });
      ev.decals.add(pos, cell * 0.28, DECAL_TRIBE + Math.max(0, e.tribe), 0.35 * ev.markerStrength);
    }
  }

  // --- the canoe

  /** A model's placement axes turned by pitch (about its right: + tips the front down) and roll (about its front). */
  private tilt(up: THREE.Vector3, fwd: THREE.Vector3, pitch: number, roll: number, outUp: THREE.Vector3, outFwd: THREE.Vector3): void {
    _right.crossVectors(up, fwd).normalize();
    _qa.setFromAxisAngle(_right, pitch);
    _qb.setFromAxisAngle(fwd, roll);
    _qa.multiply(_qb);
    outUp.copy(up).applyQuaternion(_qa);
    outFwd.copy(fwd).applyQuaternion(_qa);
  }

  /** Whether a heading points left on screen (the sitters' pictures face it), with a little hold near straight on. */
  private facesLeft(t: Track, pos: THREE.Vector3, heading: THREE.Vector3, camera: THREE.Camera, w: number, h: number): boolean {
    if (this.project(pos, camera, w, h)) {
      const x0 = _ndc.x;
      if (this.project(_p.copy(pos).addScaledVector(heading, this.ev.cell), camera, w, h)) {
        const dx = _ndc.x - x0;
        if (Math.abs(dx) > 2) t.flip = dx < 0;
      }
    }
    return t.flip;
  }

  /** The screen box round a placed model's box (steps), or null off screen. */
  private screenBox(p: LodgePlacement, min: readonly number[], max: readonly number[], camera: THREE.Camera, w: number, h: number): { x0: number; x1: number; y0: number; y1: number } | null {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let k = 0; k < 8; k++) {
      placeToWorld(p, k & 1 ? max[0]! : min[0]!, k & 2 ? max[1]! : min[1]!, k & 4 ? max[2]! : min[2]!, _q);
      if (!this.project(_q, camera, w, h)) continue;
      x0 = Math.min(x0, _ndc.x); x1 = Math.max(x1, _ndc.x); y0 = Math.min(y0, _ndc.y); y1 = Math.max(y1, _ndc.y);
    }
    if (!(x1 > x0) || x1 < -50 || x0 > w + 50 || y1 < -50 || y0 > h + 50) return null;
    return { x0, x1, y0, y1 };
  }

  /** The point a sitter's depth is taken at: `at`, pushed back from the camera by the sprites' foot bias (so the depth is `at`'s own). */
  private depthAt(at: THREE.Vector3, camera: THREE.Camera): THREE.Vector3 {
    return _depth.copy(at).addScaledVector(_view.subVectors(camera.position, at).normalize(), -FOOT_DEPTH_BIAS_CELLS * this.ev.cell);
  }

  private drawCanoe(
    match: MatchState, view: PlanetView, camera: THREE.PerspectiveCamera, ml: ModelBuildingView, v: Vehicle, dir: THREE.Vector3,
    alpha: number, time: number, dt: number, w: number, h: number, opts: VehicleDrawOptions,
  ): void {
    const { ev } = this;
    const cell = ev.cell;
    const t = this.track(v.id);
    const up = _up.copy(dir);
    // On the water (at sea level), or on the ground if it stands on land (a debug page).
    const surface = ev.groundPos(view, dir, _surface, 0);
    const overWater = view.heightAt(dir) <= 0.05;
    this.follow(t, v, surface, dt, time);
    const heading = this.heading(v, t, up, camera);
    const wrecked = v.state === VEH_WRECKED;
    const sinkT = wrecked ? wreckProgress(v.timer, CANOE_SINK_TICKS, alpha) : 0;
    const sink = canoeSink(sinkT);
    const empty = v.passengers.length === 0;
    const moving = v.state === VEH_MOVING || t.speed > 0.15;
    const calm = 1 - sinkT;
    // The waves: a bob, a pitch and a roll, out of step; an empty canoe at its pier rocks more.
    const ph = t.phase * 6.3, W = CANOE_WAVES;
    let pitch = Math.sin(time * W.rate * 0.8 + ph) * W.pitch * calm + sink.pitch;
    let roll = Math.sin(time * W.rate * 1.1 + ph * 1.7) * W.roll * calm + sink.roll * (t.phase > 0.5 ? 1 : -1);
    if (empty && !moving && !wrecked) roll += Math.sin(time * CANOE_ROCK.rate + ph) * CANOE_ROCK.angle;
    if (moving && !wrecked) pitch -= 0.025; // the bow lifts a little under way
    const lift = Math.sin(time * W.rate + ph) * W.lift * calm - (empty ? CANOE_DRAFT.empty : CANOE_DRAFT.loaded) - sink.under;
    const origin = _origin.copy(surface).addScaledVector(up, lift * cell).addScaledVector(heading, sink.slide * cell);
    const mUp = _mUp, mFwd = _mFwd;
    this.tilt(up, heading, pitch, roll, mUp, mFwd);
    const selected = opts.selected === v.id;
    const hover = opts.hover === v.id;
    const pl = ml.place('canoe', v.id, origin, mUp, mFwd, camera, cell, {
      tribe: v.tribe, highlight: selected ? 0.2 : hover ? 0.3 : 0, opacity: sink.opacity,
    });
    const side = pl.right;
    const toCam = _toCam.subVectors(camera.position, surface).normalize();
    const paddles = camera.position.distanceTo(surface) < PADDLE_CELLS * cell;

    // The passengers, in a row on the thwarts, their hips inside the hull.
    const aboard = this.aboard(match, v, t);
    const d = this.record(t, v);
    const strokes = d.strokes;
    const landed = d.landed;
    const left = this.facesLeft(t, surface, heading, camera, w, h);
    for (const { k, seat } of aboard) {
      const still = this.still(k);
      if (!still) continue;
      const scale = ROLE_SCALE[k.role] ?? 1;
      const kh = still.h * this.kinPx * scale;
      const sp = CANOE_SEAT_POINTS[Math.min(seat, CANOE.seats - 1)]!;
      const seatPt = placeToWorld(pl, sp[0], sp[1], sp[2], _seat);
      if (wrecked) {
        // Thrown out as it goes down: an arc to the side, ragdolling, into a splash.
        const s = t.wreckAt >= 0 ? time - t.wreckAt - seat * 0.06 : 0;
        if (s < 0) continue;
        const fly = Math.min(1, s / 0.75);
        // Where it comes down: beside the canoe, or (a real unit put in the water) where the sim has it.
        const real = k.state !== KIN_ABOARD;
        const splashAt = real
          ? ev.worldPos(match, view, k, alpha, new THREE.Vector3())
          : seatPt.clone().addScaledVector(side, (seat % 2 ? 1 : -1) * cell * 0.9).setLength(surface.length());
        if (fly >= 1) {
          if (!t.ejected.has(k.id)) {
            t.ejected.add(k.id);
            landed.push({ pos: splashAt, water: overWater });
          }
          continue;
        }
        if (real) this.thrown.add(k.id);
        const frame = this.ragdoll(k, s);
        if (!frame) continue;
        const p = seatPt.clone().lerp(splashAt, fly)
          .addScaledVector(up, Math.sin(Math.PI * fly) * cell * 0.9 - fly * kh * 0.3);
        ev.sprites.add(p, frame, (frame.h * this.kinPx * scale), (seat & 1) === 1, 0, 0, up, {
          tribe: k.tribe, sortPos: _p.copy(p).addScaledVector(toCam, cell * 0.7).clone(), opacity: 1 - Math.max(0, fly - 0.8) * 5,
        });
        continue;
      }
      // Sitting: the top of the picture from the hips, leaning with the stroke.
      const stroke = time * PADDLE_STROKE.rate + seat * 1.4 + t.phase * 6;
      const paddling = moving;
      const lean = paddling ? 0.1 * Math.sin(stroke) : 0.015 * Math.sin(time * 0.9 + seat);
      const sitter = cropTop(still, CANOE_SITTER_SHARE);
      ev.sprites.add(seatPt, sitter, kh * CANOE_SITTER_SHARE, left, 0, 0, mUp, {
        tribe: k.tribe, sortPos: this.depthAt(seatPt, camera), pose: { sx: 1, sy: 1 + (paddling ? 0.02 * Math.cos(stroke) : 0), shear: 0, rot: left ? -lean : lean },
      });
      // The paddle (its own model): held at chest height on the paddler's side (sides alternate down
      // the row), swept fore and aft with the stroke, the blade dipping in; resting, it lies back along the hull.
      if (!paddles) continue;
      const sideSign = seat % 2 === 0 ? 1 : -1;
      const sweep = paddling ? Math.sin(stroke) : -0.9;
      const dip = paddling ? Math.max(0, Math.cos(stroke)) : 0;
      const grip = placeToWorld(pl, sideSign * 0.1, sp[1] + 0.2 + 0.03 * dip, sp[2] + 0.04 * sweep, _grip);
      // The shaft runs from the grip down past the gunwale: outward, and back along the hull with the sweep.
      const out = paddling ? PADDLE_STROKE.out + 0.15 * dip : 1.15;
      const back = sweep * PADDLE_STROKE.sweep;
      const shaft = _s.copy(mUp).multiplyScalar(-Math.cos(out)).addScaledVector(side, sideSign * Math.sin(out))
        .addScaledVector(mFwd, -Math.sin(back)).normalize();
      const pUp = _pUp.copy(shaft).negate();
      const pFwd = _pFwd.crossVectors(mFwd, pUp);
      const pid = -(v.id * 8 + seat) - 1;
      this.paddlesNow.add(pid);
      ml.place('paddle', pid, grip, pUp, pFwd, camera, cell, { tribe: v.tribe, full: true });
      if (paddling) {
        // The blade enters the water as the stroke starts.
        const prev = t.strokes[seat];
        const phs = ((stroke / (Math.PI * 2)) % 1 + 1) % 1;
        if (prev !== undefined && prev > 0.7 && phs < 0.3) {
          strokes.push(grip.clone().addScaledVector(shaft, PADDLE.length * cell).setLength(surface.length()));
        }
        t.strokes[seat] = phs;
      }
    }

    // On the water: a soft shadow along the hull, and the selection or hover ring.
    const half = CANOE.length / 2;
    ev.decals.add(surface, cell * half * 0.62, DECAL_SHADOW, 0.45 * sink.opacity, up, heading, 3.2);
    if (selected) ev.decals.add(surface, cell * half * 0.7, DECAL_SELECT, 1, up, heading, 3.0);
    else if (hover) ev.decals.add(surface, cell * half * 0.7, DECAL_HOVER, 1, up, heading, 3.0);

    // Picking: the model's box on screen (units in it count as on it: the box reaches over their heads).
    if (!wrecked && this.facing(surface, camera)) {
      const top = aboard.length > 0 ? CANOE.rim + 0.38 : CANOE.postTop;
      const bx = this.screenBox(pl, [-CANOE.beam / 2, CANOE.keel, -half], [CANOE.beam / 2, top, half], camera, w, h);
      if (bx) {
        ev.screen.push({ id: v.id, kind: KIND_CANOE, x: (bx.x0 + bx.x1) / 2, y: bx.y1, top: bx.y0, halfW: (bx.x1 - bx.x0) / 2, depth: camera.position.distanceTo(surface) });
        const max = vehicleMaxHp(KIND_CANOE);
        const a = v.hp < max ? this.barAlpha(t, time, selected) : 0;
        if (a > 0) ev.bars.push({ x: (bx.x0 + bx.x1) / 2, y: bx.y0 - 4, hp: Math.max(0, v.hp) / max, convert: -1, caller: false, tribe: v.tribe, alpha: a, wide: true });
      }
    }
    const r = surface.length();
    placeToWorld(pl, 0, 0, half, d.bow).setLength(r);
    placeToWorld(pl, 0, 0, -half, d.stern).setLength(r);
    const ended = wrecked && sinkT >= 0.98 && !t.ended;
    if (ended) t.ended = true;
    d.pos.copy(surface); d.ground.copy(surface); d.up.copy(up); d.heading.copy(heading); d.side.copy(side);
    d.burner.copy(surface); d.envelope.copy(surface);
    d.speed = wrecked ? 0 : t.speed; d.t = sinkT; d.overWater = overWater; d.burn = 0; d.alt = 0; d.height = CANOE.postTop * cell; d.ended = ended;
    this.drawn.push(d);
  }

  /** 14a: a vehicle's record in `drawn`, reused frame to frame (its lists emptied). */
  private record(t: Track, v: Vehicle): DrawnVehicle {
    const V = () => new THREE.Vector3();
    const d = (t.rec ??= {
      id: v.id, kind: v.kind, tribe: v.tribe, state: v.state, pos: V(), ground: V(), up: V(), heading: V(), speed: 0, t: 0, overWater: false,
      bow: V(), stern: V(), side: V(), strokes: [], burner: V(), burn: 0, envelope: V(), alt: 0, height: 0, landed: [], ended: false,
    });
    d.id = v.id; d.kind = v.kind; d.tribe = v.tribe; d.state = v.state;
    d.strokes.length = 0;
    d.landed.length = 0;
    return d;
  }

  // --- the balloon

  private drawBalloon(
    match: MatchState, view: PlanetView, camera: THREE.PerspectiveCamera, ml: ModelBuildingView, v: Vehicle, dir: THREE.Vector3,
    alpha: number, time: number, dt: number, w: number, h: number, opts: VehicleDrawOptions,
  ): void {
    const { ev, kinH } = this;
    const cell = ev.cell;
    const t = this.track(v.id);
    const up = _up.copy(dir);
    const groundPt = ev.groundPos(view, dir, _surface, 0);
    const overWater = view.heightAt(dir) <= 0.05;
    // The ground's height under it, smoothed: it floats over hills, not along every bump.
    const gr = groundPt.length();
    t.ground = t.ground <= 0 ? gr : t.ground + (gr - t.ground) * (1 - Math.exp(-dt * 1.6));
    // Its height above the ground (Kin heights).
    const wrecked = v.state === VEH_WRECKED;
    const lowering = v.state === VEH_UNLOADING;
    if (t.alt < 0) t.alt = balloonCruise(v.alt);
    if ((wrecked || lowering) && t.fromState !== v.state) { t.from = t.alt; t.fromState = v.state; }
    if (!wrecked && !lowering) t.fromState = -1;
    let fallT = 0;
    if (wrecked) {
      fallT = wreckProgress(v.timer, BALLOON_FALL_TICKS, alpha);
      t.alt = fallAltitude(t.from, v.timer, alpha);
    } else if (lowering) {
      t.alt = lowerAltitude(t.from, v.timer, alpha);
    } else {
      t.alt = approachAltitude(t.alt, balloonCruise(v.alt), dt);
    }
    const climb = dt > 0 && t.lastAlt >= 0 ? (t.alt - t.lastAlt) / dt : 0;
    t.lastAlt = t.alt;
    const heading = this.heading(v, t, up, camera);
    const base = _origin.copy(up).multiplyScalar(t.ground + t.alt * kinH);
    this.follow(t, v, base, dt, time);
    if (!this.facing(base, camera)) {
      this.record(t, v);
      this.drawn.push(this.drawnBalloon(t, base, groundPt, up, heading, overWater, fallT, 0, base, base, 0, false));
      return;
    }

    // The sway (about both axes, out of step), the tilt into its movement, and a fall's spin, sag and tip.
    const ph = t.phase * 6.3;
    const S = BALLOON_SWAY;
    const air = Math.min(1, t.alt / 1.5); // on the ground it stands still
    let pitch = (Math.sin(time * S.rate + ph) * S.angle + S.tilt * Math.min(1, t.speed / 0.8)) * air;
    let roll = Math.sin(time * S.rate * 0.77 + ph * 1.9) * S.angle * air;
    let fwd = heading;
    let stretch = 1, opacity = 1;
    if (wrecked) {
      const f = balloonFall(fallT, t.phase > 0.5 ? 1 : -1);
      fwd = heading.clone().applyAxisAngle(up, f.spin);
      roll += f.tip;
      pitch *= 1 - fallT;
      stretch = f.sag;
      opacity = f.opacity;
    }
    const mUp = _mUp, mFwd = _mFwd;
    this.tilt(up, fwd, pitch, roll, mUp, mFwd);
    const selected = opts.selected === v.id;
    const hover = opts.hover === v.id;
    const pl = ml.place('balloon', v.id, base, mUp, mFwd, camera, cell, {
      tribe: v.tribe, highlight: selected ? 0.2 : hover ? 0.3 : 0, opacity, stretch,
    });
    const B = BALLOON;
    const at = (x: number, y: number, z: number, out = new THREE.Vector3()) => placeToWorld(pl, x, y * stretch, z, out);

    // Heads and shoulders over the rim (their depth at the rim, inside the basket).
    const aboard = this.aboard(match, v, t);
    const landed = this.record(t, v).landed;
    const left = this.facesLeft(t, base, heading, camera, w, h);
    const q = B.half * 0.42;
    const spots: [number, number][] = [[-q, q], [q, -q], [q, q], [-q, -q]];
    aboard.forEach(({ k }, idx) => {
      const still = this.still(k);
      if (!still) return;
      const kh = still.h * this.kinPx * (ROLE_SCALE[k.role] ?? 1);
      const [sx, sz] = spots[idx % 4]!;
      // The cut (the share shown from the top) sits a little under the rim.
      const cutY = B.floor + (kh / cell) * (1 - BALLOON_HEAD_SHARE);
      const pos = at(sx, cutY, sz, _seat);
      if (wrecked && fallT >= 0.82) {
        if (!t.ejected.has(k.id)) {
          t.ejected.add(k.id);
          landed.push({ pos: groundPt.clone().addScaledVector(pl.right, (idx - 1.5) * cell * 0.5), water: overWater });
        }
        return;
      }
      const shake = wrecked ? 0.4 * Math.sin(time * 9 + idx) : 0.04 * Math.sin(time * 1.3 + idx * 1.7);
      ev.sprites.add(pos, cropTop(still, BALLOON_HEAD_SHARE), kh * BALLOON_HEAD_SHARE, idx % 2 === 1 ? !left : left, 0, 0, mUp, {
        tribe: k.tribe, sortPos: this.depthAt(pos, camera), pose: { sx: 1, sy: 1, shear: 0, rot: shake },
      });
    });

    // On the ground: the shadow right under it (smaller and fainter the higher it is), and the rings.
    const hi = Math.min(1, t.alt / BALLOON_CRUISE_KIN);
    const nrm = ev.groundNormal(view, dir, cell * 0.8, _nrm);
    ev.decals.add(groundPt, cell * (1.35 - 0.35 * hi), DECAL_SHADOW, (1 - 0.3 * hi) * opacity, nrm);
    if (!wrecked) ev.decals.add(groundPt, cell * 0.35, DECAL_TRIBE + Math.max(0, v.tribe), ev.markerStrength * 0.7, nrm);
    if (selected) ev.decals.add(groundPt, cell * 0.95, DECAL_SELECT, 1, nrm);
    else if (hover) ev.decals.add(groundPt, cell * 0.95, DECAL_HOVER, 1, nrm);

    // Picking: the whole balloon in the air (and its shadow below, see selection.ts).
    if (!wrecked) {
      const bx = this.screenBox(pl, [-B.maxR, 0, -B.maxR], [B.maxR, B.top, B.maxR], camera, w, h);
      if (bx && this.project(base, camera, w, h)) {
        const by = _ndc.y, cx = _ndc.x;
        ev.screen.push({ id: v.id, kind: KIND_BALLOON, x: cx, y: by, top: bx.y0, halfW: (bx.x1 - bx.x0) / 2, depth: camera.position.distanceTo(base) * 0.98 });
        const max = vehicleMaxHp(KIND_BALLOON);
        const a = v.hp < max ? this.barAlpha(t, time, selected) : 0;
        if (a > 0) ev.bars.push({ x: cx, y: bx.y0 - 4, hp: Math.max(0, v.hp) / max, convert: -1, caller: false, tribe: v.tribe, alpha: a, wide: true });
      }
    }
    // The burner: steady when floating, brighter while it climbs, out when it falls.
    const burn = wrecked ? Math.max(0, 0.6 - fallT * 2) : Math.min(1, 0.35 + Math.max(0, climb) * 0.45 + (lowering ? -0.2 : 0));
    const ex = ml.modelOf('balloon')!.anchors.extra!;
    const burner = at(ex.burner![0], ex.burner![1], ex.burner![2], _grip);
    const envelope = at(ex.envelope![0], ex.envelope![1], ex.envelope![2], _pUp);
    const ended = wrecked && fallT >= 0.97 && !t.ended;
    if (ended) t.ended = true;
    this.drawn.push(this.drawnBalloon(t, base, groundPt, up, heading, overWater, wrecked ? fallT : lowering ? wreckProgress(v.timer, BALLOON_LOWER_TICKS, alpha) : 0,
      burn, burner, envelope, B.top * cell, ended));
  }

  private drawnBalloon(
    t: Track, base: THREE.Vector3, ground: THREE.Vector3, up: THREE.Vector3, heading: THREE.Vector3, overWater: boolean,
    prog: number, burn: number, burner: THREE.Vector3, envelope: THREE.Vector3, height: number, ended: boolean,
  ): DrawnVehicle {
    const d = t.rec!; // (record() was called this frame: its landed list holds this frame's)
    d.pos.copy(base); d.ground.copy(ground); d.up.copy(up); d.heading.copy(heading); d.bow.copy(base); d.stern.copy(base); d.side.set(0, 0, 0);
    d.burner.copy(burner); d.envelope.copy(envelope);
    d.speed = t.speed; d.t = prog; d.overWater = overWater; d.burn = burn; d.alt = t.alt; d.height = height; d.ended = ended;
    return d;
  }

  /** The world point of a vehicle (for alerts and the camera): the canoe on the water, the balloon's basket. */
  worldPos(match: MatchState, view: PlanetView, v: Vehicle, out = new THREE.Vector3()): THREE.Vector3 {
    const d = this.drawn.find((x) => x.id === v.id);
    if (d) return out.copy(d.pos);
    positionDir(match.planet.n, v.face, v.x, v.y, out);
    const r = PLANET_RADIUS + Math.max(0, view.heightAt(out)) * HEIGHT_SCALE;
    return out.multiplyScalar(r + (v.kind === KIND_BALLOON ? BALLOON_CRUISE_KIN * this.kinH : 0));
  }
}

