// Stage 11b: the canoe and balloon's effects, made of the stage 11 engine's
// building blocks (fx/engine.ts). Client only; it reads what vehicleView.ts
// drew this frame and the sim's vehicle events.
//
// - Canoe under way: a foam wake spreading from the stern in a V, spray at
//   the bow, a splash where each paddle blade dips in.
// - Canoe sinking: a burst of spray, bubbles rising round it, planks and
//   bits of hull floating off, a last gulp as it goes under.
// - Passengers thrown out: a splash where each hits the water (dust on land).
// - Balloon: a flickering burner glow and small flames under the envelope,
//   brighter while it climbs, with a warm point light that lights the
//   envelope and basket (and the ground at night).
// - Balloon falling: the burner gutters, flames lick the envelope, a trail of
//   dark smoke; on the ground, a crash of dust, wicker and planks (a splash
//   over water).
// - Hits: sparks and splinters where a blow lands.
//
// Budget (see docs/notes/stage-11b-vehicles.md): about 40 alpha particles
// alive per moving canoe, 30 while one sinks, 50 behind a falling balloon,
// a handful of glow particles and one light per balloon.

import * as THREE from 'three';
import type { SimEvent } from '../sim/kin';
import { KIND_BALLOON, KIND_CANOE, VEH_WRECKED } from '../sim/entities';
import { type FxEngine, FIRE_COLOR, FIRE_LIGHT, tangents } from './fx/engine';
import { RAMP, TILE } from './fx/textures';
import { G_DUSTRING } from './fx/groundFx';
import type { DrawnVehicle } from './vehicleView';

/** Wake puffs a second for a canoe at full speed, and how long they last (s). */
export const WAKE_RATE = 22;
export const WAKE_LIFE = 1.4;
/** Bubbles a second round a sinking canoe; smoke puffs a second behind a falling balloon. */
export const BUBBLE_RATE = 20;
export const SMOKE_RATE = 18;

const FOAM = new THREE.Color(0.95, 0.98, 1.0);
const PLANK = new THREE.Color(0.48, 0.3, 0.16);
const WICKER = new THREE.Color(0.62, 0.45, 0.24);
const HIT = new THREE.Color(1.0, 0.8, 0.45);
const BURNER = new THREE.Color(1.0, 0.62, 0.25);

const _v = new THREE.Vector3();
const _p = new THREE.Vector3();
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();

export class VehicleFx {
  /** Vehicles seen wrecking, so the opening burst plays once. */
  private wrecked = new Set<number>();
  /** Balloons whose lowering reached the ground (a puff of dust once). */
  private touched = new Set<number>();
  /** Last frame's drawn vehicles (for events naming one). */
  private last = new Map<number, DrawnVehicle>();

  constructor(private fx: FxEngine) {}

  clear(): void {
    this.wrecked.clear();
    this.touched.clear();
    this.last.clear();
  }

  /** Effects for this frame's vehicles (call after vehicleView.draw, between the engine's begin and render). */
  update(dt: number, drawn: readonly DrawnVehicle[], time: number): void {
    const t0 = performance.now();
    const fx = this.fx;
    const cell = fx.cell;
    this.last.clear();
    for (const d of drawn) {
      this.last.set(d.id, d);
      for (const l of d.landed) this.landing(l.pos, l.water);
      if (d.kind === KIND_CANOE) this.canoe(d, dt, cell, time);
      else this.balloon(d, dt, cell, time);
    }
    fx.addCost(performance.now() - t0);
  }

