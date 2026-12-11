// Stage 11 effects engine (client only; nothing here reads or writes the
// sim). It owns the GPU particle pools (smoke/dust/debris drawn as alpha,
// fire/magic drawn additive, and on High the distortion pool), the ribbon
// trails, the ground marks, the dynamic light pool and the High-only depth
// and distortion stage, and offers the building blocks every effect is made
// of: fire, flame balls, sparks, smoke, dust, debris, splashes, flashes,
// shockwaves, heat haze and lights. Everything is scaled by the quality
// level (FX_QUALITY): spawn rates by `density`, pool caps, real lights, and
// whether soft particles, distortion and trails are on.
//
// The effects clock (`fxClock`) runs on real time and stands still while
// the game is paused, so a paused frame keeps its particles where they are.

import * as THREE from 'three';
import { ParticlePool, fxClock, fxScreen, type Emit } from './particles';
import { RibbonSet } from './ribbons';
import { GroundFx, G_GLOW, G_SHOCK, G_SCORCH, G_WET } from './groundFx';
import { LightPool, FX_LIGHTS_BY_QUALITY, type FxLight } from './lights';
import { DistortStage } from './distort';
import { RAMP, TILE, FLAME_FRAMES } from './textures';

export type FxQuality = 'high' | 'low';

export interface FxLevel {
  /** Spawn-rate multiplier. */
  density: number;
  /** Most alive particles: alpha (smoke, dust, debris), glow (fire, magic), distortion. */
  alphaCap: number;
  glowCap: number;
  distortCap: number;
  /** Real dynamic lights (the rest become glow decals). */
  lights: number;
  /** Soft particles (depth pre-pass), heat haze and shockwave distortion. */
  soft: boolean;
  distort: boolean;
  /** Smallest size of a held fire (pixels), so it reads from far away. */
  minPx: number;
}

/** The effects budget per quality level (see docs/notes/stage-11-fx.md). */
export const FX_QUALITY: Readonly<Record<FxQuality, Readonly<FxLevel>>> = {
  high: { density: 1, alphaCap: 8192, glowCap: 16384, distortCap: 512, lights: FX_LIGHTS_BY_QUALITY.high, soft: true, distort: true, minPx: 5 },
  low: { density: 0.45, alphaCap: 3072, glowCap: 6144, distortCap: 0, lights: FX_LIGHTS_BY_QUALITY.low, soft: false, distort: false, minPx: 4 },
};

/** Pool capacities (the High caps; Low caps the same buffers lower). */
const CAP = { alpha: FX_QUALITY.high.alphaCap, glow: FX_QUALITY.high.glowCap, distort: FX_QUALITY.high.distortCap };

export const FIRE_COLOR = new THREE.Color(1.0, 0.55, 0.2);
export const FIRE_LIGHT = new THREE.Color(1.0, 0.5, 0.18);
const WHITE = new THREE.Color(1, 1, 1);

const _v = new THREE.Vector3();
const _p = new THREE.Vector3();
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();
const _g = new THREE.Vector3();
const _X = new THREE.Vector3(1, 0, 0);
const _Y = new THREE.Vector3(0, 1, 0);

/** Two tangents of the planet at `up` (unit). */
export function tangents(up: THREE.Vector3, t1: THREE.Vector3, t2: THREE.Vector3): void {
  t1.crossVectors(up, Math.abs(up.y) < 0.9 ? _Y : _X).normalize();
  t2.crossVectors(up, t1);
}

interface TimedMark { pos: THREE.Vector3; kind: number; r0: number; r1: number; age: number; life: number; color: THREE.Color; heat: number; alpha: number; cool: number; seed: number; normal?: THREE.Vector3 }
interface TimedLight { pos: THREE.Vector3; color: THREE.Color; intensity: number; radius: number; age: number; life: number }

