// Draws the sim's entities: Kin, the Spiritcaller, Wanderers, trees, lodges,
// the Spirit Circle and wood piles, all with the v3 (2.5D) art.
//
// Positions come from the sim (a face and grid coordinates); heights come
// from the displayed terrain, so units ride the land as it is sculpted. Unit
// positions are interpolated between ticks. Animation timing and the random
// starting frame are visual only and never touch the sim.
//
// Units and trees are billboards facing the camera with their base pinned to
// the ground. Buildings lie leaned back 55 degrees (the angle the art is
// drawn from) on a pad decal drawn in code.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import { FACES } from '../sim/planet';
import {
  type Entity, type Kin, type Lodge, type WoodPile, KIN_HEIGHT_MILLI, TREE_HEIGHT_MILLI, CIRCLE_WIDTH_MILLI,
  KIND_CIRCLE, KIND_KIN, KIND_LODGE, KIND_TREE, KIND_WOODPILE, ROLE_CALLER, ROLE_KIN, ROLE_WANDERER, TREE_ORANGE, TREE_PINE,
} from '../sim/entities';
import {
  KIN_BUILDING, KIN_CASTING, KIN_CHOPPING, KIN_DEAD, KIN_DYING, KIN_HOME, KIN_IDLE, KIN_PRAYING, KIN_THROWN, JOB_NONE,
  KIN_MOVING,
} from '../sim/kin';
import { BUILD_WORK, LODGE_HAUL } from '../sim/lodges';
import { PILE_MAX } from '../sim/woodpiles';
import { TREE_FULL } from '../sim/trees';
import { CAST_FRAME_TICKS, CONVERT_TICKS, DEATH_TICKS, MAX_HP, THROW_TICKS } from '../sim/spirit';
import { HEIGHT_SCALE, PLANET_RADIUS, type PlanetView } from './planetMesh';
import type { PackedAtlas, SpriteFrame } from './spriteAtlas';
import { cameraAngle, chooseView, facingVector, VIEW_FADE_S, VIEW_NAMES } from './buildingViews';
import {
  DECAL_ARROW, DECAL_CONTACT, DECAL_FLAGSTONE, DECAL_FOOTPRINT, DECAL_HOVER, DECAL_SELECT, DECAL_SHADOW, DecalBatch,
  SpriteBatch,
} from './spriteBatch';

const TREE_SPRITES = ['tree_orange', 'tree_spirit', 'tree_pine'];
/** Sprite height by growth (stump, two young stages, grown), relative to a grown tree. */
const YOUNG_SCALE = [0.5, 0.38, 0.68, 1];
/** The frame of the chop animation where the axe bites. */
const CHOP_HIT_FRAME = 6;
/** Every sprite and animation the game draws (buildings come in as view sets). */
export const SPRITE_IDS = [
  'kin_idle', 'kin_walk', 'kin_carry', 'kin_chop', 'kin_pray', 'kin_death',
  'spiritcaller_idle', 'spiritcaller_walk', 'spiritcaller_cast', 'spiritcaller_death',
  'spearbearer_idle', 'spearbearer_walk', 'spearbearer_attack', 'spearbearer_death',
  'wanderer_idle', 'tree_orange', 'tree_spirit', 'tree_pine', 'stump', 'woodpile',
] as const;
/** Wood pile height by logs (0..5), relative to a Kin. */
const PILE_SCALE = [0.4, 0.45, 0.6, 0.72, 0.86, 1];

// --- building sizes

/** Every lodge reserves a 3 x 3 cell square (its 3 x 3 grid points and half a cell around them). */
export const LODGE_FOOTPRINT_CELLS = 3;
/** Share of the footprint's width a lodge's main structure fills, by size. */
export const LODGE_FILL = [0, 0.7, 0.85, 1.0] as const;
/** The Spear Lodge's footprint, in cells (long side across the picture). */
export const SPEAR_FOOTPRINT: readonly [number, number] = [4, 2];
/** The pad decal: share of the footprint it covers. */
const PAD_FILL = 0.96;

/**
 * Measurements of each building picture, in its own pixels: the width of
 * its main structure (the dome, the longhouse, or the pad for a bare site),
 * and how far in front of the footprint's centre its bottom edge lies (half
 * the depth of its base). Stages of one building are scaled so their main
 * structures match. Measured by eye from the art; tune with ?debug=stages.
 */
export const BUILDING_ART: Record<string, { structPx: number; frontPx: number }> = {
  lodge_s: { structPx: 195, frontPx: 84 },
  lodge_m: { structPx: 250, frontPx: 108 },
  lodge_l: { structPx: 254, frontPx: 92 },
  lodge_site: { structPx: 230, frontPx: 104 },
  lodge_s_frame: { structPx: 188, frontPx: 96 },
  lodge_m_frame: { structPx: 255, frontPx: 124 },
  lodge_l_frame: { structPx: 250, frontPx: 116 },
  lodge_s_charred: { structPx: 192, frontPx: 92 },
  lodge_m_charred: { structPx: 255, frontPx: 120 },
  lodge_l_charred: { structPx: 250, frontPx: 116 },
  spear_lodge: { structPx: 358, frontPx: 70 },
  spear_lodge_site: { structPx: 350, frontPx: 80 },
  spear_lodge_frame: { structPx: 358, frontPx: 78 },
  spear_lodge_charred: { structPx: 358, frontPx: 74 },
  spirit_circle: { structPx: 218, frontPx: 96 },
};

