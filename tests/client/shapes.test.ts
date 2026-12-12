// Stage 11c (Shapes): the projection, the proxy files, the geometry and the look settings.
// Stage 11e: the proxies in art/proxies/ are four-view (version 6) now; the 11c
// face-picture, relief and picking tests run on the 11c Lodge proxy kept as a
// fixture (tests/client/fixtures/lodge_v5.json), as that code path still serves it.

import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { projectRaw, projectUv, rawToUv, toBackSpace, viewDirection, type RawBlock } from '../../src/client/proxy/projection';
import {
  buildProxyArrays, classify, pickProjection, pointOnShape, proxyFaces, proxyPatches, validateProxy, type ProxyFile,
} from '../../src/client/proxy/proxyFile';
import {
  cycleLook, drawsBuilding, getLook, getTurning, lookFromUrl, onLookChange, registerBuildingDrawer, setLook, setTurning, UPGRADES,
} from '../../src/client/buildings3d';
import { KEY_HELP } from '../../src/client/hud';
import { settings } from '../../src/client/settings';

const LODGE: RawBlock = { w: 1254, h: 1254, crop: [177, 135, 1077, 1134], anchorX: 627, anchorRow: 806, angleDeg: 55 };
const BACK: RawBlock = { w: 1254, h: 1254, crop: [178, 134, 1076, 1122], anchorX: 627, anchorRow: 794, angleDeg: 54, scale: 1.04 };

const ids = readdirSync('art/proxies').filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', ''));
const load = (id: string) => JSON.parse(readFileSync(`art/proxies/${id}.json`, 'utf8')) as ProxyFile;
/** The 11c Lodge proxy (front and back pictures), for the 11c geometry tests. */
const loadV5 = () => JSON.parse(readFileSync('tests/client/fixtures/lodge_v5.json', 'utf8')) as ProxyFile;

describe('projection', () => {
  it('maps the anchor (proxy origin) to the anchor pixel', () => {
    expect(projectRaw(0, 0, 0, LODGE)).toEqual([627, 806]);
    const [u, v] = projectUv(0, 0, 0, LODGE);
    const [u2, v2] = rawToUv(627, 806, LODGE);
    expect(u).toBeCloseTo(u2, 9);
    expect(v).toBeCloseTo(v2, 9);
    expect(u).toBeCloseTo((627 - 177) / 900, 9);
    expect(v).toBeCloseTo(1 - (806 - 135) / 999, 9);
  });
  it('keeps the UV along the view direction (front and back)', () => {
    for (const back of [false, true]) {
      const raw = back ? BACK : LODGE;
      const d = viewDirection(raw.angleDeg, back);
      for (const p of [[0, 0, 0], [120, 300, -50], [-400, 20, 380]] as const) {
        const a = projectUv(p[0], p[1], p[2], raw, back);
        const b = projectUv(p[0] + d.x * 250, p[1] + d.y * 250, p[2] + d.z * 250, raw, back);
        expect(b[0]).toBeCloseTo(a[0], 9);
        expect(b[1]).toBeCloseTo(a[1], 9);
      }
    }
  });
  it('turns and scales points onto the back picture', () => {
    expect(toBackSpace(104, 52, -208, BACK)).toEqual([-100, 50, 200]);
  });
});

describe('proxy files', () => {
  it('has a proxy for every building and the Spirit Circle', () => {
    for (const id of ['lodge', 'spear_lodge', 'ember_lodge', 'truth_lodge', 'shade_lodge', 'tower', 'campfire', 'dock', 'balloon_lodge', 'spirit_circle']) {
      expect(ids).toContain(id);
    }
  });
  it.each(ids)('%s loads, is valid, and is copied to public', (id) => {
    const p = load(id);
    expect(validateProxy(p)).toEqual([]);
    expect(p.id).toBe(id);
    expect(p.parts.length).toBeGreaterThanOrEqual(3);
    expect(p.parts.length).toBeLessThanOrEqual(24); // 11f(P): the 11e cards are parts now (MAX_PARTS)
    expect(readFileSync(`public/assets/proxies/${id}.json`, 'utf8')).toBe(readFileSync(`art/proxies/${id}.json`, 'utf8'));
    const faces = proxyFaces(p);
    expect(faces.length).toBeGreaterThan(3);
    for (const f of faces) expect(Math.hypot(f.n.x, f.n.y, f.n.z)).toBeCloseTo(1, 6);
    // The 11c geometry path still takes the v6 parts (lathe, ring, beam) through a front camera.
    const front: RawBlock = { w: 1312, h: 1199, crop: p.views![0]!.crop, anchorX: p.views![0]!.anchor[0], anchorRow: p.views![0]!.anchor[1], angleDeg: p.views![0]!.pitchDeg };
    const a = buildProxyArrays(faces, { front }, { mode: 'turned', hasBack: false });
    expect(a.index.length % 3).toBe(0);
    expect(a.position.every(Number.isFinite)).toBe(true);
    expect(a.uv.every(Number.isFinite)).toBe(true);
    for (const pa of proxyPatches(p)) {
      const q = pa.tri ? pa.tri[0] : pa.at(0, 0).p;
      expect(Number.isFinite(q.x + q.y + q.z)).toBe(true);
    }
  });
  it('keeps the 11c Lodge proxy valid (fixture)', () => {
    const p = loadV5();
    expect(validateProxy(p)).toEqual([]);
    const a = buildProxyArrays(proxyFaces(p), { front: p.raw!.front!, back: p.raw!.back }, { mode: 'turned', hasBack: true });
    expect(a.uv.every(Number.isFinite)).toBe(true);
  });
});

