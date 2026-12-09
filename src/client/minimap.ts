// The minimap (stage 6): a small globe in the bottom-right corner, turned
// the way the main camera looks, with the land, both tribes' units (dots)
// and buildings (squares) in their tribe colours. Clicking it turns the
// camera to that spot. Client only: it reads the sim, nothing more.

import * as THREE from 'three';
import { TRIBE_MARKER_GAIN, TRIBE_RGB } from './spriteBatch';
import type { MatchState } from '../sim/state';
import { KIND_CIRCLE, KIND_KIN, KIND_LODGE, ROLE_WANDERER } from '../sim/entities';
import { positionDir } from './entityView';

const SIZE = 168;
/** Redraw this often (seconds): dots move slowly at this scale. */
/** How long an alert ping lasts on the minimap. */
const PING_S = 5;
const REFRESH_S = 0.2;
/** Tribe colours, as the sprite shader draws them (red, blue, then spares). */
/** Tribe colours for the minimap: the same as the ground markers under units. */
export const TRIBE_CSS = TRIBE_RGB.map((c) => `rgb(${c.map((v) => Math.min(255, Math.round(v * TRIBE_MARKER_GAIN))).join(', ')})`);

export class Minimap {
  readonly el: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private land: THREE.Vector3[] = [];
  private landHigh: boolean[] = [];
  private landKey = -1;
  private landOf: MatchState | null = null;
  private wait = 0;
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  private back = new THREE.Vector3();
  /** Alert pings (stage 7): where, and seconds since. */
  private pings: { dir: THREE.Vector3; age: number }[] = [];

  /** Flashes a ping at `dir` (an attack): rings for a few seconds, on the rim if it's round the back. */
  ping(dir: THREE.Vector3): void {
    this.pings.push({ dir: dir.clone().normalize(), age: 0 });
    this.wait = 0;
  }