  private canoe(d: DrawnVehicle, dt: number, cell: number, _time: number): void {
    const fx = this.fx;
    const up = d.up;
    if (d.state === VEH_WRECKED) {
      if (!this.wrecked.has(d.id)) {
        // Holed: spray, and planks and bits of hull floating off.
        this.wrecked.add(d.id);
        if (d.overWater) this.spray(d.pos, up, fx.n(14, 6), cell * 0.32);
        this.floaters(d.pos, up, fx.n(8, 4), cell);
      }
      // Bubbles rising round it as it goes down.
      for (let k = fx.count(`bub${d.id}`, BUBBLE_RATE * (1 - d.t * 0.5), dt); k > 0; k--) {
        tangents(up, _t1, _t2);
        const a = Math.random() * Math.PI * 2, r = Math.random() * cell * 0.7;
        _p.copy(d.pos).addScaledVector(_t1, Math.cos(a) * r).addScaledVector(_t2, Math.sin(a) * r).addScaledVector(up, cell * 0.02);
        fx.emitAlpha({
          pos: _p, vel: _v.copy(up).multiplyScalar(cell * (0.15 + Math.random() * 0.2)), life: 0.7 + Math.random() * 0.7,
          size: cell * (0.035 + Math.random() * 0.05), size1: cell * 0.07, color: FOAM, ramp: RAMP.SPLASH, tile: TILE.BUBBLE,
          drag: 2.5, turb: cell * 0.08, add: 0.2,
        });
      }
      if (d.ended) {
        // The last gulp as it slips under.
        if (d.overWater) this.spray(d.pos, up, fx.n(10, 4), cell * 0.22);
        this.floaters(d.pos, up, fx.n(4, 2), cell);
      }
      return;
    }
    this.wrecked.delete(d.id);
    if (!d.overWater) return;
    // Under way: a V of foam spreading from the stern, spray at the bow.
    const go = Math.min(1, d.speed / 1.1);
    if (go > 0.15) {
      for (let k = fx.count(`wake${d.id}`, WAKE_RATE * go, dt); k > 0; k--) {
        const s = Math.random() < 0.5 ? 1 : -1;
        _p.copy(d.stern).addScaledVector(d.side, s * cell * 0.12).addScaledVector(up, cell * 0.015);
        _v.copy(d.side).multiplyScalar(s * cell * (0.32 + Math.random() * 0.18)).addScaledVector(d.heading, -cell * 0.18);
        const sz = cell * (0.05 + Math.random() * 0.04);
        fx.emitAlpha({
          pos: _p, vel: _v, life: WAKE_LIFE * (0.7 + Math.random() * 0.5), size: sz, size1: sz * 2.4, color: FOAM,
          ramp: RAMP.STEAM, tile: Math.random() < 0.5 ? TILE.SMOKE : TILE.SMOKE2, rot: Math.random() * 6.3, spin: (Math.random() - 0.5) * 0.4,
          drag: 0.9, add: 0.05,
        });
      }
      for (let k = fx.count(`bow${d.id}`, 7 * go, dt); k > 0; k--) {
        _v.copy(up).multiplyScalar(cell * (0.4 + Math.random() * 0.4)).addScaledVector(d.side, (Math.random() - 0.5) * cell * 0.8)
          .addScaledVector(d.heading, cell * 0.25);
        fx.emitAlpha({
          pos: d.bow, vel: _v, life: 0.35 + Math.random() * 0.25, size: cell * 0.03, size1: cell * 0.015, ramp: RAMP.SPLASH,
          tile: TILE.SPARK, stretch: 0.5, drag: 0.6, grav: cell * 4, add: 0.35,
        });
      }
    }
    // Paddles dipping in.
    for (const s of d.strokes) this.spray(s, up, fx.n(5, 2), cell * 0.1, false);
  }

  private balloon(d: DrawnVehicle, dt: number, cell: number, time: number): void {
    const fx = this.fx;
    const up = d.up;
    if (d.state === VEH_WRECKED) {
      if (!this.wrecked.has(d.id)) {
        this.wrecked.add(d.id);
        fx.flash(d.envelope, cell * 0.8, FIRE_COLOR, 0.2, 1.2);
        fx.sparks(d.envelope, up, fx.n(10, 4), cell * 0.9);
      }
      // Sagging and burning: flames on the envelope early on, a trail of dark smoke all the way down.
      if (d.t < 0.7) fx.flames(d.envelope, up, fx.count(`fl${d.id}`, 14 * (1 - d.t), dt), cell * 0.22, 0.5, cell * 0.35, 1, 4, 1);
      fx.smoke(d.envelope, up, fx.count(`sm${d.id}`, SMOKE_RATE, dt), cell * 0.38, 2.4, true, 0.4, cell * 0.25);
      if (d.burn > 0.02) fx.light(d.burner, FIRE_LIGHT, 0.9 * d.burn, cell * 2);
      if (d.ended) {
        // The crash.
        if (d.overWater) this.spray(d.ground, up, fx.n(18, 8), cell * 0.4);
        else {
          fx.dust(d.ground, up, fx.n(14, 6), cell * 0.35, cell * 1.6, 1.6);
          fx.mark(d.ground, G_DUSTRING, cell * 0.3, cell * 1.8, 1.2);
        }
        fx.debris(d.ground, up, fx.n(12, 5), cell * 2.2, cell * 0.08, 1.4, TILE.ROCK, WICKER);
        fx.debris(d.ground, up, fx.n(6, 3), cell * 1.8, cell * 0.1, 1.6, TILE.STREAK, PLANK);
        fx.smoke(d.ground, up, fx.n(8, 3), cell * 0.5, 3, true, 0.5, cell * 0.4);
      }
      return;
    }
    this.wrecked.delete(d.id);
    if (d.burn <= 0) return;
    // The burner: a flickering glow and little tongues of flame, and its light.
    const flicker = 0.78 + 0.14 * Math.sin(time * 23 + d.id) + 0.08 * Math.sin(time * 37 + d.id * 3);
    const b = d.burn * flicker;
    fx.hold(d.burner, BURNER, cell * (0.16 + 0.14 * b), dt, 0.9 + 1.4 * b, fx.level.minPx);
    fx.flames(d.burner, up, fx.count(`bn${d.id}`, 5 + 14 * d.burn, dt), cell * (0.05 + 0.05 * d.burn), 0.3, cell * 0.03, 1.3, 2, 1.2);
    // Stage 11b (merge): a small warm pool round the basket; a big strong one washed the whole envelope out at night.
    fx.light(d.burner, FIRE_LIGHT, 0.25 + 0.55 * b, cell * (1.2 + 0.6 * d.burn));
    // Lowered to the ground: a puff of dust as the basket touches down.
    if (d.t > 0.9 && !this.touched.has(d.id)) {
      this.touched.add(d.id);
      if (!d.overWater) fx.dust(d.ground, up, fx.n(8, 3), cell * 0.25, cell * 0.8, 1.2);
    } else if (d.t === 0) this.touched.delete(d.id);
  }

