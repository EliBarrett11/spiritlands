// Stage 12: the Night Raptor, drawn in code (not with the Kin art): a huge
// translucent spirit bird made of light and feathers. Every feather is a
// quad with a procedural vane (shaft, barbs, a bright rim), merged into one
// mesh per wing part; the body and head are fresnel shells; eyes are bright
// glows. It flies a few cells up, following the sim's unit: flapping when it
// travels, soaring round its prey when it waits, sweeping its wings back and
// stooping when it dives (a screech flash: a burst of light and rings), with
// trails from its wingtips and a bird-shaped shadow on the ground under it.
// When its time ends or it dies it fades in a burst of feathers and light.
// Visual only; the sim's unit (ROLE_RAPTOR) is the truth.

import * as THREE from 'three';
import type { MatchState } from '../sim/state';
import type { SimEvent } from '../sim/kin';
import { KIND_KIN, isRaptor, type Kin, ROLE_RAPTOR } from '../sim/entities';
import { KIN_MOVING } from '../sim/kin';
import { PLANET_RADIUS, type PlanetView } from './planetMesh';
import type { EntityView } from './entityView';
import { FOG_SEEN } from './fogView';
import { tangents, type FxEngine } from './fx/engine';
import { RAMP, TILE } from './fx/textures';
import { RIBBON_SPIRIT, type Ribbon } from './fx/ribbons';
import { fxClock } from './fx/particles';
import type { SpellShow } from './spellShow';

/** Wingspan (cells), how high it flies (cells over the ground or the sea), how long a dive lasts (s). */
export const RAPTOR_SPAN_CELLS = 4.6;
const FLY_CELLS = 2.8;
const DIVE_S = 0.85;
/** When in the dive it strikes (fraction). */
const STRIKE_AT = 0.42;
const FADE_IN_S = 0.9;
const FADE_OUT_S = 1.1;

const BASE = new THREE.Color(0.32, 0.36, 0.95);
const TIP = new THREE.Color(0.78, 0.9, 1.0);
const RIM = new THREE.Color(0.75, 0.55, 1.0);
const VIOLET = new THREE.Color(0.62, 0.48, 1.0);
const PALE = new THREE.Color(0.85, 0.92, 1.0);
const EYE = new THREE.Color(0.9, 1.0, 1.0);

interface Feather { x: number; z: number; ang: number; len: number; wid: number; y: number; span: number }

