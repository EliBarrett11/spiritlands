// Sculpting input: finds the grid point under the cursor, draws the brush
// ring, and turns a held mouse button into one sim command per tick.
//
// The client never edits terrain itself. Commands are stamped INPUT_DELAY
// ticks ahead and go through the same queue that lockstep multiplayer will use.

import * as THREE from 'three';
import type { Command, CommandQueue, PlayerId } from '../sim/commands';
import { type PlanetView, type GridLocation, PLANET_RADIUS, HEIGHT_SCALE } from './planetMesh';

/** Ticks between issuing a command and the sim applying it. */
export const INPUT_DELAY = 2;
/** The 4 brush sizes, as radii in grid points. */
export const BRUSH_SIZES = [2, 4, 7, 11] as const;

export type Tool = 'raise' | 'lower' | 'flatten' | null;

export const TOOL_COLORS: Record<Exclude<Tool, null>, number> = {
  raise: 0x5cff7a,
  lower: 0xff5a5a,
  flatten: 0xffffff,
};

const COMMAND_TYPE = { raise: 'RaiseLand', lower: 'LowerLand', flatten: 'FlattenLand' } as const;

const RING_SEGMENTS = 96;

export class SculptTool {
  tool: Tool = null;
  sizeIndex = 1;
  /** Grid point under the cursor, if the cursor is over the planet. */
  hover: GridLocation | null = null;
  /** Exact surface point under the cursor. */
  readonly hoverPoint = new THREE.Vector3();
  /** True while the left button is held to sculpt. */
  painting = false;
  /** Seconds since our sculpting last changed the terrain (for dust and rumble). */
  sinceChange = Infinity;

  readonly ring: THREE.Mesh;
  private ringPos: Float32Array;
  private ringMat: THREE.MeshBasicMaterial;
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private pointerInside = false;
  private onToolChange: (() => void)[] = [];

