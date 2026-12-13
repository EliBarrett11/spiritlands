// Unit effects (visual only, driven by the sim state and events; stage 8,
// redone in stage 11 on the effects engine, fx/engine.ts):
//
// - Emberthrowers: both hands always wrapped in roaring fireballs (licking
//   flames, embers drifting up, a warm light on the ground round them), so
//   they read as fire warriors from any zoom. The throw draws the fire into
//   the throwing hand, which swells into a bigger fireball and lets go; the
//   hand then reignites.
// - Fireballs in flight: a white-hot core, a flame trail and a smoke trail,
//   and their light on the ground; the burst where they land (fire, sparks,
//   smoke, a shock ring, a glowing scorch fading over 20 s; steam and a
//   splash in water).
// - Short blades thrown from Lookout Towers (stage 9c).
// - Truthsingers' chants: rings of gold, a warm glow and rising motes; a
//   burst and a spiral when one converts; a swirl over the entranced.
// - Hits: a quick flash of light; Shades: a puff when revealed, a violet
//   glow while one sabotages a building.
// - Stage 11b (art): a soft glow off the Truthsinger's pages as she reads
//   and faint glyphs drifting from the book to the one she reads to; a small
//   code spark at the Shade's hands on the last frames of its sabotage; a
//   ripple where a Wanderer scoops water and drips from its hands; embers
//   rising off a dancing Emberthrower's hands.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import type { SimEvent } from '../sim/kin';
import { KIN_CHANTING, KIN_SABOTAGE } from '../sim/kin';
import { KIND_KIN, KIND_LODGE } from '../sim/entities';
import { MISSILE_FIREBALL, type Missile } from '../sim/combat';
import { CHANT_RANGE, FIREBALL_FLIGHT_TICKS, SPEAR_FLIGHT_TICKS } from '../sim/units';
import { HEIGHT_SCALE, PLANET_RADIUS, type PlanetView } from './planetMesh';
import { type EntityView, positionDir } from './entityView';
import type { DustPuffs } from './sculptTool';
import type { FloatingText } from './floatText';
import type { SpellFx } from './spellFx';
import { DECAL_CHANT, DECAL_SABOTAGE } from './spriteBatch';
import { tribeRgb } from './tribePalette';
import { tangents, FIRE_LIGHT } from './fx/engine';
import { throwHandFire } from './fx/emberHands';
import { RAMP, TILE } from './fx/textures';
import { G_SHOCK } from './fx/groundFx';
import { RIBBON_FLAME, RIBBON_SMOKE, type Ribbon } from './fx/ribbons';
import { localTribe } from './localTribe'; // stage 13: our tribe online

/** A scorch mark lasts this long (seconds), fading all the way. */
export const SCORCH_S = 20;
/** Seconds per chant ring (one per beat of the chant). */
export const CHANT_BEAT_S = 0.9;
/** A hand's fireball, as a share of the unit's drawn height. */
export const HAND_FIRE = 0.19;

const CORE = new THREE.Color(1.0, 0.85, 0.55);
const FLAME = new THREE.Color(1.0, 0.36, 0.06);
const DEEP = new THREE.Color(1.0, 0.22, 0.03);
const EMBER = new THREE.Color(1.0, 0.3, 0.05);
const SWIRL = new THREE.Color(1.0, 0.85, 0.45);
const VIOLET = new THREE.Color(0.62, 0.3, 1.0);
const SPEAR = new THREE.Color(0.95, 0.9, 0.8);
const HIT = new THREE.Color(1.0, 0.85, 0.6);
/** Stage 9c: the tower's thrown blade, cool steel with a bright edge. */
const BLADE = new THREE.Color(0.7, 0.8, 0.95);
const BLADE_EDGE = new THREE.Color(1.0, 0.98, 0.9);
const STEAM = new THREE.Color(1, 1, 1);
/** Stage 11b: the book's pages (a pale warm gold) and the glyphs off them. */
const PAGE = new THREE.Color(1.0, 0.92, 0.7);
/** Stage 11b: the Shade's code spark (a hot white-violet). */
const CODE = new THREE.Color(0.85, 0.7, 1.0);
/** Stage 11b: water. */
const WATER = new THREE.Color(0.72, 0.86, 1.0);
/** Turns the blade makes in its flight. */
const BLADE_TURNS = 3;
const ZERO = new THREE.Vector3();

