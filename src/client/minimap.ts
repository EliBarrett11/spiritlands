// The minimap (stage 6): a small globe in the bottom-right corner, turned
// the way the main camera looks, with the land, both tribes' units (dots)
// and buildings (squares) in their tribe colours. Clicking it turns the
// camera to that spot. Client only: it reads the sim, nothing more.

import * as THREE from 'three';
import { tribeCss } from './tribePalette';
import type { MatchState } from '../sim/state';
import { KIND_CIRCLE, KIND_KIN, KIND_LODGE, ROLE_WANDERER } from '../sim/entities';
import { positionDir } from './entityView';
// Stage 11b: canoes and balloons get their own marks; Kin aboard are drawn as the vehicle.
import { KIN_ABOARD } from '../sim/kin';
import { isVehicleKind } from './vehicleLook';
import { drawVehicleMark } from './vehicleUi';
import { currentLayout, dock } from './ui/layout';
import { pressKey, setTip, uiButton, type GlyphName } from './ui/kit';
import { landEdgeNodes } from './groundMarks'; // stage 14a
import { landVersion as simLandVersion } from './placementApi';

/** The carved ring round the minimap: dark wood, a bone inlay, gold studs and tick marks. */
const MINIMAP_RING = `<svg class="mm-ring" viewBox="0 0 244 244" aria-hidden="true">
  <defs>
    <radialGradient id="mmw" cx="50%" cy="42%" r="60%"><stop offset=".72" stop-color="#3b281a"/><stop offset=".9" stop-color="#24170e"/><stop offset="1" stop-color="#140c07"/></radialGradient>
    <linearGradient id="mmb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f3e8cf"/><stop offset="1" stop-color="#9c8562"/></linearGradient>
    <radialGradient id="mmg" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#fff0c0"/><stop offset=".5" stop-color="#f2c46b"/><stop offset="1" stop-color="#8a5f22"/></radialGradient>
  </defs>
  <circle cx="122" cy="122" r="118" fill="url(#mmw)" stroke="#0b0604" stroke-width="3"/>
  <circle cx="122" cy="122" r="111" fill="none" stroke="#120a05" stroke-width="2" opacity=".8"/>
  ${Array.from({ length: 48 }, (_, k) => {
    const a = (k / 48) * Math.PI * 2, r1 = k % 4 === 0 ? 100 : 103, r2 = 108;
    return `<line x1="${(122 + Math.cos(a) * r1).toFixed(1)}" y1="${(122 + Math.sin(a) * r1).toFixed(1)}" x2="${(122 + Math.cos(a) * r2).toFixed(1)}" y2="${(122 + Math.sin(a) * r2).toFixed(1)}" stroke="#cbb994" stroke-width="${k % 4 === 0 ? 1.6 : 0.8}" opacity=".55"/>`;
  }).join('')}
  <circle cx="122" cy="122" r="96" fill="#05070c" stroke="url(#mmb)" stroke-width="3.2"/>
  <circle cx="122" cy="122" r="92.4" fill="none" stroke="#5ff0e0" stroke-width="1" opacity=".55"/>
  ${[0, 90, 180, 270].map((d) => {
    const a = (d * Math.PI) / 180, x = 122 + Math.cos(a) * 104, y = 122 + Math.sin(a) * 104;
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="url(#mmg)" stroke="#2a1a0e" stroke-width="1.2"/>`;
  }).join('')}
