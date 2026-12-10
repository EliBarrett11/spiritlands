// Stage 9: the spectacle for the new spells (visual only; nothing here
// touches the sim). Driven by sim events and by reading the spells under way
// (match.effects) and the ground they leave (match.terrain). Particle counts
// scale with the High/Low graphics setting.
//
//   Every cast       a spell-coloured glow on her staff, a streak to the target
//   Stinging Swarm   hundreds of tiny glowing specks swirling, chasing the panicking
//   Level Ground     dust rolling outward, small stones bouncing
//   Sky Spear        the light dims, a branching bolt, a white flash, a glowing scorch, sparks
//   Spirit Ward      a shimmering dome with turning runes, flickering when a hit lands
//   Whirlwind        a twisting funnel of dust, leaves and debris
//   Sinking Mire     bubbling mud with slow ripples; a gulp of bubbles as a unit goes under
//   Earthshake       camera shake by distance, cracks spreading, dust bursts, falling rocks
//   Fire Mountain    swelling ground, smoke and ash, glowing lava with a crust, embers and a
//                    red light, then dark rock with a faint glow

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import type { SimEvent } from '../sim/kin';
import { KIND_KIN, type Kin } from '../sim/entities';
import {
  GROUND_LAVA, GROUND_MIRE, GROUND_ROCK, LEVEL_RADIUS, MOUNTAIN_RADIUS, MOUNTAIN_RISE_TICKS, SHAKE_RADIUS, SHAKE_TICKS,
  SKY_DELAY_TICKS, SPELL_BOLT, SPELL_BRIDGE, SPELL_LEVEL, SPELL_MIRE, SPELL_MOUNTAIN, SPELL_SHAKE, SPELL_SKY, SPELL_SWARM,
  SPELL_WARD, SPELL_WHIRL, SWARM_RADIUS, WARD_RADIUS, WARD_TICKS, WHIRL_STEP_TICKS,
} from '../sim/spells';
import { HEIGHT_SCALE, PLANET_RADIUS, type PlanetView } from './planetMesh';
import { type EntityView, positionDir } from './entityView';
import type { DustPuffs } from './sculptTool';
import { lighting } from './shaders';
import {
  DECAL_CRACK, DECAL_FIRELIGHT, DECAL_GLOW, DECAL_LAVA, DECAL_MIRE, DECAL_ROCK, DECAL_RUNES, DECAL_SHOCK, DECAL_SKYSCORCH,
} from './spriteBatch';

/** What the glow particles offer (spellFx.ts's GlowPoints). */
export interface Glow {
  spawn(at: THREE.Vector3, vel: THREE.Vector3, color: THREE.Color, size: number, life: number, grav?: number): void;
  burst(at: THREE.Vector3, up: THREE.Vector3, count: number, color: THREE.Color, speed: number, size?: number, life?: number): void;
}

/** Each spell's colour (her staff's glow, the streak, its sparks). */
export const SPELL_COLORS: Record<number, THREE.Color> = {
  [SPELL_BOLT]: new THREE.Color(0.35, 1.0, 0.95),
  [SPELL_BRIDGE]: new THREE.Color(1.0, 0.85, 0.45),
  [SPELL_SWARM]: new THREE.Color(0.95, 1.0, 0.3),
  [SPELL_LEVEL]: new THREE.Color(0.95, 0.75, 0.45),
  [SPELL_SKY]: new THREE.Color(0.75, 0.85, 1.0),
  [SPELL_WARD]: new THREE.Color(0.5, 1.0, 0.9),
  [SPELL_WHIRL]: new THREE.Color(0.8, 0.95, 0.85),
  [SPELL_MIRE]: new THREE.Color(0.55, 0.75, 0.3),
  [SPELL_SHAKE]: new THREE.Color(1.0, 0.6, 0.3),
  [SPELL_MOUNTAIN]: new THREE.Color(1.0, 0.35, 0.08),
};

const WHITE = new THREE.Color(1, 1, 1);
const SWARM_A = new THREE.Color(1.0, 0.95, 0.35);
const SWARM_B = new THREE.Color(0.6, 1.0, 0.45);
const EMBER = new THREE.Color(1.0, 0.45, 0.1);
const LAVA_HOT = new THREE.Color(1.0, 0.7, 0.2);
const BOLT_CORE = new THREE.Color(0.85, 0.92, 1.0);

