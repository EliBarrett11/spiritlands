// Stage 11e (C): the v6 renderer's CPU side: the shader's view projection
// against the contract's, the cards' view choice, the mesh format, the
// contact shadow's footprints, and part D's section 6 state.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BIN_STRIDE, type Building6, type Proxy6, type ViewCam, angleDiff, cardViews, parseMesh6, projectView, sheetToAtlas, uvOf,
  validateProxy6, viewFaces, viewUvRows, viewWeights4, writeMesh6,
} from '../../src/client/proxy/v6';
import { projectRaw, viewUv as viewUvB } from '../../src/client/proxy/projection';
import { contactDistance, contactShadowSize6 } from '../../src/client/relief/contactShadow';
import {
  CAMERA_FACING, FOLLOW_MAX_DEG, SHAPES_FLAT_IN_GAME, ShapesView, activeShapes, setBalloonHidden, setBurn, setRise, worldAnchor,
} from '../../src/client/proxy/shapesView';
import { IDS6, makeType6 } from '../../src/client/proxy/library';
import { getTurning, getLook } from '../../src/client/buildings3d';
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

  it("the vertex weights over four views sum to 1, and a single view is 1 on its own", () => {
    for (const [a, b, w] of [[0, 1, 0.3], [2, 2, 0], [3, 0, 0.5], [1, 3, 0.01]] as const) {
      const v = viewWeights4(a, b, w);
      expect(v.reduce((s, x) => s + x, 0)).toBeCloseTo(1, 9);
    }
    expect(viewWeights4(2, 2, 0)).toEqual([0, 0, 1, 0]);
  });
});

describe('stage 11e renderer: cards', () => {
  const az = [0, 45, 180, -45];
  it('shows the view the camera is at, alone', () => {
    for (let k = 0; k < 4; k++) expect(cardViews(az, az[k]!)).toEqual([k, k, 0]);
  });
  it('cross-fades half and half on the line between two views, within 15 degrees', () => {
    const [a, b, w] = cardViews(az, 22.5);
    expect(new Set([a, b])).toEqual(new Set([0, 1]));
    expect(w).toBeCloseTo(0.5, 6);
    expect(cardViews(az, 22.5 - 7.6)[2]).toBe(0);
    expect(cardViews(az, 22.5 - 3)[2]).toBeGreaterThan(0);
    // Between the right corner and the back (45 to 180): the line is at 112.5.
    const m = cardViews(az, 112.5);
    expect(new Set([m[0], m[1]])).toEqual(new Set([1, 2]));
    expect(angleDiff(170, -170)).toBeCloseTo(20, 9);
  });
});

describe('stage 11e renderer: the baked mesh and proxy files', () => {
  it('reads back what it writes (contract section 4 layout)', () => {
    const data = new Float32Array(BIN_STRIDE * 3).map((_, i) => i * 0.5);
    const index = new Uint32Array([0, 1, 2]);
    const m = parseMesh6(writeMesh6({ data, index }));
    expect(m.vertexCount).toBe(3);
    expect(Array.from(m.data)).toEqual(Array.from(data));
    expect(Array.from(m.index)).toEqual([0, 1, 2]);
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
        for (let i = 0; i < m.vertexCount; i++) {
          const o = i * BIN_STRIDE;
          expect([0, 1, 2, 3]).toContain(m.data[o + 6]);
          expect([0, 1, 2, 3]).toContain(m.data[o + 7]);
          expect(m.data[o + 8]!).toBeGreaterThanOrEqual(0);
          expect(m.data[o + 8]!).toBeLessThanOrEqual(1);
        }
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

describe('stage 11e renderer: settings and section 6', () => {
  it('Shapes and Fixed are the defaults; Follow reaches 60 degrees; nothing is flat in game', () => {
    expect(getLook()).toBe('shapes');
    expect(getTurning()).toBe('fixed');
    expect(FOLLOW_MAX_DEG).toBe(60);
    expect(SHAPES_FLAT_IN_GAME).not.toContain('spirit_circle');
    expect(CAMERA_FACING.has('spirit_circle')).toBe(false);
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