  constructor(
    private dom: HTMLElement,
    private camera: THREE.PerspectiveCamera,
    public view: PlanetView,
    public player: PlayerId,
    private spaceHeld: () => boolean,
  ) {
    this.ringPos = new Float32Array((RING_SEGMENTS + 1) * 2 * 3);
    const geo = new THREE.BufferGeometry();
    const attr = new THREE.BufferAttribute(this.ringPos, 3);
    attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', attr);
    const index: number[] = [];
    for (let k = 0; k < RING_SEGMENTS; k++) {
      const a = k * 2, b = a + 1, c = a + 2, d = a + 3;
      index.push(a, b, c, b, d, c);
    }
    geo.setIndex(index);
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    });
    this.ring = new THREE.Mesh(geo, this.ringMat);
    this.ring.frustumCulled = false;
    this.ring.renderOrder = 20;
    this.ring.visible = false;

    dom.addEventListener('pointermove', (e) => this.setPointer(e));
    dom.addEventListener('pointerleave', () => { this.pointerInside = false; });
    dom.addEventListener('pointerdown', (e) => {
      this.setPointer(e);
      if (e.button === 0 && this.tool && !this.spaceHeld()) this.painting = true;
    });
    window.addEventListener('pointerup', (e) => {
      if (e.button === 0) this.painting = false;
    });
    window.addEventListener('blur', () => { this.painting = false; });
  }

  get radius(): number {
    return BRUSH_SIZES[this.sizeIndex]!;
  }

  /** Whether a left-drag should spin the camera instead of sculpting. */
  leftDragRotates(): boolean {
    return this.tool === null || this.spaceHeld();
  }

  onChange(fn: () => void): void {
    this.onToolChange.push(fn);
  }

  setTool(tool: Tool): void {
    this.tool = tool;
    if (!tool) this.painting = false;
    this.dom.style.cursor = tool ? 'crosshair' : '';
    for (const fn of this.onToolChange) fn();
  }

  setSize(index: number): void {
    this.sizeIndex = THREE.MathUtils.clamp(index, 0, BRUSH_SIZES.length - 1);
    for (const fn of this.onToolChange) fn();
  }

  private setPointer(e: PointerEvent): void {
    const rect = this.dom.getBoundingClientRect();
    this.ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.pointerInside = true;
  }

  /** Called once per sim tick, before the tick is stepped. */
  issueCommands(currentTick: number, queue: Pick<CommandQueue, 'push'>): Command | null {
    if (!this.painting || !this.tool || !this.hover || this.spaceHeld()) return null;
    const cmd: Command = {
      type: COMMAND_TYPE[this.tool],
      tick: currentTick + INPUT_DELAY,
      player: this.player,
      face: this.hover.face,
      i: this.hover.i,
      j: this.hover.j,
      radius: this.radius,
    };
    queue.push(cmd);
    return cmd;
  }

  /** Raycasts the cursor and updates the ring. Call once per frame. */
  update(dt: number, cameraDist: number): void {
    this.sinceChange += dt;
    this.hover = null;
    if (this.tool && this.pointerInside) {
      this.raycaster.setFromCamera(this.ndc, this.camera);
      const hits = this.raycaster.intersectObjects(this.view.patchMeshes, false);
      let point: THREE.Vector3 | null = hits[0]?.point ?? null;
      if (!point) {
        // Missed the terrain mesh: try the water sphere (sea level).
        const s = new THREE.Sphere(new THREE.Vector3(), PLANET_RADIUS);
        point = this.raycaster.ray.intersectSphere(s, new THREE.Vector3());
      }
      if (point) {
        this.hoverPoint.copy(point);
        const loc = this.view.locate(point.clone().normalize());
        this.hover = { face: loc.face, i: loc.i, j: loc.j };
      }
    }
    this.updateRing(cameraDist);
  }

  private updateRing(cameraDist: number): void {
    if (!this.tool || !this.hover) {
      this.ring.visible = false;
      return;
    }
    this.ring.visible = true;
    this.ringMat.color.setHex(TOOL_COLORS[this.tool]);
    this.ringMat.opacity = this.painting ? 1 : 0.8;
    const c = this.view.dirOf(this.hover);
    const chord = this.view.stepChord(this.hover) * this.radius;
    const t1 = new THREE.Vector3().crossVectors(c, Math.abs(c.y) < 0.9 ? _Y : _X).normalize();
    const t2 = new THREE.Vector3().crossVectors(c, t1);
    // Ribbon width scales with the camera distance so it reads at any zoom.
    const width = THREE.MathUtils.clamp(cameraDist * 0.0035, 0.06, 1.2) / PLANET_RADIUS;
    const lift = 0.05 + cameraDist * 0.0015;
    const d = new THREE.Vector3();
    for (let k = 0; k <= RING_SEGMENTS; k++) {
      const a = (k / RING_SEGMENTS) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      for (let side = 0; side < 2; side++) {
        const r = chord + (side === 0 ? -width : width) / 2;
        d.copy(c).addScaledVector(t1, ca * r).addScaledVector(t2, sa * r).normalize();
        const radius = PLANET_RADIUS + Math.max(0, this.view.heightAt(d)) * HEIGHT_SCALE + lift;
        const o = (k * 2 + side) * 3;
        this.ringPos[o] = d.x * radius;
        this.ringPos[o + 1] = d.y * radius;
        this.ringPos[o + 2] = d.z * radius;
      }
    }
    const attr = this.ring.geometry.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;
  }
}

const _X = new THREE.Vector3(1, 0, 0);
const _Y = new THREE.Vector3(0, 1, 0);

// ---------------------------------------------------------------------------
// Dust puffs

const DUST_MAX = 4096;
/** Particle size range (base, random extra) by tint. */
const SIZES = [[0.2, 0.25], [0.2, 0.25], [0.07, 0.06], [0.1, 0.12], [0.25, 0.3], [0.06, 0.06], [0.16, 0.2]];
/** Pull toward the ground by tint (negative rises: flames and smoke). */
const GRAVITY = [0.8, 0.8, 9, -2.5, -0.9, -0.3, -0.35];

export class DustPuffs {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array; // remaining seconds
  private maxLife: Float32Array;
  private size: Float32Array;
  private alpha: Float32Array;
  private tint: Float32Array;
  private next = 0;

