// Stage 11c (relief): what the Relief and Shapes looks add round every
// finished building, apart from the building itself:
//
// - Upgrade 5, contact shadows (contactShadow.ts), with UPGRADES.contact.
// - Upgrade 4, the living layers that are part C's (UPGRADES.living):
//   - soft, slow smoke from the manifest's `living.smoke` points
//     (chimneys, roof lanterns, the Ember Lodge's chimney ring), through
//     the stage 11 effects engine, drifting with the wind, darker at night;
//   - a warm pool of light at each `living.glowLights` doorway, through
//     the stage 11 dynamic light pool, rising at dusk with a flicker.
//
// The points are proxy-local raw pixels (x right, y up, z toward the
// painted viewer; origin at the footprint's middle on the ground). They are
// placed as the building is drawn:
//   - Shapes: the 3D rule part B uses. The origin is the footprint's middle
//     at the lowest ground under it, y along the ground normal, z along the
//     building's drawn facing (its door side; turned by the Follow rule in
//     Follow), x = y cross z, one raw pixel = the building's world width
//     per raw pixel.
//   - Relief: the point's pixel on the relief's picture plane (the painted
//     projection of the contract: screen up = y cos(a) - z sin(a)), so the
//     smoke leaves the chimney the relief shows.
//
// Stage 11e (C): in Shapes the v6 buildings (proxy/shapesView.ts) bring their
// own points, from B's proxy `anchors` (proxy units, the same frame):
// `smoke` (Ember pit, Shade vent, lodge smoke holes), `pools` (lanterns and
// doorways: warm, or cyan at the Spirit Circle) and `fires` (the Ember pit
// and vents, braziers, the War Lodge's gate torches: small stage 11 flames
// with a flickering pool). The contact shadow takes the proxy's footprint
// (round, rect, U or long; contactShadow.ts contactShadowSize6).

import * as THREE from 'three';
import type { MatchState } from '../../sim/state';
import { KIND_CIRCLE, KIND_LODGE } from '../../sim/entities';
import { BT_HUT } from '../../sim/buildings';
import type { Atlas } from '../assets';
import type { PlanetView } from '../planetMesh';
import { PLANET_RADIUS } from '../planetMesh';
import { FOG_SEEN } from '../fogView';
import { facingVector } from '../buildingViews';
import { FX_POINTS } from '../buildingFx';
import { lighting } from '../shaders';
import { RAMP, TILE } from '../fx/textures';
import type { FxEngine } from '../fx/engine';
import { GROUNDED_LEAN_DEG } from '../spriteBatch';
import {
  BUILDING_ART, CIRCLE_SPLIT_FAMILY, buildingDir, familyOf, type BuildingFamily, type EntityView,
} from '../entityView';
import { drawScaleOf } from '../buildingScale'; // 11f(Z)
import { UPGRADES, getLook } from '../buildings3d'; // 11f(K): getTurning gone (Follow removed)
import { CONTACT_SHADOW, ContactShadows, contactShadowSize, contactShadowSize6 } from './contactShadow';
import { placementAt, type ReliefView } from './reliefView'; // 11f(K): followFacing no longer needed here
import { SHAPES_FLAT_IN_GAME, type ShapePlacement, type ShapesView } from '../proxy/shapesView';
import { modelBuildings, placeToWorld } from '../model/lodgeView'; // 11g(G)

/** One living point, proxy-local raw pixels. */
export interface LivingPoint {
  x: number;
  y: number;
  z: number;
  /** Smoke: puffs a second scale (1 = SMOKE.rate). */
  rate?: number;
  /** What it is (from the manifest); a 'dark' one (the Shade Lodge's wisp) puffs dark smoke. */
  what?: string;
  /** Light: 'warm' (doorways) or 'spirit' (turquoise). */
  colour?: string;
}
export interface Living {
  smoke: LivingPoint[];
  glowLights: LivingPoint[];
  /** Stage 11e: small flames (v6 shapes only). */
  fires?: LivingPoint[];
}