/** The pictures of one building's stages. */
export interface BuildingFamily {
  finished: string;
  site: string;
  frame: string;
  charred: string;
  /** World width of the main structure, in cells. */
  cells: number;
  /** Footprint in cells (across, deep). */
  footprint: readonly [number, number];
}

export const LODGE_FAMILIES: readonly BuildingFamily[] = [1, 2, 3].map((size) => {
  const k = ['', 's', 'm', 'l'][size]!;
  return {
    finished: `lodge_${k}`, site: 'lodge_site', frame: `lodge_${k}_frame`, charred: `lodge_${k}_charred`,
    cells: LODGE_FOOTPRINT_CELLS * LODGE_FILL[size]!, footprint: [LODGE_FOOTPRINT_CELLS, LODGE_FOOTPRINT_CELLS] as const,
  };
});
export const SPEAR_FAMILY: BuildingFamily = {
  finished: 'spear_lodge', site: 'spear_lodge_site', frame: 'spear_lodge_frame', charred: 'spear_lodge_charred',
  cells: SPEAR_FOOTPRINT[0] * 0.95, footprint: SPEAR_FOOTPRINT,
};
/** A bare site's pad is as wide as the footprint's pad. */
const SITE_CELLS = LODGE_FOOTPRINT_CELLS * PAD_FILL;

/** The picture and world width (cells, of its main structure) for a lodge's current stage. */
export function lodgeStage(l: Lodge): { art: string; cells: number } {
  const fam = LODGE_FAMILIES[Math.max(0, Math.min(2, l.size - 1))]!;
  if (l.wreck) return { art: fam.charred, cells: fam.cells };
  if (l.built) return { art: fam.finished, cells: fam.cells };
  if (l.progress * 2 < BUILD_WORK) return { art: fam.site, cells: SITE_CELLS };
  return { art: fam.frame, cells: fam.cells };
}

/** Where a sprite ended up on screen this frame, for picking. */
export interface ScreenSprite {
  id: number;
  kind: number;
  /** Screen pixels: feet position and top. */
  x: number;
  y: number;
  top: number;
  halfW: number;
  /** Distance from the camera (for picking the front-most). */
  depth: number;
}

/** A health bar or conversion ring to draw over a unit (screen pixels). */
export interface UnitBar {
  x: number;
  y: number;
  /** Health left, 0..1 (1: no bar). */
  hp: number;
  /** Conversion progress 0..1, or -1. */
  convert: number;
  caller: boolean;
}

export interface EntityViewOptions {
  selected: ReadonlySet<number>;
  hoverId: number;
  /** Tree to highlight as a chop target, or -1. */
  targetTree: number;
  /** A lodge being placed: where, and whether the spot is valid. */
  ghost?: { dir: THREE.Vector3; ok: boolean; face: number; facing: number } | null;
  /** Lodge under the cursor (highlighted), or -1. */
  hoverLodge?: number;
}

/** Unit direction of a sim position (face + 16.16 grid coordinates). */
export function positionDir(n: number, face: number, x: number, y: number, out: THREE.Vector3): THREE.Vector3 {
  const f = FACES[face]!;
  const H = n - 1;
  const a = (2 * x) / 65536 - H;
  const b = (2 * y) / 65536 - H;
  return out.set(
    f.n[0] * H + f.u[0] * a + f.v[0] * b,
    f.n[1] * H + f.u[1] * a + f.v[1] * b,
    f.n[2] * H + f.u[2] * a + f.v[2] * b,
  ).normalize();
}

const _dir = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _top = new THREE.Vector3();
const _ndc = new THREE.Vector3();
const _t1 = new THREE.Vector3();

export class EntityView {
  readonly sprites: SpriteBatch;
  readonly decals: DecalBatch;
  /** World size of one grid step. */
  readonly cell: number;
  /** Screen positions of units, trees and buildings drawn this frame. */
  readonly screen: ScreenSprite[] = [];
  /** Health bars and conversion rings this frame. */
  readonly bars: UnitBar[] = [];
  /** Kin chop hits this frame (world positions of the axe), for wood chips. */
  readonly chopHits: THREE.Vector3[] = [];
  /** Burning lodges this frame: base position and width, for flames and smoke. */
  readonly fires: { pos: THREE.Vector3; width: number }[] = [];
  private prev = new Map<number, THREE.Vector3>();
  private animOffset = new Map<number, number>();
  private facingLeft = new Map<number, boolean>();
  /** Eased drawn direction of each unit (rounded path corners). */
  private smooth = new Map<number, THREE.Vector3>();
  /** Where each unit was drawn last frame, and the ground it has covered. */
  private drawn = new Map<number, THREE.Vector3>();
  private walked = new Map<number, number>();
  /** When each Kin started praying (seconds), for the kneel-down frames. */
  private prayStart = new Map<number, number>();
  private lastTime = -1;
  private lastFrame = new Map<number, number>();
  private kinPxScale: number;
  private treePxScale: number;
  /** Last view of each building (for hysteresis), and its picture with any cross-fade. */
  private lastView = new Map<number, number>();
  private pictures = new Map<number, { cur: Picture; prev: Picture | null; t0: number }>();