export class FxEngine {
  readonly alpha = new ParticlePool(CAP.alpha, 'alpha');
  readonly glow = new ParticlePool(CAP.glow, 'glow');
  readonly distortPool = new ParticlePool(CAP.distort, 'distort');
  readonly ribbons = new RibbonSet();
  readonly ground = new GroundFx();
  readonly lights = new LightPool();
  readonly stage = new DistortStage();
  readonly group = new THREE.Group();
  level: FxLevel = { ...FX_QUALITY.high };
  quality: FxQuality = 'high';
  /** World size of one grid cell (set by the host). */
  cell = 1;
  private marks: TimedMark[] = [];
  private timedLights: TimedLight[] = [];
  private carry = new Map<string, number>();
  /** Readout: last frame's update cost and counts. */
  readonly stats = { ms: 0, alpha: 0, glow: 0, distort: 0, ribbons: 0, ribbonVerts: 0, marks: 0, lightsOffered: 0, lightsReal: 0, spawnedPerS: 0, drawCalls: 0 };
  private statT = 0;
  private spawned = 0;
  private focus = new THREE.Vector3();

  constructor(private groundRadius: (dir: THREE.Vector3) => number) {
    this.group.add(this.alpha.mesh, this.glow.mesh, this.ribbons.mesh, this.ground.mesh);
    this.stage.scene.add(this.distortPool.mesh);
    this.ground.normalAt = (p, r, out) => this.slope(p, r, out);
    this.setQuality('high');
  }

  get time(): number {
    return fxClock.uFxTime.value;
  }

  setQuality(q: FxQuality): void {
    this.quality = q;
    this.level = { ...FX_QUALITY[q] };
    this.alpha.setLimit(this.level.alphaCap);
    this.glow.setLimit(this.level.glowCap);
    if (this.level.distortCap > 0) this.distortPool.setLimit(this.level.distortCap);
    this.lights.max = this.level.lights;
    this.alpha.setSoft(this.level.soft);
    this.glow.setSoft(this.level.soft);
    this.distortPool.setSoft(this.level.soft);
    this.stage.enabled = this.level.distort;
  }

  clear(): void {
    this.alpha.clear();
    this.glow.clear();
    this.distortPool.clear();
    this.ribbons.clear();
    this.marks = [];
    this.timedLights = [];
  }

  /** How many to spawn this frame for `rate` a second (scaled by density), carrying fractions over. */
  count(key: string, rate: number, dt: number): number {
    if (dt <= 0) return 0;
    const want = rate * dt * this.level.density + (this.carry.get(key) ?? 0);
    const n = Math.floor(want);
    this.carry.set(key, want - n);
    return n;
  }

  /** A burst size scaled by density (at least `min`). */
  n(count: number, min = 1): number {
    return Math.max(min, Math.round(count * this.level.density));
  }

  ground_(p: THREE.Vector3): number {
    return this.groundRadius(_g.copy(p).normalize());
  }

  // --- the frame

  /** Starts a frame: moves the clock on, restarts the ground marks and lights. */
  begin(dt: number): void {
    const t0 = performance.now();
    if (dt > 0) fxClock.uFxTime.value += dt;
    this.ground.begin();
    this.lights.begin();
    this.marks = this.marks.filter((m) => {
      if (dt > 0) m.age += dt;
      if (m.age < 0) return true;
      const t = m.age / m.life;
      if (t >= 1) return false;
      const r = m.r0 + (m.r1 - m.r0) * (1 - (1 - Math.min(1, t * 1.8)) ** 3);
      const fade = m.kind === G_SHOCK ? 1 - t : Math.min(1, (1 - t) * 4) * Math.min(1, m.age * 8 + 0.2);
      const heat = m.heat * Math.max(0, 1 - m.age / m.cool);
      this.ground.add(m.pos, r, m.kind, fade * m.alpha, m.color, heat, m.normal, m.seed);
      return true;
    });
    this.timedLights = this.timedLights.filter((l) => {
      if (dt > 0) l.age += dt;
      const t = l.age / l.life;
      if (t >= 1) return false;
      this.lights.add(l.pos, l.color, l.intensity * (1 - t) * (1 - t), l.radius);
      return true;
    });
    this.stats.ms = performance.now() - t0;
  }

  /** Adds to this frame's update cost (callers time their own work). */
  addCost(ms: number): void {
    this.stats.ms += ms;
  }

