// Stage 11d: ?debug=anims, the depth strips and the relief turntable.
//
// Under every sheet on the page its depth strip is shown (white near, black
// far; the frame on screen outlined), from the pipeline's strip or the
// client's fallback. T toggles the turntable: one role's sheets at a time
// (, and . step through the roles), every frame playing, each drawn as
// relief turning slowly about its up axis under a light circling round, so
// the depth reads from the side. The turntable has its own canvas and
// renderer, and its own copy of the light.

import * as THREE from 'three';
import type { PackedAtlas } from '../spriteAtlas';
import { PLANET_RADIUS } from '../planetMesh';
import { UNIT_GRID_NEAR, UnitReliefBatch, unitUniforms } from './unitBatch';
import type { UnitDepth } from './unitDepth';

/** A depth strip as a canvas: the cells side by side, scaled to `height` pixels. */
export function stripCanvas(cells: readonly { cellW: number; cellH: number; data: ArrayLike<number> }[], height = 26): HTMLCanvasElement {
  const c = document.createElement('canvas');
  const scale = height / Math.max(1, ...cells.map((x) => x.cellH));
  const widths = cells.map((x) => Math.max(1, Math.round(x.cellW * scale)));
  c.width = Math.max(1, widths.reduce((a, b) => a + b, 0));
  c.height = height;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  let x0 = 0;
  cells.forEach((cell, k) => {
    const tmp = document.createElement('canvas');
    tmp.width = cell.cellW;
    tmp.height = cell.cellH;
    const tg = tmp.getContext('2d')!;
    const img = tg.createImageData(cell.cellW, cell.cellH);
    for (let i = 0; i < cell.cellW * cell.cellH; i++) {
      const v = Math.round(Math.max(0, Math.min(1, cell.data[i]!)) * 255);
      img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
    }
    tg.putImageData(img, 0, 0);
    g.drawImage(tmp, x0, 0, widths[k]!, height);
    x0 += widths[k]!;
  });
  (c as HTMLCanvasElement & { cellX?: number[] }).cellX = widths.map((_, k) => widths.slice(0, k).reduce((a, b) => a + b, 0));
  return c;
}

/** The depth strips under the sheets on the page. */
export class DepthStrips {
  private els = new Map<string, { box: HTMLDivElement; mark: HTMLDivElement; xs: number[]; ws: number[]; id: string }>();

  constructor(private parent: HTMLElement, private depth: UnitDepth) {}

  /** Shows `id`'s strip under the screen point (x, y), the cell `index` outlined. */
  show(key: string, id: string, index: number, x: number, y: number, visible: boolean): void {
    let e = this.els.get(key);
    if (!e || e.id !== id) {
      e?.box.remove();
      const cells = this.depth.cells.get(id);
      if (!cells) return;
      const c = stripCanvas(cells, 22);
      const box = document.createElement('div');
      Object.assign(box.style, {
        position: 'fixed', transform: 'translate(-50%, 18px)', pointerEvents: 'none', zIndex: '11',
        border: '1px solid rgba(120, 220, 210, 0.4)', lineHeight: '0',
      } satisfies Partial<CSSStyleDeclaration>);
      c.style.height = '22px';
      c.style.maxWidth = '140px';
      box.appendChild(c);
      const mark = document.createElement('div');
      Object.assign(mark.style, { position: 'absolute', top: '0', height: '22px', outline: '1px solid #ffd24a' } satisfies Partial<CSSStyleDeclaration>);
      box.appendChild(mark);
      this.parent.appendChild(box);
      const xs = (c as HTMLCanvasElement & { cellX?: number[] }).cellX ?? [0];
      const ws = xs.map((v, k) => (xs[k + 1] ?? c.width) - v);
      e = { box, mark, xs, ws, id };
      this.els.set(key, e);
    }
    e.box.style.display = visible ? 'block' : 'none';
    e.box.style.left = `${x}px`;
    e.box.style.top = `${y}px`;
    const canvas = e.box.firstChild as HTMLCanvasElement;
    const k = canvas.clientWidth / Math.max(1, canvas.width);
    e.mark.style.left = `${(e.xs[index] ?? 0) * k}px`;
    e.mark.style.width = `${(e.ws[index] ?? 0) * k}px`;
  }

  hideExcept(keys: Set<string>): void {
    for (const [k, e] of this.els) if (!keys.has(k)) e.box.style.display = 'none';
  }

  setVisible(on: boolean): void {
    for (const e of this.els.values()) if (!on) e.box.style.display = 'none';
  }
}

