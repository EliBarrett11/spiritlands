// Stage 11e (B): the four-view match test. Each building's proxy, seen from
// each of its four painted cameras (its fitted pitch, azimuth, shared scale
// and anchor), must cover that view's outline: at most MAX_MISS of the
// view's pixels may fall off the shape (stage 11f: no cards any more, and
// one shared pitch per building, so the limit is 3%). Seen that way every
// face the camera sees takes its own pixel of the view, so what can differ is
// the outline; this is the CPU half of the match ?debug=proxies shows.
//
// The outlines are part A's split (public/assets/buildings6/) when it is
// there, else the fallback split of the sheet (tools/outlines6.mjs).

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { matchTris, outlineMatch } from '../../src/client/proxy/bake6';
import { VIEW_NAMES } from '../../src/client/proxy/projection';
import type { ProxyFile } from '../../src/client/proxy/proxyFile';
import { IDS, loadOutlines } from '../../tools/outlines6.mjs';

const MAX_MISS = 0.03;

describe('four-view proxy match (CPU outline)', () => {
  for (const id of IDS) {
    it(`${id} covers all four views from their painted cameras`, async () => {
      const p = JSON.parse(readFileSync(`public/assets/proxies/${id}.json`, 'utf8')) as ProxyFile;
      expect(p.version).toBe(6);
      const outlines = await loadOutlines(id);
      const line: string[] = [];
      p.views!.forEach((v, k) => {
        expect(p.cards ?? []).toEqual([]);
        const r = outlineMatch(matchTris(p, v, 'low'), [], v, outlines[k], 2);
        line.push(`${VIEW_NAMES[k]} ${(r.miss * 100).toFixed(2)}%`);
        expect(r.miss, `${id} ${VIEW_NAMES[k]}`).toBeLessThanOrEqual(MAX_MISS);
      });
      if (process.env.SHOW_MATCH) console.log(`${id}: ${line.join(', ')}`);
    });
  }
});
