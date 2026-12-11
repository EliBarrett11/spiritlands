// Stage 5d/5e: the animation data the client loads. Every sheet has a data file,
// every frame it names exists in the atlas strip, and the timing marks (the
// chop hit, the cast release, prayer sections, walk stride length) are there.
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const root = join(__dirname, '..', '..');
const assets = join(root, 'public/assets');
const atlas = JSON.parse(readFileSync(join(assets, 'atlas.json'), 'utf8'));

interface Frame { index: number; raw: number; start: number; dur: number; hit?: boolean; release?: boolean; plant?: boolean }
interface Data {
  id: string; mode: string; frameW: number; frameH: number; anchor: [number, number];
  frames: Frame[]; sections?: Record<string, { frames: number[]; durations: number[] }>;
  cycleBodyHeights?: number; report: { steps: string[] };
}

const ids = Object.keys(atlas.animations ?? {});
const load = (id: string): Data => JSON.parse(readFileSync(join(assets, atlas.animations[id].data), 'utf8'));

describe('animation data', () => {
  it('has a sheet for every animated piece', () => {
    // 7 from stage 5d, 16 more from stage 5e (idles, deaths, actions), 15
    // more from stage 9b (the v5 Kin and Spiritcaller sets), 13 more from
    // stage 9c (the v5 warriors' sets, replacing their 6 v4 sheets in place),
    // 23 more from stage 11b (the v5 Truthsinger, Shade and Wanderer sets and
    // the Emberthrower dance, less the retired shade_prowl and shade_kneel).
    expect(ids.length).toBe(74);
  });

  for (const id of ids) {
    it(`${id}: loads, and every frame exists in the atlas`, async () => {
      const entry = atlas.animations[id];
      const d = load(id);
      expect(d.id).toBe(id);
      expect([d.frameW, d.frameH]).toEqual([entry.frameW, entry.frameH]);
      expect(d.frames.length).toBeGreaterThan(0);
      const meta = await sharp(join(assets, entry.file)).metadata();
      for (const f of d.frames) {
        const r = entry.frames[f.index];
        expect(r, `${id} frame ${f.index}`).toBeDefined();
        expect(r.x + r.w).toBeLessThanOrEqual(meta.width!);
        expect(r.y + r.h).toBeLessThanOrEqual(meta.height!);
        expect(f.dur).toBeGreaterThan(0);
      }
      for (const sec of Object.values(d.sections ?? {})) {
        expect(sec.frames.length).toBe(sec.durations.length);
        for (const k of sec.frames) expect(entry.frames[k], `${id} section frame ${k}`).toBeDefined();
      }
      // One loop of time: the frames' durations add up to the whole cycle.
      const total = d.frames.reduce((s, f) => s + f.dur, 0);
      expect(total).toBeCloseTo(1, 2);
      expect(d.report.steps.length).toBeGreaterThan(0);
      expect(existsSync(join(assets, entry.debug.raw))).toBe(true);
    });
  }

  it('marks the moments the sim cares about', () => {
    for (const id of ids.filter((x) => x.endsWith('_walk'))) {
      const d = load(id);
      expect(d.mode).toBe('distance');
      expect(d.cycleBodyHeights).toBeGreaterThan(0.8);
      expect(d.frames.some((f) => f.plant)).toBe(true);
    }
    expect(load('kin_chop').frames.filter((f) => f.hit).length).toBe(1);
    expect(load('spiritcaller_cast').frames.filter((f) => f.release).length).toBe(1);
    expect(Object.keys(load('kin_pray').sections ?? {}).sort()).toEqual(['in', 'loop', 'out']);
    // Stage 5e: the strike, the release and the chant beat.
    expect(load('spearbearer_attack').frames.filter((f) => f.hit).length).toBe(1);
    expect(load('kin_build').frames.filter((f) => f.hit).length).toBe(1);
    expect(load('emberthrower_throw').frames.filter((f) => f.release).length).toBe(1);
    expect(load('truthsinger_chant').frames.filter((f) => (f as Frame & { beat?: boolean }).beat).length).toBeGreaterThan(0);
  });

  it('gives idles a slow loop and deaths a last frame to hold', () => {
    for (const id of ids.filter((x) => x.endsWith('_idle_loop'))) {
      const d = load(id) as Data & { period: number };
      expect(d.mode, id).toBe('idle');
      expect(d.period, id).toBeGreaterThan(1);
    }
    for (const id of ids.filter((x) => x.endsWith('_die'))) {
      const d = load(id);
      expect(d.mode, id).toBe('death');
      // The last pose is held longest: it is the one left on the ground.
      const last = d.frames[d.frames.length - 1];
      for (const f of d.frames) expect(last.dur, id).toBeGreaterThanOrEqual(f.dur);
    }
  });
});
