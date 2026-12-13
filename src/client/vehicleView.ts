// Stage 11b: drawing the canoe and the balloon (client only; it reads the
// sim's Vehicle entities and never changes them).
//
// The canoe lies on the water like a building picture (grounded, leaned back
// at the buildings' angle), mirrored and turned in its plane so its long axis
// follows its heading on screen (vehicleLook.ts: canoeScreenPose), and bobs.
// Its passengers sit in a row along the deck on their idle picture, cut off
// at the hull, rocking with a short paddle stroke while it moves. An empty
// canoe rocks at its pier. Sinking, it tilts and slides under (the bottom of
// the picture is cut away as it goes down), and its passengers are thrown
// out, ragdolling, into a splash.
//
// The balloon is a standing picture floating about six Kin heights over the
// ground, following the ground's height smoothly, swaying, tilting into its
// heading. Its passengers' heads show over the basket's rim. A soft shadow
// on the ground marks exactly where it is, with the selection ring round it.
// Balloons are drawn in their own batch after every ground sprite (no depth
// test), so buildings and trees never cover them; one round the back of the
// planet is skipped on the CPU. Lowering follows the sim's 2 s timer down;
// falling sags, spins about itself and tips over on the way down.
//
// Every frame this fills `drawn` (where each is, its wake and paddle points,
// its burner) for vehicleFx.ts, and pushes screen boxes (for picking: the
// balloon's whole picture in the air), health bars and decals into the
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
import { type EntityView, ROLE_ART, ROLE_SCALE, positionDir } from './entityView';
// 11e(D): a new canoe or balloon waits at its yard; 11h(H): its lodge's model hides its own balloon or canoe meanwhile.
import { YARD_CELLS, balloonWaitPoint, canoeWaitPoint, vehicleWaiting, waitWeight } from './model/buildingRules';
import { modelBuildings } from './model/lodgeView';
import type { PackedAtlas, SpriteFrame } from './spriteAtlas';
import { DECAL_HOVER, DECAL_SELECT, DECAL_SHADOW, DECAL_TRIBE, GROUNDED_LEAN_DEG, SpriteBatch } from './spriteBatch';
import { FOG_SEEN } from './fogView';
import { lighting } from './shaders';
import { type AnimLibrary, frameSlot, ragdollTime } from './anims';
import {
  BALLOON_CRUISE_KIN, BALLOON_FALL_TICKS, BALLOON_HEAD_SHARE, BALLOON_HEIGHT_KIN, BALLOON_LOWER_TICKS, BALLOON_POINTS, BALLOON_SWAY,
  CANOE_ANCHOR, CANOE_BOB, CANOE_CELLS, CANOE_ROCK, CANOE_SINK_TICKS, CANOE_SITTER_SHARE,
  anchored, approachAltitude, balloonCruise, balloonFall, balloonSeat, canoeScreenPose, canoeSeat, canoeSink, cropFrame,
  fallAltitude, lowerAltitude, topOf, vehicleMaxHp, wreckProgress,
} from './vehicleLook';

/** Stage 11b (merge): how much of the shared moonlight balloons get. */
const AIR_MOON = 0.3;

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
}

/** How much of a unit in deep water shows above it (from the top). */
const SWIMMER_SHARE = 0.4;

