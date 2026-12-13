// What every modelled building adds round itself, apart from the model
// (stage 11c's living layers; 11h(H): driven only by each model's anchors,
// where ModelBuildingView placed it this frame):
//
// - a contact shadow fitted to the model's footing (contactShadow.ts);
// - soft, slow smoke from `anchors.smoke` (chimneys, the Ember Lodge's roof
//   pit, the Shade Lodge's vent: a dark wisp), through the stage 11 effects
//   engine, drifting with the wind, darker at night;
// - from dusk, a warm pool of light at the doorway (`anchors.door`), under
//   each lantern (`anchors.lanterns`; cyan at the Spirit Circle) and each
//   window (`anchors.windows`), through the stage 11 dynamic light pool;
// - small flames with a flickering pool at `anchors.fire` (braziers,
//   torches; the Campfire's fire is buildingFx's own, at the same anchor).

import * as THREE from 'three';
import type { MatchState } from '../../sim/state';
import { KIND_CIRCLE, KIND_LODGE } from '../../sim/entities';
import { BT_HUT } from '../../sim/buildings';
import { PLANET_RADIUS } from '../planetMesh';
import { FOG_SEEN } from '../fogView';
import { lighting } from '../shaders';
import { RAMP, TILE } from '../fx/textures';
import type { FxEngine } from '../fx/engine';
import { plotOf, type EntityView } from '../entityView';
import { CONTACT_SHADOW, ContactShadows, modelContactSize, type ContactSize } from './contactShadow';
import { modelBuildings, placeToWorld } from './lodgeView';

/** Smoke: puffs a second per point, life (s), size at birth and at death (cells), rise and wind drift (cells a second); a dark wisp (the Shade Lodge) puffs smaller, dark grey smoke. */
export const SMOKE = { rate: 1.1, life: 5.5, size0: 0.2, size1: 0.85, rise: 0.32, wind: 0.22, turb: 0.05, nightDark: 0.55, wispGrey: 0.22, wispSize: 0.45 } as const;
/** Light pools: brightness at full night, reach (cells), flicker, when they rise (sun height at which they start and are full), and how many (the nearest, within maxDist world units of the camera). */
// 11i(3): intensity 2.2 → 3.0, reach 3 → 3.6 cells, windows 0.55 → 0.8, 10 → 16 offered (the light pool keeps the best 8 real
// and fakes the rest as ground glows); lanterns' pools sit `lanternDrop` of the way down to the ground so they reach it.
export const DOOR_POOL = { intensity: 3.0, radiusCells: 3.6, flicker: 0.12, duskStart: 0.22, duskFull: -0.06, liftCells: 0.25, max: 16, maxDist: 70, window: 0.8, lanternDrop: 0.5 } as const;
/** 11i(3): the Spirit Circle's cyan light (its altar flame, brightest; the totem's face) and the Balloon Lodge's burner (at night; some by day). */
export const SPIRIT_LIGHT = { flame: 2.0, flameDay: 0.3, face: 1.0, radiusCells: 3.8 } as const;
/** 11i(3): an empty Lodge's door and window pools, as a share of a lived-in one's. */
export const EMPTY_HUT_LIGHT = 0.5;
export const BURNER_LIGHT = { intensity: 2.4, day: 0.2, radiusCells: 2.8 } as const;
/** The small fires (tongues a second, size and life, cells/seconds; the pool under them, which burns by day too, dimmer). */
/** 11i(3): pool 1.6 → 2.4, reach 2.2 → 3 cells (the braziers and torches lit only their own post). */
export const FIRE6 = { rate: 7, size: 0.1, life: 0.5, spread: 0.04, pool: 2.4, poolDay: 0.35, radiusCells: 3, maxDist: 60 } as const;
const WARM = new THREE.Color(1.0, 0.6, 0.26);
const SPIRIT = new THREE.Color(0.35, 1.0, 0.9);
/** The wind's direction in world space (projected onto the ground wherever it blows); it veers slowly. */
const WIND_DIR = new THREE.Vector3(0.8, 0.15, 0.58).normalize();

const _p = new THREE.Vector3();
const _q = new THREE.Vector3();
const _up = new THREE.Vector3();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

export class BuildingLife {
  readonly contact = new ContactShadows();
  private pools: { pos: THREE.Vector3; colour: THREE.Color; intensity: number; d2: number; radius: number }[] = [];
  private poolCount = 0;
  private contactSizes = new Map<string, { size: ContactSize; cx: number; cz: number; scale: number }>();
  /** Counts last frame, for the perf page. */
  readonly stats = { contact: 0, smokePoints: 0, pools: 0, fires: 0 };

