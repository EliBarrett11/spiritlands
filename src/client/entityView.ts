// Draws the sim's entities: Kin, trees, lodges, the Spirit Circle and the wood pile.
//
// Positions come from the sim (a face and grid coordinates); heights come
// from the displayed terrain, so units ride the land as it is sculpted. Kin
// positions are interpolated between ticks. Animation timing and the random
// starting frame are visual only and never touch the sim.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import { FACES } from '../sim/planet';
import {
  type Entity, type Kin, type Lodge, type WoodPile, KIN_HEIGHT_MILLI, TREE_HEIGHT_MILLI, CIRCLE_WIDTH_MILLI,
  LODGE_WIDTH_MILLI, KIND_CIRCLE, KIND_KIN, KIND_LODGE, KIND_TREE, KIND_WOODPILE, TREE_ORANGE, TREE_PINE,
} from '../sim/entities';
import { KIN_BUILDING, KIN_CHOPPING, KIN_HOME, KIN_IDLE, JOB_NONE, KIN_MOVING } from '../sim/kin';
import { BUILD_WORK, LODGE_HAUL } from '../sim/lodges';
import { PILE_MAX } from '../sim/woodpiles';
import { TREE_FULL } from '../sim/trees';
import { HEIGHT_SCALE, PLANET_RADIUS, type PlanetView } from './planetMesh';
import type { PackedAtlas, SpriteFrame } from './spriteAtlas';
import { cameraAngle, chooseView, VIEW_FADE_S, VIEW_NAMES } from './buildingViews';
import type { AtlasViewSet } from './assets';
import { DECAL_CONTACT, DECAL_FOOTPRINT, DECAL_HOVER, DECAL_SELECT, DECAL_SHADOW, DecalBatch, SpriteBatch } from './spriteBatch';

