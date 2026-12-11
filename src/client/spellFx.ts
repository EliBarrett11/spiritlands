// Spell effects (visual only): the Spirit Bolt's orb, flash, light pulse,
// shockwave and sparks; the Land Bridge's rumble, splashes and dust; cyan
// bursts for a respawn and sparkles for a conversion; dust where thrown units
// land; and the camera shake that goes with them. Driven by sim events.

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
import { DECAL_GLOW, DECAL_SHOCK } from './spriteBatch';
import { SpellShow } from './spellShow';

/** Stage 9: room for the swarm's hundreds of specks and the lava's embers. */
const GLOW_MAX = 4096;

/** Additive glowing points: orbs, flashes and sparks. */
class GlowPoints {
  readonly points: THREE.Points;
  pos = new Float32Array(GLOW_MAX * 3);
  vel = new Float32Array(GLOW_MAX * 3);
  col = new Float32Array(GLOW_MAX * 3);
  size = new Float32Array(GLOW_MAX);
  alpha = new Float32Array(GLOW_MAX);
  life = new Float32Array(GLOW_MAX);
  maxLife = new Float32Array(GLOW_MAX).fill(1);
  baseSize = new Float32Array(GLOW_MAX);
  grav = new Float32Array(GLOW_MAX);
  private next = 0;

  constructor() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 400 } },
      vertexShader: /* glsl */ `
        attribute float size;
        attribute float alpha;
        attribute vec3 color;
        uniform float uScale;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vAlpha = alpha;
          vColor = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = size * uScale / max(-mv.z, 0.1);
        }`,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float r = dot(p, p);
          if (r > 1.0 || vAlpha <= 0.0) discard;
          // A bright core and a soft halo, stepped a little for a pixel look.
          float core = 1.0 - smoothstep(0.0, 0.12, r);
          float halo = floor(pow(1.0 - r, 2.0) * 4.0) / 4.0;
          vec3 c = mix(vColor, vec3(1.0), core * 0.7);
          gl_FragColor = vec4(c * (halo * 0.55 + core * 0.8) * vAlpha, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
  }

  setPixelScale(heightPx: number, fovDeg: number): void {
    (this.points.material as THREE.ShaderMaterial).uniforms.uScale!.value =
      heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
  }

  spawn(at: THREE.Vector3, vel: THREE.Vector3, color: THREE.Color, size: number, life: number, grav = 0): void {
    const p = this.next;
    this.next = (this.next + 1) % GLOW_MAX;
    this.pos.set([at.x, at.y, at.z], p * 3);
    this.vel.set([vel.x, vel.y, vel.z], p * 3);
    this.col.set([color.r, color.g, color.b], p * 3);
    this.baseSize[p] = size;
    this.maxLife[p] = this.life[p] = life;
    this.grav[p] = grav;
  }

  /** A burst of sparks from a point, `up` the ground normal. */
  burst(at: THREE.Vector3, up: THREE.Vector3, count: number, color: THREE.Color, speed: number, size = 0.25, life = 0.7): void {
    const n = up.clone().normalize();
    const t1 = new THREE.Vector3().crossVectors(n, Math.abs(n.y) < 0.9 ? _Y : _X).normalize();
    const t2 = new THREE.Vector3().crossVectors(n, t1);
    const v = new THREE.Vector3();
    for (let k = 0; k < count; k++) {
      const a = Math.random() * Math.PI * 2;
      const out = (0.4 + Math.random()) * speed;
      const rise = (0.3 + Math.random() * 1.2) * speed;
      v.copy(n).multiplyScalar(rise).addScaledVector(t1, Math.cos(a) * out).addScaledVector(t2, Math.sin(a) * out);
      this.spawn(at, v, color, size * (0.6 + Math.random() * 0.8), life * (0.6 + Math.random() * 0.8), 3);
    }
  }

  /** Glows alive now (for the effects cost readout). */
  alive(): number {
    let n = 0;
    for (let p = 0; p < GLOW_MAX; p++) if (this.life[p]! > 0) n++;
    return n;
  }

  update(dt: number): void {
    for (let p = 0; p < GLOW_MAX; p++) {
      if (this.life[p]! <= 0) {
        this.alpha[p] = 0;
        continue;
      }
      this.life[p]! -= dt;
      const o = p * 3;
      const x = this.pos[o]!, y = this.pos[o + 1]!, z = this.pos[o + 2]!;
      const inv = 1 / Math.hypot(x, y, z);
      const drag = Math.exp(-dt * 2);
      const g = this.grav[p]! * dt;
      this.vel[o] = this.vel[o]! * drag - x * inv * g;
      this.vel[o + 1] = this.vel[o + 1]! * drag - y * inv * g;
      this.vel[o + 2] = this.vel[o + 2]! * drag - z * inv * g;
      this.pos[o] = x + this.vel[o]! * dt;
      this.pos[o + 1] = y + this.vel[o + 1]! * dt;
      this.pos[o + 2] = z + this.vel[o + 2]! * dt;
      const t = Math.max(0, this.life[p]! / this.maxLife[p]!);
      this.alpha[p] = Math.min(1, t * 2);
      this.size[p] = this.baseSize[p]! * (0.5 + 0.5 * t);
    }
    const geo = this.points.geometry;
    for (const n of ['position', 'color', 'size', 'alpha']) geo.getAttribute(n).needsUpdate = true;
  }
}