  /**
   * Once a frame, after EntityView drew the buildings and before the
   * effects are drawn: contact shadows, smoke, light pools and small fires.
   */
  update(match: MatchState, camera: THREE.Camera, ev: EntityView, fx: FxEngine, dt: number, time: number): void {
    this.contact.begin();
    this.stats.contact = 0;
    this.stats.smokePoints = 0;
    this.stats.pools = 0;
    this.stats.fires = 0;
    const ml = modelBuildings();
    if (!ml) { this.contact.end(); return; }
    const cell = ev.cell;
    for (const e of match.entities.list) {
      let round: boolean;
      if (e.kind === KIND_LODGE) {
        if (!e.built || e.wreck || e.dead) continue;
        round = plotOf(e.btype).round;
      } else if (e.kind === KIND_CIRCLE) {
        round = true;
      } else continue;
      if (e.tribe !== ev.localTribe && ev.known(match, e.node) < FOG_SEEN) continue;
      const mp = ml.placed.get(e.id);
      const model = mp ? ml.modelOf(mp.type) : null;
      if (!mp || !model) continue;
      if (CONTACT_SHADOW) {
        let c = this.contactSizes.get(mp.type);
        if (!c || c.scale !== mp.scale) this.contactSizes.set(mp.type, (c = { ...modelContactSize(model, mp.scale, round), scale: mp.scale }));
        this.contact.add(placeToWorld(mp, c.cx, 0, c.cz, _q), mp.up, mp.right, c.size);
        this.stats.contact++;
      }
      // 11i(3): an empty Lodge is lit too, dimmer (EMPTY_HUT_LIGHT): a village of dark houses at night did not read as home.
      const lived = e.kind === KIND_CIRCLE || e.occupants > 0 || e.queue > 0 || e.btype !== BT_HUT;
      const homeLight = lived ? 1 : EMPTY_HUT_LIGHT;
      _up.copy(mp.origin).normalize();
      const night = 1 - THREE.MathUtils.smoothstep(_up.dot(lighting.uSunDir.value), DOOR_POOL.duskFull, DOOR_POOL.duskStart);
      const a = model.anchors;
      const wisp = mp.type === 'shade_lodge';
      a.smoke.forEach((sm, k) => {
        if (mp.type === 'campfire') return; // (buildingFx puffs the Campfire's smoke with its fire)
        this.stats.smokePoints++;
        for (let m = fx.count(`${e.id}:${k}`, SMOKE.rate, dt); m > 0; m--) {
          this.puff(fx, placeToWorld(mp, sm[0], sm[1], sm[2], _p), _up, cell, time, night, wisp);
        }
      });
      // From dusk: a pool at the doorway, under each lantern and (dimmer) each window.
      if (night > 0.01) {
        const colour = mp.type === 'spirit_circle' ? SPIRIT : WARM;
        const pts: { q: readonly number[]; s: number }[] = a.lanterns.map((q) => ({ q: [q[0]!, q[1]! * DOOR_POOL.lanternDrop, q[2]!], s: 1 }));
        if (a.door) pts.unshift({ q: [a.door[0], 0.1, a.door[2] + 0.12], s: 1 });
        for (const q of a.windows) pts.push({ q, s: DOOR_POOL.window });
        pts.forEach(({ q, s }, k) => {
          const fl = 1 - DOOR_POOL.flicker + DOOR_POOL.flicker * (0.55 + 0.3 * Math.sin(time * 9.1 + e.id * 1.7 + k) + 0.15 * Math.sin(time * 23.3 + k));
          placeToWorld(mp, q[0]!, q[1]!, q[2]!, _p).addScaledVector(_up, cell * DOOR_POOL.liftCells);
          this.pool(_p, camera, colour, DOOR_POOL.intensity * night * fl * s * homeLight, DOOR_POOL.maxDist);
        });
      }
      // 11i(3): the Spirit Circle's altar flame and totem face light the floor cyan; the waiting balloon's burner glows warm.
      const ex = a.extra ?? {};
      if (mp.type === 'spirit_circle' && ex.flameCyan) {
        const fl = 0.9 + 0.1 * Math.sin(time * 5.3 + e.id);
        placeToWorld(mp, ex.flameCyan[0], ex.flameCyan[1] + 0.3, ex.flameCyan[2], _p);
        this.pool(_p, camera, SPIRIT, SPIRIT_LIGHT.flame * (SPIRIT_LIGHT.flameDay + (1 - SPIRIT_LIGHT.flameDay) * night) * fl, DOOR_POOL.maxDist, SPIRIT_LIGHT.radiusCells);
        if (ex.totemFace && night > 0.01) {
          placeToWorld(mp, ex.totemFace[0], ex.totemFace[1], ex.totemFace[2], _p);
          this.pool(_p, camera, SPIRIT, SPIRIT_LIGHT.face * night, DOOR_POOL.maxDist);
        }
      }
      if (mp.type === 'balloon_lodge' && ex.burner && !mp.hide) {
        const fl = 0.8 + 0.12 * Math.sin(time * 8.7 + e.id) + 0.08 * Math.sin(time * 21.1);
        placeToWorld(mp, ex.burner[0], ex.burner[1], ex.burner[2], _p);
        this.pool(_p, camera, WARM, BURNER_LIGHT.intensity * (BURNER_LIGHT.day + (1 - BURNER_LIGHT.day) * night) * fl, DOOR_POOL.maxDist, BURNER_LIGHT.radiusCells);
      }
      // Small flames at the braziers and torches, each with a flickering pool.
      if (mp.type !== 'campfire') {
        a.fire.forEach((q, k) => {
          placeToWorld(mp, q[0], q[1], q[2], _p);
          if (_p.distanceToSquared(camera.position) > FIRE6.maxDist * FIRE6.maxDist) return;
          this.stats.fires++;
          for (let m = fx.count(`${e.id}:f${k}`, FIRE6.rate, dt); m > 0; m--) {
            fx.flames(_p, _up, 1, FIRE6.size * cell, FIRE6.life, FIRE6.spread * cell, 1, 1.2);
          }
          const fl = 0.75 + 0.15 * Math.sin(time * 11.3 + k * 2.1 + e.id) + 0.1 * Math.sin(time * 27.1 + k);
          _q.copy(_p).addScaledVector(_up, cell * 0.15);
          this.pool(_q, camera, WARM, FIRE6.pool * (FIRE6.poolDay + (1 - FIRE6.poolDay) * night) * fl, FIRE6.maxDist, FIRE6.radiusCells);
        });
      }
    }
    // The nearest pools only: the light pool merges and fakes the rest, and
    // a crowd of far lights would swamp it.
    const pools = this.pools.slice(0, this.poolCount).sort((a, b) => a.d2 - b.d2);
    for (let k = 0; k < Math.min(pools.length, DOOR_POOL.max); k++) {
      const c = pools[k]!;
      fx.light(c.pos, c.colour, c.intensity, cell * c.radius);
    }
    this.stats.pools = Math.min(pools.length, DOOR_POOL.max);
    this.poolCount = 0;
    this.contact.end();
  }