const _p = new THREE.Vector3();
const _q = new THREE.Vector3();
const _n = new THREE.Vector3();
const _up = new THREE.Vector3();
const _away = new THREE.Vector3();
const _tall = new THREE.Vector3();
const _right = new THREE.Vector3();
const _view = new THREE.Vector3();
const _cu = new THREE.Vector3();
const _ndc = new THREE.Vector3();
const _sort = new THREE.Vector3();
const _h = new THREE.Vector3();
const _s = new THREE.Vector3();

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
  /** Balloons: drawn after every ground sprite, in front of them all. */
  readonly air: SpriteBatch;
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

  constructor(private atlas: PackedAtlas, private anims: AnimLibrary, private ev: EntityView) {
    this.air = new SpriteBatch(atlas.texture);
    const m = this.air.mesh.material as THREE.ShaderMaterial;
    // Over every ground sprite: no depth test or write (the planet's far side is culled on the CPU).
    m.depthTest = false;
    m.depthWrite = false;
    this.air.mesh.renderOrder = 1.95;
    // Stage 11b (merge): balloons get a dimmer moon of their own (set each frame
    // from the shared one). The full moonlight and rim washed the light envelope
    // out pale at night; ground sprites keep the shared uniform.
    m.uniforms.uMoonColor = { value: new THREE.Color() };
    this.air.sortByBase = false;
    this.kinH = (KIN_HEIGHT_MILLI / 1000) * ev.cell;
    const kf = atlas.has('kin_idle') ? atlas.get('kin_idle').frames[0]! : null;
    this.kinPx = kf ? this.kinH / kf.h : 0;
    ev.thrownKin = this.thrown;
  }

  /** Every vehicle the view knows of: the match's and the debug page's. */
  vehicles(match: MatchState): Vehicle[] {
    const out: Vehicle[] = [];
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
        hp: -1, hitAt: -99, wreckAt: -1, ejected: new Set(), ended: false, phase: Math.random(), strokes: [], seated: [],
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
    this.air.beginFrom(camera.position);
    ((this.air.mesh.material as THREE.ShaderMaterial).uniforms.uMoonColor!.value as THREE.Color)
      .copy(lighting.uMoonColor.value).multiplyScalar(AIR_MOON);
    this.drawn.length = 0;
    this.thrown.clear();
    const dt = this.lastTime < 0 ? 0 : Math.min(0.25, Math.max(0, time - this.lastTime));
    this.lastTime = time;
    const seen = new Set<number>();
    const balloons: { v: Vehicle; dir: THREE.Vector3; dist: number }[] = [];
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
      const dir = this.dirOf(match, v, alpha, new THREE.Vector3());
      if (this.waitAtYard(match, v, dir)) waiting.add(v.home);
      if (v.kind === KIND_CANOE) this.drawCanoe(match, view, camera, v, dir, alpha, time, dt, w, h, opts);
      else balloons.push({ v, dir, dist: camera.position.distanceToSquared(dir.clone().multiplyScalar(PLANET_RADIUS)) });
    }
    this.drawSwimmers(match, view, camera, alpha, time);
    // Far balloons first, so nearer ones cover them.
    balloons.sort((a, b) => b.dist - a.dist);
    for (const b of balloons) this.drawBalloon(match, view, camera, b.v, b.dir, alpha, time, dt, w, h, opts);
    for (const id of this.tracks.keys()) if (!seen.has(id)) { this.tracks.delete(id); this.prev.delete(id); }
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

  /** Uploads the balloons' batch (call with EntityView.finish). */
  finish(camera: THREE.Camera): void {
    this.air.end();
    this.air.setCamera(camera);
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
    const out: { k: Kin; seat: number }[] = [];
    // The sim empties a sinking canoe at once (its passengers go into the water): throw them from where they sat.
    const thrownOut = v.kind === KIND_CANOE && v.state === VEH_WRECKED && v.passengers.length === 0;
    (thrownOut ? t.seated : v.passengers).forEach((id, seat) => {
      const k = this.entity(match, id);
      if (k && k.kind === KIND_KIN && !k.dead && (thrownOut || (k as Kin).state === KIN_ABOARD)) out.push({ k: k as Kin, seat });
    });
    if (v.state !== VEH_WRECKED) t.seated = v.passengers.slice();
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

  private drawCanoe(
    match: MatchState, view: PlanetView, camera: THREE.PerspectiveCamera, v: Vehicle, dir: THREE.Vector3,
    alpha: number, time: number, dt: number, w: number, h: number, opts: VehicleDrawOptions,
  ): void {
    if (!this.atlas.has('boat')) return;
    const { ev } = this;
    const cell = ev.cell;
    const t = this.track(v.id);
    const up = _up.copy(dir);
    // On the water (at sea level), or on the ground if it stands on land (a debug page).
    const surface = ev.groundPos(view, dir, new THREE.Vector3(), 0);
    const overWater = view.heightAt(dir) <= 0.05;
    this.follow(t, v, surface, dt, time);
    const heading = this.heading(v, t, up, camera);
    const wrecked = v.state === VEH_WRECKED;
    const sinkT = wrecked ? wreckProgress(v.timer, CANOE_SINK_TICKS, alpha) : 0;
    const sink = canoeSink(sinkT);
    const empty = v.passengers.length === 0;
    const moving = v.state === VEH_MOVING || t.speed > 0.15;
    // The bob, and an empty canoe's rocking at the pier.
    const bob = Math.sin(time * CANOE_BOB.rate + t.phase * 6.3) * cell * CANOE_BOB.lift * (1 - sinkT);
    const pos = surface.clone().addScaledVector(up, bob);
    // How the heading looks on screen: its angle, and how foreshortened it is.
    let sdx = 0, sdy = 0, fore = 1;
    if (this.project(pos, camera, w, h)) {
      const x0 = _ndc.x, y0 = _ndc.y;
      if (this.project(_p.copy(pos).addScaledVector(heading, cell), camera, w, h)) {
        sdx = _ndc.x - x0; sdy = y0 - _ndc.y;
        const side = _s.crossVectors(up, heading).normalize();
        if (this.project(_p.copy(pos).addScaledVector(side, cell), camera, w, h)) {
          const sl = Math.hypot(_ndc.x - x0, _ndc.y - y0);
          fore = sl > 1e-6 ? Math.hypot(sdx, sdy) / sl : 1;
        }
      }
    }
    const pose = canoeScreenPose(sdx, sdy, fore, t.flip);
    t.flip = pose.flip;
    let rot = pose.rot;
    rot += Math.sin(time * CANOE_BOB.rate * 0.7 + t.phase * 3) * CANOE_BOB.roll * (1 - sinkT);
    if (empty && !moving && !wrecked) rot += Math.sin(time * CANOE_ROCK.rate + t.phase * 4) * CANOE_ROCK.angle;
    // Sinking: the bow goes down first (the leading end tips toward the water).
    const lead = pose.frontU >= 0.5 !== pose.flip ? -1 : 1; // which way "bow down" turns on screen
    rot += lead * sink.tilt;

    const base = this.atlas.get('boat').frames[0]!;
    const frame0 = anchored(base, CANOE_ANCHOR[0], CANOE_ANCHOR[1]);
    const height = (CANOE_CELLS * cell * base.h) / base.w;
    // The grounded picture's axes (as the sprite shader lays it): right along the ground, tall leaning back.
    this.groundedAxes(pos, camera);
    const right = _right.clone(), tall = _tall.clone();
    const at = (u: number, vv: number, out: THREE.Vector3, r = rot, sx = pose.sx): THREE.Vector3 => {
      const lx = (pose.flip ? frame0.anchorX - u : u - frame0.anchorX) * height * (base.w / base.h) * sx;
      const ly = (vv - frame0.anchorY) * height;
      const c = Math.cos(r), sn = Math.sin(r);
      return out.copy(pos).addScaledVector(right, lx * c - ly * sn).addScaledVector(tall, lx * sn + ly * c);
    };
    // Sliding under: the picture moves down its own plane and its bottom is cut away at the waterline.
    let frame = frame0;
    let drawH = height;
    const drawPos = pos.clone();
    if (sink.under > 0) {
      frame = cropFrame(frame0, sink.under);
      drawH = height * (1 - sink.under);
      drawPos.addScaledVector(tall, -height * sink.under * 0.85);
      frame = { ...frame, anchorY: (frame0.anchorY - sink.under * 0.15) / (1 - sink.under) };
    }
    const toCam = _view.subVectors(camera.position, pos).normalize();
    const hullSort = _sort.copy(pos).addScaledVector(toCam, cell * 0.6).clone();
    const selected = opts.selected === v.id;
    const hover = opts.hover === v.id;
    ev.sprites.add(drawPos, frame, drawH, pose.flip, selected ? 0.2 : hover ? 0.3 : 0, 0, up, { // stage 11b: soft, or a selected canoe washes out at night
      grounded: true, tribe: v.tribe, pose: { sx: pose.sx, sy: 1, shear: 0, rot }, sortPos: hullSort, opacity: sink.opacity,
    });

    // The passengers, in a row along the deck, cut off at the hull.
    const aboard = this.aboard(match, v, t);
    const strokes: THREE.Vector3[] = [];
    const landed: { pos: THREE.Vector3; water: boolean }[] = [];
    const side = _s.crossVectors(up, heading).normalize().clone();
    const facingLeft = pose.frontU < 0.5 !== pose.flip ? true : false;
    for (const { k, seat } of aboard) {
      const still = this.still(k);
      if (!still) continue;
      const scale = ROLE_SCALE[k.role] ?? 1;
      const kh = still.h * this.kinPx * scale;
      const [su, sv] = canoeSeat(seat, pose.frontU);
      const seatPt = at(su, sv, new THREE.Vector3());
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
      // Paddling: a short stroke, the paddlers alternating sides.
      const stroke = time * 2.6 + seat * 1.4 + t.phase * 6;
      const paddling = moving && !wrecked;
      const lean = paddling ? 0.13 * Math.sin(stroke) : 0.015 * Math.sin(time * 0.9 + seat);
      const sitter = topOf(still, CANOE_SITTER_SHARE);
      const sortP = _p.copy(seatPt).addScaledVector(toCam, cell * 0.75).clone();
      ev.sprites.add(seatPt, sitter, kh * CANOE_SITTER_SHARE, facingLeft, 0, 0, up, {
        tribe: k.tribe, sortPos: sortP, pose: { sx: 1, sy: 1 + (paddling ? 0.02 * Math.cos(stroke) : 0), shear: 0, rot: facingLeft ? -lean : lean },
      });
      if (paddling && this.atlas.has('fx_pole')) {
        // The paddle: a short pole swept back along the hull, its blade dipping on the stroke.
        const pole = this.atlas.get('fx_pole').frames[0]!;
        const sideSign = seat % 2 === 0 ? 1 : -1;
        const sweep = Math.sin(stroke);
        const grip = seatPt.clone().addScaledVector(up, kh * 0.18).addScaledVector(side, sideSign * cell * 0.12);
        const tilt = (facingLeft ? -1 : 1) * (0.55 + 0.4 * sweep);
        ev.sprites.add(grip, { ...pole, anchorY: 0.85 }, kh * 0.55, false, 0, 0, up, {
          sortPos: _p.copy(grip).addScaledVector(toCam, cell * (sideSign > 0 ? 0.8 : 0.7)).clone(),
          pose: { sx: 1, sy: 1, shear: 0, rot: tilt },
        });
        // The blade enters the water as the stroke starts.
        const prev = t.strokes[seat];
        const ph = ((stroke / (Math.PI * 2)) % 1 + 1) % 1;
        if (prev !== undefined && prev > 0.7 && ph < 0.3) {
          const blade = seatPt.clone().addScaledVector(side, sideSign * cell * 0.42).addScaledVector(heading, cell * 0.15);
          blade.setLength(surface.length());
          strokes.push(blade);
        }
        t.strokes[seat] = ph;
      }
    }

    // On the water: a soft shadow, the tribe's mark, and the selection or hover ring.
    const ringR = cell * CANOE_CELLS * 0.5;
    ev.decals.add(surface, ringR * 0.7, DECAL_SHADOW, 0.55 * sink.opacity, up, heading, 2.2);
    // (No tribe pad under a canoe: its hull band and bow cloths carry the tribe colour, and a pad reads as a halo on water.)
    if (selected) ev.decals.add(surface, ringR * 0.6, DECAL_SELECT, 1, up, heading, 1.9);
    else if (hover) ev.decals.add(surface, ringR * 0.6, DECAL_HOVER, 1, up, heading, 1.9);

    // Picking: the picture's box on screen.
    if (!wrecked && this.facing(pos, camera)) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const [u, vv] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]] as const) {
        if (!this.project(at(u, vv, _p), camera, w, h)) continue;
        x0 = Math.min(x0, _ndc.x); x1 = Math.max(x1, _ndc.x); y0 = Math.min(y0, _ndc.y); y1 = Math.max(y1, _ndc.y);
      }
      if (x1 > x0 && x1 > -50 && x0 < w + 50 && y1 > -50 && y0 < h + 50) {
        // Units in it count as on it: the box reaches up over their heads.
        const top = aboard.length > 0 ? y0 - (y1 - y0) * 0.25 : y0;
        ev.screen.push({ id: v.id, kind: KIND_CANOE, x: (x0 + x1) / 2, y: y1, top, halfW: (x1 - x0) / 2, depth: camera.position.distanceTo(pos) });
        const max = vehicleMaxHp(KIND_CANOE);
        const a = v.hp < max ? this.barAlpha(t, time, selected) : 0;
        if (a > 0) ev.bars.push({ x: (x0 + x1) / 2, y: top - 4, hp: Math.max(0, v.hp) / max, convert: -1, caller: false, tribe: v.tribe, alpha: a, wide: true });
      }
    }
    const bow = at(pose.frontU, 0.5, new THREE.Vector3()).setLength(surface.length());
    const stern = at(1 - pose.frontU, 0.5, new THREE.Vector3()).setLength(surface.length());
    const ended = wrecked && sinkT >= 0.98 && !t.ended;
    if (ended) t.ended = true;
    this.drawn.push({
      id: v.id, kind: KIND_CANOE, tribe: v.tribe, state: v.state, pos: surface.clone(), ground: surface.clone(), up: up.clone(),
      heading: heading.clone(), speed: wrecked ? 0 : t.speed, t: sinkT, overWater, bow, stern, side, strokes,
      burner: surface.clone(), burn: 0, envelope: surface.clone(), alt: 0, height, landed, ended,
    });
  }

  /** The grounded picture's right and tall axes at `pos` (as spriteBatch.ts's shader lays a building), into _right and _tall. */
  private groundedAxes(pos: THREE.Vector3, camera: THREE.Camera): void {
    const up = _n.copy(pos).normalize();
    _cu.setFromMatrixColumn(camera.matrixWorld, 1);
    _away.copy(_cu).addScaledVector(up, -_cu.dot(up));
    const back = (GROUNDED_LEAN_DEG * Math.PI) / 180;
    if (_away.lengthSq() > 1e-6) _away.normalize().negate();
    else _away.subVectors(camera.position, pos).addScaledVector(up, -_q.subVectors(camera.position, pos).dot(up)).normalize();
    _tall.copy(up).multiplyScalar(Math.cos(back)).addScaledVector(_away, -Math.sin(back)).normalize();
    _right.crossVectors(up, _away).normalize();
  }

  /** A standing picture's right and tall axes at `pos` (as the shader leans units toward the screen's up), into _right and _tall. */
  private standingAxes(pos: THREE.Vector3, camera: THREE.Camera): void {
    const up = _n.copy(pos).normalize();
    const view = _view.subVectors(camera.position, pos).normalize();
    const elev = view.dot(up);
    const lean = 0.85 * THREE.MathUtils.smoothstep(elev, 0.3, 0.9);
    _cu.setFromMatrixColumn(camera.matrixWorld, 1);
    _cu.addScaledVector(view, -_cu.dot(view));
    _tall.copy(up);
    if (_cu.lengthSq() > 1e-6) _tall.lerp(_cu.normalize(), lean).normalize();
    _right.crossVectors(_tall, view).normalize();
  }

  // --- the balloon

  private drawBalloon(
    match: MatchState, view: PlanetView, camera: THREE.PerspectiveCamera, v: Vehicle, dir: THREE.Vector3,
    alpha: number, time: number, dt: number, w: number, h: number, opts: VehicleDrawOptions,
  ): void {
    if (!this.atlas.has('balloon')) return;
    const { ev, kinH } = this;
    const cell = ev.cell;
    const t = this.track(v.id);
    const up = _up.copy(dir);
    const groundPt = ev.groundPos(view, dir, new THREE.Vector3(), 0);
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
    const swayS = Math.sin(time * BALLOON_SWAY.rate + t.phase * 6.3);
    const base = up.clone().multiplyScalar(t.ground + t.alt * kinH);
    // A slow drift with the sway.
    const sideW = _s.setFromMatrixColumn(camera.matrixWorld, 0);
    base.addScaledVector(sideW, swayS * cell * 0.06 * (1 - fallT));
    this.follow(t, v, base, dt, time);
    if (!this.facing(base, camera)) {
      this.drawn.push(this.drawnBalloon(v, t, base, groundPt, up, heading, overWater, fallT, 0, base, base, 0, [], false));
      return;
    }

    const frame = this.atlas.get('balloon').frames[0]!;
    const height = BALLOON_HEIGHT_KIN * kinH;
    // Tilt into its heading on screen (the top leans the way it goes), the sway, and a fall's spin and sag.
    let lean = 0;
    if (t.speed > 0.1 && this.project(base, camera, w, h)) {
      const x0 = _ndc.x;
      if (this.project(_p.copy(base).addScaledVector(heading, cell), camera, w, h)) {
        const sx = _ndc.x - x0;
        lean = -Math.sign(sx) * Math.min(1, Math.abs(sx) / 30) * BALLOON_SWAY.tilt * Math.min(1, t.speed / 0.8);
      }
    }
    let rot = swayS * BALLOON_SWAY.angle + lean;
    let sx = 1, sy = 1, flip = false;
    if (wrecked) {
      const f = balloonFall(fallT, t.phase > 0.5 ? 1 : -1);
      sx = f.sx; sy = f.sy; flip = f.flip; rot += f.rot;
    }
    const selected = opts.selected === v.id;
    const hover = opts.hover === v.id;
    this.air.add(base, frame, height, flip, selected ? 0.2 : hover ? 0.3 : 0, 0, up, { // stage 11b: soft, or a selected balloon washes out at night
      tribe: v.tribe, pose: { sx, sy, shear: 0, rot }, opacity: wrecked && fallT > 0.97 ? 0 : 1,
    });
    this.standingAxes(base, camera);
    const right = _right.clone(), tall = _tall.clone();
    const at = (u: number, vv: number, out: THREE.Vector3): THREE.Vector3 => {
      const lx = (flip ? frame.anchorX - u : u - frame.anchorX) * height * (frame.w / frame.h) * sx;
      const ly = (vv - frame.anchorY) * height * sy;
      const c = Math.cos(rot), sn = Math.sin(rot);
      return out.copy(base).addScaledVector(right, lx * c - ly * sn).addScaledVector(tall, lx * sn + ly * c);
    };
    // Heads over the rim.
    const aboard = this.aboard(match, v, t);
    const landed: { pos: THREE.Vector3; water: boolean }[] = [];
    aboard.forEach(({ k }, idx) => {
      const still = this.still(k);
      if (!still) return;
      const kh = still.h * this.kinPx * (ROLE_SCALE[k.role] ?? 1);
      if (wrecked) {
        // Falling with it, thrown clear near the bottom: they ragdoll down to the ground.
        if (fallT < 0.82) {
          const head = topOf(still, BALLOON_HEAD_SHARE + 0.1);
          this.air.add(at(balloonSeat(idx, aboard.length), BALLOON_POINTS.rim, new THREE.Vector3()), head, kh * (BALLOON_HEAD_SHARE + 0.1), idx % 2 === 1, 0, 0, up, {
            tribe: k.tribe, pose: { sx: 1, sy: 1, shear: 0, rot: rot + 0.4 * Math.sin(time * 9 + idx) },
          });
        } else if (!t.ejected.has(k.id)) {
          t.ejected.add(k.id);
          landed.push({ pos: groundPt.clone().addScaledVector(sideW, (idx - 1.5) * cell * 0.5), water: overWater });
        }
        return;
      }
      const head = topOf(still, BALLOON_HEAD_SHARE);
      const bob = 0.012 * Math.sin(time * 1.3 + idx * 1.7);
      this.air.add(at(balloonSeat(idx, aboard.length), BALLOON_POINTS.rim + bob, new THREE.Vector3()), head, kh * BALLOON_HEAD_SHARE, idx % 2 === 1, 0, 0, up, {
        tribe: k.tribe, pose: { sx: 1, sy: 1, shear: 0, rot: rot * 0.8 },
      });
    });

    // On the ground: the shadow right under it (smaller and fainter the higher it is), and the rings.
    const hi = Math.min(1, t.alt / BALLOON_CRUISE_KIN);
    const nrm = ev.groundNormal(view, dir, cell * 0.8, new THREE.Vector3());
    ev.decals.add(groundPt, cell * (1.35 - 0.35 * hi), DECAL_SHADOW, 1 - 0.3 * hi, nrm);
    if (!wrecked) ev.decals.add(groundPt, cell * 0.35, DECAL_TRIBE + Math.max(0, v.tribe), ev.markerStrength * 0.7, nrm);
    if (selected) ev.decals.add(groundPt, cell * 0.95, DECAL_SELECT, 1, nrm);
    else if (hover) ev.decals.add(groundPt, cell * 0.95, DECAL_HOVER, 1, nrm);

    // Picking: the whole picture in the air (and its shadow below, see selection.ts).
    if (!wrecked && this.project(base, camera, w, h)) {
      const bx = _ndc.x, by = _ndc.y;
      if (this.project(at(0.5, 1, _p), camera, w, h)) {
        const top = _ndc.y;
        const halfW = Math.abs(by - top) * (frame.w / frame.h) * 0.5;
        if (bx > -80 && bx < w + 80 && by > -80 && top < h + 80) {
          ev.screen.push({ id: v.id, kind: KIND_BALLOON, x: bx, y: by, top, halfW, depth: camera.position.distanceTo(base) * 0.98 });
          const max = vehicleMaxHp(KIND_BALLOON);
          const a = v.hp < max ? this.barAlpha(t, time, selected) : 0;
          if (a > 0) ev.bars.push({ x: bx, y: top - 4, hp: Math.max(0, v.hp) / max, convert: -1, caller: false, tribe: v.tribe, alpha: a, wide: true });
        }
      }
    }
    // The burner: steady when floating, brighter while it climbs, out when it falls.
    const burn = wrecked ? Math.max(0, 0.6 - fallT * 2) : Math.min(1, 0.35 + Math.max(0, climb) * 0.45 + (lowering ? -0.2 : 0));
    const burner = at(BALLOON_POINTS.burner[0], BALLOON_POINTS.burner[1], new THREE.Vector3());
    const envelope = at(BALLOON_POINTS.envelope[0], BALLOON_POINTS.envelope[1], new THREE.Vector3());
    const ended = wrecked && fallT >= 0.97 && !t.ended;
    if (ended) t.ended = true;
    this.drawn.push(this.drawnBalloon(v, t, base, groundPt, up, heading, overWater, wrecked ? fallT : lowering ? wreckProgress(v.timer, BALLOON_LOWER_TICKS, alpha) : 0,
      burn, burner, envelope, height, landed, ended));
  }

  private drawnBalloon(
    v: Vehicle, t: Track, base: THREE.Vector3, ground: THREE.Vector3, up: THREE.Vector3, heading: THREE.Vector3, overWater: boolean,
    prog: number, burn: number, burner: THREE.Vector3, envelope: THREE.Vector3, height: number,
    landed: { pos: THREE.Vector3; water: boolean }[], ended: boolean,
  ): DrawnVehicle {
    return {
      id: v.id, kind: KIND_BALLOON, tribe: v.tribe, state: v.state, pos: base.clone(), ground: ground.clone(), up: up.clone(),
      heading: heading.clone(), speed: t.speed, t: prog, overWater, bow: base.clone(), stern: base.clone(), side: new THREE.Vector3(),
      strokes: [], burner: burner.clone(), burn, envelope: envelope.clone(), alt: t.alt, height, landed, ended,
    };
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