/** The raw block of an atlas building entry (stage 11c contract section 1), if the pipeline wrote it. */
interface RawBlock { w: number; h: number; crop: [number, number, number, number]; anchorX: number; anchorRow: number; angleDeg?: number }

/** Smoke: puffs a second per point at rate 1, life (s), size at birth and at death (cells), rise and wind drift (cells a second); a 'dark' point (the Shade Lodge's wisp) puffs smaller, dark grey smoke. */
export const SMOKE = { rate: 1.1, life: 5.5, size0: 0.2, size1: 0.85, rise: 0.32, wind: 0.22, turb: 0.05, nightDark: 0.55, wispGrey: 0.22, wispSize: 0.45 } as const;
/** Doorway pools: brightness at full night, reach (cells), flicker, when they rise (sun height at which they start and are full), and how many (the nearest, within maxDist world units of the camera). */
export const DOOR_POOL = { intensity: 2.2, radiusCells: 3, flicker: 0.12, duskStart: 0.22, duskFull: -0.06, liftCells: 0.25, max: 10, maxDist: 70 } as const;
/** Stage 11e: the small fires (tongues a second, size and life, cells/seconds; the pool under them, which burns by day too, dimmer). */
export const FIRE6 = { rate: 7, size: 0.1, life: 0.5, spread: 0.04, pool: 1.6, poolDay: 0.35, radiusCells: 2.2, maxDist: 60 } as const;
const WARM = new THREE.Color(1.0, 0.6, 0.26);
const SPIRIT = new THREE.Color(0.35, 1.0, 0.9);
/** The wind's direction in world space (projected onto the ground wherever it blows); it veers slowly. */
const WIND_DIR = new THREE.Vector3(0.8, 0.15, 0.58).normalize();

/**
 * Fallback living points (until the art pipeline's `living` lists reach the
 * atlas): stage 9b's measured smoke points (buildingFx FX_POINTS, fractions
 * of the picture) lifted to proxy-local space on the building's middle
 * plane (z 0), and a doorway pool at the front wall's foot.
 */
export const FALLBACK_LIVING: Record<string, { smoke: readonly (readonly [number, number])[]; door: boolean }> = {
  lodge: { smoke: [FX_POINTS.hutSmoke], door: true },
  spear_lodge: { smoke: [], door: true },
  ember_lodge: { smoke: [FX_POINTS.emberPit], door: true },
  truth_lodge: { smoke: [], door: true },
  shade_lodge: { smoke: [], door: true },
};

/** The picture measurements a living point is placed by. */
export interface PictureFrame {
  /** Processed frame size and anchor (pixels from the left and from the top). */
  w: number;
  h: number;
  anchor: [number, number];
  rawPerPx: number;
  /** The painted camera's look-down angle (radians). */
  angle: number;
  /** How far in front of the footprint's middle the picture's bottom edge lies (frame pixels). */
  frontPx: number;
  raw?: RawBlock;
}

/** A proxy-local point's place in the picture: fractions of the frame from the left and from the top. */
export function livingToFrame(p: LivingPoint, f: PictureFrame, out: { fx: number; fy: number }): { fx: number; fy: number } {
  const up = p.y * Math.cos(f.angle) - p.z * Math.sin(f.angle);
  if (f.raw) {
    const [x0, y0, x1, y1] = f.raw.crop;
    out.fx = (p.x + f.raw.anchorX - x0) / (x1 - x0);
    out.fy = (f.raw.anchorRow - up - y0) / (y1 - y0);
    return out;
  }
  const centreRow = f.anchor[1] - f.frontPx * Math.sin(f.angle);
  out.fx = (f.anchor[0] + p.x / f.rawPerPx) / f.w;
  out.fy = (centreRow - up / f.rawPerPx) / f.h;
  return out;
}

/** The inverse, for a picture point on the plane at depth z (proxy-local raw px). */
export function frameToLiving(fx: number, fy: number, z: number, f: PictureFrame): LivingPoint {
  const centreRow = f.anchor[1] - f.frontPx * Math.sin(f.angle);
  const up = (centreRow - fy * f.h) * f.rawPerPx;
  return { x: (fx * f.w - f.anchor[0]) * f.rawPerPx, y: (up + z * Math.sin(f.angle)) / Math.cos(f.angle), z };
}

