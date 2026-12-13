// Stage 12: the spectacle for the new spells, on the stage 11 effects engine
// (fx/engine.ts) and in the same hand as spellShow.ts, visual only: nothing
// here touches the sim. Driven by sim events and by reading the spells under
// way (match.effects) and the units they mark (Kin.veil, Kin.song, Kin.ward).
//
//   Call of Kin     a warm beam of light falling on the ring, motes drifting
//                   down it, a golden rune ring; the Wanderers it wins lift
//                   their arms (entityView.liftNext)
//   Mist Veil       drifting silver mist rolling out over the ring; veiled units
//                   fade to a shimmer (entityView) with silver motes round them
//   Trance Song     swirling notes of light spiralling over the ring; a slow
//                   golden haze and circling notes over each entranced unit
//   Spirit Ward     the stronger shield: a brighter dome (spellShow.ts), rune
//                   pillars rising round its rim, a shell on every warded unit
//   Sea's Hunger    the ground cracks round the ring and slides in; foam and
//                   spray as it goes under, a churning whirl of foam in the middle
//   Ember Rain      burning stones streaking down from the sky with trails of fire
//                   and smoke; each lands in a burst of fire, rock and embers
//   Night Raptor    raptorView.ts: a huge spirit bird of light and feathers
//   Earthshake      fire fissures glowing for 8 s (flames, embers, heat, light);
//                   steam and foam where the sea floods in
//   spellBurn       a building a spell sets alight flares up (Spirit Bolt: with
//                   spirit sparks in its fire)

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import type { SimEvent } from '../sim/kin';
import { KIND_KIN, KIND_LODGE, type Kin } from '../sim/entities';
import {
  CALL_RADIUS, EMBER_RADIUS, FISSURE_TICKS, HUNGER_RADIUS, HUNGER_TICKS, SPELL_BOLT, SPELL_CALL, SPELL_EMBER, SPELL_HUNGER,
  SPELL_SHAKE, SPELL_TRANCE, SPELL_VEIL, SPELL_WARD, TRANCE_RADIUS, VEIL_RADIUS, WARD_RADIUS,
} from '../sim/spells';
import { fissureNodes, type SpellEffect } from '../sim/spellbook';
import { PLANET_RADIUS, type PlanetView } from './planetMesh';
import type { EntityView } from './entityView';
import { FOG_SEEN } from './fogView';
import { tangents, type FxEngine } from './fx/engine';
import { G_CRACKS, G_GLOW, G_LAVA, G_RUNES, G_WET } from './fx/groundFx';
import { RAMP, TILE } from './fx/textures';
import { RIBBON_FLAME, type Ribbon } from './fx/ribbons';
import { fxClock } from './fx/particles';
import { SPELL_COLORS, type SpellShow } from './spellShow';
import { RaptorView } from './raptorView';

const WARM = new THREE.Color(1.0, 0.82, 0.48);
const WARM_HOT = new THREE.Color(1.0, 0.93, 0.75);
const SILVER = new THREE.Color(0.82, 0.86, 0.92);
const SILVER_GLINT = new THREE.Color(0.85, 0.95, 1.0);
const GOLD = new THREE.Color(1.0, 0.8, 0.32);
const GOLD_PALE = new THREE.Color(1.0, 0.92, 0.6);
const FOAM = new THREE.Color(0.92, 0.96, 1.0);
const SEA = new THREE.Color(0.45, 0.7, 0.8);
const EARTH = new THREE.Color(0.34, 0.25, 0.16);
const EMBER = new THREE.Color(1.0, 0.45, 0.1);
const STONE_CORE = new THREE.Color(1.0, 0.7, 0.3);
const FIRE_LIGHT = new THREE.Color(1.0, 0.42, 0.12);
const CRACK_HOT = new THREE.Color(2.4, 0.9, 0.2);
const STEAM = new THREE.Color(0.9, 0.92, 0.95);
const WARD = SPELL_COLORS[SPELL_WARD]!;
const SPIRIT = new THREE.Color(0.35, 1.0, 0.95);

/** How long before it lands an Ember Rain stone shows (ticks), and how high it starts (cells). */
const STONE_FALL_TICKS = 9;
const STONE_HEIGHT = 14;

interface Beam { mesh: THREE.Mesh; pos: THREE.Vector3; age: number; life: number }
interface Timed { pos: THREE.Vector3; age: number; life: number; seed: number }
interface Flare { lodge: number; pos: THREE.Vector3; age: number; life: number; spirit: boolean }

/** The beam of Call of Kin: an open cone of light, wide at the ground. */
const BEAM_GEO = new THREE.CylinderGeometry(0.55, 1, 1, 40, 1, true).translate(0, 0.5, 0);

export class SpellShow12 {
  readonly group = new THREE.Group();
  readonly raptors: RaptorView;
  /** Camera shake from these effects (spellFx.ts takes the larger). */
  shake = 0;
  private beams: Beam[] = [];
  private mists: Timed[] = [];
  private songs: Timed[] = [];
  private pillars: Timed[] = [];
  private foams: Timed[] = [];
  private flares: Flare[] = [];
  /** Ember Rain: a trail per falling stone (by effect, then stone). */
  private stoneTrails = new Map<SpellEffect, Map<number, Ribbon | null>>();
  private beamMat: THREE.ShaderMaterial;