interface Orb {
  from: THREE.Vector3;
  to: THREE.Vector3;
  /** Sim tick (whole) when the orb left the staff. */
  start: number;
}

interface GroundFx {
  pos: THREE.Vector3;
  kind: number;
  age: number;
  life: number;
  radius: number;
  grow: boolean;
}

const CYAN = new THREE.Color(0.35, 1.0, 0.95);
/** The light as shaders.ts sets it (Sky Spear dims it for a beat). */
const SUN_BASE = lighting.uSunColor.value.clone();
const AMBIENT_BASE = lighting.uAmbient.value.clone();
const PALE = new THREE.Color(0.75, 1.0, 1.0);
const GOLD = new THREE.Color(1.0, 0.85, 0.45);

export class SpellFx {
  readonly glow = new GlowPoints();
  /** Stage 9: the new spells' spectacle (spellShow.ts). */
  readonly show: SpellShow;
  private orbs: Orb[] = [];
  private ground: GroundFx[] = [];

  /** Stage 10: a quick ripple ring spreading over the ground (a levelling jump's thump). */
  ripple(pos: THREE.Vector3, radius: number): void {
    this.ground.push({ pos: pos.clone(), kind: DECAL_SHOCK, age: 0, life: 0.4, radius, grow: true });
  }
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
    this.show = new SpellShow(() => ({ ...this.host(), camera }), this.glow, dust);
  }

  setPixelScale(heightPx: number, fovDeg: number): void {
    this.glow.setPixelScale(heightPx, fovDeg);
  }

  clear(): void {
    this.show.clear();
    this.orbs = [];
    this.ground = [];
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
    const f = this.show.pendingFlash;
    if (f) {
      this.flash = Math.max(this.flash, f.strength);
      this.flashDir.copy(f.dir);
      this.show.pendingFlash = null;
    }
    const { match, entities } = this.host();
    const cell = entities.cell;
    switch (ev.type) {
      case 'castStart': {
        const p = this.unitPos(ev.unit, cell * 0.75);
        if (p) this.glow.burst(p, p, 8, CYAN, 0.6, 0.18, 0.5);
        break;
      }
      case 'spellRelease': {
        const staff = this.unitPos(ev.unit, cell * 0.8);
        if (!staff) break;
        if (ev.spell === SPELL_BOLT) {
          this.orbs.push({ from: staff, to: this.nodePos(ev.node, cell * 0.15), start: match.tick });
          this.glow.burst(staff, staff, 14, PALE, 1.2, 0.2, 0.4);
        } else if (ev.spell === SPELL_BRIDGE) {
          this.rumble = (BRIDGE_ROLL_TICKS + 10) / 10;
          this.glow.burst(staff, staff, 20, GOLD, 1, 0.2, 0.6);
        }
        break;
      }
      case 'boltHit': {
        const p = this.nodePos(ev.node, cell * 0.2);
        const up = p.clone().normalize();
        const blast = (BOLT_RADIUS / FX_ONE) * cell;
        this.glow.spawn(p, new THREE.Vector3(), PALE, cell * 1.2, 0.2);
        this.glow.spawn(p, new THREE.Vector3(), CYAN, cell * 2.2, 0.35);
        this.glow.burst(p, up, 46, CYAN, cell * 2.2, 0.28, 0.8);
        this.glow.burst(p, up, 16, PALE, cell * 3, 0.16, 0.5);
        this.ground.push({ pos: p.clone(), kind: DECAL_SHOCK, age: 0, life: 0.55, radius: blast * 1.35, grow: true });
        this.ground.push({ pos: p.clone(), kind: DECAL_GLOW, age: 0, life: 0.7, radius: blast * 1.6, grow: false });
        this.dust.burst(p, up, 16, 0, 1.6);
        this.flash = 1.6;
        this.flashDir.copy(up);
        this.shake = Math.max(this.shake, 0.55);
        break;
      }
      case 'landed': {
        const p = this.unitPos(ev.unit);
        if (p) this.dust.burst(p, p, 8, 0, 0.9);
        break;
      }
      case 'fizzle': {
        const p = this.unitPos(ev.unit, cell * 0.6);
        if (p) {
          this.dust.burst(p, p, 10, 4, 0.5);
          if (match.entities.byId.get(ev.unit)?.kind === KIND_KIN) this.floats.spawn(p, 'fizzled');
        }
        break;
      }
      case 'respawn': {
        const p = this.unitPos(ev.unit, cell * 0.3);
        if (!p) break;
        this.glow.burst(p, p, 40, CYAN, cell * 1.6, 0.26, 0.9);
        this.glow.spawn(p, new THREE.Vector3(), CYAN, cell * 1.6, 0.4);
        this.ground.push({ pos: p.clone(), kind: DECAL_SHOCK, age: 0, life: 0.6, radius: cell * 1.8, grow: true });
        this.ground.push({ pos: p.clone(), kind: DECAL_GLOW, age: 0, life: 0.9, radius: cell * 1.8, grow: false });
        this.floats.spawn(p.clone().addScaledVector(p.clone().normalize(), cell * 0.6), 'the Spiritcaller returns');
        break;
      }
      case 'converted': {
        if (ev.chant) break; // won by a Truthsinger's chant: unitFx shows that one
        const p = this.unitPos(ev.unit, cell * 0.35);
        if (!p) break;
        this.glow.burst(p, p, 26, CYAN, cell * 0.9, 0.2, 0.9);
        this.dust.burst(p, p, 8, 5, 0.6);
        this.floats.spawn(p.clone().addScaledVector(p.clone().normalize(), cell * 0.4), 'joined!');
        break;
      }
      case 'splash': {
        const p = this.nodePos(ev.node, 0.05);
        this.dust.burst(p, p, 6, 1, 1.4);
        break;
      }
      case 'death': {
        const p = this.unitPos(ev.unit, cell * 0.3);
        if (p) this.dust.burst(p, p, 6, 0, 0.5);
        break;
      }
    }
  }

  /** Moves everything on; adds the orbs' glow and ground decals. Call between EntityView.update and finish. */
  update(dt: number, alpha: number): void {
    const { match, view, entities } = this.host();
    const cell = entities.cell;
    const now = match.tick + alpha;
    // Orbs: a short arc from the staff to the target, with a sparkling trail.
    this.orbs = this.orbs.filter((o) => {
      const t = (now - o.start) / BOLT_FLIGHT_TICKS;
      if (t >= 1) return false;
      if (dt <= 0) return true; // paused (debug): keep what's there
      const p = new THREE.Vector3().lerpVectors(o.from, o.to, Math.max(0, t));
      const up = p.clone().normalize();
      p.addScaledVector(up, Math.sin(Math.PI * Math.max(0, t)) * cell * 1.4);
      // Lives just past this frame's step, so the orb is one bright point.
      this.glow.spawn(p, new THREE.Vector3(), CYAN, cell * 0.8, dt + 0.02);
      this.glow.spawn(p, new THREE.Vector3(), PALE, cell * 0.3, dt + 0.02);
      if (Math.random() < 0.9) {
        const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 0.6);
        this.glow.spawn(p, v, CYAN, 0.16, 0.35, 0.5);
      }
      return true;
    });
    // Ground rings and glows.
    this.ground = this.ground.filter((g) => {
      g.age += dt;
      const t = g.age / g.life;
      if (t >= 1) return false;
      const r = g.grow ? g.radius * (0.25 + 0.75 * Math.sqrt(t)) : g.radius;
      entities.decals.add(g.pos, r, g.kind, (1 - t) * (g.grow ? 1 : 0.9));
      return true;
    });
    // A rising bridge: dust where the front is, and a rumble.
    for (const fx of match.effects) {
      if (fx.spell !== SPELL_BRIDGE || fx.nodes.length === 0) continue;
      let last = 0;
      for (const o of fx.order) if (o > last) last = o;
      const front = (fx.timer * (last + 1)) / BRIDGE_ROLL_TICKS;
      if (Math.random() < dt * 30) {
        const k = Math.floor(Math.random() * fx.nodes.length);
        if (fx.order[k]! <= front && fx.order[k]! >= front - 6) {
          const p = this.nodePos(fx.nodes[k]!, 0.05);
          const under = view.heightAt(p.clone().normalize()) <= 0;
          this.dust.burst(p, p, 3, under ? 1 : 0, 1);
        }
      }
    }
    if (this.rumble > 0) {
      this.rumble -= dt;
      this.shake = Math.max(this.shake, 0.22);
    }
    this.shake = Math.max(0, this.shake - dt * 1.4);
    this.flash = Math.max(0, this.flash - dt * 4);
    this.show.update(dt, alpha);
    this.shake = Math.max(this.shake, this.show.shake);
    // Sky Spear's beat of darkness before the strike.
    const dim = 1 - this.show.dim;
    lighting.uSunColor.value.copy(SUN_BASE).multiplyScalar(dim);
    lighting.uAmbient.value.copy(AMBIENT_BASE).multiplyScalar(0.4 + 0.6 * dim);
    lighting.uFlash.value = this.flash;
    lighting.uFlashDir.value.copy(this.flashDir);
    lighting.uFlashRadius.value = ((BOLT_RADIUS / FX_ONE) * cell * 2.4) / PLANET_RADIUS;
    this.glow.update(dt);
  }
}

const _X = new THREE.Vector3(1, 0, 0);
const _Y = new THREE.Vector3(0, 1, 0);