/** The living points of a building picture: the atlas's (from the manifest), else the fallback. */
export function livingOf(atlas: Atlas | null, id: string, fam: BuildingFamily, f: PictureFrame): Living {
  const given = (atlas?.views?.[id] as { living?: Partial<Living> } | undefined)?.living;
  if (given && (given.smoke || given.glowLights)) return { smoke: given.smoke ?? [], glowLights: given.glowLights ?? [] };
  const fb = FALLBACK_LIVING[id];
  if (!fb) return { smoke: [], glowLights: [] };
  const rawPerCell = ((BUILDING_ART[fam.finished]?.structPx ?? f.w) / fam.cells) * f.rawPerPx;
  const frontZ = (fam.footprint[1] / 2) * rawPerCell;
  return {
    smoke: fb.smoke.map(([fx, fy]) => ({ ...frameToLiving(fx, fy, 0, f), rate: 1 })),
    glowLights: fb.door ? [{ x: 0, y: rawPerCell * 0.25, z: frontZ, colour: 'warm' }] : [],
  };
}

const _c = new THREE.Vector3();
const _n = new THREE.Vector3();
const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _up = new THREE.Vector3();
const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _frac = { fx: 0, fy: 0 };

export class BuildingLife {
  readonly contact = new ContactShadows();
  /** Stage 11c: B's Shapes view (set by game.ts), for where the living points sit on a proxy. */
  shapes: ShapesView | null = null;
  private shapePlace: ShapePlacement = { origin: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(), fwd: new THREE.Vector3(), scale: 1, sx: 1, sy: 1 };
  private pools: { pos: THREE.Vector3; colour: THREE.Color; intensity: number; d2: number }[] = [];
  private poolCount = 0;
  private living = new Map<string, Living>();
  private living6 = new Map<string, Living>();
  private frames = new Map<string, PictureFrame>();
  /** Counts last frame, for the perf page. */
  readonly stats = { contact: 0, smokePoints: 0, pools: 0, fires: 0 };

  constructor(private atlas: Atlas | null) {}

  /** The picture measurements of a building's finished picture (null if it isn't in the atlas). */
  frameOf(fam: BuildingFamily): PictureFrame | null {
    let f = this.frames.get(fam.finished);
    if (f) return f;
    const vs = this.atlas?.views?.[fam.finished] as
      | { w: number; h: number; anchor: [number, number]; rawPerPx: number; raw?: RawBlock; leanDeg?: number | null }
      | undefined;
    if (!vs) return null;
    const meas = BUILDING_ART[fam.finished];
    const structPx = meas?.structPx ?? vs.w;
    const frontPx = meas?.frontPx ?? ((fam.frontCells ?? 0.6) * structPx) / fam.cells;
    const angleDeg = vs.raw?.angleDeg ?? fam.leanDeg ?? GROUNDED_LEAN_DEG;
    f = { w: vs.w, h: vs.h, anchor: vs.anchor, rawPerPx: vs.rawPerPx, angle: (angleDeg * Math.PI) / 180, frontPx, raw: vs.raw };
    this.frames.set(fam.finished, f);
    return f;
  }

  livingFor(fam: BuildingFamily): Living {
    let l = this.living.get(fam.finished);
    if (!l) {
      const f = this.frameOf(fam);
      l = f ? livingOf(this.atlas, fam.finished, fam, f) : { smoke: [], glowLights: [] };
      this.living.set(fam.finished, l);
    }
    return l;
  }

