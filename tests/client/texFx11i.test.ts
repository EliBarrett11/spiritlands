// Stage 11i(1): the weak-texture shader fixes (src/client/model/texFx11i.ts).
// The per-log tint is a hash of the part index (aPart), so the geometry is
// unchanged and stays deterministic; each log of a ring is its own part, so
// neighbouring logs get different tints; the tint is a pure function of the
// part index.

import { describe, expect, it } from 'vitest';
import { buildLodge } from '../../src/client/model/lodge';
import { BUILDING_MODELS } from '../../src/client/model/registry';
import { slotIndex } from '../../src/client/model/kit';
import { BARK_SLOTS, HALO_SLOTS, hash13, logTintBrightness, LOG_TINT_BRIGHT, ROPE_SLOT } from '../../src/client/model/texFx11i';
import { hashModel } from './modelChecks';

describe('11i(1) texture fixes', () => {
  it('slots are the rope, logs, bark, window and lantern', () => {
    expect(ROPE_SLOT).toBe(slotIndex('rope'));
    expect([...BARK_SLOTS]).toEqual([slotIndex('logs'), slotIndex('bark')]);
    expect([...HALO_SLOTS]).toEqual([slotIndex('window'), slotIndex('lantern')]);
  });

  it('geometry stays deterministic with the log tint (same seed, same buffers and aPart)', () => {
    for (const id of ['lodge', 'tower', 'spear_lodge'] as const) {
      const build = BUILDING_MODELS[id]!.build;
      const a = build(3), b = build(3);
      expect(hashModel(a), id).toEqual(hashModel(b));
      expect(Array.from(a.solid.getAttribute('aPart').array), id).toEqual(Array.from(b.solid.getAttribute('aPart').array));
    }
  });

  it('the wall logs are separate parts with different, repeatable tints', () => {
    const m = buildLodge(1);
    const g = m.solid;
    const part = g.getAttribute('aPart'), mat = g.getAttribute('aMat');
    const logParts = new Set<number>();
    for (let i = 0; i < part.count; i++) if ((BARK_SLOTS as readonly number[]).includes(mat.getX(i))) logParts.add(part.getX(i));
    expect(logParts.size).toBeGreaterThan(10);
    const tints = [...logParts].map(logTintBrightness);
    expect(tints).toEqual([...logParts].map(logTintBrightness));
    for (const t of tints) {
      expect(t).toBeGreaterThanOrEqual(1 - LOG_TINT_BRIGHT / 2);
      expect(t).toBeLessThanOrEqual(1 + LOG_TINT_BRIGHT / 2);
    }
    // Spread: neighbouring parts differ, and the tints cover most of the range.
    expect(new Set(tints.map((t) => t.toFixed(3))).size).toBeGreaterThan(logParts.size * 0.8);
    expect(Math.max(...tints) - Math.min(...tints)).toBeGreaterThan(LOG_TINT_BRIGHT * 0.6);
  });

  it('hash13 matches the shader formula on known inputs', () => {
    // fract(p * 0.1031); p += dot(p, p.zyx + 31.32); fract((p.x + p.y) * p.z), worked by hand for (0, 0, 0).
    expect(hash13(0, 0, 0)).toBe(0);
    const h = hash13(5, 1.7, 4.3);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThan(1);
  });
});