  /** Before the frame is drawn: lights picked, trails built, depth and distortion drawn (High). */
  beforeRender(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, ground: THREE.Object3D | null, dt: number): void {
    const t0 = performance.now();
    // The camera's focus: where its view ray meets the planet (else straight below it).
    const dir = _v.set(0, 0, -1).applyQuaternion(camera.quaternion);
    const o = camera.position;
    const R = this.groundRadius(_p.copy(o).normalize());
    const b = o.dot(dir), c = o.lengthSq() - R * R, disc = b * b - c;
    if (disc > 0 && -b - Math.sqrt(disc) > 0) this.focus.copy(o).addScaledVector(dir, -b - Math.sqrt(disc));
    else this.focus.copy(o).setLength(R);
    this.lights.end(this.focus, o, (l) => this.fakeLight(l));
    this.ground.end();
    this.ribbons.update(camera);
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    // (Compare against the stage's own targets: uScreen starts at a plausible size, so it can't tell.)
    if (this.stage.width !== size.x || this.stage.height !== size.y) this.stage.setSize(size.x, size.y);
    const h = size.y;
    fxScreen.uPxScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    // The terrain's depth: soft particles (High) and the ground marks (both levels) read it.
    camera.updateMatrixWorld();
    fxScreen.uCamWorld.value.copy(camera.matrixWorld);
    fxScreen.uProjInv.value.copy(camera.projectionMatrixInverse);
    if (ground) this.stage.renderDepth(renderer, camera, ground);
    if (this.level.distort) this.stage.renderDistort(renderer, camera);
    this.stats.ms += performance.now() - t0;
    this.statT += dt;
    if (this.statT >= 0.5) {
      this.stats.alpha = this.alpha.alive();
      this.stats.glow = this.glow.alive();
      this.stats.distort = this.level.distort ? this.distortPool.alive() : 0;
      this.spawned += this.alpha.takeSpawned() + this.glow.takeSpawned() + this.distortPool.takeSpawned();
      this.stats.spawnedPerS = this.spawned / this.statT;
      this.spawned = 0;
      this.statT = 0;
    }
    this.stats.ribbons = this.ribbons.count;
    this.stats.ribbonVerts = this.ribbons.vertsLast;
    this.stats.marks = this.ground.count;
    this.stats.lightsOffered = this.lights.stats.offered;
    this.stats.lightsReal = this.lights.stats.real;
  }

  /** The ground's average slope round `p` over about half of `r` (from four height samples). */
  slope(p: THREE.Vector3, r: number, out: THREE.Vector3): THREE.Vector3 {
    const up = _s0.copy(p).normalize();
    tangents(up, _s1, _s2);
    const s = Math.min(Math.max(r * 0.5, this.cell * 0.4), this.cell * 3);
    const at = (a: number, b: number, o: THREE.Vector3) => {
      o.copy(p).addScaledVector(_s1, a * s).addScaledVector(_s2, b * s).normalize();
      return o.multiplyScalar(this.groundRadius(o));
    };
    const dx = at(1, 0, _s3).sub(at(-1, 0, _s4));
    const dy = at(0, 1, _s4).sub(at(0, -1, _s5));
    out.crossVectors(dx, dy).normalize();
    if (out.dot(up) < 0) out.negate();
    // Never steeper than ~60 degrees from straight up (cliffs).
    if (out.dot(up) < 0.5) out.lerp(up, 0.5).normalize();
    return out;
  }

  private fakeLight(l: FxLight): void {
    const g = _p.copy(l.pos).normalize();
    g.multiplyScalar(this.groundRadius(g));
    this.ground.add(g, l.radius * 0.55, G_GLOW, Math.min(0.8, l.intensity * 0.35), l.color);
  }

  // --- building blocks

  /** A light this frame. */
  light(pos: THREE.Vector3, color: THREE.Color, intensity: number, radius: number): void {
    this.lights.add(pos, color, intensity, radius);
  }

