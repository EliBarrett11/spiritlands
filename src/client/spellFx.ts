// Spell effects (visual only), driven by sim events: the Spirit Bolt (a
// crackling spirit orb with a trail, a blinding flash, a blast ring and a
// light pulse), the Land Bridge's rumble, dust and stones, cyan bursts for a
// respawn and sparkles for a conversion, dust where thrown units land, dust
// puffs for deaths, splashes, and the camera shake that goes with them.
//
// Stage 11: the effects engine (fx/engine.ts) lives here; `glow` keeps the
// old glow-point calls working on top of it, and `show` (spellShow.ts) does
// every other spell, each with a wind-up at the Spiritcaller.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import type { SimEvent } from '../sim/kin';
import { KIND_KIN } from '../sim/entities';
import { BOLT_FLIGHT_TICKS, BOLT_RADIUS, BRIDGE_ROLL_TICKS, SPELL_BOLT, SPELL_BRIDGE } from '../sim/spirit';
import { FX_ONE } from '../sim/fixed';
import { HEIGHT_SCALE, PLANET_RADIUS, type PlanetView } from './planetMesh';
import { type EntityView, positionDir } from './entityView';
import type { DustPuffs } from './sculptTool';
import type { FloatingText } from './floatText';
import { lighting } from './shaders';
import { SpellShow } from './spellShow';
import { SpellShow12 } from './spellShow12';
import { FxEngine, tangents, type FxQuality } from './fx/engine';
import { FxDust } from './fx/dust';
import { RAMP, TILE } from './fx/textures';
import { RIBBON_SPIRIT, type Ribbon } from './fx/ribbons';

/**
 * The old glow-point calls (spawn a glow, burst sparks), now drawn by the
 * engine as soft glows and streaking sparks. `fx` is the engine itself.
 */
export class GlowPoints {
  /** Added to the scene: every pool, trail and ground mark of the engine. */
  readonly points: THREE.Object3D;
  constructor(readonly fx: FxEngine) {
    this.points = fx.group;
  }

  setPixelScale(_heightPx?: number, _fovDeg?: number): void {}

  spawn(at: THREE.Vector3, vel: THREE.Vector3, color: THREE.Color, size: number, life: number, grav = 0): void {
    this.fx.emitGlow({
      pos: at, vel, life, size: size * 0.75, size1: size * 0.4, color, bright: 1.8, ramp: RAMP.FLAT,
      tile: size < 0.16 ? TILE.SPARK : TILE.GLOW, drag: 2, grav, minPx: size < 0.16 ? 1.2 : 0,
    });
  }

  /** A burst of sparks from a point, `up` the ground normal. */
  burst(at: THREE.Vector3, up: THREE.Vector3, count: number, color: THREE.Color, speed: number, size = 0.25, life = 0.7): void {
    const n = _n.copy(up).normalize();
    tangents(n, _t1, _t2);
    const k0 = this.fx.n(count, 1);
    for (let k = 0; k < k0; k++) {
      const a = Math.random() * Math.PI * 2;
      const out = (0.4 + Math.random()) * speed, rise = (0.3 + Math.random() * 1.2) * speed;
      _v.copy(n).multiplyScalar(rise).addScaledVector(_t1, Math.cos(a) * out).addScaledVector(_t2, Math.sin(a) * out);
      const streak = k % 3 !== 2;
      this.fx.emitGlow({
        pos: at, vel: _v, life: life * (0.6 + Math.random() * 0.8), size: size * (streak ? 0.35 : 0.6) * (0.6 + Math.random() * 0.8),
        size1: size * 0.1, color, bright: 2.2, ramp: RAMP.FLAT, tile: streak ? TILE.STREAK : TILE.SPARK,
        stretch: streak ? 0.5 / Math.max(0.1, speed) : 0, drag: 2, grav: 3, minPx: 1.2,
      });
    }
  }

  alive(): number {
    return this.fx.stats.glow;
  }

  update(_dt?: number): void {}
}

interface Orb {
  from: THREE.Vector3;
  to: THREE.Vector3;
  /** Sim tick (whole) when the orb left the staff. */
  start: number;
  trail: Ribbon;
}

const CYAN = new THREE.Color(0.35, 1.0, 0.95);
const PALE = new THREE.Color(0.75, 1.0, 1.0);
const DEEP = new THREE.Color(0.15, 0.75, 0.85);
/** The light as shaders.ts sets it (Sky Spear dims it for a beat). */
const SUN_BASE = lighting.uSunColor.value.clone();
const AMBIENT_BASE = lighting.uAmbient.value.clone();

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();

