// Stage 11d: relief units. The push never changes a vertex's texture
// position, mirroring flips the relief normal's sideways part, the fallback
// depth is zero outside the frame's main shape, the distance steps share
// the dither pattern without gaps, and the setting and the URL switch relief
// on and off.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import {
  UNIT_GRID_MID, UNIT_GRID_NEAR, UNIT_LIGHT_MIX, UNIT_RELIEF, UNIT_RELIEF_FRAGMENT_SHADER, UNIT_RELIEF_VERTEX_SHADER,
  unitGrid, unitReliefNormal, unitReliefVertex, type UnitPlacement,
} from '../../src/client/relief/unitBatch';
import { UNIT_DEPTH_MAX, blitCell, cellSize, keepMainShape, unitFallbackDepth, unitPictures } from '../../src/client/relief/unitDepth';
import { UNIT_LOD_FADE, UNIT_LOD_MID, UNIT_LOD_NEAR, unitLod } from '../../src/client/relief/unitRelief';
import { UnitReliefSwitch, parseUnitRelief } from '../../src/client/relief/unitReliefSetting';
import { DEFAULT_SETTINGS, SettingsStore, type SettingsStorage } from '../../src/client/settings';
import { ROLE_ART } from '../../src/client/entityView';
import type { Atlas } from '../../src/client/assets';

const root = join(__dirname, '..', '..');
const atlas = JSON.parse(readFileSync(join(root, 'public/assets/atlas.json'), 'utf8')) as Atlas;

const placed = (flip: boolean, pose?: UnitPlacement['pose']): UnitPlacement => ({
  pos: new THREE.Vector3(2, 100, -1),
  right: new THREE.Vector3(1, 0, 0),
  tall: new THREE.Vector3(0, 0.9, -0.43589).normalize(),
  out: new THREE.Vector3(0, 0.43589, 0.9).normalize(),
  width: 0.9, height: 1.5,
  uv: [0.25, 0.5, 0.3, 0.56],
  anchorX: 0.42, anchorY: 0.02, flip, pose,
});

describe('relief unit grid', () => {
  it('is 40 x 40 near and 16 x 16 at mid range', () => {
    expect(unitGrid(UNIT_GRID_NEAR).corners.length).toBe(41 * 41 * 2);
    expect(unitGrid(UNIT_GRID_NEAR).index.length).toBe(40 * 40 * 6);
    expect(unitGrid(UNIT_GRID_MID).index.length).toBe(16 * 16 * 6);
    expect(UNIT_RELIEF).toBe(0.17);
    expect(UNIT_LIGHT_MIX).toBe(0.5);
  });

  it("never changes a vertex's texture position, whatever the depth, mirror or pose", () => {
    const { corners } = unitGrid(10);
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    for (const flip of [false, true]) {
      for (const pose of [undefined, { sx: 1.1, sy: 0.9, shear: 0.2, rot: 1.3 }]) {
        const r = placed(flip, pose);
        for (let k = 0; k < corners.length; k += 2) {
          const flat = unitReliefVertex(corners[k]!, corners[k + 1]!, r, () => 0, a);
          const bumpy = unitReliefVertex(corners[k]!, corners[k + 1]!, r, (u, v) => 0.5 + 0.5 * Math.sin(u * 60 + v * 23), b);
          expect(bumpy.u).toBe(flat.u);
          expect(bumpy.v).toBe(flat.v);
          // The push runs only along the picture's normal (toward the viewer).
          const d = bumpy.pos.clone().sub(flat.pos);
          expect(d.clone().cross(r.out).length()).toBeLessThan(1e-9);
        }
      }
    }
    // The shader works the uv out from the corner before (and apart from) the push.
    const uvLine = UNIT_RELIEF_VERTEX_SHADER.split('\n').find((l) => l.includes('vec2 uv ='))!;
    expect(uvLine).not.toMatch(/push|depth|amp|\bd\b/);
    expect(UNIT_RELIEF_VERTEX_SHADER).toMatch(/vUv = uv;/);
  });

  it('pushes by depth x UNIT_RELIEF x the frame height', () => {
    const r = placed(false);
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    const flat = unitReliefVertex(0.5, 0.5, r, () => 0, a).pos.clone();
    const full = unitReliefVertex(0.5, 0.5, r, () => 1, b).pos.clone();
    expect(full.distanceTo(flat)).toBeCloseTo(UNIT_RELIEF * UNIT_DEPTH_MAX * r.height, 9);
  });

  it("mirroring flips the relief normal's sideways part (and only that)", () => {
    for (const [du, dv] of [[0.8, 0], [-1.3, 0.4], [0.2, -0.9]] as const) {
      const n = unitReliefNormal(du, dv, 0.9, 1.5, 0.3, false);
      const m = unitReliefNormal(du, dv, 0.9, 1.5, 0.3, true);
      expect(m.x).toBeCloseTo(-n.x, 12);
      expect(m.y).toBeCloseTo(n.y, 12);
      expect(m.z).toBeCloseTo(n.z, 12);
      expect(n.z).toBeGreaterThan(0);
    }
    // Depth rising to the right (u) tilts the normal left on screen, unmirrored.
    expect(unitReliefNormal(1, 0, 1, 1, 0.3, false).x).toBeLessThan(0);
    // The shader: the u step per corner x is negative when mirrored, and the
    // normal is built from the posed picture's axes and that step.
    expect(UNIT_RELIEF_VERTEX_SHADER).toMatch(/\(iUv\.z - iUv\.x\) \* \(flip > 0\.5 \? -1\.0 : 1\.0\)/);
    expect(UNIT_RELIEF_FRAGMENT_SHADER).toMatch(/vEx \+ vOut \* \(dDu \* vDuv\.x \* vDuv\.z\)/);
  });
});