  constructor(
    private show: SpellShow,
    private host: () => { match: MatchState; view: PlanetView; entities: EntityView },
    private fx: FxEngine,
  ) {
    this.raptors = new RaptorView(show, host, fx);
    this.group.add(this.raptors.group);
    this.beamMat = new THREE.ShaderMaterial({
      uniforms: { ...fxClock, uFade: { value: 1 }, uColor: { value: new THREE.Color(1.0, 0.68, 0.28) } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vN;
        varying vec3 vView;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * normal);
          vView = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uFxTime;
        uniform float uFade;
        uniform vec3 uColor;
        varying vec2 vUv;
        varying vec3 vN;
        varying vec3 vView;
        float h1(float x) { return fract(sin(x * 127.1) * 43758.5453); }
        float n1(float x) { float i = floor(x); float f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(i), h1(i + 1.0), f); }
        void main() {
          // Soft at the silhouette's edge, brightest where we look through the most light.
          float facing = abs(dot(vN, vView));
          float body = pow(facing, 1.5);
          // Shafts of light running down it, slowly turning.
          float a = vUv.x * 40.0;
          float shafts = 0.55 + 0.45 * n1(a + uFxTime * 0.6) * n1(a * 0.37 - uFxTime * 0.3 + 5.0);
          // Brighter toward the ground, fading out high up; a band of light sliding down.
          float h = vUv.y;
          float fall = 0.35 + 0.65 * smoothstep(0.0, 0.25, fract(h * 1.5 + uFxTime * 0.7));
          float v = (1.0 - smoothstep(0.55, 1.0, h)) * (0.5 + 0.5 * (1.0 - h)) * smoothstep(0.0, 0.04, h);
          float glow = body * shafts * v * (0.75 + 0.25 * fall) * uFade;
          vec3 c = mix(uColor, vec3(1.0, 0.95, 0.8), body * 0.2) * glow * 0.26;
          gl_FragColor = vec4(c, 0.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      side: THREE.DoubleSide,
    });
  }

  clear(): void {
    for (const b of this.beams) this.group.remove(b.mesh);
    this.beams = [];
    this.mists = [];
    this.songs = [];
    this.pillars = [];
    this.foams = [];
    this.flares = [];
    for (const m of this.stoneTrails.values()) for (const r of m.values()) r?.release();
    this.stoneTrails.clear();
    this.raptors.clear();
    this.shake = 0;
  }

  private get cell(): number {
    return this.host().entities.cell;
  }

  // --- events

  onEvent(ev: SimEvent): void {
    const { match } = this.host();
    const cell = this.cell;
    const fx = this.fx;
    const show = this.show;
    this.raptors.onEvent(ev);
    switch (ev.type) {
      case 'spellRelease': {
        const c = show.nodePos(ev.node, 0);
        if (ev.spell === SPELL_CALL) this.addBeam(c);
        else if (ev.spell === SPELL_VEIL) {
          this.mists.push({ pos: c, age: 0, life: 4.5, seed: Math.random() });
          fx.shockwave(c, VEIL_RADIUS * cell * 1.4, SILVER, 0.9, 0.4);
        } else if (ev.spell === SPELL_TRANCE) {
          this.songs.push({ pos: c, age: 0, life: 3.2, seed: Math.random() });
          fx.shockwave(c, TRANCE_RADIUS * cell * 1.5, GOLD, 0.8, 0.5);
        } else if (ev.spell === SPELL_WARD) {
          this.pillars.push({ pos: c, age: 0, life: 1.8, seed: Math.random() });
        } else if (ev.spell === SPELL_HUNGER) {
          // The ground splits round the rim before it goes.
          const R = HUNGER_RADIUS * cell;
          const n = Math.round(14 * (fx.n(10, 4) / 10)) + 4;
          for (let k = 0; k < n; k++) {
            const a = (k / n) * Math.PI * 2 + Math.random() * 0.3;
            const p = this.ring(c, R * (0.85 + Math.random() * 0.25), a, 0.02);
            fx.mark(p, G_CRACKS, cell * 0.4, cell * (1.2 + Math.random()), 6, EARTH, 0, 4, 1, k * 0.03);
          }
          fx.mark(c, G_WET, R * 0.3, R * 1.15, HUNGER_TICKS / 10 + 6);
          this.shake = Math.max(this.shake, show.distanceShake(c) * 0.5);
        } else if (ev.spell === SPELL_EMBER) {
          fx.mark(c, G_GLOW, EMBER_RADIUS * cell, EMBER_RADIUS * cell * 1.2, 5.5, FIRE_LIGHT, 1, 5, 0.35);
        } else if (ev.spell === SPELL_SHAKE) {
          // (The quake itself is spellShow.ts; the fissures are drawn from the effect, below.)
        }
        break;
      }
      case 'callOfKin': {
        const c = show.nodePos(ev.node, cell * 0.2);
        const up = c.clone().normalize();
        fx.flash(c, cell * 1.4, WARM_HOT, 0.4, 1, RAMP.FLAT);
        fx.shockwave(show.nodePos(ev.node, 0), CALL_RADIUS * cell * 1.3, WARM, 0.9, 0.6);
        fx.sparks(c, up, fx.n(30, 8), cell * 2, WARM, RAMP.GOLD, cell * 0.04, 1.1);
        break;
      }
      case 'converted': {
        // Won by Call of Kin (a Wanderer, by a Spiritcaller): arms up to the light, and a warm glow.
        if (ev.chant || ev.from !== -1) break;
        const ents = this.host().entities;
        ents.liftNext.add(ev.unit);
        const p = show.unitPos(ev.unit, cell * 0.5);
        if (!p) break;
        const up = p.clone().normalize();
        fx.flash(p, cell * 0.7, WARM, 0.5, 0.6, RAMP.FLAT);
        for (let k = 0; k < fx.n(14, 5); k++) {
          const q = show.around(p, cell * 0.4, 0);
          q.copy(p).add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 0.6));
          fx.emitGlow({ pos: q, vel: up.clone().multiplyScalar(cell * (0.6 + Math.random() * 0.6)), life: 1.2 + Math.random() * 0.5, size: cell * 0.05, size1: 0, color: WARM, ramp: RAMP.GOLD, tile: TILE.STAR, spin: 2, turb: cell * 0.2, minPx: 1.4 });
        }
        break;
      }
      case 'veiled': {
        const p = show.unitPos(ev.unit, cell * 0.4);
        if (!p) break;
        const up = p.clone().normalize();
        for (let k = 0; k < fx.n(10, 4); k++) {
          const q = p.clone().add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 0.7));
          fx.emitAlpha({ pos: q, vel: up.clone().multiplyScalar(cell * 0.15), life: 1.6 + Math.random(), size: cell * 0.25, size1: cell * 0.6, color: SILVER, ramp: RAMP.STEAM, tile: TILE.SMOKE, rot: Math.random() * 6, spin: 0.4, drag: 1.2, turb: cell * 0.2 });
        }
        fx.sparks(p, up, fx.n(10, 4), cell * 0.8, SILVER_GLINT, RAMP.FLAT, cell * 0.025, 0.7);
        break;
      }
      case 'veilEnd': {
        // Revealed: the mist torn off it.
        const p = show.unitPos(ev.unit, cell * 0.4);
        if (!p) break;
        const up = p.clone().normalize();
        fx.flash(p, cell * 0.6, SILVER_GLINT, 0.25, 0, RAMP.FLAT);
        for (let k = 0; k < fx.n(8, 3); k++) {
          const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 1.4).addScaledVector(up, cell * 0.3);
          fx.emitAlpha({ pos: p, vel: v, life: 0.9, size: cell * 0.2, size1: cell * 0.45, color: SILVER, ramp: RAMP.STEAM, tile: TILE.SMOKE, rot: Math.random() * 6, drag: 2.5 });
        }
        break;
      }
      case 'entranced': {
        const p = show.unitPos(ev.unit, cell * 0.5);
        if (!p) break;
        const up = p.clone().normalize();
        fx.flash(p, cell * 0.9, GOLD, 0.4, 1, RAMP.FLAT);
        tangents(up, _t1, _t2);
        for (let k = 0; k < fx.n(20, 8); k++) {
          const a = (k / 20) * Math.PI * 4;
          const q = p.clone().addScaledVector(_t1, Math.cos(a) * cell * 0.35).addScaledVector(_t2, Math.sin(a) * cell * 0.35).addScaledVector(up, (k / 20) * cell * 0.9 - cell * 0.4);
          fx.emitGlow({ pos: q, vel: up.clone().multiplyScalar(cell * 0.5), life: 1, size: cell * 0.06, size1: 0, color: GOLD_PALE, ramp: RAMP.GOLD, tile: k % 4 === 0 ? TILE.RUNE : TILE.STAR, spin: 3, minPx: 1.5 });
        }
        break;
      }
      case 'tranceEnd': {
        const p = show.unitPos(ev.unit, cell * 0.6);
        if (!p) break;
        fx.sparks(p, p.clone().normalize(), fx.n(14, 5), cell * 1.1, GOLD, RAMP.GOLD, cell * 0.03, 0.8);
        break;
      }
      case 'hungerDone': {
        const c = show.nodePos(ev.node, 0.02);
        const up = c.clone().normalize();
        const R = HUNGER_RADIUS * cell;
        // The sea closes over it: spray all round the rim and a white ring.
        for (let k = 0; k < 10; k++) {
          const p = this.ring(c, R * (0.6 + Math.random() * 0.4), Math.random() * Math.PI * 2, 0.03);
          fx.splash(p, up, fx.n(10, 4), cell * 0.4);
        }
        fx.shockwave(c, R * 1.4, FOAM, 0.9, 0.8);
        this.foams.push({ pos: c, age: 0, life: 6, seed: Math.random() });
        this.shake = Math.max(this.shake, show.distanceShake(c) * 0.35);
        break;
      }
      case 'emberStone': {
        const p = show.nodePos(ev.node, cell * 0.15);
        const g = show.nodePos(ev.node, 0);
        const up = p.clone().normalize();
        fx.flash(p, cell * 1.4, EMBER, 0.3, 3.5, RAMP.FLASH);
        fx.flash(p.clone().addScaledVector(up, cell * 0.4), cell * 2.2, FIRE_LIGHT, 0.5, 0, RAMP.FIRE_SOFT);
        fx.sparks(p, up, fx.n(40, 10), cell * 3.2, undefined, RAMP.EMBER, cell * 0.05, 1);
        fx.flames(p, up, fx.n(14, 5), cell * 0.35, 0.7, cell * 0.6, 1.6, 2);
        fx.debris(p, up, fx.n(12, 4), cell * 2.6, cell * 0.08, 1.4);
        fx.dust(g, up, fx.n(12, 4), cell * 0.45, cell * 1.8, 1.8);
        fx.smoke(p, up, fx.n(5, 2), cell * 0.5, 3, true, 1.2, cell * 0.4);
        fx.embers(p, up, fx.n(16, 5), cell * 1.6, 2, cell * 0.035);
        fx.shockwave(g, cell * 2.2, EMBER, 0.5, 1.2);
        fx.scorch(g, cell * 1.0, 12, 1.4, 5);
        fx.heat(p, cell * 1.4, 0.8, 0.8, cell * 0.6);
        show.flash(p, 0.3);
        this.shake = Math.max(this.shake, show.distanceShake(p) * 0.45);
        break;
      }
      case 'fissureFlood': {
        // The sea pouring into the burning crack: a hiss of steam and foam.
        const p = show.nodePos(ev.node, 0.03);
        const up = p.clone().normalize();
        fx.splash(p, up, fx.n(ev.spread ? 18 : 10, 4), cell * (ev.spread ? 0.5 : 0.35));
        for (let k = 0; k < fx.n(10, 4); k++) {
          fx.emitAlpha({ pos: show.around(p, cell * 0.6, cell * 0.1), vel: up.clone().multiplyScalar(cell * (0.8 + Math.random())), life: 2 + Math.random(), size: cell * 0.3, size1: cell * 0.9, color: STEAM, ramp: RAMP.STEAM, tile: TILE.SMOKE, rot: Math.random() * 6, spin: 0.5, drag: 0.8, turb: cell * 0.3 });
        }
        fx.mark(show.nodePos(ev.node, 0), G_WET, cell * 0.5, cell * 1.6, 6);
        break;
      }
      case 'spellBurn': {
        const l = match.entities.byId.get(ev.lodge);
        if (!l || l.kind !== KIND_LODGE) break;
        const ents = this.host().entities;
        const p = ents.worldPos(match, this.host().view, l, 1).clone();
        const up = p.clone().normalize();
        const lift = p.clone().addScaledVector(up, cell * 0.5);
        const spirit = ev.spell === SPELL_BOLT;
        fx.flash(lift, cell * 1.3, spirit ? SPIRIT : EMBER, 0.35, 2.5, RAMP.FLAT);
        fx.flames(lift, up, fx.n(16, 6), cell * 0.32, 0.8, cell * 0.5, 1.5, 2);
        fx.sparks(lift, up, fx.n(20, 6), cell * 1.8, spirit ? SPIRIT : undefined, spirit ? RAMP.SPIRIT : RAMP.EMBER, cell * 0.04, 0.8);
        this.flares.push({ lodge: ev.lodge, pos: p, age: 0, life: spirit ? 3 : 2, spirit });
        break;
      }
    }
  }

  // --- each frame

  update(dt: number, alpha: number): void {
    const { match } = this.host();
    const cell = this.cell;
    const fx = this.fx;
    const show = this.show;
    const paused = dt <= 0;
    this.shake = Math.max(0, this.shake - dt * 1.6);

    // Call of Kin: the beam fades in, holds and fades; motes drift down it.
    this.beams = this.beams.filter((b) => {
      if (!paused) b.age += dt;
      const fade = Math.max(0, Math.min(1, b.age * 4, (b.life - b.age) * 1.4));
      const mat = b.mesh.material as THREE.ShaderMaterial;
      mat.uniforms.uFade!.value = fade;
      const R = CALL_RADIUS * cell;
      const up = b.pos.clone().normalize();
      fx.ground.add(b.pos, R * 1.15, G_GLOW, 0.25 * fade, WARM);
      fx.ground.add(b.pos, R * 1.05, G_RUNES, fade, GOLD, 1);
      fx.light(b.pos.clone().addScaledVector(up, cell * 1.5), WARM, 0.5 * fade, R * 2);
      for (let k = fx.count('beam', 70 * fade, dt); k > 0; k--) {
        const q = show.around(b.pos, R * 0.9, cell * (1 + Math.random() * 9));
        fx.emitGlow({ pos: q, vel: up.clone().multiplyScalar(-cell * (1.2 + Math.random() * 1.5)), life: 1.2 + Math.random() * 0.6, size: cell * 0.05, size1: cell * 0.02, color: WARM_HOT, ramp: RAMP.GOLD, tile: TILE.STAR, spin: 2, minPx: 1.3 });
      }
      for (let k = fx.count('beamD', 6 * fade, dt); k > 0; k--) {
        fx.emitGlow({ pos: show.around(b.pos, R * 0.8, cell * 0.1), vel: up.clone().multiplyScalar(cell * 0.4), life: 1.4, size: cell * 0.5, size1: cell * 0.9, color: WARM, bright: 0.03, ramp: RAMP.FLAT, tile: TILE.GLOW, drag: 1 });
      }
      if (b.age < b.life) return true;
      this.group.remove(b.mesh);
      mat.dispose();
      return false;
    });

    // Mist Veil: silver mist rolling out from the ring, drifting and thinning.
    this.mists = this.mists.filter((m) => {
      if (!paused) m.age += dt;
      if (m.age >= m.life) return false;
      const live = Math.max(0, 1 - m.age / m.life);
      const up = m.pos.clone().normalize();
      tangents(up, _t1, _t2);
      const R = VEIL_RADIUS * cell;
      for (let k = fx.count('mist', 70 * live, dt); k > 0; k--) {
        const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * R * 1.3;
        const q = m.pos.clone().addScaledVector(_t1, Math.cos(a) * d).addScaledVector(_t2, Math.sin(a) * d);
        const g = show.onGround(q, cell * (0.15 + Math.random() * 0.6));
        const out = new THREE.Vector3().addScaledVector(_t1, Math.cos(a)).addScaledVector(_t2, Math.sin(a)).multiplyScalar(cell * 0.35)
          .addScaledVector(_t1, -Math.sin(a) * cell * 0.25).addScaledVector(_t2, Math.cos(a) * cell * 0.25);
        fx.emitAlpha({ pos: g, vel: out, life: 2.6 + Math.random() * 1.5, size: cell * 0.5, size1: cell * (1.1 + Math.random() * 0.6), color: SILVER, ramp: RAMP.STEAM, tile: Math.random() < 0.5 ? TILE.SMOKE : TILE.SMOKE2, rot: Math.random() * 6, spin: 0.25, drag: 0.6, turb: cell * 0.15 });
      }
      for (let k = fx.count('mistG', 24 * live, dt); k > 0; k--) {
        fx.emitGlow({ pos: show.around(m.pos, R * 1.2, cell * (0.2 + Math.random() * 0.8)), vel: up.clone().multiplyScalar(cell * 0.1), life: 1.5, size: cell * 0.035, size1: 0, color: SILVER_GLINT, bright: 1.2, ramp: RAMP.SPIRIT, tile: TILE.STAR, spin: 1, turb: cell * 0.15, minPx: 1.2 });
      }
      fx.ground.add(m.pos, R * 1.3, G_WET, 0.6 * live, undefined, 0, undefined, 7);
      fx.light(m.pos.clone().addScaledVector(up, cell), SILVER, 0.5 * live, R * 2);
      return true;
    });

    // Trance Song: notes of light spiralling up and round the ring.
    this.songs = this.songs.filter((s) => {
      if (!paused) s.age += dt;
      if (s.age >= s.life) return false;
      const live = Math.min(1, s.age * 3, (s.life - s.age) * 1.2);
      const up = s.pos.clone().normalize();
      tangents(up, _t1, _t2);
      const R = TRANCE_RADIUS * cell;
      fx.ground.add(s.pos, R * 1.15, G_RUNES, live, GOLD, 1);
      fx.ground.add(s.pos, R * 1.3, G_GLOW, 0.25 * live, GOLD);
      fx.light(s.pos.clone().addScaledVector(up, cell), GOLD, 0.5 * live, R * 2);
      for (let k = fx.count('song', 90 * live, dt); k > 0; k--) {
        // Three arms winding round, rising.
        const arm = Math.floor(Math.random() * 3);
        const h = Math.random();
        const a = arm * 2.094 + h * 5 + fx.time * 1.8 + s.seed * 6;
        const r = R * (0.25 + 0.75 * h);
        const q = s.pos.clone().addScaledVector(_t1, Math.cos(a) * r).addScaledVector(_t2, Math.sin(a) * r).addScaledVector(up, cell * (0.2 + h * 2.2));
        const v = new THREE.Vector3().addScaledVector(_t1, -Math.sin(a)).addScaledVector(_t2, Math.cos(a)).multiplyScalar(r * 1.8).addScaledVector(up, cell * 0.4);
        const note = Math.random() < 0.3;
        fx.emitGlow({ pos: q, vel: v, life: 0.7 + Math.random() * 0.5, size: cell * (note ? 0.11 : 0.05), size1: cell * 0.02, color: note ? GOLD_PALE : GOLD, bright: note ? 1.6 : 1.2, ramp: RAMP.GOLD, tile: note ? TILE.RUNE : TILE.STAR, spin: note ? 1 : 3, drag: 0.8, minPx: note ? 3 : 1.4 });
      }
      for (let k = fx.count('songH', 12 * live, dt); k > 0; k--) {
        fx.emitGlow({ pos: show.around(s.pos, R, cell * (0.4 + Math.random())), vel: up.clone().multiplyScalar(cell * 0.2), life: 2, size: cell * 0.6, size1: cell * 1.1, color: GOLD, bright: 0.1, ramp: RAMP.FLAT, tile: TILE.GLOW, drag: 1 });
      }
      return true;
    });

    // Spirit Ward: rune pillars rising round the dome's rim as it seals.
    this.pillars = this.pillars.filter((p) => {
      if (!paused) p.age += dt;
      if (p.age >= p.life) return false;
      const live = Math.min(1, (p.life - p.age) * 1.5);
      const up = p.pos.clone().normalize();
      const R = (WARD_RADIUS + 0.4) * cell;
      for (let j = 0; j < 6; j++) {
        const g = this.ring(p.pos, R, (j / 6) * Math.PI * 2 + p.seed * 6, 0.05);
        for (let k = fx.count(`wp${j}`, 40 * live, dt); k > 0; k--) {
          fx.emitGlow({ pos: g.clone().addScaledVector(up, Math.random() * cell * 0.4), vel: up.clone().multiplyScalar(cell * (2.5 + Math.random() * 1.5)), life: 0.6, size: cell * 0.06, size1: cell * 0.02, color: WARD, bright: 2, ramp: RAMP.SPIRIT, tile: Math.random() < 0.3 ? TILE.RUNE : TILE.SPARK, stretch: 0.2, drag: 0.4, minPx: 1.5 });
        }
        fx.hold(g.clone().addScaledVector(up, cell * 0.3), WARD, cell * 0.3 * live, dt, 1.5, 3);
      }
      return true;
    });

    // Sea's Hunger, after: foam churning where the land was.
    this.foams = this.foams.filter((f) => {
      if (!paused) f.age += dt;
      if (f.age >= f.life) return false;
      this.whirl(f.pos, HUNGER_RADIUS * cell, 1 - f.age / f.life, dt, 'hf');
      return true;
    });

    // Buildings a spell set alight: a flare-up (the burning itself is buildingFx.ts).
    this.flares = this.flares.filter((f) => {
      if (!paused) f.age += dt;
      if (f.age >= f.life) return false;
      const live = 1 - f.age / f.life;
      const up = f.pos.clone().normalize();
      for (let k = fx.count(`fl${f.lodge}`, 40 * live, dt); k > 0; k--) {
        fx.flames(show.around(f.pos, cell * 0.8, cell * (0.2 + Math.random() * 0.6)), up, 1, cell * 0.25, 0.7, 0, 1.4, 1.5);
      }
      if (f.spirit) {
        for (let k = fx.count(`fls${f.lodge}`, 30 * live, dt); k > 0; k--) {
          fx.emitGlow({ pos: show.around(f.pos, cell * 0.8, cell * (0.3 + Math.random() * 0.7)), vel: up.clone().multiplyScalar(cell * 1.2), life: 0.7, size: cell * 0.04, size1: 0, color: SPIRIT, bright: 1.8, ramp: RAMP.SPIRIT, tile: TILE.SPARK, turb: cell * 0.4, minPx: 1.2 });
        }
      }
      fx.light(f.pos.clone().addScaledVector(up, cell * 0.6), f.spirit ? SPIRIT : FIRE_LIGHT, 2 * live, cell * 4);
      return true;
    });

    // Units marked by the new spells.
    const ents = this.host().entities;
    for (const e of match.entities.list) {
      if (e.kind !== KIND_KIN || e.dead) continue;
      const k = e as Kin;
      if (k.veil > 0 && k.tribe === ents.localTribe) this.veiled(k, dt, cell);
      if (k.song > 0 && (k.tribe === ents.localTribe || ents.known(match, k.node) >= FOG_SEEN)) this.entrancedHaze(k, dt, cell);
      if (k.ward > 0 && (k.tribe === ents.localTribe || ents.known(match, k.node) >= FOG_SEEN)) this.warded(k, dt, cell);
    }

    // The spells under way.
    const live = new Set<SpellEffect>();
    for (const ef of match.effects) {
      if (ef.spell === SPELL_HUNGER) this.hunger(ef, dt, cell);
      else if (ef.spell === SPELL_EMBER) { live.add(ef); this.emberRain(ef, alpha, dt, cell); }
      else if (ef.spell === SPELL_SHAKE) this.fissures(ef, alpha, dt, cell);
    }
    for (const [ef, trails] of this.stoneTrails) {
      if (live.has(ef)) continue;
      for (const r of trails.values()) r?.release();
      this.stoneTrails.delete(ef);
    }

    this.raptors.update(dt, alpha);
    this.shake = Math.max(this.shake, this.raptors.shake);
  }

  /** A point on a ring of radius `r` round `c` at angle `a`, on the ground. */
  private ring(c: THREE.Vector3, r: number, a: number, lift: number): THREE.Vector3 {
    const up = c.clone().normalize();
    tangents(up, _t1, _t2);
    return this.show.onGround(c.clone().addScaledVector(_t1, Math.cos(a) * r).addScaledVector(_t2, Math.sin(a) * r), lift);
  }

  private addBeam(pos: THREE.Vector3): void {
    const cell = this.cell;
    const mesh = new THREE.Mesh(BEAM_GEO, this.beamMat.clone());
    const m = mesh.material as THREE.ShaderMaterial;
    m.uniforms.uFxTime = fxClock.uFxTime;
    const R = (CALL_RADIUS + 0.2) * cell;
    mesh.position.copy(pos);
    mesh.quaternion.setFromUnitVectors(_Y, pos.clone().normalize());
    mesh.scale.set(R, cell * 11, R);
    mesh.renderOrder = 15;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.beams.push({ mesh, pos: pos.clone(), age: 0, life: 2.8 });
  }

  /** Our own veiled units: a silver shimmer and a wisp of mist at their feet (entityView fades the unit). */
  private veiled(k: Kin, dt: number, cell: number): void {
    const p = this.show.unitPos(k.id, cell * 0.45);
    if (!p) return;
    const fx = this.fx;
    const up = p.clone().normalize();
    for (let n = fx.count(`vl${k.id}`, 10, dt); n > 0; n--) {
      const q = p.clone().add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 0.55));
      fx.emitGlow({ pos: q, vel: up.clone().multiplyScalar(cell * 0.2), life: 0.9, size: cell * 0.03, size1: 0, color: SILVER_GLINT, bright: 1.4, ramp: RAMP.SPIRIT, tile: TILE.STAR, spin: 2, turb: cell * 0.2, minPx: 1.1 });
    }
    for (let n = fx.count(`vm${k.id}`, 3, dt); n > 0; n--) {
      fx.emitAlpha({ pos: this.show.onGround(p, cell * 0.1), vel: up.clone().multiplyScalar(cell * 0.08), life: 2.2, size: cell * 0.25, size1: cell * 0.55, color: SILVER, ramp: RAMP.STEAM, tile: TILE.SMOKE, rot: Math.random() * 6, spin: 0.3, drag: 1, turb: cell * 0.12 });
    }
  }

  /** An entranced unit: a slow golden haze over it and notes of light circling its head. */
  private entrancedHaze(k: Kin, dt: number, cell: number): void {
    const p = this.show.unitPos(k.id, cell * 0.75);
    if (!p) return;
    const fx = this.fx;
    const up = p.clone().normalize();
    tangents(up, _t1, _t2);
    fx.hold(p, GOLD, cell * 0.55, dt, 0.35, 0);
    const a = fx.time * 2.2 + k.id;
    for (let j = 0; j < 2; j++) {
      const b = a + j * Math.PI;
      const q = p.clone().addScaledVector(_t1, Math.cos(b) * cell * 0.32).addScaledVector(_t2, Math.sin(b) * cell * 0.32).addScaledVector(up, cell * (0.25 + 0.06 * Math.sin(b * 2)));
      fx.hold(q, GOLD_PALE, cell * 0.06, dt, 2, 2, TILE.RUNE);
    }
    for (let n = fx.count(`tr${k.id}`, 6, dt); n > 0; n--) {
      fx.emitGlow({ pos: p.clone().add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 0.6)), vel: up.clone().multiplyScalar(cell * 0.15), life: 1.6, size: cell * 0.03, size1: 0, color: GOLD, bright: 1.3, ramp: RAMP.GOLD, tile: TILE.STAR, spin: 1, turb: cell * 0.1, minPx: 1.1 });
    }
  }

  /** A warded unit: its own shell of spirit light (stage 12's stronger Ward). */
  private warded(k: Kin, dt: number, cell: number): void {
    const p = this.show.unitPos(k.id, cell * 0.45);
    if (!p) return;
    const fx = this.fx;
    const pulse = 0.8 + 0.2 * Math.sin(fx.time * 4 + k.id);
    fx.hold(p, WARD, cell * 0.45 * pulse, dt, 0.22, 0);
    fx.hold(p, WARD, cell * 0.32, dt, 0.35, 0, TILE.RING);
    if (Math.random() < dt * 3) {
      const q = p.clone().add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(cell * 0.4));
      fx.emitGlow({ pos: q, life: 0.4, size: cell * 0.06, size1: 0, color: WARD, bright: 2, ramp: RAMP.SPIRIT, tile: TILE.RUNE, minPx: 1.5 });
    }
  }

  /** Sea's Hunger under way: the rim sliding in, foam and spray as the land goes under, a whirl of foam. */
  private hunger(ef: SpellEffect, dt: number, cell: number): void {
    const fx = this.fx;
    const show = this.show;
    const c = show.nodePos(ef.node, 0);
    const up = c.clone().normalize();
    const R = HUNGER_RADIUS * cell;
    const t = Math.min(1, ef.timer / HUNGER_TICKS);
    const sinking = ef.timer < HUNGER_TICKS;
    if (sinking) {
      // Earth and rocks breaking off the rim and sliding in.
      for (let k = fx.count(`hs${ef.node}`, 60, dt); k > 0; k--) {
        const a = Math.random() * Math.PI * 2;
        const p = this.ring(c, R * (0.75 + Math.random() * 0.3), a, 0.05);
        const inw = c.clone().sub(p);
        inw.addScaledVector(up, -inw.dot(up)).normalize();
        const v = inw.multiplyScalar(cell * (1 + Math.random())).addScaledVector(up, -cell * 0.3);
        if (Math.random() < 0.5) fx.emitAlpha({ pos: p.clone().addScaledVector(up, cell * 0.1), vel: v, life: 0.9 + Math.random() * 0.5, size: cell * (0.05 + Math.random() * 0.07), ramp: RAMP.HOLD, tile: TILE.ROCK, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 8, drag: 0.4, grav: cell * 3 });
        else fx.dust(p, up.clone().addScaledVector(v.normalize(), 0.8).normalize(), 1, cell * 0.4, cell * 0.8, 1.5, 0.5);
      }
      // Cracks opening across it as it goes.
      if (!(dt <= 0) && Math.random() < dt * 6) {
        fx.mark(show.around(c, R, 0.02), G_CRACKS, cell * 0.3, cell * (0.8 + Math.random()), 3, EARTH, 0, 2);
      }
      this.shake = Math.max(this.shake, show.distanceShake(c) * 0.25);
    }
    // Wherever the ground has reached the water: foam and spray.
    for (let k = fx.count(`hw${ef.node}`, 45 * (0.3 + t), dt); k > 0; k--) {
      const u = ef.nodes[Math.floor(Math.random() * ef.nodes.length)];
      if (u === undefined) break;
      const d = show.nodeDir(u, _d);
      const h = this.host().view.heightAt(d);
      if (h > 1.5) continue;
      const p = show.nodePos(u, 0.03);
      if (Math.random() < 0.35) fx.splash(p, p.clone().normalize(), 3, cell * 0.25);
      fx.emitAlpha({ pos: p, vel: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * 0.4), life: 1.2 + Math.random(), size: cell * 0.12, size1: cell * 0.35, color: FOAM, ramp: RAMP.SPLASH, tile: TILE.DUST, rot: Math.random() * 6, spin: 0.5, drag: 2, add: 0.2 });
    }
    if (t > 0.3) this.whirl(c, R, Math.min(1, (t - 0.3) * 2), dt, `hw2${ef.node}`);
    fx.ground.add(c, R * 1.15, G_WET, 1.2 * t, undefined, 0, undefined, 4);
    fx.light(c.clone().addScaledVector(up, cell), SEA, 0.6 * t, R * 2);
  }

  /** A churning whirl of foam on the water round `c`. */
  private whirl(c: THREE.Vector3, R: number, strength: number, dt: number, key: string): void {
    const fx = this.fx;
    const up = c.clone().normalize();
    tangents(up, _t1, _t2);
    const sea = up.clone().multiplyScalar(PLANET_RADIUS + 0.03);
    for (let k = fx.count(key, 80 * strength, dt); k > 0; k--) {
      const a = Math.random() * Math.PI * 2;
      const r = R * Math.pow(Math.random(), 0.7) * 0.9;
      const p = sea.clone().addScaledVector(_t1, Math.cos(a) * r).addScaledVector(_t2, Math.sin(a) * r);
      const v = new THREE.Vector3().addScaledVector(_t1, -Math.sin(a)).addScaledVector(_t2, Math.cos(a)).multiplyScalar(r * 1.4 + R * 0.2)
        .addScaledVector(_t1, -Math.cos(a) * R * 0.15).addScaledVector(_t2, -Math.sin(a) * R * 0.15);
      fx.emitAlpha({ pos: p, vel: v, life: 1 + Math.random() * 0.8, size: R * 0.03, size1: R * 0.09, color: FOAM, ramp: RAMP.SPLASH, tile: Math.random() < 0.5 ? TILE.DUST : TILE.SMOKE2, rot: Math.random() * 6, spin: 1, drag: 0.3, add: 0.25 });
    }
  }

  /** Ember Rain: each stone streaks down over the last STONE_FALL_TICKS before it lands, trailing fire and smoke. */
  private emberRain(ef: SpellEffect, alpha: number, dt: number, cell: number): void {
    const fx = this.fx;
    const show = this.show;
    const c = show.nodePos(ef.node, 0);
    const up = c.clone().normalize();
    tangents(up, _t1, _t2);
    // A wind out of one side, the same for the whole rain.
    const wa = (ef.node * 2.399) % (Math.PI * 2);
    const wind = _t1.clone().multiplyScalar(Math.cos(wa)).addScaledVector(_t2, Math.sin(wa));
    const now = ef.timer + alpha;
    let trails = this.stoneTrails.get(ef);
    if (!trails) this.stoneTrails.set(ef, (trails = new Map()));
    // The sky over it glows; ash drifts down.
    fx.light(c.clone().addScaledVector(up, cell * 5), FIRE_LIGHT, 1.2, EMBER_RADIUS * cell * 2.5);
    for (let k = fx.count(`ash${ef.node}`, 20, dt); k > 0; k--) {
      fx.embers(show.around(c, EMBER_RADIUS * cell * 1.2, cell * (3 + Math.random() * 6)), up.clone().negate(), 1, cell * 0.4, 2.5, cell * 0.03);
    }
    for (let k = 0; k < ef.nodes.length; k++) {
      const land = ef.order[k]!;
      const s = (now - (land - STONE_FALL_TICKS)) / STONE_FALL_TICKS;
      const trail = trails.get(k);
      if (s < 0) continue;
      if (s >= 1) {
        if (trail) { trail.release(); trails.set(k, null); }
        continue;
      }
      if (trail === null) continue;
      const g = show.nodePos(ef.nodes[k]!, cell * 0.15);
      const top = g.clone().addScaledVector(up, cell * STONE_HEIGHT).addScaledVector(wind, cell * STONE_HEIGHT * 0.45);
      const p = top.clone().lerp(g, s * s * 0.4 + s * 0.6);
      let r = trail;
      if (!r) {
        r = fx.ribbons.create({ kind: RIBBON_FLAME, color: EMBER, width: cell * 0.14, tailWidth: 0.1, trail: 0.3, bright: 1.1 });
        trails.set(k, r);
      }
      r.push(p);
      const back = top.clone().sub(g).normalize();
      fx.hold(p, STONE_CORE, cell * 0.2, dt, 1.6, 3);
      fx.hold(p, EMBER, cell * 0.35, dt, 0.4, 4);
      fx.light(p, FIRE_LIGHT, 0.8, cell * 3);
      for (let n = fx.count(`st${ef.node}-${k}`, 60, dt); n > 0; n--) {
        fx.flames(p, back, 1, cell * 0.2, 0.35, cell * 0.08, 2.5, 2);
      }
      for (let n = fx.count(`ss${ef.node}-${k}`, 18, dt); n > 0; n--) {
        fx.emitAlpha({ pos: p, vel: back.clone().multiplyScalar(cell * 0.5), life: 1.6, size: cell * 0.15, size1: cell * 0.5, ramp: RAMP.SMOKE, tile: TILE.SMOKE, rot: Math.random() * 6, spin: 0.5, drag: 1, turb: cell * 0.2 });
      }
      fx.emitAlpha({ pos: p, life: 0.05, size: cell * 0.13, ramp: RAMP.HOLD, tile: TILE.ROCK, rot: fx.time * 5 + k });
    }
  }

  /** Earthshake's fire fissures: glowing lava cracks, flames, embers, heat and light, for FISSURE_TICKS. */
  private fissures(ef: SpellEffect, alpha: number, dt: number, cell: number): void {
    const fx = this.fx;
    const show = this.show;
    const line = fissureNodes(ef);
    if (line.length === 0) return;
    const t = ef.timer + alpha;
    if (t > FISSURE_TICKS) return;
    const heat = Math.min(1, t / 6, (FISSURE_TICKS - t) / 20);
    if (heat <= 0) return;
    const view = this.host().view;
    let lights = 0;
    for (let k = 0; k < line.length; k++) {
      const u = line[k]!;
      const d = show.nodeDir(u, _d);
      if (view.heightAt(d) <= 0.2) {
        // Under the sea now: steam where the fire meets it.
        if (dt > 0 && Math.random() < dt * 3 * heat) {
          const p = show.nodePos(u, cell * 0.05);
          fx.emitAlpha({ pos: p, vel: p.clone().normalize().multiplyScalar(cell * 0.9), life: 2, size: cell * 0.25, size1: cell * 0.8, color: STEAM, ramp: RAMP.STEAM, tile: TILE.SMOKE, rot: Math.random() * 6, spin: 0.4, drag: 0.8, turb: cell * 0.2 });
        }
        continue;
      }
      const p = show.nodePos(u, cell * 0.03);
      const up = p.clone().normalize();
      fx.ground.add(p, cell * 0.7, G_LAVA, heat, undefined, heat, undefined, u % 13);
      fx.ground.add(p, cell * 1.5, G_GLOW, 0.5 * heat, FIRE_LIGHT);
      fx.ground.add(p, cell * 1.1, G_CRACKS, heat, CRACK_HOT, heat, undefined, u % 7);
      // Flames along the crack (between this point and the next, so it reads as a line).
      const next = line[k + 1];
      const q = next !== undefined ? show.nodePos(next, cell * 0.03) : p;
      for (let n = fx.count(`fz${u}-${k}`, 26 * heat, dt); n > 0; n--) {
        fx.flames(p.clone().lerp(q, Math.random()), up, 1, cell * (0.14 + Math.random() * 0.12), 0.6, cell * 0.08, 1.3, 1.5);
      }
      for (let n = fx.count(`fe${u}-${k}`, 5 * heat, dt); n > 0; n--) fx.embers(p, up, 1, cell, 1.8, cell * 0.03);
      if (dt > 0 && Math.random() < dt * 0.8 * heat) fx.smoke(p.clone().addScaledVector(up, cell * 0.4), up, 1, cell * 0.35, 3, true, 1);
      if (dt > 0 && Math.random() < dt * 1.5 * heat) fx.heat(p.clone().addScaledVector(up, cell * 0.4), cell * 0.8, 0.5 * heat, 0.8, cell * 0.6);
      if (k % 3 === 0 && lights++ < 6) fx.light(p.clone().addScaledVector(up, cell * 0.5), FIRE_LIGHT, 1.8 * heat, cell * 3);
    }
  }
}

const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();
const _d = new THREE.Vector3();
const _Y = new THREE.Vector3(0, 1, 0);