</svg>`;

/** Stage 11: a little bigger, inside the round carved frame (ui/theme.css: .mm-frame). */
const SIZE = 180;
/** Redraw this often (seconds): dots move slowly at this scale. */
/** How long an alert ping lasts on the minimap. */
const PING_S = 5;
const REFRESH_S = 0.2;
/** Tribe colours, as the sprite shader draws them (red, blue, then spares). */
/** Tribe colours for the minimap: the same as the ground markers under units. */

export class Minimap {
  readonly el: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private land: THREE.Vector3[] = [];
  private landHigh: boolean[] = [];
  /** Stage 10: each sample's node (for the fog), and the sea samples (drawn only with fog on). */
  private landNode: number[] = [];
  private sea: THREE.Vector3[] = [];
  private seaNode: number[] = [];
  private landKey = -1;
  private landOf: MatchState | null = null;
  private wait = 0;
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  private back = new THREE.Vector3();
  /** Stage 14a: draw the land borders (in Build mode, or always by the setting). */
  borders = false;
  private edges: { dir: THREE.Vector3; node: number; tribe: number }[] = [];
  private edgesKey = '';
  /** Alert pings (stage 7): where, and seconds since. */
  private pings: { dir: THREE.Vector3; age: number; found?: boolean }[] = [];

  /** Flashes a ping at `dir` (an attack): rings for a few seconds, on the rim if it's round the back. */
  ping(dir: THREE.Vector3): void {
    this.pings.push({ dir: dir.clone().normalize(), age: 0 });
  }

  /** Stage 10: a gold "Discovered" ping where we first saw an enemy building. */
  discovered(dir: THREE.Vector3): void {
    this.pings.push({ dir: dir.clone().normalize(), age: 0, found: true });
    this.wait = 0;
  }

  constructor(parent: HTMLElement, private onPick: (dir: THREE.Vector3) => void) {
    this.el = document.createElement('canvas');
    // Drawn at the HUD's largest scale too, so it stays sharp when the HUD grows.
    const dpr = Math.min(3, (window.devicePixelRatio || 1) * Math.max(1, currentLayout().scale));
    this.el.width = SIZE * dpr;
    this.el.height = SIZE * dpr;
    this.el.className = 'mm-canvas';
    Object.assign(this.el.style, { width: `${SIZE}px`, height: `${SIZE}px` } satisfies Partial<CSSStyleDeclaration>);
    void parent;
    const frame = document.createElement('div');
    frame.className = 'mm-frame';
    frame.innerHTML = MINIMAP_RING;
    frame.appendChild(this.el);
    setTip(this.el, { name: 'Minimap', desc: 'Your planet, turned the way you look. Click to look there. Gold rings: enemy buildings found; red: attacks.' });
    const btn = (icon: GlyphName, key: string, name: string, desc: string, cls: string) => {
      const b = uiButton({ icon, key, cls: `mm-btn ${cls}`, tip: { name, key, desc }, onClick: () => pressKey(key) });
      frame.appendChild(b);
    };
    btn('home', 'H', 'Home', 'Look at your village.', 'b1');
    btn('idle', ',', 'Next idle Kin', 'Select the next Kin with nothing to do and look there.', 'b2');
    btn('paths', 'L', 'Show paths', 'Show where the selected units are walking.', 'b3');
    dock('minimap').appendChild(frame);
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
    this.landNode = [];
    this.sea = [];
    this.seaNode = [];
    const uniq = match.graph.topo.uniqueOf;
    const step = 2;
    for (let f = 0; f < 6; f++) {
      for (let j = 0; j < n; j += step) {
        for (let i = 0; i < n; i += step) {
          const g = (f * n + j) * n + i;
          const hgt = match.planet.heights[g]!;
          if (hgt <= 0) {
            this.sea.push(positionDir(n, f, i * 65536, j * 65536, new THREE.Vector3()));
            this.seaNode.push(uniq[g]!);
            continue;
          }
          this.land.push(positionDir(n, f, i * 65536, j * 65536, new THREE.Vector3()));
          this.landHigh.push(hgt > 30);
          this.landNode.push(uniq[g]!);
        }
      }
    }
  }

  /**
   * `known(node)` (stage 10): what the local tribe knows of a node, 2 in
   * sight, 1 explored, 0 unexplored; leave it out with no fog.
   */
  update(
    dt: number, match: MatchState, camera: THREE.Camera, localTribe: number, landVersion: number,
    known?: (node: number) => number, remembered?: readonly { tribe: number; node: number; dir: THREE.Vector3 }[],
  ): void {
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
    if (known) {
      // Stage 10: the unexplored world is dark; explored sea is drawn dimmed over it.
      ctx.fillStyle = '#070a14';
      ctx.beginPath();
      ctx.arc(R, R, R, 0, Math.PI * 2);
      ctx.fill();
      for (let k = 0; k < this.sea.length; k++) {
        const kn = known(this.seaNode[k]!);
        if (kn === 0) continue;
        const [x, y, z] = project(this.sea[k]!);
        if (z <= 0) continue;
        const shade = (0.55 + 0.45 * z) * (kn >= 2 ? 1 : 0.5);
        ctx.fillStyle = `rgb(${Math.round(35 * shade)}, ${Math.round(100 * shade)}, ${Math.round(145 * shade)})`;
        ctx.fillRect(x - 1.7, y - 1.7, 3.4, 3.4);
      }
    }
    for (let k = 0; k < this.land.length; k++) {
      const kn = known ? known(this.landNode[k]!) : 2;
      if (kn === 0) continue;
      const [x, y, z] = project(this.land[k]!);
      if (z <= 0) continue;
      const shade = (0.55 + 0.45 * z) * (kn >= 2 ? 1 : 0.5);
      ctx.fillStyle = this.landHigh[k]
        ? `rgb(${Math.round(150 * shade)}, ${Math.round(140 * shade)}, ${Math.round(110 * shade)})`
        : `rgb(${Math.round(90 * shade)}, ${Math.round(140 * shade)}, ${Math.round(70 * shade)})`;
      ctx.fillRect(x - 1.6, y - 1.6, 3.2, 3.2);
    }

    const n = match.planet.n;
    const d = new THREE.Vector3();
    // Stage 14a: the land borders, faint: our land's edge, and seen enemy land's.
    if (this.borders) {
      const key = `${simLandVersion(match)}|${localTribe}`;
      if (key !== this.edgesKey || match !== this.landOf) {
        this.edgesKey = key;
        const g0 = match.graph.g0;
        this.edges = landEdgeNodes(match, () => true).map((e) => {
          const g = g0[e.node]!;
          const f = Math.floor(g / (n * n)), rem = g - f * n * n;
          return { ...e, dir: positionDir(n, f, (rem % n) * 65536, Math.floor(rem / n) * 65536, new THREE.Vector3()) };
        });
      }
      ctx.globalAlpha = 0.55;
      for (const e of this.edges) {
        if (e.tribe !== localTribe && known && known(e.node) === 0) continue;
        const [x, y, z] = project(e.dir);
        if (z <= 0) continue;
        ctx.fillStyle = tribeCss(e.tribe);
        ctx.fillRect(x - 0.9, y - 0.9, 1.8, 1.8);
      }
      ctx.globalAlpha = 1;
    }
    // Buildings first (squares), then units (dots) on top.
    for (const pass of [0, 1, 2]) { // stage 11b: pass 2 = vehicles
      for (const e of match.entities.list) {
        if (e.dead) continue;
        let tribe = -1;
        if (pass === 0 && (e.kind === KIND_LODGE || e.kind === KIND_CIRCLE)) tribe = e.tribe;
        else if (pass === 1 && e.kind === KIND_KIN && e.role !== ROLE_WANDERER && e.state !== KIN_ABOARD) tribe = e.tribe;
        else if (pass === 2 && isVehicleKind(e.kind)) tribe = (e as { tribe: number }).tribe;
        if (tribe < 0) continue;
        // Stage 10: other tribes only where we can see (buildings out of sight: from memory, below).
        if (known && tribe !== localTribe && known(e.node) < 2) continue;
        positionDir(n, e.face, e.x, e.y, d);
        const [x, y, z] = project(d);
        if (z <= 0.02) continue;
        ctx.fillStyle = tribeCss(tribe);
        if (pass === 2) {
          drawVehicleMark(ctx, x, y, e.kind, tribeCss(tribe), tribe === localTribe);
        } else if (pass === 0) {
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
    // Stage 10: enemy buildings out of sight, where we last saw them (dimmed).
    for (const r of remembered ?? []) {
      if (known && known(r.node) >= 2) continue;
      const [x, y, z] = project(r.dir);
      if (z <= 0.02) continue;
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = tribeCss(r.tribe);
      ctx.fillRect(x - 2.1, y - 2.1, 4.2, 4.2);
      ctx.strokeStyle = '#9aa3b5';
      ctx.lineWidth = 1;
      ctx.strokeRect(x - 2.1, y - 2.1, 4.2, 4.2);
      ctx.globalAlpha = 1;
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
        const a = (1 - k) * Math.min(1, (PING_S - p.age) / 0.6);
        ctx.strokeStyle = p.found ? `rgba(255, 215, 110, ${a})` : `rgba(255, 70, 50, ${a})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 3 + k * 16, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (p.found && p.age < 3) {
        ctx.font = '600 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = `rgba(255, 228, 160, ${Math.min(1, (3 - p.age) / 0.5)})`;
        ctx.fillText('Discovered', Math.max(28, Math.min(SIZE - 28, x)), Math.max(12, y - 12));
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