export class SpellFx {
  readonly fx: FxEngine;
  readonly glow: GlowPoints;
  /** Stage 9: the new spells' spectacle (spellShow.ts). */
  readonly show: SpellShow;
  /** Stage 12: the new spells' spectacle (spellShow12.ts), the Night Raptor among them. */
  readonly show12: SpellShow12;
  private orbs: Orb[] = [];

  /** Camera shake strength (decays), and the rumble while a bridge rises. */
  shake = 0;
  private rumble = 0;
  private flash = 0;
  private flashDir = new THREE.Vector3(1, 0, 0);

  constructor(
    private host: () => { match: MatchState; view: PlanetView; entities: EntityView },
    private dust: DustPuffs,
    private floats: FloatingText,
    camera?: THREE.Camera,
  ) {
    this.fx = new FxEngine((dir) => {
      const h = this.host().view.heightAt(dir);
      return PLANET_RADIUS + Math.max(0, h) * HEIGHT_SCALE;
    });
    if (dust instanceof FxDust) dust.attach(this.fx);
    this.glow = new GlowPoints(this.fx);
    this.show = new SpellShow(() => ({ ...this.host(), camera }), this.fx, dust);
    this.show12 = new SpellShow12(this.show, this.host, this.fx);
    this.show.group.add(this.show12.group);
  }

  /** Stage 10: a quick ripple ring spreading over the ground (a levelling jump's thump). */
  ripple(pos: THREE.Vector3, radius: number): void {
    this.fx.shockwave(pos, radius, new THREE.Color(0.6, 0.5, 0.35), 0.4, 0.3);
  }

  setPixelScale(_heightPx?: number, _fovDeg?: number): void {}

  /** High or Low: particle caps and rates, real lights, soft particles and distortion. */
  setQuality(q: FxQuality): void {
    this.fx.setQuality(q);
    this.show.setQuality(q);
  }

  /** Before drawing (game.ts): lights, trails, and on High the depth and distortion passes. */
  beforeRender(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, dt: number): void {
    this.fx.beforeRender(renderer, camera, this.host().view.group, dt);
  }

