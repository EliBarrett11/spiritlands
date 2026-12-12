// Stage 11g (M): screenshots of ?debug=model (the Modelled Lodge beside the painted one).
//   PORT=5202 node scripts/model11g.cjs <outdir> [only-prefix]
// Writes JPEG (quality 90) shots: side by side, turntable every 30°, day and night,
// red and blue tribe, each pixel-look toggle on and off, assembly 0..100%, and
// prints the frame times with and without half resolution.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 5202;
const out = process.argv[2] || 'docs/screenshots/stage-11g/model';
const only = process.argv[3] || '';
fs.mkdirSync(out, { recursive: true });

const CLOSE = 9; // a close view (camera distance, world units)
const MID = 16;
const shots = [
  ['side_by_side_default', { dist: 55 }],
  ['side_by_side_mid', { dist: MID }],
  ['side_by_side_close', { dist: CLOSE }],
  ...[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((y) => [`turn_${String(y).padStart(3, '0')}`, { yaw: y, dist: MID }]),
  ['door_front_low', { dist: 8, pitch: 22, painted: false }],
  ['door_front_low_painted', { dist: 13, pitch: 22 }],
  ['night_front_low', { dist: 8, pitch: 22, painted: false, sun: 'night' }],
  ['door_front_low_nokin', { dist: 6, pitch: 22, painted: false, kin: false }],
  ['back_low', { dist: 8, pitch: 22, painted: false, yaw: 180 }],
  ['day', { dist: CLOSE, sun: 'noon' }],
  ['dusk', { dist: CLOSE, sun: 'dusk' }],
  ['night', { dist: CLOSE, sun: 'night' }],
  ['tribe_red', { dist: CLOSE, tribe: 0 }],
  ['tribe_blue', { dist: CLOSE, tribe: 1 }],
  ['crisp_on', { dist: 6, painted: false, crisp: true }],
  ['crisp_off', { dist: 6, painted: false, crisp: false }],
  ['stepped_on', { dist: CLOSE, painted: false, stepped: true }],
  ['stepped_off', { dist: CLOSE, painted: false, stepped: false }],
  ['outline_on', { dist: CLOSE, painted: false, outline: 1 }],
  ['outline_off', { dist: CLOSE, painted: false, outline: 0 }],
  ['outline_lines', { dist: CLOSE, painted: false, outline: 2 }],
  ['halfres_on', { dist: CLOSE, painted: false, half: true }],
  ['halfres_off', { dist: CLOSE, painted: false, half: false }],
  ['shadows_off', { dist: CLOSE, painted: false, shadows: false }],
  ['tps_80', { dist: 6, painted: false, tps: 80 }],
  ['tps_213', { dist: 6, painted: false, tps: 213.33 }],
  ...[0, 25, 50, 75, 100].map((p) => [`assembly_${String(p).padStart(3, '0')}`, { dist: CLOSE, painted: false, progress: p / 100 }]),
];
const DEFAULTS = { kin: true, yaw: 0, dist: 55, pitch: 0, sun: 'noon', tribe: 1, progress: 1, painted: true, crisp: true, stepped: true, outline: 1, half: false, shadows: true, tps: 213.33, time: 3 };

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('page:', m.text()); });
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  await page.goto(`http://localhost:${PORT}/spiritlands/?debug=model&panel=0`, { timeout: 240000 });
  await page.waitForFunction(() => window.model11g && window.model11g.ready, null, { timeout: 240000 });
  const info = await page.evaluate(() => window.model11g.info);
  console.log(JSON.stringify(info));
  for (const [name, o] of shots) {
    if (only && !name.startsWith(only)) continue;
    await page.evaluate((s) => window.model11g.set(s), { ...DEFAULTS, ...o });
    await page.screenshot({ path: path.join(out, `${name}.jpg`), type: 'jpeg', quality: 90, timeout: 240000 });
    console.log('shot', name);
  }
  if (!only || only === 'measure') {
    const t = {};
    for (const [k, o] of [['full', { half: false }], ['half', { half: true }], ['no_outline', { half: false, outline: 0 }]]) {
      await page.evaluate((s) => window.model11g.set(s), { ...DEFAULTS, dist: CLOSE, ...o });
      t[k] = await page.evaluate(() => window.model11g.measure(10));
    }
    console.log('frame ms (swiftshader, 2560x1600):', JSON.stringify(t));
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
