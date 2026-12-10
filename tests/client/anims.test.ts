// Stage 5e: the client's animation timing for idles, loops and deaths, and
// the building art families (one per building type, on one scale each).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AnimData, deathTime, frameSlot, idleTime, loopTime, periodOf } from '../../src/client/anims';
import { BUILDING_TYPES } from '../../src/sim/buildings';

const root = join(__dirname, '..', '..');
const assets = join(root, 'public/assets');
const atlas = JSON.parse(readFileSync(join(assets, 'atlas.json'), 'utf8'));
const load = (id: string): AnimData => JSON.parse(readFileSync(join(assets, atlas.animations[id].data), 'utf8'));

describe('idle loops', () => {
  const d = load('spearbearer_idle_loop');
  it('runs one pass per period at normal speed', () => {
    expect(idleTime(d, 0, 0, 1)).toBeCloseTo(0, 6);
    expect(idleTime(d, periodOf(d) / 2, 0, 1)).toBeCloseTo(0.5, 6);
    expect(idleTime(d, periodOf(d), 0, 1)).toBeCloseTo(0, 6);
  });
  it('starts each unit at its own point and speed', () => {
    expect(idleTime(d, 0, 0.3, 1)).toBeCloseTo(0.3, 6);
    expect(idleTime(d, periodOf(d), 0, 1.1)).toBeCloseTo(0.1, 6);
  });
});

describe('deaths', () => {
  const d = load('kin_die');
  it('play once and hold the last frame', () => {
    expect(frameSlot(d, deathTime(d, 0))).toBe(0);
    const last = d.frames.length - 1;
    expect(frameSlot(d, deathTime(d, periodOf(d)))).toBe(last);
    expect(frameSlot(d, deathTime(d, periodOf(d) * 5))).toBe(last);
  });
});

describe('looped actions', () => {
  it('reach the chant beat and the throw release once a cycle', () => {
    for (const [id, mark] of [['truthsinger_chant', 'beat'], ['emberthrower_throw', 'release'], ['spearbearer_attack', 'hit']] as const) {
      const d = load(id);
      const hits = new Set<number>();
      let last = -1;
      for (let k = 0; k < 400; k++) {
        const slot = frameSlot(d, loopTime(d, (k / 200) * periodOf(d)));
        if (slot !== last && (d.frames[slot] as unknown as Record<string, unknown>)[mark]) hits.add(Math.floor(k / 200));
        last = slot;
      }
      expect(hits.size, id).toBe(2);
    }
  });
});

describe('building art', () => {
  it('has a v5 finished picture for every building type (stages drawn in code)', () => {
    for (const t of BUILDING_TYPES) {
      const v = atlas.views[t.name];
      expect(v, t.name).toBeDefined();
      expect(v.stage, t.name).toBe('finished');
      expect(v.w, t.name).toBe(320);
    }
  });
  it('keeps the retired v4 stage pictures, sharing one frame (scale and anchor) per building', () => {
    const V4: [string, string][] = [['lodge_s', 'lodge'], ['spear_lodge_v4', 'spear_lodge'], ['ember_lodge_v4', 'ember_lodge'],
      ['truth_lodge_v4', 'truth_lodge'], ['shade_lodge_v4', 'shade_lodge'], ['tower_v4', 'tower']];
    for (const [fin, pre] of V4) {
      const stages = [fin, `${pre}_site`, `${pre}_frame`, ...(pre === 'tower' ? [] : [`${pre}_charred`])];
      const first = atlas.views[fin];
      for (const s of stages) {
        const v = atlas.views[s];
        expect(v, s).toBeDefined();
        expect([v.w, v.h, ...v.anchor], s).toEqual([first.w, first.h, ...first.anchor]);
      }
    }
    // The tower never had a charred picture: it burns and caves in in code.
    expect(atlas.views.tower_charred).toBeUndefined();
  });
});