  constructor(private atlas: PackedAtlas, n: number) {
    this.sprites = new SpriteBatch(atlas.texture);
    this.decals = new DecalBatch();
    this.cell = (PLANET_RADIUS * Math.PI) / 2 / (n - 1);
    const kinFrame = atlas.get('kin_idle').frames[0]!;
    this.kinPxScale = ((KIN_HEIGHT_MILLI / 1000) * this.cell) / kinFrame.h;
    const tree = atlas.get('tree_orange').frames[0]!;
    this.treePxScale = ((TREE_HEIGHT_MILLI / 1000) * this.cell) / tree.h;
  }

  /** Call just before a sim step: remembers where every unit was. */
  snapshot(match: MatchState): void {
    const n = match.planet.n;
    for (const e of match.entities.list) {
      if (e.kind !== KIND_KIN) continue;
      let v = this.prev.get(e.id);
      if (!v) this.prev.set(e.id, (v = new THREE.Vector3()));
      positionDir(n, e.face, e.x, e.y, v);
    }
  }

  /** Forgets everything (new world). */
  reset(): void {
    this.prev.clear();
    this.facingLeft.clear();
    this.lastFrame.clear();
    this.smooth.clear();
    this.lastView.clear();
    this.pictures.clear();
    this.drawn.clear();
    this.walked.clear();
    this.prayStart.clear();
  }

  private offset(id: number): number {
    let o = this.animOffset.get(id);
    if (o === undefined) {
      o = Math.random() * 8; // visual only
      this.animOffset.set(id, o);
    }
    return o;
  }

  /** World position of the ground under a direction (wading units sink in a little). */
  groundPos(view: PlanetView, dir: THREE.Vector3, out: THREE.Vector3, minHeight = 0): THREE.Vector3 {
    const h = Math.max(minHeight, view.heightAt(dir));
    return out.copy(dir).multiplyScalar(PLANET_RADIUS + h * HEIGHT_SCALE);
  }

  /**
   * Ground normal around a direction, from the displayed heights a radius
   * `r` (world units) away: shadows lie along the slope.
   */
  groundNormal(view: PlanetView, dir: THREE.Vector3, r: number, out: THREE.Vector3): THREE.Vector3 {
    const t1 = _n1.crossVectors(dir, Math.abs(dir.y) < 0.9 ? _Y : _X).normalize();
    const t2 = _n2.crossVectors(dir, t1);
    const p0 = this.groundPos(view, dir, _g0);
    const step = r / PLANET_RADIUS;
    const pa = this.groundPos(view, _gd.copy(dir).addScaledVector(t1, step).normalize(), _ga);
    const pb = this.groundPos(view, _gd.copy(dir).addScaledVector(t2, step).normalize(), _gb);
    pa.sub(p0);
    pb.sub(p0);
    out.crossVectors(pa, pb);
    if (out.lengthSq() < 1e-12) return out.copy(dir);
    out.normalize();
    if (out.dot(dir) < 0) out.negate();
    return out;
  }