/** Dust tints (sculptTool.ts): dust, splash, chips (fall fast), fire, smoke, sparkle. */
const DUST = 0, SPLASH = 1, CHIPS = 2, SMOKE = 4;

interface Streak { from: THREE.Vector3; to: THREE.Vector3; color: THREE.Color; age: number }
interface Bolt { line: THREE.LineSegments; age: number }
interface Dome { mesh: THREE.Mesh; pos: THREE.Vector3; age: number; life: number; flicker: number; tribe: number }
interface Mark { pos: THREE.Vector3; kind: number; radius: number; age: number; life: number; grow: boolean; axis?: THREE.Vector3 }

const DOME_GEO = new THREE.SphereGeometry(1, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2);

export class SpellShow {
  readonly group = new THREE.Group();
  private density = 1;
  private streaks: Streak[] = [];
  private bolts: Bolt[] = [];
  private domes: Dome[] = [];
  private marks: Mark[] = [];
  /** Seconds left of Sky Spear's darkening, and of an Earthshake's rumble (with its strength). */
  private dark = 0;
  private quake = 0;
  private quakeAmp = 0;
  /** Red light from lava (strength, where). */
  private fireLight = 0;
  /** Spare emission so low rates still spawn now and then. */
  private carry = new Map<string, number>();
  private domeMat: THREE.ShaderMaterial;

