// Stage 11d: the relief units' match check. Each role's idle frame (and its
// still) drawn straight on, relief (UNIT_RELIEF, light mix 0) against the
// flat sprite, off screen in the real game shaders (src/client/relief/unitMatch.ts).
// A score is the share of the pictures' pixels that differ (covered by one
// only, or a channel more than 40 of 255 apart); the limit is 2%.
//
// Usage: start the dev server (npx vite --port 5174), then
//   node scripts/unitmatch.cjs [port]
// Exits 1 if any straight-on (orthographic) score is over 2%.
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }

const port = Number(process.argv[2] || 5174);
const IDS = [
  'kin_idle_loop', 'spiritcaller_idle_loop', 'spearbearer_idle_loop', 'emberthrower_idle_loop',
  'truthsinger_idle_loop', 'shade_idle_loop', 'wanderer_idle_loop',
  'kin_idle', 'spiritcaller_idle', 'spearbearer_idle', 'emberthrower_idle', 'truthsinger_idle', 'shade_idle', 'wanderer_idle',
];

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.goto(`http://localhost:${port}/spiritlands/?seed=1&rival=off&fog=off&debug=unitrelief`, { timeout: 300000 });
  await page.waitForFunction(() => window.spirit && window.spirit.unitRelief, null, { timeout: 300000 });
  const rows = await page.evaluate(async (ids) => {
    await window.spirit.unitRelief.depth.ready;
    const src = window.spirit.unitRelief.depth.sources;
    return window.spirit.unitRelief.match(ids, [0, 50]).map((r) => ({ ...r, depth: src.get(r.id) }));
  }, IDS);
  let bad = 0;
  console.log('| Picture | Depth | Pixels | Straight on (orthographic) | Game camera, 9 units, fov 50 |');
  console.log('| --- | --- | --- | --- | --- |');
  for (const id of IDS) {
    const a = rows.find((r) => r.id === id && r.fov === 0), b = rows.find((r) => r.id === id && r.fov === 50);
    if (!a) continue;
    if (a.score > 0.02) bad++;
    console.log(`| ${id} | ${a.depth === 'fallback' ? 'fallback' : 'strip'} | ${a.pixels} | ${(a.score * 100).toFixed(2)}% | ${b ? (b.score * 100).toFixed(2) + '%' : '-'} |`);
  }
  await browser.close();
  process.exit(bad ? 1 : 0);
})();
