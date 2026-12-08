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
  type Entity, type Kin, type Lodge, KIN_HEIGHT_MILLI, TREE_HEIGHT_MILLI, CIRCLE_WIDTH_MILLI, WOODPILE_WIDTH_MILLI,
  LODGE_WIDTH_MILLI, KIND_CIRCLE, KIND_KIN, KIND_LODGE, KIND_TREE, KIND_WOODPILE, TREE_ORANGE, TREE_PINE,
} from '../sim/entities';
import { KIN_BUILDING, KIN_CHOPPING, KIN_HOME, KIN_IDLE, JOB_NONE, KIN_MOVING } from '../sim/kin';
import { BUILD_WORK, LODGE_HAUL } from '../sim/lodges';
import { TREE_FULL } from '../sim/trees';
import { HEIGHT_SCALE, PLANET_RADIUS, type PlanetView } from './planetMesh';
import type { PackedAtlas, SpriteFrame } from './spriteAtlas';
import { DECAL_HOVER, DECAL_SELECT, DECAL_SHADOW, DecalBatch, SpriteBatch } from './spriteBatch';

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
  ghost?: { dir: THREE.Vector3; ok: boolean } | null;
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
  private lastFrame = new Map<number, number>();
  private kinPxScale: number;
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

    for (const e of match.entities.list) {
      this.dirOf(match, e, alpha, _dir);
      if (e.kind === KIND_KIN) {
        if (e.state === KIN_HOME) continue; // inside a lodge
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
        sprites.add(_pos, frame, height, (e.id & 1) === 1 && e.species !== TREE_PINE, hl);
        const shadowR = cell * (e.growth === 0 ? 0.32 : 0.42 * YOUNG_SCALE[e.growth]!) * (e.species === TREE_ORANGE ? 1.1 : 1);
        decals.add(_pos, shadowR, DECAL_SHADOW, 1, this.groundNormal(view, _dir, shadowR, _nrm));
        if (e.growth === TREE_FULL) this.addScreen(e, _pos, height, frame.w / frame.h, camera, screenW, screenH);
      } else if (e.kind === KIND_CIRCLE) {
        this.groundPos(view, _dir, _pos);
        const frame = atlas.get('spirit_circle').frames[0]!;
        const width = (CIRCLE_WIDTH_MILLI / 1000) * cell;
        decals.add(_pos, width * 0.55, DECAL_SHADOW, 0.8);
        sprites.add(_pos, frame, (width * frame.h) / frame.w);
      } else if (e.kind === KIND_WOODPILE) {
        this.drawWoodpile(match, view, e.tribe, _dir);
      } else if (e.kind === KIND_LODGE) {
        this.drawLodge(view, e, camera, screenW, screenH, opts.hoverLodge === e.id);
      }
    }
    if (opts.ghost) {
      const g = opts.ghost;
      this.groundPos(view, g.dir, _pos);
      const frame = atlas.get('lodge').frames[0]!;
      const width = (LODGE_WIDTH_MILLI / 1000) * cell;
      sprites.add(_pos, frame, (width * frame.h) / frame.w, false, 0, g.ok ? 1 : 2);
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
  ): void {
    this.groundPos(view, _dir, _pos);
    const frame = this.atlas.get(EntityView.lodgeSprite(e)).frames[0]!;
    const width = this.lodgeWidth(e);
    const height = (width * frame.h) / frame.w;
    this.decals.add(_pos, width * 0.55, DECAL_SHADOW, 0.9, this.groundNormal(view, _dir, width * 0.5, _nrm));
    // Lodges are pale already: a light touch of highlight is enough.
    this.sprites.add(_pos, frame, height, false, hover ? 0.3 : 0);
    if (e.wreck) this.fires.push({ pos: _pos.clone(), width });
    this.addScreen(e, _pos, height, frame.w / frame.h, camera, w, h);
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
      const ground = PLANET_RADIUS + Math.max(0, view.heightAt(dir)) * HEIGHT_SCALE;
      const a = _top.copy(prev).multiplyScalar(ground).project(camera).x;
      const b = _t1.copy(dir).multiplyScalar(ground).project(camera).x;
      if (Math.abs(b - a) > 1e-5) left = b < a;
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
    if (set.frames.length > 1 && (moving || setId === 'kin_chop')) {
      frameIdx = Math.floor((time + this.offset(e.id)) * (set.fps || 8)) % set.frames.length;
    }
    const frame = set.frames[frameIdx]!;
    const height = frame.h * this.kinPxScale;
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

  private drawWoodpile(match: MatchState, view: PlanetView, tribeId: number, dir: THREE.Vector3): void {
    const tribe = match.tribes[tribeId];
    const wood = tribe ? tribe.wood : 0;
    const frame = this.atlas.get('woodpile').frames[0]!;
    const width = (WOODPILE_WIDTH_MILLI / 1000) * this.cell;
    // The pile grows in steps: small, full, then a second and a third stack.
    const scale = wood < 5 ? 0.55 : wood < 15 ? 0.8 : 1;
    const copies = wood < 40 ? 1 : wood < 100 ? 2 : 3;
    const t1 = new THREE.Vector3().crossVectors(dir, Math.abs(dir.y) < 0.9 ? _Y : _X).normalize();
    const t2 = new THREE.Vector3().crossVectors(dir, t1);
    const offsets = [[0, 0], [0.55, 0.35], [-0.45, 0.5]];
    const d = new THREE.Vector3();
    for (let k = copies - 1; k >= 0; k--) {
      const [a, b] = offsets[k]!;
      d.copy(dir).addScaledVector(t1, (a! * width) / PLANET_RADIUS).addScaledVector(t2, (b! * width) / PLANET_RADIUS).normalize();
      const p = this.groundPos(view, d, new THREE.Vector3());
      const wk = width * scale * (k === 0 ? 1 : 0.85);
      this.decals.add(p, wk * 0.5, DECAL_SHADOW, 0.9);
      this.sprites.add(p, frame, (wk * frame.h) / frame.w);
    }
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
const _ga = new THREE.Vector3();
const _gb = new THREE.Vector3();
const _gd = new THREE.Vector3();
const _nrm = new THREE.Vector3();
const _lv = new THREE.Vector3();
const _lc = new THREE.Vector3();
/** Matches uLean in the sprite shader. */
const LEAN = 0.85;
