// Stage 13: the lobby's world preview: a small turning globe for the typed
// seed, drawn on a 2D canvas (no second WebGL context), with each slot's home
// marked in its colour when the homes are known (matchOptions.previewHomes).
//
// The planet is generated exactly as createMatch does it (the terrain seed is
// the match RNG's first draw), once per seed, in an idle callback after the
// seed has stopped changing: about 130 ms for a 64-point planet, against
// about 200 ms for a whole createMatch (measured in vitest on the dev box).

import { createRng, rngNextU32 } from '../../sim/rng';
import { FACES, HEIGHT_MAX, PLANET_N, generatePlanet, planetIndex, type Planet } from '../../sim/planet';
import { TRIBE_COLOURS } from '../names';
import type { PreviewHome } from './matchOptions';

/** The equirectangular colour map's size. */
const MAP_W = 256, MAP_H = 128;
/** Radians a second the globe turns. */
const SPIN = 0.35;
/** Wait this long after the last change of seed before generating. */
const DEBOUNCE_MS = 350;

/** The planet a match with this seed is built on. */
export function previewPlanet(seed: number, n = PLANET_N): Planet {
  const terrainSeed = rngNextU32(createRng(seed)) | 0;
  return generatePlanet(terrainSeed, n);
}

/** Grid point under a unit direction (the cube face it falls on). */
export function gridAt(n: number, x: number, y: number, z: number): { face: number; i: number; j: number } {
  let best = 0, face = 0;
  FACES.forEach((f, k) => {
    const d = f.n[0] * x + f.n[1] * y + f.n[2] * z;
    if (d > best) { best = d; face = k; }
  });
  const f = FACES[face]!;
  const a = (f.u[0] * x + f.u[1] * y + f.u[2] * z) / best;
  const b = (f.v[0] * x + f.v[1] * y + f.v[2] * z) / best;
  const h = n - 1;
  const clamp = (v: number) => Math.max(0, Math.min(h, Math.round(((v + 1) / 2) * h)));
  return { face, i: clamp(a), j: clamp(b) };
}

