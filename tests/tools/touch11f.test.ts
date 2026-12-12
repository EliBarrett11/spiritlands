// Stage 11f (P): nothing floats. Every part of every building touches the
// shape under it (or the ground, or the part it hangs from), and nothing
// stands higher than the highest painted pixel of any view, plus 3%.
//
// The rules are in src/client/proxy/bake6.ts (touchGaps, topOvershoot):
// - a part touches when one of its points is on the ground, within
//   TOUCH_MAX_GAP (2 proxy px) of another part's surface, inside another
//   part, or under a surface the rest of the part rises over (a star's foot
//   in a roof peak, an arm's end in a post, a lantern's top on its arm);
// - and its bottom is not lifted: no more than a third of its lowest points
//   may have a sliver of air (2 to 40 px) under them; lanterns, top rails
//   and roofs' eaves hang over air by design.
// The heights against the paintings use each view's fitted camera and A's
// alpha (public/assets/buildings6/<id>.json).

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TOP_MAX_OVER, TOUCH_MAX_GAP, touchGaps, topOvershoot } from '../../src/client/proxy/bake6';
import { VIEW_NAMES } from '../../src/client/proxy/projection';
import type { ProxyFile } from '../../src/client/proxy/proxyFile';
import { IDS, loadOutlines } from '../../tools/outlines6.mjs';

const load = (id: string) => JSON.parse(readFileSync(`public/assets/proxies/${id}.json`, 'utf8')) as ProxyFile;

describe('stage 11f: every part touches its building', () => {
  it.each(IDS)('%s: no part floats', (id) => {
    const p = load(id);
    const gaps = touchGaps(p);
    expect(gaps.length).toBe(p.parts.length);
    for (const g of gaps) expect(g.gap, `${id} ${g.name} floats ${g.gap.toFixed(1)} px (lowest point y ${g.low.toFixed(1)})`).toBeLessThanOrEqual(TOUCH_MAX_GAP);
  });

  it('catches a part lifted off its building', () => {
    const p = load('lodge');
    const crown = p.parts.filter((q) => /^crown/.test(q.name ?? ''));
    expect(crown.length).toBe(3);
    // The whole crown 30 px up out of the roof peak: it floats.
    const lifted: ProxyFile = {
      ...p,
      parts: p.parts.map((q) => (/^crown/.test(q.name ?? '') && 'quad' in q ? { ...q, quad: q.quad.map(([x, y, z]) => [x, y + 60, z] as [number, number, number]) } : q)),
    };
    const g = touchGaps(lifted).filter((q) => /^crown/.test(q.name));
    for (const q of g) expect(q.gap).toBeGreaterThan(20);
    // Walls 12 px off the ground, held up only by the door: a sliver of air shows.
    const walls = p.parts.find((q) => q.name === 'walls') as unknown as { lathe: [number, number][] };
    const up: ProxyFile = { ...p, parts: p.parts.map((q) => (q.name === 'walls' ? { ...q, lathe: walls.lathe.map(([r, y]) => [r, y + 12] as [number, number]) } : q)) };
    expect(touchGaps(up).find((q) => q.name === 'walls')!.gap).toBeGreaterThan(TOUCH_MAX_GAP);
  });
});

describe('stage 11f: nothing higher than the paintings', () => {
  it.each(IDS)('%s: the top in each view is at most 3%% over the highest painted pixel', async (id) => {
    const p = load(id);
    const over = topOvershoot(p, await loadOutlines(id));
    over.forEach((o, k) => expect(o.share, `${id} ${VIEW_NAMES[k]}: ${o.rows.toFixed(1)} rows over`).toBeLessThanOrEqual(TOP_MAX_OVER));
  });
});