const TREE_SPRITES = ['tree_orange', 'tree_spirit', 'tree_pine'];
/** Sprite height by growth (stump, two young stages, grown), relative to a grown tree. */
const YOUNG_SCALE = [0.55, 0.38, 0.68, 1];
/** The frame of the chop animation where the axe bites. */
const CHOP_HIT_FRAME = 6;
/** Every sprite the game draws (packed into one atlas). */
export const SPRITE_IDS = [
  'kin_idle', 'kin_walk', 'kin_carry', 'kin_chop',
  'tree_orange', 'tree_spirit', 'tree_pine', 'stump', 'woodpile', 'spirit_circle',
  'lodge_foundation', 'lodge_half', 'lodge', 'lodge_burning',
] as const;
/** Lodge sprite width by size (a site counts as size 1). */
const LODGE_SCALE = [1, 1, 1.2, 1.4];
/** Wood pile height by logs (0..5), relative to a Kin. */
const PILE_SCALE = [0.4, 0.45, 0.6, 0.72, 0.86, 1];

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
  /** Screen positions of Kin and trees drawn this frame. */
  readonly screen: ScreenSprite[] = [];
  /** Kin chop hits this frame (world positions of the axe), for wood chips. */
  readonly chopHits: THREE.Vector3[] = [];
  /** Burning lodges this frame: base position and width, for flames and smoke. */
  readonly fires: { pos: THREE.Vector3; width: number }[] = [];
  private prev = new Map<number, THREE.Vector3>();
  private animOffset = new Map<number, number>();
  private facingLeft = new Map<number, boolean>();
  /** Eased drawn direction of each Kin (rounded path corners). */
  private smooth = new Map<number, THREE.Vector3>();
  /** Where each Kin was drawn last frame, and the ground it has covered. */
  private drawn = new Map<number, THREE.Vector3>();
  private walked = new Map<number, number>();
  private lastTime = -1;
  private lastFrame = new Map<number, number>();
  private kinPxScale: number;
  /** Stage 4c look: buildings keep a facing and switch between views (G toggles with the 4b look). */
  buildingViews = true;
  /** Last view of each building (for hysteresis), and its picture with any cross-fade. */
  private lastView = new Map<number, number>();
  private ghostFacing = -1;
  private pictures = new Map<number, { cur: Picture; prev: Picture | null; t0: number }>();
  /** Buildings and trees planted in the ground (stage 4b); false shows the old look (G key). */
  grounded = true;
  private treePxScale: number;

  constructor(private atlas: PackedAtlas, n: number) {
    this.sprites = new SpriteBatch(atlas.texture);
    this.decals = new DecalBatch();
    this.cell = (PLANET_RADIUS * Math.PI) / 2 / (n - 1);
    const kinFrame = atlas.get('kin_idle').frames[0]!;
    this.kinPxScale = ((KIN_HEIGHT_MILLI / 1000) * this.cell) / kinFrame.h;
    const tree = atlas.get('tree_orange').frames[0]!;
    this.treePxScale = ((TREE_HEIGHT_MILLI / 1000) * this.cell) / tree.h;
  }

  /** Call just before a sim step: remembers where every Kin was. */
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
  }

  private offset(id: number): number {
    let o = this.animOffset.get(id);
    if (o === undefined) {
      o = Math.random() * 8; // visual only
      this.animOffset.set(id, o);
    }
    return o;
  }

  /** World position of the ground under a direction (wading Kin sink in a little). */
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
   * node. Also adds up the ground each Kin covers, for the walk frames.
   */
  private smoothKin(id: number, dir: THREE.Vector3, dt: number): void {
    let s = this.smooth.get(id);
    if (!s) {
      this.smooth.set(id, dir.clone());
      return;
    }
    const gap = s.distanceTo(dir) * PLANET_RADIUS;
    if (gap > this.cell * 2) s.copy(dir); // jumped (new world, left a lodge): no easing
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
  ): void {
    // Hidden behind the planet?
    if (_t1.subVectors(camera.position, base).dot(base) <= 0) return;
    if (!this.project(base, camera, w, h)) return;
    const x = _ndc.x, y = _ndc.y;
    if (x < -50 || y < -50 || x > w + 50 || y > h + 50) return;
    // The sprite's tall axis, leaning toward the screen's up as in the sprite shader.
    const up = _t1.copy(base).normalize();
    const view = _lv.subVectors(camera.position, base).normalize();
    const elev = view.dot(up);
    const lean = LEAN * THREE.MathUtils.smoothstep(elev, 0.3, 0.9);
    const camUp = _lc.setFromMatrixColumn(camera.matrixWorld, 1);
    camUp.addScaledVector(view, -camUp.dot(view));
    if (camUp.lengthSq() > 1e-6) up.lerp(camUp.normalize(), lean).normalize();
    _top.copy(up).multiplyScalar(height).add(base);
    if (!this.project(_top, camera, w, h)) return;
    const top = _ndc.y;
    const px = Math.max(4, Math.hypot(_ndc.x - x, top - y));
    this.screen.push({
      id: e.id, kind: e.kind, x, y, top: Math.min(top, y - 4), halfW: (px * aspect) / 2,
      depth: camera.position.distanceTo(base),
    });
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
    this.chopHits.length = 0;
    this.fires.length = 0;
    const kinH = (KIN_HEIGHT_MILLI / 1000) * cell;
    const dt = this.lastTime < 0 ? 0 : Math.min(0.25, Math.max(0, time - this.lastTime));
    this.lastTime = time;

    for (const e of match.entities.list) {
      this.dirOf(match, e, alpha, _dir);
      if (e.kind === KIND_KIN) {
        if (e.state === KIN_HOME) continue; // inside a lodge
        this.smoothKin(e.id, _dir, dt);
        this.drawKin(match, view, e, camera, time, screenW, screenH, opts, kinH);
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
        const shadowR = cell * (e.growth === 0 ? 0.32 : 0.42 * YOUNG_SCALE[e.growth]!) * (e.species === TREE_ORANGE ? 1.1 : 1);
        const nrm = this.groundNormal(view, _dir, shadowR, _nrm);
        sprites.add(_pos, frame, height, (e.id & 1) === 1 && e.species !== TREE_PINE, hl, 0, this.grounded ? nrm : undefined);
        decals.add(_pos, shadowR, DECAL_SHADOW, 1, nrm);
        if (this.grounded) decals.add(_pos, shadowR * 0.45, DECAL_CONTACT, 0.8, nrm);
        if (e.growth === TREE_FULL) this.addScreen(e, _pos, height, frame.w / frame.h, camera, screenW, screenH);
      } else if (e.kind === KIND_CIRCLE) {
        this.groundPos(view, _dir, _pos);
        const width = (CIRCLE_WIDTH_MILLI / 1000) * cell;
        const nrm = this.groundNormal(view, _dir, width * 0.4, _nrm);
        if (this.grounded) decals.add(_pos, width * 0.4, DECAL_CONTACT, 0.6, nrm);
        decals.add(_pos, width * 0.55, DECAL_SHADOW, 0.8, nrm);
        const vs = this.buildingViews ? atlas.viewSets.get(CIRCLE_VIEW_SET) : undefined;
        let pic: Picture;
        if (vs) {
          // Trial: front view only, from every angle, drawn from higher up than the lodges.
          const v = this.pickView(view, e.id, CIRCLE_VIEW_SET, e.face, e.facing, _dir, camera);
          const frame = atlas.get(v.set).frames[0]!;
          pic = {
            set: v.set, flip: v.flip, height: (width * frame.h) / frame.w, tribe: e.tribe,
            leanRad: THREE.MathUtils.degToRad(vs.leanDeg ?? CIRCLE_LEAN_DEG),
          };
        } else {
          const frame = atlas.get('spirit_circle').frames[0]!;
          pic = { set: 'spirit_circle', flip: false, height: (width * frame.h) / frame.w };
        }
        this.drawPicture(e.id, _pos, pic, time, 0, this.grounded ? nrm : undefined);
      } else if (e.kind === KIND_WOODPILE) {
        this.drawWoodpile(view, e, _dir);
      } else if (e.kind === KIND_LODGE) {
        this.drawLodge(view, e, camera, screenW, screenH, opts.hoverLodge === e.id, time);
      }
    }
    if (opts.ghost) {
      const g = opts.ghost;
      this.groundPos(view, g.dir, _pos);
      const vs = this.buildingViews ? atlas.viewSets.get(LODGE_VIEW_SETS[1]!) : undefined;
      if (vs) {
        // The ghost shows the view its facing will have once built; turning
        // it (R) picks the view afresh, even looking straight down.
        if (this.ghostFacing !== g.facing) this.lastView.delete(GHOST_ID);
        this.ghostFacing = g.facing;
        const v = this.pickView(view, GHOST_ID, LODGE_VIEW_SETS[1]!, g.face, g.facing, g.dir, camera);
        const frame = atlas.get(v.set).frames[0]!;
        const width = this.viewSetWidth(vs);
        sprites.add(_pos, frame, (width * frame.h) / frame.w, v.flip, 0, g.ok ? 1 : 2, undefined, { tribe: 0 });
      } else {
        const frame = atlas.get('lodge').frames[0]!;
        const width = (LODGE_WIDTH_MILLI / 1000) * cell;
        sprites.add(_pos, frame, (width * frame.h) / frame.w, false, 0, g.ok ? 1 : 2);
      }
    }
  }

  /** The sprite for a lodge's stage: site, half built, finished or burning. */
  static lodgeSprite(l: Lodge): string {
    if (l.wreck) return 'lodge_burning';
    if (l.built) return 'lodge';
    return l.progress * 2 < BUILD_WORK ? 'lodge_foundation' : 'lodge_half';
  }

  /** World width of a lodge's sprite. */
  lodgeWidth(l: Lodge): number {
    return (LODGE_WIDTH_MILLI / 1000) * this.cell * LODGE_SCALE[l.built ? l.size : 1]!;
  }

  private drawLodge(
    view: PlanetView, e: Lodge, camera: THREE.PerspectiveCamera, w: number, h: number, hover: boolean,
    time: number,
  ): void {
    // New look (4c): finished lodges use their size's view set; sites and
    // burning lodges keep the old art.
    const setId = this.buildingViews && e.built && !e.wreck ? LODGE_VIEW_SETS[e.size] : undefined;
    const vs = setId ? this.atlas.viewSets.get(setId) : undefined;
    let width: number, pic: Picture;
    if (vs && setId) {
      width = this.viewSetWidth(vs);
      const v = this.pickView(view, e.id, setId, e.face, e.facing, _dir, camera);
      const frame = this.atlas.get(v.set).frames[0]!;
      pic = { set: v.set, flip: v.flip, height: (width * frame.h) / frame.w, tribe: e.tribe };
    } else {
      const frame = this.atlas.get(EntityView.lodgeSprite(e)).frames[0]!;
      width = this.lodgeWidth(e);
      pic = { set: EntityView.lodgeSprite(e), flip: false, height: (width * frame.h) / frame.w };
      this.lastView.delete(e.id);
    }
    const nrm = this.groundNormal(view, _dir, width * 0.5, _nrm);
    if (this.grounded) {
      // Planted: the base sits at the lowest ground under the footprint, so
      // on a slope no gap shows under the downhill side.
      this.lowestGround(view, _dir, width * 0.35, _pos);
      // The new domes fill their picture's width, so their base is a bit
      // smaller than the old lodge's porch-and-yard footprint.
      const pad = vs ? 0.42 : 0.46;
      if (e.built || e.wreck) this.decals.add(_pos, width * pad, DECAL_FOOTPRINT, 1, nrm);
      this.decals.add(_pos, width * (pad - 0.02), DECAL_CONTACT, 0.7, nrm);
      // The bottom edge of the picture is the lodge's near wall, so the
      // sprite stands at the near edge of the footprint (toward the camera).
      _t1.subVectors(camera.position, _pos);
      _top.copy(_pos).normalize();
      _t1.addScaledVector(_top, -_t1.dot(_top));
      if (_t1.lengthSq() > 1e-10) _pos.addScaledVector(_t1.normalize(), width * (vs ? LODGE_FRONT_VIEWS : LODGE_FRONT));
    } else {
      this.groundPos(view, _dir, _pos);
    }
    this.decals.add(_pos, width * 0.55, DECAL_SHADOW, 0.9, nrm);
    // Lodges are pale already: a light touch of highlight is enough.
    this.drawPicture(e.id, _pos, pic, time, hover ? 0.3 : 0, this.grounded ? nrm : undefined);
    if (e.wreck) this.fires.push({ pos: _pos.clone(), width });
    const frame = this.atlas.get(pic.set).frames[0]!;
    this.addScreen(e, _pos, pic.height, frame.w / frame.h, camera, w, h);
  }

  /** World width of a view set's frame: one raw art pixel is the same size in every set. */
  viewSetWidth(vs: AtlasViewSet): number {
    const ref = this.atlas.viewSets.get(LODGE_VIEW_SETS[1]!) ?? vs;
    // The small lodge's frame is as wide as the old size 1 lodge.
    const worldPerRaw = ((LODGE_WIDTH_MILLI / 1000) * this.cell) / (ref.w * ref.rawPerPx);
    return vs.w * vs.rawPerPx * worldPerRaw * vs.worldScale;
  }

  /**
   * The view of a building for this camera: front, right, back or left
   * (right mirrored), with hysteresis, keeping the last view when looking
   * straight down. Views the set lacks fall back to the front.
   */
  private pickView(
    view: PlanetView, id: number, setId: string, face: number, facing: number, dir: THREE.Vector3, camera: THREE.Camera,
  ): { set: string; flip: boolean; view: number } {
    this.groundPos(view, dir, _g1);
    const { angle, topDown } = cameraAngle(face, facing, dir, _g1, camera.position);
    const v = chooseView(angle, this.lastView.get(id) ?? -1, topDown);
    this.lastView.set(id, v);
    const name = VIEW_NAMES[v];
    const vs = this.atlas.viewSets.get(setId)!;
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
    const t = st.prev ? (time - st.t0) / VIEW_FADE_S : 1;
    if (t >= 1) st.prev = null;
    const draw = (p: Picture, fade: number, fadeOut: boolean) => {
      this.sprites.add(pos, this.atlas.get(p.set).frames[0]!, p.height, p.flip, highlight, 0, nrm, {
        fade, fadeOut, tribe: p.tribe, leanRad: p.leanRad,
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

  private drawKin(
    match: MatchState, view: PlanetView, e: Kin, camera: THREE.PerspectiveCamera,
    time: number, w: number, h: number, opts: EntityViewOptions, kinH: number,
  ): void {
    const { atlas } = this;
    const dir = _dir;
    // Wading Kin sink up to about half their height.
    this.groundPos(view, dir, _pos, -(kinH * 0.45) / HEIGHT_SCALE);
    const base = _pos;
    const prev = this.prev.get(e.id);
    const moving = !!prev && prev.distanceToSquared(positionDir(match.planet.n, e.face, e.x, e.y, _t1)) > 1e-12;

    // Facing: sprites look right; flip when moving (or chopping toward) left on screen.
    let left = this.facingLeft.get(e.id) ?? false;
    if (moving && prev) {
      // Screen motion over the whole tick. Turn only when it is mostly
      // sideways (hysteresis): walking up or down the screen with a little
      // sideways wobble, or round a corner, mustn't flicker left-right.
      const ground = PLANET_RADIUS + Math.max(0, view.heightAt(dir)) * HEIGHT_SCALE;
      const a = _top.copy(prev).multiplyScalar(ground).project(camera);
      const b = positionDir(match.planet.n, e.face, e.x, e.y, _t1).multiplyScalar(ground).project(camera);
      const dx = (b.x - a.x) * (w / h), dy = b.y - a.y;
      const turn = left ? dx > 0 : dx < 0;
      if (turn && Math.abs(dx) > FLIP_SIDEWAYS * Math.hypot(dx, dy) && Math.abs(dx) > 1e-6) left = !left;
    } else if (e.state === KIN_CHOPPING) {
      const tree = match.entities.byId.get(e.jobTree);
      if (tree) {
        const a = _top.copy(base).project(camera).x;
        const td = positionDir(match.planet.n, tree.face, tree.x, tree.y, _t1);
        const b = td.multiplyScalar(base.length()).project(camera).x;
        if (Math.abs(b - a) > 1e-5) left = b < a;
      }
    }
    this.facingLeft.set(e.id, left);

    let setId: string;
    if (moving) setId = e.carrying ? 'kin_carry' : 'kin_walk';
    else if (e.state === KIN_CHOPPING || (e.state === KIN_BUILDING && hammering(match, e))) setId = 'kin_chop';
    else setId = e.carrying ? 'kin_carry' : 'kin_idle';
    const set = atlas.get(setId);
    let frameIdx = 0;
    let height = 0;
    if (moving && set.frames.length > 1) {
      // Walk frames follow the ground covered, not the clock, so feet don't
      // slide: one cycle (two steps) per WALK_CYCLE_PX art pixels walked.
      const cycle = WALK_CYCLE_PX * this.kinPxScale;
      const walked = this.walked.get(e.id) ?? this.offset(e.id) * cycle;
      frameIdx = Math.floor((walked / cycle) * set.frames.length) % set.frames.length;
    } else if (set.frames.length > 1 && setId === 'kin_chop') {
      frameIdx = Math.floor((time + this.offset(e.id)) * (set.fps || 8)) % set.frames.length;
    }
    const frame = set.frames[frameIdx]!;
    height = frame.h * this.kinPxScale;
    if (!moving && setId !== 'kin_chop') {
      // Standing still: a slow breath (a pixel of squash and stretch).
      height *= 1 + BREATH * Math.sin((time + this.offset(e.id) * 7) * BREATH_SPEED);
    }
    const hover = opts.hoverId === e.id;
    this.sprites.add(base, frame, height, left, hover ? 1 : 0);
    this.decals.add(base, this.cell * 0.2, DECAL_SHADOW, 1, this.groundNormal(view, dir, this.cell * 0.2, _nrm));
    if (opts.selected.has(e.id)) this.decals.add(base, this.cell * 0.34, DECAL_SELECT, 1);
    else if (hover) this.decals.add(base, this.cell * 0.34, DECAL_HOVER, 1);
    this.addScreen(e, base, kinH, 0.55, camera, w, h);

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
    const full = (KIN_HEIGHT_MILLI / 1000) * this.cell;
    const height = full * PILE_SCALE[Math.max(0, Math.min(PILE_MAX, e.logs))]!;
    const p = this.groundPos(view, dir, _pos);
    const width = (height * frame.w) / frame.h;
    this.decals.add(p, width * 0.5, DECAL_SHADOW, 0.9, this.groundNormal(view, dir, width * 0.5, _nrm));
    this.sprites.add(p, frame, height, (e.id & 1) === 1);
  }

  /** World position of an entity right now (for effects and markers). */
  worldPos(match: MatchState, view: PlanetView, e: Entity, alpha: number, out = new THREE.Vector3()): THREE.Vector3 {
    this.dirOf(match, e, alpha, _dir);
    return this.groundPos(view, _dir, out);
  }

  /** Counts for the HUD. */
  static kinCounts(match: MatchState): { total: number; busy: number; idle: number; home: number } {
    let total = 0, idle = 0, home = 0;
    for (const e of match.entities.list) {
      if (e.kind !== KIND_KIN) continue;
      total++;
      if (e.state === KIN_HOME) home++;
      if (e.state === KIN_HOME) continue;
      if (e.state === KIN_IDLE || (e.state === KIN_MOVING && e.job === JOB_NONE)) idle++;
    }
    return { total, busy: total - idle - home, idle, home };
  }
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
/**
 * Art pixels a Kin moves forward over one walk cycle (two steps), measured
 * from kin_walk: the widest stance spans 19 px including a 5 px foot, so a
 * step is about 14 px.
 */
const WALK_CYCLE_PX = 28;
/** Kin face the other way only when moving at least this sideways on screen (share of their motion). */
const FLIP_SIDEWAYS = 0.35;
/** How quickly drawn Kin catch up with their path (per second); lower rounds corners more. */
const CORNER_EASE = 10;
/** Idle breathing: size of the stretch and its speed (radians per second). */
const BREATH = 0.018;
const BREATH_SPEED = 2.2;
/** View sets for lodge sizes 1 to 3 (stage 4c), and the Spirit Circle's. */
const LODGE_VIEW_SETS: readonly (string | undefined)[] = [undefined, 'lodge_s', 'lodge_m', 'lodge_l'];
const CIRCLE_VIEW_SET = 'spirit_circle_v2';
/** The circle's art is drawn from about 50 degrees up, so it leans back further than the lodges. */
const CIRCLE_LEAN_DEG = 50;
/** View-state key for the build ghost (never an entity id). */
const GHOST_ID = -2;

/** One picture of a building: the sprite set, mirrored or not, and its world height. */
interface Picture {
  set: string;
  flip: boolean;
  height: number;
  tribe?: number;
  leanRad?: number;
}

/** How far in front of a lodge's centre its front wall stands, as a share of its width. */
const LODGE_FRONT = 0.22;
/** The same for the 4c view art: the base row is the near edge of the dome's round base. */
const LODGE_FRONT_VIEWS = 0.34;
const _ga = new THREE.Vector3();
const _gb = new THREE.Vector3();
const _gd = new THREE.Vector3();
const _nrm = new THREE.Vector3();
const _lv = new THREE.Vector3();
const _lc = new THREE.Vector3();
/** Matches uLean in the sprite shader. */
const LEAN = 0.85;