  /** Stage 11e: a v6 shape's living points, from B's proxy anchors. */
  living6For(t: NonNullable<ReturnType<ShapesView['type']>>): Living {
    let l = this.living6.get(t.id);
    if (!l) {
      const a = t.proxy.anchors ?? {};
      const pt = (q: readonly unknown[]) => ({ x: q[0] as number, y: q[1] as number, z: q[2] as number });
      l = {
        smoke: (a.smoke ?? []).map((q) => ({ ...pt(q), rate: 1, what: t.id === 'shade_lodge' ? 'dark wisp' : undefined })),
        glowLights: (a.pools ?? []).map((q) => ({ ...pt(q), colour: q[3] === 'cyan' ? 'spirit' : 'warm' })),
        fires: (a.fires ?? []).map(pt),
      };
      this.living6.set(t.id, l);
    }
    return l;
  }

  /**
   * Once a frame, after EntityView (and the relief) drew the buildings and
   * before the effects are drawn: contact shadows, smoke and doorway pools.
   */
  update(
    match: MatchState, view: PlanetView, camera: THREE.Camera, ev: EntityView, relief: ReliefView | null, fx: FxEngine,
    dt: number, time: number,
  ): void {
    this.contact.begin();
    this.stats.contact = 0;
    this.stats.smokePoints = 0;
    this.stats.pools = 0;
    this.stats.fires = 0;
    const look = getLook();
    const contactOn = look !== 'flat' && CONTACT_SHADOW && UPGRADES.contact;
    const livingOn = look !== 'flat' && UPGRADES.living;
    // 11g(G): modelled buildings keep their contact shadow, smoke and light pools in every look.
    const ml = ev.lodgeModelled() ? modelBuildings() : null;
    if (!contactOn && !livingOn && !ml) { this.contact.end(); return; }
    const cell = ev.cell;
    const n = match.planet.n;
    for (const e of match.entities.list) {
      let fam: BuildingFamily;
      if (e.kind === KIND_LODGE) {
        if (!e.built || e.wreck || e.dead) continue;
        if (e.tribe !== ev.localTribe && ev.known(match, e.node) < FOG_SEEN) continue;
        fam = familyOf(e.btype);
        buildingDir(n, e.face, e.gi, e.gj, e.btype, e.facing, _dir);
      } else if (e.kind === KIND_CIRCLE) {
        if (e.tribe !== ev.localTribe && ev.known(match, e.node) < FOG_SEEN) continue;
        fam = CIRCLE_SPLIT_FAMILY;
        ev.dirOf(match, e, 1, _dir); // (the circle is drawn at its own position)
      } else continue;
      // 11g(G): a modelled building, where the model view placed it this frame; its anchors drive the effects.
      const mp = ml && e.kind === KIND_LODGE ? ml.placed.get(e.id) : undefined;
      const model = mp ? ml!.modelOf(mp.type) : null;
      if (mp && model) {
        if (CONTACT_SHADOW && UPGRADES.contact) {
          this.contact.add(mp.origin, mp.up, mp.right, contactShadowSize6({ shape: 'round', r: ml!.contactR(mp.type) }, mp.scale, fam, cell));
          this.stats.contact++;
        }
        const lit = e.kind === KIND_LODGE && (e.occupants > 0 || e.queue > 0 || e.btype !== BT_HUT);
        if (!UPGRADES.living || !lit) continue;
        _up.copy(mp.origin).normalize();
        const night = 1 - THREE.MathUtils.smoothstep(_up.dot(lighting.uSunDir.value), DOOR_POOL.duskFull, DOOR_POOL.duskStart);
        // Smoke from the model's smoke anchors (in Flat, buildingFx puffs it, and lights the door).
        const flat = look === 'flat';
        const a = model.anchors;
        a.smoke.forEach((sm, k) => {
          if (flat) return;
          this.stats.smokePoints++;
          for (let m = fx.count(`${e.id}:${k}`, SMOKE.rate, dt); m > 0; m--) {
            this.puff(fx, placeToWorld(mp, sm[0], sm[1], sm[2], _p), _up, cell, time, night, false);
          }
        });
        // From dusk: a pool at the doorway and one under each lantern (anchors.door, anchors.lanterns).
        if (night > 0.01) {
          const pts: (readonly [number, number, number])[] = [...a.lanterns];
          if (a.door && !flat) pts.unshift([a.door[0], 0.1, a.door[2] + 0.12]);
          pts.forEach((q, k) => {
            const fl = 1 - DOOR_POOL.flicker + DOOR_POOL.flicker * (0.55 + 0.3 * Math.sin(time * 9.1 + e.id * 1.7 + k) + 0.15 * Math.sin(time * 23.3 + k));
            placeToWorld(mp, q[0], q[1], q[2], _p).addScaledVector(_up, cell * DOOR_POOL.liftCells);
            const d2 = _p.distanceToSquared(camera.position);
            if (d2 > DOOR_POOL.maxDist * DOOR_POOL.maxDist) return;
            let c = this.pools[this.poolCount];
            if (!c) this.pools.push((c = { pos: new THREE.Vector3(), colour: WARM, intensity: 0, d2: 0 }));
            c.pos.copy(_p); c.colour = WARM; c.intensity = DOOR_POOL.intensity * night * fl; c.d2 = d2;
            this.poolCount++;
          });
        }
        continue;
      }
      if (look === 'flat') continue; // 11g(G): (the loop runs in Flat only for Modelled Lodges)
      const facing = e.facing;
      // Placement: the footprint's middle at the lowest ground, the ground normal, the drawn facing.
      ev.lowestGround(view, _dir, fam.cells * cell * 0.35, _c);
      ev.groundNormal(view, _dir, fam.cells * cell * 0.5, _n);
      _up.copy(_c).normalize();
      const placed = look === 'relief' ? relief?.placed.get(e.id) : undefined;
      // Shapes: the proxy's own placement (B's ShapesView), so smoke and lights sit on the shape as drawn.
      const t = look === 'shapes' && this.shapes && !SHAPES_FLAT_IN_GAME.includes(fam.finished) && this.shapes.ready(fam.finished)
        ? this.shapes.lib.get(fam.finished) : undefined;
      const art = BUILDING_ART[fam.finished];
      const ks = drawScaleOf(fam.finished); // 11f(Z): drawn smaller than the footprint, as drawBuilding draws it
      const shaped = t && art
        ? this.shapes!.placement(t, _c, _n, facingVector(e.face, facing, _up, _f), camera, (fam.cells * cell * ks) / art.structPx, art.frontPx, 1, 1, this.shapePlace)
        : undefined;
      if (placed) {
        _f.copy(placed.facing);
      } else if (shaped) {
        _f.copy(shaped.fwd);
      } else {
        facingVector(e.face, facing, _up, _f); // 11f(K): no Follow turning
      }
      // Onto the slope: the facing along the ground, and the side axis.
      _f.addScaledVector(_n, -_f.dot(_n)).normalize();
      _r.crossVectors(_n, _f).normalize();
      if (contactOn) {
        // 11f(R): under the shape as drawn (its origin, moved by ShapesView's line-up), not the sim's footprint middle.
        this.contact.add(shaped && t ? shaped.origin : _c, _n, _r, shaped && t ? contactShadowSize6(t.proxy.footprint, shaped.scale, fam, cell * ks) : contactShadowSize(fam, cell * ks)); // 11f(Z): cell × ks
        this.stats.contact++;
      }
      if (!livingOn || (e.kind !== KIND_LODGE && !shaped)) continue;
      const lit = e.kind !== KIND_LODGE || e.occupants > 0 || e.queue > 0 || e.btype !== BT_HUT;
      if (!lit) continue;
      const liv = shaped && t ? this.living6For(t) : this.livingFor(fam);
      const f = this.frameOf(fam);
      if (!f) continue;
      const perRaw = (fam.cells * cell * ks) / (BUILDING_ART[fam.finished]?.structPx ?? f.w) / f.rawPerPx;
      const place = (p: LivingPoint, out: THREE.Vector3) => {
        if (placed) {
          livingToFrame(p, f, _frac);
          return placementAt(placed, _frac.fx, _frac.fy, out);
        }
        if (shaped) {
          const k = shaped.scale;
          return out.copy(shaped.origin).addScaledVector(shaped.right, p.x * k * shaped.sx).addScaledVector(shaped.up, p.y * k * shaped.sy)
            .addScaledVector(shaped.fwd, p.z * k * shaped.sx);
        }
        return out.copy(_c).addScaledVector(_r, p.x * perRaw).addScaledVector(_n, p.y * perRaw).addScaledVector(_f, p.z * perRaw);
      };
      const night = 1 - THREE.MathUtils.smoothstep(_up.dot(lighting.uSunDir.value), DOOR_POOL.duskFull, DOOR_POOL.duskStart);
      liv.smoke.forEach((p, k) => {
        this.stats.smokePoints++;
        const key = `${e.id}:${k}`;
        for (let m = fx.count(key, SMOKE.rate * (p.rate ?? 1), dt); m > 0; m--) {
          this.puff(fx, place(p, _p), _up, cell, time, night, p.what?.includes('dark') ?? false);
        }
      });
      liv.glowLights.forEach((p, k) => {
        if (night <= 0.01) return;
        const fl = 1 - DOOR_POOL.flicker + DOOR_POOL.flicker * (0.55 + 0.3 * Math.sin(time * 9.1 + e.id * 1.7 + k) + 0.15 * Math.sin(time * 23.3 + k));
        place(p, _p).addScaledVector(_up, cell * DOOR_POOL.liftCells);
        const d2 = _p.distanceToSquared(camera.position);
        if (d2 > DOOR_POOL.maxDist * DOOR_POOL.maxDist) return;
        let c = this.pools[this.poolCount];
        if (!c) this.pools.push((c = { pos: new THREE.Vector3(), colour: WARM, intensity: 0, d2: 0 }));
        c.pos.copy(_p); c.colour = p.colour === 'spirit' ? SPIRIT : WARM; c.intensity = DOOR_POOL.intensity * night * fl; c.d2 = d2;
        this.poolCount++;
      });
      // Stage 11e: small flames at the pits, vents, braziers and torches, each with a flickering pool.
      liv.fires?.forEach((p, k) => {
        place(p, _p);
        const d2 = _p.distanceToSquared(camera.position);
        if (d2 > FIRE6.maxDist * FIRE6.maxDist) return;
        this.stats.fires++;
        for (let m = fx.count(`${e.id}:f${k}`, FIRE6.rate, dt); m > 0; m--) {
          fx.flames(_p, _up, 1, FIRE6.size * cell, FIRE6.life, FIRE6.spread * cell, 1, 1.2);
        }
        const fl = 0.75 + 0.15 * Math.sin(time * 11.3 + k * 2.1 + e.id) + 0.1 * Math.sin(time * 27.1 + k);
        let c = this.pools[this.poolCount];
        if (!c) this.pools.push((c = { pos: new THREE.Vector3(), colour: WARM, intensity: 0, d2: 0 }));
        c.pos.copy(_p).addScaledVector(_up, cell * 0.15); c.colour = WARM;
        c.intensity = FIRE6.pool * (FIRE6.poolDay + (1 - FIRE6.poolDay) * night) * fl; c.d2 = d2;
        this.poolCount++;
      });
    }
    // The nearest pools only: the light pool merges and fakes the rest, and
    // a crowd of far doorway lights would swamp it.
    const pools = this.pools.slice(0, this.poolCount).sort((a, b) => a.d2 - b.d2);
    for (let k = 0; k < Math.min(pools.length, DOOR_POOL.max); k++) {
      const c = pools[k]!;
      fx.light(c.pos, c.colour, c.intensity, cell * DOOR_POOL.radiusCells);
    }
    this.stats.pools = Math.min(pools.length, DOOR_POOL.max);
    this.poolCount = 0;
    this.contact.end();
  }

  /** One soft, slow puff of chimney smoke at `at`, drifting with the wind; darker at night. */
  private puff(fx: FxEngine, at: THREE.Vector3, up: THREE.Vector3, cell: number, time: number, night: number, wisp: boolean): void {
    // The wind along the ground here, veering slowly with time.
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
