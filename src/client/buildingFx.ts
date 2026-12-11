// Building and unit effects (stage 5e), client only: nothing here touches
// the sim, and the randomness is the client's own.
//
// - Fire: a burning building's flames, embers and smoke, rising as it burns.
// - Smoke: the hut's smoke hole while it is lived in, the Ember Lodge's
//   roof fire (smoke and sparks), the Shade Lodge's dark wisp.
// - Wind: marked cloth (pennants, feathers, the Truthsinger crown) flutters
//   in the sprite shader (spriteBatch.ts); strength and speed come from here.
// - Glows: the Ember Lodge's roof fire and torches, the Truthsinger Lodge's
//   crown and spirit flames, the Spiritcaller's staff.
// - Life: dust round busy building sites, a puff at the door when a Kin goes
//   in to train or a new unit comes out.
// - Units: the build hammer's chips and dust, the spear's flash, the
//   Emberthrower's fireball at the hand, the chant's ring of light.
//
// Every rate is scaled by `density` (High 1, Low 0.4) and each group can be
// turned off; ?debug=fx shows sliders and toggles for all of it, and the
// particles alive and the update's cost.

import * as THREE from 'three';
import type { DustPuffs } from './sculptTool';
import type { SpellFx } from './spellFx';
import type { EntityView } from './entityView';
import { BT_EMBER, BT_HUT, BT_SHADE, BT_TRUTH } from '../sim/buildings';
import { lighting } from './shaders';

/** Stage 9b: the Campfire's building type (BT_CAMPFIRE in sim/buildings.ts). */
const BT_CAMPFIRE_FX = 6;

/**
 * Stage 9b: points on the v5 pictures (fractions of the picture's width from
 * the left and of its height from the top), measured from art/raw/v5.
 */
export const FX_POINTS = {
  /** The hut's roof: the framed diamond in the middle of the thatch (smoke). */
  hutSmoke: [0.48, 0.27],
  /** The Ember Lodge's roof pit (fire, sparks) and its four vents (smoke). */
  emberPit: [0.485, 0.31],
  emberVents: [[0.2, 0.39], [0.485, 0.16], [0.76, 0.39], [0.485, 0.56]],
  /** The Truth Lodge's medallion, its cap and the gem over the door (spirit glow). */
  truthMedallion: [0.485, 0.26],
  truthCap: [0.485, 0.08],
  truthGem: [0.495, 0.76],
  /** The Shade Lodge's top knot (a dark wisp). */
  shadeKnot: [0.405, 0.1],
  /** The Campfire's fire: its heart and the flame tops. */
  campfire: [0.46, 0.375],
  campfireTop: [0.46, 0.25],
} as const;


export interface FxSettings {
  fire: boolean;
  smoke: boolean;
  wind: boolean;
  glows: boolean;
  life: boolean;
  units: boolean;
  /** Particle rate multiplier. */
  density: number;
  /** Cloth flutter, in texels, and its speed. */
  windStrength: number;
  windSpeed: number;
  /** Glow brightness multiplier. */
  glow: number;
}

export const FX_HIGH: Readonly<FxSettings> = {
  fire: true, smoke: true, wind: true, glows: true, life: true, units: true,
  density: 1, windStrength: 2.6, windSpeed: 1, glow: 1,
};
export const FX_LOW: Readonly<FxSettings> = {
  fire: true, smoke: true, wind: true, glows: true, life: true, units: true,
  density: 0.4, windStrength: 2.2, windSpeed: 1, glow: 0.8,
};

type Glow = SpellFx['glow'];

const ZERO = new THREE.Vector3();
const FIRE = new THREE.Color(1.0, 0.55, 0.16);
const EMBER = new THREE.Color(1.0, 0.45, 0.12);
const TORCH = new THREE.Color(1.0, 0.7, 0.3);
const SPIRIT = new THREE.Color(0.3, 1.0, 0.85);
const CROWN = new THREE.Color(0.75, 0.95, 1.0);
const CRYSTAL = new THREE.Color(0.45, 1.0, 0.95);
const RING = new THREE.Color(1.0, 0.9, 0.55);
const FLASH = new THREE.Color(1.0, 0.95, 0.8);
/** Stage 9c: light off the Shieldbearer's shield rim. */
const GLINT = new THREE.Color(0.85, 0.95, 1.0);