/** One mesh of feathers: a quad each (u along the feather, v across), with how far out along the wing it sits. */
function featherGeometry(list: Feather[]): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], span: number[] = [], idx: number[] = [];
  for (const f of list) {
    const dx = Math.sin(f.ang), dz = -Math.cos(f.ang); // the feather's direction in the wing plane
    const px = -dz, pz = dx; // across it
    const b = pos.length / 3;
    const corners: [number, number][] = [[0, 0], [0, 1], [1, 0], [1, 1]];
    for (const [u, v] of corners) {
      const a = (v - 0.5) * f.wid * (u === 0 ? 0.55 : 1);
      // A slight droop toward the tip.
      pos.push(f.x + dx * f.len * u + px * a, f.y - 0.02 * u * u, f.z + dz * f.len * u + pz * a);
      uv.push(u, v);
      span.push(f.span);
    }
    idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aSpan', new THREE.Float32BufferAttribute(span, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/** A wing's feathers (side +1 right, -1 left), split into the inner wing and the hand (relative to the wrist). */
function wingFeathers(side: number): { inner: Feather[]; outer: Feather[] } {
  const inner: Feather[] = [], outer: Feather[] = [];
  // Inner wing: secondaries trailing back, coverts over them.
  for (let k = 0; k < 7; k++) {
    const t = k / 6;
    inner.push({ x: side * (0.03 + 0.21 * t), z: 0.05 - 0.01 * t, ang: side * (0.05 + 0.15 * t), len: 0.2 + 0.03 * t, wid: 0.075, y: 0, span: 0.15 + 0.35 * t });
    inner.push({ x: side * (0.03 + 0.21 * t), z: 0.07, ang: side * (0.1 + 0.2 * t), len: 0.1, wid: 0.06, y: 0.006, span: 0.1 + 0.3 * t });
  }
  // The hand: primaries fanning out to the tip, longest outermost.
  for (let k = 0; k < 8; k++) {
    const t = k / 7;
    outer.push({ x: side * (0.0 + 0.22 * t), z: 0.04 - 0.03 * t, ang: side * (0.25 + 0.95 * t), len: 0.22 + 0.12 * t, wid: 0.07, y: 0, span: 0.5 + 0.5 * t });
    if (k < 6) outer.push({ x: side * (0.0 + 0.2 * t), z: 0.05, ang: side * (0.35 + 0.8 * t), len: 0.1, wid: 0.055, y: 0.006, span: 0.45 + 0.4 * t });
  }
  return { inner, outer };
}

function tailFeathers(): Feather[] {
  const out: Feather[] = [];
  for (let k = 0; k < 7; k++) {
    const t = k / 6 - 0.5;
    out.push({ x: t * 0.05, z: -0.15, ang: Math.PI + t * 0.9, len: 0.22 - Math.abs(t) * 0.06, wid: 0.07, y: 0.004 * (k % 2), span: 0.6 });
  }
  return out;
}

const FEATHER_VERT = /* glsl */ `
  attribute float aSpan;
  varying vec2 vUv;
  varying float vSpan;
  void main() {
    vUv = uv;
    vSpan = aSpan;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const FEATHER_FRAG = /* glsl */ `
  uniform float uFxTime;
  uniform float uFade;
  uniform float uFlash;
  uniform vec3 uBase;
  uniform vec3 uTip;
  uniform vec3 uRim;
  varying vec2 vUv;
  varying float vSpan;
  void main() {
    float u = vUv.x;
    float v = abs(vUv.y - 0.5) * 2.0;
    // The vane: rounded at the tip, narrowing to the quill.
    float prof = sin(3.14159 * pow(clamp(u, 0.0, 1.0), 0.55)) * (1.0 - 0.2 * u);
    float edge = 1.0 - smoothstep(prof - 0.22, prof, v);
    if (edge <= 0.002) discard;
    float shaft = exp(-v * v * 160.0) * (1.0 - u * 0.5);
    float barbs = 0.55 + 0.45 * sin(u * 70.0 + v * 22.0);
    float rim = smoothstep(prof - 0.4, prof - 0.05, v) * edge;
    float shimmer = 0.7 + 0.3 * sin(uFxTime * 3.0 + vSpan * 9.0 - u * 5.0);
    vec3 col = mix(uBase, uTip, clamp(u * 0.55 + vSpan * 0.55, 0.0, 1.0));
    float a = edge * (0.1 + 0.22 * barbs * (1.0 - v)) * shimmer;
    vec3 c = col * a + uRim * rim * 0.35 + uTip * shaft * 0.5 + vec3(1.0) * uFlash * edge * 0.6;
    gl_FragColor = vec4(c * uFade, 0.0);
  }`;
const SHELL_VERT = /* glsl */ `
  varying vec3 vN;
  varying vec3 vView;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vN = normalize(mat3(modelMatrix) * normal);
    vView = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const SHELL_FRAG = /* glsl */ `
  uniform float uFade;
  uniform float uFlash;
  uniform vec3 uBase;
  uniform vec3 uTip;
  varying vec3 vN;
  varying vec3 vView;
  void main() {
    float f = pow(1.0 - abs(dot(normalize(vN), vView)), 2.0);
    vec3 c = mix(uBase * 0.35, uTip, f) * (0.15 + 0.8 * f) + vec3(1.0) * uFlash * 0.5;
    gl_FragColor = vec4(c * uFade, 0.0);
  }`;
const SHADOW_FRAG = /* glsl */ `
  uniform float uAlpha;
  uniform float uSpread;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0; // x across the wings, y along the body (+ forward)
    float ax = abs(p.x) / max(0.2, uSpread);
    float body = 1.0 - smoothstep(0.75, 1.0, length(vec2(p.x / 0.13, (p.y + 0.05) / 0.42)));
    float lead = 0.16 - 0.12 * ax * ax;
    float trail = -0.22 + 0.2 * ax - 0.05 * sin(ax * 18.0) * step(0.5, ax);
    float wing = (1.0 - smoothstep(0.85, 1.0, ax)) * smoothstep(trail - 0.04, trail + 0.03, p.y) * (1.0 - smoothstep(lead - 0.03, lead + 0.04, p.y));
    float tail = (1.0 - smoothstep(0.0, 0.05, abs(p.x) - (0.06 + (-p.y - 0.3) * 0.35))) * step(p.y, -0.3) * step(-0.72, p.y);
    float a = max(body, max(wing, tail)) * uAlpha;
    gl_FragColor = vec4(0.02, 0.02, 0.06, a);
  }`;
const SHADOW_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

interface Bird {
  id: number;
  root: THREE.Group;
  wings: { inner: THREE.Group; outer: THREE.Group; side: number }[];
  shadow: THREE.Mesh;
  mats: THREE.ShaderMaterial[];
  shadowMat: THREE.ShaderMaterial;
  /** Where it is drawn (smoothed), which way it faces. */
  pos: THREE.Vector3;
  fwd: THREE.Vector3;
  bank: number;
  age: number;
  /** Seconds into the fade out (-1: alive). */
  dying: number;
  /** Seconds into the dive (-1: none) and its prey. */
  dive: number;
  prey: number;
  preyPos: THREE.Vector3 | null;
  struck: boolean;
  flap: number;
  flash: number;
  trails: Ribbon[];
  tipL: THREE.Vector3;
  tipR: THREE.Vector3;
  seen: boolean;
}

export class RaptorView {
  readonly group = new THREE.Group();
  /** Camera shake from its screech and strikes. */
  shake = 0;
  private birds = new Map<number, Bird>();
  private geo: { inner: THREE.BufferGeometry; outer: THREE.BufferGeometry }[];
  private tailGeo: THREE.BufferGeometry;
  private bodyGeo = new THREE.SphereGeometry(1, 24, 16);
  private beakGeo = new THREE.ConeGeometry(1, 1, 10).rotateX(Math.PI / 2);
  private shadowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

  constructor(
    private show: SpellShow,
    private host: () => { match: MatchState; view: PlanetView; entities: EntityView },
    private fx: FxEngine,
  ) {
    this.geo = [1, -1].map((s) => {
      const w = wingFeathers(s);
      return { inner: featherGeometry(w.inner), outer: featherGeometry(w.outer) };
    });
    this.tailGeo = featherGeometry(tailFeathers());
  }

  clear(): void {
    for (const b of this.birds.values()) this.drop(b);
    this.birds.clear();
    this.shake = 0;
  }

  /** How many birds are drawn (tests and the debug readout). */
  get count(): number {
    return this.birds.size;
  }

  private make(id: number): Bird {
    const shared = { ...fxClock, uFade: { value: 0 }, uFlash: { value: 0 } };
    const featherMat = new THREE.ShaderMaterial({
      uniforms: { ...shared, uBase: { value: BASE }, uTip: { value: TIP }, uRim: { value: RIM } },
      vertexShader: FEATHER_VERT, fragmentShader: FEATHER_FRAG,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    featherMat.uniforms.uFxTime = fxClock.uFxTime;
    const shellMat = new THREE.ShaderMaterial({
      uniforms: { uFade: shared.uFade, uFlash: shared.uFlash, uBase: { value: BASE }, uTip: { value: PALE } },
      vertexShader: SHELL_VERT, fragmentShader: SHELL_FRAG,
      transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    const root = new THREE.Group();
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D) => {
      const m = new THREE.Mesh(geo, mat);
      m.frustumCulled = false;
      m.renderOrder = 16;
      parent.add(m);
      return m;
    };
    const body = add(this.bodyGeo, shellMat, root);
    body.scale.set(0.065, 0.055, 0.2);
    const chest = add(this.bodyGeo, shellMat, root);
    chest.scale.set(0.075, 0.06, 0.1);
    chest.position.set(0, -0.005, 0.07);
    const head = add(this.bodyGeo, shellMat, root);
    head.scale.set(0.045, 0.045, 0.055);
    head.position.set(0, 0.025, 0.21);
    const beak = add(this.beakGeo, shellMat, root);
    beak.scale.set(0.016, 0.016, 0.06);
    beak.position.set(0, 0.016, 0.27);
    beak.rotation.x = 0.35;
    add(this.tailGeo, featherMat, root);
    const wings = [1, -1].map((side, k) => {
      const inner = new THREE.Group();
      inner.position.set(side * 0.04, 0.01, 0.04);
      add(this.geo[k]!.inner, featherMat, inner);
      const outer = new THREE.Group();
      outer.position.set(side * 0.235, 0, 0.0);
      add(this.geo[k]!.outer, featherMat, outer);
      inner.add(outer);
      root.add(inner);
      return { inner, outer, side };
    });
    const shadowMat = new THREE.ShaderMaterial({
      uniforms: { uAlpha: { value: 0 }, uSpread: { value: 1 } },
      vertexShader: SHADOW_VERT, fragmentShader: SHADOW_FRAG,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const shadow = new THREE.Mesh(this.shadowGeo, shadowMat);
    shadow.frustumCulled = false;
    shadow.renderOrder = 3;
    this.group.add(root, shadow);
    const cell = this.host().entities.cell;
    const trails = [0, 1].map(() => this.fx.ribbons.create({ kind: RIBBON_SPIRIT, color: VIOLET, width: cell * 0.09, tailWidth: 0.05, trail: 0.45, bright: 1.3 }));
    return {
      id, root, wings, shadow, mats: [featherMat, shellMat], shadowMat,
      pos: new THREE.Vector3(), fwd: new THREE.Vector3(), bank: 0, age: 0, dying: -1, dive: -1, prey: -1, preyPos: null, struck: false,
      flap: Math.random() * 6, flash: 0, trails, tipL: new THREE.Vector3(), tipR: new THREE.Vector3(), seen: false,
    };
  }

  private drop(b: Bird): void {
    this.group.remove(b.root, b.shadow);
    for (const m of b.mats) m.dispose();
    b.shadowMat.dispose();
    for (const t of b.trails) t.release();
  }

  /** Where a raptor unit flies now (its sim position, lifted), or null. */
  private target(e: Kin, alpha: number, out: THREE.Vector3): THREE.Vector3 {
    const { match, view, entities } = this.host();
    const g = entities.worldPos(match, view, e, alpha, out);
    const up = _u.copy(g).normalize();
    const r = Math.max(g.length(), PLANET_RADIUS) + entities.cell * FLY_CELLS;
    return out.copy(up).multiplyScalar(r);
  }

  private visible(e: Kin): boolean {
    const { match, entities } = this.host();
    return e.tribe === entities.localTribe || entities.known(match, e.node) >= FOG_SEEN;
  }

  onEvent(ev: SimEvent): void {
    const { match, entities } = this.host();
    const cell = entities.cell;
    const fx = this.fx;
    switch (ev.type) {
      case 'raptorSpawn': {
        const e = match.entities.byId.get(ev.unit);
        if (!e || e.kind !== KIND_KIN) break;
        const b = this.birds.get(ev.unit) ?? this.add(e, 0);
        const g = this.show.nodePos(ev.node, 0);
        const up = g.clone().normalize();
        if (!this.visible(e)) break;
        // It gathers out of a column of night light.
        fx.flash(b.pos, cell * 3, VIOLET, 0.6, 3, RAMP.FLAT);
        fx.shockwave(g, cell * 3.5, VIOLET, 0.9, 1);
        for (let k = 0; k < fx.n(60, 16); k++) {
          const q = this.show.around(g, cell * 1.2, cell * Math.random() * 4);
          fx.emitGlow({ pos: q, vel: up.clone().multiplyScalar(cell * (1 + Math.random() * 2)), life: 1 + Math.random(), size: cell * 0.06, size1: 0, color: Math.random() < 0.5 ? VIOLET : PALE, ramp: RAMP.VIOLET, tile: TILE.STAR, spin: 3, turb: cell * 0.4, minPx: 1.5 });
        }
        this.feathers(b.pos, up, fx.n(24, 8), cell * 1.6);
        break;
      }
      case 'raptorDive': {
        const b = this.birds.get(ev.unit);
        if (!b) break;
        b.dive = 0;
        b.prey = ev.target;
        b.struck = false;
        b.preyPos = this.show.unitPos(ev.target, cell * 0.4);
        if (!b.seen) break;
        // The screech: a flash of light at its head, rings of sound, a pulse on the land.
        const head = b.root.localToWorld(_h.set(0, 0.03, 0.26));
        const up = head.clone().normalize();
        fx.flash(head, cell * 2.4, PALE, 0.25, 4, RAMP.FLASH);
        fx.flash(head, cell * 4, VIOLET, 0.45, 0, RAMP.VIOLET);
        for (let k = 0; k < 3; k++) {
          fx.emitGlow({ pos: head, life: 0.45 + k * 0.12, size: cell * 0.3, size1: cell * (2.2 + k * 1.2), color: k === 0 ? PALE : VIOLET, bright: 1.2, ramp: RAMP.FLAT, tile: TILE.RING, minPx: 4 });
        }
        fx.sparks(head, up, fx.n(24, 8), cell * 3, PALE, RAMP.VIOLET, cell * 0.04, 0.5);
        this.show.flash(head, 0.35);
        this.shake = Math.max(this.shake, this.show.distanceShake(head) * 0.4);
        break;
      }
      case 'raptorGone':
      case 'death': {
        if (ev.type === 'death' && ev.role !== ROLE_RAPTOR) break;
        const b = this.birds.get(ev.unit);
        if (b && b.dying < 0) this.fadeOut(b, ev.type === 'death');
        break;
      }
      case 'hit': {
        const b = this.birds.get(ev.unit);
        if (b) b.flash = 1;
        break;
      }
    }
  }

  private add(e: Kin, alpha: number): Bird {
    const b = this.make(e.id);
    this.target(e, alpha, b.pos);
    const up = _u.copy(b.pos).normalize();
    tangents(up, b.fwd, _t2);
    this.birds.set(e.id, b);
    return b;
  }

  /** Feathers of light scattering from `p`. */
  private feathers(p: THREE.Vector3, up: THREE.Vector3, n: number, speed: number): void {
    const cell = this.host().entities.cell;
    for (let k = 0; k < n; k++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(speed * (0.3 + Math.random())).addScaledVector(up, speed * 0.3);
      this.fx.emitGlow({ pos: p, vel: v, life: 1.6 + Math.random() * 1.2, size: cell * (0.08 + Math.random() * 0.06), size1: cell * 0.03, color: Math.random() < 0.5 ? VIOLET : PALE, bright: 1.2, ramp: RAMP.VIOLET, tile: TILE.LEAF, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 5, drag: 1.6, grav: cell * 0.3, turb: cell * 0.3, minPx: 2 });
    }
  }

  private fadeOut(b: Bird, killed: boolean): void {
    b.dying = 0;
    if (!b.seen) return;
    const fx = this.fx;
    const cell = this.host().entities.cell;
    const up = b.pos.clone().normalize();
    fx.flash(b.pos, cell * (killed ? 3.5 : 2.6), VIOLET, 0.6, 3, RAMP.VIOLET);
    fx.flash(b.pos, cell * 1.4, PALE, 0.25, 0, RAMP.FLASH);
    this.feathers(b.pos, up, fx.n(killed ? 60 : 40, 12), cell * (killed ? 2.4 : 1.4));
    for (let k = 0; k < fx.n(40, 10); k++) {
      const q = b.pos.clone().add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(cell * RAPTOR_SPAN_CELLS * 0.6));
      fx.emitGlow({ pos: q, vel: up.clone().multiplyScalar(cell * (0.5 + Math.random())), life: 1.2 + Math.random(), size: cell * 0.05, size1: 0, color: PALE, ramp: RAMP.VIOLET, tile: TILE.STAR, spin: 2, turb: cell * 0.4, minPx: 1.4 });
    }
    fx.shockwave(this.show.onGround(b.pos, 0.02), cell * 4, VIOLET, 0.8, 0.8);
  }

  update(dt: number, alpha: number): void {
    const { match, entities, view } = this.host();
    const cell = entities.cell;
    const fx = this.fx;
    const paused = dt <= 0;
    this.shake = Math.max(0, this.shake - dt * 2);
    // New raptors (one spawned before we were listening, or a debug page).
    for (const e of match.entities.list) {
      if (e.kind !== KIND_KIN || e.dead || !isRaptor(e) || this.birds.has(e.id)) continue;
      this.add(e, alpha).age = FADE_IN_S;
    }
    for (const b of [...this.birds.values()]) {
      const e = match.entities.byId.get(b.id);
      const k = e && e.kind === KIND_KIN && isRaptor(e) && !e.dead ? (e as Kin) : null;
      if (!k && b.dying < 0) this.fadeOut(b, false);
      if (!paused) {
        b.age += dt;
        if (b.dying >= 0) b.dying += dt;
        if (b.dive >= 0) b.dive += dt;
        b.flash = Math.max(0, b.flash - dt * 4);
      }
      if (b.dying >= FADE_OUT_S) {
        this.drop(b);
        this.birds.delete(b.id);
        continue;
      }
      b.seen = k ? this.visible(k) : b.seen;
      // Where it should be: over its unit, soaring in a slow circle while it waits.
      if (k) {
        this.target(k, alpha, _p);
        if (k.state !== KIN_MOVING && b.dive < 0) {
          tangents(_u.copy(_p).normalize(), _t1, _t2);
          const a = b.age * 0.9 + b.id;
          _p.addScaledVector(_t1, Math.cos(a) * cell * 1.1).addScaledVector(_t2, Math.sin(a) * cell * 1.1);
        }
        // The dive: down to its prey and back up.
        let low = 0;
        if (b.dive >= 0 && b.dive < DIVE_S) {
          const s = b.dive / DIVE_S;
          low = Math.sin(Math.PI * Math.min(1, s / (STRIKE_AT * 2)));
          if (s > STRIKE_AT * 2) low = Math.max(0, 1 - (s - STRIKE_AT * 2) / (1 - STRIKE_AT * 2)) * 0.6;
          const pp = this.show.unitPos(b.prey, cell * 0.5) ?? b.preyPos;
          if (pp) {
            b.preyPos = pp;
            _p.lerp(_q.copy(pp).normalize().multiplyScalar(_p.length()), Math.min(1, low * 1.1));
          }
          if (!b.struck && s >= STRIKE_AT) {
            b.struck = true;
            if (b.seen && pp) this.strike(pp);
          }
        } else if (b.dive >= DIVE_S) b.dive = -1;
        const flyR = _p.length();
        const groundR = flyR - cell * FLY_CELLS;
        _p.setLength(flyR - (flyR - (groundR + cell * 0.6)) * low);
      } else _p.copy(b.pos);
      // Follow smoothly; face the way it moves.
      const before = _q.copy(b.pos);
      if (!paused) b.pos.lerp(_p, 1 - Math.exp(-dt * 5));
      const move = _m.subVectors(b.pos, before);
      const upN = _u.copy(b.pos).normalize();
      move.addScaledVector(upN, -move.dot(upN));
      const fwdOld = _o.copy(b.fwd);
      if (move.lengthSq() > (cell * 0.02 * Math.max(dt, 1e-3)) ** 2) b.fwd.lerp(move.normalize(), 1 - Math.exp(-dt * 6));
      b.fwd.addScaledVector(upN, -b.fwd.dot(upN));
      if (b.fwd.lengthSq() < 1e-8) tangents(upN, b.fwd, _t2);
      b.fwd.normalize();
      const turn = paused ? 0 : _c.crossVectors(fwdOld, b.fwd).dot(upN) / Math.max(dt, 1e-3);
      b.bank += (THREE.MathUtils.clamp(-turn * 0.35, -0.6, 0.6) - b.bank) * Math.min(1, dt * 4);
      // Orientation: x right, y up, z forward.
      const right = _r.crossVectors(upN, b.fwd).normalize();
      _mat.makeBasis(right, upN, b.fwd);
      b.root.quaternion.setFromRotationMatrix(_mat);
      b.root.rotateZ(b.bank);
      // Pitch down in the dive.
      const diving = b.dive >= 0 && b.dive < DIVE_S ? Math.sin(Math.PI * Math.min(1, b.dive / DIVE_S)) : 0;
      b.root.rotateX(diving * 0.5 * (b.dive / DIVE_S < STRIKE_AT ? 1 : -0.6));
      b.root.position.copy(b.pos);
      const fadeIn = Math.min(1, b.age / FADE_IN_S);
      const fadeOut = b.dying >= 0 ? Math.max(0, 1 - b.dying / FADE_OUT_S) : 1;
      const fade = fadeIn * fadeOut * (b.seen ? 1 : 0);
      const span = cell * RAPTOR_SPAN_CELLS * (1 + (1 - fadeOut) * 0.25);
      b.root.scale.setScalar(span);
      b.root.visible = fade > 0.001;
      // Wings: a strong beat when travelling, a soaring glide when circling, swept back in the dive.
      const moving = !!k && k.state === KIN_MOVING;
      const freq = moving ? 2.1 : 0.7, amp = moving ? 0.55 : 0.16;
      if (!paused) b.flap += dt * freq * Math.PI * 2;
      const beat = Math.sin(b.flap);
      for (const w of b.wings) {
        w.inner.rotation.set(0, 0, 0);
        w.inner.rotateY(w.side * diving * 0.7);
        w.inner.rotateZ(w.side * (beat * amp + 0.08 + diving * 0.5 + (b.dying >= 0 ? b.dying : 0)));
        w.outer.rotation.set(0, 0, 0);
        w.outer.rotateY(w.side * diving * 0.5);
        w.outer.rotateZ(w.side * (Math.sin(b.flap - 0.9) * amp * 0.7 - diving * 0.3));
      }
      for (const m of b.mats) {
        m.uniforms.uFade!.value = fade;
        m.uniforms.uFlash!.value = b.flash;
      }
      b.root.updateMatrixWorld(true);
      // Wingtip trails and motes shed from the wings.
      b.wings[0]!.outer.localToWorld(b.tipR.set(0.24, 0, -0.18));
      b.wings[1]!.outer.localToWorld(b.tipL.set(-0.24, 0, -0.18));
      if (fade > 0.05) {
        b.trails[0]!.push(b.tipR);
        b.trails[1]!.push(b.tipL);
      }
      if (fade > 0.05) {
        for (let n = fx.count(`rp${b.id}`, 30 * fade, dt); n > 0; n--) {
          const tip = Math.random() < 0.5 ? b.tipL : b.tipR;
          const q = _q.copy(b.pos).lerp(tip, Math.random());
          fx.emitGlow({ pos: q.clone(), vel: upN.clone().multiplyScalar(-cell * 0.3), life: 0.9 + Math.random() * 0.6, size: cell * 0.04, size1: 0, color: Math.random() < 0.4 ? VIOLET : PALE, bright: 1.4, ramp: RAMP.VIOLET, tile: TILE.STAR, spin: 2, drag: 1.5, turb: cell * 0.25, minPx: 1.2 });
        }
        if (!paused && Math.random() < dt * 1.2) this.feathers(b.tipL.clone().lerp(b.tipR, Math.random()), upN, 1, cell * 0.4);
        // Eyes, a glow round the body, its light on the land.
        const eyeL = b.root.localToWorld(_e.set(0.022, 0.035, 0.235));
        fx.hold(eyeL.clone(), EYE, cell * 0.05 * fade, dt, 3, 2);
        const eyeR = b.root.localToWorld(_e.set(-0.022, 0.035, 0.235));
        fx.hold(eyeR.clone(), EYE, cell * 0.05 * fade, dt, 3, 2);
        fx.hold(b.pos.clone(), VIOLET, span * 0.1, dt, 0.12 * fade, 0);
        fx.light(b.pos, VIOLET, 0.6 * fade, cell * 4);
      }
      // The shadow on the ground under it.
      const ground = this.show.onGround(b.pos, cell * 0.06);
      const height = b.pos.length() - ground.length();
      b.shadow.position.copy(ground);
      b.shadow.quaternion.copy(b.root.quaternion);
      // Flat on the ground (no bank or pitch): rebuild from up and forward.
      _mat.makeBasis(right, upN, b.fwd);
      b.shadow.quaternion.setFromRotationMatrix(_mat);
      const spread = Math.max(0.45, Math.cos(beat * amp + 0.08) * (1 - diving * 0.35));
      b.shadow.scale.set(span * 1.1, 1, span * 1.1);
      b.shadowMat.uniforms.uSpread!.value = spread;
      b.shadowMat.uniforms.uAlpha!.value = 0.42 * fade * THREE.MathUtils.clamp(1.4 - height / (cell * FLY_CELLS * 1.6), 0.35, 1);
      b.shadow.visible = fade > 0.01;
      void view;
    }
  }

  /** The dive's strike on its prey: a burst of violet light, feathers and dust. */
  private strike(p: THREE.Vector3): void {
    const fx = this.fx;
    const cell = this.host().entities.cell;
    const up = p.clone().normalize();
    fx.flash(p, cell * 1.6, PALE, 0.25, 3, RAMP.FLASH);
    fx.sparks(p, up, fx.n(30, 8), cell * 2.4, VIOLET, RAMP.VIOLET, cell * 0.04, 0.7);
    fx.shockwave(this.show.onGround(p, 0.02), cell * 2.4, VIOLET, 0.5, 1);
    fx.dust(this.show.onGround(p, 0.05), up, fx.n(10, 3), cell * 0.35, cell * 1.4, 1.4);
    this.feathers(p, up, fx.n(10, 4), cell * 1.2);
    this.shake = Math.max(this.shake, this.show.distanceShake(p) * 0.3);
  }
}

const _u = new THREE.Vector3();
const _p = new THREE.Vector3();
const _q = new THREE.Vector3();
const _m = new THREE.Vector3();
const _o = new THREE.Vector3();
const _c = new THREE.Vector3();
const _r = new THREE.Vector3();
const _e = new THREE.Vector3();
const _h = new THREE.Vector3();
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();
const _mat = new THREE.Matrix4();