describe('face pictures', () => {
  it('takes the front picture for what the painted camera saw, the back for the rest', () => {
    const p = loadV5();
    const faces = proxyFaces(p);
    for (const f of faces) {
      const fp = pickProjection(f, 'turned', true, 55);
      const cls = classify(f.n);
      if (f.frontOnly) expect(fp.pic).toBe(0);
      else if (cls === 'front') expect(fp.pic).toBe(0);
      else if (cls === 'back') expect(fp.pic === 1 || fp.dual).toBe(true);
      else if (cls === 'top') expect(fp.dual).toBe(true);
    }
    // Painted mode: every face straight from the front.
    for (const f of faces) expect(pickProjection(f, 'painted', true).pic).toBe(0);
  });
});

describe('relief', () => {
  const p = loadV5();
  const faces = proxyFaces(p);
  const pics = { front: p.raw!.front!, back: p.raw!.back };
  const bumpy = (pic: number, u: number, v: number) => Math.sin(u * 40 + pic) * Math.cos(v * 33);
  const flat = buildProxyArrays(faces, pics, { mode: 'turned', hasBack: true, relief: { amplitude: 30, sample: () => 0 } });
  const rel = buildProxyArrays(faces, pics, { mode: 'turned', hasBack: true, relief: { amplitude: 30, sample: bumpy } });
  it('moves vertices only along the painted view, so the UVs never change', () => {
    expect(rel.uv).toEqual(flat.uv);
    let moved = 0;
    for (let k = 0; k < rel.position.length / 3; k++) {
      const pic = rel.tex[k]!;
      if (pic > 1.5) continue; // flat tops (both pictures) aren't pushed
      const raw = pic === 1 ? pics.back! : pics.front;
      const [x, y, z] = [rel.position[k * 3]!, rel.position[k * 3 + 1]!, rel.position[k * 3 + 2]!];
      const [u, v] = [rel.uv[k * 2]!, rel.uv[k * 2 + 1]!];
      const d = Math.hypot(x - rel.base[k * 3]!, y - rel.base[k * 3 + 1]!, z - rel.base[k * 3 + 2]!);
      if (d > 0.01) moved++;
      // Unturned faces: the moved point still projects to its UV.
      const f = faces[rel.face[k]!]!;
      const fp = pickProjection(f, 'turned', true, 55);
      if (fp.m[0] === 1 && fp.m[3] === 1 && fp.m[1] === 0) {
        const [pu, pv] = projectUv(x, y, z, raw, pic === 1);
        expect(pu).toBeCloseTo(u, 6);
        expect(pv).toBeCloseTo(v, 6);
      }
    }
    expect(moved).toBeGreaterThan(100);
  });
  it('never moves a face edge (no cracks between faces)', () => {
    for (let k = 0; k < rel.position.length / 3; k++) {
      if (!rel.edge[k]) continue;
      for (let a = 0; a < 3; a++) expect(rel.position[k * 3 + a]).toBeCloseTo(rel.base[k * 3 + a]!, 9);
    }
  });
});

describe('picking points on the shape', () => {
  it('finds a point on the lodge wall under its door', () => {
    const p = loadV5();
    const q = pointOnShape(proxyFaces(p), p.raw!.front!, 627, 1000);
    // Projects back to the same pixel, on the front wall.
    const [x, row] = projectRaw(q.x, q.y, q.z, p.raw!.front!);
    expect(x).toBeCloseTo(627, 4);
    expect(row).toBeCloseTo(1000, 4);
    expect(q.z).toBeGreaterThan(300);
  });
});

describe('building looks', () => {
  it('defaults to Shapes, Fixed', () => {
    expect(getLook()).toBe('shapes');
    expect(getTurning()).toBe('fixed');
  });
  it('switches by setting, URL and hotkey, and tells listeners', () => {
    const seen: string[] = [];
    const stop = onLookChange((l, t) => seen.push(`${l}/${t}`));
    setLook('flat');
    expect(getLook()).toBe('flat');
    expect(settings.buildingLook).toBe('flat');
    lookFromUrl('?buildings3d=relief');
    expect(getLook()).toBe('relief');
    expect(settings.buildingLook).toBe('flat'); // for this visit only
    expect(cycleLook()).toBe('shapes'); // the hotkey (Shift+B)
    expect(settings.buildingLook).toBe('shapes');
    setTurning('follow');
    expect(getTurning()).toBe('follow');
    setTurning('fixed');
    lookFromUrl('?buildings3d=nonsense');
    expect(getLook()).toBe('shapes');
    stop();
    expect(seen).toEqual(['flat/fixed', 'relief/fixed', 'shapes/fixed', 'shapes/follow', 'shapes/fixed']);
    expect(KEY_HELP.some(([k, v]) => k.includes('Shift+B') && /look/i.test(v))).toBe(true);
  });
  it('asks the drawer for the current look', () => {
    const stop = registerBuildingDrawer('shapes', { claims: (b) => b.art === 'lodge' });
    expect(drawsBuilding({ art: 'lodge' })).not.toBeNull();
    expect(drawsBuilding({ art: 'nothing' })).toBeNull();
    setLook('flat');
    expect(drawsBuilding({ art: 'lodge' })).toBeNull();
    setLook('shapes');
    stop();
    expect(drawsBuilding({ art: 'lodge' })).toBeNull();
    expect(Object.keys(UPGRADES).sort()).toEqual(['back', 'bump', 'contact', 'living', 'relief']);
  });
});