  /** A light that fades out over `life` seconds. */
  flashLight(pos: THREE.Vector3, color: THREE.Color, intensity: number, radius: number, life: number): void {
    this.timedLights.push({ pos: pos.clone(), color: color.clone(), intensity, radius, age: 0, life });
  }

  /** A ground mark that grows from r0 to r1 and fades over `life` (its glow cools over `cool`). */
  mark(pos: THREE.Vector3, kind: number, r0: number, r1: number, life: number, color: THREE.Color = WHITE, heat = 1, cool = life, alpha = 1, delay = 0, normal?: THREE.Vector3): void {
    this.marks.push({ pos: pos.clone(), kind, r0, r1, age: -delay, life, color: color.clone(), heat, cool, alpha, seed: Math.random() * 10, normal: normal?.clone() });
    if (this.marks.length > 600) this.marks.shift();
  }

  /** A glow decal on the ground this frame. */
  groundGlow(pos: THREE.Vector3, radius: number, color: THREE.Color, strength: number): void {
    this.ground.add(pos, radius, G_GLOW, strength, color);
  }

  emitGlow(e: Emit): void {
    this.glow.spawn(e);
  }

  emitAlpha(e: Emit): void {
    this.alpha.spawn(e);
  }

  /** A steady glow for this frame (respawned every frame; nothing while paused). */
  hold(pos: THREE.Vector3, color: THREE.Color, size: number, dt: number, bright = 1, minPx = 0, tile: number = TILE.GLOW): void {
    if (dt <= 0 || size <= 0) return;
    this.glow.spawn({ pos, life: dt * 1.6 + 0.004, size, color, bright, ramp: RAMP.HOLD, tile, minPx });
  }