  /** Ground position under `dir`, lowered to the lowest ground within `r` around it. */
  lowestGround(view: PlanetView, dir: THREE.Vector3, r: number, out: THREE.Vector3): THREE.Vector3 {
    this.groundPos(view, dir, out);
    let low = out.length();
    const t1 = _n1.crossVectors(dir, Math.abs(dir.y) < 0.9 ? _Y : _X).normalize();
    const t2 = _n2.crossVectors(dir, t1);
    const step = r / PLANET_RADIUS;
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      _gd.copy(dir).addScaledVector(t1, Math.cos(a) * step).addScaledVector(t2, Math.sin(a) * step).normalize();
      low = Math.min(low, this.groundPos(view, _gd, _g0).length());
    }
    return out.setLength(low);
  }

  /**
   * Rounds off path corners: the drawn position eases toward the sim's
   * (interpolated) position instead of following its sharp turns at every
   * node. Also adds up the ground each unit covers, for the walk frames.
   */
  private smoothKin(id: number, dir: THREE.Vector3, dt: number): void {
    let s = this.smooth.get(id);
    if (!s) {
      this.smooth.set(id, dir.clone());
      return;
    }
    const gap = s.distanceTo(dir) * PLANET_RADIUS;
    if (gap > this.cell * 2) s.copy(dir); // jumped (new world, left a lodge, respawned): no easing
    else s.lerp(dir, 1 - Math.exp(-dt * CORNER_EASE)).normalize();
    const before = this.walked.get(id) ?? this.offset(id) * WALK_CYCLE_PX * this.kinPxScale;
    const moved = (this.drawn.get(id)?.distanceTo(s) ?? 0) * PLANET_RADIUS;
    this.walked.set(id, before + moved);
    let d = this.drawn.get(id);
    if (!d) this.drawn.set(id, (d = new THREE.Vector3()));
    d.copy(s);
    dir.copy(s);
  }

  /** Interpolated direction of an entity. */
  dirOf(match: MatchState, e: Entity, alpha: number, out: THREE.Vector3): THREE.Vector3 {
    positionDir(match.planet.n, e.face, e.x, e.y, out);
    if (e.kind === KIND_KIN) {
      const p = this.prev.get(e.id);
      if (p) out.lerpVectors(p, out, alpha).normalize();
    }
    return out;
  }

  private project(p: THREE.Vector3, camera: THREE.Camera, w: number, h: number): boolean {
    _ndc.copy(p).project(camera);
    if (_ndc.z > 1) return false;
    _ndc.x = (_ndc.x * 0.5 + 0.5) * w;
    _ndc.y = (-_ndc.y * 0.5 + 0.5) * h;
    return true;
  }

  private addScreen(
    e: Entity, base: THREE.Vector3, height: number, aspect: number,
    camera: THREE.PerspectiveCamera, w: number, h: number,
  ): ScreenSprite | null {
    // Hidden behind the planet?
    if (_t1.subVectors(camera.position, base).dot(base) <= 0) return null;
    if (!this.project(base, camera, w, h)) return null;
    const x = _ndc.x, y = _ndc.y;
    if (x < -50 || y < -50 || x > w + 50 || y > h + 50) return null;
    // The sprite's tall axis, leaning toward the screen's up as in the sprite shader.
    const up = _t1.copy(base).normalize();
    const view = _lv.subVectors(camera.position, base).normalize();
    const elev = view.dot(up);
    const lean = LEAN * THREE.MathUtils.smoothstep(elev, 0.3, 0.9);
    const camUp = _lc.setFromMatrixColumn(camera.matrixWorld, 1);
    camUp.addScaledVector(view, -camUp.dot(view));
    if (camUp.lengthSq() > 1e-6) up.lerp(camUp.normalize(), lean).normalize();
    _top.copy(up).multiplyScalar(height).add(base);
    if (!this.project(_top, camera, w, h)) return null;
    const top = _ndc.y;
    const px = Math.max(4, Math.hypot(_ndc.x - x, top - y));
    const s: ScreenSprite = {
      id: e.id, kind: e.kind, x, y, top: Math.min(top, y - 4), halfW: (px * aspect) / 2,
      depth: camera.position.distanceTo(base),
    };
    this.screen.push(s);
    return s;
  }

  /** Rebuilds every instance for this frame. */
  update(
    match: MatchState, view: PlanetView, camera: THREE.PerspectiveCamera,
    alpha: number, time: number, screenW: number, screenH: number, opts: EntityViewOptions,
  ): void {
    const { sprites, decals, atlas, cell } = this;
    sprites.begin();
    decals.begin();
    this.screen.length = 0;
    this.bars.length = 0;
    this.chopHits.length = 0;
    this.fires.length = 0;
    const kinH = (KIN_HEIGHT_MILLI / 1000) * cell;
    const dt = this.lastTime < 0 ? 0 : Math.min(0.25, Math.max(0, time - this.lastTime));
    this.lastTime = time;

    for (const e of match.entities.list) {
      this.dirOf(match, e, alpha, _dir);
      if (e.kind === KIND_KIN) {
        if (e.state === KIN_HOME || e.state === KIN_DEAD) continue; // inside a lodge, or waiting to respawn
        this.smoothKin(e.id, _dir, dt);
        this.drawKin(match, view, e, camera, time, alpha, screenW, screenH, opts, kinH);
      } else if (e.kind === KIND_TREE) {
        this.groundPos(view, _dir, _pos);
        let frame: SpriteFrame;
        let height: number;
        if (e.growth === 0) {
          frame = atlas.get('stump').frames[0]!;
          height = frame.h * this.treePxScale * YOUNG_SCALE[0]!;
        } else {
          frame = atlas.get(TREE_SPRITES[e.species] ?? 'tree_orange').frames[0]!;
          height = frame.h * this.treePxScale * YOUNG_SCALE[e.growth]!;
        }
        const hl = opts.targetTree === e.id ? 1 : 0;
        const shadowR = cell * (e.growth === 0 ? 0.3 : 0.45 * YOUNG_SCALE[e.growth]!) * (e.species === TREE_ORANGE ? 1.1 : 1);
        const nrm = this.groundNormal(view, _dir, shadowR, _nrm);
        sprites.add(_pos, frame, height, (e.id & 1) === 1 && e.species !== TREE_PINE, hl, 0, nrm);
        decals.add(_pos, shadowR, DECAL_SHADOW, 1, nrm);
        decals.add(_pos, shadowR * 0.45, DECAL_CONTACT, 0.8, nrm);
        if (e.growth === TREE_FULL) this.addScreen(e, _pos, height, frame.w / frame.h, camera, screenW, screenH);
      } else if (e.kind === KIND_CIRCLE) {
        const width = (CIRCLE_WIDTH_MILLI / 1000) * cell;
        this.groundPos(view, _dir, _pos);
        const nrm = this.groundNormal(view, _dir, width * 0.5, _nrm);
        decals.add(_pos, width * 0.56, DECAL_FLAGSTONE, 1, nrm);
        this.drawBuilding(view, e.id, _dir, 'spirit_circle', width / cell, e.face, e.facing, camera, time, {
          tribe: e.tribe, shadow: 0.5,
        });
      } else if (e.kind === KIND_WOODPILE) {
        this.drawWoodpile(view, e, _dir);
      } else if (e.kind === KIND_LODGE) {
        this.drawLodge(view, e, camera, screenW, screenH, opts.hoverLodge === e.id, time);
      }
    }
    if (opts.ghost) this.drawGhost(view, opts.ghost, camera, time);
  }

  /**
   * Draws one building picture standing on the footprint centred at `dir`:
   * planted at the lowest ground under it, its bottom edge at the front of
   * the base (toward the camera), leaned back like the art. Returns the
   * sprite's base position and world height.
   */
  drawBuilding(
    view: PlanetView, id: number, dir: THREE.Vector3, art: string, cells: number, face: number, facing: number,
    camera: THREE.Camera, time: number,
    o: { tribe?: number; highlight?: number; ghost?: number; shadow?: number; crossfade?: boolean } = {},
  ): { pos: THREE.Vector3; width: number; height: number; set: string } {
    const { cell } = this;
    const meas = BUILDING_ART[art] ?? { structPx: 200, frontPx: 90 };
    const v = this.pickView(view, id, art, face, facing, dir, camera);
    const frame = this.atlas.get(v.set).frames[0]!;
    const perPx = (cells * cell) / meas.structPx;
    const width = frame.w * perPx;
    const height = frame.h * perPx;
    const nrm = this.groundNormal(view, dir, cells * cell * 0.5, _bn);
    this.lowestGround(view, dir, cells * cell * 0.35, _bp);
    if (o.shadow) this.decals.add(_bp, cells * cell * o.shadow, DECAL_SHADOW, 0.85, nrm);
    this.decals.add(_bp, cells * cell * 0.44, DECAL_CONTACT, 0.6, nrm);
    // The bottom edge of the picture is the front of the building's base:
    // toward the viewer along the camera's view (as the sprite shader faces it).
    _t1.setFromMatrixColumn(camera.matrixWorld, 1).negate();
    _top.copy(_bp).normalize();
    _t1.addScaledVector(_top, -_t1.dot(_top));
    if (_t1.lengthSq() > 1e-10) _bp.addScaledVector(_t1.normalize(), meas.frontPx * perPx);
    const pic: Picture = { set: v.set, flip: v.flip, height, tribe: o.tribe };
    if (o.ghost) {
      this.sprites.add(_bp, frame, height, v.flip, 0, o.ghost, nrm, { tribe: o.tribe ?? 0, grounded: true });
    } else if (o.crossfade === false) {
      this.sprites.add(_bp, frame, height, v.flip, o.highlight ?? 0, 0, nrm, { tribe: o.tribe, grounded: true });
    } else {
      this.drawPicture(id, _bp, pic, time, o.highlight ?? 0, nrm);
    }
    return { pos: _bp, width, height, set: v.set };
  }

  /** Pad decal for a footprint of (across, deep) cells, under a building. */
  drawPad(view: PlanetView, dir: THREE.Vector3, footprint: readonly [number, number], camera: THREE.Camera): void {
    const r = (footprint[1] * this.cell * PAD_FILL) / 2;
    const nrm = this.groundNormal(view, dir, r, _nrm);
    this.groundPos(view, dir, _pos);
    if (footprint[0] === footprint[1]) {
      this.decals.add(_pos, r, DECAL_FOOTPRINT, 1, nrm);
      return;
    }
    // A long pad lies across the picture, like the long building drawn on it.
    const right = _lc.setFromMatrixColumn(camera.matrixWorld, 0);
    this.decals.add(_pos, r, DECAL_FOOTPRINT, 1, nrm, right, footprint[0] / footprint[1]);
  }

  /** Draws a lodge at its current stage, on its pad. */
  private drawLodge(
    view: PlanetView, e: Lodge, camera: THREE.PerspectiveCamera, w: number, h: number, hover: boolean, time: number,
  ): void {
    const stage = lodgeStage(e);
    this.drawPad(view, _dir, [LODGE_FOOTPRINT_CELLS, LODGE_FOOTPRINT_CELLS], camera);
    const b = this.drawBuilding(view, e.id, _dir, stage.art, stage.cells, e.face, e.facing, camera, time, {
      tribe: e.tribe, highlight: hover ? 0.3 : 0, shadow: 0.55,
    });
    if (e.wreck) this.fires.push({ pos: b.pos.clone(), width: b.width });
    const frame = this.atlas.get(b.set).frames[0]!;
    this.addScreen(e, b.pos, b.height * 0.6, frame.w / frame.h / 0.6, camera, w, h);
  }

  /** The build ghost: a see-through small lodge, and an arrow on the ground for its door. */
  private drawGhost(
    view: PlanetView, g: { dir: THREE.Vector3; ok: boolean; face: number; facing: number }, camera: THREE.Camera,
    time: number,
  ): void {
    const fam = LODGE_FAMILIES[0]!;
    this.drawBuilding(view, GHOST_ID, g.dir, fam.finished, fam.cells, g.face, g.facing, camera, time, {
      ghost: g.ok ? 1 : 2, tribe: 0,
    });
    // The door arrow, just outside the footprint on the door side.
    facingVector(g.face, g.facing, g.dir, _fv);
    const off = (LODGE_FOOTPRINT_CELLS * 0.5 + 0.45) * this.cell / PLANET_RADIUS;
    _gd.copy(g.dir).addScaledVector(_fv, off).normalize();
    this.groundPos(view, _gd, _pos);
    const nrm = this.groundNormal(view, _gd, this.cell * 0.4, _nrm);
    this.decals.add(_pos, this.cell * 0.42, DECAL_ARROW, 1, nrm, _fv);
  }

  /**
   * The view of a building for this camera: front, right, back or left
   * (right mirrored), with hysteresis, keeping the last view when looking
   * straight down. The v3 art has only a front view, so for now every angle
   * shows the front; views added to the manifest are picked up here.
   */
  private pickView(
    view: PlanetView, id: number, setId: string, face: number, facing: number, dir: THREE.Vector3, camera: THREE.Camera,
  ): { set: string; flip: boolean; view: number } {
    const vs = this.atlas.viewSets.get(setId);
    if (!vs) return { set: setId, flip: false, view: 0 };
    if (Object.keys(vs.views).length === 1 && Object.keys(vs.mirrored).length === 0) {
      return { set: `${setId}.front`, flip: false, view: 0 };
    }
    this.groundPos(view, dir, _g1);
    const { angle, topDown } = cameraAngle(face, facing, dir, _g1, camera.position);
    const v = chooseView(angle, this.lastView.get(id) ?? -1, topDown);
    this.lastView.set(id, v);
    const name = VIEW_NAMES[v];
    if (vs.views[name]) return { set: `${setId}.${name}`, flip: false, view: v };
    const src = vs.mirrored[name];
    if (src && vs.views[src]) return { set: `${setId}.${src}`, flip: true, view: v };
    return { set: `${setId}.front`, flip: false, view: v };
  }

  /**
   * Draws a building's picture, cross-fading (dithered) from the last one
   * when it changes: a new view, a new size or a new stage.
   */
  private drawPicture(
    id: number, pos: THREE.Vector3, pic: Picture, time: number, highlight: number, nrm?: THREE.Vector3,
  ): void {
    let st = this.pictures.get(id);
    if (!st) this.pictures.set(id, (st = { cur: pic, prev: null, t0: -1 }));
    else if (st.cur.set !== pic.set || st.cur.flip !== pic.flip) {
      st.prev = st.cur;
      st.t0 = time;
    }
    st.cur = pic;
    const t = st.prev ? (time - st.t0) / STAGE_FADE_S : 1;
    if (t >= 1) st.prev = null;
    const draw = (p: Picture, fade: number, fadeOut: boolean) => {
      this.sprites.add(pos, this.atlas.get(p.set).frames[0]!, p.height, p.flip, highlight, 0, nrm, {
        fade, fadeOut, tribe: p.tribe, grounded: true,
      });
    };
    if (st.prev) {
      const f = Math.max(0, Math.min(1, t));
      draw(st.prev, f, true);
      draw(pic, f, false);
    } else {
      draw(pic, 1, false);
    }
  }

  /** Uploads this frame's instances (after any extra decals were added). */
  finish(): void {
    this.sprites.end();
    this.decals.end();
  }

  /** The sprite set and frame for a unit this frame. */
  private unitFrame(
    match: MatchState, e: Kin, moving: boolean, time: number, alpha: number,
  ): { setId: string; frameIdx: number } {
    const caller = e.role === ROLE_CALLER;
    const wanderer = e.role === ROLE_WANDERER;
    const prefix = caller ? 'spiritcaller' : 'kin';
    if (e.state === KIN_DYING) {
      const set = this.atlas.get(`${prefix}_death`);
      const t = (DEATH_TICKS - e.timer + alpha) / DEATH_TICKS;
      return { setId: `${prefix}_death`, frameIdx: Math.min(set.frames.length - 1, Math.floor(t * set.frames.length)) };
    }
    if (caller && e.state === KIN_CASTING) {
      const n = this.atlas.get('spiritcaller_cast').frames.length;
      return { setId: 'spiritcaller_cast', frameIdx: Math.min(n - 1, Math.floor((e.castTimer + alpha) / CAST_FRAME_TICKS)) };
    }
    if (wanderer) return { setId: 'wanderer_idle', frameIdx: 0 };
    if (e.state === KIN_THROWN) return { setId: `${prefix}_idle`, frameIdx: 0 };
    if (e.state === KIN_PRAYING) {
      // Kneel down once (frames 0-3), then loop the raised hands (4-7).
      let t0 = this.prayStart.get(e.id);
      if (t0 === undefined) this.prayStart.set(e.id, (t0 = time));
      const f = Math.floor((time - t0) * PRAY_FPS);
      return { setId: 'kin_pray', frameIdx: f < 4 ? f : 4 + ((f - 4) % 4) };
    }
    this.prayStart.delete(e.id);
    if (moving) {
      const setId = caller ? 'spiritcaller_walk' : e.carrying ? 'kin_carry' : 'kin_walk';
      const n = this.atlas.get(setId).frames.length;
      // Walk frames follow the ground covered, not the clock, so feet don't
      // slide: one cycle (two steps) per WALK_CYCLE_PX art pixels walked.
      const cycle = WALK_CYCLE_PX * this.kinPxScale;
      const walked = this.walked.get(e.id) ?? this.offset(e.id) * cycle;
      return { setId, frameIdx: Math.floor((walked / cycle) * n) % n };
    }
    if (!caller && (e.state === KIN_CHOPPING || (e.state === KIN_BUILDING && hammering(match, e)))) {
      const n = this.atlas.get('kin_chop').frames.length;
      return { setId: 'kin_chop', frameIdx: Math.floor((time + this.offset(e.id)) * 8) % n };
    }
    return { setId: caller ? 'spiritcaller_idle' : e.carrying ? 'kin_carry' : 'kin_idle', frameIdx: 0 };
  }

  private drawKin(
    match: MatchState, view: PlanetView, e: Kin, camera: THREE.PerspectiveCamera,
    time: number, alpha: number, w: number, h: number, opts: EntityViewOptions, kinH: number,
  ): void {
    const { atlas } = this;
    const dir = _dir;
    // Wading units sink up to about half their height.
    this.groundPos(view, dir, _pos, -(kinH * 0.45) / HEIGHT_SCALE);
    const base = _pos;
    const ground = _kg.copy(base);
    const prev = this.prev.get(e.id);
    const moving = e.state !== KIN_THROWN && e.state !== KIN_DYING && !!prev &&
      prev.distanceToSquared(positionDir(match.planet.n, e.face, e.x, e.y, _t1)) > 1e-12;

    // Facing: sprites look right; flip when moving (or working toward) left on screen.
    let left = this.facingLeft.get(e.id) ?? false;
    const faceToward = (td: THREE.Vector3) => {
      const a = _top.copy(base).project(camera).x;
      const b = td.multiplyScalar(base.length()).project(camera).x;
      if (Math.abs(b - a) > 1e-5) left = b < a;
    };
    if (moving && prev) {
      // Screen motion over the whole tick. Turn only when it is mostly
      // sideways (hysteresis): walking up or down the screen with a little
      // sideways wobble, or round a corner, mustn't flicker left-right.
      const gr = PLANET_RADIUS + Math.max(0, view.heightAt(dir)) * HEIGHT_SCALE;
      const a = _top.copy(prev).multiplyScalar(gr).project(camera);
      const b = positionDir(match.planet.n, e.face, e.x, e.y, _t1).multiplyScalar(gr).project(camera);
      const dx = (b.x - a.x) * (w / h), dy = b.y - a.y;
      const turn = left ? dx > 0 : dx < 0;
      if (turn && Math.abs(dx) > FLIP_SIDEWAYS * Math.hypot(dx, dy) && Math.abs(dx) > 1e-6) left = !left;
    } else if (e.state === KIN_CHOPPING) {
      const tree = match.entities.byId.get(e.jobTree);
      if (tree) faceToward(positionDir(match.planet.n, tree.face, tree.x, tree.y, _t1));
    } else if (e.state === KIN_CASTING && e.spellNode >= 0) {
      faceToward(nodeDir(match, e.spellNode, _t1));
    } else if (e.state === KIN_PRAYING) {
      const tribe = match.tribes[e.tribe];
      if (tribe) faceToward(nodeDir(match, tribe.homeNode, _t1));
    }
    this.facingLeft.set(e.id, left);

    const { setId, frameIdx } = this.unitFrame(match, e, moving, time, alpha);
    const frame = atlas.get(setId).frames[frameIdx] ?? atlas.get(setId).frames[0]!;
    const scale = e.role === ROLE_CALLER ? CALLER_SCALE : 1;
    let height = frame.h * this.kinPxScale * scale;
    const still = !moving && setId !== 'kin_chop' && e.state !== KIN_DYING && e.state !== KIN_CASTING && e.state !== KIN_PRAYING;
    if (still) {
      // Standing still: a slow breath (a pixel of squash and stretch).
      height *= 1 + BREATH * Math.sin((time + this.offset(e.id) * 7) * BREATH_SPEED);
    }
    const up = _ku.copy(dir);
    if (e.state === KIN_THROWN) {
      // Thrown: an arc through the air.
      const t = THREE.MathUtils.clamp((THROW_TICKS - e.timer + alpha) / THROW_TICKS, 0, 1);
      base.addScaledVector(up, Math.sin(Math.PI * t) * this.cell * THROW_ARC_CELLS);
    } else if (e.role === ROLE_WANDERER && moving) {
      // Wanderers have a single pose: walking is a bob and a sway.
      const ph = (this.walked.get(e.id) ?? 0) / (WALK_CYCLE_PX * this.kinPxScale) * Math.PI * 2;
      base.addScaledVector(up, Math.abs(Math.sin(ph)) * kinH * 0.06);
      const right = _lc.setFromMatrixColumn(camera.matrixWorld, 0);
      base.addScaledVector(right, Math.sin(ph * 0.5) * kinH * 0.04);
    }
    const hover = opts.hoverId === e.id;
    const nrm = this.groundNormal(view, dir, this.cell * 0.2, _nrm);
    this.sprites.add(base, frame, height, left, hover ? 1 : 0, 0, nrm);
    const shadowR = this.cell * (e.role === ROLE_CALLER ? 0.26 : 0.2);
    this.decals.add(ground, shadowR, DECAL_SHADOW, e.state === KIN_THROWN ? 0.6 : 1, nrm);
    if (opts.selected.has(e.id)) this.decals.add(ground, this.cell * 0.36 * scale, DECAL_SELECT, 1);
    else if (hover) this.decals.add(ground, this.cell * 0.36 * scale, DECAL_HOVER, 1);
    const s = e.state === KIN_DYING ? null : this.addScreen(e, base, kinH * scale, 0.55, camera, w, h);

    // Health bars over the hurt, conversion rings over Wanderers being won over.
    if (s) {
      const max = MAX_HP[e.role] ?? 100;
      const convert = e.role === ROLE_WANDERER && e.convert > 0 ? Math.min(1, (e.convert + alpha) / CONVERT_TICKS) : -1;
      if (e.hp < max || convert >= 0) this.bars.push({ x: s.x, y: s.top, hp: e.hp / max, convert, caller: e.role === ROLE_CALLER });
    }

    // Wood chips when the axe bites.
    if (setId === 'kin_chop' && e.state === KIN_CHOPPING) {
      const last = this.lastFrame.get(e.id);
      if (frameIdx === CHOP_HIT_FRAME && last !== CHOP_HIT_FRAME) {
        const tree = match.entities.byId.get(e.jobTree);
        if (tree) {
          const td = positionDir(match.planet.n, tree.face, tree.x, tree.y, new THREE.Vector3());
          const hit = base.clone().lerp(td.multiplyScalar(base.length()), 0.6);
          hit.addScaledVector(dir, kinH * 0.25);
          this.chopHits.push(hit);
        }
      }
      this.lastFrame.set(e.id, frameIdx);
    } else {
      this.lastFrame.delete(e.id);
    }
  }

  /** A small pile of logs: about Kin height when full, smaller in steps as it empties. */
  private drawWoodpile(view: PlanetView, e: WoodPile, dir: THREE.Vector3): void {
    const frame = this.atlas.get('woodpile').frames[0]!;
    const full = (KIN_HEIGHT_MILLI / 1000) * this.cell * 0.9;
    const height = full * PILE_SCALE[Math.max(0, Math.min(PILE_MAX, e.logs))]!;
    const p = this.groundPos(view, dir, _pos);
    const width = (height * frame.w) / frame.h;
    const nrm = this.groundNormal(view, dir, width * 0.5, _nrm);
    this.decals.add(p, width * 0.5, DECAL_SHADOW, 0.9, nrm);
    this.sprites.add(p, frame, height, (e.id & 1) === 1, 0, 0, nrm);
  }

  /** World position of an entity right now (for effects and markers). */
  worldPos(match: MatchState, view: PlanetView, e: Entity, alpha: number, out = new THREE.Vector3()): THREE.Vector3 {
    this.dirOf(match, e, alpha, _dir);
    return this.groundPos(view, _dir, out);
  }

  /** Counts of the tribe's Kin for the HUD. */
  static kinCounts(match: MatchState, tribe = 0): { total: number; busy: number; idle: number; home: number; praying: number } {
    let total = 0, idle = 0, home = 0, praying = 0;
    for (const e of match.entities.list) {
      if (e.kind !== KIND_KIN || e.role !== ROLE_KIN || e.tribe !== tribe) continue;
      total++;
      if (e.state === KIN_HOME) home++;
      if (e.state === KIN_PRAYING) praying++;
      if (e.state === KIN_HOME) continue;
      if (e.state === KIN_IDLE || (e.state === KIN_MOVING && e.job === JOB_NONE)) idle++;
    }
    return { total, busy: total - idle - home, idle, home, praying };
  }
}