  private pool(at: THREE.Vector3, camera: THREE.Camera, colour: THREE.Color, intensity: number, maxDist: number, radiusCells: number = DOOR_POOL.radiusCells): void {
    const d2 = at.distanceToSquared(camera.position);
    if (d2 > maxDist * maxDist) return;
    let c = this.pools[this.poolCount];
    if (!c) this.pools.push((c = { pos: new THREE.Vector3(), colour: WARM, intensity: 0, d2: 0, radius: 0 }));
    c.pos.copy(at); c.colour = colour; c.intensity = intensity; c.d2 = d2; c.radius = radiusCells;
    this.poolCount++;
  }

  /** One soft, slow puff of chimney smoke at `at`, drifting with the wind; darker at night. */
  private puff(fx: FxEngine, at: THREE.Vector3, up: THREE.Vector3, cell: number, time: number, night: number, wisp: boolean): void {
    _w.copy(WIND_DIR).applyAxisAngle(up, Math.sin(time * 0.05) * 0.6);
    _w.addScaledVector(up, -_w.dot(up));
    if (_w.lengthSq() > 1e-8) _w.normalize();
    const gust = 0.75 + 0.25 * Math.sin(time * 0.7 + at.x);
    _v.copy(up).multiplyScalar(SMOKE.rise * cell * (0.8 + Math.random() * 0.4)).addScaledVector(_w, SMOKE.wind * cell * gust);
    const dark = wisp ? SMOKE.wispGrey : 1 - SMOKE.nightDark * night;
    const sz = wisp ? SMOKE.wispSize : 1;
    fx.emitAlpha({
      pos: at, vel: _v, life: SMOKE.life * (0.8 + Math.random() * 0.4),
      size: SMOKE.size0 * sz * cell * (0.8 + Math.random() * 0.4), size1: SMOKE.size1 * sz * cell * (0.8 + Math.random() * 0.5),
      color: new THREE.Color(dark, dark, dark), ramp: RAMP.SMOKE_PALE, tile: Math.random() < 0.5 ? TILE.SMOKE : TILE.SMOKE2,
      rot: Math.random() * 6.28, spin: (Math.random() - 0.5) * 0.25, drag: 0.15, grav: 0, turb: SMOKE.turb * cell,
      ground: PLANET_RADIUS * 0.9,
    });
  }
}