/** A frame: an opaque ellipse body, a one-pixel speck, rows top-down. */
function frame(w: number, h: number): Uint8Array {
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const inside = ((x - w / 2) / (w * 0.3)) ** 2 + ((y - h * 0.55) / (h * 0.4)) ** 2 <= 1;
      px[i] = 120 + ((x * 7) % 40); px[i + 1] = 90; px[i + 2] = 60;
      px[i + 3] = inside ? 255 : 0;
    }
  }
  // A speck well away from the body.
  for (let y = 2; y < 5; y++) for (let x = 2; x < 5; x++) px[(y * w + x) * 4 + 3] = 255;
  return px;
}

describe('unit depth', () => {
  it('lists every unit sheet and still, every role included', () => {
    const pics = unitPictures(atlas);
    for (const [id, a] of Object.entries(atlas.animations ?? {})) if (a.category === 'unit') expect(pics.has(id), id).toBe(true);
    for (const art of Object.values(ROLE_ART)) {
      expect(pics.has(art.still), art.still).toBe(true);
      expect(pics.has(`${art.prefix}_idle_loop`), art.prefix).toBe(true);
    }
    expect(pics.has('tree_pine')).toBe(false);
  });

  it('reads the strips from the manifest when they are there', () => {
    const a = JSON.parse(JSON.stringify(atlas)) as Atlas;
    (a.animations!.kin_walk as unknown as { depth: unknown }).depth = { file: 'depth/units/kin_walk.png', cellW: 37, cellH: 39, max: 1.2 };
    const pics = unitPictures(a);
    expect(pics.get('kin_walk')).toEqual({ file: 'depth/units/kin_walk.png', cellW: 37, cellH: 39, max: 1.2 });
  });

  it('fallback: the strip cell size, zero outside the main shape, a bulge inside', () => {
    const w = 81, h = 134;
    const px = frame(w, h);
    const { cellW, cellH, data } = unitFallbackDepth(px, w, h);
    expect([cellW, cellH]).toEqual(cellSize(w, h));
    expect([cellW, cellH]).toEqual([27, 45]);
    let max = 0;
    for (let y = 0; y < cellH; y++) {
      for (let x = 0; x < cellW; x++) {
        const v = data[y * cellW + x]!;
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        // Outside the body's ellipse (scaled to the cell, with a pixel's slack) it is zero: the speck too.
        const fx = ((x + 0.5) * w) / cellW, fy = ((y + 0.5) * h) / cellH;
        const r = ((fx - w / 2) / (w * 0.3)) ** 2 + ((fy - h * 0.55) / (h * 0.4)) ** 2;
        if (r > 1.25) expect(v, `${x},${y}`).toBe(0);
        max = Math.max(max, v);
      }
    }
    expect(data[0]).toBe(0);
    // The middle is near the full bulge (0.9 of 1.2 stored), the edge low.
    const mid = data[Math.round(cellH * 0.55) * cellW + Math.round(cellW / 2)]!;
    expect(mid).toBeGreaterThan(0.6);
    expect(max).toBeLessThanOrEqual(1);
  });

  it('keeps only the largest 8-connected shape', () => {
    const w = 6, h = 4;
    const m = new Uint8Array([
      1, 0, 0, 0, 0, 0,
      0, 0, 1, 1, 0, 0,
      0, 0, 0, 1, 1, 0,
      1, 1, 0, 0, 0, 1,
    ]);
    keepMainShape(m, w, h);
    expect([...m]).toEqual([
      0, 0, 0, 0, 0, 0,
      0, 0, 1, 1, 0, 0,
      0, 0, 0, 1, 1, 0,
      0, 0, 0, 0, 0, 1,
    ]);
  });

  it('writes a cell over its frame rect only, top row at the top', () => {
    const TW = 64, TH = 32;
    const data = new Uint8Array(TW * TH);
    const f = { u0: 0.25, u1: 0.5, v0: 0.5, v1: 1 };
    const cell = { cellW: 2, cellH: 2, data: [1, 1, 0, 0] };
    blitCell(data, TW, TH, f, cell);
    for (let y = 0; y < TH; y++) {
      for (let x = 0; x < TW; x++) {
        const inRect = x >= 16 && x < 32 && y >= 16 && y < 32;
        if (!inRect) expect(data[y * TW + x]).toBe(0);
      }
    }
    // Texture rows go up: the cell's top row (1) is at the rect's top (high y).
    expect(data[31 * TW + 20]).toBe(255);
    expect(data[16 * TW + 20]).toBe(0);
  });
});

