// Stage 11h (H): the buildings' portraits for the Build menu, the building
// panel and anything else that shows a building as a small picture. Each
// model is rendered once, at load, small, from 45° above (11i: was the game's
// start camera's pitch, about 71°; PORTRAIT_PITCH_DEG), turned PORTRAIT_TURN_DEG
// so the front shows its depth, at noon, into one atlas canvas; each type's cell
// is then cut out as a data URL for <img> tags.
//
// The plan (which types, the atlas cells, each model's framing) is CPU only
// and tested; the drawing needs the game's WebGL renderer.

import * as THREE from 'three';
import { lighting, moonDirection } from '../shaders';
import { PLANET_RADIUS } from '../planetMesh';
import { PLANET_N } from '../../sim/planet';
import { MAX_PITCH_DEG, MIN_PITCH_DEG } from '../globeCamera';
import type { BuildingModel } from './building';
import { MODEL_IDS } from './registry';
import { modelMesh, setModelLook } from './pixelLook';

/** One portrait's size (css px; the renderer's pixel ratio on top). */
export const PORTRAIT_PX = 96;
/** Portraits per atlas row. */
export const PORTRAIT_COLS = 5;
/** The game's camera distance at the start (game.ts START_DIST) and the globe camera's zoom range. */
const START_DIST = 55;
const MIN_DIST = 4.5, MAX_DIST = 420;
/** Turned this far from straight at the front, so the side shows (degrees). */
export const PORTRAIT_TURN_DEG = 25;
/** 11i: the portraits' pitch (degrees below the horizon). The start camera's (about 71°) showed low buildings as mostly roof; 45° shows their walls and doors. */
export const PORTRAIT_PITCH_DEG = 45;
/** Margin round the model inside its cell (share of the cell). */
const MARGIN = 0.06;
/** The backdrop, keyed out to transparent afterwards (sRGB bytes; near the menu's dark so edges blend). */
const KEY = [21, 18, 14] as const;
/** The noon sun the portraits are lit by (as ?debug=model's). */
const PORTRAIT_SUN = new THREE.Vector3(0.45, 0.85, 0.3).normalize();
const CELL = (PLANET_RADIUS * Math.PI) / 2 / (PLANET_N - 1);

/** The globe camera's pitch (degrees below the horizon) at the start distance (globeCamera.ts). */
export function startPitchDeg(): number {
  const t = 1 - THREE.MathUtils.clamp(Math.log(START_DIST / MIN_DIST) / Math.log(MAX_DIST / MIN_DIST), 0, 1);
  const s = THREE.MathUtils.smoothstep(t, 0.3, 1);
  return MAX_PITCH_DEG + (MIN_PITCH_DEG - MAX_PITCH_DEG) * s;
}

export interface PortraitCell { x: number; y: number; size: number }

/** Where each type's portrait sits in the atlas (css px from the top left). */
export function portraitCells(ids: readonly string[] = MODEL_IDS): Map<string, PortraitCell> {
  const out = new Map<string, PortraitCell>();
  ids.forEach((id, k) => out.set(id, { x: (k % PORTRAIT_COLS) * PORTRAIT_PX, y: Math.floor(k / PORTRAIT_COLS) * PORTRAIT_PX, size: PORTRAIT_PX }));
  return out;
}

/** The view direction (from the model to the camera, unit) for the portraits. */
export function portraitViewDir(out = new THREE.Vector3()): THREE.Vector3 {
  const p = THREE.MathUtils.degToRad(PORTRAIT_PITCH_DEG); // 11i: was startPitchDeg()
  const a = THREE.MathUtils.degToRad(PORTRAIT_TURN_DEG);
  return out.set(Math.sin(a) * Math.cos(p), Math.sin(p), Math.cos(a) * Math.cos(p)).normalize();
}

/**
 * A model's framing for an orthographic portrait camera: the half size of
 * the square view and its centre (model steps), from its parts' boxes seen
 * along portraitViewDir. The model's front (+z) faces the camera.
 */
export function portraitFrame(m: BuildingModel): { half: number; centre: THREE.Vector3 } {
  const dir = portraitViewDir();
  const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
  const up = dir.clone().cross(right).normalize();
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const c = new THREE.Vector3();
  for (const p of m.parts) {
    for (let k = 0; k < 8; k++) {
      c.set(k & 1 ? p.max[0] : p.min[0], k & 2 ? p.max[1] : p.min[1], k & 4 ? p.max[2] : p.min[2]);
      const u = c.dot(right), v = c.dot(up);
      x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v);
    }
  }
  if (!Number.isFinite(x0)) { x0 = -1; x1 = 1; y0 = -1; y1 = 1; }
  const half = (Math.max(x1 - x0, y1 - y0) / 2) / (1 - 2 * MARGIN);
  const centre = right.multiplyScalar((x0 + x1) / 2).addScaledVector(up, (y0 + y1) / 2);
  return { half, centre };
}

/** The portraits: the atlas and each type's picture. */
export interface BuildingPortraits {
  readonly canvas: HTMLCanvasElement | null;
  readonly cells: Map<string, PortraitCell>;
  /** The type's picture (a data URL), or null. */
  url(type: string): string | null;
}

let current: BuildingPortraits | null = null;

export function setBuildingPortraits(p: BuildingPortraits | null): void {
  current = p;
}

/** The type's portrait (data URL), or null before they are drawn (or with no renderer). */
export function buildingPortrait(type: string): string | null {
  return current?.url(type) ?? null;
}

