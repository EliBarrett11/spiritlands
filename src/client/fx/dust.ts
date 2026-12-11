// Stage 11: the old dust puffs (sculptTool.ts's DustPuffs, used for every
// puff in the game) drawn by the new engine instead: the same calls, now
// soft lit dust clouds, smoke, tumbling chips, real flames, water spray and
// star sparkles on the GPU. The old point cloud is kept but hidden.

import * as THREE from 'three';
import { DustPuffs } from '../sculptTool';
import { HEIGHT_SCALE, PLANET_RADIUS, type PlanetView } from '../planetMesh';
import type { FxEngine } from './engine';
import { tangents } from './engine';
import { RAMP, TILE } from './textures';

const CHIP = new THREE.Color(0.95, 0.68, 0.38);
const SPARKLE = new THREE.Color(1.0, 0.97, 0.75);
const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();
const _n = new THREE.Vector3();

export class FxDust extends DustPuffs {
  private fx: FxEngine | null = null;

  constructor() {
    super();
    this.points.visible = false;
  }

  /** Hands the engine over (SpellFx does this when it is made). */
  attach(fx: FxEngine): void {
    this.fx = fx;
  }

  override setPixelScale(_heightPx?: number, _fovDeg?: number): void {}

  override update(_dt?: number): void {}

  override alive(): number {
    return this.fx ? this.fx.stats.alpha : 0;
  }

  override spawn(view: PlanetView, centre: THREE.Vector3, spread: number, count: number): void {
    const fx = this.fx;
    if (!fx) return;
    const c = _n.copy(centre).normalize();
    tangents(c, _t1, _t2);
    const n = fx.n(count * 0.6, 1);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * spread * 0.8;
      _d.copy(c).addScaledVector(_t1, Math.cos(a) * r).addScaledVector(_t2, Math.sin(a) * r).normalize();
      const h = view.heightAt(_d);
      const p = _d.clone().multiplyScalar(PLANET_RADIUS + Math.max(0, h) * HEIGHT_SCALE + 0.05);
      if (h < 0) fx.splash(p, _d, 4, 0.25);
      else fx.dust(p, _d, 1, 0.32, 0.9, 1.5, 0.8);
    }
  }

  override put(at: THREE.Vector3, vel: THREE.Vector3, tint: number, life: number, size: number): void {
    const fx = this.fx;
    if (!fx) return;
    if (tint === 2) {
      fx.emitAlpha({ pos: at, vel, life, size: size * 0.6, color: CHIP, ramp: RAMP.HOLD, tile: TILE.ROCK, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 10, drag: 0.8, grav: 1.2 });
    } else if (tint === 4 || tint === 6) {
      fx.emitAlpha({ pos: at, vel, life, size: size * 0.7, size1: size * 1.4, ramp: tint === 4 ? RAMP.SMOKE : RAMP.SMOKE_PALE, tile: TILE.SMOKE, rot: Math.random() * 6, drag: 1 });
    } else {
      fx.emitAlpha({ pos: at, vel, life, size: size * 0.7, size1: size * 1.3, ramp: tint === 1 ? RAMP.STEAM : RAMP.DUST, tile: TILE.DUST, rot: Math.random() * 6, spin: (Math.random() - 0.5), drag: 1 });
    }
  }

  override burst(at: THREE.Vector3, up: THREE.Vector3, count: number, tint: number, speed = 1): void {
    const fx = this.fx;
    if (!fx) return;
    const n = _n.copy(up).normalize();
    switch (tint) {
      case 1: // splash
        fx.splash(at, n, fx.n(count, 2), 0.22 * Math.max(0.6, speed));
        break;
      case 2: // wood chips: little tumbling flecks
        fx.debris(at, n, fx.n(count, 1), 1.1 * speed, 0.05, 0.7, TILE.ROCK, CHIP);
        break;
      case 3: // fire
        fx.flames(at, n, fx.n(count, 1), 0.12 * Math.max(0.7, speed), 0.5);
        break;
      case 4: // smoke
        fx.smoke(at, n, fx.n(count, 1), 0.2, 1.8, true, speed);
        break;
      case 5: // sparkle
        tangents(n, _t1, _t2);
        for (let k = 0; k < fx.n(count, 1); k++) {
          const a = Math.random() * Math.PI * 2, out = (0.3 + Math.random()) * speed;
          _v.copy(n).multiplyScalar((0.5 + Math.random()) * speed).addScaledVector(_t1, Math.cos(a) * out).addScaledVector(_t2, Math.sin(a) * out);
          fx.emitGlow({ pos: at, vel: _v, life: 0.5 + Math.random() * 0.5, size: 0.05 + Math.random() * 0.04, size1: 0.01, color: SPARKLE, ramp: RAMP.GOLD, tile: TILE.STAR, rot: Math.random() * 3, spin: 3, drag: 2, grav: 0.3, minPx: 1.5 });
        }
        break;
      case 6: // chimney smoke: pale, thin, slow
        fx.smoke(at, n, fx.n(count, 1), 0.16, 3, false, speed * 0.6);
        break;
      default: // dust
        fx.dust(at, n, fx.n(count * 0.7, 1), 0.2, speed * 0.9, 1.2);
    }
  }
}