  /** Water thrown up and a ring of foam (no ground mark: the water isn't in the terrain's depth). */
  private spray(pos: THREE.Vector3, up: THREE.Vector3, n: number, size: number, foam = true): void {
    const fx = this.fx;
    tangents(up, _t1, _t2);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const out = (0.2 + Math.random() * 0.6) * size * 3, rise = (1 + Math.random() * 1.6) * size * 4;
      _v.copy(up).multiplyScalar(rise).addScaledVector(_t1, Math.cos(a) * out).addScaledVector(_t2, Math.sin(a) * out);
      fx.emitAlpha({
        pos, vel: _v, life: 0.45 + Math.random() * 0.35, size: size * (0.12 + Math.random() * 0.1), size1: size * 0.06,
        ramp: RAMP.SPLASH, tile: TILE.SPARK, stretch: 0.4 / size, drag: 0.6, grav: size * 14, add: 0.35,
      });
    }
    if (!foam) return;
    for (let k = 0; k < Math.max(2, Math.round(n / 3)); k++) {
      const a = Math.random() * Math.PI * 2;
      _v.copy(_t1).multiplyScalar(Math.cos(a) * size * 2).addScaledVector(_t2, Math.sin(a) * size * 2);
      fx.emitAlpha({
        pos, vel: _v, life: 1 + Math.random() * 0.6, size: size * 0.35, size1: size * 0.9, color: FOAM, ramp: RAMP.STEAM,
        tile: TILE.SMOKE, rot: Math.random() * 6, drag: 2.2, add: 0.05,
      });
    }
  }

  /** Planks and bits of hull drifting slowly away on the water. */
  private floaters(pos: THREE.Vector3, up: THREE.Vector3, n: number, cell: number): void {
    tangents(up, _t1, _t2);
    for (let k = 0; k < n; k++) {
      // Scattered starts and speeds, so they drift off as a loose patch (not a ring).
      const a = Math.random() * Math.PI * 2, r0 = Math.random() * cell * 0.45, sp = cell * (0.06 + Math.random() * 0.3);
      _p.copy(pos).addScaledVector(_t1, Math.cos(a) * r0).addScaledVector(_t2, Math.sin(a) * r0).addScaledVector(up, cell * 0.02);
      _v.copy(_t1).multiplyScalar(Math.cos(a) * sp).addScaledVector(_t2, Math.sin(a) * sp);
      this.fx.emitAlpha({
        pos: _p, vel: _v, life: 3 + Math.random() * 2, size: cell * (0.06 + Math.random() * 0.05), size1: cell * 0.06,
        color: PLANK, ramp: RAMP.HOLD, tile: Math.random() < 0.5 ? TILE.STREAK : TILE.ROCK, rot: Math.random() * 6.3,
        spin: (Math.random() - 0.5) * 0.6, drag: 0.7, turb: cell * 0.03,
      });
    }
  }

  /** A thrown passenger reaching the water (a splash) or the ground (dust). */
  private landing(pos: THREE.Vector3, water: boolean): void {
    const fx = this.fx, cell = fx.cell;
    const up = _p.copy(pos).normalize().clone();
    if (water) this.spray(pos, up, fx.n(10, 4), cell * 0.2);
    else fx.dust(pos, up, fx.n(6, 3), cell * 0.2, cell * 0.8, 1.1);
  }

  /** Effects from the sim's vehicle events (hits, units falling in). `at` finds a node's ground point. */
  onEvent(ev: SimEvent, at: (node: number) => THREE.Vector3 | null, water: (node: number) => boolean): void {
    const fx = this.fx, cell = fx.cell;
    switch (ev.type) {
      case 'vehicleHit': {
        const d = this.last.get(ev.vehicle);
        const p = d ? (d.kind === KIND_BALLOON ? d.envelope : d.pos.clone().addScaledVector(d.up, cell * 0.2)) : at(ev.node);
        if (!p) return;
        const up = p.clone().normalize();
        fx.sparks(p, up, fx.n(7, 3), cell * 0.8, HIT);
        fx.debris(p, up, fx.n(4, 2), cell * 1.2, cell * 0.05, 1, TILE.STREAK, d?.kind === KIND_BALLOON ? WICKER : PLANK);
        break;
      }
      case 'inWater': case 'drowned': {
        const p = at(ev.node);
        if (!p) return;
        if (ev.type === 'drowned' || water(ev.node)) this.spray(p, p.clone().normalize(), fx.n(ev.type === 'drowned' ? 6 : 10, 3), cell * 0.2);
        break;
      }
      default:
        break;
    }
  }
}