/** The type's portrait as an <img> tag ('' when there is none). */
export function buildingPortraitImg(type: string): string {
  const u = buildingPortrait(type);
  return u ? `<img src="${u}" alt="">` : '';
}

/**
 * Draws every type's model once into the atlas, on the renderer's own
 * canvas (straight after, before the next frame draws over it), and keys
 * the backdrop out. `modelOf` is the game's model view's (one model per type).
 */
export function renderBuildingPortraits(
  renderer: THREE.WebGLRenderer, view: { modelOf(type: string): BuildingModel | null }, ids: readonly string[] = MODEL_IDS,
): BuildingPortraits {
  const cells = portraitCells(ids);
  const rows = Math.ceil(ids.length / PORTRAIT_COLS);
  const pr = renderer.getPixelRatio();
  const W = PORTRAIT_COLS * PORTRAIT_PX, H = rows * PORTRAIT_PX;
  if (typeof document === 'undefined') return { canvas: null, cells, url: () => null };
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * pr);
  canvas.height = Math.round(H * pr);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const gl = renderer.domElement;
  const size = new THREE.Vector2();
  renderer.getSize(size);
  if (!ctx || size.x < W || size.y < H) return { canvas: null, cells, url: () => null };

  // The scene: one model at the top of the planet (up +y, as the shaders expect), lit at noon.
  const scene = new THREE.Scene();
  const group = new THREE.Group();
  group.position.set(0, PLANET_RADIUS, 0);
  group.scale.setScalar(CELL);
  scene.add(group);
  const meshes = (['solid', 'feathers', 'cloth'] as const).map((k) => modelMesh(new THREE.BufferGeometry(), k));
  group.add(...meshes);
  for (const m of meshes) setModelLook(m, { tribe: 1, progress: 1 });
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  const dir = portraitViewDir();

  const saved = {
    sun: lighting.uSunDir.value.clone(), moon: lighting.uMoonDir.value.clone(), lights: lighting.uFxLightCount.value,
    shadow: lighting.uShadowOn.value,
    target: renderer.getRenderTarget(), scissor: renderer.getScissorTest(), clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(),
    autoClear: renderer.autoClear,
  };
  lighting.uSunDir.value.copy(PORTRAIT_SUN);
  moonDirection(PORTRAIT_SUN, lighting.uMoonDir.value);
  lighting.uFxLightCount.value = 0;
  lighting.uShadowOn.value = 0;
  renderer.setRenderTarget(null);
  renderer.autoClear = false;
  renderer.setScissorTest(true);
  const key = new THREE.Color().setRGB(KEY[0] / 255, KEY[1] / 255, KEY[2] / 255, THREE.SRGBColorSpace);
  renderer.setClearColor(key, 1);
  renderer.setViewport(0, 0, W, H);
  renderer.setScissor(0, 0, W, H);
  renderer.clear();
  for (const id of ids) {
    const m = view.modelOf(id);
    const c = cells.get(id)!;
    if (!m) continue;
    [m.solid, m.feathers, m.cloth].forEach((g, k) => { meshes[k]!.geometry = g; });
    const f = portraitFrame(m);
    const target = f.centre.clone().multiplyScalar(CELL).add(group.position);
    camera.position.copy(target).addScaledVector(dir, START_DIST);
    camera.up.set(0, 1, 0);
    camera.lookAt(target);
    const h = f.half * CELL;
    camera.left = -h; camera.right = h; camera.top = h; camera.bottom = -h;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    // Viewports count from the bottom left (css px).
    const vy = H - c.y - c.size;
    renderer.setViewport(c.x, vy, c.size, c.size);
    renderer.setScissor(c.x, vy, c.size, c.size);
    renderer.render(scene, camera);
  }
  // Copy out before the browser shows (or clears) the canvas.
  ctx.drawImage(gl, 0, gl.height - canvas.height, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  renderer.setScissorTest(saved.scissor);
  renderer.setViewport(0, 0, size.x, size.y);
  renderer.setScissor(0, 0, size.x, size.y);
  renderer.setClearColor(saved.clear, saved.alpha);
  renderer.autoClear = saved.autoClear;
  renderer.setRenderTarget(saved.target);
  lighting.uSunDir.value.copy(saved.sun);
  lighting.uMoonDir.value.copy(saved.moon);
  lighting.uFxLightCount.value = saved.lights;
  lighting.uShadowOn.value = saved.shadow;
  for (const m of meshes) (m.material as THREE.Material).dispose();

  // Key the backdrop out (exact backdrop pixels only; edges keep their blend with it).
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (Math.abs(d[i]! - KEY[0]) <= 1 && Math.abs(d[i + 1]! - KEY[1]) <= 1 && Math.abs(d[i + 2]! - KEY[2]) <= 1) d[i + 3] = 0;
  }
  ctx.putImageData(img, 0, 0);

  const urls = new Map<string, string>();
  const url = (type: string): string | null => {
    const c = cells.get(type);
    if (!c || !view.modelOf(type)) return null;
    let u = urls.get(type);
    if (!u) {
      const one = document.createElement('canvas');
      one.width = one.height = Math.round(c.size * pr);
      one.getContext('2d')!.drawImage(canvas, c.x * pr, c.y * pr, one.width, one.height, 0, 0, one.width, one.height);
      u = one.toDataURL('image/png');
      urls.set(type, u);
    }
    return u;
  };
  return { canvas, cells, url };
}
