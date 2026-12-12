// Stage 11f (K): the stability test, the heart of the stage. Turning or
// zooming round a building, only the light may change: the picture on it
// stays put.
//
// Usage: start the dev server (npx vite --port 5192), then
//   node scripts/stable11f.cjs [port] [--only=lodge,tower] [--step=5] [--size=256] [--tol=12] [--low] [--pitch=55]
//
// Opens ?debug=shapes6 (src/client/proxy/turntable6.ts) on SwiftShader and,
// for every building, renders it every `step` degrees round a full turn
// (zoom 1), and at three zoom distances (0.6, 1.4, 2.2 × the turntable's
// framing) at 0°, 45° and 135°: twice per frame, once with the atlas UV as
// colour (finds where each sample point is on screen, and whether it is the
// nearest surface there) and once unlit (neutral lighting: the baked colour
// as it is filtered onto the screen; no sun, no haze). The sample points are
// the bake's 200 fixed surface points (public/assets/baked6/<id>.json
// `samples`, by their baked UV, chosen in smooth areas away from seams).
//
// Per sample point: its colour in every frame that sees it; the deviation of
// an observation is the largest channel difference (0..255, sRGB) from the
// point's median colour. Prints per building the points seen, observations,
// max and 95th percentile deviation, and the share of observations within
// --tol (default 12, for texture filtering at the three zooms). Exits 1 if
// any building's 95th percentile is over --tol.
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }

const opt = (name, d) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : d; };
const port = Number(process.argv.slice(2).find((a) => !a.startsWith('--')) || 5192);
const step = Number(opt('step', 5));
const size = Number(opt('size', 256));
const tol = Number(opt('tol', 12));
const pitch = Number(opt('pitch', 55));
const only = opt('only', '');
const low = process.argv.includes('--low');
/** Observations where one screen pixel spans more texels than this (far, or the surface nearly edge-on) are filtered over many texels: counted apart. */
const FOOT = Number(opt('foot', 4));

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 600, height: 400 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  const q = `debug=shapes6&yaw=0&pitch=${pitch}&size=${size}&aa=0&tribe=-1${only ? `&only=${only}` : ''}${low ? '&low=1' : ''}`;
  await page.goto(`http://localhost:${port}/spiritlands/?${q}`);
  await page.waitForFunction(() => window.shapes6 && window.shapes6.ready, null, { timeout: 240000 });
  const ids = await page.evaluate(() => window.shapes6.ids);
  const frames = [];
  for (let y = 0; y < 360; y += step) frames.push({ yaw: y, zoom: 1 });
  for (const y of [0, 45, 135]) for (const z of [0.6, 1.4, 2.2]) frames.push({ yaw: y, zoom: z });
  const rows = [];
  let fail = false;
  for (const id of ids) {
    const t0 = Date.now();
    const r = await page.evaluate(([id, frames, size]) => window.shapes6.stable(id, frames, size), [id, frames, size]);
    const devs = [], devsAll = [];
    let seen = 0;
    const worst = [];
    const medianOf = (vis) => [0, 1, 2].map((c) => { const s = vis.map((o) => o[c]).sort((a, b) => a - b); return s[s.length >> 1]; });
    const dev = (o, med) => Math.max(Math.abs(o[0] - med[0]), Math.abs(o[1] - med[1]), Math.abs(o[2] - med[2]));
    r.colours.forEach((obs, si) => {
      const all = obs.filter(Boolean);
      if (all.length >= 2) {
        const med = medianOf(all);
        for (const o of all) devsAll.push(dev(o, med));
      }
      // Within the filtering footprint: one pixel spans at most FOOT texels.
      const vis = all.filter((o) => o[3] <= FOOT);
      if (vis.length < 2) return;
      seen++;
      const med = medianOf(vis);
      obs.forEach((o, fi) => {
        if (!o || o[3] > FOOT) return;
        const d = dev(o, med);
        devs.push(d);
        if (d > tol) worst.push({ sample: si, frame: r.frames[fi], d });
      });
    });
    devs.sort((a, b) => a - b);
    const p = (x) => (devs.length ? devs[Math.min(devs.length - 1, Math.floor(x * devs.length))] : 0);
    const row = {
      id, points: r.colours.length, seen, observations: devs.length, max: devs.length ? devs[devs.length - 1] : 0, p95: p(0.95), p99: p(0.99),
      mean: devs.length ? +(devs.reduce((a, b) => a + b, 0) / devs.length).toFixed(2) : 0,
      within: devs.length ? +(devs.filter((d) => d <= tol).length / devs.length).toFixed(4) : 1,
      allObservations: devsAll.length, allP95: (devsAll.sort((a, b) => a - b), devsAll[Math.floor(0.95 * devsAll.length)] ?? 0),
      allMax: devsAll[devsAll.length - 1] ?? 0,
      worst: worst.sort((a, b) => b.d - a.d).slice(0, 3), ms: Date.now() - t0,
    };
    if (row.p95 > tol) fail = true;
    rows.push(row);
    console.log(JSON.stringify(row));
  }
  console.log(`\nStability (${frames.length} frames: every ${step} deg at zoom 1, zoom 0.6/1.4/2.2 at 0/45/135 deg; pitch ${pitch}; ${size} px; ${low ? 'Low' : 'High'}; unlit; up to ${FOOT} texels a pixel, and all)`);
  console.log('| Building | points seen | observations | max | 95th pct | 99th pct | mean | within ' + tol + ' | all: obs | all: 95th | all: max |');
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of rows) console.log(`| ${r.id} | ${r.seen}/${r.points} | ${r.observations} | ${r.max} | ${r.p95} | ${r.p99} | ${r.mean} | ${(r.within * 100).toFixed(1)}% | ${r.allObservations} | ${r.allP95} | ${r.allMax} |`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