const _up = new THREE.Vector3();
const _v = new THREE.Vector3();
const _q = new THREE.Vector3();
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();

interface Flight { flame: Ribbon; smoke: Ribbon; from: THREE.Vector3 | null }

export class UnitFx {
  /** Counters for the effects readout. */
  fireballs = 0;
  private flights = new Map<Missile, Flight>();
  /** Each Emberthrower's throwing hand, last frame (a fireball leaves from it). */
  private lastHand = new Map<number, THREE.Vector3>();

  constructor(
    private host: () => { match: MatchState; view: PlanetView; entities: EntityView },
    private spell: SpellFx,
    private dust: DustPuffs,
    private floats: FloatingText,
  ) {}

  clear(): void {
    for (const f of this.flights.values()) { f.flame.release(); f.smoke.release(); }
    this.flights.clear();
    this.lastHand.clear();
  }

  private nodePos(u: number, lift = 0, out = new THREE.Vector3()): THREE.Vector3 {
    const { match, view } = this.host();
    const n = match.planet.n;
    const g = match.graph.g0[u]!;
    const face = Math.floor(g / (n * n));
    const rem = g - face * n * n;
    const j = Math.floor(rem / n);
    positionDir(n, face, (rem - j * n) * 65536, j * 65536, out);
    const h = Math.max(0, view.heightAt(out));
    return out.multiplyScalar(PLANET_RADIUS + h * HEIGHT_SCALE + lift);
  }

  private underwater(u: number): boolean {
    const { view } = this.host();
    return view.heightAt(this.nodePos(u).normalize()) <= 0.2;
  }

  private unitPos(id: number, lift = 0): THREE.Vector3 | null {
    const { match, view, entities } = this.host();
    const e = match.entities.byId.get(id);
    if (!e) return null;
    const p = entities.worldPos(match, view, e, 1);
    return p.addScaledVector(p.clone().normalize(), lift);
  }