  constructor() {
    this.pos = new Float32Array(DUST_MAX * 3);
    this.vel = new Float32Array(DUST_MAX * 3);
    this.life = new Float32Array(DUST_MAX);
    this.maxLife = new Float32Array(DUST_MAX).fill(1);
    this.size = new Float32Array(DUST_MAX);
    this.alpha = new Float32Array(DUST_MAX);
    this.tint = new Float32Array(DUST_MAX);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('tint', new THREE.BufferAttribute(this.tint, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 400 } },
      vertexShader: /* glsl */ `
        attribute float size;
        attribute float alpha;
        attribute float tint;
        uniform float uScale;
        varying float vAlpha;
        varying float vTint;
        void main() {
          vAlpha = alpha;
          vTint = tint;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = size * uScale / max(-mv.z, 0.1);
        }`,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        varying float vTint;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float r = dot(p, p);
          if (r > 1.0 || vAlpha <= 0.0) discard;
          // Chunky, slightly pixel-stepped puff.
          float a = floor((1.0 - r) * 3.0 + 0.5) / 3.0 * vAlpha;
          vec3 dust = vec3(0.72, 0.6, 0.45);
          vec3 spray = vec3(0.85, 0.95, 1.0);
          vec3 chip = vec3(0.86, 0.55, 0.26);
          vec3 col = vTint < 1.5 ? mix(dust, spray, vTint) : chip;
          // Chips, flames and sparkles are solid flecks rather than soft puffs.
          if (vTint > 1.5 && vTint < 3.5) a = vAlpha;
          if (vTint > 2.5 && vTint < 3.5) col = mix(vec3(1.0, 0.85, 0.3), vec3(1.0, 0.32, 0.08), 1.0 - vAlpha) * 2.2;
          if (vTint > 3.5 && vTint < 4.5) col = vec3(0.24, 0.22, 0.21);
          if (vTint > 4.5 && vTint < 5.5) { col = vec3(1.0, 0.97, 0.7); a = vAlpha; }
          // Chimney smoke: pale and thin.
          if (vTint > 5.5) { col = vec3(0.78, 0.76, 0.74); a *= 0.55; }
          gl_FragColor = vec4(col, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  setPixelScale(heightPx: number, fovDeg: number): void {
    const m = this.points.material as THREE.ShaderMaterial;
    m.uniforms.uScale!.value = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
  }

  /** Spawns a puff of `count` particles over a brush of chord radius `spread` around `centre`. */
  spawn(view: PlanetView, centre: THREE.Vector3, spread: number, count: number): void {
    const c = centre.clone().normalize();
    const t1 = new THREE.Vector3().crossVectors(c, Math.abs(c.y) < 0.9 ? _Y : _X).normalize();
    const t2 = new THREE.Vector3().crossVectors(c, t1);
    const d = new THREE.Vector3();
    for (let k = 0; k < count; k++) {
      const p = this.next;
      this.next = (this.next + 1) % DUST_MAX;
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * spread * 0.8;
      d.copy(c).addScaledVector(t1, Math.cos(a) * r).addScaledVector(t2, Math.sin(a) * r).normalize();
      const h = view.heightAt(d);
      const radius = PLANET_RADIUS + Math.max(0, h) * HEIGHT_SCALE + 0.1;
      this.pos.set([d.x * radius, d.y * radius, d.z * radius], p * 3);
      const up = 0.6 + Math.random() * 1.4;
      const out = 0.3 + Math.random() * 0.8;
      const vx = d.x * up + (t1.x * Math.cos(a) + t2.x * Math.sin(a)) * out;
      const vy = d.y * up + (t1.y * Math.cos(a) + t2.y * Math.sin(a)) * out;
      const vz = d.z * up + (t1.z * Math.cos(a) + t2.z * Math.sin(a)) * out;
      this.vel.set([vx, vy, vz], p * 3);
      this.maxLife[p] = this.life[p] = 0.6 + Math.random() * 0.7;
      this.size[p] = 0.25 + Math.random() * 0.35;
      this.tint[p] = h < 0 ? 1 : 0;
    }
  }

  /** One particle with its own velocity, life (seconds) and size (world units). */
  put(at: THREE.Vector3, vel: THREE.Vector3, tint: number, life: number, size: number): void {
    const p = this.next;
    this.next = (this.next + 1) % DUST_MAX;
    this.pos.set([at.x, at.y, at.z], p * 3);
    this.vel.set([vel.x, vel.y, vel.z], p * 3);
    this.maxLife[p] = this.life[p] = life;
    this.size[p] = size;
    this.tint[p] = tint;
  }

  /**
   * A burst of small particles from a point (dust 0, splash 1, wood chips 2,
   * fire 3, smoke 4, sparkle 5, chimney smoke 6).
   * `up` is the surface normal there.
   */
  burst(at: THREE.Vector3, up: THREE.Vector3, count: number, tint: number, speed = 1): void {
    const n = up.clone().normalize();
    const t1 = new THREE.Vector3().crossVectors(n, Math.abs(n.y) < 0.9 ? _Y : _X).normalize();
    const t2 = new THREE.Vector3().crossVectors(n, t1);
    for (let k = 0; k < count; k++) {
      const p = this.next;
      this.next = (this.next + 1) % DUST_MAX;
      this.pos.set([at.x, at.y, at.z], p * 3);
      const a = Math.random() * Math.PI * 2;
      const out = (0.4 + Math.random() * 0.9) * speed;
      const rise = (0.8 + Math.random() * 1.2) * speed;
      this.vel.set([
        n.x * rise + (t1.x * Math.cos(a) + t2.x * Math.sin(a)) * out,
        n.y * rise + (t1.y * Math.cos(a) + t2.y * Math.sin(a)) * out,
        n.z * rise + (t1.z * Math.cos(a) + t2.z * Math.sin(a)) * out,
      ], p * 3);
      this.maxLife[p] = this.life[p] = (tint === 4 ? 1.4 : tint === 6 ? 2.2 : 0.45) + Math.random() * 0.4;
      this.size[p] = SIZES[tint]![0]! + Math.random() * SIZES[tint]![1]!;
      this.tint[p] = tint;
    }
  }

  /** Particles alive now (for the effects cost readout). */
  alive(): number {
    let n = 0;
    for (let p = 0; p < DUST_MAX; p++) if (this.life[p]! > 0) n++;
    return n;
  }

  update(dt: number): void {
    for (let p = 0; p < DUST_MAX; p++) {
      if (this.life[p]! <= 0) {
        this.alpha[p] = 0;
        continue;
      }
      this.life[p]! -= dt;
      const o = p * 3;
      // Drag, plus a little gravity toward the planet centre.
      const drag = Math.exp(-dt * 2.5);
      const x = this.pos[o]!, y = this.pos[o + 1]!, z = this.pos[o + 2]!;
      const inv = 1 / Math.hypot(x, y, z);
      const grav = GRAVITY[this.tint[p]!] ?? 0.8;
      this.vel[o] = this.vel[o]! * drag - x * inv * grav * dt;
      this.vel[o + 1] = this.vel[o + 1]! * drag - y * inv * grav * dt;
      this.vel[o + 2] = this.vel[o + 2]! * drag - z * inv * grav * dt;
      this.pos[o] = x + this.vel[o]! * dt;
      this.pos[o + 1] = y + this.vel[o + 1]! * dt;
      this.pos[o + 2] = z + this.vel[o + 2]! * dt;
      const t = this.life[p]! / this.maxLife[p]!;
      this.alpha[p] = Math.max(0, Math.min(1, t * 1.6)) * 0.75;
      if (this.tint[p]! < 1.5 || this.tint[p] === 4) this.size[p]! += dt * 0.5;
    }
    const geo = this.points.geometry;
    geo.getAttribute('position').needsUpdate = true;
    geo.getAttribute('size').needsUpdate = true;
    geo.getAttribute('alpha').needsUpdate = true;
    geo.getAttribute('tint').needsUpdate = true;
  }
}
