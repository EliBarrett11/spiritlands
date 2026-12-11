// Stage 11: the HUD layout. At the three target screens (and a few awkward
// ones) no two docks overlap and every dock is on screen; the HUD grows with
// the screen. The browser check (docs/notes/stage-11-ui.md) measures the real
// elements too.
import { describe, expect, it } from 'vitest';
import { OVERLAY_DOCKS, computeLayout, hudScale, overlaps, rectsOverlap, type DockName } from '../../src/client/ui/layout';

const SCREENS: [number, number][] = [[1280, 720], [1920, 1080], [2560, 1440], [1366, 768], [1440, 900], [1024, 768], [3440, 1440]];

describe('HUD layout', () => {
  for (const [w, h] of SCREENS) {
    it(`has no overlaps at ${w} x ${h}`, () => {
      const l = computeLayout(w, h);
      expect(overlaps(l).filter(([a, b]) => !OVERLAY_DOCKS.has(a) && !OVERLAY_DOCKS.has(b))).toEqual([]);
      for (const [name, r] of Object.entries(l.docks)) {
        expect(r.x, name).toBeGreaterThanOrEqual(0);
        expect(r.y, name).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w, name).toBeLessThanOrEqual(w + 0.01);
        expect(r.y + r.h, name).toBeLessThanOrEqual(h + 0.01);
      }
      // The build menu opens over the middle: clear of everything but the empty sky above the deck.
      for (const other of ['selection', 'minimap', 'deck', 'topbar', 'alerts', 'rival'] as DockName[]) {
        expect(rectsOverlap(l.docks.buildMenu, l.docks[other]), other).toBe(false);
      }
    });
  }

  it('scales with the screen', () => {
    const a = hudScale(1280, 720), b = hudScale(1920, 1080), c = hudScale(2560, 1440);
    expect(a).toBeLessThan(b);
    expect(b).toBeCloseTo(1, 5);
    expect(c).toBeGreaterThan(b);
    // Gently: text at 1280 x 720 stays at least three quarters of its 1080p size.
    expect(a).toBeGreaterThan(0.75);
  });
});