/** The relief turntable (its own canvas over the page). */
export class UnitTurntable {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.5, 200);
  private batch: UnitReliefBatch | null = null;
  private uniforms: Record<string, THREE.IUniform>;
  private caption: HTMLDivElement;
  on = false;
  role = 0;
  /** Tone mapping exposure (a little under the game's 1.1: no colour grade or bloom here, on a dark backdrop). */
  exposure = 0.75;

  constructor(parent: HTMLElement, private packed: PackedAtlas, private depth: UnitDepth, private roles: { name: string; sheets: string[] }[]) {
    this.canvas = document.createElement('canvas');
    Object.assign(this.canvas.style, {
      position: 'fixed', inset: '0', width: '100vw', height: '100vh', zIndex: '12', display: 'none', background: '#1d2430',
    } satisfies Partial<CSSStyleDeclaration>);
    parent.appendChild(this.canvas);
    this.caption = document.createElement('div');
    Object.assign(this.caption.style, {
      position: 'fixed', bottom: '10px', left: '50%', transform: 'translateX(-50%)', padding: '6px 12px', display: 'none',
      background: 'rgba(4, 8, 16, 0.75)', border: '1px solid rgba(120, 220, 210, 0.35)', borderRadius: '6px',
      font: '12px/1.45 ui-monospace, Menlo, Consolas, monospace', color: '#cfeeea', zIndex: '13', whiteSpace: 'pre', pointerEvents: 'none',
    } satisfies Partial<CSSStyleDeclaration>);
    parent.appendChild(this.caption);
    this.uniforms = unitUniforms(packed.texture, depth.texture, true);
    this.uniforms.uRealDepth!.value = 1;
    this.uniforms.uHaze!.value = 0;
    this.uniforms.uClouds!.value = 0;
    this.uniforms.uFxLightCount!.value = 0;
    window.addEventListener('keydown', (e) => {
      if (e.key === 't' || e.key === 'T') this.toggle();
      else if (this.on && e.key === ',') this.role = (this.role + this.roles.length - 1) % this.roles.length;
      else if (this.on && e.key === '.') this.role = (this.role + 1) % this.roles.length;
      else return;
      e.stopImmediatePropagation();
    }, true);
  }

  toggle(on = !this.on): void {
    this.on = on;
    this.canvas.style.display = on ? 'block' : 'none';
    this.caption.style.display = on ? 'block' : 'none';
    if (on && !this.renderer) {
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      // As the game's renderer.
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = this.exposure;
      this.batch = new UnitReliefBatch(this.uniforms, UNIT_GRID_NEAR, 32);
      this.scene.add(this.batch.mesh);
    }
  }

  /** Draws the turntable (call each frame; nothing while off). */
  draw(time: number, lightMix: number, amount: number): void {
    if (!this.on || !this.renderer || !this.batch) return;
    const w = window.innerWidth, h = window.innerHeight;
    if (this.canvas.width !== w || this.canvas.height !== h) this.renderer.setSize(w, h, false);
    const row = this.roles[this.role]!;
    const ids = row.sheets.filter((id) => this.packed.has(id));
    const cols = Math.min(7, Math.max(1, ids.length));
    const rowsN = Math.ceil(ids.length / cols);
    const up = new THREE.Vector3(0, 1, 0);
    const gap = 1.6, height = 1.5;
    // Turning: the "eye" the pictures face circles round them (the camera stays put).
    const turn = Math.sin(time * 0.5) * 1.25;
    const eye = new THREE.Vector3(Math.sin(turn), 0.12, Math.cos(turn)).multiplyScalar(1e4).add(new THREE.Vector3(0, PLANET_RADIUS, 0));
    (this.uniforms.uEye!.value as THREE.Vector3).copy(eye);
    (this.uniforms.uCamUp!.value as THREE.Vector3).copy(up);
    // The light circles round, a little above the horizon.
    const la = time * 0.8;
    (this.uniforms.uSunDir!.value as THREE.Vector3).set(Math.sin(la) * 0.8, 0.45, Math.cos(la) * 0.8).normalize();
    this.uniforms.uLightMix!.value = lightMix;
    this.uniforms.uRelief!.value = amount;
    this.batch.begin();
    ids.forEach((id, k) => {
      const set = this.packed.get(id);
      const n = set.frames.length;
      const f = set.frames[Math.floor(time * 6) % n]!;
      const cx = (k % cols) - (cols - 1) / 2, cy = Math.floor(k / cols) - (rowsN - 1) / 2;
      const pos = new THREE.Vector3(cx * gap, PLANET_RADIUS - cy * gap * 1.35, 0);
      this.batch!.add(pos, f, height, false, 0, up, { tribe: id.startsWith('wanderer') ? -1 : 0 }, 0, -1, 2);
    });
    this.batch.end();
    const span = Math.max(cols * gap, rowsN * gap * 1.35 * (w / h));
    const mid = new THREE.Vector3(0, PLANET_RADIUS + height * 0.45, 0);
    this.camera.aspect = w / h;
    this.camera.position.copy(mid).add(new THREE.Vector3(0, 0, (span * 0.62) / Math.tan(THREE.MathUtils.degToRad(15)) / (w / h) + 2));
    this.camera.lookAt(mid);
    this.camera.updateProjectionMatrix();
    this.renderer.setClearColor(0x1d2430, 1);
    this.renderer.render(this.scene, this.camera);
    const strips = ids.filter((id) => this.depth.sources.get(id) !== 'fallback').length;
    this.caption.textContent = `turntable: ${row.name} (${this.role + 1}/${this.roles.length}, , and . to change, T to close)  ` +
      `${ids.length} sheets, ${strips} with pipeline strips  relief ${amount.toFixed(2)}  light mix ${lightMix.toFixed(2)}`;
  }
}