describe('distance steps', () => {
  const share = (d: number) => {
    const out = [0, 0, 0];
    for (const [step, lo, hi] of unitLod(d)) out[step]! += Math.max(0, Math.min(1, hi) - Math.max(0, lo));
    return out;
  };
  it('near, then mid, then the flat quad, each fade splitting the pattern without gaps', () => {
    expect(share(5)).toEqual([1, 0, 0]);
    expect(share((UNIT_LOD_NEAR + UNIT_LOD_MID) / 2)).toEqual([0, 1, 0]);
    expect(share(UNIT_LOD_MID + 50)).toEqual([0, 0, 1]);
    for (let d = 0; d < UNIT_LOD_MID + 20; d += 0.37) {
      const s = share(d);
      expect(s[0]! + s[1]! + s[2]!).toBeCloseTo(1, 9);
    }
    const mid = share(UNIT_LOD_NEAR);
    expect(mid[0]).toBeCloseTo(0.5, 9);
    expect(mid[1]).toBeCloseTo(0.5, 9);
    expect(share(UNIT_LOD_NEAR + UNIT_LOD_FADE / 2 + 0.01)).toEqual([0, 1, 0]);
  });
});

function memory(init: Record<string, string> = {}): SettingsStorage & { data: Record<string, string> } {
  const data = { ...init };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
}

describe('the Unit relief switch', () => {
  it('is on by default and remembered', () => {
    expect(DEFAULT_SETTINGS.unitRelief).toBe(true);
    const store = memory();
    const a = new UnitReliefSwitch(new SettingsStore(store));
    expect(a.get()).toBe(true);
    const heard: boolean[] = [];
    a.onChange((on) => heard.push(on));
    a.set(false);
    expect(a.get()).toBe(false);
    expect(heard).toEqual([false]);
    expect(new UnitReliefSwitch(new SettingsStore(store)).get()).toBe(false);
    expect(new SettingsStore(memory({ 'spiritlands.client': '{"unitRelief":"yes"}' })).unitRelief).toBe(true);
  });

  it('?unitrelief=0 starts it off for the visit only; picking one ends the visit', () => {
    const store = memory();
    const s = new UnitReliefSwitch(new SettingsStore(store));
    const heard: boolean[] = [];
    s.onChange((on) => heard.push(on));
    s.fromUrl('?seed=3&unitrelief=0');
    expect(s.get()).toBe(false);
    expect(heard).toEqual([false]);
    // Not remembered: the next visit is on again.
    expect(new UnitReliefSwitch(new SettingsStore(store)).get()).toBe(true);
    s.set(true);
    expect(s.get()).toBe(true);
    expect(heard).toEqual([false, true]);
    s.fromUrl('?unitrelief=nonsense');
    expect(s.get()).toBe(true);
    expect(parseUnitRelief('off')).toBe(false);
    expect(parseUnitRelief('1')).toBe(true);
    expect(parseUnitRelief(null)).toBeNull();
  });

  it('the settings panel, debug HUD and window.spirit go through it', () => {
    const src = (f: string) => readFileSync(join(root, 'src/client', f), 'utf8');
    expect(src('ui/settingsPanel.ts')).toMatch(/Unit relief/);
    expect(src('hud.ts')).toMatch(/unitReliefSwitch/);
    expect(src('game.ts')).toMatch(/unitRelief: \{\s*get: \(\) => unitReliefSwitch\.get\(\),\s*set: \(on: boolean\) => unitReliefSwitch\.set\(on\),\s*setAmount:/);
  });
});