  onEvent(ev: SimEvent): void {
    const { match, entities } = this.host();
    const cell = entities.cell;
    const fx = this.spell.fx;
    switch (ev.type) {
      case 'throw':
        if (ev.kind === MISSILE_FIREBALL) this.fireballs++;
        break;
      case 'missileHit': {
        const ground = this.nodePos(ev.node, 0);
        const p = this.nodePos(ev.node, cell * 0.15);
        const up = p.clone().normalize();
        if (ev.kind === MISSILE_FIREBALL) {
          if (this.underwater(ev.node)) {
            // Into the water: a hiss of steam and a splash.
            fx.splash(ground, up, fx.n(16, 6), cell * 0.35);
            for (let k = 0; k < fx.n(10, 4); k++) {
              fx.emitAlpha({ pos: p, vel: up.clone().multiplyScalar(cell * (0.8 + Math.random())).add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 0.8)), life: 1.6, size: cell * 0.2, size1: cell * 0.8, color: STEAM, ramp: RAMP.STEAM, tile: TILE.SMOKE, rot: Math.random() * 6, drag: 1.2 });
            }
            fx.flash(p, cell * 0.6, FLAME, 0.12, 1.5);
            break;
          }
          // The burst: a white flash, a ball of flame, sparks, smoke, a ring, a glowing scorch.
          fx.flash(p, cell * 0.7, CORE, 0.16, 0, RAMP.FLASH);
          fx.flash(p.clone().addScaledVector(up, cell * 0.2), cell * 1.4, FLAME, 0.35, 0, RAMP.FIRE_SOFT);
          fx.flashLight(p.clone().addScaledVector(up, cell * 0.4), FIRE_LIGHT, 2.4, cell * 3.5, 0.55);
          fx.flames(p, up, fx.n(18, 6), cell * 0.32, 0.6, cell * 0.35, 1.6);
          fx.sparks(p, up, fx.n(28, 8), cell * 2.4, undefined, RAMP.EMBER, cell * 0.035, 0.7);
          fx.embers(p, up, fx.n(10, 3), cell * 1.2, 1.6, cell * 0.03);
          fx.smoke(p, up, fx.n(7, 2), cell * 0.35, 2.4, true, 1.3, cell * 0.2);
          fx.debris(p, up, fx.n(4, 1), cell * 1.6, cell * 0.05, 1);
          fx.shockwave(ground, cell * 1.6, FLAME, 0.4, 0.7);
          fx.heat(p.clone().addScaledVector(up, cell * 0.4), cell * 1.1, 0.8, 0.9, cell * 0.6);
          fx.scorch(ground, cell * (ev.hit ? 0.6 : 0.75), SCORCH_S, 1, 3);
        } else {
          this.dust.burst(p, up, 4, 0, 0.6);
          if (ev.hit) this.spell.glow.spawn(p, ZERO, SPEAR, cell * 0.4, 0.1);
        }
        break;
      }
      case 'hit': {
        // A quick flash of light where blows land (the sparks are game.ts's).
        const p = this.unitPos(ev.unit, cell * 0.35);
        if (p) fx.flashLight(p, HIT, 1.2, cell * 1.6, 0.15);
        break;
      }
      case 'treeBurn': {
        const p = this.nodePos(ev.node, cell * 0.8);
        const up = p.clone().normalize();
        fx.flames(p, up, fx.n(10, 3), cell * 0.3, 0.8, cell * 0.4);
        fx.embers(p, up, fx.n(10, 3), cell * 0.8, 1.6);
        fx.smoke(p, up, fx.n(5, 2), cell * 0.4, 3, true);
        fx.flashLight(p, FIRE_LIGHT, 2.5, cell * 3.5, 2);
        break;
      }
      case 'sabotage': {
        // The building takes light.
        const l = match.entities.byId.get(ev.lodge);
        const p = l ? entities.worldPos(match, this.host().view, l, 1) : this.nodePos(ev.node);
        const up = p.clone().normalize();
        p.addScaledVector(up, cell * 0.5);
        fx.sparks(p, up, fx.n(20, 6), cell * 1.4, VIOLET, RAMP.VIOLET, cell * 0.04, 0.7);
        fx.flames(p, up, fx.n(14, 4), cell * 0.35, 0.7, cell * 0.5);
        fx.flashLight(p, FIRE_LIGHT, 3, cell * 4, 1);
        this.floats.spawn(p.clone().addScaledVector(up, cell * 0.6), 'sabotaged!');
        break;
      }
      case 'revealed': {
        const p = this.unitPos(ev.unit, cell * 0.25);
        if (p) fx.smoke(p, p.clone().normalize(), fx.n(8, 3), cell * 0.25, 1.4, true, 0.6, cell * 0.2);
        break;
      }
      case 'hushed': {
        // Only for your own singers: the enemy's chants breaking off is noise.
        const who = match.entities.byId.get(ev.unit);
        if (!who || who.kind !== KIND_KIN || who.tribe !== localTribe()) break;
        const p = this.unitPos(ev.unit, cell * 0.8);
        if (p) this.floats.spawn(p, 'hushed');
        break;
      }
      case 'converted': {
        if (!ev.chant) break; // (a Wanderer joining has its own sparkle: spellFx)
        const p = this.unitPos(ev.unit, cell * 0.35);
        if (!p) break;
        const up = p.clone().normalize();
        const rgb = tribeRgb(ev.tribe);
        const c = new THREE.Color(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
        fx.flash(p, cell * 1, SWIRL, 0.45, 2.5, RAMP.GOLD);
        fx.sparks(p, up, fx.n(24, 8), cell * 1.4, c, RAMP.FLAT, cell * 0.04, 0.8);
        tangents(up, _t1, _t2);
        for (let k = 0; k < fx.n(28, 10); k++) {
          const a = (k / 28) * Math.PI * 4;
          const q = p.clone().addScaledVector(_t1, Math.cos(a) * cell * 0.35).addScaledVector(_t2, Math.sin(a) * cell * 0.35).addScaledVector(up, (k / 28) * cell * 0.9 - cell * 0.35);
          fx.emitGlow({ pos: q, vel: up.clone().multiplyScalar(cell * 0.5), life: 1, size: cell * 0.06, size1: 0, color: SWIRL, ramp: RAMP.GOLD, tile: TILE.STAR, spin: 4, minPx: 1.5 });
        }
        fx.shockwave(this.unitPos(ev.unit) ?? p, cell * 1.4, SWIRL, 0.5, 0.4);
        this.floats.spawn(p.clone().addScaledVector(up, cell * 0.5), 'converted!');
        break;
      }
      case 'towerIn': case 'towerOut': case 'stepBack': {
        const p = this.unitPos(ev.unit);
        if (p) this.dust.burst(p, p, 4, 0, 0.6);
        break;
      }
    }
  }

  /** Fireballs, hand fire, rings, swirls and glows for this frame. Call between EntityView.update and finish. */
  update(dt: number, alpha: number, time: number): void {
    const t0 = performance.now();
    const { match, view, entities } = this.host();
    const cell = entities.cell;
    const fx = this.spell.fx;
    const glow = this.spell.glow;
    const live = dt > 0;

    this.hands(dt, cell);
    this.art11b(dt, cell, match, view, entities);

    // Missiles in the air: an arc from the thrower's hand to where the target stood.
    const seen = new Set<Missile>();
    for (const ms of match.missiles) {
      const fire = ms.kind === MISSILE_FIREBALL;
      const flight = ms.flight > 0 ? ms.flight : fire ? FIREBALL_FLIGHT_TICKS : SPEAR_FLIGHT_TICKS;
      const t = Math.min(1, Math.max(0, (flight - ms.timer + alpha) / flight));
      let f: Flight | undefined;
      if (fire) {
        seen.add(ms);
        f = this.flights.get(ms);
        if (!f) {
          const hand = this.lastHand.get(ms.by);
          f = {
            flame: fx.ribbons.create({ kind: RIBBON_FLAME, color: FLAME, width: cell * 0.15, tailWidth: 0.2, trail: 0.14, bright: 1.1, maxPoints: 24 }),
            smoke: fx.ribbons.create({ kind: RIBBON_SMOKE, color: new THREE.Color(0.16, 0.14, 0.13), width: cell * 0.12, tailWidth: 2.2, trail: 0.7, add: 0, maxPoints: 30 }),
            from: hand && hand.distanceTo(this.nodePos(ms.from)) < cell * 2.5 ? hand.clone() : null,
          };
          this.flights.set(ms, f);
        }
      }
      const a = f?.from ? f.from.clone() : this.nodePos(ms.from, cell * 0.7);
      const b = this.nodePos(ms.node, cell * 0.2);
      const p = a.lerp(b, t);
      const up = _up.copy(p).normalize();
      p.addScaledVector(up, Math.sin(Math.PI * t) * cell * (fire ? 0.9 : 0.5));
      if (fire && f) {
        f.flame.push(p);
        f.smoke.push(p);
        fx.light(p, FIRE_LIGHT, 1.0, cell * 2.6);
        if (live) {
          fx.hold(p, CORE, cell * 0.13, dt, 2, 3);
          fx.hold(p, FLAME, cell * 0.32, dt, 1.1, 6);
          fx.hold(p, DEEP, cell * 0.55, dt, 0.45);
          for (let k = fx.count('fbf', 70, dt); k > 0; k--) {
            _v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 0.5).addScaledVector(up, cell * 0.4);
            fx.emitGlow({ pos: p, vel: _v, life: 0.25 + Math.random() * 0.15, size: cell * 0.14, size1: cell * 0.05, ramp: RAMP.FIRE, tile: TILE.FLAME, frames: 4, fps: 14, add: 0.85, rot: Math.random() * 6, drag: 2, minPx: 1.5 });
          }
          for (let k = fx.count('fbs', 14, dt); k > 0; k--) fx.smoke(p, up, 1, cell * 0.14, 1.2, true, 0.4);
          for (let k = fx.count('fbe', 12, dt); k > 0; k--) fx.embers(p, up, 1, cell * 0.6, 0.8, cell * 0.025);
        }
      } else if (live) {
        // A short blade turning end over end, a glint on the edge.
        const travel = this.nodePos(ms.node, cell * 0.2).sub(this.nodePos(ms.from, cell * 0.7));
        travel.addScaledVector(up, -travel.dot(up));
        if (travel.lengthSq() < 1e-12) travel.set(1, 0, 0).addScaledVector(up, -up.x);
        travel.normalize();
        const spin = t * BLADE_TURNS * Math.PI * 2;
        const along = travel.multiplyScalar(Math.cos(spin)).addScaledVector(up, Math.sin(spin));
        const half = cell * 0.16;
        for (let k = -1; k <= 1; k++) glow.spawn(p.clone().addScaledVector(along, half * k), ZERO, BLADE, cell * 0.07, dt + 0.02);
        if (Math.abs(Math.sin(spin)) > 0.85) glow.spawn(p.clone().addScaledVector(along, half), ZERO, BLADE_EDGE, cell * 0.12, dt + 0.02);
      }
    }
    for (const [ms, f] of this.flights) {
      if (seen.has(ms)) continue;
      f.flame.release();
      f.smoke.release();
      this.flights.delete(ms);
    }

    // Chanting singers, the entranced, and Shades at work.
    const chantR = CHANT_RANGE * cell;
    for (const e of match.entities.list) {
      if (e.kind !== KIND_KIN || e.dead) continue;
      if (e.hidden && e.tribe !== entities.localTribe) continue;
      if (e.state === KIN_CHANTING) {
        const ph = ((time + e.id * 0.37) / CHANT_BEAT_S) % 1;
        const p = entities.worldPos(match, view, e, alpha);
        entities.decals.add(p, chantR * (0.15 + 0.85 * ph), DECAL_CHANT, (1 - ph) * 0.9);
        const up = p.clone().normalize();
        const chest = p.clone().addScaledVector(up, cell * 0.55);
        // A warm glow round the singer and golden motes rising on the song.
        fx.groundGlow(p, chantR * 0.45, SWIRL, 0.35 + 0.25 * (1 - ph));
        fx.light(chest, SWIRL, 0.5 + 0.35 * (1 - ph), cell * 2.2);
        // (Stage 11b: the bright glow at the chest is gone: the light comes off the book's pages now, art11b.)
        for (let k = fx.count(`chant${e.id}`, 10, dt); k > 0; k--) {
          tangents(up, _t1, _t2);
          const a2 = Math.random() * Math.PI * 2, r = cell * (0.2 + Math.random() * 0.5);
          const q = chest.clone().addScaledVector(_t1, Math.cos(a2) * r).addScaledVector(_t2, Math.sin(a2) * r);
          fx.emitGlow({ pos: q, vel: up.clone().multiplyScalar(cell * 0.6), life: 1.2, size: cell * 0.045, size1: 0, color: SWIRL, ramp: RAMP.GOLD, tile: TILE.STAR, spin: 2, turb: cell * 0.15, minPx: 1.2 });
        }
      }
      if (e.trance > 0 && live) {
        // A slow swirl of gold over the head.
        const p = entities.worldPos(match, view, e, alpha);
        const up = p.clone().normalize();
        tangents(up, _t1, _t2);
        for (let k = 0; k < 3; k++) {
          const a2 = time * 4 + (k * Math.PI * 2) / 3 + e.id;
          const q = p.clone().addScaledVector(up, cell * 0.62).addScaledVector(_t1, Math.cos(a2) * cell * 0.16).addScaledVector(_t2, Math.sin(a2) * cell * 0.16);
          fx.hold(q, SWIRL, cell * 0.06, dt, 2, 1.5, TILE.STAR);
        }
      }
      if (e.state === KIN_SABOTAGE) {
        const l = match.entities.byId.get(e.target);
        if (l && l.kind === KIND_LODGE) {
          const at = entities.worldPos(match, view, e, 1);
          const p = at.clone().lerp(entities.worldPos(match, view, l, 1), 0.3).setLength(at.length());
          const pulse = 0.6 + 0.4 * Math.sin(time * 6 + e.id);
          entities.decals.add(p, cell * 1.4, DECAL_SABOTAGE, pulse);
          fx.light(p.clone().addScaledVector(p.clone().normalize(), cell * 0.3), VIOLET, 0.8 * pulse, cell * 2);
          for (let k = fx.count(`sab${e.id}`, 8, dt); k > 0; k--) {
            const up = p.clone().normalize();
            fx.emitGlow({ pos: p.clone().addScaledVector(up, cell * 0.2), vel: up.multiplyScalar(cell * 0.4), life: 0.8, size: cell * 0.05, size1: 0, color: VIOLET, ramp: RAMP.VIOLET, tile: TILE.SPARK, turb: cell * 0.2, minPx: 1.2 });
          }
        }
      }
    }
    fx.addCost(performance.now() - t0);
  }

  /** Stage 11b: the effects tied to the new sheets' frames (entityView.ts sets the points each frame). */
  private art11b(dt: number, cell: number, match: MatchState, view: PlanetView, entities: EntityView): void {
    const fx = this.spell.fx;
    if (dt <= 0) return;
    // The pages glow softly as she reads; faint glyphs lift off them and drift to the one she reads to.
    for (const c of entities.chants) {
      const up = _up.copy(c.pos).normalize();
      const beat = 0.75 + 0.25 * Math.sin(fx.time * 5 + c.id);
      fx.hold(c.pos, PAGE, cell * 0.08, dt, 0.8 * beat, 2);
      fx.light(c.pos, PAGE, 0.4 * beat, cell * 1.2);
      const me = match.entities.byId.get(c.id);
      const t = me && me.kind === KIND_KIN ? match.entities.byId.get(me.target) : undefined;
      for (let k = fx.count(`gl${c.id}`, 3.5, dt); k > 0; k--) {
        const life = 1.3 + Math.random() * 0.5;
        if (t && !t.dead) {
          _q.copy(entities.worldPos(match, view, t, 1)).addScaledVector(up, cell * 0.5);
          _v.subVectors(_q, c.pos).divideScalar(life);
        } else {
          _v.copy(up).multiplyScalar(cell * 0.35);
        }
        fx.emitGlow({ pos: c.pos, vel: _v, life, size: cell * 0.075, size1: cell * 0.05, color: PAGE, ramp: RAMP.GOLD, tile: TILE.RUNE, spin: 1.5, turb: cell * 0.08, minPx: 3, bright: 0.85 });
      }
    }
    // The Shade's code spark at its hands, flaring in the last second before the fire takes.
    for (const s of entities.sabotageSparks) {
      const up = _up.copy(s.pos).normalize();
      fx.hold(s.pos, CODE, cell * (0.05 + 0.07 * s.strength), dt, 1.2 + s.strength, 2);
      fx.light(s.pos, VIOLET, 0.4 + 0.8 * s.strength, cell * 1.3);
      for (let k = fx.count(`cs${s.id}`, 10 + 30 * s.strength, dt); k > 0; k--) {
        fx.sparks(s.pos, up, 1, cell * (0.5 + 0.8 * s.strength), CODE, RAMP.VIOLET, cell * 0.022, 0.3);
      }
    }
    // A ripple where the Wanderer's hands go into the water, and drips falling from them.
    for (const p of entities.scoops) {
      const up = _up.copy(p).normalize();
      fx.mark(p, G_SHOCK, cell * 0.05, cell * 0.45, 0.9, WATER, 0.6, 0.9, 0.7, 0, up);
      fx.mark(p, G_SHOCK, cell * 0.03, cell * 0.3, 0.8, WATER, 0.5, 0.8, 0.5, 0.25, up);
      fx.splash(p, up, fx.n(4, 2), cell * 0.06);
    }
    for (const { id, pos: p } of entities.drips) {
      for (let k = fx.count(`dr${id}`, 7, dt); k > 0; k--) {
        _v.copy(p).normalize().multiplyScalar(-cell * 0.2);
        fx.emitAlpha({ pos: p, vel: _v, life: 0.45, size: cell * 0.022, size1: cell * 0.015, color: WATER, ramp: RAMP.SPLASH, tile: TILE.SPARK, grav: cell * 4, stretch: 8, add: 0.3 });
      }
    }
    // Dancing Emberthrowers: small embers lifting off both hands with the steps.
    for (const u of entities.emberHands) {
      if (u.sheet !== 'emberthrower_dance') continue;
      const up = _up.copy(u.ground).normalize();
      for (let h = 0; h < 2; h++) {
        for (let k = fx.count(`de${u.id}.${h}`, 9 * u.opacity, dt); k > 0; k--) fx.embers(u.hands[h]!, up, 1, cell * 0.9, 1.6, cell * 0.026);
      }
    }
  }

  /** Both hands of every Emberthrower in fire; the throw gathers it into one hand. */
  private hands(dt: number, cell: number): void {
    const { entities } = this.host();
    const fx = this.spell.fx;
    for (const u of entities.emberHands) {
      const throwing = u.sheet === 'emberthrower_throw';
      const s = u.height * HAND_FIRE;
      const up = _up.copy(u.ground).normalize();
      this.lastHand.set(u.id, u.hands[0]);
      let lightAt: THREE.Vector3 | null = null;
      for (let h = 0; h < 2; h++) {
        const pos = u.hands[h]!;
        // The throwing hand swells over the wind-up, is empty just after the release, then reignites;
        // the other hand burns lower while its fire is drawn across.
        const k = (throwing ? (h === 0 ? throwHandFire(u.index) : u.index >= 1 && u.index <= 3 ? 0.65 : 1) : 1) * u.opacity;
        if (k <= 0.02) continue;
        lightAt = lightAt ?? pos;
        const flick = 0.85 + 0.15 * Math.sin(fx.time * 17 + u.id * 3 + h * 2);
        // A small hot core, an orange ball and a wide red halo; the licking tongues are
        // mostly alpha-blended so the overlapping ones stay a solid orange, not a white wash.
        fx.hold(pos, CORE, s * 0.18 * k, dt, 0.8 * flick, 2.5);
        fx.hold(pos, FLAME, s * 0.7 * k, dt, 0.22 * flick, 9);
        fx.hold(pos, DEEP, s * 1.7 * k, dt, 0.12, 16);
        for (let n = fx.count(`hf${u.id}.${h}`, 28 * k, dt); n > 0; n--) {
          _q.copy(pos).addScaledVector(up, -s * 0.3 * k);
          fx.flames(_q, up, 1, s * 0.85 * k, 0.5, s * 0.35 * k, 1.1, 4, 1, 0.12, RAMP.HAND_FIRE);
        }
        for (let n = fx.count(`he${u.id}.${h}`, 5 * k, dt); n > 0; n--) fx.embers(pos, up, 1, cell * 0.7, 1.3, cell * 0.022);
        for (let n = fx.count(`hs${u.id}.${h}`, 1.5 * k, dt); n > 0; n--) fx.smoke(_q.copy(pos).addScaledVector(up, s * 0.6), up, 1, s * 0.4, 1.6, true, 0.6);
        if (h === 0 && throwing && u.index >= 1 && u.index <= 3) {
          // Fire drawn across from the other hand into the throwing one.
          const other = u.hands[1]!;
          for (let n = fx.count(`hd${u.id}`, 40, dt); n > 0; n--) {
            const life = 0.18 + Math.random() * 0.1;
            _v.subVectors(pos, other).divideScalar(life);
            fx.emitGlow({ pos: other, vel: _v, life, size: s * 0.25, size1: s * 0.4, ramp: RAMP.FIRE_SOFT, tile: TILE.FLAME, frames: 4, fps: 14, add: 0.9, drag: 0.02, turb: s * 0.5, minPx: 1.5 });
          }
        }
      }
      if (lightAt) {
        fx.light(_q.copy(lightAt).addScaledVector(up, s * 0.2), FIRE_LIGHT, 0.8 * u.opacity, cell * 2.2);
        if (dt > 0 && Math.random() < dt * 3) fx.heat(lightAt.clone().addScaledVector(up, s), s * 2.4, 0.45, 0.7, s * 2);
      }
    }
    // The release: the gathered fireball bursts from the hand as it leaves.
    for (const r of entities.releases) {
      const up = _up.copy(r.pos).normalize();
      fx.flash(r.pos, cell * 0.5, CORE, 0.15, 2.5, RAMP.FLASH);
      fx.flames(r.pos, up, fx.n(8, 3), cell * 0.18, 0.35, cell * 0.12, 1.4);
      fx.sparks(r.pos, up, fx.n(10, 4), cell * 1.4, undefined, RAMP.EMBER, cell * 0.03, 0.5);
    }
    void EMBER;
  }
}
