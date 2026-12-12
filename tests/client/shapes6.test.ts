// Stage 11e (C), reworked in stage 11f (K): the v6 renderer's CPU side: the
// painted cameras' projection (which the bake uses) against the contract's,
// the baked mesh format, a material whose texture lookup cannot depend on
// the camera, the contact shadow's footprints, settings (no Follow) and part
// D's section 6 state. The camera-weights, card and Follow tests are gone
// with what they tested.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BAKED_STRIDE, BIN_STRIDE, type Building6, type Proxy6, type ViewCam, parseBaked, parseMesh6, projectView, sheetToAtlas, uvOf,
  validateProxy6, viewFaces, viewUvRows, writeBaked,
} from '../../src/client/proxy/v6';
import { projectRaw, viewUv as viewUvB } from '../../src/client/proxy/projection';
import { contactDistance, contactShadowSize6 } from '../../src/client/relief/contactShadow';
import * as shapesView from '../../src/client/proxy/shapesView';
import { drawScaleOf } from '../../src/client/buildingScale'; // 11f(Z)
import {
  SHAPES_FLAT_IN_GAME, ShapesView, activeShapes, setBalloonHidden, setBurn, setRise, worldAnchor,
} from '../../src/client/proxy/shapesView';
import { IDS6, SPIRIT_CIRCLE_RELIEF, makeType6, reliefFor } from '../../src/client/proxy/library';
import { SHAPE6_SHADERS } from '../../src/client/proxy/material';
import { COMMON } from '../../src/client/shaders';
import { spiritCircleScale, stepOfCell, stoneRadius } from '../../src/client/rules6';
import * as buildings3d from '../../src/client/buildings3d';
import { getLook } from '../../src/client/buildings3d';
import { settings } from '../../src/client/settings';
import { FAMILIES } from '../../src/client/entityView';

const ROOT = join(__dirname, '../..');
const b6Of = (id: string) => JSON.parse(readFileSync(join(ROOT, `public/assets/buildings6/${id}.json`), 'utf8')) as Building6;

const cams: ViewCam[] = [
  { azimuthDeg: 1.5, pitchDeg: 54, scale: 1, anchor: [330, 400] },
  { azimuthDeg: 47, pitchDeg: 57, scale: 0.97, anchor: [960, 385] },
  { azimuthDeg: 178, pitchDeg: 52, scale: 1.02, anchor: [330, 1000] },
  { azimuthDeg: -41, pitchDeg: 60, scale: 1.01, anchor: [960, 990] },
];

describe('stage 11e renderer: the four painted cameras', () => {
  it('with azimuth 0 and scale 1 is the 11c projection', () => {
    const v: ViewCam = { azimuthDeg: 0, pitchDeg: 55, scale: 1, anchor: [300, 500] };
    for (const [x, y, z] of [[0, 0, 0], [120, 300, -80], [-200, 50, 170]] as const) {
      const a = projectView(v, x, y, z);
      const b = projectRaw(x, y, z, { w: 1, h: 1, crop: [0, 0, 1, 1], anchorX: 300, anchorRow: 500, angleDeg: 55 });
      expect(a[0]).toBeCloseTo(b[0], 9);
      expect(a[1]).toBeCloseTo(b[1], 9);
    }
  });

  it("the shader's affine UV rows match projectView then sheetToAtlas, for every view of every building", () => {
    for (const id of IDS6) {
      const b6 = b6Of(id);
      cams.forEach((cam, k) => {
        const rows = viewUvRows(b6, cam, k);
        for (const [x, y, z] of [[0, 0, 0], [140, 260, -90], [-210, 30, 150], [33, 480, 12]] as const) {
          const [sx, sr] = projectView(cam, x, y, z);
          const [ax, ay] = sheetToAtlas(b6, k, sx, sr);
          const [u, v] = uvOf(rows, x, y, z);
          expect(u * b6.atlas.w).toBeCloseTo(ax, 6);
          expect(v * b6.atlas.h).toBeCloseTo(ay, 6);
        }
      });
    }
  });

  it("the shader's UV rows match part B's projection.ts viewUv (with B's real cameras where baked)", () => {
    for (const id of IDS6) {
      const b6 = b6Of(id);
      const pf = join(ROOT, `public/assets/proxies/${id}.v6.json`);
      const real = existsSync(pf) ? (JSON.parse(readFileSync(pf, 'utf8')) as Proxy6).views : cams;
      real.forEach((cam, k) => {
        const rows = viewUvRows(b6, cam, k);
        for (const [x, y, z] of [[0, 0, 0], [140, 260, -90], [-210, 30, 150], [33, 480, 12]] as const) {
          const [u, v] = uvOf(rows, x, y, z);
          const [ub, vb] = viewUvB(x, y, z, cam, b6.views[k]!, b6.atlas.w, b6.atlas.h);
          expect(u).toBeCloseTo(ub, 6);
          expect(1 - v).toBeCloseTo(vb, 6); // B's v is up, the shader's rows are top-down (flipY off)
        }
      });
    }
  });

  it('a view faces the faces turned towards its camera', () => {
    expect(viewFaces(cams[0]!, 0, 0, 1)).toBeGreaterThan(0);
    expect(viewFaces(cams[2]!, 0, 0, 1)).toBeLessThan(0);
    expect(viewFaces(cams[1]!, 1, 0, 0)).toBeGreaterThan(0);
    expect(viewFaces(cams[3]!, 1, 0, 0)).toBeLessThan(0);
    for (const c of cams) expect(viewFaces(c, 0, 1, 0)).toBeGreaterThan(0); // roofs: all four
  });

});