const _p = new THREE.Vector3();
const _q = new THREE.Vector3();
const _v = new THREE.Vector3();
const _up = new THREE.Vector3();
const _side = new THREE.Vector3();

export class BuildingFx {
  readonly settings: FxSettings = { ...FX_HIGH };
  /** Last frame's cost and counts (for ?debug=fx and the build log). */
  readonly stats = { ms: 0, spawnedPerS: 0, dust: 0, glow: 0 };
  private spawned = 0;
  private statT = 0;

  constructor(private dust: DustPuffs, private glow: Glow) {}

  /** High or Low graphics: resets every setting to that level's values. */
  setQuality(q: 'high' | 'low'): void {
    Object.assign(this.settings, q === 'high' ? FX_HIGH : FX_LOW);
  }

  /** Spawns with probability rate x dt x density (rates are per second). */
  private chance(rate: number, dt: number): boolean {
    return Math.random() < rate * dt * this.settings.density;
  }

  private puff(at: THREE.Vector3, up: THREE.Vector3, count: number, tint: number, speed: number): void {
    const n = Math.max(1, Math.round(count * Math.min(1, this.settings.density + 0.2)));
    this.dust.burst(at, up, n, tint, speed);
    this.spawned += n;
  }

  private spark(at: THREE.Vector3, vel: THREE.Vector3, color: THREE.Color, size: number, life: number, grav = 0): void {
    this.glow.spawn(at, vel, color, size, life, grav);
    this.spawned++;
  }

  /** A steady glow for this frame (re-spawned every frame, lives one frame). */
  private hold(at: THREE.Vector3, color: THREE.Color, size: number, dt: number): void {
    if (!this.settings.glows || size <= 0) return;
    this.glow.spawn(at, ZERO, color, size * this.settings.glow, dt + 0.02);
  }

  /** A puff of dust at a door (a Kin going in to train, a unit coming out). */
  doorPuff(at: THREE.Vector3): void {
    if (!this.settings.life) return;
    _up.copy(at).normalize();
    this.puff(at, _up, 6, 0, 0.6);
  }