  constructor(parent: HTMLElement, private onPick: (dir: THREE.Vector3) => void) {
    this.el = document.createElement('canvas');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.el.width = SIZE * dpr;
    this.el.height = SIZE * dpr;
    Object.assign(this.el.style, {
      position: 'fixed', right: '10px', bottom: '10px', width: `${SIZE}px`, height: `${SIZE}px`,
      borderRadius: '50%', cursor: 'pointer', zIndex: '10',
      boxShadow: '0 0 0 2px rgba(255, 190, 110, 0.45), 0 4px 14px rgba(0, 0, 0, 0.5)',
    } satisfies Partial<CSSStyleDeclaration>);
    this.el.title = 'Minimap: click to look there';
    parent.appendChild(this.el);
    this.ctx = this.el.getContext('2d')!;
    this.ctx.scale(dpr, dpr);
    this.el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const r = this.el.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * 2 - 1;
      const y = -(((e.clientY - r.top) / r.height) * 2 - 1);
      const d2 = x * x + y * y;
      if (d2 > 1) return;
      const dir = new THREE.Vector3()
        .addScaledVector(this.right, x).addScaledVector(this.up, y).addScaledVector(this.back, Math.sqrt(1 - d2));
      this.onPick(dir.normalize());
    });
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Samples the land (every few grid points) when the planet changes shape. */
  private sampleLand(match: MatchState): void {
    const n = match.planet.n;
    this.land = [];
    this.landHigh = [];
    const step = 2;
    for (let f = 0; f < 6; f++) {
      for (let j = 0; j < n; j += step) {
        for (let i = 0; i < n; i += step) {
          const hgt = match.planet.heights[(f * n + j) * n + i]!;
          if (hgt <= 0) continue;
          this.land.push(positionDir(n, f, i * 65536, j * 65536, new THREE.Vector3()));
          this.landHigh.push(hgt > 30);
        }
      }
    }
  }

  update(dt: number, match: MatchState, camera: THREE.Camera, localTribe: number, landVersion: number): void {
    this.wait -= dt;
    for (const p of this.pings) p.age += dt;
    this.pings = this.pings.filter((p) => p.age < PING_S);
    if (this.wait > 0) return;
    // Pings animate: redraw every frame while there are any.
    this.wait = this.pings.length > 0 ? 0 : REFRESH_S;
    if (landVersion !== this.landKey || match !== this.landOf) {
      this.landKey = landVersion;
      this.landOf = match;
      this.sampleLand(match);
    }
    this.right.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    this.up.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
    this.back.copy(camera.position).normalize();
    // Keep the axes square to the view direction.
    this.up.addScaledVector(this.back, -this.up.dot(this.back)).normalize();
    this.right.crossVectors(this.up, this.back).normalize();

    const ctx = this.ctx;
    const R = SIZE / 2;
    ctx.clearRect(0, 0, SIZE, SIZE);
    const sea = ctx.createRadialGradient(R * 0.8, R * 0.7, R * 0.1, R, R, R);
    sea.addColorStop(0, '#2d6f9a');
    sea.addColorStop(1, '#0d2840');
    ctx.fillStyle = sea;
    ctx.beginPath();
    ctx.arc(R, R, R, 0, Math.PI * 2);
    ctx.fill();

    const project = (d: THREE.Vector3): [number, number, number] =>
      [R + d.dot(this.right) * R * 0.97, R - d.dot(this.up) * R * 0.97, d.dot(this.back)];
    for (let k = 0; k < this.land.length; k++) {
      const [x, y, z] = project(this.land[k]!);
      if (z <= 0) continue;
      const shade = 0.55 + 0.45 * z;
      ctx.fillStyle = this.landHigh[k]
        ? `rgb(${Math.round(150 * shade)}, ${Math.round(140 * shade)}, ${Math.round(110 * shade)})`
        : `rgb(${Math.round(90 * shade)}, ${Math.round(140 * shade)}, ${Math.round(70 * shade)})`;
      ctx.fillRect(x - 1.6, y - 1.6, 3.2, 3.2);
    }

    const n = match.planet.n;
    const d = new THREE.Vector3();
    // Buildings first (squares), then units (dots) on top.
    for (const pass of [0, 1]) {
      for (const e of match.entities.list) {
        if (e.dead) continue;
        let tribe = -1;
        if (pass === 0 && (e.kind === KIND_LODGE || e.kind === KIND_CIRCLE)) tribe = e.tribe;
        else if (pass === 1 && e.kind === KIND_KIN && e.role !== ROLE_WANDERER) tribe = e.tribe;
        if (tribe < 0) continue;
        positionDir(n, e.face, e.x, e.y, d);
        const [x, y, z] = project(d);
        if (z <= 0.02) continue;
        ctx.fillStyle = TRIBE_CSS[tribe] ?? '#fff';
        if (pass === 0) {
          const s = e.kind === KIND_CIRCLE ? 6 : 4.2;
          ctx.strokeStyle = tribe === localTribe ? '#ffe9c0' : '#dfe8ff';
          ctx.lineWidth = 1;
          ctx.fillRect(x - s / 2, y - s / 2, s, s);
          ctx.strokeRect(x - s / 2, y - s / 2, s, s);
        } else {
          ctx.beginPath();
          ctx.arc(x, y, 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    // Alert pings: red rings, pinned to the rim when round the back.
    for (const p of this.pings) {
      let [x, y, z] = project(p.dir);
      if (z <= 0) {
        const dx = x - R, dy = y - R, l = Math.hypot(dx, dy) || 1;
        x = R + (dx / l) * (R - 6);
        y = R + (dy / l) * (R - 6);
      }
      for (const off of [0, 0.5]) {
        const k = ((p.age / 1.0 + off) % 1);
        ctx.strokeStyle = `rgba(255, 70, 50, ${(1 - k) * Math.min(1, (PING_S - p.age) / 0.6)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 3 + k * 16, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    // The view's centre, and a soft rim.
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(R, R, 5, 0, Math.PI * 2);
    ctx.stroke();
    const rim = ctx.createRadialGradient(R, R, R * 0.75, R, R, R);
    rim.addColorStop(0, 'rgba(0, 0, 0, 0)');
    rim.addColorStop(1, 'rgba(0, 0, 0, 0.45)');
    ctx.fillStyle = rim;
    ctx.beginPath();
    ctx.arc(R, R, R, 0, Math.PI * 2);
    ctx.fill();
  }
}