  clear(): void {
    this.show.clear();
    this.show12.clear();
    this.fx.clear();
    this.orbs = [];
    this.shake = this.rumble = this.flash = 0;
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

  private unitPos(id: number, lift = 0): THREE.Vector3 | null {
    const { match, view, entities } = this.host();
    const e = match.entities.byId.get(id);
    if (!e) return null;
    const p = entities.worldPos(match, view, e, 1);
    return p.addScaledVector(p.clone().normalize(), lift);
  }

  /** Reacts to one sim event (called after each tick). */
  onEvent(ev: SimEvent): void {
    this.show.onEvent(ev);
    this.show12.onEvent(ev); // stage 12: the new spells
    const f = this.show.pendingFlash;
    if (f) {
      this.flash = Math.max(this.flash, f.strength);
      this.flashDir.copy(f.dir);
      this.show.pendingFlash = null;
    }
    const { match, entities } = this.host();
    const cell = entities.cell;
    const fx = this.fx;
    fx.cell = cell;
    switch (ev.type) {
      case 'spellRelease': {
        const staff = this.show.staffOf(ev.unit) ?? this.unitPos(ev.unit, cell * 0.8);
        if (!staff) break;
        if (ev.spell === SPELL_BOLT) {
          const trail = fx.ribbons.create({ kind: RIBBON_SPIRIT, color: CYAN, width: cell * 0.12, tailWidth: 0.1, trail: 0.25, bright: 1.5 });
          this.orbs.push({ from: staff.clone(), to: this.nodePos(ev.node, cell * 0.15), start: match.tick, trail });
        } else if (ev.spell === SPELL_BRIDGE) {
          this.rumble = (BRIDGE_ROLL_TICKS + 10) / 10;
        }
        break;
      }
      case 'boltHit': {
        const p = this.nodePos(ev.node, cell * 0.2);
        const up = p.clone().normalize();
        const blast = (BOLT_RADIUS / FX_ONE) * cell;
        fx.flash(p, cell * 0.6, PALE, 0.2, 3.5);
        fx.flash(p.clone().addScaledVector(up, cell * 0.3), cell * 1.3, DEEP, 0.4, 0, RAMP.SPIRIT);
        fx.shockwave(this.nodePos(ev.node, 0), blast * 1.1, DEEP, 0.55, 1.2);
        fx.mark(this.nodePos(ev.node, 0), 0, blast * 0.9, blast * 0.9, 0.9, CYAN, 1, 0.9, 0.3);
        fx.sparks(p, up, fx.n(46, 10), cell * 3, CYAN, RAMP.SPIRIT, cell * 0.06, 0.7);
        fx.sparks(p, up, fx.n(16, 4), cell * 4.5, PALE, RAMP.FLASH, cell * 0.05, 0.45);
        // Spirit motes drifting up from the blast.
        for (let k = 0; k < fx.n(24, 6); k++) {
          const q = p.clone().add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(blast * 1.4));
          fx.emitGlow({ pos: q, vel: up.clone().multiplyScalar(cell * (0.3 + Math.random() * 0.6)), life: 1 + Math.random(), size: cell * 0.05, size1: 0, color: CYAN, ramp: RAMP.SPIRIT, tile: TILE.STAR, spin: 2, turb: cell * 0.3, minPx: 1.5 });
        }
        // A few forks of lightning crackling out over the ground.
        for (let k = 0; k < 5; k++) this.show.arc(p, blast * (0.7 + Math.random() * 0.6), CYAN, 0.25, cell * 0.06);
        fx.dust(this.nodePos(ev.node, 0.05), up, fx.n(14, 4), cell * 0.35, cell * 1.6, 1.6);
        fx.scorch(this.nodePos(ev.node, 0), blast * 0.8, 14, 0.4, 1.5);
        fx.heat(p, blast * 1.2, 0.6, 0.5);
        this.flash = 0.45;
        this.flashDir.copy(up);
        this.shake = Math.max(this.shake, 0.55);
        break;
      }
      case 'landed': {
        const p = this.unitPos(ev.unit);
        if (p) fx.dust(p, p.clone().normalize(), fx.n(8, 3), cell * 0.25, cell * 1.4, 1.2);
        break;
      }
      case 'fizzle': {
        const p = this.unitPos(ev.unit, cell * 0.6);
        if (p) {
          fx.smoke(p, p.clone().normalize(), fx.n(6, 2), cell * 0.15, 1.2, false, 0.6);
          if (match.entities.byId.get(ev.unit)?.kind === KIND_KIN) this.floats.spawn(p, 'fizzled');
        }
        break;
      }
      case 'respawn': {
        const p = this.unitPos(ev.unit, cell * 0.3);
        if (!p) break;
        const up = p.clone().normalize();
        fx.flash(p, cell * 1.8, CYAN, 0.5, 4, RAMP.SPIRIT);
        fx.sparks(p, up, fx.n(40, 10), cell * 2, CYAN, RAMP.SPIRIT, cell * 0.05, 0.9);
        // A column of spirit light rising where she returns.
        for (let k = 0; k < fx.n(30, 8); k++) {
          const q = p.clone().addScaledVector(up, Math.random() * cell * 2);
          fx.emitGlow({ pos: q, vel: up.clone().multiplyScalar(cell * (0.8 + Math.random())), life: 0.8 + Math.random() * 0.6, size: cell * 0.08, size1: 0, color: PALE, ramp: RAMP.SPIRIT, tile: TILE.STAR, turb: cell * 0.2, minPx: 1.5 });
        }
        fx.shockwave(this.unitPos(ev.unit) ?? p, cell * 2, CYAN, 0.6, 0.6);
        this.floats.spawn(p.clone().addScaledVector(up, cell * 0.6), 'the Spiritcaller returns');
        break;
      }
      case 'converted': {
        if (ev.chant) break; // won by a Truthsinger's chant: unitFx shows that one
        const p = this.unitPos(ev.unit, cell * 0.35);
        if (!p) break;
        const up = p.clone().normalize();
        // A spiral of light winding up round the new follower.
        for (let k = 0; k < fx.n(26, 8); k++) {
          const a = (k / 26) * Math.PI * 4;
          tangents(up, _t1, _t2);
          const q = p.clone().addScaledVector(_t1, Math.cos(a) * cell * 0.3).addScaledVector(_t2, Math.sin(a) * cell * 0.3).addScaledVector(up, (k / 26) * cell * 0.8 - cell * 0.3);
          fx.emitGlow({ pos: q, vel: up.clone().multiplyScalar(cell * 0.6), life: 0.9, size: cell * 0.06, size1: 0, color: CYAN, ramp: RAMP.SPIRIT, tile: TILE.STAR, spin: 4, minPx: 1.5 });
        }
        fx.flash(p, cell * 0.8, CYAN, 0.4, 1.5, RAMP.SPIRIT);
        this.floats.spawn(p.clone().addScaledVector(up, cell * 0.4), 'joined!');
        break;
      }
      case 'splash': {
        const p = this.nodePos(ev.node, 0.05);
        fx.splash(p, p.clone().normalize(), fx.n(14, 5), cell * 0.3);
        break;
      }
      case 'death': {
        const p = this.unitPos(ev.unit, cell * 0.1);
        if (p) fx.dust(p, p.clone().normalize(), fx.n(7, 3), cell * 0.22, cell * 0.7, 1.4, 1.4);
        break;
      }
    }
  }