  constructor(
    private host: () => { match: MatchState; view: PlanetView; entities: EntityView; camera?: THREE.Camera },
    private glow: Glow,
    private dust: DustPuffs,
  ) {
    this.domeMat = new THREE.ShaderMaterial({
      uniforms: { uTime: lighting.uTime, uFlicker: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec3 vN;
        varying vec3 vView;
        varying vec2 vUv;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * normal);
          vView = normalize(cameraPosition - wp.xyz);
          vUv = uv;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uFlicker;
        varying vec3 vN;
        varying vec3 vView;
        varying vec2 vUv;
        void main() {
          float fres = pow(1.0 - abs(dot(vN, vView)), 2.2);
          // Slow runes drifting round the dome, in bands.
          float a = vUv.x * 40.0 - uTime * 0.6;
          float band = step(0.35, fract(vUv.y * 5.0)) * step(fract(vUv.y * 5.0), 0.6);
          float rune = step(0.6, fract(a)) * step(fract(a), 0.8) * band;
          float shimmer = 0.5 + 0.5 * sin(uTime * 3.0 + vUv.y * 18.0 + vUv.x * 6.0);
          float alpha = fres * 0.55 + rune * 0.35 + shimmer * 0.05 + uFlicker * 0.45;
          gl_FragColor = vec4(vec3(0.45, 1.0, 0.92) * (1.0 + uFlicker), alpha);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
  }

  setQuality(q: 'high' | 'low'): void {
    this.density = q === 'high' ? 1 : 0.35;
  }

  clear(): void {
    for (const b of this.bolts) this.group.remove(b.line);
    for (const d of this.domes) this.group.remove(d.mesh);
    this.streaks = [];
    this.bolts = [];
    this.domes = [];
    this.marks = [];
    this.dark = this.quake = this.fireLight = 0;
  }

  // --- helpers

  private nodeDir(u: number, out = new THREE.Vector3()): THREE.Vector3 {
    const { match } = this.host();
    const n = match.planet.n;
    const g = match.graph.g0[u]!;
    const face = Math.floor(g / (n * n));
    const rem = g - face * n * n;
    const j = Math.floor(rem / n);
    return positionDir(n, face, (rem - j * n) * 65536, j * 65536, out);
  }

  private nodePos(u: number, lift = 0, out = new THREE.Vector3()): THREE.Vector3 {
    const { view } = this.host();
    this.nodeDir(u, out);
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

  /** How many to spawn this frame for `rate` a second (scaled by quality), carrying fractions over. */
  private count(key: string, rate: number, dt: number): number {
    const want = rate * dt * this.density + (this.carry.get(key) ?? 0);
    const n = Math.floor(want);
    this.carry.set(key, want - n);
    return n;
  }

  /** A random point within `r` (world units) of `c` on the ground, lifted by `lift`. */
  private around(c: THREE.Vector3, r: number, lift: number): THREE.Vector3 {
    const { view } = this.host();
    const up = c.clone().normalize();
    const t1 = new THREE.Vector3().crossVectors(up, Math.abs(up.y) < 0.9 ? _Y : _X).normalize();
    const t2 = new THREE.Vector3().crossVectors(up, t1);
    const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * r;
    const p = c.clone().addScaledVector(t1, Math.cos(a) * d).addScaledVector(t2, Math.sin(a) * d).normalize();
    return p.multiplyScalar(PLANET_RADIUS + Math.max(0, view.heightAt(p)) * HEIGHT_SCALE + lift);
  }

  // --- events

  onEvent(ev: SimEvent): void {
    const { match, entities } = this.host();
    const cell = entities.cell;
    switch (ev.type) {
      case 'spellRelease': {
        const color = SPELL_COLORS[ev.spell] ?? WHITE;
        const staff = this.unitPos(ev.unit, cell * 0.8);
        if (!staff) break;
        // A spell-coloured flare on her staff, and a streak to the target for spells cast at a distance.
        this.glow.spawn(staff, new THREE.Vector3(), color, cell * 0.9, 0.35);
        this.glow.burst(staff, staff, Math.round(12 * this.density) + 4, color, 0.9, 0.18, 0.5);
        const to = this.nodePos(ev.node, cell * 0.3);
        if (ev.spell !== SPELL_BOLT && staff.distanceTo(to) > cell * 1.5) this.streaks.push({ from: staff, to, color, age: 0 });
        if (ev.spell === SPELL_SKY) this.dark = SKY_DELAY_TICKS / 10 + 0.15;
        if (ev.spell === SPELL_WARD) this.addDome(ev.node, ev.tribe);
        if (ev.spell === SPELL_SHAKE) {
          this.quake = SHAKE_TICKS / 10;
          this.quakeAmp = this.distanceShake(to);
          // Cracks spreading from the centre.
          const n = Math.round(10 * this.density) + 3;
          for (let k = 0; k < n; k++) {
            const p = this.around(to, SHAKE_RADIUS * cell, 0.02);
            this.marks.push({ pos: p, kind: DECAL_CRACK, radius: cell * (1.2 + Math.random() * 1.6), age: -k * 0.12, life: 7, grow: true });
          }
          this.marks.push({ pos: to.clone(), kind: DECAL_CRACK, radius: cell * 3, age: 0, life: 8, grow: true });
        }
        break;
      }
      case 'skyStrike': {
        const p = this.nodePos(ev.node, 0.02);
        const up = p.clone().normalize();
        this.addLightning(p, cell);
        this.glow.spawn(p.clone().addScaledVector(up, cell * 0.5), new THREE.Vector3(), WHITE, cell * 3, 0.18);
        this.glow.burst(p, up, Math.round(40 * this.density) + 8, BOLT_CORE, cell * 2.4, 0.22, 0.7);
        this.glow.burst(p, up, Math.round(24 * this.density) + 4, EMBER, cell * 1.4, 0.16, 1.4);
        this.dust.burst(p, up, 14, DUST, 1.4);
        this.marks.push({ pos: p, kind: DECAL_SKYSCORCH, radius: cell * 1.3, age: 0, life: 9, grow: false });
        this.marks.push({ pos: p.clone(), kind: DECAL_SHOCK, radius: cell * 2.4, age: 0, life: 0.45, grow: true });
        this.dark = 0;
        this.flash(p, 2.4);
        break;
      }
      case 'hit': {
        // A blow on a warded unit: the nearest dome flickers.
        const e = match.entities.byId.get(ev.unit);
        if (!e || e.kind !== KIND_KIN || (e as Kin).ward <= 0) break;
        const p = this.unitPos(ev.unit);
        if (!p) break;
        let best: Dome | null = null, bd = Infinity;
        for (const d of this.domes) { const dd = d.pos.distanceTo(p); if (dd < bd) { bd = dd; best = d; } }
        if (best && bd < cell * (WARD_RADIUS + 3)) best.flicker = 1;
        this.glow.burst(p, p, 5, SPELL_COLORS[SPELL_WARD]!, 0.6, 0.12, 0.3);
        break;
      }
      case 'sinking': {
        const p = this.unitPos(ev.unit, cell * 0.1);
        if (p) this.dust.burst(p, p, 10, SPLASH, 0.6);
        break;
      }
      case 'whirlThrow': {
        const p = this.unitPos(ev.unit, cell * 0.4);
        if (p) this.dust.burst(p, p, 8, DUST, 1.4);
        break;
      }
      case 'uproot': {
        const p = this.nodePos(ev.node, cell * 0.3);
        this.dust.burst(p, p, 12, CHIPS, 1.6);
        this.dust.burst(p, p, 6, DUST, 1.2);
        break;
      }
      case 'knockdown': {
        const p = this.unitPos(ev.unit);
        if (p) this.dust.burst(p, p, 4, DUST, 0.7);
        break;
      }
      case 'lavaFlow': {
        const p = this.nodePos(ev.node, cell * 0.1);
        this.glow.burst(p, p, Math.round(10 * this.density) + 2, EMBER, cell, 0.16, 1.2);
        this.dust.burst(p, p, 4, SMOKE, 0.5);
        break;
      }
      case 'panic': {
        const p = this.unitPos(ev.unit, cell * 0.9);
        if (p) this.glow.burst(p, p, 3, SWARM_A, 0.5, 0.08, 0.4);
        break;
      }
    }
  }

  private distanceShake(at: THREE.Vector3): number {
    const cam = this.host().camera;
    if (!cam) return 1;
    const d = cam.position.distanceTo(at);
    return THREE.MathUtils.clamp(14 / Math.max(4, d), 0.15, 1.1);
  }

  /** A light pulse for spellFx.ts to show (it owns the flash light). */
  pendingFlash: { dir: THREE.Vector3; strength: number } | null = null;

  private flash(at: THREE.Vector3, strength: number): void {
    this.pendingFlash = { dir: at.clone().normalize(), strength };
  }

  /** A branching bolt from the sky down to `p`. */
  private addLightning(p: THREE.Vector3, cell: number): void {
    const up = p.clone().normalize();
    const t1 = new THREE.Vector3().crossVectors(up, Math.abs(up.y) < 0.9 ? _Y : _X).normalize();
    const t2 = new THREE.Vector3().crossVectors(up, t1);
    const pts: number[] = [];
    const seg = (from: THREE.Vector3, to: THREE.Vector3, n: number, jag: number, branches: number) => {
      let prev = from.clone();
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const q = from.clone().lerp(to, t);
        if (k < n) q.addScaledVector(t1, (Math.random() - 0.5) * jag).addScaledVector(t2, (Math.random() - 0.5) * jag);
        pts.push(prev.x, prev.y, prev.z, q.x, q.y, q.z);
        if (branches > 0 && k < n - 1 && Math.random() < 0.35) {
          const b = q.clone().addScaledVector(up, -cell * (1 + Math.random() * 2))
            .addScaledVector(t1, (Math.random() - 0.5) * cell * 4).addScaledVector(t2, (Math.random() - 0.5) * cell * 4);
          seg(q, b, 4, jag * 0.6, branches - 1);
        }
        prev = q;
      }
    };
    const top = p.clone().addScaledVector(up, cell * 14).addScaledVector(t1, cell * 2);
    seg(top, p, 14, cell * 1.3, 2);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const line = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
      color: 0xeaf4ff, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    line.frustumCulled = false;
    line.renderOrder = 17;
    this.group.add(line);
    this.bolts.push({ line, age: 0 });
    // Glow along it.
    for (let k = 0; k < pts.length; k += 6) {
      this.glow.spawn(new THREE.Vector3(pts[k], pts[k + 1], pts[k + 2]), new THREE.Vector3(), BOLT_CORE, cell * 0.5, 0.22);
    }
  }

  private addDome(node: number, tribe: number): void {
    const { entities } = this.host();
    const pos = this.nodePos(node, 0);
    const mesh = new THREE.Mesh(DOME_GEO, this.domeMat.clone());
    (mesh.material as THREE.ShaderMaterial).uniforms.uTime = lighting.uTime;
    const r = (WARD_RADIUS + 0.4) * entities.cell;
    mesh.position.copy(pos);
    mesh.quaternion.setFromUnitVectors(_Y, pos.clone().normalize());
    mesh.scale.set(r, r * 0.75, r);
    mesh.renderOrder = 15;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.domes.push({ mesh, pos, age: 0, life: WARD_TICKS / 10, flicker: 0.8, tribe });
  }

  // --- each frame

  update(dt: number, alpha: number): void {
    const { match, entities } = this.host();
    const cell = entities.cell;
    const now = match.tick + alpha;
    // Paused (dt 0): nothing ages or spawns, but the decals (mire, lava, rock,
    // runes, scorches) are drawn again every frame, so they must still be added.
    const paused = dt <= 0;

    // Streaks from the staff to the target.
    this.streaks = this.streaks.filter((s) => {
      if (paused) return true;
      s.age += dt;
      const t = s.age / 0.28;
      if (t >= 1) return false;
      const n = Math.max(2, Math.round(8 * this.density));
      for (let k = 0; k < n; k++) {
        const f = Math.min(1, t + (Math.random() - 0.5) * 0.25);
        const p = s.from.clone().lerp(s.to, f);
        p.addScaledVector(p.clone().normalize(), Math.sin(Math.PI * f) * cell * 1.2);
        this.glow.spawn(p, new THREE.Vector3(), s.color, cell * 0.35, 0.18);
      }
      return true;
    });

    // Lightning flickers out.
    this.bolts = this.bolts.filter((b) => {
      b.age += dt;
      const m = b.line.material as THREE.LineBasicMaterial;
      m.opacity = b.age < 0.3 ? (Math.sin(b.age * 70) > -0.3 ? 1 : 0.25) : Math.max(0, 1 - (b.age - 0.3) * 5);
      if (b.age < 0.5) return true;
      this.group.remove(b.line);
      b.line.geometry.dispose();
      m.dispose();
      return false;
    });

    // Domes: fade in, shimmer, flicker on hits, fade out.
    this.domes = this.domes.filter((d) => {
      d.age += dt;
      d.flicker = Math.max(0, d.flicker - dt * 3);
      const mat = d.mesh.material as THREE.ShaderMaterial;
      mat.uniforms.uFlicker!.value = d.flicker;
      const fade = Math.min(1, d.age * 3, (d.life - d.age) * 1.5);
      d.mesh.visible = fade > 0;
      const r = (WARD_RADIUS + 0.4) * cell * (0.85 + 0.15 * Math.min(1, d.age * 4));
      d.mesh.scale.set(r, r * 0.75 * Math.max(0.05, fade), r);
      entities.decals.add(d.pos, r * 0.95, DECAL_RUNES, Math.max(0, fade));
      if (d.age < d.life) return true;
      this.group.remove(d.mesh);
      mat.dispose();
      return false;
    });

    // Marks on the ground (cracks, scorches, shock rings).
    this.marks = this.marks.filter((m) => {
      m.age += dt;
      if (m.age < 0) return true;
      const t = m.age / m.life;
      if (t >= 1) return false;
      const r = m.grow ? m.radius * Math.min(1, 0.2 + m.age * 1.6) : m.radius;
      const a = m.kind === DECAL_SHOCK ? 1 - t : Math.min(1, (1 - t) * 3);
      entities.decals.add(m.pos, r, m.kind, a);
      if (m.kind === DECAL_SKYSCORCH && Math.random() < dt * 6 * this.density && m.age < 4) {
        this.glow.spawn(this.around(m.pos, r * 0.7, 0.05), new THREE.Vector3(0, 0, 0).addScaledVector(m.pos.clone().normalize(), 0.4), EMBER, 0.12, 0.8, -0.3);
      }
      return true;
    });

    // The spells under way.
    this.fireLight = 0;
    for (const fx of match.effects) {
      const centre = this.nodePos(fx.node, 0);
      const up = centre.clone().normalize();
      switch (fx.spell) {
        case SPELL_SWARM: this.swarm(fx.node, centre, dt, cell, match); break;
        case SPELL_LEVEL: {
          // Dust rolling outward from the edge of the flattening, stones bouncing.
          for (let k = this.count(`lv${fx.node}`, 120, dt); k > 0; k--) {
            const p = this.around(centre, LEVEL_RADIUS * cell, 0.05);
            const out = p.clone().sub(centre).normalize();
            this.dust.burst(p, up.clone().addScaledVector(out, 1.4), 2, DUST, 1.1);
            if (Math.random() < 0.3) this.dust.burst(p, up, 1, CHIPS, 1.4);
          }
          break;
        }
        case SPELL_WHIRL: this.whirl(fx, alpha, dt, cell); break;
        case SPELL_SHAKE: {
          for (let k = this.count(`sh${fx.node}`, 90, dt); k > 0; k--) {
            const p = this.around(centre, SHAKE_RADIUS * cell, 0.05);
            this.dust.burst(p, up, 3, DUST, 1.2);
            // Rocks falling from above.
            if (Math.random() < 0.4) this.dust.burst(p.clone().addScaledVector(up, cell * 2.5), up.clone().negate(), 2, CHIPS, 0.8);
          }
          break;
        }
        case SPELL_MOUNTAIN: this.mountain(fx.node, fx.timer, centre, dt, cell); break;
        case SPELL_MIRE: {
          for (let k = this.count(`mi${fx.node}`, 6, dt); k > 0; k--) {
            const p = this.around(centre, 3 * cell, 0.04);
            this.dust.burst(p, up, 1, SPLASH, 0.35);
          }
          break;
        }
      }
    }

    // The ground spells left: mire, lava, rock (one decal a point).
    this.groundDecals(match, cell, now, paused);

    // Earthshake rumble (camera shake, by distance) and Sky Spear's darkening.
    if (this.quake > 0) this.quake -= dt;
    if (this.dark > 0) this.dark -= dt;
  }

  /** Camera shake this frame (0..about 1), for game.ts to add to the spell shake. */
  get shake(): number {
    return this.quake > 0 ? this.quakeAmp * (0.6 + 0.4 * Math.sin(this.quake * 40)) : 0;
  }

  /** How much to dim the light (Sky Spear's beat of darkness): 0..1. */
  get dim(): number {
    return this.dark > 0 ? Math.min(1, this.dark * 4) * 0.55 : 0;
  }

  /** Red light from lava nearby (0..1), for the bloom of the scene. */
  get lavaGlow(): number {
    return this.fireLight;
  }

  private swarm(node: number, centre: THREE.Vector3, dt: number, cell: number, match: MatchState): void {
    const up = centre.clone().normalize();
    const t1 = new THREE.Vector3().crossVectors(up, Math.abs(up.y) < 0.9 ? _Y : _X).normalize();
    const t2 = new THREE.Vector3().crossVectors(up, t1);
    const time = match.tick * 0.1;
    // The cloud: specks circling at many radii and heights.
    for (let k = this.count(`sw${node}`, 1200, dt); k > 0; k--) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * SWARM_RADIUS * cell;
      const h = (0.3 + Math.random() * 1.4) * cell + Math.sin(a * 3 + time * 4) * 0.2 * cell;
      const p = centre.clone().addScaledVector(t1, Math.cos(a) * r).addScaledVector(t2, Math.sin(a) * r).addScaledVector(up, h);
      // Tangential speed, a little jitter.
      const v = new THREE.Vector3().addScaledVector(t1, -Math.sin(a)).addScaledVector(t2, Math.cos(a)).multiplyScalar(cell * (2 + Math.random() * 2));
      v.addScaledVector(up, (Math.random() - 0.5) * cell);
      this.glow.spawn(p, v, Math.random() < 0.7 ? SWARM_A : SWARM_B, cell * (0.07 + Math.random() * 0.05), 0.45 + Math.random() * 0.3);
    }
    // Chasers: specks round each panicking unit near the cloud.
    const reach = (SWARM_RADIUS + 4) * cell;
    for (const e of match.entities.list) {
      if (e.kind !== KIND_KIN || e.dead || e.panic <= 0) continue;
      const p = this.unitPos(e.id, cell * 0.7);
      if (!p || p.distanceTo(centre) > reach) continue;
      for (let k = this.count(`ch${e.id}`, 70, dt); k > 0; k--) {
        const q = p.clone().add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 0.9));
        this.glow.spawn(q, new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 2), SWARM_A, cell * 0.07, 0.35);
      }
    }
  }

  private whirl(fx: { nodes: number[]; timer: number }, alpha: number, dt: number, cell: number): void {
    if (fx.nodes.length === 0) return;
    // Where it is now, between its path points.
    const s = (fx.timer + alpha) / WHIRL_STEP_TICKS;
    const k0 = Math.min(fx.nodes.length - 1, Math.floor(s));
    const k1 = Math.min(fx.nodes.length - 1, k0 + 1);
    const c = this.nodePos(fx.nodes[k0]!, 0).lerp(this.nodePos(fx.nodes[k1]!, 0), s - Math.floor(s));
    const up = c.clone().normalize();
    const t1 = new THREE.Vector3().crossVectors(up, Math.abs(up.y) < 0.9 ? _Y : _X).normalize();
    const t2 = new THREE.Vector3().crossVectors(up, t1);
    const H = cell * 5;
    for (let k = this.count('wh', 700, dt); k > 0; k--) {
      const h = Math.random();
      const r = cell * (0.35 + h * h * 2.2);
      const a = Math.random() * Math.PI * 2;
      const p = c.clone().addScaledVector(t1, Math.cos(a) * r).addScaledVector(t2, Math.sin(a) * r).addScaledVector(up, h * H);
      // Round the funnel and up it: the particle's own velocity, not a random burst.
      const v = new THREE.Vector3().addScaledVector(t1, -Math.sin(a)).addScaledVector(t2, Math.cos(a)).multiplyScalar(r * 5).addScaledVector(up, cell * 1.2);
      const tint = Math.random() < 0.65 ? DUST : Math.random() < 0.5 ? CHIPS : SMOKE;
      this.dust.put(p, v, tint, 0.35 + Math.random() * 0.3, cell * (0.1 + h * 0.13));
    }
    // A glowing core of spirit.
    for (let k = this.count('whg', 40, dt); k > 0; k--) {
      const h = Math.random();
      this.glow.spawn(c.clone().addScaledVector(up, h * H), new THREE.Vector3().addScaledVector(t1, cell * 3).addScaledVector(up, cell), SPELL_COLORS[SPELL_WHIRL]!, cell * 0.08, 0.4);
    }
  }

  private mountain(node: number, timer: number, centre: THREE.Vector3, dt: number, cell: number): void {
    const up = centre.clone().normalize();
    if (timer <= MOUNTAIN_RISE_TICKS) {
      // Swelling: dust and rocks round the rising cone, smoke from the top.
      for (let k = this.count(`mr${node}`, 50, dt); k > 0; k--) {
        const p = this.around(centre, MOUNTAIN_RADIUS * cell, 0.05);
        this.dust.burst(p, up, 2, Math.random() < 0.7 ? DUST : CHIPS, 1.2);
      }
      for (let k = this.count(`ms${node}`, 12, dt); k > 0; k--) this.dust.burst(this.nodePos(node, cell * 0.5), up, 1, SMOKE, 1.4);
      this.fireLight = Math.max(this.fireLight, 0.3 * (timer / MOUNTAIN_RISE_TICKS));
      return;
    }
    // Erupting: smoke and ash from the crater, embers, a red light round it.
    const crater = this.nodePos(node, cell * 0.6);
    for (let k = this.count(`mc${node}`, 18, dt); k > 0; k--) this.dust.burst(crater, up, 1, SMOKE, 1.8);
    for (let k = this.count(`me${node}`, 70, dt); k > 0; k--) {
      const v = up.clone().multiplyScalar(cell * (1.5 + Math.random() * 3))
        .add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 2.5));
      this.glow.spawn(crater, v, Math.random() < 0.5 ? EMBER : LAVA_HOT, 0.1 + Math.random() * 0.1, 0.8 + Math.random() * 0.8, 2.2);
    }
    this.fireLight = 1;
    this.host().entities.decals.add(centre, cell * (MOUNTAIN_RADIUS + 5), DECAL_FIRELIGHT, 0.55);
  }

  private groundDecals(match: MatchState, cell: number, now: number, paused: boolean): void {
    const { entities, view } = this.host();
    const ground = match.terrain;
    const d = new THREE.Vector3(), dir = new THREE.Vector3(), nrm = new THREE.Vector3();
    for (let u = 0; u < ground.length; u++) {
      const g = ground[u]!;
      if (g === 0) continue;
      // Lifted a little and tilted along the slope, so a cone's steep sides don't swallow it.
      const p = this.nodePos(u, cell * 0.04, d);
      entities.groundNormal(view, dir.copy(p).normalize(), cell * 0.6, nrm);
      if (g === GROUND_MIRE) entities.decals.add(p, cell * 0.95, DECAL_MIRE, 1, nrm);
      else if (g === GROUND_LAVA) {
        entities.decals.add(p, cell * 0.95, DECAL_LAVA, 1, nrm);
        if (!paused && Math.random() < 0.02 * this.density) this.glow.spawn(p.clone(), p.clone().normalize().multiplyScalar(cell * 0.6), EMBER, 0.1, 1, -0.2);
        if ((u + Math.floor(now)) % 7 === 0) entities.decals.add(p, cell * 2.2, DECAL_FIRELIGHT, 0.25);
      } else if (g === GROUND_ROCK) entities.decals.add(p, cell * 0.95, DECAL_ROCK, 1, nrm);
    }
    void DECAL_GLOW;
  }
}

const _X = new THREE.Vector3(1, 0, 0);
const _Y = new THREE.Vector3(0, 1, 0);