/** Unit direction of a graph node. */
function nodeDir(match: MatchState, u: number, out: THREE.Vector3): THREE.Vector3 {
  const n = match.planet.n;
  const g = match.graph.g0[u]!;
  const face = Math.floor(g / (n * n));
  const rem = g - face * n * n;
  const j = Math.floor(rem / n);
  return positionDir(n, face, (rem - j * n) * 65536, j * 65536, out);
}

/** Whether a Kin at a building site is hammering (levelling or building), not waiting for wood. */
function hammering(match: MatchState, kin: Kin): boolean {
  const site = match.entities.byId.get(kin.site);
  return !!site && site.kind === KIND_LODGE && !site.built && site.phase !== LODGE_HAUL;
}

const _X = new THREE.Vector3(1, 0, 0);
const _Y = new THREE.Vector3(0, 1, 0);
const _n1 = new THREE.Vector3();
const _n2 = new THREE.Vector3();
const _g0 = new THREE.Vector3();
const _g1 = new THREE.Vector3();
const _bp = new THREE.Vector3();
const _bn = new THREE.Vector3();
const _fv = new THREE.Vector3();
const _kg = new THREE.Vector3();
const _ku = new THREE.Vector3();
/**
 * Art pixels a unit moves forward over one walk cycle (two steps), measured
 * from kin_walk.
 */