  /**
   * Flames rising from `pos` (up the planet): `n` tongues of `size`,
   * living about `life`; hot (white-yellow) at the base, red at the tips,
   * smoke-dark as they die.
   */
  flames(pos: THREE.Vector3, up: THREE.Vector3, n: number, size: number, life = 0.55, spread = 0, rise = 1, minPx = 0, bright = 1, add = 0.8, ramp: number = RAMP.FIRE): void {
    tangents(up, _t1, _t2);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * spread;
      _p.copy(pos).addScaledVector(_t1, Math.cos(a) * d).addScaledVector(_t2, Math.sin(a) * d);
      _v.copy(up).multiplyScalar(size * (1.2 + Math.random()) * rise)
        .addScaledVector(_t1, (Math.random() - 0.5) * size * 0.8).addScaledVector(_t2, (Math.random() - 0.5) * size * 0.8);
      const s = size * (0.7 + Math.random() * 0.6);
      this.glow.spawn({
        pos: _p, vel: _v, life: life * (0.7 + Math.random() * 0.6), size: s, size1: s * 0.35,
        ramp, tile: TILE.FLAME, frames: FLAME_FRAMES, fps: 9 + Math.random() * 5, add, bright,
        drag: 2.2, grav: -size * 3 * rise, rot: (Math.random() - 0.5) * 0.5, turb: size * 0.25, minPx,
        ground: this.ground_(_p) - size * 0.3,
      });
    }
  }

  /** Embers: tiny bright sparks drifting up and wandering. */
  embers(pos: THREE.Vector3, up: THREE.Vector3, n: number, speed: number, life = 1.4, size = 0.035): void {
    tangents(up, _t1, _t2);
    for (let k = 0; k < n; k++) {
      _v.copy(up).multiplyScalar(speed * (0.6 + Math.random()))
        .addScaledVector(_t1, (Math.random() - 0.5) * speed).addScaledVector(_t2, (Math.random() - 0.5) * speed);
      this.glow.spawn({
        pos, vel: _v, life: life * (0.6 + Math.random() * 0.8), size: size * (0.6 + Math.random() * 0.8), size1: size * 0.3,
        ramp: RAMP.EMBER, tile: TILE.SPARK, drag: 1.2, grav: -speed * 0.4, turb: speed * 0.5, minPx: 1.2,
      });
    }
  }

  /** Sparks thrown out from `pos`, streaking, falling. */
  sparks(pos: THREE.Vector3, up: THREE.Vector3, n: number, speed: number, color?: THREE.Color, ramp: number = RAMP.EMBER, size = 0.03, life = 0.6): void {
    tangents(up, _t1, _t2);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const out = (0.3 + Math.random()) * speed, rise = (0.2 + Math.random() * 1.1) * speed;
      _v.copy(up).multiplyScalar(rise).addScaledVector(_t1, Math.cos(a) * out).addScaledVector(_t2, Math.sin(a) * out);
      this.glow.spawn({
        pos, vel: _v, life: life * (0.5 + Math.random() * 0.8), size: size * (0.7 + Math.random() * 0.6), size1: size * 0.4,
        color, ramp, tile: TILE.STREAK, stretch: 0.6 / Math.max(0.05, speed), drag: 1.6, grav: speed * 1.8, minPx: 1.2,
        ground: this.ground_(pos),
      });
    }
  }

  /** Smoke billowing up (dark or pale), growing as it rises. */
  smoke(pos: THREE.Vector3, up: THREE.Vector3, n: number, size: number, life = 2.6, dark = true, rise = 1, spread = 0): void {
    tangents(up, _t1, _t2);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * spread;
      _p.copy(pos).addScaledVector(_t1, Math.cos(a) * d).addScaledVector(_t2, Math.sin(a) * d);
      _v.copy(up).multiplyScalar(size * (0.8 + Math.random() * 0.8) * rise)
        .addScaledVector(_t1, (Math.random() - 0.5) * size * 0.6).addScaledVector(_t2, (Math.random() - 0.5) * size * 0.6);
      this.alpha.spawn({
        pos: _p, vel: _v, life: life * (0.7 + Math.random() * 0.6), size: size * (0.5 + Math.random() * 0.4), size1: size * (1.6 + Math.random()),
        ramp: dark ? RAMP.SMOKE : RAMP.SMOKE_PALE, tile: Math.random() < 0.5 ? TILE.SMOKE : TILE.SMOKE2,
        rot: Math.random() * 6.28, spin: (Math.random() - 0.5) * 0.6, drag: 0.9, grav: -size * 0.15 * rise, turb: size * 0.25,
        ground: this.ground_(_p) - size,
      });
    }
  }

  /** Dust thrown up from the ground at `pos` (out and up); `size` is a puff's size. */
  dust(pos: THREE.Vector3, up: THREE.Vector3, n: number, size: number, speed = 1, life = 1.4, outward = 1): void {
    tangents(up, _t1, _t2);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      _v.copy(up).multiplyScalar(speed * (0.3 + Math.random() * 0.7))
        .addScaledVector(_t1, Math.cos(a) * speed * outward * (0.4 + Math.random())).addScaledVector(_t2, Math.sin(a) * speed * outward * (0.4 + Math.random()));
      this.alpha.spawn({
        pos, vel: _v, life: life * (0.7 + Math.random() * 0.6), size: size * (0.5 + Math.random() * 0.5), size1: size * (1.4 + Math.random() * 0.8),
        ramp: RAMP.DUST, tile: Math.random() < 0.5 ? TILE.DUST : TILE.SMOKE2, rot: Math.random() * 6.28, spin: (Math.random() - 0.5),
        drag: 2.2, grav: speed * 0.25, turb: size * 0.2, ground: this.ground_(pos) - size * 1.5,
      });
    }
  }

  /** Rocks and clods thrown out, tumbling, falling back. */
  debris(pos: THREE.Vector3, up: THREE.Vector3, n: number, speed: number, size: number, life = 1.4, tile: number = TILE.ROCK, color?: THREE.Color): void {
    tangents(up, _t1, _t2);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const out = (0.3 + Math.random()) * speed * 0.6, rise = (0.6 + Math.random()) * speed;
      _v.copy(up).multiplyScalar(rise).addScaledVector(_t1, Math.cos(a) * out).addScaledVector(_t2, Math.sin(a) * out);
      const s = size * (0.5 + Math.random() * 0.8);
      this.alpha.spawn({
        pos, vel: _v, life: life * (0.7 + Math.random() * 0.5), size: s, size1: s, color, ramp: RAMP.HOLD, tile,
        rot: Math.random() * 6.28, spin: (Math.random() - 0.5) * 12, drag: 0.4, grav: speed * 2.6, ground: this.ground_(pos) - s * 0.4,
      });
    }
  }

  /** Water thrown up and falling back, a ring of foam and a wet mark. */
  splash(pos: THREE.Vector3, up: THREE.Vector3, n: number, size: number): void {
    tangents(up, _t1, _t2);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const out = (0.2 + Math.random() * 0.6) * size * 3, rise = (1 + Math.random() * 1.6) * size * 4;
      _v.copy(up).multiplyScalar(rise).addScaledVector(_t1, Math.cos(a) * out).addScaledVector(_t2, Math.sin(a) * out);
      this.alpha.spawn({
        pos, vel: _v, life: 0.5 + Math.random() * 0.4, size: size * (0.12 + Math.random() * 0.1), size1: size * 0.06,
        ramp: RAMP.SPLASH, tile: TILE.SPARK, stretch: 0.4 / size, drag: 0.6, grav: size * 14, add: 0.35,
      });
    }
    for (let k = 0; k < this.n(n / 3, 2); k++) {
      _v.copy(up).multiplyScalar(size * (0.5 + Math.random())).addScaledVector(_t1, (Math.random() - 0.5) * size * 2).addScaledVector(_t2, (Math.random() - 0.5) * size * 2);
      this.alpha.spawn({
        pos, vel: _v, life: 0.9 + Math.random() * 0.5, size: size * 0.3, size1: size * 0.9, ramp: RAMP.STEAM,
        tile: TILE.SMOKE, rot: Math.random() * 6, drag: 2.5,
      });
    }
    this.mark(pos, G_SHOCK, size * 0.3, size * 2.2, 0.9, new THREE.Color(0.7, 0.85, 0.95), 1, 1, 0.8);
  }

  /** A wet patch where water landed on dry ground. */
  wet(pos: THREE.Vector3, radius: number): void {
    this.mark(pos, G_WET, radius, radius, 6);
  }

  /** A blinding flash: one big glow fading fast, and its light. */
  flash(pos: THREE.Vector3, size: number, color: THREE.Color, life = 0.25, light = 0, ramp: number = RAMP.FLASH): void {
    this.glow.spawn({ pos, life, size, size1: size * 1.4, color, ramp, tile: TILE.GLOW, minPx: 6 });
    if (light > 0) this.flashLight(pos, color, light, size * 4, life * 2.5);
  }

  /** A shockwave: a ring racing over the ground and, on High, a ripple in the air. */
  shockwave(pos: THREE.Vector3, radius: number, color: THREE.Color, life = 0.5, strength = 1): void {
    this.mark(pos, G_SHOCK, radius * 0.15, radius, life, color, 1, life, 1);
    if (this.level.distort) {
      this.distortPool.spawn({ pos, life: life * 1.2, size: radius * 0.2, size1: radius * 1.1, color: new THREE.Color(strength * 1.1, 1, 0), ramp: RAMP.FLAT });
    }
  }

  /** Heat haze over a fire (High only): shimmer this size for `life`. */
  heat(pos: THREE.Vector3, size: number, strength: number, life = 0.6, rise = 0): void {
    if (!this.level.distort) return;
    const up = _v.copy(pos).normalize().multiplyScalar(rise);
    this.distortPool.spawn({ pos, vel: up, life, size, size1: size * 1.2, color: new THREE.Color(strength, 0, 0), ramp: RAMP.FLAT, drag: 0.5 });
  }

  /** A scorch mark that glows, then cools and fades. */
  scorch(pos: THREE.Vector3, radius: number, life = 20, heat = 1, cool = 4): void {
    this.mark(pos, G_SCORCH, radius * 0.7, radius, life, WHITE, heat, cool, 1);
  }
}

const _s0 = new THREE.Vector3();
const _s1 = new THREE.Vector3();
const _s2 = new THREE.Vector3();
const _s3 = new THREE.Vector3();
const _s4 = new THREE.Vector3();
const _s5 = new THREE.Vector3();
