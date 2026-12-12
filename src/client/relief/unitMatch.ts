// Stage 11d: the relief units' match check (scripts/unitmatch.cjs).
//
// Each frame asked for is drawn twice off screen, straight on, on its own:
// once by the flat sprite batch (the flat frame) and once by a relief unit
// batch (the 40 x 40 grid, pushed by UNIT_RELIEF) with the light mix at 0
// (neutral: the relief lit exactly like the flat sprite). The score is the
// share of pixels covered by either picture that differ: covered by only
// one, or a colour channel apart by more than 40 of 255 (as the 11c Shapes
// match). "Straight on": the camera looks along the picture's normal from
// level with its middle: orthographic (fov 0), or the game's 50 degree
// perspective at its closest zoom (9 units), which shows the push's own
// perspective shift (the pushed parts are nearer, so a little larger).

import * as THREE from 'three';
import { SpriteBatch } from '../spriteBatch';
import type { PackedAtlas } from '../spriteAtlas';
import { PLANET_RADIUS } from '../planetMesh';
import { UNIT_GRID_NEAR, UnitReliefBatch, unitUniforms } from './unitBatch';
import type { UnitDepth } from './unitDepth';

export interface UnitMatchScore {
  id: string;
  frame: number;
  fov: number;
  /** Pixels covered by either picture, and the share of them that differ. */
  pixels: number;
  differ: number;
  score: number;
  /** With `images`: the flat and relief renders (PNG data URLs, rows bottom up). */
  flatPng?: string;
  reliefPng?: string;
}

function toPng(buf: Uint8Array): string {
  const c = document.createElement('canvas');
  c.width = SIZE;
  c.height = SIZE;
  const g = c.getContext('2d')!;
  const img = g.createImageData(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) img.data.set(buf.subarray((SIZE - 1 - y) * SIZE * 4, (SIZE - y) * SIZE * 4), y * SIZE * 4);
  g.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

const SIZE = 384;

export function runUnitMatch(
  renderer: THREE.WebGLRenderer, packed: PackedAtlas, depth: UnitDepth, ids: readonly string[], fovs: readonly number[] = [0, 50], images = false,
): UnitMatchScore[] {
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE, { depthBuffer: true });
  const scene = new THREE.Scene();
  const flat = new SpriteBatch(packed.texture);
  flat.sortByBase = false;
  const uniforms = unitUniforms(packed.texture, depth.texture);
  uniforms.uLightMix!.value = 0;
  const relief = new UnitReliefBatch(uniforms, UNIT_GRID_NEAR, 4);
  scene.add(flat.mesh, relief.mesh);
  const was = renderer.getRenderTarget();
  const out: UnitMatchScore[] = [];
  const pos = new THREE.Vector3(0, PLANET_RADIUS, 0);
  const a = new Uint8Array(SIZE * SIZE * 4), b = new Uint8Array(SIZE * SIZE * 4);
  for (const id of ids) {
    const set = packed.sets.get(id);
    const f = set?.frames[0];
    if (!f) continue;
    const height = 1.5;
    for (const fov of fovs) {
      // fov 0: orthographic, straight along the picture's normal (the push moves nothing on screen).
      // Otherwise a perspective camera at the game's closest zoom (9 units), level with the picture's middle.
      const dist = fov > 0 ? 9 : 20;
      const half = height * 0.6;
      const cam: THREE.Camera = fov > 0
        ? new THREE.PerspectiveCamera(fov, 1, 0.5, 60)
        : new THREE.OrthographicCamera(-half, half, half, -half, 0.5, 60);
      const mid = pos.clone().add(new THREE.Vector3(0, height * (0.5 - f.anchorY), 0));
      cam.position.copy(mid).add(new THREE.Vector3(0, 0, dist));
      cam.up.set(0, 1, 0);
      cam.lookAt(mid);
      cam.updateMatrixWorld(true);
      (cam as THREE.PerspectiveCamera).updateProjectionMatrix();
      const draw = (useRelief: boolean, buf: Uint8Array) => {
        flat.begin();
        relief.begin();
        if (useRelief) relief.add(pos, f, height, false, 0, undefined, undefined, 0, -1, 2);
        else flat.add(pos, f, height, false, 0, 0, undefined, undefined);
        flat.end();
        relief.end();
        flat.setCamera(cam);
        (uniforms.uEye!.value as THREE.Vector3).copy(cam.position);
        (uniforms.uCamUp!.value as THREE.Vector3).set(0, 1, 0);
        flat.mesh.visible = !useRelief;
        relief.mesh.visible = useRelief;
        renderer.setRenderTarget(target);
        renderer.setClearColor(0x000000, 0);
        renderer.clear(true, true, true);
        renderer.render(scene, cam);
        renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, buf);
      };
      draw(false, a);
      draw(true, b);
      let pixels = 0, differ = 0;
      for (let i = 0; i < SIZE * SIZE; i++) {
        const ca = a[i * 4 + 3]! > 0, cb = b[i * 4 + 3]! > 0;
        if (!ca && !cb) continue;
        pixels++;
        if (ca !== cb) { differ++; continue; }
        const d = Math.max(Math.abs(a[i * 4]! - b[i * 4]!), Math.abs(a[i * 4 + 1]! - b[i * 4 + 1]!), Math.abs(a[i * 4 + 2]! - b[i * 4 + 2]!));
        if (d > 40) differ++;
      }
      out.push({
        id, frame: 0, fov, pixels, differ, score: pixels ? differ / pixels : 0,
        ...(images ? { flatPng: toPng(a), reliefPng: toPng(b) } : {}),
      });
    }
  }
  renderer.setRenderTarget(was);
  target.dispose();
  relief.dispose();
  flat.mesh.geometry.dispose();
  (flat.mesh.material as THREE.Material).dispose();
  return out;
}