const WALK_CYCLE_PX = 30;
/** Units face the other way only when moving at least this sideways on screen (share of their motion). */
const FLIP_SIDEWAYS = 0.35;
/** How quickly drawn units catch up with their path (per second); lower rounds corners more. */
const CORNER_EASE = 10;
/** Idle breathing: size of the stretch and its speed (radians per second). */
const BREATH = 0.018;
const BREATH_SPEED = 2.2;
/** The Spiritcaller stands a little taller than her Kin. */
const CALLER_SCALE = 1.18;
/** Prayer animation speed (frames per second). */
const PRAY_FPS = 5;
/** Height of a thrown unit's arc, in cells. */
const THROW_ARC_CELLS = 1.1;
/** Cross-fade time when a building's picture changes (a new stage or size). */
const STAGE_FADE_S = Math.max(VIEW_FADE_S, 0.35);
/** View-state key for the build ghost (never an entity id). */
const GHOST_ID = -2;

/** One picture of a building: the sprite set, mirrored or not, and its world height. */
interface Picture {
  set: string;
  flip: boolean;
  height: number;
  tribe?: number;
}

const _ga = new THREE.Vector3();
const _gb = new THREE.Vector3();
const _gd = new THREE.Vector3();
const _nrm = new THREE.Vector3();
const _lv = new THREE.Vector3();
const _lc = new THREE.Vector3();
/** Matches uLean in the sprite shader. */
const LEAN = 0.85;