describe('stage 11f renderer: the baked mesh and proxy files', () => {
  it('reads back what it writes (the baked layout: 16-byte header, 12 floats a vertex)', () => {
    const data = new Float32Array(BAKED_STRIDE * 3).map((_, i) => i * 0.5);
    const index = new Uint32Array([0, 1, 2]);
    const m = parseBaked(writeBaked({ data, index }));
    expect(m.vertexCount).toBe(3);
    expect(Array.from(m.data)).toEqual(Array.from(data));
    expect(Array.from(m.index)).toEqual([0, 1, 2]);
  });

  it("every building's baked meshes read, with UVs in the atlas", () => {
    for (const id of IDS6) {
      for (const lod of ['high', 'low']) {
        const f = join(ROOT, `public/assets/baked6/${id}.${lod}.bin`);
        expect(existsSync(f), `${id} ${lod}`).toBe(true);
        const buf = readFileSync(f);
        const m = parseBaked(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
        for (let i = 0; i < m.vertexCount; i++) {
          const u = m.data[i * BAKED_STRIDE + 6]!, v = m.data[i * BAKED_STRIDE + 7]!;
          expect(u >= 0 && u <= 1 && v >= 0 && v <= 1, `${id} ${lod} vertex ${i}`).toBe(true);
        }
      }
    }
  });

  it("checks B's v6 proxies where they exist (version 6, four views, sane weights)", () => {
    for (const id of IDS6) {
      const f = join(ROOT, `public/assets/proxies/${id}.json`);
      if (!existsSync(f)) continue;
      const p = JSON.parse(readFileSync(f, 'utf8')) as Proxy6;
      if (p.version !== 6) continue;
      expect(validateProxy6(p), id).toEqual([]);
      for (const lod of ['high', 'low']) {
        const bin = join(ROOT, `public/assets/proxies/${id}.v6.${lod}.bin`);
        expect(existsSync(bin), `${id} ${lod} bin`).toBe(true);
        const buf = readFileSync(bin);
        const m = parseMesh6(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
        expect(m.data.length).toBe(m.vertexCount * BIN_STRIDE);
        for (const q of m.index) expect(q).toBeLessThan(m.vertexCount);
      }
    }
  });
});

describe('stage 11e renderer: contact shadows fitted to the footprint', () => {
  const fam = FAMILIES[0]!;
  it('round, rect, long and U', () => {
    const r = contactShadowSize6({ shape: 'round', r: 100 }, 0.01, fam, 1);
    expect(r.round).toBe(true);
    expect(contactDistance(r, 0, 0)).toBeLessThan(0);
    const rect = contactShadowSize6({ shape: 'rect', w: 200, d: 100 }, 0.01, fam, 1);
    expect(rect.hx).toBeGreaterThan(rect.hy);
    const long = contactShadowSize6({ shape: 'long', w: 400, d: 100 }, 0.01, fam, 1);
    expect(long.corner).toBeLessThan(rect.corner);
    const u = contactShadowSize6({ shape: 'u', w: 300, d: 300 }, 0.01, fam, 0.2);
    expect(u.notch).toBeDefined();
    // The yard (front middle, -y) is open; the back middle and the wings are shadowed.
    expect(contactDistance(u, 0, -u.hy * 0.8)).toBeGreaterThan(0);
    expect(contactDistance(u, 0, u.hy * 0.8)).toBeLessThan(0);
    expect(contactDistance(u, u.hx * 0.85, -u.hy * 0.8)).toBeLessThan(0);
  });
});

describe('stage 11f renderer: the picture never depends on the camera', () => {
  // The shared lighting chunk (shaders.ts COMMON) holds the aerial haze, which fades with the camera's distance: light, not picture.
  const { vertex } = SHAPE6_SHADERS;
  const fragment = SHAPE6_SHADERS.fragment.replace(COMMON, '');
  it('no camera in either shader (no camera position, no camera up, no view-chosen weights)', () => {
    expect(SHAPE6_SHADERS.fragment).toContain(COMMON);
    for (const src of [vertex, fragment]) {
      expect(src).not.toMatch(/cameraPosition|uCamUp|uViewU|uViewV|uViewAz|uSigma|uByCamera|uForceView/);
    }
    // The view matrix only places the vertex on screen.
    const uses = vertex.split('\n').filter((l) => /viewMatrix|projectionMatrix/.test(l));
    expect(uses.every((l) => /gl_Position\s*=/.test(l)), uses.join('\n')).toBe(true);
  });
  it('the atlas UV is the vertex attribute, and every texture read is at it (or a time-only cloth sway of it)', () => {
    expect(vertex).toMatch(/vUv\s*=\s*uv\s*;/);
    expect((vertex.match(/vUv\s*=/g) ?? []).length).toBe(1);
    const reads = [...fragment.matchAll(/texture2D\(\s*(\w+)\s*,\s*(\w+)\s*\)/g)].map((m) => `${m[1]}@${m[2]}`);
    expect(reads.sort()).toEqual(['uColour@uv', 'uMaps@vUv']);
    expect(fragment).not.toMatch(/texture2DGradEXT|textureGrad|dFdx\(vUv|gl_FragCoord[^;]*uv/);
    // uv is vUv, shifted by the cloth sway (time and the baked cloth weight only).
    const uvLines = fragment.split('\n').filter((l) => /\buv(\.x)?\s*[-+]?=/.test(l));
    expect(uvLines.map((l) => l.trim())).toEqual(['vec2 uv = vUv;', 'uv.x -= sway / uAtlasSize.x;']);
    const sway = fragment.split('\n').find((l) => /float sway =/.test(l))!;
    expect(sway).not.toMatch(/World|Normal|Facing|gl_/);
  });
});

describe('stage 11f renderer: settings and section 6', () => {
  it('Shapes is the default; Follow is gone (every shape is Fixed); nothing is flat in game', () => {
    expect(getLook()).toBe('shapes');
    expect('getTurning' in buildings3d).toBe(false);
    expect('setTurning' in buildings3d).toBe(false);
    expect('buildingTurning' in settings).toBe(false);
    expect('FOLLOW_MAX_DEG' in shapesView).toBe(false);
    expect('CAMERA_FACING' in shapesView).toBe(false);
    expect(SHAPES_FLAT_IN_GAME).not.toContain('spirit_circle');
  });

  it("the Spirit Circle: stones about 1.7 steps from the centre, relief x 1.5", () => {
    const proxy = JSON.parse(readFileSync(join(ROOT, 'public/assets/proxies/spirit_circle.json'), 'utf8')) as Proxy6;
    const cell = 0.37;
    const view = new ShapesView(new Map());
    view.cell = cell;
    // 11f(Z): ShapesView draws it at the drawn-size factor (buildingScale.ts) times spiritCircleScale.
    expect(view.scaleOf({ id: 'spirit_circle', proxy } as unknown as Parameters<ShapesView['scaleOf']>[0], 1)).toBeCloseTo(spiritCircleScale(proxy, cell) * drawScaleOf('spirit_circle'), 12);
    expect((spiritCircleScale(proxy, cell) * stoneRadius(proxy)) / stepOfCell(cell)).toBeCloseTo(1.7, 6);
    expect(reliefFor('spirit_circle', 5)).toBeCloseTo(5 * SPIRIT_CIRCLE_RELIEF, 9);
    expect(reliefFor('lodge', 5)).toBe(5);
  });

  it('setRise, setBurn and setBalloonHidden reach the active view; worldAnchor needs a drawn building', () => {
    const b6 = b6Of('tower');
    const proxy: Proxy6 = {
      id: 'tower', version: 6, views: cams, parts: [{ name: 'legs' }], anchors: { stand: [0, 300, 0], smoke: [[1, 2, 3]] },
    };
    const t = makeType6('tower', proxy, b6);
    const view = new ShapesView(new Map([['tower', t]]));
    view.register();
    expect(activeShapes()).toBe(view);
    setRise(7, 0.4);
    setBurn(7, 0.7, true);
    setBalloonHidden(7, true);
    expect(view.state.get(7)).toEqual({ rise: 0.4, burn: 0.7, charred: true, balloonHidden: true });
    expect(worldAnchor(7, 'stand')).toBeNull();
    view.dispose();
    expect(activeShapes()).toBeNull();
  });
});
