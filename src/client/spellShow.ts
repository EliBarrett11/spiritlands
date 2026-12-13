// The spectacle for every spell but the Spirit Bolt (spellFx.ts), visual
// only: nothing here touches the sim. Driven by sim events and by reading
// the spells under way (match.effects) and the ground they leave
// (match.terrain). Stage 11 redid all of it on the effects engine
// (fx/engine.ts), scaled by High and Low:
//
//   Every cast       wind-up: her staff glows and particles in the spell's colour
//                    gather into it over a rune ring at her feet; release: a flash,
//                    a ring, and a streak of light to the target
//   Stinging Swarm   a dense living cloud of dark specks and glints, its shadow on
//                    the ground, chasers round the panicking
//   Level Ground     a shock ring, dust rolling out from the rim, stones bouncing
//   Sky Spear        storm clouds gather and the light dims; branching lightning,
//                    a blinding flash, a shockwave, then a scorch that burns
//   Spirit Ward      a rune dome with a shimmering hex skin, rippling where hits land
//   Whirlwind        a tall twisting funnel (two turning layers), debris and leaves
//                    flung round it, dust at its foot
//   Sinking Mire     bubbling, steaming mud; a gulp and a splash as a unit goes under
//   Earthshake       a rolling quake: rings of dust racing out, cracks glowing,
//                    dust walls, rocks falling from the sky
//   Fire Mountain    the ground swells and cracks glow; then an ash plume, a lava
//                    fountain, burning bombs, lava with a bright crust and glowing
//                    rivers, red light, heat haze; then dark rock with a dying glow

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import type { SimEvent } from '../sim/kin';
import { KIND_KIN, ROLE_CALLER, type Kin } from '../sim/entities';
import {
  GROUND_LAVA, GROUND_MIRE, GROUND_ROCK, LEVEL_RADIUS, MOUNTAIN_RADIUS, MOUNTAIN_RISE_TICKS, SHAKE_RADIUS, SHAKE_TICKS,
  SKY_BURN_TICKS, SKY_DELAY_TICKS, SPELL_BOLT, SPELL_BRIDGE, SPELL_LEVEL, SPELL_MIRE, SPELL_MOUNTAIN, SPELL_SHAKE, SPELL_SKY,
  SPELL_SWARM, SPELL_WARD, SPELL_WHIRL, SWARM_RADIUS, WARD_RADIUS, WARD_TICKS, WHIRL_STEP_TICKS,
  SPELL_CALL, SPELL_EMBER, SPELL_HUNGER, SPELL_RAPTOR, SPELL_TRANCE, SPELL_VEIL,
} from '../sim/spells';
import { CAST_RELEASE_TICK } from '../sim/spirit';
import { HEIGHT_SCALE, PLANET_RADIUS, type PlanetView } from './planetMesh';
import { type EntityView, positionDir } from './entityView';
import type { DustPuffs } from './sculptTool';
import { lighting } from './shaders';
import { tangents, type FxEngine, type FxQuality } from './fx/engine';
import { G_CRACKS, G_DUSTRING, G_GLOW, G_LAVA, G_MIRE, G_ROCK, G_RUNES, G_SHOCK, G_WET } from './fx/groundFx';
import { RAMP, TILE } from './fx/textures';
import { RIBBON_BOLT, RIBBON_SPIRIT, type Ribbon } from './fx/ribbons';
import { fxClock } from './fx/particles';

/** Each spell's colour (her staff's glow, the gathering, the streak, its sparks). */
export const SPELL_COLORS: Record<number, THREE.Color> = {
  [SPELL_BOLT]: new THREE.Color(0.35, 1.0, 0.95),
  [SPELL_BRIDGE]: new THREE.Color(1.0, 0.8, 0.4),
  [SPELL_SWARM]: new THREE.Color(0.95, 1.0, 0.3),
  [SPELL_LEVEL]: new THREE.Color(0.95, 0.72, 0.42),
  [SPELL_SKY]: new THREE.Color(0.7, 0.82, 1.0),
  [SPELL_WARD]: new THREE.Color(0.45, 1.0, 0.88),
  [SPELL_WHIRL]: new THREE.Color(0.75, 0.95, 0.85),
  [SPELL_MIRE]: new THREE.Color(0.55, 0.8, 0.3),
  [SPELL_SHAKE]: new THREE.Color(1.0, 0.55, 0.25),
  [SPELL_MOUNTAIN]: new THREE.Color(1.0, 0.35, 0.08),
  // Stage 12.
  [SPELL_CALL]: new THREE.Color(1.0, 0.82, 0.48),
  [SPELL_VEIL]: new THREE.Color(0.82, 0.88, 0.95),
  [SPELL_TRANCE]: new THREE.Color(1.0, 0.8, 0.32),
  [SPELL_HUNGER]: new THREE.Color(0.45, 0.8, 0.9),
  [SPELL_EMBER]: new THREE.Color(1.0, 0.45, 0.12),
  [SPELL_RAPTOR]: new THREE.Color(0.62, 0.48, 1.0),
};

const WHITE = new THREE.Color(1, 1, 1);
const BOLT_BLUE = new THREE.Color(0.55, 0.7, 1.0);
const SWARM_GLINT = new THREE.Color(1.0, 0.92, 0.35);
const SWARM_DARK = new THREE.Color(0.08, 0.07, 0.03);
const EMBER = new THREE.Color(1.0, 0.45, 0.1);
const LAVA_LIGHT = new THREE.Color(1.0, 0.38, 0.08);
const CRACK_HOT = new THREE.Color(2.4, 0.9, 0.2);
const MUD = new THREE.Color(0.22, 0.17, 0.1);
const LEAF = new THREE.Color(1, 1, 1);
const STORM = new THREE.Color(0.35, 0.37, 0.45);

interface Streak { from: THREE.Vector3; to: THREE.Vector3; age: number; trail: Ribbon; color: THREE.Color }
interface Dome { mesh: THREE.Mesh; pos: THREE.Vector3; age: number; life: number; ripples: { dir: THREE.Vector3; t: number }[] }
interface Burn { pos: THREE.Vector3; age: number; life: number }
interface Storm { pos: THREE.Vector3; age: number; life: number }
interface Funnel { group: THREE.Group; inner: THREE.Mesh; outer: THREE.Mesh; seen: number }
interface Quake { pos: THREE.Vector3; age: number; life: number }

/** The ward dome: a fresnel hex skin with runes, shimmering, rippling where hits land. */
const DOME_GEO = new THREE.SphereGeometry(1, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2);
/** The whirlwind: an open cone, wide at the top. */
const FUNNEL_GEO = new THREE.CylinderGeometry(1, 0.18, 1, 40, 24, true).translate(0, 0.5, 0);

export class SpellShow {
  readonly group = new THREE.Group();
  private density = 1;
  private streaks: Streak[] = [];
  private domes: Dome[] = [];
  private burns: Burn[] = [];
  private storms: Storm[] = [];
  private quakes: Quake[] = [];
  private funnels = new Map<number, Funnel>();
  /** Spiritcallers winding up: when the cast began (effects time). */
  private winding = new Map<number, { spell: number; t0: number }>();
  /** Seconds left of Sky Spear's darkening, and of an Earthshake's rumble (with its strength). */
  private dark = 0;
  private quake = 0;
  private quakeAmp = 0;
  private fireLight = 0;
  private domeMat: THREE.ShaderMaterial;
  private funnelMat: THREE.ShaderMaterial;