  update(dt: number, time: number, ev: EntityView, camera: THREE.Camera, wind: (s: number, sp: number) => void): void {
    const t0 = performance.now();
    const s = this.settings;
    wind(s.wind ? s.windStrength : 0, s.windSpeed);
    _side.setFromMatrixColumn(camera.matrixWorld, 0);
    const cell = ev.cell;

    for (const b of ev.buildingsDrawn) {
      _up.copy(b.pos).normalize();
      if (b.burn > 0) {
        if (!s.fire) continue;
        // Flames, embers and smoke over the burning part; the fire dies down at the end.
        const strength = Math.min(1, b.burn * 2.5) * (b.burn > 0.85 ? Math.max(0.25, (1 - b.burn) / 0.15) : 1);
        const at = () => b.at(0.2 + Math.random() * 0.6, 0.35 + Math.random() * 0.55, _p);
        if (this.chance(45 * strength, dt)) this.puff(at(), _up, 2, 3, 0.6);
        if (this.chance(14 * strength, dt)) this.puff(at().addScaledVector(_up, b.width * 0.15), _up, 1, 4, 0.5);
        if (this.chance(10 * strength, dt)) {
          this.glow.burst(at(), _up, 1, EMBER, 0.7, 0.07, 1.1);
          this.spawned++;
        }
        this.hold(b.at(0.5, 0.6, _p), FIRE, 0.9 * strength * (0.85 + 0.15 * Math.sin(time * 13 + b.id)), dt);
        continue;
      }
      if (b.hurt > 0.15 && s.fire) {
        // Raided (stage 6): small fires take hold as its health runs down.
        const strength = Math.min(1, (b.hurt - 0.15) / 0.5);
        const at = () => b.at(0.25 + Math.random() * 0.5, 0.25 + Math.random() * 0.45, _p);
        if (this.chance(20 * strength, dt)) this.puff(at(), _up, 2, 3, 0.5);
        if (this.chance(9 * strength, dt)) this.puff(at().addScaledVector(_up, b.width * 0.12), _up, 1, 4, 0.45);
        if (this.chance(8 * strength, dt)) {
          this.glow.burst(at(), _up, 1, EMBER, 0.6, 0.06, 0.9);
          this.spawned++;
        }
        this.hold(b.at(0.45, 0.4, _p), FIRE, 0.75 * strength * (0.85 + 0.15 * Math.sin(time * 13 + b.id)), dt);
      }
      if (b.stage !== 'finished') continue;
      const flick = (k: number) => 0.85 + 0.1 * Math.sin(time * 11 + k * 1.7 + b.id) + 0.05 * Math.sin(time * 23 + k);
      const P = FX_POINTS;
      if (b.btype === BT_HUT && b.lit && s.smoke) {
        if (this.chance(2.2, dt)) this.puff(b.at(P.hutSmoke[0], P.hutSmoke[1], _p), _up, 1, 6, 0.25);
      } else if (b.btype === BT_EMBER) {
        // The roof pit burns; the vents breathe smoke.
        const roof = b.at(P.emberPit[0], P.emberPit[1], _q);
        if (s.smoke && this.chance(1.4, dt)) this.puff(_p.copy(roof).addScaledVector(_up, cell * 0.1), _up, 1, 4, 0.35);
        if (s.smoke && this.chance(5, dt)) {
          _v.copy(_up).multiplyScalar(0.9 + Math.random() * 0.8).addScaledVector(_side, (Math.random() - 0.5) * 0.5);
          this.spark(roof, _v, EMBER, 0.06, 0.9 + Math.random() * 0.6, -0.4);
        }
        if (s.smoke && this.chance(1.6, dt)) {
          const v = P.emberVents[Math.floor(Math.random() * P.emberVents.length)]!;
          this.puff(b.at(v[0], v[1], _p), _up, 1, 6, 0.2);
        }
        this.hold(roof, FIRE, 0.55 * flick(0), dt);
      } else if (b.btype === BT_TRUTH) {
        this.hold(b.at(P.truthMedallion[0], P.truthMedallion[1], _p), CROWN, 0.3 * (0.8 + 0.2 * Math.sin(time * 1.6 + b.id)), dt);
        this.hold(b.at(P.truthCap[0], P.truthCap[1], _p), SPIRIT, 0.18 * flick(2), dt);
        const gem = b.at(P.truthGem[0], P.truthGem[1], _p);
        this.hold(gem, SPIRIT, 0.2 * flick(3), dt);
        if (s.smoke && this.chance(0.8, dt)) this.spark(gem, _v.copy(_up).multiplyScalar(0.35), SPIRIT, 0.06, 1.3, -0.1);
      } else if (b.btype === BT_SHADE && s.smoke) {
        if (this.chance(0.9, dt)) this.puff(b.at(P.shadeKnot[0], P.shadeKnot[1], _p), _up, 1, 4, 0.2);
      } else if (b.btype === BT_CAMPFIRE_FX && s.fire) {
        // Stage 9b: the Campfire burns live: flickering flames and sparks over
        // the painted fire, a warm glow that grows strong at night.
        const heart = b.at(P.campfire[0], P.campfire[1], _q);
        const night = 1 - THREE.MathUtils.smoothstep(_up.dot(lighting.uSunDir.value), -0.18, 0.25);
        if (this.chance(16, dt)) {
          _p.copy(heart).addScaledVector(_side, (Math.random() - 0.5) * b.width * 0.12);
          this.puff(_p, _up, 1, 3, 0.45);
        }
        if (this.chance(6, dt)) {
          _v.copy(_up).multiplyScalar(0.8 + Math.random() * 0.9).addScaledVector(_side, (Math.random() - 0.5) * 0.4);
          this.spark(heart, _v, EMBER, 0.05, 0.8 + Math.random() * 0.7, -0.5);
        }
        if (s.smoke && this.chance(1.2, dt)) this.puff(b.at(P.campfireTop[0], P.campfireTop[1], _p), _up, 1, 4, 0.3);
        this.hold(heart, FIRE, (0.4 + 0.45 * night) * flick(4), dt);
        // The warm light on the ground round it at night (a wide, faint glow).
        if (night > 0.05) this.hold(_p.copy(heart).addScaledVector(_up, -b.height * 0.1), TORCH, 0.8 * night * flick(5), dt);
      }
    }

    // Building sites: dust kicked up by the builders.
    if (s.life) {
      for (const st of ev.sites) {
        if (st.busy && this.chance(3, dt)) {
          _up.copy(st.pos).normalize();
          this.puff(_p.copy(st.pos).addScaledVector(_side, (Math.random() - 0.5) * st.width * 0.8), _up, 3, 0, 0.5);
        }
        // Stage 9b: dust and wood chips off the rising wall's top edge.
        if (st.busy && st.edge && this.chance(4, dt)) {
          _up.copy(st.edge).normalize();
          _p.copy(st.edge).addScaledVector(_side, (Math.random() - 0.5) * st.width * 0.7);
          this.puff(_p, _up, 2, Math.random() < 0.5 ? 2 : 0, 0.45);
        }
      }
    }

    if (s.units) {
      // The build hammer lands: chips and a little dust.
      for (const h of ev.buildHits) {
        _up.copy(h).normalize();
        this.puff(h, _up, 4, 2, 0.8);
        this.puff(h, _up, 2, 0, 0.4);
      }
      // A blow landing: a short flash at the weapon's tip.
      for (const h of ev.strikes) this.spark(h, ZERO, FLASH, 0.25 * s.glow, 0.12);
      // Stage 9c: the Shieldbearer's shield rim catches the light as it strikes.
      for (const g of ev.glints) {
        this.spark(g, ZERO, GLINT, 0.3 * s.glow, 0.18);
        this.spark(g, ZERO, FLASH, 0.12 * s.glow, 0.3);
      }
      // Stage 9c: fire in an Emberthrower's hands: the fireball gathering
      // over the wind-up, a faint flicker at rest (now and then an ember
      // drifting up off it).
      for (const g of ev.emberGlows) {
        // An orange body and a smaller hot core (no white: it should read as fire).
        this.hold(g.pos, EMBER, 0.03 + 0.2 * g.strength, dt);
        if (g.strength > 0.3) this.hold(g.pos, FIRE, 0.1 * g.strength, dt);
        if (this.chance((g.strength > 0.3 ? 14 : 1.2) * s.density, dt)) {
          _up.copy(g.pos).normalize();
          _v.copy(_up).multiplyScalar(0.25 + Math.random() * 0.3).addScaledVector(_side, (Math.random() - 0.5) * 0.3);
          this.spark(g.pos, _v, EMBER, 0.05, 0.4 + Math.random() * 0.3);
        }
      }
      // The Emberthrower lets go: a fireball leaves the hand, trailing sparks.
      for (const r of ev.releases) {
        _up.copy(r.pos).normalize();
        _v.copy(_side).multiplyScalar(r.facing * 2.2).addScaledVector(_up, 0.6);
        this.spark(r.pos, _v, FIRE, 0.45 * s.glow, 0.45, 0.6);
        for (let k = 0; k < 6 * s.density + 1; k++) {
          const sp = _q.copy(_v).multiplyScalar(0.3 + Math.random() * 0.5)
            .addScaledVector(_up, (Math.random() - 0.3) * 0.8).addScaledVector(_side, (Math.random() - 0.5) * 0.6);
          this.spark(r.pos, sp, EMBER, 0.08, 0.35 + Math.random() * 0.3, 2);
        }
      }
      // A chant beat: a ring of light spreading out round the singer.
      for (const c of ev.beats) {
        _up.copy(c).normalize();
        const t1 = _q.crossVectors(_up, Math.abs(_up.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
        const t2 = new THREE.Vector3().crossVectors(_up, t1);
        const n = Math.round(10 + 8 * s.density);
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2;
          _v.copy(t1).multiplyScalar(Math.cos(a) * 1.4).addScaledVector(t2, Math.sin(a) * 1.4);
          this.spark(c, _v, RING, 0.12 * s.glow, 0.55);
        }
      }
    }
    // The Spiritcaller's staff crystal (and her casting) glows.
    for (const g of ev.castGlows) this.hold(g.pos, CRYSTAL, 0.18 + 0.32 * g.strength, dt);

    this.stats.ms = performance.now() - t0;
    this.statT += dt;
    if (this.statT >= 0.5) {
      this.stats.spawnedPerS = this.spawned / this.statT;
      this.stats.dust = this.dust.alive();
      this.stats.glow = this.glow.alive();
      this.spawned = 0;
      this.statT = 0;
    }
  }
}