/** Unit direction of a grid point. */
export function dirOfGrid(n: number, face: number, i: number, j: number): [number, number, number] {
  const f = FACES[face]!;
  const h = n - 1;
  const a = (2 * i - h) / h, b = (2 * j - h) / h;
  const x = f.n[0] + f.u[0] * a + f.v[0] * b, y = f.n[1] + f.u[1] * a + f.v[1] * b, z = f.n[2] + f.u[2] * a + f.v[2] * b;
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

/** Ground colour for a height (sea level 0). */
function heightColour(h: number): [number, number, number] {
  if (h <= 0) {
    const t = Math.min(1, -h / 40);
    return [Math.round(40 - 26 * t), Math.round(150 - 90 * t), Math.round(170 - 60 * t)];
  }
  const t = h / HEIGHT_MAX;
  if (t < 0.06) return [196, 184, 128]; // beach
  if (t < 0.35) return [86 - Math.round(t * 30), 132 - Math.round(t * 40), 40]; // grass
  if (t < 0.6) return [120, 104, 64]; // dry, earth
  if (t < 0.8) return [118, 112, 104]; // rock
  return [232, 236, 240]; // snow
}

/** The colour map (lon, lat) of a planet. */
function colourMap(p: Planet): Uint8ClampedArray {
  const out = new Uint8ClampedArray(MAP_W * MAP_H * 3);
  for (let y = 0; y < MAP_H; y++) {
    const lat = (0.5 - (y + 0.5) / MAP_H) * Math.PI;
    for (let x = 0; x < MAP_W; x++) {
      const lon = ((x + 0.5) / MAP_W) * Math.PI * 2;
      const dx = Math.cos(lat) * Math.cos(lon), dy = Math.sin(lat), dz = Math.cos(lat) * Math.sin(lon);
      const g = gridAt(p.n, dx, dy, dz);
      const c = heightColour(p.heights[planetIndex(p.n, g.face, g.i, g.j)]!);
      const k = (y * MAP_W + x) * 3;
      out[k] = c[0]; out[k + 1] = c[1]; out[k + 2] = c[2];
    }
  }
  return out;
}

export class WorldPreview {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private img: ImageData;
  private caption: HTMLDivElement;
  private map: Uint8ClampedArray | null = null;
  private seedShown: number | null = null;
  private wanted: number | null = null;
  private timer = 0;
  private angle = 0;
  private last = 0;
  private raf = 0;
  private homes: { dir: [number, number, number]; colour: number }[] = [];
  /** Milliseconds the last planet took to generate (shown in the debug title). */
  lastGenMs = 0;

  constructor(size = 176) {
    this.el = document.createElement('div');
    this.el.className = 'lb-preview';
    this.canvas = document.createElement('canvas');
    const px = Math.round(size * Math.min(2, window.devicePixelRatio || 1));
    this.canvas.width = this.canvas.height = px;
    this.canvas.style.width = this.canvas.style.height = `${size}px`;
    this.ctx = this.canvas.getContext('2d')!;
    this.img = this.ctx.createImageData(px, px);
    this.caption = document.createElement('div');
    this.caption.className = 'lb-preview-cap';
    this.el.append(this.canvas, this.caption);
    this.setSeed(null);
  }

  /** The seed to show (null: a random world each match). */
  setSeed(seed: number | null): void {
    if (seed === this.wanted && (seed === null || this.map)) return;
    this.wanted = seed;
    clearTimeout(this.timer);
    if (seed === null) {
      this.map = null;
      this.seedShown = null;
      this.caption.textContent = 'A new world each match';
      return;
    }
    this.caption.textContent = `World ${seed}`;
    this.timer = window.setTimeout(() => {
      const run = () => {
        if (this.wanted !== seed) return;
        const t0 = performance.now();
        const p = previewPlanet(seed);
        this.map = colourMap(p);
        this.lastGenMs = performance.now() - t0;
        this.seedShown = seed;
      };
      const idle = (window as Window & { requestIdleCallback?: (fn: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
      if (idle) idle(run, { timeout: 1000 });
      else run();
    }, DEBOUNCE_MS);
  }

  /** The homes to mark (slot order), in their tribes' colours. */
  setHomes(homes: readonly PreviewHome[], colours: readonly number[]): void {
    this.homes = homes.map((h, k) => ({ dir: dirOfGrid(PLANET_N, h.face, h.i, h.j), colour: colours[k] ?? -1 })).filter((h) => h.colour >= 0);
  }

  start(): void {
    if (this.raf) return;
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      this.angle = (this.angle + dt * SPIN) % (Math.PI * 2);
      this.draw();
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private draw(): void {
    const W = this.canvas.width;
    const d = this.img.data;
    const r = W / 2 - 2;
    const map = this.map;
    const ca = Math.cos(this.angle), sa = Math.sin(this.angle);
    // Light from the upper left, a little in front.
    const lx = -0.55, ly = 0.55, lz = 0.63;
    for (let py = 0; py < W; py++) {
      const y = (W / 2 - py - 0.5) / r;
      for (let px = 0; px < W; px++) {
        const x = (px + 0.5 - W / 2) / r;
        const k = (py * W + px) * 4;
        const rr = x * x + y * y;
        if (rr > 1) { d[k + 3] = 0; continue; }
        const z = Math.sqrt(1 - rr);
        const edge = Math.min(1, (1 - Math.sqrt(rr)) * r * 0.7); // soft rim
        const shade = 0.35 + 0.75 * Math.max(0, x * lx + y * ly + z * lz);
        let cr = 40, cg = 52, cb = 70;
        if (map) {
          // Turn the globe: rotate the view direction about y.
          const wx = x * ca + z * sa, wz = -x * sa + z * ca;
          let lon = Math.atan2(wz, wx);
          if (lon < 0) lon += Math.PI * 2;
          const lat = Math.asin(Math.max(-1, Math.min(1, y)));
          const mx = Math.min(MAP_W - 1, Math.floor((lon / (Math.PI * 2)) * MAP_W));
          const my = Math.min(MAP_H - 1, Math.floor((0.5 - lat / Math.PI) * MAP_H));
          const m = (my * MAP_W + mx) * 3;
          cr = map[m]!; cg = map[m + 1]!; cb = map[m + 2]!;
        }
        // Atmosphere at the limb.
        const limb = Math.pow(1 - z, 3);
        d[k] = Math.min(255, cr * shade + 90 * limb);
        d[k + 1] = Math.min(255, cg * shade + 170 * limb);
        d[k + 2] = Math.min(255, cb * shade + 220 * limb);
        d[k + 3] = 255 * edge;
      }
    }
    this.ctx.putImageData(this.img, 0, 0);
    if (!map) {
      this.ctx.fillStyle = 'rgba(233, 220, 192, 0.85)';
      this.ctx.font = `700 ${Math.round(W * 0.3)}px Georgia, serif`;
      this.ctx.textAlign = 'center';
      this.ctx.textBaseline = 'middle';
      this.ctx.fillText('?', W / 2, W / 2 + W * 0.02);
      return;
    }
    // Homes on the near side.
    for (const h of this.homes) {
      const [hx, hy, hz] = h.dir;
      // World to view: the inverse turn.
      const vx = hx * ca - hz * sa, vz = hx * sa + hz * ca;
      if (vz < 0.05) continue;
      const sx = W / 2 + vx * r, sy = W / 2 - hy * r;
      this.ctx.beginPath();
      this.ctx.arc(sx, sy, W * 0.035, 0, Math.PI * 2);
      this.ctx.fillStyle = TRIBE_COLOURS[h.colour]!.css;
      this.ctx.fill();
      this.ctx.lineWidth = W * 0.012;
      this.ctx.strokeStyle = '#fff6e0';
      this.ctx.stroke();
    }
  }

  get shownSeed(): number | null {
    return this.seedShown;
  }
}