  constructor(
    private host: () => { match: MatchState; view: PlanetView; entities: EntityView; camera?: THREE.Camera },
    private fx: FxEngine,
    private dust: DustPuffs,
  ) {
    this.domeMat = new THREE.ShaderMaterial({
      uniforms: {
        ...fxClock, uFade: { value: 1 }, uColor: { value: SPELL_COLORS[SPELL_WARD]!.clone() },
        uRip: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 1, 0, -10)) },
        uDay: { value: 1 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vN;
        varying vec3 vView;
        varying vec3 vLocal;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * normal);
          vView = normalize(cameraPosition - wp.xyz);
          vLocal = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uFxTime;
        uniform float uFade;
        uniform vec3 uColor;
        uniform vec4 uRip[4];
        varying vec3 vN;
        varying vec3 vView;
        varying vec3 vLocal;
        // Hex cells on the dome (in its own longitude and height).
        float hex(vec2 p) {
          p.x *= 1.1547;
          p.y += mod(floor(p.x), 2.0) * 0.5;
          p = abs(fract(p) - 0.5);
          return abs(max(p.x * 1.5 + p.y, p.y * 2.0) - 1.0);
        }
        void main() {
          float fres = pow(1.0 - abs(dot(vN, vView)), 2.4);
          float lon = atan(vLocal.z, vLocal.x);
          float lat = asin(clamp(vLocal.y, -1.0, 1.0));
          vec2 hp = vec2(lon * 5.0, lat * 9.0 - uFxTime * 0.15);
          float edge = 1.0 - smoothstep(0.0, 0.08, hex(hp));
          float shimmer = 0.5 + 0.5 * sin(uFxTime * 2.6 + lat * 14.0 + lon * 4.0);
          // A band of runes turning round it low down.
          float a = lon * 6.0 - uFxTime * 0.5;
          float band = smoothstep(0.08, 0.12, lat) * (1.0 - smoothstep(0.2, 0.24, lat));
          float rune = step(0.25, fract(a)) * step(fract(a), 0.45) * band + step(0.6, fract(a)) * step(fract(a), 0.65) * band;
          // Hit ripples: rings spreading from where a blow landed.
          float rip = 0.0;
          for (int i = 0; i < 4; i++) {
            float age = uFxTime - uRip[i].w;
            if (age < 0.0 || age > 0.8) continue;
            float d = acos(clamp(dot(vLocal, uRip[i].xyz), -1.0, 1.0));
            rip += exp(-pow((d - age * 2.4) / 0.08, 2.0)) * (1.0 - age / 0.8) * 1.6 + exp(-d * d * 30.0) * max(0.0, 0.3 - age) * 4.0;
          }
          float base = smoothstep(0.0, 0.06, vLocal.y);
          float glow = fres * 0.45 + edge * (0.22 + 0.25 * fres) * (0.6 + 0.4 * shimmer) + rune * 0.7 + rip + 0.04;
          vec3 c = uColor * glow * (1.0 + rip * 0.8) + vec3(1.0) * rip * 0.4;
          float alpha = min(1.0, glow) * uFade * base;
          gl_FragColor = vec4(c * uFade * base * 0.95, 0.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      side: THREE.DoubleSide,
    });
    this.funnelMat = new THREE.ShaderMaterial({
      uniforms: { ...fxClock, uNoise: { value: null as THREE.Texture | null }, uSpin: { value: 1 }, uFade: { value: 1 }, uLight: { value: new THREE.Color(1, 1, 1) }, uLayer: { value: 0 } },
      vertexShader: /* glsl */ `
        uniform float uFxTime;
        uniform float uLayer;
        varying vec2 vUv;
        varying vec3 vN;
        varying vec3 vView;
        void main() {
          vUv = uv;
          vec3 p = position;
          // A wandering, leaning column.
          float h = p.y;
          p.x += sin(h * 3.0 + uFxTime * 1.7 + uLayer) * 0.18 * h + sin(uFxTime * 0.9) * 0.25 * h * h;
          p.z += cos(h * 2.6 + uFxTime * 1.3 + uLayer) * 0.18 * h;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vN = normalize(mat3(modelMatrix) * normal);
          vView = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uNoise;
        uniform float uFxTime;
        uniform float uSpin;
        uniform float uFade;
        uniform float uLayer;
        uniform vec3 uLight;
        varying vec2 vUv;
        varying vec3 vN;
        varying vec3 vView;
        void main() {
          // Streaks of dust spiralling up, twisting more toward the top.
          float twist = vUv.y * 2.2;
          vec2 q = vec2(vUv.x * 3.0 + twist - uFxTime * uSpin, vUv.y * 1.6 - uFxTime * 0.9);
          float n = texture2D(uNoise, q).r;
          float n2 = texture2D(uNoise, q * vec2(2.0, 3.0) + 0.37).g;
          // Fine wisps torn along the spin.
          float n3 = texture2D(uNoise, vec2(vUv.x * 9.0 + twist * 2.0 - uFxTime * uSpin * 2.5, vUv.y * 5.0 - uFxTime * 1.6)).b;
          float streak = smoothstep(0.42, 0.85, n * 0.7 + n2 * 0.5) * (0.55 + 0.6 * n3);
          float rim = pow(1.0 - abs(dot(vN, vView)), 1.2);
          float ends = smoothstep(0.0, 0.08, vUv.y) * (1.0 - smoothstep(0.75, 1.0, vUv.y));
          float a = min(1.0, streak * ends * (0.4 + 0.7 * rim) * uFade * (uLayer > 0.5 ? 0.6 : 0.85));
          vec3 col = mix(vec3(0.27, 0.22, 0.16), vec3(0.6, 0.53, 0.43), n2 * 0.6 + n3 * 0.4) * uLight;
          gl_FragColor = vec4(col * a, a);
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
  }

  setQuality(q: FxQuality): void {
    this.density = q === 'high' ? 1 : 0.45;
  }

  clear(): void {
    for (const d of this.domes) this.group.remove(d.mesh);
    for (const f of this.funnels.values()) this.group.remove(f.group);
    this.funnels.clear();
    this.streaks = [];
    this.domes = [];
    this.burns = [];
    this.storms = [];
    this.quakes = [];
    this.winding.clear();
    this.dark = this.quake = this.fireLight = 0;
  }

  // --- helpers

  nodeDir(u: number, out = new THREE.Vector3()): THREE.Vector3 {
    const { match } = this.host();
    const n = match.planet.n;
    const g = match.graph.g0[u]!;
    const face = Math.floor(g / (n * n));
    const rem = g - face * n * n;
    const j = Math.floor(rem / n);
    return positionDir(n, face, (rem - j * n) * 65536, j * 65536, out);
  }

  nodePos(u: number, lift = 0, out = new THREE.Vector3()): THREE.Vector3 {
    const { view } = this.host();
    this.nodeDir(u, out);
    const h = Math.max(0, view.heightAt(out));
    return out.multiplyScalar(PLANET_RADIUS + h * HEIGHT_SCALE + lift);
  }

  unitPos(id: number, lift = 0): THREE.Vector3 | null {
    const { match, view, entities } = this.host();
    const e = match.entities.byId.get(id);
    if (!e) return null;
    const p = entities.worldPos(match, view, e, 1);
    return p.addScaledVector(p.clone().normalize(), lift);
  }

  /** A random point within `r` of `c` on the ground, lifted by `lift`. */
  around(c: THREE.Vector3, r: number, lift: number, minR = 0): THREE.Vector3 {
    const { view } = this.host();
    const up = c.clone().normalize();
    tangents(up, _t1, _t2);
    const a = Math.random() * Math.PI * 2, d = minR + Math.sqrt(Math.random()) * (r - minR);
    const p = c.clone().addScaledVector(_t1, Math.cos(a) * d).addScaledVector(_t2, Math.sin(a) * d).normalize();
    return p.multiplyScalar(PLANET_RADIUS + Math.max(0, view.heightAt(p)) * HEIGHT_SCALE + lift);
  }

  onGround(p: THREE.Vector3, lift = 0): THREE.Vector3 {
    const { view } = this.host();
    const d = p.clone().normalize();
    return d.multiplyScalar(PLANET_RADIUS + Math.max(0, view.heightAt(d)) * HEIGHT_SCALE + lift);
  }

  /** Her staff's crystal this frame (from the drawn pose), else over her head. */
  staffOf(unit: number): THREE.Vector3 | null {
    const { entities } = this.host();
    const p = this.unitPos(unit);
    if (!p) return null;
    let best: THREE.Vector3 | null = null, bd = entities.cell * 1.5;
    for (const g of entities.castGlows) {
      const d = g.pos.distanceTo(p);
      if (d < bd) { bd = d; best = g.pos; }
    }
    return best ? best.clone() : p.addScaledVector(p.clone().normalize(), entities.cell * 0.9);
  }

  /** A short crackle of lightning out from `p` (a static ribbon). */
  arc(p: THREE.Vector3, reach: number, color: THREE.Color, life: number, width: number): void {
    const pts: THREE.Vector3[] = [p.clone()];
    const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    const side = new THREE.Vector3().crossVectors(dir, p).normalize();
    const n = 5;
    for (let k = 1; k <= n; k++) {
      pts.push(p.clone().addScaledVector(dir, (reach * k) / n).addScaledVector(side, (Math.random() - 0.5) * reach * 0.35)
        .addScaledVector(_tmp.crossVectors(dir, side), (Math.random() - 0.5) * reach * 0.35));
    }
    this.fx.ribbons.bolt(pts, { kind: RIBBON_BOLT, color, width, trail: 1, add: 1, bright: 1.5 }, life);
  }

  // --- events

  onEvent(ev: SimEvent): void {
    const { match, entities } = this.host();
    const cell = entities.cell;
    const fx = this.fx;
    switch (ev.type) {
      case 'castStart':
        this.winding.set(ev.unit, { spell: ev.spell, t0: fx.time });
        break;
      case 'spellRelease': {
        this.winding.delete(ev.unit);
        const color = SPELL_COLORS[ev.spell] ?? WHITE;
        const staff = this.staffOf(ev.unit);
        if (!staff) break;
        const up = staff.clone().normalize();
        // Release: a flash at the staff, a ring at her feet, sparks.
        fx.flash(staff, cell * 0.9, color, 0.3, 3, RAMP.FLAT);
        fx.sparks(staff, up, fx.n(18, 6), cell * 1.6, color, RAMP.FLAT, cell * 0.04, 0.5);
        const feet = this.unitPos(ev.unit);
        if (feet) fx.shockwave(feet, cell * 1.4, color, 0.45, 0.5);
        const to = this.nodePos(ev.node, cell * 0.3);
        if (ev.spell !== SPELL_BOLT && staff.distanceTo(to) > cell * 1.5) {
          const trail = fx.ribbons.create({ kind: RIBBON_SPIRIT, color, width: cell * 0.12, tailWidth: 0.2, trail: 0.3, bright: 2 });
          this.streaks.push({ from: staff, to, age: 0, trail, color });
        }
        if (ev.spell === SPELL_SKY) {
          this.dark = SKY_DELAY_TICKS / 10 + 0.25;
          this.storms.push({ pos: this.nodePos(ev.node, 0), age: 0, life: SKY_DELAY_TICKS / 10 + 1.5 });
        }
        if (ev.spell === SPELL_WARD) this.addDome(ev.node);
        if (ev.spell === SPELL_LEVEL) {
          const c = this.nodePos(ev.node, 0);
          fx.shockwave(c, LEVEL_RADIUS * cell * 1.2, SPELL_COLORS[SPELL_LEVEL]!, 0.7, 0.8);
          fx.mark(c, G_DUSTRING, LEVEL_RADIUS * cell * 0.5, LEVEL_RADIUS * cell * 1.25, 2.5);
        }
        if (ev.spell === SPELL_SHAKE) {
          this.quake = SHAKE_TICKS / 10;
          this.quakeAmp = this.distanceShake(to);
          const c = this.nodePos(ev.node, 0);
          this.quakes.push({ pos: c, age: 0, life: SHAKE_TICKS / 10 + 1 });
          // Cracks spreading from the centre, glowing hot, cooling over a few seconds.
          const n = Math.round(10 * this.density) + 4;
          for (let k = 0; k < n; k++) {
            const p = this.around(c, SHAKE_RADIUS * cell, 0.02);
            const d = p.distanceTo(c) / (SHAKE_RADIUS * cell);
            fx.mark(p, G_CRACKS, cell * 0.5, cell * (1.6 + Math.random() * 1.6), 9, CRACK_HOT, 1, 5, 1, d * 0.8);
          }
          fx.mark(c, G_CRACKS, cell, cell * 3.2, 10, CRACK_HOT, 1, 6);
        }
        break;
      }
      case 'skyStrike': {
        const p = this.nodePos(ev.node, 0.02);
        const up = p.clone().normalize();
        this.lightning(p, cell, 3);
        fx.flash(p.clone().addScaledVector(up, cell * 0.6), cell * 1.1, WHITE, 0.25, 2);
        fx.flash(p.clone().addScaledVector(up, cell * 2.5), cell * 3, BOLT_BLUE, 0.14, 0);
        fx.sparks(p, up, fx.n(60, 14), cell * 3.5, WHITE, RAMP.FLASH, cell * 0.06, 0.6);
        fx.sparks(p, up, fx.n(30, 8), cell * 2, undefined, RAMP.EMBER, cell * 0.05, 1.4);
        fx.debris(p, up, fx.n(14, 4), cell * 2.4, cell * 0.09, 1.3);
        fx.dust(p, up, fx.n(18, 6), cell * 0.5, cell * 2.2, 2);
        fx.shockwave(this.nodePos(ev.node, 0), cell * 4, BOLT_BLUE, 0.6, 1.6);
        fx.scorch(this.nodePos(ev.node, 0), cell * 1.5, 14, 1, 8);
        this.burns.push({ pos: this.nodePos(ev.node, 0), age: 0, life: SKY_BURN_TICKS / 10 });
        this.dark = 0;
        this.flash(p, 0.45);
        this.quake = Math.max(this.quake, 0.35);
        this.quakeAmp = Math.max(this.quakeAmp * (this.quake > 0.35 ? 1 : 0), this.distanceShake(p) * 0.8);
        break;
      }
      case 'hit': {
        // A blow on a warded unit: the dome ripples where it landed.
        const e = match.entities.byId.get(ev.unit);
        if (!e || e.kind !== KIND_KIN || (e as Kin).ward <= 0) break;
        const p = this.unitPos(ev.unit, cell * 0.4);
        if (!p) break;
        let best: Dome | null = null, bd = Infinity;
        for (const d of this.domes) { const dd = d.pos.distanceTo(p); if (dd < bd) { bd = dd; best = d; } }
        if (best && bd < cell * (WARD_RADIUS + 3)) {
          const local = p.clone().sub(best.pos).applyQuaternion(best.mesh.quaternion.clone().invert());
          local.y = Math.max(0.15, local.y / (best.mesh.scale.y / best.mesh.scale.x));
          best.ripples.push({ dir: local.normalize(), t: fx.time });
          if (best.ripples.length > 4) best.ripples.shift();
        }
        fx.sparks(p, p.clone().normalize(), fx.n(8, 3), cell * 1.2, SPELL_COLORS[SPELL_WARD], RAMP.SPIRIT, cell * 0.035, 0.4);
        break;
      }
      case 'sinking': {
        const p = this.unitPos(ev.unit, cell * 0.05);
        if (!p) break;
        const up = p.clone().normalize();
        this.mudSplash(p, up, cell, 1);
        break;
      }
      case 'whirlThrow': {
        const p = this.unitPos(ev.unit, cell * 0.4);
        if (p) fx.dust(p, p.clone().normalize(), fx.n(8, 3), cell * 0.3, cell * 1.4, 1.2);
        break;
      }
      case 'uproot': {
        const p = this.nodePos(ev.node, cell * 0.3);
        const up = p.clone().normalize();
        fx.debris(p, up, fx.n(12, 4), cell * 2, cell * 0.07, 1.2, TILE.LEAF, LEAF);
        fx.dust(p, up, fx.n(6, 2), cell * 0.3, cell, 1.4);
        break;
      }
      case 'knockdown': {
        const p = this.unitPos(ev.unit);
        if (p) fx.dust(p, p.clone().normalize(), fx.n(4, 2), cell * 0.25, cell * 0.8, 1.1);
        break;
      }
      case 'lavaFlow': {
        const p = this.nodePos(ev.node, cell * 0.1);
        const up = p.clone().normalize();
        fx.sparks(p, up, fx.n(10, 3), cell * 1.2, undefined, RAMP.LAVA, cell * 0.05, 1);
        fx.smoke(p, up, fx.n(3, 1), cell * 0.4, 3, true, 1);
        break;
      }
      case 'panic': {
        const p = this.unitPos(ev.unit, cell * 0.9);
        if (p) fx.sparks(p, p.clone().normalize(), 3, cell * 0.5, SWARM_GLINT, RAMP.FLAT, cell * 0.025, 0.4);
        break;
      }
    }
  }

  private mudSplash(p: THREE.Vector3, up: THREE.Vector3, cell: number, big: number): void {
    const fx = this.fx;
    fx.debris(p, up, fx.n(10 * big, 3), cell * 1.6, cell * 0.06, 0.9, TILE.DUST, MUD);
    for (let k = 0; k < fx.n(8 * big, 3); k++) {
      const q = p.clone().add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 0.6));
      fx.emitAlpha({ pos: q, vel: up.clone().multiplyScalar(cell * 0.2), life: 0.6 + Math.random() * 0.6, size: cell * 0.06, size1: cell * 0.12, color: MUD, ramp: RAMP.FLAT, tile: TILE.BUBBLE, add: 0.1, drag: 3 });
    }
    fx.mark(this.onGround(p), G_SHOCK, cell * 0.2, cell * 1.2, 0.8, MUD, 0, 1, 0.8);
  }

  distanceShake(at: THREE.Vector3): number {
    const cam = this.host().camera;
    if (!cam) return 1;
    const d = cam.position.distanceTo(at);
    return THREE.MathUtils.clamp(14 / Math.max(4, d), 0.15, 1.1);
  }

  /** A light pulse for spellFx.ts to show (it owns the flash light). */
  pendingFlash: { dir: THREE.Vector3; strength: number } | null = null;

  flash(at: THREE.Vector3, strength: number): void {
    this.pendingFlash = { dir: at.clone().normalize(), strength };
  }

  /** A branching bolt from the storm down to `p`, `forks` branches deep. */
  private lightning(p: THREE.Vector3, cell: number, forks: number): void {
    const up = p.clone().normalize();
    tangents(up, _t1, _t2);
    const fx = this.fx;
    const seg = (from: THREE.Vector3, to: THREE.Vector3, n: number, jag: number, depth: number, width: number) => {
      const pts = [from.clone()];
      for (let k = 1; k <= n; k++) {
        const q = from.clone().lerp(to, k / n);
        if (k < n) q.addScaledVector(_t1, (Math.random() - 0.5) * jag).addScaledVector(_t2, (Math.random() - 0.5) * jag);
        pts.push(q);
        if (depth > 0 && k < n - 1 && Math.random() < 0.3) {
          const b = q.clone().addScaledVector(up, -cell * (1.5 + Math.random() * 2.5))
            .addScaledVector(_t1, (Math.random() - 0.5) * cell * 5).addScaledVector(_t2, (Math.random() - 0.5) * cell * 5);
          seg(q, b, 5, jag * 0.6, depth - 1, width * 0.55);
        }
      }
      fx.ribbons.bolt(pts, { kind: RIBBON_BOLT, color: BOLT_BLUE, width, trail: 1, add: 1, bright: 1.1 }, 0.5 + depth * 0.06);
      for (let k = 1; k < pts.length; k += 2) fx.emitGlow({ pos: pts[k]!, life: 0.3, size: width * 2.6, color: BOLT_BLUE, bright: 0.55, ramp: RAMP.SPIRIT, tile: TILE.GLOW, minPx: 3 });
    };
    const top = p.clone().addScaledVector(up, cell * 16).addScaledVector(_t1, cell * 2.5);
    seg(top, p, 16, cell * 1.4, forks, cell * 0.2);
  }

  addDome(node: number): void {
    const { entities } = this.host();
    const pos = this.nodePos(node, 0);
    const mesh = new THREE.Mesh(DOME_GEO, this.domeMat.clone());
    const m = mesh.material as THREE.ShaderMaterial;
    m.uniforms.uFxTime = fxClock.uFxTime;
    m.uniforms.uRip = { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 1, 0, -10)) };
    // Stage 12: the stronger Ward (a tenth of the damage) shines brighter.
    m.uniforms.uColor = { value: new THREE.Color(0.22, 0.95, 0.75) };
    const r = (WARD_RADIUS + 0.4) * entities.cell;
    mesh.position.copy(pos);
    mesh.quaternion.setFromUnitVectors(_Y, pos.clone().normalize());
    mesh.scale.set(r, r * 0.75, r);
    mesh.renderOrder = 15;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.domes.push({ mesh, pos, age: 0, life: WARD_TICKS / 10, ripples: [] });
    this.fx.shockwave(pos, r * 1.2, SPELL_COLORS[SPELL_WARD]!, 0.7, 0.8);
  }

  // --- each frame

  update(dt: number, alpha: number): void {
    const t0 = performance.now();
    const { match, entities } = this.host();
    const cell = entities.cell;
    const fx = this.fx;
    const now = match.tick + alpha;
    const paused = dt <= 0;

    this.windUps(match, cell, dt, alpha);

    // Streaks from the staff to the target.
    this.streaks = this.streaks.filter((s) => {
      if (!paused) s.age += dt;
      const t = Math.min(1, s.age / 0.28);
      const p = s.from.clone().lerp(s.to, t);
      p.addScaledVector(p.clone().normalize(), Math.sin(Math.PI * t) * cell * 1.2);
      s.trail.push(p);
      fx.hold(p, s.color, cell * 0.35, dt, 2, 4);
      fx.light(p, s.color, 1.5, cell * 3);
      if (t >= 1) {
        s.trail.release();
        fx.flash(s.to, cell * 1.2, s.color, 0.3, 2, RAMP.FLAT);
        return false;
      }
      return true;
    });

    // Storms gathering over a Sky Spear's target.
    this.storms = this.storms.filter((s) => {
      if (!paused) s.age += dt;
      if (s.age >= s.life) return false;
      const up = s.pos.clone().normalize();
      const sky = s.pos.clone().addScaledVector(up, cell * 15);
      const grow = Math.min(1, s.age * 2);
      for (let k = fx.count('storm', 40 * grow, dt); k > 0; k--) {
        tangents(up, _t1, _t2);
        const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * cell * 6;
        const q = sky.clone().addScaledVector(_t1, Math.cos(a) * d).addScaledVector(_t2, Math.sin(a) * d).addScaledVector(up, (Math.random() - 0.5) * cell * 1.5);
        const v = new THREE.Vector3().addScaledVector(_t1, -Math.sin(a)).addScaledVector(_t2, Math.cos(a)).multiplyScalar(cell * 1.2);
        fx.emitAlpha({ pos: q, vel: v, life: 2.2 + Math.random(), size: cell * 1.6, size1: cell * 2.6, color: STORM, ramp: RAMP.SMOKE_PALE, tile: Math.random() < 0.5 ? TILE.SMOKE : TILE.SMOKE2, rot: Math.random() * 6, spin: 0.3, drag: 0.6 });
      }
      // Flickers inside the cloud.
      if (!paused && Math.random() < dt * 6 * grow) {
        const q = sky.clone().add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 6));
        fx.flash(q, cell * 3, BOLT_BLUE, 0.15, 0);
      }
      // A marker on the ground: where it will land.
      fx.groundGlow(s.pos, cell * 1.6, BOLT_BLUE, 0.4 * grow * (0.7 + 0.3 * Math.sin(fx.time * 20)));
      return true;
    });

    // Burning scorches (Sky Spear's aftermath).
    this.burns = this.burns.filter((b) => {
      if (!paused) b.age += dt;
      if (b.age >= b.life + 3) return false;
      const strength = b.age < b.life ? Math.min(1, 1.3 - b.age / b.life) : 0;
      const up = b.pos.clone().normalize();
      for (let k = fx.count('burn', 26 * strength, dt); k > 0; k--) fx.flames(this.around(b.pos, cell * 1.1, cell * 0.05), up, 1, cell * 0.22, 0.6);
      for (let k = fx.count('burnS', 3 + 4 * strength, dt); k > 0; k--) fx.smoke(this.around(b.pos, cell * 0.9, cell * 0.4), up, 1, cell * 0.35, 3.2, true, 1.2);
      for (let k = fx.count('burnE', 6 * strength, dt); k > 0; k--) fx.embers(this.around(b.pos, cell, cell * 0.2), up, 1, cell * 0.8);
      if (strength > 0) {
        fx.light(b.pos.clone().addScaledVector(up, cell * 0.6), EMBER, 1.6 * strength, cell * 4);
        if (!paused && Math.random() < dt * 4) fx.heat(b.pos.clone().addScaledVector(up, cell * 0.8), cell * 0.9, 0.5 * strength, 0.8, cell * 0.8);
      }
      return true;
    });

    // Domes: rise out of the ground, shimmer, ripple, fade.
    this.domes = this.domes.filter((d) => {
      if (!paused) d.age += dt;
      const mat = d.mesh.material as THREE.ShaderMaterial;
      const fade = Math.max(0, Math.min(1, d.age * 2.5, (d.life - d.age) * 1.2));
      mat.uniforms.uFade!.value = fade * (0.85 + 0.15 * Math.sin(fx.time * 5));
      const rip = mat.uniforms.uRip!.value as THREE.Vector4[];
      for (let k = 0; k < 4; k++) {
        const r = d.ripples[k];
        if (r) rip[k]!.set(r.dir.x, r.dir.y, r.dir.z, r.t);
        else rip[k]!.set(0, 1, 0, -10);
      }
      d.mesh.visible = fade > 0;
      const r = (WARD_RADIUS + 0.4) * cell;
      const rise = Math.min(1, d.age * 2.2);
      d.mesh.scale.set(r * (0.9 + 0.1 * rise), r * 0.75 * Math.max(0.05, rise * rise), r * (0.9 + 0.1 * rise));
      fx.ground.add(d.pos, r * 1.02, G_RUNES, fade, SPELL_COLORS[SPELL_WARD], 1);
      fx.light(d.pos.clone().addScaledVector(d.pos.clone().normalize(), r * 0.4), SPELL_COLORS[SPELL_WARD]!, 0.8 * fade, r * 1.6);
      const up = d.pos.clone().normalize();
      for (let k = fx.count('ward', 14 * fade, dt); k > 0; k--) {
        const q = this.around(d.pos, r * 0.9, cell * 0.05);
        fx.emitGlow({ pos: q, vel: up.clone().multiplyScalar(cell * 0.5), life: 1.5, size: cell * 0.05, size1: 0, color: SPELL_COLORS[SPELL_WARD], ramp: RAMP.SPIRIT, tile: TILE.STAR, spin: 2, turb: cell * 0.1, minPx: 1.2 });
      }
      if (d.age < d.life) return true;
      this.group.remove(d.mesh);
      mat.dispose();
      return false;
    });

    // Quakes: rings of dust racing outward, rocks from the sky.
    this.quakes = this.quakes.filter((q) => {
      if (!paused) q.age += dt;
      if (q.age >= q.life) return false;
      const live = q.age < SHAKE_TICKS / 10;
      const up = q.pos.clone().normalize();
      const R = SHAKE_RADIUS * cell;
      // A ring every half second, rolling out.
      if (live && !paused && Math.floor(q.age * 2) !== Math.floor((q.age - dt) * 2)) {
        fx.shockwave(q.pos, R * 1.2, SPELL_COLORS[SPELL_SHAKE]!, 0.9, 0.9);
        fx.mark(q.pos, G_DUSTRING, R * 0.3, R * 1.3, 1.4);
      }
      // Dust walls: a ring of dust thrown up at the wave front.
      const front = ((q.age * 2) % 1) * R * 1.2;
      for (let k = fx.count('qwall', live ? 45 : 0, dt); k > 0; k--) {
        const p = this.around(q.pos, front + cell * 0.6, cell * 0.05, Math.max(0, front - cell * 0.6));
        const out = p.clone().sub(q.pos);
        out.addScaledVector(up, -out.dot(up)).normalize();
        fx.dust(p, up.clone().addScaledVector(out, 0.8).normalize(), 1, cell * 0.35, cell * 0.7, 1.3, 0.5);
      }
      // Rocks falling from above, thumping down in dust.
      for (let k = fx.count('qrock', live ? 14 : 0, dt); k > 0; k--) {
        const g = this.around(q.pos, R, 0);
        const fall = cell * (4 + Math.random() * 3);
        const life = Math.sqrt((2 * fall) / (cell * 9)) * 1.05;
        fx.emitAlpha({ pos: g.clone().addScaledVector(up, fall), vel: up.clone().multiplyScalar(-cell * 0.5), life, size: cell * (0.08 + Math.random() * 0.1), ramp: RAMP.HOLD, tile: TILE.ROCK, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 8, drag: 0.05, grav: cell * 9, ground: this.onGround(g).length() - cell * 0.05 });
        fx.dust(g, up, 2, cell * 0.3, cell * 0.8, 1.4, 1);
      }
      return true;
    });

    // The spells under way.
    this.fireLight = 0;
    const whirls = new Set<number>();
    for (const ef of match.effects) {
      const centre = this.nodePos(ef.node, 0);
      const up = centre.clone().normalize();
      switch (ef.spell) {
        case SPELL_SWARM: this.swarm(ef.node, centre, dt, cell, match); break;
        case SPELL_LEVEL: {
          const R = LEVEL_RADIUS * cell;
          // The ground being planed: a warm glow over the area and a rolling bank of dust at its rim.
          fx.ground.add(centre, R * 1.1, G_GLOW, 0.45, SPELL_COLORS[SPELL_LEVEL]);
          fx.ground.add(centre, R * 1.15, G_DUSTRING, 1.8, undefined, 0, undefined, fx.time * 0.3);
          for (let k = fx.count(`lv${ef.node}`, 110, dt); k > 0; k--) {
            const p = this.around(centre, R, cell * 0.05, R * 0.6);
            const out = p.clone().sub(centre);
            out.addScaledVector(up, -out.dot(up)).normalize();
            fx.dust(p, up.clone().multiplyScalar(0.4).add(out).normalize(), 1, cell * 0.5, cell * 0.7, 1.6, 0.5);
            if (Math.random() < 0.35) fx.debris(p, up, 1, cell * 1.4, cell * 0.06, 1);
          }
          break;
        }
        case SPELL_WHIRL: whirls.add(ef.node); this.whirl(ef, alpha, dt, cell); break;
        case SPELL_SHAKE: {
          for (let k = fx.count(`sh${ef.node}`, 30, dt); k > 0; k--) {
            const p = this.around(centre, SHAKE_RADIUS * cell, 0.05);
            fx.dust(p, up, 1, cell * 0.4, cell * 1.4, 1.8);
          }
          break;
        }
        case SPELL_MOUNTAIN: this.mountain(ef.node, ef.timer, centre, dt, cell); break;
        case SPELL_MIRE: break; // the mud is drawn from the ground it leaves (below)
      }
    }
    // Funnels whose whirlwind has gone.
    for (const [node, f] of this.funnels) {
      if (whirls.has(node)) continue;
      const m = f.outer.material as THREE.ShaderMaterial;
      const fade = (m.uniforms.uFade!.value as number) - dt * 1.5;
      if (fade <= 0) {
        this.group.remove(f.group);
        this.funnels.delete(node);
      } else {
        m.uniforms.uFade!.value = fade;
        (f.inner.material as THREE.ShaderMaterial).uniforms.uFade!.value = fade;
      }
    }

    // The ground spells left: mire, lava, rock (one mark a point).
    this.groundMarks(match, cell, now, dt);

    if (this.quake > 0) this.quake -= dt;
    if (this.dark > 0) this.dark -= dt;
    fx.addCost(performance.now() - t0);
    void this.dust;
  }

  /** Spiritcallers winding up a spell: staff glow, gathering particles, a rune ring at her feet. */
  private windUps(match: MatchState, cell: number, dt: number, alpha: number): void {
    const fx = this.fx;
    for (const e of match.entities.list) {
      if (e.kind !== KIND_KIN || e.role !== ROLE_CALLER || e.dead || e.spell <= 0 || e.castTimer < 0) continue;
      if (e.castTimer >= CAST_RELEASE_TICK) continue;
      const t = Math.min(1, (e.castTimer + alpha) / CAST_RELEASE_TICK);
      const color = SPELL_COLORS[e.spell] ?? WHITE;
      const staff = this.staffOf(e.id);
      const feet = this.unitPos(e.id);
      if (!staff || !feet) continue;
      const up = staff.clone().normalize();
      fx.hold(staff, color, cell * (0.2 + 0.35 * t), dt, 1.5 + 1.5 * t, 3);
      fx.hold(staff, WHITE, cell * 0.08 * (0.5 + t), dt, 2, 2, TILE.STAR);
      fx.light(staff, color, 0.6 + 2 * t, cell * (2 + 2 * t));
      fx.ground.add(feet, cell * (0.7 + 0.5 * t), G_RUNES, Math.min(1, t * 2), color, 1);
      // Motes gathering into the staff from round her, spiralling in.
      for (let k = fx.count(`wind${e.id}`, 70 + 90 * t, dt); k > 0; k--) {
        const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8 - 0.2, Math.random() - 0.5).normalize();
        const r = cell * (0.9 + Math.random() * 0.8);
        const from = staff.clone().addScaledVector(dir, r).addScaledVector(up, r * 0.2);
        const life = 0.3 + Math.random() * 0.2;
        const v = staff.clone().sub(from).divideScalar(life);
        fx.emitGlow({ pos: from, vel: v, life, size: cell * 0.035, size1: cell * 0.07, color, bright: 2, ramp: RAMP.FLAT, tile: TILE.SPARK, stretch: 0.25, drag: 0.02, minPx: 1.2 });
      }
    }
  }

  get shake(): number {
    return this.quake > 0 ? this.quakeAmp * (0.6 + 0.4 * Math.sin(this.quake * 40)) : 0;
  }

  get dim(): number {
    return this.dark > 0 ? Math.min(1, this.dark * 4) * 0.6 : 0;
  }

  get lavaGlow(): number {
    return this.fireLight;
  }

  private swarm(node: number, centre: THREE.Vector3, dt: number, cell: number, match: MatchState): void {
    const fx = this.fx;
    const up = centre.clone().normalize();
    tangents(up, _t1, _t2);
    const R = SWARM_RADIUS * cell;
    const time = fx.time;
    // The cloud's shadow on the ground.
    fx.ground.add(centre, R * 1.1, G_WET, 1.6, undefined, 0, undefined, 3);
    // The living cloud: dark specks and glints circling at many radii and heights, breathing.
    const breathe = 1 + 0.15 * Math.sin(time * 1.7);
    for (let k = fx.count(`sw${node}`, 2600, dt); k > 0; k--) {
      const a = Math.random() * Math.PI * 2;
      // Thickest in the middle, thinning out to the edge.
      const r = Math.pow(Math.random(), 1.4) * R * 0.9 * breathe;
      const h = (0.5 + Math.random() * 1.3 * (1 - 0.5 * r / R)) * cell + Math.sin(a * 3 + time * 4) * 0.3 * cell;
      const p = centre.clone().addScaledVector(_t1, Math.cos(a) * r).addScaledVector(_t2, Math.sin(a) * r).addScaledVector(up, h);
      const v = new THREE.Vector3().addScaledVector(_t1, -Math.sin(a)).addScaledVector(_t2, Math.cos(a)).multiplyScalar(cell * (1.5 + Math.random() * 2.5) * (Math.random() < 0.2 ? -1 : 1));
      v.addScaledVector(up, (Math.random() - 0.5) * cell);
      if (Math.random() < 0.8) {
        fx.emitAlpha({ pos: p, vel: v, life: 0.35 + Math.random() * 0.3, size: cell * 0.055, color: SWARM_DARK, ramp: RAMP.HOLD, tile: TILE.SPARK, stretch: 0.12, drag: 0.5, turb: cell * 0.6, minPx: 2.5 });
      } else {
        fx.emitGlow({ pos: p, vel: v, life: 0.35 + Math.random() * 0.3, size: cell * 0.035, color: SWARM_GLINT, bright: 1.1, ramp: RAMP.FLAT, tile: TILE.SPARK, stretch: 0.12, drag: 0.5, turb: cell * 0.6, minPx: 1.5 });
      }
    }
    // A haze of the far-off specks.
    // (Dark and dense in the middle, so the cloud reads as one living mass.)
    for (let k = fx.count(`swh${node}`, 34, dt); k > 0; k--) {
      const p = this.around(centre, R * 0.6, cell * (0.6 + Math.random()));
      fx.emitAlpha({ pos: p, life: 1.4, size: cell * 0.9, size1: cell * 1.4, color: new THREE.Color(0.55, 0.5, 0.3), ramp: RAMP.SMOKE, tile: TILE.DUST, rot: Math.random() * 6, spin: 0.5, drag: 1 });
    }
    fx.light(centre.clone().addScaledVector(up, cell), SWARM_GLINT, 0.5, R * 1.5);
    // Chasers round each panicking unit near the cloud.
    const reach = (SWARM_RADIUS + 4) * cell;
    for (const e of match.entities.list) {
      if (e.kind !== KIND_KIN || e.dead || e.panic <= 0) continue;
      const p = this.unitPos(e.id, cell * 0.7);
      if (!p || p.distanceTo(centre) > reach) continue;
      for (let k = fx.count(`ch${e.id}`, 90, dt); k > 0; k--) {
        const q = p.clone().add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 0.9));
        const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 2.5);
        if (Math.random() < 0.6) fx.emitAlpha({ pos: q, vel: v, life: 0.35, size: cell * 0.028, color: SWARM_DARK, ramp: RAMP.HOLD, tile: TILE.SPARK, drag: 1, turb: cell * 0.5, minPx: 1 });
        else fx.emitGlow({ pos: q, vel: v, life: 0.35, size: cell * 0.028, color: SWARM_GLINT, bright: 1.6, ramp: RAMP.FLAT, tile: TILE.SPARK, drag: 1, turb: cell * 0.5, minPx: 1 });
      }
    }
  }

  private whirl(ef: { node: number; nodes: number[]; timer: number }, alpha: number, dt: number, cell: number): void {
    if (ef.nodes.length === 0) return;
    const fx = this.fx;
    const s = (ef.timer + alpha) / WHIRL_STEP_TICKS;
    const k0 = Math.min(ef.nodes.length - 1, Math.floor(s));
    const k1 = Math.min(ef.nodes.length - 1, k0 + 1);
    const c = this.nodePos(ef.nodes[k0]!, 0).lerp(this.nodePos(ef.nodes[k1]!, 0), s - Math.floor(s));
    const up = c.clone().normalize();
    tangents(up, _t1, _t2);
    const H = cell * 7;
    // The funnel mesh (two layers turning at different speeds).
    let f = this.funnels.get(ef.node);
    if (!f) {
      const group = new THREE.Group();
      const mk = (layer: number, spin: number) => {
        const m = this.funnelMat.clone();
        m.uniforms.uFxTime = fxClock.uFxTime;
        m.uniforms.uNoise!.value = (fx.ground.mesh.material as THREE.ShaderMaterial).uniforms.uNoise!.value;
        m.uniforms.uSpin!.value = spin;
        m.uniforms.uLayer!.value = layer;
        const mesh = new THREE.Mesh(FUNNEL_GEO, m);
        mesh.frustumCulled = false;
        mesh.renderOrder = 5.5;
        group.add(mesh);
        return mesh;
      };
      const inner = mk(0, 0.9), outer = mk(1, 0.55);
      this.group.add(group);
      f = { group, inner, outer, seen: 0 };
      this.funnels.set(ef.node, f);
    }
    f.group.position.copy(c);
    f.group.quaternion.setFromUnitVectors(_Y, up);
    f.inner.scale.set(cell * 1.6, H, cell * 1.6);
    f.outer.scale.set(cell * 2.5, H * 1.05, cell * 2.5);
    const day = THREE.MathUtils.smoothstep(up.dot(lighting.uSunDir.value), -0.18, 0.25);
    const light = new THREE.Color(1, 1, 1).multiplyScalar(0.25 + 0.75 * day);
    for (const m of [f.inner, f.outer]) {
      const u = (m.material as THREE.ShaderMaterial).uniforms;
      u.uLight!.value.copy(light);
      u.uFade!.value = Math.min(1, (u.uFade!.value as number) + dt * 3);
    }
    // Debris and leaves flung round it.
    for (let k = fx.count('whd', 40, dt); k > 0; k--) {
      const h = Math.random();
      const r = cell * (0.4 + h * 2.2);
      const a = Math.random() * Math.PI * 2;
      const p = c.clone().addScaledVector(_t1, Math.cos(a) * r).addScaledVector(_t2, Math.sin(a) * r).addScaledVector(up, h * H * 0.8);
      const v = new THREE.Vector3().addScaledVector(_t1, -Math.sin(a)).addScaledVector(_t2, Math.cos(a)).multiplyScalar(r * 4).addScaledVector(up, cell * 2);
      const leaf = Math.random() < 0.5;
      fx.emitAlpha({ pos: p, vel: v, life: 0.5 + Math.random() * 0.4, size: cell * (leaf ? 0.06 : 0.05), tile: leaf ? TILE.LEAF : TILE.ROCK, ramp: RAMP.HOLD, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 14, drag: 0.6 });
    }
    // Dust climbing the funnel in a spiral, thinning with height.
    for (let k = fx.count('whc', 70, dt); k > 0; k--) {
      const h = Math.pow(Math.random(), 1.6) * 0.75;
      const r = cell * (0.9 + h * 2.1);
      const a = Math.random() * Math.PI * 2;
      const p = c.clone().addScaledVector(_t1, Math.cos(a) * r).addScaledVector(_t2, Math.sin(a) * r).addScaledVector(up, h * H);
      const v = new THREE.Vector3().addScaledVector(_t1, -Math.sin(a)).addScaledVector(_t2, Math.cos(a)).multiplyScalar(r * 2.5).addScaledVector(up, cell * 2.5);
      fx.emitAlpha({ pos: p, vel: v, life: 0.9 + Math.random() * 0.5, size: cell * (0.35 + h * 0.4), size1: cell * (0.6 + h * 0.8), ramp: RAMP.DUST, tile: Math.random() < 0.5 ? TILE.SMOKE : TILE.DUST, rot: Math.random() * 6, spin: 2, drag: 1.2 });
    }
    // Dust round its foot, swirling out.
    for (let k = fx.count('whf', 50, dt); k > 0; k--) {
      const a = Math.random() * Math.PI * 2;
      const r = cell * (0.4 + Math.random() * 0.8);
      const p = c.clone().addScaledVector(_t1, Math.cos(a) * r).addScaledVector(_t2, Math.sin(a) * r).addScaledVector(up, cell * 0.1);
      const v = new THREE.Vector3().addScaledVector(_t1, -Math.sin(a) + Math.cos(a) * 0.5).addScaledVector(_t2, Math.cos(a) + Math.sin(a) * 0.5).multiplyScalar(cell * 3).addScaledVector(up, cell * 0.8);
      fx.emitAlpha({ pos: p, vel: v, life: 1 + Math.random() * 0.6, size: cell * 0.3, size1: cell * 0.8, ramp: RAMP.DUST, tile: TILE.DUST, rot: Math.random() * 6, spin: 1.5, drag: 1.5 });
    }
    fx.ground.add(c, cell * 2.4, G_DUSTRING, 0.9, undefined, 0, undefined, fx.time * 0.3);
  }

  private mountain(node: number, timer: number, centre: THREE.Vector3, dt: number, cell: number): void {
    const fx = this.fx;
    const up = centre.clone().normalize();
    const R = MOUNTAIN_RADIUS * cell;
    if (timer <= MOUNTAIN_RISE_TICKS) {
      // Swelling: dust and rocks round the rising cone, cracks glowing, smoke from the top.
      const t = timer / MOUNTAIN_RISE_TICKS;
      for (let k = fx.count(`mr${node}`, 40, dt); k > 0; k--) {
        const p = this.around(centre, R * 1.3, 0.05);
        fx.dust(p, up, 1, cell * 0.45, cell * 1.2, 2);
        if (Math.random() < 0.4) fx.debris(p, up, 1, cell * 1.4, cell * 0.08, 1.1);
      }
      fx.ground.add(centre, R * 1.3, G_CRACKS, Math.min(1, t * 2), CRACK_HOT, t, undefined, node % 7);
      const top = this.nodePos(node, cell * 0.4);
      for (let k = fx.count(`ms${node}`, 8 + 20 * t, dt); k > 0; k--) fx.smoke(top, up, 1, cell * 0.5, 3.5, true, 1.4, cell * 0.4);
      fx.light(top, LAVA_LIGHT, 2.5 * t, R * 2.5);
      this.fireLight = Math.max(this.fireLight, 0.3 * t);
      return;
    }
    // Erupting.
    const crater = this.nodePos(node, cell * 0.5);
    // The ash plume: big dark billows rising high and spreading.
    for (let k = fx.count(`mash${node}`, 22, dt); k > 0; k--) {
      fx.emitAlpha({
        pos: crater.clone().add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 0.6)),
        vel: up.clone().multiplyScalar(cell * (3 + Math.random() * 2)).add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell)),
        life: 4 + Math.random() * 2, size: cell * 0.6, size1: cell * (2.6 + Math.random() * 1.5), ramp: RAMP.SMOKE, tile: Math.random() < 0.5 ? TILE.SMOKE : TILE.SMOKE2,
        rot: Math.random() * 6, spin: (Math.random() - 0.5) * 0.5, drag: 0.55, grav: -cell * 0.1, turb: cell * 0.4,
      });
    }
    // The plume glows red from beneath.
    for (let k = fx.count(`mglo${node}`, 10, dt); k > 0; k--) {
      fx.emitGlow({ pos: crater, vel: up.clone().multiplyScalar(cell * 2.5), life: 1, size: cell * 1.1, size1: cell * 1.8, color: LAVA_LIGHT, bright: 0.3, ramp: RAMP.FIRE_SOFT, tile: TILE.SMOKE, rot: Math.random() * 6, drag: 1, add: 0.9 });
    }
    // A lava fountain: glowing blobs arcing out and falling.
    for (let k = fx.count(`mlav${node}`, 45, dt); k > 0; k--) {
      tangents(up, _t1, _t2);
      const a = Math.random() * Math.PI * 2, out = cell * (0.5 + Math.random() * 1.6);
      const v = up.clone().multiplyScalar(cell * (3 + Math.random() * 3)).addScaledVector(_t1, Math.cos(a) * out).addScaledVector(_t2, Math.sin(a) * out);
      fx.emitGlow({ pos: crater, vel: v, life: 1.3 + Math.random() * 0.5, size: cell * (0.06 + Math.random() * 0.07), size1: cell * 0.03, bright: 0.55, ramp: RAMP.LAVA, tile: TILE.ROCK, add: 0.7, rot: Math.random() * 6, spin: 6, drag: 0.15, grav: cell * 6, minPx: 1.5, ground: PLANET_RADIUS });
    }
    // Burning bombs: bigger rocks thrown far, trailing fire.
    for (let k = fx.count(`mbomb${node}`, 3, dt); k > 0; k--) {
      tangents(up, _t1, _t2);
      const a = Math.random() * Math.PI * 2, out = cell * (2 + Math.random() * 2);
      const v = up.clone().multiplyScalar(cell * (5 + Math.random() * 2)).addScaledVector(_t1, Math.cos(a) * out).addScaledVector(_t2, Math.sin(a) * out);
      const life = 1.8;
      fx.emitGlow({ pos: crater, vel: v, life, size: cell * 0.16, ramp: RAMP.LAVA, tile: TILE.ROCK, add: 0.5, rot: Math.random() * 6, spin: 5, drag: 0.1, grav: cell * 6, minPx: 2.5 });
      // Its trail: flames shed along the same path (same physics, born a little later).
      for (let j = 1; j <= 6; j++) {
        fx.emitGlow({ pos: crater, vel: v, life: life * (1 - j * 0.08), size: cell * 0.14, size1: cell * 0.03, bright: 0.6, ramp: RAMP.FIRE, tile: TILE.FLAME, frames: 4, fps: 12, add: 0.85, drag: 0.1 + j * 0.06, grav: cell * 6, turb: cell * 0.1 });
      }
    }
    // Embers drifting up.
    for (let k = fx.count(`memb${node}`, 40, dt); k > 0; k--) fx.embers(this.around(centre, R * 1.4, cell * 0.3), up, 1, cell * 1.4, 2.2, cell * 0.035);
    // Volcanic lightning in the plume now and then.
    if (dt > 0 && Math.random() < dt * 0.8) {
      const p = crater.clone().addScaledVector(up, cell * (6 + Math.random() * 4));
      this.arc(p, cell * 3, BOLT_BLUE, 0.25, cell * 0.06);
      fx.flash(p, cell * 2.5, BOLT_BLUE, 0.15, 0);
    }
    fx.light(crater.clone().addScaledVector(up, cell), LAVA_LIGHT, 2.2, cell * (MOUNTAIN_RADIUS + 5));
    fx.groundGlow(centre, cell * (MOUNTAIN_RADIUS + 4), LAVA_LIGHT, 0.25);
    if (dt > 0 && Math.random() < dt * 8) fx.heat(crater.clone().addScaledVector(up, cell * 1.5), cell * 2.5, 0.8, 1.2, cell * 1.5);
    this.fireLight = 1;
  }

  /** Mire, lava and cooled rock: one mark per point of the ground, joined up by world-position noise. */
  private groundMarks(match: MatchState, cell: number, now: number, dt: number): void {
    const { entities, view } = this.host();
    const fx = this.fx;
    const ground = match.terrain;
    const d = new THREE.Vector3(), dir = new THREE.Vector3(), nrm = new THREE.Vector3();
    let lava = 0;
    for (let u = 0; u < ground.length; u++) {
      const g = ground[u]!;
      if (g === 0) continue;
      const p = this.nodePos(u, cell * 0.03, d);
      entities.groundNormal(view, dir.copy(p).normalize(), cell * 0.6, nrm);
      if (g === GROUND_MIRE) {
        fx.ground.add(p, cell * 1.0, G_MIRE, 1, SPELL_COLORS[SPELL_MIRE], 0, nrm);
        const up = dir;
        // Bubbles swelling and popping, steam drifting, now and then a plop.
        if (dt > 0 && Math.random() < dt * 1.6 * this.density) {
          const q = this.around(p, cell * 0.8, cell * 0.04);
          fx.emitAlpha({ pos: q, vel: up.clone().multiplyScalar(cell * 0.05), life: 0.6 + Math.random() * 0.8, size: cell * 0.03, size1: cell * (0.06 + Math.random() * 0.07), color: new THREE.Color(0.32, 0.28, 0.18), ramp: RAMP.FLAT, tile: TILE.BUBBLE, add: 0.1, drag: 3 });
        }
        if (dt > 0 && Math.random() < dt * 0.25 * this.density) {
          fx.emitAlpha({ pos: this.around(p, cell * 0.8, cell * 0.1), vel: up.clone().multiplyScalar(cell * 0.3), life: 2.2, size: cell * 0.2, size1: cell * 0.55, color: new THREE.Color(0.85, 0.85, 0.8), ramp: RAMP.STEAM, tile: TILE.SMOKE, rot: Math.random() * 6, spin: 0.3, drag: 0.8, turb: cell * 0.15 });
        }
        if (dt > 0 && Math.random() < dt * 0.12 * this.density) this.mudSplash(this.around(p, cell * 0.7, 0.02), up, cell, 0.4);
      } else if (g === GROUND_LAVA) {
        fx.ground.add(p, cell * 1.0, G_LAVA, 1, undefined, 1, nrm);
        lava++;
        const up = dir;
        if (dt > 0 && Math.random() < dt * 1.2 * this.density) fx.embers(this.around(p, cell * 0.6, cell * 0.1), up, 1, cell * 0.8, 1.6, cell * 0.03);
        if (dt > 0 && Math.random() < dt * 0.6 * this.density) fx.smoke(this.around(p, cell * 0.6, cell * 0.2), up, 1, cell * 0.3, 2.5, true, 1);
        if (dt > 0 && Math.random() < dt * 0.4) fx.heat(p.clone().addScaledVector(up, cell * 0.4), cell * 0.9, 0.4, 1, cell * 0.6);
        // Light: a few points along the flow offer lights; the pool keeps the best.
        if ((u + Math.floor(now / 3)) % 5 === 0) fx.light(p.clone().addScaledVector(up, cell * 0.5), LAVA_LIGHT, 1.4, cell * 3.2);
      } else if (g === GROUND_ROCK) {
        fx.ground.add(p, cell * 1.0, G_ROCK, 1, undefined, 0.35, nrm);
      }
    }
    if (lava > 0) this.fireLight = Math.max(this.fireLight, 0.6);
    void G_GLOW; void G_LAVA;
  }
}

const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _Y = new THREE.Vector3(0, 1, 0);