  /** Moves everything on; adds the orbs' glow and ground decals. Call between EntityView.update and finish. */
  update(dt: number, alpha: number): void {
    const { match, view, entities } = this.host();
    const cell = entities.cell;
    const fx = this.fx;
    fx.cell = cell;
    fx.begin(dt);
    const t0 = performance.now();
    const now = match.tick + alpha;
    // Orbs: a short arc from the staff to the target: a crackling spirit
    // orb, its trail, sparkles shed behind it and a light moving with it.
    this.orbs = this.orbs.filter((o) => {
      const t = (now - o.start) / BOLT_FLIGHT_TICKS;
      if (t >= 1) {
        o.trail.release();
        return false;
      }
      const p = new THREE.Vector3().lerpVectors(o.from, o.to, Math.max(0, t));
      const up = p.clone().normalize();
      p.addScaledVector(up, Math.sin(Math.PI * Math.max(0, t)) * cell * 1.4);
      o.trail.push(p);
      fx.light(p, CYAN, 1.6, cell * 4);
      if (dt <= 0) return true; // paused (debug): keep what's there
      fx.hold(p, PALE, cell * 0.16, dt, 1.1, 4);
      fx.hold(p, CYAN, cell * 0.36, dt, 0.6, 6);
      fx.hold(p, DEEP, cell * 0.75, dt, 0.22);
      for (let k = fx.count('orb', 90, dt); k > 0; k--) {
        const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 1.2);
        fx.emitGlow({ pos: p, vel: v, life: 0.3 + Math.random() * 0.3, size: cell * 0.04, size1: 0, color: CYAN, ramp: RAMP.SPIRIT, tile: TILE.SPARK, drag: 3, minPx: 1.2 });
      }
      if (Math.random() < dt * 14) this.show.arc(p, cell * 0.5, PALE, 0.08, cell * 0.035);
      fx.heat(p, cell * 0.5, 0.25, 0.25);
      return true;
    });
    // A rising bridge: dust and stones where the front is, and a rumble.
    for (const ef of match.effects) {
      if (ef.spell !== SPELL_BRIDGE || ef.nodes.length === 0) continue;
      let last = 0;
      for (const o of ef.order) if (o > last) last = o;
      const front = (ef.timer * (last + 1)) / BRIDGE_ROLL_TICKS;
      // The points rising now (the front of the roll).
      const rising: number[] = [];
      for (let k = 0; k < ef.nodes.length; k++) if (ef.order[k]! <= front && ef.order[k]! > front - 4) rising.push(ef.nodes[k]!);
      if (rising.length === 0) continue;
      for (let n = fx.count('bridge', 70, dt); n > 0; n--) {
        const p = this.nodePos(rising[Math.floor(Math.random() * rising.length)]!, 0.05);
        const up = p.clone().normalize();
        if (view.heightAt(up) <= 0.5) {
          // Earth breaking the surface: spray, foam, a wet ring.
          fx.splash(p, up, fx.n(8, 3), cell * 0.35);
          if (Math.random() < 0.06) fx.shockwave(p, cell * 1.2, new THREE.Color(0.8, 0.9, 1), 0.6, 0.25);
        }
        fx.dust(p, up, 2, cell * 0.4, cell * 1.0, 1.8);
        if (Math.random() < 0.5) fx.debris(p, up, 2, cell * 1.8, cell * 0.07, 1.1);
      }
    }
    if (this.rumble > 0) {
      this.rumble -= dt;
      this.shake = Math.max(this.shake, 0.22);
    }
    this.shake = Math.max(0, this.shake - dt * 1.4);
    this.flash = Math.max(0, this.flash - dt * 4);
    fx.addCost(performance.now() - t0);
    this.show.update(dt, alpha);
    this.show12.update(dt, alpha);
    this.shake = Math.max(this.shake, this.show.shake, this.show12.shake);
    // Sky Spear's beat of darkness before the strike.
    const dim = 1 - this.show.dim;
    lighting.uSunColor.value.copy(SUN_BASE).multiplyScalar(dim);
    lighting.uAmbient.value.copy(AMBIENT_BASE).multiplyScalar(0.4 + 0.6 * dim);
    lighting.uFlash.value = this.flash;
    lighting.uFlashDir.value.copy(this.flashDir);
    lighting.uFlashRadius.value = ((BOLT_RADIUS / FX_ONE) * cell * 2.4) / PLANET_RADIUS;
    void this.dust;
  }
}
